import { env } from 'cloudflare:workers';
import {
  computeBill,
  istDayKey,
  istDayStart,
  type BillDto,
  type OperationsReportDto,
  type OrderDto,
  type ProfitReportDto,
  type RunningCostDto,
  type SalesReportDto,
  type SessionBillingDto,
  type StaffReportDto,
} from '@dinegrid/shared';
import { eq } from 'drizzle-orm';
import { describe, expect, it } from 'vitest';
import { createDb } from '../../db/client';
import {
  auditLogs,
  bills,
  branches,
  diningSessions,
  kitchenItems,
  orders,
  runningCosts,
} from '../../db/schema';
import { billAtTable } from '../../../test/helpers/gateway';
import type { TestClient } from '../../../test/helpers/http';
import {
  guest,
  key,
  outlet,
  place,
  sampleOrder,
  setup,
  staff,
  T,
} from '../../../test/helpers/orders';
import { setSubscription, tenantWithMember } from '../../../test/helpers/tenants';

/** Reports and running costs (Phase 7, D-240 to D-242). Figures are worked out by hand. */

const db = createDb(env.DB);
const DAY = 86_400_000;
const MIN = 60_000;
const today = () => istDayKey(Date.now());

async function report<R>(client: TestClient, kind: string, query: Record<string, string> = {}) {
  const q = new URLSearchParams({ from: today(), to: today(), ...query });
  const res = await client.get(`${T}/reports/${kind}?${q}`);
  expect(res.status, JSON.stringify(res.body)).toBe(200);
  return res.body?.data as R;
}

const pay = (client: TestClient, bill: BillDto, method: string, amountMinor: number, due: number) =>
  client.request(
    'POST',
    `${T}/bills/${bill.id}/payments`,
    {
      method,
      amountMinor,
      payerLabel: null,
      expectedDueMinor: due,
      ...(method === 'cash' ? { tenderedMinor: amountMinor } : { reference: '412345678901' }),
    },
    { 'idempotency-key': key() },
  );

const zomato = (s: { branchId: string; menu: { tikka: string; full: string } }, id: string) => ({
  branchId: s.branchId,
  source: 'zomato',
  externalOrderId: id,
  fulfilment: 'delivery',
  lines: [
    {
      itemId: s.menu.tikka,
      variantId: s.menu.full,
      name: 'Tikka',
      quantity: 1,
      unitPriceMinor: 200_00,
    },
    { name: 'Off menu', foodType: 'veg', quantity: 1, unitPriceMinor: 100_00 },
  ],
  taxMinor: 15_00,
  discountMinor: 50_00,
  packagingChargeMinor: 10_00,
  totalMinor: 275_00,
});

const capture = (s: Parameters<typeof zomato>[0] & { owner: TestClient }, id: string) =>
  s.owner.request('POST', `${T}/orders/platform`, zomato(s, id), { 'idempotency-key': key() });

describe('sales report', () => {
  it('adds up bills, credit notes and platform orders, and every breakdown agrees', async () => {
    const s = await setup();
    // 3 lassi: ₹297 + 5 % GST = ₹311.85, rounded to ₹312.
    const bill = await billAtTable(s.owner, await guest(s.tokens[0]), s.menu);
    expect(bill.totals.totalMinor).toBe(312_00);
    expect((await pay(s.owner, bill, 'cash', 200_00, 312_00)).status).toBe(201);
    expect((await pay(s.owner, bill, 'upi', 62_00, 112_00)).status).toBe(201);
    const credit = await s.owner.post(`${T}/bills/${bill.id}/credit-notes`, {
      amountMinor: 50_00,
      reason: 'Lassi sent back',
      expectedDueMinor: 50_00,
    });
    expect(credit.status, JSON.stringify(credit.body)).toBe(200);
    const captured = await capture(s, 'Z-1');
    expect(captured.status, JSON.stringify(captured.body)).toBe(201);
    // One that was called off is no sale.
    const off = await capture(s, 'Z-2');
    await db
      .update(orders)
      .set({ status: 'cancelled', cancelledAt: Date.now(), cancelReason: 'Customer called' })
      .where(eq(orders.id, off.body?.data.order.id));

    const r = await report<SalesReportDto>(s.owner, 'sales');
    expect(r.totals).toMatchObject({
      billedMinor: 262_00,
      platformMinor: 275_00,
      salesMinor: 537_00,
      bills: 1,
      platformOrders: 1,
      itemsMinor: 297_00,
      discountMinor: 0,
      creditedMinor: 50_00,
      taxMinor: 14_86, // CGST and SGST are rounded one by one
      roundOffMinor: 14,
    });
    expect(r.days).toEqual([{ day: today(), salesMinor: 537_00, bills: 1, platformOrders: 1 }]);
    expect(r.byBranch).toMatchObject([{ branchId: s.branchId, salesMinor: 537_00 }]);
    expect(r.byPayment).toEqual([
      { method: 'cash', count: 1, takenMinor: 200_00, refundedMinor: 0 },
      { method: 'upi', count: 1, takenMinor: 62_00, refundedMinor: 0 },
    ]);
    // Dishes before tax and discounts: 297 + 200 on the menu, 100 off it.
    expect(r.byCategory).toEqual([
      { name: 'Mains', quantity: 4, salesMinor: 497_00 },
      { name: null, quantity: 1, salesMinor: 100_00 },
    ]);
    expect(r.byDish.map((d) => [d.name, d.quantity, d.salesMinor])).toEqual([
      ['Lassi', 3, 297_00],
      ['Tikka', 1, 200_00],
      ['Off menu', 1, 100_00],
    ]);
    expect(r.bySource.map((x) => [x.source, x.orders])).toEqual([
      ['dinegrid', 1],
      ['zomato', 1],
    ]);
    expect(r.previous.salesMinor).toBe(0);
  });

  it('uses India days at both ends and compares with the days before', async () => {
    const s = await setup();
    const bill = await billAtTable(s.owner, await guest(s.tokens[0]), s.menu);
    const issued = (ms: number) =>
      db.update(bills).set({ issuedAt: ms }).where(eq(bills.id, bill.id));
    const range = { from: '2026-03-01', to: '2026-03-31' };
    const sales = async (q: Record<string, string>) =>
      (await report<SalesReportDto>(s.owner, 'sales', q)).totals.salesMinor;

    await issued(istDayStart('2026-03-01'));
    const first = await report<SalesReportDto>(s.owner, 'sales', range);
    expect(first.days.map((d) => d.day)).toEqual(['2026-03-01']);
    await issued(istDayStart('2026-04-01') - 1);
    expect(await sales(range)).toBe(312_00);
    await issued(istDayStart('2026-04-01'));
    expect(await sales(range)).toBe(0);
    await issued(istDayStart('2026-03-01') - 1);
    const after = await report<SalesReportDto>(s.owner, 'sales', range);
    expect(after.totals.salesMinor).toBe(0);
    expect(after.previous).toMatchObject({ salesMinor: 312_00, bills: 1 });
  });

  it('refuses a period that is backwards, too long, in the future or not a date', async () => {
    const s = await setup();
    const ask = (from: string, to: string) =>
      s.owner.get(`${T}/reports/sales?from=${from}&to=${to}`);
    const next = istDayKey(Date.now() + 2 * DAY);
    for (const [from, to] of [
      ['2026-02-02', '2026-02-01'],
      ['2020-01-01', '2026-01-01'],
      [next, next],
      ['now', '2026-01-01'],
    ] as const) {
      expect((await ask(from, to)).status, `${from} ${to}`).toBe(422);
    }
    // A last day still to come is read as today.
    expect((await report<SalesReportDto>(s.owner, 'sales', { to: next })).to).toBe(today());
  });
});

describe('profit report', () => {
  it('keeps recipe estimates, recorded stock losses and running costs apart', async () => {
    const s = await setup();
    const paneer = (
      await s.owner.post(`${T}/ingredients`, {
        name: 'Paneer',
        unit: 'g',
        costPer1000Minor: 400_00,
      })
    ).body?.data.ingredient.id as string;
    await s.owner.put(`${T}/recipes/variants/${s.menu.full}`, {
      lines: [{ ingredientId: paneer, quantity: 250 }],
    });
    const stock = `${T}/branches/${s.branchId}/stock`;
    await s.owner.post(`${stock}/${paneer}/opening`, { quantity: 5_000 });

    const phone = await guest(s.tokens[0]);
    const placed = await place(phone, sampleOrder(s.menu));
    const order = placed.body?.data.order as OrderDto;
    await s.owner.post(`${T}/orders/${order.id}/confirm`);
    // 500 g used by 2 tikka (₹200), 100 g wasted (₹40), then 50 g fewer counted (₹20).
    await s.owner.post(`${stock}/${paneer}/changes`, {
      requestId: key(),
      kind: 'wastage',
      quantity: 100,
      reason: 'Dropped',
    });
    await s.owner.post(`${stock}/counts`, {
      requestId: key(),
      lines: [{ ingredientId: paneer, quantity: 4_350 }],
    });
    // Billed with 10 % off ₹799 (2 tikka with cheese at ₹350, and a lassi).
    const url = `${T}/dining-sessions/${order.diningSessionId}`;
    const view = (await s.owner.get(`${url}/billing`)).body?.data as SessionBillingDto;
    const lines = view.draft?.lines ?? [];
    const discount = { kind: 'percent' as const, bps: 1000 };
    const totals = computeBill({ lines, discount, serviceChargeBps: 0 });
    const issued = await s.owner.request(
      'POST',
      `${url}/bills`,
      {
        discount: { ...discount, reason: 'Regular guest' },
        serviceChargeRemoved: false,
        expectedLineCount: lines.length,
        expectedTotalMinor: totals.totalMinor,
      },
      { 'idempotency-key': key() },
    );
    expect(issued.status, JSON.stringify(issued.body)).toBe(201);

    const r = await report<ProfitReportDto>(s.owner, 'profit');
    const items = 2 * 350_00 + 99_00;
    const net = items - 79_90;
    expect(r.netSalesMinor).toBe(net);
    expect(r.cost).toEqual({
      recipeMinor: 200_00,
      wastageMinor: 40_00,
      correctionMinor: 20_00,
      totalMinor: 260_00,
    });
    expect(r.grossProfitMinor).toBe(net - 260_00);
    // Tikka has a recipe, the lassi does not: 700 of 799.
    expect(r.recipeCoverageBps).toBe(8761);
    expect(r.foodCostBps).toBe(Math.round((200 / 700) * 10_000));
    expect(r.discounts).toEqual({
      bills: 1,
      totalMinor: 79_90,
      staffMinor: 79_90,
      couponMinor: 0,
      pointsMinor: 0,
      shareBps: 1000,
    });
    const dish = (name: string) => r.dishes.find((d) => d.name === name);
    expect(dish('Paneer Tikka')).toMatchObject({
      salesMinor: 700_00,
      costMinor: 200_00,
      marginMinor: 500_00,
      marginBps: 7143,
    });
    expect(dish('Lassi')).toMatchObject({ costMinor: null, marginMinor: null, marginBps: null });
    // Nothing entered: no operating profit is made up.
    expect(r.runningCosts).toBeNull();
    expect(r.operatingProfitMinor).toBeNull();

    const month = today().slice(0, 7);
    const [y, m] = month.split('-').map(Number) as [number, number];
    const days = new Date(Date.UTC(y, m, 0)).getUTCDate();
    const rent = {
      branchId: s.branchId,
      category: 'rent',
      name: 'Shop rent',
      amountMinor: days * 100_00,
      fromMonth: month,
      toMonth: null,
    };
    expect((await s.owner.post(`${T}/running-costs`, rent)).status).toBe(201);
    const later = await report<ProfitReportDto>(s.owner, 'profit');
    expect(later.runningCosts).toEqual([
      { name: 'Shop rent', category: 'rent', amountMinor: 100_00 },
    ]);
    expect(later.operatingProfitMinor).toBe(net - 260_00 - 100_00);
  });

  it('takes a credit note off net sales, and coupons and points out of staff discounts', async () => {
    const s = await setup();
    await s.owner.post(`${T}/coupons`, {
      code: 'SAVE20',
      description: '20 rupees off',
      kind: 'amount',
      percentBps: null,
      amountMinor: 20_00,
      maxDiscountMinor: null,
      minSubtotalMinor: 0,
      startsAt: null,
      endsAt: null,
      totalLimit: null,
      perCustomerLimit: null,
      branchIds: null,
      showToGuests: false,
    });
    const phone = await guest(s.tokens[0]);
    const placed = await place(phone, sampleOrder(s.menu));
    const order = placed.body?.data.order as OrderDto;
    await s.owner.post(`${T}/orders/${order.id}/confirm`);
    const url = `${T}/dining-sessions/${order.diningSessionId}`;
    const view = (await s.owner.get(`${url}/billing`)).body?.data as SessionBillingDto;
    const lines = view.draft?.lines ?? [];
    const totals = computeBill({
      lines,
      discount: { kind: 'amount', minor: 20_00 },
      serviceChargeBps: 0,
    });
    const issued = await s.owner.request(
      'POST',
      `${url}/bills`,
      {
        discount: null,
        couponCode: 'SAVE20',
        serviceChargeRemoved: false,
        expectedLineCount: lines.length,
        expectedTotalMinor: totals.totalMinor,
      },
      { 'idempotency-key': key() },
    );
    expect(issued.status, JSON.stringify(issued.body)).toBe(201);
    const bill = issued.body?.data.bill as BillDto;
    const before = await report<ProfitReportDto>(s.owner, 'profit');
    expect(before.discounts).toMatchObject({ staffMinor: 0, couponMinor: 20_00, bills: 1 });
    expect(before.netSalesMinor).toBe(799_00 - 20_00);
    // The whole bill credited: nothing was sold.
    const all = bill.totals.totalMinor;
    await s.owner.post(`${T}/bills/${bill.id}/credit-notes`, {
      amountMinor: all,
      reason: 'Wrong table',
      expectedDueMinor: all,
    });
    const after = await report<ProfitReportDto>(s.owner, 'profit');
    expect(after.netSalesMinor).toBe(0);
    const sales = await report<SalesReportDto>(s.owner, 'sales');
    expect(sales.totals).toMatchObject({ salesMinor: 0, bills: 0 });
    const team = await report<StaffReportDto>(s.owner, 'staff');
    expect(team.staff[0]?.discountsMinor).toBe(0);
  });
});

describe('operations report', () => {
  it('reads times, peak hours, lost orders and tables from what was recorded', async () => {
    const s = await setup();
    const opened = istDayStart('2026-12-01') + 20 * 60 * MIN; // a Tuesday, 20:00
    await db
      .update(branches)
      .set({ createdAt: istDayStart('2026-01-01') })
      .where(eq(branches.id, s.branchId));
    const placed = await place(await guest(s.tokens[0]), sampleOrder(s.menu));
    const order = placed.body?.data.order as OrderDto;
    await s.owner.post(`${T}/orders/${order.id}/confirm`);
    const lost = await place(await guest(s.tokens[1]), sampleOrder(s.menu));
    await s.owner.post(`${T}/orders/${lost.body?.data.order.id}/reject`, { reason: 'Sold out' });
    await db
      .update(orders)
      .set({ placedAt: opened, decidedAt: opened + MIN })
      .where(eq(orders.tenantId, s.tenant.id));
    await db
      .update(diningSessions)
      .set({ openedAt: opened })
      .where(eq(diningSessions.tenantId, s.tenant.id));
    await db
      .update(diningSessions)
      .set({ status: 'closed', closedAt: opened + 90 * MIN, closeReason: 'closed_by_staff' })
      .where(eq(diningSessions.id, order.diningSessionId as string));
    const items = await db
      .select()
      .from(kitchenItems)
      .where(eq(kitchenItems.orderId, order.id))
      .all();
    expect(items).toHaveLength(2);
    const at = (id: string, started: number, ready: number, served: number) =>
      db
        .update(kitchenItems)
        .set({
          status: 'served',
          queuedAt: opened,
          startedAt: opened + started * MIN,
          readyAt: opened + ready * MIN,
          servedAt: opened + served * MIN,
        })
        .where(eq(kitchenItems.orderItemId, id));
    await at(items[0]!.orderItemId, 2, 12, 14);
    // Marked served the next morning: that step is left out of the average.
    await at(items[1]!.orderItemId, 4, 24, 12 * 60);

    const period = { from: '2026-12-01', to: '2026-12-02' };
    const r = await report<OperationsReportDto>(s.owner, 'operations', period);
    expect(r.orders).toEqual({
      placed: 2,
      confirmed: 1,
      rejected: 1,
      cancelled: 0,
      waiting: 0,
      lostBps: 5000,
    });
    expect(r.lostReasons).toEqual([{ reason: 'Sold out', count: 1 }]);
    expect(r.hours).toEqual([{ weekday: 2, hour: 20, orders: 1 }]);
    const times = {
      count: 2,
      waitMs: 3 * MIN,
      cookMs: 15 * MIN,
      serveMs: 2 * MIN,
      totalMs: 18 * MIN,
    };
    expect(r.kitchen).toEqual(times);
    expect(r.stations).toMatchObject([times]);
    expect(r.slowDishes[0]?.averageMs).toBe(24 * MIN);
    // One sitting on 2 tables over 2 days; the turned-down order's table does not count.
    expect(r.tables).toEqual({
      sittings: 1,
      averageMs: 90 * MIN,
      tables: 2,
      turnoverCenti: 25,
      occupiedMsPerTableDay: (90 * MIN) / 4,
    });
    expect(r.byTable).toMatchObject([{ code: 'T1', sittings: 1, averageMs: 90 * MIN }]);
  });

  it('is empty, not wrong, for a restaurant without orders', async () => {
    const s = await tenantWithMember();
    const r = await report<OperationsReportDto>(s.client, 'operations');
    expect(r.orders.lostBps).toBeNull();
    expect(r.kitchen).toMatchObject({ count: 0, totalMs: null });
    expect(r.tables).toMatchObject({ sittings: 0, turnoverCenti: null });
    const p = await report<ProfitReportDto>(s.client, 'profit');
    expect(p).toMatchObject({ netSalesMinor: 0, foodCostBps: null, recipeCoverageBps: null });
  });
});

describe('staff report', () => {
  it('counts what each person did, once, under their own name', async () => {
    const s = await setup();
    const waiter = await staff(s.tenant.id, 'waiter', [s.branchId]);
    const counter = await staff(s.tenant.id, 'counter', [s.branchId]);
    await waiter.client.put(`${T}/branches/${s.branchId}/duty`, {
      membershipId: waiter.membershipId,
      onDuty: true,
    });
    const placed = await place(await guest(s.tokens[0]), sampleOrder(s.menu));
    const order = placed.body?.data.order as OrderDto;
    await counter.client.post(`${T}/orders/${order.id}/confirm`);
    const bill = await (async () => {
      const url = `${T}/dining-sessions/${order.diningSessionId}`;
      const view = (await counter.client.get(`${url}/billing`)).body?.data as SessionBillingDto;
      const lines = view.draft?.lines ?? [];
      const total = computeBill({ lines, discount: null, serviceChargeBps: 0 }).totalMinor;
      const res = await counter.client.request(
        'POST',
        `${url}/bills`,
        {
          discount: null,
          serviceChargeRemoved: false,
          expectedLineCount: lines.length,
          expectedTotalMinor: total,
        },
        { 'idempotency-key': key() },
      );
      return res.body?.data.bill as BillDto;
    })();
    const total = bill.totals.totalMinor;
    expect((await pay(counter.client, bill, 'upi', total, total)).status).toBe(201);
    await capture(s, 'Z-9');

    const r = await report<StaffReportDto>(s.owner, 'staff');
    const of = (id: string) => r.staff.find((x) => x.membershipId === id);
    expect(of(counter.membershipId)).toMatchObject({
      ordersConfirmed: 1,
      ordersTaken: 0,
      billsIssued: 1,
      paymentsMinor: total,
      tablesServed: 0,
      shifts: 0,
    });
    expect(of(waiter.membershipId)).toMatchObject({ tablesServed: 1, shifts: 1, billsIssued: 0 });
    // The owner typed the platform order in; nobody else is credited with it.
    expect(of(s.membership.id)).toMatchObject({ ordersTaken: 1, ordersTakenMinor: 275_00 });
  });
});

describe('who may read reports', () => {
  const kinds = ['sales', 'profit', 'operations', 'staff'];

  it('needs the plan: all outlets at once is a feature of its own', async () => {
    const s = await setup();
    const q = `from=${today()}&to=${today()}`;
    await setSubscription(s.tenant.id, { plan: 'starter' });
    const paths = ['', ...kinds.map((k) => `/${k}?${q}`)].map((p) => `${T}/reports${p}`);
    for (const url of [...paths, `${T}/running-costs`, `${T}/shifts?${q}`, `${T}/shifts/me`]) {
      const res = await s.owner.get(url);
      expect(res.body?.error?.code, url).toBe('FEATURE_NOT_IN_PLAN');
    }
    await setSubscription(s.tenant.id, { plan: 'professional' });
    expect((await s.owner.get(`${T}/reports/sales?${q}`)).status).toBe(200);
    const second = await outlet(s.owner);
    expect((await s.owner.get(`${T}/reports`)).body?.data.allOutlets).toBe(false);
    for (const k of kinds) {
      const all = await s.owner.get(`${T}/reports/${k}?${q}`);
      expect(all.body?.error?.code, k).toBe('FEATURE_NOT_IN_PLAN');
      const one = await s.owner.get(`${T}/reports/${k}?${q}&branchId=${second.branchId}`);
      expect(one.status, k).toBe(200);
    }
    await setSubscription(s.tenant.id, { plan: 'enterprise' });
    const both = await report<SalesReportDto>(s.owner, 'sales');
    expect(both.byBranch).toHaveLength(2);
  });

  it('needs the role for each report', async () => {
    const s = await setup();
    const allowed: Record<string, string[]> = {
      accountant: ['sales', 'profit'],
      kitchen_manager: ['operations'],
      branch_manager: kinds,
      waiter: [],
      counter: [],
    };
    for (const [role, may] of Object.entries(allowed)) {
      const { client } = await staff(s.tenant.id, role as 'waiter');
      for (const k of kinds) {
        const res = await client.get(`${T}/reports/${k}?from=${today()}&to=${today()}`);
        expect(res.status, `${role} ${k}`).toBe(may.includes(k) ? 200 : 403);
      }
      expect((await client.get(`${T}/reports`)).status, role).toBe(may.length > 0 ? 200 : 403);
    }
  });

  it('keeps a branch manager to their outlets and restaurants apart', async () => {
    const s = await setup();
    const second = await outlet(s.owner);
    await billAtTable(s.owner, await guest(s.tokens[0]), s.menu);
    await billAtTable(s.owner, await guest(second.tokens[0]), s.menu);
    const manager = await staff(s.tenant.id, 'branch_manager', [second.branchId]);
    const mine = await report<SalesReportDto>(manager.client, 'sales');
    expect(mine.totals.salesMinor).toBe(312_00);
    expect(mine.branches.map((b) => b.id)).toEqual([second.branchId]);
    const q = `from=${today()}&to=${today()}&branchId=${s.branchId}`;
    const other = await setup();
    for (const k of kinds) {
      expect((await manager.client.get(`${T}/reports/${k}?${q}`)).status, k).toBe(404);
      expect((await other.owner.get(`${T}/reports/${k}?${q}`)).status, k).toBe(404);
    }
    expect((await report<SalesReportDto>(other.owner, 'sales')).totals.salesMinor).toBe(0);
    expect((await report<StaffReportDto>(other.owner, 'staff')).staff).toHaveLength(1);
    expect((await report<SalesReportDto>(s.owner, 'sales')).totals.salesMinor).toBe(624_00);
  });
});

describe('running costs', () => {
  const cost = (branchId: string) => ({
    branchId,
    category: 'salaries',
    name: 'Kitchen team',
    amountMinor: 90_000_00,
    fromMonth: '2026-01',
    toMonth: null,
  });

  it('are added, changed without overwriting each other, removed and logged', async () => {
    const s = await setup();
    const added = await s.owner.post(`${T}/running-costs`, cost(s.branchId));
    const c = added.body?.data.cost as RunningCostDto;
    const { id, version, ...input } = c;
    const url = `${T}/running-costs/${id}`;
    const edit = { ...input, toMonth: '2026-06', version };
    const both = await Promise.all([s.owner.put(url, edit), s.owner.put(url, edit)]);
    expect(both.map((r) => r.status).sort()).toEqual([200, 409]);
    const list = (await s.owner.get(`${T}/running-costs`)).body?.data.costs as RunningCostDto[];
    expect(list).toMatchObject([{ id, toMonth: '2026-06', version: 2 }]);
    expect((await s.owner.put(url, { ...edit, toMonth: '2025-01' })).status).toBe(422);
    expect((await s.owner.delete(url)).status).toBe(200);
    expect((await s.owner.delete(url)).status).toBe(404);
    const log = await db.select().from(auditLogs).where(eq(auditLogs.entityId, id)).all();
    expect(log.map((l) => l.action).sort()).toEqual([
      'running_cost.created',
      'running_cost.deleted',
      'running_cost.updated',
    ]);
  });

  it('stay with the outlet and the restaurant', async () => {
    const s = await setup();
    const second = await outlet(s.owner);
    const added = await s.owner.post(`${T}/running-costs`, cost(s.branchId));
    const id = added.body?.data.cost.id as string;
    const url = `${T}/running-costs/${id}`;
    const edit = { ...cost(second.branchId), version: 1 };
    const manager = await staff(s.tenant.id, 'branch_manager', [second.branchId]);
    const other = await setup();
    for (const c of [manager.client, other.owner]) {
      expect((await c.get(`${T}/running-costs`)).body?.data.costs).toEqual([]);
      expect((await c.post(`${T}/running-costs`, cost(s.branchId))).status).toBe(404);
      expect((await c.put(url, edit)).status).toBe(404);
      expect((await c.delete(url)).status).toBe(404);
    }
    const waiter = await staff(s.tenant.id, 'waiter');
    expect((await waiter.client.get(`${T}/running-costs`)).status).toBe(403);
    const rows = await db.select().from(runningCosts).where(eq(runningCosts.id, id)).all();
    expect(rows).toHaveLength(1);
    await setSubscription(s.tenant.id, { currentPeriodEnd: 1 });
    expect((await s.owner.delete(url)).status).toBe(402);
  });
});
