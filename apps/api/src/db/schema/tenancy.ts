import { MEMBERSHIP_ROLES, MEMBERSHIP_STATUSES } from '@dinegrid/shared';
import { sql } from 'drizzle-orm';
import { check, index, integer, sqliteTable, text, uniqueIndex } from 'drizzle-orm/sqlite-core';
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

export type Membership = typeof memberships.$inferSelect;
export type NewMembership = typeof memberships.$inferInsert;
