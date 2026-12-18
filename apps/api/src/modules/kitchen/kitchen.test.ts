import { env } from 'cloudflare:workers';
import type { KitchenTicketDto, KitchenViewDto, OrderDto } from '@dinegrid/shared';
import { and, eq } from 'drizzle-orm';
import { describe, expect, it } from 'vitest';
import { createDb } from '../../db/client';
import { auditLogs, kitchenItems, outboxEvents } from '../../db/schema';
import type { TestClient } from '../../../test/helpers/http';
import {
  G,
  guest,
  key,
  outlet,
  place,
  sampleOrder,
  setup,
  staff,
  T,
} from '../../../test/helpers/orders';
import { tenantWithMember } from '../../../test/helpers/tenants';

/** Task 3.3: stations, routes, kitchen items created on confirmation, and their steps. */

const db = createDb(env.DB);
const stationsPath = (branchId: string) => `${T}/branches/${branchId}/stations`;
const kitchenPath = (branchId: string, station?: string) =>
  `${T}/branches/${branchId}/kitchen${station ? `?station=${station}` : ''}`;
const MOVE = `${T}/kitchen/items/move`;

async function station(client: TestClient, branchId: string, name: string, isDefault?: boolean) {
  const res = await client.post(stationsPath(branchId), {
    name,
    ...(isDefault === undefined ? {} : { isDefault }),
  });
  expect(res.status).toBe(201);
  return res.body?.data.station as { id: string; isDefault: boolean };
}

/** A restaurant with a Tandoor (default) and a Bar that makes the lassi. */
async function kitchenSetup() {
  const ctx = await setup();
  const tandoor = await station(ctx.owner, ctx.branchId, 'Tandoor');
  const bar = await station(ctx.owner, ctx.branchId, 'Bar');
  const routes = await ctx.owner.put(`${stationsPath(ctx.branchId)}/routes`, {
    routes: [{ itemId: ctx.menu.lassi, stationId: bar.id }],
  });
  expect(routes.status).toBe(200);
  return { ...ctx, tandoor, bar };
}

/** A guest's order (tikka and lassi), confirmed by the owner. */
async function confirmedOrder(ctx: Awaited<ReturnType<typeof setup>>, token = ctx.tokens[0]) {
  const phone = await guest(token, 'Meera');
  const placed = (await place(phone, sampleOrder(ctx.menu), key())).body?.data.order as OrderDto;
  const res = await ctx.owner.post(`${T}/orders/${placed.id}/confirm`);
  expect(res.status).toBe(200);
  const order = res.body?.data.order as OrderDto;
  const [tikka, lassi] = order.lines;
  return { phone, order, tikka: tikka!.id, lassi: lassi!.id };
}

const view = async (client: TestClient, branchId: string, station?: string) => {
  const res = await client.get(kitchenPath(branchId, station));
  expect(res.status).toBe(200);
  return res.body?.data.kitchen as KitchenViewDto;
};
const itemsOf = (tickets: KitchenTicketDto[]) => tickets.flatMap((t) => t.items);

describe('kitchen stations', () => {
  it('the first station becomes the default; the default moves when another takes it', async () => {
    const { owner, user, branchId } = await setup();
    const tandoor = await station(owner, branchId, '  Tandoor ');
    expect(tandoor).toMatchObject({ name: 'Tandoor', isDefault: true, status: 'active' });
    const bar = await station(owner, branchId, 'Bar');
    expect(bar.isDefault).toBe(false);

    const res = await owner.patch(`${T}/stations/${bar.id}`, { isDefault: true, name: 'Drinks' });
    expect(res.status).toBe(200);
    expect(res.body?.data.station).toMatchObject({ name: 'Drinks', isDefault: true });
    const list = await owner.get(stationsPath(branchId));
    expect(list.res.headers.get('cache-control')).toBe('no-store');
    expect(
      list.body?.data.stations.map((s: { name: string; isDefault: boolean }) => [
        s.name,
        s.isDefault,
      ]),
    ).toEqual([
      ['Drinks', true],
      ['Tandoor', false],
    ]);

    const audit = await db
      .select()
      .from(auditLogs)
      .where(eq(auditLogs.entityId, bar.id))
      .orderBy(auditLogs.createdAt)
      .all();
    expect(audit.map((a) => a.action)).toEqual(['station.created', 'station.updated']);
    expect(audit[1]?.data).toMatchObject({
      changes: { name: { from: 'Bar', to: 'Drinks' }, isDefault: { from: false, to: true } },
    });
    expect(audit[0]?.actorUserId).toBe(user.id);
  });

  it('refuses a second station of the same name, empty names, and more than 20', async () => {
    const { owner, branchId } = await setup();
    await station(owner, branchId, 'Tandoor');
    const dup = await owner.post(stationsPath(branchId), { name: 'Tandoor' });
    expect(dup.status).toBe(422);
    expect(dup.body?.error.details.fields).toEqual([
      { path: 'name', message: 'Another station of this outlet has this name' },
    ]);
    expect((await owner.post(stationsPath(branchId), { name: ' ' })).status).toBe(422);
    for (let i = 2; i <= 20; i++) await station(owner, branchId, `Station ${i}`);
    expect((await owner.post(stationsPath(branchId), { name: 'One more' })).status).toBe(409);
  });

  it('cannot be added to an archived outlet', async () => {
    const { owner, branchId } = await setup();
    expect((await owner.post(`${T}/branches/${branchId}/archive`)).status).toBe(200);
    expect((await owner.post(stationsPath(branchId), { name: 'Tandoor' })).status).toBe(409);
  });

  it('only managers of the outlet set them up; staff see them; other outlets get 404', async () => {
    const { tenant, owner, branchId } = await setup();
    const manager = await staff(tenant.id, 'branch_manager', [branchId]);
    const made = await station(manager.client, branchId, 'Tandoor');
    for (const role of ['counter', 'waiter', 'kitchen_staff', 'kitchen_manager'] as const) {
      const member = await staff(tenant.id, role);
      expect((await member.client.get(stationsPath(branchId))).status).toBe(200);
      expect((await member.client.post(stationsPath(branchId), { name: role })).status).toBe(403);
      expect((await member.client.patch(`${T}/stations/${made.id}`, { name: 'X' })).status).toBe(
        403,
      );
    }
    const elsewhere = await outlet(owner);
    const other = await staff(tenant.id, 'branch_manager', [elsewhere.branchId]);
    expect((await other.client.get(stationsPath(branchId))).status).toBe(404);
    expect((await other.client.post(`${T}/stations/${made.id}/archive`)).status).toBe(404);
    const stranger = await tenantWithMember();
    expect((await stranger.client.get(stationsPath(branchId))).status).toBe(404);
    expect((await stranger.client.patch(`${T}/stations/${made.id}`, { name: 'X' })).status).toBe(
      404,
    );
    expect((await owner.patch(`${T}/stations/not-an-id`, { name: 'X' })).status).toBe(404);
  });

  it('routes dishes per outlet, and refuses unknown dishes and other outlets’ stations', async () => {
    const { owner, branchId, menu, bar } = await kitchenSetup();
    const list = (await owner.get(stationsPath(branchId))).body?.data;
    expect(list.routes).toEqual([{ itemId: menu.lassi, stationId: bar.id }]);
    expect(list.stations.find((s: { id: string }) => s.id === bar.id)).toMatchObject({
      routedItems: 1,
    });

    const elsewhere = await outlet(owner);
    const far = await station(owner, elsewhere.branchId, 'Far');
    const bad = await owner.put(`${stationsPath(branchId)}/routes`, {
      routes: [
        { itemId: menu.tikka, stationId: far.id },
        { itemId: crypto.randomUUID(), stationId: null },
      ],
    });
    expect(bad.status).toBe(422);
    expect(bad.body?.error.details.fields).toEqual([
      { path: 'routes.0.stationId', message: 'Choose a station of this outlet' },
      { path: 'routes.1.itemId', message: 'Unknown dish' },
    ]);
    // The other outlet has no route for the lassi.
    expect((await owner.get(stationsPath(elsewhere.branchId))).body?.data.routes).toEqual([]);

    const cleared = await owner.put(`${stationsPath(branchId)}/routes`, {
      routes: [{ itemId: menu.lassi, stationId: null }],
    });
    expect(cleared.body?.data.routes).toEqual([]);
    const audit = await db
      .select()
      .from(auditLogs)
      .where(and(eq(auditLogs.entityId, branchId), eq(auditLogs.action, 'station.routes_updated')))
      .all();
    expect(audit).toHaveLength(2);
  });
});

describe('confirmed orders go to the kitchen', () => {
  it('each line goes to its station when staff confirm; waiting and refused orders do not', async () => {
    const ctx = await kitchenSetup();
    const { owner, branchId, tokens, menu, tandoor, bar } = ctx;
    const phone = await guest(tokens[1]);
    const waiting = (await place(phone, sampleOrder(menu))).body?.data.order as OrderDto;
    expect(waiting.progress).toBeNull();
    expect(waiting.lines.map((l) => l.kitchenStatus)).toEqual([null, null]);
    const refused = (await place(phone, sampleOrder(menu), key())).body?.data.order as OrderDto;
    await owner.post(`${T}/orders/${refused.id}/reject`, { reason: 'Closed' });

    const { order, tikka, lassi } = await confirmedOrder(ctx);
    expect(order.progress).toBe('queued');
    expect(order.lines.map((l) => l.kitchenStatus)).toEqual(['queued', 'queued']);

    const rows = await db
      .select()
      .from(kitchenItems)
      .where(eq(kitchenItems.branchId, branchId))
      .all();
    expect(rows.map((r) => [r.orderItemId, r.stationId, r.status, r.orderId]).sort()).toEqual(
      [
        [tikka, tandoor.id, 'queued', order.id],
        [lassi, bar.id, 'queued', order.id],
      ].sort(),
    );
    expect(rows[0]?.queuedAt).toBe(order.decidedAt);

    const all = await view(owner, branchId);
    expect(all.tickets).toHaveLength(1);
    expect(all.tickets[0]).toMatchObject({
      orderId: order.id,
      number: order.number,
      tableCode: 'T1',
    });
    expect(all.tickets[0]?.items.map((i) => i.itemName)).toEqual(['Paneer Tikka', 'Lassi']);
    expect(all.tickets[0]?.items[0]).toMatchObject({
      variantName: 'Full',
      quantity: 2,
      addons: ['Hot', 'Cheese'],
      note: 'Less oil',
      status: 'queued',
    });
    expect(itemsOf((await view(owner, branchId, bar.id)).tickets).map((i) => i.id)).toEqual([
      lassi,
    ]);
    expect(itemsOf((await view(owner, branchId, tandoor.id)).tickets).map((i) => i.id)).toEqual([
      tikka,
    ]);
    expect((await view(owner, branchId, 'none')).tickets).toEqual([]);

    // Each station counts its own open items and routed dishes.
    const listed = (await owner.get(stationsPath(branchId))).body?.data.stations as {
      id: string;
      openItems: number;
      routedItems: number;
    }[];
    expect(listed.find((s) => s.id === bar.id)).toMatchObject({ openItems: 1, routedItems: 1 });
    expect(listed.find((s) => s.id === tandoor.id)).toMatchObject({
      openItems: 1,
      routedItems: 0,
    });
  });

  it('automatic confirmation sends the order to the kitchen when it is placed', async () => {
    const { owner, branchId, tokens, menu } = await kitchenSetup();
    await owner.put(`${T}/branches/${branchId}/settings`, { orderConfirmation: 'auto' });
    const phone = await guest(tokens[0]);
    const order = (await place(phone, sampleOrder(menu))).body?.data.order as OrderDto;
    expect(order).toMatchObject({ status: 'confirmed', progress: 'queued' });
    expect(itemsOf((await view(owner, branchId)).tickets)).toHaveLength(2);
  });

  it('without stations, items wait under "no station" and later dishes use the default', async () => {
    const ctx = await setup();
    const first = await confirmedOrder(ctx);
    expect(
      itemsOf((await view(ctx.owner, ctx.branchId, 'none')).tickets).map((i) => i.stationId),
    ).toEqual([null, null]);
    const tandoor = await station(ctx.owner, ctx.branchId, 'Tandoor');
    await confirmedOrder(ctx, ctx.tokens[1]);
    const items = itemsOf((await view(ctx.owner, ctx.branchId)).tickets);
    expect(items.filter((i) => i.orderId === first.order.id).map((i) => i.stationId)).toEqual([
      null,
      null,
    ]);
    expect(items.filter((i) => i.orderId !== first.order.id).map((i) => i.stationId)).toEqual([
      tandoor.id,
      tandoor.id,
    ]);
  });

  it('the kitchen display is for staff of the outlet', async () => {
    const { tenant, owner, branchId } = await kitchenSetup();
    const cook = await staff(tenant.id, 'kitchen_staff');
    expect((await cook.client.get(kitchenPath(branchId))).status).toBe(200);
    expect((await owner.get(kitchenPath(branchId, 'tandoor'))).status).toBe(422);
    expect((await owner.get(kitchenPath(branchId, crypto.randomUUID()))).status).toBe(404);
    const elsewhere = await outlet(owner);
    const otherCook = await staff(tenant.id, 'kitchen_staff', [elsewhere.branchId]);
    expect((await otherCook.client.get(kitchenPath(branchId))).status).toBe(404);
    const stranger = await tenantWithMember();
    expect((await stranger.client.get(kitchenPath(branchId))).status).toBe(404);
  });
});

describe('items move through the kitchen one step at a time', () => {
  it('cooks prepare, waiters serve, and the order and the guest follow along', async () => {
    const ctx = await kitchenSetup();
    const { tenant, owner, branchId } = ctx;
    const { phone, order, tikka, lassi } = await confirmedOrder(ctx);
    const cook = await staff(tenant.id, 'kitchen_staff');
    const waiter = await staff(tenant.id, 'waiter');

    // No skipping, and each step is for the right people.
    expect(
      (await cook.client.post(MOVE, { itemIds: [tikka], from: 'queued', to: 'ready' })).status,
    ).toBe(422);
    expect(
      (await waiter.client.post(MOVE, { itemIds: [tikka], from: 'queued', to: 'preparing' }))
        .status,
    ).toBe(403);
    const started = await cook.client.post(MOVE, {
      itemIds: [tikka, lassi],
      from: 'queued',
      to: 'preparing',
    });
    expect(started.status).toBe(200);
    expect(started.body?.data).toEqual({ changed: 2 });
    expect((await owner.get(`${T}/orders/${order.id}`)).body?.data.order.progress).toBe(
      'preparing',
    );

    await cook.client.post(MOVE, { itemIds: [lassi], from: 'preparing', to: 'ready' });
    const guestView = (await phone.get(`${G}/orders`)).body?.data.orders[0];
    expect(guestView.progress).toBe('partially_ready');
    expect(guestView.lines.map((l: { kitchenStatus: string }) => l.kitchenStatus)).toEqual([
      'preparing',
      'ready',
    ]);

    expect(
      (await cook.client.post(MOVE, { itemIds: [lassi], from: 'ready', to: 'served' })).status,
    ).toBe(403);
    expect(
      (await waiter.client.post(MOVE, { itemIds: [lassi], from: 'ready', to: 'served' })).status,
    ).toBe(200);
    await cook.client.post(MOVE, { itemIds: [tikka], from: 'preparing', to: 'ready' });
    expect((await owner.get(`${T}/orders/${order.id}`)).body?.data.order.progress).toBe('ready');
    // Served items leave the display.
    expect(itemsOf((await view(cook.client, branchId)).tickets).map((i) => i.id)).toEqual([tikka]);
    await waiter.client.post(MOVE, { itemIds: [tikka], from: 'ready', to: 'served' });
    expect((await owner.get(`${T}/orders/${order.id}`)).body?.data.order.progress).toBe('served');
    expect((await view(cook.client, branchId)).tickets).toEqual([]);

    const [row] = await db
      .select()
      .from(kitchenItems)
      .where(eq(kitchenItems.orderItemId, tikka))
      .all();
    expect(row).toMatchObject({ status: 'served', updatedByUserId: waiter.userId, version: 4 });
    expect(row!.startedAt).not.toBeNull();
    expect(row!.readyAt).toBeGreaterThanOrEqual(row!.startedAt!);
    expect(row!.servedAt).toBeGreaterThanOrEqual(row!.readyAt!);

    // Live: every step told the outlet and the table.
    const events = await db
      .select()
      .from(outboxEvents)
      .where(
        and(eq(outboxEvents.entityId, order.id), eq(outboxEvents.type, 'order.kitchen_updated')),
      )
      .orderBy(outboxEvents.createdAt)
      .all();
    expect(events).toHaveLength(5);
    expect(events[0]).toMatchObject({
      diningSessionId: order.diningSessionId,
      data: { number: order.number, tableCode: 'T1', to: 'preparing', items: 2 },
    });
  });

  it('a mistaken tap can be undone one step, and the later time is cleared', async () => {
    const ctx = await kitchenSetup();
    const { tenant } = ctx;
    const { tikka } = await confirmedOrder(ctx);
    const cook = await staff(tenant.id, 'kitchen_manager');
    await cook.client.post(MOVE, { itemIds: [tikka], from: 'queued', to: 'preparing' });
    await cook.client.post(MOVE, { itemIds: [tikka], from: 'preparing', to: 'ready' });
    await cook.client.post(MOVE, { itemIds: [tikka], from: 'ready', to: 'served' });
    expect(
      (await cook.client.post(MOVE, { itemIds: [tikka], from: 'served', to: 'ready' })).status,
    ).toBe(200);
    const read = async () =>
      (await db.select().from(kitchenItems).where(eq(kitchenItems.orderItemId, tikka)).get())!;
    expect(await read()).toMatchObject({ status: 'ready', servedAt: null });
    await cook.client.post(MOVE, { itemIds: [tikka], from: 'ready', to: 'preparing' });
    expect(await read()).toMatchObject({ status: 'preparing', readyAt: null, servedAt: null });
    await cook.client.post(MOVE, { itemIds: [tikka], from: 'preparing', to: 'queued' });
    expect(await read()).toMatchObject({ status: 'queued', startedAt: null });
    expect(
      (await cook.client.post(MOVE, { itemIds: [tikka], from: 'queued', to: 'served' })).status,
    ).toBe(422);
  });

  it('two people tapping at once make one change; a ticket moves all or nothing', async () => {
    const ctx = await kitchenSetup();
    const { tenant, owner } = ctx;
    const { tikka, lassi } = await confirmedOrder(ctx);
    const a = await staff(tenant.id, 'kitchen_staff');
    const b = await staff(tenant.id, 'kitchen_staff');
    const body = { itemIds: [tikka], from: 'queued', to: 'preparing' };
    const [x, y] = await Promise.all([a.client.post(MOVE, body), b.client.post(MOVE, body)]);
    expect([x.status, y.status].sort()).toEqual([200, 409]);
    const [row] = await db
      .select()
      .from(kitchenItems)
      .where(eq(kitchenItems.orderItemId, tikka))
      .all();
    expect(row?.version).toBe(2);

    // The lassi is still queued, the tikka is not: the whole move is refused.
    const mixed = await owner.post(MOVE, {
      itemIds: [tikka, lassi],
      from: 'queued',
      to: 'preparing',
    });
    expect(mixed.status).toBe(409);
    const lassiRow = await db
      .select()
      .from(kitchenItems)
      .where(eq(kitchenItems.orderItemId, lassi))
      .get();
    expect(lassiRow?.status).toBe('queued');
    const events = await db
      .select()
      .from(outboxEvents)
      .where(eq(outboxEvents.type, 'order.kitchen_updated'))
      .all();
    expect(
      events.filter((e) => e.data.to === 'preparing' && e.entityId === row?.orderId),
    ).toHaveLength(1);
  });

  it('items must exist in the caller’s outlets, and come from one outlet', async () => {
    const ctx = await kitchenSetup();
    const { tenant, owner } = ctx;
    const { tikka } = await confirmedOrder(ctx);
    expect(
      (await owner.post(MOVE, { itemIds: [crypto.randomUUID()], from: 'queued', to: 'preparing' }))
        .status,
    ).toBe(404);
    const elsewhere = await outlet(owner);
    const otherCook = await staff(tenant.id, 'kitchen_staff', [elsewhere.branchId]);
    expect(
      (await otherCook.client.post(MOVE, { itemIds: [tikka], from: 'queued', to: 'preparing' }))
        .status,
    ).toBe(404);
    const stranger = await tenantWithMember();
    expect(
      (await stranger.client.post(MOVE, { itemIds: [tikka], from: 'queued', to: 'preparing' }))
        .status,
    ).toBe(404);
    const far = await confirmedOrder({ ...ctx, branchId: elsewhere.branchId }, elsewhere.tokens[0]);
    const mixed = await owner.post(MOVE, {
      itemIds: [tikka, far.tikka],
      from: 'queued',
      to: 'preparing',
    });
    expect(mixed.status).toBe(422);
  });
});

describe('archiving a station', () => {
  it('waits until nothing is open there; its dishes then go to the default station', async () => {
    const ctx = await kitchenSetup();
    const { owner, branchId, bar, tandoor } = ctx;
    const { lassi } = await confirmedOrder(ctx);
    const busy = await owner.post(`${T}/stations/${bar.id}/archive`);
    expect(busy.status).toBe(409);
    for (const [from, to] of [
      ['queued', 'preparing'],
      ['preparing', 'ready'],
      ['ready', 'served'],
    ] as const) {
      await owner.post(MOVE, { itemIds: [lassi], from, to });
    }
    const archived = await owner.post(`${T}/stations/${bar.id}/archive`);
    expect(archived.status).toBe(200);
    expect(archived.body?.data.station).toMatchObject({ status: 'archived', isDefault: false });
    expect((await owner.post(`${T}/stations/${bar.id}/archive`)).status).toBe(409);
    expect((await owner.patch(`${T}/stations/${bar.id}`, { name: 'X' })).status).toBe(409);
    const list = (await owner.get(stationsPath(branchId))).body?.data;
    expect(list.routes).toEqual([]);
    expect(list.stations.map((s: { name: string }) => s.name)).toEqual(['Tandoor']);
    // The name is free again.
    await station(owner, branchId, 'Bar');

    const next = await confirmedOrder(ctx, ctx.tokens[1]);
    const items = itemsOf((await view(owner, branchId, tandoor.id)).tickets);
    expect(items.map((i) => i.id)).toContain(next.lassi);
  });
});

describe('the database keeps kitchen items consistent', () => {
  it('refuses missing times, a line queued twice and a station of another outlet', async () => {
    const ctx = await kitchenSetup();
    const { owner } = ctx;
    const { tikka } = await confirmedOrder(ctx);
    await expect(
      db
        .update(kitchenItems)
        .set({ status: 'preparing' })
        .where(eq(kitchenItems.orderItemId, tikka)),
    ).rejects.toThrow();
    await expect(
      db
        .update(kitchenItems)
        .set({ status: 'served', startedAt: 1, readyAt: 1, servedAt: 1 })
        .where(eq(kitchenItems.orderItemId, tikka)),
    ).rejects.toThrow();
    const row = (await db
      .select()
      .from(kitchenItems)
      .where(eq(kitchenItems.orderItemId, tikka))
      .get())!;
    await expect(db.insert(kitchenItems).values(row)).rejects.toThrow();
    const elsewhere = await outlet(owner);
    const far = await station(owner, elsewhere.branchId, 'Far');
    await expect(
      db.update(kitchenItems).set({ stationId: far.id }).where(eq(kitchenItems.orderItemId, tikka)),
    ).rejects.toThrow();
  });
});
