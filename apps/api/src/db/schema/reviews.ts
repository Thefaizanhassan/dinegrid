import {
  FEEDBACK_KINDS,
  FEEDBACK_MESSAGE_MAX,
  FEEDBACK_STATUSES,
  REVIEW_LINKS_MAX,
  type ReviewLink,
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
import { branches } from './branches';
import { diningSessions, guestSessions } from './dining';
import { col, idColumn } from './helpers';
import { tenants, users } from './platform';

const n = (value: number) => sql.raw(String(value));
const httpsOrNull = (c: Parameters<typeof col>[0]) =>
  sql`(${col(c)} IS NULL OR (${col(c)} LIKE 'https://%' AND length(${col(c)}) <= 300))`;

/**
 * Reviews and feedback after service (D-228): the restaurant's links and whether guests
 * see the section. One row per restaurant, written the first time it is saved.
 */
export const reviewSettings = sqliteTable(
  'review_settings',
  {
    tenantId: text('tenant_id')
      .primaryKey()
      .notNull()
      .references(() => tenants.id),
    enabled: integer('enabled', { mode: 'boolean' }).notNull(),
    googleReviewUrl: text('google_review_url'),
    instagramUrl: text('instagram_url'),
    /** Up to REVIEW_LINKS_MAX `{ label, url }`, https only (checked on the way in). */
    links: text('links', { mode: 'json' }).$type<ReviewLink[]>().notNull(),
    version: integer('version', { mode: 'number' }).notNull(),
    updatedAt: integer('updated_at', { mode: 'number' }).notNull(),
    updatedByUserId: text('updated_by_user_id')
      .notNull()
      .references(() => users.id),
  },
  (t) => [
    check(
      'review_settings_check',
      sql`${col(t.enabled)} IN (0, 1) AND ${httpsOrNull(t.googleReviewUrl)}
        AND ${httpsOrNull(t.instagramUrl)}
        AND json_valid(${col(t.links)}) AND json_type(${col(t.links)}) = 'array'
        AND json_array_length(${col(t.links)}) <= ${n(REVIEW_LINKS_MAX)}
        AND ${col(t.version)} >= 1`,
    ),
  ],
);

/** A guest's feedback after service: one per guest per sitting (D-228). */
export const guestFeedback = sqliteTable(
  'guest_feedback',
  {
    id: idColumn(),
    tenantId: text('tenant_id')
      .notNull()
      .references(() => tenants.id),
    branchId: text('branch_id').notNull(),
    diningSessionId: text('dining_session_id').notNull(),
    guestSessionId: text('guest_session_id').notNull(),
    rating: integer('rating', { mode: 'number' }),
    message: text('message'),
    /** Task 6.4 (D-239). Checked on the way in; no CHECK, so adding them needed no rebuild. */
    food: integer('food', { mode: 'number' }),
    service: integer('service', { mode: 'number' }),
    ambience: integer('ambience', { mode: 'number' }),
    kind: text('kind', { enum: FEEDBACK_KINDS }),
    status: text('status', { enum: FEEDBACK_STATUSES }).notNull().default('new'),
    note: text('note'),
    handledByUserId: text('handled_by_user_id').references(() => users.id),
    handledAt: integer('handled_at', { mode: 'number' }),
    version: integer('version', { mode: 'number' }).notNull().default(1),
    createdAt: integer('created_at', { mode: 'number' }).notNull(),
  },
  (t) => [
    uniqueIndex('guest_feedback_guest_unique').on(t.guestSessionId),
    index('guest_feedback_branch_idx').on(t.tenantId, t.branchId, t.createdAt),
    foreignKey({
      name: 'guest_feedback_branch_fk',
      columns: [t.branchId, t.tenantId],
      foreignColumns: [branches.id, branches.tenantId],
    }),
    foreignKey({
      name: 'guest_feedback_dining_fk',
      columns: [t.diningSessionId, t.tenantId],
      foreignColumns: [diningSessions.id, diningSessions.tenantId],
    }),
    foreignKey({
      name: 'guest_feedback_guest_fk',
      columns: [t.guestSessionId, t.tenantId],
      foreignColumns: [guestSessions.id, guestSessions.tenantId],
    }),
    check(
      'guest_feedback_check',
      sql`(${col(t.rating)} IS NULL OR ${col(t.rating)} BETWEEN 1 AND 5)
        AND (${col(t.message)} IS NULL OR length(trim(${col(t.message)})) BETWEEN 1 AND ${n(FEEDBACK_MESSAGE_MAX)})
        AND (${col(t.rating)} IS NOT NULL OR ${col(t.message)} IS NOT NULL)`,
    ),
  ],
);
