import { SEGMENT_RULES, type CustomerSegment, type CustomerSort } from '@dinegrid/shared';
import { and, desc, eq, inArray, sql, type SQL } from 'drizzle-orm';
import {
  billCustomers,
  billLines,
  bills,
  branches,
  couponRedemptions,
  coupons,
  customers,
  diningSessions,
  guestFeedback,
  guestSessions,
  loyaltyEntries,
  orderItems,
  orders,
  otpChallenges,
} from '../../db/schema';
import type { TenantDb } from '../../db/tenant';

const DAY_MS = 86_400_000;

/** `column IN (the outlets)`, or everything for a member who covers every outlet. */
const within = (column: SQL, branchIds: string[] | null) =>
  branchIds === null
    ? sql`1`
    : sql`${column} IN (SELECT value FROM json_each(${JSON.stringify(branchIds)}))`;

export type CustomerFigures = {
  id: string;
  name: string | null;
  phone: string;
  verified: number;
  marketing_opt_in: number;
  points: number;
  visits: number;
  recent_visits: number;
  last_visit_at: number | null;
  spent: number;
  total: number;
};

/**
 * Customers with their figures over the given outlets (all: `null`). A visit is a sitting
 * where they verified their number or were put on a bill; spending is what they paid less
 * refunds. Limited to some outlets, only customers who came to one of them are listed.
 */
export function listCustomers(
  tdb: TenantDb,
  branchIds: string[] | null,
  f: {
    id?: string;
    search?: string | undefined;
    segment?: CustomerSegment | undefined;
    optedIn?: boolean;
    sort: CustomerSort;
    limit: number;
    offset: number;
  },
  now: number,
) {
  const inactiveBefore = now - SEGMENT_RULES.inactiveAfterDays * DAY_MS;
  const segments: Record<CustomerSegment, SQL> = {
    new: sql`visits = 1 AND last_visit_at >= ${inactiveBefore}`,
    regular: sql`visits >= ${SEGMENT_RULES.regularVisits}`,
    frequent: sql`recent_visits >= ${SEGMENT_RULES.frequentVisits}`,
    high_value: sql`spent >= ${SEGMENT_RULES.highValueMinor}`,
    inactive: sql`last_visit_at < ${inactiveBefore}`,
  };
  const order: Record<CustomerSort, SQL> = {
    recent: sql`coalesce(last_visit_at, created_at) DESC`,
    spent: sql`spent DESC`,
    visits: sql`visits DESC`,
  };
  const digits = (f.search ?? '').replace(/\D/g, '');
  // instr, not LIKE: what is typed is matched as it is, with no wildcards.
  const search =
    f.search === undefined
      ? sql`1`
      : sql`(instr(lower(coalesce(c.name, '')), ${f.search.toLowerCase()}) > 0
          OR (${digits.length >= 3 ? 1 : 0} AND instr(c.phone, ${digits}) > 0))`;
  return tdb.db.all<CustomerFigures>(sql`
    WITH sittings AS (
      SELECT g.customer_id, d.id, d.opened_at FROM ${guestSessions} g
        INNER JOIN ${diningSessions} d ON d.id = g.dining_session_id AND d.tenant_id = g.tenant_id
        WHERE g.tenant_id = ${tdb.tenantId} AND g.customer_id IS NOT NULL AND ${within(sql`d.branch_id`, branchIds)}
      UNION
      SELECT bc.customer_id, d.id, d.opened_at FROM ${billCustomers} bc
        INNER JOIN ${bills} b ON b.id = bc.bill_id AND b.tenant_id = bc.tenant_id
        INNER JOIN ${diningSessions} d ON d.id = b.dining_session_id AND d.tenant_id = b.tenant_id
        WHERE bc.tenant_id = ${tdb.tenantId} AND ${within(sql`d.branch_id`, branchIds)}
    ), seen AS (
      SELECT customer_id, count(*) AS visits, max(opened_at) AS last_visit_at,
        sum(opened_at >= ${now - SEGMENT_RULES.frequentDays * DAY_MS}) AS recent_visits
      FROM sittings GROUP BY customer_id
    ), paid AS (
      SELECT bc.customer_id, sum(b.paid_minor - b.refunded_minor) AS spent FROM ${billCustomers} bc
        INNER JOIN ${bills} b ON b.id = bc.bill_id AND b.tenant_id = bc.tenant_id
        WHERE bc.tenant_id = ${tdb.tenantId} AND ${within(sql`b.branch_id`, branchIds)}
        GROUP BY bc.customer_id
    ), figures AS (
      SELECT c.id, c.name, c.phone, c.verified, c.marketing_opt_in, c.points, c.created_at,
        coalesce(s.visits, 0) AS visits, coalesce(s.recent_visits, 0) AS recent_visits,
        s.last_visit_at, coalesce(p.spent, 0) AS spent
      FROM ${customers} c
        LEFT JOIN seen s ON s.customer_id = c.id
        LEFT JOIN paid p ON p.customer_id = c.id
      WHERE c.tenant_id = ${tdb.tenantId} AND ${search}
        AND ${f.id === undefined ? sql`1` : sql`c.id = ${f.id}`}
        AND ${f.optedIn ? sql`c.marketing_opt_in = 1` : sql`1`}
        AND ${branchIds === null ? sql`1` : sql`s.visits > 0`}
    )
    SELECT *, count(*) OVER () AS total FROM figures
    WHERE ${f.segment === undefined ? sql`1` : segments[f.segment]}
    ORDER BY ${order[f.sort]}, id
    LIMIT ${f.limit} OFFSET ${f.offset}`);
}

export function findByPhone(tdb: TenantDb, phone: string) {
  return tdb.db
    .select()
    .from(customers)
    .where(tdb.scope(customers.tenantId, eq(customers.phone, phone)))
    .get();
}

/** A customer staff add by phone: not verified until they verify the number themselves. */
export function insertCustomer(
  tdb: TenantDb,
  row: { id: string; phone: string; name: string | null },
  now: number,
) {
  return tdb.db.insert(customers).values(
    tdb.row<typeof customers.$inferInsert>({
      ...row,
      verified: false,
      createdAt: now,
      lastVerifiedAt: now,
    }),
  );
}

export function updateCustomer(
  tdb: TenantDb,
  id: string,
  set: { name: string | null; note: string | null; marketingOptIn: boolean; marketingAt?: number },
) {
  return tdb.db
    .update(customers)
    .set(set)
    .where(tdb.scope(customers.tenantId, eq(customers.id, id)));
}

/** The dishes they had most, from their own orders and the bills in their name. */
export function favourites(
  tdb: TenantDb,
  customerId: string,
  branchIds: string[] | null,
  limit: number,
) {
  return tdb.db.all<{ name: string; quantity: number }>(sql`
    SELECT i.item_name AS name, sum(i.quantity) AS quantity
    FROM ${orderItems} i INNER JOIN ${orders} o ON o.id = i.order_id AND o.tenant_id = i.tenant_id
    WHERE i.tenant_id = ${tdb.tenantId} AND o.status = 'confirmed' AND ${within(sql`o.branch_id`, branchIds)}
      AND (o.guest_session_id IN (SELECT g.id FROM ${guestSessions} g
          WHERE g.tenant_id = ${tdb.tenantId} AND g.customer_id = ${customerId})
        OR i.id IN (SELECT l.order_item_id FROM ${billLines} l
          INNER JOIN ${billCustomers} bc ON bc.bill_id = l.bill_id AND bc.tenant_id = l.tenant_id
          WHERE bc.tenant_id = ${tdb.tenantId} AND bc.customer_id = ${customerId}))
    GROUP BY i.item_name ORDER BY quantity DESC, name LIMIT ${limit}`);
}

export function billsOf(
  tdb: TenantDb,
  customerId: string,
  branchIds: string[] | null,
  limit: number,
) {
  return tdb.db
    .select({
      id: bills.id,
      diningSessionId: bills.diningSessionId,
      invoiceNumber: bills.invoiceNumber,
      branchName: branches.name,
      issuedAt: bills.issuedAt,
      totalMinor: bills.totalMinor,
      status: bills.status,
      couponCode: coupons.code,
    })
    .from(billCustomers)
    .innerJoin(
      bills,
      and(eq(bills.id, billCustomers.billId), eq(bills.tenantId, billCustomers.tenantId)),
    )
    .innerJoin(
      branches,
      and(eq(branches.id, bills.branchId), eq(branches.tenantId, bills.tenantId)),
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
        billCustomers.tenantId,
        eq(billCustomers.customerId, customerId),
        branchIds === null ? undefined : inArray(bills.branchId, branchIds),
      ),
    )
    .orderBy(desc(bills.issuedAt))
    .limit(limit)
    .all();
}

export function feedbackOf(
  tdb: TenantDb,
  customerId: string,
  branchIds: string[] | null,
  limit: number,
) {
  return tdb.db
    .select({
      id: guestFeedback.id,
      rating: guestFeedback.rating,
      kind: guestFeedback.kind,
      message: guestFeedback.message,
      createdAt: guestFeedback.createdAt,
      status: guestFeedback.status,
    })
    .from(guestFeedback)
    .innerJoin(
      guestSessions,
      and(
        eq(guestSessions.id, guestFeedback.guestSessionId),
        eq(guestSessions.tenantId, guestFeedback.tenantId),
      ),
    )
    .where(
      tdb.scope(
        guestFeedback.tenantId,
        eq(guestSessions.customerId, customerId),
        branchIds === null ? undefined : inArray(guestFeedback.branchId, branchIds),
      ),
    )
    .orderBy(desc(guestFeedback.createdAt))
    .limit(limit)
    .all();
}

/**
 * Removes a customer for good, at their request (D-236): the number, the name, the note,
 * the points and the codes sent to them go; bills, orders and feedback stay without them.
 */
/**
 * Keeps a customer staff typed with an order (D-247): a new number is added, unverified; a
 * known customer keeps their name, and gets this one only if they had none.
 */
export function rememberCustomer(
  tdb: TenantDb,
  row: { id: string; phone: string; name: string | null },
  now: number,
) {
  return insertCustomer(tdb, row, now).onConflictDoUpdate({
    target: [customers.tenantId, customers.phone],
    set: { name: sql`coalesce(${customers.name}, excluded.name)` },
  });
}

export function deleteCustomer(tdb: TenantDb, id: string, phone: string) {
  return [
    tdb.db
      .update(diningSessions)
      .set({ customerName: null, customerPhone: null })
      .where(tdb.scope(diningSessions.tenantId, eq(diningSessions.customerPhone, phone))),
    tdb.db
      .update(bills)
      .set({ customerName: null, customerPhone: null })
      .where(tdb.scope(bills.tenantId, eq(bills.customerPhone, phone))),
    tdb.db
      .delete(otpChallenges)
      .where(tdb.scope(otpChallenges.tenantId, eq(otpChallenges.phone, phone))),
    tdb.db
      .update(guestSessions)
      .set({ customerId: null, displayName: null })
      .where(tdb.scope(guestSessions.tenantId, eq(guestSessions.customerId, id))),
    tdb.db
      .update(couponRedemptions)
      .set({ customerId: null })
      .where(tdb.scope(couponRedemptions.tenantId, eq(couponRedemptions.customerId, id))),
    tdb.db
      .delete(loyaltyEntries)
      .where(tdb.scope(loyaltyEntries.tenantId, eq(loyaltyEntries.customerId, id))),
    tdb.db
      .delete(billCustomers)
      .where(tdb.scope(billCustomers.tenantId, eq(billCustomers.customerId, id))),
    tdb.db.delete(customers).where(tdb.scope(customers.tenantId, eq(customers.id, id))),
  ];
}
