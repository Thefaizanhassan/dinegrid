import { sql, type SQL } from 'drizzle-orm';
import {
  bills,
  diningSessions,
  menuItems,
  orderItems,
  orders,
  payments,
  refunds,
} from '../../db/schema';
import type { AnySQLiteColumn } from 'drizzle-orm/sqlite-core';
import type { TenantDb } from '../../db/tenant';

/** The restaurant's dashboard figures. Every query is scoped to the restaurant. */

const IST_OFFSET_MS = 19_800_000;
const DAY_MS = 86_400_000;

/** Only the outlets a member covers; null for all. */
function inBranches(column: AnySQLiteColumn, branchIds: string[] | null): SQL {
  return branchIds === null
    ? sql`1 = 1`
    : sql`${column} IN (SELECT value FROM json_each(${JSON.stringify(branchIds)}))`;
}

/** Orders per India day since `since` (turned-down orders left out). */
export function ordersPerDay(tdb: TenantDb, branchIds: string[] | null, since: number) {
  const day = sql<number>`CAST((${orders.placedAt} + ${IST_OFFSET_MS}) / ${DAY_MS} AS INTEGER)`;
  return tdb.db
    .select({ day, count: sql<number>`count(*)` })
    .from(orders)
    .where(
      tdb.scope(
        orders.tenantId,
        sql`${orders.placedAt} >= ${since}`,
        sql`${orders.status} NOT IN ('rejected', 'cancelled')`,
        inBranches(orders.branchId, branchIds),
      ),
    )
    .groupBy(day)
    .all();
}

/** Orders since `since` by source, with their totals (D-215). */
export function ordersBySource(tdb: TenantDb, branchIds: string[] | null, since: number) {
  return tdb.db
    .select({
      source: orders.source,
      count: sql<number>`count(*)`,
      totalMinor: sql<number>`coalesce(sum(${orders.totalMinor}), 0)`,
    })
    .from(orders)
    .where(
      tdb.scope(
        orders.tenantId,
        sql`${orders.placedAt} >= ${since}`,
        sql`${orders.status} NOT IN ('rejected', 'cancelled')`,
        inBranches(orders.branchId, branchIds),
      ),
    )
    .groupBy(orders.source)
    .orderBy(sql`count(*) DESC`)
    .all();
}

/** Bills issued per India day since `since`: how many, and their total less credit notes. */
export function salesPerDay(tdb: TenantDb, branchIds: string[] | null, since: number) {
  const day = sql<number>`CAST((${bills.issuedAt} + ${IST_OFFSET_MS}) / ${DAY_MS} AS INTEGER)`;
  return tdb.db
    .select({
      day,
      count: sql<number>`count(*)`,
      salesMinor: sql<number>`sum(${bills.totalMinor} - ${bills.creditedMinor})`,
    })
    .from(bills)
    .where(
      tdb.scope(
        bills.tenantId,
        sql`${bills.issuedAt} >= ${since}`,
        inBranches(bills.branchId, branchIds),
      ),
    )
    .groupBy(day)
    .all();
}

/** Payments taken since `since`, less refunds of payments made since then. */
export async function collectedSince(tdb: TenantDb, branchIds: string[] | null, since: number) {
  const [taken, given] = await Promise.all([
    tdb.db
      .select({ total: sql<number>`coalesce(sum(${payments.amountMinor}), 0)` })
      .from(payments)
      .where(
        tdb.scope(
          payments.tenantId,
          sql`${payments.receivedAt} >= ${since}`,
          inBranches(payments.branchId, branchIds),
        ),
      )
      .get(),
    tdb.db
      .select({ total: sql<number>`coalesce(sum(${refunds.amountMinor}), 0)` })
      .from(refunds)
      .where(
        tdb.scope(
          refunds.tenantId,
          sql`${refunds.updatedAt} >= ${since}`,
          sql`${refunds.status} = 'processed'`,
          sql`${refunds.paymentId} IS NOT NULL`,
          inBranches(refunds.branchId, branchIds),
        ),
      )
      .get(),
  ]);
  return (taken?.total ?? 0) - (given?.total ?? 0);
}

/** Tables with guests seated now. */
export async function openTables(tdb: TenantDb, branchIds: string[] | null) {
  const row = await tdb.db
    .select({ count: sql<number>`count(*)` })
    .from(diningSessions)
    .where(
      tdb.scope(
        diningSessions.tenantId,
        sql`${diningSessions.status} = 'open'`,
        inBranches(diningSessions.branchId, branchIds),
      ),
    )
    .get();
  return row?.count ?? 0;
}

/** The most ordered dishes since `since`, by quantity (turned-down orders left out). */
export function topDishes(tdb: TenantDb, since: number, limit: number) {
  const quantity = sql<number>`sum(${orderItems.quantity})`;
  return tdb.db
    .select({
      name: orderItems.itemName,
      quantity,
      salesMinor: sql<number>`sum(${orderItems.totalMinor})`,
    })
    .from(orderItems)
    .innerJoin(
      orders,
      sql`${orders.id} = ${orderItems.orderId} AND ${orders.tenantId} = ${orderItems.tenantId}`,
    )
    .where(
      tdb.scope(
        orderItems.tenantId,
        sql`${orders.placedAt} >= ${since}`,
        sql`${orders.status} <> 'rejected'`,
      ),
    )
    .groupBy(orderItems.itemName)
    .orderBy(sql`${quantity} DESC`, orderItems.itemName)
    .limit(limit)
    .all();
}

/** Every order and bill the restaurant ever had. */
export async function allTime(tdb: TenantDb) {
  const [o, b] = await Promise.all([
    tdb.db
      .select({
        orders: sql<number>`count(*)`,
        first: sql<number | null>`min(${orders.placedAt})`,
        last: sql<number | null>`max(${orders.placedAt})`,
      })
      .from(orders)
      .where(tdb.scope(orders.tenantId, sql`${orders.status} <> 'rejected'`))
      .get(),
    tdb.db
      .select({
        salesMinor: sql<number>`coalesce(sum(${bills.totalMinor} - ${bills.creditedMinor}), 0)`,
      })
      .from(bills)
      .where(tdb.scope(bills.tenantId))
      .get(),
  ]);
  return {
    orders: o?.orders ?? 0,
    salesMinor: b?.salesMinor ?? 0,
    firstOrderAt: o?.first ?? null,
    lastOrderAt: o?.last ?? null,
  };
}

/** Dishes on the menu, archived ones left out. */
export async function dishCount(tdb: TenantDb) {
  const row = await tdb.db
    .select({ count: sql<number>`count(*)` })
    .from(menuItems)
    .where(tdb.scope(menuItems.tenantId, sql`${menuItems.status} <> 'archived'`))
    .get();
  return row?.count ?? 0;
}
