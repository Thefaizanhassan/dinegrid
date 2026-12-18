import { STAFF_NOTIFICATION_KEEP_MS } from '@dinegrid/shared';
import { dispatchCallbacks } from '../integrations/callbacks';
import { purgeNotifications } from '../staff/sweep';
import { createDb } from '../../db/client';
import type { OutboxEvent } from '../../db/schema';
import { HOUR_MS, MINUTE_MS } from '../../lib/time';
import { log } from '../../lib/log';
import * as repo from './delivery/repo';
import type { HubEvent } from './hubs';

/** Events delivered per run right after a change, and per minute by the sweep. */
export const DELIVERY_BATCH = 50;
export const SWEEP_BATCH = 200;
/** Failed tries before an event is given up (logged as an error); spread over ~4 hours. */
export const OUTBOX_MAX_ATTEMPTS = 10;
/** Delivered events are kept a day (for diagnosis), given-up events a week. */
export const OUTBOX_KEEP_DELIVERED_MS = 24 * HOUR_MS;
export const OUTBOX_KEEP_FAILED_MS = 7 * 24 * HOUR_MS;
const PURGE_BATCH = 1000;

/** Wait before try `attempts + 1`: 30 s, 1 min, 2 min, … at most 30 min. */
export function retryDelay(attempts: number): number {
  return Math.min(30_000 * 2 ** Math.max(0, attempts - 1), 30 * MINUTE_MS);
}

export function toHubEvent(row: OutboxEvent): HubEvent {
  return {
    id: row.id,
    type: row.type,
    entity: { type: row.entityType, id: row.entityId },
    at: row.createdAt,
    data: row.data,
  };
}

export type DeliveryResult = { delivered: number; retrying: number; givenUp: number };

/**
 * Delivers the outbox events that are due (Task 3.1): each to its outlet's staff hub and,
 * when it concerns a sitting, to that sitting's guest hub. Runs right after any change
 * (`middleware/deliver-events.ts`) and every minute (`sweep`). Two runs may deliver the
 * same event; screens only fetch again, so a repeat does no harm.
 */
export async function deliverDue(env: Env, now: number, limit = DELIVERY_BATCH) {
  const db = createDb(env.DB);
  const due = await repo.dueEvents(db, now, limit);
  const result: DeliveryResult = { delivered: 0, retrying: 0, givenUp: 0 };
  if (due.length === 0) return result;

  const outcomes = await Promise.all(
    due.map(async (row) => {
      const event = toHubEvent(row);
      try {
        await env.BRANCH_HUB.getByName(row.branchId).publish(event, now);
        if (row.diningSessionId) {
          await env.DINING_SESSION_HUB.getByName(row.diningSessionId).publish(event, now);
        }
        return { row, error: null };
      } catch (error) {
        return { row, error };
      }
    }),
  );

  const delivered = outcomes.filter((o) => o.error === null).map((o) => o.row.id);
  const statements = [];
  if (delivered.length > 0) statements.push(repo.markDelivered(db, delivered, now));
  for (const { row, error } of outcomes) {
    if (error === null) continue;
    const attempts = row.attempts + 1;
    const givenUp = attempts >= OUTBOX_MAX_ATTEMPTS;
    const message = error instanceof Error ? error.message : String(error);
    statements.push(
      repo.recordFailure(db, row.id, {
        attempts,
        nextAttemptAt: now + retryDelay(attempts),
        failedAt: givenUp ? now : null,
        error: message,
      }),
    );
    if (givenUp) {
      result.givenUp++;
      log('error', 'Outbox event given up', {
        eventId: row.id,
        type: row.type,
        tenantId: row.tenantId,
        attempts,
        error,
      });
    } else {
      result.retrying++;
      log('warn', 'Outbox delivery failed; will retry', {
        eventId: row.id,
        type: row.type,
        attempts,
        error,
      });
    }
  }
  const [first, ...rest] = statements;
  if (first) await db.batch([first, ...rest]);
  result.delivered = delivered.length;
  return result;
}

/** The minute sweep (Cron Trigger): late deliveries, then old events deleted. */
export async function sweep(env: Env, now: number) {
  const result = await deliverDue(env, now, SWEEP_BATCH);
  const db = createDb(env.DB);
  await repo
    .purge(db, now - OUTBOX_KEEP_DELIVERED_MS, now - OUTBOX_KEEP_FAILED_MS, PURGE_BATCH)
    .run();
  await purgeNotifications(db, now - STAFF_NOTIFICATION_KEEP_MS, PURGE_BATCH);
  // Order status reports to integration partners (D-216); a failure here waits for the next sweep.
  await dispatchCallbacks(db, env, now).catch((error: unknown) => {
    log('error', 'integration.callbacks_failed', { error });
  });
  return result;
}
