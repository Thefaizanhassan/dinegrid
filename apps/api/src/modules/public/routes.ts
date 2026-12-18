import { Hono, type Context } from 'hono';
import { createDb } from '../../db/client';
import type { AppEnv } from '../../env';
import * as rateLimit from '../../lib/rate-limit';
import { ok } from '../../lib/response';
import { sessionMeta } from '../auth/routes';
import * as service from './service';

/** One allowance per IP address for every QR look-up (table and menu). */
async function limitLookups(c: Context<AppEnv>) {
  await rateLimit.enforce(
    c.env.DB,
    `qr-lookup:ip:${sessionMeta(c).ip ?? 'unknown'}`,
    service.QR_LOOKUP_IP_RULE,
    c.var.clock.now(),
  );
  // A table can be archived, its code regenerated or an item sold out at any time.
  c.header('Cache-Control', 'no-store');
}

/**
 * `/api/v1/public`: what guests reach without signing in. Task 2.1: the table behind a QR
 * code; Task 2.6: the menu of that table's outlet.
 */
export const publicRoutes = new Hono<AppEnv>()
  .get('/tables/:token', async (c) => {
    await limitLookups(c);
    return ok(c, await service.resolveTable(createDb(c.env.DB), c.req.param('token')));
  })
  .get('/tables/:token/menu', async (c) => {
    await limitLookups(c);
    const menu = await service.tableMenu(createDb(c.env.DB), c.req.param('token'));
    return ok(c, { menu });
  });
