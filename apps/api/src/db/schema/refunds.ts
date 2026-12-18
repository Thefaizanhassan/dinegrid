import {
  CREDIT_NOTE_NUMBER_MAX_LENGTH,
  PAYMENT_METHODS,
  REFUND_REASON_MAX_LENGTH,
  REFUND_REASON_MIN_LENGTH,
  REFUND_STATUSES,
} from '@dinegrid/shared';
import { sql } from 'drizzle-orm';
import {
  check,
  foreignKey,
  index,
  integer,
  primaryKey,
  sqliteTable,
  text,
  uniqueIndex,
} from 'drizzle-orm/sqlite-core';
import { bills, payments } from './billing';
import { branches } from './branches';
import { gatewayOrders } from './gateway';
import { col, idColumn, inList } from './helpers';
import { tenants, users } from './platform';

const n = (value: number) => sql.raw(String(value));

/**
 * The last credit note number an outlet used in a financial year (Task 4.7, D-198): its own
 * series beside the invoices', advanced in the batch that stores the credit note, so the
 * numbers have no gaps and are never used twice.
 */
export const creditNoteSeries = sqliteTable(
  'credit_note_series',
  {
    branchId: text('branch_id').notNull(),
    tenantId: text('tenant_id')
      .notNull()
      .references(() => tenants.id),
    financialYear: text('financial_year').notNull(),
    lastNumber: integer('last_number', { mode: 'number' }).notNull(),
  },
  (t) => [
    primaryKey({ name: 'credit_note_series_pk', columns: [t.branchId, t.financialYear] }),
    foreignKey({
      name: 'credit_note_series_branch_fk',
      columns: [t.branchId, t.tenantId],
      foreignColumns: [branches.id, branches.tenantId],
    }),
    check(
      'credit_note_series_check',
      sql`${col(t.lastNumber)} >= 1
        AND ${col(t.financialYear)} GLOB '[0-9][0-9][0-9][0-9]-[0-9][0-9]'`,
    ),
  ],
);

/**
 * A credit note against an issued bill (Task 4.7, D-198): an amount taken off the bill,
 * with its share of the bill's GST. Never changed or deleted; together they never pass the
 * bill's total (`bills.credited_minor`, kept in the same batch).
 */
export const creditNotes = sqliteTable(
  'credit_notes',
  {
    id: idColumn(),
    tenantId: text('tenant_id')
      .notNull()
      .references(() => tenants.id),
    branchId: text('branch_id').notNull(),
    billId: text('bill_id').notNull(),
    financialYear: text('financial_year').notNull(),
    sequence: integer('sequence', { mode: 'number' }).notNull(),
    number: text('number').notNull(),
    amountMinor: integer('amount_minor', { mode: 'number' }).notNull(),
    taxableMinor: integer('taxable_minor', { mode: 'number' }).notNull(),
    cgstMinor: integer('cgst_minor', { mode: 'number' }).notNull(),
    sgstMinor: integer('sgst_minor', { mode: 'number' }).notNull(),
    reason: text('reason').notNull(),
    issuedAt: integer('issued_at', { mode: 'number' }).notNull(),
    issuedByUserId: text('issued_by_user_id')
      .notNull()
      .references(() => users.id),
  },
  (t) => [
    uniqueIndex('credit_notes_id_tenant_unique').on(t.id, t.tenantId),
    uniqueIndex('credit_notes_series_unique').on(t.branchId, t.financialYear, t.sequence),
    uniqueIndex('credit_notes_number_unique').on(t.tenantId, t.financialYear, t.number),
    index('credit_notes_bill_idx').on(t.tenantId, t.billId, t.issuedAt),
    foreignKey({
      name: 'credit_notes_bill_fk',
      columns: [t.billId, t.branchId, t.tenantId],
      foreignColumns: [bills.id, bills.branchId, bills.tenantId],
    }),
    check(
      'credit_notes_check',
      sql`${col(t.sequence)} >= 1
        AND ${col(t.financialYear)} GLOB '[0-9][0-9][0-9][0-9]-[0-9][0-9]'
        AND length(${col(t.number)}) BETWEEN 4 AND ${n(CREDIT_NOTE_NUMBER_MAX_LENGTH)}
        AND ${col(t.number)} GLOB '*/C' || ${col(t.sequence)}
        AND ${col(t.amountMinor)} >= 100 AND ${col(t.amountMinor)} % 100 = 0
        AND ${col(t.cgstMinor)} >= 0 AND ${col(t.sgstMinor)} >= 0
        AND ${col(t.taxableMinor)} = ${col(t.amountMinor)} - ${col(t.cgstMinor)} - ${col(t.sgstMinor)}
        AND length(${col(t.reason)})
          BETWEEN ${n(REFUND_REASON_MIN_LENGTH)} AND ${n(REFUND_REASON_MAX_LENGTH)}
        AND ${col(t.issuedAt)} >= 0`,
    ),
  ],
);

/**
 * Money handed back to a guest (Task 4.7, D-198): part or all of a payment of the bill
 * (with the credit note issued with it), or an online payment kept as `unapplied` (no
 * credit note: it was never counted on the bill). Cash, card and UPI refunds are recorded
 * `processed`; online ones are `pending` while the server asks Razorpay, then `processed`
 * (Razorpay accepted it) or `failed` (nothing was refunded). Pending and processed refunds
 * of a payment never pass it.
 */
export const refunds = sqliteTable(
  'refunds',
  {
    id: idColumn(),
    tenantId: text('tenant_id')
      .notNull()
      .references(() => tenants.id),
    branchId: text('branch_id').notNull(),
    billId: text('bill_id').notNull(),
    paymentId: text('payment_id'),
    gatewayOrderId: text('gateway_order_id'),
    creditNoteId: text('credit_note_id'),
    method: text('method', { enum: PAYMENT_METHODS }).notNull(),
    amountMinor: integer('amount_minor', { mode: 'number' }).notNull(),
    status: text('status', { enum: REFUND_STATUSES }).notNull(),
    /** Card or UPI: the reversal's reference, if any. Online: Razorpay's refund id. */
    reference: text('reference'),
    reason: text('reason').notNull(),
    /** Online refunds that failed: what Razorpay said (no secrets, no card details). */
    failure: text('failure'),
    createdAt: integer('created_at', { mode: 'number' }).notNull(),
    createdByUserId: text('created_by_user_id')
      .notNull()
      .references(() => users.id),
    updatedAt: integer('updated_at', { mode: 'number' }).notNull(),
  },
  (t) => [
    index('refunds_bill_idx').on(t.tenantId, t.billId, t.createdAt),
    index('refunds_payment_idx').on(t.tenantId, t.paymentId),
    // An unapplied online payment is refunded at most once (a failed attempt aside).
    uniqueIndex('refunds_gateway_order_unique')
      .on(t.tenantId, t.gatewayOrderId)
      .where(sql`${col(t.gatewayOrderId)} IS NOT NULL AND ${col(t.status)} <> 'failed'`),
    // A Razorpay refund is recorded once.
    uniqueIndex('refunds_online_reference_unique')
      .on(t.tenantId, t.reference)
      .where(sql`${col(t.method)} = 'online' AND ${col(t.reference)} IS NOT NULL`),
    foreignKey({
      name: 'refunds_bill_fk',
      columns: [t.billId, t.branchId, t.tenantId],
      foreignColumns: [bills.id, bills.branchId, bills.tenantId],
    }),
    foreignKey({
      name: 'refunds_payment_fk',
      columns: [t.paymentId, t.tenantId],
      foreignColumns: [payments.id, payments.tenantId],
    }),
    foreignKey({
      name: 'refunds_gateway_order_fk',
      columns: [t.gatewayOrderId, t.tenantId],
      foreignColumns: [gatewayOrders.id, gatewayOrders.tenantId],
    }),
    foreignKey({
      name: 'refunds_credit_note_fk',
      columns: [t.creditNoteId, t.tenantId],
      foreignColumns: [creditNotes.id, creditNotes.tenantId],
    }),
    check('refunds_method_check', inList(t.method, PAYMENT_METHODS)),
    check('refunds_status_check', inList(t.status, REFUND_STATUSES)),
    check(
      'refunds_check',
      sql`(${col(t.paymentId)} IS NULL) <> (${col(t.gatewayOrderId)} IS NULL)
        AND (${col(t.gatewayOrderId)} IS NULL OR (${col(t.method)} = 'online'
          AND ${col(t.creditNoteId)} IS NULL))
        AND (${col(t.method)} = 'online' OR ${col(t.status)} = 'processed')
        AND (${col(t.paymentId)} IS NULL
          OR (${col(t.status)} = 'processed') = (${col(t.creditNoteId)} IS NOT NULL))
        AND (${col(t.status)} = 'failed') = (${col(t.failure)} IS NOT NULL)
        AND (${col(t.method)} <> 'cash' OR ${col(t.reference)} IS NULL)
        AND (${col(t.reference)} IS NULL OR length(${col(t.reference)}) BETWEEN 4 AND 64)
        AND (${col(t.failure)} IS NULL OR length(${col(t.failure)}) BETWEEN 1 AND 300)
        AND ${col(t.amountMinor)} >= 100 AND ${col(t.amountMinor)} % 100 = 0
        AND length(${col(t.reason)})
          BETWEEN ${n(REFUND_REASON_MIN_LENGTH)} AND ${n(REFUND_REASON_MAX_LENGTH)}
        AND ${col(t.createdAt)} >= 0 AND ${col(t.updatedAt)} >= ${col(t.createdAt)}`,
    ),
  ],
);

export type CreditNote = typeof creditNotes.$inferSelect;
export type Refund = typeof refunds.$inferSelect;
