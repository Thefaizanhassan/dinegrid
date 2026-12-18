import { STAFF_NOTIFICATION_KINDS } from '@dinegrid/shared';
import { sql } from 'drizzle-orm';
import {
  check,
  foreignKey,
  index,
  integer,
  primaryKey,
  sqliteTable,
  text,
  uniqueIndex,
} from 'drizzle-orm/sqlite-core';
import { branches } from './branches';
import { col, inList } from './helpers';
import { tenants, users } from './platform';
import { memberships } from './tenancy';

/**
 * Who is on duty in which outlet (D-210). A row exists while the member is on duty; going
 * off duty deletes it. Only members on duty are given tables automatically.
 */
export const staffDuty = sqliteTable(
  'staff_duty',
  {
    membershipId: text('membership_id').notNull(),
    branchId: text('branch_id').notNull(),
    tenantId: text('tenant_id')
      .notNull()
      .references(() => tenants.id),
    since: integer('since', { mode: 'number' }).notNull(),
    setByUserId: text('set_by_user_id').references(() => users.id),
  },
  (t) => [
    primaryKey({ columns: [t.membershipId, t.branchId] }),
    index('staff_duty_branch_idx').on(t.tenantId, t.branchId),
    foreignKey({
      name: 'staff_duty_membership_fk',
      columns: [t.membershipId, t.tenantId],
      foreignColumns: [memberships.id, memberships.tenantId],
    }),
    foreignKey({
      name: 'staff_duty_branch_fk',
      columns: [t.branchId, t.tenantId],
      foreignColumns: [branches.id, branches.tenantId],
    }),
  ],
);

/**
 * One notification for one member (D-210). Written in the same batch as the change it is
 * about, one row per recipient; `id` is the event's id, shared by its recipients. The
 * unique dedupe key per recipient makes a repeated event (a retried request, a broadcast
 * that also reaches the table's waiter) one notification. Deleted after a week.
 *
 * `branch_id` and the entity are routing keys, not foreign keys, like the outbox's.
 */
export const staffNotifications = sqliteTable(
  'staff_notifications',
  {
    id: text('id').notNull(),
    recipientMembershipId: text('recipient_membership_id').notNull(),
    tenantId: text('tenant_id')
      .notNull()
      .references(() => tenants.id),
    branchId: text('branch_id').notNull(),
    kind: text('kind', { enum: STAFF_NOTIFICATION_KINDS }).notNull(),
    dedupeKey: text('dedupe_key').notNull(),
    entityType: text('entity_type').notNull(),
    entityId: text('entity_id').notNull(),
    /** `{ tableCode, orderNumber, requestKind }`, each possibly null. */
    data: text('data', { mode: 'json' }).$type<Record<string, string | number | null>>().notNull(),
    createdAt: integer('created_at', { mode: 'number' }).notNull(),
    readAt: integer('read_at', { mode: 'number' }),
  },
  (t) => [
    primaryKey({ columns: [t.recipientMembershipId, t.id] }),
    uniqueIndex('staff_notifications_dedupe_unique').on(t.recipientMembershipId, t.dedupeKey),
    // The bell: a member's unread, newest first.
    index('staff_notifications_unread_idx').on(t.tenantId, t.recipientMembershipId, t.readAt),
    index('staff_notifications_created_idx').on(t.createdAt),
    foreignKey({
      name: 'staff_notifications_recipient_fk',
      columns: [t.recipientMembershipId, t.tenantId],
      foreignColumns: [memberships.id, memberships.tenantId],
    }),
    check(
      'staff_notifications_check',
      sql`${inList(t.kind, STAFF_NOTIFICATION_KINDS)}
        AND length(${col(t.dedupeKey)}) BETWEEN 1 AND 200
        AND json_valid(${col(t.data)}) AND json_type(${col(t.data)}) = 'object'
        AND (${col(t.readAt)} IS NULL OR ${col(t.readAt)} >= ${col(t.createdAt)})`,
    ),
  ],
);

/** Kinds of notification a member switched off (D-210). No row: all on. */
export const staffNotificationPrefs = sqliteTable(
  'staff_notification_prefs',
  {
    membershipId: text('membership_id').primaryKey().notNull(),
    tenantId: text('tenant_id')
      .notNull()
      .references(() => tenants.id),
    /** A JSON array of kinds. */
    muted: text('muted', { mode: 'json' }).$type<string[]>().notNull(),
    updatedAt: integer('updated_at', { mode: 'number' }).notNull(),
  },
  (t) => [
    foreignKey({
      name: 'staff_notification_prefs_membership_fk',
      columns: [t.membershipId, t.tenantId],
      foreignColumns: [memberships.id, memberships.tenantId],
    }),
    check(
      'staff_notification_prefs_muted_check',
      sql`json_valid(${col(t.muted)}) AND json_type(${col(t.muted)}) = 'array'`,
    ),
  ],
);
