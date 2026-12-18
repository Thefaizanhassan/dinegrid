import type { RealtimeEntityType, RealtimeEventType } from '@dinegrid/shared';
import { and, eq, is, SQL, sql } from 'drizzle-orm';
import { diningSessions, orders, outboxEvents } from '../../db/schema';
import type { TenantDb } from '../../db/tenant';
import { newId } from '../../lib/id';

/** A value stored in an event's data: plain, or worked out by SQL when the batch runs. */
export type OutboxValue = string | number | null | SQL;

export type OutboxInput = {
  branchId: string;
  /**
   * The sitting whose phones hear the event: an id, or SQL that finds it when the batch
   * runs (e.g. the table's open sitting just after a guest opened it). Omit for staff only.
   */
  diningSessionId?: string | SQL | null;
  type: RealtimeEventType;
  entity: { type: RealtimeEntityType; id: string };
  data?: Record<string, OutboxValue>;
  /** Store the event only if this holds when the batch runs (a change that may not happen). */
  when?: SQL;
};

const value = (v: OutboxValue) => (is(v, SQL) ? sql`(${v})` : sql`${v}`);

/**
 * The insert for one outbox event (Task 3.1). Put it in the same batch as the change it
 * announces: the event is stored exactly when the change is. Written as INSERT … SELECT so
 * the sitting and the data may come from rows the same batch has just written.
 */
export function outboxEvent(tdb: TenantDb, event: OutboxInput, now: number) {
  const session =
    event.diningSessionId === undefined || event.diningSessionId === null
      ? sql`NULL`
      : value(event.diningSessionId);
  const pairs = Object.entries(event.data ?? {}).map(([k, v]) => sql`${k}, ${value(v)}`);
  const data = sql`json_object(${sql.join(pairs, sql`, `)})`;
  // Columns in schema order (Drizzle names them all for INSERT … SELECT).
  return tdb.db.insert(outboxEvents).select(
    sql`SELECT ${newId()}, ${tdb.tenantId}, ${event.branchId}, ${session}, ${event.type},
        ${event.entity.type}, ${event.entity.id}, ${data}, ${now}, NULL, 0, ${now}, NULL, NULL
        ${event.when ? sql`WHERE ${event.when}` : sql``}`,
  );
}

/** SQL for a table's open sitting, read when the batch runs. */
export function openSessionIdSql(tdb: TenantDb, tableId: string): SQL {
  return sql`SELECT ${diningSessions.id} FROM ${diningSessions} WHERE ${and(
    eq(diningSessions.tenantId, tdb.tenantId),
    eq(diningSessions.tableId, tableId),
    eq(diningSessions.status, 'open'),
  )}`;
}

/** SQL for an order's number, read when the batch that inserts the order runs. */
export function orderNumberSql(tdb: TenantDb, orderId: string): SQL {
  return sql`SELECT ${orders.number} FROM ${orders} WHERE ${and(
    eq(orders.tenantId, tdb.tenantId),
    eq(orders.id, orderId),
  )}`;
}
