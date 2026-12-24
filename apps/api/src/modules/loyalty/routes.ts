import {
  COUPON_STATUSES,
  createCouponSchema,
  updateCouponSchema,
  updateLoyaltySettingsSchema,
} from '@dinegrid/shared';
import { Hono, type Context } from 'hono';
import { z } from 'zod';
import { createDb } from '../../db/client';
import type { AppEnv } from '../../env';
import { created, ok } from '../../lib/response';
import { parseWith, readJson } from '../../lib/validation';
import { requireTenant, tenantContext, tenantDb } from '../../middleware/tenant';
import { auditActor } from '../audit/service';
import { readGuestCookie } from '../dining/cookie';
import * as service from './service';

const listSchema = z.strictObject({ status: z.enum(COUPON_STATUSES).default('active') });
const who = (c: Context<AppEnv>) => [tenantDb(c), requireTenant(c)] as const;

/** The loyalty programme and coupons, mounted at `/api/v1/tenant` (D-237, D-238). */
export const loyaltyRoutes = new Hono<AppEnv>()
  .use('/loyalty-settings', tenantContext())
  .use('/coupons', tenantContext())
  .use('/coupons/*', tenantContext())

  .get('/loyalty-settings', async (c) => {
    c.header('Cache-Control', 'no-store');
    return ok(c, { settings: await service.getSettings(...who(c), c.var.clock.now()) });
  })
  .put('/loyalty-settings', async (c) => {
    const input = await readJson(c, updateLoyaltySettingsSchema);
    const settings = await service.saveSettings(...who(c), input, c.var.clock.now(), auditActor(c));
    return ok(c, { settings });
  })

  .get('/coupons', async (c) => {
    const { status } = parseWith(listSchema, c.req.query());
    c.header('Cache-Control', 'no-store');
    return ok(c, { coupons: await service.listCoupons(...who(c), status, c.var.clock.now()) });
  })
  .post('/coupons', async (c) => {
    const input = await readJson(c, createCouponSchema);
    const coupon = await service.createCoupon(...who(c), input, c.var.clock.now(), auditActor(c));
    return created(c, { coupon });
  })
  .put('/coupons/:id', async (c) => {
    const input = await readJson(c, updateCouponSchema);
    const id = c.req.param('id');
    const now = c.var.clock.now();
    return ok(c, { coupon: await service.updateCoupon(...who(c), id, input, now, auditActor(c)) });
  })
  .post('/coupons/:id/archive', async (c) => {
    const id = c.req.param('id');
    const now = c.var.clock.now();
    return ok(c, {
      coupon: await service.setCouponStatus(...who(c), id, 'archived', now, auditActor(c)),
    });
  })
  .post('/coupons/:id/restore', async (c) => {
    const id = c.req.param('id');
    const now = c.var.clock.now();
    return ok(c, {
      coupon: await service.setCouponStatus(...who(c), id, 'active', now, auditActor(c)),
    });
  });

/** Guests at a table: the offers they may ask for, at `/api/v1/guest`. */
export const guestOfferRoutes = new Hono<AppEnv>().get('/offers', async (c) => {
  const offers = await service.guestOffers(
    createDb(c.env.DB),
    readGuestCookie(c),
    c.var.clock.now(),
  );
  c.header('Cache-Control', 'no-store');
  return ok(c, offers);
});
