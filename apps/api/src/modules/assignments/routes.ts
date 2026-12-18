import {
  assignmentHistoryQuerySchema,
  assignTableSchema,
  bulkHandoverSchema,
  unassignTableSchema,
} from '@dinegrid/shared';
import { Hono } from 'hono';
import { z } from 'zod';
import type { AppEnv } from '../../env';
import { ok } from '../../lib/response';
import { parseWith, readJson } from '../../lib/validation';
import { requireTenant, tenantContext, tenantDb } from '../../middleware/tenant';
import { auditActor } from '../audit/service';
import * as service from './service';

const mineQuery = z.strictObject({ branchId: z.uuid().optional() });

/**
 * Waiter table assignments and handover (Task 2.2), mounted at `/api/v1/tenant`. Lists are
 * live state, so none is cached.
 */
export const assignmentRoutes = new Hono<AppEnv>()
  .use('/branches/:branchId/assignments', tenantContext())
  .use('/branches/:branchId/waiters', tenantContext())
  .use('/branches/:branchId/handover', tenantContext())
  .use('/assignments/*', tenantContext())
  .use('/tables/:tableId/assignment', tenantContext())
  .use('/tables/:tableId/assignments', tenantContext())

  .get('/branches/:branchId/assignments', async (c) => {
    const assignments = await service.listBranchAssignments(
      tenantDb(c),
      requireTenant(c),
      c.req.param('branchId'),
    );
    c.header('Cache-Control', 'no-store');
    return ok(c, { assignments });
  })

  .get('/branches/:branchId/waiters', async (c) => {
    const waiters = await service.listWaiters(
      tenantDb(c),
      requireTenant(c),
      c.req.param('branchId'),
    );
    c.header('Cache-Control', 'no-store');
    return ok(c, { waiters });
  })

  .post('/branches/:branchId/handover', async (c) => {
    const input = await readJson(c, bulkHandoverSchema);
    const assignments = await service.bulkHandover(
      tenantDb(c),
      requireTenant(c),
      c.req.param('branchId'),
      input,
      c.var.clock.now(),
      auditActor(c),
    );
    c.header('Cache-Control', 'no-store');
    return ok(c, { assignments });
  })

  .get('/assignments/mine', async (c) => {
    const { branchId } = parseWith(mineQuery, c.req.query());
    const assignments = await service.listMine(tenantDb(c), requireTenant(c), branchId);
    c.header('Cache-Control', 'no-store');
    return ok(c, { assignments });
  })

  .put('/tables/:tableId/assignment', async (c) => {
    const input = await readJson(c, assignTableSchema);
    const assignment = await service.assignTable(
      tenantDb(c),
      requireTenant(c),
      c.req.param('tableId'),
      input,
      c.var.clock.now(),
      auditActor(c),
    );
    c.header('Cache-Control', 'no-store');
    return ok(c, { assignment });
  })

  .delete('/tables/:tableId/assignment', async (c) => {
    const input = parseWith(unassignTableSchema, c.req.query());
    const released = await service.unassignTable(
      tenantDb(c),
      requireTenant(c),
      c.req.param('tableId'),
      input,
      c.var.clock.now(),
      auditActor(c),
    );
    c.header('Cache-Control', 'no-store');
    return ok(c, { released });
  })

  .get('/tables/:tableId/assignments', async (c) => {
    const query = parseWith(assignmentHistoryQuerySchema, c.req.query());
    const { assignments, nextCursor } = await service.tableHistory(
      tenantDb(c),
      requireTenant(c),
      c.req.param('tableId'),
      query,
    );
    c.header('Cache-Control', 'no-store');
    return ok(c, { assignments }, { meta: { nextCursor } });
  });
