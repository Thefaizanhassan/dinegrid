import type { Context } from 'hono';
import { createMiddleware } from 'hono/factory';
import type { AppEnv } from '../env';
import { errors } from '../lib/errors';

const SAFE_METHODS = new Set(['GET', 'HEAD', 'OPTIONS']);

/**
 * Cross-site request forgery guard for cookie-authenticated requests.
 *
 * The app is same-origin (the Worker serves both the UI and /api) and session cookies are
 * SameSite=Lax. In addition, every state-changing request that carries an Origin header must
 * come from this site's origin or one listed in ALLOWED_ORIGINS (e.g. the Vite dev server).
 * Browsers always send Origin on cross-site POST/PUT/PATCH/DELETE; requests without one come
 * from non-browser clients, which do not send our cookies automatically.
 * JSON-only bodies (see readJson) are a second layer: HTML forms cannot send them.
 */
export const csrfMiddleware = createMiddleware<AppEnv>(async (c, next) => {
  if (!SAFE_METHODS.has(c.req.method)) {
    const origin = c.req.header('origin');
    const crossSite = c.req.header('sec-fetch-site') === 'cross-site';
    if (origin !== undefined || crossSite) {
      if (origin === undefined || !isAllowedOrigin(c, origin)) {
        throw errors.forbidden('Cross-site request blocked');
      }
    }
  }
  await next();
});

/** This site's own origin, or one listed in ALLOWED_ORIGINS (e.g. the Vite dev server). */
export function isAllowedOrigin(c: Context<AppEnv>, origin: string): boolean {
  const allowed = new Set(
    (c.env.ALLOWED_ORIGINS ?? '')
      .split(',')
      .map((o) => o.trim())
      .filter(Boolean),
  );
  allowed.add(new URL(c.req.url).origin);
  return allowed.has(origin);
}
