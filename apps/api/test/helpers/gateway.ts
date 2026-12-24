import {
  computeBill,
  type BillDto,
  type PaymentGatewayViewDto,
  type SessionBillingDto,
} from '@dinegrid/shared';
import { expect } from 'vitest';
import { hmacSha256Hex } from '../../src/lib/crypto';
import {
  GatewayRefused,
  GatewayUnreachable,
  type GatewayFactory,
  type GatewayPayment,
  type GatewayRefund,
} from '../../src/lib/payments/gateway';
import { testClient, type TestClient } from './http';
import { G, key, setup, T, type Menu } from './orders';
import { signIn } from './tenants';

/**
 * A stand-in for Razorpay (orders, payments, signatures, refunds) and a restaurant ready
 * for guests to pay online: used by the online payment (Task 4.5) and refund (4.7) tests.
 */

export const KEY_ID = 'rzp_test_Abcdefgh1234';
export const KEY_SECRET = 'key-secret-0001-xyz9';
export const WEBHOOK_SECRET = 'webhook-secret-0001';

/** A stand-in for Razorpay, shared by every client of one test. */
export function fakeRazorpay() {
  const orders = new Map<string, { amountMinor: number; receipt: string }>();
  const paymentsById = new Map<string, GatewayPayment>();
  const refundsById = new Map<string, GatewayRefund>();
  const calls: string[] = [];
  let seq = 0;
  let down = false;
  let acceptsKeys = true;
  /** What the next refund call does: make it, refuse it, or make it and lose the answer. */
  let nextRefund: 'make' | 'refuse' | 'lose_answer' = 'make';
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
    async refundPayment(paymentId, input) {
      calls.push('refundPayment');
      if (down) throw new GatewayUnreachable();
      const outcome = nextRefund;
      nextRefund = 'make';
      if (outcome === 'refuse') {
        throw new GatewayRefused('The refund amount exceeds what can be refunded');
      }
      const payment = paymentsById.get(paymentId);
      if (!payment) throw new GatewayRefused('The id provided does not exist');
      const refund: GatewayRefund = {
        id: `rfnd_${String(++seq).padStart(10, '0')}`,
        paymentId,
        amountMinor: input.amountMinor,
        status: 'processed',
        receipt: input.receipt,
      };
      refundsById.set(refund.id, refund);
      if (outcome === 'lose_answer') throw new GatewayUnreachable();
      return refund;
    },
    async listRefunds(paymentId) {
      calls.push('listRefunds');
      if (down) throw new GatewayUnreachable();
      return [...refundsById.values()].filter((r) => r.paymentId === paymentId);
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
    /** Refunds Razorpay made, by payment. */
    refunds: (paymentId: string) =>
      [...refundsById.values()].filter((r) => r.paymentId === paymentId),
    nextRefund: (outcome: 'make' | 'refuse' | 'lose_answer') => (nextRefund = outcome),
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
export async function phoneAt(qrToken: string, gateway: GatewayFactory) {
  const phone = testClient({ paymentGateway: gateway });
  const res = await phone.post(`${G}/session`, { qrToken, displayName: 'Meera' });
  expect(res.status).toBe(200);
  return phone;
}

/** The guest orders 3 lassis (₹99 + 5 % each); the owner issues the bill. */
export async function billAtTable(
  owner: TestClient,
  phone: TestClient,
  menu: Menu,
  extra: { customerId?: string } = {},
) {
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
      ...extra,
    },
    { 'idempotency-key': key() },
  );
  expect(res.status).toBe(201);
  return res.body?.data.bill as BillDto;
}

export async function saveKeys(owner: TestClient, overrides: Record<string, unknown> = {}) {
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
export async function readyToPay() {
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
