import {
  createAddonGroupSchema,
  createCategorySchema,
  createItemSchema,
  reorderCategoriesSchema,
  setAvailabilitySchema,
  updateAddonGroupSchema,
  updateCategorySchema,
  updateItemSchema,
} from '@dinegrid/shared';
import { Hono, type Context } from 'hono';
import { z } from 'zod';
import type { AppEnv } from '../../env';
import { errors } from '../../lib/errors';
import { readLimited } from '../../lib/images';
import { created, ok } from '../../lib/response';
import { parseWith, readJson } from '../../lib/validation';
import { requireAuth } from '../../middleware/auth';
import { requireTenant, tenantContext, tenantDb } from '../../middleware/tenant';
import { auditActor } from '../audit/service';
import * as service from './service';

const listQuery = z.strictObject({
  status: z.enum(['active', 'archived', 'all']).default('active'),
});

/** Item saves carry up to 10 variants and 10 groups; groups up to 30 options. */
const MENU_JSON_MAX_BYTES = 32 * 1024;

function args(c: Context<AppEnv>) {
  return [tenantDb(c), requireTenant(c)] as const;
}

function noStore(c: Context<AppEnv>) {
  c.header('Cache-Control', 'no-store');
}

/**
 * The menu catalogue (Task 2.4), mounted at `/api/v1/tenant`. Every member may read it;
 * changing it needs `menu.manage` and work in every outlet; an item's availability in an
 * outlet needs `menu.manage` in that outlet.
 */
export const menuRoutes = new Hono<AppEnv>()
  .use('/menu', tenantContext())
  .use('/menu/*', tenantContext())
  .use('/branches/:branchId/menu', tenantContext())
  .use('/branches/:branchId/menu/*', tenantContext())

  .get('/menu', async (c) => {
    const { status } = parseWith(listQuery, c.req.query());
    noStore(c);
    return ok(c, await service.getCatalogue(tenantDb(c), status));
  })

  // ------------------------------------------------------------ categories
  .post('/menu/categories', async (c) => {
    const input = await readJson(c, createCategorySchema);
    const category = await service.createCategory(
      ...args(c),
      input,
      c.var.clock.now(),
      auditActor(c),
    );
    return created(c, { category: service.toCategoryDto(category) });
  })
  .put('/menu/categories/order', async (c) => {
    const input = await readJson(c, reorderCategoriesSchema, MENU_JSON_MAX_BYTES);
    const categories = await service.reorderCategories(
      ...args(c),
      input,
      c.var.clock.now(),
      auditActor(c),
    );
    return ok(c, { categories: categories.map(service.toCategoryDto) });
  })
  .patch('/menu/categories/:id', async (c) => {
    const input = await readJson(c, updateCategorySchema);
    const category = await service.updateCategory(
      ...args(c),
      c.req.param('id'),
      input,
      c.var.clock.now(),
      auditActor(c),
    );
    return ok(c, { category: service.toCategoryDto(category) });
  })
  .post('/menu/categories/:id/archive', async (c) => {
    const category = await service.setCategoryArchived(
      ...args(c),
      c.req.param('id'),
      true,
      c.var.clock.now(),
      auditActor(c),
    );
    return ok(c, { category: service.toCategoryDto(category) });
  })
  .post('/menu/categories/:id/restore', async (c) => {
    const category = await service.setCategoryArchived(
      ...args(c),
      c.req.param('id'),
      false,
      c.var.clock.now(),
      auditActor(c),
    );
    return ok(c, { category: service.toCategoryDto(category) });
  })

  // ------------------------------------------------------------ items
  .post('/menu/items', async (c) => {
    const input = await readJson(c, createItemSchema, MENU_JSON_MAX_BYTES);
    const item = await service.createItem(...args(c), input, c.var.clock.now(), auditActor(c));
    return created(c, { item });
  })
  .get('/menu/items/:id', async (c) => {
    noStore(c);
    return ok(c, { item: await service.getItem(tenantDb(c), c.req.param('id')) });
  })
  .put('/menu/items/:id', async (c) => {
    const input = await readJson(c, updateItemSchema, MENU_JSON_MAX_BYTES);
    const item = await service.updateItem(
      ...args(c),
      c.req.param('id'),
      input,
      c.var.clock.now(),
      auditActor(c),
    );
    return ok(c, { item });
  })
  .post('/menu/items/:id/archive', async (c) => {
    const item = await service.setItemArchived(
      ...args(c),
      c.req.param('id'),
      true,
      c.var.clock.now(),
      auditActor(c),
    );
    return ok(c, { item });
  })
  .post('/menu/items/:id/restore', async (c) => {
    const item = await service.setItemArchived(
      ...args(c),
      c.req.param('id'),
      false,
      c.var.clock.now(),
      auditActor(c),
    );
    return ok(c, { item });
  })

  /** Raw image body with Content-Type image/png, image/jpeg or image/webp. */
  .put('/menu/items/:id/image', async (c) => {
    const max = service.ITEM_IMAGE_MAX_BYTES;
    if (Number(c.req.header('content-length') ?? '0') > max) {
      throw errors.payloadTooLarge(service.ITEM_IMAGE_TOO_LARGE);
    }
    const bytes = await readLimited(c.req.raw.body, max);
    if (!bytes) throw errors.payloadTooLarge(service.ITEM_IMAGE_TOO_LARGE);
    const item = await service.setItemImage(
      ...args(c),
      c.env.MEDIA,
      c.req.param('id'),
      c.req.header('content-type'),
      bytes,
      c.var.clock.now(),
      { ...auditActor(c), userId: requireAuth(c).user.id },
    );
    return ok(c, { item });
  })
  .delete('/menu/items/:id/image', async (c) => {
    const item = await service.removeItemImage(
      ...args(c),
      c.env.MEDIA,
      c.req.param('id'),
      c.var.clock.now(),
      auditActor(c),
    );
    return ok(c, { item });
  })

  // ------------------------------------------------------------ add-on groups
  .post('/menu/addon-groups', async (c) => {
    const input = await readJson(c, createAddonGroupSchema, MENU_JSON_MAX_BYTES);
    const addonGroup = await service.createGroup(
      ...args(c),
      input,
      c.var.clock.now(),
      auditActor(c),
    );
    return created(c, { addonGroup });
  })
  .get('/menu/addon-groups/:id', async (c) => {
    noStore(c);
    return ok(c, { addonGroup: await service.getGroup(tenantDb(c), c.req.param('id')) });
  })
  .put('/menu/addon-groups/:id', async (c) => {
    const input = await readJson(c, updateAddonGroupSchema, MENU_JSON_MAX_BYTES);
    const addonGroup = await service.updateGroup(
      ...args(c),
      c.req.param('id'),
      input,
      c.var.clock.now(),
      auditActor(c),
    );
    return ok(c, { addonGroup });
  })
  .post('/menu/addon-groups/:id/archive', async (c) => {
    const addonGroup = await service.setGroupArchived(
      ...args(c),
      c.req.param('id'),
      true,
      c.var.clock.now(),
      auditActor(c),
    );
    return ok(c, { addonGroup });
  })
  .post('/menu/addon-groups/:id/restore', async (c) => {
    const addonGroup = await service.setGroupArchived(
      ...args(c),
      c.req.param('id'),
      false,
      c.var.clock.now(),
      auditActor(c),
    );
    return ok(c, { addonGroup });
  })

  // ------------------------------------------------------------ one outlet
  .get('/branches/:branchId/menu', async (c) => {
    noStore(c);
    const menu = await service.outletMenu(...args(c), c.req.param('branchId'));
    return ok(c, { menu });
  })
  .put('/branches/:branchId/menu/items/:itemId/availability', async (c) => {
    const { availability } = await readJson(c, setAvailabilitySchema);
    const item = await service.setAvailability(
      ...args(c),
      c.req.param('branchId'),
      c.req.param('itemId'),
      availability,
      c.var.clock.now(),
      auditActor(c),
    );
    return ok(c, { item });
  });
