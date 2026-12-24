import { env } from 'cloudflare:workers';
import {
  TABLE_CLOSED_HOLD_MS,
  type FloorTableDto,
  type FloorViewDto,
  type OrderDto,
} from '@dinegrid/shared';
import { eq } from 'drizzle-orm';
import { describe, expect, it } from 'vitest';
import { createDb } from '../../db/client';
import { auditLogs, diningSessions, diningTables } from '../../db/schema';
import type { TestClient } from '../../../test/helpers/http';
import { open, received } from '../../../test/helpers/live';
import {
  billSitting,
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

/** Task 3.5: every table's status, worked out on the server, on a floor view. */

const db = createDb(env.DB);
const floorPath = (branchId: string) => `${T}/branches/${branchId}/floor`;

async function floor(client: TestClient, branchId: string) {
  const res = await client.get(floorPath(branchId));
  expect(res.status).toBe(200);
  return res.body?.data.floor as FloorViewDto;
}

async function table(client: TestClient, branchId: string, code: string) {
  const view = await floor(client, branchId);
  const found = view.floors.flatMap((f) => f.tables).find((t) => t.table.code === code);
  if (!found) throw new Error(`no table ${code}`);
  return found;
}

const status = async (client: TestClient, branchId: string, code: string) =>
  (await table(client, branchId, code)).status;

async function sittingOf(branchId: string, code: string) {
  const t = await db.select().from(diningTables).where(eq(diningTables.code, code)).all();
  const id = t.find((r) => r.branchId === branchId)?.id;
  return db
    .select()
    .from(diningSessions)
    .where(eq(diningSessions.tableId, id ?? ''))
    .all();
}

describe('the table status engine', () => {
  it('follows a table from free to closed and back to free', async () => {
    const { owner, branchId, tokens, menu } = await setup();
    const start = await floor(owner, branchId);
    expect(start.floors).toHaveLength(1);
    expect(start.floors[0]?.tables.map((t) => [t.table.code, t.status])).toEqual([
      ['T1', 'free'],
      ['T2', 'free'],
    ]);
    expect(start.counts).toEqual({
      free: 2,
      seated: 0,
      ordered: 0,
      served: 0,
      bill_requested: 0,
      closed: 0,
    });
    expect(start.nextChangeAt).toBeNull();

    // Guests join: seated.
    const meera = await guest(tokens[0], 'Meera');
    await guest(tokens[0]);
    const seated = await table(owner, branchId, 'T1');
    expect(seated).toMatchObject({ status: 'seated', sitting: { guests: 2 }, waiterCalled: false });

    // An order waiting for staff, then in the kitchen: ordered. A turned-down one does not count.
    const first = (await place(meera, sampleOrder(menu), key())).body?.data.order as OrderDto;
    expect(await status(owner, branchId, 'T1')).toBe('ordered');
    expect((await table(owner, branchId, 'T1')).orders).toEqual({
      waiting: 1,
      in_kitchen: 0,
      ready: 0,
      served: 0,
    });
    await owner.post(`${T}/orders/${first.id}/reject`, { reason: 'Sold out' });
    expect(await status(owner, branchId, 'T1')).toBe('seated');
    const order = (await place(meera, sampleOrder(menu), key())).body?.data.order as OrderDto;
    await owner.post(`${T}/orders/${order.id}/confirm`);
    expect((await table(owner, branchId, 'T1')).orders.in_kitchen).toBe(1);
    const itemIds = order.lines.map((l) => l.id);
    const move = (from: string, to: string) =>
      owner.post(`${T}/kitchen/items/move`, { itemIds, from, to });
    expect((await move('queued', 'preparing')).status).toBe(200);
    expect((await move('preparing', 'ready')).status).toBe(200);
    expect(await table(owner, branchId, 'T1')).toMatchObject({
      status: 'ordered',
      orders: { ready: 1 },
    });
    // Everything served: served.
    expect((await move('ready', 'served')).status).toBe(200);
    expect(await status(owner, branchId, 'T1')).toBe('served');

    // A call shows on the table; the bill comes before everything else while it is open.
    await meera.post(`${G}/assistance`, { kind: 'call_waiter' });
    expect(await table(owner, branchId, 'T1')).toMatchObject({
      status: 'served',
      waiterCalled: true,
    });
    const bill = (await meera.post(`${G}/assistance`, { kind: 'bill' })).body?.data.request;
    expect(await status(owner, branchId, 'T1')).toBe('bill_requested');
    await owner.post(`${T}/assistance/${bill.id}/acknowledge`);
    expect(await status(owner, branchId, 'T1')).toBe('bill_requested');
    await owner.post(`${T}/assistance/${bill.id}/resolve`);
    expect(await status(owner, branchId, 'T1')).toBe('served');
    // A new order after the bill was settled makes it ordered again.
    await place(meera, sampleOrder(menu), key());
    expect(await status(owner, branchId, 'T1')).toBe('ordered');

    // Staff close the table: closed for a while, then free.
    const [sitting] = await sittingOf(branchId, 'T1');
    await billSitting(owner, sitting?.id ?? ''); // a table closes only once billed (D-226)
    expect((await owner.post(`${T}/dining-sessions/${sitting?.id}/close`)).status).toBe(200);
    const closed = await floor(owner, branchId);
    const t1 = closed.floors[0]?.tables.find((t) => t.table.code === 'T1') as FloorTableDto;
    expect(t1).toMatchObject({ status: 'closed', sitting: null, waiterCalled: false });
    expect(t1.freeAt).toBe((t1.closedAt ?? 0) + TABLE_CLOSED_HOLD_MS);
    expect(closed.nextChangeAt).toBe(t1.freeAt);
    expect(closed.counts).toMatchObject({ closed: 1, free: 1 });
    // As if the hold has passed.
    const old = Date.now() - TABLE_CLOSED_HOLD_MS - 1000;
    await db
      .update(diningSessions)
      .set({ openedAt: old - 1000, lastActivityAt: old - 1000, closedAt: old })
      .where(eq(diningSessions.id, sitting?.id ?? ''))
      .run();
    expect(await table(owner, branchId, 'T1')).toMatchObject({
      status: 'free',
      closedAt: null,
      freeAt: null,
    });
    // New guests start a new sitting: seated again.
    await guest(tokens[0]);
    expect(await status(owner, branchId, 'T1')).toBe('seated');
  });

  it('shows each table’s waiter, leaves out archived tables, and is per outlet', async () => {
    const { owner, tenant, branchId, tokens } = await setup();
    const waiter = await staff(tenant.id, 'waiter', [branchId]);
    const t1 = (await table(owner, branchId, 'T1')).table.id;
    await owner.put(`${T}/tables/${t1}/assignment`, { waiterMembershipId: waiter.membershipId });
    expect((await table(owner, branchId, 'T1')).waiter?.membershipId).toBe(waiter.membershipId);
    await guest(tokens[1]);
    const t2 = (await table(owner, branchId, 'T2')).table.id;
    expect((await owner.post(`${T}/tables/${t2}/archive`)).status).toBe(200);
    const view = await floor(owner, branchId);
    expect(view.floors[0]?.tables.map((t) => t.table.code)).toEqual(['T1']);

    // Everyone who sees the outlet sees its floor, kitchen staff included.
    const cook = await staff(tenant.id, 'kitchen_staff', [branchId]);
    expect((await floor(cook.client, branchId)).floors[0]?.tables).toHaveLength(1);
    const elsewhere = await outlet(owner);
    const outsider = await staff(tenant.id, 'waiter', [elsewhere.branchId]);
    expect((await outsider.client.get(floorPath(branchId))).status).toBe(404);
    const stranger = await tenantWithMember();
    expect((await stranger.client.get(floorPath(branchId))).status).toBe(404);
    expect((await owner.get(floorPath('not-an-id'))).status).toBe(404);
    // The other outlet's floor is its own.
    const other = await floor(owner, elsewhere.branchId);
    expect(other.floors[0]?.tables.map((t) => t.status)).toEqual(['free', 'free']);
  });

  it('every staff screen hears when a call or bill request changes a table', async () => {
    const { owner, tenant, branchId, tokens } = await setup();
    const waiter = await staff(tenant.id, 'waiter', [branchId]);
    const t1 = (await table(owner, branchId, 'T1')).table.id;
    await owner.put(`${T}/tables/${t1}/assignment`, { waiterMembershipId: waiter.membershipId });
    const ownerLive = await open(owner, `/api/v1/realtime/branches/${branchId}`);
    const phone = await guest(tokens[0]);
    await phone.post(`${G}/assistance`, { kind: 'call_waiter' });
    // The call itself goes to the table's waiter only; the floor change goes to everyone.
    expect((await received(ownerLive, 'table.updated'))?.data).toEqual({ tableCode: 'T1' });
    expect(await status(owner, branchId, 'T1')).toBe('seated');
    expect((await table(owner, branchId, 'T1')).waiterCalled).toBe(true);
  });
});

describe('arranging the tables of a floor (D-229)', () => {
  const layout = (branchId: string, floorId: string) =>
    `${T}/branches/${branchId}/floors/${floorId}/layout`;

  it('saves positions, shows them on the floor view and logs the change', async () => {
    const s = await setup();
    const before = await floor(s.owner, s.branchId);
    const f = before.floors[0];
    const t = f?.tables[0]?.table;
    if (!f || !t) throw new Error('no table');
    expect(t.position).toBeNull();
    expect(f.arrangedAt).toBeNull();

    const res = await s.owner.put(layout(s.branchId, f.id), {
      tables: [{ id: t.id, x: 0, y: 1000 }],
    });
    expect(res.status).toBe(200);
    const after = (await floor(s.owner, s.branchId)).floors[0];
    expect(after?.arrangedAt).toBeGreaterThan(0);
    expect(after?.tables.find((x) => x.table.id === t.id)?.table.position).toEqual({
      x: 0,
      y: 1000,
    });
    // Tables left out keep their (missing) place.
    for (const x of after?.tables ?? []) {
      if (x.table.id !== t.id) expect(x.table.position).toBeNull();
    }
    const logged = await db.select().from(auditLogs).where(eq(auditLogs.entityId, f.id)).all();
    expect(logged.map((l) => l.action)).toContain('floor.arranged');
  });

  it('refuses positions off the plan, a table listed twice and an empty list', async () => {
    const s = await setup();
    const f = (await floor(s.owner, s.branchId)).floors[0];
    const id = f?.tables[0]?.table.id ?? '';
    const url = layout(s.branchId, f?.id ?? '');
    for (const tables of [
      [{ id, x: -1, y: 0 }],
      [{ id, x: 0, y: 1001 }],
      [{ id, x: 1.5, y: 0 }],
      [
        { id, x: 1, y: 1 },
        { id, x: 2, y: 2 },
      ],
      [],
    ]) {
      expect((await s.owner.put(url, { tables })).status).toBe(422);
    }
  });

  it('saves nothing when a table is not on that floor', async () => {
    const s = await setup();
    const other = await setup();
    const f = (await floor(s.owner, s.branchId)).floors[0];
    const mine = f?.tables[0]?.table.id ?? '';
    const theirs = (await floor(other.owner, other.branchId)).floors[0]?.tables[0]?.table.id ?? '';
    const res = await s.owner.put(layout(s.branchId, f?.id ?? ''), {
      tables: [
        { id: mine, x: 10, y: 10 },
        { id: theirs, x: 10, y: 10 },
      ],
    });
    expect(res.status).toBe(409);
    expect((await floor(s.owner, s.branchId)).floors[0]?.tables[0]?.table.position).toBeNull();
    expect(
      (await floor(other.owner, other.branchId)).floors[0]?.tables[0]?.table.position,
    ).toBeNull();
  });

  it('needs table.manage, in the floor’s own outlet and restaurant', async () => {
    const s = await setup();
    const other = await setup();
    const f = (await floor(s.owner, s.branchId)).floors[0];
    const body = { tables: [{ id: f?.tables[0]?.table.id ?? '', x: 1, y: 1 }] };
    const url = layout(s.branchId, f?.id ?? '');
    const waiter = await staff(s.tenant.id, 'waiter', [s.branchId]);
    expect((await waiter.client.put(url, body)).status).toBe(403);
    expect((await other.owner.put(url, body)).status).toBe(404);
    const second = await outlet(s.owner);
    expect((await s.owner.put(layout(second.branchId, f?.id ?? ''), body)).status).toBe(404);
  });

  it('forgets a table’s place when it moves to another floor', async () => {
    const s = await setup();
    const f = (await floor(s.owner, s.branchId)).floors[0];
    const id = f?.tables[0]?.table.id ?? '';
    await s.owner.put(layout(s.branchId, f?.id ?? ''), { tables: [{ id, x: 5, y: 5 }] });
    const made = await s.owner.post(`${T}/branches/${s.branchId}/floors`, { name: 'Terrace' });
    await s.owner.patch(`${T}/tables/${id}`, { floorId: made.body?.data.floor.id });
    const all = (await floor(s.owner, s.branchId)).floors.flatMap((x) => x.tables);
    expect(all.find((x) => x.table.id === id)?.table.position).toBeNull();
  });
});
