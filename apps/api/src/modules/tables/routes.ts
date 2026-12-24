import {
  createFloorSchema,
  createTableSchema,
  floorLayoutSchema,
  updateFloorSchema,
  updateTableSchema,
} from '@dinegrid/shared';
import { Hono, type Context } from 'hono';
import { z } from 'zod';
import type { AppEnv } from '../../env';
import { created, ok } from '../../lib/response';
import { parseWith, readJson } from '../../lib/validation';
import { requireTenant, tenantContext, tenantDb } from '../../middleware/tenant';
import { auditActor } from '../audit/service';
import * as repo from './repo';
import * as service from './service';

const listQuery = z.strictObject({
  status: z.enum(['active', 'archived', 'all']).default('active'),
});

/** The base address printed in QR codes. */
function guestBase(c: Context<AppEnv>) {
  return c.env.GUEST_BASE_URL || new URL(c.req.url).origin;
}

function tableJson(c: Context<AppEnv>, found: Awaited<ReturnType<typeof service.getTable>>) {
  return { table: service.toTableDto(found.table, found.qr, guestBase(c)) };
}

/**
 * Floors and tables of the active restaurant's outlets (Task 2.1), mounted at
 * `/api/v1/tenant`. Reading needs `branch.view` in that outlet; changes need `table.manage`.
 */
export const tableRoutes = new Hono<AppEnv>()
  .use('/branches/:branchId/floors', tenantContext())
  .use('/branches/:branchId/floors/*', tenantContext())
  .use('/branches/:branchId/tables', tenantContext())
  .use('/floors/*', tenantContext())
  .use('/tables/*', tenantContext())

  .get('/branches/:branchId/floors', async (c) => {
    const { status } = parseWith(listQuery, c.req.query());
    const branchId = c.req.param('branchId');
    await service.activeBranch(tenantDb(c), requireTenant(c), branchId, 'branch.view');
    const floors = await repo.listFloors(tenantDb(c), branchId, status);
    return ok(c, { floors: floors.map(service.toFloorDto) });
  })

  .post('/branches/:branchId/floors', async (c) => {
    const input = await readJson(c, createFloorSchema);
    const floor = await service.createFloor(
      tenantDb(c),
      requireTenant(c),
      c.req.param('branchId'),
      input,
      c.var.clock.now(),
      auditActor(c),
    );
    return created(c, { floor: service.toFloorDto(floor) });
  })

  .put('/branches/:branchId/floors/:floorId/layout', async (c) => {
    const input = await readJson(c, floorLayoutSchema);
    const floor = await service.arrangeFloor(
      tenantDb(c),
      requireTenant(c),
      c.req.param('branchId'),
      c.req.param('floorId'),
      input,
      c.var.clock.now(),
      auditActor(c),
    );
    return ok(c, { floor: { id: floor.id, arrangedAt: floor.arrangedAt } });
  })

  .patch('/floors/:floorId', async (c) => {
    const input = await readJson(c, updateFloorSchema);
    const floor = await service.updateFloor(
      tenantDb(c),
      requireTenant(c),
      c.req.param('floorId'),
      input,
      c.var.clock.now(),
      auditActor(c),
    );
    return ok(c, { floor: service.toFloorDto(floor) });
  })

  .post('/floors/:floorId/archive', async (c) => {
    const floor = await service.setFloorArchived(
      tenantDb(c),
      requireTenant(c),
      c.req.param('floorId'),
      true,
      c.var.clock.now(),
      auditActor(c),
    );
    return ok(c, { floor: service.toFloorDto(floor) });
  })

  .post('/floors/:floorId/restore', async (c) => {
    const floor = await service.setFloorArchived(
      tenantDb(c),
      requireTenant(c),
      c.req.param('floorId'),
      false,
      c.var.clock.now(),
      auditActor(c),
    );
    return ok(c, { floor: service.toFloorDto(floor) });
  })

  .get('/branches/:branchId/tables', async (c) => {
    const { status } = parseWith(listQuery, c.req.query());
    const branchId = c.req.param('branchId');
    await service.activeBranch(tenantDb(c), requireTenant(c), branchId, 'branch.view');
    const rows = await repo.listTables(tenantDb(c), branchId, status);
    const base = guestBase(c);
    c.header('Cache-Control', 'no-store');
    return ok(c, { tables: rows.map((r) => service.toTableDto(r.table, r.qr, base)) });
  })

  .post('/branches/:branchId/tables', async (c) => {
    const input = await readJson(c, createTableSchema);
    const found = await service.createTable(
      tenantDb(c),
      requireTenant(c),
      c.req.param('branchId'),
      input,
      c.var.clock.now(),
      auditActor(c),
    );
    return created(c, tableJson(c, found));
  })

  .get('/tables/:tableId', async (c) => {
    const found = await service.getTable(tenantDb(c), requireTenant(c), c.req.param('tableId'));
    c.header('Cache-Control', 'no-store');
    return ok(c, tableJson(c, found));
  })

  .patch('/tables/:tableId', async (c) => {
    const input = await readJson(c, updateTableSchema);
    const found = await service.updateTable(
      tenantDb(c),
      requireTenant(c),
      c.req.param('tableId'),
      input,
      c.var.clock.now(),
      auditActor(c),
    );
    return ok(c, tableJson(c, found));
  })

  .post('/tables/:tableId/archive', async (c) => {
    const found = await service.setTableArchived(
      tenantDb(c),
      requireTenant(c),
      c.req.param('tableId'),
      true,
      c.var.clock.now(),
      auditActor(c),
    );
    return ok(c, tableJson(c, found));
  })

  .post('/tables/:tableId/restore', async (c) => {
    const found = await service.setTableArchived(
      tenantDb(c),
      requireTenant(c),
      c.req.param('tableId'),
      false,
      c.var.clock.now(),
      auditActor(c),
    );
    return ok(c, tableJson(c, found));
  })

  .post('/tables/:tableId/qr/regenerate', async (c) => {
    const found = await service.regenerateQr(
      tenantDb(c),
      requireTenant(c),
      c.req.param('tableId'),
      c.var.clock.now(),
      auditActor(c),
    );
    c.header('Cache-Control', 'no-store');
    return ok(c, tableJson(c, found));
  });
