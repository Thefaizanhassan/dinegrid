import {
  BILL_STATUSES,
  BILLING_RATE_STEP_BPS,
  DISCOUNT_KINDS,
  CASH_CHANGE_LIMIT_MINOR,
  DISCOUNT_REASON_MAX_LENGTH,
  GST_RATE_MAX_BPS,
  INVOICE_NUMBER_MAX_LENGTH,
  PAYER_LABEL_MAX_LENGTH,
  PAYMENT_METHODS,
  PAYMENT_REFERENCE_MAX_LENGTH,
  PAYMENT_REFERENCE_MIN_LENGTH,
  SERVICE_CHARGE_MAX_BPS,
  type BillSellerDto,
  type TaxBreakup,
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
import { branches } from './branches';
import { diningSessions } from './dining';
import { col, idColumn, inList } from './helpers';
import { orderItems } from './orders';
import { tenants, users } from './platform';

const n = (value: number) => sql.raw(String(value));

export const BILL_DOCUMENT_KINDS = ['tax_invoice', 'bill'] as const;

/**
 * The restaurant's billing settings (Task 4.2, D-186, D-187): whether it charges GST and at
 * what rate, and whether bills carry a service charge. One row per restaurant, written the
 * first time it saves them; until then `DEFAULT_BILLING_SETTINGS` apply.
 */
export const billingSettings = sqliteTable(
  'billing_settings',
  {
    tenantId: text('tenant_id')
      .primaryKey()
      .notNull()
      .references(() => tenants.id),
    gstEnabled: integer('gst_enabled', { mode: 'boolean' }).notNull(),
    gstRateBps: integer('gst_rate_bps', { mode: 'number' }).notNull(),
    serviceChargeEnabled: integer('service_charge_enabled', { mode: 'boolean' }).notNull(),
    serviceChargeBps: integer('service_charge_bps', { mode: 'number' }).notNull(),
    /** Where the UPI code on bills pays to (D-248); validated by the API, no CHECK. */
    upiId: text('upi_id'),
    /** Null: the restaurant's name. */
    upiPayeeName: text('upi_payee_name'),
    version: integer('version', { mode: 'number' }).notNull().default(1),
    updatedAt: integer('updated_at', { mode: 'number' }).notNull(),
    updatedByUserId: text('updated_by_user_id')
      .notNull()
      .references(() => users.id),
  },
  (t) => [
    check(
      'billing_settings_check',
      sql`${col(t.gstEnabled)} IN (0, 1) AND ${col(t.serviceChargeEnabled)} IN (0, 1)
        AND ${col(t.gstRateBps)} BETWEEN 0 AND ${n(GST_RATE_MAX_BPS)}
        AND ${col(t.gstRateBps)} % ${n(BILLING_RATE_STEP_BPS)} = 0
        AND ${col(t.serviceChargeBps)} BETWEEN 0 AND ${n(SERVICE_CHARGE_MAX_BPS)}
        AND ${col(t.serviceChargeBps)} % ${n(BILLING_RATE_STEP_BPS)} = 0
        AND (${col(t.gstEnabled)} = 0 OR ${col(t.gstRateBps)} > 0)
        AND (${col(t.serviceChargeEnabled)} = 0 OR ${col(t.serviceChargeBps)} > 0)
        AND ${col(t.version)} >= 1 AND ${col(t.updatedAt)} >= 0`,
    ),
  ],
);

/**
 * The last invoice number an outlet used in a financial year (Task 4.3, D-015). Issuing a
 * bill adds one to it in the same batch that stores the bill, so numbers have no gaps and
 * are never used twice.
 */
export const invoiceSeries = sqliteTable(
  'invoice_series',
  {
    branchId: text('branch_id').notNull(),
    tenantId: text('tenant_id')
      .notNull()
      .references(() => tenants.id),
    /** `2026-27`. */
    financialYear: text('financial_year').notNull(),
    lastNumber: integer('last_number', { mode: 'number' }).notNull(),
  },
  (t) => [
    primaryKey({ name: 'invoice_series_pk', columns: [t.branchId, t.financialYear] }),
    foreignKey({
      name: 'invoice_series_branch_fk',
      columns: [t.branchId, t.tenantId],
      foreignColumns: [branches.id, branches.tenantId],
    }),
    check(
      'invoice_series_check',
      sql`${col(t.lastNumber)} >= 1
        AND ${col(t.financialYear)} GLOB '[0-9][0-9][0-9][0-9]-[0-9][0-9]'`,
    ),
  ],
);

/**
 * An issued bill (Tasks 4.2 and 4.3): its invoice number, the amounts as charged and a
 * copy of who issued it, frozen when it is issued. Payments (Task 4.4) raise `paid_minor`;
 * credit notes and refunds (Task 4.7) raise `credited_minor` and `refunded_minor`.
 */
export const bills = sqliteTable(
  'bills',
  {
    id: idColumn(),
    tenantId: text('tenant_id')
      .notNull()
      .references(() => tenants.id),
    branchId: text('branch_id').notNull(),
    tableId: text('table_id').notNull(),
    diningSessionId: text('dining_session_id').notNull(),
    /** Who the bill is for (D-247), copied when it is issued; erased with the customer. */
    customerName: text('customer_name'),
    customerPhone: text('customer_phone'),
    /** The table's code when the bill was issued. */
    tableCode: text('table_code').notNull(),
    status: text('status', { enum: BILL_STATUSES }).notNull(),
    documentKind: text('document_kind', { enum: BILL_DOCUMENT_KINDS }).notNull(),
    financialYear: text('financial_year').notNull(),
    invoiceSequence: integer('invoice_sequence', { mode: 'number' }).notNull(),
    invoiceNumber: text('invoice_number').notNull(),
    discountKind: text('discount_kind', { enum: DISCOUNT_KINDS }),
    /** The percentage given, for a percentage discount. */
    discountBps: integer('discount_bps', { mode: 'number' }),
    discountReason: text('discount_reason'),
    discountByUserId: text('discount_by_user_id').references(() => users.id),
    serviceChargeBps: integer('service_charge_bps', { mode: 'number' }).notNull(),
    serviceChargeRemoved: integer('service_charge_removed', { mode: 'boolean' }).notNull(),
    subtotalMinor: integer('subtotal_minor', { mode: 'number' }).notNull(),
    discountMinor: integer('discount_minor', { mode: 'number' }).notNull(),
    serviceChargeMinor: integer('service_charge_minor', { mode: 'number' }).notNull(),
    taxableMinor: integer('taxable_minor', { mode: 'number' }).notNull(),
    cgstMinor: integer('cgst_minor', { mode: 'number' }).notNull(),
    sgstMinor: integer('sgst_minor', { mode: 'number' }).notNull(),
    taxMinor: integer('tax_minor', { mode: 'number' }).notNull(),
    roundOffMinor: integer('round_off_minor', { mode: 'number' }).notNull(),
    totalMinor: integer('total_minor', { mode: 'number' }).notNull(),
    paidMinor: integer('paid_minor', { mode: 'number' }).notNull().default(0),
    /** Credit notes issued against it, and payments refunded (Task 4.7, D-198). */
    creditedMinor: integer('credited_minor', { mode: 'number' }).notNull().default(0),
    refundedMinor: integer('refunded_minor', { mode: 'number' }).notNull().default(0),
    taxBreakup: text('tax_breakup', { mode: 'json' }).$type<TaxBreakup[]>().notNull(),
    seller: text('seller', { mode: 'json' }).$type<BillSellerDto>().notNull(),
    issuedAt: integer('issued_at', { mode: 'number' }).notNull(),
    issuedByUserId: text('issued_by_user_id')
      .notNull()
      .references(() => users.id),
    version: integer('version', { mode: 'number' }).notNull().default(1),
    updatedAt: integer('updated_at', { mode: 'number' }).notNull(),
  },
  (t) => [
    uniqueIndex('bills_id_tenant_unique').on(t.id, t.tenantId),
    // Lets a payment name its bill's outlet, checked by the database (Task 4.4).
    uniqueIndex('bills_id_branch_tenant_unique').on(t.id, t.branchId, t.tenantId),
    uniqueIndex('bills_series_unique').on(t.branchId, t.financialYear, t.invoiceSequence),
    // Two outlets whose codes give the same prefix can never print the same number.
    uniqueIndex('bills_number_unique').on(t.tenantId, t.financialYear, t.invoiceNumber),
    index('bills_dining_idx').on(t.tenantId, t.diningSessionId, t.issuedAt),
    index('bills_branch_issued_idx').on(t.tenantId, t.branchId, t.issuedAt),
    foreignKey({
      name: 'bills_dining_fk',
      columns: [t.diningSessionId, t.tableId, t.branchId, t.tenantId],
      foreignColumns: [
        diningSessions.id,
        diningSessions.tableId,
        diningSessions.branchId,
        diningSessions.tenantId,
      ],
    }),
    check('bills_status_check', inList(t.status, BILL_STATUSES)),
    check('bills_document_kind_check', inList(t.documentKind, BILL_DOCUMENT_KINDS)),
    check(
      'bills_invoice_check',
      sql`${col(t.invoiceSequence)} >= 1
        AND ${col(t.financialYear)} GLOB '[0-9][0-9][0-9][0-9]-[0-9][0-9]'
        AND length(${col(t.invoiceNumber)}) BETWEEN 3 AND ${n(INVOICE_NUMBER_MAX_LENGTH)}
        AND ${col(t.invoiceNumber)} GLOB '*/' || ${col(t.invoiceSequence)}
        AND length(${col(t.tableCode)}) >= 1`,
    ),
    check(
      'bills_discount_check',
      sql`(${col(t.discountKind)} IS NULL) = (${col(t.discountReason)} IS NULL)
        AND (${col(t.discountKind)} IS NULL) = (${col(t.discountByUserId)} IS NULL)
        AND (${col(t.discountKind)} IS NULL OR ${inList(t.discountKind, DISCOUNT_KINDS)})
        AND (${col(t.discountKind)} = 'percent') = (${col(t.discountBps)} IS NOT NULL)
        AND (${col(t.discountBps)} IS NULL OR ${col(t.discountBps)} BETWEEN 1 AND 10000)
        AND (${col(t.discountReason)} IS NULL
          OR length(${col(t.discountReason)}) BETWEEN 3 AND ${n(DISCOUNT_REASON_MAX_LENGTH)})
        AND (${col(t.discountKind)} IS NOT NULL OR ${col(t.discountMinor)} = 0)`,
    ),
    check(
      'bills_amounts_check',
      sql`${col(t.subtotalMinor)} >= 0
        AND ${col(t.discountMinor)} BETWEEN 0 AND ${col(t.subtotalMinor)}
        AND ${col(t.serviceChargeBps)} BETWEEN 0 AND ${n(SERVICE_CHARGE_MAX_BPS)}
        AND ${col(t.serviceChargeRemoved)} IN (0, 1)
        AND ${col(t.serviceChargeMinor)} >= 0
        AND (${col(t.serviceChargeRemoved)} = 0 OR ${col(t.serviceChargeMinor)} = 0)
        AND ${col(t.taxableMinor)}
          = ${col(t.subtotalMinor)} - ${col(t.discountMinor)} + ${col(t.serviceChargeMinor)}
        AND ${col(t.cgstMinor)} >= 0 AND ${col(t.sgstMinor)} >= 0
        AND ${col(t.taxMinor)} = ${col(t.cgstMinor)} + ${col(t.sgstMinor)}
        AND ${col(t.roundOffMinor)} BETWEEN -49 AND 50
        AND ${col(t.totalMinor)} = ${col(t.taxableMinor)} + ${col(t.taxMinor)} + ${col(t.roundOffMinor)}
        AND ${col(t.totalMinor)} % 100 = 0
        AND (${col(t.documentKind)} = 'bill' OR ${col(t.taxMinor)} > 0)`,
    ),
    // What was paid, credited and refunded (Task 4.7, D-198): money kept never passes what
    // the credit notes leave of the total; the status follows from the amounts.
    check(
      'bills_settlement_check',
      sql`${col(t.paidMinor)} BETWEEN 0 AND ${col(t.totalMinor)}
        AND ${col(t.creditedMinor)} BETWEEN 0 AND ${col(t.totalMinor)}
        AND ${col(t.creditedMinor)} % 100 = 0
        AND ${col(t.refundedMinor)} BETWEEN 0 AND ${col(t.paidMinor)}
        AND ${col(t.refundedMinor)} % 100 = 0
        AND ${col(t.paidMinor)} - ${col(t.refundedMinor)}
          <= ${col(t.totalMinor)} - ${col(t.creditedMinor)}
        AND (${col(t.status)} = 'cancelled')
          = (${col(t.creditedMinor)} > 0 AND ${col(t.creditedMinor)} = ${col(t.totalMinor)})
        AND (${col(t.status)} = 'paid') = (${col(t.status)} <> 'cancelled'
          AND ${col(t.paidMinor)} - ${col(t.refundedMinor)}
            = ${col(t.totalMinor)} - ${col(t.creditedMinor)})`,
    ),
    check(
      'bills_json_check',
      sql`json_valid(${col(t.taxBreakup)}) AND json_type(${col(t.taxBreakup)}) = 'array'
        AND json_valid(${col(t.seller)}) AND json_type(${col(t.seller)}) = 'object'`,
    ),
    check(
      'bills_time_check',
      sql`${col(t.issuedAt)} >= 0 AND ${col(t.updatedAt)} >= ${col(t.issuedAt)}
        AND ${col(t.version)} >= 1`,
    ),
  ],
);

/**
 * The order lines a bill charges for, as they were billed. A line can be on one bill only
 * (`order_item_id` is unique), so nothing is ever billed twice.
 */
export const billLines = sqliteTable(
  'bill_lines',
  {
    id: idColumn(),
    tenantId: text('tenant_id')
      .notNull()
      .references(() => tenants.id),
    billId: text('bill_id').notNull(),
    orderItemId: text('order_item_id').notNull(),
    orderNumber: integer('order_number', { mode: 'number' }).notNull(),
    lineNumber: integer('line_number', { mode: 'number' }).notNull(),
    description: text('description').notNull(),
    quantity: integer('quantity', { mode: 'number' }).notNull(),
    unitPriceMinor: integer('unit_price_minor', { mode: 'number' }).notNull(),
    amountMinor: integer('amount_minor', { mode: 'number' }).notNull(),
    taxRateBps: integer('tax_rate_bps', { mode: 'number' }).notNull(),
  },
  (t) => [
    uniqueIndex('bill_lines_order_item_unique').on(t.orderItemId),
    uniqueIndex('bill_lines_line_unique').on(t.billId, t.lineNumber),
    foreignKey({
      name: 'bill_lines_bill_fk',
      columns: [t.billId, t.tenantId],
      foreignColumns: [bills.id, bills.tenantId],
    }),
    foreignKey({
      name: 'bill_lines_order_item_fk',
      columns: [t.orderItemId, t.tenantId],
      foreignColumns: [orderItems.id, orderItems.tenantId],
    }),
    check(
      'bill_lines_check',
      sql`${col(t.orderNumber)} >= 1 AND ${col(t.lineNumber)} >= 1 AND ${col(t.quantity)} >= 1
        AND ${col(t.unitPriceMinor)} >= 0
        AND ${col(t.amountMinor)} = ${col(t.unitPriceMinor)} * ${col(t.quantity)}
        AND ${col(t.taxRateBps)} BETWEEN 0 AND ${n(GST_RATE_MAX_BPS)}
        AND length(${col(t.description)}) >= 1`,
    ),
  ],
);

/**
 * A payment against an issued bill (Tasks 4.4 and 4.6, D-194): one part of what the guest
 * paid, by one method. A bill can have several; together they never pass its total, which
 * the same batch keeps in `bills.paid_minor`. Kept for good: a mistake is put right by a
 * refund (Task 4.7), not by changing or deleting the payment.
 */
export const payments = sqliteTable(
  'payments',
  {
    id: idColumn(),
    tenantId: text('tenant_id')
      .notNull()
      .references(() => tenants.id),
    branchId: text('branch_id').notNull(),
    billId: text('bill_id').notNull(),
    method: text('method', { enum: PAYMENT_METHODS }).notNull(),
    amountMinor: integer('amount_minor', { mode: 'number' }).notNull(),
    /** Cash: what the guest handed over and the change given back. */
    tenderedMinor: integer('tendered_minor', { mode: 'number' }),
    changeMinor: integer('change_minor', { mode: 'number' }),
    /** Card: approval code or last digits; UPI: the reference. Never a card number. */
    reference: text('reference'),
    payerLabel: text('payer_label'),
    receivedAt: integer('received_at', { mode: 'number' }).notNull(),
    receivedByUserId: text('received_by_user_id').references(() => users.id),
  },
  (t) => [
    uniqueIndex('payments_id_tenant_unique').on(t.id, t.tenantId),
    index('payments_bill_idx').on(t.tenantId, t.billId, t.receivedAt),
    index('payments_branch_received_idx').on(t.tenantId, t.branchId, t.receivedAt),
    // A gateway payment is recorded once, however often the phone and the webhook report it.
    uniqueIndex('payments_online_reference_unique')
      .on(t.tenantId, t.reference)
      .where(sql`${col(t.method)} = 'online'`),
    foreignKey({
      name: 'payments_bill_fk',
      columns: [t.billId, t.branchId, t.tenantId],
      foreignColumns: [bills.id, bills.branchId, bills.tenantId],
    }),
    check('payments_method_check', inList(t.method, PAYMENT_METHODS)),
    check(
      'payments_amount_check',
      sql`${col(t.amountMinor)} >= 100 AND ${col(t.amountMinor)} % 100 = 0
        AND (${col(t.method)} = 'cash') = (${col(t.tenderedMinor)} IS NOT NULL)
        AND (${col(t.tenderedMinor)} IS NULL) = (${col(t.changeMinor)} IS NULL)
        AND (${col(t.tenderedMinor)} IS NULL OR (${col(t.tenderedMinor)} % 100 = 0
          AND ${col(t.changeMinor)} = ${col(t.tenderedMinor)} - ${col(t.amountMinor)}
          AND ${col(t.changeMinor)} BETWEEN 0 AND ${n(CASH_CHANGE_LIMIT_MINOR - 1)}))`,
    ),
    // A reference is never a card number: its first 13 characters (spaces and hyphens
    // aside) are not all digits. D1 caps GLOB pattern length, hence substr and '*[^0-9]*'.
    check(
      'payments_text_check',
      sql`(${col(t.method)} = 'cash') = (${col(t.reference)} IS NULL)
        AND (${col(t.reference)} IS NULL OR (length(${col(t.reference)})
          BETWEEN ${n(PAYMENT_REFERENCE_MIN_LENGTH)} AND ${n(PAYMENT_REFERENCE_MAX_LENGTH)}
          AND NOT (length(replace(replace(${col(t.reference)}, ' ', ''), '-', '')) >= 13
            AND substr(replace(replace(${col(t.reference)}, ' ', ''), '-', ''), 1, 13)
              NOT GLOB '*[^0-9]*')))
        AND (${col(t.payerLabel)} IS NULL
          OR length(${col(t.payerLabel)}) BETWEEN 1 AND ${n(PAYER_LABEL_MAX_LENGTH)})`,
    ),
    check('payments_time_check', sql`${col(t.receivedAt)} >= 0`),
  ],
);

export type BillingSetting = typeof billingSettings.$inferSelect;
export type Bill = typeof bills.$inferSelect;
export type BillLine = typeof billLines.$inferSelect;
export type Payment = typeof payments.$inferSelect;
