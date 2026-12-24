import {
  IDEMPOTENCY_KEY_PATTERN,
  IDEMPOTENCY_KEY_TTL_MS,
  billDueMinor,
  rupeesText,
  type BillDto,
  type RecordPayment,
} from '@dinegrid/shared';
import { batchAssertion, isBatchAssertionFailure } from '../../db/assert';
import { runBatch } from '../../db/client';
import { isUniqueViolation } from '../../db/errors';
import type { TenantDb } from '../../db/tenant';
import type { TenantContext } from '../../env';
import { sha256Hex } from '../../lib/crypto';
import { errors } from '../../lib/errors';
import { isUuid, newId } from '../../lib/id';
import { can } from '../../middleware/permissions';
import { auditEntry, type AuditActor } from '../audit/service';
import * as orderRepo from '../orders/repo';
import * as realtime from '../realtime/repo';
import { settleBill } from '../loyalty/repo';
import * as repo from './repo';
import { getBill } from './service';

/**
 * Payments taken by staff (Tasks 4.4 and 4.6, D-194): cash, card or UPI against an issued
 * bill, in parts by several payers if they like. One batch stores the payment and adds it
 * to what the bill has been paid, asserting that the bill is still unpaid with exactly what
 * the server read: two people taking payment for the same bill at once cannot both collect
 * the same rupees, and a bill is never paid past its total. Needs `payment.cash`.
 */
export async function recordPayment(
  tdb: TenantDb,
  ctx: TenantContext,
  billId: string,
  idempotencyKey: string | undefined,
  input: RecordPayment,
  now: number,
  actor: AuditActor,
): Promise<{ bill: BillDto; replayed: boolean }> {
  if (idempotencyKey === undefined || !IDEMPOTENCY_KEY_PATTERN.test(idempotencyKey)) {
    throw errors.badRequest('Send an Idempotency-Key header (16–64 letters, digits, - or _)');
  }
  const userId = actor.userId;
  if (!userId) throw errors.forbidden();
  const row = isUuid(billId) ? await repo.findBill(tdb, billId) : undefined;
  if (!row || !can(ctx, 'branch.view', { branchId: row.bill.branchId })) {
    throw errors.notFound('Bill');
  }
  if (!can(ctx, 'payment.cash', { branchId: row.bill.branchId })) throw errors.forbidden();

  const scope = `payment:${userId}`;
  const requestHash = await sha256Hex(JSON.stringify({ billId, ...input }));
  const replay = async () => {
    const kept = await orderRepo.findKey(tdb, scope, idempotencyKey);
    if (!kept || kept.expiresAt <= now) return null;
    if (kept.requestHash !== requestHash) {
      throw errors.conflict('This Idempotency-Key was already used for a different payment');
    }
    return { bill: await getBill(tdb, ctx, billId), replayed: true };
  };
  const earlier = await replay();
  if (earlier) return earlier;

  const bill = row.bill;
  if (bill.status !== 'issued') throw settled(bill.status);
  const due = billDueMinor(bill);
  if (input.expectedDueMinor !== due) throw changed(due);
  if (input.amountMinor > due) {
    throw errors.validation([
      { path: 'amountMinor', message: `That is more than the ${rupeesText(due)} due` },
    ]);
  }

  // A guest paying this bill online holds it for a while, so it is not paid twice.
  const held = (await repo.onlineHolds(tdb, [bill.id]))[0]?.holdUntil ?? 0;
  if (held > now) throw heldOnline(held, now);

  const paymentId = newId();
  const cash = input.method === 'cash' ? input : null;
  const reference = input.method === 'cash' ? null : input.reference;
  try {
    await runBatch(tdb.db, [
      batchAssertion(tdb.db, 'bill_paid_as_read', repo.billPaidAtSql(tdb, bill)),
      batchAssertion(tdb.db, 'no_online_hold', repo.noOnlineHoldSql(tdb, bill.id, now)),
      orderRepo.dropExpiredKey(tdb, scope, idempotencyKey, now),
      orderRepo.insertKey(tdb, {
        scope,
        key: idempotencyKey,
        requestHash,
        resultId: paymentId,
        createdAt: now,
        expiresAt: now + IDEMPOTENCY_KEY_TTL_MS,
      }),
      repo.insertPayment(tdb, {
        id: paymentId,
        branchId: bill.branchId,
        billId: bill.id,
        method: input.method,
        amountMinor: input.amountMinor,
        tenderedMinor: cash ? cash.tenderedMinor : null,
        changeMinor: cash ? cash.tenderedMinor - cash.amountMinor : null,
        reference,
        payerLabel: input.payerLabel,
        receivedAt: now,
        receivedByUserId: userId,
      }),
      repo.applyPayment(tdb, bill, input.amountMinor, now),
      ...settleBill(tdb, bill.id, userId, now),
      auditEntry(
        tdb.db,
        actor,
        {
          tenantId: tdb.tenantId,
          action: 'payment.recorded',
          entityType: 'payment',
          entityId: paymentId,
          // The reference stays on the payment only: it is not repeated in the log.
          data: {
            billId: bill.id,
            invoiceNumber: bill.invoiceNumber,
            method: input.method,
            amountMinor: input.amountMinor,
            dueBeforeMinor: due,
            ...(input.payerLabel ? { payerLabel: input.payerLabel } : {}),
          },
        },
        now,
      ),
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
    if (isUniqueViolation(error, 'idempotency_keys.key')) {
      const other = await replay();
      if (other) return other;
    }
    if (isBatchAssertionFailure(error)) {
      const hold = (await repo.onlineHolds(tdb, [bill.id]))[0]?.holdUntil ?? 0;
      if (hold > now) throw heldOnline(hold, now);
      const latest = await repo.findBill(tdb, bill.id);
      if (latest && latest.bill.status !== 'issued') throw settled(latest.bill.status);
      throw changed(latest ? billDueMinor(latest.bill) : due);
    }
    throw error;
  }
  return { bill: await getBill(tdb, ctx, bill.id), replayed: false };
}

const settled = (status: 'paid' | 'cancelled') =>
  errors.conflict(
    status === 'paid'
      ? 'This bill is already paid in full.'
      : 'This bill was cancelled with a credit note: nothing is due.',
  );

const heldOnline = (until: number, now: number) => {
  const minutes = Math.max(1, Math.ceil((until - now) / 60_000));
  return errors.conflict(
    `A guest is paying this bill online. Wait for it to finish, or try again in ${minutes} minute${minutes === 1 ? '' : 's'}.`,
    { onlinePaymentUntil: until },
  );
};

const changed = (due: number) =>
  errors.conflict(
    `Another payment was recorded on this bill: ${rupeesText(due)} is due now. Check it and try again.`,
    { dueMinor: due },
  );
