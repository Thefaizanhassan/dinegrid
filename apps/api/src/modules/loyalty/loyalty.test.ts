import { env } from 'cloudflare:workers';
import {
  computeBill,
  type BillCustomerDto,
  type BillDto,
  type CouponDto,
  type CustomerProfileDto,
  type GuestOffersDto,
  type LoyaltySettingsDto,
  type OfferQuoteDto,
  type OnlineCheckoutDto,
  type SessionBillingDto,
} from '@dinegrid/shared';
import { and, eq } from 'drizzle-orm';
import { describe, expect, it } from 'vitest';
import { createDb } from '../../db/client';
import { auditLogs, couponRedemptions, customers, loyaltyEntries } from '../../db/schema';
import { billAtTable, fakeRazorpay, phoneAt, saveKeys } from '../../../test/helpers/gateway';
import { testClient, type TestClient } from '../../../test/helpers/http';
import { G, guest, key, outlet, setup, staff, T } from '../../../test/helpers/orders';
import { setSubscription, signIn, tenantWithMember } from '../../../test/helpers/tenants';

/** Tasks 6.2 and 6.3 (D-237, D-238): the points ledger and coupons on real bills. */

const db = createDb(env.DB);
let phones = 0;
const newPhone = () => `98${String(++phones).padStart(8, '0')}`;

const RULES = {
  version: null,
  enabled: true,
  pointsPer100: 10,
  pointValueMinor: 100,
  minRedeemPoints: 20,
  maxRedeemBps: 5_000,
  tiers: [{ name: 'Gold', fromSpendMinor: 50_000, earnPercent: 200 }],
};

const COUPON = {
  code: 'WELCOME10',
  description: 'Ten percent off your items',
  kind: 'percent',
  percentBps: 1_000,
  amountMinor: null,
  maxDiscountMinor: null,
  minSubtotalMinor: 0,
  startsAt: null,
  endsAt: null,
  totalLimit: null,
  perCustomerLimit: null,
  branchIds: null,
  showToGuests: true,
};

/** What an edit sends: everything but the code. */
const TERMS: Omit<typeof COUPON, 'code'> & { code?: string } = { ...COUPON };
delete TERMS.code;

type Shop = Awaited<ReturnType<typeof shop>>;
async function shop() {
  const s = await setup();
  expect((await s.owner.put(`${T}/loyalty-settings`, RULES)).status).toBe(200);
  const tables = (await s.owner.get(`${T}/branches/${s.branchId}/tables`)).body?.data.tables;
  return { ...s, tableId: tables[0].id as string, otherTableId: tables[1].id as string };
}

async function addCustomer(client: TestClient, name: string | null = 'Asha') {
  const res = await client.post(`${T}/customers`, { phone: newPhone(), name });
  expect(res.status, JSON.stringify(res.body)).toBe(201);
  return res.body?.data.customer as BillCustomerDto;
}

/** Staff take an order of lassis (₹99 each, 5 % GST) at a table; the sitting's id. */
async function order(s: Shop, quantity: number, tableId = s.tableId) {
  const res = await s.owner.request(
    'POST',
    `${T}/tables/${tableId}/orders`,
    {
      lines: [{ itemId: s.menu.lassi, variantId: s.menu.lassiRegular, quantity }],
      note: null,
      expectedTotalMinor: quantity * 9_900 + Math.round(quantity * 9_900 * 0.05),
    },
    { 'idempotency-key': key() },
  );
  expect(res.status, JSON.stringify(res.body)).toBe(201);
  return res.body?.data.order.diningSessionId as string;
}

type Offer = { customerId?: string | null; couponCode?: string | null; redeemPoints?: number };
const quote = (client: TestClient, sessionId: string, offer: Offer) =>
  client.post(`${T}/dining-sessions/${sessionId}/offer`, {
    customerId: null,
    couponCode: null,
    redeemPoints: 0,
    ...offer,
  });

async function billing(client: TestClient, sessionId: string) {
  return (await client.get(`${T}/dining-sessions/${sessionId}/billing`)).body
    ?.data as SessionBillingDto;
}

/** Issues the table's bill as the screen would, taking `discountMinor` off. */
async function issue(
  client: TestClient,
  sessionId: string,
  offer: Offer,
  discountMinor = 0,
  extra: Record<string, unknown> = {},
  idempotencyKey = key(),
) {
  const lines = (await billing(client, sessionId)).draft?.lines ?? [];
  const totals = computeBill({
    lines,
    discount: discountMinor > 0 ? { kind: 'amount', minor: discountMinor } : null,
    serviceChargeBps: 0,
  });
  return client.request(
    'POST',
    `${T}/dining-sessions/${sessionId}/bills`,
    {
      discount: null,
      serviceChargeRemoved: false,
      expectedLineCount: lines.length,
      expectedTotalMinor: totals.totalMinor,
      ...offer,
      ...extra,
    },
    { 'idempotency-key': idempotencyKey },
  );
}

async function issued(...args: Parameters<typeof issue>) {
  const res = await issue(...args);
  expect(res.status, JSON.stringify(res.body)).toBe(201);
  return res.body?.data.bill as BillDto;
}

async function pay(client: TestClient, bill: BillDto, amountMinor = bill.dueMinor) {
  const res = await client.request(
    'POST',
    `${T}/bills/${bill.id}/payments`,
    {
      method: 'cash',
      amountMinor,
      tenderedMinor: amountMinor,
      payerLabel: null,
      expectedDueMinor: bill.dueMinor,
    },
    { 'idempotency-key': key() },
  );
  expect(res.status, JSON.stringify(res.body)).toBe(201);
  return res.body?.data.bill as BillDto;
}

async function profile(client: TestClient, id: string) {
  return (await client.get(`${T}/customers/${id}`)).body?.data.customer as CustomerProfileDto;
}

/** The balance is always the sum of the ledger, and the last entry's balance. */
async function ledgerHolds(customerId: string) {
  const rows = await db
    .select()
    .from(loyaltyEntries)
    .where(eq(loyaltyEntries.customerId, customerId))
    .all();
  const customer = await db.select().from(customers).where(eq(customers.id, customerId)).get();
  expect(rows.reduce((sum, r) => sum + r.points, 0)).toBe(customer?.points);
  return rows.map((r) => [r.kind, r.points]);
}

describe('loyalty settings', () => {
  it('start off, save with versions, and only owners and restaurant managers see them', async () => {
    const { owner, tenant } = await setup();
    const first = (await owner.get(`${T}/loyalty-settings`)).body?.data
      .settings as LoyaltySettingsDto;
    expect(first).toMatchObject({ enabled: false, version: null });
    expect((await owner.put(`${T}/loyalty-settings`, RULES)).body?.data.settings.version).toBe(1);
    expect((await owner.put(`${T}/loyalty-settings`, RULES)).status).toBe(409);
    for (const role of ['branch_manager', 'counter', 'waiter', 'accountant'] as const) {
      const { client } = await staff(tenant.id, role);
      expect((await client.get(`${T}/loyalty-settings`)).status, role).toBe(403);
      expect((await client.get(`${T}/coupons`)).status, role).toBe(403);
      expect((await client.post(`${T}/coupons`, COUPON)).status, role).toBe(403);
    }
  });

  it('are part of the Professional and Enterprise plans', async () => {
    const s = await shop();
    const asha = await addCustomer(s.owner);
    const sessionId = await order(s, 2);
    await setSubscription(s.tenant.id, { plan: 'starter' });
    expect((await s.owner.get(`${T}/loyalty-settings`)).body?.error?.code).toBe(
      'FEATURE_NOT_IN_PLAN',
    );
    expect((await quote(s.owner, sessionId, { customerId: asha.id })).status).toBe(403);
    expect((await billing(s.owner, sessionId)).offers).toBeNull();
    // Billing itself goes on as before.
    await issued(s.owner, sessionId, {});
    await setSubscription(s.tenant.id, { plan: 'professional' });
    expect((await s.owner.get(`${T}/loyalty-settings`)).status).toBe(200);
  });
});

describe('points on bills', () => {
  it('are earned once, when the bill is paid in full, and faster in a tier', async () => {
    const s = await shop();
    const asha = await addCustomer(s.owner);
    // 5 lassis: ₹495 + 5 % = ₹520 rounded. 10 points per ₹100: 52.
    const bill = await issued(s.owner, await order(s, 5), { customerId: asha.id });
    expect(bill.totals.totalMinor).toBe(52_000);
    const half = await pay(s.owner, bill, 20_000);
    expect(await ledgerHolds(asha.id)).toEqual([]);
    await pay(s.owner, half);
    expect(await ledgerHolds(asha.id)).toEqual([['earn', 52]]);

    // ₹520 spent makes her Gold: the next bill earns double.
    expect(await profile(s.owner, asha.id)).toMatchObject({
      points: 52,
      tier: 'Gold',
      spentMinor: 52_000,
      visits: 1,
    });
    const next = await issued(s.owner, await order(s, 5, s.otherTableId), { customerId: asha.id });
    await pay(s.owner, next);
    expect(await ledgerHolds(asha.id)).toEqual([
      ['earn', 52],
      ['earn', 104],
    ]);
    const view = await billing(s.owner, next.diningSessionId);
    expect(view.offers?.bills).toEqual([
      {
        billId: next.id,
        customer: { id: asha.id, name: 'Asha', phoneMasked: expect.stringContaining('•') },
        couponCode: null,
        pointsRedeemed: 0,
        pointsEarned: 104,
      },
    ]);
  });

  it('come off a bill once, within the balance, the minimum and the share allowed', async () => {
    const s = await shop();
    const asha = await addCustomer(s.owner);
    const give = await s.owner.post(`${T}/customers/${asha.id}/points`, {
      requestId: key(),
      points: 300,
      reason: 'Moved from the paper card',
    });
    expect(give.status).toBe(200);
    const sessionId = await order(s, 4); // ₹396 of items: at most ₹198 = 198 points
    const tryPoints = async (redeemPoints: number) =>
      (await quote(s.owner, sessionId, { customerId: asha.id, redeemPoints })).body?.error?.details
        ?.fields;
    expect(await tryPoints(10)).toMatchObject([{ message: 'Use at least 20 points' }]);
    expect(await tryPoints(301)).toMatchObject([{ message: 'This customer has 300 points' }]);
    expect(await tryPoints(199)).toMatchObject([
      { message: 'At most 198 points can be used on this bill' },
    ]);
    const res = await quote(s.owner, sessionId, { customerId: asha.id, redeemPoints: 150 });
    expect(res.body?.data.offer as OfferQuoteDto).toMatchObject({
      discountMinor: 15_000,
      maxPoints: 198,
    });
    // Asking uses nothing.
    expect((await profile(s.owner, asha.id)).points).toBe(300);

    const offer = { customerId: asha.id, redeemPoints: 150 };
    const idem = key();
    const bill = await issued(s.owner, sessionId, offer, 15_000, {}, idem);
    expect(bill.discount).toMatchObject({ kind: 'amount', minor: 15_000, reason: '150 points' });
    expect(bill.totals.discountMinor).toBe(15_000);
    // The same request again answers with the same bill and uses nothing more.
    const again = await s.owner.request(
      'POST',
      `${T}/dining-sessions/${sessionId}/bills`,
      {
        discount: null,
        serviceChargeRemoved: false,
        expectedLineCount: 1,
        expectedTotalMinor: bill.totals.totalMinor,
        ...offer,
      },
      { 'idempotency-key': idem },
    );
    expect(again.body?.data.bill.id).toBe(bill.id);
    expect(await ledgerHolds(asha.id)).toEqual([
      ['adjust', 300],
      ['redeem', -150],
    ]);
  });

  it('cannot be spent at two tables at the same moment', async () => {
    const s = await shop();
    const asha = await addCustomer(s.owner);
    await s.owner.post(`${T}/customers/${asha.id}/points`, {
      requestId: key(),
      points: 100,
      reason: 'Welcome gift',
    });
    const one = await order(s, 5);
    const two = await order(s, 5, s.otherTableId);
    const offer = { customerId: asha.id, redeemPoints: 100 };
    const answers = await Promise.all([
      issue(s.owner, one, offer, 10_000),
      issue(s.owner, two, offer, 10_000),
    ]);
    expect(answers.map((a) => a.status).sort((a, b) => a - b)).toEqual([201, 422]);
    expect((await profile(s.owner, asha.id)).points).toBe(0);
    await ledgerHolds(asha.id);
  });

  it('follow refunds: part taken back, and all returned when the bill is cancelled', async () => {
    const s = await shop();
    const asha = await addCustomer(s.owner);
    await s.owner.post(`${T}/customers/${asha.id}/points`, {
      requestId: key(),
      points: 50,
      reason: 'Welcome gift',
    });
    expect((await s.owner.post(`${T}/coupons`, { ...COUPON, totalLimit: 1 })).status).toBe(201);
    const offer = { customerId: asha.id, redeemPoints: 50, couponCode: 'WELCOME10' };
    // ₹495 of items: 10 % is ₹49.50, 50 points are ₹50.
    let bill = await issued(s.owner, await order(s, 5), offer, 9_950);
    expect(bill.discount?.reason).toBe('Coupon WELCOME10, 50 points');
    bill = await pay(s.owner, bill);
    const total = bill.totals.totalMinor; // ₹415
    expect(total).toBe(41_500);
    const refund = async (amountMinor: number, refundable: number) => {
      const res = await s.owner.request(
        'POST',
        `${T}/bills/${bill.id}/refunds`,
        {
          paymentId: bill.payments[0]?.id,
          amountMinor,
          reason: 'Dish sent back',
          expectedRefundableMinor: refundable,
        },
        { 'idempotency-key': key() },
      );
      expect(res.status, JSON.stringify(res.body)).toBe(200);
    };
    await refund(10_000, total);
    // ₹415 earned 41; ₹315 earns 31.
    expect(await ledgerHolds(asha.id)).toEqual([
      ['adjust', 50],
      ['redeem', -50],
      ['earn', 41],
      ['reversal', -10],
    ]);
    const blocked = await quote(s.owner, await order(s, 1, s.otherTableId), {
      couponCode: 'WELCOME10',
    });
    expect(blocked.status).toBe(422);

    await refund(total - 10_000, total - 10_000);
    expect(await ledgerHolds(asha.id)).toEqual([
      ['adjust', 50],
      ['redeem', -50],
      ['earn', 41],
      ['reversal', -10],
      ['reversal', -31],
      ['returned', 50],
    ]);
    expect(await profile(s.owner, asha.id)).toMatchObject({ points: 50, spentMinor: 0 });
    // The coupon's only use came back with the bill.
    const free = await db
      .select()
      .from(couponRedemptions)
      .where(eq(couponRedemptions.tenantId, s.tenant.id))
      .all();
    expect(free).toHaveLength(1);
    expect(free[0]?.releasedAt).not.toBeNull();
  });

  it('are earned when a guest pays online, once however often it is confirmed', async () => {
    const razorpay = fakeRazorpay();
    const base = await setup();
    const owner = await signIn(
      base.user.email,
      base.user.password,
      testClient({ paymentGateway: razorpay.factory }),
    );
    await saveKeys(owner);
    await owner.put(`${T}/loyalty-settings`, RULES);
    const asha = await addCustomer(owner);
    const phone = await phoneAt(base.tokens[0], razorpay.factory);
    const bill = await billAtTable(owner, phone, base.menu, { customerId: asha.id });
    const checkout = (await phone.post(`${G}/bills/${bill.id}/online-payments`, {})).body?.data
      .checkout as OnlineCheckoutDto;
    const handler = await razorpay.pay(checkout.providerOrderId);
    for (let i = 0; i < 2; i++) {
      await phone.post(`${G}/online-payments/${checkout.attemptId}/confirm`, handler);
    }
    // 3 lassis: ₹297 + 5 % = ₹312: 31 points.
    expect(await ledgerHolds(asha.id)).toEqual([['earn', 31]]);
  });

  it('corrects a balance once per request, with a reason in the activity log', async () => {
    const s = await shop();
    const asha = await addCustomer(s.owner);
    const body = { requestId: key(), points: 25, reason: 'Birthday' };
    const url = `${T}/customers/${asha.id}/points`;
    await s.owner.post(url, body);
    expect((await s.owner.post(url, body)).status).toBe(200);
    expect((await s.owner.post(url, { ...body, points: 26 })).status).toBe(409);
    expect(await ledgerHolds(asha.id)).toEqual([['adjust', 25]]);
    const log = await db
      .select()
      .from(auditLogs)
      .where(and(eq(auditLogs.tenantId, s.tenant.id), eq(auditLogs.action, 'loyalty.adjusted')))
      .all();
    expect(log.map((l) => l.data)).toEqual([{ points: 25, reason: 'Birthday' }]);
    const { client } = await staff(s.tenant.id, 'counter');
    expect((await client.post(url, { ...body, requestId: key() })).status).toBe(403);
  });
});

describe('coupons', () => {
  it('are made, changed, archived and restored; a code is used once', async () => {
    const s = await shop();
    const made = (await s.owner.post(`${T}/coupons`, { ...COUPON, code: 'welcome10' })).body?.data
      .coupon as CouponDto;
    expect(made).toMatchObject({ code: 'WELCOME10', uses: 0, status: 'active', version: 1 });
    expect((await s.owner.post(`${T}/coupons`, COUPON)).status).toBe(422);
    const edit = { ...TERMS, version: 1, percentBps: 2_000 };
    const url = `${T}/coupons/${made.id}`;
    expect((await s.owner.put(url, edit)).body?.data.coupon).toMatchObject({
      percentBps: 2_000,
      version: 2,
    });
    expect((await s.owner.put(url, edit)).status).toBe(409);
    expect((await s.owner.post(`${url}/archive`, {})).body?.data.coupon.status).toBe('archived');
    const sessionId = await order(s, 2);
    const gone = await quote(s.owner, sessionId, { couponCode: 'WELCOME10' });
    expect(gone.body?.error?.details?.fields).toMatchObject([
      { path: 'couponCode', message: 'There is no coupon with this code' },
    ]);
    expect((await s.owner.post(`${url}/restore`, {})).body?.data.coupon.status).toBe('active');
    expect((await quote(s.owner, sessionId, { couponCode: 'WELCOME10' })).status).toBe(200);
  });

  it('work only within their dates, outlets, minimum and limits', async () => {
    const s = await shop();
    const asha = await addCustomer(s.owner);
    const second = await outlet(s.owner);
    const now = Date.now();
    const cases: [string, Record<string, unknown>, RegExp][] = [
      ['SOON', { startsAt: now + 60_000 }, /not started/],
      ['OVER', { endsAt: now - 60_000 }, /has ended/],
      ['ELSE', { branchIds: [second.branchId] }, /not work at this outlet/],
      ['BIGGER', { minSubtotalMinor: 50_000 }, /at least ₹500/],
      ['ONCE', { perCustomerLimit: 1 }, /choose the customer first/],
    ];
    const sessionId = await order(s, 2);
    for (const [code, extra, message] of cases) {
      expect((await s.owner.post(`${T}/coupons`, { ...COUPON, code, ...extra })).status).toBe(201);
      const res = await quote(s.owner, sessionId, { couponCode: code });
      expect(res.status, code).toBe(422);
      expect(res.body?.error?.details?.fields, code).toMatchObject([
        { message: expect.stringMatching(message) },
      ]);
    }
    const once = { couponCode: 'ONCE', customerId: asha.id };
    await issued(s.owner, sessionId, once, 1_980);
    const again = await quote(s.owner, await order(s, 2, s.otherTableId), once);
    expect(again.body?.error?.details?.fields).toMatchObject([
      { message: 'This customer has already used this coupon' },
    ]);
    // Another restaurant's outlet cannot be named.
    const other = await setup();
    const foreign = { ...COUPON, code: 'THEIRS', branchIds: [other.branchId] };
    expect((await s.owner.post(`${T}/coupons`, foreign)).status).toBe(422);
  });

  it('the last use goes to one of two bills issued at the same moment', async () => {
    const s = await shop();
    await s.owner.post(`${T}/coupons`, { ...COUPON, totalLimit: 1 });
    const one = await order(s, 5);
    const two = await order(s, 5, s.otherTableId);
    const offer = { couponCode: 'WELCOME10' };
    const answers = await Promise.all([
      issue(s.owner, one, offer, 4_950),
      issue(s.owner, two, offer, 4_950),
    ]);
    expect(answers.map((a) => a.status).sort((a, b) => a - b)).toEqual([201, 422]);
    const list = (await s.owner.get(`${T}/coupons`)).body?.data.coupons as CouponDto[];
    expect(list[0]).toMatchObject({ uses: 1, discountMinor: 4_950 });
  });

  it('need no discount permission, cannot join a staff discount, and never a wrong total', async () => {
    const s = await shop();
    await s.owner.post(`${T}/coupons`, COUPON);
    const { client } = await staff(s.tenant.id, 'counter');
    const sessionId = await order(s, 5);
    const offer = { couponCode: 'WELCOME10' };
    const discount = { kind: 'amount', minor: 100, reason: 'Friend' };
    expect((await issue(s.owner, sessionId, offer, 5_050, { discount })).status).toBe(400);
    // The screen shows no discount but sends a coupon: refused, nothing is issued.
    expect((await issue(client, sessionId, offer, 0)).status).toBe(409);
    expect((await issued(client, sessionId, offer, 4_950)).discount?.by?.displayName).toBeTruthy();
  });

  it('are shown to guests at the table only when the restaurant says so', async () => {
    const s = await shop();
    await s.owner.post(`${T}/coupons`, COUPON);
    await s.owner.post(`${T}/coupons`, { ...COUPON, code: 'SECRET', showToGuests: false });
    await s.owner.post(`${T}/coupons`, { ...COUPON, code: 'PAST', endsAt: Date.now() - 1 });
    expect((await testClient().get(`${G}/offers`)).status).toBe(401);
    const phone = await guest(s.tokens[0]);
    const offers = (await phone.get(`${G}/offers`)).body?.data as GuestOffersDto;
    expect(offers).toEqual({
      coupons: [
        { code: 'WELCOME10', description: 'Ten percent off your items', terms: '10 % off' },
      ],
      loyalty: { pointsPer100: 10, pointValueMinor: 100, minRedeemPoints: 20 },
    });
  });

  it('stay in their restaurant', async () => {
    const a = await shop();
    const made = (await a.owner.post(`${T}/coupons`, COUPON)).body?.data.coupon as CouponDto;
    const asha = await addCustomer(a.owner);
    const sessionId = await order(a, 2);
    const b = await tenantWithMember();
    const url = `${T}/coupons/${made.id}`;
    expect((await b.client.put(url, { ...TERMS, version: 1 })).status).toBe(404);
    expect((await b.client.post(`${url}/archive`, {})).status).toBe(404);
    expect((await b.client.get(`${T}/coupons`)).body?.data.coupons).toEqual([]);
    expect((await quote(b.client, sessionId, { couponCode: 'WELCOME10' })).status).toBe(404);
    // B's own bill cannot name A's customer or coupon.
    const c = await shop();
    const mine = await order(c, 2);
    expect((await quote(c.owner, mine, { customerId: asha.id })).status).toBe(422);
    expect((await quote(c.owner, mine, { couponCode: 'WELCOME10' })).status).toBe(422);
  });
});
