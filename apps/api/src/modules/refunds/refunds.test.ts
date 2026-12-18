import { env } from 'cloudflare:workers';
import {
  creditNoteSplit,
  type BillDto,
  type GuestBillsDto,
  type OnlineCheckoutDto,
} from '@dinegrid/shared';
import { and, eq } from 'drizzle-orm';
import { describe, expect, it } from 'vitest';
import { createDb } from '../../db/client';
import { auditLogs, bills, creditNotes, gatewayOrders, refunds } from '../../db/schema';
import { billAtTable, fakeRazorpay, phoneAt, readyToPay } from '../../../test/helpers/gateway';
import { testClient, type TestClient } from '../../../test/helpers/http';
import { G, key, setup, staff, T } from '../../../test/helpers/orders';

/**
 * Task 4.7: credit notes and refunds. A credit note takes an amount off a bill; a refund
 * gives back part of a payment, always with a credit note for the same amount; online
 * refunds go through the restaurant's Razorpay account and are never made twice.
 */

const db = createDb(env.DB);

/** A restaurant with an issued bill at T1 (no online keys). */
async function billed() {
  const razorpay = fakeRazorpay();
  const base = await setup();
  const phone = await phoneAt(base.tokens[0] as string, razorpay.factory);
  const bill = await billAtTable(base.owner, phone, base.menu);
  return { ...base, phone, bill, razorpay };
}

async function pay(
  owner: TestClient,
  bill: BillDto,
  method: 'cash' | 'card' | 'upi',
  amountMinor: number,
  dueMinor = bill.dueMinor,
) {
  const res = await owner.request(
    'POST',
    `${T}/bills/${bill.id}/payments`,
    method === 'cash'
      ? {
          method,
          amountMinor,
          tenderedMinor: amountMinor,
          payerLabel: null,
          expectedDueMinor: dueMinor,
        }
      : { method, amountMinor, reference: 'AUTH 1', payerLabel: null, expectedDueMinor: dueMinor },
    { 'idempotency-key': key() },
  );
  expect(res.status).toBe(201);
  return res.body?.data.bill as BillDto;
}

const credit = (
  client: TestClient,
  bill: BillDto,
  amountMinor: number,
  expectedDueMinor = bill.dueMinor,
) =>
  client.post(`${T}/bills/${bill.id}/credit-notes`, {
    amountMinor,
    reason: 'Lassi sent back',
    expectedDueMinor,
  });

const refund = (
  client: TestClient,
  bill: BillDto,
  body: {
    paymentId: string;
    amountMinor: number;
    expectedRefundableMinor: number;
    reference?: string | null;
  },
) => client.post(`${T}/bills/${bill.id}/refunds`, { reason: 'Guest left early', ...body });

const prefixOf = (bill: BillDto) => (bill.invoice?.number ?? '').split('/')[0];

const audits = (tenantId: string, action: string) =>
  db
    .select()
    .from(auditLogs)
    .where(and(eq(auditLogs.tenantId, tenantId), eq(auditLogs.action, action)))
    .all();

describe('credit notes', () => {
  it('take an amount off an unpaid bill, numbered in their own series; the whole bill cancels it', async () => {
    const { owner, tenant, bill } = await billed();
    const total = bill.totals.totalMinor;

    const first = await credit(owner, bill, 50_00);
    expect(first.status).toBe(200);
    const after = first.body?.data.bill as BillDto;
    expect(after).toMatchObject({
      status: 'issued',
      creditedMinor: 50_00,
      refundedMinor: 0,
      dueMinor: total - 50_00,
    });
    expect(after.creditNotes).toHaveLength(1);
    const note = after.creditNotes[0]!;
    const split = creditNoteSplit(bill.totals, 0, 50_00);
    expect(note).toMatchObject({
      number: `${prefixOf(bill)}/C1`,
      amountMinor: 50_00,
      cgstMinor: split.cgstMinor,
      sgstMinor: split.sgstMinor,
      taxableMinor: 50_00 - split.cgstMinor - split.sgstMinor,
      reason: 'Lassi sent back',
    });
    expect(note.issuedBy?.displayName).toBeTruthy();
    expect(note.cgstMinor).toBeGreaterThan(0);

    // What the screen showed as due changed meanwhile: refused, with what is due now.
    const stale = await credit(owner, bill, 10_00, total);
    expect(stale.status).toBe(409);
    expect(stale.body?.error.details).toEqual({ dueMinor: total - 50_00 });

    const tooMuch = await credit(owner, after, after.dueMinor + 100);
    expect(tooMuch.status).toBe(422);
    const paise = await credit(owner, after, 10_50);
    expect(paise.status).toBe(422);
    const noReason = await owner.post(`${T}/bills/${bill.id}/credit-notes`, {
      amountMinor: 10_00,
      reason: ' ',
      expectedDueMinor: after.dueMinor,
    });
    expect(noReason.status).toBe(422);

    // Crediting what is left cancels the bill: nothing is due, nothing can be paid.
    const rest = await credit(owner, after, after.dueMinor);
    expect(rest.status).toBe(200);
    const cancelled = rest.body?.data.bill as BillDto;
    expect(cancelled).toMatchObject({ status: 'cancelled', creditedMinor: total, dueMinor: 0 });
    expect(cancelled.creditNotes.map((n) => n.number)).toEqual([
      `${prefixOf(bill)}/C1`,
      `${prefixOf(bill)}/C2`,
    ]);
    // Together the notes carry exactly the bill's GST.
    const gst = cancelled.creditNotes.reduce((s, n) => s + n.cgstMinor + n.sgstMinor, 0);
    expect(gst).toBe(bill.totals.cgstMinor + bill.totals.sgstMinor);

    expect((await credit(owner, cancelled, 10_00, 0)).status).toBe(409);
    const payment = await owner.request(
      'POST',
      `${T}/bills/${bill.id}/payments`,
      {
        method: 'cash',
        amountMinor: 100,
        tenderedMinor: 100,
        payerLabel: null,
        expectedDueMinor: 100,
      },
      { 'idempotency-key': key() },
    );
    expect(payment.status).toBe(409);

    const logged = await audits(tenant.id, 'credit_note.issued');
    expect(logged).toHaveLength(2);
    expect(logged[0]!.data).toMatchObject({
      creditNoteNumber: `${prefixOf(bill)}/C1`,
      invoiceNumber: bill.invoice?.number,
      amountMinor: 50_00,
    });
  });

  it('two people crediting the same bill at once: one wins, the other is told it changed', async () => {
    const { owner, bill } = await billed();
    const results = await Promise.all([credit(owner, bill, 30_00), credit(owner, bill, 40_00)]);
    const statuses = results.map((r) => r.status).sort();
    expect(statuses).toEqual([200, 409]);
    const row = await db
      .select()
      .from(bills)
      .where(eq(bills.id, bill.id as string))
      .get();
    expect([30_00, 40_00]).toContain(row?.creditedMinor);
    const notes = await db
      .select()
      .from(creditNotes)
      .where(eq(creditNotes.billId, bill.id as string))
      .all();
    expect(notes).toHaveLength(1);
  });

  it('a paid bill is refunded instead; a part-paid bill can still be credited down to what was paid', async () => {
    const { owner, bill } = await billed();
    const total = bill.totals.totalMinor;
    const part = await pay(owner, bill, 'card', 100_00);
    expect(part.dueMinor).toBe(total - 100_00);
    const ok = await credit(owner, part, part.dueMinor);
    expect(ok.status).toBe(200);
    const paid = ok.body?.data.bill as BillDto;
    // Credited what was left: the card payment covers the rest, so it is paid.
    expect(paid).toMatchObject({ status: 'paid', dueMinor: 0, creditedMinor: total - 100_00 });
    const again = await credit(owner, paid, 10_00, 0);
    expect(again.status).toBe(409);
    expect(again.body?.error.message).toContain('refund a payment instead');
  });
});

describe('refunds of cash, card and UPI payments', () => {
  it('record the money given back with a credit note for the same amount', async () => {
    const { owner, tenant, bill } = await billed();
    const total = bill.totals.totalMinor;
    const paid = await pay(owner, bill, 'cash', total);
    expect(paid.status).toBe('paid');
    const paymentId = paid.payments[0]!.id;

    const res = await refund(owner, paid, {
      paymentId,
      amountMinor: 50_00,
      expectedRefundableMinor: total,
    });
    expect(res.status).toBe(200);
    const after = res.body?.data.bill as BillDto;
    expect(after).toMatchObject({
      status: 'paid',
      creditedMinor: 50_00,
      refundedMinor: 50_00,
      dueMinor: 0,
    });
    expect(after.payments[0]?.refundedMinor).toBe(50_00);
    expect(after.refunds).toHaveLength(1);
    expect(after.refunds[0]).toMatchObject({
      paymentId,
      method: 'cash',
      amountMinor: 50_00,
      status: 'processed',
      reference: null,
      creditNoteNumber: `${prefixOf(bill)}/C1`,
      reason: 'Guest left early',
    });
    expect(after.creditNotes[0]?.amountMinor).toBe(50_00);

    // Stale, too much, a reference on cash, a payment of another bill: all refused.
    const stale = await refund(owner, after, {
      paymentId,
      amountMinor: 10_00,
      expectedRefundableMinor: total,
    });
    expect(stale.status).toBe(409);
    expect(stale.body?.error.details).toEqual({ refundableMinor: total - 50_00 });
    const over = await refund(owner, after, {
      paymentId,
      amountMinor: total,
      expectedRefundableMinor: total - 50_00,
    });
    expect(over.status).toBe(422);
    const withRef = await refund(owner, after, {
      paymentId,
      amountMinor: 10_00,
      expectedRefundableMinor: total - 50_00,
      reference: 'X1',
    });
    expect(withRef.status).toBe(422);
    const other = await billed();
    const otherPaid = await pay(other.owner, other.bill, 'cash', other.bill.totals.totalMinor);
    const foreign = await refund(owner, after, {
      paymentId: otherPaid.payments[0]!.id,
      amountMinor: 10_00,
      expectedRefundableMinor: total - 50_00,
    });
    expect(foreign.status).toBe(404);

    // Refunding the rest cancels the bill.
    const rest = await refund(owner, after, {
      paymentId,
      amountMinor: total - 50_00,
      expectedRefundableMinor: total - 50_00,
    });
    expect(rest.status).toBe(200);
    expect(rest.body?.data.bill).toMatchObject({
      status: 'cancelled',
      creditedMinor: total,
      refundedMinor: total,
      dueMinor: 0,
    });

    const logged = await audits(tenant.id, 'refund.recorded');
    expect(logged).toHaveLength(2);
    expect(logged[0]!.data).toMatchObject({
      method: 'cash',
      amountMinor: 50_00,
      creditNoteNumber: `${prefixOf(bill)}/C1`,
    });
  });

  it('a card refund keeps the reversal reference; the same rupees cannot be refunded twice at once', async () => {
    const { owner, bill } = await billed();
    const total = bill.totals.totalMinor;
    const paid = await pay(owner, bill, 'card', total);
    const paymentId = paid.payments[0]!.id;
    const body = { paymentId, amountMinor: total, expectedRefundableMinor: total };
    const results = await Promise.all([
      refund(owner, paid, { ...body, reference: 'RRN0001' }),
      refund(owner, paid, { ...body, reference: 'RRN0002' }),
    ]);
    expect(results.map((r) => r.status).sort()).toEqual([200, 409]);
    const rows = await db
      .select()
      .from(refunds)
      .where(eq(refunds.billId, bill.id as string))
      .all();
    expect(rows).toHaveLength(1);
    expect(rows[0]?.reference).toMatch(/^RRN000[12]$/);
  });

  it('needs refund approval at the outlet; other restaurants cannot see the bill', async () => {
    const { owner, tenant, bill } = await billed();
    const paid = await pay(owner, bill, 'cash', bill.totals.totalMinor);
    const body = {
      paymentId: paid.payments[0]!.id,
      amountMinor: 10_00,
      expectedRefundableMinor: bill.totals.totalMinor,
    };
    for (const role of ['counter', 'waiter', 'accountant'] as const) {
      const { client } = await staff(tenant.id, role);
      expect((await refund(client, paid, body)).status).toBe(403);
      expect((await credit(client, paid, 10_00, 0)).status).toBe(403);
    }
    const manager = await staff(tenant.id, 'branch_manager', [bill.branchId]);
    expect((await refund(manager.client, paid, body)).status).toBe(200);

    const stranger = await setup();
    expect((await refund(stranger.owner, paid, body)).status).toBe(404);
    expect((await credit(stranger.owner, paid, 10_00, 0)).status).toBe(404);
  });
});

describe('online refunds through Razorpay', () => {
  async function paidOnline() {
    const ready = await readyToPay();
    const checkout = (await ready.phone.post(`${G}/bills/${ready.bill.id}/online-payments`, {}))
      .body?.data.checkout as OnlineCheckoutDto;
    const handler = await ready.razorpay.pay(checkout.providerOrderId);
    const done = await ready.phone.post(
      `${G}/online-payments/${checkout.attemptId}/confirm`,
      handler,
    );
    expect(done.status).toBe(200);
    const bill = (await ready.owner.get(`${T}/bills/${ready.bill.id}`)).body?.data.bill as BillDto;
    expect(bill.status).toBe('paid');
    return { ...ready, bill, providerPaymentId: handler.providerPaymentId };
  }

  it('asks Razorpay with the restaurant’s keys and records the refund with its id', async () => {
    const { owner, phone, bill, razorpay, providerPaymentId } = await paidOnline();
    const total = bill.totals.totalMinor;
    const payment = bill.payments[0]!;
    expect(payment.method).toBe('online');

    const withRef = await refund(owner, bill, {
      paymentId: payment.id,
      amountMinor: 50_00,
      expectedRefundableMinor: total,
      reference: 'mine',
    });
    expect(withRef.status).toBe(422);

    const res = await refund(owner, bill, {
      paymentId: payment.id,
      amountMinor: 50_00,
      expectedRefundableMinor: total,
    });
    expect(res.status).toBe(200);
    const after = res.body?.data.bill as BillDto;
    const made = razorpay.refunds(providerPaymentId);
    expect(made).toHaveLength(1);
    expect(made[0]).toMatchObject({ amountMinor: 50_00, receipt: after.refunds[0]?.id });
    expect(after.refunds[0]).toMatchObject({
      status: 'processed',
      method: 'online',
      reference: made[0]?.id,
      creditNoteNumber: `${prefixOf(bill)}/C1`,
    });
    expect(after).toMatchObject({ creditedMinor: 50_00, refundedMinor: 50_00, status: 'paid' });

    // The guest sees the refund, without Razorpay's id or staff names.
    const guest = (await phone.get(`${G}/bills`)).body?.data as GuestBillsDto;
    const seen = guest.bills.find((b) => b.id === bill.id);
    expect(seen?.refunds[0]).toMatchObject({
      amountMinor: 50_00,
      reference: null,
      createdBy: null,
    });
    expect(seen?.creditNotes[0]?.issuedBy).toBeNull();
  });

  it('when Razorpay refuses, the refund is marked failed and nothing changes', async () => {
    const { owner, tenant, bill, razorpay } = await paidOnline();
    const total = bill.totals.totalMinor;
    razorpay.nextRefund('refuse');
    const res = await refund(owner, bill, {
      paymentId: bill.payments[0]!.id,
      amountMinor: total,
      expectedRefundableMinor: total,
    });
    expect(res.status).toBe(409);
    expect(res.body?.error.message).toContain('Razorpay did not make the refund');
    const after = (await owner.get(`${T}/bills/${bill.id}`)).body?.data.bill as BillDto;
    expect(after).toMatchObject({ status: 'paid', creditedMinor: 0, refundedMinor: 0 });
    expect(after.refunds[0]?.status).toBe('failed');
    expect(after.payments[0]?.refundedMinor).toBe(0);
    expect(await audits(tenant.id, 'refund.failed')).toHaveLength(1);

    // It can be asked again.
    const again = await refund(owner, after, {
      paymentId: bill.payments[0]!.id,
      amountMinor: total,
      expectedRefundableMinor: total,
    });
    expect(again.status).toBe(200);
    expect(again.body?.data.bill.status).toBe('cancelled');
  });

  it('a lost answer leaves it waiting; Try again finds Razorpay’s refund and never refunds twice', async () => {
    const { owner, bill, razorpay, providerPaymentId } = await paidOnline();
    const total = bill.totals.totalMinor;
    razorpay.nextRefund('lose_answer');
    const res = await refund(owner, bill, {
      paymentId: bill.payments[0]!.id,
      amountMinor: 50_00,
      expectedRefundableMinor: total,
    });
    expect(res.status).toBe(503);
    const waiting = (await owner.get(`${T}/bills/${bill.id}`)).body?.data.bill as BillDto;
    expect(waiting.refunds[0]?.status).toBe('pending');
    expect(waiting.creditedMinor).toBe(0);
    // The waiting refund holds its rupees: the payment can only take the rest.
    expect(waiting.payments[0]?.refundedMinor).toBe(50_00);
    const more = await refund(owner, waiting, {
      paymentId: bill.payments[0]!.id,
      amountMinor: total,
      expectedRefundableMinor: total - 50_00,
    });
    expect(more.status).toBe(422);

    const retry = await owner.post(`${T}/refunds/${waiting.refunds[0]?.id}/retry`, {});
    expect(retry.status).toBe(200);
    const done = retry.body?.data.bill as BillDto;
    expect(done.refunds[0]).toMatchObject({
      status: 'processed',
      creditNoteNumber: `${prefixOf(bill)}/C1`,
    });
    expect(done).toMatchObject({ creditedMinor: 50_00, refundedMinor: 50_00 });
    expect(razorpay.refunds(providerPaymentId)).toHaveLength(1);
    expect(razorpay.calls.filter((c) => c === 'refundPayment')).toHaveLength(1);

    // Pressing it again changes nothing.
    const twice = await owner.post(`${T}/refunds/${waiting.refunds[0]?.id}/retry`, {});
    expect(twice.status).toBe(200);
    expect(razorpay.calls.filter((c) => c === 'refundPayment')).toHaveLength(1);
  });

  it('while Razorpay is down, the refund waits and Try again makes it once', async () => {
    const { owner, bill, razorpay, providerPaymentId } = await paidOnline();
    const total = bill.totals.totalMinor;
    razorpay.setDown(true);
    const res = await refund(owner, bill, {
      paymentId: bill.payments[0]!.id,
      amountMinor: total,
      expectedRefundableMinor: total,
    });
    expect(res.status).toBe(503);
    const waiting = (await owner.get(`${T}/bills/${bill.id}`)).body?.data.bill as BillDto;
    razorpay.setDown(false);
    const retry = await owner.post(`${T}/refunds/${waiting.refunds[0]?.id}/retry`, {});
    expect(retry.status).toBe(200);
    expect(retry.body?.data.bill.status).toBe('cancelled');
    expect(razorpay.refunds(providerPaymentId)).toHaveLength(1);
  });

  it('an online payment that came after the bill was paid is refunded whole, once, without a credit note', async () => {
    const { owner, tenant, phone, bill, razorpay } = await readyToPay();
    const total = bill.totals.totalMinor;
    const checkout = (await phone.post(`${G}/bills/${bill.id}/online-payments`, {})).body?.data
      .checkout as OnlineCheckoutDto;
    const handler = await razorpay.pay(checkout.providerOrderId);
    await db
      .update(gatewayOrders)
      .set({ holdUntil: Date.now() - 1 })
      .where(eq(gatewayOrders.id, checkout.attemptId));
    await pay(owner, bill, 'cash', total);
    await phone.post(`${G}/online-payments/${checkout.attemptId}/confirm`, handler);

    const before = (await owner.get(`${T}/bills/${bill.id}`)).body?.data.bill as BillDto;
    expect(before.unappliedOnline).toEqual([
      expect.objectContaining({
        id: checkout.attemptId,
        amountMinor: total,
        providerPaymentId: handler.providerPaymentId,
        refund: null,
      }),
    ]);

    const results = await Promise.all([
      owner.post(`${T}/online-payments/${checkout.attemptId}/refund`, { reason: 'Paid twice' }),
      owner.post(`${T}/online-payments/${checkout.attemptId}/refund`, { reason: 'Paid twice' }),
    ]);
    expect(results.map((r) => r.status).sort()).toEqual([200, 409]);
    expect(razorpay.refunds(handler.providerPaymentId)).toHaveLength(1);
    const after = (await owner.get(`${T}/bills/${bill.id}`)).body?.data.bill as BillDto;
    expect(after).toMatchObject({ status: 'paid', creditedMinor: 0, refundedMinor: 0 });
    expect(after.creditNotes).toHaveLength(0);
    expect(after.unappliedOnline[0]?.refund).toMatchObject({
      status: 'processed',
      amountMinor: total,
      creditNoteNumber: null,
      paymentId: null,
    });
    const logged = await audits(tenant.id, 'refund.recorded');
    expect(logged[0]!.data).toMatchObject({
      unappliedOnlinePayment: true,
    });

    const again = await owner.post(`${T}/online-payments/${checkout.attemptId}/refund`, {
      reason: 'Paid twice',
    });
    expect(again.status).toBe(409);
  });

  it('cannot refund online without the restaurant’s keys', async () => {
    const { owner, bill } = await billed();
    const res = await owner.post(`${T}/online-payments/${crypto.randomUUID()}/refund`, {
      reason: 'Paid twice',
    });
    expect(res.status).toBe(404);
    const anon = testClient();
    expect((await anon.post(`${T}/bills/${bill.id}/credit-notes`, {})).status).toBe(401);
  });
});
