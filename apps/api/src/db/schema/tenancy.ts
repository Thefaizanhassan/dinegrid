import { INVITATION_STATUSES, MEMBERSHIP_ROLES, MEMBERSHIP_STATUSES } from '@dinegrid/shared';
import { sql } from 'drizzle-orm';
import {
  check,
  foreignKey,
  index,
  integer,
  primaryKey,
  sqliteTable,
  text,
  uniqueIndex,
} from 'drizzle-orm/sqlite-core';
import { branches } from './branches';
import { col, idColumn, inList, timestamps } from './helpers';
import { tenants, users } from './platform';

/**
 * A person's place in one restaurant: their role and which branches they work in.
 * One membership per (tenant, user). What a role may do is defined in code (Task 1.8).
 *
 * Tenants and users are never hard-deleted (their history must survive), so these foreign
 * keys have no cascade: a membership is disabled, not deleted.
 */
export const memberships = sqliteTable(
  'memberships',
  {
    id: idColumn(),
    tenantId: text('tenant_id')
      .notNull()
      .references(() => tenants.id),
    userId: text('user_id')
      .notNull()
      .references(() => users.id),
    role: text('role', { enum: MEMBERSHIP_ROLES }).notNull(),
    /** true: works in every branch, including ones created later. false: only listed branches. */
    allBranches: integer('all_branches', { mode: 'boolean' }).notNull(),
    status: text('status', { enum: MEMBERSHIP_STATUSES }).notNull(),
    ...timestamps(),
  },
  (t) => [
    uniqueIndex('memberships_tenant_user_unique').on(t.tenantId, t.userId),
    // Target of composite foreign keys that pin child rows to the membership's own tenant.
    uniqueIndex('memberships_id_tenant_unique').on(t.id, t.tenantId),
    index('memberships_user_idx').on(t.userId),
    check('memberships_role_check', inList(t.role, MEMBERSHIP_ROLES)),
    check('memberships_status_check', inList(t.status, MEMBERSHIP_STATUSES)),
    check('memberships_all_branches_check', sql`${col(t.allBranches)} IN (0, 1)`),
    // An owner always has the whole restaurant in scope.
    check(
      'memberships_owner_scope_check',
      sql`${col(t.role)} <> 'owner' OR ${col(t.allBranches)} = 1`,
    ),
    check('memberships_timestamps_check', sql`${col(t.updatedAt)} >= ${col(t.createdAt)}`),
  ],
);

/**
 * The branches a branch-limited membership covers (memberships.all_branches = 0).
 * Both composite foreign keys carry tenant_id, so the database itself refuses to link a
 * member to another restaurant's branch.
 */
export const membershipBranches = sqliteTable(
  'membership_branches',
  {
    tenantId: text('tenant_id')
      .notNull()
      .references(() => tenants.id),
    membershipId: text('membership_id').notNull(),
    branchId: text('branch_id').notNull(),
    createdAt: integer('created_at', { mode: 'number' }).notNull(),
  },
  (t) => [
    primaryKey({ columns: [t.membershipId, t.branchId] }),
    index('membership_branches_branch_idx').on(t.branchId),
    foreignKey({
      name: 'membership_branches_membership_fk',
      columns: [t.membershipId, t.tenantId],
      foreignColumns: [memberships.id, memberships.tenantId],
    }).onDelete('cascade'),
    foreignKey({
      name: 'membership_branches_branch_fk',
      columns: [t.branchId, t.tenantId],
      foreignColumns: [branches.id, branches.tenantId],
    }),
  ],
);

/**
 * An invitation to join a restaurant. The link carries a random token; only its SHA-256
 * is stored. "Expired" is not a status: it is a pending invitation past `expires_at`.
 */
export const invitations = sqliteTable(
  'invitations',
  {
    id: idColumn(),
    tenantId: text('tenant_id')
      .notNull()
      .references(() => tenants.id),
    /** The person's name as the inviter typed it (D-227). */
    name: text('name').notNull(),
    /** Their mobile number, E.164, for the WhatsApp message; null on invitations before D-227. */
    phoneE164: text('phone_e164'),
    /** Optional since D-227: without one the person gives their email when accepting. */
    email: text('email'),
    role: text('role', { enum: MEMBERSHIP_ROLES }).notNull(),
    allBranches: integer('all_branches', { mode: 'boolean' }).notNull(),
    /** JSON array of branch ids, re-checked against live branches when accepted. */
    branchIds: text('branch_ids', { mode: 'json' }).$type<string[]>().notNull(),
    tokenHash: text('token_hash').notNull(),
    invitedByUserId: text('invited_by_user_id')
      .notNull()
      .references(() => users.id),
    status: text('status', { enum: INVITATION_STATUSES }).notNull(),
    expiresAt: integer('expires_at', { mode: 'number' }).notNull(),
    acceptedAt: integer('accepted_at', { mode: 'number' }),
    acceptedByUserId: text('accepted_by_user_id').references(() => users.id),
    revokedAt: integer('revoked_at', { mode: 'number' }),
    ...timestamps(),
  },
  (t) => [
    uniqueIndex('invitations_token_hash_unique').on(t.tokenHash),
    // At most one open invitation per person per restaurant.
    uniqueIndex('invitations_pending_email_unique')
      .on(t.tenantId, t.email)
      .where(sql`${col(t.status)} = 'pending' AND ${col(t.email)} IS NOT NULL`),
    uniqueIndex('invitations_pending_phone_unique')
      .on(t.tenantId, t.phoneE164)
      .where(sql`${col(t.status)} = 'pending' AND ${col(t.phoneE164)} IS NOT NULL`),
    index('invitations_tenant_status_idx').on(t.tenantId, t.status),
    check(
      'invitations_email_check',
      sql`${col(t.email)} IS NULL OR (${col(t.email)} = lower(${col(t.email)}) AND length(${col(t.email)}) BETWEEN 3 AND 254 AND ${col(t.email)} LIKE '%_@_%')`,
    ),
    check(
      'invitations_person_check',
      sql`length(trim(${col(t.name)})) BETWEEN 1 AND 120
        AND (${col(t.phoneE164)} IS NULL OR (${col(t.phoneE164)} GLOB '+[1-9]*' AND ${col(t.phoneE164)} NOT GLOB '+*[^0-9]*' AND length(${col(t.phoneE164)}) BETWEEN 8 AND 16))
        AND (${col(t.email)} IS NOT NULL OR ${col(t.phoneE164)} IS NOT NULL)`,
    ),
    check(
      'invitations_role_check',
      sql`${inList(t.role, MEMBERSHIP_ROLES)} AND ${col(t.role)} <> 'owner'`,
    ),
    check('invitations_status_check', inList(t.status, INVITATION_STATUSES)),
    check(
      'invitations_scope_check',
      sql`${col(t.allBranches)} IN (0, 1) AND json_valid(${col(t.branchIds)})
        AND json_type(${col(t.branchIds)}) = 'array'
        AND (${col(t.allBranches)} = 0) = (json_array_length(${col(t.branchIds)}) > 0)`,
    ),
    check(
      'invitations_accepted_check',
      sql`(${col(t.status)} = 'accepted') = (${col(t.acceptedAt)} IS NOT NULL AND ${col(t.acceptedByUserId)} IS NOT NULL)`,
    ),
    check(
      'invitations_revoked_check',
      sql`(${col(t.status)} = 'revoked') = (${col(t.revokedAt)} IS NOT NULL)`,
    ),
    check('invitations_expiry_check', sql`${col(t.expiresAt)} > ${col(t.createdAt)}`),
    check('invitations_timestamps_check', sql`${col(t.updatedAt)} >= ${col(t.createdAt)}`),
  ],
);

export type Invitation = typeof invitations.$inferSelect;
export type NewInvitation = typeof invitations.$inferInsert;
export type MembershipBranch = typeof membershipBranches.$inferSelect;

export type Membership = typeof memberships.$inferSelect;
export type NewMembership = typeof memberships.$inferInsert;
