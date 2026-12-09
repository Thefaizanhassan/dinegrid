// tenant-scope: platform — audit rows span tenants and the platform; tenant reads pass the context's tenant id.
import type { AuditAction } from '@dinegrid/shared';
import { and, desc, eq, lt, sql, type SQL } from 'drizzle-orm';
import type { Database } from '../../db/client';
import { auditLogs, users, type NewAuditLog } from '../../db/schema';

export function insertAuditLog(db: Database, row: NewAuditLog) {
  return db.insert(auditLogs).values(row);
}

/**
 * Inserts the entry only if `condition` holds when the statement runs. Placed after an
 * update in the same batch, it records the change only if the update really happened.
 * (An insert-select builder, not `db.run`: drizzle cannot batch raw SQL with parameters.)
 * Values follow the table's column order, which drizzle uses for the column list.
 */
export function insertAuditLogIf(db: Database, row: Required<NewAuditLog>, condition: SQL) {
  return db.insert(auditLogs).select(
    sql`SELECT ${row.id}, ${row.tenantId}, ${row.actorUserId}, ${row.action}, ${row.entityType},
        ${row.entityId}, ${JSON.stringify(row.data)}, ${row.ip}, ${row.requestId}, ${row.createdAt}
        WHERE ${condition}`,
  );
}

export type AuditFilter = {
  /** undefined: any tenant (Super Admin); a string: only that tenant's entries. */
  tenantId?: string;
  action?: AuditAction;
  entityId?: string;
  cursor?: string;
  limit: number;
};

/** Newest first. Fetches one extra row to tell whether another page exists. */
export function listAuditLogs(db: Database, filter: AuditFilter) {
  const conditions: SQL[] = [];
  if (filter.tenantId !== undefined) conditions.push(eq(auditLogs.tenantId, filter.tenantId));
  if (filter.action) conditions.push(eq(auditLogs.action, filter.action));
  if (filter.entityId) conditions.push(eq(auditLogs.entityId, filter.entityId));
  if (filter.cursor) conditions.push(lt(auditLogs.id, filter.cursor));
  return db
    .select({ log: auditLogs, actorName: users.displayName, actorEmail: users.email })
    .from(auditLogs)
    .leftJoin(users, eq(users.id, auditLogs.actorUserId))
    .where(conditions.length > 0 ? and(...conditions) : undefined)
    .orderBy(desc(auditLogs.id))
    .limit(filter.limit + 1)
    .all();
}
