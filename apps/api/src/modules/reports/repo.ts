import type { KitchenTimesDto, MembershipRole, OrderSource, PaymentMethod } from '@dinegrid/shared';
import { sql, type SQL } from 'drizzle-orm';
import {
  assistanceRequests,
  bills,
  branches,
  couponRedemptions,
  creditNotes,
  diningSessions,
  diningTables,
  kitchenItems,
  kitchenStations,
  loyaltyEntries,
  membershipBranches,
  memberships,
  menuCategories,
  menuItems,
  orderItems,
  orders,
  payments,
  refunds,
  stockMovements,
  tableAssignments,
  users,
} from '../../db/schema';
import type { TenantDb } from '../../db/tenant';

/**
 * The figures behind the reports (Phase 7, D-240). Every query is held to the restaurant
 * and to the outlets the service resolved for this member; nothing here takes an outlet
 * from the browser.
 */

export type Scope = { branchIds: readonly string[]; from: number; to: number };

/** India day number: whole days since 1970 in India time. */
const istDay = (column: SQL) => sql`((${column} + 19800000) / 86400000)`;

function held(tdb: TenantDb, alias: string, branchIds: readonly string[]): SQL {
  const t = sql.raw(alias);
  return sql`${t}.tenant_id = ${tdb.tenantId}
    AND ${t}.branch_id IN (SELECT value FROM json_each(${JSON.stringify(branchIds)}))`;
}

const during = (column: string, { from, to }: Scope) =>
  sql`${sql.raw(column)} >= ${from} AND ${sql.raw(column)} < ${to}`;

const NOT_LOST = sql`o.status NOT IN ('rejected', 'cancelled')`;
/** Orders of a food platform are paid there and never billed here. */
const PLATFORM = sql`o.source NOT IN ('dinegrid', 'staff')`;

/** A bill has one discount: a coupon's, points used, or one staff gave. */
const COUPON = sql`EXISTS (SELECT 1 FROM ${couponRedemptions} cr
  WHERE cr.tenant_id = b.tenant_id AND cr.bill_id = b.id)`;
const POINTS = sql`EXISTS (SELECT 1 FROM ${loyaltyEntries} le
  WHERE le.tenant_id = b.tenant_id AND le.bill_id = b.id AND le.kind = 'redeem')`;

// ---------------------------------------------------------------- sales

/** Bills by outlet and India day: totals less what was credited back later. */
export function billsByDay(tdb: TenantDb, s: Scope) {
  return tdb.db.all<{ branchId: string; day: number; bills: number; salesMinor: number }>(
    sql`SELECT b.branch_id AS branchId, ${istDay(sql`b.issued_at`)} AS day,
        sum(CASE WHEN b.credited_minor < b.total_minor OR b.total_minor = 0 THEN 1 ELSE 0 END) AS bills,
        sum(b.total_minor - b.credited_minor) AS salesMinor
      FROM ${bills} b WHERE ${held(tdb, 'b', s.branchIds)} AND ${during('b.issued_at', s)}
      GROUP BY 1, 2`,
  );
}

/** Confirmed platform orders by outlet and India day, at the platform's totals. */
export function platformByDay(tdb: TenantDb, s: Scope) {
  return tdb.db.all<{
    branchId: string;
    day: number;
    orders: number;
    salesMinor: number;
    netMinor: number;
  }>(sql`SELECT o.branch_id AS branchId, ${istDay(sql`o.decided_at`)} AS day,
        count(*) AS orders, sum(o.total_minor) AS salesMinor,
        sum(o.total_minor - o.tax_minor) AS netMinor
      FROM ${orders} o WHERE ${held(tdb, 'o', s.branchIds)} AND ${PLATFORM}
        AND o.status = 'confirmed' AND ${during('o.decided_at', s)}
      GROUP BY 1, 2`);
}

/** What makes up the bills, and their discounts by where they came from. */
export async function billTotals(tdb: TenantDb, s: Scope) {
  const rows = await tdb.db.all<{
    itemsMinor: number;
    discountMinor: number;
    serviceChargeMinor: number;
    taxMinor: number;
    roundOffMinor: number;
    creditedMinor: number;
    billedMinor: number;
    netMinor: number;
    discountedBills: number;
    couponMinor: number;
    pointsMinor: number;
  }>(sql`SELECT coalesce(sum(b.subtotal_minor), 0) AS itemsMinor,
      coalesce(sum(b.discount_minor), 0) AS discountMinor,
      coalesce(sum(b.service_charge_minor), 0) AS serviceChargeMinor,
      coalesce(sum(b.tax_minor), 0) AS taxMinor,
      coalesce(sum(b.round_off_minor), 0) AS roundOffMinor,
      coalesce(sum(b.credited_minor), 0) AS creditedMinor,
      coalesce(sum(b.total_minor - b.credited_minor), 0) AS billedMinor,
      -- Credit notes share the round-off between value and tax, so a bill credited in full is
      -- left out rather than leaving a few paise behind.
      coalesce(sum(CASE WHEN b.credited_minor >= b.total_minor THEN 0 ELSE b.taxable_minor
        - coalesce((SELECT sum(n.taxable_minor) FROM ${creditNotes} n
          WHERE n.tenant_id = b.tenant_id AND n.bill_id = b.id), 0) END), 0) AS netMinor,
      coalesce(sum(b.discount_minor > 0), 0) AS discountedBills,
      coalesce(sum(CASE WHEN ${COUPON} THEN b.discount_minor END), 0) AS couponMinor,
      coalesce(sum(CASE WHEN ${POINTS} THEN b.discount_minor END), 0) AS pointsMinor
    FROM ${bills} b WHERE ${held(tdb, 'b', s.branchIds)} AND ${during('b.issued_at', s)}`);
  return rows[0];
}

/** Money taken and given back in the period, whichever bill it was for. */
export function byPayment(tdb: TenantDb, s: Scope) {
  return tdb.db.all<{
    method: PaymentMethod;
    count: number;
    takenMinor: number;
    refundedMinor: number;
  }>(sql`SELECT method, sum(n) AS count, sum(taken) AS takenMinor, sum(back) AS refundedMinor FROM (
      SELECT p.method, 1 AS n, p.amount_minor AS taken, 0 AS back FROM ${payments} p
      WHERE ${held(tdb, 'p', s.branchIds)} AND ${during('p.received_at', s)}
      UNION ALL
      SELECT r.method, 0, 0, r.amount_minor FROM ${refunds} r
      WHERE ${held(tdb, 'r', s.branchIds)} AND ${during('r.updated_at', s)}
        AND r.status = 'processed' AND r.payment_id IS NOT NULL
    ) GROUP BY method ORDER BY takenMinor DESC, method`);
}

/** Dishes of confirmed orders by menu category, before tax and bill discounts. */
export function byCategory(tdb: TenantDb, s: Scope) {
  return tdb.db.all<{ name: string | null; quantity: number; salesMinor: number }>(
    sql`SELECT c.name, sum(oi.quantity) AS quantity,
        sum(CASE WHEN o.tax_inclusive THEN oi.subtotal_minor - oi.tax_minor
          ELSE oi.subtotal_minor END) AS salesMinor
      FROM ${orderItems} oi
      JOIN ${orders} o ON o.id = oi.order_id AND o.tenant_id = oi.tenant_id
      LEFT JOIN ${menuItems} mi ON mi.id = oi.menu_item_id AND mi.tenant_id = oi.tenant_id
      LEFT JOIN ${menuCategories} c ON c.id = mi.category_id AND c.tenant_id = mi.tenant_id
      WHERE ${held(tdb, 'o', s.branchIds)} AND o.status = 'confirmed'
        AND ${during('o.decided_at', s)}
      GROUP BY c.id ORDER BY salesMinor DESC, c.name`,
  );
}

export function bySource(tdb: TenantDb, s: Scope) {
  return tdb.db.all<{ source: OrderSource; orders: number; totalMinor: number }>(
    sql`SELECT o.source, count(*) AS orders, sum(o.total_minor) AS totalMinor FROM ${orders} o
      WHERE ${held(tdb, 'o', s.branchIds)} AND o.status = 'confirmed'
        AND ${during('o.decided_at', s)}
      GROUP BY 1 ORDER BY totalMinor DESC`,
  );
}

// ---------------------------------------------------------------- profit

/** Ingredient cost from the stock ledger, in thousandths of a paisa (cost per 1000 units). */
export async function stockCosts(tdb: TenantDb, s: Scope) {
  const kind = (kinds: SQL) =>
    sql`coalesce(sum(CASE WHEN m.kind IN ${kinds} THEN -m.quantity * m.cost_per_1000_minor END), 0)`;
  const rows = await tdb.db.all<{ sale: number; wastage: number; correction: number }>(
    sql`SELECT ${kind(sql`('sale', 'sale_reversal')`)} AS sale, ${kind(sql`('wastage')`)} AS wastage,
        ${kind(sql`('count', 'adjustment')`)} AS correction
      FROM ${stockMovements} m WHERE ${held(tdb, 'm', s.branchIds)} AND ${during('m.created_at', s)}`,
  );
  return rows[0] ?? { sale: 0, wastage: 0, correction: 0 };
}

// ---------------------------------------------------------------- operations

export function ordersByStatus(tdb: TenantDb, s: Scope) {
  return tdb.db.all<{ status: 'placed' | 'confirmed' | 'rejected' | 'cancelled'; count: number }>(
    sql`SELECT o.status, count(*) AS count FROM ${orders} o
      WHERE ${held(tdb, 'o', s.branchIds)} AND ${during('o.placed_at', s)} GROUP BY 1`,
  );
}

export function lostReasons(tdb: TenantDb, s: Scope) {
  return tdb.db.all<{ reason: string; count: number }>(
    sql`SELECT max(coalesce(o.reject_reason, o.cancel_reason)) AS reason, count(*) AS count
      FROM ${orders} o WHERE ${held(tdb, 'o', s.branchIds)} AND ${during('o.placed_at', s)}
        AND o.status IN ('rejected', 'cancelled')
      GROUP BY lower(trim(coalesce(o.reject_reason, o.cancel_reason)))
      ORDER BY count DESC, reason LIMIT 10`,
  );
}

export function byHour(tdb: TenantDb, s: Scope) {
  // 1 January 1970 was a Thursday (4).
  return tdb.db.all<{ weekday: number; hour: number; orders: number }>(
    sql`SELECT (${istDay(sql`o.placed_at`)} + 4) % 7 AS weekday,
        ((o.placed_at + 19800000) / 3600000) % 24 AS hour, count(*) AS orders
      FROM ${orders} o WHERE ${held(tdb, 'o', s.branchIds)} AND ${during('o.placed_at', s)}
        AND ${NOT_LOST}
      GROUP BY 1, 2`,
  );
}

/** A step longer than 4 hours is a tap somebody forgot, not a cooking time: left out. */
const step = (from: string, to: string) => {
  const ms = sql.raw(`(${to} - ${from})`);
  return sql`CAST(round(avg(CASE WHEN ${ms} BETWEEN 0 AND 14400000 THEN ${ms} END)) AS INTEGER)`;
};
const KITCHEN_TIMES = sql`count(k.ready_at) AS count,
  ${step('k.queued_at', 'k.started_at')} AS waitMs, ${step('k.started_at', 'k.ready_at')} AS cookMs,
  ${step('k.ready_at', 'k.served_at')} AS serveMs, ${step('k.queued_at', 'k.ready_at')} AS totalMs`;

/** Kitchen times of dishes sent to the kitchen in the period; whole, and by station. */
export async function kitchenTimes(tdb: TenantDb, s: Scope) {
  const from = sql`FROM ${kitchenItems} k
    JOIN ${orders} o ON o.id = k.order_id AND o.tenant_id = k.tenant_id AND o.status = 'confirmed'`;
  const where = sql`WHERE ${held(tdb, 'k', s.branchIds)} AND ${during('k.queued_at', s)}`;
  const [all, stations, slow] = await Promise.all([
    tdb.db.all<KitchenTimesDto>(sql`SELECT ${KITCHEN_TIMES} ${from} ${where}`),
    tdb.db.all<KitchenTimesDto & { name: string | null; branchName: string }>(
      sql`SELECT st.name, br.name AS branchName, ${KITCHEN_TIMES} ${from}
        JOIN ${branches} br ON br.id = k.branch_id AND br.tenant_id = k.tenant_id
        LEFT JOIN ${kitchenStations} st ON st.id = k.station_id AND st.tenant_id = k.tenant_id
        ${where} GROUP BY k.branch_id, k.station_id HAVING count(k.ready_at) > 0
        ORDER BY br.name, count DESC`,
    ),
    tdb.db.all<{ name: string; count: number; averageMs: number }>(
      sql`SELECT max(oi.item_name) AS name, count(*) AS count,
          CAST(round(avg(k.ready_at - k.queued_at)) AS INTEGER) AS averageMs ${from}
        JOIN ${orderItems} oi ON oi.id = k.order_item_id AND oi.tenant_id = k.tenant_id
        ${where} AND k.ready_at - k.queued_at BETWEEN 0 AND 14400000
        GROUP BY coalesce(oi.menu_item_id, oi.item_name) ORDER BY averageMs DESC LIMIT 10`,
    ),
  ]);
  return { all: all[0], stations, slow };
}

/**
 * Sittings that ordered something, by table. Their length counts when staff closed the
 * table; one that ran out by itself says nothing about when the guests left.
 */
export function sittingsByTable(tdb: TenantDb, s: Scope) {
  const length = sql`CASE WHEN d.close_reason = 'closed_by_staff' THEN d.closed_at - d.opened_at END`;
  return tdb.db.all<{
    id: string;
    code: string;
    branchName: string;
    sittings: number;
    timed: number;
    totalMs: number;
  }>(sql`SELECT t.id, t.code, br.name AS branchName, count(*) AS sittings,
      count(${length}) AS timed, coalesce(sum(${length}), 0) AS totalMs
    FROM ${diningSessions} d
    JOIN ${diningTables} t ON t.id = d.table_id AND t.tenant_id = d.tenant_id
    JOIN ${branches} br ON br.id = d.branch_id AND br.tenant_id = d.tenant_id
    WHERE ${held(tdb, 'd', s.branchIds)} AND ${during('d.opened_at', s)}
      AND EXISTS (SELECT 1 FROM ${orders} o WHERE o.tenant_id = d.tenant_id
        AND o.dining_session_id = d.id AND ${NOT_LOST})
    GROUP BY t.id ORDER BY sittings DESC, t.code`);
}

/** Tables in use now, per outlet, and since when the outlet exists. */
export function tablesByBranch(tdb: TenantDb, branchIds: readonly string[]) {
  return tdb.db.all<{ branchId: string; createdAt: number; tables: number }>(
    sql`SELECT b.id AS branchId, b.created_at AS createdAt,
        (SELECT count(*) FROM ${diningTables} t WHERE t.tenant_id = b.tenant_id
          AND t.branch_id = b.id AND t.status = 'active') AS tables
      FROM ${branches} b WHERE b.tenant_id = ${tdb.tenantId}
        AND b.id IN (SELECT value FROM json_each(${JSON.stringify(branchIds)}))`,
  );
}

// ---------------------------------------------------------------- staff

/** Every member, and whether they work in one of the outlets. */
export function staffList(tdb: TenantDb, branchIds: readonly string[]) {
  return tdb.db.all<{
    membershipId: string;
    userId: string;
    name: string;
    role: MembershipRole;
    active: number;
    here: number;
  }>(sql`SELECT m.id AS membershipId, m.user_id AS userId, u.display_name AS name, m.role,
      m.status = 'active' AS active,
      (m.all_branches OR EXISTS (SELECT 1 FROM ${membershipBranches} mb
        WHERE mb.tenant_id = m.tenant_id AND mb.membership_id = m.id
          AND mb.branch_id IN (SELECT value FROM json_each(${JSON.stringify(branchIds)})))) AS here
    FROM ${memberships} m JOIN ${users} u ON u.id = m.user_id
    WHERE m.tenant_id = ${tdb.tenantId} ORDER BY lower(u.display_name)`);
}

type PerUser = { who: string; count: number; amount: number };

/** What each person did, by user id; each figure is an action the app recorded them doing. */
export async function staffActions(tdb: TenantDb, s: Scope) {
  const all = <T = PerUser>(query: SQL) => tdb.db.all<T>(query);
  const [taken, confirmed, served, calls, billed, paid, discounts, tables] = await Promise.all([
    all(sql`SELECT o.taken_by_user_id AS who, count(*) AS count, sum(o.total_minor) AS amount
      FROM ${orders} o WHERE ${held(tdb, 'o', s.branchIds)} AND ${during('o.placed_at', s)}
        AND o.taken_by_user_id IS NOT NULL AND ${NOT_LOST} GROUP BY 1`),
    all(sql`SELECT o.decided_by_user_id AS who, count(*) AS count, 0 AS amount
      FROM ${orders} o WHERE ${held(tdb, 'o', s.branchIds)} AND ${during('o.placed_at', s)}
        AND o.decided_by_user_id IS NOT NULL AND o.taken_by_user_id IS NULL
        AND o.status = 'confirmed' GROUP BY 1`),
    all(sql`SELECT k.updated_by_user_id AS who, count(*) AS count,
        ${step('k.ready_at', 'k.served_at')} AS amount
      FROM ${kitchenItems} k WHERE ${held(tdb, 'k', s.branchIds)} AND ${during('k.queued_at', s)}
        AND k.status = 'served' AND k.updated_by_user_id IS NOT NULL GROUP BY 1`),
    all(sql`SELECT coalesce(a.acknowledged_by_user_id, a.closed_by_user_id) AS who, count(*) AS count,
        ${step('a.created_at', 'coalesce(a.acknowledged_at, a.closed_at)')} AS amount
      FROM ${assistanceRequests} a WHERE ${held(tdb, 'a', s.branchIds)}
        AND ${during('a.created_at', s)} AND a.status IN ('acknowledged', 'resolved')
        AND coalesce(a.acknowledged_by_user_id, a.closed_by_user_id) IS NOT NULL GROUP BY 1`),
    all(sql`SELECT b.issued_by_user_id AS who, count(*) AS count, sum(b.total_minor) AS amount
      FROM ${bills} b WHERE ${held(tdb, 'b', s.branchIds)} AND ${during('b.issued_at', s)}
        AND b.issued_by_user_id IS NOT NULL GROUP BY 1`),
    all(sql`SELECT p.received_by_user_id AS who, count(*) AS count, sum(p.amount_minor) AS amount
      FROM ${payments} p WHERE ${held(tdb, 'p', s.branchIds)} AND ${during('p.received_at', s)}
        AND p.received_by_user_id IS NOT NULL GROUP BY 1`),
    all(sql`SELECT b.discount_by_user_id AS who, count(*) AS count, sum(b.discount_minor) AS amount
      FROM ${bills} b WHERE ${held(tdb, 'b', s.branchIds)} AND ${during('b.issued_at', s)}
        AND b.discount_minor > 0 AND NOT ${COUPON} AND NOT ${POINTS} GROUP BY 1`),
    // Everyone who had the table while the guests were there; a handover counts for both.
    all(sql`SELECT ta.waiter_membership_id AS who, count(DISTINCT d.id) AS count, 0 AS amount
      FROM ${diningSessions} d
      JOIN ${tableAssignments} ta ON ta.tenant_id = d.tenant_id AND ta.table_id = d.table_id
        AND (d.closed_at IS NULL OR ta.assigned_at < d.closed_at)
        AND (ta.released_at IS NULL OR ta.released_at > d.opened_at)
      WHERE ${held(tdb, 'd', s.branchIds)} AND ${during('d.opened_at', s)}
        AND EXISTS (SELECT 1 FROM ${orders} o WHERE o.tenant_id = d.tenant_id
          AND o.dining_session_id = d.id AND ${NOT_LOST}) GROUP BY 1`),
  ]);
  return { taken, confirmed, served, calls, billed, paid, discounts, tables };
}
