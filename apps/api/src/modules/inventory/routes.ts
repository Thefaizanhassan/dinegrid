import {
  createIngredientSchema,
  foodCostQuerySchema,
  openingStockSchema,
  recipeSchema,
  reorderLevelSchema,
  stockChangeSchema,
  stockCountSchema,
  updateIngredientSchema,
} from '@dinegrid/shared';
import { Hono } from 'hono';
import { z } from 'zod';
import type { AppEnv } from '../../env';
import { created, ok } from '../../lib/response';
import { parseWith, readJson } from '../../lib/validation';
import { requireTenant, tenantContext, tenantDb } from '../../middleware/tenant';
import { auditActor } from '../audit/service';
import * as service from './service';

const listQuery = z.strictObject({
  status: z.enum(['active', 'archived', 'all']).default('active'),
});
const pageQuery = z.strictObject({ cursor: z.string().max(64).optional() });

/** Ingredients and stock per outlet (5.1, 5.3, 5.4), recipes (5.2) and food cost (5.6), mounted at `/api/v1/tenant`. */
export const inventoryRoutes = new Hono<AppEnv>()
  .use('/ingredients', tenantContext())
  .use('/ingredients/*', tenantContext())
  .use('/branches/:branchId/stock', tenantContext())
  .use('/branches/:branchId/stock/*', tenantContext())
  .use('/branches/:branchId/food-cost', tenantContext())
  .use('/recipes', tenantContext())
  .use('/recipes/*', tenantContext())

  .get('/recipes', async (c) => {
    const result = await service.listRecipes(tenantDb(c), requireTenant(c), c.var.clock.now());
    c.header('Cache-Control', 'no-store');
    return ok(c, result);
  })

  .put('/recipes/variants/:id', async (c) => {
    const input = await readJson(c, recipeSchema);
    const target = await service.setRecipe(
      tenantDb(c),
      requireTenant(c),
      { kind: 'variant', id: c.req.param('id') },
      input,
      c.var.clock.now(),
      auditActor(c),
    );
    return ok(c, { target });
  })

  .put('/recipes/addon-options/:id', async (c) => {
    const input = await readJson(c, recipeSchema);
    const target = await service.setRecipe(
      tenantDb(c),
      requireTenant(c),
      { kind: 'addon_option', id: c.req.param('id') },
      input,
      c.var.clock.now(),
      auditActor(c),
    );
    return ok(c, { target });
  })

  .get('/ingredients', async (c) => {
    const { status } = parseWith(listQuery, c.req.query());
    const result = await service.listIngredients(
      tenantDb(c),
      requireTenant(c),
      status,
      c.var.clock.now(),
    );
    c.header('Cache-Control', 'no-store');
    return ok(c, result);
  })

  .post('/ingredients', async (c) => {
    const input = await readJson(c, createIngredientSchema);
    const ingredient = await service.createIngredient(
      tenantDb(c),
      requireTenant(c),
      input,
      c.var.clock.now(),
      auditActor(c),
    );
    return created(c, { ingredient });
  })

  .patch('/ingredients/:id', async (c) => {
    const input = await readJson(c, updateIngredientSchema);
    const ingredient = await service.updateIngredient(
      tenantDb(c),
      requireTenant(c),
      c.req.param('id'),
      input,
      c.var.clock.now(),
      auditActor(c),
    );
    return ok(c, { ingredient });
  })

  .post('/ingredients/:id/archive', async (c) => {
    const ingredient = await service.setIngredientStatus(
      tenantDb(c),
      requireTenant(c),
      c.req.param('id'),
      'archived',
      c.var.clock.now(),
      auditActor(c),
    );
    return ok(c, { ingredient });
  })

  .post('/ingredients/:id/restore', async (c) => {
    const ingredient = await service.setIngredientStatus(
      tenantDb(c),
      requireTenant(c),
      c.req.param('id'),
      'active',
      c.var.clock.now(),
      auditActor(c),
    );
    return ok(c, { ingredient });
  })

  .get('/branches/:branchId/stock', async (c) => {
    const stock = await service.branchStock(
      tenantDb(c),
      requireTenant(c),
      c.req.param('branchId'),
      c.var.clock.now(),
    );
    c.header('Cache-Control', 'no-store');
    return ok(c, { stock });
  })

  .post('/branches/:branchId/stock/counts', async (c) => {
    const input = await readJson(c, stockCountSchema);
    const stock = await service.countStock(
      tenantDb(c),
      requireTenant(c),
      c.req.param('branchId'),
      input,
      c.var.clock.now(),
      auditActor(c),
    );
    return ok(c, { stock });
  })

  .post('/branches/:branchId/stock/:ingredientId/changes', async (c) => {
    const input = await readJson(c, stockChangeSchema);
    const line = await service.changeStock(
      tenantDb(c),
      requireTenant(c),
      c.req.param('branchId'),
      c.req.param('ingredientId'),
      input,
      c.var.clock.now(),
      auditActor(c),
    );
    return ok(c, { line });
  })

  .get('/branches/:branchId/food-cost', async (c) => {
    const report = await service.foodCost(
      tenantDb(c),
      requireTenant(c),
      c.req.param('branchId'),
      parseWith(foodCostQuerySchema, c.req.query()),
      c.var.clock.now(),
    );
    c.header('Cache-Control', 'no-store');
    return ok(c, report);
  })

  .post('/branches/:branchId/stock/:ingredientId/opening', async (c) => {
    const input = await readJson(c, openingStockSchema);
    const line = await service.setOpeningStock(
      tenantDb(c),
      requireTenant(c),
      c.req.param('branchId'),
      c.req.param('ingredientId'),
      input,
      c.var.clock.now(),
      auditActor(c),
    );
    return created(c, { line });
  })

  .put('/branches/:branchId/stock/:ingredientId/reorder-level', async (c) => {
    const input = await readJson(c, reorderLevelSchema);
    const line = await service.setReorderLevel(
      tenantDb(c),
      requireTenant(c),
      c.req.param('branchId'),
      c.req.param('ingredientId'),
      input,
      c.var.clock.now(),
      auditActor(c),
    );
    return ok(c, { line });
  })

  .get('/branches/:branchId/stock/:ingredientId/movements', async (c) => {
    const { cursor } = parseWith(pageQuery, c.req.query());
    const result = await service.stockMovements(
      tenantDb(c),
      requireTenant(c),
      c.req.param('branchId'),
      c.req.param('ingredientId'),
      cursor,
      c.var.clock.now(),
    );
    c.header('Cache-Control', 'no-store');
    return ok(c, result);
  });
