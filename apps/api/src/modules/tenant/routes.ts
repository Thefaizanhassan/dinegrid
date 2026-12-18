import { auditLogQuerySchema, planUpgradeSchema } from '@dinegrid/shared';
import { Hono } from 'hono';
import { createDb } from '../../db/client';
import type { AppEnv } from '../../env';
import { errors } from '../../lib/errors';
import { withoutUndefined } from '../../lib/object';
import { ok } from '../../lib/response';
import { parseWith, readJson } from '../../lib/validation';
import { authorize } from '../../middleware/permissions';
import { requireTenant, tenantContext, tenantDb } from '../../middleware/tenant';
import { auditActor } from '../audit/service';
import { listAuditLogs } from '../audit/service';
import { cancelUpgrade, requestUpgrade } from '../subscriptions/overrides';
import { entitlements, subscriptionView } from '../subscriptions/service';

/** Routes about the active restaurant itself. The tenant always comes from the session. */
export const tenantRoutes = new Hono<AppEnv>()
  /** Summary of the active restaurant and the caller's role in it. Works while pending/suspended. */
  .get('/', tenantContext({ allow: ['active', 'pending', 'suspended'] }), (c) => {
    const { tenant, membership } = requireTenant(c);
    c.header('Cache-Control', 'no-store');
    return ok(c, { tenant, membership });
  })

  /**
   * Plan, effective status, limits and usage. Also while pending or suspended, so the
   * owner can see why changes are blocked.
   */
  .get('/subscription', tenantContext({ allow: ['active', 'pending', 'suspended'] }), async (c) => {
    const ctx = requireTenant(c);
    authorize(ctx, 'subscription.view');
    const view = await subscriptionView(tenantDb(c), c.var.clock.now(), ctx.tenant.status);
    c.header('Cache-Control', 'no-store');
    return ok(c, view);
  })

  /**
   * The owner moves up a plan (D-217): at once during the trial, otherwise as a request the
   * Super Admin completes once payment is arranged.
   */
  .post('/subscription/upgrade', tenantContext(), async (c) => {
    const ctx = requireTenant(c);
    authorize(ctx, 'subscription.manage');
    const input = await readJson(c, planUpgradeSchema);
    const actor = auditActor(c);
    if (!actor.userId) throw errors.forbidden();
    const now = c.var.clock.now();
    const tdb = tenantDb(c);
    const result = await requestUpgrade(
      tdb,
      await entitlements(tdb, now, ctx.tenant.status),
      input,
      { ...actor, userId: actor.userId },
      now,
    );
    const view = await subscriptionView(tdb, now, ctx.tenant.status);
    return ok(c, { ...view, applied: result.applied });
  })

  .post('/subscription/upgrade/:requestId/cancel', tenantContext(), async (c) => {
    const ctx = requireTenant(c);
    authorize(ctx, 'subscription.manage');
    const actor = auditActor(c);
    if (!actor.userId) throw errors.forbidden();
    const now = c.var.clock.now();
    const tdb = tenantDb(c);
    await cancelUpgrade(tdb, c.req.param('requestId'), { ...actor, userId: actor.userId }, now);
    return ok(c, await subscriptionView(tdb, now, ctx.tenant.status));
  })

  /**
   * The restaurant's audit log. Entries are not split by outlet, so only members who
   * cover every outlet may read it.
   */
  .get('/audit-logs', tenantContext(), async (c) => {
    const ctx = requireTenant(c);
    authorize(ctx, 'audit.view');
    if (!ctx.membership.allBranches) throw errors.forbidden();
    const query = parseWith(auditLogQuerySchema, c.req.query());
    const { entries, names, nextCursor } = await listAuditLogs(
      createDb(c.env.DB),
      { ...withoutUndefined(query), limit: query.limit, tenantId: ctx.tenant.id },
      ctx.tenant.id,
    );
    c.header('Cache-Control', 'no-store');
    return ok(c, { entries, names }, { meta: { nextCursor } });
  });
