import { z } from 'zod';
import { bpsToPercent } from './money';

/**
 * Coupons (Task 6.3, D-238): a code staff apply on the Bills screen. The restaurant sets
 * what it takes off and its limits; the server checks them again as the bill is issued, so
 * a coupon is never used more often than allowed.
 */

export const COUPONS_MAX = 200;
export const COUPON_KINDS = ['percent', 'amount'] as const;
export type CouponKind = (typeof COUPON_KINDS)[number];
export const COUPON_STATUSES = ['active', 'archived'] as const;
export type CouponStatus = (typeof COUPON_STATUSES)[number];

export const couponCodeSchema = z
  .string('Enter the code')
  .trim()
  .toUpperCase()
  .regex(/^[A-Z0-9]{3,20}$/, 'Use 3 to 20 letters and digits');

const money = (what: string) =>
  z.number(`Enter ${what}`).int(`Enter ${what}`).min(100, `Enter ${what}`).max(100_000_000);
const limit = z
  .number('Enter how many times')
  .int('Enter a whole number')
  .min(1, 'Enter how many times')
  .max(1_000_000);

const fields = {
  description: z.string().trim().min(3, 'Say what it gives').max(120, 'Keep it short'),
  kind: z.enum(COUPON_KINDS),
  /** For `percent`: 1000 = 10 %. */
  percentBps: z
    .number('Enter the percentage')
    .int()
    .min(100, 'Enter at least 1 %')
    .max(10_000, 'A coupon cannot be more than 100 %')
    .nullable(),
  /** For `amount`. */
  amountMinor: money('the amount').nullable(),
  /** The most a percentage may take off; null for no cap. */
  maxDiscountMinor: money('the most it takes off').nullable(),
  /** The items on the bill must come to at least this; 0 for none. */
  minSubtotalMinor: z.number('Enter the minimum').int().min(0).max(100_000_000),
  /** First and last moment it works; null for always. */
  startsAt: z.number().int().min(0).nullable(),
  endsAt: z.number().int().min(0).nullable(),
  totalLimit: limit.nullable(),
  /** Needs the customer on the bill. */
  perCustomerLimit: limit.nullable(),
  /** The outlets it works at; null for every outlet. */
  branchIds: z.array(z.uuid()).min(1, 'Choose an outlet').max(200).nullable(),
  /** Listed on guests' phones once they join a table. */
  showToGuests: z.boolean(),
};

function check(
  v: {
    kind: CouponKind;
    percentBps: number | null;
    amountMinor: number | null;
    maxDiscountMinor: number | null;
    startsAt: number | null;
    endsAt: number | null;
  },
  ctx: z.core.$RefinementCtx,
) {
  const issue = (path: string, message: string) =>
    ctx.addIssue({ code: 'custom', path: [path], message });
  if (v.kind === 'percent' && v.percentBps === null) issue('percentBps', 'Enter the percentage');
  if (v.kind === 'percent' && v.amountMinor !== null) issue('amountMinor', 'Leave this empty');
  if (v.kind === 'amount' && v.amountMinor === null) issue('amountMinor', 'Enter the amount');
  if (v.kind === 'amount' && v.percentBps !== null) issue('percentBps', 'Leave this empty');
  if (v.kind === 'amount' && v.maxDiscountMinor !== null) {
    issue('maxDiscountMinor', 'Only a percentage needs a cap');
  }
  if (v.startsAt !== null && v.endsAt !== null && v.endsAt <= v.startsAt) {
    issue('endsAt', 'The last day must be on or after the first');
  }
}

export const createCouponSchema = z
  .strictObject({ code: couponCodeSchema, ...fields })
  .superRefine(check);
export type CreateCouponInput = z.infer<typeof createCouponSchema>;

/** Everything but the code can change; bills already issued keep what they gave. */
export const updateCouponSchema = z
  .strictObject({ version: z.number().int().min(1), ...fields })
  .superRefine(check);
export type UpdateCouponInput = z.infer<typeof updateCouponSchema>;

export type CouponDto = CreateCouponInput & {
  id: string;
  status: CouponStatus;
  version: number;
  /** Bills it is on now (cancelled bills give the use back), and what it took off them. */
  uses: number;
  discountMinor: number;
  createdAt: number;
};

type CouponValue = Pick<
  CreateCouponInput,
  'kind' | 'percentBps' | 'amountMinor' | 'maxDiscountMinor'
>;

/** What a coupon takes off items that come to `subtotalMinor`: never more than they do. */
export function couponDiscount(c: CouponValue, subtotalMinor: number): number {
  const raw =
    c.kind === 'percent'
      ? Math.floor((subtotalMinor * (c.percentBps ?? 0)) / 10_000)
      : (c.amountMinor ?? 0);
  return Math.min(raw, c.maxDiscountMinor ?? raw, subtotalMinor);
}

const rupees = (minor: number) =>
  `₹${(minor / 100).toLocaleString('en-IN', { maximumFractionDigits: 2 })}`;

/** "10 % off, up to ₹200" or "₹100 off". */
export function couponValueText(c: CouponValue): string {
  if (c.kind === 'amount') return `${rupees(c.amountMinor ?? 0)} off`;
  const cap = c.maxDiscountMinor === null ? '' : `, up to ${rupees(c.maxDiscountMinor)}`;
  return `${bpsToPercent(c.percentBps ?? 0)} % off${cap}`;
}

const day = new Intl.DateTimeFormat('en-IN', {
  day: 'numeric',
  month: 'short',
  year: 'numeric',
  timeZone: 'Asia/Kolkata',
});

/** The conditions in words: "10 % off, up to ₹200 · on ₹500 or more · until 31 Dec 2026". */
export function couponTerms(
  c: CouponValue & Pick<CreateCouponInput, 'minSubtotalMinor' | 'endsAt' | 'perCustomerLimit'>,
): string {
  return [
    couponValueText(c),
    c.minSubtotalMinor > 0 ? `on ${rupees(c.minSubtotalMinor)} or more` : null,
    c.endsAt !== null ? `until ${day.format(c.endsAt)}` : null,
    c.perCustomerLimit === 1
      ? 'once per customer'
      : c.perCustomerLimit !== null
        ? `${c.perCustomerLimit} times per customer`
        : null,
  ]
    .filter((t) => t !== null)
    .join(' · ');
}
