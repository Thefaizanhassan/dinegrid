import { OTP_MAX_ATTEMPTS } from '@dinegrid/shared';
import { eq, gt, isNull, lt, sql, type SQL } from 'drizzle-orm';
import { customers, guestSessions, otpChallenges } from '../../db/schema';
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
      set: { lastVerifiedAt: now },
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

export function findCustomerByPhone(tdb: TenantDb, phone: string) {
  return tdb.db
    .select()
    .from(customers)
    .where(tdb.scope(customers.tenantId, eq(customers.phone, phone)))
    .get();
}

/** When the guest last asked for a code, if ever. */
export function lastChallengeAt(tdb: TenantDb, guestSessionId: string) {
  return tdb.db
    .select({ at: sql<number | null>`max(${otpChallenges.createdAt})` })
    .from(otpChallenges)
    .where(tdb.scope(otpChallenges.tenantId, eq(otpChallenges.guestSessionId, guestSessionId)))
    .get();
}
