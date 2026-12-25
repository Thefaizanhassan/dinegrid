import { RUNNING_COST_CATEGORIES, RUNNING_COST_NAME_MAX } from '@dinegrid/shared';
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
import { branches } from './branches';
import { col, idColumn, inList, timestamps } from './helpers';
import { tenants, users } from './platform';
import { memberships } from './tenancy';

/** What an outlet pays every month: rent, salaries… (D-241). Used only for estimated profit. */
export const runningCosts = sqliteTable(
  'running_costs',
  {
    id: idColumn(),
    tenantId: text('tenant_id')
      .notNull()
      .references(() => tenants.id),
    branchId: text('branch_id').notNull(),
    category: text('category', { enum: RUNNING_COST_CATEGORIES }).notNull(),
    name: text('name').notNull(),
    /** Per month. */
    amountMinor: integer('amount_minor', { mode: 'number' }).notNull(),
    /** `2026-12`, both included; no last month while it goes on. */
    fromMonth: text('from_month').notNull(),
    toMonth: text('to_month'),
    version: integer('version', { mode: 'number' }).notNull().default(1),
    ...timestamps(),
  },
  (t) => [
    index('running_costs_branch_idx').on(t.tenantId, t.branchId),
    foreignKey({
      name: 'running_costs_branch_fk',
      columns: [t.branchId, t.tenantId],
      foreignColumns: [branches.id, branches.tenantId],
    }),
    check('running_costs_category_check', inList(t.category, RUNNING_COST_CATEGORIES)),
    check(
      'running_costs_check',
      sql`length(${col(t.name)}) BETWEEN 2 AND ${sql.raw(String(RUNNING_COST_NAME_MAX))}
        AND ${col(t.amountMinor)} > 0 AND ${col(t.version)} >= 1
        AND ${col(t.fromMonth)} GLOB '20[0-9][0-9]-[01][0-9]'
        AND (${col(t.toMonth)} IS NULL OR (${col(t.toMonth)} GLOB '20[0-9][0-9]-[01][0-9]'
          AND ${col(t.toMonth)} >= ${col(t.fromMonth)}))`,
    ),
  ],
);

/**
 * Attendance (D-243): when a member started and ended work at an outlet. Going on duty
 * starts one and going off duty ends it; anyone else presses a button. One open shift per
 * member at a time.
 */
export const staffShifts = sqliteTable(
  'staff_shifts',
  {
    id: idColumn(),
    tenantId: text('tenant_id')
      .notNull()
      .references(() => tenants.id),
    membershipId: text('membership_id').notNull(),
    branchId: text('branch_id').notNull(),
    startedAt: integer('started_at', { mode: 'number' }).notNull(),
    endedAt: integer('ended_at', { mode: 'number' }),
    viaDuty: integer('via_duty', { mode: 'boolean' }).notNull(),
    /** Who typed its times in, when a manager added or corrected it. */
    correctedByUserId: text('corrected_by_user_id').references(() => users.id),
    version: integer('version', { mode: 'number' }).notNull().default(1),
  },
  (t) => [
    index('staff_shifts_branch_idx').on(t.tenantId, t.branchId, t.startedAt),
    index('staff_shifts_member_idx').on(t.tenantId, t.membershipId, t.startedAt),
    uniqueIndex('staff_shifts_open_unique')
      .on(t.membershipId)
      .where(sql`ended_at IS NULL`),
    foreignKey({
      name: 'staff_shifts_membership_fk',
      columns: [t.membershipId, t.tenantId],
      foreignColumns: [memberships.id, memberships.tenantId],
    }),
    foreignKey({
      name: 'staff_shifts_branch_fk',
      columns: [t.branchId, t.tenantId],
      foreignColumns: [branches.id, branches.tenantId],
    }),
    check(
      'staff_shifts_check',
      sql`(${col(t.endedAt)} IS NULL OR ${col(t.endedAt)} >= ${col(t.startedAt)})
        AND ${col(t.viaDuty)} IN (0, 1) AND ${col(t.version)} >= 1`,
    ),
  ],
);
