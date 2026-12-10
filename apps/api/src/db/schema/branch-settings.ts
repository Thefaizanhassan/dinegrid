import { ORDER_CONFIRMATION_MODES } from '@dinegrid/shared';
import { sql } from 'drizzle-orm';
import { check, foreignKey, integer, sqliteTable, text } from 'drizzle-orm/sqlite-core';
import { branches } from './branches';
import { col, inList } from './helpers';
import { tenants, users } from './platform';

/**
 * Settings of one outlet (Task 3.2). A row exists only once someone changes a setting;
 * until then the defaults apply (`DEFAULT_ORDER_CONFIRMATION`). Kept apart from `branches`
 * so new settings never need that table (which almost everything points at) rebuilt.
 */
export const branchSettings = sqliteTable(
  'branch_settings',
  {
    branchId: text('branch_id').primaryKey().notNull(),
    tenantId: text('tenant_id')
      .notNull()
      .references(() => tenants.id),
    /** `staff`: phone orders wait for staff; `auto`: confirmed when placed. */
    orderConfirmation: text('order_confirmation', { enum: ORDER_CONFIRMATION_MODES }).notNull(),
    updatedAt: integer('updated_at', { mode: 'number' }).notNull(),
    updatedByUserId: text('updated_by_user_id')
      .notNull()
      .references(() => users.id),
  },
  (t) => [
    foreignKey({
      name: 'branch_settings_branch_fk',
      columns: [t.branchId, t.tenantId],
      foreignColumns: [branches.id, branches.tenantId],
    }),
    check(
      'branch_settings_order_confirmation_check',
      inList(t.orderConfirmation, ORDER_CONFIRMATION_MODES),
    ),
    check('branch_settings_updated_check', sql`${col(t.updatedAt)} >= 0`),
  ],
);

export type BranchSetting = typeof branchSettings.$inferSelect;
