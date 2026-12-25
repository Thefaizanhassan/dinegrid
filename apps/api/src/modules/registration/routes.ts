import {
  isReservedSlug,
  registerRestaurantSchema,
  slugAvailabilityQuerySchema,
  slugSchema,
} from '@dinegrid/shared';
import { Hono } from 'hono';
import { createDb } from '../../db/client';
import type { AppEnv } from '../../env';
import { registrationRequiresApproval } from '../../lib/config';
import * as rateLimit from '../../lib/rate-limit';
import { created, ok } from '../../lib/response';
import { assertHuman } from '../../lib/turnstile';
import { parseWith, readJson } from '../../lib/validation';
import { setSessionCookie } from '../auth/cookie';
import { linkBase, sessionMeta, toSessionUser } from '../auth/routes';
import { emailVerificationLink } from '../auth/verify';
import * as service from './service';

export const registrationRoutes = new Hono<AppEnv>()
  /**
   * Self-service sign-up. On success the owner is signed in (session cookie set) with the
   * new restaurant as the active tenant.
   */
  .post('/', async (c) => {
    const now = c.var.clock.now();
    const meta = sessionMeta(c);
    await rateLimit.enforce(
      c.env.DB,
      `register:ip:${meta.ip ?? 'unknown'}`,
      service.REGISTRATION_IP_RULE,
      now,
    );
    const input = await readJson(c, registerRestaurantSchema);
    await assertHuman(c.env, input.turnstileToken, meta.ip, { requestId: c.var.requestId });

    const result = await service.registerRestaurant(
      createDb(c.env.DB),
      input,
      {
        requiresApproval: registrationRequiresApproval(c.env),
        meta,
        requestId: c.var.requestId,
        linkBase: linkBase(c),
      },
      now,
    );

    setSessionCookie(c, result.token, result.session.absoluteExpiresAt, now);
    const { tenant, user, membership } = result;
    const verification = await emailVerificationLink(c.env, user, result.verifyUrl);
    c.header('Cache-Control', 'no-store');
    return created(c, {
      tenant: { id: tenant.id, slug: tenant.slug, name: tenant.name, status: tenant.status },
      user: toSessionUser({
        ...user,
        platformRole: null,
        emailVerified: false,
        mustVerifyEmail: true,
      }),
      membership: { id: membership.id, role: membership.role },
      verification,
    });
  })

  /** Lets the sign-up form say whether a slug can be used before submitting. */
  .get('/slug-availability', async (c) => {
    const now = c.var.clock.now();
    await rateLimit.enforce(
      c.env.DB,
      `slug-check:ip:${sessionMeta(c).ip ?? 'unknown'}`,
      service.SLUG_CHECK_IP_RULE,
      now,
    );
    const query = parseWith(slugAvailabilityQuerySchema, c.req.query());
    const parsed = slugSchema.safeParse(query.slug);
    const slug = query.slug.trim().toLowerCase();
    const result = await service.checkSlug(
      createDb(c.env.DB),
      slug,
      parsed.success
        ? { success: true }
        : {
            success: false,
            reserved: isReservedSlug(slug),
            message: parsed.error.issues[0]?.message ?? 'Invalid address',
          },
    );
    c.header('Cache-Control', 'no-store');
    return ok(c, result);
  });
