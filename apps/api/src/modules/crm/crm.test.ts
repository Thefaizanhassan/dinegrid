import { env } from 'cloudflare:workers';
import {
  computeBill,
  type BillCustomerDto,
  type CustomerAccountDto,
  type CustomerListDto,
  type CustomerProfileDto,
  type SessionBillingDto,
} from '@dinegrid/shared';
import { eq } from 'drizzle-orm';
import { describe, expect, it } from 'vitest';
import { createDb } from '../../db/client';
import {
  auditLogs,
  billCustomers,
  bills,
  customers,
  guestSessions,
  loyaltyEntries,
  otpChallenges,
} from '../../db/schema';
import type { OtpSender } from '../../lib/otp';
import { testClient, type TestClient } from '../../../test/helpers/http';
import { G, key, outlet, place, sampleOrder, setup, staff, T } from '../../../test/helpers/orders';
import { setSubscription, tenantWithMember } from '../../../test/helpers/tenants';

/** Task 6.1 (D-236): the restaurant's customers, for staff and on the customer's phone. */

const db = createDb(env.DB);
let phones = 0;
const newPhone = () => `97${String(++phones).padStart(8, '0')}`;

/** A guest at a table with their number verified. */
async function verified(token: string, phone: string, displayName = 'Meera') {
  let code = '';
  const sender: OtpSender = {
    name: 'test',
    send: async (m) => {
      code = m.code;
      return {};
    },
  };
  const client = testClient({ otpSender: sender });
  await client.post(`${G}/session`, { qrToken: token, displayName });
  const asked = await client.post(`${G}/session/phone/code`, { phone });
  const challengeId = asked.body?.data.challengeId as string;
  const res = await client.post(`${G}/session/phone/verify`, { challengeId, code });
  expect(res.status, JSON.stringify(res.body)).toBe(200);
  return client;
}

const list = async (client: TestClient, query = '') =>
  (await client.get(`${T}/customers${query}`)).body?.data as CustomerListDto;
const profile = async (client: TestClient, id: string) =>
  (await client.get(`${T}/customers/${id}`)).body?.data.customer as CustomerProfileDto;

/** A verified guest orders, and staff bill the table to them. */
async function visit() {
  const s = await setup();
  const phone = newPhone();
  const meera = await verified(s.tokens[0], phone);
  const placed = await place(meera, sampleOrder(s.menu));
  expect(placed.status).toBe(201);
  const sessionId = placed.body?.data.order.diningSessionId as string;
  await s.owner.post(`${T}/orders/${placed.body?.data.order.id}/confirm`, {});
  const view = (await s.owner.get(`${T}/dining-sessions/${sessionId}/billing`)).body
    ?.data as SessionBillingDto;
  const customer = view.offers?.guests[0] as BillCustomerDto;
  const lines = view.draft?.lines ?? [];
  const { totalMinor } = computeBill({ lines, discount: null, serviceChargeBps: 0 });
  const bill = await s.owner.request(
    'POST',
    `${T}/dining-sessions/${sessionId}/bills`,
    {
      discount: null,
      serviceChargeRemoved: false,
      customerId: customer.id,
      expectedLineCount: lines.length,
      expectedTotalMinor: totalMinor,
    },
    { 'idempotency-key': key() },
  );
  expect(bill.status, JSON.stringify(bill.body)).toBe(201);
  const billId = bill.body?.data.bill.id as string;
  await s.owner.request(
    'POST',
    `${T}/bills/${billId}/payments`,
    {
      method: 'cash',
      amountMinor: totalMinor,
      tenderedMinor: totalMinor,
      payerLabel: null,
      expectedDueMinor: totalMinor,
    },
    { 'idempotency-key': key() },
  );
  return { ...s, phone, meera, customer, billId, totalMinor };
}

describe('customers for staff', () => {
  it('offers the verified guest on the bill and builds their profile from the visit', async () => {
    const v = await visit();
    expect(v.customer).toMatchObject({ name: 'Meera', visits: 1, points: 0, tier: null });
    expect(v.customer.phoneMasked).not.toContain(v.phone.slice(0, 6));

    const { customers: rows, total } = await list(v.owner);
    expect(total).toBe(1);
    // Verified at the table and on its bill is one visit, not two.
    expect(rows[0]).toMatchObject({
      name: 'Meera',
      verified: true,
      visits: 1,
      spentMinor: v.totalMinor,
      segments: ['new'],
    });
    expect(JSON.stringify(rows)).not.toContain(v.phone);
    const p = await profile(v.owner, v.customer.id);
    expect(p).toMatchObject({
      phone: `+91${v.phone}`,
      averageMinor: v.totalMinor,
      favourites: [
        { name: 'Paneer Tikka', quantity: 2 },
        { name: 'Lassi', quantity: 1 },
      ],
    });
    expect(p.bills).toMatchObject([{ id: v.billId, status: 'paid', totalMinor: v.totalMinor }]);
  });

  it('are found by name, part of the number, group and consent', async () => {
    const s = await setup();
    const one = newPhone();
    const add = (phone: string, name: string | null) =>
      s.owner.post(`${T}/customers`, { phone, name });
    const asha = (await add(one, 'Asha')).body?.data.customer as BillCustomerDto;
    await add(newPhone(), 'Ravi');
    expect((await list(s.owner, '?search=ash')).customers.map((c) => c.name)).toEqual(['Asha']);
    expect((await list(s.owner, `?search=${one.slice(-4)}`)).customers[0]?.id).toBe(asha.id);
    // Typed characters are matched as they are: % and _ find nothing by themselves.
    expect((await list(s.owner, '?search=_')).total).toBe(0);
    expect((await list(s.owner, '?segment=new')).total).toBe(0);
    expect((await list(s.owner, '?optedIn=true')).total).toBe(0);
    await s.owner.patch(`${T}/customers/${asha.id}`, {
      name: 'Asha',
      note: 'Likes the window',
      marketingOptIn: true,
    });
    expect((await list(s.owner, '?optedIn=true')).customers.map((c) => c.id)).toEqual([asha.id]);
    expect((await list(s.owner, '?limit=1&sort=visits')).total).toBe(2);
  });

  it('are added once per number, and counter staff see only what a bill needs', async () => {
    const s = await setup();
    const { client } = await staff(s.tenant.id, 'counter');
    const phone = newPhone();
    const first = await client.post(`${T}/customers`, { phone, name: 'Asha' });
    expect(first.status).toBe(201);
    const second = await client.post(`${T}/customers`, { phone: `+91 ${phone}`, name: 'Other' });
    expect(second.status).toBe(200);
    expect(second.body?.data).toMatchObject({ existed: true, customer: { name: 'Asha' } });
    const found = await client.post(`${T}/customers/lookup`, { phone });
    expect(found.body?.data.customer.id).toBe(first.body?.data.customer.id);
    expect(JSON.stringify(found.body)).not.toContain(phone);
    expect(
      (await client.post(`${T}/customers/lookup`, { phone: newPhone() })).body?.data.customer,
    ).toBeNull();
    expect((await client.get(`${T}/customers`)).status).toBe(403);
    expect((await client.get(`${T}/customers/${found.body?.data.customer.id}`)).status).toBe(403);
    const { client: kitchen } = await staff(s.tenant.id, 'kitchen_staff');
    expect((await kitchen.post(`${T}/customers/lookup`, { phone })).status).toBe(403);
    // The activity log says someone was added, never the number.
    const log = await db.select().from(auditLogs).where(eq(auditLogs.tenantId, s.tenant.id)).all();
    expect(log.some((l) => l.action === 'customer.created')).toBe(true);
    expect(JSON.stringify(log)).not.toContain(phone);
  });

  it('someone added by staff who verifies the number later is the same customer', async () => {
    const s = await setup();
    const phone = newPhone();
    const added = await s.owner.post(`${T}/customers`, { phone, name: 'Asha' });
    const id = added.body?.data.customer.id as string;
    expect((await list(s.owner)).customers[0]).toMatchObject({ verified: false, visits: 0 });
    await verified(s.tokens[0], phone);
    expect((await list(s.owner)).customers).toMatchObject([{ id, verified: true, visits: 1 }]);
  });

  it('a manager of one outlet sees its customers, with the visits and spending there', async () => {
    const v = await visit();
    const second = await outlet(v.owner);
    const here = await staff(v.tenant.id, 'branch_manager', [v.branchId]);
    const there = await staff(v.tenant.id, 'branch_manager', [second.branchId]);
    expect((await list(here.client)).customers).toMatchObject([{ spentMinor: v.totalMinor }]);
    expect((await list(there.client)).total).toBe(0);
    expect((await there.client.get(`${T}/customers/${v.customer.id}`)).status).toBe(404);
    // The customer belongs to the whole restaurant: one outlet cannot remove them.
    expect((await here.client.delete(`${T}/customers/${v.customer.id}`)).status).toBe(403);
  });

  it('stay in their restaurant and need the plan', async () => {
    const v = await visit();
    const b = await tenantWithMember();
    const url = `${T}/customers/${v.customer.id}`;
    const edit = { name: 'X', note: null, marketingOptIn: false };
    expect((await list(b.client)).total).toBe(0);
    expect((await b.client.get(url)).status).toBe(404);
    expect((await b.client.patch(url, edit)).status).toBe(404);
    expect((await b.client.delete(url)).status).toBe(404);
    const correct = { requestId: key(), points: 5, reason: 'Mine now' };
    expect((await b.client.post(`${url}/points`, correct)).status).toBe(404);
    const found = await b.client.post(`${T}/customers/lookup`, { phone: v.phone });
    expect(found.body?.data.customer).toBeNull();
    await setSubscription(v.tenant.id, { plan: 'starter' });
    expect((await v.owner.get(`${T}/customers`)).body?.error?.code).toBe('FEATURE_NOT_IN_PLAN');
  });

  it('are removed for good on request; the bill stays', async () => {
    const v = await visit();
    await v.owner.post(`${T}/customers/${v.customer.id}/points`, {
      requestId: key(),
      points: 5,
      reason: 'Gift',
    });
    expect((await v.owner.delete(`${T}/customers/${v.customer.id}`)).status).toBe(200);
    const mine = <T extends { tenantId: string }>(rows: T[]) =>
      rows.filter((r) => r.tenantId === v.tenant.id);
    expect(mine(await db.select().from(customers).all())).toEqual([]);
    expect(mine(await db.select().from(otpChallenges).all())).toEqual([]);
    expect(mine(await db.select().from(loyaltyEntries).all())).toEqual([]);
    expect(mine(await db.select().from(billCustomers).all())).toEqual([]);
    expect(mine(await db.select().from(guestSessions).all())[0]).toMatchObject({
      customerId: null,
      displayName: null,
    });
    expect(mine(await db.select().from(bills).all())).toHaveLength(1);
  });
});

describe('the customer’s own account', () => {
  it('shows their points and keeps their choice about offers', async () => {
    const v = await visit();
    const mine = async () =>
      (await v.meera.get(`${G}/session/account`)).body?.data as CustomerAccountDto;
    expect(await mine()).toMatchObject({ loyalty: null, marketingOptIn: false, visits: 1 });
    await v.owner.put(`${T}/loyalty-settings`, {
      version: null,
      enabled: true,
      pointsPer100: 10,
      pointValueMinor: 25,
      minRedeemPoints: 100,
      maxRedeemBps: 5_000,
      tiers: [{ name: 'Gold', fromSpendMinor: 10_000_000, earnPercent: 150 }],
    });
    await v.owner.post(`${T}/customers/${v.customer.id}/points`, {
      requestId: key(),
      points: 40,
      reason: 'Gift',
    });
    expect((await mine()).loyalty).toMatchObject({
      balance: 40,
      worthMinor: 1_000,
      tier: null,
      next: { name: 'Gold', needMinor: 10_000_000 - v.totalMinor },
    });
    await v.meera.patch(`${G}/session/account`, { marketingOptIn: true });
    expect(await mine()).toMatchObject({ marketingOptIn: true, prefersVeg: false });
    expect((await profile(v.owner, v.customer.id)).marketingOptIn).toBe(true);
    // What staff wrote about them is never sent to their phone.
    await v.owner.patch(`${T}/customers/${v.customer.id}`, {
      name: 'Meera',
      note: 'Complains a lot',
      marketingOptIn: true,
    });
    expect(JSON.stringify(await mine())).not.toContain('Complains');
  });
});
