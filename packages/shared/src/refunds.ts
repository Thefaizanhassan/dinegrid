import { z } from 'zod';
import { INVOICE_NUMBER_MAX_LENGTH } from './billing';
import { paymentReferenceSchema, type PaymentMethod } from './payments';

/**
 * Credit notes and refunds (Task 4.7, D-198).
 *
 * An issued bill is never changed or deleted (D-192). When it was wrong, or the guest is
 * owed money back, the restaurant issues a **credit note** against it: a numbered document,
 * like the invoice, that takes an amount off the bill, with its share of the GST. A
 * **refund** is money handed back for a payment: cash from the drawer, a card reversal or a
 * UPI transfer done on the terminal or the bank app (recorded here), or an online payment
 * returned through the restaurant's Razorpay account (made by the server).
 *
 * - Refunding part of a payment that settled the bill issues a credit note for the same
 *   amount, in the same step: the bill and the money stay in step.
 * - Taking an amount off a bill not yet paid issues a credit note only: less is due.
 * - An online payment kept as `unapplied` (it came after the bill was paid, D-195) was never
 *   counted on the bill, so it is refunded without a credit note.
 *
 * Amounts are whole rupees, like bills and payments (D-188). Needs `refund.approve`.
 */

export const REFUND_REASON_MIN_LENGTH = 3;
export const REFUND_REASON_MAX_LENGTH = 200;

/** `pending`: Razorpay accepted it and is sending it; `failed`: nothing was refunded. */
export const REFUND_STATUSES = ['pending', 'processed', 'failed'] as const;
export type RefundStatus = (typeof REFUND_STATUSES)[number];

export const REFUND_STATUS_LABELS: Record<RefundStatus, string> = {
  pending: 'On its way',
  processed: 'Refunded',
  failed: 'Failed',
};

const RUPEE = 100;

/**
 * `BLR01/C12`: credit notes have their own series per outlet and financial year, beside
 * the invoices' (`BLR01/123`), so neither has gaps (rule 53 of the CGST Rules asks for a
 * consecutive serial number, at most 16 characters like invoices).
 */
export function creditNoteNumber(prefix: string, sequence: number): string {
  return `${prefix}/C${sequence}`;
}

/** The outlet prefix of an invoice number: `BLR01/123` → `BLR01`. */
export function prefixOfInvoice(invoiceNumber: string): string {
  const slash = invoiceNumber.lastIndexOf('/');
  return slash > 0 ? invoiceNumber.slice(0, slash) : invoiceNumber;
}

export const CREDIT_NOTE_NUMBER_MAX_LENGTH = INVOICE_NUMBER_MAX_LENGTH;

/** What is still owed on a bill: its total less credit notes, less what was kept of payments. */
export function billDueMinor(b: {
  totalMinor: number;
  paidMinor: number;
  creditedMinor: number;
  refundedMinor: number;
}): number {
  return b.totalMinor - b.creditedMinor - (b.paidMinor - b.refundedMinor);
}

export type CreditNoteSplit = {
  taxableMinor: number;
  cgstMinor: number;
  sgstMinor: number;
  taxMinor: number;
};

/**
 * The GST in a credit note of `amountMinor` against a bill that already has
 * `creditedBeforeMinor` credited: the bill's tax in proportion to the amount, worked out on
 * the running total, so credit notes that together cover the whole bill give back exactly
 * the bill's CGST and SGST, to the paisa. The rest of the amount is its taxable value (with
 * its share of service charge and round off).
 */
export function creditNoteSplit(
  bill: { totalMinor: number; cgstMinor: number; sgstMinor: number },
  creditedBeforeMinor: number,
  amountMinor: number,
): CreditNoteSplit {
  if (amountMinor <= 0 || creditedBeforeMinor < 0) throw new RangeError('amount must be positive');
  if (creditedBeforeMinor + amountMinor > bill.totalMinor) {
    throw new RangeError('credit notes cannot pass the bill total');
  }
  const share = (taxMinor: number, credited: number) =>
    bill.totalMinor === 0 ? 0 : Math.round((taxMinor * credited) / bill.totalMinor);
  const after = creditedBeforeMinor + amountMinor;
  const cgst = share(bill.cgstMinor, after) - share(bill.cgstMinor, creditedBeforeMinor);
  const sgst = share(bill.sgstMinor, after) - share(bill.sgstMinor, creditedBeforeMinor);
  return {
    taxableMinor: amountMinor - cgst - sgst,
    cgstMinor: cgst,
    sgstMinor: sgst,
    taxMinor: cgst + sgst,
  };
}

// ---------------------------------------------------------------- requests

const amountSchema = z
  .number({ error: 'Enter the amount' })
  .int({ error: 'Enter the amount' })
  .min(RUPEE, { error: 'The amount must be at least ₹1' })
  .refine((v) => v % RUPEE === 0, { error: 'Enter the amount in whole rupees' });

const reasonSchema = z
  .string()
  .trim()
  .min(REFUND_REASON_MIN_LENGTH, { error: 'Say why (at least 3 characters)' })
  .max(REFUND_REASON_MAX_LENGTH, { error: `Keep it under ${REFUND_REASON_MAX_LENGTH} characters` });

/**
 * Takes an amount off a bill that is not paid in full, with a credit note. The screen sends
 * what it showed as due; the server refuses (409) when it changed meanwhile.
 */
export const creditNoteSchema = z.strictObject({
  amountMinor: amountSchema,
  reason: reasonSchema,
  expectedDueMinor: z.number().int().min(0),
});
export type CreditNoteInput = z.infer<typeof creditNoteSchema>;

/**
 * Refunds part or all of a payment of the bill, with a credit note for the same amount.
 * Cash, card and UPI refunds are made by staff (the drawer, the terminal, the bank app) and
 * recorded here, card and UPI with the reversal's reference when there is one; online
 * payments are refunded by the server through Razorpay.
 */
export const refundPaymentSchema = z.strictObject({
  paymentId: z.uuid('Choose the payment to refund'),
  amountMinor: amountSchema,
  reason: reasonSchema,
  reference: paymentReferenceSchema.nullable().default(null),
  /** What the screen showed could still be refunded of that payment. */
  expectedRefundableMinor: z.number().int().min(0),
});
export type RefundPaymentInput = z.input<typeof refundPaymentSchema>;
export type RefundPayment = z.output<typeof refundPaymentSchema>;

/** Refunds an online payment that came after the bill was paid (whole amount). */
export const refundUnappliedSchema = z.strictObject({ reason: reasonSchema });
export type RefundUnappliedInput = z.infer<typeof refundUnappliedSchema>;

// ---------------------------------------------------------------- DTOs

export type CreditNoteDto = {
  id: string;
  number: string;
  financialYear: string;
  amountMinor: number;
  taxableMinor: number;
  cgstMinor: number;
  sgstMinor: number;
  reason: string;
  issuedAt: number;
  issuedBy: { userId: string; displayName: string } | null;
};

export type RefundDto = {
  id: string;
  /** The payment refunded; null for an unapplied online payment. */
  paymentId: string | null;
  method: PaymentMethod;
  amountMinor: number;
  status: RefundStatus;
  /** The reversal's reference (card, UPI), or Razorpay's refund id. */
  reference: string | null;
  reason: string;
  /** The credit note issued with it; null for an unapplied online payment. */
  creditNoteNumber: string | null;
  createdAt: number;
  createdBy: { userId: string; displayName: string } | null;
};

/** An online payment that came for a bill already paid: kept for the restaurant to refund. */
export type UnappliedOnlinePaymentDto = {
  id: string;
  amountMinor: number;
  providerPaymentId: string | null;
  receivedAt: number;
  /** The refund made or under way, if any. */
  refund: RefundDto | null;
};
