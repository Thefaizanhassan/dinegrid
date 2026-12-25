import {
  foodCostBps,
  foodCostReport,
  INGREDIENTS_MAX,
  isLowStock,
  recipeCostMinor,
  STOCK_MOVEMENTS_PAGE,
  STOCK_QUANTITY_MAX,
  stockFlag,
  stockValueMinor,
  type BranchStockDto,
  type CreateIngredientInput,
  type FoodCostDto,
  type FoodCostQuery,
  type IngredientDto,
  type IngredientsDto,
  type IngredientStatus,
  type OpeningStockInput,
  type RecipeDto,
  type RecipeInput,
  type RecipesDto,
  type RecipeTargetDto,
  type ReorderLevelInput,
  type StockChangeInput,
  type StockCountInput,
  type StockLineDto,
  type StockMovementsDto,
  type UpdateIngredientInput,
} from '@dinegrid/shared';
import { batchAssertion, isBatchAssertionFailure } from '../../db/assert';
import { runBatch } from '../../db/client';
import { constraintViolation } from '../../db/errors';
import type { Ingredient, StockLevel } from '../../db/schema';
import type { TenantDb } from '../../db/tenant';
import type { TenantContext } from '../../env';
import { errors } from '../../lib/errors';
import { isUuid, newId } from '../../lib/id';
import { authorize, can } from '../../middleware/permissions';
import { auditEntry, type AuditActor } from '../audit/service';
import { planIncludes, requireFeature, requireUsable } from '../subscriptions/service';
import { activeBranch } from '../tables/service';
import * as repo from './repo';

/**
 * Ingredients, recipes, stock per outlet and food cost (Phase 5, D-222, D-223, D-232, D-233, D-235).
 *
 * Inventory is a plan feature (`inventory`): every call, reads included, answers 403
 * FEATURE_NOT_IN_PLAN when the plan lacks it. Ingredients belong to the whole restaurant,
 * so only members who cover every outlet change them (`inventory.manage`); stock is per
 * outlet, for members of that outlet. Out-of-scope outlets answer 404 (D-023).
 */

function toIngredientDto(row: { ingredient: Ingredient; hasMovements: number | boolean }) {
  const i = row.ingredient;
  return {
    id: i.id,
    name: i.name,
    unit: i.unit,
    category: i.category,
    costPer1000Minor: i.costPer1000Minor,
    status: i.status,
    hasMovements: Boolean(row.hasMovements),
    createdAt: i.createdAt,
    updatedAt: i.updatedAt,
  } satisfies IngredientDto;
}

function toLine(
  ingredient: Ingredient,
  level: StockLevel | null | undefined,
  started: boolean,
): StockLineDto {
  const quantity = level?.quantity ?? 0;
  const reorderLevel = level?.reorderLevel ?? null;
  return {
    ingredient: {
      id: ingredient.id,
      name: ingredient.name,
      unit: ingredient.unit,
      category: ingredient.category,
      costPer1000Minor: ingredient.costPer1000Minor,
    },
    quantity,
    reorderLevel,
    low: isLowStock(quantity, reorderLevel),
    flag: stockFlag(quantity, reorderLevel),
    valueMinor: stockValueMinor(quantity, ingredient.costPer1000Minor),
    started,
    updatedAt: level?.updatedAt ?? null,
  };
}

export function userId(actor: AuditActor): string {
  if (!actor.userId) throw errors.forbidden();
  return actor.userId;
}

/** Plan check, then the permission across the whole restaurant. */
export async function restaurantWide(tdb: TenantDb, ctx: TenantContext, now: number) {
  await requireFeature(tdb, now, 'inventory');
  authorize(ctx, 'inventory.manage');
  if (!ctx.membership.allBranches) {
    throw errors.forbidden('This is shared by every outlet: ask the owner or a manager');
  }
  await requireUsable(tdb, now);
}

export async function ingredientOf(tdb: TenantDb, id: string) {
  const row = isUuid(id) ? await repo.findIngredient(tdb, id) : undefined;
  if (!row) throw errors.notFound('Ingredient');
  return row;
}

const unitInRecipes = () =>
  errors.conflict('Recipes use this ingredient in its unit: take it out of them first');

const nameTaken = () =>
  errors.validation([{ path: 'name', message: 'Another ingredient already has this name' }]);

function isNameClash(error: unknown) {
  const v = constraintViolation(error);
  return v?.kind === 'unique' && v.target.includes('ingredients_tenant_name_unique');
}

// ---------------------------------------------------------------- ingredients

export async function listIngredients(
  tdb: TenantDb,
  ctx: TenantContext,
  status: IngredientStatus | 'all',
  now: number,
): Promise<IngredientsDto> {
  await requireFeature(tdb, now, 'inventory');
  authorize(ctx, 'inventory.view');
  const rows = await repo.listIngredients(tdb, status);
  return { ingredients: rows.map(toIngredientDto) };
}

export async function createIngredient(
  tdb: TenantDb,
  ctx: TenantContext,
  input: CreateIngredientInput,
  now: number,
  actor: AuditActor,
): Promise<IngredientDto> {
  await restaurantWide(tdb, ctx, now);
  userId(actor);
  if ((await repo.countActive(tdb)) >= INGREDIENTS_MAX) {
    throw errors.conflict(`A restaurant can have at most ${INGREDIENTS_MAX} ingredients`);
  }
  if (await repo.findActiveByName(tdb, input.name)) throw nameTaken();
  const id = newId();
  const category = input.category ?? null;
  const costPer1000Minor = input.costPer1000Minor ?? 0;
  try {
    await runBatch(tdb.db, [
      repo.insertIngredient(tdb, {
        id,
        name: input.name,
        unit: input.unit,
        category,
        costPer1000Minor,
        now,
      }),
      auditEntry(
        tdb.db,
        actor,
        {
          tenantId: tdb.tenantId,
          action: 'inventory.ingredient_created',
          entityType: 'ingredient',
          entityId: id,
          data: { name: input.name, unit: input.unit, category, costPer1000Minor },
        },
        now,
      ),
    ]);
  } catch (error) {
    if (isNameClash(error)) throw nameTaken();
    throw error;
  }
  return toIngredientDto(await ingredientOf(tdb, id));
}

export async function updateIngredient(
  tdb: TenantDb,
  ctx: TenantContext,
  id: string,
  input: UpdateIngredientInput,
  now: number,
  actor: AuditActor,
): Promise<IngredientDto> {
  await restaurantWide(tdb, ctx, now);
  userId(actor);
  const row = await ingredientOf(tdb, id);
  const current = row.ingredient;
  if (current.status !== 'active') throw errors.conflict('Restore this ingredient first');
  const changes: Record<string, { from: unknown; to: unknown }> = {};
  const set: Parameters<typeof repo.updateIngredient>[2] = {};
  if (input.name !== undefined && input.name !== current.name) {
    changes.name = { from: current.name, to: input.name };
    set.name = input.name;
  }
  if (input.category !== undefined && input.category !== current.category) {
    changes.category = { from: current.category, to: input.category };
    set.category = input.category;
  }
  if (input.costPer1000Minor !== undefined && input.costPer1000Minor !== current.costPer1000Minor) {
    changes.costPer1000Minor = { from: current.costPer1000Minor, to: input.costPer1000Minor };
    set.costPer1000Minor = input.costPer1000Minor;
  }
  if (input.unit !== undefined && input.unit !== current.unit) {
    if (row.hasMovements) {
      throw errors.conflict('Stock has been recorded in this unit, so it cannot change');
    }
    if (await repo.usedInRecipes(tdb, id)) throw unitInRecipes();
    changes.unit = { from: current.unit, to: input.unit };
    set.unit = input.unit;
  }
  if (Object.keys(changes).length === 0) return toIngredientDto(row);
  if (set.name !== undefined) {
    const other = await repo.findActiveByName(tdb, set.name);
    if (other && other.id !== id) throw nameTaken();
  }
  try {
    const statements = [
      ...(set.unit !== undefined
        ? [
            batchAssertion(tdb.db, 'ingredient_unit_free', repo.noMovementsAnywhere(tdb, id)),
            batchAssertion(tdb.db, 'ingredient_not_in_recipes', repo.notInRecipes(tdb, id)),
          ]
        : []),
      repo.updateIngredient(tdb, id, set, now),
      auditEntry(
        tdb.db,
        actor,
        {
          tenantId: tdb.tenantId,
          action: 'inventory.ingredient_updated',
          entityType: 'ingredient',
          entityId: id,
          data: { changes },
        },
        now,
      ),
    ] as const;
    await runBatch(tdb.db, [...statements]);
  } catch (error) {
    if (isNameClash(error)) throw nameTaken();
    if (isBatchAssertionFailure(error)) {
      throw errors.conflict(
        'Stock or recipes now use this ingredient in its unit, so the unit cannot change',
      );
    }
    throw error;
  }
  return toIngredientDto(await ingredientOf(tdb, id));
}

/** Archive (hidden from stock and new recipes, ledger kept) or restore an ingredient. */
export async function setIngredientStatus(
  tdb: TenantDb,
  ctx: TenantContext,
  id: string,
  status: IngredientStatus,
  now: number,
  actor: AuditActor,
): Promise<IngredientDto> {
  await restaurantWide(tdb, ctx, now);
  userId(actor);
  const row = await ingredientOf(tdb, id);
  if (row.ingredient.status === status) return toIngredientDto(row);
  if (status === 'active' && (await repo.findActiveByName(tdb, row.ingredient.name))) {
    throw errors.conflict('An active ingredient already has this name: rename one first');
  }
  try {
    await runBatch(tdb.db, [
      repo.setIngredientStatus(tdb, id, status, now),
      auditEntry(
        tdb.db,
        actor,
        {
          tenantId: tdb.tenantId,
          action:
            status === 'archived'
              ? 'inventory.ingredient_archived'
              : 'inventory.ingredient_restored',
          entityType: 'ingredient',
          entityId: id,
          data: { name: row.ingredient.name },
        },
        now,
      ),
    ]);
  } catch (error) {
    if (isNameClash(error)) {
      throw errors.conflict('An active ingredient already has this name: rename one first');
    }
    throw error;
  }
  return toIngredientDto(await ingredientOf(tdb, id));
}

// ---------------------------------------------------------------- stock per outlet

export async function stockBranch(
  tdb: TenantDb,
  ctx: TenantContext,
  branchId: string,
  permission: 'inventory.view' | 'inventory.manage',
  now: number,
) {
  await requireFeature(tdb, now, 'inventory');
  const branch = await activeBranch(tdb, ctx, branchId, permission);
  if (permission === 'inventory.manage') {
    if (branch.status !== 'active') throw errors.conflict('Restore the outlet first');
    await requireUsable(tdb, now);
  }
  return branch;
}

/** An active ingredient for a stock change (archived ones are read-only). */
async function stockIngredient(tdb: TenantDb, ingredientId: string) {
  const row = await ingredientOf(tdb, ingredientId);
  if (row.ingredient.status !== 'active') throw errors.conflict('This ingredient is archived');
  return row.ingredient;
}

export async function branchStock(
  tdb: TenantDb,
  ctx: TenantContext,
  branchId: string,
  now: number,
): Promise<BranchStockDto> {
  await stockBranch(tdb, ctx, branchId, 'inventory.view', now);
  const rows = await repo.branchStock(tdb, branchId);
  const lines = rows.map((r) => toLine(r.ingredient, r.level, Boolean(r.started)));
  return {
    branchId,
    lines,
    totalValueMinor: lines.reduce((sum, l) => sum + Math.max(l.valueMinor, 0), 0),
    lowCount: lines.filter((l) => l.flag !== null).length,
  };
}

async function lineOf(tdb: TenantDb, branchId: string, ingredient: Ingredient) {
  const [level, started] = await Promise.all([
    repo.findLevel(tdb, branchId, ingredient.id),
    repo.hasBranchMovements(tdb, branchId, ingredient.id),
  ]);
  return toLine(ingredient, level, started);
}

/**
 * Opening stock: the ingredient's first balance in this outlet, as counted when the outlet
 * starts using inventory. Only before any movement there (409 after), checked in the batch.
 */
export async function setOpeningStock(
  tdb: TenantDb,
  ctx: TenantContext,
  branchId: string,
  ingredientId: string,
  input: OpeningStockInput,
  now: number,
  actor: AuditActor,
): Promise<StockLineDto> {
  await stockBranch(tdb, ctx, branchId, 'inventory.manage', now);
  const by = userId(actor);
  const ingredient = await stockIngredient(tdb, ingredientId);
  const started = () =>
    errors.conflict('Opening stock is already set here: later changes are counts or adjustments');
  if (await repo.hasBranchMovements(tdb, branchId, ingredientId)) throw started();
  const movementId = newId();
  try {
    await runBatch(tdb.db, [
      batchAssertion(
        tdb.db,
        'stock_not_started',
        repo.noBranchMovements(tdb, branchId, ingredientId),
      ),
      ...repo.moveStock(tdb, {
        id: movementId,
        branchId,
        ingredientId,
        kind: 'opening',
        quantity: input.quantity,
        costPer1000Minor: ingredient.costPer1000Minor,
        reason: null,
        sourceId: null,
        userId: by,
        now,
      }),
      ...(input.reorderLevel !== undefined
        ? [repo.upsertReorderLevel(tdb, branchId, ingredientId, input.reorderLevel, now)]
        : []),
      auditEntry(
        tdb.db,
        actor,
        {
          tenantId: tdb.tenantId,
          action: 'inventory.opening_set',
          entityType: 'ingredient',
          entityId: ingredientId,
          data: {
            branchId,
            quantity: input.quantity,
            ...(input.reorderLevel !== undefined ? { reorderLevel: input.reorderLevel } : {}),
          },
        },
        now,
      ),
    ]);
  } catch (error) {
    if (isBatchAssertionFailure(error)) throw started();
    throw error;
  }
  return lineOf(tdb, branchId, ingredient);
}

export async function setReorderLevel(
  tdb: TenantDb,
  ctx: TenantContext,
  branchId: string,
  ingredientId: string,
  input: ReorderLevelInput,
  now: number,
  actor: AuditActor,
): Promise<StockLineDto> {
  await stockBranch(tdb, ctx, branchId, 'inventory.manage', now);
  userId(actor);
  const ingredient = await stockIngredient(tdb, ingredientId);
  const level = await repo.findLevel(tdb, branchId, ingredientId);
  if ((level?.reorderLevel ?? null) === input.reorderLevel && level) {
    return lineOf(tdb, branchId, ingredient);
  }
  await runBatch(tdb.db, [
    repo.upsertReorderLevel(tdb, branchId, ingredientId, input.reorderLevel, now),
    auditEntry(
      tdb.db,
      actor,
      {
        tenantId: tdb.tenantId,
        action: 'inventory.reorder_level_set',
        entityType: 'ingredient',
        entityId: ingredientId,
        data: { branchId, from: level?.reorderLevel ?? null, to: input.reorderLevel },
      },
      now,
    ),
  ]);
  return lineOf(tdb, branchId, ingredient);
}

// ------------------------------------------------ use by orders (Task 5.3, D-232)

type OrderRef = { id: string; branchId: string };

/**
 * The statements that take a confirmed order's ingredients out of stock, for the end of the
 * batch that confirms it; none when the plan has no inventory. They never refuse the order.
 */
export async function stockForOrder(tdb: TenantDb, order: OrderRef, now: number) {
  return (await planIncludes(tdb, now, 'inventory')) ? repo.useStock(tdb, order, now) : [];
}

// ------------------------------------------------ counts, wastage, adjustments (Task 5.4, D-233)

/** The same request arrived twice at once and the other one won. */
export function isRepeat(error: unknown) {
  const v = constraintViolation(error);
  return v?.kind === 'unique' && v.target.includes('stock_movements.source_id');
}

const outOfBounds = (path: string) =>
  errors.validation([{ path, message: 'The balance would be too large to be right' }]);

/**
 * What someone found on the shelves: each balance becomes the number counted, and the
 * difference from what the ledger said is recorded as its own `count` movement (zero when
 * they agree, which still shows it was counted). All lines or none, in one batch.
 */
export async function countStock(
  tdb: TenantDb,
  ctx: TenantContext,
  branchId: string,
  input: StockCountInput,
  now: number,
  actor: AuditActor,
): Promise<BranchStockDto> {
  await stockBranch(tdb, ctx, branchId, 'inventory.manage', now);
  const by = userId(actor);
  if (await repo.sourceUsed(tdb, 'count', input.requestId)) {
    return branchStock(tdb, ctx, branchId, now);
  }
  const active = repo.allIngredientsActive(
    tdb,
    input.lines.map((l) => l.ingredientId),
  );
  try {
    await runBatch(tdb.db, [
      batchAssertion(tdb.db, 'count_ingredients_active', active),
      ...repo.countStock(tdb, {
        requestId: input.requestId,
        branchId,
        lines: input.lines,
        reason: input.reason ?? null,
        userId: by,
        now,
      }),
      auditEntry(
        tdb.db,
        actor,
        {
          tenantId: tdb.tenantId,
          action: 'inventory.counted',
          entityType: 'branch',
          entityId: branchId,
          data: {
            ingredients: input.lines.length,
            ...(input.reason ? { reason: input.reason } : {}),
          },
        },
        now,
      ),
    ]);
  } catch (error) {
    if (isBatchAssertionFailure(error)) {
      throw errors.conflict('An ingredient in this count is not in use: reload and count again');
    }
    if (!isRepeat(error)) throw error;
  }
  return branchStock(tdb, ctx, branchId, now);
}

/** Wastage or an adjustment of one ingredient, with the reason; once per request id. */
export async function changeStock(
  tdb: TenantDb,
  ctx: TenantContext,
  branchId: string,
  ingredientId: string,
  input: StockChangeInput,
  now: number,
  actor: AuditActor,
): Promise<StockLineDto> {
  await stockBranch(tdb, ctx, branchId, 'inventory.manage', now);
  const by = userId(actor);
  const ingredient = await stockIngredient(tdb, ingredientId);
  if (await repo.sourceUsed(tdb, input.kind, input.requestId)) {
    return lineOf(tdb, branchId, ingredient);
  }
  const quantity = input.kind === 'wastage' ? -input.quantity : input.quantity;
  const level = await repo.findLevel(tdb, branchId, ingredientId);
  if (Math.abs((level?.quantity ?? 0) + quantity) > STOCK_QUANTITY_MAX) {
    throw outOfBounds('quantity');
  }
  try {
    await runBatch(tdb.db, [
      ...repo.moveStock(tdb, {
        id: newId(),
        branchId,
        ingredientId,
        kind: input.kind,
        quantity,
        costPer1000Minor: ingredient.costPer1000Minor,
        reason: input.reason,
        sourceId: input.requestId,
        userId: by,
        now,
      }),
      auditEntry(
        tdb.db,
        actor,
        {
          tenantId: tdb.tenantId,
          action: input.kind === 'wastage' ? 'inventory.wasted' : 'inventory.adjusted',
          entityType: 'ingredient',
          entityId: ingredientId,
          data: { branchId, quantity, reason: input.reason },
        },
        now,
      ),
    ]);
  } catch (error) {
    if (!isRepeat(error)) throw error;
  }
  return lineOf(tdb, branchId, ingredient);
}

// ------------------------------------------------ food cost (Task 5.6, D-235)

const DAY_MS = 86_400_000;
const IST_OFFSET_MS = 19_800_000;
const istStart = (key: string) => Date.parse(`${key}T00:00:00Z`) - IST_OFFSET_MS;

/** Food cost of one outlet over some India days; sales only with financial reports. */
export async function foodCost(
  tdb: TenantDb,
  ctx: TenantContext,
  branchId: string,
  { from, to }: FoodCostQuery,
  now: number,
): Promise<FoodCostDto> {
  await stockBranch(tdb, ctx, branchId, 'inventory.view', now);
  const period = { branchId, from: istStart(from), to: istStart(to) + DAY_MS };
  const [dishes, ledger] = await Promise.all([
    repo.dishFigures(tdb, { ...period, branchIds: [branchId] }),
    repo.ingredientFigures(tdb, period),
  ]);
  const ingredients = ledger.map(({ id, name, unit, ...figures }) => ({
    ingredient: { id, name, unit },
    ...figures,
  }));
  const money = can(ctx, 'report.financial.view', { branchId });
  return { branchId, from, to, ...foodCostReport(dishes, ingredients, money) };
}

/** The ingredient's ledger in this outlet, newest first, a page at a time. */
export async function stockMovements(
  tdb: TenantDb,
  ctx: TenantContext,
  branchId: string,
  ingredientId: string,
  cursor: string | undefined,
  now: number,
): Promise<StockMovementsDto> {
  await stockBranch(tdb, ctx, branchId, 'inventory.view', now);
  const { ingredient } = await ingredientOf(tdb, ingredientId);
  if (cursor !== undefined && !isUuid(cursor)) throw errors.badRequest('Bad cursor');
  const rows = await repo.movements(tdb, branchId, ingredientId, STOCK_MOVEMENTS_PAGE + 1, cursor);
  const page = rows.slice(0, STOCK_MOVEMENTS_PAGE);
  const last = page.at(-1);
  return {
    line: await lineOf(tdb, branchId, ingredient),
    movements: page.map(({ movement: m, by }) => ({
      id: m.id,
      kind: m.kind,
      quantity: m.quantity,
      balanceAfter: m.balanceAfter,
      reason: m.reason,
      by,
      createdAt: m.createdAt,
    })),
    nextCursor: rows.length > STOCK_MOVEMENTS_PAGE && last ? last.movement.id : null,
  };
}

// ---------------------------------------------------------------- recipes (Task 5.2)

type LineRow = Awaited<ReturnType<typeof repo.recipeLinesWithIngredients>>[number];

function toRecipe(rows: readonly LineRow[]): RecipeDto {
  return {
    lines: rows.map(({ line, ingredient }) => ({
      ingredient: {
        id: ingredient.id,
        name: ingredient.name,
        unit: ingredient.unit,
        costPer1000Minor: ingredient.costPer1000Minor,
        status: ingredient.status,
      },
      quantity: line.quantity,
      costMinor: stockValueMinor(line.quantity, ingredient.costPer1000Minor),
    })),
    costMinor: recipeCostMinor(
      rows.map(({ line, ingredient }) => ({
        quantity: line.quantity,
        costPer1000Minor: ingredient.costPer1000Minor,
      })),
    ),
    updatedAt: rows.reduce<number | null>((t, r) => Math.max(t ?? 0, r.line.createdAt), null),
  };
}

function toTarget(
  target: { id: string; name: string; priceMinor: number },
  rows: readonly LineRow[],
): RecipeTargetDto {
  const recipe = toRecipe(rows);
  return {
    id: target.id,
    name: target.name,
    priceMinor: target.priceMinor,
    recipe,
    foodCostBps: rows.length === 0 ? null : foodCostBps(recipe.costMinor, target.priceMinor),
  };
}

/**
 * Every price option and add-on option on the menu with its recipe and the cost of one
 * portion at today's ingredient costs (Task 5.2, D-223). Recipes are restaurant-wide.
 */
export async function listRecipes(
  tdb: TenantDb,
  ctx: TenantContext,
  now: number,
): Promise<RecipesDto> {
  await requireFeature(tdb, now, 'inventory');
  authorize(ctx, 'inventory.view');
  const [variants, options, lines] = await Promise.all([
    repo.menuVariants(tdb),
    repo.menuAddonOptions(tdb),
    repo.recipeLinesWithIngredients(tdb),
  ]);
  const byVariant = new Map<string, LineRow[]>();
  const byOption = new Map<string, LineRow[]>();
  for (const row of lines) {
    const [map, key] =
      row.line.variantId !== null
        ? [byVariant, row.line.variantId]
        : [byOption, row.line.addonOptionId ?? ''];
    map.set(key, [...(map.get(key) ?? []), row]);
  }

  const items: RecipesDto['items'] = [];
  let withoutRecipe = 0;
  for (const v of variants) {
    let item = items.at(-1);
    if (item?.id !== v.itemId) {
      item = {
        id: v.itemId,
        name: v.itemName,
        categoryName: v.categoryName,
        foodType: v.foodType,
        variants: [],
      };
      items.push(item);
    }
    const rows = byVariant.get(v.variantId) ?? [];
    if (rows.length === 0) withoutRecipe += 1;
    item.variants.push(
      toTarget({ id: v.variantId, name: v.variantName, priceMinor: v.priceMinor }, rows),
    );
  }

  const addonGroups: RecipesDto['addonGroups'] = [];
  for (const o of options) {
    let group = addonGroups.at(-1);
    if (group?.id !== o.groupId) {
      group = { id: o.groupId, name: o.groupName, options: [] };
      addonGroups.push(group);
    }
    group.options.push(
      toTarget(
        { id: o.optionId, name: o.optionName, priceMinor: o.priceMinor },
        byOption.get(o.optionId) ?? [],
      ),
    );
  }
  return { items, addonGroups, withoutRecipe };
}

/**
 * Replaces the recipe of one price option or add-on option. Every ingredient must be in use
 * (checked again inside the batch); an empty list removes the recipe. Audited with the
 * recipe before and after.
 */
export async function setRecipe(
  tdb: TenantDb,
  ctx: TenantContext,
  target: repo.RecipeTarget,
  input: RecipeInput,
  now: number,
  actor: AuditActor,
): Promise<RecipeTargetDto> {
  await restaurantWide(tdb, ctx, now);
  userId(actor);
  const owner = isUuid(target.id)
    ? target.kind === 'variant'
      ? await repo.findMenuVariant(tdb, target.id)
      : await repo.findMenuAddonOption(tdb, target.id)
    : undefined;
  if (!owner) throw errors.notFound(target.kind === 'variant' ? 'Price option' : 'Add-on option');

  const ids = input.lines.map((l) => l.ingredientId);
  const found = new Map((await repo.findIngredientsByIds(tdb, ids)).map((i) => [i.id, i]));
  const problems = input.lines.flatMap((l, index) =>
    found.get(l.ingredientId)?.status === 'active'
      ? []
      : [{ path: `lines.${index}.ingredientId`, message: 'Choose an ingredient that is in use' }],
  );
  if (problems.length > 0) throw errors.validation(problems);

  const before = await repo.recipeLinesWithIngredients(tdb, target);
  const lines = input.lines.map((l) => ({ ...l, id: newId() }));
  const describe = (rows: readonly { ingredientId: string; quantity: number }[]) =>
    rows.map((r) => ({ ingredientId: r.ingredientId, quantity: r.quantity }));
  const costMinor = recipeCostMinor(
    lines.map((l) => ({
      quantity: l.quantity,
      costPer1000Minor: found.get(l.ingredientId)?.costPer1000Minor ?? 0,
    })),
  );
  try {
    await runBatch(tdb.db, [
      ...(ids.length > 0
        ? [batchAssertion(tdb.db, 'recipe_ingredients_active', repo.allIngredientsActive(tdb, ids))]
        : []),
      repo.deleteRecipe(tdb, target),
      ...(lines.length > 0 ? [repo.insertRecipeLines(tdb, target, lines, now)] : []),
      auditEntry(
        tdb.db,
        actor,
        {
          tenantId: tdb.tenantId,
          action: 'inventory.recipe_set',
          entityType: target.kind === 'variant' ? 'menu_item' : 'addon_group',
          entityId: owner.ownerId,
          data: {
            [target.kind === 'variant' ? 'variantId' : 'addonOptionId']: owner.id,
            name: `${owner.ownerName} · ${owner.name}`,
            before: describe(before.map((r) => r.line)),
            after: describe(lines),
            costMinor,
          },
        },
        now,
      ),
    ]);
  } catch (error) {
    if (isBatchAssertionFailure(error)) {
      throw errors.conflict('An ingredient was archived meanwhile: check the recipe again');
    }
    throw error;
  }
  return toTarget(owner, await repo.recipeLinesWithIngredients(tdb, target));
}
