import {
  ADDON_GROUP_NAME_MAX_LENGTH,
  ADDON_OPTION_NAME_MAX_LENGTH,
  ADDON_SELECT_MAX,
  CATEGORY_DESCRIPTION_MAX_LENGTH,
  CATEGORY_NAME_MAX_LENGTH,
  FOOD_TYPES,
  ITEM_DESCRIPTION_MAX_LENGTH,
  ITEM_NAME_MAX_LENGTH,
  MENU_ENTRY_STATUSES,
  MENU_PRICE_MAX_MINOR,
  MENU_SORT_ORDER_MAX,
  TAX_RATE_MAX_BPS,
  TAX_RATE_STEP_BPS,
  VARIANT_NAME_MAX_LENGTH,
} from '@dinegrid/shared';
import { sql, type SQL } from 'drizzle-orm';
import {
  check,
  foreignKey,
  index,
  integer,
  primaryKey,
  sqliteTable,
  text,
  uniqueIndex,
  type AnySQLiteColumn,
} from 'drizzle-orm/sqlite-core';
import { branches } from './branches';
import { col, idColumn, inList, timestamps } from './helpers';
import { tenants, users } from './platform';
import { mediaAssets } from './profile';

const n = (value: number) => sql.raw(String(value));

/** Trimmed text between 1 and `max` characters. */
const nameCheck = (column: AnySQLiteColumn, max: number): SQL =>
  sql`length(${col(column)}) BETWEEN 1 AND ${n(max)} AND ${col(column)} = trim(${col(column)})`;

const optionalTextCheck = (column: AnySQLiteColumn, max: number): SQL =>
  sql`${col(column)} IS NULL OR (length(${col(column)}) BETWEEN 1 AND ${n(max)} AND ${col(column)} = trim(${col(column)}))`;

const priceCheck = (column: AnySQLiteColumn): SQL =>
  sql`${col(column)} BETWEEN 0 AND ${n(MENU_PRICE_MAX_MINOR)}`;

const sortCheck = (column: AnySQLiteColumn): SQL =>
  sql`${col(column)} BETWEEN 0 AND ${n(MENU_SORT_ORDER_MAX)}`;

const archivedCheck = (status: AnySQLiteColumn, archivedAt: AnySQLiteColumn): SQL =>
  sql`(${col(status)} = 'archived') = (${col(archivedAt)} IS NOT NULL)`;

/** A menu section ("Starters", "Mains"). Names are unique per restaurant, archived included. */
export const menuCategories = sqliteTable(
  'menu_categories',
  {
    id: idColumn(),
    tenantId: text('tenant_id')
      .notNull()
      .references(() => tenants.id),
    name: text('name').notNull(),
    description: text('description'),
    sortOrder: integer('sort_order', { mode: 'number' }).notNull(),
    status: text('status', { enum: MENU_ENTRY_STATUSES }).notNull(),
    archivedAt: integer('archived_at', { mode: 'number' }),
    ...timestamps(),
  },
  (t) => [
    uniqueIndex('menu_categories_tenant_name_unique').on(t.tenantId, t.name),
    uniqueIndex('menu_categories_id_tenant_unique').on(t.id, t.tenantId),
    check('menu_categories_name_check', nameCheck(t.name, CATEGORY_NAME_MAX_LENGTH)),
    check(
      'menu_categories_description_check',
      optionalTextCheck(t.description, CATEGORY_DESCRIPTION_MAX_LENGTH),
    ),
    check('menu_categories_sort_order_check', sortCheck(t.sortOrder)),
    check('menu_categories_status_check', inList(t.status, MENU_ENTRY_STATUSES)),
    check('menu_categories_archived_check', archivedCheck(t.status, t.archivedAt)),
  ],
);

/**
 * A dish or drink. Its prices are in its variants (at least one). `version` increases on
 * every save so two editors cannot overwrite each other.
 */
export const menuItems = sqliteTable(
  'menu_items',
  {
    id: idColumn(),
    tenantId: text('tenant_id')
      .notNull()
      .references(() => tenants.id),
    categoryId: text('category_id').notNull(),
    name: text('name').notNull(),
    description: text('description'),
    foodType: text('food_type', { enum: FOOD_TYPES }).notNull(),
    taxRateBps: integer('tax_rate_bps', { mode: 'number' }).notNull(),
    imageMediaId: text('image_media_id'),
    sortOrder: integer('sort_order', { mode: 'number' }).notNull(),
    status: text('status', { enum: MENU_ENTRY_STATUSES }).notNull(),
    version: integer('version', { mode: 'number' }).notNull(),
    archivedAt: integer('archived_at', { mode: 'number' }),
    ...timestamps(),
  },
  (t) => [
    uniqueIndex('menu_items_category_name_unique').on(t.categoryId, t.name),
    uniqueIndex('menu_items_id_tenant_unique').on(t.id, t.tenantId),
    index('menu_items_tenant_idx').on(t.tenantId, t.status),
    foreignKey({
      name: 'menu_items_category_fk',
      columns: [t.categoryId, t.tenantId],
      foreignColumns: [menuCategories.id, menuCategories.tenantId],
    }),
    // The photo belongs to the same restaurant.
    foreignKey({
      name: 'menu_items_image_fk',
      columns: [t.imageMediaId, t.tenantId],
      foreignColumns: [mediaAssets.id, mediaAssets.tenantId],
    }),
    check('menu_items_name_check', nameCheck(t.name, ITEM_NAME_MAX_LENGTH)),
    check(
      'menu_items_description_check',
      optionalTextCheck(t.description, ITEM_DESCRIPTION_MAX_LENGTH),
    ),
    check('menu_items_food_type_check', inList(t.foodType, FOOD_TYPES)),
    check(
      'menu_items_tax_rate_check',
      sql`${col(t.taxRateBps)} BETWEEN 0 AND ${n(TAX_RATE_MAX_BPS)} AND ${col(t.taxRateBps)} % ${n(TAX_RATE_STEP_BPS)} = 0`,
    ),
    check('menu_items_sort_order_check', sortCheck(t.sortOrder)),
    check('menu_items_status_check', inList(t.status, MENU_ENTRY_STATUSES)),
    check('menu_items_archived_check', archivedCheck(t.status, t.archivedAt)),
    check('menu_items_version_check', sql`${col(t.version)} >= 1`),
  ],
);

/** A size or portion of an item with its price ("Half", "Full", or "Regular" alone). */
export const menuItemVariants = sqliteTable(
  'menu_item_variants',
  {
    id: idColumn(),
    tenantId: text('tenant_id')
      .notNull()
      .references(() => tenants.id),
    itemId: text('item_id').notNull(),
    name: text('name').notNull(),
    priceMinor: integer('price_minor', { mode: 'number' }).notNull(),
    sortOrder: integer('sort_order', { mode: 'number' }).notNull(),
    status: text('status', { enum: MENU_ENTRY_STATUSES }).notNull(),
    archivedAt: integer('archived_at', { mode: 'number' }),
    ...timestamps(),
  },
  (t) => [
    index('menu_item_variants_item_idx').on(t.tenantId, t.itemId, t.status),
    uniqueIndex('menu_item_variants_id_tenant_unique').on(t.id, t.tenantId),
    foreignKey({
      name: 'menu_item_variants_item_fk',
      columns: [t.itemId, t.tenantId],
      foreignColumns: [menuItems.id, menuItems.tenantId],
    }),
    check('menu_item_variants_name_check', nameCheck(t.name, VARIANT_NAME_MAX_LENGTH)),
    check('menu_item_variants_price_check', priceCheck(t.priceMinor)),
    check('menu_item_variants_sort_order_check', sortCheck(t.sortOrder)),
    check('menu_item_variants_status_check', inList(t.status, MENU_ENTRY_STATUSES)),
    check('menu_item_variants_archived_check', archivedCheck(t.status, t.archivedAt)),
  ],
);

/** A set of extras or choices ("Toppings", "Spice level") offered with items. */
export const addonGroups = sqliteTable(
  'addon_groups',
  {
    id: idColumn(),
    tenantId: text('tenant_id')
      .notNull()
      .references(() => tenants.id),
    name: text('name').notNull(),
    minSelect: integer('min_select', { mode: 'number' }).notNull(),
    maxSelect: integer('max_select', { mode: 'number' }).notNull(),
    status: text('status', { enum: MENU_ENTRY_STATUSES }).notNull(),
    version: integer('version', { mode: 'number' }).notNull(),
    archivedAt: integer('archived_at', { mode: 'number' }),
    ...timestamps(),
  },
  (t) => [
    uniqueIndex('addon_groups_tenant_name_unique').on(t.tenantId, t.name),
    uniqueIndex('addon_groups_id_tenant_unique').on(t.id, t.tenantId),
    check('addon_groups_name_check', nameCheck(t.name, ADDON_GROUP_NAME_MAX_LENGTH)),
    check(
      'addon_groups_select_check',
      sql`${col(t.minSelect)} BETWEEN 0 AND ${col(t.maxSelect)} AND ${col(t.maxSelect)} BETWEEN 1 AND ${n(ADDON_SELECT_MAX)}`,
    ),
    check('addon_groups_status_check', inList(t.status, MENU_ENTRY_STATUSES)),
    check('addon_groups_archived_check', archivedCheck(t.status, t.archivedAt)),
    check('addon_groups_version_check', sql`${col(t.version)} >= 1`),
  ],
);

/** One choice in an add-on group, with its extra price (0 for a free choice). */
export const addonOptions = sqliteTable(
  'addon_options',
  {
    id: idColumn(),
    tenantId: text('tenant_id')
      .notNull()
      .references(() => tenants.id),
    groupId: text('group_id').notNull(),
    name: text('name').notNull(),
    priceMinor: integer('price_minor', { mode: 'number' }).notNull(),
    foodType: text('food_type', { enum: FOOD_TYPES }).notNull(),
    sortOrder: integer('sort_order', { mode: 'number' }).notNull(),
    status: text('status', { enum: MENU_ENTRY_STATUSES }).notNull(),
    archivedAt: integer('archived_at', { mode: 'number' }),
    ...timestamps(),
  },
  (t) => [
    index('addon_options_group_idx').on(t.tenantId, t.groupId, t.status),
    uniqueIndex('addon_options_id_tenant_unique').on(t.id, t.tenantId),
    foreignKey({
      name: 'addon_options_group_fk',
      columns: [t.groupId, t.tenantId],
      foreignColumns: [addonGroups.id, addonGroups.tenantId],
    }),
    check('addon_options_name_check', nameCheck(t.name, ADDON_OPTION_NAME_MAX_LENGTH)),
    check('addon_options_price_check', priceCheck(t.priceMinor)),
    check('addon_options_food_type_check', inList(t.foodType, FOOD_TYPES)),
    check('addon_options_sort_order_check', sortCheck(t.sortOrder)),
    check('addon_options_status_check', inList(t.status, MENU_ENTRY_STATUSES)),
    check('addon_options_archived_check', archivedCheck(t.status, t.archivedAt)),
  ],
);

/** Which add-on groups an item offers, in order. Replaced as a whole when the item is saved. */
export const menuItemAddonGroups = sqliteTable(
  'menu_item_addon_groups',
  {
    tenantId: text('tenant_id')
      .notNull()
      .references(() => tenants.id),
    itemId: text('item_id').notNull(),
    groupId: text('group_id').notNull(),
    sortOrder: integer('sort_order', { mode: 'number' }).notNull(),
  },
  (t) => [
    primaryKey({ name: 'menu_item_addon_groups_pk', columns: [t.itemId, t.groupId] }),
    index('menu_item_addon_groups_tenant_idx').on(t.tenantId, t.itemId),
    foreignKey({
      name: 'menu_item_addon_groups_item_fk',
      columns: [t.itemId, t.tenantId],
      foreignColumns: [menuItems.id, menuItems.tenantId],
    }),
    foreignKey({
      name: 'menu_item_addon_groups_group_fk',
      columns: [t.groupId, t.tenantId],
      foreignColumns: [addonGroups.id, addonGroups.tenantId],
    }),
    check('menu_item_addon_groups_sort_order_check', sortCheck(t.sortOrder)),
  ],
);

/**
 * An item that is not simply available in one outlet: sold out for now, or not sold there.
 * No row means available, so a new outlet starts with the whole menu.
 */
export const menuItemOutlets = sqliteTable(
  'menu_item_outlets',
  {
    tenantId: text('tenant_id')
      .notNull()
      .references(() => tenants.id),
    itemId: text('item_id').notNull(),
    branchId: text('branch_id').notNull(),
    availability: text('availability', { enum: ['sold_out', 'hidden'] }).notNull(),
    updatedByUserId: text('updated_by_user_id').references(() => users.id),
    updatedAt: integer('updated_at', { mode: 'number' }).notNull(),
  },
  (t) => [
    primaryKey({ name: 'menu_item_outlets_pk', columns: [t.itemId, t.branchId] }),
    index('menu_item_outlets_branch_idx').on(t.tenantId, t.branchId),
    foreignKey({
      name: 'menu_item_outlets_item_fk',
      columns: [t.itemId, t.tenantId],
      foreignColumns: [menuItems.id, menuItems.tenantId],
    }),
    foreignKey({
      name: 'menu_item_outlets_branch_fk',
      columns: [t.branchId, t.tenantId],
      foreignColumns: [branches.id, branches.tenantId],
    }),
    check('menu_item_outlets_availability_check', inList(t.availability, ['sold_out', 'hidden'])),
  ],
);

export type MenuCategory = typeof menuCategories.$inferSelect;
export type NewMenuCategory = typeof menuCategories.$inferInsert;
export type MenuItem = typeof menuItems.$inferSelect;
export type NewMenuItem = typeof menuItems.$inferInsert;
export type MenuItemVariant = typeof menuItemVariants.$inferSelect;
export type NewMenuItemVariant = typeof menuItemVariants.$inferInsert;
export type AddonGroup = typeof addonGroups.$inferSelect;
export type NewAddonGroup = typeof addonGroups.$inferInsert;
export type AddonOption = typeof addonOptions.$inferSelect;
export type NewAddonOption = typeof addonOptions.$inferInsert;
export type MenuItemAddonGroup = typeof menuItemAddonGroups.$inferSelect;
export type MenuItemOutlet = typeof menuItemOutlets.$inferSelect;
