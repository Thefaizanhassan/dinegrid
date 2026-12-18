import { computeBill } from '@dinegrid/shared';
import { describe, expect, it } from 'vitest';
import { guest, key, outlet, place, sampleOrder, setup, T } from '../../../test/helpers/orders';
import { tenantWithMember } from '../../../test/helpers/tenants';

/**
 * A sweep across the restaurant API (D-219 report): the owner of restaurant B, fully signed
 * in with every permission in B, tries restaurant A's outlets, floors, tables, menu, orders,
 * dining sessions and bills by id. Every request must be refused as if the thing did not
 * exist (404) or not allowed (403), nothing may change in A, and B's own lists stay empty of A.
 */
describe('restaurants cannot reach each other', () => {
  it("refuses every read and write on another restaurant's ids", async () => {
    const a = await setup();
    const phone = await guest(a.tokens[0], 'Meera');
    const placed = await place(phone, sampleOrder(a.menu));
    expect(placed.status).toBe(201);
    const orderId = placed.body?.data.order.id as string;
    expect((await a.owner.post(`${T}/orders/${orderId}/confirm`, {})).status).toBe(200);
    const tables = (await a.owner.get(`${T}/branches/${a.branchId}/tables`)).body?.data.tables;
    const tableId = tables[0].id as string;
    const floorId = tables[0].floorId as string;
    const sessions = (await a.owner.get(`${T}/branches/${a.branchId}/dining-sessions`)).body?.data
      .sessions;
    const sessionId = sessions[0].id as string;
    const view = (await a.owner.get(`${T}/dining-sessions/${sessionId}/billing`)).body?.data;
    const lines = view?.draft?.lines ?? [];
    const totals = computeBill({
      lines,
      discount: null,
      serviceChargeBps: view?.serviceChargeBps ?? 0,
    });
    const bill = await a.owner.post(
      `${T}/dining-sessions/${sessionId}/bills`,
      {
        discount: null,
        serviceChargeRemoved: false,
        expectedLineCount: lines.length,
        expectedTotalMinor: totals.totalMinor,
      },
      { 'idempotency-key': key() },
    );
    expect(bill.status, JSON.stringify(bill.body)).toBe(201);
    const billId =
      (bill.body?.data.bill?.id as string | undefined) ?? '00000000-0000-7000-8000-000000000000';

    const paid = await a.owner.post(
      `${T}/bills/${billId}/payments`,
      {
        method: 'cash',
        amountMinor: 100,
        tenderedMinor: 100,
        payerLabel: null,
        expectedDueMinor: totals.totalMinor,
      },
      {
        'idempotency-key': key(),
      },
    );
    expect(paid.status, JSON.stringify(paid.body)).toBe(201);
    const paymentId = paid.body?.data.bill.payments[0].id as string;

    const b = await tenantWithMember({ tenant: { name: 'Other Place' } });
    const own = await outlet(b.client);

    const reads = [
      `/branches/${a.branchId}`,
      `/branches/${a.branchId}/settings`,
      `${T}/branches/${a.branchId}/tables`,
      `${T}/branches/${a.branchId}/floors`,
      `${T}/branches/${a.branchId}/floor`,
      `${T}/branches/${a.branchId}/orders`,
      `${T}/branches/${a.branchId}/counter`,
      `${T}/branches/${a.branchId}/kitchen`,
      `${T}/branches/${a.branchId}/waiter`,
      `${T}/branches/${a.branchId}/assistance`,
      `${T}/branches/${a.branchId}/dining-sessions`,
      `${T}/branches/${a.branchId}/billing`,
      `${T}/branches/${a.branchId}/menu`,
      `${T}/branches/${a.branchId}/stations`,
      `${T}/branches/${a.branchId}/assignments`,
      `${T}/tables/${tableId}`,
      `${T}/tables/${tableId}/assignments`,
      `${T}/menu/items/${a.menu.tikka}`,
      `${T}/orders/${orderId}`,
      `${T}/dining-sessions/${sessionId}`,
      `${T}/dining-sessions/${sessionId}/billing`,
      `${T}/bills/${billId}`,
    ].map((p) => (p.startsWith('/branches') ? `${T}${p}` : p));
    const writes: [string, string, unknown][] = [
      ['PATCH', `${T}/branches/${a.branchId}`, { name: 'Taken' }],
      ['POST', `${T}/branches/${a.branchId}/archive`, {}],
      ['POST', `${T}/branches/${a.branchId}/tables`, { floorId, code: 'X9', seats: 2 }],
      ['PATCH', `${T}/floors/${floorId}`, { name: 'Taken' }],
      ['PATCH', `${T}/tables/${tableId}`, { seats: 9 }],
      ['POST', `${T}/menu/items/${a.menu.tikka}/archive`, {}],
      ['POST', `${T}/orders/${orderId}/cancel`, { reason: 'Not yours' }],
      ['POST', `${T}/orders/${orderId}/confirm`, {}],
      ['POST', `${T}/dining-sessions/${sessionId}/close`, {}],
      [
        'POST',
        `${T}/bills/${billId}/payments`,
        {
          method: 'cash',
          amountMinor: 100,
          tenderedMinor: 100,
          payerLabel: null,
          expectedDueMinor: totals.totalMinor,
        },
      ],
      [
        'POST',
        `${T}/bills/${billId}/refunds`,
        {
          paymentId,
          amountMinor: 100,
          reason: 'Not yours',
          reference: null,
          expectedRefundableMinor: 100,
        },
      ],
    ];

    const answers: Record<string, number> = {};
    for (const path of reads) answers[`GET ${path}`] = (await b.client.get(path)).status;
    for (const [method, path, body] of writes) {
      answers[`${method} ${path}`] = (
        await b.client.request(method, path, body, { 'idempotency-key': key() })
      ).status;
    }
    const leaked = Object.entries(answers).filter(([, s]) => s !== 404 && s !== 403);
    expect(leaked).toEqual([]);

    // Nothing changed in A.
    const order = (await a.owner.get(`${T}/orders/${orderId}`)).body?.data.order;
    expect(order.status).toBe('confirmed');
    expect(
      (await a.owner.get(`${T}/menu/items/${a.menu.tikka}`)).body?.data.item.archivedAt,
    ).toBeNull();
    expect((await a.owner.get(`${T}/branches/${a.branchId}`)).status).toBe(200);
    const aBill = (await a.owner.get(`${T}/bills/${billId}`)).body?.data.bill;
    expect(aBill.payments).toHaveLength(1);
    expect(aBill.payments[0].refundedMinor).toBe(0);

    // B's own lists hold nothing of A's.
    const bOrders = await b.client.get(`${T}/branches/${own.branchId}/orders`);
    expect(bOrders.status).toBe(200);
    expect(JSON.stringify(bOrders.body)).not.toContain(orderId);
    const bTables = await b.client.get(`${T}/branches/${own.branchId}/tables`);
    expect(JSON.stringify(bTables.body)).not.toContain(tableId);
  });
});
