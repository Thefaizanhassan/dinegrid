import {
  effectiveSubscriptionStatus,
  graceEndsAt,
  isSubscriptionUsable,
  monthStartIst,
  type EffectiveSubscriptionStatus,
  type PlanLimit,
  type SubscriptionDto,
  type SubscriptionUsageDto,
} from '@dinegrid/shared';
import type { SQL } from 'drizzle-orm';
import { sql } from 'drizzle-orm';
import { batchAssertion, isBatchAssertionFailure } from '../../db/assert';
import type { Subscription, SubscriptionPlan } from '../../db/schema';
import type { TenantDb } from '../../db/tenant';
import { errors } from '../../lib/errors';
import { toPlanDto } from '../plans/service';
import * as repo from './repo';

export type Entitlements = {
  subscription: Subscription | undefined;
  plan: SubscriptionPlan | undefined;
  status: EffectiveSubscriptionStatus;
  usable: boolean;
};

export async function entitlements(
  tdb: TenantDb,
  now: number,
  tenantStatus?: string,
): Promise<Entitlements> {
  const current = await repo.findCurrent(tdb);
  const status = effectiveSubscriptionStatus(current?.subscription, now, tenantStatus);
  return {
    subscription: current?.subscription,
    plan: current?.plan,
    status,
    usable: isSubscriptionUsable(status),
  };
}

/** Entitlements, or 402 SUBSCRIPTION_INACTIVE when the restaurant may not make changes. */
export async function requireUsable(tdb: TenantDb, now: number) {
  const ent = await entitlements(tdb, now);
  if (!ent.usable || !ent.plan) throw errors.subscriptionInactive(ent.status);
  return { ...ent, plan: ent.plan };
}

/**
 * A capacity check for one plan limit: checks now (for a precise error) and returns a
 * batch statement that re-checks inside the batch, so concurrent requests cannot together
 * exceed the limit. Put `guard` first in the batch; when the batch fails, call
 * `rethrowLimit(error)`, which turns a failed guard into PLAN_LIMIT_REACHED.
 */
export type Capacity = {
  guard: ReturnType<typeof batchAssertion> | undefined;
  rethrowLimit: (error: unknown) => void;
};

async function capacity(
  tdb: TenantDb,
  limit: PlanLimit,
  max: number | null,
  used: SQL,
  adding = 1,
): Promise<Capacity> {
  const rethrowLimit = (error: unknown) => {
    if (isBatchAssertionFailure(error) && max !== null) {
      throw errors.planLimitReached(limit, max, max);
    }
  };
  if (max === null) return { guard: undefined, rethrowLimit };
  const count = await repo.countOf(tdb, used);
  if (count + adding > max) throw errors.planLimitReached(limit, max, count);
  return {
    guard: batchAssertion(tdb.db, `plan_limit:${limit}`, sql`${used} + ${adding} <= ${max}`),
    rethrowLimit,
  };
}

/** Room for one more outlet (create, restore). */
export async function branchCapacity(tdb: TenantDb, now: number) {
  const ent = await requireUsable(tdb, now);
  return capacity(tdb, 'maxBranches', ent.plan.maxBranches, repo.branchCountSql(tdb));
}

/** Room for one more table (create, restore). */
export async function tableCapacity(tdb: TenantDb, now: number) {
  const ent = await requireUsable(tdb, now);
  return capacity(tdb, 'maxTables', ent.plan.maxTables, repo.tableCountSql(tdb));
}

/** Room for one more staff seat (invite, enable). */
export async function staffSeatCapacity(tdb: TenantDb, now: number, exceptEmail?: string) {
  const ent = await requireUsable(tdb, now);
  return capacity(
    tdb,
    'maxStaff',
    ent.plan.maxStaff,
    repo.staffSeatCountSql(tdb, now, exceptEmail),
  );
}

/**
 * Room for an invited person to join. Their invitation already holds a seat, so only
 * active members are counted here.
 */
export async function joinCapacity(tdb: TenantDb, now: number) {
  const ent = await requireUsable(tdb, now);
  return capacity(tdb, 'maxStaff', ent.plan.maxStaff, repo.activeMemberCountSql(tdb));
}

/**
 * Room for one more guest order this calendar month (India time). The caller has checked
 * that the subscription is usable and passes its plan.
 */
export async function orderCapacity(tdb: TenantDb, plan: SubscriptionPlan, now: number) {
  return capacity(
    tdb,
    'maxMonthlyOrders',
    plan.maxMonthlyOrders,
    repo.orderCountSinceSql(tdb, monthStartIst(now)),
  );
}

export async function usage(tdb: TenantDb, now: number): Promise<SubscriptionUsageDto> {
  const [branches, staff, tables, ordersThisMonth] = await Promise.all([
    repo.countOf(tdb, repo.branchCountSql(tdb)),
    repo.countOf(tdb, repo.staffSeatCountSql(tdb, now)),
    repo.countOf(tdb, repo.tableCountSql(tdb)),
    repo.countOf(tdb, repo.orderCountSinceSql(tdb, monthStartIst(now))),
  ]);
  return { branches, staff, tables, ordersThisMonth };
}

export function toSubscriptionDto(ent: Entitlements): SubscriptionDto | null {
  const { subscription: s, plan } = ent;
  if (!s || !plan) return null;
  return {
    plan: toPlanDto(plan),
    status: ent.status,
    storedStatus: s.status,
    billingPeriod: s.billingPeriod,
    trialEndsAt: s.trialEndsAt,
    currentPeriodEnd: s.currentPeriodEnd,
    graceEndsAt: graceEndsAt(s),
    usable: ent.usable,
  };
}

/** What the restaurant sees on its subscription page. */
export async function subscriptionView(tdb: TenantDb, now: number, tenantStatus: string) {
  const [ent, used] = await Promise.all([entitlements(tdb, now, tenantStatus), usage(tdb, now)]);
  return { subscription: toSubscriptionDto(ent), status: ent.status, usage: used };
}
