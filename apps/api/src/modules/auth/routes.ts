import { changePasswordSchema, loginSchema, type SessionUser } from '@dinegrid/shared';
import type { Context } from 'hono';
import { Hono } from 'hono';
import { createDb } from '../../db/client';
import type { AppEnv, AuthContext } from '../../env';
import { ok } from '../../lib/response';
import { readJson } from '../../lib/validation';
import { requireAuth } from '../../middleware/auth';
import { clearSessionCookie, setSessionCookie } from './cookie';
import * as service from './service';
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
    );
    setSessionCookie(c, token, session.absoluteExpiresAt, now);
    return ok(c, { user: toSessionUser(user) });
  })

  .post('/logout', async (c) => {
    await service.logout(createDb(c.env.DB), c.var.auth, c.var.clock.now());
    clearSessionCookie(c);
    return ok(c, { signedOut: true });
  })

  .get('/me', (c) => {
    const auth = requireAuth(c);
    c.header('Cache-Control', 'no-store');
    return ok(c, {
      user: toSessionUser(auth.user),
      session: { expiresAt: Math.min(auth.session.idleExpiresAt, auth.session.absoluteExpiresAt) },
    });
  })

  .post('/change-password', async (c) => {
    const auth = requireAuth(c);
    const input = await readJson(c, changePasswordSchema);
    await service.changePassword(createDb(c.env.DB), auth, input, c.var.clock.now());
    return ok(c, { changed: true });
  });
