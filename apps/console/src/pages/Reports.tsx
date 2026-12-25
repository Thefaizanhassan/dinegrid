import {
  defaultGroup,
  daysIn,
  istDayKey,
  presetPeriod,
  REPORT_DAYS_MAX,
  REPORT_GROUPS,
  REPORT_PRESETS,
  type OperationsReportDto,
  type ProfitReportDto,
  type ReportGroup,
  type ReportPreset,
  type SalesReportDto,
  type ShiftDto,
  type StaffReportDto,
} from '@dinegrid/shared';
import { useState } from 'react';
import { useSearchParams } from 'react-router';
import { Alert, Loading, PageHeader, SelectField, TextField } from '../components/ui';
import { api } from '../lib/api';
import { useLoad } from '../lib/hooks';
import {
  GROUP_LABELS,
  hoursTable,
  operationsTables,
  periodText,
  profitTables,
  reportCsv,
  salesTables,
  shiftsTable,
  staffTables,
  type ReportTable,
} from '../lib/reports';
import { useSession } from '../lib/session';
import { gated, PlanGate } from './inventory/shared';
import { Attendance } from './reports/Attendance';
import { RunningCosts } from './reports/RunningCosts';
import { OperationsView, ProfitView, SalesView, StaffView } from './reports/views';

type Options = {
  money: boolean;
  operations: boolean;
  staff: boolean;
  costs: boolean;
  allOutlets: boolean;
  branches: { id: string; name: string; archived: boolean }[];
};
const TABS = [
  ['sales', 'Sales', 'money'],
  ['profit', 'Profit', 'money'],
  ['operations', 'Operations', 'operations'],
  ['staff', 'Staff', 'staff'],
  ['attendance', 'Attendance', 'staff'],
  ['costs', 'Running costs', 'costs'],
] as const;
type Tab = (typeof TABS)[number][0];

/** Sales, profit, operations and staff (Phase 7, D-240 to D-243). */
export function ReportsPage() {
  const options = useLoad((signal) => gated(api.get<Options>('/tenant/reports', signal)));
  return (
    <>
      {options.data ? (
        <Reports options={options.data} />
      ) : (
        <>
          <PageHeader title="Reports" />
          {options.loading ? <Loading /> : null}
          {options.error ? <Alert>{options.error}</Alert> : null}
          {options.data === null ? <PlanGate what="Reports are" /> : null}
        </>
      )}
    </>
  );
}

function Reports({ options: o }: { options: Options }) {
  const [params, setParams] = useSearchParams();
  const tabs = TABS.filter(([, , needs]) => o[needs]);
  const tab = tabs.find(([t]) => t === params.get('report'))?.[0] ?? tabs[0]?.[0] ?? 'sales';
  const set = (values: Record<string, string>) =>
    setParams(
      (p) => {
        for (const [k, v] of Object.entries(values)) {
          if (v) p.set(k, v);
          else p.delete(k);
        }
        return p;
      },
      { replace: true },
    );

  const asked = params.get('outlet');
  const branch =
    o.branches.find((b) => b.id === asked)?.id ?? (o.allOutlets ? '' : (o.branches[0]?.id ?? ''));
  const now = Date.now();
  const today = istDayKey(now);
  const [preset, setPreset] = useState<ReportPreset | 'custom'>(
    params.has('from') ? 'custom' : 'last30',
  );
  const chosen = preset === 'custom' ? null : presetPeriod(preset, now);
  const from = chosen?.from ?? params.get('from') ?? today;
  const to = chosen?.to ?? params.get('to') ?? today;
  const wrong =
    from > to
      ? 'The first day must not be after the last.'
      : daysIn(from, to) > REPORT_DAYS_MAX
        ? 'Choose at most three years.'
        : null;

  function choosePreset(value: ReportPreset | 'custom') {
    setPreset(value);
    // Own dates start from what is on screen, and are kept in the address.
    set(value === 'custom' ? { from, to } : { from: '', to: '' });
  }

  return (
    <>
      <PageHeader title="Reports" />
      <div className="segmented report-tabs no-print" role="group" aria-label="Report">
        {tabs.map(([t, label]) => (
          <button key={t} type="button" aria-pressed={tab === t} onClick={() => set({ report: t })}>
            {label}
          </button>
        ))}
      </div>
      {o.branches.length === 0 ? (
        <p className="empty">There is no outlet yet. Add one under Outlets first.</p>
      ) : tab === 'costs' ? (
        <RunningCosts outlets={o.branches} />
      ) : (
        <>
          <div className="toolbar no-print">
            {o.branches.length > 1 ? (
              <SelectField
                label="Outlet"
                value={branch}
                hint={o.allOutlets ? undefined : 'All outlets at once is part of Enterprise'}
                options={[
                  ...(o.allOutlets ? [['', 'All outlets'] as const] : []),
                  ...o.branches.map(
                    (b) => [b.id, b.archived ? `${b.name} (archived)` : b.name] as const,
                  ),
                ]}
                onChange={(e) => set({ outlet: e.target.value })}
              />
            ) : null}
            <SelectField
              label="Period"
              value={preset}
              options={[...REPORT_PRESETS, ['custom', 'Choose dates']]}
              onChange={(e) => choosePreset(e.target.value as ReportPreset | 'custom')}
            />
            {preset === 'custom' ? (
              <>
                <TextField
                  label="From"
                  type="date"
                  value={from}
                  max={today}
                  onChange={(e) => e.target.value && set({ from: e.target.value })}
                />
                <TextField
                  label="To"
                  type="date"
                  value={to}
                  max={today}
                  onChange={(e) => e.target.value && set({ to: e.target.value })}
                />
              </>
            ) : null}
          </div>
          {wrong ? (
            <Alert>{wrong}</Alert>
          ) : (
            <OneReport
              key={tab}
              tab={tab}
              options={o}
              query={{ from, to, branch }}
              onTab={(t) => set({ report: t })}
            />
          )}
        </>
      )}
    </>
  );
}

type Loaded =
  | { tab: 'sales'; report: SalesReportDto }
  | { tab: 'profit'; report: ProfitReportDto }
  | { tab: 'operations'; report: OperationsReportDto }
  | { tab: 'staff'; report: StaffReportDto }
  | { tab: 'attendance'; report: { shifts: ShiftDto[]; more: boolean } };

function OneReport({
  tab,
  options: o,
  query: { from, to, branch },
  onTab,
}: {
  tab: Exclude<Tab, 'costs'>;
  options: Options;
  query: { from: string; to: string; branch: string };
  onTab: (tab: Tab) => void;
}) {
  const { active } = useSession();
  const [groupChoice, setGroup] = useState<ReportGroup | null>(null);
  const group = groupChoice ?? defaultGroup(from, to);
  const load = useLoad(
    async (signal) => {
      const q = new URLSearchParams({ from, to, ...(branch ? { branchId: branch } : {}) });
      const path = tab === 'attendance' ? '/tenant/shifts' : `/tenant/reports/${tab}`;
      return { tab, report: await api.get(`${path}?${q}`, signal) } as Loaded;
    },
    [from, to, branch],
  );
  const d = load.data;
  const outlet = o.branches.find((b) => b.id === branch)?.name ?? 'All outlets';
  const label = TABS.find(([t]) => t === tab)?.[1] ?? '';
  const heading = `${active?.tenantName ?? ''} · ${outlet} · ${periodText(from, to)}`;

  function download(tables: ReportTable[]) {
    const csv = reportCsv([`${label} report`, heading], tables);
    const href = URL.createObjectURL(new Blob([csv], { type: 'text/csv;charset=utf-8' }));
    const a = document.createElement('a');
    a.href = href;
    a.download = `${tab}-${from}-to-${to}.csv`;
    a.click();
    URL.revokeObjectURL(href);
  }

  return (
    <>
      <div className="report-head">
        <p>
          <strong>{label} report</strong> <span className="muted">{heading}</span>
        </p>
        {d && !load.error ? (
          <div className="report-head__actions no-print">
            {d.tab === 'sales' ? (
              <SelectField
                label="Group by"
                value={group}
                options={REPORT_GROUPS.map((g) => [g, GROUP_LABELS[g]] as const)}
                onChange={(e) => setGroup(e.target.value as ReportGroup)}
              />
            ) : null}
            <button type="button" onClick={() => download(tablesOf(d, group))}>
              Download for Excel (CSV)
            </button>
            <button type="button" onClick={() => window.print()}>
              Print or save as PDF
            </button>
          </div>
        ) : null}
      </div>
      {load.error ? <Alert>{load.error}</Alert> : null}
      {load.loading ? <Loading /> : null}
      {!d || load.error ? null : d.tab === 'sales' ? (
        <SalesView report={d.report} group={group} />
      ) : d.tab === 'profit' ? (
        <ProfitView report={d.report} onCosts={o.costs ? () => onTab('costs') : null} />
      ) : d.tab === 'operations' ? (
        <OperationsView report={d.report} />
      ) : d.tab === 'staff' ? (
        <StaffView report={d.report} onShifts={() => onTab('attendance')} />
      ) : (
        <Attendance
          shifts={d.report.shifts}
          more={d.report.more}
          outlets={o.branches.filter((b) => !b.archived)}
          onChanged={load.refresh}
        />
      )}
    </>
  );
}

function tablesOf(d: Loaded, group: ReportGroup): ReportTable[] {
  switch (d.tab) {
    case 'sales':
      return salesTables(d.report, group);
    case 'profit':
      return profitTables(d.report);
    case 'operations':
      return [...operationsTables(d.report), hoursTable(d.report)];
    case 'staff':
      return staffTables(d.report);
    case 'attendance':
      return [shiftsTable(d.report.shifts)];
  }
}
