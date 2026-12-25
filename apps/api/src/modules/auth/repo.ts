// tenant-scope: platform — users and sessions are not owned by a tenant.
import { and, eq, isNull, ne, sql } from 'drizzle-orm';
import type { Database } from '../../db/client';
import {
  authSessions,
  emailVerificationTokens,
  memberships,
  passwordResetTokens,
  users,
  type AuthSession,
  type NewUser,
} from '../../db/schema';

/** Queries for users and sessions. No business rules here: see service.ts. */

export function findUserByEmail(db: Database, email: string) {
  return db.select().from(users).where(eq(users.email, email)).get();
}

export function findUserById(db: Database, id: string) {
  return db.select().from(users).where(eq(users.id, id)).get();
}

export function insertUser(db: Database, row: NewUser) {
  return db.insert(users).values(row);
}

export function updatePasswordHash(
  db: Database,
  userId: string,
  passwordHash: string,
  now: number,
) {
  return db.update(users).set({ passwordHash, updatedAt: now }).where(eq(users.id, userId));
}

export function insertSession(db: Database, session: AuthSession) {
  return db.insert(authSessions).values(session);
}

/** The session for a token hash, with its user. Validity checks are the caller's job. */
/** SQL: the user of the row is an active owner of some restaurant (D-245). */
const ownsRestaurantSql = sql<number>`EXISTS (SELECT 1 FROM ${memberships}
  WHERE ${memberships.userId} = ${users.id} AND ${memberships.role} = 'owner'
  AND ${memberships.status} = 'active')`.mapWith(Boolean);

/** The user is an active owner of some restaurant (D-245). */
export async function ownsRestaurant(db: Database, userId: string): Promise<boolean> {
  const row = await db
    .select({ id: memberships.id })
    .from(memberships)
    .where(
      and(
        eq(memberships.userId, userId),
        eq(memberships.role, 'owner'),
        eq(memberships.status, 'active'),
      ),
    )
    .limit(1)
    .get();
  return row !== undefined;
}

export function findSessionWithUser(db: Database, tokenHash: string) {
  return db
    .select({ session: authSessions, user: users, ownsRestaurant: ownsRestaurantSql })
    .from(authSessions)
    .innerJoin(users, eq(users.id, authSessions.userId))
    .where(eq(authSessions.tokenHash, tokenHash))
    .get();
}

export function touchSession(
  db: Database,
  sessionId: string,
  lastSeenAt: number,
  idleExpiresAt: number,
) {
  return db
    .update(authSessions)
    .set({ lastSeenAt, idleExpiresAt })
    .where(and(eq(authSessions.id, sessionId), isNull(authSessions.revokedAt)));
}

export function revokeSession(db: Database, sessionId: string, now: number) {
  return db
    .update(authSessions)
    .set({ revokedAt: now })
    .where(and(eq(authSessions.id, sessionId), isNull(authSessions.revokedAt)));
}

/** Revokes every active session of a user except `keepSessionId` (if given). */
export function revokeUserSessions(
  db: Database,
  userId: string,
  now: number,
  keepSessionId?: string,
) {
  const conditions = [eq(authSessions.userId, userId), isNull(authSessions.revokedAt)];
  if (keepSessionId) conditions.push(ne(authSessions.id, keepSessionId));
  return db
    .update(authSessions)
    .set({ revokedAt: now })
    .where(and(...conditions));
}

export function setActiveTenant(db: Database, sessionId: string, tenantId: string | null) {
  return db
    .update(authSessions)
    .set({ activeTenantId: tenantId })
    .where(eq(authSessions.id, sessionId));
}

/** Ends every open reset link for a person (a newer link, or a use, replaces them). */
export function endResetLinks(db: Database, userId: string, now: number) {
  return db
    .update(passwordResetTokens)
    .set({ usedAt: now })
    .where(and(eq(passwordResetTokens.userId, userId), isNull(passwordResetTokens.usedAt)));
}

export function insertResetLink(db: Database, row: typeof passwordResetTokens.$inferInsert) {
  return db.insert(passwordResetTokens).values(row);
}

export function findResetLink(db: Database, tokenHash: string) {
  return db
    .select()
    .from(passwordResetTokens)
    .where(eq(passwordResetTokens.tokenHash, tokenHash))
    .get();
}

/** True inside the batch while the link is still open: it was not used meanwhile. */
export function resetLinkOpenSql(id: string, now: number) {
  return sql`EXISTS (SELECT 1 FROM ${passwordResetTokens} WHERE ${passwordResetTokens.id} = ${id}
    AND ${passwordResetTokens.usedAt} IS NULL AND ${passwordResetTokens.expiresAt} > ${now})`;
}

// ---------------------------------------------------------------- email verification (D-227)

export function endVerificationLinks(db: Database, userId: string, now: number) {
  return db
    .update(emailVerificationTokens)
    .set({ usedAt: now })
    .where(and(eq(emailVerificationTokens.userId, userId), isNull(emailVerificationTokens.usedAt)));
}

export function insertVerificationLink(
  db: Database,
  row: typeof emailVerificationTokens.$inferInsert,
) {
  return db.insert(emailVerificationTokens).values(row);
}

export function findVerificationLink(db: Database, tokenHash: string) {
  return db
    .select()
    .from(emailVerificationTokens)
    .where(eq(emailVerificationTokens.tokenHash, tokenHash))
    .get();
}

/** True inside the batch while the link is open and the account still has its address. */
export function verificationLinkOpenSql(id: string, userId: string, email: string, now: number) {
  return sql`EXISTS (SELECT 1 FROM ${emailVerificationTokens}
      WHERE ${emailVerificationTokens.id} = ${id} AND ${emailVerificationTokens.usedAt} IS NULL
        AND ${emailVerificationTokens.expiresAt} > ${now})
    AND EXISTS (SELECT 1 FROM ${users} WHERE ${users.id} = ${userId} AND ${users.email} = ${email})`;
}

export function markEmailVerified(db: Database, userId: string, now: number) {
  return db
    .update(users)
    .set({ emailVerifiedAt: now, updatedAt: now })
    .where(and(eq(users.id, userId), isNull(users.emailVerifiedAt)));
}

/** A person not yet verified corrects their address; it stays unverified. */
export function changeUnverifiedEmail(db: Database, userId: string, email: string, now: number) {
  return db
    .update(users)
    .set({ email, updatedAt: now })
    .where(and(eq(users.id, userId), isNull(users.emailVerifiedAt)));
}
