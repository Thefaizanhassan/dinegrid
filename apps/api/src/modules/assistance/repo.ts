import type { AssistanceKind, AssistanceStatus } from '@dinegrid/shared';
import { and, asc, eq, inArray, isNull, sql, type SQL } from 'drizzle-orm';
import { alias } from 'drizzle-orm/sqlite-core';
import {
  assistanceRequests,
  diningSessions,
  diningTables,
  guestSessions,
  memberships,
  tableAssignments,
  users,
} from '../../db/schema';
import type { TenantDb } from '../../db/tenant';

/**
 * Guests' calls for a waiter or the bill (Task 3.4). Who sees a request is decided here,
 * when it is read, from the table's assignment at that moment, so a request follows its
 * table across handovers without being copied.
 */

const OPEN: AssistanceStatus[] = ['open', 'acknowledged'];

/** SQL for the table's waiter now (their membership id), or NULL when it has none. */
export function waiterOfTableSql(tdb: TenantDb, tableId: string): SQL {
  return sql`SELECT ${tableAssignments.waiterMembershipId} FROM ${tableAssignments}
    WHERE ${tableAssignments.tenantId} = ${tdb.tenantId} AND ${tableAssignments.tableId} = ${tableId}
      AND ${tableAssignments.releasedAt} IS NULL`;
}

/**
 * A request may be seen and answered by `membershipId` when its table's waiter is that
 * member, or when the table has no waiter (then the whole outlet answers).
 */
function visibleTo(membershipId: string): SQL {
  return sql`coalesce((SELECT ta.waiter_membership_id FROM ${tableAssignments} ta
    WHERE ta.tenant_id = ${assistanceRequests.tenantId} AND ta.table_id = ${assistanceRequests.tableId}
      AND ta.released_at IS NULL), ${membershipId}) = ${membershipId}`;
}

const waiterAssignment = alias(tableAssignments, 'waiter_assignment');
const waiterMember = alias(memberships, 'waiter_member');
const waiterUser = alias(users, 'waiter_user');
const ackUser = alias(users, 'ack_user');

function selectRequests(tdb: TenantDb) {
  return tdb.db
    .select({
      request: assistanceRequests,
      tableCode: diningTables.code,
      guestNumber: guestSessions.guestNumber,
      guestName: guestSessions.displayName,
      diningStatus: diningSessions.status,
      waiterMembershipId: waiterAssignment.waiterMembershipId,
      waiterName: waiterUser.displayName,
      acknowledgedByName: ackUser.displayName,
    })
    .from(assistanceRequests)
    .innerJoin(
      diningTables,
      and(
        eq(diningTables.id, assistanceRequests.tableId),
        eq(diningTables.tenantId, assistanceRequests.tenantId),
      ),
    )
    .innerJoin(
      diningSessions,
      and(
        eq(diningSessions.id, assistanceRequests.diningSessionId),
        eq(diningSessions.tenantId, assistanceRequests.tenantId),
      ),
    )
    .innerJoin(
      guestSessions,
      and(
        eq(guestSessions.id, assistanceRequests.guestSessionId),
        eq(guestSessions.tenantId, assistanceRequests.tenantId),
      ),
    )
    .leftJoin(
      waiterAssignment,
      and(
        eq(waiterAssignment.tableId, assistanceRequests.tableId),
        eq(waiterAssignment.tenantId, assistanceRequests.tenantId),
        isNull(waiterAssignment.releasedAt),
      ),
    )
    .leftJoin(
      waiterMember,
      and(
        eq(waiterMember.id, waiterAssignment.waiterMembershipId),
        eq(waiterMember.tenantId, tdb.tenantId),
      ),
    )
    .leftJoin(waiterUser, eq(waiterUser.id, waiterMember.userId))
    .leftJoin(ackUser, eq(ackUser.id, assistanceRequests.acknowledgedByUserId));
}
export type RequestRow = Awaited<ReturnType<typeof findRequest>> & {};

export function findRequest(tdb: TenantDb, id: string) {
  return selectRequests(tdb)
    .where(tdb.scope(assistanceRequests.tenantId, eq(assistanceRequests.id, id)))
    .get();
}

/**
 * Requests still waiting at open tables of an outlet, oldest first; with `membershipId`,
 * only those that member may see.
 */
export function openInBranch(tdb: TenantDb, branchId: string, membershipId: string | null) {
  return selectRequests(tdb)
    .where(
      tdb.scope(
        assistanceRequests.tenantId,
        eq(assistanceRequests.branchId, branchId),
        inArray(assistanceRequests.status, OPEN),
        eq(diningSessions.status, 'open'),
        membershipId === null ? undefined : visibleTo(membershipId),
      ),
    )
    .orderBy(asc(assistanceRequests.createdAt))
    .all();
}

/** The sitting's requests that still need someone (the guests' view). */
export function openInSession(tdb: TenantDb, diningSessionId: string) {
  return tdb.db
    .select()
    .from(assistanceRequests)
    .where(
      tdb.scope(
        assistanceRequests.tenantId,
        eq(assistanceRequests.diningSessionId, diningSessionId),
        inArray(assistanceRequests.status, OPEN),
      ),
    )
    .orderBy(asc(assistanceRequests.createdAt))
    .all();
}

export function findOpenOfKind(tdb: TenantDb, diningSessionId: string, kind: AssistanceKind) {
  return tdb.db
    .select()
    .from(assistanceRequests)
    .where(
      tdb.scope(
        assistanceRequests.tenantId,
        eq(assistanceRequests.diningSessionId, diningSessionId),
        eq(assistanceRequests.kind, kind),
        inArray(assistanceRequests.status, OPEN),
      ),
    )
    .get();
}

export function insertRequest(
  tdb: TenantDb,
  row: {
    id: string;
    branchId: string;
    tableId: string;
    diningSessionId: string;
    guestSessionId: string;
    kind: AssistanceKind;
    now: number;
  },
) {
  return tdb.db.insert(assistanceRequests).values({
    id: row.id,
    tenantId: tdb.tenantId,
    branchId: row.branchId,
    tableId: row.tableId,
    diningSessionId: row.diningSessionId,
    guestSessionId: row.guestSessionId,
    kind: row.kind,
    status: 'open',
    createdAt: row.now,
    updatedAt: row.now,
  });
}

/** True while the request has one of `statuses` (for a batch assertion). */
export function hasStatusSql(tdb: TenantDb, id: string, statuses: AssistanceStatus[]): SQL {
  return sql`EXISTS (SELECT 1 FROM ${assistanceRequests} WHERE ${tdb.scope(
    assistanceRequests.tenantId,
    eq(assistanceRequests.id, id),
    inArray(assistanceRequests.status, statuses),
  )})`;
}

/** Moves a request on; conditional on its status, so two people answering change it once. */
export function changeStatus(
  tdb: TenantDb,
  id: string,
  from: AssistanceStatus[],
  change:
    | { to: 'acknowledged'; userId: string }
    | { to: 'resolved'; userId: string }
    | { to: 'cancelled' },
  now: number,
) {
  const set =
    change.to === 'acknowledged'
      ? { acknowledgedAt: now, acknowledgedByUserId: change.userId }
      : change.to === 'resolved'
        ? { closedAt: now, closedByUserId: change.userId }
        : { closedAt: now };
  return tdb.db
    .update(assistanceRequests)
    .set({
      ...set,
      status: change.to,
      updatedAt: sql`max(${assistanceRequests.updatedAt}, ${now})`,
      version: sql`${assistanceRequests.version} + 1`,
    })
    .where(
      tdb.scope(
        assistanceRequests.tenantId,
        eq(assistanceRequests.id, id),
        inArray(assistanceRequests.status, from),
      ),
    );
}
