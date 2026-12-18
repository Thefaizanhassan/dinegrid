import { Hono } from 'hono';
import type { AppEnv } from '../../env';
import { ok } from '../../lib/response';
import { requireTenant, tenantContext, tenantDb } from '../../middleware/tenant';
import { tenantDashboard } from './service';

/** `/api/v1/tenant/dashboard`: today at a glance, for every member. */
export const insightsRoutes = new Hono<AppEnv>()
  .use('/dashboard', tenantContext())
  .get('/dashboard', async (c) => {
    const view = await tenantDashboard(tenantDb(c), requireTenant(c), c.var.clock.now());
    c.header('Cache-Control', 'no-store');
    return ok(c, view);
  });
