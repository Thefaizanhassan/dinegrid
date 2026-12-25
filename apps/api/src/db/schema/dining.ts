import {
  DINING_CLOSE_REASONS,
  DINING_SESSION_STATUSES,
  GUEST_END_REASONS,
  GUEST_NAME_MAX_LENGTH,
  OTP_MAX_ATTEMPTS,
  OTP_PURPOSES,
} from '@dinegrid/shared';
import { sql } from 'drizzle-orm';
import {
  check,
  foreignKey,
  index,
  integer,
  sqliteTable,
  text,
  uniqueIndex,
} from 'drizzle-orm/sqlite-core';
import { customers, indianMobile } from './customers';
import { col, idColumn, inList } from './helpers';
import { tenants, users } from './platform';
import { diningTables } from './tables';
import { memberships } from './tenancy';

/**
 * One sitting at a table (Task 2.7, architecture.md §7.4). Opened by the first guest who
 * joins from the table's QR code; closed by staff, by idling, or by archiving the table or
 * outlet. A partial unique index allows one open session per table, so two guests joining
 * at the same moment end up in the same session. Orders (Task 2.9) belong to one.
 */
export const diningSessions = sqliteTable(
  'dining_sessions',
  {
    id: idColumn(),
    tenantId: text('tenant_id')
      .notNull()
      .references(() => tenants.id),
    branchId: text('branch_id').notNull(),
    tableId: text('table_id').notNull(),
    status: text('status', { enum: DINING_SESSION_STATUSES }).notNull(),
    /** The table's waiter when the session opened (a snapshot; handovers do not change it). */
    waiterMembershipId: text('waiter_membership_id'),
    openedAt: integer('opened_at', { mode: 'number' }).notNull(),
    /** Last thing that happened at the table: a guest joined, opened the app, or ordered. */
    lastActivityAt: integer('last_activity_at', { mode: 'number' }).notNull(),
    closedAt: integer('closed_at', { mode: 'number' }),
    closeReason: text('close_reason', { enum: DINING_CLOSE_REASONS }),
    closedByUserId: text('closed_by_user_id').references(() => users.id),
    /** Who the table is ordering for, as staff typed it with an order (D-247). */
    customerName: text('customer_name'),
    customerPhone: text('customer_phone'),
  },
  (t) => [
    // One open sitting per table.
    uniqueIndex('dining_sessions_open_table_unique')
      .on(t.tableId)
      .where(sql`${col(t.status)} = 'open'`),
    // Open tables of an outlet; history of a table.
    index('dining_sessions_branch_idx').on(t.tenantId, t.branchId, t.status),
    index('dining_sessions_table_idx').on(t.tenantId, t.tableId, t.openedAt),
    // Target of guest_sessions' composite foreign key.
    uniqueIndex('dining_sessions_id_tenant_unique').on(t.id, t.tenantId),
    // Target of orders' composite foreign key: an order's table and outlet are its sitting's.
    uniqueIndex('dining_sessions_scope_unique').on(t.id, t.tableId, t.branchId, t.tenantId),
    foreignKey({
      name: 'dining_sessions_table_fk',
      columns: [t.tableId, t.branchId, t.tenantId],
      foreignColumns: [diningTables.id, diningTables.branchId, diningTables.tenantId],
    }),
    foreignKey({
      name: 'dining_sessions_waiter_fk',
      columns: [t.waiterMembershipId, t.tenantId],
      foreignColumns: [memberships.id, memberships.tenantId],
    }),
    check('dining_sessions_status_check', inList(t.status, DINING_SESSION_STATUSES)),
    check(
      'dining_sessions_close_check',
      sql`(${col(t.status)} = 'closed') = (${col(t.closedAt)} IS NOT NULL)
        AND (${col(t.closedAt)} IS NULL) = (${col(t.closeReason)} IS NULL)
        AND (${col(t.closedAt)} IS NULL OR ${col(t.closedAt)} >= ${col(t.openedAt)})
        AND (${col(t.closedByUserId)} IS NULL OR ${col(t.closeReason)} = 'closed_by_staff')`,
    ),
    check(
      'dining_sessions_reason_check',
      sql`${col(t.closeReason)} IS NULL OR ${inList(t.closeReason, DINING_CLOSE_REASONS)}`,
    ),
    check('dining_sessions_activity_check', sql`${col(t.lastActivityAt)} >= ${col(t.openedAt)}`),
  ],
);

/**
 * One phone at a table. The phone keeps a random secret in an HttpOnly cookie; only its
 * SHA-256 is stored, so a copy of the database cannot be used to act as a guest.
 * `customer_id` (Task 2.8) will link a guest who verified a phone number.
 */
export const guestSessions = sqliteTable(
  'guest_sessions',
  {
    id: idColumn(),
    tenantId: text('tenant_id')
      .notNull()
      .references(() => tenants.id),
    diningSessionId: text('dining_session_id').notNull(),
    tokenHash: text('token_hash').notNull(),
    guestNumber: integer('guest_number', { mode: 'number' }).notNull(),
    displayName: text('display_name'),
    createdAt: integer('created_at', { mode: 'number' }).notNull(),
    lastSeenAt: integer('last_seen_at', { mode: 'number' }).notNull(),
    /** When the cookie stops working, renewed while the guest is active. */
    expiresAt: integer('expires_at', { mode: 'number' }).notNull(),
    endedAt: integer('ended_at', { mode: 'number' }),
    endReason: text('end_reason', { enum: GUEST_END_REASONS }),
    /** The restaurant's customer, once the guest verified a phone number (Task 2.8). */
    customerId: text('customer_id'),
  },
  (t) => [
    uniqueIndex('guest_sessions_token_hash_unique').on(t.tokenHash),
    // Guest 1, Guest 2, … are numbered within the sitting.
    uniqueIndex('guest_sessions_number_unique').on(t.diningSessionId, t.guestNumber),
    index('guest_sessions_dining_idx').on(t.tenantId, t.diningSessionId, t.endedAt),
    // A customer's visits and orders (D-211).
    index('guest_sessions_customer_idx').on(t.tenantId, t.customerId),
    // Target of otp_challenges' composite foreign key.
    uniqueIndex('guest_sessions_id_tenant_unique').on(t.id, t.tenantId),
    foreignKey({
      name: 'guest_sessions_customer_fk',
      columns: [t.customerId, t.tenantId],
      foreignColumns: [customers.id, customers.tenantId],
    }),
    foreignKey({
      name: 'guest_sessions_dining_fk',
      columns: [t.diningSessionId, t.tenantId],
      foreignColumns: [diningSessions.id, diningSessions.tenantId],
    }),
    check('guest_sessions_hash_check', sql`length(${col(t.tokenHash)}) = 64`),
    check('guest_sessions_number_check', sql`${col(t.guestNumber)} >= 1`),
    check(
      'guest_sessions_name_check',
      sql`${col(t.displayName)} IS NULL OR length(trim(${col(t.displayName)})) BETWEEN 1 AND ${sql.raw(
        String(GUEST_NAME_MAX_LENGTH),
      )}`,
    ),
    check(
      'guest_sessions_end_check',
      sql`(${col(t.endedAt)} IS NULL) = (${col(t.endReason)} IS NULL)
        AND (${col(t.endedAt)} IS NULL OR ${col(t.endedAt)} >= ${col(t.createdAt)})
        AND ${col(t.lastSeenAt)} >= ${col(t.createdAt)}
        AND ${col(t.expiresAt)} > ${col(t.createdAt)}`,
    ),
    check(
      'guest_sessions_reason_check',
      sql`${col(t.endReason)} IS NULL OR ${inList(t.endReason, GUEST_END_REASONS)}`,
    ),
  ],
);

/**
 * One-time codes sent to a phone (Task 2.8). Only a SHA-256 of the challenge id and the
 * code is stored. A code works until `expires_at`, at most `OTP_MAX_ATTEMPTS` tries, once.
 * Asking for a new code ends the guest's earlier ones (`expires_at` set to that moment).
 */
export const otpChallenges = sqliteTable(
  'otp_challenges',
  {
    id: idColumn(),
    tenantId: text('tenant_id')
      .notNull()
      .references(() => tenants.id),
    purpose: text('purpose', { enum: OTP_PURPOSES }).notNull(),
    /** The guest who asked (purpose `guest_phone`). */
    guestSessionId: text('guest_session_id').notNull(),
    phone: text('phone').notNull(),
    codeHash: text('code_hash').notNull(),
    attempts: integer('attempts', { mode: 'number' }).notNull().default(0),
    /** Which provider sent it (e.g. `log`), for support. */
    provider: text('provider').notNull(),
    createdAt: integer('created_at', { mode: 'number' }).notNull(),
    expiresAt: integer('expires_at', { mode: 'number' }).notNull(),
    consumedAt: integer('consumed_at', { mode: 'number' }),
  },
  (t) => [
    index('otp_challenges_guest_idx').on(t.tenantId, t.guestSessionId, t.createdAt),
    index('otp_challenges_phone_idx').on(t.phone, t.createdAt),
    foreignKey({
      name: 'otp_challenges_guest_fk',
      columns: [t.guestSessionId, t.tenantId],
      foreignColumns: [guestSessions.id, guestSessions.tenantId],
    }),
    check('otp_challenges_purpose_check', inList(t.purpose, OTP_PURPOSES)),
    check('otp_challenges_phone_check', indianMobile(t.phone)),
    check('otp_challenges_hash_check', sql`length(${col(t.codeHash)}) = 64`),
    check(
      'otp_challenges_attempts_check',
      sql`${col(t.attempts)} BETWEEN 0 AND ${sql.raw(String(OTP_MAX_ATTEMPTS))}`,
    ),
    check(
      'otp_challenges_time_check',
      sql`${col(t.expiresAt)} >= ${col(t.createdAt)}
        AND (${col(t.consumedAt)} IS NULL OR ${col(t.consumedAt)} >= ${col(t.createdAt)})`,
    ),
    check('otp_challenges_provider_check', sql`length(${col(t.provider)}) BETWEEN 1 AND 32`),
  ],
);

export type DiningSession = typeof diningSessions.$inferSelect;
export type NewDiningSession = typeof diningSessions.$inferInsert;
export type GuestSession = typeof guestSessions.$inferSelect;
export type NewGuestSession = typeof guestSessions.$inferInsert;
export type OtpChallenge = typeof otpChallenges.$inferSelect;
