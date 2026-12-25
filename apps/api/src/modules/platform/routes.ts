import {
  clearTenantSchema,
  deleteOutletSchema,
  createResetLinkSchema,
  limitOverrideSchema,
  planRequestDecisionSchema,
  priceOverrideSchema,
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
import { clearTenant, deleteTenant, refuseClosed } from './clear';
import { deleteOutlet } from './delete-outlet';
import * as service from './service';
import { pendingPlanRequests } from '../subscriptions/admin';
import * as overrides from '../subscriptions/overrides';
import * as growth from './insights';
import { createResetLink } from '../auth/reset';
import { linkBase } from '../auth/routes';
import { requireAuth } from '../../middleware/auth';

/** `/api/v1/platform`: Super Admin only. */
export const platformRoutes = new Hono<AppEnv>()
  .use('*', superAdminRequired)
  .use('*', async (c, next) => {
    await next();
    c.header('Cache-Control', 'no-store');
  })

  // A closed restaurant keeps no data: nothing may be written to it again, only cleared or
  // deleted.
  .use('/tenants/:tenantId/*', async (c, next) => {
    if (c.req.method !== 'GET' && !/\/tenants\/[^/]+\/(clear|delete)$/.test(c.req.path)) {
      await refuseClosed(createDb(c.env.DB), c.req.param('tenantId'));
    }
    await next();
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

  .get('/tenants/:tenantId/orders/:orderId', async (c) => {
    const order = await service.tenantOrder(
      createDb(c.env.DB),
      c.req.param('tenantId'),
      c.req.param('orderId'),
    );
    c.header('Cache-Control', 'no-store');
    return ok(c, { order });
  })

  .get('/insights', async (c) => {
    const insights = await growth.platformInsights(createDb(c.env.DB), c.var.clock.now());
    c.header('Cache-Control', 'no-store');
    return ok(c, { insights });
  })

  .get('/tenants/:tenantId/insights', async (c) => {
    const insights = await growth.tenantInsights(
      createDb(c.env.DB),
      c.req.param('tenantId'),
      c.var.clock.now(),
    );
    c.header('Cache-Control', 'no-store');
    return ok(c, { insights });
  })

  .post('/tenants/:tenantId/password-reset-links', async (c) => {
    const { userId } = await readJson(c, createResetLinkSchema);
    const admin = requireAuth(c).user.id;
    const link = await createResetLink(
      createDb(c.env.DB),
      c.env,
      { ...auditActor(c), userId: admin },
      c.req.param('tenantId'),
      userId,
      linkBase(c),
      c.var.clock.now(),
    );
    c.header('Cache-Control', 'no-store');
    return ok(c, { link }, { status: 201 });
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

  .post('/tenants/:tenantId/clear', async (c) => {
    const input = await readJson(c, clearTenantSchema);
    const db = createDb(c.env.DB);
    const id = c.req.param('tenantId');
    await clearTenant(db, c.env.MEDIA, id, input, auditActor(c), c.var.clock.now());
    return ok(c, { tenant: await service.getTenant(db, id) });
  })

  /** Deletes the restaurant itself (D-250). `deleted: false`: call again to carry on. */
  .post('/tenants/:tenantId/delete', async (c) => {
    const input = await readJson(c, clearTenantSchema);
    const id = c.req.param('tenantId');
    const now = c.var.clock.now();
    const db = createDb(c.env.DB);
    return ok(c, { deleted: await deleteTenant(db, c.env.MEDIA, id, input, auditActor(c), now) });
  })

  /** Deletes one outlet and what belongs to it (D-251); the same `deleted: false`. */
  .post('/tenants/:tenantId/branches/:branchId/delete', async (c) => {
    const input = await readJson(c, deleteOutletSchema);
    const { tenantId, branchId } = c.req.param();
    const now = c.var.clock.now();
    const db = createDb(c.env.DB);
    return ok(c, {
      deleted: await deleteOutlet(db, tenantId, branchId, input, auditActor(c), now),
    });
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

  /** A restaurant's own price, limits and plan requests (D-217). */
  .post('/tenants/:tenantId/subscription/prices', async (c) => {
    const input = await readJson(c, priceOverrideSchema);
    const db = createDb(c.env.DB);
    const now = c.var.clock.now();
    await overrides.setPrice(db, c.req.param('tenantId'), input, auditActor(c), now);
    return ok(c, await service.getTenantSubscription(db, c.req.param('tenantId'), now));
  })

  .put('/tenants/:tenantId/subscription/limits', async (c) => {
    const input = await readJson(c, limitOverrideSchema);
    const db = createDb(c.env.DB);
    const now = c.var.clock.now();
    await overrides.setLimit(db, c.req.param('tenantId'), input, auditActor(c), now);
    return ok(c, await service.getTenantSubscription(db, c.req.param('tenantId'), now));
  })

  .post('/tenants/:tenantId/subscription/requests/:requestId/decision', async (c) => {
    const input = await readJson(c, planRequestDecisionSchema);
    const db = createDb(c.env.DB);
    const now = c.var.clock.now();
    await overrides.decideUpgrade(
      db,
      c.req.param('tenantId'),
      c.req.param('requestId'),
      input,
      auditActor(c),
      now,
    );
    return ok(c, await service.getTenantSubscription(db, c.req.param('tenantId'), now));
  })

  .get('/plan-requests', async (c) => {
    c.header('Cache-Control', 'no-store');
    return ok(c, { requests: await pendingPlanRequests(createDb(c.env.DB)) });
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
    const { entries, names, nextCursor } = await listAuditLogs(createDb(c.env.DB), {
      ...withoutUndefined(query),
      limit: query.limit,
    });
    return ok(c, { entries, names }, { meta: { nextCursor } });
  });
