import { Hono } from 'hono';
import type { AppEnv } from '../../env';
import { ok } from '../../lib/response';
import { requireTenant, tenantContext } from '../../middleware/tenant';

/** Routes about the active restaurant itself. The tenant always comes from the session. */
export const tenantRoutes = new Hono<AppEnv>()
  /** Summary of the active restaurant and the caller's role in it. Works while pending/suspended. */
  .get('/', tenantContext({ allow: ['active', 'pending', 'suspended'] }), (c) => {
    const { tenant, membership } = requireTenant(c);
    c.header('Cache-Control', 'no-store');
    return ok(c, { tenant, membership });
  });
