import {
  cancelOrderSchema,
  captureOrderSchema,
  lookupCustomerSchema,
  orderListQuerySchema,
  platformPaymentSchema,
  placeOrderSchema,
  rejectOrderSchema,
  takeOrderSchema,
} from '@dinegrid/shared';
import { Hono } from 'hono';
import { createDb } from '../../db/client';
import type { AppEnv } from '../../env';
import * as rateLimit from '../../lib/rate-limit';
import { created, ok } from '../../lib/response';
import { parseWith, readJson } from '../../lib/validation';
import { requireTenant, tenantContext, tenantDb } from '../../middleware/tenant';
import * as assignmentsRepo from '../assignments/repo';
import { auditActor } from '../audit/service';
import { sessionMeta } from '../auth/routes';
import { readGuestCookie } from '../dining/cookie';
import * as platform from './platform';
import * as service from './service';

/**
 * `/api/v1/guest/orders`: a guest orders from their phone (Task 2.9). The table, outlet
 * and restaurant come from the guest's cookie; prices come from the menu, never from the
 * request.
 */
export const guestOrderRoutes = new Hono<AppEnv>()
  .get('/orders', async (c) => {
    const result = await service.guestOrders(
      createDb(c.env.DB),
      readGuestCookie(c),
      c.var.clock.now(),
    );
    c.header('Cache-Control', 'no-store');
    return ok(c, result);
  })
  .post('/orders', async (c) => {
    const input = await readJson(c, placeOrderSchema);
    const now = c.var.clock.now();
    const { order, replayed } = await service.placeOrder(
      { db: createDb(c.env.DB), d1: c.env.DB, now, ip: sessionMeta(c).ip ?? 'unknown' },
      readGuestCookie(c),
      c.req.header('Idempotency-Key'),
      input,
    );
    c.header('Cache-Control', 'no-store');
    // A repeated request answers like the first one, and says so.
    if (replayed) c.header('Idempotent-Replayed', 'true');
    return created(c, { order });
  });

/** Staff view and decisions, mounted at `/api/v1/tenant`. */
export const orderRoutes = new Hono<AppEnv>()
  .use('/branches/:branchId/orders', tenantContext())
  .use('/branches/:branchId/counter', tenantContext())
  .use('/orders/*', tenantContext())
  .use('/tables/:tableId/orders', tenantContext())
  .use('/tables/:tableId/customer', tenantContext())

  // D-247: a number the restaurant knows brings the customer's name back.
  .post('/orders/customer-lookup', async (c) => {
    const { phone } = await readJson(c, lookupCustomerSchema);
    const ctx = requireTenant(c);
    await rateLimit.enforce(
      c.env.DB,
      `customer-lookup:${ctx.membership.id}`,
      { limit: 60, windowMs: 60_000 },
      c.var.clock.now(),
    );
    const customer = await service.knownCustomer(tenantDb(c), ctx, phone);
    c.header('Cache-Control', 'no-store');
    return ok(c, { customer });
  })
  .get('/tables/:tableId/customer', async (c) => {
    const customer = await service.tableCustomer(
      tenantDb(c),
      requireTenant(c),
      c.req.param('tableId'),
    );
    c.header('Cache-Control', 'no-store');
    return ok(c, { customer });
  })

  // Staff take an order at a table (Task 4.1).
  .post('/tables/:tableId/orders', async (c) => {
    const input = await readJson(c, takeOrderSchema);
    const { order, replayed } = await service.takeOrder(
      tenantDb(c),
      requireTenant(c),
      c.req.param('tableId'),
      c.req.header('Idempotency-Key'),
      input,
      c.var.clock.now(),
      auditActor(c),
    );
    // D-225: the waiter the table has now (given automatically if it had none).
    const waiter = order.table
      ? await assignmentsRepo.activeWaiterOfTable(tenantDb(c), order.table.id)
      : undefined;
    c.header('Cache-Control', 'no-store');
    if (replayed) c.header('Idempotent-Replayed', 'true');
    return created(c, {
      order,
      waiter: waiter
        ? { membershipId: waiter.a.waiterMembershipId, displayName: waiter.waiterName }
        : null,
    });
  })

  .get('/branches/:branchId/orders', async (c) => {
    const { status, ...filter } = parseWith(orderListQuerySchema, c.req.query());
    const orders = await service.listBranchOrders(
      tenantDb(c),
      requireTenant(c),
      c.req.param('branchId'),
      status,
      filter,
    );
    c.header('Cache-Control', 'no-store');
    return ok(c, { orders });
  })

  .get('/branches/:branchId/counter', async (c) => {
    const counter = await service.counterView(
      tenantDb(c),
      requireTenant(c),
      c.req.param('branchId'),
      c.var.clock.now(),
    );
    c.header('Cache-Control', 'no-store');
    return ok(c, { counter });
  })

  // D-215: staff type in an order taken on Zomato, Swiggy or another platform.
  .post('/orders/platform', async (c) => {
    const input = await readJson(c, captureOrderSchema);
    const { order, replayed } = await platform.captureOrder(
      tenantDb(c),
      requireTenant(c),
      c.req.header('Idempotency-Key'),
      input,
      c.var.clock.now(),
      auditActor(c),
    );
    c.header('Cache-Control', 'no-store');
    if (replayed) c.header('Idempotent-Replayed', 'true');
    return created(c, { order });
  })

  .post('/orders/:id/cancel', async (c) => {
    const input = await readJson(c, cancelOrderSchema);
    const tdb = tenantDb(c);
    const ctx = requireTenant(c);
    const id = c.req.param('id');
    await platform.cancelPlatformOrder(tdb, ctx, id, input, c.var.clock.now(), auditActor(c));
    return ok(c, { order: await service.getOrder(tdb, ctx, id) });
  })

  .patch('/orders/:id/platform-payment', async (c) => {
    const { paymentStatus } = await readJson(c, platformPaymentSchema);
    const order = await platform.setPlatformPayment(
      tenantDb(c),
      requireTenant(c),
      c.req.param('id'),
      paymentStatus,
      c.var.clock.now(),
      auditActor(c),
    );
    return ok(c, { order });
  })

  .get('/orders/:id', async (c) => {
    const order = await service.getOrder(tenantDb(c), requireTenant(c), c.req.param('id'));
    c.header('Cache-Control', 'no-store');
    return ok(c, { order });
  })

  .post('/orders/:id/confirm', async (c) => {
    const order = await service.decideOrder(
      tenantDb(c),
      requireTenant(c),
      c.req.param('id'),
      { status: 'confirmed' },
      c.var.clock.now(),
      auditActor(c),
    );
    return ok(c, { order });
  })

  .post('/orders/:id/reject', async (c) => {
    const input = await readJson(c, rejectOrderSchema);
    const order = await service.decideOrder(
      tenantDb(c),
      requireTenant(c),
      c.req.param('id'),
      { status: 'rejected', ...input },
      c.var.clock.now(),
      auditActor(c),
    );
    return ok(c, { order });
  });
