import { Hono } from 'hono';
import { createDb } from '../../db/client';
import type { AppEnv } from '../../env';
import * as rateLimit from '../../lib/rate-limit';
import { ok } from '../../lib/response';
import { sessionMeta } from '../auth/routes';
import * as service from './service';

/** `/api/v1/public`: what guests reach without signing in (Task 2.1: QR look-up). */
export const publicRoutes = new Hono<AppEnv>().get('/tables/:token', async (c) => {
  const now = c.var.clock.now();
  await rateLimit.enforce(
    c.env.DB,
    `qr-lookup:ip:${sessionMeta(c).ip ?? 'unknown'}`,
    service.QR_LOOKUP_IP_RULE,
    now,
  );
  const table = await service.resolveTable(createDb(c.env.DB), c.req.param('token'));
  // A table can be archived or its code regenerated at any time: never cache.
  c.header('Cache-Control', 'no-store');
  return ok(c, table);
});
