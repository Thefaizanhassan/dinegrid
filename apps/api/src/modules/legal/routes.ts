import { legalDetailsInputSchema, legalPageInputSchema } from '@dinegrid/shared';
import { Hono } from 'hono';
import { createDb } from '../../db/client';
import type { AppEnv } from '../../env';
import { ok } from '../../lib/response';
import { readJson } from '../../lib/validation';
import { superAdminRequired } from '../../middleware/auth';
import { auditActor } from '../audit/service';
import * as service from './service';

/** `/api/v1/legal`: anyone may read the published pages (D-219). */
export const legalRoutes = new Hono<AppEnv>()
  .get('/', async (c) => {
    c.header('Cache-Control', 'public, max-age=60');
    return ok(c, { pages: await service.list(createDb(c.env.DB)) });
  })
  .get('/:slug', async (c) => {
    c.header('Cache-Control', 'public, max-age=60');
    return ok(c, { page: await service.page(createDb(c.env.DB), c.req.param('slug')) });
  });

/** `/api/v1/platform/legal`: the Super Admin edits the pages and the operator's details. */
export const adminLegalRoutes = new Hono<AppEnv>()
  .use('/legal', superAdminRequired)
  .use('/legal/*', superAdminRequired)
  .get('/legal', async (c) => {
    c.header('Cache-Control', 'no-store');
    return ok(c, await service.adminView(createDb(c.env.DB)));
  })
  .put('/legal/pages/:slug', async (c) => {
    const input = await readJson(c, legalPageInputSchema);
    c.header('Cache-Control', 'no-store');
    return ok(
      c,
      await service.setPage(
        createDb(c.env.DB),
        c.req.param('slug'),
        input,
        c.var.clock.now(),
        auditActor(c),
      ),
    );
  })
  .delete('/legal/pages/:slug', async (c) => {
    c.header('Cache-Control', 'no-store');
    return ok(
      c,
      await service.resetPage(
        createDb(c.env.DB),
        c.req.param('slug'),
        c.var.clock.now(),
        auditActor(c),
      ),
    );
  })
  .put('/legal/details', async (c) => {
    const input = await readJson(c, legalDetailsInputSchema);
    c.header('Cache-Control', 'no-store');
    return ok(
      c,
      await service.setDetails(createDb(c.env.DB), input, c.var.clock.now(), auditActor(c)),
    );
  });
