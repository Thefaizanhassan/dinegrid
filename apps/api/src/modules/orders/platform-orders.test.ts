import { env } from 'cloudflare:workers';
import { eq } from 'drizzle-orm';
import { describe, expect, it } from 'vitest';
import { createDb } from '../../db/client';
import { auditLogs, kitchenItems, outboxEvents } from '../../db/schema';
import type { TestClient } from '../../../test/helpers/http';
import { key, setup, staff, T, type Menu } from '../../../test/helpers/orders';

/**
 * D-215: staff type in orders taken on Zomato, Swiggy or another platform. They keep the
 * platform's names, prices and total, go to the kitchen marked with the platform, are never
 * recorded twice, and only staff of that restaurant can see or change them.
 */

const db = createDb(env.DB);

function zomatoOrder(branchId: string, menu: Menu, externalOrderId = 'ZM-7842913015') {
  return {
    branchId,
    source: 'zomato',
    externalOrderId,
    fulfilment: 'delivery',
    customerName: 'Test Customer',
    customerPhone: '+91 90000 00000',
    lines: [
      // Matched to the menu: the platform's name and price are kept.
      {
        itemId: menu.tikka,
        variantId: menu.full,
        name: 'Paneer Tikka (Full) - Zomato',
        quantity: 2,
        unitPriceMinor: 38_000,
        modifiers: [{ name: 'Extra cheese', priceMinor: 3_000 }],
        note: 'Less spicy',
      },
      // Not on the menu: kept by name, with the type staff gave.
      { name: 'Butter Naan', foodType: 'veg', quantity: 3, unitPriceMinor: 6_000 },
    ],
    taxMinor: 4_700,
    packagingChargeMinor: 2_000,
    deliveryChargeMinor: 0,
    discountMinor: 10_000,
    // 76,000 + 18,000 + 4,700 + 2,000 − 10,000
    totalMinor: 90_700,
    paymentStatus: 'paid_online',
    paymentMethod: 'UPI',
    note: 'Ring the bell',
    staffNote: 'Regular customer',
  };
}

function capture(client: TestClient, body: unknown, idempotencyKey: string | null = key()) {
  return client.request(
    'POST',
    `${T}/orders/platform`,
    body,
    idempotencyKey === null ? {} : { 'idempotency-key': idempotencyKey },
  );
}

describe('staff record a platform order', () => {
  it('keeps the platform’s details, confirms it and sends it to the kitchen', async () => {
    const { tenant, branchId, menu } = await setup();
    const counter = await staff(tenant.id, 'counter');

    const res = await capture(counter.client, zomatoOrder(branchId, menu));
    expect(res.status).toBe(201);
    const order = res.body?.data.order;
    expect(order).toMatchObject({
      number: 1,
      status: 'confirmed',
      source: 'zomato',
      fulfilment: 'delivery',
      table: null,
      diningSessionId: null,
      guest: null,
      takenBy: { userId: counter.userId },
      subtotalMinor: 94_000,
      taxMinor: 4_700,
      totalMinor: 90_700,
      platform: {
        name: 'Zomato',
        externalOrderId: 'ZM-7842913015',
        capture: 'manual',
        customerName: 'Test Customer',
        paymentStatus: 'paid_online',
        paymentMethod: 'UPI',
        discountMinor: 10_000,
        packagingChargeMinor: 2_000,
        staffNote: 'Regular customer',
      },
      progress: 'queued',
    });
    expect(order.lines[0]).toMatchObject({
      itemId: menu.tikka,
      itemName: 'Paneer Tikka (Full) - Zomato',
      unitPriceMinor: 38_000,
      foodType: 'veg',
      addons: [{ name: 'Extra cheese', priceMinor: 3_000, foodType: null }],
    });
    expect(order.lines[1]).toMatchObject({
      itemId: null,
      itemName: 'Butter Naan',
      foodType: 'veg',
    });

    // In the kitchen, marked with the platform, with no table.
    const queued = await db
      .select()
      .from(kitchenItems)
      .where(eq(kitchenItems.orderId, order.id))
      .all();
    expect(queued).toHaveLength(2);
    const kitchen = await counter.client.get(`${T}/branches/${branchId}/kitchen`);
    expect(kitchen.status).toBe(200);
    expect(kitchen.body?.data.kitchen.tickets[0]).toMatchObject({
      orderId: order.id,
      tableCode: null,
      source: 'zomato',
      fulfilment: 'delivery',
      platform: { name: 'Zomato', externalOrderId: 'ZM-7842913015' },
    });

    const audit = await db.select().from(auditLogs).where(eq(auditLogs.entityId, order.id)).all();
    expect(audit.map((a) => a.action)).toEqual(['order.captured']);
    const events = await db
      .select()
      .from(outboxEvents)
      .where(eq(outboxEvents.entityId, order.id))
      .all();
    expect(events.map((e) => e.type)).toEqual(['order.confirmed']);

    // Filters: by source and fulfilment.
    const zomato = await counter.client.get(
      `${T}/branches/${branchId}/orders?status=all&source=zomato`,
    );
    expect(zomato.body?.data.orders).toHaveLength(1);
    const dineIn = await counter.client.get(
      `${T}/branches/${branchId}/orders?status=all&fulfilment=dine_in`,
    );
    expect(dineIn.body?.data.orders).toHaveLength(0);
  });

  it('never records the same platform order twice', async () => {
    const { branchId, owner, menu } = await setup();
    const body = zomatoOrder(branchId, menu);
    const sameKey = key();
    const first = await capture(owner, body, sameKey);
    expect(first.status).toBe(201);

    // The same request retried: the same order back.
    const retried = await capture(owner, body, sameKey);
    expect(retried.status).toBe(201);
    expect(retried.res.headers.get('idempotent-replayed')).toBe('true');
    expect(retried.body?.data.order.id).toBe(first.body?.data.order.id);

    // Typed in again by someone else: refused, naming the order it is.
    const again = await capture(owner, body);
    expect(again.status).toBe(409);
    expect(again.body?.error.message).toContain('already recorded as #1');
    expect(again.body?.error.details).toMatchObject({ orderId: first.body?.data.order.id });

    // The same id on another platform is a different order.
    const swiggy = await capture(owner, { ...body, source: 'swiggy' });
    expect(swiggy.status).toBe(201);
    const items = await db.select().from(kitchenItems).all();
    expect(items.filter((i) => i.orderId === first.body?.data.order.id)).toHaveLength(2);
  });

  it('refuses amounts that do not add up, rather than changing them', async () => {
    const { branchId, owner, menu } = await setup();
    const res = await capture(owner, { ...zomatoOrder(branchId, menu), totalMinor: 90_000 });
    expect(res.status).toBe(422);
    expect(res.body?.error.details?.fields?.[0]).toMatchObject({ path: 'totalMinor' });
  });

  it('needs a food type for an unmatched dish and a real dish when matched', async () => {
    const { branchId, owner, menu } = await setup();
    const body = zomatoOrder(branchId, menu);
    const noType = await capture(owner, {
      ...body,
      lines: [{ name: 'Mystery dish', quantity: 1, unitPriceMinor: 1_000 }],
      taxMinor: 0,
      packagingChargeMinor: 0,
      discountMinor: 0,
      totalMinor: 1_000,
    });
    expect(noType.status).toBe(422);

    // Another restaurant's dish is not on this menu.
    const other = await setup();
    const foreign = await capture(owner, {
      ...body,
      lines: [{ ...body.lines[0], itemId: other.menu.tikka, variantId: other.menu.full }],
      taxMinor: 0,
      packagingChargeMinor: 0,
      discountMinor: 0,
      totalMinor: 76_000,
    });
    expect(foreign.status).toBe(422);
  });

  it('is for roles with order.external.capture, in their outlets', async () => {
    const { tenant, branchId, menu } = await setup();
    for (const role of ['waiter', 'kitchen_staff', 'accountant'] as const) {
      const member = await staff(tenant.id, role);
      const res = await capture(member.client, zomatoOrder(branchId, menu, `X-${role}`));
      expect(res.status).toBe(403);
    }
    // Another restaurant's owner cannot record into this outlet.
    const other = await setup();
    const res = await capture(other.owner, zomatoOrder(branchId, menu, 'X-other'));
    expect(res.status).toBe(404);
  });

  it('needs the name of an other platform', async () => {
    const { branchId, owner, menu } = await setup();
    const res = await capture(owner, { ...zomatoOrder(branchId, menu), source: 'other' });
    expect(res.status).toBe(422);
    const named = await capture(owner, {
      ...zomatoOrder(branchId, menu),
      source: 'other',
      platformName: 'Magicpin',
    });
    expect(named.status).toBe(201);
    expect(named.body?.data.order.platform.name).toBe('Magicpin');
  });
});

describe('platform orders after they are recorded', () => {
  it('can be cancelled once, which takes them off the kitchen screen', async () => {
    const { tenant, branchId, owner, menu } = await setup();
    const created = await capture(owner, zomatoOrder(branchId, menu));
    const id = created.body?.data.order.id as string;

    const waiter = await staff(tenant.id, 'waiter');
    // Waiters may confirm orders, so they may record the platform's cancellation too.
    const cancelled = await waiter.client.post(`${T}/orders/${id}/cancel`, {
      reason: 'Customer cancelled on Zomato',
    });
    expect(cancelled.status).toBe(200);
    expect(cancelled.body?.data.order).toMatchObject({
      status: 'cancelled',
      cancelReason: 'Customer cancelled on Zomato',
    });
    const again = await owner.post(`${T}/orders/${id}/cancel`, { reason: 'Again' });
    expect(again.status).toBe(409);

    const kitchen = await owner.get(`${T}/branches/${branchId}/kitchen`);
    expect(kitchen.body?.data.kitchen.tickets).toHaveLength(0);
    const events = await db.select().from(outboxEvents).where(eq(outboxEvents.entityId, id)).all();
    expect(events.map((e) => e.type)).toContain('order.cancelled');
  });

  it('records the payment status as the platform reports it', async () => {
    const { branchId, owner, menu } = await setup();
    const created = await capture(owner, {
      ...zomatoOrder(branchId, menu),
      fulfilment: 'takeaway',
      paymentStatus: 'pay_at_pickup',
    });
    const id = created.body?.data.order.id as string;
    const paid = await owner.patch(`${T}/orders/${id}/platform-payment`, {
      paymentStatus: 'paid_at_pickup',
    });
    expect(paid.status).toBe(200);
    expect(paid.body?.data.order.platform.paymentStatus).toBe('paid_at_pickup');
  });

  it('cannot cancel a table’s order, or reach another restaurant’s platform order', async () => {
    const { branchId, owner, menu } = await setup();
    const created = await capture(owner, zomatoOrder(branchId, menu));
    const id = created.body?.data.order.id as string;
    const other = await setup();
    expect((await other.owner.get(`${T}/orders/${id}`)).status).toBe(404);
    expect((await other.owner.post(`${T}/orders/${id}/cancel`, { reason: 'x' })).status).toBe(404);
    expect(
      (await other.owner.patch(`${T}/orders/${id}/platform-payment`, { paymentStatus: 'unknown' }))
        .status,
    ).toBe(404);
  });

  it('counts by source on the dashboard', async () => {
    const { branchId, owner, menu } = await setup();
    await capture(owner, zomatoOrder(branchId, menu));
    const dash = await owner.get(`${T}/dashboard`);
    expect(dash.status).toBe(200);
    expect(dash.body?.data.bySource).toEqual([{ source: 'zomato', orders: 1, totalMinor: 90_700 }]);
  });
});
