import {
  ONLINE_PAYMENT_HOLD_MS,
  billDueMinor,
  type BillDto,
  type ConfirmOnlinePaymentInput,
  type GuestBillsDto,
  type OnlineCheckoutDto,
  type RefundDto,
} from '@dinegrid/shared';
import { eq } from 'drizzle-orm';
import { batchAssertion, isBatchAssertionFailure } from '../../db/assert';
import { runBatch, type Database } from '../../db/client';
import { isUniqueViolation } from '../../db/errors';
import { paymentGatewayAccounts, type GatewayOrder } from '../../db/schema';
import { TenantDb } from '../../db/tenant';
import { hmacSha256Matches } from '../../lib/crypto';
import { errors } from '../../lib/errors';
import { isUuid, newId } from '../../lib/id';
import { log } from '../../lib/log';
import {
  GatewayRefused,
  GatewayRejected,
  GatewayUnreachable,
  type GatewayPayment,
} from '../../lib/payments/gateway';
import { auditEntry, type AuditActor } from '../audit/service';
import * as billingRepo from '../billing/repo';
import { sessionBillDtos } from '../billing/service';
import { requireActive } from '../dining/service';
import * as realtime from '../realtime/repo';
import { planIncludes } from '../subscriptions/service';
import { settleBill } from '../loyalty/repo';
import * as repo from './repo';
import { gatewayWith, usableAccount, type GatewayDeps } from './service';

/**
 * Guests paying their bill online (Task 4.5, D-195), through the restaurant's own Razorpay
 * account. The server creates the gateway order for what is due; the phone opens Razorpay
 * Checkout with it; the payment is recorded only once the server has checked it: the
 * signature with the restaurant's key secret *and* the payment fetched from Razorpay
 * (captured, for this order, for this amount), or a webhook signed with the restaurant's
 * webhook secret. Never on the phone's word. Each gateway payment is recorded once.
 */

/** Attempts a bill may start in an hour (each creates an order at Razorpay). */
const ATTEMPTS_PER_HOUR = 10;

/** A bill as a guest sees it: no staff names or payment references. */
function forGuest(bill: BillDto): BillDto {
  return {
    ...bill,
    customer: null,
    upi: null,
    discount: bill.discount ? { ...bill.discount, by: null } : null,
    invoice: bill.invoice ? { ...bill.invoice, issuedBy: null } : null,
    payments: bill.payments.map((p) => ({ ...p, reference: null, receivedBy: null })),
    creditNotes: bill.creditNotes.map((n) => ({ ...n, issuedBy: null })),
    refunds: bill.refunds.map(refundForGuest),
    unappliedOnline: bill.unappliedOnline.map((o) => ({
      ...o,
      providerPaymentId: null,
      refund: o.refund ? refundForGuest(o.refund) : null,
    })),
  };
}

const refundForGuest = (r: RefundDto): RefundDto => ({ ...r, reference: null, createdBy: null });

async function guestAt(db: Database, token: string | undefined, now: number) {
  const row = await requireActive(db, token, now);
  return { row, tdb: new TenantDb(db, row.guest.tenantId) };
}

/** The bills of the guest's sitting, and whether they can be paid online here. */
export async function guestBills(
  db: Database,
  token: string | undefined,
  now: number,
  deps: GatewayDeps,
): Promise<GuestBillsDto> {
  const { row, tdb } = await guestAt(db, token, now);
  const [bills, usable, inPlan] = await Promise.all([
    sessionBillDtos(tdb, row.dining.id),
    usableAccount(tdb, deps.env),
    planIncludes(tdb, now, 'online_payments'),
  ]);
  return {
    bills: bills.map(forGuest),
    onlinePayment: inPlan && usable.ok && usable.account.enabled ? 'available' : 'not_set_up',
  };
}

/**
 * Starts (or continues) paying what is due on a bill of the guest's sitting. While the
 * attempt is open, staff cannot take payment for the bill (`ONLINE_PAYMENT_HOLD_MS`).
 */
export async function startOnlinePayment(
  db: Database,
  token: string | undefined,
  billId: string,
  now: number,
  deps: GatewayDeps,
): Promise<OnlineCheckoutDto> {
  const { row, tdb } = await guestAt(db, token, now);
  const found = isUuid(billId) ? await billingRepo.findBill(tdb, billId) : undefined;
  if (!found || found.bill.diningSessionId !== row.dining.id) throw errors.notFound('Bill');
  const bill = found.bill;
  if (bill.status !== 'issued') throw errors.conflict('This bill is already paid.');
  const due = billDueMinor(bill);

  const [usable, inPlan] = await Promise.all([
    usableAccount(tdb, deps.env),
    planIncludes(tdb, now, 'online_payments'),
  ]);
  if (!inPlan || !usable.ok || !usable.account.enabled) {
    throw errors.conflict(
      'This restaurant does not take payment online. Please pay at the table or the counter.',
    );
  }
  const checkout = (attempt: Pick<GatewayOrder, 'id' | 'providerOrderId' | 'amountMinor'>) => ({
    provider: 'razorpay' as const,
    attemptId: attempt.id,
    keyId: usable.account.keyId,
    providerOrderId: attempt.providerOrderId,
    amountMinor: attempt.amountMinor,
    currency: 'INR' as const,
    restaurantName: bill.seller.restaurantName,
    description: `Bill ${bill.invoiceNumber} · Table ${bill.tableCode}`,
  });

  // Pressing again (or another guest at the table) continues the same attempt.
  const open = await repo.openAttempt(tdb, bill.id, due, now);
  if (open) return checkout(open);
  if ((await repo.attemptsSince(tdb, bill.id, now - 3_600_000)) >= ATTEMPTS_PER_HOUR) {
    throw errors.rateLimited(600);
  }

  let order: { id: string; amountMinor: number };
  try {
    order = await gatewayWith(deps, {
      keyId: usable.account.keyId,
      keySecret: usable.keySecret,
    }).createOrder({
      amountMinor: due,
      receipt: bill.invoiceNumber,
      notes: { bill: bill.id, invoice: bill.invoiceNumber, table: bill.tableCode },
    });
  } catch (error) {
    throw unavailable(tdb, 'create_order', error);
  }
  if (order.amountMinor !== due) {
    log('error', 'payment_gateway.order_amount_mismatch', { tenantId: tdb.tenantId });
    throw errors.serviceUnavailable(
      'Online payment is not available right now. Please pay at the counter.',
    );
  }

  const attempt = {
    id: newId(),
    branchId: bill.branchId,
    billId: bill.id,
    provider: 'razorpay' as const,
    providerOrderId: order.id,
    amountMinor: due,
    status: 'created' as const,
    guestSessionId: row.guest.id,
    providerPaymentId: null,
    paymentId: null,
    createdAt: now,
    holdUntil: now + ONLINE_PAYMENT_HOLD_MS,
    updatedAt: now,
  };
  try {
    await runBatch(tdb.db, [
      // Staff may have taken a payment while the gateway order was being created.
      batchAssertion(tdb.db, 'bill_paid_as_read', billingRepo.billPaidAtSql(tdb, bill)),
      repo.insertGatewayOrder(tdb, attempt),
      realtime.outboxEvent(
        tdb,
        {
          branchId: bill.branchId,
          diningSessionId: bill.diningSessionId,
          type: 'table.updated',
          entity: { type: 'table', id: bill.tableId },
          data: { tableCode: bill.tableCode, invoiceNumber: bill.invoiceNumber },
        },
        now,
      ),
    ]);
  } catch (error) {
    if (isBatchAssertionFailure(error)) {
      throw errors.conflict('The bill changed while you were paying. Look at it again.');
    }
    throw error;
  }
  return checkout(attempt);
}

/**
 * The phone says Razorpay Checkout finished. The server checks the signature with the
 * restaurant's key secret and asks Razorpay for the payment (capturing it if the account
 * does not capture by itself) before recording it. Repeating it is harmless.
 */
export async function confirmOnlinePayment(
  db: Database,
  token: string | undefined,
  attemptId: string,
  input: ConfirmOnlinePaymentInput,
  now: number,
  deps: GatewayDeps,
  actor: AuditActor,
): Promise<GuestBillsDto> {
  const { row, tdb } = await guestAt(db, token, now);
  const attempt = isUuid(attemptId) ? await repo.findGatewayOrder(tdb, attemptId) : undefined;
  const bill = attempt ? await billingRepo.findBill(tdb, attempt.billId) : undefined;
  if (!attempt || !bill || bill.bill.diningSessionId !== row.dining.id) {
    throw errors.notFound('Payment');
  }
  if (attempt.status === 'created') {
    const usable = await usableAccount(tdb, deps.env);
    if (!usable.ok) throw errors.serviceUnavailable('The payment cannot be checked right now.');
    const signed =
      input.providerOrderId === attempt.providerOrderId &&
      (await hmacSha256Matches(
        usable.keySecret,
        `${attempt.providerOrderId}|${input.providerPaymentId}`,
        input.signature,
      ));
    if (!signed) throw errors.badRequest('The payment could not be verified.');

    const gateway = gatewayWith(deps, {
      keyId: usable.account.keyId,
      keySecret: usable.keySecret,
    });
    let payment: GatewayPayment | null;
    try {
      payment = await gateway.fetchPayment(input.providerPaymentId);
      if (payment && payment.status === 'authorized' && matches(payment, attempt)) {
        payment = await gateway.capturePayment(payment.id, attempt.amountMinor);
      }
    } catch (error) {
      throw unavailable(tdb, 'confirm', error);
    }
    if (!payment || !matches(payment, attempt)) {
      throw errors.badRequest('The payment could not be verified.');
    }
    if (payment.status !== 'captured') {
      throw errors.conflict(
        'The payment has not gone through. If money left your account, it will show on your bill once Razorpay confirms it.',
      );
    }
    await applyGatewayPayment(tdb, attempt, payment, now, actor);
  }
  return guestBills(db, token, now, deps);
}

/** The payment is for this attempt's order, in rupees, for its amount. */
function matches(payment: GatewayPayment, attempt: GatewayOrder): boolean {
  return (
    payment.orderId === attempt.providerOrderId &&
    payment.currency === 'INR' &&
    payment.amountMinor === attempt.amountMinor
  );
}

/**
 * Records a payment the gateway confirmed, once: on the bill if it still needs it, or as
 * `unapplied` (for the restaurant to refund) if the bill was paid or its due fell below it
 * meanwhile. Another confirmation of the same payment changes nothing.
 */
export async function applyGatewayPayment(
  tdb: TenantDb,
  attempt: GatewayOrder,
  payment: GatewayPayment,
  now: number,
  actor: AuditActor,
): Promise<'paid' | 'unapplied' | 'already'> {
  for (let tries = 0; tries < 3; tries++) {
    const found = await billingRepo.findBill(tdb, attempt.billId);
    if (!found) throw errors.notFound('Bill');
    const bill = found.bill;
    const due = billDueMinor(bill);
    const fits = bill.status === 'issued' && payment.amountMinor <= due;
    const paymentId = newId();
    const event = realtime.outboxEvent(
      tdb,
      {
        branchId: bill.branchId,
        diningSessionId: bill.diningSessionId,
        type: 'table.updated',
        entity: { type: 'table', id: bill.tableId },
        data: { tableCode: bill.tableCode, invoiceNumber: bill.invoiceNumber },
      },
      now,
    );
    try {
      if (fits) {
        await runBatch(tdb.db, [
          batchAssertion(tdb.db, 'attempt_open', repo.attemptOpenSql(tdb, attempt.id)),
          batchAssertion(tdb.db, 'bill_paid_as_read', billingRepo.billPaidAtSql(tdb, bill)),
          billingRepo.insertPayment(tdb, {
            id: paymentId,
            branchId: bill.branchId,
            billId: bill.id,
            method: 'online',
            amountMinor: payment.amountMinor,
            tenderedMinor: null,
            changeMinor: null,
            reference: payment.id,
            payerLabel: null,
            receivedAt: now,
            receivedByUserId: null,
          }),
          billingRepo.applyPayment(tdb, bill, payment.amountMinor, now),
          ...settleBill(tdb, bill.id, null, now),
          repo.completeAttempt(tdb, attempt.id, {
            status: 'paid',
            providerPaymentId: payment.id,
            paymentId,
            updatedAt: now,
          }),
          auditEntry(
            tdb.db,
            actor,
            {
              tenantId: tdb.tenantId,
              action: 'payment.online_received',
              entityType: 'payment',
              entityId: paymentId,
              data: {
                billId: bill.id,
                invoiceNumber: bill.invoiceNumber,
                provider: 'razorpay',
                amountMinor: payment.amountMinor,
                ...(payment.method ? { gatewayMethod: payment.method } : {}),
              },
            },
            now,
          ),
          event,
        ]);
        return 'paid';
      }
      await runBatch(tdb.db, [
        batchAssertion(tdb.db, 'attempt_open', repo.attemptOpenSql(tdb, attempt.id)),
        repo.completeAttempt(tdb, attempt.id, {
          status: 'unapplied',
          providerPaymentId: payment.id,
          paymentId: null,
          updatedAt: now,
        }),
        auditEntry(
          tdb.db,
          actor,
          {
            tenantId: tdb.tenantId,
            action: 'payment.online_unapplied',
            entityType: 'bill',
            entityId: bill.id,
            data: {
              invoiceNumber: bill.invoiceNumber,
              provider: 'razorpay',
              providerPaymentId: payment.id,
              amountMinor: payment.amountMinor,
              dueMinor: due,
            },
          },
          now,
        ),
        event,
      ]);
      log('warn', 'payment_gateway.unapplied', { tenantId: tdb.tenantId, billId: bill.id });
      return 'unapplied';
    } catch (error) {
      if (isUniqueViolation(error, 'payments.reference')) {
        return 'already';
      }
      if (!isBatchAssertionFailure(error)) throw error;
      const latest = await repo.findGatewayOrder(tdb, attempt.id);
      if (latest?.status !== 'created') return 'already';
      // The bill changed (a staff payment): look again.
    }
  }
  throw errors.conflict('The bill is changing. Try again in a moment.');
}

// ---------------------------------------------------------------- webhooks

type WebhookPayment = {
  id?: unknown;
  order_id?: unknown;
  status?: unknown;
  amount?: unknown;
  currency?: unknown;
  method?: unknown;
};

/**
 * A webhook from the restaurant's Razorpay account, at the address with its random token.
 * Accepted only with a valid `X-Razorpay-Signature` made with the restaurant's webhook
 * secret over the exact body. `payment.captured` and `order.paid` record the payment of
 * one of our attempts; anything else is acknowledged and ignored. Answers 200 when the
 * event is handled or ignored, so Razorpay does not retry it.
 */
export async function receiveWebhook(
  db: Database,
  token: string,
  body: string,
  signature: string | undefined,
  now: number,
  deps: GatewayDeps,
  actor: AuditActor,
): Promise<'handled' | 'ignored'> {
  if (!/^[A-Za-z0-9_-]{32,64}$/.test(token)) throw errors.notFound('Webhook');
  // The one lookup not scoped to a restaurant: the token says which restaurant it is.
  // Everything after it uses that restaurant's TenantDb.
  const owner = await db
    .select({ tenantId: paymentGatewayAccounts.tenantId })
    .from(paymentGatewayAccounts)
    .where(eq(paymentGatewayAccounts.webhookToken, token))
    .get();
  if (!owner) throw errors.notFound('Webhook');
  const tdb = new TenantDb(db, owner.tenantId);
  const usable = await usableAccount(tdb, deps.env);
  if (!usable.ok || usable.webhookSecret === null) {
    throw errors.conflict('Webhooks are not set up for this restaurant');
  }
  if (!signature || !(await hmacSha256Matches(usable.webhookSecret, body, signature))) {
    throw errors.unauthenticated('Invalid signature');
  }

  let event: { event?: unknown; payload?: { payment?: { entity?: WebhookPayment } } };
  try {
    event = JSON.parse(body) as typeof event;
  } catch {
    throw errors.badRequest('Malformed event');
  }
  if (event.event !== 'payment.captured' && event.event !== 'order.paid') return 'ignored';
  const p = event.payload?.payment?.entity;
  if (
    !p ||
    typeof p.id !== 'string' ||
    typeof p.order_id !== 'string' ||
    typeof p.amount !== 'number' ||
    typeof p.currency !== 'string' ||
    p.status !== 'captured'
  ) {
    return 'ignored';
  }
  const attempt = await repo.findByProviderOrder(tdb, p.order_id);
  // A payment not started from DineGrid (or already recorded) is not ours to record.
  if (!attempt || attempt.status !== 'created') return 'ignored';
  const payment: GatewayPayment = {
    id: p.id,
    orderId: p.order_id,
    status: 'captured',
    amountMinor: p.amount,
    currency: p.currency,
    method: typeof p.method === 'string' ? p.method : null,
  };
  if (!matches(payment, attempt)) {
    log('warn', 'payment_gateway.webhook_mismatch', { tenantId: tdb.tenantId });
    return 'ignored';
  }
  await applyGatewayPayment(tdb, attempt, payment, now, actor);
  return 'handled';
}

function unavailable(tdb: TenantDb, step: string, error: unknown) {
  if (error instanceof GatewayRejected) {
    log('error', 'payment_gateway.keys_rejected', { tenantId: tdb.tenantId, step });
  } else if (!(error instanceof GatewayUnreachable) && !(error instanceof GatewayRefused)) {
    throw error;
  } else {
    log('warn', 'payment_gateway.unavailable', { tenantId: tdb.tenantId, step });
  }
  return errors.serviceUnavailable(
    step === 'confirm'
      ? 'We could not confirm the payment with Razorpay yet. If money left your account, it will show on your bill shortly.'
      : 'Online payment is not available right now. Please pay at the counter.',
  );
}
