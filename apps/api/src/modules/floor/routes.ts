import { Hono } from 'hono';
import type { AppEnv } from '../../env';
import { ok } from '../../lib/response';
import { requireTenant, tenantContext, tenantDb } from '../../middleware/tenant';
import * as service from './service';

/** `/api/v1/tenant/branches/:branchId/floor`: the floor view with every table's status (Task 3.5). */
export const floorRoutes = new Hono<AppEnv>()
  .use('/branches/:branchId/floor', tenantContext())
  .get('/branches/:branchId/floor', async (c) => {
    const floor = await service.floorView(
      tenantDb(c),
      requireTenant(c),
      c.req.param('branchId'),
      c.var.clock.now(),
    );
    c.header('Cache-Control', 'no-store');
    return ok(c, { floor });
  });
