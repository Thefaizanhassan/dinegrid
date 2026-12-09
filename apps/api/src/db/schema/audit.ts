import { AUDIT_ACTIONS, AUDIT_ENTITY_TYPES } from '@dinegrid/shared';
import { sql } from 'drizzle-orm';
import { check, index, integer, sqliteTable, text } from 'drizzle-orm/sqlite-core';
import { col, idColumn } from './helpers';
import { tenants, users } from './platform';

/**
 * Append-only record of who did what. Written in the same batch as the change it records,
 * so a change can never be stored without its entry. No code path updates or deletes rows.
 * `tenant_id` is NULL for platform-level events (sign-ins, Super Admin actions on users).
 */
export const auditLogs = sqliteTable(
  'audit_logs',
  {
    id: idColumn(),
    tenantId: text('tenant_id').references(() => tenants.id),
    /** NULL for actions taken by the system itself. */
    actorUserId: text('actor_user_id').references(() => users.id),
    action: text('action', { enum: AUDIT_ACTIONS }).notNull(),
    entityType: text('entity_type', { enum: AUDIT_ENTITY_TYPES }).notNull(),
    entityId: text('entity_id').notNull(),
    /** JSON object: what changed (before/after) or other context. Never secrets. */
    data: text('data', { mode: 'json' }).$type<Record<string, unknown>>().notNull(),
    ip: text('ip'),
    requestId: text('request_id'),
    createdAt: integer('created_at', { mode: 'number' }).notNull(),
  },
  (t) => [
    index('audit_logs_tenant_idx').on(t.tenantId, t.id),
    index('audit_logs_entity_idx').on(t.entityId, t.id),
    index('audit_logs_actor_idx').on(t.actorUserId, t.id),
    // Format only, not the list of actions: new actions must not require rebuilding this
    // ever-growing table (SQLite cannot alter a CHECK). The application validates the list.
    check(
      'audit_logs_action_check',
      sql`length(${col(t.action)}) BETWEEN 3 AND 64 AND ${col(t.action)} GLOB '[a-z]*.[a-z]*'
        AND ${col(t.action)} NOT GLOB '*[^a-z_.]*'`,
    ),
    check(
      'audit_logs_entity_type_check',
      sql`length(${col(t.entityType)}) BETWEEN 1 AND 32 AND ${col(t.entityType)} NOT GLOB '*[^a-z_]*'`,
    ),
    check(
      'audit_logs_data_check',
      sql`json_valid(${col(t.data)}) AND json_type(${col(t.data)}) = 'object'`,
    ),
  ],
);

export type AuditLog = typeof auditLogs.$inferSelect;
export type NewAuditLog = typeof auditLogs.$inferInsert;
