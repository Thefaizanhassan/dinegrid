import {
  BILLING_PERIODS,
  DEFAULT_SIGNUP_PLAN,
  PLAN_CODES,
  PLAN_FEATURES,
  planPriceFor,
  RELEASED_PLAN_FEATURES,
  type BillingPeriod,
  type PlanCode,
  type PlanDiscount,
  type PlanDto,
  type PlanFeature,
} from '@dinegrid/shared';
import { formatInrShort } from './format';

/**
 * How a subscription plan is shown, in one place, so the public price list, the sign-up
 * form and the subscription page always say the same thing. Every figure comes from the
 * plan the API returned (`GET /plans`); nothing here is a price of its own.
 */

export const FEATURE_LABELS: Record<PlanFeature, string> = {
  qr_ordering: 'QR table ordering',
  waiter_app: 'Waiter app',
  kitchen_display: 'Kitchen display',
  online_payments: 'Online payments',
  inventory: 'Inventory',
  loyalty: 'Customers, loyalty and coupons',
  advanced_reports: 'Reports, profit and staff performance',
  multi_branch_reports: 'Reports across all outlets',
  whatsapp_notifications: 'WhatsApp notifications',
  api_access: 'API access',
  custom_domain: 'Custom domain',
  priority_support: 'Priority support',
};

export const PERIOD_LABELS: Record<BillingPeriod, string> = {
  monthly: 'Monthly',
  quarterly: 'Quarterly',
  yearly: 'Yearly',
};

/** "per month", "per quarter", "per year". */
export const PERIOD_UNIT: Record<BillingPeriod, string> = {
  monthly: 'month',
  quarterly: 'quarter',
  yearly: 'year',
};

const PERIOD_MONTHS: Record<BillingPeriod, number> = { monthly: 1, quarterly: 3, yearly: 12 };

/** What the plan costs for one billing period, in paise, after its discount if it has one. */
export function planPrice(plan: PlanDto, period: BillingPeriod): number {
  return planPriceFor(plan, period).payableMinor;
}

/** "20% off", "₹500 off". */
export function discountText(d: PlanDiscount): string {
  return d.kind === 'percent' ? `${d.value / 100}% off` : `${formatInrShort(d.value)} off`;
}

/** What the period costs per month, rounded to the paisa. */
export function monthlyEquivalent(plan: PlanDto, period: BillingPeriod): number {
  return Math.round(planPrice(plan, period) / PERIOD_MONTHS[period]);
}

/**
 * Whole percent saved against paying monthly for as long, rounded down so it is never
 * overstated; 0 when the longer period is not cheaper.
 */
export function savingPercent(plan: PlanDto, period: BillingPeriod): number {
  return savingAgainstMonthly(planPrice(plan, 'monthly'), planPrice(plan, period), period);
}

/** The same from the two prices, for a restaurant with prices of its own. */
export function savingAgainstMonthly(
  monthlyMinor: number,
  price: number,
  period: BillingPeriod,
): number {
  const months = PERIOD_MONTHS[period];
  const monthly = monthlyMinor * months;
  if (months === 1 || monthly <= 0 || price >= monthly) return 0;
  return Math.floor(((monthly - price) * 100) / monthly);
}

/** The largest saving any plan offers for the period (for the period switch). */
export function bestSaving(plans: readonly PlanDto[], period: BillingPeriod): number {
  return Math.max(0, ...plans.map((p) => savingPercent(p, period)));
}

/**
 * What the period switch says: "up to 16% off" when paying for longer, or a discount, saves
 * something; null when neither does. Rounded down, so never overstated.
 */
export function periodOffer(plans: readonly PlanDto[], period: BillingPeriod): string | null {
  const off = plans.map((plan) => {
    const { listMinor, payableMinor } = planPriceFor(plan, period);
    return listMinor > 0 ? Math.floor(((listMinor - payableMinor) * 100) / listMinor) : 0;
  });
  const best = Math.max(bestSaving(plans, period), ...off);
  return best > 0 ? `up to ${best}% off` : null;
}

const count = new Intl.NumberFormat('en-IN');

function limit(value: number | null, one: string, many: string, unlimited: string): string {
  if (value === null) return unlimited;
  return `${count.format(value)} ${value === 1 ? one : many}`;
}

function storage(mb: number | null): string {
  if (mb === null) return 'Unlimited photo storage';
  if (mb >= 1024 && mb % 1024 === 0) return `${count.format(mb / 1024)} GB photo storage`;
  return `${count.format(mb)} MB photo storage`;
}

/** The plan's limits as short lines, in the order owners compare them. */
export function limitLines(plan: PlanDto): string[] {
  const l = plan.limits;
  return [
    limit(l.maxBranches, 'outlet', 'outlets', 'Unlimited outlets'),
    limit(l.maxStaff, 'staff member', 'staff members', 'Unlimited staff'),
    limit(l.maxTables, 'table', 'tables', 'Unlimited tables'),
    limit(l.maxMonthlyOrders, 'order a month', 'orders a month', 'Unlimited orders'),
    storage(l.maxStorageMb),
  ];
}

export type FeatureLine = {
  feature: PlanFeature;
  label: string;
  /** The plan includes it. */
  included: boolean;
  /** DineGrid delivers it today (otherwise it arrives in a later release). */
  released: boolean;
};

/** Every feature, in a fixed order, with whether the plan includes it and whether it exists yet. */
export function featureLines(plan: PlanDto): FeatureLine[] {
  return PLAN_FEATURES.map((feature) => ({
    feature,
    label: FEATURE_LABELS[feature],
    included: plan.features.includes(feature),
    released: RELEASED_PLAN_FEATURES.includes(feature),
  }));
}

/** A `?plan=` value, if it names a plan; anything else is ignored. */
export function parsePlanCode(value: string | null): PlanCode | null {
  return PLAN_CODES.find((c) => c === value) ?? null;
}

/** A `?period=` value, if it names a billing period; otherwise monthly. */
export function parsePeriod(value: string | null): BillingPeriod {
  return BILLING_PERIODS.find((p) => p === value) ?? 'monthly';
}

/**
 * The plan to show as chosen on the sign-up form: the one asked for if it is on offer,
 * otherwise the default sign-up plan if it is on offer, otherwise the first plan offered.
 * `null` only when no plan is offered at all.
 */
export function chosenPlan(plans: readonly PlanDto[], wanted: PlanCode | null): PlanCode | null {
  const offered = (code: PlanCode | null) => plans.some((p) => p.code === code);
  if (offered(wanted)) return wanted;
  if (offered(DEFAULT_SIGNUP_PLAN)) return DEFAULT_SIGNUP_PLAN;
  return plans[0]?.code ?? null;
}

/** The sign-up address for a plan and period (period only when not monthly). */
export function registerHref(code: PlanCode, period: BillingPeriod): string {
  const params = new URLSearchParams({ plan: code });
  if (period !== 'monthly') params.set('period', period);
  return `/register?${params.toString()}`;
}
