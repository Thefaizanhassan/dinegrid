import {
  INGREDIENTS_MAX,
  isLowStock,
  STOCK_MOVEMENTS_PAGE,
  stockValueMinor,
  type BranchStockDto,
  type CreateIngredientInput,
  type IngredientDto,
  type IngredientsDto,
  type IngredientStatus,
  type OpeningStockInput,
  type ReorderLevelInput,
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
import { authorize } from '../../middleware/permissions';
import { auditEntry, type AuditActor } from '../audit/service';
import { requireFeature, requireUsable } from '../subscriptions/service';
import { activeBranch } from '../tables/service';
import * as repo from './repo';

/**
 * Ingredients and stock per outlet (Task 5.1, D-222).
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

function toLine(ingredient: Ingredient, level: StockLevel | null | undefined): StockLineDto {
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
    valueMinor: stockValueMinor(quantity, ingredient.costPer1000Minor),
    started: level !== undefined && level !== null,
    updatedAt: level?.updatedAt ?? null,
  };
}

function userId(actor: AuditActor): string {
  if (!actor.userId) throw errors.forbidden();
  return actor.userId;
}

/** Plan check, then the permission across the whole restaurant. */
async function restaurantWide(tdb: TenantDb, ctx: TenantContext, now: number) {
  await requireFeature(tdb, now, 'inventory');
  authorize(ctx, 'inventory.manage');
  if (!ctx.membership.allBranches) {
    throw errors.forbidden('Ingredients are shared by every outlet: ask the owner or a manager');
  }
  await requireUsable(tdb, now);
}

async function ingredientOf(tdb: TenantDb, id: string) {
  const row = isUuid(id) ? await repo.findIngredient(tdb, id) : undefined;
  if (!row) throw errors.notFound('Ingredient');
  return row;
}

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
        ? [batchAssertion(tdb.db, 'ingredient_unit_free', repo.noMovementsAnywhere(tdb, id))]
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
      throw errors.conflict('Stock has been recorded in this unit, so it cannot change');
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

async function stockBranch(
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
  const lines = rows.map((r) => toLine(r.ingredient, r.level));
  return {
    branchId,
    lines,
    totalValueMinor: lines.reduce((sum, l) => sum + Math.max(l.valueMinor, 0), 0),
    lowCount: lines.filter((l) => l.low).length,
  };
}

async function lineOf(tdb: TenantDb, branchId: string, ingredient: Ingredient) {
  return toLine(ingredient, await repo.findLevel(tdb, branchId, ingredient.id));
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
    return toLine(ingredient, level);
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
