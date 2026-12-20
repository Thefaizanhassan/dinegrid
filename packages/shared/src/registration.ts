import { z } from 'zod';
import { displayNameSchema, emailSchema, mobileNumberSchema, newPasswordSchema } from './auth';
import { PLAN_CODES } from './subscriptions';
import { isReservedSlug, isValidSlug, SLUG_MAX_LENGTH, SLUG_MIN_LENGTH } from './platform';

/** The restaurant's public handle. Same rules as the tenants table CHECK, plus reserved words. */
export const slugSchema = z
  .string()
  .trim()
  .toLowerCase()
  .refine(
    isValidSlug,
    `Use ${SLUG_MIN_LENGTH}–${SLUG_MAX_LENGTH} lower-case letters, digits and single hyphens`,
  )
  .refine((slug) => !isReservedSlug(slug), 'This address is reserved');

/** A restaurant (tenant) name: trimmed, 1–120 characters (matches the tenants table CHECK). */
export const restaurantNameSchema = z
  .string()
  .trim()
  .min(1, 'Restaurant name is required')
  .max(120, 'Restaurant name must be at most 120 characters');

/** Cloudflare Turnstile tokens are at most 2048 characters. */
export const TURNSTILE_TOKEN_MAX_LENGTH = 2048;

/** Self-service sign-up: creates the restaurant and its owner's account together. */
export const registerRestaurantSchema = z.strictObject({
  restaurantName: restaurantNameSchema,
  slug: slugSchema,
  ownerName: displayNameSchema,
  email: emailSchema,
  password: newPasswordSchema,
  /** The owner's mobile number (required since 2026-12). */
  phone: mobileNumberSchema,
  /** The plan to trial; defaults to DEFAULT_SIGNUP_PLAN. Must be a public plan. */
  planCode: z.enum(PLAN_CODES).optional(),
  /** Required when the server has Turnstile configured (it always is outside local dev). */
  turnstileToken: z.string().min(1).max(TURNSTILE_TOKEN_MAX_LENGTH).optional(),
});
export type RegisterRestaurantInput = z.infer<typeof registerRestaurantSchema>;

export const slugAvailabilityQuerySchema = z.strictObject({ slug: z.string().max(200) });
