import {
  BILLING_PERIODS,
  MAX_DISCOUNT_BPS,
  MAX_INCREASE_BPS,
  PLAN_CODES,
  PLAN_LIMITS,
  PLAN_REQUEST_STATUSES,
  PRICE_OVERRIDE_KINDS,
  SUBSCRIPTION_STATUSES,
  type PlanDiscounts,
  type PlanFeature,
} from '@dinegrid/shared';
import { sql } from 'drizzle-orm';
import {
  check,
  index,
  integer,
  primaryKey,
  sqliteTable,
  text,
  uniqueIndex,
} from 'drizzle-orm/sqlite-core';
import { col, idColumn, inList, timestamps } from './helpers';
import { tenants, users } from './platform';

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
    /** JSON: the discount per billing period (D-253); `{}` means none. Checked by the server. */
    discounts: text('discounts', { mode: 'json' }).$type<PlanDiscounts>().notNull().default({}),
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

/**
 * A restaurant's own price for one plan and billing period, from a date on (D-217).
 * Append-only: the row with the latest start not after now applies, so every row is the
 * history. `standard` ends an earlier change. Value: paise, or basis points for percents.
 */
export const subscriptionPriceOverrides = sqliteTable(
  'subscription_price_overrides',
  {
    id: idColumn(),
    tenantId: text('tenant_id')
      .notNull()
      .references(() => tenants.id),
    planId: text('plan_id')
      .notNull()
      .references(() => subscriptionPlans.id),
    billingPeriod: text('billing_period', { enum: BILLING_PERIODS }).notNull(),
    kind: text('kind', { enum: PRICE_OVERRIDE_KINDS }).notNull(),
    value: integer('value', { mode: 'number' }),
    currency: text('currency').notNull(),
    effectiveFrom: integer('effective_from', { mode: 'number' }).notNull(),
    reason: text('reason').notNull(),
    createdByUserId: text('created_by_user_id').references(() => users.id),
    createdAt: integer('created_at', { mode: 'number' }).notNull(),
  },
  (t) => [
    index('subscription_price_overrides_tenant_idx').on(
      t.tenantId,
      t.planId,
      t.billingPeriod,
      t.effectiveFrom,
    ),
    check('subscription_price_overrides_period_check', inList(t.billingPeriod, BILLING_PERIODS)),
    check('subscription_price_overrides_kind_check', inList(t.kind, PRICE_OVERRIDE_KINDS)),
    check(
      'subscription_price_overrides_value_check',
      sql`(${col(t.kind)} = 'standard' AND ${col(t.value)} IS NULL)
        OR (${col(t.kind)} = 'custom' AND ${col(t.value)} >= 0)
        OR (${col(t.kind)} = 'discount_percent' AND ${col(t.value)} BETWEEN 1 AND ${sql.raw(String(MAX_DISCOUNT_BPS))})
        OR (${col(t.kind)} = 'increase_percent' AND ${col(t.value)} BETWEEN 1 AND ${sql.raw(String(MAX_INCREASE_BPS))})
        OR (${col(t.kind)} IN ('discount_amount', 'increase_amount') AND ${col(t.value)} >= 1)`,
    ),
    check(
      'subscription_price_overrides_check',
      sql`${col(t.currency)} = 'INR' AND length(trim(${col(t.reason)})) BETWEEN 1 AND 500`,
    ),
  ],
);

/**
 * A restaurant's own value for a plan limit (D-217); no row means the plan's value.
 * NULL value = unlimited. Changes are in the audit log.
 */
export const subscriptionLimitOverrides = sqliteTable(
  'subscription_limit_overrides',
  {
    tenantId: text('tenant_id')
      .notNull()
      .references(() => tenants.id),
    limitCode: text('limit_code', { enum: PLAN_LIMITS }).notNull(),
    value: integer('value', { mode: 'number' }),
    reason: text('reason').notNull(),
    updatedByUserId: text('updated_by_user_id').references(() => users.id),
    updatedAt: integer('updated_at', { mode: 'number' }).notNull(),
  },
  (t) => [
    primaryKey({ columns: [t.tenantId, t.limitCode] }),
    check('subscription_limit_overrides_code_check', inList(t.limitCode, PLAN_LIMITS)),
    check(
      'subscription_limit_overrides_check',
      sql`(${col(t.value)} IS NULL OR ${col(t.value)} >= 1)
        AND length(trim(${col(t.reason)})) BETWEEN 1 AND 500`,
    ),
  ],
);

/**
 * The owner asks for a higher plan (D-217). While the restaurant is on trial it moves at
 * once and the row is written `completed`; a paying restaurant's request waits for the
 * Super Admin, who completes it once payment is arranged. One pending request at a time.
 */
export const planChangeRequests = sqliteTable(
  'plan_change_requests',
  {
    id: idColumn(),
    tenantId: text('tenant_id')
      .notNull()
      .references(() => tenants.id),
    planId: text('plan_id')
      .notNull()
      .references(() => subscriptionPlans.id),
    fromPlanId: text('from_plan_id')
      .notNull()
      .references(() => subscriptionPlans.id),
    billingPeriod: text('billing_period', { enum: BILLING_PERIODS }).notNull(),
    status: text('status', { enum: PLAN_REQUEST_STATUSES }).notNull(),
    note: text('note'),
    decisionNote: text('decision_note'),
    requestedByUserId: text('requested_by_user_id')
      .notNull()
      .references(() => users.id),
    requestedAt: integer('requested_at', { mode: 'number' }).notNull(),
    decidedByUserId: text('decided_by_user_id').references(() => users.id),
    decidedAt: integer('decided_at', { mode: 'number' }),
  },
  (t) => [
    uniqueIndex('plan_change_requests_pending_unique')
      .on(t.tenantId)
      .where(sql`${col(t.status)} = 'pending'`),
    index('plan_change_requests_tenant_idx').on(t.tenantId, t.requestedAt),
    check('plan_change_requests_period_check', inList(t.billingPeriod, BILLING_PERIODS)),
    check('plan_change_requests_status_check', inList(t.status, PLAN_REQUEST_STATUSES)),
    check(
      'plan_change_requests_check',
      sql`(${col(t.note)} IS NULL OR length(${col(t.note)}) <= 500)
        AND (${col(t.decisionNote)} IS NULL OR length(${col(t.decisionNote)}) <= 500)
        AND ((${col(t.status)} = 'pending') = (${col(t.decidedAt)} IS NULL))`,
    ),
  ],
);

export type SubscriptionPlan = typeof subscriptionPlans.$inferSelect;
export type PriceOverride = typeof subscriptionPriceOverrides.$inferSelect;
export type LimitOverride = typeof subscriptionLimitOverrides.$inferSelect;
export type PlanChangeRequest = typeof planChangeRequests.$inferSelect;
export type Subscription = typeof subscriptions.$inferSelect;
export type NewSubscription = typeof subscriptions.$inferInsert;
