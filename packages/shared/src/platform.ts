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

/**
 * Slugs a restaurant may not take: words used by DineGrid's own pages and routes, and
 * words that would let a tenant impersonate the platform.
 */
export const RESERVED_SLUGS: ReadonlySet<string> = new Set([
  'admin',
  'api',
  'app',
  'assets',
  'billing',
  'console',
  'dashboard',
  'dinegrid',
  'guest',
  'help',
  'login',
  'logout',
  'menu',
  'platform',
  'register',
  'signup',
  'static',
  'status',
  'support',
  'www',
]);

export function isReservedSlug(value: string): boolean {
  return RESERVED_SLUGS.has(value);
}

/**
 * Suggests a slug from a restaurant name: "Café Spice & Grill" → "cafe-spice-grill".
 * Returns '' when nothing usable is left (e.g. a name in a non-Latin script); the person
 * then types a slug themselves.
 */
export function slugify(name: string): string {
  const slug = name
    .normalize('NFKD')
    .replace(/[\u0300-\u036f]/g, '')
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, '-')
    .replace(/^-+|-+$/g, '')
    .slice(0, SLUG_MAX_LENGTH)
    .replace(/-+$/, '');
  return slug.length >= SLUG_MIN_LENGTH ? slug : '';
}

export const DEFAULT_TIMEZONE = 'Asia/Kolkata';

/**
 * What a Super Admin can do to a restaurant's status, and from which statuses.
 * Closing a restaurant is a separate, later flow (it ends a customer relationship).
 */
export const TENANT_TRANSITIONS = {
  approve: { from: ['pending'], to: 'active' },
  suspend: { from: ['pending', 'active'], to: 'suspended' },
  reactivate: { from: ['suspended'], to: 'active' },
} as const satisfies Record<string, { from: readonly TenantStatus[]; to: TenantStatus }>;
export type TenantTransition = keyof typeof TENANT_TRANSITIONS;
