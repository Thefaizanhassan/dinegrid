import {
  bpsText,
  durationText,
  groupSales,
  ORDER_SOURCE_LABELS,
  ROLE_LABELS,
  RUNNING_COST_LABELS,
  toCsv,
  type KitchenTimesDto,
  type OperationsReportDto,
  type PaymentMethod,
  type ProfitReportDto,
  type ReportGroup,
  type SalesReportDto,
  type ShiftDto,
  type StaffReportDto,
} from '@dinegrid/shared';
import { formatInr } from './format';

/**
 * Every report as plain tables, so that the page, the printed copy and the CSV file always
 * hold the same figures.
 */

/** Money in paise, time in ms, shares in basis points; each shown in its own way. */
export type ColumnKind = 'text' | 'count' | 'money' | 'time' | 'share' | 'rate';
export type Column = { label: string; kind: ColumnKind };
export type Cell = string | number | null;
export type ReportTable = {
  title: string;
  description?: string;
  columns: Column[];
  rows: Cell[][];
  empty: string;
};

const text = (label: string): Column => ({ label, kind: 'text' });
const count = (label: string): Column => ({ label, kind: 'count' });
const money = (label: string): Column => ({ label, kind: 'money' });
const time = (label: string): Column => ({ label, kind: 'time' });
const share = (label: string): Column => ({ label, kind: 'share' });

export function cellText(cell: Cell, kind: ColumnKind): string {
  if (cell === null) return '—';
  if (typeof cell === 'string') return cell;
  switch (kind) {
    case 'money':
      return formatInr(cell || 0); // never "-₹0.00"
    case 'time':
      return durationText(cell);
    case 'share':
      return bpsText(cell);
    case 'rate':
      return (cell / 100).toFixed(2);
    default:
      return cell.toLocaleString('en-IN');
  }
}

const CSV_UNIT: Partial<Record<ColumnKind, string>> = {
  money: ' (₹)',
  time: ' (minutes)',
  share: ' (%)',
};
/** Plain numbers in the file, so a spreadsheet can add them up. */
function csvCell(cell: Cell, kind: ColumnKind): Cell {
  if (typeof cell !== 'number') return cell;
  if (cell === 0) return 0;
  if (kind === 'money' || kind === 'share' || kind === 'rate') return cell / 100;
  if (kind === 'time') return Math.round(cell / 6_000) / 10;
  return cell;
}

/** One file: a heading, then each table under its own title. */
export function reportCsv(heading: string[], tables: ReportTable[]): string {
  return toCsv([
    ...heading.map((line) => [line]),
    ...tables.flatMap((t) => [
      [],
      [t.title],
      t.columns.map((c) => `${c.label}${CSV_UNIT[c.kind] ?? ''}`),
      ...t.rows.map((r) => r.map((cell, i) => csvCell(cell, t.columns[i]?.kind ?? 'text'))),
    ]),
  ]);
}

// ---------------------------------------------------------------- labels

export const METHOD_LABELS: Record<PaymentMethod, string> = {
  cash: 'Cash',
  card: 'Card',
  upi: 'UPI',
  online: 'Online',
};
export const GROUP_LABELS: Record<ReportGroup, string> = {
  day: 'Day',
  week: 'Week',
  month: 'Month',
  year: 'Year',
};
export const WEEKDAYS = ['Sun', 'Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat'];

/** "15 Dec 2026", "Week of 14 Dec 2026", "Dec 2026" or "2026". */
export function groupLabel(key: string, group: ReportGroup, short = false): string {
  if (group === 'year') return key;
  const date = new Date(`${group === 'month' ? `${key}-01` : key}T00:00:00Z`);
  const label = date.toLocaleDateString('en-IN', {
    ...(group === 'month' ? {} : { day: 'numeric' }),
    month: 'short',
    ...(short ? {} : { year: 'numeric' }),
    timeZone: 'UTC',
  });
  return group === 'week' && !short ? `Week of ${label}` : label;
}

export const periodText = (from: string, to: string) =>
  from === to ? groupLabel(from, 'day') : `${groupLabel(from, 'day')} to ${groupLabel(to, 'day')}`;

/** "8 pm", "12 am". */
export const hourLabel = (hour: number) => `${hour % 12 || 12} ${hour < 12 ? 'am' : 'pm'}`;

const dish = (d: { name: string; variantName: string }) =>
  d.variantName ? `${d.name} · ${d.variantName}` : d.name;

// ---------------------------------------------------------------- tables

export function salesTables(r: SalesReportDto, group: ReportGroup): ReportTable[] {
  const t = r.totals;
  return [
    {
      title: 'What makes up sales',
      description: 'Bills count on the day they were issued, less credit notes given later.',
      columns: [text('Line'), money('Amount')],
      rows: [
        ['Items on bills', t.itemsMinor],
        ['Discounts', -t.discountMinor],
        ['Service charge', t.serviceChargeMinor],
        ['GST', t.taxMinor],
        ['Rounding', t.roundOffMinor],
        ['Credit notes', -t.creditedMinor],
        ['Billed by you', t.billedMinor],
        [
          'Food platform orders (what the platform reported, not what it paid out)',
          t.platformMinor,
        ],
        ['Sales with tax', t.salesMinor],
      ],
      empty: '',
    },
    {
      title: `Sales by ${GROUP_LABELS[group].toLowerCase()}`,
      columns: [
        text(GROUP_LABELS[group]),
        count('Bills'),
        count('Platform orders'),
        money('Sales'),
      ],
      rows: groupSales(r.days, r.from, r.to, group)
        .reverse()
        .map((g) => [groupLabel(g.key, group), g.bills, g.platformOrders, g.salesMinor]),
      empty: 'No sales in this period.',
    },
    ...(r.byBranch.length > 1
      ? [
          {
            title: 'Sales by outlet',
            columns: [text('Outlet'), count('Bills'), count('Platform orders'), money('Sales')],
            rows: r.byBranch.map((b) => [b.name, b.bills, b.platformOrders, b.salesMinor]),
            empty: '',
          },
        ]
      : []),
    {
      title: 'Payments by method',
      description:
        'Money received in the period, whichever day the bill is from. Platforms are paid separately.',
      columns: [
        text('Method'),
        count('Payments'),
        money('Received'),
        money('Refunded'),
        money('Kept'),
      ],
      rows: r.byPayment.map((p) => [
        METHOD_LABELS[p.method],
        p.count,
        p.takenMinor,
        p.refundedMinor,
        p.takenMinor - p.refundedMinor,
      ]),
      empty: 'No payments in this period.',
    },
    {
      title: 'Sales by category',
      description: 'Confirmed orders at menu or platform prices, before tax and bill discounts.',
      columns: [text('Category'), count('Sold'), money('Sales')],
      rows: r.byCategory.map((c) => [c.name ?? 'Not on the menu', c.quantity, c.salesMinor]),
      empty: 'Nothing sold in this period.',
    },
    {
      title: 'Sales by dish',
      description: 'Confirmed orders at menu or platform prices, before tax and bill discounts.',
      columns: [text('Dish'), count('Sold'), money('Sales')],
      rows: r.byDish.map((d) => [dish(d), d.quantity, d.salesMinor]),
      empty: 'Nothing sold in this period.',
    },
    {
      title: 'Orders by source',
      columns: [text('Source'), count('Orders'), money('Total with tax')],
      rows: r.bySource.map((s) => [ORDER_SOURCE_LABELS[s.source], s.orders, s.totalMinor]),
      empty: 'No confirmed orders in this period.',
    },
  ];
}

export function profitTables(r: ProfitReportDto): ReportTable[] {
  const { cost, discounts } = r;
  return [
    {
      title: 'How profit is worked out',
      description:
        'Recorded figures come from bills and what staff entered in Inventory. Estimated ones come from your recipes and the monthly costs you entered.',
      columns: [text('Line'), text('Basis'), money('Amount')],
      rows: [
        ['Sales before GST', 'Recorded', r.netSalesMinor],
        ['Ingredients the dishes sold should have used', 'Estimated', -cost.recipeMinor],
        ['Wastage', 'Recorded', -cost.wastageMinor],
        ['Missing or extra at stock counts', 'Recorded', -cost.correctionMinor],
        ['Gross profit', 'Estimated', r.grossProfitMinor],
        ...(r.runningCosts ?? []).map((c) => [
          `${c.name} (${RUNNING_COST_LABELS[c.category]})`,
          'Estimated, by day',
          -c.amountMinor,
        ]),
        ['Operating profit', 'Estimated', r.operatingProfitMinor],
      ],
      empty: '',
    },
    {
      title: 'Discounts',
      description: 'What came off bills in the period.',
      columns: [text('Kind'), money('Amount')],
      rows: [
        ['Given by staff', discounts.staffMinor],
        ['Coupons', discounts.couponMinor],
        ['Points used', discounts.pointsMinor],
        ['All discounts', discounts.totalMinor],
      ],
      empty: '',
    },
    {
      title: 'Margin by dish',
      description:
        'Estimated from recipes, with each ingredient at its cost that day. Cost and margin are of the ones sold with a recipe.',
      columns: [
        text('Dish'),
        count('Sold'),
        money('Sales'),
        count('With recipe'),
        money('Ingredients'),
        money('Margin'),
        share('Margin share'),
      ],
      rows: r.dishes.map((d) => [
        dish(d),
        d.quantity,
        d.salesMinor,
        d.recipeQuantity,
        d.costMinor,
        d.marginMinor,
        d.marginBps,
      ]),
      empty: 'Nothing sold in this period.',
    },
  ];
}

const kitchenColumns = [
  count('Dishes'),
  time('Waiting'),
  time('Cooking'),
  time('Ready to served'),
  time('Order to ready'),
];
const kitchenCells = (k: KitchenTimesDto) => [k.count, k.waitMs, k.cookMs, k.serveMs, k.totalMs];

export function operationsTables(r: OperationsReportDto): ReportTable[] {
  return [
    {
      title: 'Orders',
      columns: [text('Outcome'), count('Orders')],
      rows: [
        ['Confirmed', r.orders.confirmed],
        ['Turned down', r.orders.rejected],
        ['Cancelled', r.orders.cancelled],
        ['Still waiting', r.orders.waiting],
        ['All orders', r.orders.placed],
      ],
      empty: '',
    },
    {
      title: 'Why orders were lost',
      columns: [text('Reason'), count('Orders')],
      rows: r.lostReasons.map((x) => [x.reason, x.count]),
      empty: 'No order was turned down or cancelled.',
    },
    {
      title: 'Kitchen by station',
      description:
        'Averages from the taps on the Kitchen page. Steps longer than 4 hours are left out as forgotten taps.',
      columns: [text('Station'), ...kitchenColumns],
      rows: r.stations.map((s) => [
        r.branches.length > 1
          ? `${s.name ?? 'No station'} · ${s.branchName}`
          : (s.name ?? 'No station'),
        ...kitchenCells(s),
      ]),
      empty: 'No dish was marked ready in this period.',
    },
    {
      title: 'Slowest dishes',
      description: 'Average time from the order being confirmed to the dish being ready.',
      columns: [text('Dish'), count('Made'), time('Order to ready')],
      rows: r.slowDishes.map((d) => [d.name, d.count, d.averageMs]),
      empty: 'No dish was marked ready in this period.',
    },
    {
      title: 'Tables',
      description: 'Sittings that ordered. Times are of tables closed by staff.',
      columns: [text('Table'), count('Sittings'), time('Average stay')],
      rows: r.byTable.map((t) => [
        r.branches.length > 1 ? `${t.code} · ${t.branchName}` : t.code,
        t.sittings,
        t.averageMs,
      ]),
      empty: 'No table ordered in this period.',
    },
  ];
}

export function hoursTable(r: OperationsReportDto): ReportTable {
  return {
    title: 'Orders by weekday and hour',
    columns: [text('Weekday'), text('Hour'), count('Orders')],
    rows: [...r.hours]
      .sort((a, b) => b.orders - a.orders || a.weekday - b.weekday || a.hour - b.hour)
      .map((h) => [WEEKDAYS[h.weekday] ?? '', hourLabel(h.hour), h.orders]),
    empty: 'No orders in this period.',
  };
}

export function staffTables(r: StaffReportDto): ReportTable[] {
  const who = (s: StaffReportDto['staff'][number]) =>
    `${s.name} (${ROLE_LABELS[s.role]}${s.active ? '' : ', no longer active'})`;
  return [
    {
      title: 'Tables and orders',
      description:
        'Each figure is something the person did in the app under their own sign-in. Work done on someone else’s sign-in counts for them.',
      columns: [
        text('Person'),
        count('Tables served'),
        count('Orders taken'),
        money('Value of orders taken'),
        count('Orders confirmed'),
      ],
      rows: r.staff.map((s) => [
        who(s),
        s.tablesServed,
        s.ordersTaken,
        s.ordersTakenMinor,
        s.ordersConfirmed,
      ]),
      empty: 'Nobody works in this outlet yet.',
    },
    {
      title: 'Dishes and calls',
      columns: [
        text('Person'),
        count('Dishes served'),
        time('Ready to served'),
        count('Calls answered'),
        time('Time to answer'),
      ],
      rows: r.staff.map((s) => [who(s), s.dishesServed, s.serveMs, s.callsAnswered, s.answerMs]),
      empty: 'Nobody works in this outlet yet.',
    },
    {
      title: 'Bills and attendance',
      columns: [
        text('Person'),
        count('Bills issued'),
        money('Payments taken'),
        money('Discounts given'),
        count('Shifts'),
        time('Time worked'),
      ],
      rows: r.staff.map((s) => [
        who(s),
        s.billsIssued,
        s.paymentsMinor,
        s.discountsMinor,
        s.shifts,
        s.workedMs,
      ]),
      empty: 'Nobody works in this outlet yet.',
    },
  ];
}

const istTime = new Intl.DateTimeFormat('en-IN', {
  dateStyle: 'medium',
  timeStyle: 'short',
  timeZone: 'Asia/Kolkata',
});
/** Shift times are always India times, wherever the manager is. */
export const formatIst = (ms: number) => istTime.format(new Date(ms));

/** `<input type="datetime-local">` in India time, both ways. */
export const msToIstInput = (ms: number) => new Date(ms + 19_800_000).toISOString().slice(0, 16);
export function istInputToMs(value: string): number {
  return /^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}$/.test(value) ? Date.parse(`${value}:00+05:30`) : NaN;
}

export function shiftsTable(shifts: ShiftDto[]): ReportTable {
  return {
    title: 'Shifts',
    columns: [
      text('Person'),
      text('Outlet'),
      text('Started'),
      text('Ended'),
      time('Worked'),
      text('Note'),
    ],
    rows: shifts.map((s) => [
      s.name,
      s.branchName,
      formatIst(s.startedAt),
      s.endedAt === null ? 'Working now' : formatIst(s.endedAt),
      s.workedMs,
      s.check ? 'Never ended: check' : s.corrected ? 'Entered by a manager' : '',
    ]),
    empty: 'No shifts in this period.',
  };
}
