import type {
  AssignableWaiterDto,
  BranchSettingsDto,
  DutyChangeDto,
  StaffAlertMode,
  TableAssignmentDto,
} from '@dinegrid/shared';
import { useState } from 'react';
import { api, errorMessage } from '../lib/api';
import { useLoad } from '../lib/hooks';
import { useBranchEvents } from '../lib/realtime';
import { Alert } from './ui';

/**
 * Waiter assignment and duty controls (D-210), shared by the floor view, orders, open
 * tables, waiter assignments and My tables. The server decides who may do what; these
 * only show controls to people whose role allows them.
 */

export type TableWaiter = { membershipId: string; displayName: string } | null;

/** Waiters of an outlet and who serves which table, kept live. */
export function useWaiterBoard(branchId: string | undefined, enabled: boolean) {
  const data = useLoad(
    async (signal) => {
      if (!branchId || !enabled) return null;
      const base = `/tenant/branches/${branchId}`;
      const [w, a] = await Promise.all([
        api.get<{ waiters: AssignableWaiterDto[] }>(`${base}/waiters`, signal),
        api.get<{ assignments: TableAssignmentDto[] }>(`${base}/assignments`, signal),
      ]);
      return {
        waiters: w.waiters,
        byTable: new Map(a.assignments.map((x) => [x.table.id, x])),
      };
    },
    [branchId, enabled],
    { of: branchId },
  );
  useBranchEvents(enabled ? branchId : undefined, ['assignment.changed'], () => data.refresh());
  return {
    waiters: data.data?.waiters ?? [],
    byTable: data.data?.byTable ?? new Map<string, TableAssignmentDto>(),
    refresh: data.refresh,
  };
}

export function waiterLabel(w: AssignableWaiterDto) {
  const tables = `${w.activeTables} table${w.activeTables === 1 ? '' : 's'}`;
  return `${w.displayName} (${w.onDuty ? 'on duty' : 'off duty'}, ${tables})`;
}

/**
 * The table's waiter, and for `table.assign` a picker that gives or hands the table over
 * as soon as a waiter is chosen. Waiters on duty are listed first.
 */
export function WaiterControl({
  table,
  current,
  waiters,
  canAssign,
  onDone,
  onError,
}: {
  table: { id: string; code: string };
  current: TableWaiter;
  waiters: AssignableWaiterDto[];
  canAssign: boolean;
  onDone?: (text: string) => void;
  onError?: (error: unknown) => void;
}) {
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const name = current ? current.displayName : 'No waiter';
  if (!canAssign) {
    return <span className={`waiter-chip${current ? '' : ' waiter-chip--none'}`}>{name}</span>;
  }
  const choices = waiters
    .filter((w) => w.membershipId !== current?.membershipId)
    .sort((a, b) => Number(b.onDuty) - Number(a.onDuty) || a.activeTables - b.activeTables);

  async function assign(membershipId: string) {
    if (!membershipId) return;
    setBusy(true);
    setError(null);
    try {
      const { assignment } = await api.put<{ assignment: TableAssignmentDto }>(
        `/tenant/tables/${table.id}/assignment`,
        { waiterMembershipId: membershipId },
      );
      onDone?.(`Table ${table.code} is now served by ${assignment.waiter.displayName}.`);
    } catch (e) {
      if (onError) onError(e);
      else setError(errorMessage(e));
    } finally {
      setBusy(false);
    }
  }

  return (
    <span className="waiter-control">
      <span className={`waiter-chip${current ? '' : ' waiter-chip--none'}`}>{name}</span>
      <select
        aria-label={`${current ? 'Hand over' : 'Assign'} table ${table.code}`}
        value=""
        disabled={busy || choices.length === 0}
        onChange={(e) => void assign(e.target.value)}
      >
        <option value="">{current ? 'Change…' : 'Assign…'}</option>
        {choices.map((w) => (
          <option key={w.membershipId} value={w.membershipId}>
            {waiterLabel(w)}
          </option>
        ))}
      </select>
      {error ? <span className="field__error small">{error}</span> : null}
    </span>
  );
}

function dutyText(d: DutyChangeDto, subject: string) {
  const parts = [`${subject} ${d.onDuty ? 'on' : 'off'} duty.`];
  if (d.tablesMoved > 0) {
    parts.push(
      d.onDuty
        ? `${d.tablesMoved} waiting table(s) now have a waiter.`
        : `${d.tablesMoved} table(s) went to others on duty.`,
    );
  }
  if (d.tablesReleased > 0) parts.push(`${d.tablesReleased} table(s) have no waiter now.`);
  return parts.join(' ');
}

/** Switch one member on or off duty; says what happened to their tables. */
export function DutySwitch({
  branchId,
  waiter,
  self,
  onChanged,
}: {
  branchId: string;
  waiter: AssignableWaiterDto;
  self: boolean;
  onChanged: (text: string) => void;
}) {
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  async function toggle() {
    setBusy(true);
    setError(null);
    try {
      const { duty } = await api.put<{ duty: DutyChangeDto }>(`/tenant/branches/${branchId}/duty`, {
        onDuty: !waiter.onDuty,
        ...(self ? {} : { membershipId: waiter.membershipId }),
      });
      onChanged(dutyText(duty, self ? 'You are' : `${waiter.displayName} is`));
    } catch (e) {
      setError(errorMessage(e));
    } finally {
      setBusy(false);
    }
  }
  const label = self ? 'I am on duty' : `${waiter.displayName} on duty`;
  return (
    <span className="duty-switch">
      <button
        type="button"
        role="switch"
        aria-checked={waiter.onDuty}
        aria-label={label}
        className={`switch${waiter.onDuty ? ' switch--on' : ''}`}
        disabled={busy}
        onClick={() => void toggle()}
      >
        <span className="switch__knob" aria-hidden="true" />
      </button>
      <span className="small">{waiter.onDuty ? 'On duty' : 'Off duty'}</span>
      {error ? <span className="field__error small">{error}</span> : null}
    </span>
  );
}

/** Everyone who serves tables in the outlet, their duty and their load (`table.assign`). */
export function DutyPanel({
  branchId,
  waiters,
  selfId,
  onChanged,
}: {
  branchId: string;
  waiters: AssignableWaiterDto[];
  selfId: string | undefined;
  onChanged: (text: string) => void;
}) {
  if (waiters.length === 0) return null;
  const on = waiters.filter((w) => w.onDuty).length;
  return (
    <section className="panel duty-panel" aria-labelledby="duty-heading">
      <h2 id="duty-heading">On duty now</h2>
      <p className="small muted">
        {on === 0
          ? 'Nobody is on duty: new tables wait for a waiter and managers are told.'
          : `${on} of ${waiters.length} on duty. New tables go to whoever has the fewest guests.`}
      </p>
      <ul className="duty-list">
        {waiters.map((w) => (
          <li key={w.membershipId} className={w.onDuty ? 'duty-list__on' : undefined}>
            <span>
              <strong>{w.displayName}</strong>
              <span className="small muted">
                {' '}
                · {w.busyTables} with guests · {w.activeTables} table
                {w.activeTables === 1 ? '' : 's'}
              </span>
            </span>
            <DutySwitch
              branchId={branchId}
              waiter={w}
              self={w.membershipId === selfId}
              onChanged={onChanged}
            />
          </li>
        ))}
      </ul>
    </section>
  );
}

const ALERT_TEXT: Record<StaffAlertMode, string> = {
  assigned: "The table's waiter",
  everyone: 'Everyone on the floor',
};

/** The outlet's assignment and alert settings (`branch.settings.manage`). */
export function StaffingSettings({ branchId }: { branchId: string }) {
  const data = useLoad(
    async (signal) =>
      (
        await api.get<{ settings: BranchSettingsDto }>(
          `/tenant/branches/${branchId}/settings`,
          signal,
        )
      ).settings,
    [branchId],
  );
  const [error, setError] = useState<string | null>(null);
  async function save(
    change: Partial<Pick<BranchSettingsDto, 'autoAssignWaiters' | 'staffAlerts'>>,
  ) {
    setError(null);
    try {
      const res = await api.put<{ settings: BranchSettingsDto }>(
        `/tenant/branches/${branchId}/settings`,
        change,
      );
      data.setData(res.settings);
    } catch (e) {
      setError(errorMessage(e));
    }
  }
  const s = data.data;
  if (!s) return null;
  return (
    <section className="panel" aria-labelledby="staffing-heading">
      <h2 id="staffing-heading">Assignment and alerts</h2>
      {error ? <Alert>{error}</Alert> : null}
      <label className="check">
        <input
          type="checkbox"
          checked={s.autoAssignWaiters}
          onChange={(e) => void save({ autoAssignWaiters: e.target.checked })}
        />
        Give tables to a waiter on duty automatically when guests sit down or order
      </label>
      <label className="field">
        <span className="field__label">Who hears new orders, calls and dishes ready</span>
        <select
          aria-describedby="staff-alerts-hint"
          value={s.staffAlerts}
          onChange={(e) => void save({ staffAlerts: e.target.value as StaffAlertMode })}
        >
          {(Object.keys(ALERT_TEXT) as StaffAlertMode[]).map((m) => (
            <option key={m} value={m}>
              {ALERT_TEXT[m]}
            </option>
          ))}
        </select>
        <span className="field__hint" id="staff-alerts-hint">
          A table without a waiter is always heard by everyone who handles it.
        </span>
      </label>
    </section>
  );
}
