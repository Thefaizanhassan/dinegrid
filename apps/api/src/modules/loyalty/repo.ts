import type { CouponStatus, LoyaltyEntryKind } from '@dinegrid/shared';
import { and, asc, desc, eq, sql, type SQL } from 'drizzle-orm';
import {
  billCustomers,
  bills,
  couponRedemptions,
  coupons,
  customers,
  loyaltyEntries,
  loyaltySettings,
  users,
} from '../../db/schema';
import { qualified } from '../../db/schema/helpers';
import type { TenantDb } from '../../db/tenant';
import { newId } from '../../lib/id';

// ---------------------------------------------------------------- settings

export function findSettings(tdb: TenantDb) {
  return tdb.db.select().from(loyaltySettings).where(tdb.scope(loyaltySettings.tenantId)).get();
}

/** True when the settings are still at the version read (none saved yet: `null`). */
export function settingsAtVersionSql(tdb: TenantDb, version: number | null): SQL {
  const at = sql`SELECT 1 FROM ${loyaltySettings} WHERE ${loyaltySettings.tenantId} = ${tdb.tenantId}`;
  return version === null
    ? sql`NOT EXISTS (${at})`
    : sql`EXISTS (${at} AND ${loyaltySettings.version} = ${version})`;
}

export function saveSettings(
  tdb: TenantDb,
  row: Omit<typeof loyaltySettings.$inferInsert, 'tenantId' | 'version'>,
) {
  return tdb.db
    .insert(loyaltySettings)
    .values(tdb.row<typeof loyaltySettings.$inferInsert>({ ...row, version: 1 }))
    .onConflictDoUpdate({
      target: loyaltySettings.tenantId,
      set: { ...row, version: sql`${loyaltySettings.version} + 1` },
    });
}

// ---------------------------------------------------------------- the points ledger

/** What a customer has paid on bills with their name, less refunds, over the restaurant. */
export async function spentBy(tdb: TenantDb, customerId: string) {
  const row = await tdb.db
    .select({
      spent: sql<number>`coalesce(sum(${bills.paidMinor} - ${bills.refundedMinor}), 0)`,
    })
    .from(billCustomers)
    .innerJoin(
      bills,
      and(eq(bills.id, billCustomers.billId), eq(bills.tenantId, billCustomers.tenantId)),
    )
    .where(tdb.scope(billCustomers.tenantId, eq(billCustomers.customerId, customerId)))
    .get();
  return Number(row?.spent ?? 0);
}

export function insertBillCustomer(
  tdb: TenantDb,
  row: Omit<typeof billCustomers.$inferInsert, 'tenantId'>,
) {
  return tdb.db.insert(billCustomers).values(tdb.row<typeof billCustomers.$inferInsert>(row));
}

/** True while the customer has at least this many points: nothing is spent twice. */
export function hasPointsSql(tdb: TenantDb, customerId: string, points: number): SQL {
  return sql`EXISTS (SELECT 1 FROM ${customers} WHERE ${customers.tenantId} = ${tdb.tenantId}
    AND ${customers.id} = ${customerId} AND ${customers.points} >= ${points})`;
}

/** Sets the balance to that of the entry just written, when it was written. */
function followEntry(tdb: TenantDb, entryId: string) {
  return tdb.db
    .update(customers)
    .set({
      points: sql`(SELECT e.balance_after FROM ${loyaltyEntries} e WHERE e.id = ${entryId})`,
    })
    .where(
      tdb.scope(
        customers.tenantId,
        sql`${customers.id} = (SELECT e.customer_id FROM ${loyaltyEntries} e WHERE e.id = ${entryId} AND e.tenant_id = ${tdb.tenantId})`,
      ),
    );
}

/** Adds an entry for a known change (points used on a bill, a correction) and the balance. */
export function addPoints(
  tdb: TenantDb,
  e: {
    id: string;
    customerId: string;
    kind: LoyaltyEntryKind;
    points: number;
    billId: string | null;
    reason: string | null;
    userId: string;
  },
  now: number,
) {
  return [
    tdb.db.insert(loyaltyEntries).select(
      sql`SELECT ${e.id}, ${tdb.tenantId}, c.id, ${e.kind}, ${e.points}, c.points + ${e.points},
        ${e.billId}, ${e.reason}, ${now}, ${e.userId}
        FROM ${customers} c WHERE c.tenant_id = ${tdb.tenantId} AND c.id = ${e.customerId}`,
    ),
    followEntry(tdb, e.id),
  ];
}

/**
 * Brings a bill's points in line with its amounts (D-237); put last in every batch that
 * changes what a bill was paid, credited or refunded. Paid in full, a bill earns on what
 * the customer keeps paying for; a later refund takes the difference back; a cancelled bill
 * earns nothing, returns the points used on it and releases its coupon. It compares with
 * what the ledger already holds, so running it again changes nothing.
 */
export function settleBill(tdb: TenantDb, billId: string, userId: string | null, now: number) {
  const earnId = newId();
  const returnId = newId();
  const target = sql`(CASE WHEN b.status = 'paid'
    THEN (b.total_minor - b.credited_minor) * bc.points_per_100 * bc.earn_percent / 1000000
    ELSE 0 END)`;
  const had = sql`(SELECT coalesce(sum(e.points), 0) FROM ${loyaltyEntries} e
    WHERE e.bill_id = b.id AND e.kind IN ('earn', 'reversal'))`;
  const from = sql`FROM ${billCustomers} bc
    INNER JOIN ${bills} b ON b.id = bc.bill_id AND b.tenant_id = bc.tenant_id
    INNER JOIN ${customers} c ON c.id = bc.customer_id AND c.tenant_id = bc.tenant_id
    WHERE bc.tenant_id = ${tdb.tenantId} AND bc.bill_id = ${billId}`;
  return [
    tdb.db.insert(loyaltyEntries).select(
      sql`SELECT ${earnId}, bc.tenant_id, c.id,
        CASE WHEN ${target} > ${had} THEN 'earn' ELSE 'reversal' END, ${target} - ${had},
        c.points + ${target} - ${had}, b.id, NULL, ${now}, ${userId}
        ${from} AND ${target} <> ${had}`,
    ),
    followEntry(tdb, earnId),
    tdb.db.insert(loyaltyEntries).select(
      sql`SELECT ${returnId}, bc.tenant_id, c.id, 'returned', -r.points, c.points - r.points,
        b.id, NULL, ${now}, ${userId}
        FROM ${loyaltyEntries} r
        INNER JOIN ${billCustomers} bc ON bc.bill_id = r.bill_id AND bc.tenant_id = r.tenant_id
        INNER JOIN ${bills} b ON b.id = r.bill_id AND b.tenant_id = r.tenant_id
        INNER JOIN ${customers} c ON c.id = r.customer_id AND c.tenant_id = r.tenant_id
        WHERE r.tenant_id = ${tdb.tenantId} AND r.bill_id = ${billId} AND r.kind = 'redeem'
          AND b.status = 'cancelled'
          AND NOT EXISTS (SELECT 1 FROM ${loyaltyEntries} d WHERE d.bill_id = b.id AND d.kind = 'returned')`,
    ),
    followEntry(tdb, returnId),
    tdb.db
      .update(couponRedemptions)
      .set({ releasedAt: now })
      .where(
        tdb.scope(
          couponRedemptions.tenantId,
          eq(couponRedemptions.billId, billId),
          sql`${couponRedemptions.releasedAt} IS NULL AND EXISTS (SELECT 1 FROM ${bills} b
            WHERE b.id = ${billId} AND b.tenant_id = ${tdb.tenantId} AND b.status = 'cancelled')`,
        ),
      ),
  ];
}

export function findEntry(tdb: TenantDb, id: string) {
  return tdb.db
    .select()
    .from(loyaltyEntries)
    .where(tdb.scope(loyaltyEntries.tenantId, eq(loyaltyEntries.id, id)))
    .get();
}

/** A customer's ledger, newest first. Ids are time-ordered except corrections', so rowid decides ties. */
export function ledger(tdb: TenantDb, customerId: string, limit: number) {
  return tdb.db
    .select({
      e: loyaltyEntries,
      invoiceNumber: bills.invoiceNumber,
      byName: users.displayName,
    })
    .from(loyaltyEntries)
    .leftJoin(
      bills,
      and(eq(bills.id, loyaltyEntries.billId), eq(bills.tenantId, loyaltyEntries.tenantId)),
    )
    .leftJoin(users, eq(users.id, loyaltyEntries.createdByUserId))
    .where(tdb.scope(loyaltyEntries.tenantId, eq(loyaltyEntries.customerId, customerId)))
    .orderBy(desc(loyaltyEntries.createdAt), sql`${loyaltyEntries}.rowid DESC`)
    .limit(limit)
    .all();
}

// ---------------------------------------------------------------- what is on bills

/** Customer, coupon and points of the given bills (ids in one JSON value). */
export function offersOfBills(tdb: TenantDb, billIds: string[]) {
  const ids = sql`(SELECT value FROM json_each(${JSON.stringify(billIds)}))`;
  const sum = (kinds: SQL) =>
    sql<number>`(SELECT coalesce(sum(e.points), 0) FROM ${loyaltyEntries} e WHERE e.bill_id = ${bills.id} AND e.kind IN (${kinds}))`;
  return tdb.db
    .select({
      billId: bills.id,
      customerId: customers.id,
      name: customers.name,
      phone: customers.phone,
      couponCode: coupons.code,
      used: sum(sql`'redeem', 'returned'`),
      earned: sum(sql`'earn', 'reversal'`),
    })
    .from(bills)
    .leftJoin(
      billCustomers,
      and(eq(billCustomers.billId, bills.id), eq(billCustomers.tenantId, bills.tenantId)),
    )
    .leftJoin(
      customers,
      and(eq(customers.id, billCustomers.customerId), eq(customers.tenantId, bills.tenantId)),
    )
    .leftJoin(
      couponRedemptions,
      and(eq(couponRedemptions.billId, bills.id), eq(couponRedemptions.tenantId, bills.tenantId)),
    )
    .leftJoin(
      coupons,
      and(eq(coupons.id, couponRedemptions.couponId), eq(coupons.tenantId, bills.tenantId)),
    )
    .where(
      tdb.scope(
        bills.tenantId,
        sql`${bills.id} IN ${ids}`,
        sql`(${billCustomers.billId} IS NOT NULL OR ${couponRedemptions.billId} IS NOT NULL)`,
      ),
    )
    .all();
}

// ---------------------------------------------------------------- coupons

export function listCoupons(tdb: TenantDb, status: CouponStatus) {
  const live = (what: SQL) =>
    sql<number>`(SELECT ${what} FROM ${couponRedemptions} r WHERE r.tenant_id = ${qualified(coupons.tenantId)} AND r.coupon_id = ${qualified(coupons.id)} AND r.released_at IS NULL)`;
  return tdb.db
    .select({
      c: coupons,
      uses: live(sql`count(*)`),
      discountMinor: live(sql`coalesce(sum(r.discount_minor), 0)`),
    })
    .from(coupons)
    .where(tdb.scope(coupons.tenantId, eq(coupons.status, status)))
    .orderBy(asc(coupons.code))
    .all();
}

export function findCoupon(tdb: TenantDb, id: string) {
  return tdb.db
    .select()
    .from(coupons)
    .where(tdb.scope(coupons.tenantId, eq(coupons.id, id)))
    .get();
}

export function findCouponByCode(tdb: TenantDb, code: string) {
  return tdb.db
    .select()
    .from(coupons)
    .where(tdb.scope(coupons.tenantId, eq(coupons.code, code)))
    .get();
}

export async function countActiveCoupons(tdb: TenantDb) {
  const row = await tdb.db
    .select({ n: sql<number>`count(*)` })
    .from(coupons)
    .where(tdb.scope(coupons.tenantId, eq(coupons.status, 'active')))
    .get();
  return row?.n ?? 0;
}

export function insertCoupon(
  tdb: TenantDb,
  row: Omit<typeof coupons.$inferInsert, 'tenantId' | 'version'>,
) {
  return tdb.db.insert(coupons).values(tdb.row<typeof coupons.$inferInsert>(row));
}

export function updateCoupon(
  tdb: TenantDb,
  id: string,
  set: Partial<Omit<typeof coupons.$inferInsert, 'id' | 'tenantId' | 'code' | 'version'>>,
) {
  return tdb.db
    .update(coupons)
    .set({ ...set, version: sql`${coupons.version} + 1` })
    .where(tdb.scope(coupons.tenantId, eq(coupons.id, id)));
}

export function couponAtSql(tdb: TenantDb, id: string, version: number): SQL {
  return sql`EXISTS (SELECT 1 FROM ${coupons} WHERE ${coupons.tenantId} = ${tdb.tenantId}
    AND ${coupons.id} = ${id} AND ${coupons.version} = ${version})`;
}

/** Bills the coupon is on now: all of them, and the customer's. */
export async function couponUses(tdb: TenantDb, couponId: string, customerId: string | null) {
  const row = await tdb.db
    .select({
      total: sql<number>`count(*)`,
      mine: sql<number>`coalesce(sum(${couponRedemptions.customerId} = ${customerId}), 0)`,
    })
    .from(couponRedemptions)
    .where(
      tdb.scope(
        couponRedemptions.tenantId,
        eq(couponRedemptions.couponId, couponId),
        sql`${couponRedemptions.releasedAt} IS NULL`,
      ),
    )
    .get();
  return { total: Number(row?.total ?? 0), mine: Number(row?.mine ?? 0) };
}

/** True while the coupon is as read and has a use left, as the batch runs. */
export function couponUsableSql(
  tdb: TenantDb,
  c: { id: string; version: number; totalLimit: number | null; perCustomerLimit: number | null },
  customerId: string | null,
): SQL {
  const uses = sql`SELECT count(*) FROM ${couponRedemptions} WHERE ${couponRedemptions.tenantId} = ${tdb.tenantId}
    AND ${couponRedemptions.couponId} = ${c.id} AND ${couponRedemptions.releasedAt} IS NULL`;
  return sql`${couponAtSql(tdb, c.id, c.version)}
    AND (${c.totalLimit} IS NULL OR (${uses}) < ${c.totalLimit})
    AND (${c.perCustomerLimit} IS NULL
      OR (${uses} AND ${couponRedemptions.customerId} = ${customerId}) < ${c.perCustomerLimit})`;
}

export function insertRedemption(
  tdb: TenantDb,
  row: Omit<typeof couponRedemptions.$inferInsert, 'tenantId'>,
) {
  return tdb.db
    .insert(couponRedemptions)
    .values(tdb.row<typeof couponRedemptions.$inferInsert>(row));
}
