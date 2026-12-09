/**
 * Control-plane vocabulary: tenants and users.
 * The same lists drive TypeScript types, D1 CHECK constraints and (later) request validation.
 */

/**
 * pending   – registered, awaiting Super Admin approval (when approval is required)
 * active    – operating normally
 * suspended – blocked by the platform (e.g. unpaid, abuse); data kept
 * closed    – the restaurant has left the platform; data kept for records
 */
export const TENANT_STATUSES = ['pending', 'active', 'suspended', 'closed'] as const;
export type TenantStatus = (typeof TENANT_STATUSES)[number];

/** disabled users cannot sign in; their history (orders handled, audit) is kept. */
export const USER_STATUSES = ['active', 'disabled'] as const;
export type UserStatus = (typeof USER_STATUSES)[number];

/** Platform-level roles. Restaurant roles live on memberships (Task 1.8), not on users. */
export const PLATFORM_ROLES = ['super_admin'] as const;
export type PlatformRole = (typeof PLATFORM_ROLES)[number];

/**
 * Tenant slug: the restaurant's short public handle (e.g. `spice-garden`).
 * Lower-case letters, digits and single hyphens; no leading or trailing hyphen.
 */
export const SLUG_MIN_LENGTH = 3;
export const SLUG_MAX_LENGTH = 63;
export const SLUG_PATTERN = /^[a-z0-9]+(?:-[a-z0-9]+)*$/;

export function isValidSlug(value: string): boolean {
  return (
    value.length >= SLUG_MIN_LENGTH && value.length <= SLUG_MAX_LENGTH && SLUG_PATTERN.test(value)
  );
}

export const DEFAULT_TIMEZONE = 'Asia/Kolkata';
