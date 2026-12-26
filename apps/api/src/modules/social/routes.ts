import { socialLinksSchema } from '@dinegrid/shared';
import { Hono } from 'hono';
import { createDb } from '../../db/client';
import type { AppEnv } from '../../env';
import { ok } from '../../lib/response';
import { readJson } from '../../lib/validation';
import { superAdminRequired } from '../../middleware/auth';
import { auditActor } from '../audit/service';
import * as service from './service';

/** `/api/v1/social-links`: anyone may read them; the public website's footer does (D-254). */
export const socialRoutes = new Hono<AppEnv>().get('/', async (c) => {
  c.header('Cache-Control', 'public, max-age=60');
  return ok(c, { links: await service.publicLinks(createDb(c.env.DB)) });
});

/** `/api/v1/platform/social-links`: the Super Admin adds, changes and removes them. */
export const adminSocialRoutes = new Hono<AppEnv>()
  .use('/social-links', superAdminRequired)
  .get('/social-links', async (c) => {
    c.header('Cache-Control', 'no-store');
    return ok(c, { links: await service.adminLinks(createDb(c.env.DB)) });
  })
  .put('/social-links', async (c) => {
    const input = await readJson(c, socialLinksSchema);
    c.header('Cache-Control', 'no-store');
    return ok(c, {
      links: await service.setLinks(createDb(c.env.DB), input, c.var.clock.now(), auditActor(c)),
    });
  });
