import {
  istDayKey,
  istDayStart,
  type Permission,
  type ReportQuery,
  type ReportScope,
} from '@dinegrid/shared';
import type { TenantDb } from '../../db/tenant';
import type { TenantContext } from '../../env';
import { errors } from '../../lib/errors';
import { DAY_MS } from '../../lib/time';
import { authorize } from '../../middleware/permissions';
import { listBranches } from '../branches/repo';
import { requireFeature } from '../subscriptions/service';
import type { Scope } from './repo';

/** Every outlet the member covers, archived ones too: their past still counts. */
export async function coveredBranches(tdb: TenantDb, ctx: TenantContext) {
  const { allBranches, branchIds } = ctx.membership;
  return listBranches(tdb, 'all', allBranches ? undefined : branchIds);
}

/**
 * What one report may read (D-240): the plan feature and permission first, then one outlet
 * the member covers, or all of theirs, which with more than one needs `multi_branch_reports`.
 */
export async function reportScope(
  tdb: TenantDb,
  ctx: TenantContext,
  query: ReportQuery,
  permission: Permission,
  now: number,
): Promise<ReportScope & { period: Scope }> {
  const ent = await requireFeature(tdb, now, 'advanced_reports');
  authorize(ctx, permission, query.branchId === undefined ? {} : { branchId: query.branchId });
  const covered = await coveredBranches(tdb, ctx);
  const chosen = query.branchId ? covered.filter((b) => b.id === query.branchId) : covered;
  if (query.branchId && chosen.length === 0) throw errors.notFound('Branch');
  if (chosen.length > 1 && !ent.plan?.features.includes('multi_branch_reports')) {
    throw errors.featureNotInPlan('multi_branch_reports');
  }
  const today = istDayKey(now);
  if (query.from > today) {
    throw errors.validation([{ path: 'from', message: 'Must not be in the future' }]);
  }
  const to = query.to > today ? today : query.to;
  return {
    from: query.from,
    to,
    branches: chosen.map((b) => ({ id: b.id, name: b.name })),
    period: {
      branchIds: chosen.map((b) => b.id),
      from: istDayStart(query.from),
      to: istDayStart(to) + DAY_MS,
    },
  };
}
