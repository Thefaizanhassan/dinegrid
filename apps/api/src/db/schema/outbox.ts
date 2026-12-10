import { REALTIME_ENTITY_TYPES, REALTIME_EVENT_TYPES } from '@dinegrid/shared';
import { sql } from 'drizzle-orm';
import { check, index, integer, sqliteTable, text } from 'drizzle-orm/sqlite-core';
import { col, idColumn, inList } from './helpers';
import { tenants } from './platform';

/**
 * The transactional outbox (Task 3.1). A change that screens must hear about writes a row
 * here in the same D1 batch, so the event exists exactly when the change does. The Worker
 * delivers it right after the batch (and a once-a-minute sweep retries what failed) to the
 * outlet's staff hub and, when it concerns a table's sitting, to that sitting's guest hub.
 *
 * `branch_id` and `dining_session_id` are routing keys, not foreign keys: an event must
 * survive the outlet or sitting it is about, and old events are deleted by the sweep.
 */
export const outboxEvents = sqliteTable(
  'outbox_events',
  {
    id: idColumn(),
    tenantId: text('tenant_id')
      .notNull()
      .references(() => tenants.id),
    branchId: text('branch_id').notNull(),
    diningSessionId: text('dining_session_id'),
    type: text('type', { enum: REALTIME_EVENT_TYPES }).notNull(),
    entityType: text('entity_type', { enum: REALTIME_ENTITY_TYPES }).notNull(),
    entityId: text('entity_id').notNull(),
    /** A JSON object: a few words for staff notices, plus routing details for the hubs. */
    data: text('data', { mode: 'json' }).$type<Record<string, string | number | null>>().notNull(),
    createdAt: integer('created_at', { mode: 'number' }).notNull(),
    deliveredAt: integer('delivered_at', { mode: 'number' }),
    /** Failed deliveries so far; the sweep gives up after OUTBOX_MAX_ATTEMPTS. */
    attempts: integer('attempts', { mode: 'number' }).notNull().default(0),
    nextAttemptAt: integer('next_attempt_at', { mode: 'number' }).notNull(),
    failedAt: integer('failed_at', { mode: 'number' }),
    lastError: text('last_error'),
  },
  (t) => [
    // What is still to deliver, oldest first (small: delivered rows drop out).
    index('outbox_events_due_idx')
      .on(t.nextAttemptAt)
      .where(sql`${col(t.deliveredAt)} IS NULL AND ${col(t.failedAt)} IS NULL`),
    index('outbox_events_created_idx').on(t.createdAt),
    check(
      'outbox_events_check',
      sql`${inList(t.type, REALTIME_EVENT_TYPES)}
        AND ${inList(t.entityType, REALTIME_ENTITY_TYPES)}
        AND json_valid(${col(t.data)}) AND json_type(${col(t.data)}) = 'object'
        AND ${col(t.attempts)} >= 0
        AND (${col(t.deliveredAt)} IS NULL OR ${col(t.failedAt)} IS NULL)
        AND (${col(t.lastError)} IS NULL OR length(${col(t.lastError)}) <= 500)`,
    ),
  ],
);

export type OutboxEvent = typeof outboxEvents.$inferSelect;
