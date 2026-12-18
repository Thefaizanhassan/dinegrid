import type {
  AssistanceRequestDto,
  AssistanceStatus,
  CreateAssistanceInput,
  GuestAssistanceDto,
  GuestAssistanceListDto,
  WaiterViewDto,
} from '@dinegrid/shared';
import { batchAssertion, isBatchAssertionFailure } from '../../db/assert';
import { runBatch, type Database } from '../../db/client';
import { isUniqueViolation } from '../../db/errors';
import type { AssistanceRequest } from '../../db/schema';
import { TenantDb } from '../../db/tenant';
import type { TenantContext } from '../../env';
import { errors } from '../../lib/errors';
import { isUuid, newId } from '../../lib/id';
import * as rateLimit from '../../lib/rate-limit';
import { HOUR_MS } from '../../lib/time';
import { can } from '../../middleware/permissions';
import * as assignments from '../assignments/service';
import type { AuditActor } from '../audit/service';
import * as diningRepo from '../dining/repo';
import { listOpenSessions, requireActive } from '../dining/service';
import { sittingOrders } from '../orders/service';
import * as realtime from '../realtime/repo';
import * as staffRepo from '../staff/repo';
import { activeBranch } from '../tables/service';
import * as repo from './repo';

/**
 * Guests calling a waiter or asking for the bill, and the waiter's screen (Task 3.4).
 *
 * A request reaches the table's waiter only, or, when the table has no waiter, everyone in
 * the outlet who answers requests (`assistance.handle`). That is decided when requests are
 * read and when their events are delivered, from the table's assignment at that moment, so
 * a request follows the table across handovers.
 */

/** Requests per guest's place and per IP address per hour (repeats of an open one count). */
export const ASSISTANCE_GUEST_RULE = { limit: 30, windowMs: HOUR_MS };
export const ASSISTANCE_IP_RULE = { limit: 600, windowMs: HOUR_MS };

const OPEN: AssistanceStatus[] = ['open', 'acknowledged'];

function toDto(r: NonNullable<repo.RequestRow>): AssistanceRequestDto {
  const q = r.request;
  return {
    id: q.id,
    branchId: q.branchId,
    kind: q.kind,
    status: q.status,
    table: { id: q.tableId, code: r.tableCode },
    diningSessionId: q.diningSessionId,
    guest: { guestNumber: r.guestNumber, displayName: r.guestName },
    waiter:
      r.waiterMembershipId && r.waiterName
        ? { membershipId: r.waiterMembershipId, displayName: r.waiterName }
        : null,
    createdAt: q.createdAt,
    acknowledgedAt: q.acknowledgedAt,
    acknowledgedBy:
      q.acknowledgedByUserId && r.acknowledgedByName
        ? { userId: q.acknowledgedByUserId, displayName: r.acknowledgedByName }
        : null,
    closedAt: q.closedAt,
    version: q.version,
  };
}

function toGuestDto(q: AssistanceRequest, guestId: string): GuestAssistanceDto {
  return {
    id: q.id,
    kind: q.kind,
    status: q.status,
    createdAt: q.createdAt,
    acknowledgedAt: q.acknowledgedAt,
    isYours: q.guestSessionId === guestId,
  };
}

/**
 * The events of one change to a request: `assistance.*` for the table's waiter (or the whole
 * outlet when it has none; `audience` is read when the batch runs) and the guests at the
 * table; and, when a request opens or closes, `table.updated` for every staff screen of the
 * outlet (the floor view shows calls and bill requests, Task 3.5).
 */
function events(
  tdb: TenantDb,
  q: Pick<AssistanceRequest, 'id' | 'branchId' | 'tableId' | 'diningSessionId' | 'kind'>,
  type: 'assistance.requested' | 'assistance.updated',
  status: AssistanceStatus,
  tableCode: string,
  now: number,
) {
  const list = [
    realtime.outboxEvent(
      tdb,
      {
        branchId: q.branchId,
        diningSessionId: q.diningSessionId,
        type,
        entity: { type: 'assistance_request', id: q.id },
        data: {
          tableCode,
          kind: q.kind,
          status,
          audience: repo.waiterOfTableSql(tdb, q.tableId),
        },
      },
      now,
    ),
  ];
  // The floor view (Task 3.5) shows open calls and bill requests on every staff screen.
  if (status !== 'acknowledged') {
    list.push(
      realtime.outboxEvent(
        tdb,
        {
          branchId: q.branchId,
          type: 'table.updated',
          entity: { type: 'table', id: q.tableId },
          data: { tableCode },
        },
        now,
      ),
    );
  }
  return list;
}

// ---------------------------------------------------------------------------------------
// Guests
// ---------------------------------------------------------------------------------------

export type GuestDeps = { db: Database; d1: D1Database; now: number; ip: string };

/**
 * Calls a waiter or asks for the bill. While a request of that kind is open at the table
 * (from any phone there), the open one is returned instead (`created: false`), so repeated
 * taps and phones asking at the same moment make one request.
 */
export async function requestAssistance(
  deps: GuestDeps,
  token: string | undefined,
  input: CreateAssistanceInput,
): Promise<{ request: GuestAssistanceDto; created: boolean }> {
  const { db, now } = deps;
  const row = await requireActive(db, token, now);
  const tdb = new TenantDb(db, row.guest.tenantId);
  await rateLimit.enforce(deps.d1, `assistance:ip:${deps.ip}`, ASSISTANCE_IP_RULE, now);
  await rateLimit.enforce(deps.d1, `assistance:guest:${row.guest.id}`, ASSISTANCE_GUEST_RULE, now);

  const existing = async () => {
    const open = await repo.findOpenOfKind(tdb, row.dining.id, input.kind);
    return open ? { request: toGuestDto(open, row.guest.id), created: false } : null;
  };
  const already = await existing();
  if (already) return already;

  const q = {
    id: newId(),
    branchId: row.dining.branchId,
    tableId: row.dining.tableId,
    diningSessionId: row.dining.id,
    guestSessionId: row.guest.id,
    kind: input.kind,
  };
  try {
    await runBatch(db, [
      batchAssertion(db, 'assistance_table_open', diningRepo.isOpenSql(tdb, row.dining.id)),
      batchAssertion(db, 'assistance_guest_active', diningRepo.isGuestActiveSql(tdb, row.guest.id)),
      repo.insertRequest(tdb, { ...q, now }),
      ...events(tdb, q, 'assistance.requested', 'open', row.tableCode, now),
      staffRepo.notify(
        tdb,
        {
          branchId: q.branchId,
          kind: 'assistance.requested',
          dedupeKey: `assist:${q.id}`,
          entity: { type: 'assistance_request', id: q.id },
          data: { tableCode: row.tableCode, requestKind: q.kind },
          target: { table: q.tableId },
        },
        now,
      ),
      diningRepo.touchSession(tdb, row.dining.id, now),
    ]);
  } catch (error) {
    if (isBatchAssertionFailure(error)) throw errors.unauthenticated('Join the table first');
    // Another phone at the table asked at the same moment: theirs is the open one.
    if (isUniqueViolation(error, 'assistance_requests.dining_session_id')) {
      const open = await existing();
      if (open) return open;
    }
    throw error;
  }
  const created = await repo.findOpenOfKind(tdb, row.dining.id, input.kind);
  if (!created) throw errors.conflict('The request could not be sent. Please try again.');
  return { request: toGuestDto(created, row.guest.id), created: true };
}

/** The table's requests that still need someone, whoever at the table sent them. */
export async function guestRequests(
  db: Database,
  token: string | undefined,
  now: number,
): Promise<GuestAssistanceListDto> {
  const row = await requireActive(db, token, now);
  const tdb = new TenantDb(db, row.guest.tenantId);
  const list = await repo.openInSession(tdb, row.dining.id);
  return { requests: list.map((q) => toGuestDto(q, row.guest.id)) };
}

/** Any guest at the table may take a request back (the call is no longer needed). */
export async function cancelRequest(
  db: Database,
  token: string | undefined,
  id: string,
  now: number,
): Promise<GuestAssistanceListDto> {
  const row = await requireActive(db, token, now);
  const tdb = new TenantDb(db, row.guest.tenantId);
  const found = isUuid(id) ? await repo.findRequest(tdb, id) : undefined;
  if (!found || found.request.diningSessionId !== row.dining.id) {
    throw errors.notFound('Request');
  }
  await change(tdb, found, { to: 'cancelled' }, now);
  return guestRequests(db, token, now);
}

// ---------------------------------------------------------------------------------------
// Staff
// ---------------------------------------------------------------------------------------

/**
 * A request the caller may answer: in their outlets, and at one of their tables or a table
 * with no waiter. Anything else answers 404, like a request that does not exist (D-055).
 */
async function answerable(tdb: TenantDb, ctx: TenantContext, id: string) {
  const found = isUuid(id) ? await repo.findRequest(tdb, id) : undefined;
  if (!found || !can(ctx, 'branch.view', { branchId: found.request.branchId })) {
    throw errors.notFound('Request');
  }
  if (!can(ctx, 'assistance.handle', { branchId: found.request.branchId })) {
    throw errors.forbidden('You cannot answer guests’ requests');
  }
  const waiter = found.waiterMembershipId;
  if (waiter !== null && waiter !== ctx.membership.id) throw errors.notFound('Request');
  return found;
}

async function change(
  tdb: TenantDb,
  found: NonNullable<repo.RequestRow>,
  next: Parameters<typeof repo.changeStatus>[3],
  now: number,
) {
  const from: AssistanceStatus[] = next.to === 'acknowledged' ? ['open'] : OPEN;
  const q = found.request;
  if (!from.includes(q.status) || found.diningStatus !== 'open') {
    throw errors.conflict(
      found.diningStatus !== 'open'
        ? 'The table has been closed'
        : q.status === 'acknowledged'
          ? 'Someone is already on the way'
          : 'This request is already dealt with',
    );
  }
  try {
    await runBatch(tdb.db, [
      batchAssertion(tdb.db, 'assistance_status', repo.hasStatusSql(tdb, q.id, from)),
      repo.changeStatus(tdb, q.id, from, next, now),
      ...events(tdb, q, 'assistance.updated', next.to, found.tableCode, now),
    ]);
  } catch (error) {
    if (isBatchAssertionFailure(error)) {
      throw errors.conflict('Someone else answered this request first');
    }
    throw error;
  }
}

/** Calls the caller should answer in an outlet, oldest first. */
export async function branchRequests(
  tdb: TenantDb,
  ctx: TenantContext,
  branchId: string,
): Promise<AssistanceRequestDto[]> {
  await activeBranch(tdb, ctx, branchId, 'assistance.handle');
  return (await repo.openInBranch(tdb, branchId, ctx.membership.id)).map(toDto);
}

/** "On my way": the guests see that someone is coming. Not audited (D-165). */
export async function acknowledge(
  tdb: TenantDb,
  ctx: TenantContext,
  id: string,
  now: number,
  actor: AuditActor,
): Promise<AssistanceRequestDto> {
  const found = await answerable(tdb, ctx, id);
  await change(tdb, found, { to: 'acknowledged', userId: userOf(actor) }, now);
  return reread(tdb, id);
}

/** Done: the guests' request leaves every screen. */
export async function resolve(
  tdb: TenantDb,
  ctx: TenantContext,
  id: string,
  now: number,
  actor: AuditActor,
): Promise<AssistanceRequestDto> {
  const found = await answerable(tdb, ctx, id);
  await change(tdb, found, { to: 'resolved', userId: userOf(actor) }, now);
  return reread(tdb, id);
}

async function reread(tdb: TenantDb, id: string): Promise<AssistanceRequestDto> {
  const row = await repo.findRequest(tdb, id);
  if (!row) throw errors.notFound('Request');
  return toDto(row);
}

function userOf(actor: AuditActor): string {
  if (!actor.userId) throw errors.unauthenticated();
  return actor.userId;
}

/**
 * The waiter's phone screen: the tables assigned to the caller in the outlet, each with its
 * open sitting and orders (kitchen progress included), and the requests they should answer.
 */
export async function waiterView(
  tdb: TenantDb,
  ctx: TenantContext,
  branchId: string,
  now: number,
): Promise<WaiterViewDto> {
  const [mine, sittings] = await Promise.all([
    assignments.listMine(tdb, ctx, branchId),
    listOpenSessions(tdb, ctx, branchId, now),
  ]);
  const byTable = new Map(sittings.map((s) => [s.table.id, s]));
  const open = mine.flatMap((a) => {
    const s = byTable.get(a.table.id);
    return s ? [s.id] : [];
  });
  const [orders, requests] = await Promise.all([
    sittingOrders(tdb, open),
    can(ctx, 'assistance.handle', { branchId })
      ? repo.openInBranch(tdb, branchId, ctx.membership.id)
      : Promise.resolve([]),
  ]);
  return {
    tables: mine.map((assignment) => {
      const sitting = byTable.get(assignment.table.id) ?? null;
      return {
        assignment,
        sitting,
        orders: sitting ? orders.filter((o) => o.diningSessionId === sitting.id) : [],
      };
    }),
    requests: requests.map(toDto),
  };
}
