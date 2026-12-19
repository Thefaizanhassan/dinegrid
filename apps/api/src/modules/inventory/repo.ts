import type { IngredientStatus, StockMovementKind } from '@dinegrid/shared';
import { and, asc, desc, eq, inArray, lt, sql, type SQL } from 'drizzle-orm';
import {
  addonGroups,
  addonOptions,
  ingredients,
  menuCategories,
  menuItems,
  menuItemVariants,
  recipeLines,
  stockLevels,
  stockMovements,
  users,
} from '../../db/schema';
import { qualified } from '../../db/schema/helpers';
import type { TenantDb } from '../../db/tenant';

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

/** Every active ingredient with its balance in the outlet (no row yet: not started). */
export function branchStock(tdb: TenantDb, branchId: string) {
  return tdb.db
    .select({ ingredient: ingredients, level: stockLevels })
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
      AND ${inArray(ingredients.id, [...ids])}) = ${ids.length}`;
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