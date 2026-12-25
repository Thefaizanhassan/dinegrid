import { env } from 'cloudflare:workers';
import { dayStartIst } from '@dinegrid/shared';
import { and, eq } from 'drizzle-orm';
import { describe, expect, it } from 'vitest';
import { createDb } from '../../db/client';
import { auditLogs, branchSettings, orders, outboxEvents } from '../../db/schema';
import { manualClock } from '../../../test/helpers/clock';
import { testClient } from '../../../test/helpers/http';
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
import { addMember, signIn, tenantWithMember } from '../../../test/helpers/tenants';
import { createUser } from '../../../test/helpers/users';

/**
 * Task 3.2: the outlet setting that decides whether staff confirm phone orders, automatic
 * confirmation when it is off, and the counter screen's summary.
 */

const db = createDb(env.DB);
const DAY_MS = 86_400_000;
const settingsPath = (branchId: string) => `${T}/branches/${branchId}/settings`;
const counterPath = (branchId: string) => `${T}/branches/${branchId}/counter`;

describe('outlet settings', () => {
  it('start with staff confirming orders, for everyone who can see the outlet', async () => {
    const { tenant, branchId } = await setup();
    const waiter = await staff(tenant.id, 'waiter');
    const res = await waiter.client.get(settingsPath(branchId));
    expect(res.status).toBe(200);
    expect(res.res.headers.get('cache-control')).toBe('no-store');
    expect(res.body?.data.settings).toEqual({
      branchId,
      orderConfirmation: 'staff',
      autoAssignWaiters: true,
      staffAlerts: 'assigned',
      upiQrOnBills: true,
      locationOrdering: false,
      location: null,
      orderRadiusM: 200,
      updatedAt: null,
      updatedBy: null,
    });
  });

  it('the owner turns automatic confirmation on and off; each change is audited once', async () => {
    const { owner, user, branchId } = await setup();
    const on = await owner.put(settingsPath(branchId), { orderConfirmation: 'auto' });
    expect(on.status).toBe(200);
    expect(on.body?.data.settings).toMatchObject({
      orderConfirmation: 'auto',
      updatedBy: { userId: user.id },
    });
    expect(on.body?.data.settings.updatedAt).toEqual(expect.any(Number));
    // Saving the value in force changes nothing.
    const again = await owner.put(settingsPath(branchId), { orderConfirmation: 'auto' });
    expect(again.status).toBe(200);
    expect(again.body?.data.settings.updatedAt).toBe(on.body?.data.settings.updatedAt);
    expect((await owner.put(settingsPath(branchId), { orderConfirmation: 'staff' })).status).toBe(
      200,
    );
    const audit = await db
      .select()
      .from(auditLogs)
      .where(and(eq(auditLogs.entityId, branchId), eq(auditLogs.action, 'branch.settings_updated')))
      .orderBy(auditLogs.createdAt)
      .all();
    expect(audit).toHaveLength(2);
    expect(audit.map((a) => a.data)).toEqual([
      { changes: { orderConfirmation: { from: 'staff', to: 'auto' } } },
      { changes: { orderConfirmation: { from: 'auto', to: 'staff' } } },
    ]);
    expect(audit[0]?.actorUserId).toBe(user.id);
    expect((await owner.get(settingsPath(branchId))).body?.data.settings.orderConfirmation).toBe(
      'staff',
    );
  });

  it('checks what is sent', async () => {
    const { owner, branchId } = await setup();
    for (const body of [
      {},
      { orderConfirmation: 'sometimes' },
      { orderConfirmation: 'auto', x: 1 },
    ]) {
      expect((await owner.put(settingsPath(branchId), body)).status).toBe(422);
    }
  });

  it("only managers of the outlet change them; others' outlets answer 404", async () => {
    const { tenant, owner, branchId } = await setup();
    const manager = await staff(tenant.id, 'branch_manager', [branchId]);
    expect(
      (await manager.client.put(settingsPath(branchId), { orderConfirmation: 'auto' })).status,
    ).toBe(200);
    for (const role of ['counter', 'waiter', 'kitchen_staff', 'accountant'] as const) {
      const member = await staff(tenant.id, role);
      expect((await member.client.get(settingsPath(branchId))).status).toBe(200);
      expect(
        (await member.client.put(settingsPath(branchId), { orderConfirmation: 'staff' })).status,
      ).toBe(403);
    }
    const elsewhere = await outlet(owner);
    const otherManager = await staff(tenant.id, 'branch_manager', [elsewhere.branchId]);
    expect((await otherManager.client.get(settingsPath(branchId))).status).toBe(404);
    expect(
      (await otherManager.client.put(settingsPath(branchId), { orderConfirmation: 'staff' }))
        .status,
    ).toBe(404);
    const stranger = await tenantWithMember();
    expect((await stranger.client.get(settingsPath(branchId))).status).toBe(404);
    expect(
      (await stranger.client.put(settingsPath(branchId), { orderConfirmation: 'staff' })).status,
    ).toBe(404);
    expect((await owner.get(settingsPath('not-an-id'))).status).toBe(404);
  });

  it('cannot be changed on an archived outlet', async () => {
    const { owner, branchId } = await setup();
    expect((await owner.post(`${T}/branches/${branchId}/archive`)).status).toBe(200);
    expect((await owner.put(settingsPath(branchId), { orderConfirmation: 'auto' })).status).toBe(
      409,
    );
  });
});

describe('automatic confirmation', () => {
  it('stores orders as confirmed by nobody when the outlet does not ask staff', async () => {
    const { owner, branchId, tokens, menu } = await setup();
    await owner.put(settingsPath(branchId), { orderConfirmation: 'auto' });
    const phone = await guest(tokens[0], 'Meera');
    const res = await place(phone, sampleOrder(menu));
    expect(res.status).toBe(201);
    const order = res.body?.data.order;
    expect(order).toMatchObject({ status: 'confirmed', confirmedAutomatically: true });
    expect(order.decidedAt).toBe(order.placedAt);

    const seen = (await owner.get(`${T}/orders/${order.id}`)).body?.data.order;
    expect(seen).toMatchObject({
      status: 'confirmed',
      confirmedAutomatically: true,
      decidedBy: null,
    });
    expect((await owner.post(`${T}/orders/${order.id}/confirm`)).status).toBe(409);
    expect(
      (await owner.post(`${T}/orders/${order.id}/reject`, { reason: 'Too late' })).status,
    ).toBe(409);
    expect((await owner.get(`${T}/branches/${branchId}/orders`)).body?.data.orders).toEqual([]);

    const [event] = await db
      .select()
      .from(outboxEvents)
      .where(and(eq(outboxEvents.entityId, order.id), eq(outboxEvents.type, 'order.placed')))
      .all();
    expect(event!.data).toMatchObject({ number: 1, tableCode: 'T1', autoConfirmed: 1 });
    // No decision was taken by anyone, so nothing is audited as one.
    const audit = await db.select().from(auditLogs).where(eq(auditLogs.entityId, order.id)).all();
    expect(audit).toEqual([]);
  });

  it('staff confirmation stays the default, and orders already waiting keep waiting', async () => {
    const { owner, branchId, tokens, menu } = await setup();
    const phone = await guest(tokens[0]);
    const first = (await place(phone, sampleOrder(menu))).body?.data.order;
    expect(first).toMatchObject({ status: 'placed', confirmedAutomatically: false });
    const [event] = await db
      .select()
      .from(outboxEvents)
      .where(and(eq(outboxEvents.entityId, first.id), eq(outboxEvents.type, 'order.placed')))
      .all();
    expect(event!.data).toMatchObject({ autoConfirmed: 0 });

    await owner.put(settingsPath(branchId), { orderConfirmation: 'auto' });
    const second = (await place(phone, sampleOrder(menu), key())).body?.data.order;
    expect(second.status).toBe('confirmed');
    expect((await owner.get(`${T}/orders/${first.id}`)).body?.data.order.status).toBe('placed');
    const confirmed = await owner.post(`${T}/orders/${first.id}/confirm`);
    expect(confirmed.body?.data.order).toMatchObject({
      status: 'confirmed',
      confirmedAutomatically: false,
    });

    await owner.put(settingsPath(branchId), { orderConfirmation: 'staff' });
    expect((await place(phone, sampleOrder(menu), key())).body?.data.order.status).toBe('placed');
    // The guest's list shows every order with its state.
    const mine = (await phone.get(`${G}/orders`)).body?.data.orders;
    expect(mine.map((o: { status: string }) => o.status).sort()).toEqual([
      'confirmed',
      'confirmed',
      'placed',
    ]);
  });

  it("one outlet's setting does not touch another's orders", async () => {
    const { owner, branchId, menu } = await setup();
    const other = await outlet(owner);
    await owner.put(settingsPath(branchId), { orderConfirmation: 'auto' });
    const phone = await guest(other.tokens[0]);
    expect((await place(phone, sampleOrder(menu))).body?.data.order.status).toBe('placed');
  });

  it('the database refuses an automatic decision that names a person or is still waiting', async () => {
    const { owner, user, branchId, tokens, menu } = await setup();
    await owner.put(settingsPath(branchId), { orderConfirmation: 'auto' });
    const phone = await guest(tokens[0]);
    const order = (await place(phone, sampleOrder(menu))).body?.data.order;
    await expect(
      db.update(orders).set({ decidedByUserId: user.id }).where(eq(orders.id, order.id)),
    ).rejects.toThrow();
    await expect(
      db.update(orders).set({ status: 'placed', decidedAt: null }).where(eq(orders.id, order.id)),
    ).rejects.toThrow();
    await expect(
      db
        .update(orders)
        .set({ decidedAt: order.placedAt + 1 })
        .where(eq(orders.id, order.id)),
    ).rejects.toThrow();
    await expect(
      db
        .update(orders)
        .set({ status: 'rejected', rejectReason: 'No' })
        .where(eq(orders.id, order.id)),
    ).rejects.toThrow();
    // A settings row needs a known confirmation mode.
    await expect(
      db
        .update(branchSettings)
        // @ts-expect-error not a mode
        .set({ orderConfirmation: 'sometimes' })
        .where(eq(branchSettings.branchId, branchId)),
    ).rejects.toThrow();
  });
});

describe('the counter screen', () => {
  it("shows waiting orders oldest first and today's numbers in India time", async () => {
    const { tenant, owner, branchId, tokens, menu } = await setup();
    // Tomorrow's midnight in India, so the clock never runs behind rows the test made.
    const midnight = dayStartIst(Date.now()) + DAY_MS;
    const clock = manualClock(midnight - 120_000);
    const user = await createUser();
    await addMember(tenant.id, user.id, { role: 'counter', allBranches: true });
    const desk = await signIn(user.email, user.password, testClient({ clock }));

    const join = async (token: string) => {
      const phone = testClient({ clock });
      expect((await phone.post(`${G}/session`, { qrToken: token })).status).toBe(200);
      return phone;
    };
    const t1 = await join(tokens[0]);
    clock.set(midnight - 60_000);
    const late = (await place(t1, sampleOrder(menu))).body?.data.order; // yesterday
    clock.set(midnight + 60_000);
    const t2 = await join(tokens[1]);
    const early = (await place(t2, sampleOrder(menu))).body?.data.order;
    clock.set(midnight + 90_000);
    const turnedDown = (await place(t2, sampleOrder(menu), key())).body?.data.order;
    expect(
      (await desk.post(`${T}/orders/${turnedDown.id}/reject`, { reason: 'Out of paneer' })).status,
    ).toBe(200);
    clock.set(midnight + 120_000);
    const done = (await place(t1, sampleOrder(menu), key())).body?.data.order;
    expect((await desk.post(`${T}/orders/${done.id}/confirm`)).status).toBe(200);

    clock.set(midnight + 3_600_000);
    const res = await desk.get(counterPath(branchId));
    expect(res.status).toBe(200);
    expect(res.res.headers.get('cache-control')).toBe('no-store');
    const counter = res.body?.data.counter;
    expect(counter.orderConfirmation).toBe('staff');
    expect(counter.waiting.map((o: { id: string }) => o.id)).toEqual([late.id, early.id]);
    expect(counter.waiting[0]).toMatchObject({ table: { code: 'T1' }, status: 'placed' });
    expect(counter.today).toEqual({
      orders: 3,
      confirmed: 1,
      confirmedAutomatically: 0,
      rejected: 1,
      cancelled: 0,
      fromPlatforms: 0,
    });
    expect(counter.openTables).toBe(2);
    expect(JSON.stringify(res.body)).not.toContain(tenant.id);

    // Automatic confirmation shows in the numbers, and nothing waits.
    expect((await owner.put(settingsPath(branchId), { orderConfirmation: 'auto' })).status).toBe(
      200,
    );
    await place(t2, sampleOrder(menu), key());
    const after = (await desk.get(counterPath(branchId))).body?.data.counter;
    expect(after.orderConfirmation).toBe('auto');
    expect(after.waiting).toHaveLength(2);
    expect(after.today).toMatchObject({ orders: 4, confirmed: 2, confirmedAutomatically: 1 });
  });

  it('is for staff of the outlet only', async () => {
    const { tenant, owner, branchId } = await setup();
    const kitchen = await staff(tenant.id, 'kitchen_staff');
    expect((await kitchen.client.get(counterPath(branchId))).status).toBe(200);
    const elsewhere = await outlet(owner);
    const otherCounter = await staff(tenant.id, 'counter', [elsewhere.branchId]);
    expect((await otherCounter.client.get(counterPath(branchId))).status).toBe(404);
    const stranger = await tenantWithMember();
    expect((await stranger.client.get(counterPath(branchId))).status).toBe(404);
    expect((await testClient().get(counterPath(branchId))).status).toBe(401);
  });
});
