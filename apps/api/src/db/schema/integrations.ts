import {
  CALLBACK_ORDER_STATUSES,
  CALLBACK_STATUSES,
  DELIVERY_OUTCOMES,
  INTEGRATION_EVENT_KINDS,
  INTEGRATION_PROVIDERS,
  INTEGRATION_STATUSES,
} from '@dinegrid/shared';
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
import { col, idColumn, inList } from './helpers';
import { menuItems, menuItemVariants } from './menu';
import { orders } from './orders';
import { tenants, users } from './platform';

/**
 * Order aggregator integrations (D-216). `integration_providers` is platform-wide: the
 * Super Admin turns each provider on or off for everyone. The rest belong to a restaurant.
 */
export const integrationProviders = sqliteTable(
  'integration_providers',
  {
    code: text('code', { enum: INTEGRATION_PROVIDERS }).primaryKey().notNull(),
    name: text('name').notNull(),
    enabled: integer('enabled', { mode: 'boolean' }).notNull(),
    note: text('note'),
    updatedAt: integer('updated_at', { mode: 'number' }).notNull(),
    updatedByUserId: text('updated_by_user_id').references(() => users.id),
  },
  (t) => [
    check('integration_providers_code_check', inList(t.code, INTEGRATION_PROVIDERS)),
    check(
      'integration_providers_check',
      sql`length(${col(t.name)}) BETWEEN 1 AND 40 AND ${col(t.enabled)} IN (0, 1)
        AND (${col(t.note)} IS NULL OR length(${col(t.note)}) <= 300)`,
    ),
  ],
);

/**
 * One outlet's connection to one provider. Requested by the restaurant, decided by the
 * Super Admin; once approved the restaurant connects it, which issues a signing secret
 * (stored encrypted with `PAYMENT_CREDENTIALS_KEY`, bound to the connection, shown once).
 * The webhook token is random and public; it names the connection in the address.
 */
export const tenantIntegrations = sqliteTable(
  'tenant_integrations',
  {
    id: idColumn(),
    tenantId: text('tenant_id')
      .notNull()
      .references(() => tenants.id),
    branchId: text('branch_id').notNull(),
    provider: text('provider', { enum: INTEGRATION_PROVIDERS })
      .notNull()
      .references(() => integrationProviders.code),
    externalStoreId: text('external_store_id').notNull(),
    partnerName: text('partner_name').notNull(),
    status: text('status', { enum: INTEGRATION_STATUSES }).notNull(),
    requestNote: text('request_note'),
    decisionNote: text('decision_note'),
    requestedByUserId: text('requested_by_user_id')
      .notNull()
      .references(() => users.id),
    requestedAt: integer('requested_at', { mode: 'number' }).notNull(),
    decidedByUserId: text('decided_by_user_id').references(() => users.id),
    decidedAt: integer('decided_at', { mode: 'number' }),
    webhookToken: text('webhook_token').notNull(),
    secretEnc: text('secret_enc'),
    secretHint: text('secret_hint'),
    connectedAt: integer('connected_at', { mode: 'number' }),
    callbackUrl: text('callback_url'),
    lastEventAt: integer('last_event_at', { mode: 'number' }),
    lastOrderAt: integer('last_order_at', { mode: 'number' }),
    lastErrorAt: integer('last_error_at', { mode: 'number' }),
    lastError: text('last_error'),
    version: integer('version', { mode: 'number' }).notNull().default(1),
    updatedAt: integer('updated_at', { mode: 'number' }).notNull(),
  },
  (t) => [
    uniqueIndex('tenant_integrations_id_tenant_unique').on(t.id, t.tenantId),
    uniqueIndex('tenant_integrations_outlet_unique').on(t.tenantId, t.branchId, t.provider),
    uniqueIndex('tenant_integrations_token_unique').on(t.webhookToken),
    index('tenant_integrations_status_idx').on(t.status, t.requestedAt),
    foreignKey({
      name: 'tenant_integrations_branch_fk',
      columns: [t.branchId, t.tenantId],
      foreignColumns: [branches.id, branches.tenantId],
    }),
    check('tenant_integrations_status_check', inList(t.status, INTEGRATION_STATUSES)),
    check('tenant_integrations_provider_check', inList(t.provider, INTEGRATION_PROVIDERS)),
    check(
      'tenant_integrations_check',
      sql`length(${col(t.externalStoreId)}) BETWEEN 1 AND 64
        AND length(${col(t.partnerName)}) BETWEEN 2 AND 60
        AND (${col(t.requestNote)} IS NULL OR length(${col(t.requestNote)}) <= 300)
        AND (${col(t.decisionNote)} IS NULL OR length(${col(t.decisionNote)}) <= 300)
        AND (${col(t.decidedAt)} IS NULL) = (${col(t.decidedByUserId)} IS NULL)
        AND (${col(t.status)} = 'requested' OR ${col(t.decidedAt)} IS NOT NULL)
        AND length(${col(t.webhookToken)}) >= 32
        AND (${col(t.secretEnc)} IS NULL OR ${col(t.secretEnc)} GLOB 'v1.*')
        AND (${col(t.secretEnc)} IS NULL) = (${col(t.secretHint)} IS NULL)
        AND (${col(t.secretEnc)} IS NULL) = (${col(t.connectedAt)} IS NULL)
        AND (${col(t.secretEnc)} IS NULL OR ${col(t.status)} IN ('approved', 'suspended'))
        AND (${col(t.callbackUrl)} IS NULL OR (${col(t.callbackUrl)} GLOB 'https://*' AND length(${col(t.callbackUrl)}) <= 300))
        AND (${col(t.lastErrorAt)} IS NULL) = (${col(t.lastError)} IS NULL)
        AND (${col(t.lastError)} IS NULL OR length(${col(t.lastError)}) <= 300)
        AND ${col(t.version)} >= 1`,
    ),
  ],
);

/** What happened to a connection, and who did it (append-only). */
export const integrationEvents = sqliteTable(
  'integration_events',
  {
    id: idColumn(),
    tenantId: text('tenant_id').notNull(),
    integrationId: text('integration_id').notNull(),
    kind: text('kind', { enum: INTEGRATION_EVENT_KINDS }).notNull(),
    note: text('note'),
    actorUserId: text('actor_user_id').references(() => users.id),
    createdAt: integer('created_at', { mode: 'number' }).notNull(),
  },
  (t) => [
    index('integration_events_integration_idx').on(t.tenantId, t.integrationId, t.createdAt),
    foreignKey({
      name: 'integration_events_integration_fk',
      columns: [t.integrationId, t.tenantId],
      foreignColumns: [tenantIntegrations.id, tenantIntegrations.tenantId],
    }),
    check('integration_events_kind_check', inList(t.kind, INTEGRATION_EVENT_KINDS)),
    check(
      'integration_events_note_check',
      sql`${col(t.note)} IS NULL OR length(${col(t.note)}) <= 300`,
    ),
  ],
);

/**
 * Every signed delivery the partner sent, with its outcome and the body as received (cut
 * to 16 KB): the record of what the platform said. A delivery id is handled once per
 * connection; a rejected one may be sent again and is tried again.
 */
export const integrationDeliveries = sqliteTable(
  'integration_deliveries',
  {
    id: idColumn(),
    tenantId: text('tenant_id').notNull(),
    integrationId: text('integration_id').notNull(),
    deliveryId: text('delivery_id').notNull(),
    event: text('event'),
    externalOrderId: text('external_order_id'),
    outcome: text('outcome', { enum: DELIVERY_OUTCOMES }).notNull(),
    error: text('error'),
    orderId: text('order_id'),
    payload: text('payload').notNull(),
    attempts: integer('attempts', { mode: 'number' }).notNull(),
    receivedAt: integer('received_at', { mode: 'number' }).notNull(),
    updatedAt: integer('updated_at', { mode: 'number' }).notNull(),
  },
  (t) => [
    uniqueIndex('integration_deliveries_unique').on(t.integrationId, t.deliveryId),
    index('integration_deliveries_recent_idx').on(t.tenantId, t.integrationId, t.receivedAt),
    foreignKey({
      name: 'integration_deliveries_integration_fk',
      columns: [t.integrationId, t.tenantId],
      foreignColumns: [tenantIntegrations.id, tenantIntegrations.tenantId],
    }),
    foreignKey({
      name: 'integration_deliveries_order_fk',
      columns: [t.orderId, t.tenantId],
      foreignColumns: [orders.id, orders.tenantId],
    }),
    check('integration_deliveries_outcome_check', inList(t.outcome, DELIVERY_OUTCOMES)),
    check(
      'integration_deliveries_check',
      sql`length(${col(t.deliveryId)}) BETWEEN 1 AND 64
        AND (${col(t.outcome)} = 'rejected') = (${col(t.error)} IS NOT NULL)
        AND (${col(t.outcome)} = 'rejected' OR ${col(t.orderId)} IS NOT NULL)
        AND (${col(t.error)} IS NULL OR length(${col(t.error)}) <= 300)
        AND length(${col(t.payload)}) <= 16384 AND ${col(t.attempts)} >= 1
        AND ${col(t.updatedAt)} >= ${col(t.receivedAt)}`,
    ),
  ],
);

/**
 * Status changes to report back to the partner at the connection's callback address,
 * queued in the same write as the change and sent by the scheduled sweep with retries.
 */
export const integrationCallbacks = sqliteTable(
  'integration_callbacks',
  {
    id: idColumn(),
    tenantId: text('tenant_id').notNull(),
    integrationId: text('integration_id').notNull(),
    orderId: text('order_id').notNull(),
    orderStatus: text('order_status', { enum: CALLBACK_ORDER_STATUSES }).notNull(),
    reason: text('reason'),
    state: text('state', { enum: CALLBACK_STATUSES }).notNull(),
    attempts: integer('attempts', { mode: 'number' }).notNull().default(0),
    nextAttemptAt: integer('next_attempt_at', { mode: 'number' }).notNull(),
    sentAt: integer('sent_at', { mode: 'number' }),
    lastError: text('last_error'),
    createdAt: integer('created_at', { mode: 'number' }).notNull(),
  },
  (t) => [
    index('integration_callbacks_due_idx').on(t.state, t.nextAttemptAt),
    index('integration_callbacks_integration_idx').on(t.tenantId, t.integrationId, t.state),
    foreignKey({
      name: 'integration_callbacks_integration_fk',
      columns: [t.integrationId, t.tenantId],
      foreignColumns: [tenantIntegrations.id, tenantIntegrations.tenantId],
    }),
    foreignKey({
      name: 'integration_callbacks_order_fk',
      columns: [t.orderId, t.tenantId],
      foreignColumns: [orders.id, orders.tenantId],
    }),
    check('integration_callbacks_status_check', inList(t.orderStatus, CALLBACK_ORDER_STATUSES)),
    check('integration_callbacks_state_check', inList(t.state, CALLBACK_STATUSES)),
    check(
      'integration_callbacks_check',
      sql`(${col(t.state)} = 'sent') = (${col(t.sentAt)} IS NOT NULL)
        AND ${col(t.attempts)} >= 0
        AND (${col(t.reason)} IS NULL OR length(${col(t.reason)}) <= 200)
        AND (${col(t.lastError)} IS NULL OR length(${col(t.lastError)}) <= 300)`,
    ),
  ],
);

/**
 * The restaurant's dish for a platform item reference, used for orders that arrive after
 * it is set (orders already recorded keep what they had).
 */
export const integrationItemMappings = sqliteTable(
  'integration_item_mappings',
  {
    tenantId: text('tenant_id').notNull(),
    integrationId: text('integration_id').notNull(),
    platformItemRef: text('platform_item_ref').notNull(),
    menuItemId: text('menu_item_id').notNull(),
    variantId: text('variant_id').notNull(),
    createdByUserId: text('created_by_user_id')
      .notNull()
      .references(() => users.id),
    createdAt: integer('created_at', { mode: 'number' }).notNull(),
  },
  (t) => [
    primaryKey({ columns: [t.integrationId, t.platformItemRef] }),
    foreignKey({
      name: 'integration_item_mappings_integration_fk',
      columns: [t.integrationId, t.tenantId],
      foreignColumns: [tenantIntegrations.id, tenantIntegrations.tenantId],
    }),
    foreignKey({
      name: 'integration_item_mappings_item_fk',
      columns: [t.menuItemId, t.tenantId],
      foreignColumns: [menuItems.id, menuItems.tenantId],
    }),
    foreignKey({
      name: 'integration_item_mappings_variant_fk',
      columns: [t.variantId, t.tenantId],
      foreignColumns: [menuItemVariants.id, menuItemVariants.tenantId],
    }),
    check(
      'integration_item_mappings_ref_check',
      sql`length(${col(t.platformItemRef)}) BETWEEN 1 AND 64`,
    ),
  ],
);
