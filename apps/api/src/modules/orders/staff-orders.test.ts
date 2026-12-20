import { env } from 'cloudflare:workers';
import { and, eq } from 'drizzle-orm';
import { describe, expect, it } from 'vitest';
import { createDb } from '../../db/client';
import { auditLogs, kitchenItems, orders, outboxEvents } from '../../db/schema';
import type { TestClient } from '../../../test/helpers/http';
import { signIn } from '../../../test/helpers/tenants';
import { createUser } from '../../../test/helpers/users';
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

/**
 * Task 4.1: staff take an order at a table. The order is priced by the server like a
 * guest's, confirmed by the person who sends it, sent to the kitchen in the same batch, and
 * opens the table when nobody has.
 */

const db = createDb(env.DB);

async function tablesOf(client: TestClient, branchId: string) {
  const res = await client.get(`${T}/branches/${branchId}/tables`);
  expect(res.status).toBe(200);
  const tables = res.body?.data.tables as { id: string; code: string }[];
  const byCode = new Map(tables.map((t) => [t.code, t.id]));
  return { t1: byCode.get('T1') as string, t2: byCode.get('T2') as string };
}

function take(
  client: TestClient,
  tableId: string,
  body: unknown,
  idempotencyKey: string | null = key(),
) {
  return client.request(
    'POST',
    `${T}/tables/${tableId}/orders`,
    body,
    idempotencyKey === null ? {} : { 'idempotency-key': idempotencyKey },
  );
}

describe('staff take an order at a table', () => {
  it('opens the table, confirms the order as theirs and sends it to the kitchen', async () => {
    const { tenant, branchId, owner, menu } = await setup();
    const { t1 } = await tablesOf(owner, branchId);
    const waiter = await staff(tenant.id, 'waiter');

    const res = await take(waiter.client, t1, sampleOrder(menu));
    expect(res.status).toBe(201);
    expect(res.res.headers.get('cache-control')).toBe('no-store');
    const order = res.body?.data.order;
    expect(order).toMatchObject({
      status: 'confirmed',
      number: 1,
      guest: null,
      takenBy: { userId: waiter.userId },
      decidedBy: { userId: waiter.userId },
      confirmedAutomatically: false,
      table: { id: t1, code: 'T1' },
      totalMinor: sampleOrder(menu).expectedTotalMinor,
      progress: 'queued',
    });
    expect(order.decidedAt).toBe(order.placedAt);
    expect(order.lines).toHaveLength(2);

    // The table now has a sitting, and the order belongs to it.
    const open = await owner.get(`${T}/branches/${branchId}/dining-sessions`);
    const sessions = open.body?.data.sessions as { id: string; table: { id: string } }[];
    expect(sessions.filter((s) => s.table.id === t1).map((s) => s.id)).toEqual([
      order.diningSessionId,
    ]);

    const queued = await db
      .select()
      .from(kitchenItems)
      .where(eq(kitchenItems.orderId, order.id))
      .all();
    expect(queued).toHaveLength(2);
    expect(queued.every((k) => k.status === 'queued')).toBe(true);

    const audit = await db
      .select()
      .from(auditLogs)
      .where(and(eq(auditLogs.entityId, order.id), eq(auditLogs.action, 'order.taken')))
      .all();
    expect(audit).toHaveLength(1);
    expect(audit[0]?.actorUserId).toBe(waiter.userId);
    expect(audit[0]?.data).toMatchObject({
      tableCode: 'T1',
      openedTable: true,
    });

    const events = await db
      .select()
      .from(outboxEvents)
      .where(eq(outboxEvents.entityId, order.id))
      .all();
    expect(events.map((e) => e.type)).toEqual(['order.confirmed']);
  });

  it('adds to the sitting guests are in; they see it as taken by staff, without a name', async () => {
    const { tenant, branchId, owner, menu, tokens } = await setup();
    const { t1 } = await tablesOf(owner, branchId);
    const meera = await guest(tokens[0], 'Meera');
    const fromPhone = await place(meera, sampleOrder(menu));
    expect(fromPhone.status).toBe(201);
    const counter = await staff(tenant.id, 'counter');

    const res = await take(counter.client, t1, {
      lines: [{ itemId: menu.lassi, variantId: menu.lassiRegular, quantity: 2 }],
      expectedTotalMinor: 2 * 9900 + 990,
    });
    expect(res.status).toBe(201);
    const order = res.body?.data.order;
    expect(order.diningSessionId).toBe(fromPhone.body?.data.order.diningSessionId);
    // Phone and staff orders share the outlet's numbers.
    expect(order.number).toBe(2);
    expect(order.note).toBeNull();

    const seen = await meera.get(`${G}/orders`);
    const staffOrder = (seen.body?.data.orders as Record<string, unknown>[]).find(
      (o) => o.id === order.id,
    );
    expect(staffOrder).toMatchObject({ isYours: false, takenByStaff: true, guest: null });
    expect(staffOrder).not.toHaveProperty('takenBy');
    expect(staffOrder).not.toHaveProperty('decidedBy');
  });

  it('a retry with the same key returns the same order; a different order is refused', async () => {
    const { tenant, branchId, owner, menu } = await setup();
    const { t2 } = await tablesOf(owner, branchId);
    const waiter = await staff(tenant.id, 'waiter');
    const k = key();
    const first = await take(waiter.client, t2, sampleOrder(menu), k);
    const again = await take(waiter.client, t2, sampleOrder(menu), k);
    expect(first.status).toBe(201);
    expect(again.status).toBe(201);
    expect(again.res.headers.get('idempotent-replayed')).toBe('true');
    expect(again.body?.data.order.id).toBe(first.body?.data.order.id);

    const other = await take(waiter.client, t2, { ...sampleOrder(menu), note: 'Window' }, k);
    expect(other.status).toBe(409);
    const count = await db.select().from(orders).where(eq(orders.tableId, t2)).all();
    expect(count).toHaveLength(1);
  });

  it('needs a key and the total the screen showed', async () => {
    const { tenant, branchId, owner, menu } = await setup();
    const { t1 } = await tablesOf(owner, branchId);
    const waiter = await staff(tenant.id, 'waiter');
    expect((await take(waiter.client, t1, sampleOrder(menu), null)).status).toBe(400);
    const wrong = await take(waiter.client, t1, { ...sampleOrder(menu), expectedTotalMinor: 1 });
    expect(wrong.status).toBe(409);
    expect(wrong.body?.error.details).toMatchObject({
      totalMinor: sampleOrder(menu).expectedTotalMinor,
    });
    const empty = await take(waiter.client, t1, { lines: [], expectedTotalMinor: 0 });
    expect(empty.status).toBe(422);
    // Nothing was stored, and the table was not opened.
    expect(await db.select().from(orders).where(eq(orders.tableId, t1)).all()).toHaveLength(0);
  });

  it('is for staff who serve tables, in their own outlets', async () => {
    const { tenant, branchId, owner, menu } = await setup();
    const { t1 } = await tablesOf(owner, branchId);
    const cook = await staff(tenant.id, 'kitchen_staff');
    expect((await take(cook.client, t1, sampleOrder(menu))).status).toBe(403);
    const other = await outlet(owner);
    const elsewhere = await staff(tenant.id, 'waiter', [other.branchId]);
    expect((await take(elsewhere.client, t1, sampleOrder(menu))).status).toBe(404);
    expect((await take(owner, crypto.randomUUID(), sampleOrder(menu))).status).toBe(404);
  });

  it('refuses an archived table', async () => {
    const { branchId, owner, menu } = await setup();
    const { t2 } = await tablesOf(owner, branchId);
    expect((await owner.post(`${T}/tables/${t2}/archive`)).status).toBe(200);
    const res = await take(owner, t2, sampleOrder(menu));
    expect(res.status).toBe(409);
  });
});

describe('a waiter for orders staff take (D-225)', () => {
  const settingsPath = (branchId: string) => `${T}/branches/${branchId}/settings`;
  const dutyPath = (branchId: string) => `${T}/branches/${branchId}/duty`;

  it('assigns a waiter even when the outlet does not assign automatically and nobody is on duty', async () => {
    const { tenant, branchId, owner, menu } = await setup();
    const { t1 } = await tablesOf(owner, branchId);
    expect((await owner.put(settingsPath(branchId), { autoAssignWaiters: false })).status).toBe(
      200,
    );
    const waiter = await staff(tenant.id, 'waiter');
    const counter = await staff(tenant.id, 'counter');

    const res = await take(counter.client, t1, sampleOrder(menu));
    expect(res.status).toBe(201);
    // Nobody is on duty: the outlet's waiter is chosen before the owner.
    expect(res.body?.data.waiter).toEqual({
      membershipId: waiter.membershipId,
      displayName: expect.any(String),
    });
    const floor = await owner.get(`${T}/branches/${branchId}/floor`);
    const tile = (
      floor.body?.data.floor.floors as {
        tables: { table: { id: string }; waiter: { membershipId: string } | null }[];
      }[]
    )
      .flatMap((f) => f.tables)
      .find((t) => t.table.id === t1);
    expect(tile?.waiter?.membershipId).toBe(waiter.membershipId);
  });

  it('prefers an on-duty waiter and keeps a waiter someone chose by hand', async () => {
    const { tenant, branchId, owner, menu } = await setup();
    const { t1, t2 } = await tablesOf(owner, branchId);
    const offDuty = await staff(tenant.id, 'waiter');
    const onDuty = await staff(tenant.id, 'waiter');
    const counter = await staff(tenant.id, 'counter');
    expect((await onDuty.client.put(dutyPath(branchId), { onDuty: true })).status).toBe(200);

    const first = await take(counter.client, t1, sampleOrder(menu));
    expect(first.body?.data.waiter?.membershipId).toBe(onDuty.membershipId);

    expect(
      (
        await owner.put(`${T}/tables/${t2}/assignment`, {
          waiterMembershipId: offDuty.membershipId,
        })
      ).status,
    ).toBe(200);
    const second = await take(counter.client, t2, sampleOrder(menu));
    expect(second.body?.data.waiter?.membershipId).toBe(offDuty.membershipId);
  });
});

describe('the Super Admin reads an order from the activity log', () => {
  it('only as a Super Admin, and only within the restaurant named in the path', async () => {
    const { tenant, branchId, owner, menu } = await setup();
    const other = await setup();
    const { t1 } = await tablesOf(owner, branchId);
    const order = (await take(owner, t1, sampleOrder(menu))).body?.data.order;

    const admin = await createUser({ platformRole: 'super_admin' });
    const client = await signIn(admin.email, admin.password);
    const read = await client.get(`/api/v1/platform/tenants/${tenant.id}/orders/${order.id}`);
    expect(read.status).toBe(200);
    expect(read.body?.data.order).toMatchObject({ id: order.id, number: order.number });
    expect(read.body?.data.order.lines).toHaveLength(2);

    // Another restaurant's id in the path does not reach this order.
    expect(
      (await client.get(`/api/v1/platform/tenants/${other.tenant.id}/orders/${order.id}`)).status,
    ).toBe(404);
    // Restaurant staff cannot use the platform route.
    expect(
      (await owner.get(`/api/v1/platform/tenants/${tenant.id}/orders/${order.id}`)).status,
    ).toBe(403);
  });
});
