import { signedPayload } from '@dinegrid/shared';
import { and, eq, lte } from 'drizzle-orm';
import type { Database } from '../../db/client';
import { integrationCallbacks, orders, tenantIntegrations } from '../../db/schema';
import { hmacSha256Hex } from '../../lib/crypto';
import { log } from '../../lib/log';
import { signingSecret, type IntegrationEnv } from './service';

/**
 * Sends queued order status reports to each connection's callback address (D-216), from
 * the scheduled sweep. Platform-wide: it picks up due reports of every restaurant. Each is
 * signed like an incoming delivery (`X-DineGrid-Signature: v1=<hex>` of
 * `<timestamp>.<body>`), retried with growing waits and given up after `MAX_ATTEMPTS`,
 * which shows on the connection as its last error. Whether the platform acts on it is up
 * to the partner.
 */

export const MAX_ATTEMPTS = 6;
const BATCH = 20;
const TIMEOUT_MS = 10_000;

export type Fetcher = (url: string, init: RequestInit) => Promise<Response>;

const backoffMs = (attempts: number) => Math.min(60, 2 ** attempts) * 60_000;

export async function dispatchCallbacks(
  db: Database,
  env: IntegrationEnv,
  now: number,
  fetcher: Fetcher = (url, init) => fetch(url, init),
): Promise<{ sent: number; failed: number; retrying: number }> {
  const due = await db
    .select({
      callback: integrationCallbacks,
      integration: tenantIntegrations,
      externalOrderId: orders.externalOrderId,
    })
    .from(integrationCallbacks)
    .innerJoin(
      tenantIntegrations,
      and(
        eq(tenantIntegrations.id, integrationCallbacks.integrationId),
        eq(tenantIntegrations.tenantId, integrationCallbacks.tenantId),
      ),
    )
    .innerJoin(
      orders,
      and(
        eq(orders.id, integrationCallbacks.orderId),
        eq(orders.tenantId, integrationCallbacks.tenantId),
      ),
    )
    .where(
      and(eq(integrationCallbacks.state, 'pending'), lte(integrationCallbacks.nextAttemptAt, now)),
    )
    .orderBy(integrationCallbacks.nextAttemptAt)
    .limit(BATCH)
    .all();

  const result = { sent: 0, failed: 0, retrying: 0 };
  for (const { callback, integration, externalOrderId } of due) {
    const attempts = callback.attempts + 1;
    const secret = await signingSecret(env, integration);
    let error: string | null = null;
    if (!integration.callbackUrl || secret === null || integration.status !== 'approved') {
      error = 'The connection has no callback address or is not connected';
    } else {
      const body = JSON.stringify({
        event: 'order.status',
        externalOrderId,
        status: callback.orderStatus,
        reason: callback.reason,
        at: callback.createdAt,
      });
      const ts = String(Math.floor(now / 1000));
      try {
        const response = await fetcher(integration.callbackUrl, {
          method: 'POST',
          headers: {
            'content-type': 'application/json',
            'x-dinegrid-timestamp': ts,
            'x-dinegrid-delivery': callback.id,
            'x-dinegrid-signature': `v1=${await hmacSha256Hex(secret, signedPayload(ts, body))}`,
          },
          body,
          signal: AbortSignal.timeout(TIMEOUT_MS),
        });
        if (!response.ok) error = `The partner answered ${response.status}`;
      } catch {
        error = 'The partner could not be reached';
      }
    }

    const where = and(
      eq(integrationCallbacks.id, callback.id),
      eq(integrationCallbacks.tenantId, callback.tenantId),
    );
    if (error === null) {
      result.sent++;
      await db
        .update(integrationCallbacks)
        .set({ state: 'sent', sentAt: now, attempts, lastError: null })
        .where(where);
      continue;
    }
    const giveUp = attempts >= MAX_ATTEMPTS || error.startsWith('The connection');
    if (giveUp) result.failed++;
    else result.retrying++;
    log(giveUp ? 'error' : 'warn', 'integration.callback_failed', {
      tenantId: callback.tenantId,
      integrationId: callback.integrationId,
      attempts,
    });
    await db.batch([
      db
        .update(integrationCallbacks)
        .set({
          state: giveUp ? 'failed' : 'pending',
          attempts,
          lastError: error,
          nextAttemptAt: now + backoffMs(attempts),
        })
        .where(where),
      db
        .update(tenantIntegrations)
        .set({ lastError: `Status report for an order: ${error}`.slice(0, 300), lastErrorAt: now })
        .where(
          and(
            eq(tenantIntegrations.id, callback.integrationId),
            eq(tenantIntegrations.tenantId, callback.tenantId),
          ),
        ),
    ]);
  }
  return result;
}
