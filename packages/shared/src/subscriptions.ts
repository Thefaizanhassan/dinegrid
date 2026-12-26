import { z } from 'zod';

/**
 * Plans, subscriptions and entitlements (Task 1.10).
 *
 * Prices are integer minor units (paise). The seeded prices and limits are PLACEHOLDERS
 * until the owner supplies real ones; the Super Admin can change them without a deploy.
 */

export const PLAN_CODES = ['starter', 'professional', 'enterprise'] as const;
export type PlanCode = (typeof PLAN_CODES)[number];

export const BILLING_PERIODS = ['monthly', 'quarterly', 'yearly'] as const;
export type BillingPeriod = (typeof BILLING_PERIODS)[number];

/**
 * Feature flags a plan can include. Phase 1 only records them; each is enforced by the
 * module that implements it, in its phase.
 */
export const PLAN_FEATURES = [
  'qr_ordering',
  'waiter_app',
  'kitchen_display',
  'online_payments',
  'inventory',
  'loyalty',
  'advanced_reports',
  'multi_branch_reports',
  'whatsapp_notifications',
  'api_access',
  'custom_domain',
  'priority_support',
] as const;
export type PlanFeature = (typeof PLAN_FEATURES)[number];

/**
 * Plan features that DineGrid actually delivers today. The others are recorded on plans
 * but arrive in later phases; screens that list a plan's features (the public price list,
 * sign-up, the subscription page) mark them as coming later instead of promising them.
 */
export const RELEASED_PLAN_FEATURES: readonly PlanFeature[] = [
  'qr_ordering',
  'waiter_app',
  'kitchen_display',
  // Task 4.5: guests pay through the restaurant's own Razorpay account.
  'online_payments',
  // Phase 5: ingredients, recipes, stock use, counts, purchase orders and food cost.
  'inventory',
  // Phase 6: customers, loyalty points and coupons.
  'loyalty',
  // Phase 7: sales, profit, operations and staff reports; all outlets at once.
  'advanced_reports',
  'multi_branch_reports',
];

/** Limits; `null` means unlimited. Enforced so far: branches, staff, storage, tables, monthly orders. */
export const PLAN_LIMITS = [
  'maxBranches',
  'maxStaff',
  'maxTables',
  'maxMonthlyOrders',
  'maxStorageMb',
] as const;
export type PlanLimit = (typeof PLAN_LIMITS)[number];
export type PlanLimits = Record<PlanLimit, number | null>;

/** What a stored subscription says. */
export const SUBSCRIPTION_STATUSES = ['trialing', 'active'] as const;
export type SubscriptionStatus = (typeof SUBSCRIPTION_STATUSES)[number];

/** What it means now, from its dates and the restaurant's status. */
export const EFFECTIVE_SUBSCRIPTION_STATUSES = [
  'trialing',
  'active',
  'grace',
  'expired',
  'suspended',
  'none',
] as const;
export type EffectiveSubscriptionStatus = (typeof EFFECTIVE_SUBSCRIPTION_STATUSES)[number];

/** Assumptions until the owner decides (docs/decisions.md D-063). */
export const TRIAL_DAYS = 14;
export const GRACE_DAYS = 7;
export const DEFAULT_SIGNUP_PLAN: PlanCode = 'starter';
const DAY_MS = 86_400_000;

export type SubscriptionDates = {
  status: SubscriptionStatus;
  trialEndsAt: number | null;
  currentPeriodEnd: number | null;
};

/** When the paid-for (or trial) time ends, before grace. */
export function subscriptionEndsAt(sub: SubscriptionDates): number | null {
  return sub.status === 'trialing' ? sub.trialEndsAt : sub.currentPeriodEnd;
}

/**
 * The effective status. `grace` keeps everything working for GRACE_DAYS after the end
 * so a late renewal does not stop a restaurant mid-service; `expired` blocks changes.
 */
export function effectiveSubscriptionStatus(
  sub: SubscriptionDates | null | undefined,
  now: number,
  tenantStatus?: string,
): EffectiveSubscriptionStatus {
  if (tenantStatus === 'suspended') return 'suspended';
  if (!sub) return 'none';
  const end = subscriptionEndsAt(sub);
  if (end === null) return 'expired';
  if (now < end) return sub.status;
  if (now < end + GRACE_DAYS * DAY_MS) return 'grace';
  return 'expired';
}

/** Whether the restaurant may create or change things. Reads are always allowed. */
export function isSubscriptionUsable(status: EffectiveSubscriptionStatus): boolean {
  return status === 'trialing' || status === 'active' || status === 'grace';
}

const minorUnits = z.number().int().min(0).max(100_000_000_00);
const limit = (max: number) => z.number().int().min(1).max(max).nullable();

export const planLimitsSchema = z.strictObject({
  maxBranches: limit(10_000),
  maxStaff: limit(100_000),
  maxTables: limit(100_000),
  maxMonthlyOrders: limit(100_000_000),
  maxStorageMb: limit(10_000_000),
});

/**
 * A discount on a plan's price for one billing period (D-253): `percent` in basis points
 * (1% = 100), `amount` in paise. It applies to every restaurant on the plan that has no
 * price of its own (D-217) and shows on the public price list. A plan without one is sold
 * at its list price.
 */
export const PLAN_DISCOUNT_KINDS = ['percent', 'amount'] as const;
export type PlanDiscountKind = (typeof PLAN_DISCOUNT_KINDS)[number];
export type PlanDiscount = { kind: PlanDiscountKind; value: number };
export type PlanDiscounts = Partial<Record<BillingPeriod, PlanDiscount>>;

export const planDiscountSchema = z
  .strictObject({ kind: z.enum(PLAN_DISCOUNT_KINDS), value: minorUnits })
  .superRefine((v, ctx) => {
    const bad = (message: string) => ctx.addIssue({ code: 'custom', path: ['value'], message });
    if (v.value < 1) bad('Must be more than zero');
    if (v.kind === 'percent' && v.value > 10_000) bad('At most 100%');
  });

/** Periods given are changed (`null` takes the discount off); the others stay as they are. */
export const planDiscountsSchema = z
  .strictObject({
    monthly: planDiscountSchema.nullable(),
    quarterly: planDiscountSchema.nullable(),
    yearly: planDiscountSchema.nullable(),
  })
  .partial();
export type PlanDiscountsInput = z.infer<typeof planDiscountsSchema>;

/** A price after a discount: never below zero, rounded to the paisa. */
export function discountedMinor(listMinor: number, discount: PlanDiscount | null | undefined) {
  if (!discount) return listMinor;
  const off =
    discount.kind === 'percent'
      ? Math.round((listMinor * discount.value) / 10_000)
      : discount.value;
  return Math.max(0, listMinor - off);
}

export const PLAN_PRICE_FIELD = {
  monthly: 'priceMonthlyMinor',
  quarterly: 'priceQuarterlyMinor',
  yearly: 'priceYearlyMinor',
} as const satisfies Record<BillingPeriod, string>;

export type PlanPriceSource = Record<(typeof PLAN_PRICE_FIELD)[BillingPeriod], number> & {
  discounts: PlanDiscounts;
};

export type PlanPrice = {
  /** The plan's price before any discount. */
  listMinor: number;
  /** What a restaurant without a price of its own pays. */
  payableMinor: number;
  discount: PlanDiscount | null;
};

/** One plan's price for one billing period. Every screen and the server use this one. */
export function planPriceFor(plan: PlanPriceSource, period: BillingPeriod): PlanPrice {
  const listMinor = plan[PLAN_PRICE_FIELD[period]];
  const discount = plan.discounts[period] ?? null;
  return { listMinor, payableMinor: discountedMinor(listMinor, discount), discount };
}

/** Super Admin edits a plan. Every field optional; at least one required. */
export const updatePlanSchema = z
  .strictObject({
    name: z.string().trim().min(1).max(60),
    description: z.string().trim().max(500),
    priceMonthlyMinor: minorUnits,
    priceQuarterlyMinor: minorUnits,
    priceYearlyMinor: minorUnits,
    discounts: planDiscountsSchema,
    limits: planLimitsSchema.partial(),
    features: z
      .array(z.enum(PLAN_FEATURES))
      .max(PLAN_FEATURES.length)
      .refine((f) => new Set(f).size === f.length, 'Features must not repeat'),
    /** Offered at sign-up and on the public price list. */
    isPublic: z.boolean(),
    /** Prices/limits are placeholders, shown as such. */
    isPlaceholder: z.boolean(),
  })
  .partial()
  .refine((v) => Object.keys(v).length > 0, 'Change at least one field');
export type UpdatePlanInput = z.infer<typeof updatePlanSchema>;

/**
 * Super Admin sets a restaurant's subscription, e.g. after an offline payment. Online
 * payment (Phase 4) will set it only from a verified gateway webhook, never the browser.
 */
export const setSubscriptionSchema = z.discriminatedUnion('status', [
  z.strictObject({
    status: z.literal('trialing'),
    planCode: z.enum(PLAN_CODES),
    trialEndsAt: z.number().int().positive(),
    note: z.string().trim().max(500).optional(),
  }),
  z.strictObject({
    status: z.literal('active'),
    planCode: z.enum(PLAN_CODES),
    billingPeriod: z.enum(BILLING_PERIODS),
    currentPeriodEnd: z.number().int().positive(),
    note: z.string().trim().max(500).optional(),
  }),
]);
export type SetSubscriptionInput = z.infer<typeof setSubscriptionSchema>;

export type PlanDto = {
  id: string;
  code: PlanCode;
  name: string;
  description: string;
  currency: 'INR';
  priceMonthlyMinor: number;
  priceQuarterlyMinor: number;
  priceYearlyMinor: number;
  /** Discounts on those prices; a period without one is sold at its price above. */
  discounts: PlanDiscounts;
  limits: PlanLimits;
  features: PlanFeature[];
  isPublic: boolean;
  isPlaceholder: boolean;
};

export type SubscriptionDto = {
  plan: PlanDto;
  status: EffectiveSubscriptionStatus;
  storedStatus: SubscriptionStatus;
  billingPeriod: BillingPeriod | null;
  trialEndsAt: number | null;
  currentPeriodEnd: number | null;
  /** End of the grace period: after this, changes are blocked until renewal. */
  graceEndsAt: number | null;
  usable: boolean;
};

export type SubscriptionUsageDto = {
  branches: number;
  /** Active members plus open invitations (an invitation holds a seat). */
  staff: number;
  /** Tables that are not archived, across all outlets. */
  tables: number;
  /** Orders placed since the start of this calendar month, India time (Task 2.9). */
  ordersThisMonth: number;
};

/** India Standard Time is UTC+5:30 all year (no daylight saving). */
const IST_OFFSET_MS = (5 * 60 + 30) * 60 * 1000;

/** The instant the calendar month containing `now` began in India (epoch ms). */
export function monthStartIst(now: number): number {
  const local = new Date(now + IST_OFFSET_MS);
  return Date.UTC(local.getUTCFullYear(), local.getUTCMonth(), 1) - IST_OFFSET_MS;
}

/** The instant the calendar day containing `now` began in India (epoch ms). */
export function dayStartIst(now: number): number {
  const local = new Date(now + IST_OFFSET_MS);
  return Date.UTC(local.getUTCFullYear(), local.getUTCMonth(), local.getUTCDate()) - IST_OFFSET_MS;
}

export function graceEndsAt(sub: SubscriptionDates): number | null {
  const end = subscriptionEndsAt(sub);
  return end === null ? null : end + GRACE_DAYS * DAY_MS;
}
