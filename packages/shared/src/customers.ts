import { z } from 'zod';
import { normalizeIndianMobile, OTP_CODE_LENGTH } from './phone';

/**
 * Optional phone verification for guests (Task 2.8, architecture.md §8.2).
 *
 * A guest at a table may verify an Indian mobile number with a one-time code. The verified
 * number becomes a **customer** of that restaurant (one record per restaurant and number;
 * restaurants never see each other's customers) and is linked to the guest's place at the
 * table. Codes are sent through a provider interface; with no provider configured the
 * feature is off and the guest app does not offer it.
 */

export * from './phone';

const phone = z
  .string()
  .max(20, 'Enter a 10-digit mobile number')
  .transform((value, ctx) => {
    const normalized = normalizeIndianMobile(value);
    if (!normalized) {
      ctx.addIssue({ code: 'custom', message: 'Enter a 10-digit Indian mobile number' });
      return z.NEVER;
    }
    return normalized;
  });

/** Send a code to this number. */
export const requestOtpSchema = z.strictObject({ phone });
export type RequestOtpInput = z.infer<typeof requestOtpSchema>;

export const verifyOtpSchema = z.strictObject({
  challengeId: z.uuid('Ask for a new code'),
  code: z
    .string()
    .regex(new RegExp(`^\\d{${OTP_CODE_LENGTH}}$`), `Enter the ${OTP_CODE_LENGTH}-digit code`),
});
export type VerifyOtpInput = z.infer<typeof verifyOtpSchema>;

/** A code was sent. */
export type OtpChallengeDto = {
  challengeId: string;
  phoneMasked: string;
  expiresAt: number;
  /** When a new code may be requested. */
  resendAfter: number;
  /**
   * Only in local development and tests, with the `log` provider: the code itself, so the
   * flow can be tried without SMS. Never present elsewhere.
   */
  devCode?: string;
};
