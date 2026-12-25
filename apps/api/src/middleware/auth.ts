import { createMiddleware } from 'hono/factory';
import { createDb } from '../db/client';
import type { AppEnv, AuthContext } from '../env';
import { errors } from '../lib/errors';
import { clearSessionCookie, readSessionCookie } from '../modules/auth/cookie';
import { resolveSession } from '../modules/auth/sessions';

/**
 * Resolves the session cookie (if any) into `c.var.auth`. Never rejects a request by
 * itself: routes decide with requireAuth / requireSuperAdmin. A cookie that no longer
 * maps to a valid session is cleared.
 */
export const sessionMiddleware = createMiddleware<AppEnv>(async (c, next) => {
  const token = readSessionCookie(c);
  if (token) {
    const auth = await resolveSession(createDb(c.env.DB), token, c.var.clock.now());
    if (auth) {
      c.set('auth', auth);
    } else {
      clearSessionCookie(c);
    }
  }
  await next();
});

/** Returns the signed-in user's context or throws 401. */
export function requireAuth(c: { var: { auth: AuthContext | undefined } }): AuthContext {
  if (!c.var.auth) throw errors.unauthenticated();
  return c.var.auth;
}

/** Route middleware: only signed-in users may continue. */
export const authRequired = createMiddleware<AppEnv>(async (c, next) => {
  requireAuth(c);
  await next();
});

/** Route middleware: only the platform's Super Admins may continue. */
export const superAdminRequired = createMiddleware<AppEnv>(async (c, next) => {
  const auth = requireAuth(c);
  if (auth.user.platformRole !== 'super_admin') throw errors.forbidden();
  if (auth.user.mustVerifyEmail) throw errors.emailNotVerified();
  await next();
});
