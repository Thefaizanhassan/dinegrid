import {
  FOOD_TYPES,
  ORDER_LINE_NOTE_MAX_LENGTH,
  ORDER_LINE_QUANTITY_MAX,
  ORDER_NOTE_MAX_LENGTH,
  ORDER_REJECT_REASON_MAX_LENGTH,
  ORDER_STATUSES,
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
import { diningSessions, guestSessions } from './dining';
import { col, idColumn, inList } from './helpers';
import { addonOptions, menuItems, menuItemVariants } from './menu';
import { tenants, users } from './platform';

const n = (value: number) => sql.raw(String(value));

/**
 * An order placed by a guest at a table (Task 2.9), or taken at the table by a member of
 * staff (Task 4.1). Priced by the server from the outlet's menu; every name, price and GST
 * rate is copied into the order and its lines, so later menu changes never change it.
 * Numbered #1, #2, … per outlet.
 *
 * Exactly one of `guest_session_id` (a phone) and `taken_by_user_id` (staff) is set. An
 * order taken by staff is confirmed by them when they send it: decided when placed, by the
 * same person.
 */
export const orders = sqliteTable(
  'orders',
  {
    id: idColumn(),
    tenantId: text('tenant_id')
      .notNull()
      .references(() => tenants.id),
    branchId: text('branch_id').notNull(),
    tableId: text('table_id').notNull(),
    diningSessionId: text('dining_session_id').notNull(),
    /** The phone that placed it; null when staff took the order (Task 4.1). */
    guestSessionId: text('guest_session_id'),
    /** The member of staff who took the order at the table (Task 4.1). */
    takenByUserId: text('taken_by_user_id').references(() => users.id),
    number: integer('number', { mode: 'number' }).notNull(),
    status: text('status', { enum: ORDER_STATUSES }).notNull(),
    /** The guest as they were when ordering (number and first name); null for staff orders. */
    guestNumber: integer('guest_number', { mode: 'number' }),
    guestName: text('guest_name'),
    note: text('note'),
    subtotalMinor: integer('subtotal_minor', { mode: 'number' }).notNull(),
    taxMinor: integer('tax_minor', { mode: 'number' }).notNull(),
    totalMinor: integer('total_minor', { mode: 'number' }).notNull(),
    /** Whether menu prices included GST when the order was priced (D-125). */
    taxInclusive: integer('tax_inclusive', { mode: 'boolean' }).notNull(),
    placedAt: integer('placed_at', { mode: 'number' }).notNull(),
    decidedAt: integer('decided_at', { mode: 'number' }),
    decidedByUserId: text('decided_by_user_id').references(() => users.id),
    /**
     * Confirmed when placed because the outlet does not ask staff to confirm phone orders
     * (Task 3.2): decided at the moment it was placed, by nobody.
     */
    autoConfirmed: integer('auto_confirmed', { mode: 'boolean' }).notNull().default(false),
    rejectReason: text('reject_reason'),
    version: integer('version', { mode: 'number' }).notNull().default(1),
  },
  (t) => [
    uniqueIndex('orders_branch_number_unique').on(t.branchId, t.number),
    uniqueIndex('orders_id_tenant_unique').on(t.id, t.tenantId),
    // Target of kitchen items' key: an item's outlet is its order's outlet (Task 3.3).
    uniqueIndex('orders_id_branch_tenant_unique').on(t.id, t.branchId, t.tenantId),
    // New orders of an outlet; a table's orders; orders this month (plan limit).
    index('orders_branch_status_idx').on(t.tenantId, t.branchId, t.status, t.placedAt),
    index('orders_dining_idx').on(t.tenantId, t.diningSessionId, t.placedAt),
    index('orders_tenant_placed_idx').on(t.tenantId, t.placedAt),
    foreignKey({
      name: 'orders_dining_fk',
      columns: [t.diningSessionId, t.tableId, t.branchId, t.tenantId],
      foreignColumns: [
        diningSessions.id,
        diningSessions.tableId,
        diningSessions.branchId,
        diningSessions.tenantId,
      ],
    }),
    foreignKey({
      name: 'orders_guest_fk',
      columns: [t.guestSessionId, t.tenantId],
      foreignColumns: [guestSessions.id, guestSessions.tenantId],
    }),
    check('orders_status_check', inList(t.status, ORDER_STATUSES)),
    check(
      'orders_number_check',
      sql`${col(t.number)} >= 1 AND (${col(t.guestNumber)} IS NULL OR ${col(t.guestNumber)} >= 1)`,
    ),
    check(
      'orders_source_check',
      sql`(${col(t.guestSessionId)} IS NULL) = (${col(t.guestNumber)} IS NULL)
        AND (${col(t.guestSessionId)} IS NULL) = (${col(t.takenByUserId)} IS NOT NULL)
        AND (${col(t.takenByUserId)} IS NULL OR (${col(t.status)} = 'confirmed'
          AND ${col(t.decidedByUserId)} = ${col(t.takenByUserId)}
          AND ${col(t.decidedAt)} = ${col(t.placedAt)} AND ${col(t.guestName)} IS NULL))`,
    ),
    check(
      'orders_amounts_check',
      sql`${col(t.subtotalMinor)} >= 0 AND ${col(t.taxMinor)} >= 0
        AND ${col(t.taxInclusive)} IN (0, 1)
        AND ${col(t.totalMinor)} = ${col(t.subtotalMinor)}
          + CASE WHEN ${col(t.taxInclusive)} = 1 THEN 0 ELSE ${col(t.taxMinor)} END
        AND (${col(t.taxInclusive)} = 0 OR ${col(t.taxMinor)} <= ${col(t.subtotalMinor)})`,
    ),
    check(
      'orders_decision_check',
      sql`(${col(t.status)} = 'placed') = (${col(t.decidedAt)} IS NULL)
        AND (${col(t.decidedAt)} IS NULL OR ${col(t.decidedAt)} >= ${col(t.placedAt)})
        AND ${col(t.autoConfirmed)} IN (0, 1)
        AND (${col(t.decidedByUserId)} IS NOT NULL)
          = (${col(t.decidedAt)} IS NOT NULL AND ${col(t.autoConfirmed)} = 0)
        AND (${col(t.autoConfirmed)} = 0
          OR (${col(t.status)} NOT IN ('placed', 'rejected') AND ${col(t.decidedAt)} = ${col(t.placedAt)}))
        AND (${col(t.status)} = 'rejected') = (${col(t.rejectReason)} IS NOT NULL)`,
    ),
    check(
      'orders_text_check',
      sql`(${col(t.note)} IS NULL OR length(${col(t.note)}) BETWEEN 1 AND ${n(ORDER_NOTE_MAX_LENGTH)})
        AND (${col(t.rejectReason)} IS NULL
          OR length(${col(t.rejectReason)}) BETWEEN 1 AND ${n(ORDER_REJECT_REASON_MAX_LENGTH)})`,
    ),
    check('orders_version_check', sql`${col(t.version)} >= 1`),
  ],
);

/** One line of an order: a dish in one size, with its add-ons, as priced. */
export const orderItems = sqliteTable(
  'order_items',
  {
    id: idColumn(),
    tenantId: text('tenant_id')
      .notNull()
      .references(() => tenants.id),
    orderId: text('order_id').notNull(),
    lineNumber: integer('line_number', { mode: 'number' }).notNull(),
    menuItemId: text('menu_item_id').notNull(),
    variantId: text('variant_id').notNull(),
    itemName: text('item_name').notNull(),
    variantName: text('variant_name').notNull(),
    foodType: text('food_type', { enum: FOOD_TYPES }).notNull(),
    quantity: integer('quantity', { mode: 'number' }).notNull(),
    /** Variant price plus add-ons, for one. */
    unitPriceMinor: integer('unit_price_minor', { mode: 'number' }).notNull(),
    taxRateBps: integer('tax_rate_bps', { mode: 'number' }).notNull(),
    subtotalMinor: integer('subtotal_minor', { mode: 'number' }).notNull(),
    taxMinor: integer('tax_minor', { mode: 'number' }).notNull(),
    totalMinor: integer('total_minor', { mode: 'number' }).notNull(),
    note: text('note'),
  },
  (t) => [
    uniqueIndex('order_items_line_unique').on(t.orderId, t.lineNumber),
    uniqueIndex('order_items_id_tenant_unique').on(t.id, t.tenantId),
    index('order_items_item_idx').on(t.tenantId, t.menuItemId),
    foreignKey({
      name: 'order_items_order_fk',
      columns: [t.orderId, t.tenantId],
      foreignColumns: [orders.id, orders.tenantId],
    }),
    foreignKey({
      name: 'order_items_item_fk',
      columns: [t.menuItemId, t.tenantId],
      foreignColumns: [menuItems.id, menuItems.tenantId],
    }),
    foreignKey({
      name: 'order_items_variant_fk',
      columns: [t.variantId, t.tenantId],
      foreignColumns: [menuItemVariants.id, menuItemVariants.tenantId],
    }),
    check('order_items_food_type_check', inList(t.foodType, FOOD_TYPES)),
    check(
      'order_items_amounts_check',
      sql`${col(t.lineNumber)} >= 1
        AND ${col(t.quantity)} BETWEEN 1 AND ${n(ORDER_LINE_QUANTITY_MAX)}
        AND ${col(t.unitPriceMinor)} >= 0 AND ${col(t.taxRateBps)} >= 0 AND ${col(t.taxMinor)} >= 0
        AND ${col(t.subtotalMinor)} = ${col(t.unitPriceMinor)} * ${col(t.quantity)}
        AND ${col(t.totalMinor)} IN (${col(t.subtotalMinor)}, ${col(t.subtotalMinor)} + ${col(t.taxMinor)})`,
    ),
    check(
      'order_items_text_check',
      sql`length(${col(t.itemName)}) >= 1 AND length(${col(t.variantName)}) >= 1
        AND (${col(t.note)} IS NULL OR length(${col(t.note)}) BETWEEN 1 AND ${n(ORDER_LINE_NOTE_MAX_LENGTH)})`,
    ),
  ],
);

/** The add-ons chosen in an order line, as priced. */
export const orderItemAddons = sqliteTable(
  'order_item_addons',
  {
    id: idColumn(),
    tenantId: text('tenant_id')
      .notNull()
      .references(() => tenants.id),
    orderItemId: text('order_item_id').notNull(),
    optionId: text('option_id').notNull(),
    groupName: text('group_name').notNull(),
    optionName: text('option_name').notNull(),
    priceMinor: integer('price_minor', { mode: 'number' }).notNull(),
    foodType: text('food_type', { enum: FOOD_TYPES }).notNull(),
    sortOrder: integer('sort_order', { mode: 'number' }).notNull(),
  },
  (t) => [
    uniqueIndex('order_item_addons_option_unique').on(t.orderItemId, t.optionId),
    foreignKey({
      name: 'order_item_addons_line_fk',
      columns: [t.orderItemId, t.tenantId],
      foreignColumns: [orderItems.id, orderItems.tenantId],
    }),
    foreignKey({
      name: 'order_item_addons_option_fk',
      columns: [t.optionId, t.tenantId],
      foreignColumns: [addonOptions.id, addonOptions.tenantId],
    }),
    check('order_item_addons_food_type_check', inList(t.foodType, FOOD_TYPES)),
    check(
      'order_item_addons_check',
      sql`${col(t.priceMinor)} >= 0 AND ${col(t.sortOrder)} >= 0
        AND length(${col(t.groupName)}) >= 1 AND length(${col(t.optionName)}) >= 1`,
    ),
  ],
);

/**
 * Remembered `Idempotency-Key`s (architecture.md §9): the key, a SHA-256 of the request it
 * came with, and what it created. The same key with the same request returns the same
 * result; with a different request it is refused. Kept 24 hours.
 */
export const idempotencyKeys = sqliteTable(
  'idempotency_keys',
  {
    tenantId: text('tenant_id')
      .notNull()
      .references(() => tenants.id),
    /** Who the key belongs to, e.g. `guest:<guest session id>`. */
    scope: text('scope').notNull(),
    key: text('key').notNull(),
    requestHash: text('request_hash').notNull(),
    /** The id of what the request created (an order). */
    resultId: text('result_id').notNull(),
    createdAt: integer('created_at', { mode: 'number' }).notNull(),
    expiresAt: integer('expires_at', { mode: 'number' }).notNull(),
  },
  (t) => [
    primaryKey({ name: 'idempotency_keys_pk', columns: [t.scope, t.key] }),
    index('idempotency_keys_expiry_idx').on(t.expiresAt),
    check(
      'idempotency_keys_check',
      sql`length(${col(t.requestHash)}) = 64 AND length(${col(t.key)}) BETWEEN 16 AND 64
        AND ${col(t.expiresAt)} > ${col(t.createdAt)}`,
    ),
  ],
);

export type Order = typeof orders.$inferSelect;
export type NewOrder = typeof orders.$inferInsert;
export type OrderItem = typeof orderItems.$inferSelect;
export type OrderItemAddon = typeof orderItemAddons.$inferSelect;
