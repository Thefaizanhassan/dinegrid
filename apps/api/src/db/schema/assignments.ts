import { ASSIGNMENT_NOTE_MAX_LENGTH, ASSIGNMENT_RELEASE_REASONS } from '@dinegrid/shared';
import { sql } from 'drizzle-orm';
import {
  check,
  foreignKey,
  index,
  integer,
  sqliteTable,
  text,
  uniqueIndex,
} from 'drizzle-orm/sqlite-core';
import { col, idColumn, inList } from './helpers';
import { tenants, users } from './platform';
import { diningTables } from './tables';
import { memberships } from './tenancy';

/**
 * Which waiter serves which table (Task 2.2, architecture.md §7.4). Append-only history:
 * a handover releases the active row (`released_at`) and inserts a new one in the same
 * batch. A partial unique index allows one active assignment per table.
 */
export const tableAssignments = sqliteTable(
  'table_assignments',
  {
    id: idColumn(),
    tenantId: text('tenant_id')
      .notNull()
      .references(() => tenants.id),
    branchId: text('branch_id').notNull(),
    tableId: text('table_id').notNull(),
    waiterMembershipId: text('waiter_membership_id').notNull(),
    assignedByUserId: text('assigned_by_user_id').references(() => users.id),
    handoverFromId: text('handover_from_id'),
    note: text('note'),
    assignedAt: integer('assigned_at', { mode: 'number' }).notNull(),
    releasedAt: integer('released_at', { mode: 'number' }),
    releasedByUserId: text('released_by_user_id').references(() => users.id),
    releaseReason: text('release_reason', { enum: ASSIGNMENT_RELEASE_REASONS }),
  },
  (t) => [
    // One active waiter per table.
    uniqueIndex('table_assignments_active_table_unique')
      .on(t.tableId)
      .where(sql`${col(t.releasedAt)} IS NULL`),
    // "My tables" and the waiter picker's counts.
    index('table_assignments_waiter_idx').on(t.tenantId, t.waiterMembershipId, t.releasedAt),
    // Active assignments of an outlet; history of a table.
    index('table_assignments_branch_idx').on(t.tenantId, t.branchId, t.releasedAt),
    index('table_assignments_table_idx').on(t.tenantId, t.tableId, t.id),
    // Target of handover_from_id: the previous assignment is in the same restaurant.
    uniqueIndex('table_assignments_id_tenant_unique').on(t.id, t.tenantId),
    foreignKey({
      name: 'table_assignments_table_fk',
      columns: [t.tableId, t.branchId, t.tenantId],
      foreignColumns: [diningTables.id, diningTables.branchId, diningTables.tenantId],
    }),
    foreignKey({
      name: 'table_assignments_waiter_fk',
      columns: [t.waiterMembershipId, t.tenantId],
      foreignColumns: [memberships.id, memberships.tenantId],
    }),
    foreignKey({
      name: 'table_assignments_handover_fk',
      columns: [t.handoverFromId, t.tenantId],
      foreignColumns: [t.id, t.tenantId],
    }),
    check(
      'table_assignments_note_check',
      sql`${col(t.note)} IS NULL OR length(trim(${col(t.note)})) BETWEEN 1 AND ${sql.raw(
        String(ASSIGNMENT_NOTE_MAX_LENGTH),
      )}`,
    ),
    check(
      'table_assignments_release_check',
      sql`(${col(t.releasedAt)} IS NULL) = (${col(t.releaseReason)} IS NULL)
        AND (${col(t.releasedAt)} IS NULL OR ${col(t.releasedAt)} >= ${col(t.assignedAt)})
        AND (${col(t.releasedAt)} IS NOT NULL OR ${col(t.releasedByUserId)} IS NULL)`,
    ),
    check(
      'table_assignments_reason_check',
      sql`${col(t.releaseReason)} IS NULL OR ${inList(t.releaseReason, ASSIGNMENT_RELEASE_REASONS)}`,
    ),
    check(
      'table_assignments_handover_check',
      sql`${col(t.handoverFromId)} IS NULL OR ${col(t.handoverFromId)} <> ${col(t.id)}`,
    ),
  ],
);

export type TableAssignment = typeof tableAssignments.$inferSelect;
export type NewTableAssignment = typeof tableAssignments.$inferInsert;
