import type { Database } from '../../db/client';
import type { AuthContext } from '../../env';
import { randomToken, sha256Hex } from '../../lib/crypto';
import { newId } from '../../lib/id';
import { DAY_MS, HOUR_MS, MINUTE_MS } from '../../lib/time';
import * as repo from './repo';

/** A session ends after 24 h without use, and after 30 days regardless. */
export const SESSION_IDLE_TTL_MS = 24 * HOUR_MS;
export const SESSION_ABSOLUTE_TTL_MS = 30 * DAY_MS;
/** last_seen/idle expiry are refreshed at most this often, to keep D1 writes low. */
export const SESSION_TOUCH_INTERVAL_MS = 10 * MINUTE_MS;

export type SessionMeta = { ip: string | null; userAgent: string | null };

/**
 * Builds a new session row and its token without writing it, so callers can insert it in
 * the same batch as other rows (registration creates the user and session atomically).
 */
export async function buildSession(
  input: { userId: string; activeTenantId: string | null } & SessionMeta,
  now: number,
) {
  const token = randomToken();
  const session = {
    id: newId(),
    userId: input.userId,
    tokenHash: await sha256Hex(token),
    activeTenantId: input.activeTenantId,
    createdAt: now,
    lastSeenAt: now,
    idleExpiresAt: now + SESSION_IDLE_TTL_MS,
    absoluteExpiresAt: now + SESSION_ABSOLUTE_TTL_MS,
    revokedAt: null,
    ip: input.ip,
    userAgent: input.userAgent?.slice(0, 512) ?? null,
  };
  return { token, session };
}

export async function createSession(
  db: Database,
  input: { userId: string; activeTenantId: string | null } & SessionMeta,
  now: number,
) {
  const built = await buildSession(input, now);
  await repo.insertSession(db, built.session);
  return built;
}

/**
 * Who has to verify their email address before working (D-245): the people who answer for a
 * restaurant or the platform. Staff were let in by the restaurant that invited them.
 */
export function mustVerifyEmail(user: {
  emailVerifiedAt: number | null;
  platformRole: 'super_admin' | null;
  ownsRestaurant: boolean;
}): boolean {
  return user.emailVerifiedAt === null && (user.platformRole !== null || user.ownsRestaurant);
}

/**
 * Resolves a cookie token to the signed-in user, or null when the token is unknown,
 * revoked, expired, or belongs to a disabled user. Refreshes the sliding expiry.
 */
export async function resolveSession(
  db: Database,
  token: string,
  now: number,
): Promise<AuthContext | null> {
  if (token.length < 20 || token.length > 100) return null;
  const row = await repo.findSessionWithUser(db, await sha256Hex(token));
  if (!row) return null;
  const { session, user, ownsRestaurant } = row;
  if (
    session.revokedAt !== null ||
    now >= session.idleExpiresAt ||
    now >= session.absoluteExpiresAt ||
    user.status !== 'active'
  ) {
    return null;
  }

  let idleExpiresAt = session.idleExpiresAt;
  if (now - session.lastSeenAt >= SESSION_TOUCH_INTERVAL_MS) {
    idleExpiresAt = Math.min(now + SESSION_IDLE_TTL_MS, session.absoluteExpiresAt);
    await repo.touchSession(db, session.id, now, idleExpiresAt);
  }

  return {
    user: {
      id: user.id,
      email: user.email,
      displayName: user.displayName,
      phoneE164: user.phoneE164,
      platformRole: user.platformRole,
      emailVerified: user.emailVerifiedAt !== null,
      mustVerifyEmail: mustVerifyEmail({ ...user, ownsRestaurant }),
    },
    session: {
      id: session.id,
      activeTenantId: session.activeTenantId,
      idleExpiresAt,
      absoluteExpiresAt: session.absoluteExpiresAt,
    },
  };
}
