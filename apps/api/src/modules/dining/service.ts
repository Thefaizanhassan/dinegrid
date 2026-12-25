import {
  DINING_IDLE_LIMIT_MS,
  GUEST_ACTIVITY_INTERVAL_MS,
  GUEST_SESSION_TTL_MS,
  GUEST_TOKEN_PATTERN,
  GUESTS_PER_TABLE_MAX,
  maskPhone,
  QR_TOKEN_PATTERN,
  type DiningSessionDto,
  type GuestEndedReason,
  type GuestSessionDto,
  type GuestStateDto,
  type JoinTableInput,
  type UpdateGuestInput,
} from '@dinegrid/shared';
import { batchAssertion, isBatchAssertionFailure } from '../../db/assert';
import { runBatch, type Database } from '../../db/client';
import type { GuestSession } from '../../db/schema';
import { TenantDb } from '../../db/tenant';
import type { TenantContext } from '../../env';
import { randomToken, sha256Hex } from '../../lib/crypto';
import { errors } from '../../lib/errors';
import { isUuid, newId } from '../../lib/id';
import { HOUR_MS } from '../../lib/time';
import { can } from '../../middleware/permissions';
import { activeTableSql } from '../assignments/repo';
import { auditEntry, type AuditActor } from '../audit/service';
import { requireInOrderArea } from '../branches/settings';
import * as customersRepo from '../customers/repo';
import * as guestRepo from '../guest/repo';
import * as publicRepo from '../public/repo';
import * as realtime from '../realtime/repo';
import * as staffRepo from '../staff/repo';
import { activeBranch } from '../tables/service';
import * as repo from './repo';

/**
 * Joins per IP address. Generous for the same reason as QR look-ups (a restaurant's guests
 * can share one address); each join writes rows, so it has its own, smaller allowance.
 */
export const GUEST_JOIN_IP_RULE = { limit: 300, windowMs: HOUR_MS };

// ---------------------------------------------------------------------------------------
// Guests (no staff account; the table comes from the QR token, the guest from the cookie)
// ---------------------------------------------------------------------------------------

export type GuestRow = NonNullable<Awaited<ReturnType<typeof guestRepo.findGuestByTokenHash>>>;

type Lookup =
  | { kind: 'none' }
  | { kind: 'ended'; reason: GuestEndedReason }
  | { kind: 'active'; row: GuestRow };

/** Why the guest behind `row` is no longer at the table, or null while they are. */
function endedReason(row: GuestRow, now: number): GuestEndedReason | null {
  if (row.guest.endedAt !== null) return row.guest.endReason ?? 'session_closed';
  if (row.dining.status !== 'open') return 'session_closed';
  if (row.guest.expiresAt <= now) return 'expired';
  if (row.dining.lastActivityAt < now - DINING_IDLE_LIMIT_MS) return 'expired';
  if (row.tableStatus !== 'active' || row.branchStatus !== 'active') return 'session_closed';
  if (row.tenantStatus !== 'active') return 'session_closed';
  return null;
}

export async function lookup(
  db: Database,
  token: string | undefined,
  now: number,
): Promise<Lookup> {
  if (token === undefined || !GUEST_TOKEN_PATTERN.test(token)) return { kind: 'none' };
  const row = await guestRepo.findGuestByTokenHash(db, await sha256Hex(token));
  if (!row) return { kind: 'none' };
  const reason = endedReason(row, now);
  return reason ? { kind: 'ended', reason } : { kind: 'active', row };
}

export async function toGuestDto(db: Database, row: GuestRow): Promise<GuestSessionDto> {
  const tdb = new TenantDb(db, row.guest.tenantId);
  const guests = await repo.activeGuests(tdb, row.dining.id);
  return {
    id: row.guest.id,
    guestNumber: row.guest.guestNumber,
    displayName: row.guest.displayName,
    joinedAt: row.guest.createdAt,
    phone: row.customerPhone ? maskPhone(row.customerPhone) : null,
    customer:
      row.customerSince === null
        ? null
        : {
            name: row.customerName,
            since: row.customerSince,
            returning: row.customerSince < row.guest.createdAt,
            prefersVeg: row.customerPrefersVeg ?? false,
          },
    diningSession: {
      id: row.dining.id,
      openedAt: row.dining.openedAt,
      table: { id: row.dining.tableId, code: row.tableCode, floorName: row.floorName },
      branch: { id: row.dining.branchId, name: row.branchName },
      guests: guests.map((g) => ({
        guestNumber: g.guestNumber,
        displayName: g.displayName,
        isYou: g.id === row.guest.id,
      })),
    },
  };
}

/** What the guest app's cookie handling should do after a call. */
export type CookieAction =
  | { set: string; expiresAt: number }
  | { clear: true }
  /** Leave the cookie as it is. */
  | null;

/** The guest's state; the route adds `phoneVerification`, which depends on configuration. */
export type GuestResult = {
  state: Omit<GuestStateDto, 'phoneVerification'>;
  cookie: CookieAction;
};

/**
 * Where this phone is sitting. Reading counts as activity at the table, at most once per
 * `GUEST_ACTIVITY_INTERVAL_MS` (keeps the sitting from idling out while guests browse,
 * without a write on every request); then the cookie is renewed too.
 */
export async function guestState(
  db: Database,
  token: string | undefined,
  now: number,
): Promise<GuestResult> {
  const found = await lookup(db, token, now);
  if (found.kind === 'none') {
    return { state: { session: null, ended: null }, cookie: token ? { clear: true } : null };
  }
  if (found.kind === 'ended') {
    return { state: { session: null, ended: found.reason }, cookie: { clear: true } };
  }
  let cookie: CookieAction = null;
  if (found.row.guest.lastSeenAt <= now - GUEST_ACTIVITY_INTERVAL_MS && token) {
    const tdb = new TenantDb(db, found.row.guest.tenantId);
    const expiresAt = now + GUEST_SESSION_TTL_MS;
    await runBatch(db, [
      repo.touchGuest(tdb, found.row.guest.id, now, expiresAt),
      repo.touchSession(tdb, found.row.dining.id, now),
    ]);
    cookie = { set: token, expiresAt };
  }
  return { state: { session: await toGuestDto(db, found.row), ended: null }, cookie };
}

async function activeRowFor(db: Database, tokenHash: string, now: number) {
  const row = await guestRepo.findGuestByTokenHash(db, tokenHash);
  if (!row || endedReason(row, now)) throw errors.conflict('This table is not open right now');
  return row;
}

/**
 * Joins the table behind a QR code. The first guest opens the table's dining session; later
 * guests join it. One batch decides everything at the moment it runs:
 *
 * 1. the table and outlet are still active;
 * 2. a session idle for `DINING_IDLE_LIMIT_MS` is closed as expired;
 * 3. a session is opened unless one is open (two guests joining at once share one: the
 *    insert is conditional, and the partial unique index allows one open per table);
 * 4. the session has room, and the guest is added with the next number.
 *
 * A phone already at this table keeps its place; a phone at another table moves here.
 */
export async function joinTable(
  db: Database,
  token: string | undefined,
  input: JoinTableInput,
  now: number,
): Promise<GuestResult> {
  const table = QR_TOKEN_PATTERN.test(input.qrToken)
    ? await publicRepo.findTableByToken(db, input.qrToken)
    : undefined;
  if (!table) throw errors.notFound('Table');
  const tdb = new TenantDb(db, table.tenantId);

  const current = await lookup(db, token, now);
  if (current.kind === 'active' && current.row.dining.tableId === table.tableId) {
    if (input.displayName !== undefined && input.displayName !== current.row.guest.displayName) {
      await runBatch(db, [
        repo.renameGuest(tdb, current.row.guest.id, input.displayName),
        guestEvent(tdb, current.row, 'dining.guest_updated', now),
      ]);
    }
    return guestState(db, token, now);
  }
  await requireInOrderArea(tdb, table.branchId, input.location);

  const newToken = randomToken();
  const tokenHash = await sha256Hex(newToken);
  const expiresAt = now + GUEST_SESSION_TTL_MS;
  const moved =
    current.kind === 'active'
      ? [
          repo.endGuest(
            new TenantDb(db, current.row.guest.tenantId),
            current.row.guest.id,
            'moved',
            now,
          ),
          guestEvent(
            new TenantDb(db, current.row.guest.tenantId),
            current.row,
            'dining.guest_left',
            now,
          ),
        ]
      : [];
  const guestId = newId();
  try {
    await runBatch(db, [
      ...moved,
      batchAssertion(db, 'dining_table_active', activeTableSql(tdb, table.tableId)),
      ...repo.closeOpen(
        tdb,
        { tableId: table.tableId, idleBefore: now - DINING_IDLE_LIMIT_MS },
        'expired',
        null,
        now,
      ),
      repo.openUnlessOpen(tdb, {
        id: newId(),
        branchId: table.branchId,
        tableId: table.tableId,
        now,
      }),
      batchAssertion(db, 'dining_table_has_room', repo.hasRoomSql(tdb, table.tableId)),
      repo.insertGuest(tdb, {
        id: guestId,
        tableId: table.tableId,
        tokenHash,
        displayName: input.displayName ?? null,
        // A verified phone stays verified when it moves to another table of the same
        // restaurant (customers belong to one restaurant).
        customerId:
          current.kind === 'active' && current.row.guest.tenantId === table.tenantId
            ? current.row.guest.customerId
            : null,
        now,
        expiresAt,
      }),
      repo.touchTable(tdb, table.tableId, now),
      realtime.outboxEvent(
        tdb,
        {
          branchId: table.branchId,
          diningSessionId: realtime.openSessionIdSql(tdb, table.tableId),
          type: 'dining.guest_joined',
          entity: { type: 'guest_session', id: guestId },
          data: { tableCode: table.tableCode },
        },
        now,
      ),
      // D-210: guests sat down, so the table gets an on-duty waiter if it has none.
      ...staffRepo.autoAssign(tdb, { branchId: table.branchId, tableId: table.tableId }, now)
        .statements,
    ]);
  } catch (error) {
    if (!isBatchAssertionFailure(error)) throw error;
    // Archived meanwhile, or full.
    if (!(await publicRepo.findTableByToken(db, input.qrToken))) throw errors.notFound('Table');
    throw errors.conflict(
      `This table already has ${GUESTS_PER_TABLE_MAX} guests. Please ask a member of staff.`,
    );
  }
  const row = await activeRowFor(db, tokenHash, now);
  return {
    state: { session: await toGuestDto(db, row), ended: null },
    cookie: { set: newToken, expiresAt },
  };
}

/**
 * The outbox event for a change to one guest at a table (Task 3.1): staff screens and the
 * phones at the table hear it. `guestSessionId` lets the table's hub close that phone's
 * connection when it leaves.
 */
export function guestEvent(
  tdb: TenantDb,
  row: GuestRow,
  type: 'dining.guest_left' | 'dining.guest_updated',
  now: number,
) {
  return realtime.outboxEvent(
    tdb,
    {
      branchId: row.dining.branchId,
      diningSessionId: row.dining.id,
      type,
      entity: { type: 'guest_session', id: row.guest.id },
      data: { tableCode: row.tableCode, guestSessionId: row.guest.id },
    },
    now,
  );
}

export async function requireActive(db: Database, token: string | undefined, now: number) {
  const found = await lookup(db, token, now);
  if (found.kind !== 'active') throw errors.unauthenticated('Join the table first');
  return found.row;
}

/** Sets or clears the guest's first name, shown to the others at the table and to staff. */
export async function updateGuest(
  db: Database,
  token: string | undefined,
  input: UpdateGuestInput,
  now: number,
): Promise<GuestResult> {
  const row = await requireActive(db, token, now);
  if (input.displayName !== undefined) {
    const tdb = new TenantDb(db, row.guest.tenantId);
    try {
      await runBatch(db, [
        batchAssertion(db, 'guest_active', repo.isGuestActiveSql(tdb, row.guest.id)),
        repo.renameGuest(tdb, row.guest.id, input.displayName),
        // A verified guest's account keeps the name they go by (D-211); clearing it here
        // only hides it from the table.
        ...(row.guest.customerId !== null && input.displayName !== null
          ? [customersRepo.renameCustomer(tdb, row.guest.customerId, input.displayName)]
          : []),
        guestEvent(tdb, row, 'dining.guest_updated', now),
      ]);
    } catch (error) {
      if (isBatchAssertionFailure(error)) throw errors.conflict('This table is not open right now');
      throw error;
    }
  }
  return guestState(db, token, now);
}

/**
 * The guest leaves the table. The sitting stays open for the others (and for staff to
 * close: the bill may still be open). Leaving twice is not an error.
 */
export async function leaveTable(
  db: Database,
  token: string | undefined,
  now: number,
): Promise<GuestResult> {
  const found = await lookup(db, token, now);
  if (found.kind === 'active') {
    const tdb = new TenantDb(db, found.row.guest.tenantId);
    await runBatch(db, [
      repo.endGuest(tdb, found.row.guest.id, 'left', now),
      guestEvent(tdb, found.row, 'dining.guest_left', now),
    ]);
  }
  return { state: { session: null, ended: 'left' }, cookie: { clear: true } };
}

// ---------------------------------------------------------------------------------------
// Staff
// ---------------------------------------------------------------------------------------

function toGuest(g: GuestSession) {
  return {
    id: g.id,
    guestNumber: g.guestNumber,
    displayName: g.displayName,
    joinedAt: g.createdAt,
    lastSeenAt: g.lastSeenAt,
    verified: g.customerId !== null,
  };
}

function toSessionDto(row: repo.SessionRow, guests: GuestSession[], now: number): DiningSessionDto {
  const s = row.s;
  return {
    id: s.id,
    branchId: s.branchId,
    table: { id: s.tableId, code: row.tableCode, floorName: row.floorName },
    status: s.status,
    openedAt: s.openedAt,
    lastActivityAt: s.lastActivityAt,
    idle: s.status === 'open' && s.lastActivityAt < now - DINING_IDLE_LIMIT_MS,
    closedAt: s.closedAt,
    closeReason: s.closeReason,
    closedBy:
      s.closedByUserId && row.closedByName !== null
        ? { userId: s.closedByUserId, displayName: row.closedByName }
        : null,
    waiter:
      row.waiterMembershipId && row.waiterName !== null
        ? { membershipId: row.waiterMembershipId, displayName: row.waiterName }
        : null,
    guests: guests.map(toGuest),
  };
}

/** The outlet's open tables: who is sitting where, since when, and who serves them. */
export async function listOpenSessions(
  tdb: TenantDb,
  ctx: TenantContext,
  branchId: string,
  now: number,
): Promise<DiningSessionDto[]> {
  await activeBranch(tdb, ctx, branchId, 'branch.view');
  const [rows, guests] = await Promise.all([
    repo.listOpenInBranch(tdb, branchId),
    repo.activeGuestsInBranch(tdb, branchId),
  ]);
  const bySession = new Map<string, GuestSession[]>();
  for (const { guest } of guests) {
    const list = bySession.get(guest.diningSessionId) ?? [];
    list.push(guest);
    bySession.set(guest.diningSessionId, list);
  }
  return rows.map((r) => toSessionDto(r, bySession.get(r.s.id) ?? [], now));
}

/** A dining session in the caller's outlets (404 outside them, decision D-055). */
async function getSession(tdb: TenantDb, ctx: TenantContext, id: string) {
  const row = isUuid(id) ? await repo.findSession(tdb, id) : undefined;
  if (!row || !can(ctx, 'branch.view', { branchId: row.s.branchId })) {
    throw errors.notFound('Dining session');
  }
  return row;
}

export async function getDiningSession(
  tdb: TenantDb,
  ctx: TenantContext,
  id: string,
  now: number,
): Promise<DiningSessionDto> {
  const row = await getSession(tdb, ctx, id);
  const guests =
    row.s.status === 'open'
      ? await repo.activeGuests(tdb, row.s.id)
      : await repo.allGuests(tdb, row.s.id);
  return toSessionDto(row, guests, now);
}

/**
 * Staff close a table's sitting: its guests' phones stop being at the table and the next
 * scan starts a new sitting. Conditional on the session still being open, so two staff
 * closing at once give one close (and one audit entry) and a 409 for the other.
 */
export async function closeDiningSession(
  tdb: TenantDb,
  ctx: TenantContext,
  id: string,
  now: number,
  actor: AuditActor,
): Promise<DiningSessionDto> {
  const row = await getSession(tdb, ctx, id);
  if (!can(ctx, 'table.session.close', { branchId: row.s.branchId })) throw errors.forbidden();
  if (row.s.status !== 'open') throw errors.conflict('This table has already been closed');
  // Never close a table with orders not billed (owner request, D-226): nothing is lost.
  const gaps = await repo.billingGaps(tdb, { sessionId: row.s.id });
  if (gaps.waitingOrders.length + gaps.unbilledOrders.length > 0) {
    throw errors.billRequired(gaps.waitingOrders, gaps.unbilledOrders);
  }
  const guests = await repo.activeGuests(tdb, row.s.id);
  try {
    await runBatch(tdb.db, [
      batchAssertion(tdb.db, 'dining_session_open', repo.isOpenSql(tdb, row.s.id)),
      batchAssertion(
        tdb.db,
        'dining_nothing_to_bill',
        repo.nothingToBillSql(tdb, { sessionId: row.s.id }),
      ),
      ...repo.closeOpen(tdb, { sessionId: row.s.id }, 'closed_by_staff', actor.userId, now),
      auditEntry(
        tdb.db,
        actor,
        {
          tenantId: tdb.tenantId,
          action: 'dining_session.closed',
          entityType: 'dining_session',
          entityId: row.s.id,
          data: {
            tableId: row.s.tableId,
            tableCode: row.tableCode,
            guests: guests.length,
            openedAt: row.s.openedAt,
          },
        },
        now,
      ),
      realtime.outboxEvent(
        tdb,
        {
          branchId: row.s.branchId,
          diningSessionId: row.s.id,
          type: 'dining.closed',
          entity: { type: 'dining_session', id: row.s.id },
          data: { tableCode: row.tableCode, reason: 'closed_by_staff' },
        },
        now,
      ),
    ]);
  } catch (error) {
    if (isBatchAssertionFailure(error)) {
      // Closed by someone else, or an order arrived while closing: say which.
      const late = await repo.billingGaps(tdb, { sessionId: row.s.id });
      if (late.waitingOrders.length + late.unbilledOrders.length > 0) {
        throw errors.billRequired(late.waitingOrders, late.unbilledOrders);
      }
      throw errors.conflict('This table has already been closed');
    }
    throw error;
  }
  return getDiningSession(tdb, ctx, id, now);
}
