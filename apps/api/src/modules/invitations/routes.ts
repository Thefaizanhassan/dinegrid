import { acceptInvitationSchema, invitationLookupSchema } from '@dinegrid/shared';
import { Hono } from 'hono';
import { createDb } from '../../db/client';
import type { AppEnv } from '../../env';
import * as rateLimit from '../../lib/rate-limit';
import { ok } from '../../lib/response';
import { readJson } from '../../lib/validation';
import { setSessionCookie } from '../auth/cookie';
import { sessionMeta } from '../auth/routes';
import * as service from './service';

/** `/api/v1/invitations`: public endpoints used by the accept-invitation page. */
export const invitationRoutes = new Hono<AppEnv>()
  // POST (not GET) so the token never appears in a URL.
  .post('/lookup', async (c) => {
    const now = c.var.clock.now();
    await rateLimit.enforce(
      c.env.DB,
      `invitation:ip:${sessionMeta(c).ip ?? 'unknown'}`,
      service.INVITATION_TOKEN_IP_RULE,
      now,
    );
    const { token } = await readJson(c, invitationLookupSchema);
    c.header('Cache-Control', 'no-store');
    return ok(c, await service.lookup(createDb(c.env.DB), token, now));
  })

  .post('/accept', async (c) => {
    const now = c.var.clock.now();
    const meta = sessionMeta(c);
    await rateLimit.enforce(
      c.env.DB,
      `invitation:ip:${meta.ip ?? 'unknown'}`,
      service.INVITATION_TOKEN_IP_RULE,
      now,
    );
    const input = await readJson(c, acceptInvitationSchema);
    const result = await service.accept(
      createDb(c.env.DB),
      c.var.auth,
      input,
      meta,
      now,
      c.var.requestId,
    );
    if (result.session) {
      setSessionCookie(c, result.session.token, result.session.session.absoluteExpiresAt, now);
    }
    c.header('Cache-Control', 'no-store');
    return ok(c, { tenant: result.tenant, membership: result.membership });
  });
