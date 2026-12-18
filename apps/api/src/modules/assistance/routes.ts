import { createAssistanceSchema } from '@dinegrid/shared';
import { Hono } from 'hono';
import { createDb } from '../../db/client';
import type { AppEnv } from '../../env';
import { created, ok } from '../../lib/response';
import { readJson } from '../../lib/validation';
import { requireTenant, tenantContext, tenantDb } from '../../middleware/tenant';
import { auditActor } from '../audit/service';
import { sessionMeta } from '../auth/routes';
import { readGuestCookie } from '../dining/cookie';
import * as service from './service';

/**
 * `/api/v1/guest/assistance`: a guest at the table calls a waiter or asks for the bill
 * (Task 3.4). The table comes from the guest's cookie.
 */
export const guestAssistanceRoutes = new Hono<AppEnv>()
  .get('/assistance', async (c) => {
    const result = await service.guestRequests(
      createDb(c.env.DB),
      readGuestCookie(c),
      c.var.clock.now(),
    );
    c.header('Cache-Control', 'no-store');
    return ok(c, result);
  })
  .post('/assistance', async (c) => {
    const input = await readJson(c, createAssistanceSchema);
    const result = await service.requestAssistance(
      {
        db: createDb(c.env.DB),
        d1: c.env.DB,
        now: c.var.clock.now(),
        ip: sessionMeta(c).ip ?? 'unknown',
      },
      readGuestCookie(c),
      input,
    );
    c.header('Cache-Control', 'no-store');
    // An open request of that kind already existed: 200 with it, not a second one.
    return result.created ? created(c, result) : ok(c, result);
  })
  .post('/assistance/:id/cancel', async (c) => {
    const result = await service.cancelRequest(
      createDb(c.env.DB),
      readGuestCookie(c),
      c.req.param('id'),
      c.var.clock.now(),
    );
    c.header('Cache-Control', 'no-store');
    return ok(c, result);
  });

/** Staff: requests to answer and the waiter's screen, mounted at `/api/v1/tenant`. */
export const assistanceRoutes = new Hono<AppEnv>()
  .use('/branches/:branchId/assistance', tenantContext())
  .use('/branches/:branchId/waiter', tenantContext())
  .use('/assistance/*', tenantContext())

  .get('/branches/:branchId/assistance', async (c) => {
    const requests = await service.branchRequests(
      tenantDb(c),
      requireTenant(c),
      c.req.param('branchId'),
    );
    c.header('Cache-Control', 'no-store');
    return ok(c, { requests });
  })

  .get('/branches/:branchId/waiter', async (c) => {
    const waiter = await service.waiterView(
      tenantDb(c),
      requireTenant(c),
      c.req.param('branchId'),
      c.var.clock.now(),
    );
    c.header('Cache-Control', 'no-store');
    return ok(c, { waiter });
  })

  .post('/assistance/:id/acknowledge', async (c) => {
    const request = await service.acknowledge(
      tenantDb(c),
      requireTenant(c),
      c.req.param('id'),
      c.var.clock.now(),
      auditActor(c),
    );
    return ok(c, { request });
  })

  .post('/assistance/:id/resolve', async (c) => {
    const request = await service.resolve(
      tenantDb(c),
      requireTenant(c),
      c.req.param('id'),
      c.var.clock.now(),
      auditActor(c),
    );
    return ok(c, { request });
  });
