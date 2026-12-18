import {
  markNotificationsReadSchema,
  notificationListQuerySchema,
  notificationPrefsSchema,
  setDutySchema,
} from '@dinegrid/shared';
import { Hono } from 'hono';
import type { AppEnv } from '../../env';
import { ok } from '../../lib/response';
import { parseWith, readJson } from '../../lib/validation';
import { requireTenant, tenantContext, tenantDb } from '../../middleware/tenant';
import { auditActor } from '../audit/service';
import * as service from './service';

/**
 * Duty and staff notifications (D-210), mounted at `/api/v1/tenant`. A member only ever
 * reads and marks their own notifications.
 */
export const staffRoutes = new Hono<AppEnv>()
  .use('/branches/:branchId/duty', tenantContext())
  .use('/notifications', tenantContext())
  .use('/notifications/*', tenantContext())

  .put('/branches/:branchId/duty', async (c) => {
    const input = await readJson(c, setDutySchema);
    const duty = await service.setDuty(
      tenantDb(c),
      requireTenant(c),
      c.req.param('branchId'),
      input,
      c.var.clock.now(),
      auditActor(c),
    );
    c.header('Cache-Control', 'no-store');
    return ok(c, { duty });
  })

  .get('/notifications', async (c) => {
    const query = parseWith(notificationListQuerySchema, c.req.query());
    const { notifications, unread, nextCursor } = await service.listNotifications(
      tenantDb(c),
      requireTenant(c),
      query,
    );
    c.header('Cache-Control', 'no-store');
    return ok(c, { notifications, unread }, { meta: { nextCursor } });
  })

  .post('/notifications/read', async (c) => {
    const input = await readJson(c, markNotificationsReadSchema);
    const result = await service.markRead(tenantDb(c), requireTenant(c), input, c.var.clock.now());
    c.header('Cache-Control', 'no-store');
    return ok(c, result);
  })

  .get('/notifications/preferences', async (c) => {
    const preferences = await service.getPrefs(tenantDb(c), requireTenant(c));
    c.header('Cache-Control', 'no-store');
    return ok(c, { preferences });
  })

  .put('/notifications/preferences', async (c) => {
    const input = await readJson(c, notificationPrefsSchema);
    const preferences = await service.savePrefs(
      tenantDb(c),
      requireTenant(c),
      input,
      c.var.clock.now(),
    );
    c.header('Cache-Control', 'no-store');
    return ok(c, { preferences });
  });
