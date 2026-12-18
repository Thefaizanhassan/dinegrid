import { PAYMENT_PROVIDERS } from '@dinegrid/shared';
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
import { bills, payments } from './billing';
import { col, idColumn, inList } from './helpers';
import { tenants, users } from './platform';

/**
 * The restaurant's own payment gateway account (Task 4.5, D-016, D-189, D-195): its
 * Razorpay keys. The key secret and webhook secret are stored encrypted with the server's
 * `PAYMENT_CREDENTIALS_KEY` (AES-GCM, bound to the restaurant) and are never sent back.
 * One row per restaurant; none until the owner enters keys.
 */
export const paymentGatewayAccounts = sqliteTable(
  'payment_gateway_accounts',
  {
    tenantId: text('tenant_id')
      .primaryKey()
      .notNull()
      .references(() => tenants.id),
    provider: text('provider', { enum: PAYMENT_PROVIDERS }).notNull(),
    keyId: text('key_id').notNull(),
    keySecretEnc: text('key_secret_enc').notNull(),
    /** The last 4 characters of the key secret, to recognise it on screen. */
    keySecretHint: text('key_secret_hint').notNull(),
    webhookSecretEnc: text('webhook_secret_enc'),
    /** Random, public: names the restaurant in the webhook address without its id. */
    webhookToken: text('webhook_token').notNull(),
    enabled: integer('enabled', { mode: 'boolean' }).notNull(),
    version: integer('version', { mode: 'number' }).notNull().default(1),
    updatedAt: integer('updated_at', { mode: 'number' }).notNull(),
    updatedByUserId: text('updated_by_user_id')
      .notNull()
      .references(() => users.id),
  },
  (t) => [
    uniqueIndex('payment_gateway_accounts_webhook_unique').on(t.webhookToken),
    check('payment_gateway_accounts_provider_check', inList(t.provider, PAYMENT_PROVIDERS)),
    check(
      'payment_gateway_accounts_check',
      sql`length(${col(t.keyId)}) BETWEEN 8 AND 64
        AND ${col(t.keySecretEnc)} GLOB 'v1.*' AND length(${col(t.keySecretHint)}) = 4
        AND (${col(t.webhookSecretEnc)} IS NULL OR ${col(t.webhookSecretEnc)} GLOB 'v1.*')
        AND length(${col(t.webhookToken)}) >= 32
        AND ${col(t.enabled)} IN (0, 1) AND ${col(t.version)} >= 1
        AND ${col(t.updatedAt)} >= 0`,
    ),
  ],
);

export const GATEWAY_ORDER_STATUSES = ['created', 'paid', 'unapplied'] as const;

/**
 * One attempt by a guest to pay a bill online: the gateway order created for it with the
 * restaurant's keys. `paid` once the server has confirmed the payment with the gateway and
 * recorded it; `unapplied` when a confirmed payment came for a bill that no longer needed
 * it (paid meanwhile): the restaurant refunds it. A payment is recorded at most once: the
 * status moves from `created` once, and `payments` keeps a gateway payment id once.
 */
export const gatewayOrders = sqliteTable(
  'gateway_orders',
  {
    id: idColumn(),
    tenantId: text('tenant_id')
      .notNull()
      .references(() => tenants.id),
    branchId: text('branch_id').notNull(),
    billId: text('bill_id').notNull(),
    provider: text('provider', { enum: PAYMENT_PROVIDERS }).notNull(),
    providerOrderId: text('provider_order_id').notNull(),
    amountMinor: integer('amount_minor', { mode: 'number' }).notNull(),
    status: text('status', { enum: GATEWAY_ORDER_STATUSES }).notNull(),
    /** The guest who started it, when it was a guest. */
    guestSessionId: text('guest_session_id'),
    providerPaymentId: text('provider_payment_id'),
    /** Our payment, once recorded. */
    paymentId: text('payment_id'),
    createdAt: integer('created_at', { mode: 'number' }).notNull(),
    /** Staff cannot take payment for the bill until then while it is `created`. */
    holdUntil: integer('hold_until', { mode: 'number' }).notNull(),
    updatedAt: integer('updated_at', { mode: 'number' }).notNull(),
  },
  (t) => [
    uniqueIndex('gateway_orders_provider_unique').on(t.tenantId, t.providerOrderId),
    // Lets a refund name its unapplied online payment, checked by the database (Task 4.7).
    uniqueIndex('gateway_orders_id_tenant_unique').on(t.id, t.tenantId),
    index('gateway_orders_bill_idx').on(t.tenantId, t.billId, t.createdAt),
    foreignKey({
      name: 'gateway_orders_bill_fk',
      columns: [t.billId, t.branchId, t.tenantId],
      foreignColumns: [bills.id, bills.branchId, bills.tenantId],
    }),
    foreignKey({
      name: 'gateway_orders_payment_fk',
      columns: [t.paymentId, t.tenantId],
      foreignColumns: [payments.id, payments.tenantId],
    }),
    check('gateway_orders_status_check', inList(t.status, GATEWAY_ORDER_STATUSES)),
    check('gateway_orders_provider_check', inList(t.provider, PAYMENT_PROVIDERS)),
    check(
      'gateway_orders_check',
      sql`${col(t.amountMinor)} >= 100 AND ${col(t.amountMinor)} % 100 = 0
        AND length(${col(t.providerOrderId)}) BETWEEN 6 AND 64
        AND (${col(t.status)} = 'paid') = (${col(t.paymentId)} IS NOT NULL)
        AND (${col(t.status)} = 'created') = (${col(t.providerPaymentId)} IS NULL)
        AND ${col(t.createdAt)} >= 0 AND ${col(t.holdUntil)} >= ${col(t.createdAt)}
        AND ${col(t.updatedAt)} >= ${col(t.createdAt)}`,
    ),
  ],
);

export type PaymentGatewayAccount = typeof paymentGatewayAccounts.$inferSelect;
export type GatewayOrder = typeof gatewayOrders.$inferSelect;
