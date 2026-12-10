import {
  orderListQuerySchema,
  placeOrderSchema,
  rejectOrderSchema,
  takeOrderSchema,
} from '@dinegrid/shared';
import { Hono } from 'hono';
import { createDb } from '../../db/client';
import type { AppEnv } from '../../env';
import { created, ok } from '../../lib/response';
import { parseWith, readJson } from '../../lib/validation';
import { requireTenant, tenantContext, tenantDb } from '../../middleware/tenant';
import { auditActor } from '../audit/service';
import { sessionMeta } from '../auth/routes';
import { readGuestCookie } from '../dining/cookie';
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
    c.header('Cache-Control', 'no-store');
    if (replayed) c.header('Idempotent-Replayed', 'true');
    return created(c, { order });
  })

  .get('/branches/:branchId/orders', async (c) => {
    const { status } = parseWith(orderListQuerySchema, c.req.query());
    const orders = await service.listBranchOrders(
      tenantDb(c),
      requireTenant(c),
      c.req.param('branchId'),
      status,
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
