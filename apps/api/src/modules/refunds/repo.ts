import { asc, eq, sql, type SQL } from 'drizzle-orm';
import {
  creditNotes,
  creditNoteSeries,
  gatewayOrders,
  payments,
  refunds,
  users,
} from '../../db/schema';
import type { TenantDb } from '../../db/tenant';

/** Credit notes and refunds (Task 4.7, D-198). Every query is scoped to the restaurant. */

const inIds = (ids: string[]) => sql`(SELECT value FROM json_each(${JSON.stringify(ids)}))`;

// ---------------------------------------------------------------- credit note series

export async function lastCreditNoteNumber(tdb: TenantDb, branchId: string, financialYear: string) {
  const row = await tdb.db
    .select({ last: creditNoteSeries.lastNumber })
    .from(creditNoteSeries)
    .where(
      tdb.scope(
        creditNoteSeries.tenantId,
        eq(creditNoteSeries.branchId, branchId),
        eq(creditNoteSeries.financialYear, financialYear),
      ),
    )
    .get();
  return row?.last ?? 0;
}

/** True while the outlet's credit note series for the year still ends at `last`. */
export function creditSeriesAtSql(
  tdb: TenantDb,
  branchId: string,
  financialYear: string,
  last: number,
): SQL {
  const row = sql`SELECT 1 FROM ${creditNoteSeries} WHERE ${creditNoteSeries.tenantId} = ${tdb.tenantId}
    AND ${creditNoteSeries.branchId} = ${branchId}
    AND ${creditNoteSeries.financialYear} = ${financialYear}`;
  return last === 0
    ? sql`NOT EXISTS (${row})`
    : sql`EXISTS (${row} AND ${creditNoteSeries.lastNumber} = ${last})`;
}

export function advanceCreditSeries(
  tdb: TenantDb,
  branchId: string,
  financialYear: string,
  next: number,
) {
  return tdb.db
    .insert(creditNoteSeries)
    .values(
      tdb.row<typeof creditNoteSeries.$inferInsert>({
        branchId,
        financialYear,
        lastNumber: next,
      }),
    )
    .onConflictDoUpdate({
      target: [creditNoteSeries.branchId, creditNoteSeries.financialYear],
      set: { lastNumber: next },
    });
}

// ---------------------------------------------------------------- writes

export type NewCreditNoteRow = Omit<typeof creditNotes.$inferInsert, 'tenantId'>;
export type NewRefundRow = Omit<typeof refunds.$inferInsert, 'tenantId'>;

export function insertCreditNote(tdb: TenantDb, row: NewCreditNoteRow) {
  return tdb.db.insert(creditNotes).values(tdb.row<typeof creditNotes.$inferInsert>(row));
}

export function insertRefund(tdb: TenantDb, row: NewRefundRow) {
  return tdb.db.insert(refunds).values(tdb.row<typeof refunds.$inferInsert>(row));
}

/** Moves a pending online refund on, once: only while it is still pending. */
export function finishRefund(
  tdb: TenantDb,
  refundId: string,
  set: {
    status: 'processed' | 'failed';
    reference: string | null;
    creditNoteId: string | null;
    failure: string | null;
    updatedAt: number;
  },
) {
  return tdb.db
    .update(refunds)
    .set(set)
    .where(tdb.scope(refunds.tenantId, eq(refunds.id, refundId), eq(refunds.status, 'pending')));
}

/** True while the refund is still pending. */
export function refundPendingSql(tdb: TenantDb, refundId: string): SQL {
  return sql`EXISTS (SELECT 1 FROM ${refunds} WHERE ${refunds.tenantId} = ${tdb.tenantId}
    AND ${refunds.id} = ${refundId} AND ${refunds.status} = 'pending')`;
}

/**
 * True while what is refunded or being refunded of the payment, plus `amountMinor`, does
 * not pass the payment: two people refunding the same payment cannot both take it past.
 */
export function paymentRefundableSql(tdb: TenantDb, paymentId: string, amountMinor: number): SQL {
  return sql`(SELECT ${payments.amountMinor} FROM ${payments}
      WHERE ${payments.tenantId} = ${tdb.tenantId} AND ${payments.id} = ${paymentId})
    - (SELECT coalesce(sum(${refunds.amountMinor}), 0) FROM ${refunds}
      WHERE ${refunds.tenantId} = ${tdb.tenantId} AND ${refunds.paymentId} = ${paymentId}
        AND ${refunds.status} <> 'failed')
    >= ${amountMinor}`;
}

// ---------------------------------------------------------------- reads

export function findPayment(tdb: TenantDb, paymentId: string) {
  return tdb.db
    .select()
    .from(payments)
    .where(tdb.scope(payments.tenantId, eq(payments.id, paymentId)))
    .get();
}

export function findRefund(tdb: TenantDb, refundId: string) {
  return tdb.db
    .select()
    .from(refunds)
    .where(tdb.scope(refunds.tenantId, eq(refunds.id, refundId)))
    .get();
}

export function findGatewayOrder(tdb: TenantDb, gatewayOrderId: string) {
  return tdb.db
    .select()
    .from(gatewayOrders)
    .where(tdb.scope(gatewayOrders.tenantId, eq(gatewayOrders.id, gatewayOrderId)))
    .get();
}

/** What is refunded or being refunded of a payment (failed attempts aside). */
export async function refundedOfPayment(tdb: TenantDb, paymentId: string) {
  const row = await tdb.db
    .select({ total: sql<number>`coalesce(sum(${refunds.amountMinor}), 0)` })
    .from(refunds)
    .where(
      tdb.scope(
        refunds.tenantId,
        eq(refunds.paymentId, paymentId),
        sql`${refunds.status} <> 'failed'`,
      ),
    )
    .get();
  return row?.total ?? 0;
}

export function creditNotesOfBills(tdb: TenantDb, billIds: string[]) {
  return tdb.db
    .select({
      note: creditNotes,
      issuedByName: sql<
        string | null
      >`(SELECT u.display_name FROM ${users} u WHERE u.id = ${creditNotes.issuedByUserId})`,
    })
    .from(creditNotes)
    .where(tdb.scope(creditNotes.tenantId, sql`${creditNotes.billId} IN ${inIds(billIds)}`))
    .orderBy(asc(creditNotes.issuedAt), asc(creditNotes.sequence))
    .all();
}

export function refundsOfBills(tdb: TenantDb, billIds: string[]) {
  return tdb.db
    .select({
      refund: refunds,
      createdByName: sql<
        string | null
      >`(SELECT u.display_name FROM ${users} u WHERE u.id = ${refunds.createdByUserId})`,
      creditNoteNumber: sql<
        string | null
      >`(SELECT cn.number FROM ${creditNotes} cn WHERE cn.id = ${refunds.creditNoteId})`,
    })
    .from(refunds)
    .where(tdb.scope(refunds.tenantId, sql`${refunds.billId} IN ${inIds(billIds)}`))
    .orderBy(asc(refunds.createdAt), asc(refunds.id))
    .all();
}

/** Online payments of the bills kept as `unapplied` (came after the bill was paid). */
export function unappliedOfBills(tdb: TenantDb, billIds: string[]) {
  return tdb.db
    .select()
    .from(gatewayOrders)
    .where(
      tdb.scope(
        gatewayOrders.tenantId,
        eq(gatewayOrders.status, 'unapplied'),
        sql`${gatewayOrders.billId} IN ${inIds(billIds)}`,
      ),
    )
    .orderBy(asc(gatewayOrders.updatedAt))
    .all();
}
