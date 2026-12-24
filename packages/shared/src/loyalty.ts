import { z } from 'zod';
import { couponCodeSchema } from './coupons';

/**
 * Loyalty points and membership tiers (Task 6.2, D-237). The restaurant sets how many
 * points ₹100 earns, what a point is worth on a bill, and up to LOYALTY_TIERS_MAX tiers
 * that earn faster. Points are whole numbers in a ledger per customer: a bill earns when it
 * is paid in full, a refund takes back what it no longer earned, and a cancelled bill
 * returns the points used on it. The server works everything out.
 */

export const LOYALTY_TIERS_MAX = 4;
export const LOYALTY_POINTS_MAX = 1_000_000;
export const LOYALTY_REASON_MAX = 200;

const whole = (label: string, min: number, max: number) =>
  z
    .number(`Enter ${label}`)
    .int(`Enter ${label} as a whole number`)
    .min(min, `${label[0]?.toUpperCase()}${label.slice(1)} must be at least ${min}`)
    .max(max, `${label[0]?.toUpperCase()}${label.slice(1)} must be at most ${max}`);

export const loyaltyTierSchema = z.strictObject({
  name: z.string().trim().min(1, 'Name the tier').max(30, 'Keep it under 30 characters'),
  /** Lifetime spending (paid, less refunds) from which a customer is in the tier. */
  fromSpendMinor: z
    .number('Enter the spending')
    .int()
    .min(100, 'Enter the spending')
    .max(1_000_000_000, 'That is too much'),
  /** 100 = the normal rate, 150 = one and a half times the points. */
  earnPercent: whole('the earning rate', 100, 1000),
});
export type LoyaltyTier = z.infer<typeof loyaltyTierSchema>;

export const updateLoyaltySettingsSchema = z
  .strictObject({
    /** The version you edited (null before the first save); 409 if someone saved since. */
    version: z.number().int().min(1).nullable(),
    enabled: z.boolean(),
    pointsPer100: whole('points per ₹100', 1, 100),
    pointValueMinor: whole('the value of a point', 1, 10_000),
    minRedeemPoints: whole('the fewest points', 1, 100_000),
    /** The most of a bill's items points may pay for: 5000 = half. */
    maxRedeemBps: whole('the share of the bill', 100, 10_000),
    tiers: z.array(loyaltyTierSchema).max(LOYALTY_TIERS_MAX, `At most ${LOYALTY_TIERS_MAX} tiers`),
  })
  .superRefine((v, ctx) => {
    v.tiers.forEach((t, i) => {
      const before = v.tiers[i - 1];
      if (before && t.fromSpendMinor <= before.fromSpendMinor) {
        ctx.addIssue({
          code: 'custom',
          path: ['tiers', i, 'fromSpendMinor'],
          message: 'Each tier must start at more spending than the one before',
        });
      }
      if (v.tiers.findIndex((o) => o.name.toLowerCase() === t.name.toLowerCase()) < i) {
        ctx.addIssue({
          code: 'custom',
          path: ['tiers', i, 'name'],
          message: 'Another tier has this name',
        });
      }
    });
  });
export type UpdateLoyaltySettingsInput = z.infer<typeof updateLoyaltySettingsSchema>;

export type LoyaltyRules = Omit<UpdateLoyaltySettingsInput, 'version'>;
export type LoyaltySettingsDto = LoyaltyRules & {
  /** null until first saved. */
  version: number | null;
  updatedAt: number | null;
};

/** What the form starts with; off until the restaurant saves it on. 1 point per ₹10, worth 25 p. */
export const DEFAULT_LOYALTY: LoyaltyRules = {
  enabled: false,
  pointsPer100: 10,
  pointValueMinor: 25,
  minRedeemPoints: 100,
  maxRedeemBps: 5_000,
  tiers: [],
};

/** The highest tier the spending reaches, or null below the first. */
export function tierFor(tiers: readonly LoyaltyTier[], spentMinor: number): LoyaltyTier | null {
  return tiers.filter((t) => spentMinor >= t.fromSpendMinor).at(-1) ?? null;
}

/** The next tier up and how much more spending reaches it. */
export function nextTier(tiers: readonly LoyaltyTier[], spentMinor: number) {
  const tier = tiers.find((t) => spentMinor < t.fromSpendMinor);
  return tier ? { name: tier.name, needMinor: tier.fromSpendMinor - spentMinor } : null;
}

/** Whole points a bill earns on `netMinor` (paid, less credit notes); part points are dropped. */
export function pointsEarned(netMinor: number, pointsPer100: number, earnPercent: number) {
  return Math.floor((Math.max(netMinor, 0) * pointsPer100 * earnPercent) / 1_000_000);
}

/**
 * The most points usable on a bill whose items come to `subtotalMinor`: within the balance,
 * the restaurant's share of the items and what a coupon leaves; 0 below its minimum.
 */
export function maxRedeemable(
  rules: Pick<LoyaltyRules, 'enabled' | 'pointValueMinor' | 'minRedeemPoints' | 'maxRedeemBps'>,
  balance: number,
  subtotalMinor: number,
  couponMinor = 0,
): number {
  if (!rules.enabled) return 0;
  const room = Math.min(
    Math.floor((subtotalMinor * rules.maxRedeemBps) / 10_000),
    subtotalMinor - couponMinor,
  );
  const points = Math.min(balance, Math.floor(room / rules.pointValueMinor));
  return points >= rules.minRedeemPoints ? points : 0;
}

export const redeemPointsSchema = z
  .number('Enter the points')
  .int('Enter whole points')
  .min(0, 'Enter the points')
  .max(LOYALTY_POINTS_MAX, 'That is too many points');

/** What the Bills screen asks before issuing: what these would take off. */
export const offerSchema = z.strictObject({
  customerId: z.uuid().nullable(),
  couponCode: couponCodeSchema.nullable(),
  redeemPoints: redeemPointsSchema,
});
export type OfferInput = z.infer<typeof offerSchema>;

export const LOYALTY_ENTRY_KINDS = ['earn', 'reversal', 'redeem', 'returned', 'adjust'] as const;
export type LoyaltyEntryKind = (typeof LOYALTY_ENTRY_KINDS)[number];
export const LOYALTY_ENTRY_LABELS: Record<LoyaltyEntryKind, string> = {
  earn: 'Earned',
  reversal: 'Taken back after a refund',
  redeem: 'Used on a bill',
  returned: 'Returned: the bill was cancelled',
  adjust: 'Corrected by staff',
};

export type LoyaltyEntryDto = {
  id: string;
  kind: LoyaltyEntryKind;
  points: number;
  balanceAfter: number;
  invoiceNumber: string | null;
  reason: string | null;
  by: { userId: string; displayName: string } | null;
  at: number;
};

/** Correct a balance by hand, with a reason. The request id makes a retry count once. */
export const adjustPointsSchema = z.strictObject({
  requestId: z.uuid(),
  points: z
    .number('Enter the points')
    .int('Enter whole points')
    .min(-LOYALTY_POINTS_MAX, 'That is too many points')
    .max(LOYALTY_POINTS_MAX, 'That is too many points')
    .refine((v) => v !== 0, 'Enter the points to add or take off'),
  reason: z
    .string('Give a reason')
    .trim()
    .min(3, 'Give a reason')
    .max(LOYALTY_REASON_MAX, `Keep it under ${LOYALTY_REASON_MAX} characters`),
});
export type AdjustPointsInput = z.infer<typeof adjustPointsSchema>;

/** A customer's own points, as their phone shows them. */
export type CustomerPointsDto = {
  balance: number;
  /** What the balance is worth on a bill. */
  worthMinor: number;
  pointsPer100: number;
  minRedeemPoints: number;
  tier: string | null;
  next: { name: string; needMinor: number } | null;
};

/** A customer as the Bills screen shows them: never the full number. */
export type BillCustomerDto = {
  id: string;
  name: string | null;
  phoneMasked: string;
  visits: number;
  points: number;
  tier: string | null;
};

/** What a coupon and points take off a sitting's bill, worked out by the server. */
export type OfferQuoteDto = {
  coupon: { code: string; discountMinor: number } | null;
  points: { redeemed: number; discountMinor: number };
  /** The most points usable with this coupon; 0 when none can be used. */
  maxPoints: number;
  minPoints: number;
  pointValueMinor: number;
  discountMinor: number;
};

/** Whose bill it was, and the coupon and points on it. */
export type BillOfferDto = {
  billId: string;
  customer: { id: string; name: string | null; phoneMasked: string } | null;
  couponCode: string | null;
  pointsRedeemed: number;
  pointsEarned: number;
};

/** What guests at a table may ask for: the coupons shown to them, and how points work. */
export type GuestOffersDto = {
  coupons: { code: string; description: string; terms: string }[];
  loyalty: { pointsPer100: number; pointValueMinor: number; minRedeemPoints: number } | null;
};
