import {
  effectiveSubscriptionStatus,
  graceEndsAt,
  isSubscriptionUsable,
  monthStartIst,
  type EffectiveSubscriptionStatus,
  type PlanFeature,
  type PlanLimit,
  type SubscriptionDto,
  type SubscriptionUsageDto,
} from '@dinegrid/shared';
import type { SQL } from 'drizzle-orm';
import { sql } from 'drizzle-orm';
import { batchAssertion, isBatchAssertionFailure } from '../../db/assert';
import type { LimitOverride, Subscription, SubscriptionPlan } from '../../db/schema';
import type { TenantDb } from '../../db/tenant';
import { errors } from '../../lib/errors';
import { toPlanDto } from '../plans/service';
import { overridesView } from './overrides';
import * as repo from './repo';

export type Entitlements = {
  subscription: Subscription | undefined;
  /**
   * The plan with the restaurant's own limits applied (D-217): every limit check reads
   * these. `standardPlan` is the plan as sold.
   */
  plan: SubscriptionPlan | undefined;
  standardPlan: SubscriptionPlan | undefined;
  limitOverrides: LimitOverride[];
  status: EffectiveSubscriptionStatus;
  usable: boolean;
};

/** The plan with a restaurant's own limit values in place of the plan's. */
export function withLimitOverrides(
  plan: SubscriptionPlan,
  overrides: readonly LimitOverride[],
): SubscriptionPlan {
  const out = { ...plan };
  for (const o of overrides) out[o.limitCode] = o.value;
  return out;
}

export async function entitlements(
  tdb: TenantDb,
  now: number,
  tenantStatus?: string,
): Promise<Entitlements> {
  const [current, overrides] = await Promise.all([repo.findCurrent(tdb), repo.limitOverrides(tdb)]);
  const status = effectiveSubscriptionStatus(current?.subscription, now, tenantStatus);
  return {
    subscription: current?.subscription,
    plan: current ? withLimitOverrides(current.plan, overrides) : undefined,
    standardPlan: current?.plan,
    limitOverrides: overrides,
    status,
    usable: isSubscriptionUsable(status),
  };
}

/**
 * 403 FEATURE_NOT_IN_PLAN unless the restaurant's plan includes `feature`. Reads check this
 * too, so a feature the plan lacks is closed on the server, not only hidden in the console.
 */
export async function requireFeature(tdb: TenantDb, now: number, feature: PlanFeature) {
  const ent = await entitlements(tdb, now);
  if (!ent.plan?.features.includes(feature)) throw errors.featureNotInPlan(feature);
  return ent;
}

/** Whether the restaurant's plan includes `feature`, for paths that answer without a 403. */
export async function planIncludes(tdb: TenantDb, now: number, feature: PlanFeature) {
  const ent = await entitlements(tdb, now);
  return ent.plan?.features.includes(feature) ?? false;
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
export async function staffSeatCapacity(
  tdb: TenantDb,
  now: number,
  replacing?: { phoneE164: string; email: string | null },
) {
  const ent = await requireUsable(tdb, now);
  return capacity(tdb, 'maxStaff', ent.plan.maxStaff, repo.staffSeatCountSql(tdb, now, replacing));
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
  const { subscription: s, standardPlan: plan } = ent;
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

/** What the restaurant (and the Super Admin, for one restaurant) sees about its subscription. */
export async function subscriptionView(tdb: TenantDb, now: number, tenantStatus: string) {
  const [ent, used] = await Promise.all([entitlements(tdb, now, tenantStatus), usage(tdb, now)]);
  return {
    subscription: toSubscriptionDto(ent),
    status: ent.status,
    usage: used,
    ...(await overridesView(tdb, ent, used, now)),
  };
}
