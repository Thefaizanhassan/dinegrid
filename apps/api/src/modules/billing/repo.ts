import { and, asc, desc, eq, gte, isNotNull, lt, sql, type AnyColumn, type SQL } from 'drizzle-orm';
import type { TenantDb } from '../../db/tenant';
import {
  billingSettings,
  billLines,
  bills,
  diningSessions,
  diningTables,
  floors,
  gatewayOrders,
  guestSessions,
  invoiceSeries,
  orderItemAddons,
  orderItems,
  orders,
  payments,
  users,
} from '../../db/schema';

// ---------------------------------------------------------------- settings

export function findSettings(tdb: TenantDb) {
  return tdb.db
    .select({ settings: billingSettings, updatedByName: users.displayName })
    .from(billingSettings)
    .innerJoin(users, eq(users.id, billingSettings.updatedByUserId))
    .where(tdb.scope(billingSettings.tenantId))
    .get();
}

/** True when the settings are still at the version read (none saved yet: `null`). */
export function settingsAtVersionSql(tdb: TenantDb, version: number | null): SQL {
  const at = sql`SELECT 1 FROM ${billingSettings} WHERE ${billingSettings.tenantId} = ${tdb.tenantId}`;
  return version === null
    ? sql`NOT EXISTS (${at})`
    : sql`EXISTS (${at} AND ${billingSettings.version} = ${version})`;
}

export function saveSettings(
  tdb: TenantDb,
  row: {
    gstEnabled: boolean;
    gstRateBps: number;
    serviceChargeEnabled: boolean;
    serviceChargeBps: number;
    upiId: string | null;
    upiPayeeName: string | null;
    updatedAt: number;
    updatedByUserId: string;
  },
) {
  return tdb.db
    .insert(billingSettings)
    .values(tdb.row<typeof billingSettings.$inferInsert>({ ...row, version: 1 }))
    .onConflictDoUpdate({
      target: billingSettings.tenantId,
      set: { ...row, version: sql`${billingSettings.version} + 1` },
    });
}

// ---------------------------------------------------------------- what is still to bill

/** Confirmed order lines of a sitting that are on no bill yet, in order. */
export function unbilledLines(tdb: TenantDb, diningSessionId: string) {
  return tdb.db
    .select({ line: orderItems, orderNumber: orders.number })
    .from(orderItems)
    .innerJoin(
      orders,
      and(eq(orders.id, orderItems.orderId), eq(orders.tenantId, orderItems.tenantId)),
    )
    .where(
      tdb.scope(
        orderItems.tenantId,
        eq(orders.diningSessionId, diningSessionId),
        eq(orders.status, 'confirmed'),
        sql`NOT EXISTS (SELECT 1 FROM ${billLines} WHERE ${billLines.orderItemId} = ${orderItems.id})`,
      ),
    )
    .orderBy(asc(orders.number), asc(orderItems.lineNumber))
    .all();
}

/** Add-on names of the given order lines (ids in one JSON value, any number of them). */
export function addonNamesOf(tdb: TenantDb, orderItemIds: string[]) {
  const ids = sql`(SELECT value FROM json_each(${JSON.stringify(orderItemIds)}))`;
  return tdb.db
    .select({ orderItemId: orderItemAddons.orderItemId, name: orderItemAddons.optionName })
    .from(orderItemAddons)
    .where(tdb.scope(orderItemAddons.tenantId, sql`${orderItemAddons.orderItemId} IN ${ids}`))
    .orderBy(asc(orderItemAddons.orderItemId), asc(orderItemAddons.sortOrder))
    .all();
}

/** Numbers of the sitting's orders still waiting for staff. */
export async function waitingOrderNumbers(tdb: TenantDb, diningSessionId: string) {
  const rows = await tdb.db
    .select({ number: orders.number })
    .from(orders)
    .where(
      tdb.scope(
        orders.tenantId,
        eq(orders.diningSessionId, diningSessionId),
        eq(orders.status, 'placed'),
      ),
    )
    .orderBy(asc(orders.number))
    .all();
  return rows.map((r) => r.number);
}

/**
 * True when, as the batch runs, no order of the sitting waits for staff and exactly
 * `count` confirmed lines are unbilled: what the bill being issued was priced from.
 */
export function unbilledAsReadSql(tdb: TenantDb, diningSessionId: string, count: number): SQL {
  return sql`NOT EXISTS (SELECT 1 FROM ${orders} WHERE ${orders.tenantId} = ${tdb.tenantId}
      AND ${orders.diningSessionId} = ${diningSessionId} AND ${orders.status} = 'placed')
    AND (SELECT count(*) FROM ${orderItems} INNER JOIN ${orders}
      ON ${orders.id} = ${orderItems.orderId} AND ${orders.tenantId} = ${orderItems.tenantId}
      WHERE ${orderItems.tenantId} = ${tdb.tenantId}
        AND ${orders.diningSessionId} = ${diningSessionId} AND ${orders.status} = 'confirmed'
        AND NOT EXISTS (SELECT 1 FROM ${billLines} WHERE ${billLines.orderItemId} = ${orderItems.id})
    ) = ${count}`;
}

// ---------------------------------------------------------------- invoice series

export async function lastInvoiceNumber(tdb: TenantDb, branchId: string, financialYear: string) {
  const row = await tdb.db
    .select({ last: invoiceSeries.lastNumber })
    .from(invoiceSeries)
    .where(
      tdb.scope(
        invoiceSeries.tenantId,
        eq(invoiceSeries.branchId, branchId),
        eq(invoiceSeries.financialYear, financialYear),
      ),
    )
    .get();
  return row?.last ?? 0;
}

/** True while the outlet's series for the year still ends at `last` (0: not started). */
export function seriesAtSql(
  tdb: TenantDb,
  branchId: string,
  financialYear: string,
  last: number,
): SQL {
  const row = sql`SELECT 1 FROM ${invoiceSeries} WHERE ${invoiceSeries.tenantId} = ${tdb.tenantId}
    AND ${invoiceSeries.branchId} = ${branchId} AND ${invoiceSeries.financialYear} = ${financialYear}`;
  return last === 0
    ? sql`NOT EXISTS (${row})`
    : sql`EXISTS (${row} AND ${invoiceSeries.lastNumber} = ${last})`;
}

export function advanceSeries(
  tdb: TenantDb,
  branchId: string,
  financialYear: string,
  next: number,
) {
  return tdb.db
    .insert(invoiceSeries)
    .values(
      tdb.row<typeof invoiceSeries.$inferInsert>({ branchId, financialYear, lastNumber: next }),
    )
    .onConflictDoUpdate({
      target: [invoiceSeries.branchId, invoiceSeries.financialYear],
      set: { lastNumber: next },
    });
}

// ---------------------------------------------------------------- bills

export type NewBillRow = Omit<typeof bills.$inferInsert, 'tenantId'>;
export type NewBillLineRow = Omit<typeof billLines.$inferInsert, 'tenantId'>;

export function insertBill(tdb: TenantDb, row: NewBillRow) {
  return tdb.db.insert(bills).values(tdb.row<typeof bills.$inferInsert>(row));
}

export function insertBillLines(tdb: TenantDb, rows: NewBillLineRow[]) {
  return tdb.db
    .insert(billLines)
    .values(rows.map((r) => tdb.row<typeof billLines.$inferInsert>(r)));
}

function selectBills(tdb: TenantDb) {
  return tdb.db
    .select({
      bill: bills,
      issuedByName: sql<
        string | null
      >`(SELECT u.display_name FROM ${users} u WHERE u.id = ${bills.issuedByUserId})`,
      discountByName: sql<
        string | null
      >`(SELECT u.display_name FROM ${users} u WHERE u.id = ${bills.discountByUserId})`,
    })
    .from(bills);
}

export type BillRow = NonNullable<Awaited<ReturnType<typeof findBill>>>;

export function findBill(tdb: TenantDb, id: string) {
  return selectBills(tdb)
    .where(tdb.scope(bills.tenantId, eq(bills.id, id)))
    .get();
}

export function sessionBills(tdb: TenantDb, diningSessionId: string) {
  return selectBills(tdb)
    .where(tdb.scope(bills.tenantId, eq(bills.diningSessionId, diningSessionId)))
    .orderBy(asc(bills.issuedAt), asc(bills.invoiceSequence))
    .all();
}

/** An outlet's bills issued since `since`, newest first. */
export function branchBillsSince(tdb: TenantDb, branchId: string, since: number) {
  return selectBills(tdb)
    .where(tdb.scope(bills.tenantId, eq(bills.branchId, branchId), gte(bills.issuedAt, since)))
    .orderBy(desc(bills.issuedAt), desc(bills.invoiceSequence))
    .all();
}

/** Earlier bills of an outlet, newest first (D-247). */
export function billHistory(
  tdb: TenantDb,
  branchId: string,
  filter: {
    from: number | null;
    until: number | null;
    search: string | null;
    /** The search as a whole mobile number, when it is one. */
    phone: string | null;
  },
  page: { limit: number; offset: number },
) {
  const has = (column: AnyColumn) => sql`instr(lower(${column}), lower(${filter.search})) > 0`;
  return tdb.db
    .select()
    .from(bills)
    .where(
      tdb.scope(
        bills.tenantId,
        eq(bills.branchId, branchId),
        ...(filter.from === null ? [] : [gte(bills.issuedAt, filter.from)]),
        ...(filter.until === null ? [] : [lt(bills.issuedAt, filter.until)]),
        ...(filter.phone !== null
          ? [eq(bills.customerPhone, filter.phone)]
          : filter.search !== null
            ? [
                sql`(${has(bills.invoiceNumber)} OR ${has(bills.customerName)}
                  OR lower(${bills.tableCode}) = lower(${filter.search}))`,
              ]
            : []),
      ),
    )
    .orderBy(desc(bills.issuedAt), desc(bills.invoiceSequence))
    .limit(page.limit)
    .offset(page.offset)
    .all();
}

/** The name given at the table by the guest whose phone sent the sitting's first order. */
export async function firstGuestName(tdb: TenantDb, diningSessionId: string) {
  const row = await tdb.db
    .select({ name: guestSessions.displayName })
    .from(orders)
    .innerJoin(
      guestSessions,
      and(eq(guestSessions.id, orders.guestSessionId), eq(guestSessions.tenantId, orders.tenantId)),
    )
    .where(
      tdb.scope(
        orders.tenantId,
        eq(orders.diningSessionId, diningSessionId),
        eq(orders.status, 'confirmed'),
        isNotNull(guestSessions.displayName),
      ),
    )
    .orderBy(asc(orders.number))
    .limit(1)
    .get();
  return row?.name ?? null;
}

/** Lines of the given bills (ids in one JSON value). */
export function linesOfBills(tdb: TenantDb, billIds: string[]) {
  const ids = sql`(SELECT value FROM json_each(${JSON.stringify(billIds)}))`;
  return tdb.db
    .select()
    .from(billLines)
    .where(tdb.scope(billLines.tenantId, sql`${billLines.billId} IN ${ids}`))
    .orderBy(asc(billLines.billId), asc(billLines.lineNumber))
    .all();
}

// ---------------------------------------------------------------- payments

export type NewPaymentRow = Omit<typeof payments.$inferInsert, 'tenantId'>;

export function insertPayment(tdb: TenantDb, row: NewPaymentRow) {
  return tdb.db.insert(payments).values(tdb.row<typeof payments.$inferInsert>(row));
}

/** What a bill was read with: its settlement amounts, which every money change guards. */
export type BillAmounts = {
  id: string;
  paidMinor: number;
  creditedMinor: number;
  refundedMinor: number;
};

/** True while something is due on the bill and its amounts are exactly as read. */
export function billPaidAtSql(tdb: TenantDb, bill: BillAmounts): SQL {
  return sql`EXISTS (SELECT 1 FROM ${bills} WHERE ${bills.tenantId} = ${tdb.tenantId}
    AND ${bills.id} = ${bill.id} AND ${bills.status} = 'issued'
    AND ${bills.paidMinor} = ${bill.paidMinor} AND ${bills.creditedMinor} = ${bill.creditedMinor}
    AND ${bills.refundedMinor} = ${bill.refundedMinor})`;
}

/**
 * The bill's status after a change, from its amounts (Task 4.7, D-198): `cancelled` once
 * credit notes cover it all, `paid` when the money kept covers what they leave.
 */
function settledStatusSql(paid: number, credited: number, refunded: number): SQL {
  return sql`CASE WHEN ${credited} > 0 AND ${credited} = ${bills.totalMinor} THEN 'cancelled'
    WHEN ${paid} - ${refunded} = ${bills.totalMinor} - ${credited} THEN 'paid'
    ELSE 'issued' END`;
}

/** Adds a payment to what the bill has been paid; paid in full makes it `paid`. */
export function applyPayment(tdb: TenantDb, bill: BillAmounts, amountMinor: number, now: number) {
  const paid = bill.paidMinor + amountMinor;
  return tdb.db
    .update(bills)
    .set({
      paidMinor: paid,
      status: settledStatusSql(paid, bill.creditedMinor, bill.refundedMinor),
      version: sql`${bills.version} + 1`,
      updatedAt: now,
    })
    .where(
      tdb.scope(
        bills.tenantId,
        eq(bills.id, bill.id),
        eq(bills.paidMinor, bill.paidMinor),
        eq(bills.creditedMinor, bill.creditedMinor),
        eq(bills.refundedMinor, bill.refundedMinor),
      ),
    );
}

/** Adds a credit note and a refund (either may be 0) to the bill, as read. */
export function applyCredit(
  tdb: TenantDb,
  bill: BillAmounts,
  creditMinor: number,
  refundMinor: number,
  now: number,
) {
  const credited = bill.creditedMinor + creditMinor;
  const refunded = bill.refundedMinor + refundMinor;
  return tdb.db
    .update(bills)
    .set({
      creditedMinor: credited,
      refundedMinor: refunded,
      status: settledStatusSql(bill.paidMinor, credited, refunded),
      version: sql`${bills.version} + 1`,
      updatedAt: now,
    })
    .where(
      tdb.scope(
        bills.tenantId,
        eq(bills.id, bill.id),
        eq(bills.paidMinor, bill.paidMinor),
        eq(bills.creditedMinor, bill.creditedMinor),
        eq(bills.refundedMinor, bill.refundedMinor),
      ),
    );
}

/** True while the bill's amounts are exactly as read, whatever its status. */
export function billAmountsAtSql(tdb: TenantDb, bill: BillAmounts): SQL {
  return sql`EXISTS (SELECT 1 FROM ${bills} WHERE ${bills.tenantId} = ${tdb.tenantId}
    AND ${bills.id} = ${bill.id}
    AND ${bills.paidMinor} = ${bill.paidMinor} AND ${bills.creditedMinor} = ${bill.creditedMinor}
    AND ${bills.refundedMinor} = ${bill.refundedMinor})`;
}

/** Payments of the given bills (ids in one JSON value), oldest first. */
export function paymentsOfBills(tdb: TenantDb, billIds: string[]) {
  const ids = sql`(SELECT value FROM json_each(${JSON.stringify(billIds)}))`;
  return tdb.db
    .select({
      payment: payments,
      receivedByName: sql<
        string | null
      >`(SELECT u.display_name FROM ${users} u WHERE u.id = ${payments.receivedByUserId})`,
    })
    .from(payments)
    .where(tdb.scope(payments.tenantId, sql`${payments.billId} IN ${ids}`))
    .orderBy(asc(payments.receivedAt), asc(payments.id))
    .all();
}

/** For each of the bills with an online payment started and not completed: its latest hold. */
export function onlineHolds(tdb: TenantDb, billIds: string[]) {
  const ids = sql`(SELECT value FROM json_each(${JSON.stringify(billIds)}))`;
  return tdb.db
    .select({
      billId: gatewayOrders.billId,
      holdUntil: sql<number>`max(${gatewayOrders.holdUntil})`,
    })
    .from(gatewayOrders)
    .where(
      tdb.scope(
        gatewayOrders.tenantId,
        eq(gatewayOrders.status, 'created'),
        sql`${gatewayOrders.billId} IN ${ids}`,
      ),
    )
    .groupBy(gatewayOrders.billId)
    .all();
}

/** True while no online payment of the bill started and not completed still holds it. */
export function noOnlineHoldSql(tdb: TenantDb, billId: string, now: number): SQL {
  return sql`NOT EXISTS (SELECT 1 FROM ${gatewayOrders} WHERE ${gatewayOrders.tenantId} = ${tdb.tenantId}
    AND ${gatewayOrders.billId} = ${billId} AND ${gatewayOrders.status} = 'created'
    AND ${gatewayOrders.holdUntil} > ${now})`;
}

/** What an outlet has taken since `since`, by method. */
export function paymentsTakenSince(tdb: TenantDb, branchId: string, since: number) {
  return tdb.db
    .select({ method: payments.method, amountMinor: sql<number>`sum(${payments.amountMinor})` })
    .from(payments)
    .where(
      tdb.scope(
        payments.tenantId,
        eq(payments.branchId, branchId),
        gte(payments.receivedAt, since),
      ),
    )
    .groupBy(payments.method)
    .all();
}

// ---------------------------------------------------------------- an outlet's billing screen

/**
 * The outlet's sittings that billing is about: every open one, and closed ones with a bill
 * not paid in full. With what is still to bill, orders waiting, and what is due.
 */
export function billingSessions(tdb: TenantDb, branchId: string) {
  const unbilled = sql<number>`(SELECT coalesce(sum(oi.subtotal_minor), 0)
    FROM ${orderItems} oi INNER JOIN ${orders} o ON o.id = oi.order_id AND o.tenant_id = oi.tenant_id
    WHERE o.tenant_id = ${diningSessions.tenantId} AND o.dining_session_id = ${diningSessions.id}
      AND o.status = 'confirmed'
      AND NOT EXISTS (SELECT 1 FROM ${billLines} bl WHERE bl.order_item_id = oi.id))`;
  const waiting = sql<number>`(SELECT count(*) FROM ${orders} o
    WHERE o.tenant_id = ${diningSessions.tenantId} AND o.dining_session_id = ${diningSessions.id}
      AND o.status = 'placed')`;
  const due = sql<number>`(SELECT coalesce(sum(b.total_minor - b.credited_minor - b.paid_minor + b.refunded_minor), 0) FROM ${bills} b
    WHERE b.tenant_id = ${diningSessions.tenantId} AND b.dining_session_id = ${diningSessions.id})`;
  return tdb.db
    .select({
      id: diningSessions.id,
      status: diningSessions.status,
      openedAt: diningSessions.openedAt,
      tableId: diningTables.id,
      tableCode: diningTables.code,
      unbilledMinor: unbilled,
      waitingOrders: waiting,
      dueMinor: due,
    })
    .from(diningSessions)
    .innerJoin(
      diningTables,
      and(
        eq(diningTables.id, diningSessions.tableId),
        eq(diningTables.tenantId, diningSessions.tenantId),
      ),
    )
    .innerJoin(
      floors,
      and(eq(floors.id, diningTables.floorId), eq(floors.tenantId, diningTables.tenantId)),
    )
    .where(
      tdb.scope(
        diningSessions.tenantId,
        eq(diningSessions.branchId, branchId),
        sql`(${diningSessions.status} = 'open' OR EXISTS (SELECT 1 FROM ${bills} b
          WHERE b.tenant_id = ${diningSessions.tenantId}
            AND b.dining_session_id = ${diningSessions.id} AND b.status = 'issued'))`,
      ),
    )
    .orderBy(floors.sortOrder, floors.name, diningTables.sortOrder, diningTables.code)
    .all();
}
