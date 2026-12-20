import { sql } from 'drizzle-orm';
import { check, index, integer, sqliteTable, text } from 'drizzle-orm/sqlite-core';
import { col, idColumn } from './helpers';
import { tenants, users } from './platform';

/**
 * Staff/Super Admin sign-in sessions (decision D-006).
 *
 * The browser holds an opaque random token in an HttpOnly cookie; only its SHA-256 lives
 * here, so a database leak does not expose usable sessions. Sessions are in D1 (not KV) so
 * that logout and revocation take effect immediately.
 */
export const authSessions = sqliteTable(
  'auth_sessions',
  {
    id: idColumn(),
    userId: text('user_id')
      .notNull()
      .references(() => users.id, { onDelete: 'cascade' }),
    /** Hex SHA-256 of the cookie token. */
    tokenHash: text('token_hash').notNull().unique(),
    /**
     * The tenant this session is working in. Set only by the server after checking the
     * user's membership (decision D-007), never taken from request input.
     */
    activeTenantId: text('active_tenant_id').references(() => tenants.id, { onDelete: 'set null' }),
    createdAt: integer('created_at', { mode: 'number' }).notNull(),
    lastSeenAt: integer('last_seen_at', { mode: 'number' }).notNull(),
    /** Sliding expiry, pushed forward on use (never past absoluteExpiresAt). */
    idleExpiresAt: integer('idle_expires_at', { mode: 'number' }).notNull(),
    /** Hard limit; the user must sign in again after this. */
    absoluteExpiresAt: integer('absolute_expires_at', { mode: 'number' }).notNull(),
    revokedAt: integer('revoked_at', { mode: 'number' }),
    ip: text('ip'),
    userAgent: text('user_agent'),
  },
  (t) => [
    index('auth_sessions_user_idx').on(t.userId),
    check(
      'auth_sessions_expiry_check',
      sql`${col(t.idleExpiresAt)} <= ${col(t.absoluteExpiresAt)}`,
    ),
  ],
);

/**
 * Fixed-window counters for throttling (login attempts, registration, invitations).
 * One row per key; each hit either increments the current window or starts a new one,
 * in a single atomic statement (lib/rate-limit.ts). Keys never contain raw emails.
 */
export const rateLimits = sqliteTable('rate_limits', {
  key: text('key').primaryKey().notNull(),
  windowStart: integer('window_start', { mode: 'number' }).notNull(),
  count: integer('count', { mode: 'number' }).notNull(),
});

export type AuthSession = typeof authSessions.$inferSelect;

/**
 * Password reset links a Super Admin creates for someone who forgot their password
 * (D-205). Only the SHA-256 of the link's token is kept. A link works once and
 * for a limited time; creating a new one, or using one, ends every other open link for
 * that person.
 */
export const passwordResetTokens = sqliteTable(
  'password_reset_tokens',
  {
    id: idColumn(),
    userId: text('user_id')
      .notNull()
      .references(() => users.id, { onDelete: 'cascade' }),
    /** Hex SHA-256 of the token in the link. */
    tokenHash: text('token_hash').notNull().unique(),
    createdByUserId: text('created_by_user_id')
      .notNull()
      .references(() => users.id),
    createdAt: integer('created_at', { mode: 'number' }).notNull(),
    expiresAt: integer('expires_at', { mode: 'number' }).notNull(),
    /** Set when the link was used, or when a newer link or a use ended it. */
    usedAt: integer('used_at', { mode: 'number' }),
  },
  (t) => [
    index('password_reset_tokens_user_idx').on(t.userId),
    check('password_reset_tokens_expiry_check', sql`${t.expiresAt} > ${t.createdAt}`),
  ],
);

/**
 * Email verification links (D-227). The link carries a random token; only its SHA-256 is
 * kept. A link verifies the address it was sent to, works once, for 30 minutes; a newer
 * link, or using one, ends the person's other open links.
 */
export const emailVerificationTokens = sqliteTable(
  'email_verification_tokens',
  {
    id: idColumn(),
    userId: text('user_id')
      .notNull()
      .references(() => users.id, { onDelete: 'cascade' }),
    /** The address the link was sent to; the account's email when it was made. */
    email: text('email').notNull(),
    /** Hex SHA-256 of the token in the link. */
    tokenHash: text('token_hash').notNull().unique(),
    createdAt: integer('created_at', { mode: 'number' }).notNull(),
    expiresAt: integer('expires_at', { mode: 'number' }).notNull(),
    /** Set when the link was used, or when a newer link or a use ended it. */
    usedAt: integer('used_at', { mode: 'number' }),
  },
  (t) => [
    index('email_verification_tokens_user_idx').on(t.userId),
    check(
      'email_verification_tokens_check',
      sql`${col(t.expiresAt)} > ${col(t.createdAt)} AND ${col(t.email)} = lower(${col(t.email)})`,
    ),
  ],
);
