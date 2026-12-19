import { istDayKey, type BillDto, type TenantDashboardDto } from '@dinegrid/shared';
import { describe, expect, it } from 'vitest';
import { billAtTable, fakeRazorpay, phoneAt } from '../../../test/helpers/gateway';
import type { TestClient } from '../../../test/helpers/http';
import { key, setup, staff, T } from '../../../test/helpers/orders';

/** The restaurant dashboard's "today at a glance" (owner request). */

const dashboard = async (client: TestClient) => {
  const res = await client.get(`${T}/dashboard`);
  expect(res.status).toBe(200);
  return res.body?.data as TenantDashboardDto;
};

describe('tenant dashboard', () => {
  it('counts today’s orders, bills, money collected and open tables; money only for those who may see it', async () => {
    const base = await setup();
    const empty = await dashboard(base.owner);
    expect(empty.today).toEqual({
      orders: 0,
      openTables: 0,
      billsIssued: 0,
      salesMinor: 0,
      collectedMinor: 0,
    });
    expect(empty.days).toHaveLength(7);
    expect(empty.days[6]?.day).toBe(istDayKey(Date.now()));

    const phone = await phoneAt(base.tokens[0] as string, fakeRazorpay().factory);
    const bill = await billAtTable(base.owner, phone, base.menu);
    const total = bill.totals.totalMinor;
    const paid = await base.owner.request(
      'POST',
      `${T}/bills/${bill.id}/payments`,
      {
        method: 'cash',
        amountMinor: total,
        tenderedMinor: total,
        payerLabel: null,
        expectedDueMinor: total,
      },
      { 'idempotency-key': key() },
    );
    const after = paid.body?.data.bill as BillDto;
    const refund = await base.owner.post(`${T}/bills/${bill.id}/refunds`, {
      paymentId: after.payments[0]!.id,
      amountMinor: 50_00,
      reason: 'Dish sent back',
      expectedRefundableMinor: total,
    });
    expect(refund.status).toBe(200);

    const view = await dashboard(base.owner);
    expect(view.today).toEqual({
      orders: 1,
      openTables: 1,
      billsIssued: 1,
      salesMinor: total - 50_00,
      collectedMinor: total - 50_00,
    });
    expect(view.days[6]).toEqual({
      day: istDayKey(Date.now()),
      orders: 1,
      salesMinor: total - 50_00,
    });

    const waiter = await staff(base.tenant.id, 'waiter');
    const seen = await dashboard(waiter.client);
    expect(seen.today).toMatchObject({ orders: 1, salesMinor: null, collectedMinor: null });
    expect(seen.days[6]?.salesMinor).toBeNull();

    const other = await setup();
    expect((await dashboard(other.owner)).today.orders).toBe(0);
  }, 15_000);

  it('a member limited to other outlets sees nothing of this one', async () => {
    const base = await setup();
    const phone = await phoneAt(base.tokens[0] as string, fakeRazorpay().factory);
    await billAtTable(base.owner, phone, base.menu);
    const elsewhere = await staff(base.tenant.id, 'branch_manager', []);
    const view = await dashboard(elsewhere.client);
    expect(view.today).toMatchObject({ orders: 0, billsIssued: 0, salesMinor: 0, openTables: 0 });
  });
});
