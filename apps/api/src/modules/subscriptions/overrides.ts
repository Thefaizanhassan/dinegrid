import {
  BILLING_PERIODS,
  effectivePriceMinor,
  higherPlans,
  PLAN_LIMITS,
  PLAN_PRICE_FIELD,
  planPriceFor,
  ruleAt,
  type LimitDto,
  type LimitOverrideInput,
  type PlanLimit,
  type PlanRequestDecisionInput,
  type PlanPricesDto,
  type PlanRequestDto,
  type PlanUpgradeInput,
  type PriceLineDto,
  type PriceOverrideDto,
  type PriceOverrideInput,
  type SubscriptionUsageDto,
  type UpgradeOptionDto,
} from '@dinegrid/shared';
import { and, eq, sql } from 'drizzle-orm';
import { batchAssertion, isBatchAssertionFailure } from '../../db/assert';
import type { Database } from '../../db/client';
import { isUniqueViolation } from '../../db/errors';
import { planChangeRequests, subscriptions, type SubscriptionPlan } from '../../db/schema';
import { TenantDb } from '../../db/tenant';
import { errors } from '../../lib/errors';
import { isUuid, newId } from '../../lib/id';
import { auditEntry, type AuditActor } from '../audit/service';
import * as plansRepo from '../plans/repo';
import { toPlanDto } from '../plans/service';
import * as repo from './repo';
import type { Entitlements } from './service';

/**
 * A restaurant's own price, limits and plan upgrades (D-217). Prices: append-only rows per
 * plan and billing period, the latest start not after now applies. Limits: one row per
 * limit, read by `entitlements` so every limit check uses them. Upgrades: on trial the plan
 * changes at once; a paying restaurant's request waits for the Super Admin.
 */

type PriceRow = Awaited<ReturnType<typeof repo.priceOverrides>>[number];

const TEN_YEARS_MS = 10 * 366 * 86_400_000;

function priceDto(r: PriceRow): PriceOverrideDto {
  return {
    id: r.row.id,
    planCode: r.planCode,
    billingPeriod: r.row.billingPeriod,
    kind: r.row.kind,
    value: r.row.value,
    effectiveFrom: r.row.effectiveFrom,
    reason: r.row.reason,
    createdAt: r.row.createdAt,
    createdByName: r.by,
  };
}

/**
 * Standard and actual price for each billing period of one plan. A restaurant's own price
 * always wins and is worked out from the plan's price before any discount, so an agreed
 * price never moves when the plan goes on offer (D-253); everyone else pays the plan's
 * discounted price.
 */
export function pricingFor(
  plan: SubscriptionPlan,
  rows: readonly PriceRow[],
  now: number,
): PriceLineDto[] {
  return BILLING_PERIODS.map((period) => {
    const { listMinor, payableMinor, discount } = planPriceFor(plan, period);
    const mine = rows
      .filter((r) => r.row.planId === plan.id && r.row.billingPeriod === period)
      .map((r) => ({ ...r, effectiveFrom: r.row.effectiveFrom, createdAt: r.row.createdAt }));
    const { current, upcoming } = ruleAt(mine, now);
    const own = current && current.row.kind !== 'standard' ? current : null;
    const priceOf = (rule: PriceRow['row'] | undefined) =>
      rule && rule.kind !== 'standard' ? effectivePriceMinor(listMinor, rule) : payableMinor;
    return {
      billingPeriod: period,
      currency: 'INR',
      standardMinor: listMinor,
      actualMinor: priceOf(own?.row),
      planDiscount: own ? null : discount,
      current: own ? priceDto(own) : null,
      upcoming: upcoming ? priceDto(upcoming) : null,
      upcomingMinor: upcoming ? priceOf(upcoming.row) : null,
    };
  });
}

const USED: Partial<Record<PlanLimit, keyof SubscriptionUsageDto>> = {
  maxBranches: 'branches',
  maxStaff: 'staff',
  maxTables: 'tables',
  maxMonthlyOrders: 'ordersThisMonth',
};

export function limitsFor(ent: Entitlements, used: SubscriptionUsageDto): LimitDto[] {
  const plan = ent.standardPlan;
  if (!plan) return [];
  return PLAN_LIMITS.map((limit) => {
    const own = ent.limitOverrides.find((o) => o.limitCode === limit);
    const value = own ? own.value : plan[limit];
    const key = USED[limit];
    const inUse = key ? used[key] : null;
    return {
      limit,
      planValue: plan[limit],
      value,
      overridden: own !== undefined,
      reason: own?.reason ?? null,
      used: inUse,
      remaining: value === null || inUse === null ? null : Math.max(0, value - inUse),
    };
  });
}

function requestDto(r: Awaited<ReturnType<typeof repo.planRequests>>[number]): PlanRequestDto {
  return {
    id: r.row.id,
    planCode: r.planCode,
    planName: r.planName,
    billingPeriod: r.row.billingPeriod,
    status: r.row.status,
    note: r.row.note,
    decisionNote: r.row.decisionNote,
    requestedAt: r.row.requestedAt,
    requestedByName: r.by,
    decidedAt: r.row.decidedAt,
  };
}

/** Prices, limits, price history, plan requests and the plans the restaurant can move up to. */
export async function overridesView(
  tdb: TenantDb,
  ent: Entitlements,
  used: SubscriptionUsageDto,
  now: number,
) {
  const [rows, requests, allPlans] = await Promise.all([
    repo.priceOverrides(tdb),
    repo.planRequests(tdb),
    plansRepo.listPlans(tdb.db, { publicOnly: false }),
  ]);
  const plan = ent.standardPlan;
  const upgrades: UpgradeOptionDto[] = plan
    ? higherPlans(plan.code).flatMap((code) => {
        const p = allPlans.find((x) => x.code === code);
        return p ? [{ plan: toPlanDto(p), pricing: pricingFor(p, rows, now) }] : [];
      })
    : [];
  return {
    pricing: plan ? pricingFor(plan, rows, now) : [],
    limits: limitsFor(ent, used),
    priceHistory: rows.map(priceDto),
    requests: requests.map(requestDto),
    upgrades,
  };
}

/** What this restaurant pays, or would pay, on every plan: for taking payment (D-253). */
export async function planPrices(tdb: TenantDb, now: number): Promise<PlanPricesDto[]> {
  const [rows, plans] = await Promise.all([
    repo.priceOverrides(tdb),
    plansRepo.listPlans(tdb.db, { publicOnly: false }),
  ]);
  return plans.map((p) => ({
    planCode: p.code,
    planName: p.name,
    pricing: pricingFor(p, rows, now),
  }));
}

async function tenantOf(db: Database, tenantId: string) {
  const tdb = isUuid(tenantId) ? new TenantDb(db, tenantId) : undefined;
  const current = tdb ? await repo.findCurrent(tdb) : undefined;
  if (!tdb || !current) throw errors.notFound('Subscription');
  return { tdb, current };
}

/** Super Admin: a restaurant's own price for a plan and billing period, from a date on. */
export async function setPrice(
  db: Database,
  tenantId: string,
  input: PriceOverrideInput,
  actor: AuditActor,
  now: number,
) {
  const { tdb } = await tenantOf(db, tenantId);
  const plan = await plansRepo.findPlanByCode(db, input.planCode);
  if (!plan) throw errors.validation([{ path: 'planCode', message: 'Unknown plan' }]);
  if (input.effectiveFrom > now + TEN_YEARS_MS) {
    throw errors.validation([{ path: 'effectiveFrom', message: 'Must be within ten years' }]);
  }
  const id = newId();
  await db.batch([
    repo.insertPriceOverride(tdb, {
      id,
      planId: plan.id,
      billingPeriod: input.billingPeriod,
      kind: input.kind,
      value: input.value,
      currency: 'INR',
      effectiveFrom: input.effectiveFrom,
      reason: input.reason,
      createdByUserId: actor.userId,
      createdAt: now,
    }),
    auditEntry(
      db,
      actor,
      {
        tenantId: tdb.tenantId,
        action: 'subscription.price_set',
        entityType: 'subscription',
        entityId: id,
        data: {
          plan: plan.code,
          billingPeriod: input.billingPeriod,
          kind: input.kind,
          value: input.value,
          effectiveFrom: input.effectiveFrom,
          standardMinor: plan[PLAN_PRICE_FIELD[input.billingPeriod]],
          note: input.reason,
        },
      },
      now,
    ),
  ]);
}

/** Super Admin: a restaurant's own value for a limit, unlimited, or back to the plan's. */
export async function setLimit(
  db: Database,
  tenantId: string,
  input: LimitOverrideInput,
  actor: AuditActor,
  now: number,
) {
  const { tdb, current } = await tenantOf(db, tenantId);
  const before = (await repo.limitOverrides(tdb)).find((o) => o.limitCode === input.limit);
  const value = input.mode === 'custom' ? input.value : null;
  await db.batch([
    input.mode === 'plan'
      ? repo.deleteLimitOverride(tdb, input.limit)
      : repo.upsertLimitOverride(tdb, input.limit, value, input.reason, actor.userId, now),
    auditEntry(
      db,
      actor,
      {
        tenantId: tdb.tenantId,
        action: 'subscription.limit_set',
        entityType: 'subscription',
        entityId: current.subscription.id,
        data: {
          limit: input.limit,
          planValue: current.plan[input.limit],
          from: before ? before.value : 'plan',
          to: input.mode === 'plan' ? 'plan' : value,
          note: input.reason,
        },
      },
      now,
    ),
  ]);
}

/** The subscription still names `planId` (nobody moved it meanwhile). */
function stillOnPlan(tdb: TenantDb, planId: string) {
  return batchAssertion(
    tdb.db,
    'subscription_plan_unchanged',
    sql`EXISTS (SELECT 1 FROM ${subscriptions} WHERE ${subscriptions.tenantId} = ${tdb.tenantId}
      AND ${subscriptions.planId} = ${planId})`,
  );
}

/**
 * The owner moves up a plan. On trial it applies at once (the trial goes on, now with the
 * higher plan's limits); otherwise it waits for the Super Admin, who arranges payment. A
 * plan is never marked paid from the browser.
 */
export async function requestUpgrade(
  tdb: TenantDb,
  ent: Entitlements,
  input: PlanUpgradeInput,
  actor: AuditActor & { userId: string },
  now: number,
) {
  const { subscription, standardPlan: from } = ent;
  if (!subscription || !from) throw errors.notFound('Subscription');
  if (!higherPlans(from.code).includes(input.planCode)) {
    throw errors.validation([{ path: 'planCode', message: 'Choose a plan above your own' }]);
  }
  const plan = await plansRepo.findPlanByCode(tdb.db, input.planCode);
  if (!plan) throw errors.validation([{ path: 'planCode', message: 'Unknown plan' }]);
  const onTrial = ent.status === 'trialing';
  const id = newId();
  const statements = [
    stillOnPlan(tdb, from.id),
    repo.insertPlanRequest(tdb, {
      id,
      planId: plan.id,
      fromPlanId: from.id,
      billingPeriod: input.billingPeriod,
      status: onTrial ? 'completed' : 'pending',
      note: input.note,
      decisionNote: onTrial ? 'Moved at once during the trial' : null,
      requestedByUserId: actor.userId,
      requestedAt: now,
      decidedByUserId: onTrial ? actor.userId : null,
      decidedAt: onTrial ? now : null,
    }),
    ...(onTrial ? [repo.updateSubscription(tdb, { planId: plan.id, updatedAt: now })] : []),
    auditEntry(
      tdb.db,
      actor,
      {
        tenantId: tdb.tenantId,
        action: onTrial ? 'subscription.upgraded' : 'subscription.upgrade_requested',
        entityType: 'subscription',
        entityId: subscription.id,
        data: { from: from.code, to: plan.code, billingPeriod: input.billingPeriod },
      },
      now,
    ),
  ] as const;
  try {
    await tdb.db.batch(statements);
  } catch (error) {
    if (isUniqueViolation(error, 'plan_change_requests.tenant_id')) {
      throw errors.conflict('A request for a higher plan is already waiting');
    }
    if (isBatchAssertionFailure(error)) {
      throw errors.conflict('Your plan was changed meanwhile; reload and try again');
    }
    throw error;
  }
  return { applied: onTrial };
}

/** The owner withdraws a request that is still waiting. */
export async function cancelUpgrade(
  tdb: TenantDb,
  id: string,
  actor: AuditActor & { userId: string },
  now: number,
) {
  const row = isUuid(id) ? await repo.findPlanRequest(tdb, id) : undefined;
  if (!row) throw errors.notFound('Request');
  if (row.status !== 'pending') throw errors.conflict('This request was already answered');
  const result = await repo.decidePlanRequest(tdb, id, {
    status: 'cancelled',
    decisionNote: null,
    decidedByUserId: actor.userId,
    decidedAt: now,
  });
  if (result.meta.changes !== 1) throw errors.conflict('This request was already answered');
}

/**
 * Super Admin completes (moves the restaurant to the plan, with the billing period asked
 * for if it pays) or turns down a waiting request.
 */
export async function decideUpgrade(
  db: Database,
  tenantId: string,
  requestId: string,
  input: PlanRequestDecisionInput,
  actor: AuditActor,
  now: number,
) {
  const { tdb, current } = await tenantOf(db, tenantId);
  const row = isUuid(requestId) ? await repo.findPlanRequest(tdb, requestId) : undefined;
  if (!row) throw errors.notFound('Request');
  if (row.status !== 'pending') throw errors.conflict('This request was already answered');
  const complete = input.action === 'complete';
  const target = await plansRepo.findPlan(db, row.planId);
  const pending = batchAssertion(
    db,
    'plan_request_pending',
    sql`EXISTS (SELECT 1 FROM ${planChangeRequests} WHERE ${and(
      eq(planChangeRequests.id, row.id),
      eq(planChangeRequests.status, 'pending'),
    )})`,
  );
  const paying = current.subscription.status === 'active';
  try {
    await db.batch([
      pending,
      repo.decidePlanRequest(tdb, row.id, {
        status: complete ? 'completed' : 'declined',
        decisionNote: input.note,
        decidedByUserId: actor.userId,
        decidedAt: now,
      }),
      ...(complete
        ? [
            repo.updateSubscription(tdb, {
              planId: row.planId,
              ...(paying ? { billingPeriod: row.billingPeriod } : {}),
              updatedAt: now,
            }),
          ]
        : []),
      auditEntry(
        db,
        actor,
        {
          tenantId: tdb.tenantId,
          action: 'subscription.upgrade_decided',
          entityType: 'subscription',
          entityId: current.subscription.id,
          data: {
            decision: input.action,
            from: current.plan.code,
            to: target?.code ?? null,
            billingPeriod: row.billingPeriod,
            ...(input.note ? { note: input.note } : {}),
          },
        },
        now,
      ),
    ]);
  } catch (error) {
    if (isBatchAssertionFailure(error)) throw errors.conflict('This request was already answered');
    throw error;
  }
}
