import {
  ASSISTANCE_EVENTS,
  DINING_EVENTS,
  guestLabel,
  KITCHEN_ITEMS_PER_CHANGE_MAX,
  ORDER_EVENTS,
  type AssignableWaiterDto,
  type AssistanceRequestDto,
  type RealtimeEventType,
  type TableAssignmentDto,
  type WaiterTableDto,
  type WaiterViewDto,
} from '@dinegrid/shared';
import { useEffect, useRef, useState, type FormEvent } from 'react';
import { Link } from 'react-router';
import { useOutlet } from '../components/OutletPicker';
import { DutySwitch } from '../components/Staffing';
import { Alert, Loading, PageHeader, SelectField, TextField } from '../components/ui';
import { api, ApiError, errorMessage } from '../lib/api';
import { formatDateTime, formatSince } from '../lib/format';
import { useLoad } from '../lib/hooks';
import { KITCHEN_STATUS_TEXT, ORDER_PROGRESS_TEXT } from '../lib/kitchen';
import { LiveStatus, useBranchEvents } from '../lib/realtime';
import { useSession } from '../lib/session';
import { callsAt, callText, newCalls, readyLines, tableSummary } from '../lib/waiter';
import { waiterOptions } from './Assignments';

type Message = { kind: 'error' | 'success'; text: string } | null;

const LIVE_EVENTS: readonly RealtimeEventType[] = [
  'assignment.changed',
  ...ORDER_EVENTS,
  ...DINING_EVENTS,
  ...ASSISTANCE_EVENTS,
];
/** How often "2 min ago" moves on. */
const TICK_MS = 30_000;

/**
 * The waiter's phone (Task 3.4): calls and bill requests to answer, then each of their
 * tables with its guests and orders as the kitchen moves them, a "Served" button for dishes
 * waiting at the pass, and handover to a colleague (`table.handover.own`). Calls from a
 * table reach only its waiter, or everyone who answers calls when it has none; the server
 * decides who sees what.
 */
export function MyTablesPage() {
  const { active, can } = useSession();
  const { branch, picker } = useOutlet();
  const [message, setMessage] = useState<Message>(null);
  const [notice, setNotice] = useState<string | null>(null);
  const [now, setNow] = useState(() => Date.now());
  const seen = useRef<string[] | null>(null);
  const data = useLoad(
    async (signal) => {
      if (!branch) return null;
      const [view, waiters] = await Promise.all([
        api.get<{ waiter: WaiterViewDto }>(`/tenant/branches/${branch.id}/waiter`, signal),
        api.get<{ waiters: AssignableWaiterDto[] }>(
          `/tenant/branches/${branch.id}/waiters`,
          signal,
        ),
      ]);
      return { ...view.waiter, ...waiters };
    },
    [branch?.id],
  );
  const live = useBranchEvents(branch?.id, LIVE_EVENTS, () => data.refresh());
  const colleagues = (data.data?.waiters ?? []).filter(
    (w) => w.membershipId !== active?.membershipId,
  );
  const requests = data.data?.requests;
  const me = (data.data?.waiters ?? []).find((w) => w.membershipId === active?.membershipId);

  useEffect(() => {
    const id = setInterval(() => setNow(Date.now()), TICK_MS);
    return () => clearInterval(id);
  }, []);

  // A new outlet starts with nothing seen, so its open calls are not announced as new.
  useEffect(() => {
    seen.current = null;
    setNotice(null);
  }, [branch?.id]);

  // Say so when a call arrives, and buzz the phone where it can.
  useEffect(() => {
    if (!requests) return;
    const fresh = newCalls(seen.current, requests);
    seen.current = requests.map((r) => r.id);
    if (fresh.length === 0) return;
    setNotice(fresh.map(callText).join(' · '));
    if (typeof navigator !== 'undefined' && 'vibrate' in navigator) navigator.vibrate(200);
  }, [requests]);

  function done(text: string) {
    setMessage({ kind: 'success', text });
    data.reload();
  }
  function failed(error: unknown) {
    setMessage({ kind: 'error', text: errorMessage(error) });
    if (error instanceof ApiError && error.code === 'CONFLICT') data.refresh();
  }

  async function answer(request: AssistanceRequestDto, step: 'acknowledge' | 'resolve') {
    setMessage(null);
    setNotice(null);
    try {
      await api.post(`/tenant/assistance/${request.id}/${step}`);
      data.refresh();
    } catch (error) {
      failed(error);
    }
  }

  async function serve(table: WaiterTableDto) {
    setMessage(null);
    try {
      const itemIds = readyLines(table.orders).slice(0, KITCHEN_ITEMS_PER_CHANGE_MAX);
      await api.post('/tenant/kitchen/items/move', { itemIds, from: 'ready', to: 'served' });
      data.refresh();
    } catch (error) {
      failed(error);
    }
  }

  const view = data.data;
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
      {notice ? (
        <p className="call-notice" role="status">
          New: {notice}
        </p>
      ) : null}
      {message ? <Alert kind={message.kind}>{message.text}</Alert> : null}
      {data.loading ? <Loading /> : null}
      {data.error ? <Alert>{data.error}</Alert> : null}
      {branch && view ? (
        <div className="waiter">
          {me ? (
            <div className="panel duty-me">
              <div>
                <strong>{me.onDuty ? 'You are on duty' : 'You are off duty'}</strong>
                <p className="small muted">
                  {me.onDuty
                    ? 'New tables can be given to you automatically.'
                    : 'Go on duty to be given tables when guests sit down.'}
                </p>
              </div>
              <DutySwitch branchId={branch.id} waiter={me} self onChanged={done} />
            </div>
          ) : null}
          {can('assistance.handle') ? (
            <Calls requests={view.requests} now={now} onAnswer={answer} />
          ) : null}
          {view.tables.length === 0 ? (
            <p className="empty">No tables are assigned to you in this outlet.</p>
          ) : (
            <>
              <ul className="cards waiter__tables">
                {view.tables.map((t) => (
                  <WaiterTableCard
                    key={t.assignment.id}
                    table={t}
                    calls={callsAt(view.requests, t.assignment.table.id)}
                    now={now}
                    canServe={can('order.serve')}
                    orderHref={
                      can('order.create')
                        ? `/take-order?outlet=${branch.id}&table=${t.assignment.table.id}`
                        : null
                    }
                    onServe={serve}
                    colleagues={colleagues}
                    onDone={done}
                    onError={failed}
                  />
                ))}
              </ul>
              <HandOverAll
                branchId={branch.id}
                count={view.tables.length}
                colleagues={colleagues}
                onDone={done}
                onError={failed}
              />
            </>
          )}
        </div>
      ) : null}
    </>
  );
}

function Calls({
  requests,
  now,
  onAnswer,
}: {
  requests: AssistanceRequestDto[];
  now: number;
  onAnswer: (request: AssistanceRequestDto, step: 'acknowledge' | 'resolve') => Promise<void>;
}) {
  return (
    <section className="panel calls" aria-labelledby="calls-title">
      <h2 id="calls-title">Calls{requests.length > 0 ? ` (${requests.length})` : ''}</h2>
      {requests.length === 0 ? (
        <p className="small muted">No one is waiting for you.</p>
      ) : (
        <ul className="calls__list">
          {requests.map((r) => (
            <li
              key={r.id}
              className={`call call--${r.kind} call--${r.status}`}
              aria-label={callText(r)}
            >
              <div>
                <strong>{callText(r)}</strong>
                <span className="small muted">
                  {' '}
                  · {guestLabel(r.guest)} ·{' '}
                  <span title={formatDateTime(r.createdAt)}>{formatSince(r.createdAt, now)}</span>
                  {r.waiter ? null : ' · no waiter at this table'}
                </span>
                {r.status === 'acknowledged' ? (
                  <span className="small">
                    {' '}
                    · {r.acknowledgedBy?.displayName ?? 'Someone'} is on the way
                  </span>
                ) : null}
              </div>
              <div className="call__actions">
                {r.status === 'open' ? (
                  <button type="button" onClick={() => void onAnswer(r, 'acknowledge')}>
                    On my way
                  </button>
                ) : null}
                <button
                  type="button"
                  className="primary"
                  onClick={() => void onAnswer(r, 'resolve')}
                >
                  Done
                </button>
              </div>
            </li>
          ))}
        </ul>
      )}
    </section>
  );
}

function WaiterTableCard({
  table,
  calls,
  now,
  canServe,
  orderHref,
  onServe,
  colleagues,
  onDone,
  onError,
}: {
  table: WaiterTableDto;
  calls: AssistanceRequestDto[];
  now: number;
  canServe: boolean;
  orderHref: string | null;
  onServe: (table: WaiterTableDto) => Promise<void>;
  colleagues: AssignableWaiterDto[];
  onDone: (text: string) => void;
  onError: (error: unknown) => void;
}) {
  const a = table.assignment;
  const ready = readyLines(table.orders);
  const [serving, setServing] = useState(false);
  return (
    <li className="card waiter-table" aria-label={`Table ${a.table.code}`}>
      <div className="order__head">
        <h2>Table {a.table.code}</h2>
        <span className="order__badges">
          {calls.map((c) => (
            <span key={c.id} className={`badge badge--call-${c.kind}`}>
              {c.kind === 'bill' ? 'Bill' : 'Calling'}
            </span>
          ))}
        </span>
      </div>
      <p className="small muted">
        {a.table.floorName} · {tableSummary(table)}
      </p>
      {table.sitting && table.sitting.guests.length > 0 ? (
        <p className="small">{table.sitting.guests.map((g) => guestLabel(g)).join(', ')}</p>
      ) : null}
      {table.orders.length > 0 ? (
        <ul className="waiter-table__orders">
          {table.orders.map((o) => (
            <li key={o.id}>
              <div className="order__head">
                <strong>Order #{o.number}</strong>
                <span className="small muted">{formatSince(o.placedAt, now)}</span>
                {o.status === 'placed' ? (
                  <span className="badge badge--order-placed">Waiting for confirmation</span>
                ) : null}
                {o.progress ? (
                  <span className={`badge badge--progress-${o.progress}`}>
                    {ORDER_PROGRESS_TEXT[o.progress]}
                  </span>
                ) : null}
              </div>
              <ul className="order__lines">
                {o.lines.map((l) => (
                  <li key={l.id}>
                    <span>
                      {l.quantity} × {l.itemName}
                      {l.variantName !== 'Regular' ? ` (${l.variantName})` : ''}
                    </span>
                    {l.kitchenStatus ? (
                      <span className={`badge badge--kitchen-${l.kitchenStatus}`}>
                        {KITCHEN_STATUS_TEXT[l.kitchenStatus]}
                      </span>
                    ) : null}
                  </li>
                ))}
              </ul>
            </li>
          ))}
        </ul>
      ) : null}
      {canServe && ready.length > 0 ? (
        <button
          type="button"
          className="primary"
          disabled={serving}
          onClick={() => {
            setServing(true);
            void onServe(table).finally(() => setServing(false));
          }}
        >
          Served · {ready.length} {ready.length === 1 ? 'dish' : 'dishes'} ready
        </button>
      ) : null}
      {orderHref ? (
        <Link className="button" to={orderHref}>
          Take order
        </Link>
      ) : null}
      <HandOverTable assignment={a} colleagues={colleagues} onDone={onDone} onError={onError} />
    </li>
  );
}

function HandOverTable({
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

  return colleagues.length > 0 ? (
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
