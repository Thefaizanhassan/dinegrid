import { env } from 'cloudflare:workers';
import type { IngredientDto, RecipesDto, RecipeTargetDto } from '@dinegrid/shared';
import { and, eq } from 'drizzle-orm';
import { describe, expect, it } from 'vitest';
import { createDb } from '../../db/client';
import { auditLogs, recipeLines } from '../../db/schema';
import type { TestClient } from '../../../test/helpers/http';
import { M, setup, staff, T } from '../../../test/helpers/orders';
import { setSubscription } from '../../../test/helpers/tenants';
 
/** Task 5.2 (D-223): recipes per price option and add-on option, portion cost, food cost. */
 
const db = createDb(env.DB);
const I = `${T}/ingredients`;
const R = `${T}/recipes`;
const variant = (id: string) => `${R}/variants/${id}`;
const option = (id: string) => `${R}/addon-options/${id}`;
 
async function ingredient(client: TestClient, body: Record<string, unknown>) {
  const res = await client.post(I, body);
  expect(res.status, JSON.stringify(res.body)).toBe(201);
  return res.body?.data.ingredient as IngredientDto;
}
 
async function recipes(client: TestClient) {
  const res = await client.get(R);
  expect(res.status, JSON.stringify(res.body)).toBe(200);
  return res.body?.data as RecipesDto;
}
 
async function kitchen() {
  const s = await setup();
  const paneer = await ingredient(s.owner, { name: 'Paneer', unit: 'g', costPer1000Minor: 40_000 });
  const oil = await ingredient(s.owner, { name: 'Oil', unit: 'ml', costPer1000Minor: 15_000 });
  const cheese = await ingredient(s.owner, { name: 'Cheese', unit: 'g', costPer1000Minor: 60_000 });
  const eggs = await ingredient(s.owner, { name: 'Eggs', unit: 'pc', costPer1000Minor: 700_000 });
  return { ...s, paneer, oil, cheese, eggs };
}
 
describe('recipes', () => {
  it('cost a portion from ingredient costs, are replaced whole, cleared, and audited', async () => {
    const { owner, tenant, menu, paneer, oil, cheese } = await kitchen();
 
    // Before any recipe: every price option is listed, none has a cost.
    const empty = await recipes(owner);
    expect(empty.items.map((i) => i.name)).toEqual(['Paneer Tikka', 'Lassi']);
    expect(empty.withoutRecipe).toBe(3);
    expect(empty.items[0]?.variants.map((v) => [v.name, v.foodCostBps])).toEqual([
      ['Half', null],
      ['Full', null],
    ]);
    expect(empty.addonGroups.map((g) => [g.name, g.options.map((o) => o.name)])).toEqual([
      ['Extras', ['Cheese', 'Butter']],
      ['Spice level', ['Mild', 'Hot']],
    ]);
 
    // Half: 150 g paneer (₹60) + 15 ml oil (₹2.25) = ₹62.25 of ₹180 → 34.6%.
    const half = await owner.put(variant(menu.half), {
      lines: [
        { ingredientId: paneer.id, quantity: 150 },
        { ingredientId: oil.id, quantity: 15 },
      ],
    });
    expect(half.status, JSON.stringify(half.body)).toBe(200);
    const target = half.body?.data.target as RecipeTargetDto;
    expect(target).toMatchObject({ id: menu.half, priceMinor: 18_000, foodCostBps: 3_458 });
    expect(target.recipe.costMinor).toBe(6_225);
    expect(target.recipe.lines.map((l) => [l.ingredient.name, l.quantity, l.costMinor])).toEqual([
      ['Paneer', 150, 6_000],
      ['Oil', 15, 225],
    ]);
 
    // Add-on option: extra cheese 30 g (₹18) of ₹30 → 60%.
    const extra = await owner.put(option(menu.cheese), {
      lines: [{ ingredientId: cheese.id, quantity: 30 }],
    });
    expect(extra.body?.data.target).toMatchObject({ foodCostBps: 6_000 });
 
    // A free option has no percentage, but has a cost.
    const mild = await owner.put(option(menu.mild), {
      lines: [{ ingredientId: oil.id, quantity: 5 }],
    });
    expect(mild.body?.data.target).toMatchObject({ priceMinor: 0, foodCostBps: null });
    expect(mild.body?.data.target.recipe.costMinor).toBe(75);
 
    const listed = await recipes(owner);
    expect(listed.withoutRecipe).toBe(2);
    expect(listed.items[0]?.variants[0]?.recipe.costMinor).toBe(6_225);
 
    // Saving again replaces the recipe; the cost follows the ingredient's cost.
    await owner.patch(`${I}/${paneer.id}`, { costPer1000Minor: 50_000 });
    const replaced = await owner.put(variant(menu.half), {
      lines: [{ ingredientId: paneer.id, quantity: 200 }],
    });
    expect(replaced.body?.data.target.recipe.costMinor).toBe(10_000);
    expect(replaced.body?.data.target.recipe.lines).toHaveLength(1);
 
    // An empty list removes it.
    const cleared = await owner.put(variant(menu.half), { lines: [] });
    expect(cleared.body?.data.target).toMatchObject({ foodCostBps: null });
    expect(cleared.body?.data.target.recipe).toMatchObject({ lines: [], costMinor: 0 });
    const rows = await db
      .select()
      .from(recipeLines)
      .where(and(eq(recipeLines.tenantId, tenant.id), eq(recipeLines.variantId, menu.half)))
      .all();
    expect(rows).toEqual([]);
 
    const audit = await db
      .select()
      .from(auditLogs)
      .where(and(eq(auditLogs.tenantId, tenant.id), eq(auditLogs.action, 'inventory.recipe_set')))
      .all();
    expect(audit).toHaveLength(5);
    const first = audit.find((a) => a.entityId === menu.tikka);
    expect(first?.entityType).toBe('menu_item');
    expect(first?.data).toMatchObject({
      variantId: menu.half,
      name: 'Paneer Tikka · Half',
      before: [],
      after: [
        { ingredientId: paneer.id, quantity: 150 },
        { ingredientId: oil.id, quantity: 15 },
      ],
      costMinor: 6_225,
    });
  });
 
  it('refuse bad lines, unknown dishes and ingredients not in use', async () => {
    const { owner, menu, paneer, eggs } = await kitchen();
    const bad = [
      { lines: [{ ingredientId: paneer.id, quantity: 0 }] },
      { lines: [{ ingredientId: paneer.id, quantity: 1.5 }] },
      { lines: [{ ingredientId: paneer.id, quantity: 100_001 }] },
      {
        lines: [
          { ingredientId: paneer.id, quantity: 10 },
          { ingredientId: paneer.id, quantity: 20 },
        ],
      },
      { lines: [{ ingredientId: 'nope', quantity: 10 }] },
      { lines: [{ ingredientId: crypto.randomUUID(), quantity: 10 }] },
      { lines: [], tenantId: 'x' },
      {},
    ];
    for (const body of bad) {
      expect((await owner.put(variant(menu.half), body)).status, JSON.stringify(body)).toBe(422);
    }
 
    // An archived ingredient cannot go into a recipe.
    await owner.post(`${I}/${eggs.id}/archive`);
    const archived = await owner.put(variant(menu.half), {
      lines: [{ ingredientId: eggs.id, quantity: 2 }],
    });
    expect(archived.status).toBe(422);
    expect(archived.body?.error.details.fields[0].path).toBe('lines.0.ingredientId');
 
    // Unknown, malformed or archived menu entries answer 404.
    const lines = { lines: [{ ingredientId: paneer.id, quantity: 10 }] };
    expect((await owner.put(variant(crypto.randomUUID()), lines)).status).toBe(404);
    expect((await owner.put(variant('x'), lines)).status).toBe(404);
    expect((await owner.put(option(menu.half), lines)).status).toBe(404);
    expect((await owner.post(`${M}/items/${menu.lassi}/archive`)).status).toBe(200);
    expect((await owner.put(variant(menu.lassiRegular), lines)).status).toBe(404);
    expect((await recipes(owner)).items.map((i) => i.name)).toEqual(['Paneer Tikka']);
  });
 
  it('fix the unit of the ingredients they use, and show archived ones', async () => {
    const { owner, menu, paneer } = await kitchen();
    await owner.put(variant(menu.full), { lines: [{ ingredientId: paneer.id, quantity: 300 }] });
    const unit = await owner.patch(`${I}/${paneer.id}`, { unit: 'ml' });
    expect(unit.status).toBe(409);
    expect(unit.body?.error.message).toMatch(/Recipes use this ingredient/);
 
    // Archiving keeps the line, marked, so the recipe still costs what it did.
    await owner.post(`${I}/${paneer.id}/archive`);
    const full = (await recipes(owner)).items[0]?.variants[1];
    expect(full?.recipe.lines[0]?.ingredient.status).toBe('archived');
    expect(full?.recipe.costMinor).toBe(12_000);
 
    // Once out of every recipe, the unit may change again.
    await owner.put(variant(menu.full), { lines: [] });
    await owner.post(`${I}/${paneer.id}/restore`);
    expect((await owner.patch(`${I}/${paneer.id}`, { unit: 'ml' })).status).toBe(200);
  });
});
 
describe('who may use recipes', () => {
  it('follows the plan, the roles and the restaurant', async () => {
    const { owner, tenant, branchId, menu, paneer } = await kitchen();
    const lines = { lines: [{ ingredientId: paneer.id, quantity: 100 }] };
 
    // Kitchen manager of one outlet and accountant: read, not change (recipes are shared).
    const km = await staff(tenant.id, 'kitchen_manager', [branchId]);
    expect((await km.client.get(R)).status).toBe(200);
    expect((await km.client.put(variant(menu.half), lines)).status).toBe(403);
    const acc = await staff(tenant.id, 'accountant');
    expect((await acc.client.get(R)).status).toBe(200);
    expect((await acc.client.put(variant(menu.half), lines)).status).toBe(403);
    for (const role of ['waiter', 'counter', 'kitchen_staff'] as const) {
      expect((await (await staff(tenant.id, role)).client.get(R)).status).toBe(403);
    }
    const rm = await staff(tenant.id, 'restaurant_manager');
    expect((await rm.client.put(variant(menu.half), lines)).status).toBe(200);
 
    // Another restaurant cannot read or set these recipes, nor use these ingredients.
    const other = await kitchen();
    expect((await other.owner.put(variant(menu.full), lines)).status).toBe(404);
    expect((await other.owner.put(option(menu.cheese), lines)).status).toBe(404);
    const foreign = await other.owner.put(variant(other.menu.full), lines);
    expect(foreign.status).toBe(422);
    expect((await recipes(other.owner)).withoutRecipe).toBe(3);
    expect((await recipes(owner)).withoutRecipe).toBe(2);
 
    // Starter plan: closed, reads included.
    await setSubscription(tenant.id, { plan: 'starter' });
    for (const res of [await owner.get(R), await owner.put(variant(menu.full), lines)]) {
      expect(res.status).toBe(403);
      expect(res.body?.error.code).toBe('FEATURE_NOT_IN_PLAN');
    }
  });
});