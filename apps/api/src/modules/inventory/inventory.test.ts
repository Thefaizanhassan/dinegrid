import { env } from 'cloudflare:workers';
import type { BranchStockDto, IngredientDto, StockLineDto } from '@dinegrid/shared';
import { and, eq } from 'drizzle-orm';
import { describe, expect, it } from 'vitest';
import { createDb } from '../../db/client';
import { auditLogs, stockLevels } from '../../db/schema';
import { TenantDb } from '../../db/tenant';
import type { TestClient } from '../../../test/helpers/http';
import { outlet, staff, T } from '../../../test/helpers/orders';
import { setSubscription, tenantWithMember } from '../../../test/helpers/tenants';
import * as repo from './repo';

/** Task 5.1 (D-222): ingredients, stock per outlet, opening stock, reorder levels, ledger. */

const db = createDb(env.DB);
const I = `${T}/ingredients`;
const stock = (branchId: string) => `${T}/branches/${branchId}/stock`;

async function ingredient(client: TestClient, body: Record<string, unknown>) {
  const res = await client.post(I, body);
  expect(res.status, JSON.stringify(res.body)).toBe(201);
  return res.body?.data.ingredient as IngredientDto;
}

async function restaurant() {
  const owner = await tenantWithMember();
  const a = await outlet(owner.client);
  const b = await outlet(owner.client);
  return { ...owner, a: a.branchId, b: b.branchId };
}

describe('ingredients', () => {
  it('are created, listed, renamed, re-costed, archived and restored, all audited', async () => {
    const { client, tenant } = await restaurant();
    const paneer = await ingredient(client, {
      name: 'Paneer',
      unit: 'g',
      category: 'Dairy',
      costPer1000Minor: 42_000,
    });
    expect(paneer).toMatchObject({
      name: 'Paneer',
      unit: 'g',
      category: 'Dairy',
      costPer1000Minor: 42_000,
      status: 'active',
      hasMovements: false,
    });
    await ingredient(client, { name: 'Eggs', unit: 'pc' });

    // Names are unique whatever their case; bad input is refused.
    expect((await client.post(I, { name: 'paneer', unit: 'g' })).status).toBe(422);
    expect((await client.post(I, { name: '', unit: 'g' })).status).toBe(422);
    expect((await client.post(I, { name: 'Salt', unit: 'kg' })).status).toBe(422);
    expect((await client.post(I, { name: 'Salt', unit: 'g', costPer1000Minor: -1 })).status).toBe(
      422,
    );
    expect((await client.post(I, { name: 'Salt', unit: 'g', tenantId: 'x' })).status).toBe(422);

    const list = await client.get(I);
    expect(list.body?.data.ingredients.map((i: IngredientDto) => i.name)).toEqual([
      'Eggs',
      'Paneer',
    ]);

    const renamed = await client.patch(`${I}/${paneer.id}`, {
      name: 'Malai paneer',
      costPer1000Minor: 45_000,
      category: '',
    });
    expect(renamed.status).toBe(200);
    expect(renamed.body?.data.ingredient).toMatchObject({
      name: 'Malai paneer',
      costPer1000Minor: 45_000,
      category: null,
    });

    expect((await client.post(`${I}/${paneer.id}/archive`)).body?.data.ingredient.status).toBe(
      'archived',
    );
    expect((await client.get(I)).body?.data.ingredients).toHaveLength(1);
    expect((await client.get(`${I}?status=all`)).body?.data.ingredients).toHaveLength(2);
    // An archived ingredient is read-only until restored; its name is free meanwhile.
    expect((await client.patch(`${I}/${paneer.id}`, { name: 'X' })).status).toBe(409);
    const again = await ingredient(client, { name: 'Malai paneer', unit: 'g' });
    expect((await client.post(`${I}/${paneer.id}/restore`)).status).toBe(409);
    await client.post(`${I}/${again.id}/archive`);
    expect((await client.post(`${I}/${paneer.id}/restore`)).body?.data.ingredient.status).toBe(
      'active',
    );

    const actions = await db
      .select({ action: auditLogs.action })
      .from(auditLogs)
      .where(and(eq(auditLogs.tenantId, tenant.id), eq(auditLogs.entityId, paneer.id)))
      .all();
    expect(actions.map((a) => a.action).sort()).toEqual([
      'inventory.ingredient_archived',
      'inventory.ingredient_created',
      'inventory.ingredient_restored',
      'inventory.ingredient_updated',
    ]);
  });

  it('keep their unit once stock is recorded', async () => {
    const { client, a } = await restaurant();
    const rice = await ingredient(client, { name: 'Rice', unit: 'g' });
    expect((await client.patch(`${I}/${rice.id}`, { unit: 'ml' })).body?.data.ingredient.unit).toBe(
      'ml',
    );
    const opened = await client.post(`${stock(a)}/${rice.id}/opening`, { quantity: 5_000 });
    expect(opened.status, JSON.stringify(opened.body)).toBe(201);
    const res = await client.patch(`${I}/${rice.id}`, { unit: 'g' });
    expect(res.status).toBe(409);
    expect((await client.get(I)).body?.data.ingredients[0]).toMatchObject({
      unit: 'ml',
      hasMovements: true,
    });
  });
});

describe('stock per outlet', () => {
  it('starts at zero, takes opening stock once, and the balance equals the ledger', async () => {
    const { client, tenant, a, b } = await restaurant();
    const paneer = await ingredient(client, {
      name: 'Paneer',
      unit: 'g',
      costPer1000Minor: 40_000,
    });
    const milk = await ingredient(client, { name: 'Milk', unit: 'ml', costPer1000Minor: 6_000 });

    const empty = (await client.get(stock(a))).body?.data.stock as BranchStockDto;
    expect(empty.lines.map((l) => [l.ingredient.name, l.quantity, l.started])).toEqual([
      ['Milk', 0, false],
      ['Paneer', 0, false],
    ]);

    const opened = await client.post(`${stock(a)}/${paneer.id}/opening`, {
      quantity: 2_500,
      reorderLevel: 3_000,
    });
    expect(opened.status).toBe(201);
    expect(opened.body?.data.line).toMatchObject({
      quantity: 2_500,
      reorderLevel: 3_000,
      low: true,
      valueMinor: 100_000,
      started: true,
    } satisfies Partial<StockLineDto>);

    // Only once per outlet and ingredient; another outlet is separate.
    expect((await client.post(`${stock(a)}/${paneer.id}/opening`, { quantity: 1 })).status).toBe(
      409,
    );
    expect((await client.post(`${stock(b)}/${paneer.id}/opening`, { quantity: 700 })).status).toBe(
      201,
    );
    expect((await client.post(`${stock(a)}/${milk.id}/opening`, { quantity: -1 })).status).toBe(
      422,
    );
    expect((await client.post(`${stock(a)}/${milk.id}/opening`, { quantity: 1.5 })).status).toBe(
      422,
    );
    // Zero is a valid opening count.
    expect((await client.post(`${stock(a)}/${milk.id}/opening`, { quantity: 0 })).status).toBe(201);

    const view = (await client.get(stock(a))).body?.data.stock as BranchStockDto;
    expect(view.lowCount).toBe(1);
    expect(view.totalValueMinor).toBe(100_000);

    const tdb = new TenantDb(db, tenant.id);
    for (const [branch, id] of [
      [a, paneer.id],
      [b, paneer.id],
      [a, milk.id],
    ] as const) {
      const level = await repo.findLevel(tdb, branch, id);
      expect(level?.quantity).toBe(await repo.ledgerSum(tdb, branch, id));
    }

    const ledger = await client.get(`${stock(a)}/${paneer.id}/movements`);
    expect(ledger.status).toBe(200);
    expect(ledger.body?.data.movements).toEqual([
      expect.objectContaining({ kind: 'opening', quantity: 2_500, balanceAfter: 2_500 }),
    ]);
    expect(ledger.body?.data.movements[0].by).toBeTruthy();
    expect(ledger.body?.data.nextCursor).toBeNull();
    expect((await client.get(`${stock(a)}/${paneer.id}/movements?cursor=bad`)).status).toBe(400);
  });

  it('sets and clears reorder levels before and after stock starts', async () => {
    const { client, a } = await restaurant();
    const salt = await ingredient(client, { name: 'Salt', unit: 'g' });
    const set = await client.put(`${stock(a)}/${salt.id}/reorder-level`, { reorderLevel: 500 });
    expect(set.body?.data.line).toMatchObject({ reorderLevel: 500, low: true, quantity: 0 });
    // Setting a level is not a movement: opening stock can still be entered.
    const open = await client.post(`${stock(a)}/${salt.id}/opening`, { quantity: 800 });
    expect(open.body?.data.line).toMatchObject({ quantity: 800, reorderLevel: 500, low: false });
    const cleared = await client.put(`${stock(a)}/${salt.id}/reorder-level`, {
      reorderLevel: null,
    });
    expect(cleared.body?.data.line).toMatchObject({ reorderLevel: null, low: false });
    expect(
      (await client.put(`${stock(a)}/${salt.id}/reorder-level`, { reorderLevel: -5 })).status,
    ).toBe(422);
  });
});

describe('who may use inventory', () => {
  it('is closed on the server when the plan lacks it, reads included', async () => {
    const { client, tenant, a } = await restaurant();
    const rice = await ingredient(client, { name: 'Rice', unit: 'g' });
    await setSubscription(tenant.id, { plan: 'starter' });
    for (const res of [
      await client.get(I),
      await client.post(I, { name: 'Dal', unit: 'g' }),
      await client.get(stock(a)),
      await client.post(`${stock(a)}/${rice.id}/opening`, { quantity: 1 }),
      await client.get(`${stock(a)}/${rice.id}/movements`),
    ]) {
      expect(res.status).toBe(403);
      expect(res.body?.error.code).toBe('FEATURE_NOT_IN_PLAN');
    }
  });

  it('follows the roles and outlets of each member', async () => {
    const { client, tenant, a, b } = await restaurant();
    const rice = await ingredient(client, { name: 'Rice', unit: 'g' });

    // Kitchen manager of outlet A: stock of A, not B, and not the shared ingredient list.
    const km = await staff(tenant.id, 'kitchen_manager', [a]);
    expect((await km.client.get(stock(a))).status).toBe(200);
    expect((await km.client.post(`${stock(a)}/${rice.id}/opening`, { quantity: 9 })).status).toBe(
      201,
    );
    expect((await km.client.get(stock(b))).status).toBe(404);
    expect((await km.client.post(`${stock(b)}/${rice.id}/opening`, { quantity: 9 })).status).toBe(
      404,
    );
    expect((await km.client.post(I, { name: 'Dal', unit: 'g' })).status).toBe(403);
    expect((await km.client.get(I)).status).toBe(200);

    // Accountant: sees, changes nothing.
    const acc = await staff(tenant.id, 'accountant');
    expect((await acc.client.get(stock(b))).status).toBe(200);
    expect(
      (await acc.client.put(`${stock(b)}/${rice.id}/reorder-level`, { reorderLevel: 1 })).status,
    ).toBe(403);
    expect((await acc.client.patch(`${I}/${rice.id}`, { name: 'Dal' })).status).toBe(403);

    // Waiter, counter and kitchen staff: nothing.
    for (const role of ['waiter', 'counter', 'kitchen_staff'] as const) {
      const m = await staff(tenant.id, role);
      expect((await m.client.get(stock(a))).status).toBe(403);
      expect((await m.client.get(I)).status).toBe(403);
    }

    // A restaurant-wide restaurant manager may change ingredients.
    const rm = await staff(tenant.id, 'restaurant_manager');
    expect((await rm.client.post(I, { name: 'Dal', unit: 'g' })).status).toBe(201);
  });

  it('never reaches another restaurant’s ingredients or stock', async () => {
    const mine = await restaurant();
    const rice = await ingredient(mine.client, { name: 'Rice', unit: 'g' });
    await mine.client.post(`${stock(mine.a)}/${rice.id}/opening`, { quantity: 1_000 });

    const other = await restaurant();
    expect((await other.client.get(stock(mine.a))).status).toBe(404);
    expect((await other.client.patch(`${I}/${rice.id}`, { name: 'Mine now' })).status).toBe(404);
    expect((await other.client.post(`${I}/${rice.id}/archive`)).status).toBe(404);
    expect(
      (await other.client.post(`${stock(other.a)}/${rice.id}/opening`, { quantity: 5 })).status,
    ).toBe(404);
    expect((await other.client.get(`${stock(other.a)}/${rice.id}/movements`)).status).toBe(404);
    expect((await other.client.get(I)).body?.data.ingredients).toEqual([]);

    const level = await db
      .select()
      .from(stockLevels)
      .where(eq(stockLevels.ingredientId, rice.id))
      .all();
    expect(level).toEqual([expect.objectContaining({ branchId: mine.a, quantity: 1_000 })]);
    expect((await mine.client.get(I)).body?.data.ingredients[0].name).toBe('Rice');
  });
});
