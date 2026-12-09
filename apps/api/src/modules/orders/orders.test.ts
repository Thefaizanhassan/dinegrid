import { env } from 'cloudflare:workers';
import type { MembershipRole } from '@dinegrid/shared';
import { and, eq, sql } from 'drizzle-orm';
import { describe, expect, it } from 'vitest';
import { createDb } from '../../db/client';
import {
  auditLogs,
  idempotencyKeys,
  membershipBranches,
  orderItemAddons,
  orderItems,
  orders,
  subscriptionPlans,
} from '../../db/schema';
import { TenantDb } from '../../db/tenant';
import { newId } from '../../lib/id';
import { testClient, type TestClient } from '../../../test/helpers/http';
import {
  addMember,
  setSubscription,
  signIn,
  tenantWithMember,
} from '../../../test/helpers/tenants';
import { createUser } from '../../../test/helpers/users';
import * as repo from './repo';

const db = createDb(env.DB);
const T = '/api/v1/tenant';
const M = `${T}/menu`;
const G = '/api/v1/guest';
let seq = 0;

type Menu = {
  tikka: string;
  half: string;
  full: string;
  mild: string;
  hot: string;
  cheese: string;
  butter: string;
  lassi: string;
  lassiRegular: string;
  spiceGroup: string;
};

async function outlet(client: TestClient) {
  seq++;
  const res = await client.post(`${T}/branches`, {
    name: `Outlet ${seq}`,
    code: `ORD-${seq}`,
    addressLine1: 'MG Road',
    city: 'Bengaluru',
    stateCode: '29',
    postalCode: '560001',
  });
  const branchId = res.body?.data.branch.id as string;
  const floor = await client.post(`${T}/branches/${branchId}/floors`, { name: 'Main' });
  const floorId = floor.body?.data.floor.id as string;
  const tokens: string[] = [];
  for (const code of ['T1', 'T2']) {
    const t = await client.post(`${T}/branches/${branchId}/tables`, { floorId, code, seats: 4 });
    tokens.push(t.body?.data.table.qr.token as string);
  }
  return { branchId, tokens: tokens as [string, string] };
}

async function addMenu(client: TestClient): Promise<Menu> {
  const category = await client.post(`${M}/categories`, { name: 'Mains' });
  const categoryId = category.body?.data.category.id as string;
  const spice = await client.post(`${M}/addon-groups`, {
    name: 'Spice level',
    minSelect: 1,
    maxSelect: 1,
    options: [
      { name: 'Mild', priceMinor: 0, foodType: 'veg' },
      { name: 'Hot', priceMinor: 0, foodType: 'veg' },
    ],
  });
  const extras = await client.post(`${M}/addon-groups`, {
    name: 'Extras',
    minSelect: 0,
    maxSelect: 2,
    options: [
      { name: 'Cheese', priceMinor: 3000, foodType: 'veg' },
      { name: 'Butter', priceMinor: 1500, foodType: 'veg' },
    ],
  });
  const tikka = await client.post(`${M}/items`, {
    categoryId,
    name: 'Paneer Tikka',
    foodType: 'veg',
    variants: [
      { name: 'Half', priceMinor: 18000 },
      { name: 'Full', priceMinor: 32000 },
    ],
    addonGroupIds: [spice.body?.data.addonGroup.id, extras.body?.data.addonGroup.id],
  });
  const lassi = await client.post(`${M}/items`, {
    categoryId,
    name: 'Lassi',
    foodType: 'veg',
    taxRateBps: 1800,
    variants: [{ name: 'Regular', priceMinor: 9900 }],
  });
  expect(tikka.status).toBe(201);
  expect(lassi.status).toBe(201);
  const t = tikka.body?.data.item;
  const spiceOptions = spice.body?.data.addonGroup.options;
  const extraOptions = extras.body?.data.addonGroup.options;
  return {
    tikka: t.id,
    half: t.variants[0].id,
    full: t.variants[1].id,
    mild: spiceOptions[0].id,
    hot: spiceOptions[1].id,
    cheese: extraOptions[0].id,
    butter: extraOptions[1].id,
    lassi: lassi.body?.data.item.id,
    lassiRegular: lassi.body?.data.item.variants[0].id,
    spiceGroup: spice.body?.data.addonGroup.id,
  };
}

/** A restaurant with one outlet, two tables and a menu; the owner signed in. */
async function setup() {
  const owner = await tenantWithMember({ tenant: { name: 'Spice Route' } });
  const { branchId, tokens } = await outlet(owner.client);
  const menu = await addMenu(owner.client);
  return { ...owner, owner: owner.client, branchId, tokens, menu };
}

async function guest(token: string, name?: string) {
  const phone = testClient();
  const res = await phone.post(`${G}/session`, { qrToken: token, displayName: name ?? null });
  expect(res.status).toBe(200);
  return phone;
}

/** Full tikka, hot, with cheese, ×2 (₹700 + 5 %) and a lassi (₹99 + 18 %). */
function sampleOrder(m: Menu) {
  return {
    lines: [
      {
        itemId: m.tikka,
        variantId: m.full,
        quantity: 2,
        addonOptionIds: [m.hot, m.cheese],
        note: 'Less oil',
      },
      { itemId: m.lassi, variantId: m.lassiRegular, quantity: 1 },
    ],
    note: null,
    expectedTotalMinor: 73_500 + 11_682,
  };
}

const key = () => crypto.randomUUID();

function place(phone: TestClient, body: unknown, idempotencyKey: string | null = key()) {
  return phone.request(
    'POST',
    `${G}/orders`,
    body,
    idempotencyKey === null ? {} : { 'idempotency-key': idempotencyKey },
  );
}

async function staff(tenantId: string, role: MembershipRole, branchIds: string[] | 'all' = 'all') {
  const user = await createUser();
  const m = await addMember(tenantId, user.id, { role, allBranches: branchIds === 'all' });
  for (const branchId of branchIds === 'all' ? [] : branchIds) {
    await db
      .insert(membershipBranches)
      .values({ membershipId: m.id, branchId, tenantId, createdAt: Date.now() });
  }
  return { userId: user.id, client: await signIn(user.email, user.password) };
}

describe('guests placing orders', () => {
  it('prices the order on the server and stores a snapshot of it', async () => {
    const { tenant, owner, branchId, tokens, menu } = await setup();
    const meera = await guest(tokens[0], 'Meera');
    const res = await place(meera, sampleOrder(menu));
    expect(res.status).toBe(201);
    expect(res.res.headers.get('cache-control')).toBe('no-store');
    const order = res.body?.data.order;
    expect(order).toMatchObject({
      number: 1,
      status: 'placed',
      branchId,
      table: { code: 'T1' },
      guest: { guestNumber: 1, displayName: 'Meera' },
      subtotalMinor: 79_900,
      taxMinor: 3_500 + 1_782,
      totalMinor: 85_182,
      taxInclusive: false,
      isYours: true,
      rejectReason: null,
      decidedAt: null,
    });
    expect(order.decidedBy).toBeUndefined();
    expect(order.lines[0]).toMatchObject({
      itemName: 'Paneer Tikka',
      variantName: 'Full',
      quantity: 2,
      unitPriceMinor: 35_000,
      taxRateBps: 500,
      subtotalMinor: 70_000,
      taxMinor: 3_500,
      totalMinor: 73_500,
      note: 'Less oil',
      addons: [
        { groupName: 'Spice level', name: 'Hot', priceMinor: 0 },
        { groupName: 'Extras', name: 'Cheese', priceMinor: 3_000 },
      ],
    });
    expect(order.lines[1]).toMatchObject({ itemName: 'Lassi', taxRateBps: 1800, taxMinor: 1_782 });
    expect(JSON.stringify(res.body)).not.toContain(tenant.id);

    // Rows in the database.
    const lines = await db.select().from(orderItems).where(eq(orderItems.orderId, order.id)).all();
    expect(lines.map((l) => l.lineNumber)).toEqual([1, 2]);
    const addons = await db
      .select()
      .from(orderItemAddons)
      .where(eq(orderItemAddons.orderItemId, lines[0]!.id))
      .all();
    expect(addons.map((a) => a.optionName)).toEqual(['Hot', 'Cheese']);

    // Later menu changes do not change the order.
    const item = (await owner.get(`${M}/items/${menu.tikka}`)).body?.data.item;
    const renamed = await owner.put(`${M}/items/${menu.tikka}`, {
      version: item.version,
      categoryId: item.categoryId,
      name: 'Tikka (new)',
      description: null,
      foodType: 'veg',
      taxRateBps: 1200,
      variants: item.variants.map((v: { id: string; name: string }) => ({
        id: v.id,
        name: v.name,
        priceMinor: 99_900,
      })),
      addonGroupIds: item.addonGroupIds,
    });
    expect(renamed.status).toBe(200);
    const again = (await meera.get(`${G}/orders`)).body?.data.orders[0];
    expect(again.lines[0]).toMatchObject({ itemName: 'Paneer Tikka', unitPriceMinor: 35_000 });

    // The outlet numbers its orders.
    const second = await place(meera, {
      lines: [{ itemId: menu.lassi, variantId: menu.lassiRegular, quantity: 2 }],
      expectedTotalMinor: 2 * 9900 + 3_564,
    });
    expect(second.body?.data.order.number).toBe(2);
  });

  it('takes the largest order allowed (30 lines, 3 add-ons each) in one go', async () => {
    const { tokens, menu } = await setup();
    const phone = await guest(tokens[0]);
    const line = {
      itemId: menu.tikka,
      variantId: menu.half,
      quantity: 20,
      addonOptionIds: [menu.mild, menu.cheese, menu.butter],
      note: 'No onion, please',
    };
    // (₹180 + ₹30 + ₹15) × 20 = ₹4,500 + 5 % = ₹4,725 a line.
    const res = await place(phone, {
      lines: Array.from({ length: 30 }, () => line),
      expectedTotalMinor: 30 * 472_500,
    });
    expect(res.status).toBe(201);
    const order = res.body?.data.order;
    expect(order.lines).toHaveLength(30);
    expect(order.lines.every((l: { addons: unknown[] }) => l.addons.length === 3)).toBe(true);
    expect(order.totalMinor).toBe(14_175_000);
  });

  it('refuses the order when the total differs from what the guest saw', async () => {
    const { tokens, menu } = await setup();
    const phone = await guest(tokens[0]);
    const res = await place(phone, { ...sampleOrder(menu), expectedTotalMinor: 1 });
    expect(res.status).toBe(409);
    expect(res.body?.error.message).toMatch(/Prices have changed/);
    expect(res.body?.error.details).toMatchObject({ totalMinor: 85_182 });
    expect((await phone.get(`${G}/orders`)).body?.data.orders).toEqual([]);
  });

  it('never takes prices from the browser', async () => {
    const { tokens, menu } = await setup();
    const phone = await guest(tokens[0]);
    const body = sampleOrder(menu);
    const withPrice = {
      ...body,
      lines: [{ ...body.lines[0], unitPriceMinor: 1 }, body.lines[1]],
    };
    expect((await place(phone, withPrice)).status).toBe(422);
    expect((await place(phone, { ...body, totalMinor: 1 })).status).toBe(422);
  });

  it('refuses dishes, sizes and add-ons the outlet does not offer', async () => {
    const { owner, branchId, tokens, menu } = await setup();
    const phone = await guest(tokens[0]);
    const line = (extra: Record<string, unknown>) => ({
      lines: [{ itemId: menu.tikka, variantId: menu.full, quantity: 1, ...extra }],
      expectedTotalMinor: 0,
    });
    const fields = async (body: unknown) => {
      const res = await place(phone, body);
      expect(res.status).toBe(422);
      return res.body?.error.details.fields;
    };
    expect(await fields(line({ addonOptionIds: [] }))).toEqual([
      { path: 'lines.0.addonOptionIds', message: 'Choose 1 Spice level' },
    ]);
    expect(
      await fields(line({ variantId: menu.lassiRegular, addonOptionIds: [menu.hot] })),
    ).toEqual([
      { path: 'lines.0.variantId', message: 'This size of Paneer Tikka is no longer offered' },
    ]);
    expect(await fields(line({ addonOptionIds: [menu.hot, menu.mild] }))).toEqual([
      { path: 'lines.0.addonOptionIds', message: 'Choose 1 Spice level' },
    ]);
    expect(await fields(line({ itemId: newId(), addonOptionIds: [] }))).toEqual([
      { path: 'lines.0.itemId', message: 'This dish is no longer on the menu' },
    ]);

    const availability = `${T}/branches/${branchId}/menu/items/${menu.lassi}/availability`;
    await owner.put(availability, { availability: 'sold_out' });
    const lassi = {
      lines: [{ itemId: menu.lassi, variantId: menu.lassiRegular, quantity: 1 }],
      expectedTotalMinor: 11_682,
    };
    expect(await fields(lassi)).toEqual([{ path: 'lines.0.itemId', message: 'Lassi is sold out' }]);
    await owner.put(availability, { availability: 'hidden' });
    expect((await fields(lassi))[0].message).toBe('This dish is no longer on the menu');
    await owner.put(availability, { availability: 'available' });
    expect((await place(phone, lassi)).status).toBe(201);
  });

  it("cannot order another restaurant's dishes", async () => {
    const mine = await setup();
    const other = await setup();
    const phone = await guest(mine.tokens[0]);
    const res = await place(phone, sampleOrder(other.menu));
    expect(res.status).toBe(422);
    expect(await db.select().from(orders).where(eq(orders.tenantId, mine.tenant.id)).all()).toEqual(
      [],
    );
  });

  it('needs a place at an open table', async () => {
    const { owner, branchId, tokens, menu } = await setup();
    expect((await place(testClient(), sampleOrder(menu))).status).toBe(401);
    expect((await testClient().get(`${G}/orders`)).status).toBe(401);

    const phone = await guest(tokens[0]);
    const list = await owner.get(`${T}/branches/${branchId}/dining-sessions`);
    await owner.post(`${T}/dining-sessions/${list.body?.data.sessions[0].id}/close`);
    expect((await place(phone, sampleOrder(menu))).status).toBe(401);
  });
});

describe('a retried order is placed once', () => {
  it('needs an Idempotency-Key of the right form', async () => {
    const { tokens, menu } = await setup();
    const phone = await guest(tokens[0]);
    expect((await place(phone, sampleOrder(menu), null)).status).toBe(400);
    expect((await place(phone, sampleOrder(menu), 'short')).status).toBe(400);
    expect((await place(phone, sampleOrder(menu), 'x'.repeat(65))).status).toBe(400);
  });

  it('the same key and order returns the first order; a different order is refused', async () => {
    const { tokens, menu } = await setup();
    const phone = await guest(tokens[0]);
    const k = key();
    const first = await place(phone, sampleOrder(menu), k);
    const retry = await place(phone, sampleOrder(menu), k);
    expect(retry.status).toBe(201);
    expect(retry.res.headers.get('idempotent-replayed')).toBe('true');
    expect(retry.body?.data.order.id).toBe(first.body?.data.order.id);
    const changed = await place(phone, { ...sampleOrder(menu), note: 'Extra napkins' }, k);
    expect(changed.status).toBe(409);
    expect((await phone.get(`${G}/orders`)).body?.data.orders).toHaveLength(1);

    // Keys belong to one phone: another guest may use the same key.
    const other = await guest(tokens[0]);
    const theirs = await place(other, sampleOrder(menu), k);
    expect(theirs.status).toBe(201);
    expect(theirs.body?.data.order.id).not.toBe(first.body?.data.order.id);
  });

  it('the same request sent five times at once makes one order', async () => {
    const { tokens, menu } = await setup();
    const phone = await guest(tokens[0]);
    const k = key();
    const results = await Promise.all(
      Array.from({ length: 5 }, () => place(phone, sampleOrder(menu), k)),
    );
    expect(results.map((r) => r.status)).toEqual([201, 201, 201, 201, 201]);
    expect(new Set(results.map((r) => r.body?.data.order.id)).size).toBe(1);
    expect((await phone.get(`${G}/orders`)).body?.data.orders).toHaveLength(1);
  });

  it('an expired key can be used again', async () => {
    const { tenant, tokens, menu } = await setup();
    const phone = await guest(tokens[0]);
    const k = key();
    await place(phone, sampleOrder(menu), k);
    await db
      .update(idempotencyKeys)
      .set({ createdAt: 1, expiresAt: 2 })
      .where(and(eq(idempotencyKeys.tenantId, tenant.id), eq(idempotencyKeys.key, k)));
    const again = await place(phone, sampleOrder(menu), k);
    expect(again.status).toBe(201);
    expect(again.res.headers.get('idempotent-replayed')).toBeNull();
    expect((await phone.get(`${G}/orders`)).body?.data.orders).toHaveLength(2);
  });
});

describe('orders at a busy table', () => {
  it('guests ordering at the same moment get distinct numbers and see the table’s orders', async () => {
    const { tokens, menu } = await setup();
    const phones = await Promise.all(Array.from({ length: 6 }, () => guest(tokens[0])));
    const results = await Promise.all(phones.map((p) => place(p, sampleOrder(menu))));
    expect(results.map((r) => r.status)).toEqual(Array(6).fill(201));
    expect(results.map((r) => r.body?.data.order.number).sort()).toEqual([1, 2, 3, 4, 5, 6]);

    const seen = (await phones[0]!.get(`${G}/orders`)).body?.data.orders;
    expect(seen).toHaveLength(6);
    expect(seen.filter((o: { isYours: boolean }) => o.isYours)).toHaveLength(1);

    // Another table sees only its own.
    const t2 = await guest(tokens[1]);
    expect((await t2.get(`${G}/orders`)).body?.data.orders).toEqual([]);
  });

  it('numbers each outlet separately', async () => {
    const { owner, tokens, menu } = await setup();
    const second = await outlet(owner);
    const a = await place(await guest(tokens[0]), sampleOrder(menu));
    const b = await place(await guest(second.tokens[0]), sampleOrder(menu));
    expect([a.body?.data.order.number, b.body?.data.order.number]).toEqual([1, 1]);
  });

  it('the batch refuses an order when the menu changed after it was priced', async () => {
    const { tenant, branchId, menu } = await setup();
    const tdb = new TenantDb(db, tenant.id);
    const versions = await repo.menuVersions(tdb, [menu.tikka, menu.lassi]);
    expect(versions.items).toHaveLength(2);
    expect(versions.groups).toHaveLength(2);
    const holds = async (v: repo.MenuVersions) =>
      (await db.get<{ ok: number }>(sql`SELECT (${repo.menuUnchangedSql(tdb, branchId, v)}) AS ok`))
        ?.ok;
    expect(await holds(versions)).toBe(1);
    expect(
      await holds({
        ...versions,
        items: versions.items.map((i) => ({ ...i, version: i.version + 1 })),
      }),
    ).toBe(0);
    expect(
      await holds({
        ...versions,
        groups: versions.groups.map((g) => ({ ...g, version: g.version + 1 })),
      }),
    ).toBe(0);
  });
});

describe('when the restaurant cannot take phone orders', () => {
  it('refuses orders while the subscription has ended', async () => {
    const { tenant, tokens, menu } = await setup();
    const phone = await guest(tokens[0]);
    // Ended long ago, past the grace period.
    await setSubscription(tenant.id, { currentPeriodEnd: 1 });
    const res = await place(phone, sampleOrder(menu));
    expect(res.status).toBe(402);
    expect(res.body?.error.message).toMatch(/not taking orders from phones/);
  });

  it("stops at the plan's monthly order limit and counts orders in usage", async () => {
    const { tenant, owner, tokens, menu } = await setup();
    const starter = await db
      .select()
      .from(subscriptionPlans)
      .where(eq(subscriptionPlans.code, 'starter'))
      .get();
    await setSubscription(tenant.id, { plan: 'starter' });
    await db
      .update(subscriptionPlans)
      .set({ maxMonthlyOrders: 2 })
      .where(eq(subscriptionPlans.code, 'starter'));
    try {
      const phone = await guest(tokens[0]);
      expect((await place(phone, sampleOrder(menu))).status).toBe(201);
      expect((await place(phone, sampleOrder(menu))).status).toBe(201);
      const third = await place(phone, sampleOrder(menu));
      expect(third.status).toBe(403);
      expect(third.body?.error.code).toBe('PLAN_LIMIT_REACHED');
      expect(third.body?.error.message).toMatch(/not taking orders from phones/);
      const usage = (await owner.get(`${T}/subscription`)).body?.data.usage;
      expect(usage.ordersThisMonth).toBe(2);
    } finally {
      await db
        .update(subscriptionPlans)
        .set({ maxMonthlyOrders: starter!.maxMonthlyOrders })
        .where(eq(subscriptionPlans.code, 'starter'));
    }
  });
});

describe('staff dealing with orders', () => {
  async function withOrder() {
    const ctx = await setup();
    const phone = await guest(ctx.tokens[0], 'Meera');
    const placed = await place(phone, sampleOrder(ctx.menu));
    return { ...ctx, phone, orderId: placed.body?.data.order.id as string };
  }

  it('lists new orders, confirms one, and the guest sees it confirmed', async () => {
    const { tenant, branchId, phone, orderId, user } = await withOrder();
    const waiter = await staff(tenant.id, 'waiter');
    const list = await waiter.client.get(`${T}/branches/${branchId}/orders`);
    expect(list.status).toBe(200);
    expect(list.body?.data.orders.map((o: { id: string }) => o.id)).toEqual([orderId]);

    const res = await waiter.client.post(`${T}/orders/${orderId}/confirm`);
    expect(res.status).toBe(200);
    expect(res.body?.data.order).toMatchObject({
      status: 'confirmed',
      decidedBy: { userId: waiter.userId },
      version: 2,
    });
    expect((await waiter.client.get(`${T}/branches/${branchId}/orders`)).body?.data.orders).toEqual(
      [],
    );
    const confirmed = await waiter.client.get(`${T}/branches/${branchId}/orders?status=confirmed`);
    expect(confirmed.body?.data.orders).toHaveLength(1);
    expect((await waiter.client.post(`${T}/orders/${orderId}/confirm`)).status).toBe(409);

    const mine = (await phone.get(`${G}/orders`)).body?.data.orders[0];
    expect(mine).toMatchObject({ status: 'confirmed' });
    expect(mine.decidedBy).toBeUndefined();

    const audit = await db
      .select()
      .from(auditLogs)
      .where(and(eq(auditLogs.entityId, orderId), eq(auditLogs.action, 'order.confirmed')))
      .all();
    expect(audit).toHaveLength(1);
    expect(audit[0]?.actorUserId).toBe(waiter.userId);
    expect(user.id).not.toBe(waiter.userId);
  });

  it('turns an order down with a reason the guest sees', async () => {
    const { owner, phone, orderId } = await withOrder();
    expect((await owner.post(`${T}/orders/${orderId}/reject`, { reason: ' ' })).status).toBe(422);
    const res = await owner.post(`${T}/orders/${orderId}/reject`, {
      reason: 'The tandoor is off tonight',
    });
    expect(res.status).toBe(200);
    expect((await phone.get(`${G}/orders`)).body?.data.orders[0]).toMatchObject({
      status: 'rejected',
      rejectReason: 'The tandoor is off tonight',
    });
    expect((await owner.post(`${T}/orders/${orderId}/confirm`)).status).toBe(409);
  });

  it('two staff deciding at once give one decision', async () => {
    const { owner, tenant, orderId } = await withOrder();
    const waiter = await staff(tenant.id, 'waiter');
    const [a, b] = await Promise.all([
      owner.post(`${T}/orders/${orderId}/confirm`),
      waiter.client.post(`${T}/orders/${orderId}/reject`, { reason: 'Out of paneer' }),
    ]);
    expect([a.status, b.status].sort()).toEqual([200, 409]);
    const audit = await db.select().from(auditLogs).where(eq(auditLogs.entityId, orderId)).all();
    expect(audit).toHaveLength(1);
  });

  it('roles without the permission cannot decide; other outlets and restaurants see nothing', async () => {
    const { tenant, owner, orderId, branchId } = await withOrder();
    const kitchen = await staff(tenant.id, 'kitchen_staff');
    expect((await kitchen.client.get(`${T}/orders/${orderId}`)).status).toBe(200);
    expect((await kitchen.client.post(`${T}/orders/${orderId}/confirm`)).status).toBe(403);

    const elsewhere = await outlet(owner);
    const otherWaiter = await staff(tenant.id, 'waiter', [elsewhere.branchId]);
    expect((await otherWaiter.client.get(`${T}/orders/${orderId}`)).status).toBe(404);
    expect((await otherWaiter.client.post(`${T}/orders/${orderId}/confirm`)).status).toBe(404);
    expect((await otherWaiter.client.get(`${T}/branches/${branchId}/orders`)).status).toBe(404);

    const stranger = await tenantWithMember();
    expect((await stranger.client.get(`${T}/orders/${orderId}`)).status).toBe(404);
    expect((await stranger.client.post(`${T}/orders/${orderId}/confirm`)).status).toBe(404);
    expect((await stranger.client.get(`${T}/branches/${branchId}/orders`)).status).toBe(404);
    expect((await stranger.client.get(`${T}/orders/not-an-id`)).status).toBe(404);
  });
});

describe('the database keeps orders consistent', () => {
  it('refuses totals that do not add up', async () => {
    const { tokens, menu } = await setup();
    const phone = await guest(tokens[0]);
    const order = (await place(phone, sampleOrder(menu))).body?.data.order;
    await expect(
      db.update(orders).set({ totalMinor: 1 }).where(eq(orders.id, order.id)),
    ).rejects.toThrow();
    await expect(
      db.update(orders).set({ status: 'confirmed' }).where(eq(orders.id, order.id)),
    ).rejects.toThrow();
    await expect(
      db.update(orderItems).set({ quantity: 3 }).where(eq(orderItems.orderId, order.id)),
    ).rejects.toThrow();
  });
});
