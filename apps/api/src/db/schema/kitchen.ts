import { KITCHEN_ITEM_STATUSES, STATION_NAME_MAX_LENGTH, STATION_STATUSES } from '@dinegrid/shared';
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
import { col, idColumn, inList, timestamps } from './helpers';
import { menuItems } from './menu';
import { orderItems, orders } from './orders';
import { tenants, users } from './platform';

const n = (value: number) => sql.raw(String(value));

/**
 * A place in an outlet's kitchen that prepares some of the dishes ("Tandoor", "Bar")
 * (Task 3.3). At most one active station per outlet is the default: it takes every dish that
 * has no route in that outlet. Archived, never deleted, so kitchen items keep their station.
 */
export const kitchenStations = sqliteTable(
  'kitchen_stations',
  {
    id: idColumn(),
    tenantId: text('tenant_id')
      .notNull()
      .references(() => tenants.id),
    branchId: text('branch_id').notNull(),
    name: text('name').notNull(),
    isDefault: integer('is_default', { mode: 'boolean' }).notNull().default(false),
    status: text('status', { enum: STATION_STATUSES }).notNull(),
    archivedAt: integer('archived_at', { mode: 'number' }),
    ...timestamps(),
  },
  (t) => [
    index('kitchen_stations_tenant_branch_idx').on(t.tenantId, t.branchId),
    // Active names are unique in the outlet; an archived station's name may be used again.
    uniqueIndex('kitchen_stations_branch_name_unique')
      .on(t.branchId, t.name)
      .where(sql`${col(t.status)} = 'active'`),
    uniqueIndex('kitchen_stations_branch_default_unique')
      .on(t.branchId)
      .where(sql`${col(t.isDefault)} = 1`),
    // Target of composite keys: a route's or an item's station is in its own outlet.
    uniqueIndex('kitchen_stations_id_branch_tenant_unique').on(t.id, t.branchId, t.tenantId),
    foreignKey({
      name: 'kitchen_stations_branch_fk',
      columns: [t.branchId, t.tenantId],
      foreignColumns: [branches.id, branches.tenantId],
    }),
    check(
      'kitchen_stations_check',
      sql`length(trim(${col(t.name)})) BETWEEN 1 AND ${n(STATION_NAME_MAX_LENGTH)}
        AND ${inList(t.status, STATION_STATUSES)}
        AND (${col(t.status)} = 'archived') = (${col(t.archivedAt)} IS NOT NULL)
        AND ${col(t.isDefault)} IN (0, 1)
        AND NOT (${col(t.isDefault)} = 1 AND ${col(t.status)} = 'archived')`,
    ),
  ],
);

/**
 * Which station prepares a dish in an outlet (the menu is shared by the restaurant's
 * outlets; stations are not). No row: the outlet's default station.
 */
export const menuItemStations = sqliteTable(
  'menu_item_stations',
  {
    tenantId: text('tenant_id')
      .notNull()
      .references(() => tenants.id),
    branchId: text('branch_id').notNull(),
    menuItemId: text('menu_item_id').notNull(),
    stationId: text('station_id').notNull(),
    updatedAt: integer('updated_at', { mode: 'number' }).notNull(),
  },
  (t) => [
    primaryKey({ name: 'menu_item_stations_pk', columns: [t.menuItemId, t.branchId] }),
    index('menu_item_stations_branch_idx').on(t.tenantId, t.branchId),
    index('menu_item_stations_station_idx').on(t.stationId),
    foreignKey({
      name: 'menu_item_stations_item_fk',
      columns: [t.menuItemId, t.tenantId],
      foreignColumns: [menuItems.id, menuItems.tenantId],
    }),
    foreignKey({
      name: 'menu_item_stations_station_fk',
      columns: [t.stationId, t.branchId, t.tenantId],
      foreignColumns: [kitchenStations.id, kitchenStations.branchId, kitchenStations.tenantId],
    }),
    check('menu_item_stations_updated_check', sql`${col(t.updatedAt)} >= 0`),
  ],
);

/**
 * An order line in the kitchen (Task 3.3): created for every line when the order is
 * confirmed, in the same batch, so a confirmed order is always in the kitchen and a line is
 * there once (the order line's id is the key). It moves one step at a time; the times of
 * later steps are cleared when it goes back.
 */
export const kitchenItems = sqliteTable(
  'kitchen_items',
  {
    orderItemId: text('order_item_id').primaryKey().notNull(),
    tenantId: text('tenant_id')
      .notNull()
      .references(() => tenants.id),
    branchId: text('branch_id').notNull(),
    orderId: text('order_id').notNull(),
    /** Null when the outlet had no station for the dish (shown under "All stations"). */
    stationId: text('station_id'),
    status: text('status', { enum: KITCHEN_ITEM_STATUSES }).notNull(),
    queuedAt: integer('queued_at', { mode: 'number' }).notNull(),
    startedAt: integer('started_at', { mode: 'number' }),
    readyAt: integer('ready_at', { mode: 'number' }),
    servedAt: integer('served_at', { mode: 'number' }),
    updatedAt: integer('updated_at', { mode: 'number' }).notNull(),
    /** Who made the last step; null until someone does (the confirmation queues it). */
    updatedByUserId: text('updated_by_user_id').references(() => users.id),
    version: integer('version', { mode: 'number' }).notNull().default(1),
  },
  (t) => [
    index('kitchen_items_branch_status_idx').on(t.tenantId, t.branchId, t.status, t.queuedAt),
    index('kitchen_items_order_idx').on(t.tenantId, t.orderId),
    index('kitchen_items_station_idx').on(t.stationId, t.status),
    foreignKey({
      name: 'kitchen_items_line_fk',
      columns: [t.orderItemId, t.tenantId],
      foreignColumns: [orderItems.id, orderItems.tenantId],
    }),
    foreignKey({
      name: 'kitchen_items_order_fk',
      columns: [t.orderId, t.branchId, t.tenantId],
      foreignColumns: [orders.id, orders.branchId, orders.tenantId],
    }),
    foreignKey({
      name: 'kitchen_items_station_fk',
      columns: [t.stationId, t.branchId, t.tenantId],
      foreignColumns: [kitchenStations.id, kitchenStations.branchId, kitchenStations.tenantId],
    }),
    check('kitchen_items_status_check', inList(t.status, KITCHEN_ITEM_STATUSES)),
    check(
      'kitchen_items_steps_check',
      sql`(${col(t.startedAt)} IS NULL) = (${col(t.status)} = 'queued')
        AND (${col(t.readyAt)} IS NULL) = (${col(t.status)} IN ('queued', 'preparing'))
        AND (${col(t.servedAt)} IS NULL) = (${col(t.status)} <> 'served')
        AND (${col(t.startedAt)} IS NULL OR ${col(t.startedAt)} >= ${col(t.queuedAt)})
        AND (${col(t.readyAt)} IS NULL OR ${col(t.readyAt)} >= ${col(t.startedAt)})
        AND (${col(t.servedAt)} IS NULL OR ${col(t.servedAt)} >= ${col(t.readyAt)})
        AND ${col(t.updatedAt)} >= ${col(t.queuedAt)}
        AND ${col(t.version)} >= 1`,
    ),
  ],
);

export type KitchenStation = typeof kitchenStations.$inferSelect;
export type KitchenItem = typeof kitchenItems.$inferSelect;
