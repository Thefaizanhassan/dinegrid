import {
  joinTableSchema,
  requestOtpSchema,
  updateCustomerPreferencesSchema,
  updateGuestSchema,
  verifyOtpSchema,
} from '@dinegrid/shared';
import { Hono, type Context } from 'hono';
import { createDb } from '../../db/client';
import type { AppEnv } from '../../env';
import { otpSenderFor, type OtpSender } from '../../lib/otp';
import * as rateLimit from '../../lib/rate-limit';
import { ok } from '../../lib/response';
import { readJson } from '../../lib/validation';
import { requireTenant, tenantContext, tenantDb } from '../../middleware/tenant';
import { auditActor } from '../audit/service';
import { sessionMeta } from '../auth/routes';
import * as customers from '../customers/service';
import * as orders from '../orders/service';
import { applyGuestCookie, readGuestCookie } from './cookie';
import * as service from './service';

/** Who sends one-time codes here: the test override, else `OTP_PROVIDER`; null = nobody. */
function otpSender(c: Context<AppEnv>): OtpSender | null {
  const override = c.var.otpSenderOverride;
  return override !== undefined ? override : otpSenderFor(c.env);
}

function reply(c: Context<AppEnv>, result: service.GuestResult, now: number) {
  applyGuestCookie(c, result.cookie, now);
  // Per phone and changing all the time: never cached anywhere.
  c.header('Cache-Control', 'no-store');
  return ok(c, { ...result.state, phoneVerification: otpSender(c) !== null });
}

function otpDeps(c: Context<AppEnv>, now: number): customers.OtpDeps {
  return {
    db: createDb(c.env.DB),
    d1: c.env.DB,
    env: c.env,
    now,
    ip: sessionMeta(c).ip ?? 'unknown',
    sender: otpSender(c),
  };
}

/**
 * `/api/v1/guest`: a guest's place at a table (Task 2.7). No staff account: the table comes
 * from the QR token, the guest from the `__Host-dg_guest` cookie, and the restaurant from
 * those rows, never from anything else the browser sends.
 */
export const guestSessionRoutes = new Hono<AppEnv>()
  .get('/session', async (c) => {
    const now = c.var.clock.now();
    return reply(c, await service.guestState(createDb(c.env.DB), readGuestCookie(c), now), now);
  })
  .post('/session', async (c) => {
    const input = await readJson(c, joinTableSchema);
    const now = c.var.clock.now();
    await rateLimit.enforce(
      c.env.DB,
      `guest-join:ip:${sessionMeta(c).ip ?? 'unknown'}`,
      service.GUEST_JOIN_IP_RULE,
      now,
    );
    return reply(
      c,
      await service.joinTable(createDb(c.env.DB), readGuestCookie(c), input, now),
      now,
    );
  })
  .patch('/session', async (c) => {
    const input = await readJson(c, updateGuestSchema);
    const now = c.var.clock.now();
    return reply(
      c,
      await service.updateGuest(createDb(c.env.DB), readGuestCookie(c), input, now),
      now,
    );
  })
  .delete('/session', async (c) => {
    const now = c.var.clock.now();
    return reply(c, await service.leaveTable(createDb(c.env.DB), readGuestCookie(c), now), now);
  })

  // Optional phone verification (Task 2.8).
  .post('/session/phone/code', async (c) => {
    const input = await readJson(c, requestOtpSchema);
    const now = c.var.clock.now();
    const challenge = await customers.requestPhoneCode(otpDeps(c, now), readGuestCookie(c), input);
    c.header('Cache-Control', 'no-store');
    return ok(c, challenge);
  })
  .post('/session/phone/verify', async (c) => {
    const input = await readJson(c, verifyOtpSchema);
    const now = c.var.clock.now();
    return reply(
      c,
      await customers.verifyPhoneCode(otpDeps(c, now), readGuestCookie(c), input),
      now,
    );
  })
  .delete('/session/phone', async (c) => {
    const now = c.var.clock.now();
    return reply(c, await customers.removePhone(otpDeps(c, now), readGuestCookie(c)), now);
  })
  // The verified guest's account and order history (D-211).
  .get('/session/account', async (c) => {
    const now = c.var.clock.now();
    const account = await customers.account(createDb(c.env.DB), readGuestCookie(c), now);
    c.header('Cache-Control', 'no-store');
    return ok(c, account);
  })
  // The customer's own settings, and one past order in full (D-214).
  .patch('/session/account', async (c) => {
    const input = await readJson(c, updateCustomerPreferencesSchema);
    const now = c.var.clock.now();
    const account = await customers.updatePreferences(
      createDb(c.env.DB),
      readGuestCookie(c),
      input,
      now,
    );
    c.header('Cache-Control', 'no-store');
    return ok(c, account);
  })
  .get('/session/account/orders/:orderId', async (c) => {
    const now = c.var.clock.now();
    const order = await orders.customerOrder(
      createDb(c.env.DB),
      readGuestCookie(c),
      c.req.param('orderId'),
      now,
    );
    c.header('Cache-Control', 'no-store');
    return ok(c, { order });
  });

/** Staff view of the tables' sittings, mounted at `/api/v1/tenant`. */
export const diningRoutes = new Hono<AppEnv>()
  .use('/branches/:branchId/dining-sessions', tenantContext())
  .use('/dining-sessions/*', tenantContext())

  .get('/branches/:branchId/dining-sessions', async (c) => {
    const sessions = await service.listOpenSessions(
      tenantDb(c),
      requireTenant(c),
      c.req.param('branchId'),
      c.var.clock.now(),
    );
    c.header('Cache-Control', 'no-store');
    return ok(c, { sessions });
  })

  .get('/dining-sessions/:id', async (c) => {
    const session = await service.getDiningSession(
      tenantDb(c),
      requireTenant(c),
      c.req.param('id'),
      c.var.clock.now(),
    );
    c.header('Cache-Control', 'no-store');
    return ok(c, { session });
  })

  .post('/dining-sessions/:id/close', async (c) => {
    const session = await service.closeDiningSession(
      tenantDb(c),
      requireTenant(c),
      c.req.param('id'),
      c.var.clock.now(),
      auditActor(c),
    );
    c.header('Cache-Control', 'no-store');
    return ok(c, { session });
  });
