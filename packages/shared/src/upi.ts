import { z } from 'zod';

/**
 * UPI payment codes on bills (D-248), after NPCI's UPI linking specification 1.6: a
 * `upi://pay` address with the payee, the exact amount due and the bill as its reference.
 * The restaurant has no key registered with a bank to sign it, so the optional signing
 * fields are left out. Paying it tells DineGrid nothing: staff record the payment.
 */

export const UPI_ID_MAX_LENGTH = 100;
export const UPI_PAYEE_NAME_MAX_LENGTH = 60;

/** `name@bank`: letters, digits, dots, hyphens and underscores, then the bank's handle. */
const UPI_ID = /^[a-z0-9._-]{2,}@[a-z][a-z0-9.-]{1,}$/i;

export const upiIdSchema = z
  .string()
  .trim()
  .max(UPI_ID_MAX_LENGTH, `Keep it under ${UPI_ID_MAX_LENGTH} characters`)
  .refine((v) => v === '' || UPI_ID.test(v), 'Enter a UPI ID like name@bank')
  .nullable()
  .transform((v) => (v === '' ? null : v));

/** Null: the restaurant's own name is used. */
export const upiPayeeNameSchema = z
  .string()
  .trim()
  .max(UPI_PAYEE_NAME_MAX_LENGTH, `Keep it under ${UPI_PAYEE_NAME_MAX_LENGTH} characters`)
  .refine((v) => !/\p{Cc}/u.test(v), 'Use plain text')
  .nullable()
  .transform((v) => (v === '' ? null : v));

/** `ma•••@okaxis`: enough to recognise it in a log, never the whole address. */
export function maskUpiId(id: string): string {
  const [name = '', handle = ''] = id.split('@');
  return `${name.slice(0, 2)}•••@${handle}`;
}

/** What a bill's code pays: always the amount still due on that bill. */
export type BillUpiDto = {
  upiId: string;
  payeeName: string;
  amountMinor: number;
  /** The `upi://pay?…` address to draw as a QR code. */
  uri: string;
};

/**
 * The address a UPI app opens with everything filled in. There is no `mam` (minimum
 * amount), so the app keeps the amount fixed. Spaces become `%20`, never `+`.
 */
export function upiPaymentUri(input: {
  upiId: string;
  payeeName: string;
  amountMinor: number;
  /** Unique per bill: letters and digits, at most 35. */
  reference: string;
  note: string;
}): string {
  const rupees = `${Math.floor(input.amountMinor / 100)}.${String(input.amountMinor % 100).padStart(2, '0')}`;
  const fields: [string, string][] = [
    ['pn', input.payeeName],
    ['tr', input.reference],
    ['tn', input.note],
    ['am', rupees],
    ['cu', 'INR'],
  ];
  // The UPI ID holds only characters that are safe as they are, and apps expect a plain @.
  return `upi://pay?pa=${input.upiId}&${fields.map(([k, v]) => `${k}=${encodeURIComponent(v)}`).join('&')}`;
}
