import { z } from 'zod';
import { allocate } from './money';

/**
 * Payments against an issued bill (Tasks 4.4 and 4.6, D-194).
 *
 * Staff record what the guest paid at the table or the counter: cash (with what was handed
 * over and the change), card or UPI (with the terminal's approval code or the UPI reference).
 * A bill can be paid in parts by several payers; it is paid when the parts cover it, and no
 * part may take it past its total. Amounts are whole rupees, like the bill (D-188).
 * `online` is for the gateway (Task 4.5): staff cannot record it.
 */

export const PAYMENT_METHODS = ['cash', 'card', 'upi', 'online'] as const;
export type PaymentMethod = (typeof PAYMENT_METHODS)[number];

/** The methods staff record by hand. */
export const STAFF_PAYMENT_METHODS = ['cash', 'card', 'upi'] as const;
export type StaffPaymentMethod = (typeof STAFF_PAYMENT_METHODS)[number];

export const PAYMENT_METHOD_LABELS: Record<PaymentMethod, string> = {
  cash: 'Cash',
  card: 'Card',
  upi: 'UPI',
  online: 'Online',
};

export const PAYMENT_REFERENCE_MIN_LENGTH = 4;
export const PAYMENT_REFERENCE_MAX_LENGTH = 40;
export const PAYER_LABEL_MAX_LENGTH = 40;
/** Change handed back is less than this; more is almost always a typing mistake. */
export const CASH_CHANGE_LIMIT_MINOR = 2_000_00;

const RUPEE = 100;

const wholeRupees = (what: string) =>
  z
    .number({ error: `Enter the ${what}` })
    .int({ error: `Enter the ${what}` })
    .min(RUPEE, { error: `The ${what} must be at least ₹1` })
    .max(100_00_000_00, { error: `The ${what} is too large` })
    .refine((v) => v % RUPEE === 0, { error: `Enter the ${what} in whole rupees` });

/**
 * A card terminal's approval code, the last digits of a card or a UPI reference (RRN).
 * Never a full card number: 13 to 19 digits in a row are refused, so one is never stored.
 */
export const paymentReferenceSchema = z
  .string()
  .trim()
  .min(PAYMENT_REFERENCE_MIN_LENGTH, {
    error: `Enter the reference (at least ${PAYMENT_REFERENCE_MIN_LENGTH} characters)`,
  })
  .max(PAYMENT_REFERENCE_MAX_LENGTH, {
    error: `Keep the reference to ${PAYMENT_REFERENCE_MAX_LENGTH} characters`,
  })
  .regex(/^[A-Za-z0-9][A-Za-z0-9 ./-]*$/, {
    error: 'Use letters, digits, spaces, dots, slashes or hyphens',
  })
  .refine((v) => !/^\d{13}/.test(v.replace(/[ -]/g, '')), {
    error: 'Do not enter a card number: use the approval code or the last 4 digits',
  });

const payerLabelSchema = z
  .string()
  .trim()
  .max(PAYER_LABEL_MAX_LENGTH, { error: `Keep the name to ${PAYER_LABEL_MAX_LENGTH} characters` })
  .transform((v) => (v.length === 0 ? null : v))
  .nullable();

const common = {
  amountMinor: wholeRupees('amount'),
  /** "Guest 2", "Ravi": who paid this part, when a bill is split. Optional. */
  payerLabel: payerLabelSchema,
  /**
   * What the screen showed as due. The server refuses (409) when it is no longer due, so
   * two people taking payment for the same bill cannot both collect it.
   */
  expectedDueMinor: z.number().int().min(1),
};

/** Records a payment that staff took. Needs an `Idempotency-Key` header. */
export const recordPaymentSchema = z
  .discriminatedUnion('method', [
    z.strictObject({
      method: z.literal('cash'),
      ...common,
      /** What the guest handed over; the change is the difference. */
      tenderedMinor: wholeRupees('cash received'),
    }),
    z.strictObject({ method: z.literal('card'), ...common, reference: paymentReferenceSchema }),
    z.strictObject({ method: z.literal('upi'), ...common, reference: paymentReferenceSchema }),
  ])
  .superRefine((p, ctx) => {
    if (p.amountMinor > p.expectedDueMinor) {
      ctx.addIssue({
        code: 'custom',
        path: ['amountMinor'],
        message: 'That is more than is due on the bill',
      });
    }
    if (p.method === 'cash') {
      if (p.tenderedMinor < p.amountMinor) {
        ctx.addIssue({
          code: 'custom',
          path: ['tenderedMinor'],
          message: 'The cash received is less than the amount',
        });
      } else if (p.tenderedMinor - p.amountMinor >= CASH_CHANGE_LIMIT_MINOR) {
        ctx.addIssue({
          code: 'custom',
          path: ['tenderedMinor'],
          message: 'The change would be ₹2,000 or more. Check the cash received.',
        });
      }
    }
  });
export type RecordPaymentInput = z.input<typeof recordPaymentSchema>;
export type RecordPayment = z.output<typeof recordPaymentSchema>;

// ---------------------------------------------------------------- splitting a bill

/**
 * What each of `parts` people pays when an amount is shared equally, in whole rupees: the
 * odd rupees go to the first payers, so the shares always add up (D-022).
 * `splitEqually(1_331_00, 3)` → [444_00, 444_00, 443_00].
 */
export function splitEqually(amountMinor: number, parts: number): number[] {
  if (!Number.isInteger(parts) || parts < 1) throw new RangeError('parts must be at least 1');
  if (amountMinor % RUPEE !== 0) throw new RangeError('amount must be whole rupees');
  return allocate(amountMinor / RUPEE, Array<number>(parts).fill(1)).map((r) => r * RUPEE);
}

/**
 * Each line's share of a bill's total, in whole rupees: the total (with its discount,
 * service charge, GST and round off) spread over the lines in proportion to their amounts,
 * the odd rupees to the largest remainders, so the shares of all lines add up to the total.
 * Used to split a bill by what each person had.
 */
export function lineShares(
  lines: readonly { orderItemId: string; amountMinor: number }[],
  totalMinor: number,
): Map<string, number> {
  const shares = new Map<string, number>();
  if (lines.length === 0) return shares;
  if (totalMinor % RUPEE !== 0) throw new RangeError('total must be whole rupees');
  const weights = lines.map((l) => l.amountMinor);
  const parts = weights.some((w) => w > 0)
    ? allocate(totalMinor / RUPEE, weights)
    : allocate(
        totalMinor / RUPEE,
        weights.map(() => 1),
      );
  lines.forEach((l, i) => shares.set(l.orderItemId, (parts[i] ?? 0) * RUPEE));
  return shares;
}

// ---------------------------------------------------------------- DTOs

export type PaymentDto = {
  id: string;
  method: PaymentMethod;
  amountMinor: number;
  /** Cash only: what was handed over, and the change given back. */
  tenderedMinor: number | null;
  changeMinor: number | null;
  /** Card or UPI: the approval code or UPI reference. */
  reference: string | null;
  payerLabel: string | null;
  receivedAt: number;
  receivedBy: { userId: string; displayName: string } | null;
  /** Refunded of it so far, refunds on their way included (Task 4.7). */
  refundedMinor: number;
};

/** Money taken in an outlet today, by method (what was applied to bills, not the change). */
export type PaymentsTakenDto = Record<PaymentMethod, number>;
