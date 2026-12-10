import { Hono, type Context } from 'hono';
import { createDb } from '../../db/client';
import type { AppEnv } from '../../env';
import { errors } from '../../lib/errors';
import * as rateLimit from '../../lib/rate-limit';
import { HOUR_MS, MINUTE_MS } from '../../lib/time';
import { isAllowedOrigin } from '../../middleware/csrf';
import { requireTenant, tenantContext, tenantDb } from '../../middleware/tenant';
import { sessionMeta } from '../auth/routes';
import { readGuestCookie } from '../dining/cookie';
import { requireActive } from '../dining/service';
import { activeBranch } from '../tables/service';
import { CONNECTION_HEADER, type HubConnection } from './hubs';

/** A live connection lasts this long; then the hub closes it and the screen reconnects. */
export const STAFF_CONNECTION_MAX_AGE_MS = 30 * MINUTE_MS;
export const GUEST_CONNECTION_MAX_AGE_MS = 30 * MINUTE_MS;
/** New live connections per IP address (staff and guests on one restaurant Wi-Fi share it). */
export const REALTIME_CONNECT_RULE = { limit: 1200, windowMs: HOUR_MS };

/**
 * `/api/v1/realtime`: WebSocket connections for live updates (Task 3.1). The Worker checks
 * who is connecting exactly as for the matching API (the staff session and outlet scope,
 * or the guest's place at a table), then hands the connection to the right hub.
 */
export const realtimeRoutes = new Hono<AppEnv>()
  .use('/branches/:branchId', tenantContext())

  /** Staff screens of one outlet: needs `branch.view` there. */
  .get('/branches/:branchId', async (c) => {
    requireUpgrade(c);
    const branchId = c.req.param('branchId');
    const ctx = requireTenant(c);
    await activeBranch(tenantDb(c), ctx, branchId, 'branch.view');
    const now = c.var.clock.now();
    await rateLimit.enforce(c.env.DB, connectKey(c), REALTIME_CONNECT_RULE, now);
    return connect(c.env.BRANCH_HUB.getByName(branchId), {
      kind: 'staff',
      membershipId: ctx.membership.id,
      connectedAt: now,
      expiresAt: now + STAFF_CONNECTION_MAX_AGE_MS,
    });
  })

  /** A guest's phone: the sitting of the table it has joined (from the guest cookie). */
  .get('/guest', async (c) => {
    requireUpgrade(c);
    const now = c.var.clock.now();
    const row = await requireActive(createDb(c.env.DB), readGuestCookie(c), now);
    await rateLimit.enforce(c.env.DB, connectKey(c), REALTIME_CONNECT_RULE, now);
    return connect(c.env.DINING_SESSION_HUB.getByName(row.dining.id), {
      kind: 'guest',
      guestSessionId: row.guest.id,
      connectedAt: now,
      expiresAt: Math.min(now + GUEST_CONNECTION_MAX_AGE_MS, row.guest.expiresAt),
    });
  });

/**
 * Only WebSocket upgrades, and only from this site (or ALLOWED_ORIGINS): browsers send
 * cookies with WebSocket requests from any page, so the Origin check blocks a foreign page
 * from opening a live connection with a visitor's session (cross-site WebSocket hijacking).
 */
function requireUpgrade(c: Context<AppEnv>) {
  if (c.req.header('upgrade')?.toLowerCase() !== 'websocket') {
    throw errors.badRequest('This address takes a live (WebSocket) connection');
  }
  const origin = c.req.header('origin');
  if (origin !== undefined && !isAllowedOrigin(c, origin)) {
    throw errors.forbidden('Cross-site request blocked');
  }
}

const connectKey = (c: Context<AppEnv>) => `realtime:ip:${sessionMeta(c).ip ?? 'unknown'}`;

/** Hands the connection to the hub; the request is built here, never forwarded. */
async function connect(
  hub: { fetch: (request: Request) => Promise<Response> },
  connection: HubConnection,
): Promise<Response> {
  const res = await hub.fetch(
    new Request('https://hub.internal/connect', {
      headers: { Upgrade: 'websocket', [CONNECTION_HEADER]: JSON.stringify(connection) },
    }),
  );
  if (res.status === 429) throw errors.rateLimited(60);
  if (res.status !== 101 || !res.webSocket) {
    throw errors.serviceUnavailable('Live updates are not available right now');
  }
  return new Response(null, { status: 101, webSocket: res.webSocket });
}
