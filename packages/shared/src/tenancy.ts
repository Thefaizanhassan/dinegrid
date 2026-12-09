import { z } from 'zod';

/**
 * Restaurant-side roles and memberships (user ↔ tenant).
 * The same lists drive TypeScript types, D1 CHECK constraints and request validation.
 * What each role may do is defined with the permission codes (Task 1.8).
 */

export const MEMBERSHIP_ROLES = [
  'owner',
  'restaurant_manager',
  'branch_manager',
  'counter',
  'waiter',
  'kitchen_manager',
  'kitchen_staff',
  'accountant',
] as const;
export type MembershipRole = (typeof MEMBERSHIP_ROLES)[number];

export const ROLE_LABELS: Record<MembershipRole, string> = {
  owner: 'Owner',
  restaurant_manager: 'Restaurant manager',
  branch_manager: 'Branch manager',
  counter: 'Counter staff',
  waiter: 'Waiter',
  kitchen_manager: 'Kitchen manager',
  kitchen_staff: 'Kitchen staff',
  accountant: 'Accountant',
};

/** disabled memberships keep their history but give no access to the tenant. */
export const MEMBERSHIP_STATUSES = ['active', 'disabled'] as const;
export type MembershipStatus = (typeof MEMBERSHIP_STATUSES)[number];

/** One restaurant the signed-in user belongs to, as listed by `GET /auth/me`. */
export type MembershipSummary = {
  membershipId: string;
  tenantId: string;
  tenantSlug: string;
  tenantName: string;
  tenantStatus: 'pending' | 'active' | 'suspended' | 'closed';
  role: MembershipRole;
  allBranches: boolean;
};

/** Chooses which restaurant the session works in. The server checks the membership. */
export const switchTenantSchema = z.strictObject({ tenantId: z.uuid('Invalid restaurant id') });
export type SwitchTenantInput = z.infer<typeof switchTenantSchema>;

/**
 * Why a tenant-scoped request was refused (`error.details.reason` on a 403), so the console
 * can show the right screen.
 */
export const TENANT_ACCESS_REASONS = [
  'no_active_tenant',
  'tenant_pending',
  'tenant_suspended',
] as const;
export type TenantAccessReason = (typeof TENANT_ACCESS_REASONS)[number];
