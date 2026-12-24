import {
  INGREDIENT_CATEGORY_MAX_LENGTH,
  INGREDIENT_COST_MAX_MINOR,
  INGREDIENT_NAME_MAX_LENGTH,
  INGREDIENT_STATUSES,
  INVENTORY_UNITS,
  PURCHASE_ORDER_STATUSES,
  RECIPE_QUANTITY_MAX,
  STOCK_MOVEMENT_KINDS,
  STOCK_QUANTITY_MAX,
  STOCK_REASON_MAX_LENGTH,
  SUPPLIER_NAME_MAX_LENGTH,
  SUPPLIER_NOTE_MAX_LENGTH,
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
import { col, idColumn, inList, timestamps } from './helpers';
import { addonOptions, menuItemVariants } from './menu';
import { tenants, users } from './platform';

const n = (value: number) => sql.raw(String(value));

/**
 * Something the kitchen uses ("Paneer", "Basmati rice"), shared by every outlet of the
 * restaurant (Phase 5, D-222). Quantities are in its `unit` (grams, millilitres or pieces);
 * the cost is paise per 1,000 units. Archived, never deleted, so the ledger keeps its name.
 */
export const ingredients = sqliteTable(
  'ingredients',
  {
    id: idColumn(),
    tenantId: text('tenant_id')
      .notNull()
      .references(() => tenants.id),
    name: text('name').notNull(),
    unit: text('unit', { enum: INVENTORY_UNITS }).notNull(),
    category: text('category'),
    costPer1000Minor: integer('cost_per_1000_minor', { mode: 'number' }).notNull().default(0),
    status: text('status', { enum: INGREDIENT_STATUSES }).notNull(),
    archivedAt: integer('archived_at', { mode: 'number' }),
    ...timestamps(),
  },
  (t) => [
    index('ingredients_tenant_idx').on(t.tenantId, t.status),
    // Active names are unique in the restaurant, whatever their case.
    uniqueIndex('ingredients_tenant_name_unique')
      .on(t.tenantId, sql`lower(${col(t.name)})`)
      .where(sql`${col(t.status)} = 'active'`),
    uniqueIndex('ingredients_id_tenant_unique').on(t.id, t.tenantId),
    check(
      'ingredients_check',
      sql`length(trim(${col(t.name)})) BETWEEN 1 AND ${n(INGREDIENT_NAME_MAX_LENGTH)}
        AND ${inList(t.unit, INVENTORY_UNITS)}
        AND (${col(t.category)} IS NULL
          OR length(trim(${col(t.category)})) BETWEEN 1 AND ${n(INGREDIENT_CATEGORY_MAX_LENGTH)})
        AND ${col(t.costPer1000Minor)} BETWEEN 0 AND ${n(INGREDIENT_COST_MAX_MINOR)}
        AND ${inList(t.status, INGREDIENT_STATUSES)}
        AND (${col(t.status)} = 'archived') = (${col(t.archivedAt)} IS NOT NULL)`,
    ),
  ],
);
export type Ingredient = typeof ingredients.$inferSelect;
export type NewIngredient = typeof ingredients.$inferInsert;

/**
 * An ingredient's balance in one outlet. Changed only in the same batch as the
 * `stock_movements` row that explains it, so it always equals the sum of the movements.
 * May go below zero (D-207: stock never blocks a sale).
 */
export const stockLevels = sqliteTable(
  'stock_levels',
  {
    tenantId: text('tenant_id')
      .notNull()
      .references(() => tenants.id),
    branchId: text('branch_id').notNull(),
    ingredientId: text('ingredient_id').notNull(),
    quantity: integer('quantity', { mode: 'number' }).notNull().default(0),
    /** At or below this the ingredient is flagged as low; null: never flagged. */
    reorderLevel: integer('reorder_level', { mode: 'number' }),
    updatedAt: integer('updated_at', { mode: 'number' }).notNull(),
  },
  (t) => [
    primaryKey({ name: 'stock_levels_pk', columns: [t.branchId, t.ingredientId] }),
    index('stock_levels_tenant_branch_idx').on(t.tenantId, t.branchId),
    foreignKey({
      name: 'stock_levels_branch_fk',
      columns: [t.branchId, t.tenantId],
      foreignColumns: [branches.id, branches.tenantId],
    }),
    foreignKey({
      name: 'stock_levels_ingredient_fk',
      columns: [t.ingredientId, t.tenantId],
      foreignColumns: [ingredients.id, ingredients.tenantId],
    }),
    check(
      'stock_levels_check',
      sql`${col(t.quantity)} BETWEEN ${n(-STOCK_QUANTITY_MAX)} AND ${n(STOCK_QUANTITY_MAX)}
        AND (${col(t.reorderLevel)} IS NULL
          OR ${col(t.reorderLevel)} BETWEEN 0 AND ${n(STOCK_QUANTITY_MAX)})`,
    ),
  ],
);
export type StockLevel = typeof stockLevels.$inferSelect;

/**
 * The stock ledger: one row per change of an ingredient's balance in an outlet, never
 * changed or deleted. `balance_after` is read from `stock_levels` in the same batch.
 * `source_id` names what caused it (an order line, a purchase receipt line…); with `kind`
 * and the ingredient it is unique, so the same cause can never move stock twice.
 * `cost_per_1000_minor` is the ingredient's cost when it happened, for food cost (5.6).
 */
export const stockMovements = sqliteTable(
  'stock_movements',
  {
    id: idColumn(),
    tenantId: text('tenant_id')
      .notNull()
      .references(() => tenants.id),
    branchId: text('branch_id').notNull(),
    ingredientId: text('ingredient_id').notNull(),
    kind: text('kind', { enum: STOCK_MOVEMENT_KINDS }).notNull(),
    quantity: integer('quantity', { mode: 'number' }).notNull(),
    balanceAfter: integer('balance_after', { mode: 'number' }).notNull(),
    costPer1000Minor: integer('cost_per_1000_minor', { mode: 'number' }).notNull(),
    reason: text('reason'),
    sourceId: text('source_id'),
    createdByUserId: text('created_by_user_id').references(() => users.id),
    createdAt: integer('created_at', { mode: 'number' }).notNull(),
  },
  (t) => [
    index('stock_movements_ledger_idx').on(t.tenantId, t.branchId, t.ingredientId, t.createdAt),
    index('stock_movements_branch_time_idx').on(t.tenantId, t.branchId, t.createdAt),
    uniqueIndex('stock_movements_source_unique')
      .on(t.kind, t.sourceId, t.ingredientId)
      .where(sql`${col(t.sourceId)} IS NOT NULL`),
    foreignKey({
      name: 'stock_movements_level_fk',
      columns: [t.branchId, t.ingredientId],
      foreignColumns: [stockLevels.branchId, stockLevels.ingredientId],
    }),
    foreignKey({
      name: 'stock_movements_ingredient_fk',
      columns: [t.ingredientId, t.tenantId],
      foreignColumns: [ingredients.id, ingredients.tenantId],
    }),
    check(
      'stock_movements_check',
      sql`${inList(t.kind, STOCK_MOVEMENT_KINDS)}
        AND ${col(t.quantity)} BETWEEN ${n(-STOCK_QUANTITY_MAX)} AND ${n(STOCK_QUANTITY_MAX)}
        AND (${col(t.quantity)} <> 0 OR ${col(t.kind)} IN ('opening', 'count'))
        AND ${col(t.balanceAfter)} BETWEEN ${n(-STOCK_QUANTITY_MAX)} AND ${n(STOCK_QUANTITY_MAX)}
        AND ${col(t.costPer1000Minor)} BETWEEN 0 AND ${n(INGREDIENT_COST_MAX_MINOR)}
        AND (${col(t.reason)} IS NULL
          OR length(trim(${col(t.reason)})) BETWEEN 1 AND ${n(STOCK_REASON_MAX_LENGTH)})`,
    ),
  ],
);
export type StockMovement = typeof stockMovements.$inferSelect;

/**
 * Recipes (Task 5.2, D-223): what one portion of a dish's price option, or one add-on
 * option, uses of each ingredient. Exactly one of `variant_id` and `addon_option_id` is set;
 * each ingredient appears once per recipe. A recipe is replaced as a whole when saved.
 */
export const recipeLines = sqliteTable(
  'recipe_lines',
  {
    id: idColumn(),
    tenantId: text('tenant_id')
      .notNull()
      .references(() => tenants.id),
    variantId: text('variant_id'),
    addonOptionId: text('addon_option_id'),
    ingredientId: text('ingredient_id').notNull(),
    quantity: integer('quantity', { mode: 'number' }).notNull(),
    sortOrder: integer('sort_order', { mode: 'number' }).notNull(),
    createdAt: integer('created_at', { mode: 'number' }).notNull(),
  },
  (t) => [
    uniqueIndex('recipe_lines_variant_unique')
      .on(t.variantId, t.ingredientId)
      .where(sql`${col(t.variantId)} IS NOT NULL`),
    uniqueIndex('recipe_lines_option_unique')
      .on(t.addonOptionId, t.ingredientId)
      .where(sql`${col(t.addonOptionId)} IS NOT NULL`),
    index('recipe_lines_tenant_idx').on(t.tenantId),
    index('recipe_lines_ingredient_idx').on(t.tenantId, t.ingredientId),
    foreignKey({
      name: 'recipe_lines_variant_fk',
      columns: [t.variantId, t.tenantId],
      foreignColumns: [menuItemVariants.id, menuItemVariants.tenantId],
    }),
    foreignKey({
      name: 'recipe_lines_option_fk',
      columns: [t.addonOptionId, t.tenantId],
      foreignColumns: [addonOptions.id, addonOptions.tenantId],
    }),
    foreignKey({
      name: 'recipe_lines_ingredient_fk',
      columns: [t.ingredientId, t.tenantId],
      foreignColumns: [ingredients.id, ingredients.tenantId],
    }),
    check(
      'recipe_lines_check',
      sql`(${col(t.variantId)} IS NULL) <> (${col(t.addonOptionId)} IS NULL)
        AND ${col(t.quantity)} BETWEEN 1 AND ${n(RECIPE_QUANTITY_MAX)}
        AND ${col(t.sortOrder)} BETWEEN 0 AND 1000`,
    ),
  ],
);
export type RecipeLine = typeof recipeLines.$inferSelect;

/** Someone the restaurant buys from (Task 5.5, D-234), shared by every outlet. */
export const suppliers = sqliteTable(
  'suppliers',
  {
    id: idColumn(),
    tenantId: text('tenant_id')
      .notNull()
      .references(() => tenants.id),
    name: text('name').notNull(),
    phoneE164: text('phone_e164'),
    note: text('note'),
    status: text('status', { enum: INGREDIENT_STATUSES }).notNull(),
    ...timestamps(),
  },
  (t) => [
    uniqueIndex('suppliers_tenant_name_unique')
      .on(t.tenantId, sql`lower(${col(t.name)})`)
      .where(sql`${col(t.status)} = 'active'`),
    uniqueIndex('suppliers_id_tenant_unique').on(t.id, t.tenantId),
    index('suppliers_tenant_idx').on(t.tenantId, t.status),
    check(
      'suppliers_check',
      sql`length(trim(${col(t.name)})) BETWEEN 1 AND ${n(SUPPLIER_NAME_MAX_LENGTH)}
        AND (${col(t.note)} IS NULL OR length(${col(t.note)}) BETWEEN 1 AND ${n(SUPPLIER_NOTE_MAX_LENGTH)})
        AND ${inList(t.status, INGREDIENT_STATUSES)}`,
    ),
  ],
);
export type Supplier = typeof suppliers.$inferSelect;

/** What an outlet orders from a supplier. Numbered per restaurant, from 1. */
export const purchaseOrders = sqliteTable(
  'purchase_orders',
  {
    id: idColumn(),
    tenantId: text('tenant_id')
      .notNull()
      .references(() => tenants.id),
    branchId: text('branch_id').notNull(),
    supplierId: text('supplier_id').notNull(),
    number: integer('number', { mode: 'number' }).notNull(),
    status: text('status', { enum: PURCHASE_ORDER_STATUSES }).notNull(),
    note: text('note'),
    createdByUserId: text('created_by_user_id').references(() => users.id),
    sentAt: integer('sent_at', { mode: 'number' }),
    ...timestamps(),
  },
  (t) => [
    uniqueIndex('purchase_orders_number_unique').on(t.tenantId, t.number),
    uniqueIndex('purchase_orders_id_tenant_unique').on(t.id, t.tenantId),
    index('purchase_orders_branch_idx').on(t.tenantId, t.branchId, t.createdAt),
    foreignKey({
      name: 'purchase_orders_branch_fk',
      columns: [t.branchId, t.tenantId],
      foreignColumns: [branches.id, branches.tenantId],
    }),
    foreignKey({
      name: 'purchase_orders_supplier_fk',
      columns: [t.supplierId, t.tenantId],
      foreignColumns: [suppliers.id, suppliers.tenantId],
    }),
    check(
      'purchase_orders_check',
      sql`${inList(t.status, PURCHASE_ORDER_STATUSES)}
        AND ${col(t.number)} >= 1
        AND (${col(t.note)} IS NULL OR length(${col(t.note)}) BETWEEN 1 AND ${n(SUPPLIER_NOTE_MAX_LENGTH)})
        AND (${col(t.sentAt)} IS NOT NULL OR ${col(t.status)} IN ('draft', 'cancelled'))`,
    ),
  ],
);
export type PurchaseOrder = typeof purchaseOrders.$inferSelect;

/** One ingredient of a purchase order. Never received beyond what was ordered. */
export const purchaseOrderLines = sqliteTable(
  'purchase_order_lines',
  {
    tenantId: text('tenant_id')
      .notNull()
      .references(() => tenants.id),
    purchaseOrderId: text('purchase_order_id').notNull(),
    ingredientId: text('ingredient_id').notNull(),
    quantity: integer('quantity', { mode: 'number' }).notNull(),
    costPer1000Minor: integer('cost_per_1000_minor', { mode: 'number' }).notNull(),
    receivedQuantity: integer('received_quantity', { mode: 'number' }).notNull().default(0),
    sortOrder: integer('sort_order', { mode: 'number' }).notNull(),
  },
  (t) => [
    primaryKey({ name: 'purchase_order_lines_pk', columns: [t.purchaseOrderId, t.ingredientId] }),
    index('purchase_order_lines_tenant_idx').on(t.tenantId),
    foreignKey({
      name: 'purchase_order_lines_order_fk',
      columns: [t.purchaseOrderId, t.tenantId],
      foreignColumns: [purchaseOrders.id, purchaseOrders.tenantId],
    }),
    foreignKey({
      name: 'purchase_order_lines_ingredient_fk',
      columns: [t.ingredientId, t.tenantId],
      foreignColumns: [ingredients.id, ingredients.tenantId],
    }),
    check(
      'purchase_order_lines_check',
      sql`${col(t.quantity)} BETWEEN 1 AND ${n(STOCK_QUANTITY_MAX)}
        AND ${col(t.receivedQuantity)} BETWEEN 0 AND ${col(t.quantity)}
        AND ${col(t.costPer1000Minor)} BETWEEN 0 AND ${n(INGREDIENT_COST_MAX_MINOR)}`,
    ),
  ],
);
export type PurchaseOrderLine = typeof purchaseOrderLines.$inferSelect;

/**
 * A delivery against a purchase order. Its ingredients, quantities and prices are the
 * `receipt` movements whose `source_id` is this row. `request_id` comes from the browser and
 * is unique in the restaurant, so a repeated request receives nothing twice.
 */
export const purchaseReceipts = sqliteTable(
  'purchase_receipts',
  {
    id: idColumn(),
    tenantId: text('tenant_id')
      .notNull()
      .references(() => tenants.id),
    purchaseOrderId: text('purchase_order_id').notNull(),
    requestId: text('request_id').notNull(),
    note: text('note'),
    receivedByUserId: text('received_by_user_id').references(() => users.id),
    receivedAt: integer('received_at', { mode: 'number' }).notNull(),
  },
  (t) => [
    uniqueIndex('purchase_receipts_request_unique').on(t.tenantId, t.requestId),
    index('purchase_receipts_order_idx').on(t.purchaseOrderId),
    foreignKey({
      name: 'purchase_receipts_order_fk',
      columns: [t.purchaseOrderId, t.tenantId],
      foreignColumns: [purchaseOrders.id, purchaseOrders.tenantId],
    }),
    check(
      'purchase_receipts_check',
      sql`${col(t.note)} IS NULL OR length(${col(t.note)}) BETWEEN 1 AND ${n(SUPPLIER_NOTE_MAX_LENGTH)}`,
    ),
  ],
);
export type PurchaseReceipt = typeof purchaseReceipts.$inferSelect;
