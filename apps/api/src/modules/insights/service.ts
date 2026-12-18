import { istDayKey, lastIstDays, type TenantDashboardDto } from '@dinegrid/shared';
import type { TenantDb } from '../../db/tenant';
import type { TenantContext } from '../../env';
import { can } from '../../middleware/permissions';
import * as repo from './repo';

const DAY_MS = 86_400_000;
const IST_OFFSET_MS = 19_800_000;
const dayKeyOf = (dayNumber: number) => istDayKey(dayNumber * DAY_MS - IST_OFFSET_MS);

/**
 * The dashboard's figures for today and the last 7 days, over the outlets this member
 * covers. Money only with `report.financial.view` (owner, managers, accountant).
 */
export async function tenantDashboard(
  tdb: TenantDb,
  ctx: TenantContext,
  now: number,
): Promise<TenantDashboardDto> {
  const branchIds = ctx.membership.allBranches ? null : ctx.membership.branchIds;
  const money = can(ctx, 'report.financial.view');
  const days = lastIstDays(now, 7);
  const [first] = days;
  const today = days.at(-1);
  if (!first || !today) throw new Error('lastIstDays returned no days');
  const since = first.start;
  const [orderDays, saleDays, collected, open, sources] = await Promise.all([
    repo.ordersPerDay(tdb, branchIds, since),
    repo.salesPerDay(tdb, branchIds, since),
    money ? repo.collectedSince(tdb, branchIds, today.start) : Promise.resolve(null),
    repo.openTables(tdb, branchIds),
    repo.ordersBySource(tdb, branchIds, since),
  ]);
  const ordersOn = new Map(orderDays.map((d) => [dayKeyOf(d.day), d.count]));
  const salesOn = new Map(saleDays.map((d) => [dayKeyOf(d.day), d]));
  return {
    today: {
      orders: ordersOn.get(today.key) ?? 0,
      openTables: open,
      billsIssued: salesOn.get(today.key)?.count ?? 0,
      salesMinor: money ? (salesOn.get(today.key)?.salesMinor ?? 0) : null,
      collectedMinor: collected,
    },
    days: days.map((d) => ({
      day: d.key,
      orders: ordersOn.get(d.key) ?? 0,
      salesMinor: money ? (salesOn.get(d.key)?.salesMinor ?? 0) : null,
    })),
    bySource: sources.map((s) => ({
      source: s.source,
      orders: s.count,
      totalMinor: money ? s.totalMinor : null,
    })),
  };
}
