// tenant-scope: platform — audit rows span tenants and the platform; tenant reads pass the context's tenant id.
import type { AuditAction } from '@dinegrid/shared';
import { and, desc, eq, lt, sql, type SQL } from 'drizzle-orm';
import type { AnySQLiteColumn } from 'drizzle-orm/sqlite-core';
import type { Database } from '../../db/client';
import {
  addonGroups,
  auditLogs,
  bills,
  branches,
  creditNotes,
  diningTables,
  floors,
  kitchenStations,
  memberships,
  menuCategories,
  menuItems,
  tenants,
  users,
  type NewAuditLog,
} from '../../db/schema';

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

/**
 * Readable names for ids an audit page mentions (outlets, tables, dishes, staff, bills...),
 * looked up now, so a renamed dish shows its current name. With a tenant id, only that
 * restaurant's rows are read. The ids travel as one JSON value: D1 caps bound parameters.
 */
export async function auditNames(db: Database, ids: string[], tenantId?: string) {
  if (ids.length === 0) return {};
  const list = JSON.stringify(ids);
  const within = (id: AnySQLiteColumn, tenant: AnySQLiteColumn | null) =>
    and(
      sql`${id} in (select value from json_each(${list}))`,
      tenantId !== undefined && tenant ? eq(tenant, tenantId) : undefined,
    );
  const named = (
    table:
      | typeof branches
      | typeof floors
      | typeof menuCategories
      | typeof menuItems
      | typeof addonGroups
      | typeof kitchenStations,
  ) =>
    db
      .select({ id: table.id, label: table.name })
      .from(table)
      .where(within(table.id, table.tenantId))
      .all();
  const results = await Promise.all([
    named(branches),
    named(floors),
    named(menuCategories),
    named(menuItems),
    named(addonGroups),
    named(kitchenStations),
    db
      .select({ id: diningTables.id, label: sql<string>`'Table ' || ${diningTables.code}` })
      .from(diningTables)
      .where(within(diningTables.id, diningTables.tenantId))
      .all(),
    db
      .select({ id: memberships.id, label: users.displayName })
      .from(memberships)
      .innerJoin(users, eq(users.id, memberships.userId))
      .where(within(memberships.id, memberships.tenantId))
      .all(),
    db
      .select({ id: bills.id, label: sql<string>`'Bill ' || ${bills.invoiceNumber}` })
      .from(bills)
      .where(within(bills.id, bills.tenantId))
      .all(),
    db
      .select({ id: creditNotes.id, label: sql<string>`'Credit note ' || ${creditNotes.number}` })
      .from(creditNotes)
      .where(within(creditNotes.id, creditNotes.tenantId))
      .all(),
    // Restaurants and people are named only on the platform log.
    tenantId === undefined
      ? db
          .select({ id: tenants.id, label: tenants.name })
          .from(tenants)
          .where(within(tenants.id, null))
          .all()
      : Promise.resolve([]),
    tenantId === undefined
      ? db
          .select({ id: users.id, label: users.displayName })
          .from(users)
          .where(within(users.id, null))
          .all()
      : Promise.resolve([]),
  ]);
  const names: Record<string, string> = {};
  for (const rows of results) for (const row of rows) names[row.id] = row.label;
  return names;
}
