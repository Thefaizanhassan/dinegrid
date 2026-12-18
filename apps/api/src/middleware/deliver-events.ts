import { createMiddleware } from 'hono/factory';
import type { AppEnv } from '../env';
import { log } from '../lib/log';
import { deliverDue } from '../modules/realtime/delivery';

const READS = new Set(['GET', 'HEAD', 'OPTIONS']);

/**
 * After a successful change, delivers due outbox events (Task 3.1) without delaying the
 * response (`waitUntil`). Running after every successful write, rather than in each
 * service, means no change that wrote an event can forget to send it; what fails here is
 * retried by the minute sweep. Without an execution context (route tests) the delivery is
 * awaited instead, so tests see its effect.
 */
export const deliverEventsMiddleware = createMiddleware<AppEnv>(async (c, next) => {
  await next();
  if (READS.has(c.req.method) || c.res.status >= 400) return;
  const task = deliverDue(c.env, c.var.clock.now()).catch((error: unknown) => {
    log('error', 'Outbox delivery failed', { error, requestId: c.var.requestId });
  });
  let ctx: { waitUntil: (promise: Promise<unknown>) => void } | undefined;
  try {
    ctx = c.executionCtx;
  } catch {
    ctx = undefined;
  }
  if (ctx) ctx.waitUntil(task);
  else await task;
});
