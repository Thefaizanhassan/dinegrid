import {
  billDueMinor,
  creditNoteNumber,
  creditNoteSplit,
  financialYearOf,
  prefixOfInvoice,
  rupeesText,
  type BillDto,
  type CreditNoteInput,
  type RefundPayment,
  type RefundUnappliedInput,
} from '@dinegrid/shared';
import type { BatchItem } from 'drizzle-orm/batch';
import { batchAssertion, isBatchAssertionFailure } from '../../db/assert';
import { runBatch } from '../../db/client';
import { isUniqueViolation } from '../../db/errors';
import type { Bill, GatewayOrder, Payment, Refund } from '../../db/schema';
import type { TenantDb } from '../../db/tenant';
import type { TenantContext } from '../../env';
import { errors } from '../../lib/errors';
import { isUuid, newId } from '../../lib/id';
import { log } from '../../lib/log';
import {
  GatewayRefused,
  GatewayRejected,
  GatewayUnreachable,
  type GatewayRefund,
} from '../../lib/payments/gateway';
import { can } from '../../middleware/permissions';
import { auditEntry, type AuditActor } from '../audit/service';
import * as billingRepo from '../billing/repo';
import { getBill } from '../billing/service';
import { gatewayWith, usableAccount, type GatewayDeps } from '../gateway/service';
import * as realtime from '../realtime/repo';
import { settleBill } from '../loyalty/repo';
import * as repo from './repo';

/**
 * Credit notes and refunds (Task 4.7, D-198). Every change to a bill's money is one D1
 * batch that asserts the bill's amounts are exactly as read, so two people refunding or
 * crediting the same bill at once cannot both do it; the database's CHECK keeps money
 * kept ≤ what credit notes leave of the total. Credit note numbers come from the outlet's
 * own series (`BLR01/C1`, …), advanced in the same batch: no gaps, never used twice.
 * Needs `refund.approve` at the bill's outlet.
 */

const SERIES_ATTEMPTS = 5;

async function billFor(tdb: TenantDb, ctx: TenantContext, billId: string) {
  const row = isUuid(billId) ? await billingRepo.findBill(tdb, billId) : undefined;
  if (!row || !can(ctx, 'branch.view', { branchId: row.bill.branchId })) {
    throw errors.notFound('Bill');
  }
  if (!can(ctx, 'refund.approve', { branchId: row.bill.branchId })) throw errors.forbidden();
  return row.bill;
}

function userOf(actor: AuditActor) {
  if (!actor.userId) throw errors.forbidden();
  return actor.userId;
}

const tableEvent = (tdb: TenantDb, bill: Bill, now: number) =>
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
  );

/**
 * Runs `build` with the next credit note number of the bill's outlet, trying the next one
 * when another credit note took it meanwhile. `build` gets the number and returns the batch
 * (which must advance the series and insert the credit note); any other failed assertion
 * means the bill changed: `onChanged` says how to answer.
 */
async function withCreditNumber(
  tdb: TenantDb,
  bill: Bill,
  now: number,
  build: (n: { financialYear: string; sequence: number; number: string }) => BatchItem<'sqlite'>[],
  onChanged: () => Promise<never>,
) {
  const fy = financialYearOf(now).label;
  const prefix = prefixOfInvoice(bill.invoiceNumber);
  for (let attempt = 1; ; attempt++) {
    const last = await repo.lastCreditNoteNumber(tdb, bill.branchId, fy);
    const sequence = last + 1;
    try {
      await runBatch(tdb.db, [
        batchAssertion(
          tdb.db,
          'credit_series_at',
          repo.creditSeriesAtSql(tdb, bill.branchId, fy, last),
        ),
        repo.advanceCreditSeries(tdb, bill.branchId, fy, sequence),
        ...build({ financialYear: fy, sequence, number: creditNoteNumber(prefix, sequence) }),
      ]);
      return;
    } catch (error) {
      if (isBatchAssertionFailure(error) || isUniqueViolation(error, 'credit_notes.sequence')) {
        const moved = (await repo.lastCreditNoteNumber(tdb, bill.branchId, fy)) !== last;
        if (moved && attempt < SERIES_ATTEMPTS) continue;
        if (isBatchAssertionFailure(error)) await onChanged();
      }
      throw error;
    }
  }
}

function creditNoteRow(
  bill: Bill,
  n: { financialYear: string; sequence: number; number: string },
  id: string,
  amountMinor: number,
  reason: string,
  userId: string,
  now: number,
): repo.NewCreditNoteRow {
  const split = creditNoteSplit(bill, bill.creditedMinor, amountMinor);
  return {
    id,
    branchId: bill.branchId,
    billId: bill.id,
    financialYear: n.financialYear,
    sequence: n.sequence,
    number: n.number,
    amountMinor,
    taxableMinor: split.taxableMinor,
    cgstMinor: split.cgstMinor,
    sgstMinor: split.sgstMinor,
    reason,
    issuedAt: now,
    issuedByUserId: userId,
  };
}

// ---------------------------------------------------------------- credit note only

/**
 * Takes an amount off a bill that is not paid in full (a dish sent back, a wrong charge),
 * with a credit note: less is due. Refused while a guest is paying it online.
 */
export async function issueCreditNote(
  tdb: TenantDb,
  ctx: TenantContext,
  billId: string,
  input: CreditNoteInput,
  now: number,
  actor: AuditActor,
): Promise<BillDto> {
  const userId = userOf(actor);
  const bill = await billFor(tdb, ctx, billId);
  if (bill.status !== 'issued') {
    throw errors.conflict(
      bill.status === 'paid'
        ? 'This bill is paid: refund a payment instead, which issues the credit note with it.'
        : 'This bill was already cancelled with credit notes.',
    );
  }
  const due = billDueMinor(bill);
  if (input.expectedDueMinor !== due) throw dueChanged(due);
  if (input.amountMinor > due) {
    throw errors.validation([
      { path: 'amountMinor', message: `That is more than the ${rupeesText(due)} due` },
    ]);
  }
  const held = (await billingRepo.onlineHolds(tdb, [bill.id]))[0]?.holdUntil ?? 0;
  if (held > now) {
    throw errors.conflict('A guest is paying this bill online. Wait for it to finish.');
  }

  const noteId = newId();
  await withCreditNumber(
    tdb,
    bill,
    now,
    (n) => [
      batchAssertion(tdb.db, 'bill_as_read', billingRepo.billPaidAtSql(tdb, bill)),
      batchAssertion(tdb.db, 'no_online_hold', billingRepo.noOnlineHoldSql(tdb, bill.id, now)),
      repo.insertCreditNote(
        tdb,
        creditNoteRow(bill, n, noteId, input.amountMinor, input.reason, userId, now),
      ),
      billingRepo.applyCredit(tdb, bill, input.amountMinor, 0, now),
      ...settleBill(tdb, bill.id, userId, now),
      auditEntry(
        tdb.db,
        actor,
        {
          tenantId: tdb.tenantId,
          action: 'credit_note.issued',
          entityType: 'credit_note',
          entityId: noteId,
          data: {
            creditNoteNumber: n.number,
            invoiceNumber: bill.invoiceNumber,
            amountMinor: input.amountMinor,
            dueBeforeMinor: due,
            reason: input.reason,
          },
        },
        now,
      ),
      tableEvent(tdb, bill, now),
    ],
    async () => {
      const latest = await billingRepo.findBill(tdb, bill.id);
      throw dueChanged(latest ? billDueMinor(latest.bill) : due);
    },
  );
  return getBill(tdb, ctx, bill.id);
}

// ---------------------------------------------------------------- refund of a payment

/**
 * Refunds part or all of one payment of the bill, with a credit note for the same amount.
 * Cash, card and UPI: staff hand the money back (or reverse it on the terminal or the bank
 * app) and this records it, in one batch. Online: the server asks Razorpay, with the
 * restaurant's keys, then records it; see `refundOnline`.
 */
export async function refundPayment(
  tdb: TenantDb,
  ctx: TenantContext,
  billId: string,
  input: RefundPayment,
  now: number,
  actor: AuditActor,
  deps: GatewayDeps,
): Promise<BillDto> {
  const userId = userOf(actor);
  const bill = await billFor(tdb, ctx, billId);
  const payment = await repo.findPayment(tdb, input.paymentId);
  if (!payment || payment.billId !== bill.id) throw errors.notFound('Payment');
  const refundable = payment.amountMinor - (await repo.refundedOfPayment(tdb, payment.id));
  if (input.expectedRefundableMinor !== refundable) throw refundableChanged(refundable);
  if (input.amountMinor > refundable) {
    throw errors.validation([
      {
        path: 'amountMinor',
        message:
          refundable === 0
            ? 'This payment is already refunded'
            : `At most ${rupeesText(refundable)} of this payment can be refunded`,
      },
    ]);
  }
  if (payment.method === 'cash' && input.reference !== null) {
    throw errors.validation([{ path: 'reference', message: 'A cash refund has no reference' }]);
  }
  if (payment.method === 'online') {
    if (input.reference !== null) {
      throw errors.validation([
        { path: 'reference', message: 'Razorpay gives the reference of an online refund' },
      ]);
    }
    return refundOnline(tdb, ctx, bill, payment, input, now, actor, deps);
  }

  const noteId = newId();
  const refundId = newId();
  await withCreditNumber(
    tdb,
    bill,
    now,
    (n) => [
      batchAssertion(tdb.db, 'bill_as_read', billingRepo.billAmountsAtSql(tdb, bill)),
      batchAssertion(
        tdb.db,
        'payment_refundable',
        repo.paymentRefundableSql(tdb, payment.id, input.amountMinor),
      ),
      repo.insertCreditNote(
        tdb,
        creditNoteRow(bill, n, noteId, input.amountMinor, input.reason, userId, now),
      ),
      repo.insertRefund(tdb, {
        id: refundId,
        branchId: bill.branchId,
        billId: bill.id,
        paymentId: payment.id,
        gatewayOrderId: null,
        creditNoteId: noteId,
        method: payment.method,
        amountMinor: input.amountMinor,
        status: 'processed',
        reference: input.reference,
        reason: input.reason,
        failure: null,
        createdAt: now,
        createdByUserId: userId,
        updatedAt: now,
      }),
      billingRepo.applyCredit(tdb, bill, input.amountMinor, input.amountMinor, now),
      ...settleBill(tdb, bill.id, userId, now),
      refundAudit(
        tdb,
        actor,
        refundId,
        bill,
        payment,
        input.amountMinor,
        n.number,
        input.reason,
        now,
      ),
      tableEvent(tdb, bill, now),
    ],
    async () => {
      throw refundableChanged(
        payment.amountMinor - (await repo.refundedOfPayment(tdb, payment.id)),
      );
    },
  );
  return getBill(tdb, ctx, bill.id);
}

const refundAudit = (
  tdb: TenantDb,
  actor: AuditActor,
  refundId: string,
  bill: Bill,
  payment: Pick<Payment, 'id' | 'method'> | null,
  amountMinor: number,
  creditNoteNumber: string | null,
  reason: string,
  now: number,
) =>
  auditEntry(
    tdb.db,
    actor,
    {
      tenantId: tdb.tenantId,
      action: 'refund.recorded',
      entityType: 'refund',
      entityId: refundId,
      // The reference stays on the refund only, like a payment's.
      data: {
        billId: bill.id,
        invoiceNumber: bill.invoiceNumber,
        method: payment?.method ?? 'online',
        amountMinor,
        ...(creditNoteNumber ? { creditNoteNumber } : { unappliedOnlinePayment: true }),
        reason,
      },
    },
    now,
  );

/**
 * An online refund, in three steps so money is never sent twice or left unrecorded:
 * 1. a `pending` refund row is stored (asserting the payment can still take it), so nobody
 *    else can refund the same rupees meanwhile;
 * 2. Razorpay is asked, with our refund's id as `receipt`;
 * 3. the credit note, the bill and the refund (`processed`, Razorpay's id) are stored in one
 *    batch. If Razorpay says no, the refund is marked `failed` and nothing changes.
 * If the answer is lost (timeout) or step 3 fails, the refund stays `pending`: **Try again**
 * (`retryRefund`) first looks for a Razorpay refund carrying our id before asking again.
 */
async function refundOnline(
  tdb: TenantDb,
  ctx: TenantContext,
  bill: Bill,
  payment: Payment,
  input: RefundPayment,
  now: number,
  actor: AuditActor,
  deps: GatewayDeps,
): Promise<BillDto> {
  const userId = userOf(actor);
  const gateway = await gatewayFor(tdb, deps);
  const refund: Refund = {
    id: newId(),
    tenantId: tdb.tenantId,
    branchId: bill.branchId,
    billId: bill.id,
    paymentId: payment.id,
    gatewayOrderId: null,
    creditNoteId: null,
    method: 'online',
    amountMinor: input.amountMinor,
    status: 'pending',
    reference: null,
    reason: input.reason,
    failure: null,
    createdAt: now,
    createdByUserId: userId,
    updatedAt: now,
  };
  try {
    await runBatch(tdb.db, [
      batchAssertion(
        tdb.db,
        'payment_refundable',
        repo.paymentRefundableSql(tdb, payment.id, input.amountMinor),
      ),
      repo.insertRefund(tdb, refund),
    ]);
  } catch (error) {
    if (isBatchAssertionFailure(error)) {
      throw refundableChanged(
        payment.amountMinor - (await repo.refundedOfPayment(tdb, payment.id)),
      );
    }
    throw error;
  }
  await sendAndRecord(tdb, refund, payment.reference ?? '', gateway, false, now, actor);
  return getBill(tdb, ctx, bill.id);
}

/** Refunds the whole of an online payment kept as `unapplied` (no credit note). */
export async function refundUnapplied(
  tdb: TenantDb,
  ctx: TenantContext,
  gatewayOrderId: string,
  input: RefundUnappliedInput,
  now: number,
  actor: AuditActor,
  deps: GatewayDeps,
): Promise<BillDto> {
  const userId = userOf(actor);
  const order = isUuid(gatewayOrderId)
    ? await repo.findGatewayOrder(tdb, gatewayOrderId)
    : undefined;
  if (!order) throw errors.notFound('Online payment');
  const bill = await billFor(tdb, ctx, order.billId);
  if (order.status !== 'unapplied' || !order.providerPaymentId) {
    throw errors.conflict('Only an online payment kept for refund can be refunded here.');
  }
  const gateway = await gatewayFor(tdb, deps);
  const refund: Refund = {
    id: newId(),
    tenantId: tdb.tenantId,
    branchId: bill.branchId,
    billId: bill.id,
    paymentId: null,
    gatewayOrderId: order.id,
    creditNoteId: null,
    method: 'online',
    amountMinor: order.amountMinor,
    status: 'pending',
    reference: null,
    reason: input.reason,
    failure: null,
    createdAt: now,
    createdByUserId: userId,
    updatedAt: now,
  };
  try {
    await repo.insertRefund(tdb, refund);
  } catch (error) {
    if (isUniqueViolation(error, 'refunds.gateway_order_id')) {
      throw errors.conflict('This online payment is already refunded or being refunded.');
    }
    throw error;
  }
  await sendAndRecord(tdb, refund, order.providerPaymentId, gateway, false, now, actor);
  return getBill(tdb, ctx, bill.id);
}

/**
 * Finishes a pending online refund: Razorpay's answer was lost, or recording it failed.
 * Looks first for a refund Razorpay already made with our id, so it is never sent twice.
 */
export async function retryRefund(
  tdb: TenantDb,
  ctx: TenantContext,
  refundId: string,
  now: number,
  actor: AuditActor,
  deps: GatewayDeps,
): Promise<BillDto> {
  const refund = isUuid(refundId) ? await repo.findRefund(tdb, refundId) : undefined;
  if (!refund) throw errors.notFound('Refund');
  const bill = await billFor(tdb, ctx, refund.billId);
  if (refund.status !== 'pending') return getBill(tdb, ctx, bill.id);
  const providerPaymentId = await providerPaymentOf(tdb, refund);
  const gateway = await gatewayFor(tdb, deps);
  await sendAndRecord(tdb, refund, providerPaymentId, gateway, true, now, actor);
  return getBill(tdb, ctx, bill.id);
}

async function providerPaymentOf(tdb: TenantDb, refund: Refund): Promise<string> {
  if (refund.paymentId) {
    const payment = await repo.findPayment(tdb, refund.paymentId);
    if (payment?.reference) return payment.reference;
  } else if (refund.gatewayOrderId) {
    const order: GatewayOrder | undefined = await repo.findGatewayOrder(tdb, refund.gatewayOrderId);
    if (order?.providerPaymentId) return order.providerPaymentId;
  }
  throw errors.conflict('The online payment of this refund cannot be found.');
}

async function gatewayFor(tdb: TenantDb, deps: GatewayDeps) {
  const usable = await usableAccount(tdb, deps.env);
  if (!usable.ok) {
    throw errors.conflict(
      usable.reason === 'none'
        ? 'Online refunds need the restaurant’s Razorpay keys: add them on Online payments.'
        : 'The saved Razorpay keys cannot be read. Paste them again on Online payments.',
    );
  }
  return gatewayWith(deps, { keyId: usable.account.keyId, keySecret: usable.keySecret });
}

async function sendAndRecord(
  tdb: TenantDb,
  refund: Refund,
  providerPaymentId: string,
  gateway: ReturnType<typeof gatewayWith>,
  lookFirst: boolean,
  now: number,
  actor: AuditActor,
) {
  let made: GatewayRefund | undefined;
  try {
    if (lookFirst) {
      made = (await gateway.listRefunds(providerPaymentId)).find(
        (r) => r.receipt === refund.id && r.status !== 'failed',
      );
    }
    made ??= await gateway.refundPayment(providerPaymentId, {
      amountMinor: refund.amountMinor,
      receipt: refund.id,
      notes: { refund: refund.id, bill: refund.billId },
    });
  } catch (error) {
    if (error instanceof GatewayRefused) {
      await markFailed(tdb, refund, error.message, now, actor);
      throw errors.conflict(`Razorpay did not make the refund: ${error.message}`);
    }
    if (error instanceof GatewayRejected) {
      log('error', 'payment_gateway.keys_rejected', { tenantId: tdb.tenantId, step: 'refund' });
      throw errors.serviceUnavailable(
        'Razorpay did not accept the saved keys. Check them on Online payments, then try the refund again.',
      );
    }
    if (error instanceof GatewayUnreachable) {
      log('warn', 'payment_gateway.unavailable', { tenantId: tdb.tenantId, step: 'refund' });
      throw errors.serviceUnavailable(
        'Razorpay could not be reached. The refund is waiting: press Try again in a moment.',
      );
    }
    throw error;
  }
  if (made.status === 'failed' || made.amountMinor !== refund.amountMinor) {
    await markFailed(tdb, refund, 'Razorpay reported the refund as failed', now, actor);
    throw errors.conflict('Razorpay did not make the refund.');
  }
  await recordOnline(tdb, refund, made.id, now, actor);
}

async function markFailed(
  tdb: TenantDb,
  refund: Refund,
  failure: string,
  now: number,
  actor: AuditActor,
) {
  const bill = await billingRepo.findBill(tdb, refund.billId);
  await runBatch(tdb.db, [
    repo.finishRefund(tdb, refund.id, {
      status: 'failed',
      reference: null,
      creditNoteId: null,
      failure: failure.slice(0, 300),
      updatedAt: now,
    }),
    auditEntry(
      tdb.db,
      actor,
      {
        tenantId: tdb.tenantId,
        action: 'refund.failed',
        entityType: 'refund',
        entityId: refund.id,
        data: {
          billId: refund.billId,
          invoiceNumber: bill?.bill.invoiceNumber ?? null,
          amountMinor: refund.amountMinor,
        },
      },
      now,
    ),
  ]);
}

/** Step 3: Razorpay made the refund; record it (with its credit note for a bill payment). */
async function recordOnline(
  tdb: TenantDb,
  refund: Refund,
  providerRefundId: string,
  now: number,
  actor: AuditActor,
) {
  for (let tries = 0; tries < 3; tries++) {
    const found = await billingRepo.findBill(tdb, refund.billId);
    if (!found) throw errors.notFound('Bill');
    const bill = found.bill;
    const finish = (creditNoteId: string | null) =>
      repo.finishRefund(tdb, refund.id, {
        status: 'processed',
        reference: providerRefundId,
        creditNoteId,
        failure: null,
        updatedAt: now,
      });
    try {
      if (refund.paymentId === null) {
        await runBatch(tdb.db, [
          batchAssertion(tdb.db, 'refund_pending', repo.refundPendingSql(tdb, refund.id)),
          finish(null),
          refundAudit(
            tdb,
            actor,
            refund.id,
            bill,
            null,
            refund.amountMinor,
            null,
            refund.reason,
            now,
          ),
        ]);
        return;
      }
      const noteId = newId();
      const userId = refund.createdByUserId;
      const paymentId = refund.paymentId;
      await withCreditNumber(
        tdb,
        bill,
        now,
        (n) => [
          batchAssertion(tdb.db, 'refund_pending', repo.refundPendingSql(tdb, refund.id)),
          batchAssertion(tdb.db, 'bill_as_read', billingRepo.billAmountsAtSql(tdb, bill)),
          repo.insertCreditNote(
            tdb,
            creditNoteRow(bill, n, noteId, refund.amountMinor, refund.reason, userId, now),
          ),
          finish(noteId),
          billingRepo.applyCredit(tdb, bill, refund.amountMinor, refund.amountMinor, now),
          ...settleBill(tdb, bill.id, userId, now),
          refundAudit(
            tdb,
            actor,
            refund.id,
            bill,
            { id: paymentId, method: 'online' },
            refund.amountMinor,
            n.number,
            refund.reason,
            now,
          ),
          tableEvent(tdb, bill, now),
        ],
        async () => {
          throw new BillMoved();
        },
      );
      return;
    } catch (error) {
      if (error instanceof BillMoved || isBatchAssertionFailure(error)) {
        const latest = await repo.findRefund(tdb, refund.id);
        if (latest && latest.status !== 'pending') return; // recorded by another request
        continue;
      }
      throw error;
    }
  }
  log('error', 'refund.record_failed', { tenantId: tdb.tenantId });
  throw errors.serviceUnavailable(
    'Razorpay made the refund but it could not be recorded yet. Press Try again.',
  );
}

class BillMoved extends Error {}

const dueChanged = (due: number) =>
  errors.conflict(`This bill changed: ${rupeesText(due)} is due now. Check it and try again.`, {
    dueMinor: due,
  });

const refundableChanged = (refundable: number) =>
  errors.conflict(
    `This payment changed: ${rupeesText(refundable)} of it can be refunded now. Check it and try again.`,
    { refundableMinor: refundable },
  );
