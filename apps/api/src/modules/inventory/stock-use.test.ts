import { env } from 'cloudflare:workers';
import {
  istDayKey,
  weightedAverageCost,
  type BranchStockDto,
  type FoodCostDto,
  type IngredientDto,
  type PurchaseOrderDto,
  type StockMovementsDto,
  type TenantDashboardDto,
} from '@dinegrid/shared';
import { and, eq } from 'drizzle-orm';
import { describe, expect, it } from 'vitest';
import { createDb } from '../../db/client';
import { auditLogs, stockLevels, stockMovements } from '../../db/schema';
import { TenantDb } from '../../db/tenant';
import type { TestClient } from '../../../test/helpers/http';
import { guest, outlet, place, sampleOrder, setup, staff, T } from '../../../test/helpers/orders';
import { setSubscription, tenantWithMember } from '../../../test/helpers/tenants';
import * as repo from './repo';

/** Tasks 5.3 to 5.6 (D-232 to D-235): stock used by orders, counts, purchasing, food cost. */

const db = createDb(env.DB);
const uuid = () => crypto.randomUUID();
const stockOf = (branchId: string) => `${T}/branches/${branchId}/stock`;

async function kitchen() {
  const s = await setup();
  const add = async (name: string, unit: string, costPer1000Minor: number) => {
    const res = await s.owner.post(`${T}/ingredients`, { name, unit, costPer1000Minor });
    expect(res.status, JSON.stringify(res.body)).toBe(201);
    return res.body?.data.ingredient as IngredientDto;
  };
  const paneer = await add('Paneer', 'g', 40_000);
  const cheese = await add('Cheese', 'g', 60_000);
  const recipe = (path: string, lines: { ingredientId: string; quantity: number }[]) =>
    s.owner.put(`${T}/recipes/${path}`, { lines });
  await recipe(`variants/${s.menu.full}`, [
    { ingredientId: paneer.id, quantity: 250 },
    { ingredientId: cheese.id, quantity: 10 },
  ]);
  await recipe(`addon-options/${s.menu.cheese}`, [{ ingredientId: cheese.id, quantity: 30 }]);
  const opening = (id: string, quantity: number) =>
    s.owner.post(`${stockOf(s.branchId)}/${id}/opening`, { quantity });
  expect((await opening(paneer.id, 2_000)).status).toBe(201);
  expect((await opening(cheese.id, 500)).status).toBe(201);
  return { ...s, paneer, cheese, tdb: new TenantDb(db, s.tenant.id) };
}
type Kitchen = Awaited<ReturnType<typeof kitchen>>;

async function balances(client: TestClient, branchId: string) {
  const stock = (await client.get(stockOf(branchId))).body?.data.stock as BranchStockDto;
  return Object.fromEntries(stock.lines.map((l) => [l.ingredient.name, l.quantity]));
}

/** Every balance equals the sum of its ledger, and the last movement's balance. */
async function ledgerHolds(s: Kitchen) {
  for (const level of await db
    .select()
    .from(stockLevels)
    .where(eq(stockLevels.tenantId, s.tenant.id))
    .all()) {
    expect(await repo.ledgerSum(s.tdb, level.branchId, level.ingredientId)).toBe(level.quantity);
    const [last] = await repo.movements(s.tdb, level.branchId, level.ingredientId, 1);
    expect(last?.movement.balanceAfter ?? 0).toBe(level.quantity);
  }
}

const saleRows = (s: Kitchen, kind: 'sale' | 'sale_reversal') =>
  db
    .select()
    .from(stockMovements)
    .where(and(eq(stockMovements.tenantId, s.tenant.id), eq(stockMovements.kind, kind)))
    .all();

async function placed(s: Kitchen, token = s.tokens[0]) {
  const phone = await guest(token);
  const res = await place(phone, sampleOrder(s.menu));
  expect(res.status, JSON.stringify(res.body)).toBe(201);
  return res.body?.data.order.id as string;
}

const platformOrder = (s: Kitchen, externalOrderId = 'ZM-1') => ({
  branchId: s.branchId,
  source: 'zomato',
  externalOrderId,
  fulfilment: 'delivery',
  lines: [
    {
      itemId: s.menu.tikka,
      variantId: s.menu.full,
      name: 'Tikka',
      quantity: 2,
      unitPriceMinor: 100,
    },
    { name: 'Not on the menu', foodType: 'veg', quantity: 1, unitPriceMinor: 100 },
  ],
  taxMinor: 0,
  totalMinor: 300,
});

describe('stock used by orders (5.3)', () => {
  it('takes a confirmed order’s recipes and add-ons out once, not while it waits', async () => {
    const s = await kitchen();
    const id = await placed(s);
    expect(await balances(s.owner, s.branchId)).toEqual({ Paneer: 2_000, Cheese: 500 });

    // Five people confirm at the same moment: one wins, stock moves once.
    const answers = await Promise.all(
      Array.from({ length: 5 }, () => s.owner.post(`${T}/orders/${id}/confirm`, {})),
    );
    expect(answers.filter((a) => a.status === 200)).toHaveLength(1);
    expect(answers.filter((a) => a.status === 409)).toHaveLength(4);
    // 2 × 250 g paneer; cheese 2 × (10 g in the dish + 30 g extra).
    expect(await balances(s.owner, s.branchId)).toEqual({ Paneer: 1_500, Cheese: 420 });
    const rows = await saleRows(s, 'sale');
    expect(rows.map((r) => r.quantity).sort((a, b) => a - b)).toEqual([-500, -80]);
    expect(rows.every((r) => r.createdByUserId === s.user.id)).toBe(true);
    await ledgerHolds(s);

    const history = (await s.owner.get(`${stockOf(s.branchId)}/${s.paneer.id}/movements`)).body
      ?.data as StockMovementsDto;
    expect(history.movements[0]).toMatchObject({
      kind: 'sale',
      quantity: -500,
      balanceAfter: 1_500,
      reason: 'Order #1',
    });
  });

  it('covers automatic confirmation, staff orders and repeated requests', async () => {
    const s = await kitchen();
    const set = await s.owner.put(`${T}/branches/${s.branchId}/settings`, {
      orderConfirmation: 'auto',
    });
    expect(set.status, JSON.stringify(set.body)).toBe(200);
    const phone = await guest(s.tokens[0]);
    const key = uuid();
    const [a, b] = await Promise.all([
      place(phone, sampleOrder(s.menu), key),
      place(phone, sampleOrder(s.menu), key),
    ]);
    expect([a.status, b.status]).toEqual([201, 201]);
    expect(a.body?.data.order.id).toBe(b.body?.data.order.id);
    expect(await balances(s.owner, s.branchId)).toEqual({ Paneer: 1_500, Cheese: 420 });

    const tables = (await s.owner.get(`${T}/branches/${s.branchId}/tables`)).body?.data.tables;
    const taken = await s.owner.request(
      'POST',
      `${T}/tables/${tables[1].id}/orders`,
      sampleOrder(s.menu),
      { 'idempotency-key': uuid() },
    );
    expect(taken.status, JSON.stringify(taken.body)).toBe(201);
    expect(await balances(s.owner, s.branchId)).toEqual({ Paneer: 1_000, Cheese: 340 });
    await ledgerHolds(s);
  });

  it('goes below zero rather than refusing a sale, and says so', async () => {
    const s = await kitchen();
    await s.owner.post(`${stockOf(s.branchId)}/counts`, {
      requestId: uuid(),
      lines: [{ ingredientId: s.paneer.id, quantity: 100 }],
    });
    const id = await placed(s);
    expect((await s.owner.post(`${T}/orders/${id}/confirm`, {})).status).toBe(200);
    const stock = (await s.owner.get(stockOf(s.branchId))).body?.data.stock as BranchStockDto;
    expect(stock.lowCount).toBe(1);
    expect(stock.lines.find((l) => l.ingredient.name === 'Paneer')).toMatchObject({
      quantity: -400,
      flag: 'below_zero',
    });
    await ledgerHolds(s);
  });

  it('never fails an order at the edge of the ledger’s bounds', async () => {
    const s = await kitchen();
    await db
      .update(stockLevels)
      .set({ quantity: -999_999_900 })
      .where(eq(stockLevels.ingredientId, s.paneer.id));
    const id = await placed(s);
    expect((await s.owner.post(`${T}/orders/${id}/confirm`, {})).status).toBe(200);
    expect(await balances(s.owner, s.branchId)).toEqual({ Paneer: -999_999_900, Cheese: 420 });
  });

  it('puts back what a cancelled platform order took, once, whatever the recipe is now', async () => {
    const s = await kitchen();
    const capture = () =>
      s.owner.request('POST', `${T}/orders/platform`, platformOrder(s), {
        'idempotency-key': uuid(),
      });
    const res = await capture();
    expect(res.status, JSON.stringify(res.body)).toBe(201);
    const id = res.body?.data.order.id as string;
    // Typed in twice: the first order again, no more stock.
    await capture();
    expect(await balances(s.owner, s.branchId)).toEqual({ Paneer: 1_500, Cheese: 480 });

    await s.owner.put(`${T}/recipes/variants/${s.menu.full}`, { lines: [] });
    await setSubscription(s.tenant.id, { plan: 'starter' });
    const cancelled = await Promise.all(
      [1, 2, 3].map(() => s.owner.post(`${T}/orders/${id}/cancel`, { reason: 'Rider lost' })),
    );
    expect(cancelled.filter((c) => c.status === 200)).toHaveLength(1);
    await setSubscription(s.tenant.id, { plan: 'enterprise' });
    expect(await balances(s.owner, s.branchId)).toEqual({ Paneer: 2_000, Cheese: 500 });
    expect(await saleRows(s, 'sale_reversal')).toHaveLength(2);
    await ledgerHolds(s);
  });

  it('takes nothing for a rejected order or a plan without inventory', async () => {
    const s = await kitchen();
    const rejected = await placed(s);
    expect(
      (await s.owner.post(`${T}/orders/${rejected}/reject`, { reason: 'Closing' })).status,
    ).toBe(200);
    await setSubscription(s.tenant.id, { plan: 'starter' });
    const id = await placed(s, s.tokens[1]);
    expect((await s.owner.post(`${T}/orders/${id}/confirm`, {})).status).toBe(200);
    expect(await saleRows(s, 'sale')).toHaveLength(0);
  });
});

describe('counts, wastage and adjustments (5.4)', () => {
  it('records a count’s difference as its own movement, once per request, audited', async () => {
    const s = await kitchen();
    const body = {
      requestId: uuid(),
      reason: 'Night count',
      lines: [
        { ingredientId: s.paneer.id, quantity: 1_900 },
        { ingredientId: s.cheese.id, quantity: 500 },
      ],
    };
    const both = await Promise.all(
      [1, 2].map(() => s.owner.post(`${stockOf(s.branchId)}/counts`, body)),
    );
    expect(both.map((r) => r.status)).toEqual([200, 200]);
    expect(await balances(s.owner, s.branchId)).toEqual({ Paneer: 1_900, Cheese: 500 });
    const counts = await db
      .select()
      .from(stockMovements)
      .where(and(eq(stockMovements.tenantId, s.tenant.id), eq(stockMovements.kind, 'count')))
      .all();
    expect(counts.map((c) => [c.quantity, c.balanceAfter, c.reason]).sort()).toEqual([
      [-100, 1_900, 'Night count'],
      [0, 500, 'Night count'],
    ]);
    const audits = await db
      .select()
      .from(auditLogs)
      .where(and(eq(auditLogs.tenantId, s.tenant.id), eq(auditLogs.action, 'inventory.counted')))
      .all();
    expect(audits).toHaveLength(1);
    await ledgerHolds(s);
  });

  it('counts 200 ingredients at once, and none if one is not in use', async () => {
    const s = await kitchen();
    const lines = [{ ingredientId: s.paneer.id, quantity: 7 }];
    const bad = await s.owner.post(`${stockOf(s.branchId)}/counts`, {
      requestId: uuid(),
      lines: [...lines, { ingredientId: uuid(), quantity: 1 }],
    });
    expect(bad.status).toBe(409);
    expect((await balances(s.owner, s.branchId)).Paneer).toBe(2_000);
    const now = Date.now();
    const many = Array.from({ length: 199 }, () => uuid());
    for (let i = 0; i < many.length; i += 50) {
      const [first, ...rest] = many.slice(i, i + 50).map((id) =>
        repo.insertIngredient(s.tdb, {
          id,
          name: `Item ${id}`,
          unit: 'pc',
          category: null,
          costPer1000Minor: 0,
          now,
        }),
      );
      if (first) await db.batch([first, ...rest]);
    }
    const all = await s.owner.post(`${stockOf(s.branchId)}/counts`, {
      requestId: uuid(),
      lines: [...lines, ...many.map((ingredientId, i) => ({ ingredientId, quantity: i }))],
    });
    expect(all.status, JSON.stringify(all.body).slice(0, 300)).toBe(200);
    await ledgerHolds(s);
  });

  it('takes wastage away and adjusts either way, with a reason, once', async () => {
    const s = await kitchen();
    const url = `${stockOf(s.branchId)}/${s.paneer.id}/changes`;
    const waste = { requestId: uuid(), kind: 'wastage', quantity: 300, reason: 'Left out' };
    await Promise.all([s.owner.post(url, waste), s.owner.post(url, waste)]);
    const again = await s.owner.post(url, waste);
    expect(again.body?.data.line.quantity).toBe(1_700);
    const up = await s.owner.post(url, {
      requestId: uuid(),
      kind: 'adjustment',
      quantity: 50,
      reason: 'Borrowed',
    });
    expect(up.body?.data.line.quantity).toBe(1_750);
    expect((await s.owner.post(url, { ...waste, requestId: uuid(), reason: '' })).status).toBe(422);
    expect(
      (
        await s.owner.post(url, {
          requestId: uuid(),
          kind: 'adjustment',
          quantity: 1_000_000_000,
          reason: 'Typo',
        })
      ).status,
    ).toBe(422);
    await ledgerHolds(s);
  });

  it('lists low stock on the dashboard for those who may see it, in their outlets', async () => {
    const s = await kitchen();
    const other = await outlet(s.owner);
    await s.owner.put(`${stockOf(s.branchId)}/${s.paneer.id}/reorder-level`, {
      reorderLevel: 2_000,
    });
    const low = async (client: TestClient) =>
      ((await client.get(`${T}/dashboard`)).body?.data as TenantDashboardDto).lowStock;
    expect(await low(s.owner)).toMatchObject({
      total: 1,
      lines: [{ ingredient: { name: 'Paneer' }, quantity: 2_000, branchId: s.branchId }],
    });
    const chef = await staff(s.tenant.id, 'kitchen_manager', [other.branchId]);
    expect(await low(chef.client)).toEqual({ total: 0, lines: [] });
    const waiter = await staff(s.tenant.id, 'waiter');
    expect(await low(waiter.client)).toBeNull();
    await setSubscription(s.tenant.id, { plan: 'starter' });
    expect(await low(s.owner)).toBeNull();
  });
});

async function purchase(s: Kitchen) {
  const supplier = await s.owner.post(`${T}/suppliers`, {
    name: 'Fresh Dairy',
    phone: '98450 12345',
    note: null,
  });
  expect(supplier.status, JSON.stringify(supplier.body)).toBe(201);
  const body = {
    supplierId: supplier.body?.data.supplier.id as string,
    note: null,
    lines: [
      { ingredientId: s.paneer.id, quantity: 3_000, costPer1000Minor: 45_000 },
      { ingredientId: s.cheese.id, quantity: 1_000, costPer1000Minor: 60_000 },
    ],
  };
  const res = await s.owner.post(`${T}/branches/${s.branchId}/purchase-orders`, body);
  expect(res.status, JSON.stringify(res.body)).toBe(201);
  return { body, order: res.body?.data.order as PurchaseOrderDto };
}

describe('suppliers and purchase orders (5.5)', () => {
  it('goes from draft to sent to received in parts, averaging the cost', async () => {
    const s = await kitchen();
    const { body, order } = await purchase(s);
    expect(order).toMatchObject({ number: 1, status: 'draft', amountMinor: 135_000 + 60_000 });
    const url = `${T}/purchase-orders/${order.id}`;
    const receive = (quantity: number, requestId = uuid(), costPer1000Minor = 45_000) =>
      s.owner.post(`${url}/receipts`, {
        requestId,
        lines: [{ ingredientId: s.paneer.id, quantity, costPer1000Minor }],
      });
    expect((await receive(1)).status).toBe(409);
    expect((await s.owner.post(`${url}/send`, {})).body?.data.order.status).toBe('sent');
    expect((await s.owner.post(`${url}/send`, {})).status).toBe(409);
    expect((await s.owner.put(url, body)).status).toBe(409);

    // The same delivery sent three times at once: received once.
    const requestId = uuid();
    const same = await Promise.all([1, 2, 3].map(() => receive(2_000, requestId)));
    expect(same.map((r) => r.status)).toEqual([200, 200, 200]);
    expect((await balances(s.owner, s.branchId)).Paneer).toBe(4_000);
    const cost = async () =>
      ((await s.owner.get(`${T}/ingredients`)).body?.data.ingredients as IngredientDto[]).find(
        (i) => i.id === s.paneer.id,
      )?.costPer1000Minor;
    const first = weightedAverageCost(2_000, 40_000, 2_000, 45_000);
    expect(first).toBe(42_500);
    expect(await cost()).toBe(first);

    // Two people receive the same last kilo: only one can.
    const race = await Promise.all([receive(1_000), receive(1_000)]);
    expect(race.filter((r) => r.status === 200)).toHaveLength(1);
    expect((await balances(s.owner, s.branchId)).Paneer).toBe(5_000);
    expect(await cost()).toBe(weightedAverageCost(4_000, first, 1_000, 45_000));
    expect((await receive(1)).status).toBe(422);

    const half = (await s.owner.get(url)).body?.data.order as PurchaseOrderDto;
    expect(half.status).toBe('part_received');
    expect(half.receipts.map((r) => r.amountMinor)).toEqual([90_000, 45_000]);
    const last = await s.owner.post(`${url}/receipts`, {
      requestId: uuid(),
      lines: [{ ingredientId: s.cheese.id, quantity: 1_000, costPer1000Minor: 60_000 }],
    });
    expect(last.body?.data.order.status).toBe('received');
    expect((await s.owner.post(`${url}/cancel`, {})).status).toBe(409);
    await ledgerHolds(s);
  });

  it('averages over every outlet, and replaces a cost that was never set', async () => {
    const s = await kitchen();
    const other = await outlet(s.owner);
    await s.owner.post(`${stockOf(other.branchId)}/${s.paneer.id}/opening`, { quantity: 1_000 });
    await s.owner.patch(`${T}/ingredients/${s.cheese.id}`, { costPer1000Minor: 0 });
    const { order } = await purchase(s);
    await s.owner.post(`${T}/purchase-orders/${order.id}/send`, {});
    const done = await s.owner.post(`${T}/purchase-orders/${order.id}/receipts`, {
      requestId: uuid(),
      lines: [
        { ingredientId: s.paneer.id, quantity: 3_000, costPer1000Minor: 45_001 },
        { ingredientId: s.cheese.id, quantity: 1_000, costPer1000Minor: 60_000 },
      ],
    });
    expect(done.body?.data.order.status, JSON.stringify(done.body)).toBe('received');
    const list = (await s.owner.get(`${T}/ingredients`)).body?.data.ingredients as IngredientDto[];
    expect(list.find((i) => i.id === s.paneer.id)?.costPer1000Minor).toBe(
      weightedAverageCost(3_000, 40_000, 3_000, 45_001),
    );
    expect(list.find((i) => i.id === s.cheese.id)?.costPer1000Minor).toBe(60_000);
  });

  it('edits a draft, cancels, closes short, and numbers without repeats', async () => {
    const s = await kitchen();
    const { body, order } = await purchase(s);
    const url = `${T}/purchase-orders/${order.id}`;
    const edited = await s.owner.put(url, { ...body, note: 'Morning', lines: body.lines.slice(1) });
    expect(edited.body?.data.order).toMatchObject({ note: 'Morning', lineCount: 1 });
    expect((await s.owner.post(`${url}/cancel`, {})).body?.data.order.status).toBe('cancelled');

    const list = `${T}/branches/${s.branchId}/purchase-orders`;
    const made = await Promise.all([1, 2, 3].map(() => s.owner.post(list, body)));
    expect(made.map((m) => m.body?.data.order.number).sort()).toEqual([2, 3, 4]);
    const id = made[0]?.body?.data.order.id as string;
    await s.owner.post(`${T}/purchase-orders/${id}/send`, {});
    await s.owner.post(`${T}/purchase-orders/${id}/receipts`, {
      requestId: uuid(),
      lines: [{ ingredientId: s.paneer.id, quantity: 500, costPer1000Minor: 45_000 }],
    });
    const closed = await s.owner.post(`${T}/purchase-orders/${id}/cancel`, {});
    expect(closed.body?.data.order.status).toBe('closed');
    expect((await s.owner.get(list)).body?.data.orders).toHaveLength(2);
    expect((await s.owner.get(`${list}?show=all`)).body?.data.orders).toHaveLength(4);
  });

  it('keeps suppliers unique, editable and archivable, and out of new orders once archived', async () => {
    const s = await kitchen();
    const { body } = await purchase(s);
    const url = `${T}/suppliers`;
    const same = { name: 'fresh dairy', phone: null, note: null };
    expect((await s.owner.post(url, same)).status).toBe(422);
    const renamed = await s.owner.put(`${url}/${body.supplierId}`, { ...same, name: 'Dairy Co' });
    expect(renamed.body?.data.supplier).toMatchObject({ name: 'Dairy Co', phone: null });
    expect((await s.owner.post(`${url}/${body.supplierId}/archive`, {})).status).toBe(200);
    expect((await s.owner.get(url)).body?.data.suppliers).toHaveLength(0);
    expect((await s.owner.post(`${T}/branches/${s.branchId}/purchase-orders`, body)).status).toBe(
      422,
    );
    expect((await s.owner.post(`${url}/${body.supplierId}/restore`, {})).status).toBe(200);
  });
});

describe('food cost (5.6)', () => {
  it('gives the worked example from real orders, a delivery, wastage and a count', async () => {
    const s = await kitchen();
    await s.owner.put(`${T}/recipes/variants/${s.menu.half}`, {
      lines: [{ ingredientId: s.paneer.id, quantity: 150 }],
    });
    // 3 kg more at the same ₹400: the cost stays ₹400.
    const { body, order } = await purchase(s);
    await s.owner.put(`${T}/purchase-orders/${order.id}`, {
      ...body,
      lines: [{ ingredientId: s.paneer.id, quantity: 3_000, costPer1000Minor: 40_000 }],
    });
    await s.owner.post(`${T}/purchase-orders/${order.id}/send`, {});
    await s.owner.post(`${T}/purchase-orders/${order.id}/receipts`, {
      requestId: uuid(),
      lines: [{ ingredientId: s.paneer.id, quantity: 3_000, costPer1000Minor: 40_000 }],
    });
    // Ten half tikkas at ₹180 and four lassis without a recipe.
    const phone = await guest(s.tokens[0]);
    const order1 = await place(phone, {
      lines: [
        {
          itemId: s.menu.tikka,
          variantId: s.menu.half,
          quantity: 10,
          addonOptionIds: [s.menu.mild],
        },
        { itemId: s.menu.lassi, variantId: s.menu.lassiRegular, quantity: 4 },
      ],
      note: null,
      expectedTotalMinor: 189_000 + 41_580,
    });
    expect(order1.status, JSON.stringify(order1.body)).toBe(201);
    await s.owner.post(`${T}/orders/${order1.body?.data.order.id}/confirm`, {});
    await s.owner.post(`${stockOf(s.branchId)}/${s.paneer.id}/changes`, {
      requestId: uuid(),
      kind: 'wastage',
      quantity: 200,
      reason: 'Dropped',
    });
    await s.owner.post(`${stockOf(s.branchId)}/counts`, {
      requestId: uuid(),
      lines: [{ ingredientId: s.paneer.id, quantity: 3_100 }],
    });

    const today = istDayKey(Date.now());
    const url = `${T}/branches/${s.branchId}/food-cost`;
    const report = async (client: TestClient, query = `from=${today}&to=${today}`) => {
      const res = await client.get(`${url}?${query}`);
      expect(res.status, JSON.stringify(res.body)).toBe(200);
      return res.body?.data as FoodCostDto;
    };
    const r = await report(s.owner);
    expect(r).toMatchObject({
      salesMinor: 219_600,
      recipeSalesMinor: 180_000,
      expectedCostMinor: 60_000,
      wastageCostMinor: 8_000,
      actualCostMinor: 76_000,
      expectedBps: 3_333,
      actualBps: 4_222,
    });
    expect(r.dishes.map((d) => [d.name, d.quantity, d.recipeQuantity, d.costMinor])).toEqual([
      ['Paneer Tikka', 10, 10, 60_000],
      ['Lassi', 4, 0, null],
    ]);
    expect(r.ingredients.find((i) => i.ingredient.name === 'Paneer')).toEqual({
      ingredient: { id: s.paneer.id, name: 'Paneer', unit: 'g' },
      openingQuantity: 0,
      addedQuantity: 5_000,
      closingQuantity: 3_100,
      expectedQuantity: 1_500,
      actualQuantity: 1_900,
      wastageQuantity: 200,
      varianceQuantity: 400,
      varianceMinor: 16_000,
    });

    // Before anything happened: nothing. A kitchen manager sees costs but no sales.
    const before = await report(s.owner, 'from=2025-01-01&to=2025-01-31');
    expect(before).toMatchObject({ salesMinor: 0, dishes: [], ingredients: [] });
    const chef = await staff(s.tenant.id, 'kitchen_manager');
    expect(await report(chef.client)).toMatchObject({
      salesMinor: null,
      expectedBps: null,
      expectedCostMinor: 60_000,
    });
    expect((await s.owner.get(`${url}?from=2026-01-01&to=2026-12-31`)).status).toBe(422);
  });
});

describe('who may use it', () => {
  it('is closed to other restaurants, other outlets, view-only roles and plans without inventory', async () => {
    const s = await kitchen();
    const { body, order } = await purchase(s);
    await s.owner.post(`${T}/purchase-orders/${order.id}/send`, {});
    const today = istDayKey(Date.now());
    const receipt = {
      requestId: uuid(),
      lines: [{ ingredientId: s.paneer.id, quantity: 1, costPer1000Minor: 1 }],
    };
    const count = { requestId: uuid(), lines: [{ ingredientId: s.paneer.id, quantity: 1 }] };
    const change = { requestId: uuid(), kind: 'wastage', quantity: 1, reason: 'x' };
    const reads = [
      `${T}/purchase-orders/${order.id}`,
      `${T}/branches/${s.branchId}/purchase-orders`,
      `${T}/branches/${s.branchId}/food-cost?from=${today}&to=${today}`,
    ];
    const writes: [string, unknown][] = [
      [`${stockOf(s.branchId)}/counts`, count],
      [`${stockOf(s.branchId)}/${s.paneer.id}/changes`, change],
      [`${T}/branches/${s.branchId}/purchase-orders`, body],
      [`${T}/purchase-orders/${order.id}/send`, {}],
      [`${T}/purchase-orders/${order.id}/cancel`, {}],
      [`${T}/purchase-orders/${order.id}/receipts`, receipt],
    ];
    const statuses = async (client: TestClient) => [
      ...(await Promise.all(reads.map(async (r) => (await client.get(r)).status))),
      ...(await Promise.all(writes.map(async ([w, b]) => (await client.post(w, b)).status))),
    ];
    const everything = (status: number) => [...reads, ...writes].map(() => status);

    const b = await tenantWithMember({ tenant: { name: 'Other Place' } });
    expect(await statuses(b.client)).toEqual(everything(404));
    // Their own outlet, but this restaurant's supplier and ingredient.
    const own = await outlet(b.client);
    expect(
      (await b.client.post(`${T}/branches/${own.branchId}/purchase-orders`, body)).status,
    ).toBe(422);
    expect((await b.client.post(`${stockOf(own.branchId)}/counts`, count)).status).toBe(409);
    expect(
      (
        await b.client.put(`${T}/suppliers/${body.supplierId}`, {
          name: 'Mine now',
          phone: null,
          note: null,
        })
      ).status,
    ).toBe(404);

    const elsewhere = await outlet(s.owner);
    const chef = await staff(s.tenant.id, 'kitchen_manager', [elsewhere.branchId]);
    expect(await statuses(chef.client)).toEqual(everything(404));
    // Suppliers are shared, so someone at one outlet only cannot change them.
    expect(
      (await chef.client.post(`${T}/suppliers`, { name: 'X', phone: null, note: null })).status,
    ).toBe(403);
    expect((await chef.client.get(`${T}/suppliers`)).status).toBe(200);

    const accountant = await staff(s.tenant.id, 'accountant');
    expect(await statuses(accountant.client)).toEqual([
      ...reads.map(() => 200),
      ...writes.map(() => 403),
    ]);
    const waiter = await staff(s.tenant.id, 'waiter');
    expect((await waiter.client.get(`${T}/suppliers`)).status).toBe(403);
    expect(await statuses(waiter.client)).toEqual(everything(403));

    await setSubscription(s.tenant.id, { plan: 'starter' });
    const refused = await s.owner.get(`${T}/suppliers`);
    expect(refused.body?.error.code).toBe('FEATURE_NOT_IN_PLAN');
    expect(await statuses(s.owner)).toEqual(everything(403));
    expect(await balances(s.owner, s.branchId).catch(() => null)).toBeNull();
  });
});
