import {
  adjustPointsSchema,
  createCustomerSchema,
  CUSTOMER_SEGMENTS,
  CUSTOMER_SORTS,
  CUSTOMERS_PAGE,
  lookupCustomerSchema,
  updateCustomerSchema,
} from '@dinegrid/shared';
import { Hono, type Context } from 'hono';
import { z } from 'zod';
import type { AppEnv } from '../../env';
import { created, ok } from '../../lib/response';
import { parseWith, readJson } from '../../lib/validation';
import { requireTenant, tenantContext, tenantDb } from '../../middleware/tenant';
import { auditActor } from '../audit/service';
import * as service from './service';

const listSchema = z.strictObject({
  search: z
    .string()
    .trim()
    .max(60)
    .transform((v) => (v === '' ? undefined : v))
    .optional(),
  segment: z.enum(CUSTOMER_SEGMENTS).optional(),
  optedIn: z.enum(['true', 'false']).default('false'),
  sort: z.enum(CUSTOMER_SORTS).default('recent'),
  limit: z.coerce.number().int().min(1).max(100).default(CUSTOMERS_PAGE),
  offset: z.coerce.number().int().min(0).max(1_000_000).default(0),
});
const who = (c: Context<AppEnv>) => [tenantDb(c), requireTenant(c)] as const;

/** Customers for staff, mounted at `/api/v1/tenant` (Task 6.1, D-236). */
export const crmRoutes = new Hono<AppEnv>()
  .use('/customers', tenantContext())
  .use('/customers/*', tenantContext())
  .use('/customers', async (c, next) => {
    c.header('Cache-Control', 'no-store');
    await next();
  })
  .use('/customers/*', async (c, next) => {
    c.header('Cache-Control', 'no-store');
    await next();
  })

  .get('/customers', async (c) => {
    const { optedIn, ...query } = parseWith(listSchema, c.req.query());
    return ok(
      c,
      await service.listCustomers(
        ...who(c),
        { ...query, optedIn: optedIn === 'true' },
        c.var.clock.now(),
      ),
    );
  })
  .post('/customers', async (c) => {
    const input = await readJson(c, createCustomerSchema);
    const now = c.var.clock.now();
    const result = await service.createCustomer(...who(c), input, now, auditActor(c));
    return result.existed ? ok(c, result) : created(c, result);
  })
  /** A POST, so the number typed stays out of addresses and their logs. */
  .post('/customers/lookup', async (c) => {
    const { phone } = await readJson(c, lookupCustomerSchema);
    return ok(c, { customer: await service.lookup(...who(c), phone, c.var.clock.now()) });
  })
  .get('/customers/:id', async (c) => {
    const id = c.req.param('id');
    return ok(c, { customer: await service.profile(...who(c), id, c.var.clock.now()) });
  })
  .patch('/customers/:id', async (c) => {
    const input = await readJson(c, updateCustomerSchema);
    const id = c.req.param('id');
    const now = c.var.clock.now();
    const customer = await service.updateCustomer(...who(c), id, input, now, auditActor(c));
    return ok(c, { customer });
  })
  .post('/customers/:id/points', async (c) => {
    const input = await readJson(c, adjustPointsSchema);
    const id = c.req.param('id');
    const now = c.var.clock.now();
    const customer = await service.adjustPoints(...who(c), id, input, now, auditActor(c));
    return ok(c, { customer });
  })
  .delete('/customers/:id', async (c) => {
    const now = c.var.clock.now();
    await service.deleteCustomer(...who(c), c.req.param('id'), now, auditActor(c));
    return ok(c, { deleted: true });
  });
