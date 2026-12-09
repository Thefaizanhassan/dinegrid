import { eq, sql } from 'drizzle-orm';
import {
  branches,
  diningTables,
  invitations,
  memberships,
  orders,
  subscriptionPlans,
  subscriptions,
  type NewSubscription,
} from '../../db/schema';
import type { TenantDb } from '../../db/tenant';

export function findCurrent(tdb: TenantDb) {
  return tdb.db
    .select({ subscription: subscriptions, plan: subscriptionPlans })
    .from(subscriptions)
    .innerJoin(subscriptionPlans, eq(subscriptionPlans.id, subscriptions.planId))
    .where(tdb.scope(subscriptions.tenantId))
    .get();
}

export function insertSubscription(tdb: TenantDb, row: Omit<NewSubscription, 'tenantId'>) {
  return tdb.db.insert(subscriptions).values(tdb.row(row));
}

export function updateSubscription(
  tdb: TenantDb,
  patch: Partial<Omit<NewSubscription, 'id' | 'tenantId' | 'createdAt'>>,
) {
  return tdb.db.update(subscriptions).set(patch).where(tdb.scope(subscriptions.tenantId));
}

/** SQL: outlets that count against the plan (not archived). */
export function branchCountSql(tdb: TenantDb) {
  return sql`(SELECT count(*) FROM ${branches} WHERE ${branches.tenantId} = ${tdb.tenantId}
    AND ${branches.status} <> 'archived')`;
}

/** SQL: tables that count against the plan (not archived), across all outlets. */
export function tableCountSql(tdb: TenantDb) {
  return sql`(SELECT count(*) FROM ${diningTables} WHERE ${diningTables.tenantId} = ${tdb.tenantId}
    AND ${diningTables.status} <> 'archived')`;
}

/** SQL: orders placed since `since` (all statuses), across all outlets. */
export function orderCountSinceSql(tdb: TenantDb, since: number) {
  return sql`(SELECT count(*) FROM ${orders} WHERE ${orders.tenantId} = ${tdb.tenantId}
    AND ${orders.placedAt} >= ${since})`;
}

/** SQL: active members. */
export function activeMemberCountSql(tdb: TenantDb) {
  return sql`(SELECT count(*) FROM ${memberships} WHERE ${memberships.tenantId} = ${tdb.tenantId}
    AND ${memberships.status} = 'active')`;
}

/**
 * SQL: staff seats in use — active members plus open, unexpired invitations (an invitation
 * holds a seat until it is accepted, revoked or expires). `exceptEmail` leaves out the open
 * invitation that a new one for the same email replaces.
 */
export function staffSeatCountSql(tdb: TenantDb, now: number, exceptEmail?: string) {
  return sql`(${activeMemberCountSql(tdb)} + (SELECT count(*) FROM ${invitations}
    WHERE ${invitations.tenantId} = ${tdb.tenantId} AND ${invitations.status} = 'pending'
      AND ${invitations.expiresAt} > ${now}
      ${exceptEmail === undefined ? sql`` : sql`AND ${invitations.email} <> ${exceptEmail}`}))`;
}

export async function countOf(tdb: TenantDb, expression: ReturnType<typeof sql>) {
  const row = await tdb.db.get<{ n: number }>(sql`SELECT ${expression} AS n`);
  return row?.n ?? 0;
}
