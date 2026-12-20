import { TABLE_SERVER_ROLES, type AssignmentReleaseReason } from '@dinegrid/shared';
import { and, count, desc, eq, inArray, isNull, lt, sql, type SQL } from 'drizzle-orm';
import {
  branches,
  diningSessions,
  diningTables,
  floors,
  membershipBranches,
  memberships,
  staffDuty,
  tableAssignments,
  users,
  type NewTableAssignment,
} from '../../db/schema';
import type { AnySQLiteColumn } from 'drizzle-orm/sqlite-core';
import type { TenantDb } from '../../db/tenant';

/** Display name of a user id column (users are never deleted, but the id may be null). */
function nameOf(userIdColumn: AnySQLiteColumn) {
  return sql<string | null>`(SELECT u.display_name FROM ${users} u WHERE u.id = ${userIdColumn})`;
}

const SERVER_ROLES = sql.raw(TABLE_SERVER_ROLES.map((r) => `'${r}'`).join(', '));

/**
 * True when `membershipId` may be given tables in `branchId` right now: an active member
 * of this restaurant, with an active account, a role that serves tables, and access to the
 * outlet. Used both for the precise check and as an in-batch guard.
 */
export function eligibleWaiterSql(
  tdb: TenantDb,
  membershipId: string | SQL,
  branchId: string,
): SQL {
  return sql`EXISTS (
    SELECT 1 FROM ${memberships} m JOIN ${users} u ON u.id = m.user_id
    WHERE m.id = ${membershipId} AND m.tenant_id = ${tdb.tenantId}
      AND m.status = 'active' AND u.status = 'active' AND m.role IN (${SERVER_ROLES})
      AND (m.all_branches = 1 OR EXISTS (
        SELECT 1 FROM ${membershipBranches} mb
        WHERE mb.membership_id = m.id AND mb.tenant_id = m.tenant_id AND mb.branch_id = ${branchId}
      ))
  )`;
}

/** True while the table and its outlet are active. */
export function activeTableSql(tdb: TenantDb, tableId: string): SQL {
  return sql`EXISTS (
    SELECT 1 FROM ${diningTables} t JOIN ${branches} b
      ON b.id = t.branch_id AND b.tenant_id = t.tenant_id
    WHERE t.id = ${tableId} AND t.tenant_id = ${tdb.tenantId}
      AND t.status = 'active' AND b.status = 'active'
  )`;
}

/** True while every listed assignment is still active. */
export function stillActiveSql(tdb: TenantDb, assignmentIds: readonly string[]): SQL {
  return sql`(SELECT count(*) FROM ${tableAssignments}
    WHERE ${tdb.scope(
      tableAssignments.tenantId,
      inArray(tableAssignments.id, [...assignmentIds]),
      isNull(tableAssignments.releasedAt),
    )}) = ${assignmentIds.length}`;
}

function selectAssignments(tdb: TenantDb) {
  return tdb.db
    .select({
      a: tableAssignments,
      tableCode: diningTables.code,
      floorName: floors.name,
      waiterUserId: memberships.userId,
      waiterName: users.displayName,
      assignedByName: nameOf(tableAssignments.assignedByUserId),
      releasedByName: nameOf(tableAssignments.releasedByUserId),
    })
    .from(tableAssignments)
    .innerJoin(
      diningTables,
      and(
        eq(diningTables.id, tableAssignments.tableId),
        eq(diningTables.tenantId, tableAssignments.tenantId),
      ),
    )
    .innerJoin(
      floors,
      and(eq(floors.id, diningTables.floorId), eq(floors.tenantId, diningTables.tenantId)),
    )
    .innerJoin(
      memberships,
      and(
        eq(memberships.id, tableAssignments.waiterMembershipId),
        eq(memberships.tenantId, tableAssignments.tenantId),
      ),
    )
    .innerJoin(users, eq(users.id, memberships.userId));
}

export type AssignmentRow = Awaited<ReturnType<typeof listActiveInBranch>>[number];

/** Active assignments of an outlet, ordered by floor and table like the table list. */
export function listActiveInBranch(tdb: TenantDb, branchId: string) {
  return selectAssignments(tdb)
    .where(
      tdb.scope(
        tableAssignments.tenantId,
        eq(tableAssignments.branchId, branchId),
        isNull(tableAssignments.releasedAt),
      ),
    )
    .orderBy(floors.sortOrder, floors.name, diningTables.sortOrder, diningTables.code)
    .all();
}

/** A waiter's active assignments, optionally in one outlet. */
export function listActiveOfWaiter(tdb: TenantDb, membershipId: string, branchId?: string) {
  return selectAssignments(tdb)
    .where(
      tdb.scope(
        tableAssignments.tenantId,
        eq(tableAssignments.waiterMembershipId, membershipId),
        isNull(tableAssignments.releasedAt),
        branchId === undefined ? undefined : eq(tableAssignments.branchId, branchId),
      ),
    )
    .orderBy(floors.sortOrder, floors.name, diningTables.sortOrder, diningTables.code)
    .all();
}

export function findAssignment(tdb: TenantDb, id: string) {
  return selectAssignments(tdb)
    .where(tdb.scope(tableAssignments.tenantId, eq(tableAssignments.id, id)))
    .get();
}

export function findActiveForTable(tdb: TenantDb, tableId: string) {
  return tdb.db
    .select()
    .from(tableAssignments)
    .where(
      tdb.scope(
        tableAssignments.tenantId,
        eq(tableAssignments.tableId, tableId),
        isNull(tableAssignments.releasedAt),
      ),
    )
    .get();
}

/** The table's current waiter with their name, or undefined. */
export function activeWaiterOfTable(tdb: TenantDb, tableId: string) {
  return selectAssignments(tdb)
    .where(
      tdb.scope(
        tableAssignments.tenantId,
        eq(tableAssignments.tableId, tableId),
        isNull(tableAssignments.releasedAt),
      ),
    )
    .get();
}

/** A table's assignment history, newest first (UUIDv7 ids are time-ordered). */
export function history(tdb: TenantDb, tableId: string, limit: number, cursor?: string) {
  return selectAssignments(tdb)
    .where(
      tdb.scope(
        tableAssignments.tenantId,
        eq(tableAssignments.tableId, tableId),
        cursor === undefined ? undefined : lt(tableAssignments.id, cursor),
      ),
    )
    .orderBy(desc(tableAssignments.id))
    .limit(limit)
    .all();
}

/** Members who can be given tables in an outlet, with their active table count there. */
export function listEligibleWaiters(tdb: TenantDb, branchId: string) {
  const active = tdb.db
    .select({ membershipId: tableAssignments.waiterMembershipId, n: count().as('n') })
    .from(tableAssignments)
    .where(
      tdb.scope(
        tableAssignments.tenantId,
        eq(tableAssignments.branchId, branchId),
        isNull(tableAssignments.releasedAt),
      ),
    )
    .groupBy(tableAssignments.waiterMembershipId)
    .as('active');
  return tdb.db
    .select({
      membershipId: memberships.id,
      userId: memberships.userId,
      displayName: users.displayName,
      role: memberships.role,
      activeTables: sql<number>`coalesce(${active.n}, 0)`,
      busyTables: sql<number>`(SELECT count(*) FROM ${tableAssignments} a
        WHERE a.tenant_id = ${memberships.tenantId} AND a.branch_id = ${branchId}
          AND a.waiter_membership_id = ${memberships.id} AND a.released_at IS NULL
          AND EXISTS (SELECT 1 FROM ${diningSessions} s WHERE s.tenant_id = a.tenant_id
            AND s.table_id = a.table_id AND s.status = 'open'))`,
      onDuty: sql<number>`EXISTS (SELECT 1 FROM ${staffDuty} d
        WHERE d.tenant_id = ${memberships.tenantId} AND d.membership_id = ${memberships.id}
          AND d.branch_id = ${branchId})`,
    })
    .from(memberships)
    .innerJoin(users, eq(users.id, memberships.userId))
    .leftJoin(active, eq(active.membershipId, memberships.id))
    .where(
      tdb.scope(memberships.tenantId, eligibleWaiterSql(tdb, sql`${memberships.id}`, branchId)),
    )
    .orderBy(users.displayName)
    .all();
}

export function insertAssignment(tdb: TenantDb, row: Omit<NewTableAssignment, 'tenantId'>) {
  return tdb.db.insert(tableAssignments).values(tdb.row<NewTableAssignment>(row));
}

/** Which active assignments `releaseActive` ends. */
export type ReleaseScope =
  | { assignmentIds: readonly string[] }
  | { tableId: string }
  | { branchId: string }
  | { waiterMembershipId: string }
  /** Those of a member that their role and outlets no longer allow (read when it runs). */
  | { noLongerAllowedFor: string };

function scopeCondition(tdb: TenantDb, scope: ReleaseScope): SQL {
  if ('assignmentIds' in scope) return inArray(tableAssignments.id, [...scope.assignmentIds]);
  if ('tableId' in scope) return eq(tableAssignments.tableId, scope.tableId);
  if ('branchId' in scope) return eq(tableAssignments.branchId, scope.branchId);
  if ('waiterMembershipId' in scope) {
    return eq(tableAssignments.waiterMembershipId, scope.waiterMembershipId);
  }
  const membershipId = scope.noLongerAllowedFor;
  // Qualified explicitly: inside the subquery an unqualified branch_id would mean mb's.
  return and(
    eq(tableAssignments.waiterMembershipId, membershipId),
    sql`NOT EXISTS (
      SELECT 1 FROM ${memberships} m
      WHERE m.id = ${membershipId} AND m.tenant_id = ${tdb.tenantId}
        AND m.status = 'active' AND m.role IN (${SERVER_ROLES})
        AND (m.all_branches = 1 OR EXISTS (
          SELECT 1 FROM ${membershipBranches} mb
          WHERE mb.membership_id = m.id AND mb.tenant_id = m.tenant_id
            AND mb.branch_id = "table_assignments"."branch_id"
        ))
    )`,
  ) as SQL;
}

/**
 * Ends every active assignment in `scope`. Conditional on `released_at IS NULL`, so a row
 * is released once, by whichever change reaches it first.
 */
export function releaseActive(
  tdb: TenantDb,
  scope: ReleaseScope,
  reason: AssignmentReleaseReason,
  byUserId: string | null,
  now: number,
) {
  return tdb.db
    .update(tableAssignments)
    .set({ releasedAt: now, releaseReason: reason, releasedByUserId: byUserId })
    .where(
      tdb.scope(
        tableAssignments.tenantId,
        isNull(tableAssignments.releasedAt),
        scopeCondition(tdb, scope),
      ),
    );
}
