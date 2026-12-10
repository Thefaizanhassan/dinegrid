import {
  createBranchSchema,
  updateBranchSchema,
  updateBranchSettingsSchema,
} from '@dinegrid/shared';
import { Hono } from 'hono';
import { z } from 'zod';
import type { AppEnv } from '../../env';
import { created, ok } from '../../lib/response';
import { parseWith, readJson } from '../../lib/validation';
import { authorize, requirePermission } from '../../middleware/permissions';
import { requireTenant, tenantContext, tenantDb } from '../../middleware/tenant';
import { auditActor } from '../audit/service';
import * as repo from './repo';
import * as service from './service';
import * as settings from './settings';

const listQuery = z.strictObject({
  status: z.enum(['active', 'archived', 'all']).default('active'),
});

/** `/api/v1/tenant/branches`: the active restaurant's branches. */
export const branchRoutes = new Hono<AppEnv>()
  .use('*', tenantContext())

  .get('/', requirePermission('branch.view'), async (c) => {
    const { status } = parseWith(listQuery, c.req.query());
    const { membership } = requireTenant(c);
    // Branch-limited members see only their own branches.
    const rows = await repo.listBranches(
      tenantDb(c),
      status,
      membership.allBranches ? undefined : membership.branchIds,
    );
    return ok(c, { branches: rows.map(service.toBranchDto) });
  })

  .post('/', requirePermission('branch.manage'), async (c) => {
    const input = await readJson(c, createBranchSchema);
    const branch = await service.createBranch(tenantDb(c), input, c.var.clock.now(), auditActor(c));
    return created(c, { branch: service.toBranchDto(branch) });
  })

  .get('/:branchId', async (c) => {
    authorize(requireTenant(c), 'branch.view', { branchId: c.req.param('branchId') });
    const branch = await service.getBranch(tenantDb(c), c.req.param('branchId'));
    return ok(c, { branch: service.toBranchDto(branch) });
  })

  .patch('/:branchId', requirePermission('branch.manage'), async (c) => {
    const input = await readJson(c, updateBranchSchema);
    const branch = await service.updateBranch(
      tenantDb(c),
      c.req.param('branchId'),
      input,
      c.var.clock.now(),
      auditActor(c),
    );
    return ok(c, { branch: service.toBranchDto(branch) });
  })

  .post('/:branchId/archive', requirePermission('branch.manage'), async (c) => {
    const branch = await service.setArchived(
      tenantDb(c),
      c.req.param('branchId'),
      true,
      c.var.clock.now(),
      auditActor(c),
    );
    return ok(c, { branch: service.toBranchDto(branch) });
  })

  .get('/:branchId/settings', async (c) => {
    const result = await settings.getSettings(
      tenantDb(c),
      requireTenant(c),
      c.req.param('branchId'),
    );
    c.header('Cache-Control', 'no-store');
    return ok(c, { settings: result });
  })

  .put('/:branchId/settings', async (c) => {
    const input = await readJson(c, updateBranchSettingsSchema);
    const result = await settings.updateSettings(
      tenantDb(c),
      requireTenant(c),
      c.req.param('branchId'),
      input,
      c.var.clock.now(),
      auditActor(c),
    );
    return ok(c, { settings: result });
  })

  .post('/:branchId/restore', requirePermission('branch.manage'), async (c) => {
    const branch = await service.setArchived(
      tenantDb(c),
      c.req.param('branchId'),
      false,
      c.var.clock.now(),
      auditActor(c),
    );
    return ok(c, { branch: service.toBranchDto(branch) });
  });
