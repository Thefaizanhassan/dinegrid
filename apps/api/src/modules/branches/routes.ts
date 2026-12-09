import { createBranchSchema, updateBranchSchema } from '@dinegrid/shared';
import { Hono } from 'hono';
import { z } from 'zod';
import type { AppEnv } from '../../env';
import { errors } from '../../lib/errors';
import { created, ok } from '../../lib/response';
import { parseWith, readJson } from '../../lib/validation';
import { requirePermission } from '../../middleware/permissions';
import { requireTenant, tenantContext, tenantDb } from '../../middleware/tenant';
import * as repo from './repo';
import * as service from './service';

const listQuery = z.strictObject({
  status: z.enum(['active', 'archived', 'all']).default('active'),
});

/** `/api/v1/tenant/branches`: the active restaurant's branches. */
export const branchRoutes = new Hono<AppEnv>()
  .use('*', tenantContext())

  .get('/', requirePermission('branch.view'), async (c) => {
    const { status } = parseWith(listQuery, c.req.query());
    // Branch-limited members see only their branches; branch assignment arrives in Task 1.8,
    // until then they see none.
    if (!requireTenant(c).membership.allBranches) return ok(c, { branches: [] });
    const rows = await repo.listBranches(tenantDb(c), status);
    return ok(c, { branches: rows.map(service.toBranchDto) });
  })

  .post('/', requirePermission('branch.manage'), async (c) => {
    const input = await readJson(c, createBranchSchema);
    const branch = await service.createBranch(tenantDb(c), input, c.var.clock.now());
    return created(c, { branch: service.toBranchDto(branch) });
  })

  .get('/:branchId', requirePermission('branch.view'), async (c) => {
    if (!requireTenant(c).membership.allBranches) throw errors.notFound('Branch');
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
    );
    return ok(c, { branch: service.toBranchDto(branch) });
  })

  .post('/:branchId/archive', requirePermission('branch.manage'), async (c) => {
    const branch = await service.setArchived(
      tenantDb(c),
      c.req.param('branchId'),
      true,
      c.var.clock.now(),
    );
    return ok(c, { branch: service.toBranchDto(branch) });
  })

  .post('/:branchId/restore', requirePermission('branch.manage'), async (c) => {
    const branch = await service.setArchived(
      tenantDb(c),
      c.req.param('branchId'),
      false,
      c.var.clock.now(),
    );
    return ok(c, { branch: service.toBranchDto(branch) });
  });
