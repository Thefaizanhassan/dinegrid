import {
  BILLING_PERIODS,
  PLAN_CODES,
  SUBSCRIPTION_STATUSES,
  type PlanFeature,
} from '@dinegrid/shared';
import { sql } from 'drizzle-orm';
import { check, integer, sqliteTable, text, uniqueIndex } from 'drizzle-orm/sqlite-core';
import { col, idColumn, inList, timestamps } from './helpers';
import { tenants } from './platform';

const limitCheck = (column: Parameters<typeof col>[0]) =>
  sql`${col(column)} IS NULL OR ${col(column)} >= 1`;

/**
 * The plans DineGrid sells. Platform-level (not tenant-owned). Seeded by migration with
 * placeholder prices and limits; the Super Admin edits them. Money: integer paise.
 * Limits: NULL = unlimited.
 */
export const subscriptionPlans = sqliteTable(
  'subscription_plans',
  {
    id: idColumn(),
    code: text('code', { enum: PLAN_CODES }).notNull(),
    name: text('name').notNull(),
    description: text('description').notNull(),
    currency: text('currency').notNull(),
    priceMonthlyMinor: integer('price_monthly_minor', { mode: 'number' }).notNull(),
    priceQuarterlyMinor: integer('price_quarterly_minor', { mode: 'number' }).notNull(),
    priceYearlyMinor: integer('price_yearly_minor', { mode: 'number' }).notNull(),
    maxBranches: integer('max_branches', { mode: 'number' }),
    maxStaff: integer('max_staff', { mode: 'number' }),
    maxTables: integer('max_tables', { mode: 'number' }),
    maxMonthlyOrders: integer('max_monthly_orders', { mode: 'number' }),
    maxStorageMb: integer('max_storage_mb', { mode: 'number' }),
    /** JSON array of PLAN_FEATURES codes. */
    features: text('features', { mode: 'json' }).$type<PlanFeature[]>().notNull(),
    isPublic: integer('is_public', { mode: 'boolean' }).notNull(),
    isPlaceholder: integer('is_placeholder', { mode: 'boolean' }).notNull(),
    sortOrder: integer('sort_order', { mode: 'number' }).notNull(),
    ...timestamps(),
  },
  (t) => [
    uniqueIndex('subscription_plans_code_unique').on(t.code),
    check('subscription_plans_code_check', inList(t.code, PLAN_CODES)),
    check('subscription_plans_name_check', sql`length(trim(${col(t.name)})) BETWEEN 1 AND 60`),
    check('subscription_plans_description_check', sql`length(${col(t.description)}) <= 500`),
    check('subscription_plans_currency_check', sql`${col(t.currency)} = 'INR'`),
    check(
      'subscription_plans_prices_check',
      sql`${col(t.priceMonthlyMinor)} >= 0 AND ${col(t.priceQuarterlyMinor)} >= 0 AND ${col(t.priceYearlyMinor)} >= 0`,
    ),
    check(
      'subscription_plans_limits_check',
      sql`(${limitCheck(t.maxBranches)}) AND (${limitCheck(t.maxStaff)}) AND (${limitCheck(t.maxTables)})
        AND (${limitCheck(t.maxMonthlyOrders)}) AND (${limitCheck(t.maxStorageMb)})`,
    ),
    check(
      'subscription_plans_features_check',
      sql`json_valid(${col(t.features)}) AND json_type(${col(t.features)}) = 'array'`,
    ),
    check(
      'subscription_plans_flags_check',
      sql`${col(t.isPublic)} IN (0, 1) AND ${col(t.isPlaceholder)} IN (0, 1)`,
    ),
    check('subscription_plans_timestamps_check', sql`${col(t.updatedAt)} >= ${col(t.createdAt)}`),
  ],
);

/**
 * A restaurant's current subscription: exactly one per tenant (history is in the audit
 * log). Tenant-owned: tenant routes read it through TenantDb.
 */
export const subscriptions = sqliteTable(
  'subscriptions',
  {
    id: idColumn(),
    tenantId: text('tenant_id')
      .notNull()
      .references(() => tenants.id),
    planId: text('plan_id')
      .notNull()
      .references(() => subscriptionPlans.id),
    status: text('status', { enum: SUBSCRIPTION_STATUSES }).notNull(),
    /** NULL while trialing. */
    billingPeriod: text('billing_period', { enum: BILLING_PERIODS }),
    trialEndsAt: integer('trial_ends_at', { mode: 'number' }),
    currentPeriodEnd: integer('current_period_end', { mode: 'number' }),
    ...timestamps(),
  },
  (t) => [
    uniqueIndex('subscriptions_tenant_unique').on(t.tenantId),
    check('subscriptions_status_check', inList(t.status, SUBSCRIPTION_STATUSES)),
    check(
      'subscriptions_billing_period_check',
      sql`${col(t.billingPeriod)} IS NULL OR ${inList(t.billingPeriod, BILLING_PERIODS)}`,
    ),
    check(
      'subscriptions_dates_check',
      sql`(${col(t.status)} = 'trialing' AND ${col(t.trialEndsAt)} IS NOT NULL)
        OR (${col(t.status)} = 'active' AND ${col(t.currentPeriodEnd)} IS NOT NULL AND ${col(t.billingPeriod)} IS NOT NULL)`,
    ),
    check('subscriptions_timestamps_check', sql`${col(t.updatedAt)} >= ${col(t.createdAt)}`),
  ],
);

export type SubscriptionPlan = typeof subscriptionPlans.$inferSelect;
export type Subscription = typeof subscriptions.$inferSelect;
export type NewSubscription = typeof subscriptions.$inferInsert;
