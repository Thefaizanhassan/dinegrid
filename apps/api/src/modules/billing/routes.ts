import {
  billHistoryQuerySchema,
  issueBillSchema,
  offerSchema,
  recordPaymentSchema,
  updateBillingSettingsSchema,
} from '@dinegrid/shared';
import { Hono } from 'hono';
import type { AppEnv } from '../../env';
import { created, ok } from '../../lib/response';
import { parseWith, readJson } from '../../lib/validation';
import { requireTenant, tenantContext, tenantDb } from '../../middleware/tenant';
import { auditActor } from '../audit/service';
import { recordPayment } from './payments';
import * as service from './service';

/**
 * Billing settings, bills and invoices (Tasks 4.2 and 4.3) and payments taken by staff
 * (Tasks 4.4 and 4.6), mounted at `/api/v1/tenant`.
 */
export const billingRoutes = new Hono<AppEnv>()
  .use('/billing-settings', tenantContext())
  .use('/branches/:branchId/billing', tenantContext())
  .use('/branches/:branchId/bills', tenantContext())
  .use('/dining-sessions/:id/billing', tenantContext())
  .use('/dining-sessions/:id/bills', tenantContext())
  .use('/bills/*', tenantContext())

  .get('/billing-settings', async (c) => {
    requireTenant(c);
    const settings = await service.billingSettingsOf(tenantDb(c));
    c.header('Cache-Control', 'no-store');
    return ok(c, { settings });
  })

  .put('/billing-settings', async (c) => {
    const input = await readJson(c, updateBillingSettingsSchema);
    const settings = await service.updateBillingSettings(
      tenantDb(c),
      requireTenant(c),
      input,
      c.var.clock.now(),
      auditActor(c),
    );
    c.header('Cache-Control', 'no-store');
    return ok(c, { settings });
  })

  .get('/branches/:branchId/billing', async (c) => {
    const billing = await service.branchBilling(
      tenantDb(c),
      requireTenant(c),
      c.req.param('branchId'),
      c.var.clock.now(),
    );
    c.header('Cache-Control', 'no-store');
    return ok(c, billing);
  })

  .get('/branches/:branchId/bills', async (c) => {
    const query = parseWith(billHistoryQuerySchema, c.req.query());
    const history = await service.billHistory(
      tenantDb(c),
      requireTenant(c),
      c.req.param('branchId'),
      query,
    );
    c.header('Cache-Control', 'no-store');
    return ok(c, history);
  })

  .get('/dining-sessions/:id/billing', async (c) => {
    const billing = await service.sessionBilling(
      tenantDb(c),
      requireTenant(c),
      c.req.param('id'),
      c.var.clock.now(),
    );
    c.header('Cache-Control', 'no-store');
    return ok(c, billing);
  })

  /** What a coupon and points would take off; nothing is used until the bill is issued. */
  .post('/dining-sessions/:id/offer', async (c) => {
    const input = await readJson(c, offerSchema);
    const offer = await service.quoteBillOffer(
      tenantDb(c),
      requireTenant(c),
      c.req.param('id'),
      input,
      c.var.clock.now(),
    );
    c.header('Cache-Control', 'no-store');
    return ok(c, { offer });
  })

  /** Issues the bill for the sitting's unbilled lines. Needs an `Idempotency-Key`. */
  .post('/dining-sessions/:id/bills', async (c) => {
    const input = await readJson(c, issueBillSchema);
    const { bill, replayed } = await service.issueBill(
      tenantDb(c),
      requireTenant(c),
      c.req.param('id'),
      c.req.header('Idempotency-Key'),
      input,
      c.var.clock.now(),
      auditActor(c),
    );
    c.header('Cache-Control', 'no-store');
    if (replayed) c.header('Idempotent-Replayed', 'true');
    return created(c, { bill });
  })

  .get('/bills/:id', async (c) => {
    const bill = await service.getBill(tenantDb(c), requireTenant(c), c.req.param('id'));
    c.header('Cache-Control', 'no-store');
    return ok(c, { bill });
  })

  /** Records a cash, card or UPI payment against the bill. Needs an `Idempotency-Key`. */
  .post('/bills/:id/payments', async (c) => {
    const input = await readJson(c, recordPaymentSchema);
    const { bill, replayed } = await recordPayment(
      tenantDb(c),
      requireTenant(c),
      c.req.param('id'),
      c.req.header('Idempotency-Key'),
      input,
      c.var.clock.now(),
      auditActor(c),
    );
    c.header('Cache-Control', 'no-store');
    if (replayed) c.header('Idempotent-Replayed', 'true');
    return created(c, { bill });
  });
