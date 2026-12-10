import { env } from 'cloudflare:workers';
import { computeBill, type BillDto, type SessionBillingDto } from '@dinegrid/shared';
import { and, eq } from 'drizzle-orm';
import { describe, expect, it } from 'vitest';
import { createDb } from '../../db/client';
import { auditLogs, outboxEvents, payments } from '../../db/schema';
import type { TestClient } from '../../../test/helpers/http';
import { key, outlet, setup, staff, T, type Menu } from '../../../test/helpers/orders';
import { tenantWithMember } from '../../../test/helpers/tenants';

/**
 * Tasks 4.4 and 4.6: cash, card and UPI payments taken by staff, in parts by several
 * payers; a bill is paid when they cover it and can never be paid past its total.
 */

const db = createDb(env.DB);

async function tableId(client: TestClient, branchId: string, code = 'T1') {
  const res = await client.get(`${T}/branches/${branchId}/tables`);
  const tables = res.body?.data.tables as { id: string; code: string }[];
  return tables.find((t) => t.code === code)?.id as string;
}

const lassi = (m: Menu, quantity: number) => ({
  lines: [{ itemId: m.lassi, variantId: m.lassiRegular, quantity }],
  note: null,
  expectedTotalMinor: quantity * 9900 + Math.round(quantity * 9900 * 0.05),
});

/** Takes an order of `quantity` lassis at T1 and issues its bill. */
async function issuedBill(client: TestClient, branchId: string, menu: Menu, quantity = 3) {
  const table = await tableId(client, branchId);
  const order = await client.request('POST', `${T}/tables/${table}/orders`, lassi(menu, quantity), {
    'idempotency-key': key(),
  });
  expect(order.status).toBe(201);
  const sessionId = order.body?.data.order.diningSessionId as string;
  const view = (await client.get(`${T}/dining-sessions/${sessionId}/billing`)).body
    ?.data as SessionBillingDto;
  const lines = view.draft?.lines ?? [];
  const totals = computeBill({ lines, discount: null, serviceChargeBps: view.serviceChargeBps });
  const res = await client.request(
    'POST',
    `${T}/dining-sessions/${sessionId}/bills`,
    {
      discount: null,
      serviceChargeRemoved: false,
      expectedLineCount: lines.length,
      expectedTotalMinor: totals.totalMinor,
    },
    { 'idempotency-key': key() },
  );
  expect(res.status).toBe(201);
  return res.body?.data.bill as BillDto;
}

function pay(
  client: TestClient,
  billId: string,
  body: Record<string, unknown>,
  idempotencyKey: string | null = key(),
) {
  return client.request(
    'POST',
    `${T}/bills/${billId}/payments`,
    { payerLabel: null, ...body },
    idempotencyKey === null ? {} : { 'idempotency-key': idempotencyKey },
  );
}

describe('payments', () => {
  it('a bill is paid in parts by cash, card and UPI, with change for the cash', async () => {
    const { tenant, owner, branchId, menu } = await setup();
    const bill = await issuedBill(owner, branchId, menu);
    const total = bill.totals.totalMinor;
    expect(total % 100).toBe(0);
    expect(bill).toMatchObject({ status: 'issued', paidMinor: 0, dueMinor: total, payments: [] });

    const cash = await pay(owner, bill.id as string, {
      method: 'cash',
      amountMinor: 100_00,
      tenderedMinor: 500_00,
      payerLabel: ' Asha ',
      expectedDueMinor: total,
    });
    expect(cash.status).toBe(201);
    const afterCash = cash.body?.data.bill as BillDto;
    expect(afterCash).toMatchObject({
      status: 'issued',
      paidMinor: 100_00,
      dueMinor: total - 100_00,
    });
    expect(afterCash.payments).toEqual([
      expect.objectContaining({
        method: 'cash',
        amountMinor: 100_00,
        tenderedMinor: 500_00,
        changeMinor: 400_00,
        reference: null,
        payerLabel: 'Asha',
        receivedBy: expect.objectContaining({ displayName: expect.any(String) }),
      }),
    ]);

    const card = await pay(owner, bill.id as string, {
      method: 'card',
      amountMinor: 100_00,
      reference: 'AUTH 4821',
      expectedDueMinor: total - 100_00,
    });
    expect(card.status).toBe(201);

    const rest = total - 200_00;
    const upi = await pay(owner, bill.id as string, {
      method: 'upi',
      amountMinor: rest,
      reference: '412345678901',
      payerLabel: 'Ravi',
      expectedDueMinor: rest,
    });
    expect(upi.status).toBe(201);
    const paid = upi.body?.data.bill as BillDto;
    expect(paid).toMatchObject({ status: 'paid', paidMinor: total, dueMinor: 0 });
    expect(paid.payments.map((p) => [p.method, p.amountMinor, p.changeMinor])).toEqual([
      ['cash', 100_00, 400_00],
      ['card', 100_00, null],
      ['upi', rest, null],
    ]);

    // Paid in full: nothing more is taken.
    const more = await pay(owner, bill.id as string, {
      method: 'cash',
      amountMinor: 100_00,
      tenderedMinor: 100_00,
      expectedDueMinor: 100_00,
    });
    expect(more.status).toBe(409);
    expect(more.body?.error.message).toBe('This bill is already paid in full.');

    // The outlet's screen: what was taken today by method, and no table left to collect from.
    const outletView = await owner.get(`${T}/branches/${branchId}/billing`);
    expect(outletView.body?.data.takenToday).toEqual({
      cash: 100_00,
      card: 100_00,
      upi: rest,
      online: 0,
    });
    expect(outletView.body?.data.issuedToday[0]).toMatchObject({ status: 'paid', dueMinor: 0 });

    const logged = await db
      .select()
      .from(auditLogs)
      .where(and(eq(auditLogs.tenantId, tenant.id), eq(auditLogs.action, 'payment.recorded')))
      .all();
    expect(logged).toHaveLength(3);
    // The reference is kept on the payment, not copied into the log.
    expect(JSON.stringify(logged.map((l) => l.data))).not.toContain('4821');
    const events = await db
      .select()
      .from(outboxEvents)
      .where(and(eq(outboxEvents.tenantId, tenant.id), eq(outboxEvents.type, 'table.updated')))
      .all();
    // One for the bill, one per payment.
    expect(events).toHaveLength(4);
  });

  it('refuses amounts the bill cannot take and details that are wrong', async () => {
    const { owner, branchId, menu } = await setup();
    const bill = await issuedBill(owner, branchId, menu);
    const id = bill.id as string;
    const due = bill.dueMinor;
    const fields = async (body: Record<string, unknown>) => {
      const res = await pay(owner, id, body);
      expect(res.status).toBe(422);
      return (res.body?.error.details?.fields as { path: string; message: string }[]).map(
        (f) => `${f.path}: ${f.message}`,
      );
    };

    expect(
      await fields({
        method: 'cash',
        amountMinor: due + 100,
        tenderedMinor: due + 100,
        expectedDueMinor: due,
      }),
    ).toEqual(['amountMinor: That is more than is due on the bill']);
    expect(
      await fields({
        method: 'cash',
        amountMinor: 100_00,
        tenderedMinor: 50_00,
        expectedDueMinor: due,
      }),
    ).toEqual(['tenderedMinor: The cash received is less than the amount']);
    expect(
      await fields({
        method: 'cash',
        amountMinor: 100_00,
        tenderedMinor: 2_100_00,
        expectedDueMinor: due,
      }),
    ).toEqual(['tenderedMinor: The change would be ₹2,000 or more. Check the cash received.']);
    expect(
      await fields({
        method: 'card',
        amountMinor: 100_50,
        reference: 'A123',
        expectedDueMinor: due,
      }),
    ).toEqual(['amountMinor: Enter the amount in whole rupees']);
    expect(
      await fields({
        method: 'card',
        amountMinor: 100_00,
        reference: '4111 1111 1111 1111',
        expectedDueMinor: due,
      }),
    ).toEqual([
      'reference: Do not enter a card number: use the approval code or the last 4 digits',
    ]);
    expect(
      await fields({ method: 'upi', amountMinor: 100_00, reference: 'ab', expectedDueMinor: due }),
    ).toEqual(['reference: Enter the reference (at least 4 characters)']);
    // Cash has no reference; online payments come only from the gateway (Task 4.5).
    expect(
      (
        await pay(owner, id, {
          method: 'cash',
          amountMinor: 100_00,
          tenderedMinor: 100_00,
          reference: 'X1234',
          expectedDueMinor: due,
        })
      ).status,
    ).toBe(422);
    expect(
      (await pay(owner, id, { method: 'online', amountMinor: 100_00, expectedDueMinor: due }))
        .status,
    ).toBe(422);

    const noKey = await pay(
      owner,
      id,
      { method: 'cash', amountMinor: 100_00, tenderedMinor: 100_00, expectedDueMinor: due },
      null,
    );
    expect(noKey.status).toBe(400);

    // A screen showing more due than there is gets the amount due now.
    const stale = await pay(owner, id, {
      method: 'cash',
      amountMinor: 100_00,
      tenderedMinor: 100_00,
      expectedDueMinor: due + 500_00,
    });
    expect(stale.status).toBe(409);
    expect(stale.body?.error.details?.dueMinor).toBe(due);

    const stored = await db.select().from(payments).where(eq(payments.billId, id)).all();
    expect(stored).toHaveLength(0);
  });

  it('the same request sent twice records one payment', async () => {
    const { owner, branchId, menu } = await setup();
    const bill = await issuedBill(owner, branchId, menu);
    const id = bill.id as string;
    const body = {
      method: 'cash',
      amountMinor: 100_00,
      tenderedMinor: 200_00,
      expectedDueMinor: bill.dueMinor,
    };
    const k = key();
    const first = await pay(owner, id, body, k);
    const again = await pay(owner, id, body, k);
    expect(first.status).toBe(201);
    expect(again.status).toBe(201);
    expect(again.res.headers.get('idempotent-replayed')).toBe('true');
    expect(again.body?.data.bill.paidMinor).toBe(100_00);
    const other = await pay(owner, id, { ...body, amountMinor: 200_00 }, k);
    expect(other.status).toBe(409);
    expect(await db.select().from(payments).where(eq(payments.billId, id)).all()).toHaveLength(1);
  });

  it('two people collecting the same bill at once: only one payment is taken', async () => {
    const { owner, tenant, branchId, menu } = await setup();
    const counter = await staff(tenant.id, 'counter', [branchId]);
    const bill = await issuedBill(owner, branchId, menu);
    const id = bill.id as string;
    const full = (method: 'cash' | 'upi') =>
      method === 'cash'
        ? {
            method,
            amountMinor: bill.dueMinor,
            tenderedMinor: bill.dueMinor,
            expectedDueMinor: bill.dueMinor,
          }
        : {
            method,
            amountMinor: bill.dueMinor,
            reference: 'RRN9876',
            expectedDueMinor: bill.dueMinor,
          };
    const results = await Promise.all([
      pay(owner, id, full('cash')),
      pay(counter.client, id, full('upi')),
    ]);
    expect(results.map((r) => r.status).sort()).toEqual([201, 409]);
    const stored = await db.select().from(payments).where(eq(payments.billId, id)).all();
    expect(stored).toHaveLength(1);
    const after = await owner.get(`${T}/bills/${id}`);
    expect(after.body?.data.bill).toMatchObject({
      status: 'paid',
      paidMinor: bill.totals.totalMinor,
    });

    // Shares of a split never add up past the total either: two halves sent at once both fit.
    const second = await issuedBill(owner, branchId, menu, 2);
    const half = second.dueMinor / 2 - ((second.dueMinor / 2) % 100);
    const a = await pay(owner, second.id as string, {
      method: 'cash',
      amountMinor: half,
      tenderedMinor: half,
      expectedDueMinor: second.dueMinor,
    });
    expect(a.status).toBe(201);
    const b = await pay(counter.client, second.id as string, {
      method: 'cash',
      amountMinor: second.dueMinor,
      tenderedMinor: second.dueMinor,
      expectedDueMinor: second.dueMinor,
    });
    expect(b.status).toBe(409);
    expect(b.body?.error.details?.dueMinor).toBe(second.dueMinor - half);
  });

  it('only staff who take payments, in their own outlets and restaurant', async () => {
    const { owner, tenant, branchId, menu } = await setup();
    const bill = await issuedBill(owner, branchId, menu);
    const id = bill.id as string;
    const body = {
      method: 'cash',
      amountMinor: 100_00,
      tenderedMinor: 100_00,
      expectedDueMinor: bill.dueMinor,
    };

    const waiter = await staff(tenant.id, 'waiter');
    expect((await pay(waiter.client, id, body)).status).toBe(403);
    const kitchen = await staff(tenant.id, 'kitchen_staff');
    expect((await pay(kitchen.client, id, body)).status).toBe(403);
    const elsewhere = await outlet(owner);
    const otherCounter = await staff(tenant.id, 'counter', [elsewhere.branchId]);
    expect((await pay(otherCounter.client, id, body)).status).toBe(404);
    const stranger = await tenantWithMember({ tenant: { name: 'Elsewhere' } });
    expect((await pay(stranger.client, id, body)).status).toBe(404);
    expect((await pay(owner, 'not-a-bill', body)).status).toBe(404);

    const counter = await staff(tenant.id, 'counter', [branchId]);
    expect((await pay(counter.client, id, body)).status).toBe(201);
  });
});
