import {
  GUESTS_PER_TABLE_MAX,
  type DiningCloseReason,
  type GuestEndReason,
} from '@dinegrid/shared';
import { and, asc, eq, inArray, isNull, lt, sql, type SQL } from 'drizzle-orm';
import {
  diningSessions,
  diningTables,
  floors,
  guestSessions,
  memberships,
  tableAssignments,
  users,
} from '../../db/schema';
import type { TenantDb } from '../../db/tenant';

/** Which open dining sessions a close applies to. */
export type DiningScope =
  | { sessionId: string }
  | { tableId: string }
  | { branchId: string }
  /** The table's open session, only if nothing has happened at it since `before`. */
  | { tableId: string; idleBefore: number };

function scopeCondition(scope: DiningScope): SQL {
  if ('sessionId' in scope) return eq(diningSessions.id, scope.sessionId);
  if ('branchId' in scope) return eq(diningSessions.branchId, scope.branchId);
  if ('idleBefore' in scope) {
    return and(
      eq(diningSessions.tableId, scope.tableId),
      lt(diningSessions.lastActivityAt, scope.idleBefore),
    ) as SQL;
  }
  return eq(diningSessions.tableId, scope.tableId);
}

function openIn(tdb: TenantDb, scope: DiningScope) {
  return tdb.scope(
    diningSessions.tenantId,
    eq(diningSessions.status, 'open'),
    scopeCondition(scope),
  );
}

/** True while the session is open (for a batch assertion). */
export function isOpenSql(tdb: TenantDb, sessionId: string): SQL {
  return sql`EXISTS (SELECT 1 FROM ${diningSessions} WHERE ${openIn(tdb, { sessionId })})`;
}

/**
 * Closes every open session in `scope` and ends its guests' sessions: two statements for
 * the caller's batch, in this order (the first finds the sessions while they are open).
 * Conditional on `status = 'open'`, so a session is closed once, by whichever change
 * reaches it first.
 */
export function closeOpen(
  tdb: TenantDb,
  scope: DiningScope,
  reason: DiningCloseReason,
  byUserId: string | null,
  now: number,
) {
  const sessions = tdb.db
    .select({ id: diningSessions.id })
    .from(diningSessions)
    .where(openIn(tdb, scope));
  return [
    tdb.db
      .update(guestSessions)
      .set({ endedAt: now, endReason: 'session_closed' })
      .where(
        tdb.scope(
          guestSessions.tenantId,
          isNull(guestSessions.endedAt),
          inArray(guestSessions.diningSessionId, sessions),
        ),
      ),
    tdb.db
      .update(diningSessions)
      .set({ status: 'closed', closedAt: now, closeReason: reason, closedByUserId: byUserId })
      .where(openIn(tdb, scope)),
  ] as const;
}

/**
 * Opens a session for the table unless one is open: `INSERT … SELECT … WHERE NOT EXISTS`,
 * so in a batch it is decided at the moment it runs. The table's current waiter is copied.
 */
export function openUnlessOpen(
  tdb: TenantDb,
  s: { id: string; branchId: string; tableId: string; now: number },
) {
  return tdb.db.insert(diningSessions).select(
    sql`SELECT ${s.id}, ${tdb.tenantId}, ${s.branchId}, ${s.tableId}, 'open',
        (SELECT ta.waiter_membership_id FROM ${tableAssignments} ta
          WHERE ta.table_id = ${s.tableId} AND ta.tenant_id = ${tdb.tenantId}
            AND ta.released_at IS NULL),
        ${s.now}, ${s.now}, NULL, NULL, NULL
      WHERE NOT EXISTS (
        SELECT 1 FROM ${diningSessions} ds
        WHERE ds.table_id = ${s.tableId} AND ds.tenant_id = ${tdb.tenantId} AND ds.status = 'open'
      )`,
  );
}

/** True while the table's open session has room for one more guest. */
export function hasRoomSql(tdb: TenantDb, tableId: string): SQL {
  return sql`(SELECT count(*) FROM ${guestSessions} g JOIN ${diningSessions} ds
      ON ds.id = g.dining_session_id AND ds.tenant_id = g.tenant_id
    WHERE ds.table_id = ${tableId} AND ds.tenant_id = ${tdb.tenantId} AND ds.status = 'open'
      AND g.ended_at IS NULL) < ${GUESTS_PER_TABLE_MAX}`;
}

/**
 * Adds a guest to the table's open session, numbered one more than the highest number used
 * in that session (numbers are not reused after a guest leaves).
 */
export function insertGuest(
  tdb: TenantDb,
  g: {
    id: string;
    tableId: string;
    tokenHash: string;
    displayName: string | null;
    customerId: string | null;
    now: number;
    expiresAt: number;
  },
) {
  return tdb.db.insert(guestSessions).select(
    sql`SELECT ${g.id}, ${tdb.tenantId}, ds.id, ${g.tokenHash},
        (SELECT coalesce(max(x.guest_number), 0) + 1 FROM ${guestSessions} x
          WHERE x.dining_session_id = ds.id AND x.tenant_id = ds.tenant_id),
        ${g.displayName}, ${g.now}, ${g.now}, ${g.expiresAt}, NULL, NULL, ${g.customerId}
      FROM ${diningSessions} ds
      WHERE ds.table_id = ${g.tableId} AND ds.tenant_id = ${tdb.tenantId} AND ds.status = 'open'`,
  );
}

/** Records activity at the table's open session (never moves the time backwards). */
export function touchTable(tdb: TenantDb, tableId: string, now: number) {
  return tdb.db
    .update(diningSessions)
    .set({ lastActivityAt: sql`max(${diningSessions.lastActivityAt}, ${now})` })
    .where(openIn(tdb, { tableId }));
}

export function touchSession(tdb: TenantDb, sessionId: string, now: number) {
  return tdb.db
    .update(diningSessions)
    .set({ lastActivityAt: sql`max(${diningSessions.lastActivityAt}, ${now})` })
    .where(openIn(tdb, { sessionId }));
}

/** Renews a guest's cookie and marks them as seen. */
export function touchGuest(tdb: TenantDb, guestId: string, now: number, expiresAt: number) {
  return tdb.db
    .update(guestSessions)
    .set({ lastSeenAt: now, expiresAt })
    .where(
      tdb.scope(
        guestSessions.tenantId,
        eq(guestSessions.id, guestId),
        isNull(guestSessions.endedAt),
      ),
    );
}

export function endGuest(tdb: TenantDb, guestId: string, reason: GuestEndReason, now: number) {
  return tdb.db
    .update(guestSessions)
    .set({ endedAt: now, endReason: reason })
    .where(
      tdb.scope(
        guestSessions.tenantId,
        eq(guestSessions.id, guestId),
        isNull(guestSessions.endedAt),
      ),
    );
}

/** The guest is still at the table, as a batch guard. */
export function isGuestActiveSql(tdb: TenantDb, guestId: string): SQL {
  return sql`EXISTS (SELECT 1 FROM ${guestSessions} WHERE ${tdb.scope(
    guestSessions.tenantId,
    eq(guestSessions.id, guestId),
    isNull(guestSessions.endedAt),
  )})`;
}

export function renameGuest(tdb: TenantDb, guestId: string, displayName: string | null) {
  return tdb.db
    .update(guestSessions)
    .set({ displayName })
    .where(
      tdb.scope(
        guestSessions.tenantId,
        eq(guestSessions.id, guestId),
        isNull(guestSessions.endedAt),
      ),
    );
}

/** Guests still at the session, in the order they joined. */
export function activeGuests(tdb: TenantDb, sessionId: string) {
  return tdb.db
    .select()
    .from(guestSessions)
    .where(
      tdb.scope(
        guestSessions.tenantId,
        eq(guestSessions.diningSessionId, sessionId),
        isNull(guestSessions.endedAt),
      ),
    )
    .orderBy(asc(guestSessions.guestNumber))
    .all();
}

export function allGuests(tdb: TenantDb, sessionId: string) {
  return tdb.db
    .select()
    .from(guestSessions)
    .where(tdb.scope(guestSessions.tenantId, eq(guestSessions.diningSessionId, sessionId)))
    .orderBy(asc(guestSessions.guestNumber))
    .all();
}

/** Guests still at every open session of an outlet (one query, however many tables). */
export function activeGuestsInBranch(tdb: TenantDb, branchId: string) {
  return tdb.db
    .select({ guest: guestSessions })
    .from(guestSessions)
    .innerJoin(
      diningSessions,
      and(
        eq(diningSessions.id, guestSessions.diningSessionId),
        eq(diningSessions.tenantId, guestSessions.tenantId),
      ),
    )
    .where(
      tdb.scope(
        guestSessions.tenantId,
        isNull(guestSessions.endedAt),
        eq(diningSessions.branchId, branchId),
        eq(diningSessions.status, 'open'),
      ),
    )
    .orderBy(asc(guestSessions.guestNumber))
    .all();
}

function selectSessions(tdb: TenantDb) {
  return (
    tdb.db
      .select({
        s: diningSessions,
        tableCode: diningTables.code,
        floorName: floors.name,
        closedByName: sql<
          string | null
        >`(SELECT u.display_name FROM ${users} u WHERE u.id = ${diningSessions.closedByUserId})`,
        waiterMembershipId: tableAssignments.waiterMembershipId,
        waiterName: users.displayName,
      })
      .from(diningSessions)
      .innerJoin(
        diningTables,
        and(
          eq(diningTables.id, diningSessions.tableId),
          eq(diningTables.tenantId, diningSessions.tenantId),
        ),
      )
      .innerJoin(
        floors,
        and(eq(floors.id, diningTables.floorId), eq(floors.tenantId, diningTables.tenantId)),
      )
      // The table's waiter now (not the snapshot taken when the session opened).
      .leftJoin(
        tableAssignments,
        and(
          eq(tableAssignments.tableId, diningSessions.tableId),
          eq(tableAssignments.tenantId, diningSessions.tenantId),
          isNull(tableAssignments.releasedAt),
        ),
      )
      .leftJoin(
        memberships,
        and(
          eq(memberships.id, tableAssignments.waiterMembershipId),
          eq(memberships.tenantId, tableAssignments.tenantId),
        ),
      )
      .leftJoin(users, eq(users.id, memberships.userId))
  );
}

export type SessionRow = NonNullable<Awaited<ReturnType<typeof findSession>>>;

export function findSession(tdb: TenantDb, id: string) {
  return selectSessions(tdb)
    .where(tdb.scope(diningSessions.tenantId, eq(diningSessions.id, id)))
    .get();
}

/** Open sessions of an outlet, ordered like the table list. */
export function listOpenInBranch(tdb: TenantDb, branchId: string) {
  return selectSessions(tdb)
    .where(
      tdb.scope(
        diningSessions.tenantId,
        eq(diningSessions.branchId, branchId),
        eq(diningSessions.status, 'open'),
      ),
    )
    .orderBy(floors.sortOrder, floors.name, diningTables.sortOrder, diningTables.code)
    .all();
}

/** The table's open session, if any. */
export function findOpenForTable(tdb: TenantDb, tableId: string) {
  return tdb.db.select().from(diningSessions).where(openIn(tdb, { tableId })).get();
}

export function findGuest(tdb: TenantDb, id: string) {
  return tdb.db
    .select()
    .from(guestSessions)
    .where(tdb.scope(guestSessions.tenantId, eq(guestSessions.id, id)))
    .get();
}
