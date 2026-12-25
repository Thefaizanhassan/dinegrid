import { OTP_MAX_ATTEMPTS } from '@dinegrid/shared';
import { and, desc, eq, gt, isNull, lt, sql, type SQL } from 'drizzle-orm';
import {
  billCustomers,
  bills,
  branches,
  customers,
  diningSessions,
  diningTables,
  guestSessions,
  orderItems,
  orders,
  otpChallenges,
} from '../../db/schema';
import type { TenantDb } from '../../db/tenant';

/** Ends the guest's codes still in use (asking for a new code makes the old ones useless). */
export function expireOpenChallenges(tdb: TenantDb, guestSessionId: string, now: number) {
  return tdb.db
    .update(otpChallenges)
    .set({ expiresAt: now })
    .where(
      tdb.scope(
        otpChallenges.tenantId,
        eq(otpChallenges.guestSessionId, guestSessionId),
        isNull(otpChallenges.consumedAt),
        gt(otpChallenges.expiresAt, now),
      ),
    );
}

export function insertChallenge(
  tdb: TenantDb,
  c: {
    id: string;
    guestSessionId: string;
    phone: string;
    codeHash: string;
    provider: string;
    now: number;
    expiresAt: number;
  },
) {
  return tdb.db.insert(otpChallenges).values(
    tdb.row<typeof otpChallenges.$inferInsert>({
      id: c.id,
      purpose: 'guest_phone' as const,
      guestSessionId: c.guestSessionId,
      phone: c.phone,
      codeHash: c.codeHash,
      attempts: 0,
      provider: c.provider,
      createdAt: c.now,
      expiresAt: c.expiresAt,
      consumedAt: null,
    }),
  );
}

/** Makes one code unusable at once (its sending failed). */
export function expireChallenge(tdb: TenantDb, id: string, now: number) {
  return tdb.db
    .update(otpChallenges)
    .set({ expiresAt: sql`max(${otpChallenges.createdAt}, ${now})` })
    .where(tdb.scope(otpChallenges.tenantId, eq(otpChallenges.id, id)));
}

/**
 * Counts one try at the guest's code and returns it, only while the code can still be used
 * (not used, not expired, tries left). One conditional UPDATE, so tries cannot be raced past
 * the limit; null otherwise.
 */
export function useAttempt(tdb: TenantDb, id: string, guestSessionId: string, now: number) {
  return tdb.db
    .update(otpChallenges)
    .set({ attempts: sql`${otpChallenges.attempts} + 1` })
    .where(
      tdb.scope(
        otpChallenges.tenantId,
        eq(otpChallenges.id, id),
        eq(otpChallenges.guestSessionId, guestSessionId),
        isNull(otpChallenges.consumedAt),
        gt(otpChallenges.expiresAt, now),
        lt(otpChallenges.attempts, OTP_MAX_ATTEMPTS),
      ),
    )
    .returning()
    .get();
}

export function findChallenge(tdb: TenantDb, id: string, guestSessionId: string) {
  return tdb.db
    .select()
    .from(otpChallenges)
    .where(
      tdb.scope(
        otpChallenges.tenantId,
        eq(otpChallenges.id, id),
        eq(otpChallenges.guestSessionId, guestSessionId),
      ),
    )
    .get();
}

/** True while the code has not been used (guards the batch that uses it). */
export function unusedSql(tdb: TenantDb, id: string): SQL {
  return sql`EXISTS (SELECT 1 FROM ${otpChallenges} WHERE ${tdb.scope(
    otpChallenges.tenantId,
    eq(otpChallenges.id, id),
    isNull(otpChallenges.consumedAt),
  )})`;
}

export function consumeChallenge(tdb: TenantDb, id: string, now: number) {
  return tdb.db
    .update(otpChallenges)
    .set({ consumedAt: now })
    .where(
      tdb.scope(otpChallenges.tenantId, eq(otpChallenges.id, id), isNull(otpChallenges.consumedAt)),
    );
}

/** The restaurant's customer for this number, created on first verification. */
export function upsertCustomer(tdb: TenantDb, id: string, phone: string, now: number) {
  return tdb.db
    .insert(customers)
    .values(
      tdb.row<typeof customers.$inferInsert>({ id, phone, createdAt: now, lastVerifiedAt: now }),
    )
    .onConflictDoUpdate({
      target: [customers.tenantId, customers.phone],
      set: { lastVerifiedAt: now, verified: true },
    });
}

/** Links a guest still at the table to the customer with this number (null: unlinks). */
export function linkGuest(tdb: TenantDb, guestId: string, phone: string | null) {
  return tdb.db
    .update(guestSessions)
    .set({
      customerId:
        phone === null
          ? null
          : sql`(SELECT c.id FROM ${customers} c WHERE c.tenant_id = ${tdb.tenantId} AND c.phone = ${phone})`,
    })
    .where(
      tdb.scope(
        guestSessions.tenantId,
        eq(guestSessions.id, guestId),
        isNull(guestSessions.endedAt),
      ),
    );
}

/** When the guest last asked for a code, if ever. */
export function lastChallengeAt(tdb: TenantDb, guestSessionId: string) {
  return tdb.db
    .select({ at: sql<number | null>`max(${otpChallenges.createdAt})` })
    .from(otpChallenges)
    .where(tdb.scope(otpChallenges.tenantId, eq(otpChallenges.guestSessionId, guestSessionId)))
    .get();
}

/**
 * On verification, the two names meet (D-211): a customer without a name takes the guest's,
 * and a guest without a name takes the customer's ("Welcome back, Asha").
 */
export function shareName(tdb: TenantDb, guestId: string, phone: string) {
  const customerSql = sql`${customers.tenantId} = ${tdb.tenantId} AND ${customers.phone} = ${phone}`;
  return [
    tdb.db
      .update(customers)
      .set({
        name: sql`(SELECT g.display_name FROM ${guestSessions} g WHERE g.tenant_id = ${tdb.tenantId} AND g.id = ${guestId})`,
      })
      .where(
        sql`${customerSql} AND ${customers.name} IS NULL AND EXISTS (SELECT 1 FROM ${guestSessions} g WHERE g.tenant_id = ${tdb.tenantId} AND g.id = ${guestId} AND g.display_name IS NOT NULL)`,
      ),
    tdb.db
      .update(guestSessions)
      .set({
        displayName: sql`(SELECT ${customers.name} FROM ${customers} WHERE ${customerSql})`,
      })
      .where(
        tdb.scope(
          guestSessions.tenantId,
          eq(guestSessions.id, guestId),
          isNull(guestSessions.endedAt),
          isNull(guestSessions.displayName),
        ),
      ),
  ];
}

/** A verified guest renamed themselves: their account keeps the new name. */
export function renameCustomer(tdb: TenantDb, customerId: string, name: string) {
  return tdb.db
    .update(customers)
    .set({ name })
    .where(tdb.scope(customers.tenantId, eq(customers.id, customerId)));
}

/** The customer's own settings (D-214, D-236). */
export function setPreferences(
  tdb: TenantDb,
  customerId: string,
  set: { prefersVeg?: boolean; marketingOptIn?: boolean; marketingAt?: number },
) {
  return tdb.db
    .update(customers)
    .set(set)
    .where(tdb.scope(customers.tenantId, eq(customers.id, customerId)));
}

export function findCustomer(tdb: TenantDb, customerId: string) {
  return tdb.db
    .select()
    .from(customers)
    .where(tdb.scope(customers.tenantId, eq(customers.id, customerId)))
    .get();
}

/** Sittings at which this customer verified their number, or was put on a bill (D-236). */
export function countVisits(tdb: TenantDb, customerId: string) {
  return tdb.db.get<{ n: number }>(sql`SELECT count(*) AS n FROM (
    SELECT g.dining_session_id FROM ${guestSessions} g
      WHERE g.tenant_id = ${tdb.tenantId} AND g.customer_id = ${customerId}
    UNION SELECT b.dining_session_id FROM ${billCustomers} bc
      INNER JOIN ${bills} b ON b.id = bc.bill_id AND b.tenant_id = bc.tenant_id
      WHERE bc.tenant_id = ${tdb.tenantId} AND bc.customer_id = ${customerId})`);
}

/** Customers who verified their number at this sitting, in the order they sat down. */
export function customersAtTable(tdb: TenantDb, diningSessionId: string) {
  return tdb.db
    .select({
      id: customers.id,
      name: customers.name,
      phone: customers.phone,
      points: customers.points,
    })
    .from(customers)
    .leftJoin(
      guestSessions,
      and(
        eq(guestSessions.customerId, customers.id),
        eq(guestSessions.tenantId, customers.tenantId),
        eq(guestSessions.diningSessionId, diningSessionId),
      ),
    )
    .where(
      tdb.scope(
        customers.tenantId,
        // Someone verified the number at the table, or staff typed it with an order (D-247).
        sql`(${guestSessions.id} IS NOT NULL OR ${customers.phone} = (
          SELECT ds.customer_phone FROM ${diningSessions} ds
          WHERE ds.id = ${diningSessionId} AND ds.tenant_id = ${tdb.tenantId}))`,
      ),
    )
    .groupBy(customers.id)
    .orderBy(sql`coalesce(min(${guestSessions.guestNumber}), 0)`)
    .all();
}

/**
 * The customer's orders, newest first, from every place at a table linked to their number:
 * orders placed before verifying at that place count too (they are the same guest).
 */
export function customerOrders(tdb: TenantDb, customerId: string, limit: number) {
  return tdb.db
    .select({
      id: orders.id,
      number: orders.number,
      placedAt: orders.placedAt,
      status: orders.status,
      totalMinor: orders.totalMinor,
      diningSessionId: orders.diningSessionId,
      branchName: branches.name,
      tableCode: diningTables.code,
      itemCount: sql<number>`(SELECT coalesce(sum(l.quantity), 0) FROM ${orderItems} l WHERE l.tenant_id = ${orders.tenantId} AND l.order_id = ${orders.id})`,
    })
    .from(orders)
    .innerJoin(
      guestSessions,
      and(eq(guestSessions.id, orders.guestSessionId), eq(guestSessions.tenantId, orders.tenantId)),
    )
    .innerJoin(
      branches,
      and(eq(branches.id, orders.branchId), eq(branches.tenantId, orders.tenantId)),
    )
    .innerJoin(
      diningTables,
      and(eq(diningTables.id, orders.tableId), eq(diningTables.tenantId, orders.tenantId)),
    )
    .where(tdb.scope(orders.tenantId, eq(guestSessions.customerId, customerId)))
    .orderBy(desc(orders.placedAt), desc(orders.id))
    .limit(limit);
}
