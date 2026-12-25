import {
  DEFAULT_ORDER_RADIUS_M,
  ORDER_CONFIRMATION_MODES,
  STAFF_ALERT_MODES,
} from '@dinegrid/shared';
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
    /** 1: give tables to an on-duty waiter automatically (D-210). */
    autoAssignWaiters: integer('auto_assign_waiters', { mode: 'boolean' }).notNull().default(true),
    /** Who hears table events: the table's waiter, or every member who handles them. */
    staffAlerts: text('staff_alerts', { enum: STAFF_ALERT_MODES }).notNull().default('assigned'),
    /** 1: bills carry the UPI code, once the restaurant has a UPI ID (D-248). */
    upiQrOnBills: integer('upi_qr_on_bills', { mode: 'boolean' }).notNull().default(true),
    /** 1: guests' phones join and order only near the outlet (D-249). */
    locationOrdering: integer('location_ordering', { mode: 'boolean' }).notNull().default(false),
    /** Where the outlet is, in millionths of a degree; null until set. */
    latitudeE6: integer('latitude_e6'),
    longitudeE6: integer('longitude_e6'),
    orderRadiusM: integer('order_radius_m').notNull().default(DEFAULT_ORDER_RADIUS_M),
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
