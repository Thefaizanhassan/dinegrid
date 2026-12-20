import {
  changePasswordSchema,
  loginSchema,
  passwordResetSchema,
  switchTenantSchema,
  type SessionUser,
} from '@dinegrid/shared';
import type { Context } from 'hono';
import { Hono } from 'hono';
import { createDb } from '../../db/client';
import type { AppEnv, AuthContext } from '../../env';
import { ok } from '../../lib/response';
import { readJson } from '../../lib/validation';
import { requireAuth } from '../../middleware/auth';
import { clearSessionCookie, setSessionCookie } from './cookie';
import { auditActor } from '../audit/service';
import * as tenancy from '../tenancy/service';
import * as service from './service';
import { resetPassword } from './reset';
import type { SessionMeta } from './sessions';

export function sessionMeta(c: Context): SessionMeta {
  return {
    ip: c.req.header('cf-connecting-ip') ?? null,
    userAgent: c.req.header('user-agent') ?? null,
  };
}

export function toSessionUser(user: AuthContext['user']): SessionUser {
  return {
    id: user.id,
    email: user.email,
    displayName: user.displayName,
    phoneE164: user.phoneE164,
    platformRole: user.platformRole,
  };
}

export const authRoutes = new Hono<AppEnv>()
  .post('/login', async (c) => {
    const input = await readJson(c, loginSchema);
    const now = c.var.clock.now();
    const { token, session, user } = await service.login(
      createDb(c.env.DB),
      c.env.DB,
      input,
      sessionMeta(c),
      now,
      c.var.requestId,
    );
    setSessionCookie(c, token, session.absoluteExpiresAt, now);
    return ok(c, { user: toSessionUser(user) });
  })

  .post('/logout', async (c) => {
    await service.logout(createDb(c.env.DB), c.var.auth, c.var.clock.now());
    clearSessionCookie(c);
    return ok(c, { signedOut: true });
  })

  .get('/me', async (c) => {
    const auth = requireAuth(c);
    const memberships = await tenancy.usableMemberships(createDb(c.env.DB), auth.user.id);
    // A session pointing at a tenant the user can no longer use reports no active tenant.
    const activeTenantId = memberships.some((m) => m.tenantId === auth.session.activeTenantId)
      ? auth.session.activeTenantId
      : null;
    c.header('Cache-Control', 'no-store');
    return ok(c, {
      user: toSessionUser(auth.user),
      session: { expiresAt: Math.min(auth.session.idleExpiresAt, auth.session.absoluteExpiresAt) },
      activeTenantId,
      memberships: memberships.map(tenancy.toSummary),
    });
  })

  /** Chooses the restaurant this session works in (must be one of the user's memberships). */
  .post('/switch-tenant', async (c) => {
    const auth = requireAuth(c);
    const { tenantId } = await readJson(c, switchTenantSchema);
    const membership = await tenancy.switchTenant(createDb(c.env.DB), auth, tenantId);
    return ok(c, { activeTenantId: tenantId, membership });
  })

  // From a reset link a Super Admin made (D-205). Public: the link's token is the proof.
  .post('/reset-password', async (c) => {
    const input = await readJson(c, passwordResetSchema);
    await resetPassword(
      createDb(c.env.DB),
      c.env.DB,
      input,
      { ip: sessionMeta(c).ip, requestId: auditActor(c).requestId },
      c.var.clock.now(),
    );
    return ok(c, { reset: true });
  })

  .post('/change-password', async (c) => {
    const auth = requireAuth(c);
    const input = await readJson(c, changePasswordSchema);
    await service.changePassword(createDb(c.env.DB), auth, input, c.var.clock.now(), auditActor(c));
    return ok(c, { changed: true });
  });
