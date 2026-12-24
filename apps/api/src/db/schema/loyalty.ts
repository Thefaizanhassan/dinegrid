import {
  COUPON_KINDS,
  COUPON_STATUSES,
  LOYALTY_ENTRY_KINDS,
  LOYALTY_REASON_MAX,
  type LoyaltyTier,
} from '@dinegrid/shared';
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
import { bills } from './billing';
import { customers } from './customers';
import { col, idColumn, inList, timestamps } from './helpers';
import { tenants, users } from './platform';

const n = (value: number) => sql.raw(String(value));

/** The loyalty programme (Task 6.2, D-237): one row per restaurant, once first saved. */
export const loyaltySettings = sqliteTable(
  'loyalty_settings',
  {
    tenantId: text('tenant_id')
      .primaryKey()
      .notNull()
      .references(() => tenants.id),
    enabled: integer('enabled', { mode: 'boolean' }).notNull(),
    pointsPer100: integer('points_per_100', { mode: 'number' }).notNull(),
    pointValueMinor: integer('point_value_minor', { mode: 'number' }).notNull(),
    minRedeemPoints: integer('min_redeem_points', { mode: 'number' }).notNull(),
    maxRedeemBps: integer('max_redeem_bps', { mode: 'number' }).notNull(),
    tiers: text('tiers', { mode: 'json' }).$type<LoyaltyTier[]>().notNull(),
    version: integer('version', { mode: 'number' }).notNull(),
    updatedAt: integer('updated_at', { mode: 'number' }).notNull(),
    updatedByUserId: text('updated_by_user_id')
      .notNull()
      .references(() => users.id),
  },
  (t) => [
    check(
      'loyalty_settings_check',
      sql`${col(t.enabled)} IN (0, 1) AND ${col(t.pointsPer100)} BETWEEN 1 AND 100
        AND ${col(t.pointValueMinor)} BETWEEN 1 AND 10000 AND ${col(t.minRedeemPoints)} >= 1
        AND ${col(t.maxRedeemBps)} BETWEEN 100 AND 10000 AND ${col(t.version)} >= 1
        AND json_valid(${col(t.tiers)}) AND json_type(${col(t.tiers)}) = 'array'`,
    ),
  ],
);

/**
 * Whose bill it is (D-236), with the earning rate it was issued under (D-237): what it
 * earns follows from the bill's own amounts whatever the settings say later.
 */
export const billCustomers = sqliteTable(
  'bill_customers',
  {
    billId: text('bill_id').primaryKey().notNull(),
    tenantId: text('tenant_id')
      .notNull()
      .references(() => tenants.id),
    customerId: text('customer_id').notNull(),
    /** 0 when no programme was running. */
    pointsPer100: integer('points_per_100', { mode: 'number' }).notNull(),
    earnPercent: integer('earn_percent', { mode: 'number' }).notNull(),
    createdAt: integer('created_at', { mode: 'number' }).notNull(),
  },
  (t) => [
    index('bill_customers_customer_idx').on(t.tenantId, t.customerId),
    foreignKey({
      name: 'bill_customers_bill_fk',
      columns: [t.billId, t.tenantId],
      foreignColumns: [bills.id, bills.tenantId],
    }),
    foreignKey({
      name: 'bill_customers_customer_fk',
      columns: [t.customerId, t.tenantId],
      foreignColumns: [customers.id, customers.tenantId],
    }),
    check(
      'bill_customers_check',
      sql`${col(t.pointsPer100)} BETWEEN 0 AND 100 AND ${col(t.earnPercent)} BETWEEN 100 AND 1000`,
    ),
  ],
);

/** The points ledger (D-237): append-only; `customers.points` is always its last balance. */
export const loyaltyEntries = sqliteTable(
  'loyalty_entries',
  {
    id: idColumn(),
    tenantId: text('tenant_id')
      .notNull()
      .references(() => tenants.id),
    customerId: text('customer_id').notNull(),
    kind: text('kind', { enum: LOYALTY_ENTRY_KINDS }).notNull(),
    points: integer('points', { mode: 'number' }).notNull(),
    balanceAfter: integer('balance_after', { mode: 'number' }).notNull(),
    billId: text('bill_id'),
    reason: text('reason'),
    createdAt: integer('created_at', { mode: 'number' }).notNull(),
    /** Null when a guest's online payment earned them. */
    createdByUserId: text('created_by_user_id').references(() => users.id),
  },
  (t) => [
    index('loyalty_entries_customer_idx').on(t.tenantId, t.customerId, t.createdAt),
    index('loyalty_entries_bill_idx').on(t.billId, t.kind),
    // Points are used on a bill once, and returned once.
    uniqueIndex('loyalty_entries_redeem_unique')
      .on(t.billId, t.kind)
      .where(sql`kind IN ('redeem', 'returned')`),
    foreignKey({
      name: 'loyalty_entries_customer_fk',
      columns: [t.customerId, t.tenantId],
      foreignColumns: [customers.id, customers.tenantId],
    }),
    foreignKey({
      name: 'loyalty_entries_bill_fk',
      columns: [t.billId, t.tenantId],
      foreignColumns: [bills.id, bills.tenantId],
    }),
    check('loyalty_entries_kind_check', inList(t.kind, LOYALTY_ENTRY_KINDS)),
    check(
      'loyalty_entries_check',
      sql`${col(t.points)} <> 0
        AND (${col(t.kind)} = 'adjust') = (${col(t.billId)} IS NULL)
        AND (${col(t.kind)} = 'adjust') = (${col(t.reason)} IS NOT NULL)
        AND (${col(t.kind)} NOT IN ('earn', 'returned') OR ${col(t.points)} > 0)
        AND (${col(t.kind)} NOT IN ('redeem', 'reversal') OR ${col(t.points)} < 0)
        AND (${col(t.reason)} IS NULL OR length(${col(t.reason)}) BETWEEN 3 AND ${n(LOYALTY_REASON_MAX)})`,
    ),
  ],
);

/** Coupons (Task 6.3, D-238). */
export const coupons = sqliteTable(
  'coupons',
  {
    id: idColumn(),
    tenantId: text('tenant_id')
      .notNull()
      .references(() => tenants.id),
    code: text('code').notNull(),
    description: text('description').notNull(),
    kind: text('kind', { enum: COUPON_KINDS }).notNull(),
    percentBps: integer('percent_bps', { mode: 'number' }),
    amountMinor: integer('amount_minor', { mode: 'number' }),
    maxDiscountMinor: integer('max_discount_minor', { mode: 'number' }),
    minSubtotalMinor: integer('min_subtotal_minor', { mode: 'number' }).notNull(),
    startsAt: integer('starts_at', { mode: 'number' }),
    endsAt: integer('ends_at', { mode: 'number' }),
    totalLimit: integer('total_limit', { mode: 'number' }),
    perCustomerLimit: integer('per_customer_limit', { mode: 'number' }),
    /** The outlets it works at (checked on the way in); null for every outlet. */
    branchIds: text('branch_ids', { mode: 'json' }).$type<string[]>(),
    showToGuests: integer('show_to_guests', { mode: 'boolean' }).notNull(),
    status: text('status', { enum: COUPON_STATUSES }).notNull(),
    version: integer('version', { mode: 'number' }).notNull().default(1),
    ...timestamps(),
  },
  (t) => [
    uniqueIndex('coupons_tenant_code_unique').on(t.tenantId, t.code),
    uniqueIndex('coupons_id_tenant_unique').on(t.id, t.tenantId),
    check('coupons_kind_check', inList(t.kind, COUPON_KINDS)),
    check('coupons_status_check', inList(t.status, COUPON_STATUSES)),
    check(
      'coupons_check',
      sql`length(${col(t.code)}) BETWEEN 3 AND 20 AND ${col(t.code)} NOT GLOB '*[^A-Z0-9]*'
        AND length(${col(t.description)}) BETWEEN 3 AND 120
        AND (${col(t.kind)} = 'percent') = (${col(t.percentBps)} IS NOT NULL)
        AND (${col(t.kind)} = 'amount') = (${col(t.amountMinor)} IS NOT NULL)
        AND (${col(t.percentBps)} IS NULL OR ${col(t.percentBps)} BETWEEN 100 AND 10000)
        AND (${col(t.amountMinor)} IS NULL OR ${col(t.amountMinor)} >= 100)
        AND (${col(t.maxDiscountMinor)} IS NULL OR ${col(t.maxDiscountMinor)} >= 100)
        AND ${col(t.minSubtotalMinor)} >= 0
        AND (${col(t.totalLimit)} IS NULL OR ${col(t.totalLimit)} >= 1)
        AND (${col(t.perCustomerLimit)} IS NULL OR ${col(t.perCustomerLimit)} >= 1)
        AND (${col(t.startsAt)} IS NULL OR ${col(t.endsAt)} IS NULL OR ${col(t.endsAt)} > ${col(t.startsAt)})
        AND (${col(t.branchIds)} IS NULL OR json_type(${col(t.branchIds)}) = 'array')
        AND ${col(t.showToGuests)} IN (0, 1) AND ${col(t.version)} >= 1`,
    ),
  ],
);

/** A coupon on a bill: one per bill. Cancelling the bill releases it (D-238). */
export const couponRedemptions = sqliteTable(
  'coupon_redemptions',
  {
    billId: text('bill_id').primaryKey().notNull(),
    tenantId: text('tenant_id')
      .notNull()
      .references(() => tenants.id),
    couponId: text('coupon_id').notNull(),
    customerId: text('customer_id'),
    discountMinor: integer('discount_minor', { mode: 'number' }).notNull(),
    createdAt: integer('created_at', { mode: 'number' }).notNull(),
    releasedAt: integer('released_at', { mode: 'number' }),
  },
  (t) => [
    index('coupon_redemptions_coupon_idx').on(t.tenantId, t.couponId, t.customerId),
    foreignKey({
      name: 'coupon_redemptions_bill_fk',
      columns: [t.billId, t.tenantId],
      foreignColumns: [bills.id, bills.tenantId],
    }),
    foreignKey({
      name: 'coupon_redemptions_coupon_fk',
      columns: [t.couponId, t.tenantId],
      foreignColumns: [coupons.id, coupons.tenantId],
    }),
    foreignKey({
      name: 'coupon_redemptions_customer_fk',
      columns: [t.customerId, t.tenantId],
      foreignColumns: [customers.id, customers.tenantId],
    }),
    check('coupon_redemptions_check', sql`${col(t.discountMinor)} >= 1`),
  ],
);

export type Coupon = typeof coupons.$inferSelect;
