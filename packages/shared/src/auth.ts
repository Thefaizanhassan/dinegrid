import { z } from 'zod';

/**
 * Password policy. Length is what matters most (NIST SP 800-63B); no composition rules.
 * Upper bound keeps hashing cost bounded and stops abuse with huge inputs.
 */
export const PASSWORD_MIN_LENGTH = 10;
export const PASSWORD_MAX_LENGTH = 128;

/** Email: trimmed and lower-cased before validation, so `Owner@X.com ` and `owner@x.com` are one account. */
export const emailSchema = z
  .string()
  .trim()
  .toLowerCase()
  .max(254, 'Email is too long')
  .pipe(z.email('Enter a valid email address'));

/** A new password being chosen. Not trimmed: spaces are allowed and significant. */
export const newPasswordSchema = z
  .string()
  .min(PASSWORD_MIN_LENGTH, `Password must be at least ${PASSWORD_MIN_LENGTH} characters`)
  .max(PASSWORD_MAX_LENGTH, `Password must be at most ${PASSWORD_MAX_LENGTH} characters`);

export const loginSchema = z.object({
  email: emailSchema,
  // Not checked against the policy at login: older passwords may predate a policy change.
  password: z.string().min(1, 'Password is required').max(PASSWORD_MAX_LENGTH),
});
export type LoginInput = z.infer<typeof loginSchema>;

export const changePasswordSchema = z.object({
  currentPassword: z.string().min(1, 'Current password is required').max(PASSWORD_MAX_LENGTH),
  newPassword: newPasswordSchema,
});
export type ChangePasswordInput = z.infer<typeof changePasswordSchema>;

/** How long a password reset link a Super Admin creates stays usable. */
export const PASSWORD_RESET_LINK_HOURS = 24;

/** Setting a new password from a reset link. The token comes from the link. */
export const passwordResetSchema = z.object({
  token: z.string().min(20, 'This link is not complete').max(200, 'This link is not valid'),
  newPassword: newPasswordSchema,
});
export type PasswordResetInput = z.infer<typeof passwordResetSchema>;

/** A Super Admin asks for a reset link for one member of a restaurant. */
export const createResetLinkSchema = z.object({ userId: z.uuid('Choose a person') });
export type CreateResetLinkInput = z.infer<typeof createResetLinkSchema>;

/** The link itself is shown once, to the Super Admin who made it; only its hash is kept. */
export type PasswordResetLinkDto = {
  url: string;
  expiresAt: number;
  user: { id: string; displayName: string; email: string };
  /** Whether the link was also emailed to the person (D-227). */
  emailed: EmailOutcome;
};

/** How long a reset link sent by "Forgot password?" works (D-227). */
export const PASSWORD_RESET_EMAIL_MINUTES = 30;

/** Display name for a person: trimmed, 1–120 characters (matches the users table CHECK). */
export const displayNameSchema = z
  .string()
  .trim()
  .min(1, 'Name is required')
  .max(120, 'Name must be at most 120 characters');

/** Indian and international mobile numbers in E.164, e.g. +919876543210. */
export const phoneE164Schema = z
  .string()
  .trim()
  .regex(/^\+[1-9]\d{6,14}$/, 'Enter the number with country code, e.g. +919876543210');

/**
 * A mobile number typed by a person: spaces, dashes, dots and brackets are dropped, and a
 * 10-digit Indian mobile number (starting 6–9) gets +91. The result is E.164.
 */
export function normalisePhoneInput(raw: string): string {
  const compact = raw.trim().replace(/[\s\-().]/g, '');
  if (/^[6-9]\d{9}$/.test(compact)) return `+91${compact}`;
  if (/^0[6-9]\d{9}$/.test(compact)) return `+91${compact.slice(1)}`;
  return compact;
}

/** A required mobile number in any common written form, stored as E.164. */
export const mobileNumberSchema = z
  .string()
  .trim()
  .min(1, 'Mobile number is required')
  .transform(normalisePhoneInput)
  .pipe(phoneE164Schema);

/** The signed-in user, as returned by the API. */
export type SessionUser = {
  id: string;
  email: string;
  displayName: string;
  /** E.164; null for accounts made before a mobile number was asked for. */
  phoneE164: string | null;
  platformRole: 'super_admin' | null;
  /**
   * False until the person opens the link emailed to them (D-227). */
  emailVerified: boolean;
  /**
   * Restaurant owners (and Super Admins) must verify; staff who joined by invitation need
   * not (D-245). While true only the Account section works: the server refuses everything
   * else with EMAIL_NOT_VERIFIED.
   */
  mustVerifyEmail: boolean;
};

// ---------------------------------------------------------------- email (D-227)

/** How long an emailed verification link works. */
export const EMAIL_VERIFICATION_MINUTES = 30;

/** The token from a verification link (43 base64url characters). */
export const verifyEmailSchema = z.strictObject({ token: z.string().min(20).max(100) });
export type VerifyEmailInput = z.infer<typeof verifyEmailSchema>;

/**
 * A person who has not verified yet may correct their email address; a new link goes to
 * the new address. Their password proves it is them.
 */
export const changeEmailSchema = z.strictObject({
  email: emailSchema,
  password: z.string().min(1, 'Enter your password').max(PASSWORD_MAX_LENGTH),
});
export type ChangeEmailInput = z.infer<typeof changeEmailSchema>;

/** "Forgot password?" on the sign-in page: a reset link is emailed if the account exists. */
export const forgotPasswordSchema = z.strictObject({ email: emailSchema });
export type ForgotPasswordInput = z.infer<typeof forgotPasswordSchema>;

/**
 * Whether an email went out: `sent`; `not_configured` (no email service in this
 * environment); `failed` (the service refused it; the reason is in the server log).
 */
export type EmailOutcome = 'sent' | 'not_configured' | 'failed';
