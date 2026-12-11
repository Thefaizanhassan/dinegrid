import { env } from 'cloudflare:workers';
import {
  computeBill,
  type BillDto,
  type GuestBillsDto,
  type OnlineCheckoutDto,
  type PaymentGatewayViewDto,
  type SessionBillingDto,
} from '@dinegrid/shared';
import { and, eq } from 'drizzle-orm';
import { describe, expect, it } from 'vitest';
import { createDb } from '../../db/client';
import { auditLogs, gatewayOrders, paymentGatewayAccounts, payments } from '../../db/schema';
import { hmacSha256Hex } from '../../lib/crypto';
import {
  GatewayUnreachable,
  type GatewayFactory,
  type GatewayPayment,
} from '../../lib/payments/gateway';
import { testClient, type TestClient } from '../../../test/helpers/http';
import { G, key, setup, staff, T, type Menu } from '../../../test/helpers/orders';
import { signIn } from '../../../test/helpers/tenants';

/**
 * Task 4.5: guests pay their bill online through the restaurant's own Razorpay account.
 * Razorpay is replaced by a fake that behaves like it (orders, payments, signatures); the
 * server must never record a payment on the phone's word.
 */

const db = createDb(env.DB);

const KEY_ID = 'rzp_test_Abcdefgh1234';
const KEY_SECRET = 'key-secret-0001-xyz9';
const WEBHOOK_SECRET = 'webhook-secret-0001';

/** A stand-in for Razorpay, shared by every client of one test. */
function fakeRazorpay() {
  const orders = new Map<string, { amountMinor: number; receipt: string }>();
  const paymentsById = new Map<string, GatewayPayment>();
  const calls: string[] = [];
  let seq = 0;
  let down = false;
  let acceptsKeys = true;
  const factory: GatewayFactory = (credentials) => ({
    async createOrder(input) {
      calls.push(`createOrder:${credentials.keyId}`);
      if (down) throw new GatewayUnreachable();
      const id = `order_${String(++seq).padStart(8, '0')}`;
      orders.set(id, { amountMinor: input.amountMinor, receipt: input.receipt });
      return { id, amountMinor: input.amountMinor };
    },
    async fetchPayment(id) {
      calls.push('fetchPayment');
      if (down) throw new GatewayUnreachable();
      return paymentsById.get(id) ?? null;
    },
    async capturePayment(id, amountMinor) {
      calls.push('capturePayment');
      const p = paymentsById.get(id);
      if (!p) throw new Error('unknown payment');
      const captured = { ...p, status: 'captured' as const, amountMinor };
      paymentsById.set(id, captured);
      return captured;
    },
    async checkCredentials() {
      calls.push('checkCredentials');
      if (down) throw new GatewayUnreachable();
      return credentials.keySecret === KEY_SECRET && acceptsKeys ? 'ok' : 'rejected';
    },
  });
  return {
    factory,
    calls,
    setDown: (value: boolean) => (down = value),
    rejectKeys: () => (acceptsKeys = false),
    /** The guest pays in Checkout: what Razorpay's handler hands the phone. */
    async pay(
      orderId: string,
      options: { amountMinor?: number; status?: GatewayPayment['status'] } = {},
    ) {
      const order = orders.get(orderId);
      if (!order) throw new Error('unknown order');
      const id = `pay_${String(++seq).padStart(10, '0')}`;
      paymentsById.set(id, {
        id,
        orderId,
        status: options.status ?? 'captured',
        amountMinor: options.amountMinor ?? order.amountMinor,
        currency: 'INR',
        method: 'upi',
      });
      return {
        providerPaymentId: id,
        providerOrderId: orderId,
        signature: await hmacSha256Hex(KEY_SECRET, `${orderId}|${id}`),
      };
    },
  };
}

/** A guest's phone at the table of `qrToken`, talking to the same fake Razorpay. */
async function phoneAt(qrToken: string, gateway: GatewayFactory) {
  const phone = testClient({ paymentGateway: gateway });
  const res = await phone.post(`${G}/session`, { qrToken, displayName: 'Meera' });
  expect(res.status).toBe(200);
  return phone;
}

/** The guest orders 3 lassis (₹99 + 5 % each); the owner issues the bill. */
async function billAtTable(owner: TestClient, phone: TestClient, menu: Menu) {
  const order = await phone.request(
    'POST',
    `${G}/orders`,
    {
      lines: [{ itemId: menu.lassi, variantId: menu.lassiRegular, quantity: 3 }],
      note: null,
      expectedTotalMinor: 3 * 9900 + Math.round(3 * 9900 * 0.05),
    },
    { 'idempotency-key': key() },
  );
  expect(order.status).toBe(201);
  const sessionId = order.body?.data.order.diningSessionId as string;
  const confirm = await owner.post(`${T}/orders/${order.body?.data.order.id}/confirm`);
  expect([200, 409]).toContain(confirm.status); // auto-confirm may already have done it
  const view = (await owner.get(`${T}/dining-sessions/${sessionId}/billing`)).body
    ?.data as SessionBillingDto;
  const lines = view.draft?.lines ?? [];
  const totals = computeBill({ lines, discount: null, serviceChargeBps: view.serviceChargeBps });
  const res = await owner.request(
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

async function saveKeys(owner: TestClient, overrides: Record<string, unknown> = {}) {
  const current = (await owner.get(`${T}/payment-gateway`)).body?.data as PaymentGatewayViewDto;
  const res = await owner.put(`${T}/payment-gateway`, {
    version: current.gateway?.version ?? null,
    keyId: KEY_ID,
    keySecret: KEY_SECRET,
    webhookSecret: WEBHOOK_SECRET,
    enabled: true,
    ...overrides,
  });
  expect(res.status).toBe(200);
  return res.body?.data as PaymentGatewayViewDto;
}

/** A restaurant with Razorpay keys saved, a guest at T1 and an issued bill. */
async function readyToPay() {
  const razorpay = fakeRazorpay();
  const base = await setup();
  const owner = await signIn(
    base.user.email,
    base.user.password,
    testClient({ paymentGateway: razorpay.factory }),
  );
  const view = await saveKeys(owner);
  const phone = await phoneAt(base.tokens[0] as string, razorpay.factory);
  const bill = await billAtTable(owner, phone, base.menu);
  return { ...base, owner, razorpay, phone, bill, gateway: view.gateway! };
}

const start = (phone: TestClient, billId: string) =>
  phone.post(`${G}/bills/${billId}/online-payments`, {});
const confirm = (phone: TestClient, attemptId: string, body: unknown) =>
  phone.post(`${G}/online-payments/${attemptId}/confirm`, body);

function webhookBody(payment: { id: string; orderId: string; amountMinor: number }) {
  return JSON.stringify({
    entity: 'event',
    event: 'payment.captured',
    payload: {
      payment: {
        entity: {
          id: payment.id,
          order_id: payment.orderId,
          status: 'captured',
          amount: payment.amountMinor,
          currency: 'INR',
          method: 'upi',
        },
      },
    },
  });
}

async function sendWebhook(token: string, body: string, secret = WEBHOOK_SECRET) {
  const client = testClient();
  return client.request(
    'POST',
    `/api/v1/webhooks/razorpay/${token}`,
    new TextEncoder().encode(body),
    {
      'content-type': 'application/json',
      'x-razorpay-signature': await hmacSha256Hex(secret, body),
    },
  );
}

const onlinePayments = (billId: string) =>
  db
    .select()
    .from(payments)
    .where(and(eq(payments.billId, billId), eq(payments.method, 'online')));

describe('payment gateway settings', () => {
  it('starts empty; the owner saves keys that are stored encrypted and never returned', async () => {
    const { owner, tenant } = await setup();
    const empty = await owner.get(`${T}/payment-gateway`);
    expect(empty.status).toBe(200);
    expect(empty.res.headers.get('cache-control')).toBe('no-store');
    expect(empty.body?.data).toEqual({ gateway: null, canStoreKeys: true });

    const first = await owner.put(`${T}/payment-gateway`, {
      version: null,
      keyId: KEY_ID,
      webhookSecret: WEBHOOK_SECRET,
      enabled: true,
    });
    expect(first.status).toBe(422);
    expect(first.body?.error.details.fields).toEqual([
      { path: 'keySecret', message: 'Paste the key secret' },
    ]);

    const view = await saveKeys(owner);
    const g = view.gateway!;
    expect(g).toMatchObject({
      provider: 'razorpay',
      keyId: KEY_ID,
      mode: 'test',
      keySecretHint: '••••xyz9',
      webhookSecretSet: true,
      enabled: true,
      version: 1,
      keysReadable: true,
    });
    expect(g.webhookUrl).toMatch(
      /^http:\/\/dinegrid\.test\/api\/v1\/webhooks\/razorpay\/[\w-]{32,}$/,
    );
    const text = JSON.stringify(view);
    expect(text).not.toContain(KEY_SECRET);
    expect(text).not.toContain(WEBHOOK_SECRET);

    const row = await db
      .select()
      .from(paymentGatewayAccounts)
      .where(eq(paymentGatewayAccounts.tenantId, tenant.id))
      .get();
    expect(row?.keySecretEnc.startsWith('v1.')).toBe(true);
    expect(row?.keySecretEnc).not.toContain(KEY_SECRET);
    expect(row?.webhookSecretEnc).not.toContain(WEBHOOK_SECRET);

    // A secret left out keeps the saved one; the address stays the same.
    const again = await owner.put(`${T}/payment-gateway`, {
      version: 1,
      keyId: 'rzp_live_Zyxwvuts9876',
      enabled: false,
    });
    expect(again.status).toBe(200);
    expect(again.body?.data.gateway).toMatchObject({
      keyId: 'rzp_live_Zyxwvuts9876',
      mode: 'live',
      keySecretHint: '••••xyz9',
      webhookSecretSet: true,
      enabled: false,
      version: 2,
      webhookUrl: g.webhookUrl,
    });

    // A stale version is refused.
    const stale = await owner.put(`${T}/payment-gateway`, {
      version: 1,
      keyId: KEY_ID,
      enabled: true,
    });
    expect(stale.status).toBe(409);

    const audit = await db
      .select()
      .from(auditLogs)
      .where(
        and(eq(auditLogs.tenantId, tenant.id), eq(auditLogs.action, 'payment_gateway.updated')),
      )
      .all();
    expect(audit).toHaveLength(2);
    const logged = JSON.stringify(audit);
    expect(logged).not.toContain(KEY_SECRET);
    expect(logged).not.toContain(WEBHOOK_SECRET);

    // Disconnecting removes the keys.
    const removed = await owner.request('DELETE', `${T}/payment-gateway`, { version: 2 });
    expect(removed.status).toBe(200);
    expect(removed.body?.data.gateway).toBeNull();
  });

  it('refuses bad keys and is for the owner only', async () => {
    const { owner, tenant } = await setup();
    const bad = await owner.put(`${T}/payment-gateway`, {
      version: null,
      keyId: 'sk_live_123',
      keySecret: 'has spaces in it',
      enabled: true,
    });
    expect(bad.status).toBe(422);
    expect(bad.body?.error.details.fields.map((d: { path: string }) => d.path).sort()).toEqual([
      'keyId',
      'keySecret',
    ]);

    for (const role of ['restaurant_manager', 'branch_manager', 'counter', 'accountant'] as const) {
      const member = await staff(tenant.id, role);
      expect((await member.client.get(`${T}/payment-gateway`)).status).toBe(403);
      const put = await member.client.put(`${T}/payment-gateway`, {
        version: null,
        keyId: KEY_ID,
        keySecret: KEY_SECRET,
        enabled: true,
      });
      expect(put.status).toBe(403);
    }
  });

  it('without the server key, keys cannot be saved and nothing is offered online', async () => {
    const { user } = await setup();
    const owner = await signIn(
      user.email,
      user.password,
      testClient({ env: { PAYMENT_CREDENTIALS_KEY: undefined } }),
    );
    const view = await owner.get(`${T}/payment-gateway`);
    expect(view.body?.data).toEqual({ gateway: null, canStoreKeys: false });
    const put = await owner.put(`${T}/payment-gateway`, {
      version: null,
      keyId: KEY_ID,
      keySecret: KEY_SECRET,
      enabled: true,
    });
    expect(put.status).toBe(503);
    expect(put.body?.error.message).toContain('PAYMENT_CREDENTIALS_KEY');
  });

  it('a changed server key makes the saved keys unreadable until they are pasted again', async () => {
    const { owner, user, tokens, menu } = await setup();
    await saveKeys(owner);
    const otherKey = btoa(String.fromCharCode(...new Uint8Array(32).fill(7)));
    const razorpay = fakeRazorpay();
    const moved = await signIn(
      user.email,
      user.password,
      testClient({ env: { PAYMENT_CREDENTIALS_KEY: otherKey }, paymentGateway: razorpay.factory }),
    );
    const view = (await moved.get(`${T}/payment-gateway`)).body?.data as PaymentGatewayViewDto;
    expect(view.gateway?.keysReadable).toBe(false);

    // Guests are not offered what cannot work.
    const phone = testClient({ env: { PAYMENT_CREDENTIALS_KEY: otherKey } });
    await phone.post(`${G}/session`, { qrToken: tokens[0], displayName: null });
    await billAtTable(owner, phone, menu);
    const bills = (await phone.get(`${G}/bills`)).body?.data as GuestBillsDto;
    expect(bills.onlinePayment).toBe('not_set_up');

    const keep = await moved.put(`${T}/payment-gateway`, {
      version: 1,
      keyId: KEY_ID,
      enabled: true,
    });
    expect(keep.status).toBe(422);
    expect(keep.body?.error.details.fields.map((d: { path: string }) => d.path)).toEqual([
      'keySecret',
    ]);
  });

  it('"Check keys" asks the gateway with the saved keys', async () => {
    const razorpay = fakeRazorpay();
    const { user } = await setup();
    const owner = await signIn(
      user.email,
      user.password,
      testClient({ paymentGateway: razorpay.factory }),
    );
    expect((await owner.post(`${T}/payment-gateway/check`, {})).status).toBe(409);
    await saveKeys(owner);
    const ok = await owner.post(`${T}/payment-gateway/check`, {});
    expect(ok.status).toBe(200);
    expect(ok.body?.data.result).toBe('ok');
    expect(razorpay.calls).toContain('checkCredentials');

    razorpay.rejectKeys();
    expect((await owner.post(`${T}/payment-gateway/check`, {})).body?.data.result).toBe('rejected');
    razorpay.setDown(true);
    expect((await owner.post(`${T}/payment-gateway/check`, {})).body?.data.result).toBe(
      'unreachable',
    );
  });
});

describe('guests paying online', () => {
  it('is not offered until the restaurant saves its keys', async () => {
    const razorpay = fakeRazorpay();
    const { owner, tokens, menu } = await setup();
    const phone = await phoneAt(tokens[0] as string, razorpay.factory);
    const bill = await billAtTable(owner, phone, menu);
    const bills = (await phone.get(`${G}/bills`)).body?.data as GuestBillsDto;
    expect(bills.onlinePayment).toBe('not_set_up');
    expect(bills.bills.map((b) => b.id)).toEqual([bill.id]);
    const res = await start(phone, bill.id as string);
    expect(res.status).toBe(409);
    expect(res.body?.error.message).toContain('does not take payment online');
    expect(razorpay.calls).toEqual([]);
  });

  it('is not offered while the restaurant has switched it off', async () => {
    const { owner, phone, bill } = await readyToPay();
    await saveKeys(owner, { keySecret: undefined, webhookSecret: undefined, enabled: false });
    expect(((await phone.get(`${G}/bills`)).body?.data as GuestBillsDto).onlinePayment).toBe(
      'not_set_up',
    );
    expect((await start(phone, bill.id as string)).status).toBe(409);
  });

  it('a guest pays the whole bill; the server checks it with the gateway before recording it', async () => {
    const { tenant, owner, phone, bill, razorpay } = await readyToPay();
    const total = bill.totals.totalMinor;

    const listed = (await phone.get(`${G}/bills`)).body?.data as GuestBillsDto;
    expect(listed.onlinePayment).toBe('available');

    const started = await start(phone, bill.id as string);
    expect(started.status).toBe(201);
    const checkout = started.body?.data.checkout as OnlineCheckoutDto;
    expect(checkout).toMatchObject({
      provider: 'razorpay',
      keyId: KEY_ID,
      amountMinor: total,
      currency: 'INR',
      restaurantName: 'Spice Route',
    });
    expect(JSON.stringify(started.body)).not.toContain(KEY_SECRET);

    // Pressing again continues the same attempt (no second order at Razorpay).
    const again = await start(phone, bill.id as string);
    expect(again.body?.data.checkout.providerOrderId).toBe(checkout.providerOrderId);
    expect(razorpay.calls.filter((c) => c.startsWith('createOrder'))).toHaveLength(1);

    // Staff cannot take payment while the guest is paying.
    const staffPay = await owner.request(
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
    expect(staffPay.status).toBe(409);
    expect(staffPay.body?.error.message).toContain('A guest is paying this bill online');

    const handler = await razorpay.pay(checkout.providerOrderId);

    // A forged signature is refused before anything is asked of the gateway.
    const forged = await confirm(phone, checkout.attemptId, {
      ...handler,
      signature: 'a'.repeat(64),
    });
    expect(forged.status).toBe(400);
    expect(await onlinePayments(bill.id as string)).toHaveLength(0);

    const done = await confirm(phone, checkout.attemptId, handler);
    expect(done.status).toBe(200);
    const paid = (done.body?.data as GuestBillsDto).bills[0]!;
    expect(paid).toMatchObject({ status: 'paid', paidMinor: total, dueMinor: 0 });
    expect(paid.payments).toEqual([
      expect.objectContaining({
        method: 'online',
        amountMinor: total,
        reference: null,
        receivedBy: null,
      }),
    ]);

    // Confirming again (or the webhook arriving later) records nothing more.
    expect((await confirm(phone, checkout.attemptId, handler)).status).toBe(200);
    const rows = await onlinePayments(bill.id as string);
    expect(rows).toHaveLength(1);
    expect(rows[0]).toMatchObject({ reference: handler.providerPaymentId, receivedByUserId: null });

    // Staff see the gateway's payment id on the bill.
    const staffView = await owner.get(`${T}/bills/${bill.id}`);
    expect(staffView.body?.data.bill.payments[0]).toMatchObject({
      method: 'online',
      reference: handler.providerPaymentId,
    });

    const audit = await db
      .select()
      .from(auditLogs)
      .where(
        and(eq(auditLogs.tenantId, tenant.id), eq(auditLogs.action, 'payment.online_received')),
      )
      .all();
    expect(audit).toHaveLength(1);
    expect(audit[0]?.actorUserId).toBeNull();
  });

  it('refuses a payment for another amount, an unknown payment and one not yet captured', async () => {
    const { phone, bill, razorpay } = await readyToPay();
    const checkout = (await start(phone, bill.id as string)).body?.data
      .checkout as OnlineCheckoutDto;

    const less = await razorpay.pay(checkout.providerOrderId, { amountMinor: 100 });
    expect((await confirm(phone, checkout.attemptId, less)).status).toBe(400);

    const failed = await razorpay.pay(checkout.providerOrderId, { status: 'failed' });
    const notYet = await confirm(phone, checkout.attemptId, failed);
    expect(notYet.status).toBe(409);
    expect(notYet.body?.error.message).toContain('has not gone through');

    // Signed for the order, but Razorpay has no such payment.
    const ghost = {
      providerOrderId: checkout.providerOrderId,
      providerPaymentId: 'pay_DoesNotExist1',
      signature: await hmacSha256Hex(KEY_SECRET, `${checkout.providerOrderId}|pay_DoesNotExist1`),
    };
    expect((await confirm(phone, checkout.attemptId, ghost)).status).toBe(400);

    // An authorised payment is captured by the server.
    const authorised = await razorpay.pay(checkout.providerOrderId, { status: 'authorized' });
    const ok = await confirm(phone, checkout.attemptId, authorised);
    expect(ok.status).toBe(200);
    expect(razorpay.calls).toContain('capturePayment');
    expect(await onlinePayments(bill.id as string)).toHaveLength(1);
  });

  it('says so when the gateway cannot be reached, and records nothing', async () => {
    const { phone, bill, razorpay } = await readyToPay();
    razorpay.setDown(true);
    const res = await start(phone, bill.id as string);
    expect(res.status).toBe(503);
    expect(res.body?.error.message).toContain('Please pay at the counter');
    expect(
      await db
        .select()
        .from(gatewayOrders)
        .where(eq(gatewayOrders.billId, bill.id as string)),
    ).toHaveLength(0);
  });

  it('a signed webhook records the payment once, even if the phone confirms too', async () => {
    const { phone, bill, razorpay, gateway } = await readyToPay();
    const checkout = (await start(phone, bill.id as string)).body?.data
      .checkout as OnlineCheckoutDto;
    const handler = await razorpay.pay(checkout.providerOrderId);
    const token = gateway.webhookUrl.split('/').pop() as string;
    const body = webhookBody({
      id: handler.providerPaymentId,
      orderId: checkout.providerOrderId,
      amountMinor: checkout.amountMinor,
    });

    // Wrong secret, no signature, unknown address.
    expect((await sendWebhook(token, body, 'not-the-secret')).status).toBe(401);
    const unsigned = await testClient().request(
      'POST',
      `/api/v1/webhooks/razorpay/${token}`,
      new TextEncoder().encode(body),
      { 'content-type': 'application/json' },
    );
    expect(unsigned.status).toBe(401);
    expect((await sendWebhook('x'.repeat(32), body)).status).toBe(404);
    expect(await onlinePayments(bill.id as string)).toHaveLength(0);

    // The phone and the webhook at the same moment.
    const [viaPhone, viaHook] = await Promise.all([
      confirm(phone, checkout.attemptId, handler),
      sendWebhook(token, body),
    ]);
    expect(viaPhone.status).toBe(200);
    expect(viaHook.status).toBe(200);
    // Razorpay retries: still once.
    const replay = await sendWebhook(token, body);
    expect(replay.status).toBe(200);
    expect(replay.body?.data.outcome).toBe('ignored');
    expect(await onlinePayments(bill.id as string)).toHaveLength(1);

    const bills = (await phone.get(`${G}/bills`)).body?.data as GuestBillsDto;
    expect(bills.bills[0]).toMatchObject({ status: 'paid', dueMinor: 0 });
  });

  it('other events and payments not started from DineGrid are acknowledged and ignored', async () => {
    const { gateway, bill } = await readyToPay();
    const token = gateway.webhookUrl.split('/').pop() as string;
    const other = JSON.stringify({ event: 'refund.created', payload: {} });
    const res = await sendWebhook(token, other);
    expect(res.status).toBe(200);
    expect(res.body?.data.outcome).toBe('ignored');
    const stranger = webhookBody({
      id: 'pay_Stranger00001',
      orderId: 'order_NotOurs0001',
      amountMinor: 500,
    });
    expect((await sendWebhook(token, stranger)).body?.data.outcome).toBe('ignored');
    expect(await onlinePayments(bill.id as string)).toHaveLength(0);
  });

  it('a payment that arrives after staff took the money is kept aside as unapplied', async () => {
    const { tenant, owner, phone, bill, razorpay, gateway } = await readyToPay();
    const total = bill.totals.totalMinor;
    const checkout = (await start(phone, bill.id as string)).body?.data
      .checkout as OnlineCheckoutDto;
    const handler = await razorpay.pay(checkout.providerOrderId);

    // The hold ran out and the cashier took cash (simulated by ending the hold).
    await db
      .update(gatewayOrders)
      .set({ holdUntil: Date.now() - 1 })
      .where(eq(gatewayOrders.id, checkout.attemptId));
    const cash = await owner.request(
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
    expect(cash.status).toBe(201);

    const token = gateway.webhookUrl.split('/').pop() as string;
    const hook = await sendWebhook(
      token,
      webhookBody({
        id: handler.providerPaymentId,
        orderId: checkout.providerOrderId,
        amountMinor: checkout.amountMinor,
      }),
    );
    expect(hook.status).toBe(200);
    expect(await onlinePayments(bill.id as string)).toHaveLength(0);
    const attempt = await db
      .select()
      .from(gatewayOrders)
      .where(eq(gatewayOrders.id, checkout.attemptId))
      .get();
    expect(attempt).toMatchObject({
      status: 'unapplied',
      providerPaymentId: handler.providerPaymentId,
      paymentId: null,
    });
    const audit = await db
      .select()
      .from(auditLogs)
      .where(
        and(eq(auditLogs.tenantId, tenant.id), eq(auditLogs.action, 'payment.online_unapplied')),
      )
      .all();
    expect(audit).toHaveLength(1);
  });

  it('a guest cannot pay or confirm another table’s bill', async () => {
    const { phone, bill, razorpay, tokens } = await readyToPay();
    const neighbour = await phoneAt(tokens[1] as string, razorpay.factory);
    expect((await start(neighbour, bill.id as string)).status).toBe(404);
    const checkout = (await start(phone, bill.id as string)).body?.data
      .checkout as OnlineCheckoutDto;
    const handler = await razorpay.pay(checkout.providerOrderId);
    expect((await confirm(neighbour, checkout.attemptId, handler)).status).toBe(404);
    expect(((await neighbour.get(`${G}/bills`)).body?.data as GuestBillsDto).bills).toEqual([]);

    // Another restaurant's guest knows nothing of it either.
    const other = await readyToPay();
    expect((await start(other.phone, bill.id as string)).status).toBe(404);
    expect((await confirm(other.phone, checkout.attemptId, handler)).status).toBe(404);
    // Nor does another restaurant's webhook address accept it.
    const token = other.gateway.webhookUrl.split('/').pop() as string;
    const hook = await sendWebhook(
      token,
      webhookBody({
        id: handler.providerPaymentId,
        orderId: checkout.providerOrderId,
        amountMinor: checkout.amountMinor,
      }),
    );
    expect(hook.body?.data.outcome).toBe('ignored');
    expect(await onlinePayments(bill.id as string)).toHaveLength(0);
  });

  it('without a guest session nothing is shown', async () => {
    expect((await testClient().get(`${G}/bills`)).status).toBe(401);
  });
});
