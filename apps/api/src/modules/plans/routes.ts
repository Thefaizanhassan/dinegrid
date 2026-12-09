import { Hono } from 'hono';
import { createDb } from '../../db/client';
import type { AppEnv } from '../../env';
import { ok } from '../../lib/response';
import { listPlans } from './service';

/** `/api/v1/plans`: the public price list (used by the sign-up page). */
export const planRoutes = new Hono<AppEnv>().get('/', async (c) => {
  const plans = await listPlans(createDb(c.env.DB), { publicOnly: true });
  c.header('Cache-Control', 'public, max-age=300');
  return ok(c, { plans });
});
