import {
  BILLING_PERIODS,
  PLAN_PRICE_FIELD,
  type PlanDiscounts,
  type PlanDiscountsInput,
  type PlanDto,
  type PlanPriceSource,
  type UpdatePlanInput,
} from '@dinegrid/shared';
import type { Database } from '../../db/client';
import type { SubscriptionPlan } from '../../db/schema';
import { errors } from '../../lib/errors';
import { isUuid } from '../../lib/id';
import { withoutUndefined } from '../../lib/object';
import { auditEntry, changes, type AuditActor } from '../audit/service';
import * as repo from './repo';

export function toPlanDto(p: SubscriptionPlan): PlanDto {
  return {
    id: p.id,
    code: p.code,
    name: p.name,
    description: p.description,
    currency: 'INR',
    priceMonthlyMinor: p.priceMonthlyMinor,
    priceQuarterlyMinor: p.priceQuarterlyMinor,
    priceYearlyMinor: p.priceYearlyMinor,
    discounts: p.discounts,
    limits: {
      maxBranches: p.maxBranches,
      maxStaff: p.maxStaff,
      maxTables: p.maxTables,
      maxMonthlyOrders: p.maxMonthlyOrders,
      maxStorageMb: p.maxStorageMb,
    },
    features: p.features,
    isPublic: p.isPublic,
    isPlaceholder: p.isPlaceholder,
  };
}

export async function listPlans(db: Database, options: { publicOnly: boolean }) {
  return (await repo.listPlans(db, options)).map(toPlanDto);
}

export async function getPlan(db: Database, id: string) {
  const plan = isUuid(id) ? await repo.findPlan(db, id) : undefined;
  if (!plan) throw errors.notFound('Plan');
  return plan;
}

/** The plan's discounts after a change: a period given as null loses its discount. */
function mergeDiscounts(current: PlanDiscounts, change: PlanDiscountsInput): PlanDiscounts {
  const next: PlanDiscounts = {};
  for (const period of BILLING_PERIODS) {
    const discount = period in change ? change[period] : current[period];
    if (discount) next[period] = discount;
  }
  return next;
}

/** An amount off may not be more than the price it comes off, whichever of them changed. */
function refuseTooMuchOff(plan: PlanPriceSource) {
  const fields = BILLING_PERIODS.filter((period) => {
    const d = plan.discounts[period];
    return d?.kind === 'amount' && d.value > plan[PLAN_PRICE_FIELD[period]];
  }).map((period) => ({
    path: `discounts.${period}.value`,
    message: 'More than the price it comes off',
  }));
  if (fields.length > 0) throw errors.validation(fields);
}

/** Super Admin edits a plan. Existing subscriptions follow the plan's new values at once. */
export async function updatePlan(
  db: Database,
  id: string,
  input: UpdatePlanInput,
  actor: AuditActor,
  now: number,
) {
  const current = await getPlan(db, id);
  const { limits, discounts, ...rest } = input;
  const patch = {
    ...withoutUndefined(rest),
    ...withoutUndefined(limits ?? {}),
    ...(discounts ? { discounts: mergeDiscounts(current.discounts, discounts) } : {}),
  };
  refuseTooMuchOff({ ...current, ...patch });
  const diff = changes(current, patch);
  if (Object.keys(diff).length === 0) return toPlanDto(current);
  await db.batch([
    repo.updatePlan(db, id, { ...patch, updatedAt: now }),
    auditEntry(
      db,
      actor,
      {
        tenantId: null,
        action: 'plan.updated',
        entityType: 'plan',
        entityId: id,
        data: { code: current.code, changes: diff },
      },
      now,
    ),
  ]);
  return toPlanDto(await getPlan(db, id));
}
