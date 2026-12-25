import {
  bpsText,
  changeText,
  durationText,
  groupSales,
  type OperationsReportDto,
  type ProfitReportDto,
  type ReportGroup,
  type SalesReportDto,
  type StaffReportDto,
} from '@dinegrid/shared';
import { Link } from 'react-router';
import { Alert } from '../../components/ui';
import { formatInr } from '../../lib/format';
import {
  groupLabel,
  hourLabel,
  operationsTables,
  profitTables,
  salesTables,
  staffTables,
  WEEKDAYS,
  type ReportTable,
} from '../../lib/reports';
import { Bars, Figures, ReportSection } from './shared';

const Tables = ({ tables }: { tables: ReportTable[] }) =>
  tables.map((t) => <ReportSection key={t.title} table={t} />);

export function SalesView({ report: r, group }: { report: SalesReportDto; group: ReportGroup }) {
  const { totals: t, previous } = r;
  const change = changeText(t.salesMinor, previous.salesMinor);
  const groups = groupSales(r.days, r.from, r.to, group);
  const orders = r.bySource.reduce((sum, s) => sum + s.orders, 0);
  return (
    <>
      <Figures
        items={[
          {
            label: 'Sales with tax',
            value: formatInr(t.salesMinor),
            note: change ? `${change} vs the days before` : 'No sales in the days before',
          },
          { label: 'Bills', value: t.bills.toLocaleString('en-IN') },
          {
            label: 'Average bill',
            value: t.bills > 0 ? formatInr(Math.round(t.billedMinor / t.bills)) : '—',
          },
          { label: 'Confirmed orders', value: orders.toLocaleString('en-IN') },
        ]}
      />
      {groups.length > 1 ? (
        <Bars
          caption={`Sales by ${group}`}
          bars={groups.map((g) => ({
            key: g.key,
            label: groupLabel(g.key, group, true),
            full: groupLabel(g.key, group),
            value: Math.max(0, g.salesMinor),
            text: formatInr(g.salesMinor),
          }))}
        />
      ) : null}
      <Tables tables={salesTables(r, group)} />
    </>
  );
}

export function ProfitView({
  report: r,
  onCosts,
}: {
  report: ProfitReportDto;
  onCosts: (() => void) | null;
}) {
  const covered = r.recipeCoverageBps;
  return (
    <>
      <Figures
        items={[
          { label: 'Sales before GST', value: formatInr(r.netSalesMinor), note: 'Recorded' },
          {
            label: 'Food cost',
            value: bpsText(r.foodCostBps),
            note: 'Estimated, of dishes with a recipe',
          },
          { label: 'Gross profit', value: formatInr(r.grossProfitMinor), note: 'Estimated' },
          {
            label: 'Operating profit',
            value: r.operatingProfitMinor === null ? '—' : formatInr(r.operatingProfitMinor),
            note:
              r.operatingProfitMinor === null
                ? 'Needs your running costs'
                : 'Estimated, after running costs',
          },
          {
            label: 'Discounts',
            value: formatInr(r.discounts.totalMinor),
            note: `${bpsText(r.discounts.shareBps)} of item prices, on ${r.discounts.bills} bills`,
          },
        ]}
      />
      {covered !== null && covered < 9_500 ? (
        <Alert kind="warning">
          <span>
            Only {bpsText(covered)} of what you sold has a recipe, so ingredient costs are too low
            and profit looks better than it is.{' '}
            <Link to="/inventory">Add recipes under Inventory.</Link>
          </span>
        </Alert>
      ) : null}
      {r.runningCosts === null ? (
        <Alert kind="info">
          <span>
            Rent, salaries and other running costs are not entered for this period, so there is no
            operating profit.{' '}
            {onCosts ? (
              <button type="button" className="link" onClick={onCosts}>
                Enter running costs
              </button>
            ) : null}
          </span>
        </Alert>
      ) : null}
      <Tables tables={profitTables(r)} />
    </>
  );
}

export function OperationsView({ report: r }: { report: OperationsReportDto }) {
  const sum = (pick: (h: (typeof r.hours)[number]) => boolean) =>
    r.hours.filter(pick).reduce((n, h) => n + h.orders, 0);
  const used = r.hours.map((h) => h.hour);
  const first = Math.min(...used);
  const hours = Array.from({ length: Math.max(...used) - first + 1 || 0 }, (_, i) => first + i);
  const plural = (n: number) => `${n} order${n === 1 ? '' : 's'}`;
  const byHour = hours.map((h) => ({ h, n: sum((x) => x.hour === h) }));
  const peak = byHour.reduce((a, b) => (b.n > a.n ? b : a), { h: 0, n: 0 });
  const t = r.tables;
  return (
    <>
      <Figures
        items={[
          {
            label: 'Busiest hour',
            value: peak.n > 0 ? `${hourLabel(peak.h)} – ${hourLabel((peak.h + 1) % 24)}` : '—',
            note: peak.n > 0 ? plural(peak.n) : undefined,
          },
          {
            label: 'Order to ready',
            value: durationText(r.kitchen.totalMs),
            note: `${durationText(r.kitchen.cookMs)} cooking`,
          },
          {
            label: 'Orders lost',
            value: bpsText(r.orders.lostBps),
            note: `${r.orders.rejected} turned down, ${r.orders.cancelled} cancelled`,
          },
          {
            label: 'Sittings per table a day',
            value: t.turnoverCenti === null ? '—' : (t.turnoverCenti / 100).toFixed(2),
            note: `${t.sittings} sittings, ${t.tables} tables today`,
          },
          {
            label: 'Average stay',
            value: durationText(t.averageMs),
            note:
              t.occupiedMsPerTableDay === null
                ? undefined
                : `Each table taken ${durationText(t.occupiedMsPerTableDay)} a day`,
          },
        ]}
      />
      {hours.length > 0 ? (
        <div className="report-charts">
          <Bars
            caption="Orders by hour"
            bars={byHour.map(({ h, n }) => ({
              key: String(h),
              label: hourLabel(h),
              full: hourLabel(h),
              value: n,
              text: plural(n),
            }))}
          />
          <Bars
            caption="Orders by weekday"
            bars={[1, 2, 3, 4, 5, 6, 0].map((d) => {
              const n = sum((x) => x.weekday === d);
              const day = WEEKDAYS[d] ?? '';
              return { key: day, label: day, full: day, value: n, text: plural(n) };
            })}
          />
        </div>
      ) : null}
      <Tables tables={operationsTables(r)} />
    </>
  );
}

export function StaffView({
  report: r,
  onShifts,
}: {
  report: StaffReportDto;
  onShifts: () => void;
}) {
  const check = r.staff.reduce((n, s) => n + s.shiftsToCheck, 0);
  return (
    <>
      {check > 0 ? (
        <Alert kind="warning">
          <span>
            {check === 1 ? 'A shift was' : `${check} shifts were`} never ended and count as 16
            hours.{' '}
            <button type="button" className="link" onClick={onShifts}>
              Correct them under Attendance
            </button>
          </span>
        </Alert>
      ) : null}
      <Tables tables={staffTables(r)} />
    </>
  );
}
