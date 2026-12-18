// tenant-scope: platform — the outbox is drained for every restaurant by the system (after each change and by the minute sweep); events go only to hubs named by their own outlet and sitting.
import { and, asc, isNotNull, isNull, lt, lte, or, sql } from 'drizzle-orm';
import type { Database } from '../../../db/client';
import { outboxEvents, type OutboxEvent } from '../../../db/schema';

/** Events still to deliver whose next try is due, oldest first. */
export function dueEvents(db: Database, now: number, limit: number): Promise<OutboxEvent[]> {
  return db
    .select()
    .from(outboxEvents)
    .where(
      and(
        isNull(outboxEvents.deliveredAt),
        isNull(outboxEvents.failedAt),
        lte(outboxEvents.nextAttemptAt, now),
      ),
    )
    .orderBy(asc(outboxEvents.nextAttemptAt))
    .limit(limit)
    .all();
}

/** Marks events delivered (ids passed as one JSON value: D1 allows 100 bound values). */
export function markDelivered(db: Database, ids: string[], now: number) {
  return db
    .update(outboxEvents)
    .set({ deliveredAt: now })
    .where(
      and(
        sql`${outboxEvents.id} IN (SELECT value FROM json_each(${JSON.stringify(ids)}))`,
        isNull(outboxEvents.deliveredAt),
      ),
    );
}

/** Records a failed try: when to try again, or that the event is given up. */
export function recordFailure(
  db: Database,
  id: string,
  failure: { attempts: number; nextAttemptAt: number; failedAt: number | null; error: string },
) {
  return db
    .update(outboxEvents)
    .set({
      attempts: failure.attempts,
      nextAttemptAt: failure.nextAttemptAt,
      failedAt: failure.failedAt,
      lastError: failure.error.slice(0, 500),
    })
    .where(and(sql`${outboxEvents.id} = ${id}`, isNull(outboxEvents.deliveredAt)));
}

/**
 * Deletes events delivered before `deliveredBefore` and events given up before
 * `failedBefore`, at most `limit` at a time.
 */
export function purge(db: Database, deliveredBefore: number, failedBefore: number, limit: number) {
  const old = db
    .select({ id: outboxEvents.id })
    .from(outboxEvents)
    .where(
      or(
        and(isNotNull(outboxEvents.deliveredAt), lt(outboxEvents.deliveredAt, deliveredBefore)),
        and(isNotNull(outboxEvents.failedAt), lt(outboxEvents.failedAt, failedBefore)),
      ),
    )
    .limit(limit);
  return db.delete(outboxEvents).where(sql`${outboxEvents.id} IN ${old}`);
}
