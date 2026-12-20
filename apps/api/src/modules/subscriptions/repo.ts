import type { PlanLimit } from '@dinegrid/shared';
import { and, desc, eq, sql } from 'drizzle-orm';
import { alias } from 'drizzle-orm/sqlite-core';
import {
  branches,
  diningTables,
  invitations,
  memberships,
  orders,
  planChangeRequests,
  subscriptionLimitOverrides,
  subscriptionPlans,
  subscriptionPriceOverrides,
  subscriptions,
  users,
  type NewSubscription,
  type PlanChangeRequest,
  type PriceOverride,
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
 * holds a seat until it is accepted, revoked or expires). `except` leaves out the open
 * invitations that a new one for the same person (phone or email) replaces.
 */
export function staffSeatCountSql(
  tdb: TenantDb,
  now: number,
  except?: { phoneE164: string; email: string | null },
) {
  const replaced = except
    ? sql`AND NOT (${invitations.phoneE164} IS ${except.phoneE164}
        OR (${except.email} IS NOT NULL AND ${invitations.email} IS ${except.email}))`
    : sql``;
  return sql`(${activeMemberCountSql(tdb)} + (SELECT count(*) FROM ${invitations}
    WHERE ${invitations.tenantId} = ${tdb.tenantId} AND ${invitations.status} = 'pending'
      AND ${invitations.expiresAt} > ${now} ${replaced}))`;
}

export async function countOf(tdb: TenantDb, expression: ReturnType<typeof sql>) {
  const row = await tdb.db.get<{ n: number }>(sql`SELECT ${expression} AS n`);
  return row?.n ?? 0;
}

/** Every price change for the restaurant, with its plan code and who made it (D-217). */
export function priceOverrides(tdb: TenantDb) {
  return tdb.db
    .select({
      row: subscriptionPriceOverrides,
      planCode: subscriptionPlans.code,
      by: users.displayName,
    })
    .from(subscriptionPriceOverrides)
    .innerJoin(subscriptionPlans, eq(subscriptionPlans.id, subscriptionPriceOverrides.planId))
    .leftJoin(users, eq(users.id, subscriptionPriceOverrides.createdByUserId))
    .where(tdb.scope(subscriptionPriceOverrides.tenantId))
    .orderBy(
      desc(subscriptionPriceOverrides.effectiveFrom),
      desc(subscriptionPriceOverrides.createdAt),
    )
    .all();
}

export function insertPriceOverride(tdb: TenantDb, row: Omit<PriceOverride, 'tenantId'>) {
  return tdb.db.insert(subscriptionPriceOverrides).values(tdb.row(row));
}

export function limitOverrides(tdb: TenantDb) {
  return tdb.db
    .select()
    .from(subscriptionLimitOverrides)
    .where(tdb.scope(subscriptionLimitOverrides.tenantId))
    .all();
}

export function upsertLimitOverride(
  tdb: TenantDb,
  limit: PlanLimit,
  value: number | null,
  reason: string,
  userId: string | null,
  now: number,
) {
  return tdb.db
    .insert(subscriptionLimitOverrides)
    .values(
      tdb.row<typeof subscriptionLimitOverrides.$inferInsert>({
        limitCode: limit,
        value,
        reason,
        updatedByUserId: userId,
        updatedAt: now,
      }),
    )
    .onConflictDoUpdate({
      target: [subscriptionLimitOverrides.tenantId, subscriptionLimitOverrides.limitCode],
      set: { value, reason, updatedByUserId: userId, updatedAt: now },
    });
}

export function deleteLimitOverride(tdb: TenantDb, limit: PlanLimit) {
  return tdb.db
    .delete(subscriptionLimitOverrides)
    .where(
      and(
        tdb.scope(subscriptionLimitOverrides.tenantId),
        eq(subscriptionLimitOverrides.limitCode, limit),
      ),
    );
}

const requester = alias(users, 'requester');

/** Requests for a higher plan, newest first. */
export function planRequests(tdb: TenantDb, limit = 20) {
  return tdb.db
    .select({
      row: planChangeRequests,
      planCode: subscriptionPlans.code,
      planName: subscriptionPlans.name,
      by: requester.displayName,
    })
    .from(planChangeRequests)
    .innerJoin(subscriptionPlans, eq(subscriptionPlans.id, planChangeRequests.planId))
    .leftJoin(requester, eq(requester.id, planChangeRequests.requestedByUserId))
    .where(tdb.scope(planChangeRequests.tenantId))
    .orderBy(desc(planChangeRequests.requestedAt))
    .limit(limit)
    .all();
}

export function findPlanRequest(tdb: TenantDb, id: string) {
  return tdb.db
    .select()
    .from(planChangeRequests)
    .where(and(tdb.scope(planChangeRequests.tenantId), eq(planChangeRequests.id, id)))
    .get();
}

export function insertPlanRequest(tdb: TenantDb, row: Omit<PlanChangeRequest, 'tenantId'>) {
  return tdb.db.insert(planChangeRequests).values(tdb.row(row));
}

/** Decides a pending request; changes nothing if it was decided meanwhile. */
export function decidePlanRequest(
  tdb: TenantDb,
  id: string,
  set: Pick<PlanChangeRequest, 'status' | 'decisionNote' | 'decidedByUserId' | 'decidedAt'>,
) {
  return tdb.db
    .update(planChangeRequests)
    .set(set)
    .where(
      and(
        tdb.scope(planChangeRequests.tenantId),
        eq(planChangeRequests.id, id),
        eq(planChangeRequests.status, 'pending'),
      ),
    );
}
