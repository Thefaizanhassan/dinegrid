import { z } from 'zod';
import {
  BILLING_PERIODS,
  PLAN_CODES,
  PLAN_LIMITS,
  type BillingPeriod,
  type PlanCode,
  type PlanDiscount,
  type PlanDto,
  type PlanLimit,
} from './subscriptions';

/**
 * A restaurant's own price and limits (D-217). The Super Admin may change what one
 * restaurant pays for a billing period from a date on, and give it more or fewer outlets,
 * staff seats or other limits than its plan. The plan's standard price is always kept and
 * shown beside the price the restaurant actually pays. Money: integer paise; percentages:
 * basis points (1% = 100).
 */

/** `standard` ends an earlier change: from its date on the plan's price applies again. */
export const PRICE_OVERRIDE_KINDS = [
  'standard',
  'custom',
  'discount_percent',
  'discount_amount',
  'increase_percent',
  'increase_amount',
] as const;
export type PriceOverrideKind = (typeof PRICE_OVERRIDE_KINDS)[number];

export const PRICE_OVERRIDE_LABELS: Record<PriceOverrideKind, string> = {
  standard: 'Standard price',
  custom: 'Custom price',
  discount_percent: 'Discount (%)',
  discount_amount: 'Discount (amount)',
  increase_percent: 'Increase (%)',
  increase_amount: 'Increase (amount)',
};

export const MAX_DISCOUNT_BPS = 10_000;
export const MAX_INCREASE_BPS = 100_000;
const MAX_MINOR = 100_000_000_00;

export const priceOverrideSchema = z
  .strictObject({
    /** A price is agreed for one plan: after a change of plan it no longer applies. */
    planCode: z.enum(PLAN_CODES),
    billingPeriod: z.enum(BILLING_PERIODS),
    kind: z.enum(PRICE_OVERRIDE_KINDS),
    /** Paise for `custom` and the `_amount` kinds, basis points for `_percent`, null for `standard`. */
    value: z.number().int().min(0).max(MAX_MINOR).nullable(),
    /** From when it applies (epoch ms). May be in the past or the future. */
    effectiveFrom: z.number().int().positive(),
    reason: z.string().trim().min(1).max(500),
  })
  .superRefine((v, ctx) => {
    const bad = (message: string) => ctx.addIssue({ code: 'custom', path: ['value'], message });
    if (v.kind === 'standard') {
      if (v.value !== null) bad('Leave the value empty for the standard price');
      return;
    }
    if (v.value === null) return bad('Enter a value');
    if (v.kind !== 'custom' && v.value < 1) bad('Must be more than zero');
    if (v.kind === 'discount_percent' && v.value > MAX_DISCOUNT_BPS) bad('At most 100%');
    if (v.kind === 'increase_percent' && v.value > MAX_INCREASE_BPS) bad('At most 1000%');
  });
export type PriceOverrideInput = z.infer<typeof priceOverrideSchema>;

export type PriceRule = { kind: PriceOverrideKind; value: number | null };

/** What a restaurant pays for one period: never below zero, rounded to the paisa. */
export function effectivePriceMinor(standardMinor: number, rule: PriceRule | null): number {
  if (!rule || rule.kind === 'standard' || rule.value === null) return standardMinor;
  const share = Math.round((standardMinor * rule.value) / 10_000);
  switch (rule.kind) {
    case 'custom':
      return rule.value;
    case 'discount_percent':
      return Math.max(0, standardMinor - share);
    case 'discount_amount':
      return Math.max(0, standardMinor - rule.value);
    case 'increase_percent':
      return standardMinor + share;
    case 'increase_amount':
      return standardMinor + rule.value;
  }
}

/** The rule in force at `now` (latest start not after now) and the next one to start. */
export function ruleAt<T extends { effectiveFrom: number; createdAt: number }>(
  rules: readonly T[],
  now: number,
): { current: T | null; upcoming: T | null } {
  const sorted = [...rules].sort(
    (a, b) => a.effectiveFrom - b.effectiveFrom || a.createdAt - b.createdAt,
  );
  let current: T | null = null;
  let upcoming: T | null = null;
  for (const r of sorted) {
    if (r.effectiveFrom <= now) current = r;
    else if (!upcoming) upcoming = r;
  }
  return { current, upcoming };
}

/** Limits a restaurant can be given its own value for (all plan limits). */
export const LIMIT_LABELS: Record<PlanLimit, string> = {
  maxBranches: 'Outlets',
  maxStaff: 'Staff seats',
  maxTables: 'Tables',
  maxMonthlyOrders: 'Orders a month',
  maxStorageMb: 'Storage (MB)',
};

export const LIMIT_MODES = ['plan', 'unlimited', 'custom'] as const;
export type LimitMode = (typeof LIMIT_MODES)[number];

export const limitOverrideSchema = z
  .strictObject({
    limit: z.enum(PLAN_LIMITS),
    mode: z.enum(LIMIT_MODES),
    value: z.number().int().min(1).max(100_000_000).nullable(),
    reason: z.string().trim().min(1).max(500),
  })
  .superRefine((v, ctx) => {
    if (v.mode === 'custom' && v.value === null) {
      ctx.addIssue({ code: 'custom', path: ['value'], message: 'Enter a number' });
    }
    if (v.mode !== 'custom' && v.value !== null) {
      ctx.addIssue({ code: 'custom', path: ['value'], message: 'Leave it empty' });
    }
  });
export type LimitOverrideInput = z.infer<typeof limitOverrideSchema>;

/** The owner asks for a higher plan. */
export const planUpgradeSchema = z.strictObject({
  planCode: z.enum(PLAN_CODES),
  billingPeriod: z.enum(BILLING_PERIODS),
  note: z.string().trim().max(500).nullable(),
});
export type PlanUpgradeInput = z.infer<typeof planUpgradeSchema>;

export const PLAN_REQUEST_STATUSES = ['pending', 'completed', 'declined', 'cancelled'] as const;
export type PlanRequestStatus = (typeof PLAN_REQUEST_STATUSES)[number];

export const planRequestDecisionSchema = z
  .strictObject({
    action: z.enum(['complete', 'decline']),
    note: z.string().trim().max(500).nullable(),
  })
  .refine((v) => v.action === 'complete' || (v.note !== null && v.note.length > 0), {
    path: ['note'],
    message: 'Say why it is turned down',
  });
export type PlanRequestDecisionInput = z.infer<typeof planRequestDecisionSchema>;

export type PriceOverrideDto = {
  id: string;
  planCode: PlanCode;
  billingPeriod: BillingPeriod;
  kind: PriceOverrideKind;
  value: number | null;
  effectiveFrom: number;
  reason: string;
  createdAt: number;
  createdByName: string | null;
};

export type PriceLineDto = {
  billingPeriod: BillingPeriod;
  currency: 'INR';
  /** The plan's price before any discount. */
  standardMinor: number;
  actualMinor: number;
  /** The plan's own discount, when it is what this restaurant pays by (D-253). */
  planDiscount: PlanDiscount | null;
  current: PriceOverrideDto | null;
  upcoming: PriceOverrideDto | null;
  upcomingMinor: number | null;
};

export type LimitDto = {
  limit: PlanLimit;
  planValue: number | null;
  /** What applies: the restaurant's own value if set, else the plan's. Null = unlimited. */
  value: number | null;
  overridden: boolean;
  reason: string | null;
  /** In use now; null where it is not counted here (storage). */
  used: number | null;
  /** Left before the limit; null when unlimited or not counted. */
  remaining: number | null;
};

export type PlanRequestDto = {
  id: string;
  planCode: PlanCode;
  planName: string;
  billingPeriod: BillingPeriod;
  status: PlanRequestStatus;
  note: string | null;
  decisionNote: string | null;
  requestedAt: number;
  requestedByName: string | null;
  decidedAt: number | null;
};

/** Plans the restaurant can move up to (ranked above its own), with its own prices. */
/** What one restaurant pays on a plan it may or may not be on (Super Admin, D-253). */
export type PlanPricesDto = { planCode: PlanCode; planName: string; pricing: PriceLineDto[] };

export type UpgradeOptionDto = { plan: PlanDto; pricing: PriceLineDto[] };

/** Plans ranked above `current` in `PLAN_CODES` order. */
export function higherPlans(current: PlanCode): PlanCode[] {
  return PLAN_CODES.slice(PLAN_CODES.indexOf(current) + 1);
}
