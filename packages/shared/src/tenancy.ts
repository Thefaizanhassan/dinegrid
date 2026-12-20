import { z } from 'zod';
import {
  displayNameSchema,
  emailSchema,
  mobileNumberSchema,
  newPasswordSchema,
  type EmailOutcome,
} from './auth';

/** An email field that may be left empty: a blank value counts as none. */
const optionalEmailSchema = z.preprocess(
  (v) => (typeof v === 'string' && v.trim() === '' ? undefined : v),
  emailSchema.optional(),
);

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
  /** The restaurant's uploaded logo (Branding), shown at the top of the console; null if none. */
  logoUrl: string | null;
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

/** Roles a new member can be given: everything except `owner` (ownership transfer is separate). */
export const INVITABLE_ROLES = MEMBERSHIP_ROLES.filter(
  (r): r is Exclude<MembershipRole, 'owner'> => r !== 'owner',
);

/**
 * Which roles each role may give to (or take from) other members. Managers can never
 * create a member at their own level or above.
 */
export const ASSIGNABLE_ROLES: Record<MembershipRole, readonly MembershipRole[]> = {
  owner: INVITABLE_ROLES,
  restaurant_manager: [
    'branch_manager',
    'counter',
    'waiter',
    'kitchen_manager',
    'kitchen_staff',
    'accountant',
  ],
  branch_manager: ['counter', 'waiter', 'kitchen_manager', 'kitchen_staff'],
  counter: [],
  waiter: [],
  kitchen_manager: [],
  kitchen_staff: [],
  accountant: [],
};

/** A role plus the branches it covers. */
export type RoleScope = {
  role: MembershipRole;
  allBranches: boolean;
  branchIds: readonly string[];
};

/**
 * Whether `actor` may give a member the role and scope `target` (or change/remove a member
 * who currently has it). Branch-limited managers stay inside their own branches.
 */
export function canAssign(actor: RoleScope, target: RoleScope): boolean {
  if (!ASSIGNABLE_ROLES[actor.role].includes(target.role)) return false;
  if (actor.allBranches) return true;
  return (
    !target.allBranches &&
    target.branchIds.length > 0 &&
    target.branchIds.every((id) => actor.branchIds.includes(id))
  );
}

export const INVITATION_STATUSES = ['pending', 'accepted', 'revoked'] as const;
export type InvitationStatus = (typeof INVITATION_STATUSES)[number];

/** How long an invitation link works. */
export const INVITATION_TTL_DAYS = 7;
export const MAX_BRANCHES_PER_MEMBER = 50;

const branchIdsSchema = z
  .array(z.uuid('Invalid branch id'))
  .max(MAX_BRANCHES_PER_MEMBER)
  .transform((ids) => [...new Set(ids)]);

/** Branch scope: either every branch, or at least one listed branch. */
function checkScope(
  value: { allBranches?: boolean | undefined; branchIds?: string[] | undefined },
  ctx: z.RefinementCtx,
) {
  if (value.allBranches === true && (value.branchIds?.length ?? 0) > 0) {
    ctx.addIssue({
      code: 'custom',
      path: ['branchIds'],
      message: 'Leave branches empty when the member works in all branches',
    });
  }
  if (value.allBranches === false && (value.branchIds?.length ?? 0) === 0) {
    ctx.addIssue({ code: 'custom', path: ['branchIds'], message: 'Choose at least one branch' });
  }
}

/**
 * Inviting someone (D-227): their name and mobile number (for WhatsApp) are required; an
 * email is optional and, when given, the invitation is emailed to it.
 */
export const inviteMemberSchema = z
  .strictObject({
    name: displayNameSchema,
    phone: mobileNumberSchema,
    email: optionalEmailSchema,
    role: z.enum(INVITABLE_ROLES, 'Choose a role'),
    allBranches: z.boolean(),
    branchIds: branchIdsSchema.default([]),
  })
  .superRefine(checkScope);
export type InviteMemberInput = z.infer<typeof inviteMemberSchema>;

/** Changes a member's role and/or branch scope. Scope changes send both fields. */
export const updateMemberSchema = z
  .strictObject({
    role: z.enum(INVITABLE_ROLES, 'Choose a role').optional(),
    allBranches: z.boolean().optional(),
    branchIds: branchIdsSchema.optional(),
  })
  .superRefine((value, ctx) => {
    if (Object.keys(value).length === 0) {
      ctx.addIssue({ code: 'custom', path: [], message: 'Nothing to update' });
    }
    if ((value.allBranches === undefined) !== (value.branchIds === undefined)) {
      ctx.addIssue({
        code: 'custom',
        path: ['branchIds'],
        message: 'Send allBranches and branchIds together',
      });
    }
    checkScope(value, ctx);
  });
export type UpdateMemberInput = z.infer<typeof updateMemberSchema>;

/** Invitation tokens are 43 base64url characters; anything far off is rejected cheaply. */
export const invitationTokenSchema = z.string().min(20).max(100);

export const invitationLookupSchema = z.strictObject({ token: invitationTokenSchema });

/** New accounts send a name and password; existing users accept while signed in. */
export const acceptInvitationSchema = z.strictObject({
  token: invitationTokenSchema,
  displayName: displayNameSchema.optional(),
  password: newPasswordSchema.optional(),
  /** Only for an invitation sent without an email (D-227): the person's own address. */
  email: optionalEmailSchema,
});
export type AcceptInvitationInput = z.infer<typeof acceptInvitationSchema>;

export type MemberDto = {
  membershipId: string;
  userId: string;
  email: string;
  displayName: string;
  role: MembershipRole;
  allBranches: boolean;
  branchIds: string[];
  status: MembershipStatus;
  createdAt: number;
};

export type InvitationDto = {
  id: string;
  name: string;
  /** E.164; null on invitations made before mobile numbers were asked for. */
  phoneE164: string | null;
  email: string | null;
  role: MembershipRole;
  allBranches: boolean;
  branchIds: string[];
  status: InvitationStatus;
  /** Pending but past its expiry. */
  expired: boolean;
  expiresAt: number;
  createdAt: number;
};

/** What creating an invitation answers (D-227). The link is shown once. */
export type InvitationCreatedDto = {
  invitation: InvitationDto;
  acceptUrl: string;
  /** Whether it was emailed; null when no email was given. */
  emailed: EmailOutcome | null;
};

/** What the accept page shows before the person commits. */
export type InvitationLookupDto = {
  tenantName: string;
  name: string;
  /** Null when the invitation was sent without one: the person types theirs. */
  email: string | null;
  role: MembershipRole;
  expiresAt: number;
  /** true: sign in as this email to accept; false: choose a name and password. */
  accountExists: boolean;
};

/**
 * The WhatsApp message for an invitation, in the owner's words (D-227), and the wa.me
 * address that opens it. `phoneE164` is the invited person's number.
 */
export function invitationWhatsApp(input: {
  name: string;
  restaurantName: string;
  roleLabel: string;
  acceptUrl: string;
  phoneE164: string;
}): { message: string; url: string } {
  const article = /^[aeiou]/i.test(input.roleLabel) ? 'an' : 'a';
  const message =
    `Hi ${input.name}!\n\n` +
    `You've been invited to join ${input.restaurantName} on DineGrid as ${article} ${input.roleLabel}.\n\n` +
    `Click below to accept your invitation:\n${input.acceptUrl}\n\n` +
    'Welcome to the team!';
  const phone = input.phoneE164.replace(/\D/g, '');
  return { message, url: `https://wa.me/${phone}?text=${encodeURIComponent(message)}` };
}
