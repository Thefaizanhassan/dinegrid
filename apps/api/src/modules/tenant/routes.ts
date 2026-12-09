import { auditLogQuerySchema } from '@dinegrid/shared';
import { Hono } from 'hono';
import { createDb } from '../../db/client';
import type { AppEnv } from '../../env';
import { errors } from '../../lib/errors';
import { withoutUndefined } from '../../lib/object';
import { ok } from '../../lib/response';
import { parseWith } from '../../lib/validation';
import { authorize } from '../../middleware/permissions';
import { requireTenant, tenantContext } from '../../middleware/tenant';
import { listAuditLogs } from '../audit/service';

/** Routes about the active restaurant itself. The tenant always comes from the session. */
export const tenantRoutes = new Hono<AppEnv>()
  /** Summary of the active restaurant and the caller's role in it. Works while pending/suspended. */
  .get('/', tenantContext({ allow: ['active', 'pending', 'suspended'] }), (c) => {
    const { tenant, membership } = requireTenant(c);
    c.header('Cache-Control', 'no-store');
    return ok(c, { tenant, membership });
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
    const { entries, nextCursor } = await listAuditLogs(createDb(c.env.DB), {
      ...withoutUndefined(query),
      limit: query.limit,
      tenantId: ctx.tenant.id,
    });
    c.header('Cache-Control', 'no-store');
    return ok(c, { entries }, { meta: { nextCursor } });
  });
