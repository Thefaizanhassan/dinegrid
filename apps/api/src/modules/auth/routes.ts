import {
  changeEmailSchema,
  changePasswordSchema,
  forgotPasswordSchema,
  loginSchema,
  passwordResetSchema,
  switchTenantSchema,
  verifyEmailSchema,
  type SessionUser,
} from '@dinegrid/shared';
import type { Context } from 'hono';
import { Hono } from 'hono';
import { createDb } from '../../db/client';
import type { AppEnv, AuthContext } from '../../env';
import { appBaseUrl } from '../../lib/config';
import { ok } from '../../lib/response';
import { readJson } from '../../lib/validation';
import { requireAuth } from '../../middleware/auth';
import { clearSessionCookie, setSessionCookie } from './cookie';
import { auditActor } from '../audit/service';
import * as tenancy from '../tenancy/service';
import { ownsRestaurant } from './repo';
import * as service from './service';
import { mustVerifyEmail } from './sessions';
import { requestPasswordReset, resetPassword } from './reset';
import * as verify from './verify';
import type { SessionMeta } from './sessions';

export function sessionMeta(c: Context): SessionMeta {
  return {
    ip: c.req.header('cf-connecting-ip') ?? null,
    userAgent: c.req.header('user-agent') ?? null,
  };
}

/** Base of links this request sends out (verification, reset, invitations). */
export function linkBase(c: Context<AppEnv>): string {
  return appBaseUrl(c.env, { origin: c.req.header('origin'), url: c.req.url });
}

function meta(c: Context<AppEnv>) {
  return { ip: sessionMeta(c).ip, requestId: auditActor(c).requestId };
}

export function toSessionUser(user: AuthContext['user']): SessionUser {
  return {
    id: user.id,
    email: user.email,
    displayName: user.displayName,
    phoneE164: user.phoneE164,
    platformRole: user.platformRole,
    emailVerified: user.emailVerified,
    mustVerifyEmail: user.mustVerifyEmail,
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
    return ok(c, {
      user: toSessionUser({
        ...user,
        emailVerified: user.emailVerifiedAt !== null,
        mustVerifyEmail: mustVerifyEmail({
          ...user,
          ownsRestaurant: await ownsRestaurant(createDb(c.env.DB), user.id),
        }),
      }),
    });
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
    await resetPassword(createDb(c.env.DB), c.env.DB, input, meta(c), c.var.clock.now());
    return ok(c, { reset: true });
  })

  /**
   * "Forgot password?" (D-227). The same answer whether or not the address has an account,
   * so it cannot be used to find out who uses DineGrid.
   */
  .post('/forgot-password', async (c) => {
    const input = await readJson(c, forgotPasswordSchema);
    const result = await requestPasswordReset(
      createDb(c.env.DB),
      c.env.DB,
      c.env,
      input.email,
      meta(c),
      linkBase(c),
      c.var.clock.now(),
    );
    c.header('Cache-Control', 'no-store');
    return ok(c, { requested: true, ...result });
  })

  // Email verification (D-227): the link's token is the proof, so this one is public.
  .post('/verify-email', async (c) => {
    const { token } = await readJson(c, verifyEmailSchema);
    const result = await verify.verifyEmail(
      createDb(c.env.DB),
      c.env.DB,
      token,
      meta(c),
      c.var.clock.now(),
    );
    return ok(c, { verified: true, email: result.email });
  })

  .post('/resend-verification', async (c) => {
    const auth = requireAuth(c);
    const sent = await verify.resendVerification(
      createDb(c.env.DB),
      c.env.DB,
      c.env,
      auth,
      linkBase(c),
      c.var.clock.now(),
    );
    c.header('Cache-Control', 'no-store');
    return ok(c, sent);
  })

  .post('/change-email', async (c) => {
    const auth = requireAuth(c);
    const input = await readJson(c, changeEmailSchema);
    const result = await verify.changeUnverifiedEmail(
      createDb(c.env.DB),
      c.env.DB,
      c.env,
      auth,
      input,
      meta(c),
      linkBase(c),
      c.var.clock.now(),
    );
    c.header('Cache-Control', 'no-store');
    return ok(c, result);
  })

  .post('/change-password', async (c) => {
    const auth = requireAuth(c);
    const input = await readJson(c, changePasswordSchema);
    await service.changePassword(createDb(c.env.DB), auth, input, c.var.clock.now(), auditActor(c));
    return ok(c, { changed: true });
  });
