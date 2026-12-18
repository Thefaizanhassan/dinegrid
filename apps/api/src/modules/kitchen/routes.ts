import {
  createStationSchema,
  kitchenChangeSchema,
  setStationRoutesSchema,
  updateStationSchema,
} from '@dinegrid/shared';
import { Hono } from 'hono';
import type { AppEnv } from '../../env';
import { created, ok } from '../../lib/response';
import { readJson } from '../../lib/validation';
import { requireTenant, tenantContext, tenantDb } from '../../middleware/tenant';
import { auditActor } from '../audit/service';
import * as service from './service';

/** Kitchen stations, routes and the kitchen display (Task 3.3), mounted at `/api/v1/tenant`. */
export const kitchenRoutes = new Hono<AppEnv>()
  .use('/branches/:branchId/stations', tenantContext())
  .use('/branches/:branchId/stations/*', tenantContext())
  .use('/branches/:branchId/kitchen', tenantContext())
  .use('/stations/*', tenantContext())
  .use('/kitchen/*', tenantContext())

  .get('/branches/:branchId/stations', async (c) => {
    const result = await service.stationsOf(tenantDb(c), requireTenant(c), c.req.param('branchId'));
    c.header('Cache-Control', 'no-store');
    return ok(c, result);
  })

  .post('/branches/:branchId/stations', async (c) => {
    const input = await readJson(c, createStationSchema);
    const station = await service.createStation(
      tenantDb(c),
      requireTenant(c),
      c.req.param('branchId'),
      input,
      c.var.clock.now(),
      auditActor(c),
    );
    return created(c, { station });
  })

  .put('/branches/:branchId/stations/routes', async (c) => {
    const input = await readJson(c, setStationRoutesSchema);
    const result = await service.setRoutes(
      tenantDb(c),
      requireTenant(c),
      c.req.param('branchId'),
      input,
      c.var.clock.now(),
      auditActor(c),
    );
    return ok(c, result);
  })

  .patch('/stations/:id', async (c) => {
    const input = await readJson(c, updateStationSchema);
    const station = await service.updateStation(
      tenantDb(c),
      requireTenant(c),
      c.req.param('id'),
      input,
      c.var.clock.now(),
      auditActor(c),
    );
    return ok(c, { station });
  })

  .post('/stations/:id/archive', async (c) => {
    const station = await service.archiveStation(
      tenantDb(c),
      requireTenant(c),
      c.req.param('id'),
      c.var.clock.now(),
      auditActor(c),
    );
    return ok(c, { station });
  })

  .get('/branches/:branchId/kitchen', async (c) => {
    const kitchen = await service.kitchenView(
      tenantDb(c),
      requireTenant(c),
      c.req.param('branchId'),
      c.req.query('station'),
    );
    c.header('Cache-Control', 'no-store');
    return ok(c, { kitchen });
  })

  .post('/kitchen/items/move', async (c) => {
    const input = await readJson(c, kitchenChangeSchema);
    const result = await service.changeItems(
      tenantDb(c),
      requireTenant(c),
      input,
      c.var.clock.now(),
      auditActor(c),
    );
    c.header('Cache-Control', 'no-store');
    return ok(c, result);
  });
