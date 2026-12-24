import type { OrderSource } from './channels';
import type { LowStockDto } from './inventory';
import { dayStartIst } from './subscriptions';

/**
 * Figures for the restaurant's dashboard and the Super Admin's insights (owner request:
 * "track business growth"). Days are India days (midnight to midnight IST).
 */

const DAY_MS = 86_400_000;
const IST_OFFSET_MS = 19_800_000;

/** "2026-12-15": the India day of a moment. */
export function istDayKey(ms: number): string {
  return new Date(ms + IST_OFFSET_MS).toISOString().slice(0, 10);
}

/** The India days ending with today's, oldest first: [start ms, key] of each. */
export function lastIstDays(now: number, count: number): { start: number; key: string }[] {
  const today = dayStartIst(now);
  return Array.from({ length: count }, (_, i) => {
    const start = today - (count - 1 - i) * DAY_MS;
    return { start, key: istDayKey(start) };
  });
}

/** One India day of a restaurant: orders taken, and sales billed (null without access). */
export type DayFiguresDto = { day: string; orders: number; salesMinor: number | null };

/** `GET /tenant/dashboard`: today across the outlets this member covers. */
export type TenantDashboardDto = {
  today: {
    /** Orders placed today, turned-down orders left out. */
    orders: number;
    /** Tables with guests seated now. */
    openTables: number;
    billsIssued: number;
    /** Bills issued today, less their credit notes; null without financial reports. */
    salesMinor: number | null;
    /** Payments taken today, less refunds made today; null without financial reports. */
    collectedMinor: number | null;
  };
  /** The last 7 India days, today last. */
  days: DayFiguresDto[];
  /**
   * Task 5.4: stock that is low or below zero, worst first (a few lines, and how many in
   * all). Null without `inventory.view` or when the plan has no inventory.
   */
  lowStock: { total: number; lines: LowStockDto[] } | null;
  /**
   * D-215: orders of the last 7 days by source, busiest first; turned-down and cancelled
   * ones left out. Platform totals are what the platform reported (not settled amounts);
   * null without financial reports.
   */
  bySource: { source: OrderSource; orders: number; totalMinor: number | null }[];
};

/** "+12 %", "−4 %", or null when there is nothing to compare with. */
export function changeText(now: number, before: number): string | null {
  if (before <= 0) return null;
  const pct = Math.round(((now - before) / before) * 100);
  return pct === 0 ? '0 %' : `${pct > 0 ? '+' : '−'}${Math.abs(pct)} %`;
}

/** "2026-12": the India month of a moment. */
export function istMonthKey(ms: number): string {
  return istDayKey(ms).slice(0, 7);
}

/** The India months ending with this one, oldest first: [start ms, key] of each. */
export function lastIstMonths(now: number, count: number): { start: number; key: string }[] {
  const local = new Date(now + IST_OFFSET_MS);
  const year = local.getUTCFullYear();
  const month = local.getUTCMonth();
  return Array.from({ length: count }, (_, i) => {
    const start = Date.UTC(year, month - (count - 1 - i), 1) - IST_OFFSET_MS;
    return { start, key: istMonthKey(start) };
  });
}

/** One India day or month across the platform. */
export type GrowthFiguresDto = {
  /** "2026-12-15" for a day, "2026-12" for a month. */
  period: string;
  orders: number;
  /** Bills issued, less credit notes. */
  salesMinor: number;
  /** Restaurants that registered. */
  newRestaurants: number;
};

/** `GET /platform/insights`: how the business is growing, for the Super Admin. */
export type PlatformInsightsDto = {
  restaurants: {
    total: number;
    /** By the restaurant's status: pending_approval, active, suspended... */
    byStatus: { status: string; count: number }[];
    /** At least one order in the last 7 days. */
    activeLast7Days: number;
  };
  subscriptions: {
    /** By what the subscription means today: trialing, active, grace, expired... */
    byStatus: { status: string; count: number }[];
    byPlan: { plan: string; count: number }[];
    /** Paying now after a free trial. */
    convertedFromTrial: number;
    /** Trials that ended without a paid plan. */
    trialsLapsed: number;
  };
  /** The last 30 India days, today last. */
  days: GrowthFiguresDto[];
  /** The last 6 India months, this one last. */
  months: GrowthFiguresDto[];
  /** Highest sales in the last 30 days. */
  topRestaurants: { tenantId: string; name: string; orders: number; salesMinor: number }[];
};

/** `GET /platform/tenants/:id/insights`: one restaurant's trading, for sales and support. */
export type TenantInsightsDto = {
  /** The last 30 India days, today last. */
  days: GrowthFiguresDto[];
  /** The last 6 India months, this one last. */
  months: GrowthFiguresDto[];
  last30Days: {
    orders: number;
    salesMinor: number;
    /** Payments taken less refunds. */
    collectedMinor: number;
    /** Sales per bill; null without bills. */
    averageBillMinor: number | null;
    /** Days with at least one order. */
    tradingDays: number;
  };
  /** The 30 days before those, to compare with. */
  previous30Days: { orders: number; salesMinor: number };
  allTime: {
    orders: number;
    salesMinor: number;
    firstOrderAt: number | null;
    lastOrderAt: number | null;
  };
  setup: { outlets: number; tables: number; staff: number; dishes: number };
  /** Most ordered in the last 30 days. */
  topDishes: { name: string; quantity: number; salesMinor: number }[];
  /** The latest sign-in of any member. */
  lastSignInAt: number | null;
};
