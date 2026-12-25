import { z } from 'zod';
import type { OrderSource } from './channels';
import { istDayKey } from './insights';
import { bpsToPercent, fractionOf } from './money';
import type { PaymentMethod } from './payments';
import type { MembershipRole } from './tenancy';

/** Reports and staff performance (Phase 7, D-240 to D-243). Days are India days. */

const DAY_MS = 86_400_000;
const IST_OFFSET_MS = 19_800_000;
const HOUR_MS = 3_600_000;

/** The longest period one report covers: three years, so that years can be compared. */
export const REPORT_DAYS_MAX = 1096;

const dayKey = z.iso.date('Choose a date');
const dayNumber = (key: string) => Date.parse(`${key}T00:00:00Z`) / DAY_MS;
const keyOf = (n: number) => new Date(n * DAY_MS).toISOString().slice(0, 10);

/** `GET /tenant/reports/*`: both days included; without an outlet, all the member covers. */
export const reportQuerySchema = z
  .strictObject({ from: dayKey, to: dayKey, branchId: z.uuid().optional() })
  .refine((v) => v.from <= v.to, { path: ['to'], message: 'Must not be before the first day' })
  .refine((v) => dayNumber(v.to) - dayNumber(v.from) < REPORT_DAYS_MAX, {
    path: ['to'],
    message: 'At most three years',
  });
export type ReportQuery = z.infer<typeof reportQuerySchema>;

/** The moment an India day starts. */
export const istDayStart = (key: string) => Date.parse(`${key}T00:00:00Z`) - IST_OFFSET_MS;

/** How many days from the first to the last, both included. */
export const daysIn = (from: string, to: string) => dayNumber(to) - dayNumber(from) + 1;

/** The same number of days just before a period, to compare with. */
export function periodBefore(from: string, to: string): { from: string; to: string } {
  const start = dayNumber(from);
  return { from: keyOf(start - daysIn(from, to)), to: keyOf(start - 1) };
}

export const REPORT_PRESETS = [
  ['today', 'Today'],
  ['yesterday', 'Yesterday'],
  ['last7', 'Last 7 days'],
  ['last30', 'Last 30 days'],
  ['month', 'This month'],
  ['last_month', 'Last month'],
  ['quarter', 'This quarter'],
  ['year', 'This year'],
  ['last12', 'Last 12 months'],
] as const;
export type ReportPreset = (typeof REPORT_PRESETS)[number][0];

export function presetPeriod(preset: ReportPreset, now: number): { from: string; to: string } {
  const today = istDayKey(now);
  const n = dayNumber(today);
  const [y, m] = today.split('-').map(Number) as [number, number];
  const first = (year: number, month: number) =>
    new Date(Date.UTC(year, month - 1, 1)).toISOString().slice(0, 10);
  switch (preset) {
    case 'today':
      return { from: today, to: today };
    case 'yesterday':
      return { from: keyOf(n - 1), to: keyOf(n - 1) };
    case 'last7':
      return { from: keyOf(n - 6), to: today };
    case 'last30':
      return { from: keyOf(n - 29), to: today };
    case 'month':
      return { from: first(y, m), to: today };
    case 'last_month':
      return { from: first(y, m - 1), to: keyOf(dayNumber(first(y, m)) - 1) };
    case 'quarter':
      return { from: first(y, m - ((m - 1) % 3)), to: today };
    case 'year':
      return { from: first(y, 1), to: today };
    case 'last12':
      return { from: first(y, m - 11), to: today };
  }
}

// ---------------------------------------------------------------- sales by day, week, month, year

export const REPORT_GROUPS = ['day', 'week', 'month', 'year'] as const;
export type ReportGroup = (typeof REPORT_GROUPS)[number];

export type SalesFigures = { salesMinor: number; bills: number; platformOrders: number };
export type SalesDayDto = SalesFigures & { day: string };

/** The day, the week's Monday, `2026-12` or `2026`. */
export function groupKey(day: string, group: ReportGroup): string {
  if (group === 'month') return day.slice(0, 7);
  if (group === 'year') return day.slice(0, 4);
  if (group === 'day') return day;
  // 1 January 1970 was a Thursday.
  const n = dayNumber(day);
  return keyOf(n - ((n + 3) % 7));
}

/** Every day, week, month or year of the period, those without sales included. */
export function groupSales(
  days: readonly SalesDayDto[],
  from: string,
  to: string,
  group: ReportGroup,
): (SalesFigures & { key: string })[] {
  const groups = new Map<string, SalesFigures>();
  for (let n = dayNumber(from); n <= dayNumber(to); n++) {
    const key = groupKey(keyOf(n), group);
    if (!groups.has(key)) groups.set(key, { salesMinor: 0, bills: 0, platformOrders: 0 });
  }
  for (const d of days) {
    const g = groups.get(groupKey(d.day, group));
    if (!g) continue;
    g.salesMinor += d.salesMinor;
    g.bills += d.bills;
    g.platformOrders += d.platformOrders;
  }
  return [...groups].map(([key, figures]) => ({ key, ...figures }));
}

/** A readable default: at most about 31 bars. */
export function defaultGroup(from: string, to: string): ReportGroup {
  const days = daysIn(from, to);
  return days <= 31 ? 'day' : days <= 183 ? 'week' : 'month';
}

// ---------------------------------------------------------------- answers

export type ReportScope = {
  from: string;
  /** Never after today. */
  to: string;
  branches: { id: string; name: string }[];
};

export type SalesReportDto = ReportScope & {
  /** Bills issued less credit notes, and platform orders, all with tax. */
  totals: SalesFigures & {
    itemsMinor: number;
    discountMinor: number;
    serviceChargeMinor: number;
    taxMinor: number;
    roundOffMinor: number;
    creditedMinor: number;
    /** What the bills came to, less credit notes. */
    billedMinor: number;
    /** What platforms reported for their orders, not what they paid out. */
    platformMinor: number;
  };
  /** The same number of days before. */
  previous: SalesFigures;
  /** Days with sales only. */
  days: SalesDayDto[];
  byBranch: (SalesFigures & { branchId: string; name: string })[];
  byPayment: { method: PaymentMethod; count: number; takenMinor: number; refundedMinor: number }[];
  /** Confirmed orders at menu or platform prices, before tax and bill discounts. */
  byCategory: { name: string | null; quantity: number; salesMinor: number }[];
  byDish: DishSalesDto[];
  bySource: { source: OrderSource; orders: number; totalMinor: number }[];
};

export type DishSalesDto = {
  key: string;
  name: string;
  variantName: string;
  quantity: number;
  salesMinor: number;
};

export type DishMarginDto = DishSalesDto & {
  /** How many were sold with a recipe: cost and margin are of these only. */
  recipeQuantity: number;
  costMinor: number | null;
  marginMinor: number | null;
  marginBps: number | null;
};

export type ProfitReportDto = ReportScope & {
  /** Before GST, after discounts and credit notes; service charge included. */
  netSalesMinor: number;
  cost: {
    /** Estimated: what recipes say the dishes sold used. */
    recipeMinor: number;
    /** Recorded by staff. */
    wastageMinor: number;
    /** Recorded: what stock counts and adjustments found missing (below zero: found extra). */
    correctionMinor: number;
    totalMinor: number;
  };
  /** Share of dish sales that have a recipe; the rest has no ingredient cost here. */
  recipeCoverageBps: number | null;
  /** Ingredient cost of dishes with a recipe as a share of their sales. */
  foodCostBps: number | null;
  grossProfitMinor: number;
  /** Running costs the restaurant entered, shared out by day; null when it entered none. */
  runningCosts: { name: string; category: RunningCostCategory; amountMinor: number }[] | null;
  operatingProfitMinor: number | null;
  discounts: {
    bills: number;
    totalMinor: number;
    staffMinor: number;
    couponMinor: number;
    pointsMinor: number;
    /** Of the item total of every bill. */
    shareBps: number | null;
  };
  dishes: DishMarginDto[];
};

export type OperationsReportDto = ReportScope & {
  orders: {
    placed: number;
    confirmed: number;
    rejected: number;
    cancelled: number;
    waiting: number;
    /** Turned down or cancelled, of all placed. */
    lostBps: number | null;
  };
  lostReasons: { reason: string; count: number }[];
  /** Orders by India weekday (0 = Sunday) and hour; hours without any are left out. */
  hours: { weekday: number; hour: number; orders: number }[];
  kitchen: KitchenTimesDto;
  stations: (KitchenTimesDto & { name: string | null; branchName: string })[];
  slowDishes: { name: string; count: number; averageMs: number }[];
  tables: {
    /** Sittings that ordered something. */
    sittings: number;
    averageMs: number | null;
    /** Tables in use now, and sittings per table and day (two decimals, ×100). */
    tables: number;
    turnoverCenti: number | null;
    /** Average time a table was taken per day. */
    occupiedMsPerTableDay: number | null;
  };
  byTable: {
    id: string;
    code: string;
    branchName: string;
    sittings: number;
    averageMs: number | null;
  }[];
};

export type KitchenTimesDto = {
  /** Dishes made ready. */
  count: number;
  /** Order confirmed → cooking started → ready → served; null when nobody marked the step. */
  waitMs: number | null;
  cookMs: number | null;
  serveMs: number | null;
  /** Order confirmed → ready. */
  totalMs: number | null;
};

export type StaffPerformanceDto = {
  membershipId: string;
  name: string;
  role: MembershipRole;
  active: boolean;
  ordersTaken: number;
  ordersTakenMinor: number;
  ordersConfirmed: number;
  tablesServed: number;
  dishesServed: number;
  /** Ready → served, by the person who served it. */
  serveMs: number | null;
  callsAnswered: number;
  answerMs: number | null;
  billsIssued: number;
  paymentsMinor: number;
  discountsMinor: number;
  shifts: number;
  workedMs: number;
  /** Shifts left running far too long: their end should be corrected. */
  shiftsToCheck: number;
};
export type StaffReportDto = ReportScope & { staff: StaffPerformanceDto[] };

// ---------------------------------------------------------------- running costs (D-241)

export const RUNNING_COST_CATEGORIES = [
  'rent',
  'salaries',
  'utilities',
  'marketing',
  'maintenance',
  'other',
] as const;
export type RunningCostCategory = (typeof RUNNING_COST_CATEGORIES)[number];
export const RUNNING_COST_LABELS: Record<RunningCostCategory, string> = {
  rent: 'Rent',
  salaries: 'Salaries',
  utilities: 'Electricity, gas and water',
  marketing: 'Marketing',
  maintenance: 'Repairs and maintenance',
  other: 'Other',
};
export const RUNNING_COST_NAME_MAX = 60;
export const RUNNING_COST_MAX_MINOR = 10_000_000_000;
/** Costs one outlet may list. */
export const RUNNING_COSTS_MAX = 100;

const monthKey = z.string().regex(/^20\d{2}-(0[1-9]|1[0-2])$/, 'Choose a month');

const costFields = {
  branchId: z.uuid(),
  category: z.enum(RUNNING_COST_CATEGORIES),
  name: z.string().trim().min(2, 'Enter a name').max(RUNNING_COST_NAME_MAX),
  /** Per month. */
  amountMinor: z
    .number('Enter an amount')
    .int()
    .min(1, 'Enter an amount')
    .max(RUNNING_COST_MAX_MINOR, 'That amount is too large'),
  fromMonth: monthKey,
  /** The last month it is paid; null while it goes on. */
  toMonth: monthKey.nullable(),
};
const monthsInOrder = (v: { fromMonth: string; toMonth: string | null }) =>
  v.toMonth === null || v.toMonth >= v.fromMonth;
const MONTHS_WRONG = { path: ['toMonth'], message: 'Must not be before the first month' };
export const runningCostSchema = z.strictObject(costFields).refine(monthsInOrder, MONTHS_WRONG);
export type RunningCostInput = z.infer<typeof runningCostSchema>;
export const updateRunningCostSchema = z
  .strictObject({ ...costFields, version: z.number().int().min(1) })
  .refine(monthsInOrder, MONTHS_WRONG);

export type RunningCostDto = RunningCostInput & { id: string; version: number };

/** The part of a monthly cost that falls on the days of a period, each month by its days. */
export function runningCostShare(
  cost: Pick<RunningCostInput, 'amountMinor' | 'fromMonth' | 'toMonth'>,
  from: string,
  to: string,
): number {
  let total = 0;
  let [y, m] = from.split('-').map(Number) as [number, number];
  for (;;) {
    const month = `${y}-${String(m).padStart(2, '0')}`;
    if (month > to.slice(0, 7)) return total;
    if (month >= cost.fromMonth && (cost.toMonth === null || month <= cost.toMonth)) {
      const length = new Date(Date.UTC(y, m, 0)).getUTCDate();
      const first = `${month}-01` > from ? `${month}-01` : from;
      const end = `${month}-${length}`;
      const last = end < to ? end : to;
      total += fractionOf(cost.amountMinor, daysIn(first, last), length);
    }
    if (m === 12) {
      y++;
      m = 1;
    } else m++;
  }
}

/** Basis points of a whole, may be below zero; null when there is nothing to share. */
export function shareBps(part: number, whole: number): number | null {
  if (whole <= 0) return null;
  return Math.round((part * 10_000) / whole);
}

// ---------------------------------------------------------------- attendance (D-243)

/** An open shift counts at most this long until someone corrects its end. */
export const SHIFT_LONG_MS = 16 * HOUR_MS;
/** The longest shift that can be entered. */
export const SHIFT_MAX_MS = 24 * HOUR_MS;

export const startShiftSchema = z.strictObject({ branchId: z.uuid() });

const shiftTimes = {
  startedAt: z.number('Enter when it started').int().min(0),
  endedAt: z.number('Enter when it ended').int().min(0),
};
const inOrder = (v: { startedAt: number; endedAt: number }, ctx: z.RefinementCtx) => {
  if (v.endedAt <= v.startedAt) {
    ctx.addIssue({ code: 'custom', path: ['endedAt'], message: 'Must be after the start' });
  } else if (v.endedAt - v.startedAt > SHIFT_MAX_MS) {
    ctx.addIssue({ code: 'custom', path: ['endedAt'], message: 'At most 24 hours' });
  }
};
export const addShiftSchema = z
  .strictObject({ membershipId: z.uuid(), branchId: z.uuid(), ...shiftTimes })
  .superRefine(inOrder);
export type AddShiftInput = z.infer<typeof addShiftSchema>;
export const correctShiftSchema = z
  .strictObject({ ...shiftTimes, version: z.number().int().min(1) })
  .superRefine(inOrder);
export type CorrectShiftInput = z.infer<typeof correctShiftSchema>;

export type ShiftDto = {
  id: string;
  membershipId: string;
  name: string;
  role: MembershipRole;
  branchId: string;
  branchName: string;
  startedAt: number;
  endedAt: number | null;
  /** Started and ended by going on and off duty. */
  viaDuty: boolean;
  /** Its times were typed in by a manager. */
  corrected: boolean;
  workedMs: number;
  /** Running far too long. */
  check: boolean;
  /** Whether the viewer may correct it. */
  editable: boolean;
  version: number;
};

export type MyShiftDto = {
  open: { branchId: string; branchName: string; startedAt: number; viaDuty: boolean } | null;
  /** Worked in the last 7 India days, today included. */
  weekMs: number;
};

export function shiftWorked(startedAt: number, endedAt: number | null, now: number) {
  if (endedAt !== null) return { workedMs: endedAt - startedAt, check: false };
  const running = Math.max(0, now - startedAt);
  return { workedMs: Math.min(running, SHIFT_LONG_MS), check: running > SHIFT_LONG_MS };
}

/** 5 400 000 → "1 h 30 min"; under a minute "45 s". */
export function durationText(ms: number | null): string {
  if (ms === null) return '—';
  if (ms < 60_000) return `${Math.round(ms / 1000)} s`;
  const minutes = Math.round(ms / 60_000);
  const h = Math.floor(minutes / 60);
  const m = minutes % 60;
  return h === 0 ? `${m} min` : m === 0 ? `${h} h` : `${h} h ${m} min`;
}

/** "32.5 %", "−4 %" (a margin can be below zero), "—" when there is nothing to share. */
export function bpsText(bps: number | null): string {
  if (bps === null) return '—';
  return `${bps < 0 ? '−' : ''}${bpsToPercent(Math.round(Math.abs(bps) / 10) * 10)} %`;
}

// ---------------------------------------------------------------- export

/**
 * A CSV file that spreadsheets open as it is: a byte order mark so ₹ and Indian names
 * survive, and text that could be read as a formula made plain text.
 */
export function toCsv(rows: readonly (readonly (string | number | null)[])[]): string {
  const cell = (v: string | number | null) => {
    if (v === null) return '';
    if (typeof v === 'number') return String(v);
    const safe = /^[=+\-@\t\r]/.test(v) ? `'${v}` : v;
    return /[",\r\n]/.test(safe) ? `"${safe.replaceAll('"', '""')}"` : safe;
  };
  return `\uFEFF${rows.map((r) => r.map(cell).join(',')).join('\r\n')}\r\n`;
}
