import { z } from 'zod';
import type { CustomerPointsDto } from './loyalty';
import type { OrderStatus } from './orders';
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

/** An Indian mobile number as typed, stored as +91 and ten digits. */
export const mobileSchema = z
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

/** The same, where leaving it empty is fine: null then. */
export const optionalMobileSchema = z
  .string()
  .max(20, 'Enter a 10-digit mobile number')
  .nullable()
  .transform((value, ctx) => {
    if (value === null || value.trim() === '') return null;
    const normalized = normalizeIndianMobile(value);
    if (!normalized) {
      ctx.addIssue({ code: 'custom', message: 'Enter a 10-digit Indian mobile number' });
      return z.NEVER;
    }
    return normalized;
  });

/** Send a code to this number. */
export const requestOtpSchema = z.strictObject({ phone: mobileSchema });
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

/**
 * A verified guest's account with one restaurant (D-211). The verified number is the
 * account: verifying the same number again, at any table of the restaurant, finds the same
 * customer, never a second one. Restaurants never see each other's customers.
 */
export type CustomerSummaryDto = {
  name: string | null;
  /** When the number was first verified with this restaurant. */
  since: number;
  /** The account existed before this visit ("Welcome back"). */
  returning: boolean;
  /** Their own setting (D-214): the menu opens with "Veg only" on. */
  prefersVeg: boolean;
};

/** What a verified customer may change in their account (D-214); the name goes through the guest's own rename. */
export const updateCustomerPreferencesSchema = z
  .strictObject({
    prefersVeg: z.boolean().optional(),
    /** Whether the restaurant may contact them about offers (D-236): off until they say so. */
    marketingOptIn: z.boolean().optional(),
  })
  .refine((v) => v.prefersVeg !== undefined || v.marketingOptIn !== undefined, {
    message: 'Nothing to change',
  });
export type UpdateCustomerPreferencesInput = z.infer<typeof updateCustomerPreferencesSchema>;

/** How many past orders the account view lists, newest first. */
export const CUSTOMER_HISTORY_LIMIT = 50;

/** One order in the customer's history, from any of their visits. */
export type CustomerOrderDto = {
  id: string;
  number: number;
  placedAt: number;
  status: OrderStatus;
  totalMinor: number;
  itemCount: number;
  branchName: string;
  tableCode: string;
  /** Placed during this visit. */
  thisVisit: boolean;
};

export type CustomerAccountDto = {
  phone: string;
  name: string | null;
  since: number;
  /** Sittings at the restaurant with this number verified, this one included. */
  visits: number;
  prefersVeg: boolean;
  marketingOptIn: boolean;
  /** Their points (D-237); null when the restaurant runs no loyalty programme. */
  loyalty: CustomerPointsDto | null;
  orders: CustomerOrderDto[];
};
