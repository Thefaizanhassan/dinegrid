import {
  setSubscriptionSchema,
  updatePlanSchema,
  listTenantsQuerySchema,
  platformAuditLogQuerySchema,
  suspendTenantSchema,
  tenantNoteSchema,
} from '@dinegrid/shared';
import { Hono } from 'hono';
import { createDb } from '../../db/client';
import type { AppEnv } from '../../env';
import { withoutUndefined } from '../../lib/object';
import { ok } from '../../lib/response';
import { parseWith, readJson } from '../../lib/validation';
import { superAdminRequired } from '../../middleware/auth';
import { auditActor, listAuditLogs } from '../audit/service';
import * as plans from '../plans/service';
import * as service from './service';

/** `/api/v1/platform`: Super Admin only. */
export const platformRoutes = new Hono<AppEnv>()
  .use('*', superAdminRequired)
  .use('*', async (c, next) => {
    await next();
    c.header('Cache-Control', 'no-store');
  })

  .get('/tenants', async (c) => {
    const query = parseWith(listTenantsQuerySchema, c.req.query());
    const { tenants, nextCursor } = await service.listTenants(createDb(c.env.DB), query);
    return ok(c, { tenants }, { meta: { nextCursor } });
  })

  .get('/tenants/:tenantId', async (c) => {
    const tenant = await service.getTenant(createDb(c.env.DB), c.req.param('tenantId'));
    return ok(c, { tenant });
  })

  .post('/tenants/:tenantId/approve', async (c) => {
    const { note } = await readJson(c, tenantNoteSchema);
    const tenant = await service.transitionTenant(
      createDb(c.env.DB),
      c.req.param('tenantId'),
      'approve',
      auditActor(c),
      c.var.clock.now(),
      note ? { note } : {},
    );
    return ok(c, { tenant });
  })

  .post('/tenants/:tenantId/suspend', async (c) => {
    const { reason } = await readJson(c, suspendTenantSchema);
    const tenant = await service.transitionTenant(
      createDb(c.env.DB),
      c.req.param('tenantId'),
      'suspend',
      auditActor(c),
      c.var.clock.now(),
      { reason },
    );
    return ok(c, { tenant });
  })

  .post('/tenants/:tenantId/reactivate', async (c) => {
    const { note } = await readJson(c, tenantNoteSchema);
    const tenant = await service.transitionTenant(
      createDb(c.env.DB),
      c.req.param('tenantId'),
      'reactivate',
      auditActor(c),
      c.var.clock.now(),
      note ? { note } : {},
    );
    return ok(c, { tenant });
  })

  .get('/tenants/:tenantId/subscription', async (c) => {
    const view = await service.getTenantSubscription(
      createDb(c.env.DB),
      c.req.param('tenantId'),
      c.var.clock.now(),
    );
    return ok(c, view);
  })

  .put('/tenants/:tenantId/subscription', async (c) => {
    const input = await readJson(c, setSubscriptionSchema);
    const view = await service.setTenantSubscription(
      createDb(c.env.DB),
      c.req.param('tenantId'),
      input,
      auditActor(c),
      c.var.clock.now(),
    );
    return ok(c, view);
  })

  .get('/plans', async (c) => {
    const list = await plans.listPlans(createDb(c.env.DB), { publicOnly: false });
    return ok(c, { plans: list });
  })

  .patch('/plans/:planId', async (c) => {
    const input = await readJson(c, updatePlanSchema);
    const plan = await plans.updatePlan(
      createDb(c.env.DB),
      c.req.param('planId'),
      input,
      auditActor(c),
      c.var.clock.now(),
    );
    return ok(c, { plan });
  })

  .get('/audit-logs', async (c) => {
    const query = parseWith(platformAuditLogQuerySchema, c.req.query());
    const { entries, nextCursor } = await listAuditLogs(createDb(c.env.DB), {
      ...withoutUndefined(query),
      limit: query.limit,
    });
    return ok(c, { entries }, { meta: { nextCursor } });
  });
