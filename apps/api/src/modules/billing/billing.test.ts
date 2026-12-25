import { env } from 'cloudflare:workers';
import {
  computeBill,
  financialYearOf,
  type BillDto,
  type SessionBillingDto,
} from '@dinegrid/shared';
import { and, eq } from 'drizzle-orm';
import { describe, expect, it } from 'vitest';
import { createDb } from '../../db/client';
import {
  auditLogs,
  billLines,
  bills,
  branches,
  customers,
  invoiceSeries,
  orders,
  outboxEvents,
} from '../../db/schema';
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
  type Menu,
} from '../../../test/helpers/orders';
import { tenantWithMember } from '../../../test/helpers/tenants';

/**
 * Tasks 4.2 and 4.3: the restaurant's GST and service charge settings, a table's bill, and
 * invoices numbered without gaps per outlet and financial year.
 */

const db = createDb(env.DB);
const GSTIN_KA = '29AAGCB7383J1Z4';
const SETTINGS = `${T}/billing-settings`;

async function tableIds(client: TestClient, branchId: string) {
  const res = await client.get(`${T}/branches/${branchId}/tables`);
  const tables = res.body?.data.tables as { id: string; code: string }[];
  const byCode = new Map(tables.map((t) => [t.code, t.id]));
  return { t1: byCode.get('T1') as string, t2: byCode.get('T2') as string };
}

/** A staff order at a table; returns its sitting. */
async function takeOrder(client: TestClient, tableId: string, body: unknown) {
  const res = await client.request('POST', `${T}/tables/${tableId}/orders`, body, {
    'idempotency-key': key(),
  });
  expect(res.status).toBe(201);
  return res.body?.data.order.diningSessionId as string;
}

async function billing(client: TestClient, sessionId: string) {
  const res = await client.get(`${T}/dining-sessions/${sessionId}/billing`);
  expect(res.status).toBe(200);
  return res.body?.data as SessionBillingDto;
}

function issue(
  client: TestClient,
  sessionId: string,
  body: Record<string, unknown>,
  idempotencyKey: string | null = key(),
) {
  return client.request(
    'POST',
    `${T}/dining-sessions/${sessionId}/bills`,
    { discount: null, serviceChargeRemoved: false, ...body },
    idempotencyKey === null ? {} : { 'idempotency-key': idempotencyKey },
  );
}

/** Issues what the screen shows now, priced as the screen would price it. */
async function issueShown(
  client: TestClient,
  sessionId: string,
  extra: { serviceChargeRemoved?: boolean } = {},
) {
  const view = await billing(client, sessionId);
  const lines = view.draft?.lines ?? [];
  const totals = computeBill({
    lines,
    discount: null,
    serviceChargeBps: extra.serviceChargeRemoved ? 0 : view.serviceChargeBps,
  });
  return issue(client, sessionId, {
    expectedLineCount: lines.length,
    expectedTotalMinor: totals.totalMinor,
    ...extra,
  });
}

const lassi = (m: Menu, quantity = 1) => ({
  lines: [{ itemId: m.lassi, variantId: m.lassiRegular, quantity }],
  note: null,
  expectedTotalMinor: quantity * 9900 + Math.round(quantity * 9900 * 0.05),
});

async function saveSettings(client: TestClient, body: Record<string, unknown>) {
  const current = (await client.get(SETTINGS)).body?.data.settings;
  return client.put(SETTINGS, {
    version: current.version,
    gstEnabled: current.gstEnabled,
    gstRateBps: current.gstRateBps,
    serviceChargeEnabled: current.serviceChargeEnabled,
    serviceChargeBps: current.serviceChargeBps,
    ...body,
  });
}

describe('billing settings', () => {
  it('start with GST at 5 % and no service charge, and the owner can change them', async () => {
    const { tenant, owner, branchId } = await setup();
    const first = await owner.get(SETTINGS);
    expect(first.status).toBe(200);
    expect(first.body?.data.settings).toEqual({
      gstEnabled: true,
      gstRateBps: 500,
      serviceChargeEnabled: false,
      serviceChargeBps: 0,
      upiId: null,
      upiPayeeName: null,
      version: null,
      updatedAt: null,
      updatedBy: null,
    });

    const saved = await saveSettings(owner, {
      gstRateBps: 1800,
      serviceChargeEnabled: true,
      serviceChargeBps: 1000,
    });
    expect(saved.status).toBe(200);
    expect(saved.body?.data.settings).toMatchObject({
      gstEnabled: true,
      gstRateBps: 1800,
      serviceChargeEnabled: true,
      serviceChargeBps: 1000,
      version: 1,
    });
    const audit = await db
      .select()
      .from(auditLogs)
      .where(
        and(eq(auditLogs.tenantId, tenant.id), eq(auditLogs.action, 'billing.settings_updated')),
      )
      .all();
    expect(audit[0]?.data).toMatchObject({
      changes: {
        gstRateBps: { from: 500, to: 1800 },
        serviceChargeEnabled: { from: false, to: true },
        serviceChargeBps: { from: 0, to: 1000 },
      },
    });

    // Guests see the restaurant's rates, and every dish carries its GST rate.
    const menu = (await owner.get(`${T}/branches/${branchId}/menu`)).body?.data.menu;
    expect(menu).toMatchObject({ gstRateBps: 1800, serviceChargeBps: 1000 });

    // Turning GST off keeps no rate; saving the same again changes nothing.
    const off = await saveSettings(owner, { gstEnabled: false });
    expect(off.body?.data.settings).toMatchObject({ gstEnabled: false, gstRateBps: 0, version: 2 });
    const same = await saveSettings(owner, { gstEnabled: false });
    expect(same.body?.data.settings.version).toBe(2);
  });

  it('refuse an out-of-date version, bad rates, and members who may not change them', async () => {
    const { tenant, owner, branchId } = await setup();
    expect(
      (await saveSettings(owner, { serviceChargeBps: 500, serviceChargeEnabled: true })).status,
    ).toBe(200);
    const stale = await owner.put(SETTINGS, {
      version: null,
      gstEnabled: true,
      gstRateBps: 500,
      serviceChargeEnabled: false,
      serviceChargeBps: 0,
    });
    expect(stale.status).toBe(409);

    const bad = await saveSettings(owner, { gstRateBps: 510 });
    expect(bad.status).toBe(422);
    const noRate = await saveSettings(owner, { gstRateBps: 0 });
    expect(noRate.status).toBe(422);

    const waiter = await staff(tenant.id, 'waiter');
    expect((await waiter.client.get(SETTINGS)).status).toBe(200);
    expect((await saveSettings(waiter.client, { gstEnabled: false })).status).toBe(403);
    const manager = await staff(tenant.id, 'branch_manager', [branchId]);
    expect((await saveSettings(manager.client, { gstEnabled: false })).status).toBe(403);
    const limitedRm = await staff(tenant.id, 'restaurant_manager', [branchId]);
    expect((await saveSettings(limitedRm.client, { gstEnabled: false })).status).toBe(403);
  });

  it('price new orders at the restaurant rate; orders already placed keep theirs', async () => {
    const { owner, branchId, menu } = await setup();
    const { t1, t2 } = await tableIds(owner, branchId);
    const before = await takeOrder(owner, t1, lassi(menu));
    expect((await saveSettings(owner, { gstEnabled: false })).status).toBe(200);
    const res = await owner.request(
      'POST',
      `${T}/tables/${t2}/orders`,
      { ...lassi(menu), expectedTotalMinor: 9900 },
      { 'idempotency-key': key() },
    );
    expect(res.status).toBe(201);
    expect(res.body?.data.order.lines[0]).toMatchObject({ taxRateBps: 0, taxMinor: 0 });

    // The earlier sitting is billed at the 5 % it was ordered at; with GST off now, the bill
    // of the later one carries none and is a plain bill.
    const earlier = await billing(owner, before);
    expect(earlier.draft?.totals).toMatchObject({ taxMinor: 496, totalMinor: 10_400 });
    const later = await billing(owner, res.body?.data.order.diningSessionId as string);
    expect(later.draft).toMatchObject({ documentKind: 'bill' });
    expect(later.draft?.totals).toMatchObject({ taxMinor: 0, totalMinor: 9900 });
  });
});

describe('a table’s bill', () => {
  it('bills the confirmed lines, with GST, service charge and a discount, under the next invoice number', async () => {
    const { tenant, owner, branchId, menu } = await setup();
    await db.update(branches).set({ gstin: GSTIN_KA }).where(eq(branches.id, branchId));
    await saveSettings(owner, { serviceChargeEnabled: true, serviceChargeBps: 1000 });
    const { t1 } = await tableIds(owner, branchId);
    const waiter = await staff(tenant.id, 'waiter');
    const sessionId = await takeOrder(waiter.client, t1, sampleOrder(menu));

    const view = await billing(waiter.client, sessionId);
    expect(view).toMatchObject({
      diningSessionId: sessionId,
      table: { id: t1, code: 'T1' },
      sessionStatus: 'open',
      serviceChargeBps: 1000,
      waitingOrders: [],
      bills: [],
    });
    const draft = view.draft as BillDto;
    expect(draft.id).toBeNull();
    expect(draft.documentKind).toBe('tax_invoice');
    expect(
      draft.lines.map((l) => [l.description, l.quantity, l.amountMinor, l.taxRateBps]),
    ).toEqual([
      ['Paneer Tikka (Full) · Hot, Cheese', 2, 70_000, 500],
      ['Lassi', 1, 9900, 500],
    ]);
    // ₹799 + 10 % service charge = ₹878.90 taxable; GST 5 % = ₹21.97 + ₹21.97; ₹922.84 → ₹923.
    expect(draft.totals).toEqual(
      computeBill({
        lines: [
          { amountMinor: 70_000, taxRateBps: 500 },
          { amountMinor: 9900, taxRateBps: 500 },
        ],
        discount: null,
        serviceChargeBps: 1000,
      }),
    );
    expect(draft.totals).toMatchObject({
      serviceChargeMinor: 7_990,
      taxMinor: 4_394,
      totalMinor: 92_300,
    });
    expect(draft.seller).toMatchObject({
      restaurantName: 'Spice Route',
      gstin: GSTIN_KA,
      stateCode: '29',
    });

    // A waiter cannot give a discount; a manager can, with a reason.
    const discount = { kind: 'percent', bps: 1000, reason: 'Regular guest' };
    const priced = computeBill({
      lines: draft.lines,
      discount: { kind: 'percent', bps: 1000 },
      serviceChargeBps: 1000,
    });
    const shown = { expectedLineCount: 2, expectedTotalMinor: priced.totalMinor, discount };
    expect((await issue(waiter.client, sessionId, shown)).status).toBe(403);

    const manager = await staff(tenant.id, 'branch_manager', [branchId]);
    const res = await issue(manager.client, sessionId, shown);
    expect(res.status).toBe(201);
    const bill = res.body?.data.bill as BillDto;
    const fy = financialYearOf(Date.now());
    expect(bill).toMatchObject({
      status: 'issued',
      documentKind: 'tax_invoice',
      table: { code: 'T1' },
      discount: {
        kind: 'percent',
        bps: 1000,
        reason: 'Regular guest',
        by: { userId: manager.userId },
      },
      serviceCharge: { rateBps: 1000, removed: false },
      totals: priced,
      invoice: { financialYear: fy.label, issuedBy: { userId: manager.userId } },
      paidMinor: 0,
      dueMinor: priced.totalMinor,
    });
    const branch = await db.select().from(branches).where(eq(branches.id, branchId)).get();
    const prefix = (branch?.code ?? '').replace(/-/g, '');
    expect(bill.invoice?.number).toBe(`${prefix}/1`);

    // Everything is billed now; the bill is listed with the sitting.
    const after = await billing(waiter.client, sessionId);
    expect(after.draft).toBeNull();
    expect(after.bills.map((b) => b.invoice?.number)).toEqual([`${prefix}/1`]);
    expect((await issue(owner, sessionId, shown)).status).toBe(409);

    // A later order at the table goes on a second bill, with the next number.
    await takeOrder(waiter.client, t1, lassi(menu));
    const second = await issueShown(waiter.client, sessionId, { serviceChargeRemoved: true });
    expect(second.status).toBe(201);
    expect(second.body?.data.bill).toMatchObject({
      invoice: { number: `${prefix}/2` },
      serviceCharge: { rateBps: 1000, removed: true },
      totals: { serviceChargeMinor: 0, subtotalMinor: 9900 },
    });

    const audit = await db
      .select()
      .from(auditLogs)
      .where(and(eq(auditLogs.tenantId, tenant.id), eq(auditLogs.action, 'bill.issued')))
      .all();
    expect(audit.map((a) => a.data)).toEqual([
      expect.objectContaining({
        invoiceNumber: `${prefix}/1`,
        discountReason: 'Regular guest',
        serviceChargeRemoved: false,
      }),
      expect.objectContaining({ invoiceNumber: `${prefix}/2`, serviceChargeRemoved: true }),
    ]);
    const series = await db
      .select()
      .from(invoiceSeries)
      .where(eq(invoiceSeries.branchId, branchId))
      .all();
    expect(series).toMatchObject([{ financialYear: fy.label, lastNumber: 2 }]);
  });

  it('waits for orders staff have not decided, and refuses a bill the screen did not show', async () => {
    const { owner, tokens, menu } = await setup();
    const phone = await guest(tokens[0], 'Meera');
    const placed = await place(phone, sampleOrder(menu));
    const sessionId = placed.body?.data.order.diningSessionId as string;

    const view = await billing(owner, sessionId);
    expect(view.waitingOrders).toEqual([1]);
    expect(view.draft).toBeNull();
    const waiting = await issue(owner, sessionId, {
      expectedLineCount: 2,
      expectedTotalMinor: 83_900,
    });
    expect(waiting.status).toBe(409);
    expect(waiting.body?.error.message).toBe(
      'Order #1 is waiting for staff. Confirm or reject it first.',
    );

    const orderId = placed.body?.data.order.id as string;
    expect((await owner.post(`${T}/orders/${orderId}/confirm`)).status).toBe(200);
    const ready = await billing(owner, sessionId);
    const total = ready.draft?.totals.totalMinor as number;
    expect(total).toBe(83_900);

    const wrongTotal = await issue(owner, sessionId, {
      expectedLineCount: 2,
      expectedTotalMinor: total + 100,
    });
    expect(wrongTotal.status).toBe(409);
    const wrongLines = await issue(owner, sessionId, {
      expectedLineCount: 1,
      expectedTotalMinor: total,
    });
    expect(wrongLines.status).toBe(409);
    const noKey = await issue(
      owner,
      sessionId,
      { expectedLineCount: 2, expectedTotalMinor: total },
      null,
    );
    expect(noKey.status).toBe(400);
    const tooMuch = await issue(owner, sessionId, {
      expectedLineCount: 2,
      expectedTotalMinor: 0,
      discount: { kind: 'amount', minor: 1_000_000, reason: 'Too much' },
    });
    expect(tooMuch.status).toBe(400);

    // The same key and request answer with the same bill; another request with it is refused.
    const idem = key();
    const body = { expectedLineCount: 2, expectedTotalMinor: total };
    const a = await issue(owner, sessionId, body, idem);
    const b = await issue(owner, sessionId, body, idem);
    expect([a.status, b.status]).toEqual([201, 201]);
    expect(b.res.headers.get('idempotent-replayed')).toBe('true');
    expect(b.body?.data.bill.id).toBe(a.body?.data.bill.id);
    const c = await issue(owner, sessionId, { ...body, serviceChargeRemoved: true }, idem);
    expect(c.status).toBe(409);
    expect(view.table.code).toBe('T1');
  });

  it('issues one bill when five people press at once, and numbers bills of two tables without a gap', async () => {
    const { owner, branchId, menu } = await setup();
    const { t1, t2 } = await tableIds(owner, branchId);
    const s1 = await takeOrder(owner, t1, lassi(menu));
    const s2 = await takeOrder(owner, t2, lassi(menu, 2));

    const body = { expectedLineCount: 1, expectedTotalMinor: 10_400 };
    const presses = await Promise.all(Array.from({ length: 5 }, () => issue(owner, s1, body)));
    expect(presses.map((p) => p.status).sort()).toEqual([201, 409, 409, 409, 409]);

    const other = await issueShown(owner, s2);
    expect(other.status).toBe(201);
    const rows = await db.select().from(bills).where(eq(bills.branchId, branchId)).all();
    expect(rows.map((r) => r.invoiceSequence).sort()).toEqual([1, 2]);
    const lines = await db
      .select()
      .from(billLines)
      .where(eq(billLines.billId, rows.find((r) => r.diningSessionId === s1)?.id as string))
      .all();
    expect(lines).toHaveLength(1);
  });

  it('numbers each outlet on its own, and refuses outlets whose numbers would look alike', async () => {
    const { owner, branchId, menu } = await setup();
    const second = await outlet(owner);
    const a = await tableIds(owner, branchId);
    const b = await tableIds(owner, second.branchId);
    const sa = await takeOrder(owner, a.t1, lassi(menu));
    const sb = await takeOrder(owner, b.t1, lassi(menu));
    const billA = (await issueShown(owner, sa)).body?.data.bill as BillDto;
    const billB = (await issueShown(owner, sb)).body?.data.bill as BillDto;
    expect(billA.invoice?.number.endsWith('/1')).toBe(true);
    expect(billB.invoice?.number.endsWith('/1')).toBe(true);
    expect(billA.invoice?.number).not.toBe(billB.invoice?.number);

    // An outlet coded like the first without its hyphen would print the same numbers.
    const code =
      (await db.select().from(branches).where(eq(branches.id, branchId)).get())?.code ?? '';
    const lookalike = await owner.post(`${T}/branches`, {
      name: 'Look-alike',
      code: code.replace(/-/g, ''),
      addressLine1: 'MG Road',
      city: 'Bengaluru',
      stateCode: '29',
      postalCode: '560001',
    });
    expect(lookalike.status).toBe(201);
    await takeOrder(owner, a.t1, lassi(menu));
    const refused = await issueShown(owner, sa);
    expect(refused.status).toBe(409);
    expect(refused.body?.error.message).toContain('would print the same invoice numbers');
  });

  it('lists the outlet’s tables to bill and today’s invoices', async () => {
    const { tenant, owner, branchId, menu } = await setup();
    const { t1, t2 } = await tableIds(owner, branchId);
    const s1 = await takeOrder(owner, t1, lassi(menu));
    await takeOrder(owner, t2, lassi(menu, 2));
    await issueShown(owner, s1);
    // Closing the table leaves its bill to collect.
    expect((await owner.post(`${T}/dining-sessions/${s1}/close`)).status).toBe(200);

    const waiter = await staff(tenant.id, 'waiter');
    const res = await waiter.client.get(`${T}/branches/${branchId}/billing`);
    expect(res.status).toBe(200);
    expect(res.body?.data.tables).toEqual([
      expect.objectContaining({
        table: { id: t1, code: 'T1' },
        sessionStatus: 'closed',
        unbilledMinor: 0,
        dueMinor: 10_400,
      }),
      expect.objectContaining({
        table: { id: t2, code: 'T2' },
        sessionStatus: 'open',
        unbilledMinor: 19_800,
        waitingOrders: 0,
        dueMinor: 0,
      }),
    ]);
    expect(res.body?.data.issuedToday.map((b: BillDto) => b.totals.totalMinor)).toEqual([10_400]);

    const kitchen = await staff(tenant.id, 'kitchen_staff');
    expect((await kitchen.client.get(`${T}/branches/${branchId}/billing`)).status).toBe(403);
    expect((await kitchen.client.get(`${T}/dining-sessions/${s1}/billing`)).status).toBe(403);
  });

  it('is never shown to another restaurant or to staff of other outlets', async () => {
    const { tenant, owner, branchId, menu } = await setup();
    const { t1 } = await tableIds(owner, branchId);
    const sessionId = await takeOrder(owner, t1, lassi(menu));
    const bill = (await issueShown(owner, sessionId)).body?.data.bill as BillDto;

    const stranger = await tenantWithMember();
    expect((await stranger.client.get(`${T}/dining-sessions/${sessionId}/billing`)).status).toBe(
      404,
    );
    expect((await stranger.client.get(`${T}/bills/${bill.id}`)).status).toBe(404);
    expect((await stranger.client.get(`${T}/branches/${branchId}/billing`)).status).toBe(404);
    expect(
      (
        await issue(stranger.client, sessionId, {
          expectedLineCount: 1,
          expectedTotalMinor: 10_400,
        })
      ).status,
    ).toBe(404);

    const elsewhere = await outlet(owner);
    const otherWaiter = await staff(tenant.id, 'waiter', [elsewhere.branchId]);
    expect((await otherWaiter.client.get(`${T}/bills/${bill.id}`)).status).toBe(404);
    const accountant = await staff(tenant.id, 'accountant');
    expect((await accountant.client.get(`${T}/bills/${bill.id}`)).status).toBe(200);
    expect((await owner.get(`${T}/bills/${bill.id}`)).body?.data.bill.id).toBe(bill.id);
  });

  it('the database refuses a bill whose amounts do not add up, and a line billed twice', async () => {
    const { owner, branchId, menu } = await setup();
    const { t1 } = await tableIds(owner, branchId);
    const sessionId = await takeOrder(owner, t1, lassi(menu));
    const bill = (await issueShown(owner, sessionId)).body?.data.bill as BillDto;
    await expect(
      db
        .update(bills)
        .set({ totalMinor: 10_300 })
        .where(eq(bills.id, bill.id as string)),
    ).rejects.toThrow();
    await expect(
      db
        .update(bills)
        .set({ status: 'paid' })
        .where(eq(bills.id, bill.id as string)),
    ).rejects.toThrow();
    const [line] = await db
      .select()
      .from(billLines)
      .where(eq(billLines.billId, bill.id as string))
      .all();
    if (!line) throw new Error('no line');
    await expect(
      db.insert(billLines).values({ ...line, id: crypto.randomUUID(), lineNumber: 2 }),
    ).rejects.toThrow();
  });
});

describe('who a bill is for (D-247)', () => {
  const customerOf = async (client: TestClient, tableId: string) =>
    (await client.get(`${T}/tables/${tableId}/customer`)).body?.data.customer;

  it('is the customer given with the order, found again by their number', async () => {
    const { tenant, owner, branchId, menu } = await setup();
    const { t1, t2 } = await tableIds(owner, branchId);
    const waiter = await staff(tenant.id, 'waiter');
    const lookup = (phone: string, client = waiter.client) =>
      client.request('POST', `${T}/orders/customer-lookup`, { phone });

    expect((await lookup('98765 43210')).body?.data.customer).toBeNull();
    expect(await customerOf(waiter.client, t1)).toBeNull();
    const s1 = await takeOrder(waiter.client, t1, {
      ...lassi(menu),
      customer: { name: 'Asha Rao', phone: '98765 43210' },
    });
    expect(await customerOf(waiter.client, t1)).toEqual({
      name: 'Asha Rao',
      phoneMasked: '+91 ••••••3210',
    });
    // Only the name comes back: a waiter sees no visits, spending or notes.
    expect((await lookup('+91 9876543210')).body?.data).toEqual({ customer: { name: 'Asha Rao' } });

    // A second order without a customer keeps the first one.
    await takeOrder(waiter.client, t1, lassi(menu));
    const view = await billing(owner, s1);
    expect(view.draft?.customer?.name).toBe('Asha Rao');
    const bill = (await issueShown(owner, s1)).body?.data.bill as BillDto;
    expect(bill.customer).toEqual({ name: 'Asha Rao', phoneMasked: '+91 ••••••3210' });

    // The number alone brings the name to the next bill.
    const s2 = await takeOrder(owner, t2, {
      ...lassi(menu),
      customer: { name: null, phone: '9876543210' },
    });
    expect(((await issueShown(owner, s2)).body?.data.bill as BillDto).customer?.name).toBe(
      'Asha Rao',
    );
    const rows = await db.select().from(customers).where(eq(customers.tenantId, tenant.id)).all();
    expect(rows).toEqual([
      expect.objectContaining({ phone: '+919876543210', name: 'Asha Rao', verified: false }),
    ]);

    // The number is in no log or live event.
    const logs = await db.select().from(auditLogs).where(eq(auditLogs.tenantId, tenant.id)).all();
    const events = await db
      .select()
      .from(outboxEvents)
      .where(eq(outboxEvents.tenantId, tenant.id))
      .all();
    expect(JSON.stringify([logs, events])).not.toContain('9876543210');

    // Another restaurant and other outlets learn nothing; the kitchen may not ask.
    const stranger = await tenantWithMember();
    expect((await lookup('9876543210', stranger.client)).body?.data.customer).toBeNull();
    expect((await stranger.client.get(`${T}/tables/${t1}/customer`)).status).toBe(404);
    const kitchen = await staff(tenant.id, 'kitchen_staff');
    expect((await lookup('9876543210', kitchen.client)).status).toBe(403);
    expect((await kitchen.client.get(`${T}/tables/${t1}/customer`)).status).toBe(403);
  });

  it('needs a name or a real number, and may be left out', async () => {
    const { owner, branchId, menu } = await setup();
    const { t1 } = await tableIds(owner, branchId);
    const send = (customer: unknown) =>
      owner.request(
        'POST',
        `${T}/tables/${t1}/orders`,
        { ...lassi(menu), customer },
        { 'idempotency-key': key() },
      );
    for (const bad of [
      { name: '', phone: '' },
      { name: 'Asha', phone: '12345' },
      { name: '<b>', phone: '' },
      { name: 'Asha', phone: '', extra: 1 },
    ]) {
      expect((await send(bad)).status).toBe(422);
    }
    expect((await send({ name: 'Asha', phone: '' })).status).toBe(201);
    expect(await customerOf(owner, t1)).toEqual({ name: 'Asha', phoneMasked: null });
  });

  it('falls back to the guest who ordered, and is erased with the customer', async () => {
    const { tenant, owner, branchId, menu, tokens } = await setup();
    const { t2 } = await tableIds(owner, branchId);
    await owner.put(`${T}/branches/${branchId}/settings`, { orderConfirmation: 'auto' });
    const phone = await guest(tokens[0], 'Meera');
    const order = (await place(phone, lassi(menu))).body?.data.order;
    const placed = await db.select().from(orders).where(eq(orders.id, order.id)).get();
    const guestBill = (await issueShown(owner, placed?.diningSessionId as string)).body?.data
      .bill as BillDto;
    expect(guestBill.customer).toEqual({ name: 'Meera', phoneMasked: null });
    const s2 = await takeOrder(owner, t2, {
      ...lassi(menu),
      customer: { name: 'Ravi', phone: '9123456780' },
    });
    const bill = (await issueShown(owner, s2)).body?.data.bill as BillDto;
    const [row] = await db.select().from(customers).where(eq(customers.tenantId, tenant.id)).all();
    expect((await owner.request('DELETE', `${T}/customers/${row?.id}`)).status).toBeLessThan(300);
    expect(((await owner.get(`${T}/bills/${bill.id}`)).body?.data.bill as BillDto).customer).toBe(
      null,
    );
    expect(await customerOf(owner, t2)).toBeNull();
  });
});

describe('earlier bills (D-247)', () => {
  it('are found by day, number, table and customer, only in the own outlet', async () => {
    const { tenant, owner, branchId, menu } = await setup();
    const { t1, t2 } = await tableIds(owner, branchId);
    const a = await takeOrder(owner, t1, {
      ...lassi(menu),
      customer: { name: 'Asha Rao', phone: '9876543210' },
    });
    const billA = (await issueShown(owner, a)).body?.data.bill as BillDto;
    const b = await takeOrder(owner, t2, lassi(menu, 2));
    const billB = (await issueShown(owner, b)).body?.data.bill as BillDto;
    // Move the first one a month back.
    await db
      .update(bills)
      .set({ issuedAt: Date.parse('2026-01-15T20:00:00Z') })
      .where(eq(bills.id, billA.id as string));

    const find = async (query: string, client = owner) => {
      const res = await client.get(`${T}/branches/${branchId}/bills${query}`);
      expect(res.status).toBe(200);
      return (res.body?.data.bills as { id: string }[]).map((x) => x.id);
    };
    expect(await find('')).toEqual([billB.id, billA.id]);
    // 20:00 UTC is the next day in India.
    expect(await find('?from=2026-01-16&to=2026-01-16')).toEqual([billA.id]);
    expect(await find('?from=2026-01-15&to=2026-01-15')).toEqual([]);
    expect(await find('?search=asha')).toEqual([billA.id]);
    expect(await find('?search=98765%2043210')).toEqual([billA.id]);
    expect(await find('?search=t2')).toEqual([billB.id]);
    expect(await find(`?search=${encodeURIComponent(billB.invoice?.number ?? '')}`)).toEqual([
      billB.id,
    ]);
    expect(await find('?search=%25')).toEqual([]);
    expect(await find('?offset=1')).toEqual([billA.id]);

    const path = `${T}/branches/${branchId}/bills`;
    expect((await owner.get(`${path}?from=2026-13-45`)).status).toBe(400);
    expect((await owner.get(`${path}?from=yesterday`)).status).toBe(422);
    expect((await (await staff(tenant.id, 'accountant')).client.get(path)).status).toBe(200);
    expect((await (await staff(tenant.id, 'kitchen_staff')).client.get(path)).status).toBe(403);
    expect((await (await tenantWithMember()).client.get(path)).status).toBe(404);
    const elsewhere = await outlet(owner);
    const other = await staff(tenant.id, 'counter', [elsewhere.branchId]);
    expect((await other.client.get(path)).status).toBe(404);
  });
});

describe('the UPI code on bills (D-248)', () => {
  it('pays the exact amount due, follows part payments, and never settles a bill', async () => {
    const { tenant, owner, branchId, menu } = await setup();
    const { t1, t2 } = await tableIds(owner, branchId);
    const s1 = await takeOrder(owner, t1, lassi(menu));
    const read = async (id: string | null) =>
      (await owner.get(`${T}/bills/${id}`)).body?.data.bill as BillDto;
    const bill = (await issueShown(owner, s1)).body?.data.bill as BillDto;
    expect(bill.upi).toBeNull();

    const saved = await saveSettings(owner, { upiId: 'masala@okaxis', upiPayeeName: '' });
    expect(saved.body?.data.settings).toMatchObject({ upiId: 'masala@okaxis', upiPayeeName: null });
    const upi = (await read(bill.id)).upi;
    expect(upi).toMatchObject({ upiId: 'masala@okaxis', amountMinor: 10_400 });
    expect(upi?.payeeName.length).toBeGreaterThan(0);
    const fields = new URL(upi?.uri ?? '').searchParams;
    expect(Object.fromEntries(fields)).toEqual({
      pa: 'masala@okaxis',
      pn: upi?.payeeName,
      tr: bill.id?.replaceAll('-', ''),
      tn: `Bill ${bill.invoice?.number.replace('/', '-')}`,
      am: '104.00',
      cu: 'INR',
    });
    // Reading the code changes nothing: the bill waits for staff to record the money.
    expect(await read(bill.id)).toMatchObject({ status: 'issued', paidMinor: 0 });

    // Another bill has its own amount; a part payment lowers this one.
    const s2 = await takeOrder(owner, t2, lassi(menu, 2));
    expect(((await issueShown(owner, s2)).body?.data.bill as BillDto).upi?.amountMinor).toBe(
      20_800,
    );
    const pay = (amountMinor: number, expectedDueMinor: number) =>
      owner.request(
        'POST',
        `${T}/bills/${bill.id}/payments`,
        { method: 'upi', amountMinor, reference: 'UTR123456', payerLabel: null, expectedDueMinor },
        { 'idempotency-key': key() },
      );
    expect((await pay(4_000, 10_400)).status).toBe(201);
    expect((await read(bill.id)).upi?.uri).toContain('&am=64.00&');
    expect((await pay(6_400, 6_400)).status).toBe(201);
    expect(await read(bill.id)).toMatchObject({ status: 'paid', upi: null });

    // The log says it changed without holding the whole UPI ID.
    const logs = JSON.stringify(
      await db.select().from(auditLogs).where(eq(auditLogs.tenantId, tenant.id)).all(),
    );
    expect(logs).toContain('ma•••@okaxis');
    expect(logs).not.toContain('masala@okaxis');
  });

  it('is switched off per outlet by its manager, who cannot change where it pays', async () => {
    const { tenant, owner, branchId, menu } = await setup();
    const { t1 } = await tableIds(owner, branchId);
    await saveSettings(owner, { upiId: 'masala@okaxis', upiPayeeName: 'Masala Pay' });
    const s1 = await takeOrder(owner, t1, lassi(menu));
    const bill = (await issueShown(owner, s1)).body?.data.bill as BillDto;
    expect(bill.upi?.payeeName).toBe('Masala Pay');

    const manager = await staff(tenant.id, 'branch_manager', [branchId]);
    const settings = `${T}/branches/${branchId}/settings`;
    const off = await manager.client.put(settings, { upiQrOnBills: false });
    expect(off.body?.data.settings.upiQrOnBills).toBe(false);
    expect(((await owner.get(`${T}/bills/${bill.id}`)).body?.data.bill as BillDto).upi).toBeNull();
    expect((await saveSettings(manager.client, { upiId: 'mine@okaxis' })).status).toBe(403);
    const waiter = await staff(tenant.id, 'waiter');
    expect((await waiter.client.put(settings, { upiQrOnBills: true })).status).toBe(403);
    const elsewhere = await outlet(owner);
    expect(
      (
        await manager.client.put(`${T}/branches/${elsewhere.branchId}/settings`, {
          upiQrOnBills: false,
        })
      ).status,
    ).toBe(404);
    // Settings saved by an older screen, without the UPI fields, keep them.
    await saveSettings(owner, { gstRateBps: 1200 });
    expect((await owner.get(SETTINGS)).body?.data.settings.upiId).toBe('masala@okaxis');
    expect((await saveSettings(owner, { upiId: 'not a upi id' })).status).toBe(422);
  });
});
