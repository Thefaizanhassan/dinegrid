import { createMiddleware } from 'hono/factory';
import type { AppEnv } from '../env';
import { newId } from '../lib/id';

export const REQUEST_ID_HEADER = 'X-Request-Id';

/**
 * Gives every request a server-generated id (UUIDv7), exposed as `c.get('requestId')`,
 * returned in the `X-Request-Id` response header and included in error bodies and logs.
 *
 * A client-supplied `X-Request-Id` is deliberately ignored, so clients cannot plant or
 * reuse ids in our logs. Cloudflare's own `cf-ray` is logged alongside for edge tracing.
 */
export const requestIdMiddleware = createMiddleware<AppEnv>(async (c, next) => {
  const id = newId();
  c.set('requestId', id);
  c.header(REQUEST_ID_HEADER, id);
  await next();
});
