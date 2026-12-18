import {
  effectiveSubscriptionStatus,
  istDayKey,
  istMonthKey,
  lastIstDays,
  lastIstMonths,
  type GrowthFiguresDto,
  type PlatformInsightsDto,
  type TenantInsightsDto,
} from '@dinegrid/shared';
import type { Database } from '../../db/client';
import { TenantDb } from '../../db/tenant';
import { errors } from '../../lib/errors';
import { isUuid } from '../../lib/id';
import * as insights from '../insights/repo';
import { usage } from '../subscriptions/service';
import * as repo from './repo';

/**
 * The Super Admin's growth figures (owner request: "track business growth, measure
 * improvements, and use performance insights for future sales pitches"). Days and months
 * are India time. Sales are bills issued, less credit notes.
 */

const DAY_MS = 86_400_000;

type DayRow = { day: number; count?: number; salesMinor?: number };

/** Lays rows keyed by India day number over the last 30 days and the last 6 months. */
function periods(
  now: number,
  orderRows: DayRow[],
  salesRows: DayRow[],
  registrationRows: DayRow[] = [],
) {
  const days = lastIstDays(now, 30);
  const months = lastIstMonths(now, 6);
  const blank = (period: string): GrowthFiguresDto => ({
    period,
    orders: 0,
    salesMinor: 0,
    newRestaurants: 0,
  });
  const byDay = new Map(days.map((d) => [d.key, blank(d.key)]));
  const byMonth = new Map(months.map((m) => [m.key, blank(m.key)]));
  const add = (rows: DayRow[], field: keyof Omit<GrowthFiguresDto, 'period'>) => {
    for (const row of rows) {
      // The day number is whole India days since 1970; noon of it names the day.
      const ms = row.day * DAY_MS + DAY_MS / 2 - 19_800_000;
      const value = field === 'salesMinor' ? (row.salesMinor ?? 0) : (row.count ?? 0);
      const day = byDay.get(istDayKey(ms));
      if (day) day[field] += value;
      const month = byMonth.get(istMonthKey(ms));
      if (month) month[field] += value;
    }
  };
  add(orderRows, 'orders');
  add(salesRows, 'salesMinor');
  add(registrationRows, 'newRestaurants');
  return { days: [...byDay.values()], months: [...byMonth.values()] };
}

const tally = (values: string[]) => {
  const counts = new Map<string, number>();
  for (const v of values) counts.set(v, (counts.get(v) ?? 0) + 1);
  return [...counts].map(([key, count]) => ({ key, count })).sort((a, b) => b.count - a.count);
};

export async function platformInsights(db: Database, now: number): Promise<PlatformInsightsDto> {
  const since = Math.min(
    lastIstMonths(now, 6)[0]?.start ?? now,
    lastIstDays(now, 30)[0]?.start ?? now,
  );
  const last30 = lastIstDays(now, 30)[0]?.start ?? now;
  const last7 = lastIstDays(now, 7)[0]?.start ?? now;
  const [statusRows, subs, orderRows, salesRows, regRows, active7, top] = await Promise.all([
    repo.tenantsByStatus(db),
    repo.allSubscriptions(db),
    repo.platformOrdersPerDay(db, since),
    repo.platformSalesPerDay(db, since),
    repo.registrationsPerDay(db, since),
    repo.tenantsWithOrdersSince(db, last7),
    repo.topTenantsBySales(db, last30, 10),
  ]);
  const effective = subs.map((s) => effectiveSubscriptionStatus(s, now, s.tenantStatus));
  return {
    restaurants: {
      total: statusRows.reduce((sum, r) => sum + r.count, 0),
      byStatus: statusRows.map((r) => ({ status: r.status, count: r.count })),
      activeLast7Days: active7,
    },
    subscriptions: {
      byStatus: tally(effective).map(({ key, count }) => ({ status: key, count })),
      byPlan: tally(subs.map((s) => s.plan)).map(({ key, count }) => ({ plan: key, count })),
      convertedFromTrial: subs.filter(
        (s, i) => s.status === 'active' && s.trialEndsAt !== null && effective[i] === 'active',
      ).length,
      trialsLapsed: subs.filter(
        (s, i) =>
          s.status === 'trialing' && (effective[i] === 'grace' || effective[i] === 'expired'),
      ).length,
    },
    ...periods(now, orderRows, salesRows, regRows),
    topRestaurants: top.map((t) => ({
      tenantId: t.tenantId,
      name: t.name,
      orders: t.orders,
      salesMinor: t.salesMinor,
    })),
  };
}

export async function tenantInsights(
  db: Database,
  tenantId: string,
  now: number,
): Promise<TenantInsightsDto> {
  if (!isUuid(tenantId) || !(await repo.findTenant(db, tenantId))) {
    throw errors.notFound('Restaurant');
  }
  const tdb = new TenantDb(db, tenantId);
  const days = lastIstDays(now, 60);
  const start60 = days[0]?.start ?? now;
  const start30 = days[30]?.start ?? now;
  const since = Math.min(start60, lastIstMonths(now, 6)[0]?.start ?? now);
  const [orderRows, salesRows, collected, ever, setup, dishes, top, signIn] = await Promise.all([
    insights.ordersPerDay(tdb, null, since),
    insights.salesPerDay(tdb, null, since),
    insights.collectedSince(tdb, null, start30),
    insights.allTime(tdb),
    usage(tdb, now),
    insights.dishCount(tdb),
    insights.topDishes(tdb, start30, 5),
    repo.lastSignInAt(db, tenantId),
  ]);
  const dayStart = (day: number) => day * DAY_MS - 19_800_000;
  const within = (rows: DayRow[], from: number, to: number) =>
    rows.filter((r) => dayStart(r.day) >= from && dayStart(r.day) < to);
  const sum = (rows: DayRow[], field: 'count' | 'salesMinor') =>
    rows.reduce((total, r) => total + (r[field] ?? 0), 0);
  const recentOrders = within(orderRows, start30, Infinity);
  const recentSales = within(salesRows, start30, Infinity);
  const bills30 = sum(recentSales, 'count');
  const sales30 = sum(recentSales, 'salesMinor');
  return {
    ...periods(now, orderRows, salesRows),
    last30Days: {
      orders: sum(recentOrders, 'count'),
      salesMinor: sales30,
      collectedMinor: collected,
      averageBillMinor: bills30 > 0 ? Math.round(sales30 / bills30) : null,
      tradingDays: recentOrders.filter((r) => (r.count ?? 0) > 0).length,
    },
    previous30Days: {
      orders: sum(within(orderRows, start60, start30), 'count'),
      salesMinor: sum(within(salesRows, start60, start30), 'salesMinor'),
    },
    allTime: ever,
    setup: { outlets: setup.branches, tables: setup.tables, staff: setup.staff, dishes },
    topDishes: top,
    lastSignInAt: signIn,
  };
}
