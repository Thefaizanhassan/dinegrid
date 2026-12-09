// tenant-scope: platform — users and sessions are not owned by a tenant.
import { and, eq, isNull, ne } from 'drizzle-orm';
import type { Database } from '../../db/client';
import { authSessions, users, type AuthSession, type NewUser } from '../../db/schema';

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
export function findSessionWithUser(db: Database, tokenHash: string) {
  return db
    .select({ session: authSessions, user: users })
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
