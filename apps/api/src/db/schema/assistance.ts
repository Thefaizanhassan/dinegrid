import { ASSISTANCE_KINDS, ASSISTANCE_STATUSES } from '@dinegrid/shared';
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
import { diningSessions, guestSessions } from './dining';
import { col, idColumn, inList } from './helpers';
import { tenants, users } from './platform';

/**
 * A guest's call for a waiter or for the bill (Task 3.4). Belongs to the table's sitting;
 * who sees it is worked out when it is read (the table's waiter now, or the outlet when the
 * table has none), so it follows the table across handovers. A partial unique index allows
 * one open request of each kind per sitting.
 */
export const assistanceRequests = sqliteTable(
  'assistance_requests',
  {
    id: idColumn(),
    tenantId: text('tenant_id')
      .notNull()
      .references(() => tenants.id),
    branchId: text('branch_id').notNull(),
    tableId: text('table_id').notNull(),
    diningSessionId: text('dining_session_id').notNull(),
    guestSessionId: text('guest_session_id').notNull(),
    kind: text('kind', { enum: ASSISTANCE_KINDS }).notNull(),
    status: text('status', { enum: ASSISTANCE_STATUSES }).notNull(),
    createdAt: integer('created_at', { mode: 'number' }).notNull(),
    acknowledgedAt: integer('acknowledged_at', { mode: 'number' }),
    acknowledgedByUserId: text('acknowledged_by_user_id').references(() => users.id),
    /** Resolved by staff or taken back by a guest. */
    closedAt: integer('closed_at', { mode: 'number' }),
    /** Who resolved it; null when a guest took it back. */
    closedByUserId: text('closed_by_user_id').references(() => users.id),
    updatedAt: integer('updated_at', { mode: 'number' }).notNull(),
    version: integer('version', { mode: 'number' }).notNull().default(1),
  },
  (t) => [
    // One open request of each kind per sitting: repeated taps return the open one.
    uniqueIndex('assistance_requests_open_unique')
      .on(t.diningSessionId, t.kind)
      .where(sql`${col(t.status)} IN ('open', 'acknowledged')`),
    index('assistance_requests_branch_idx').on(t.tenantId, t.branchId, t.status),
    index('assistance_requests_session_idx').on(t.tenantId, t.diningSessionId),
    // The sitting's table and outlet are the request's own.
    foreignKey({
      name: 'assistance_requests_session_fk',
      columns: [t.diningSessionId, t.tableId, t.branchId, t.tenantId],
      foreignColumns: [
        diningSessions.id,
        diningSessions.tableId,
        diningSessions.branchId,
        diningSessions.tenantId,
      ],
    }),
    foreignKey({
      name: 'assistance_requests_guest_fk',
      columns: [t.guestSessionId, t.tenantId],
      foreignColumns: [guestSessions.id, guestSessions.tenantId],
    }),
    check(
      'assistance_requests_check',
      sql`${inList(t.kind, ASSISTANCE_KINDS)}
        AND ${inList(t.status, ASSISTANCE_STATUSES)}
        AND (${col(t.acknowledgedAt)} IS NULL) = (${col(t.acknowledgedByUserId)} IS NULL)
        AND (${col(t.status)} = 'open') <= (${col(t.acknowledgedAt)} IS NULL)
        AND (${col(t.status)} = 'acknowledged') <= (${col(t.acknowledgedAt)} IS NOT NULL)
        AND (${col(t.status)} IN ('open', 'acknowledged')) = (${col(t.closedAt)} IS NULL)
        AND (${col(t.closedByUserId)} IS NULL OR ${col(t.status)} = 'resolved')
        AND (${col(t.status)} <> 'resolved' OR ${col(t.closedByUserId)} IS NOT NULL)
        AND (${col(t.acknowledgedAt)} IS NULL OR ${col(t.acknowledgedAt)} >= ${col(t.createdAt)})
        AND (${col(t.closedAt)} IS NULL OR ${col(t.closedAt)} >= ${col(t.createdAt)})
        AND ${col(t.updatedAt)} >= ${col(t.createdAt)}
        AND ${col(t.version)} >= 1`,
    ),
  ],
);

export type AssistanceRequest = typeof assistanceRequests.$inferSelect;
