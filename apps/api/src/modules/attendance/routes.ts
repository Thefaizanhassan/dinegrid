import {
  addShiftSchema,
  correctShiftSchema,
  reportQuerySchema,
  startShiftSchema,
} from '@dinegrid/shared';
import { Hono, type Context } from 'hono';
import { z } from 'zod';
import type { AppEnv } from '../../env';
import { created, ok } from '../../lib/response';
import { parseWith, readJson } from '../../lib/validation';
import { requireTenant, tenantContext, tenantDb } from '../../middleware/tenant';
import { auditActor } from '../audit/service';
import * as service from './service';

const memberSchema = z.strictObject({ membershipId: z.uuid().optional() });
const who = (c: Context<AppEnv>) => [tenantDb(c), requireTenant(c)] as const;

/** Shifts, mounted at `/api/v1/tenant` (D-243). `me` acts only on the caller's own. */
export const attendanceRoutes = new Hono<AppEnv>()
  .use('/shifts', tenantContext())
  .use('/shifts/*', tenantContext())
  .get('/shifts/me', async (c) => {
    c.header('Cache-Control', 'no-store');
    return ok(c, { shift: await service.myShift(...who(c), c.var.clock.now()) });
  })
  .post('/shifts/me/start', async (c) => {
    const { branchId } = await readJson(c, startShiftSchema);
    return ok(c, { shift: await service.startMyShift(...who(c), branchId, c.var.clock.now()) });
  })
  .post('/shifts/me/end', async (c) =>
    ok(c, { shift: await service.endMyShift(...who(c), c.var.clock.now()) }),
  )
  .get('/shifts', async (c) => {
    const { membershipId, ...query } = c.req.query();
    const input = {
      ...parseWith(reportQuerySchema, query),
      ...parseWith(memberSchema, membershipId === undefined ? {} : { membershipId }),
    };
    c.header('Cache-Control', 'no-store');
    return ok(c, await service.listShifts(...who(c), input, c.var.clock.now()));
  })
  .post('/shifts', async (c) => {
    const input = await readJson(c, addShiftSchema);
    const now = c.var.clock.now();
    return created(c, { shift: await service.addShift(...who(c), input, now, auditActor(c)) });
  })
  .put('/shifts/:id', async (c) => {
    const input = await readJson(c, correctShiftSchema);
    const id = c.req.param('id');
    const now = c.var.clock.now();
    return ok(c, { shift: await service.correctShift(...who(c), id, input, now, auditActor(c)) });
  });
