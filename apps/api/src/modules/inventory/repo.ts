import {
  STOCK_QUANTITY_MAX,
  type IngredientStatus,
  type StockMovementKind,
} from '@dinegrid/shared';
import { and, asc, desc, eq, inArray, lt, sql, type SQL } from 'drizzle-orm';
import {
  addonGroups,
  addonOptions,
  branches,
  ingredients,
  menuCategories,
  menuItems,
  menuItemVariants,
  orderItemAddons,
  orderItems,
  orders,
  recipeLines,
  stockLevels,
  stockMovements,
  users,
} from '../../db/schema';
import { qualified } from '../../db/schema/helpers';
import type { TenantDb } from '../../db/tenant';
import { newId } from '../../lib/id';

// ---------------------------------------------------------------- ingredients

const hasMovements = sql<number>`EXISTS (SELECT 1 FROM ${stockMovements} m
  WHERE m.ingredient_id = ${qualified(ingredients.id)}
    AND m.tenant_id = ${qualified(ingredients.tenantId)})`;

export function listIngredients(tdb: TenantDb, status: IngredientStatus | 'all') {
  return tdb.db
    .select({ ingredient: ingredients, hasMovements })
    .from(ingredients)
    .where(
      tdb.scope(
        ingredients.tenantId,
        status === 'all' ? undefined : eq(ingredients.status, status),
      ),
    )
    .orderBy(asc(ingredients.status), sql`lower(${ingredients.name})`)
    .all();
}

export function findIngredient(tdb: TenantDb, id: string) {
  return tdb.db
    .select({ ingredient: ingredients, hasMovements })
    .from(ingredients)
    .where(tdb.scope(ingredients.tenantId, eq(ingredients.id, id)))
    .get();
}

/** An active ingredient with this name, whatever its case (names are unique among active ones). */
export function findActiveByName(tdb: TenantDb, name: string) {
  return tdb.db
    .select({ id: ingredients.id })
    .from(ingredients)
    .where(
      tdb.scope(
        ingredients.tenantId,
        eq(ingredients.status, 'active'),
        sql`lower(${ingredients.name}) = lower(${name})`,
      ),
    )
    .get();
}

export async function countActive(tdb: TenantDb) {
  const row = await tdb.db
    .select({ n: sql<number>`count(*)` })
    .from(ingredients)
    .where(tdb.scope(ingredients.tenantId, eq(ingredients.status, 'active')))
    .get();
  return row?.n ?? 0;
}

export function insertIngredient(
  tdb: TenantDb,
  values: {
    id: string;
    name: string;
    unit: (typeof ingredients.$inferInsert)['unit'];
    category: string | null;
    costPer1000Minor: number;
    now: number;
  },
) {
  return tdb.db.insert(ingredients).values(
    tdb.row<typeof ingredients.$inferInsert>({
      id: values.id,
      name: values.name,
      unit: values.unit,
      category: values.category,
      costPer1000Minor: values.costPer1000Minor,
      status: 'active',
      archivedAt: null,
      createdAt: values.now,
      updatedAt: values.now,
    }),
  );
}

/** Changes an ingredient (a change of unit is guarded by `noMovementsAnywhere` in the batch). */
export function updateIngredient(
  tdb: TenantDb,
  id: string,
  changes: Partial<
    Pick<typeof ingredients.$inferInsert, 'name' | 'unit' | 'category' | 'costPer1000Minor'>
  >,
  now: number,
) {
  return tdb.db
    .update(ingredients)
    .set({ ...changes, updatedAt: now })
    .where(tdb.scope(ingredients.tenantId, eq(ingredients.id, id)));
}

export function setIngredientStatus(
  tdb: TenantDb,
  id: string,
  status: IngredientStatus,
  now: number,
) {
  return tdb.db
    .update(ingredients)
    .set({ status, archivedAt: status === 'archived' ? now : null, updatedAt: now })
    .where(tdb.scope(ingredients.tenantId, eq(ingredients.id, id)));
}

// ---------------------------------------------------------------- stock

/** Every active ingredient with its balance in the outlet and whether its stock ever moved. */
export function branchStock(tdb: TenantDb, branchId: string) {
  return tdb.db
    .select({
      ingredient: ingredients,
      level: stockLevels,
      started: sql<number>`EXISTS (SELECT 1 FROM ${stockMovements} m
        WHERE m.tenant_id = ${qualified(ingredients.tenantId)} AND m.branch_id = ${branchId}
          AND m.ingredient_id = ${qualified(ingredients.id)})`,
    })
    .from(ingredients)
    .leftJoin(
      stockLevels,
      and(
        eq(stockLevels.ingredientId, ingredients.id),
        eq(stockLevels.tenantId, ingredients.tenantId),
        eq(stockLevels.branchId, branchId),
      ),
    )
    .where(tdb.scope(ingredients.tenantId, eq(ingredients.status, 'active')))
    .orderBy(sql`lower(${ingredients.name})`)
    .all();
}

export function findLevel(tdb: TenantDb, branchId: string, ingredientId: string) {
  return tdb.db
    .select()
    .from(stockLevels)
    .where(
      tdb.scope(
        stockLevels.tenantId,
        eq(stockLevels.branchId, branchId),
        eq(stockLevels.ingredientId, ingredientId),
      ),
    )
    .get();
}

/** Creates the outlet's row for the ingredient, or sets its reorder level. */
export function upsertReorderLevel(
  tdb: TenantDb,
  branchId: string,
  ingredientId: string,
  reorderLevel: number | null,
  now: number,
) {
  return tdb.db
    .insert(stockLevels)
    .values(
      tdb.row<typeof stockLevels.$inferInsert>({
        branchId,
        ingredientId,
        quantity: 0,
        reorderLevel,
        updatedAt: now,
      }),
    )
    .onConflictDoUpdate({
      target: [stockLevels.branchId, stockLevels.ingredientId],
      set: { reorderLevel, updatedAt: now },
      setWhere: eq(stockLevels.tenantId, tdb.tenantId),
    });
}

/**
 * The two statements that move stock, in this order inside one batch: add `quantity` to the
 * outlet's balance (creating the row at 0 first), then write the movement with the balance
 * read back after the change. A batch runs as one transaction, so the balance always equals
 * the sum of the movements, even with others moving stock at the same time.
 */
export function moveStock(
  tdb: TenantDb,
  movement: {
    id: string;
    branchId: string;
    ingredientId: string;
    kind: StockMovementKind;
    quantity: number;
    costPer1000Minor: number;
    reason: string | null;
    sourceId: string | null;
    userId: string | null;
    now: number;
  },
) {
  const { branchId, ingredientId, quantity, now } = movement;
  const level = tdb.db
    .insert(stockLevels)
    .values(
      tdb.row<typeof stockLevels.$inferInsert>({
        branchId,
        ingredientId,
        quantity,
        reorderLevel: null,
        updatedAt: now,
      }),
    )
    .onConflictDoUpdate({
      target: [stockLevels.branchId, stockLevels.ingredientId],
      set: { quantity: sql`${stockLevels.quantity} + ${quantity}`, updatedAt: now },
      setWhere: eq(stockLevels.tenantId, tdb.tenantId),
    });
  const balance = sql<number>`(SELECT ${stockLevels.quantity} FROM ${stockLevels}
    WHERE ${stockLevels.tenantId} = ${tdb.tenantId}
      AND ${stockLevels.branchId} = ${branchId}
      AND ${stockLevels.ingredientId} = ${ingredientId})`;
  // Columns in table order; the balance is read after the update above.
  const row = tdb.db.insert(stockMovements).select(
    sql`SELECT ${movement.id}, ${tdb.tenantId}, ${branchId}, ${ingredientId}, ${movement.kind},
        ${quantity}, ${balance}, ${movement.costPer1000Minor}, ${movement.reason},
        ${movement.sourceId}, ${movement.userId}, ${now}`,
  );
  return [level, row] as const;
}

/** Where a set of movements comes from: rows of (ingredient_id, source_id, delta, cost, reason, ord). */
type Movements = {
  branchId: string;
  kind: StockMovementKind;
  /** SELECT with the columns above, read inside the batch. */
  deltas: SQL;
  /** The source ids `deltas` can have, as a parenthesised list or subquery. */
  sources: SQL;
  /** SQL for the user id, or a value. */
  by: SQL;
  /** Leaves out ingredients whose balance would pass the ledger's bounds, instead of failing. */
  neverFail?: boolean;
  now: number;
};

/**
 * Many movements at once, in three statements for one batch: make sure each balance exists,
 * write the movements with the balance after each, then add them to the balances. Like
 * `moveStock`, the balance equals the ledger whatever else moves stock at the same time;
 * the unique (kind, source, ingredient) stops the same cause from moving stock twice.
 */
export function moveMany(tdb: TenantDb, m: Movements) {
  const ensure = tdb.db.insert(stockLevels).select(
    sql`SELECT DISTINCT ${tdb.tenantId}, ${m.branchId}, d.ingredient_id, 0, NULL, ${m.now}
        FROM (${m.deltas}) d WHERE true
        ON CONFLICT DO NOTHING`,
  );
  // A UUIDv7 per row, in ledger order: this moment, a sequence, then randomness.
  const id = sql`${newId().slice(0, 15)} || printf('%03x', x.seq % 4096) || '-8'
    || substr(lower(hex(randomblob(2))), 1, 3) || '-' || lower(hex(randomblob(6)))`;
  const bound = sql.raw(String(STOCK_QUANTITY_MAX));
  const insert = tdb.db.insert(stockMovements).select(
    sql`SELECT ${id}, ${tdb.tenantId}, ${m.branchId}, x.ingredient_id, ${m.kind}, x.delta,
          x.balance, x.cost, x.reason, x.source_id, ${m.by}, ${m.now}
        FROM (SELECT d.*,
            l.quantity + sum(d.delta) OVER (PARTITION BY d.ingredient_id ORDER BY d.ord
              ROWS UNBOUNDED PRECEDING) AS balance,
            l.quantity + sum(d.delta) OVER (PARTITION BY d.ingredient_id) AS final,
            row_number() OVER (ORDER BY d.ord, d.ingredient_id) AS seq
          FROM (${m.deltas}) d
          JOIN ${stockLevels} l ON l.tenant_id = ${tdb.tenantId}
            AND l.branch_id = ${m.branchId} AND l.ingredient_id = d.ingredient_id) x
        WHERE ${m.neverFail ? sql`x.final BETWEEN -${bound} AND ${bound}` : sql`true`}
        ORDER BY x.seq`,
  );
  const moved = sql`FROM ${stockMovements} m WHERE m.kind = ${m.kind} AND m.source_id IS NOT NULL
    AND m.source_id IN ${m.sources} AND m.tenant_id = ${tdb.tenantId}`;
  const update = tdb.db
    .update(stockLevels)
    .set({
      quantity: sql`${stockLevels.quantity} + (SELECT sum(m.quantity) ${moved}
        AND m.ingredient_id = ${qualified(stockLevels.ingredientId)})`,
      updatedAt: m.now,
    })
    .where(
      tdb.scope(
        stockLevels.tenantId,
        eq(stockLevels.branchId, m.branchId),
        sql`${stockLevels.ingredientId} IN (SELECT m.ingredient_id ${moved})`,
      ),
    );
  return [ensure, insert, update] as const;
}

const linesOfOrder = (tdb: TenantDb, orderId: string) =>
  sql`(SELECT oi.id FROM ${orderItems} oi
    WHERE oi.tenant_id = ${tdb.tenantId} AND oi.order_id = ${orderId})`;

const deciderOf = (tdb: TenantDb, orderId: string) =>
  sql`(SELECT o.decided_by_user_id FROM ${orders} o
    WHERE o.tenant_id = ${tdb.tenantId} AND o.id = ${orderId})`;

/**
 * Task 5.3 (D-232): a confirmed order takes what its recipes use out of the outlet's stock,
 * one movement per order line and ingredient (the dish's recipe and its add-ons' together).
 * Goes after the order's lines and status in the same batch, and takes nothing unless the
 * order is confirmed by then. It never refuses an order: stock may go below zero.
 */
export function useStock(tdb: TenantDb, order: { id: string; branchId: string }, now: number) {
  const lines = sql`FROM ${orderItems} oi
    JOIN ${orders} o ON o.id = oi.order_id AND o.tenant_id = oi.tenant_id`;
  const confirmed = sql`oi.tenant_id = ${tdb.tenantId} AND oi.order_id = ${order.id}
    AND o.status = 'confirmed'`;
  return moveMany(tdb, {
    branchId: order.branchId,
    kind: 'sale',
    deltas: sql`SELECT u.ingredient_id, u.line_id AS source_id, -sum(u.used) AS delta,
          i.cost_per_1000_minor AS cost, 'Order #' || u.number AS reason, u.line_number AS ord
        FROM (
          SELECT oi.id AS line_id, oi.line_number, o.number, r.ingredient_id,
            r.quantity * oi.quantity AS used
          ${lines}
          JOIN ${recipeLines} r ON r.variant_id = oi.variant_id AND r.tenant_id = oi.tenant_id
          WHERE ${confirmed}
          UNION ALL
          SELECT oi.id, oi.line_number, o.number, r.ingredient_id, r.quantity * oi.quantity
          ${lines}
          JOIN ${orderItemAddons} a ON a.order_item_id = oi.id AND a.tenant_id = oi.tenant_id
          JOIN ${recipeLines} r ON r.addon_option_id = a.option_id AND r.tenant_id = oi.tenant_id
          WHERE ${confirmed}
        ) u
        JOIN ${ingredients} i ON i.id = u.ingredient_id AND i.tenant_id = ${tdb.tenantId}
        GROUP BY u.line_id, u.ingredient_id`,
    sources: linesOfOrder(tdb, order.id),
    by: deciderOf(tdb, order.id),
    neverFail: true,
    now,
  });
}

/**
 * A cancelled order puts back exactly what it took, at the cost it was taken at (Task 5.3).
 * An order that took nothing puts nothing back, whatever the plan or recipes are now.
 */
export function returnStock(
  tdb: TenantDb,
  order: { id: string; branchId: string },
  userId: string | null,
  now: number,
) {
  return moveMany(tdb, {
    branchId: order.branchId,
    kind: 'sale_reversal',
    deltas: sql`SELECT s.ingredient_id, s.source_id, -s.quantity AS delta,
          s.cost_per_1000_minor AS cost, s.reason, oi.line_number AS ord
        FROM ${stockMovements} s
        JOIN ${orderItems} oi ON oi.id = s.source_id AND oi.tenant_id = s.tenant_id
        JOIN ${orders} o ON o.id = oi.order_id AND o.tenant_id = oi.tenant_id
        WHERE s.tenant_id = ${tdb.tenantId} AND s.kind = 'sale' AND s.source_id IS NOT NULL
          AND s.source_id IN ${linesOfOrder(tdb, order.id)} AND o.status = 'cancelled'`,
    sources: linesOfOrder(tdb, order.id),
    by: sql`${userId}`,
    neverFail: true,
    now,
  });
}

/**
 * Task 5.5 (D-234): a delivery. First the ingredients' costs become the average of what
 * every outlet holds and what arrived, weighted by quantity (`weightedAverageCost` in
 * shared; stock below zero counts as none, a cost never set is replaced), then the stock
 * goes up, one `receipt` movement per ingredient at the price paid.
 */
export function receiveStock(
  tdb: TenantDb,
  receipt: {
    id: string;
    branchId: string;
    lines: readonly { ingredientId: string; quantity: number; costPer1000Minor: number }[];
    reason: string;
    userId: string;
    now: number;
  },
) {
  const json = JSON.stringify(
    receipt.lines.map((l) => ({ i: l.ingredientId, q: l.quantity, c: l.costPer1000Minor })),
  );
  const cost = qualified(ingredients.costPer1000Minor);
  const costs = tdb.db
    .update(ingredients)
    .set({
      costPer1000Minor: sql`(SELECT (h.held * ${cost} + h.q * h.c + (h.held + h.q) / 2) / (h.held + h.q)
        FROM (SELECT json_extract(j.value, '$.q') AS q, json_extract(j.value, '$.c') AS c,
            CASE WHEN ${cost} = 0 THEN 0 ELSE (SELECT coalesce(sum(max(l.quantity, 0)), 0)
              FROM ${stockLevels} l WHERE l.tenant_id = ${tdb.tenantId}
                AND l.ingredient_id = ${qualified(ingredients.id)}) END AS held
          FROM json_each(${json}) j
          WHERE json_extract(j.value, '$.i') = ${qualified(ingredients.id)}) h)`,
      updatedAt: receipt.now,
    })
    .where(
      tdb.scope(
        ingredients.tenantId,
        sql`${ingredients.id} IN (SELECT json_extract(value, '$.i') FROM json_each(${json}))`,
      ),
    );
  const stock = moveMany(tdb, {
    branchId: receipt.branchId,
    kind: 'receipt',
    deltas: sql`SELECT i.id AS ingredient_id, ${receipt.id} AS source_id,
          json_extract(j.value, '$.q') AS delta, json_extract(j.value, '$.c') AS cost,
          ${receipt.reason} AS reason, j.key AS ord
        FROM json_each(${json}) j
        JOIN ${ingredients} i ON i.id = json_extract(j.value, '$.i')
          AND i.tenant_id = ${tdb.tenantId}`,
    sources: sql`(${receipt.id})`,
    by: sql`${receipt.userId}`,
    now: receipt.now,
  });
  return [costs, ...stock] as const;
}

/** Task 5.4: a count sets each balance to what was found; the difference is the movement. */
export function countStock(
  tdb: TenantDb,
  count: {
    requestId: string;
    branchId: string;
    lines: readonly { ingredientId: string; quantity: number }[];
    reason: string | null;
    userId: string;
    now: number;
  },
) {
  const json = JSON.stringify(count.lines.map((l) => ({ i: l.ingredientId, q: l.quantity })));
  return moveMany(tdb, {
    branchId: count.branchId,
    kind: 'count',
    deltas: sql`SELECT i.id AS ingredient_id, ${count.requestId} AS source_id,
          json_extract(j.value, '$.q') - coalesce((SELECT c.quantity FROM ${stockLevels} c
            WHERE c.tenant_id = i.tenant_id AND c.branch_id = ${count.branchId}
              AND c.ingredient_id = i.id), 0) AS delta,
          i.cost_per_1000_minor AS cost, ${count.reason} AS reason, j.key AS ord
        FROM json_each(${json}) j
        JOIN ${ingredients} i ON i.id = json_extract(j.value, '$.i')
          AND i.tenant_id = ${tdb.tenantId}`,
    sources: sql`(${count.requestId})`,
    by: sql`${count.userId}`,
    now: count.now,
  });
}

/** Whether a request already moved stock (the browser sent it twice). */
export async function sourceUsed(tdb: TenantDb, kind: StockMovementKind, sourceId: string) {
  const row = await tdb.db
    .select({ id: stockMovements.id })
    .from(stockMovements)
    .where(
      tdb.scope(
        stockMovements.tenantId,
        eq(stockMovements.kind, kind),
        eq(stockMovements.sourceId, sourceId),
      ),
    )
    .limit(1)
    .get();
  return row !== undefined;
}

/** Stock low or below zero in the given outlets (null: all), below zero first; `total` on each row. */
export function lowStock(tdb: TenantDb, branchIds: string[] | null, limit: number) {
  return tdb.db
    .select({
      branchId: branches.id,
      branchName: branches.name,
      ingredientId: ingredients.id,
      name: ingredients.name,
      unit: ingredients.unit,
      quantity: stockLevels.quantity,
      reorderLevel: stockLevels.reorderLevel,
      total: sql<number>`count(*) OVER ()`,
    })
    .from(stockLevels)
    .innerJoin(
      ingredients,
      and(
        eq(ingredients.id, stockLevels.ingredientId),
        eq(ingredients.tenantId, stockLevels.tenantId),
        eq(ingredients.status, 'active'),
      ),
    )
    .innerJoin(
      branches,
      and(
        eq(branches.id, stockLevels.branchId),
        eq(branches.tenantId, stockLevels.tenantId),
        eq(branches.status, 'active'),
      ),
    )
    .where(
      tdb.scope(
        stockLevels.tenantId,
        sql`(${stockLevels.quantity} < 0 OR ${stockLevels.quantity} <= ${stockLevels.reorderLevel})`,
        branchIds === null
          ? undefined
          : sql`${stockLevels.branchId} IN (SELECT value FROM json_each(${JSON.stringify(branchIds)}))`,
      ),
    )
    .orderBy(
      sql`${stockLevels.quantity} >= 0`,
      sql`${stockLevels.quantity} * 1.0 / max(coalesce(${stockLevels.reorderLevel}, 1), 1)`,
      sql`lower(${ingredients.name})`,
    )
    .limit(limit)
    .all();
}

/** Whether the outlet has any movement for the ingredient (then opening stock is set). */
export async function hasBranchMovements(tdb: TenantDb, branchId: string, ingredientId: string) {
  const row = await tdb.db
    .select({ id: stockMovements.id })
    .from(stockMovements)
    .where(
      tdb.scope(
        stockMovements.tenantId,
        eq(stockMovements.branchId, branchId),
        eq(stockMovements.ingredientId, ingredientId),
      ),
    )
    .limit(1)
    .get();
  return row !== undefined;
}

/** SQL that holds while the outlet has no movement for the ingredient (batch assertion). */
export function noBranchMovements(tdb: TenantDb, branchId: string, ingredientId: string): SQL {
  return sql`NOT EXISTS (SELECT 1 FROM ${stockMovements}
    WHERE ${stockMovements.tenantId} = ${tdb.tenantId}
      AND ${stockMovements.branchId} = ${branchId}
      AND ${stockMovements.ingredientId} = ${ingredientId})`;
}

/** A page of the ledger, newest first (ids are time-ordered). `cursor`: last id of the previous page. */
export function movements(
  tdb: TenantDb,
  branchId: string,
  ingredientId: string,
  limit: number,
  cursor?: string,
) {
  return tdb.db
    .select({ movement: stockMovements, by: users.displayName })
    .from(stockMovements)
    .leftJoin(users, eq(users.id, stockMovements.createdByUserId))
    .where(
      tdb.scope(
        stockMovements.tenantId,
        eq(stockMovements.branchId, branchId),
        eq(stockMovements.ingredientId, ingredientId),
        cursor ? lt(stockMovements.id, cursor) : undefined,
      ),
    )
    .orderBy(desc(stockMovements.id))
    .limit(limit)
    .all();
}

/** Sum of the ledger, to prove it equals the balance (tests). */
export async function ledgerSum(tdb: TenantDb, branchId: string, ingredientId: string) {
  const row = await tdb.db
    .select({ total: sql<number>`coalesce(sum(${stockMovements.quantity}), 0)` })
    .from(stockMovements)
    .where(
      tdb.scope(
        stockMovements.tenantId,
        eq(stockMovements.branchId, branchId),
        eq(stockMovements.ingredientId, ingredientId),
      ),
    )
    .get();
  return row?.total ?? 0;
}

/** SQL that holds while no outlet has a movement for the ingredient (its unit may change). */
export function noMovementsAnywhere(tdb: TenantDb, ingredientId: string): SQL {
  return sql`NOT EXISTS (SELECT 1 FROM ${stockMovements}
    WHERE ${stockMovements.tenantId} = ${tdb.tenantId}
      AND ${stockMovements.ingredientId} = ${ingredientId})`;
}

// ---------------------------------------------------------------- recipes (Task 5.2)

export type RecipeTarget = { kind: 'variant' | 'addon_option'; id: string };

function targetColumn(target: RecipeTarget) {
  return target.kind === 'variant' ? recipeLines.variantId : recipeLines.addonOptionId;
}

/** Price options on the menu now: active variants of active dishes in active categories. */
export function menuVariants(tdb: TenantDb) {
  return tdb.db
    .select({
      itemId: menuItems.id,
      itemName: menuItems.name,
      foodType: menuItems.foodType,
      categoryName: menuCategories.name,
      variantId: menuItemVariants.id,
      variantName: menuItemVariants.name,
      priceMinor: menuItemVariants.priceMinor,
    })
    .from(menuItemVariants)
    .innerJoin(
      menuItems,
      and(
        eq(menuItems.id, menuItemVariants.itemId),
        eq(menuItems.tenantId, menuItemVariants.tenantId),
      ),
    )
    .innerJoin(
      menuCategories,
      and(
        eq(menuCategories.id, menuItems.categoryId),
        eq(menuCategories.tenantId, menuItems.tenantId),
      ),
    )
    .where(
      tdb.scope(
        menuItemVariants.tenantId,
        eq(menuItemVariants.status, 'active'),
        eq(menuItems.status, 'active'),
        eq(menuCategories.status, 'active'),
      ),
    )
    .orderBy(
      asc(menuCategories.sortOrder),
      asc(menuItems.sortOrder),
      asc(menuItemVariants.sortOrder),
      asc(menuItemVariants.id),
    )
    .all();
}

/** Active options of active add-on groups. */
export function menuAddonOptions(tdb: TenantDb) {
  return tdb.db
    .select({
      groupId: addonGroups.id,
      groupName: addonGroups.name,
      optionId: addonOptions.id,
      optionName: addonOptions.name,
      priceMinor: addonOptions.priceMinor,
    })
    .from(addonOptions)
    .innerJoin(
      addonGroups,
      and(
        eq(addonGroups.id, addonOptions.groupId),
        eq(addonGroups.tenantId, addonOptions.tenantId),
      ),
    )
    .where(
      tdb.scope(
        addonOptions.tenantId,
        eq(addonOptions.status, 'active'),
        eq(addonGroups.status, 'active'),
      ),
    )
    .orderBy(sql`lower(${addonGroups.name})`, asc(addonOptions.sortOrder), asc(addonOptions.id))
    .all();
}

/** Every recipe line of the restaurant (or of one target) with its ingredient, in order. */
export function recipeLinesWithIngredients(tdb: TenantDb, target?: RecipeTarget) {
  return tdb.db
    .select({ line: recipeLines, ingredient: ingredients })
    .from(recipeLines)
    .innerJoin(
      ingredients,
      and(
        eq(ingredients.id, recipeLines.ingredientId),
        eq(ingredients.tenantId, recipeLines.tenantId),
      ),
    )
    .where(
      tdb.scope(recipeLines.tenantId, target ? eq(targetColumn(target), target.id) : undefined),
    )
    .orderBy(asc(recipeLines.sortOrder), asc(recipeLines.id))
    .all();
}

/** The active price option of an active dish, with names for the audit log. */
export function findMenuVariant(tdb: TenantDb, id: string) {
  return tdb.db
    .select({
      id: menuItemVariants.id,
      name: menuItemVariants.name,
      priceMinor: menuItemVariants.priceMinor,
      ownerId: menuItems.id,
      ownerName: menuItems.name,
    })
    .from(menuItemVariants)
    .innerJoin(
      menuItems,
      and(
        eq(menuItems.id, menuItemVariants.itemId),
        eq(menuItems.tenantId, menuItemVariants.tenantId),
      ),
    )
    .where(
      tdb.scope(
        menuItemVariants.tenantId,
        eq(menuItemVariants.id, id),
        eq(menuItemVariants.status, 'active'),
        eq(menuItems.status, 'active'),
      ),
    )
    .get();
}

/** The active option of an active add-on group. */
export function findMenuAddonOption(tdb: TenantDb, id: string) {
  return tdb.db
    .select({
      id: addonOptions.id,
      name: addonOptions.name,
      priceMinor: addonOptions.priceMinor,
      ownerId: addonGroups.id,
      ownerName: addonGroups.name,
    })
    .from(addonOptions)
    .innerJoin(
      addonGroups,
      and(
        eq(addonGroups.id, addonOptions.groupId),
        eq(addonGroups.tenantId, addonOptions.tenantId),
      ),
    )
    .where(
      tdb.scope(
        addonOptions.tenantId,
        eq(addonOptions.id, id),
        eq(addonOptions.status, 'active'),
        eq(addonGroups.status, 'active'),
      ),
    )
    .get();
}

export function findIngredientsByIds(tdb: TenantDb, ids: readonly string[]) {
  if (ids.length === 0) return Promise.resolve([]);
  return tdb.db
    .select()
    .from(ingredients)
    .where(tdb.scope(ingredients.tenantId, inArray(ingredients.id, [...ids])))
    .all();
}

export function deleteRecipe(tdb: TenantDb, target: RecipeTarget) {
  return tdb.db
    .delete(recipeLines)
    .where(tdb.scope(recipeLines.tenantId, eq(targetColumn(target), target.id)));
}

export function insertRecipeLines(
  tdb: TenantDb,
  target: RecipeTarget,
  lines: readonly { id: string; ingredientId: string; quantity: number }[],
  now: number,
) {
  return tdb.db.insert(recipeLines).values(
    lines.map((l, i) =>
      tdb.row<typeof recipeLines.$inferInsert>({
        id: l.id,
        variantId: target.kind === 'variant' ? target.id : null,
        addonOptionId: target.kind === 'addon_option' ? target.id : null,
        ingredientId: l.ingredientId,
        quantity: l.quantity,
        sortOrder: i,
        createdAt: now,
      }),
    ),
  );
}

/** For a batch assertion: every one of these ingredients is still active. */
export function allIngredientsActive(tdb: TenantDb, ids: readonly string[]): SQL {
  return sql`(SELECT count(*) FROM ${ingredients}
    WHERE ${ingredients.tenantId} = ${tdb.tenantId}
      AND ${ingredients.status} = 'active'
      AND ${ingredients.id} IN (SELECT value FROM json_each(${JSON.stringify(ids)}))) = ${ids.length}`;
}

export async function usedInRecipes(tdb: TenantDb, ingredientId: string): Promise<boolean> {
  const row = await tdb.db
    .select({ id: recipeLines.id })
    .from(recipeLines)
    .where(tdb.scope(recipeLines.tenantId, eq(recipeLines.ingredientId, ingredientId)))
    .limit(1)
    .get();
  return row !== undefined;
}

/** For a batch assertion: no recipe uses the ingredient (its unit may change). */
export function notInRecipes(tdb: TenantDb, ingredientId: string): SQL {
  return sql`NOT EXISTS (SELECT 1 FROM ${recipeLines}
    WHERE ${recipeLines.tenantId} = ${tdb.tenantId}
      AND ${recipeLines.ingredientId} = ${ingredientId})`;
}

// ---------------------------------------------------------------- food cost (Task 5.6)

type Period = { branchId: string; from: number; to: number };

/** Confirmed orders decided in the period, by price option, with what their recipes cost. */
export function dishFigures(
  tdb: TenantDb,
  { branchIds, from, to }: Omit<Period, 'branchId'> & { branchIds: readonly string[] },
  limit = 500,
) {
  const inside = (column: SQL) =>
    sql`${column} IN (SELECT value FROM json_each(${JSON.stringify(branchIds)}))`;
  const taken = sql`(SELECT m.source_id, sum(-m.quantity * m.cost_per_1000_minor) AS cost
    FROM ${stockMovements} m
    WHERE m.tenant_id = ${tdb.tenantId} AND ${inside(sql`m.branch_id`)}
      AND m.created_at >= ${from} AND m.created_at < ${to} AND m.kind = 'sale'
    GROUP BY m.source_id)`;
  const sales = sql`CASE WHEN o.tax_inclusive THEN oi.subtotal_minor - oi.tax_minor
    ELSE oi.subtotal_minor END`;
  return tdb.db.all<{
    key: string;
    name: string;
    variantName: string;
    quantity: number;
    recipeQuantity: number;
    salesMinor: number;
    recipeSalesMinor: number;
    cost1000: number;
  }>(sql`SELECT coalesce(oi.variant_id, 'name:' || oi.item_name || ' · ' || oi.variant_name) AS key,
      max(oi.item_name) AS name, max(oi.variant_name) AS variantName,
      sum(oi.quantity) AS quantity,
      sum(CASE WHEN t.source_id IS NULL THEN 0 ELSE oi.quantity END) AS recipeQuantity,
      sum(${sales}) AS salesMinor,
      sum(CASE WHEN t.source_id IS NULL THEN 0 ELSE ${sales} END) AS recipeSalesMinor,
      coalesce(sum(t.cost), 0) AS cost1000
    FROM ${orderItems} oi
    JOIN ${orders} o ON o.id = oi.order_id AND o.tenant_id = oi.tenant_id
    LEFT JOIN ${taken} t ON t.source_id = oi.id
    WHERE o.tenant_id = ${tdb.tenantId} AND ${inside(sql`o.branch_id`)} AND o.status = 'confirmed'
      AND o.decided_at >= ${from} AND o.decided_at < ${to}
    GROUP BY 1
    ORDER BY salesMinor DESC, name
    LIMIT ${limit}`);
}

/**
 * The outlet's ledger in the period, by ingredient. The balance when it began is today's
 * less everything since, so only movements from `from` on are read.
 */
export function ingredientFigures(tdb: TenantDb, { branchId, from, to }: Period) {
  const total = (kinds: SQL, value: SQL) =>
    sql`coalesce(sum(CASE WHEN m.created_at < ${to} AND m.kind IN ${kinds} THEN ${value} END), 0)`;
  const q = sql`m.quantity`;
  const cost = sql`m.quantity * m.cost_per_1000_minor`;
  const sale = sql`('sale', 'sale_reversal')`;
  const corrected = sql`('count', 'adjustment')`;
  return tdb.db.all<{
    id: string;
    name: string;
    unit: 'g' | 'ml' | 'pc';
    openingQuantity: number;
    addedQuantity: number;
    saleQuantity: number;
    wastageQuantity: number;
    correctedQuantity: number;
    counts: number;
    sale1000: number;
    wastage1000: number;
    corrected1000: number;
  }>(sql`SELECT i.id, i.name, i.unit,
      l.quantity - coalesce(sum(m.quantity), 0) AS openingQuantity,
      ${total(sql`('opening', 'receipt')`, q)} AS addedQuantity,
      ${total(sale, q)} AS saleQuantity,
      ${total(sql`('wastage')`, q)} AS wastageQuantity,
      ${total(corrected, q)} AS correctedQuantity,
      ${total(sql`('count')`, sql`1`)} AS counts,
      ${total(sale, cost)} AS sale1000,
      ${total(sql`('wastage')`, cost)} AS wastage1000,
      ${total(corrected, cost)} AS corrected1000
    FROM ${stockLevels} l
    JOIN ${ingredients} i ON i.id = l.ingredient_id AND i.tenant_id = l.tenant_id
    LEFT JOIN ${stockMovements} m ON m.tenant_id = l.tenant_id AND m.branch_id = l.branch_id
      AND m.ingredient_id = l.ingredient_id AND m.created_at >= ${from}
    WHERE l.tenant_id = ${tdb.tenantId} AND l.branch_id = ${branchId}
    GROUP BY i.id
    HAVING openingQuantity <> 0
      OR sum(CASE WHEN m.created_at < ${to} THEN 1 ELSE 0 END) > 0
    ORDER BY lower(i.name)`);
}
