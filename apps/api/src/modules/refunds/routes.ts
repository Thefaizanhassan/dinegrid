import { creditNoteSchema, refundPaymentSchema, refundUnappliedSchema } from '@dinegrid/shared';
import { Hono, type Context } from 'hono';
import type { AppEnv } from '../../env';
import { ok } from '../../lib/response';
import { readJson } from '../../lib/validation';
import { requireTenant, tenantContext, tenantDb } from '../../middleware/tenant';
import { auditActor } from '../audit/service';
import type { GatewayDeps } from '../gateway/service';
import * as service from './service';

const deps = (c: Context<AppEnv>): GatewayDeps => ({
  env: c.env,
  factory: c.var.gatewayFactoryOverride,
});

/**
 * Credit notes and refunds (Task 4.7), mounted at `/api/v1/tenant`. Each answers with the
 * bill as it now stands. Needs `refund.approve` at the bill's outlet.
 */
export const refundRoutes = new Hono<AppEnv>()
  .use('/bills/:id/credit-notes', tenantContext())
  .use('/bills/:id/refunds', tenantContext())
  .use('/online-payments/:id/refund', tenantContext())
  .use('/refunds/:id/retry', tenantContext())

  .post('/bills/:id/credit-notes', async (c) => {
    const input = await readJson(c, creditNoteSchema);
    const bill = await service.issueCreditNote(
      tenantDb(c),
      requireTenant(c),
      c.req.param('id'),
      input,
      c.var.clock.now(),
      auditActor(c),
    );
    return ok(c, { bill });
  })

  .post('/bills/:id/refunds', async (c) => {
    const input = await readJson(c, refundPaymentSchema);
    const bill = await service.refundPayment(
      tenantDb(c),
      requireTenant(c),
      c.req.param('id'),
      input,
      c.var.clock.now(),
      auditActor(c),
      deps(c),
    );
    return ok(c, { bill });
  })

  .post('/online-payments/:id/refund', async (c) => {
    const input = await readJson(c, refundUnappliedSchema);
    const bill = await service.refundUnapplied(
      tenantDb(c),
      requireTenant(c),
      c.req.param('id'),
      input,
      c.var.clock.now(),
      auditActor(c),
      deps(c),
    );
    return ok(c, { bill });
  })

  .post('/refunds/:id/retry', async (c) => {
    const bill = await service.retryRefund(
      tenantDb(c),
      requireTenant(c),
      c.req.param('id'),
      c.var.clock.now(),
      auditActor(c),
      deps(c),
    );
    return ok(c, { bill });
  });
