import {
  confirmOnlinePaymentSchema,
  removePaymentGatewaySchema,
  savePaymentGatewaySchema,
} from '@dinegrid/shared';
import { Hono, type Context } from 'hono';
import { createDb } from '../../db/client';
import type { AppEnv } from '../../env';
import { errors } from '../../lib/errors';
import { created, ok } from '../../lib/response';
import { readJson } from '../../lib/validation';
import { requireTenant, tenantContext, tenantDb } from '../../middleware/tenant';
import { auditActor } from '../audit/service';
import { readGuestCookie } from '../dining/cookie';
import { confirmOnlinePayment, guestBills, receiveWebhook, startOnlinePayment } from './online';
import * as service from './service';

const deps = (c: Context<AppEnv>): service.GatewayDeps => ({
  env: c.env,
  factory: c.var.gatewayFactoryOverride,
});
const origin = (c: Context<AppEnv>) => new URL(c.req.url).origin;

/** The restaurant's Razorpay keys (Task 4.5), mounted at `/api/v1/tenant`. Owner only. */
export const gatewayRoutes = new Hono<AppEnv>()
  .use('/payment-gateway', tenantContext())
  .use('/payment-gateway/*', tenantContext())

  .get('/payment-gateway', async (c) => {
    const view = await service.gatewayView(
      tenantDb(c),
      requireTenant(c),
      c.env,
      origin(c),
      c.var.clock.now(),
    );
    c.header('Cache-Control', 'no-store');
    return ok(c, view);
  })

  .put('/payment-gateway', async (c) => {
    const input = await readJson(c, savePaymentGatewaySchema);
    const view = await service.saveGateway(
      tenantDb(c),
      requireTenant(c),
      c.env,
      origin(c),
      input,
      c.var.clock.now(),
      auditActor(c),
    );
    c.header('Cache-Control', 'no-store');
    return ok(c, view);
  })

  .delete('/payment-gateway', async (c) => {
    const { version } = await readJson(c, removePaymentGatewaySchema);
    const view = await service.removeGateway(
      tenantDb(c),
      requireTenant(c),
      c.env,
      origin(c),
      version,
      c.var.clock.now(),
      auditActor(c),
    );
    c.header('Cache-Control', 'no-store');
    return ok(c, view);
  })

  /** Asks Razorpay whether the saved keys work. */
  .post('/payment-gateway/check', async (c) => {
    const check = await service.checkGateway(
      tenantDb(c),
      requireTenant(c),
      deps(c),
      c.var.clock.now(),
    );
    c.header('Cache-Control', 'no-store');
    return ok(c, check);
  });

/**
 * `/api/v1/guest`: a guest's bills and paying them online. The table, outlet and
 * restaurant come from the guest's cookie.
 */
export const guestPaymentRoutes = new Hono<AppEnv>()
  .get('/bills', async (c) => {
    const result = await guestBills(
      createDb(c.env.DB),
      readGuestCookie(c),
      c.var.clock.now(),
      deps(c),
    );
    c.header('Cache-Control', 'no-store');
    return ok(c, result);
  })

  /** Starts paying what is due on a bill: the gateway order for Razorpay Checkout. */
  .post('/bills/:id/online-payments', async (c) => {
    const checkout = await startOnlinePayment(
      createDb(c.env.DB),
      readGuestCookie(c),
      c.req.param('id'),
      c.var.clock.now(),
      deps(c),
    );
    c.header('Cache-Control', 'no-store');
    return created(c, { checkout });
  })

  /** Checkout finished: the server checks the payment with Razorpay before recording it. */
  .post('/online-payments/:id/confirm', async (c) => {
    const input = await readJson(c, confirmOnlinePaymentSchema);
    const result = await confirmOnlinePayment(
      createDb(c.env.DB),
      readGuestCookie(c),
      c.req.param('id'),
      input,
      c.var.clock.now(),
      deps(c),
      auditActor(c, null),
    );
    c.header('Cache-Control', 'no-store');
    return ok(c, result);
  });

/** Razorpay events stay well under this. */
const WEBHOOK_MAX_BYTES = 256 * 1024;

/**
 * `/api/v1/webhooks`: events from each restaurant's Razorpay account (Task 4.5). No cookie
 * or session: the signature made with the restaurant's webhook secret is the proof.
 */
export const webhookRoutes = new Hono<AppEnv>().post('/razorpay/:token', async (c) => {
  if (Number(c.req.header('content-length') ?? '0') > WEBHOOK_MAX_BYTES) {
    throw errors.payloadTooLarge();
  }
  const body = await c.req.text();
  if (new TextEncoder().encode(body).byteLength > WEBHOOK_MAX_BYTES) {
    throw errors.payloadTooLarge();
  }
  const outcome = await receiveWebhook(
    createDb(c.env.DB),
    c.req.param('token'),
    body,
    c.req.header('x-razorpay-signature'),
    c.var.clock.now(),
    deps(c),
    auditActor(c, null),
  );
  return ok(c, { outcome });
});
