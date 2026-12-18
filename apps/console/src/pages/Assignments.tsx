import type { AssignableWaiterDto, TableAssignmentDto, TableDto } from '@dinegrid/shared';
import { useState, type FormEvent } from 'react';
import { useOutlet } from '../components/OutletPicker';
import { Alert, Loading, PageHeader, SelectField, TextField } from '../components/ui';
import { api, ApiError, errorMessage } from '../lib/api';
import { formatDateTime } from '../lib/format';
import { useLoad } from '../lib/hooks';
import { LiveStatus, useBranchEvents } from '../lib/realtime';
import { useSession } from '../lib/session';
import { DutyPanel, StaffingSettings, waiterLabel } from '../components/Staffing';

type Message = { kind: 'error' | 'success'; text: string } | null;

/** Assignments change here, on a waiter's phone (handover) and when tables are archived. */
const LIVE_EVENTS = ['assignment.changed'] as const;

const REASONS: Record<string, string> = {
  handover: 'Handed over',
  unassigned: 'Unassigned',
  staff_changed: 'Staff change',
  table_archived: 'Table archived',
};

export function waiterOptions(waiters: AssignableWaiterDto[], placeholder: string) {
  return [
    ['', placeholder] as const,
    ...waiters.map((w) => [w.membershipId, waiterLabel(w)] as const),
  ];
}

/** Who serves which table in an outlet; assign, hand over, unassign (`table.assign`). */
export function AssignmentsPage() {
  const { branch, picker } = useOutlet();
  const { active, can } = useSession();
  const [message, setMessage] = useState<Message>(null);
  const data = useLoad(
    async (signal) => {
      if (!branch) return null;
      const base = `/tenant/branches/${branch.id}`;
      const [tables, assignments, waiters] = await Promise.all([
        api.get<{ tables: TableDto[] }>(`${base}/tables`, signal),
        api.get<{ assignments: TableAssignmentDto[] }>(`${base}/assignments`, signal),
        api.get<{ waiters: AssignableWaiterDto[] }>(`${base}/waiters`, signal),
      ]);
      return { ...tables, ...assignments, ...waiters };
    },
    [branch?.id],
  );
  const live = useBranchEvents(branch?.id, LIVE_EVENTS, () => data.refresh());

  function done(text: string) {
    setMessage({ kind: 'success', text });
    data.reload();
  }
  function failed(error: unknown) {
    const stale = error instanceof ApiError && error.code === 'CONFLICT';
    setMessage({ kind: 'error', text: errorMessage(error) });
    // Someone else changed the table: show what is true now.
    if (stale) data.reload();
  }

  const byTable = new Map((data.data?.assignments ?? []).map((a) => [a.table.id, a]));
  const waiters = data.data?.waiters ?? [];

  return (
    <>
      <PageHeader title="Waiter assignments">
        {branch ? <LiveStatus status={live} /> : null}
      </PageHeader>
      {picker}
      {message ? <Alert kind={message.kind}>{message.text}</Alert> : null}
      {data.loading ? <Loading /> : null}
      {data.error ? <Alert>{data.error}</Alert> : null}
      {branch && data.data ? (
        <>
          {data.data.waiters.length === 0 ? (
            <Alert kind="info">
              Nobody can serve tables in this outlet yet. Invite a waiter for it under Staff.
            </Alert>
          ) : null}
          <DutyPanel
            branchId={branch.id}
            waiters={data.data.waiters}
            selfId={active?.membershipId}
            onChanged={done}
          />
          {can('branch.settings.manage') ? <StaffingSettings branchId={branch.id} /> : null}
          {data.data.tables.length === 0 ? (
            <p className="empty">This outlet has no tables yet. Add them under Tables &amp; QR.</p>
          ) : (
            <table className="table table--fixed table--stack">
              <colgroup>
                <col className="col-code" />
                <col className="col-person" />
                <col className="col-when hide-narrow" />
                <col />
              </colgroup>
              <thead>
                <tr>
                  <th>Table</th>
                  <th>Waiter</th>
                  <th className="hide-narrow">Since</th>
                  <th>Change</th>
                </tr>
              </thead>
              <tbody>
                {data.data.tables.map((t) => (
                  <AssignmentRow
                    key={t.id}
                    table={t}
                    current={byTable.get(t.id)}
                    waiters={waiters}
                    onDone={done}
                    onError={failed}
                  />
                ))}
              </tbody>
            </table>
          )}
          <BulkHandover
            branchId={branch.id}
            waiters={data.data.waiters}
            onDone={done}
            onError={failed}
          />
        </>
      ) : null}
    </>
  );
}

function AssignmentRow({
  table,
  current,
  waiters,
  onDone,
  onError,
}: {
  table: TableDto;
  current: TableAssignmentDto | undefined;
  waiters: AssignableWaiterDto[];
  onDone: (text: string) => void;
  onError: (error: unknown) => void;
}) {
  const [waiterId, setWaiterId] = useState('');
  const [busy, setBusy] = useState(false);
  const [history, setHistory] = useState<TableAssignmentDto[] | null>(null);
  const others = waiters.filter((w) => w.membershipId !== current?.waiter.membershipId);

  async function run(action: () => Promise<string>) {
    setBusy(true);
    try {
      onDone(await action());
      setWaiterId('');
      setHistory(null);
    } catch (error) {
      onError(error);
    } finally {
      setBusy(false);
    }
  }

  const assign = () =>
    run(async () => {
      const { assignment } = await api.put<{ assignment: TableAssignmentDto }>(
        `/tenant/tables/${table.id}/assignment`,
        { waiterMembershipId: waiterId, currentAssignmentId: current?.id ?? null },
      );
      return `Table ${table.code} is now served by ${assignment.waiter.displayName}.`;
    });

  const unassign = () =>
    run(async () => {
      await api.del(
        `/tenant/tables/${table.id}/assignment?currentAssignmentId=${current?.id ?? ''}`,
      );
      return `Table ${table.code} has no waiter now.`;
    });

  async function toggleHistory() {
    if (history) {
      setHistory(null);
      return;
    }
    try {
      const res = await api.get<{ assignments: TableAssignmentDto[] }>(
        `/tenant/tables/${table.id}/assignments?limit=20`,
      );
      setHistory(res.assignments);
    } catch (error) {
      onError(error);
    }
  }

  return (
    <>
      <tr>
        <td>{table.code}</td>
        <td>{current ? current.waiter.displayName : <span className="muted">No waiter</span>}</td>
        <td className="small hide-narrow">{current ? formatDateTime(current.assignedAt) : '—'}</td>
        <td className="label-hidden">
          <div className="assign-controls">
            <SelectField
              label={`Waiter for table ${table.code}`}
              value={waiterId}
              options={waiterOptions(others, current ? 'Hand over to…' : 'Assign to…')}
              onChange={(e) => setWaiterId(e.target.value)}
            />
            <button
              type="button"
              className="primary"
              disabled={busy || !waiterId}
              onClick={() => void assign()}
              aria-label={`${current ? 'Hand over' : 'Assign'} table ${table.code}`}
            >
              {current ? 'Hand over' : 'Assign'}
            </button>
            {current ? (
              <button
                type="button"
                disabled={busy}
                onClick={() => void unassign()}
                aria-label={`Unassign table ${table.code}`}
              >
                Unassign
              </button>
            ) : null}
            <button
              type="button"
              className="link"
              aria-expanded={history !== null}
              onClick={() => void toggleHistory()}
              aria-label={`History of table ${table.code}`}
            >
              History
            </button>
          </div>
        </td>
      </tr>
      {history ? (
        <tr>
          <td colSpan={4}>
            {history.length === 0 ? (
              <p className="muted small">No waiter has served this table yet.</p>
            ) : (
              <ul className="plain history">
                {history.map((h) => (
                  <li key={h.id} className="small">
                    <strong>{h.waiter.displayName}</strong> from {formatDateTime(h.assignedAt)}
                    {h.releasedAt
                      ? ` to ${formatDateTime(h.releasedAt)} (${REASONS[h.releaseReason ?? ''] ?? h.releaseReason})`
                      : ' (now)'}
                    {h.assignedBy ? ` · by ${h.assignedBy.displayName}` : ''}
                    {h.note ? ` · “${h.note}”` : ''}
                  </li>
                ))}
              </ul>
            )}
          </td>
        </tr>
      ) : null}
    </>
  );
}

function BulkHandover({
  branchId,
  waiters,
  onDone,
  onError,
}: {
  branchId: string;
  waiters: AssignableWaiterDto[];
  onDone: (text: string) => void;
  onError: (error: unknown) => void;
}) {
  const [from, setFrom] = useState('');
  const [to, setTo] = useState('');
  const [note, setNote] = useState('');
  const [busy, setBusy] = useState(false);
  const serving = waiters.filter((w) => w.activeTables > 0);
  if (serving.length === 0 || waiters.length < 2) return null;

  async function onSubmit(e: FormEvent) {
    e.preventDefault();
    setBusy(true);
    try {
      const { assignments } = await api.post<{ assignments: TableAssignmentDto[] }>(
        `/tenant/branches/${branchId}/handover`,
        { fromMembershipId: from, toMembershipId: to, ...(note.trim() ? { note } : {}) },
      );
      const name = waiters.find((w) => w.membershipId === to)?.displayName ?? 'the new waiter';
      onDone(`${assignments.length} table(s) handed over to ${name}.`);
      setFrom('');
      setTo('');
      setNote('');
    } catch (error) {
      onError(error);
    } finally {
      setBusy(false);
    }
  }

  return (
    <form className="panel" onSubmit={onSubmit} noValidate>
      <h2>Hand over all tables of a waiter</h2>
      <p className="small muted">For example at the end of a shift. All tables move, or none.</p>
      <div className="inline-form">
        <SelectField
          label="From"
          value={from}
          options={waiterOptions(serving, 'Choose a waiter')}
          onChange={(e) => setFrom(e.target.value)}
        />
        <SelectField
          label="To"
          value={to}
          options={waiterOptions(
            waiters.filter((w) => w.membershipId !== from),
            'Choose a waiter',
          )}
          onChange={(e) => setTo(e.target.value)}
        />
        <TextField label="Note (optional)" value={note} onChange={(e) => setNote(e.target.value)} />
        <button type="submit" className="primary" disabled={busy || !from || !to || from === to}>
          Hand over all
        </button>
      </div>
    </form>
  );
}
