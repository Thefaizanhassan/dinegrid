import {
  purchaseOrderSchema,
  purchaseReceiptSchema,
  supplierSchema,
  type IngredientStatus,
} from '@dinegrid/shared';
import { Hono, type Context } from 'hono';
import { z } from 'zod';
import type { AppEnv } from '../../env';
import { created, ok } from '../../lib/response';
import { parseWith, readJson } from '../../lib/validation';
import { requireTenant, tenantContext, tenantDb } from '../../middleware/tenant';
import { auditActor } from '../audit/service';
import * as service from './service';

const suppliersQuery = z.strictObject({ status: z.enum(['active', 'archived']).default('active') });
const ordersQuery = z.strictObject({ show: z.enum(['open', 'all']).default('open') });

const args = (c: Context<AppEnv>) => [tenantDb(c), requireTenant(c)] as const;
const now = (c: Context<AppEnv>) => c.var.clock.now();
const noStore = (c: Context<AppEnv>) => c.header('Cache-Control', 'no-store');

async function supplierStatus(c: Context<AppEnv>, status: IngredientStatus) {
  const id = c.req.param('id') ?? '';
  const supplier = await service.setSupplierStatus(...args(c), id, status, now(c), auditActor(c));
  return ok(c, { supplier });
}

/** Suppliers and purchase orders (5.5, D-234), mounted at `/api/v1/tenant`. */
export const purchasingRoutes = new Hono<AppEnv>()
  .use('/suppliers', tenantContext())
  .use('/suppliers/*', tenantContext())
  .use('/purchase-orders/*', tenantContext())
  .use('/branches/:branchId/purchase-orders', tenantContext())

  .get('/suppliers', async (c) => {
    const { status } = parseWith(suppliersQuery, c.req.query());
    noStore(c);
    return ok(c, await service.listSuppliers(...args(c), status, now(c)));
  })
  .post('/suppliers', async (c) => {
    const input = await readJson(c, supplierSchema);
    const supplier = await service.createSupplier(...args(c), input, now(c), auditActor(c));
    return created(c, { supplier });
  })
  .put('/suppliers/:id', async (c) => {
    const input = await readJson(c, supplierSchema);
    const id = c.req.param('id');
    const supplier = await service.updateSupplier(...args(c), id, input, now(c), auditActor(c));
    return ok(c, { supplier });
  })
  .post('/suppliers/:id/archive', (c) => supplierStatus(c, 'archived'))
  .post('/suppliers/:id/restore', (c) => supplierStatus(c, 'active'))

  .get('/branches/:branchId/purchase-orders', async (c) => {
    const { show } = parseWith(ordersQuery, c.req.query());
    const branchId = c.req.param('branchId');
    noStore(c);
    return ok(c, await service.listOrders(...args(c), branchId, show === 'open', now(c)));
  })
  .post('/branches/:branchId/purchase-orders', async (c) => {
    const input = await readJson(c, purchaseOrderSchema);
    const branchId = c.req.param('branchId');
    const order = await service.createOrder(...args(c), branchId, input, now(c), auditActor(c));
    return created(c, { order });
  })
  .get('/purchase-orders/:id', async (c) => {
    noStore(c);
    return ok(c, { order: await service.getOrder(...args(c), c.req.param('id'), now(c)) });
  })
  .put('/purchase-orders/:id', async (c) => {
    const input = await readJson(c, purchaseOrderSchema);
    const id = c.req.param('id');
    const order = await service.updateOrder(...args(c), id, input, now(c), auditActor(c));
    return ok(c, { order });
  })
  .post('/purchase-orders/:id/send', async (c) => {
    const order = await service.sendOrder(...args(c), c.req.param('id'), now(c), auditActor(c));
    return ok(c, { order });
  })
  .post('/purchase-orders/:id/cancel', async (c) => {
    const order = await service.cancelOrder(...args(c), c.req.param('id'), now(c), auditActor(c));
    return ok(c, { order });
  })
  .post('/purchase-orders/:id/receipts', async (c) => {
    const input = await readJson(c, purchaseReceiptSchema);
    const id = c.req.param('id');
    const order = await service.receiveOrder(...args(c), id, input, now(c), auditActor(c));
    return ok(c, { order });
  });
