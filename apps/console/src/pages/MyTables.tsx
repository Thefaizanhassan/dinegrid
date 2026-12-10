import type { AssignableWaiterDto, TableAssignmentDto } from '@dinegrid/shared';
import { useState, type FormEvent } from 'react';
import { useOutlet } from '../components/OutletPicker';
import { Alert, Loading, PageHeader, SelectField, TextField } from '../components/ui';
import { api, ApiError, errorMessage } from '../lib/api';
import { formatDateTime } from '../lib/format';
import { useLoad } from '../lib/hooks';
import { LiveStatus, useBranchEvents } from '../lib/realtime';
import { useSession } from '../lib/session';
import { waiterOptions } from './Assignments';

type Message = { kind: 'error' | 'success'; text: string } | null;

const LIVE_EVENTS = ['assignment.changed'] as const;

/** A waiter's own tables, with handover to a colleague (`table.handover.own`). */
export function MyTablesPage() {
  const { active } = useSession();
  const { branch, picker } = useOutlet();
  const [message, setMessage] = useState<Message>(null);
  const data = useLoad(
    async (signal) => {
      if (!branch) return null;
      const [mine, waiters] = await Promise.all([
        api.get<{ assignments: TableAssignmentDto[] }>(
          `/tenant/assignments/mine?branchId=${branch.id}`,
          signal,
        ),
        api.get<{ waiters: AssignableWaiterDto[] }>(
          `/tenant/branches/${branch.id}/waiters`,
          signal,
        ),
      ]);
      return { ...mine, ...waiters };
    },
    [branch?.id],
  );
  const live = useBranchEvents(branch?.id, LIVE_EVENTS, () => data.refresh());
  const colleagues = (data.data?.waiters ?? []).filter(
    (w) => w.membershipId !== active?.membershipId,
  );

  function done(text: string) {
    setMessage({ kind: 'success', text });
    data.reload();
  }
  function failed(error: unknown) {
    setMessage({ kind: 'error', text: errorMessage(error) });
    if (error instanceof ApiError && error.code === 'CONFLICT') data.reload();
  }

  return (
    <>
      <PageHeader title="My tables">
        {branch ? <LiveStatus status={live} /> : null}
        {branch ? (
          <button type="button" onClick={() => data.reload()}>
            Refresh
          </button>
        ) : null}
      </PageHeader>
      {picker}
      {message ? <Alert kind={message.kind}>{message.text}</Alert> : null}
      {data.loading ? <Loading /> : null}
      {data.error ? <Alert>{data.error}</Alert> : null}
      {branch && data.data ? (
        data.data.assignments.length === 0 ? (
          <p className="muted">No tables are assigned to you in this outlet.</p>
        ) : (
          <>
            <ul className="cards">
              {data.data.assignments.map((a) => (
                <MyTableCard
                  key={a.id}
                  assignment={a}
                  colleagues={colleagues}
                  onDone={done}
                  onError={failed}
                />
              ))}
            </ul>
            <HandOverAll
              branchId={branch.id}
              count={data.data.assignments.length}
              colleagues={colleagues}
              onDone={done}
              onError={failed}
            />
          </>
        )
      ) : null}
    </>
  );
}

function MyTableCard({
  assignment: a,
  colleagues,
  onDone,
  onError,
}: {
  assignment: TableAssignmentDto;
  colleagues: AssignableWaiterDto[];
  onDone: (text: string) => void;
  onError: (error: unknown) => void;
}) {
  const [to, setTo] = useState('');
  const [busy, setBusy] = useState(false);

  async function onSubmit(e: FormEvent) {
    e.preventDefault();
    setBusy(true);
    try {
      const { assignment } = await api.put<{ assignment: TableAssignmentDto }>(
        `/tenant/tables/${a.table.id}/assignment`,
        { waiterMembershipId: to, currentAssignmentId: a.id },
      );
      onDone(`Table ${a.table.code} handed over to ${assignment.waiter.displayName}.`);
    } catch (error) {
      onError(error);
    } finally {
      setBusy(false);
    }
  }

  return (
    <li className="card">
      <h2>Table {a.table.code}</h2>
      <p className="small muted">
        {a.table.floorName} · yours since {formatDateTime(a.assignedAt)}
        {a.note ? ` · “${a.note}”` : ''}
      </p>
      {colleagues.length > 0 ? (
        <form className="inline-form" onSubmit={onSubmit} noValidate>
          <SelectField
            label={`Hand table ${a.table.code} to`}
            value={to}
            options={waiterOptions(colleagues, 'Choose a colleague')}
            onChange={(e) => setTo(e.target.value)}
          />
          <button type="submit" disabled={busy || !to}>
            Hand over
          </button>
        </form>
      ) : (
        <p className="small muted">No colleague can take tables in this outlet right now.</p>
      )}
    </li>
  );
}

function HandOverAll({
  branchId,
  count,
  colleagues,
  onDone,
  onError,
}: {
  branchId: string;
  count: number;
  colleagues: AssignableWaiterDto[];
  onDone: (text: string) => void;
  onError: (error: unknown) => void;
}) {
  const [to, setTo] = useState('');
  const [note, setNote] = useState('');
  const [busy, setBusy] = useState(false);
  if (colleagues.length === 0) return null;

  async function onSubmit(e: FormEvent) {
    e.preventDefault();
    setBusy(true);
    try {
      const { assignments } = await api.post<{ assignments: TableAssignmentDto[] }>(
        `/tenant/branches/${branchId}/handover`,
        { toMembershipId: to, ...(note.trim() ? { note } : {}) },
      );
      const name = colleagues.find((w) => w.membershipId === to)?.displayName ?? 'your colleague';
      onDone(`${assignments.length} table(s) handed over to ${name}.`);
    } catch (error) {
      onError(error);
    } finally {
      setBusy(false);
    }
  }

  return (
    <form className="panel" onSubmit={onSubmit} noValidate>
      <h2>End of shift</h2>
      <p className="small muted">
        Hand all {count} of your tables in this outlet to one colleague.
      </p>
      <div className="inline-form">
        <SelectField
          label="Hand all my tables to"
          value={to}
          options={waiterOptions(colleagues, 'Choose a colleague')}
          onChange={(e) => setTo(e.target.value)}
        />
        <TextField label="Note (optional)" value={note} onChange={(e) => setNote(e.target.value)} />
        <button type="submit" className="primary" disabled={busy || !to}>
          Hand over all my tables
        </button>
      </div>
    </form>
  );
}
