import { reportQuerySchema, runningCostSchema, updateRunningCostSchema } from '@dinegrid/shared';
import { Hono, type Context } from 'hono';
import type { AppEnv } from '../../env';
import { created, ok } from '../../lib/response';
import { parseWith, readJson } from '../../lib/validation';
import { requireTenant, tenantContext, tenantDb } from '../../middleware/tenant';
import { auditActor } from '../audit/service';
import * as service from './service';

/** Tenant, who asks, the period and outlet, and the time: what every report needs. */
const asked = (c: Context<AppEnv>) =>
  [
    tenantDb(c),
    requireTenant(c),
    parseWith(reportQuerySchema, c.req.query()),
    c.var.clock.now(),
  ] as const;
const who = (c: Context<AppEnv>) => [tenantDb(c), requireTenant(c)] as const;

/** Reports and running costs, mounted at `/api/v1/tenant` (D-240, D-241). */
export const reportRoutes = new Hono<AppEnv>()
  .use('/reports', tenantContext())
  .use('/reports/*', tenantContext())
  .use('/running-costs', tenantContext())
  .use('/running-costs/*', tenantContext())
  .get('/reports', async (c) => {
    c.header('Cache-Control', 'no-store');
    return ok(c, await service.reportOptions(...who(c), c.var.clock.now()));
  })
  .get('/reports/sales', async (c) => {
    c.header('Cache-Control', 'no-store');
    return ok(c, await service.salesReport(...asked(c)));
  })
  .get('/reports/profit', async (c) => {
    c.header('Cache-Control', 'no-store');
    return ok(c, await service.profitReport(...asked(c)));
  })
  .get('/reports/operations', async (c) => {
    c.header('Cache-Control', 'no-store');
    return ok(c, await service.operationsReport(...asked(c)));
  })
  .get('/reports/staff', async (c) => {
    c.header('Cache-Control', 'no-store');
    return ok(c, await service.staffReport(...asked(c)));
  })

  .get('/running-costs', async (c) => {
    c.header('Cache-Control', 'no-store');
    return ok(c, { costs: await service.listRunningCosts(...who(c), c.var.clock.now()) });
  })
  .post('/running-costs', async (c) => {
    const input = await readJson(c, runningCostSchema);
    const now = c.var.clock.now();
    return created(c, { cost: await service.addRunningCost(...who(c), input, now, auditActor(c)) });
  })
  .put('/running-costs/:id', async (c) => {
    const input = await readJson(c, updateRunningCostSchema);
    const id = c.req.param('id');
    const now = c.var.clock.now();
    return ok(c, {
      cost: await service.updateRunningCost(...who(c), id, input, now, auditActor(c)),
    });
  })
  .delete('/running-costs/:id', async (c) => {
    const id = c.req.param('id');
    await service.deleteRunningCost(...who(c), id, c.var.clock.now(), auditActor(c));
    return ok(c, {});
  });
