import { MEDIA_RULES, updateProfileSchema, type BrandingPurpose } from '@dinegrid/shared';
import { Hono, type Context } from 'hono';
import type { AppEnv } from '../../env';
import { errors } from '../../lib/errors';
import { readLimited } from '../../lib/images';
import { ok } from '../../lib/response';
import { readJson } from '../../lib/validation';
import { requireAuth } from '../../middleware/auth';
import { authorize } from '../../middleware/permissions';
import { requireTenant, tenantContext, tenantDb } from '../../middleware/tenant';
import { auditActor } from '../audit/service';
import * as service from './service';

async function upload(c: Context<AppEnv>, purpose: BrandingPurpose) {
  authorize(requireTenant(c), 'tenant.profile.manage');
  const max = MEDIA_RULES[purpose].maxBytes;
  if (Number(c.req.header('content-length') ?? '0') > max) {
    throw errors.payloadTooLarge(
      `Images for the ${purpose} must be at most ${max / (1024 * 1024)} MB`,
    );
  }
  const bytes = await readLimited(c.req.raw.body, max);
  if (!bytes)
    throw errors.payloadTooLarge(
      `Images for the ${purpose} must be at most ${max / (1024 * 1024)} MB`,
    );
  const profile = await service.setImage(
    tenantDb(c),
    c.env.MEDIA,
    purpose,
    c.req.header('content-type'),
    bytes,
    { ...auditActor(c), userId: requireAuth(c).user.id },
    c.var.clock.now(),
  );
  return ok(c, { profile });
}

async function remove(c: Context<AppEnv>, purpose: BrandingPurpose) {
  authorize(requireTenant(c), 'tenant.profile.manage');
  const profile = await service.removeImage(
    tenantDb(c),
    c.env.MEDIA,
    purpose,
    auditActor(c),
    c.var.clock.now(),
  );
  return ok(c, { profile });
}

/** `/api/v1/tenant/profile`: the restaurant's profile and branding. */
export const profileRoutes = new Hono<AppEnv>()
  .use('*', tenantContext())
  .use('*', async (c, next) => {
    await next();
    c.header('Cache-Control', 'no-store');
  })

  /** Every member may read it (staff screens show the restaurant's name and logo). */
  .get('/', async (c) => ok(c, { profile: await service.getProfile(tenantDb(c)) }))

  .patch('/', async (c) => {
    authorize(requireTenant(c), 'tenant.profile.manage');
    const input = await readJson(c, updateProfileSchema);
    const profile = await service.updateProfile(
      tenantDb(c),
      input,
      auditActor(c),
      c.var.clock.now(),
    );
    return ok(c, { profile });
  })

  /** Raw image body with Content-Type image/png, image/jpeg or image/webp. */
  .put('/logo', (c) => upload(c, 'logo'))
  .put('/banner', (c) => upload(c, 'banner'))
  .delete('/logo', (c) => remove(c, 'logo'))
  .delete('/banner', (c) => remove(c, 'banner'));
