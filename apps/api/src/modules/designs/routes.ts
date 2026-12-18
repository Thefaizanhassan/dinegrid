import {
  guestDesignVersionSchema,
  saveGuestDesignDraftSchema,
  saveQrDesignSchema,
} from '@dinegrid/shared';
import { Hono, type Context } from 'hono';
import type { AppEnv } from '../../env';
import { ok } from '../../lib/response';
import { readJson } from '../../lib/validation';
import { requireAuth } from '../../middleware/auth';
import { authorize } from '../../middleware/permissions';
import { requireTenant, tenantContext, tenantDb } from '../../middleware/tenant';
import { auditActor } from '../audit/service';
import * as service from './service';

function manager(c: Context<AppEnv>) {
  authorize(requireTenant(c), 'tenant.profile.manage');
  return { ...auditActor(c), userId: requireAuth(c).user.id };
}

/**
 * `/api/v1/tenant/designs`: the guest-menu design (draft, publish, discard) and the QR
 * code and table-stand design (D-208). Reading is open to every member; changes need
 * `tenant.profile.manage`, like branding.
 */
export const designRoutes = new Hono<AppEnv>()
  .use('*', tenantContext())
  .use('*', async (c, next) => {
    await next();
    c.header('Cache-Control', 'no-store');
  })

  .get('/guest', async (c) => ok(c, { design: await service.getGuestDesign(tenantDb(c)) }))

  .put('/guest/draft', async (c) => {
    const actor = manager(c);
    const input = await readJson(c, saveGuestDesignDraftSchema);
    const design = await service.saveDraft(tenantDb(c), input, actor.userId, c.var.clock.now());
    return ok(c, { design });
  })

  .post('/guest/publish', async (c) => {
    const actor = manager(c);
    const { version } = await readJson(c, guestDesignVersionSchema);
    const design = await service.publish(tenantDb(c), version, actor, c.var.clock.now());
    return ok(c, { design });
  })

  .post('/guest/discard', async (c) => {
    const actor = manager(c);
    const { version } = await readJson(c, guestDesignVersionSchema);
    const design = await service.discardDraft(
      tenantDb(c),
      version,
      actor.userId,
      c.var.clock.now(),
    );
    return ok(c, { design });
  })

  .get('/qr', async (c) => ok(c, { design: await service.getQrDesign(tenantDb(c)) }))

  .put('/qr', async (c) => {
    const actor = manager(c);
    const input = await readJson(c, saveQrDesignSchema);
    const design = await service.saveQrDesign(tenantDb(c), input, actor, c.var.clock.now());
    return ok(c, { design });
  });
