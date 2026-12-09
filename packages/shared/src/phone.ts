/**
 * Phone and one-time-code values the guest app needs at run time (Task 2.8). Kept apart
 * from customers.ts (which builds zod schemas) so the guest bundle does not pull in zod.
 */

export const OTP_CODE_LENGTH = 6;
/** A code works for this long. */
export const OTP_TTL_MS = 5 * 60 * 1000;
/** Wrong codes allowed per code before a new one must be requested. */
export const OTP_MAX_ATTEMPTS = 5;
/** A new code can be requested this long after the previous one. */
export const OTP_RESEND_AFTER_MS = 30 * 1000;

export const OTP_PURPOSES = [
  /** A guest at a table verifies their phone number. */
  'guest_phone',
] as const;
export type OtpPurpose = (typeof OTP_PURPOSES)[number];

/** How numbers are stored: +91 and ten digits, the first 6–9 (Indian mobile numbers). */
export const INDIAN_MOBILE_PATTERN = /^\+91[6-9]\d{9}$/;

/**
 * "98765 43210", "+91 98765-43210", "09876543210" or "919876543210" → "+919876543210";
 * anything that is not an Indian mobile number → null.
 */
export function normalizeIndianMobile(input: string): string | null {
  const digits = input.replace(/[\s().-]/g, '');
  const match = /^(?:\+?91|0)?([6-9]\d{9})$/.exec(digits);
  return match ? `+91${match[1]}` : null;
}

/** "+919876543210" → "+91 ••••••3210": enough for the owner of the number to recognise it. */
export function maskPhone(phone: string): string {
  return `+91 ••••••${phone.slice(-4)}`;
}
