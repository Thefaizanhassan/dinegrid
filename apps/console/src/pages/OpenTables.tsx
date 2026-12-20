import {
  DINING_EVENTS,
  guestLabel,
  type DiningSessionDto,
  type RealtimeEventType,
} from '@dinegrid/shared';
import { useState, type ReactNode } from 'react';
import { Link } from 'react-router';
import { useOutlet } from '../components/OutletPicker';
import { useWaiterBoard, WaiterControl } from '../components/Staffing';
import { Alert, Loading, PageHeader } from '../components/ui';
import { api, ApiError, errorMessage } from '../lib/api';
import { billGapOf, billGapText, type BillGap } from '../lib/close-table';
import { formatDateTime, formatSince } from '../lib/format';
import { useLoad } from '../lib/hooks';
import { LiveStatus, useBranchEvents } from '../lib/realtime';
import { useSession } from '../lib/session';

type Message = { kind: 'error' | 'success'; text: string } | null;

/** Guests come and go, tables close, and the waiter column changes with assignments. */
const LIVE_EVENTS: readonly RealtimeEventType[] = [...DINING_EVENTS, 'assignment.changed'];

/**
 * The outlet's occupied tables (Task 2.7): a table is open from the first guest who joins
 * it from its QR code until staff close it. Closing frees the table: the guests' phones are
 * told, and the next scan starts a new sitting. The list updates by itself (Task 3.1).
 */
export function OpenTablesPage() {
  const { branch, picker } = useOutlet();
  const { can } = useSession();
  const canClose = can('table.session.close');
  const canBill = can('bill.manage');
  const canAssign = can('table.assign');
  const board = useWaiterBoard(branch?.id, canAssign);
  const [message, setMessage] = useState<Message>(null);
  const data = useLoad(
    async (signal) => {
      if (!branch) return null;
      const res = await api.get<{ sessions: DiningSessionDto[] }>(
        `/tenant/branches/${branch.id}/dining-sessions`,
        signal,
      );
      return { sessions: res.sessions, loadedAt: Date.now() };
    },
    [branch?.id],
  );
  const live = useBranchEvents(branch?.id, LIVE_EVENTS, () => data.refresh());

  function done(text: string) {
    setMessage({ kind: 'success', text });
    data.reload();
  }
  function failed(error: unknown) {
    setMessage({ kind: 'error', text: errorMessage(error) });
    // Closed by someone else meanwhile: show what is true now.
    if (error instanceof ApiError && error.code === 'CONFLICT') data.reload();
  }

  return (
    <>
      <PageHeader title="Open tables">
        {branch ? <LiveStatus status={live} /> : null}
        {branch ? (
          <button type="button" onClick={() => data.reload()} disabled={data.loading}>
            Refresh
          </button>
        ) : null}
      </PageHeader>
      {picker}
      {message ? <Alert kind={message.kind}>{message.text}</Alert> : null}
      {data.loading ? <Loading /> : null}
      {data.error ? <Alert>{data.error}</Alert> : null}
      {branch && data.data ? (
        data.data.sessions.length === 0 ? (
          <p className="empty">
            No table is open. A table opens when a guest scans its QR code and joins it.
          </p>
        ) : (
          <>
            <p className="small muted">
              ✓ marks a guest who verified their phone number. The number itself stays with the
              guest.
            </p>
            <table className="table table--stack">
              <thead>
                <tr>
                  <th>Table</th>
                  <th>Guests</th>
                  <th>Waiter</th>
                  <th>Open since</th>
                  <th>Last activity</th>
                  {canClose ? <th>Close</th> : null}
                </tr>
              </thead>
              <tbody>
                {data.data.sessions.map((s) => (
                  <SessionRow
                    key={s.id}
                    session={s}
                    now={data.data?.loadedAt ?? Date.now()}
                    canClose={canClose}
                    canBill={canBill}
                    onDone={done}
                    onError={failed}
                    waiterControl={
                      <WaiterControl
                        table={s.table}
                        current={s.waiter}
                        waiters={board.waiters}
                        canAssign={canAssign}
                        onDone={(text) => {
                          done(text);
                          board.refresh();
                        }}
                        onError={failed}
                      />
                    }
                  />
                ))}
              </tbody>
            </table>
          </>
        )
      ) : null}
    </>
  );
}

function SessionRow({
  session: s,
  now,
  canClose,
  canBill,
  onDone,
  onError,
  waiterControl,
}: {
  session: DiningSessionDto;
  now: number;
  waiterControl: ReactNode;
  canClose: boolean;
  canBill: boolean;
  onDone: (text: string) => void;
  onError: (error: unknown) => void;
}) {
  const [confirming, setConfirming] = useState(false);
  const [busy, setBusy] = useState(false);
  // Set when the server refused to close because orders are not billed (D-226).
  const [gap, setGap] = useState<BillGap | null>(null);

  async function close() {
    setBusy(true);
    try {
      await api.post<{ session: DiningSessionDto }>(`/tenant/dining-sessions/${s.id}/close`);
      onDone(`Table ${s.table.code} is closed and free for the next guests.`);
    } catch (error) {
      const missing = billGapOf(error);
      if (missing) setGap(missing);
      else onError(error);
      setConfirming(false);
    } finally {
      setBusy(false);
    }
  }

  return (
    <tr className={s.idle ? 'row--muted' : undefined}>
      <td>
        <strong>{s.table.code}</strong>
        <div className="small muted">{s.table.floorName}</div>
      </td>
      <td>
        {s.guests.length === 0 ? (
          <span className="muted">Nobody on a phone</span>
        ) : (
          <>
            {s.guests.length} {s.guests.length === 1 ? 'guest' : 'guests'}
            <div className="small muted">
              {s.guests.map((g) => guestLabel(g) + (g.verified ? ' ✓' : '')).join(', ')}
            </div>
          </>
        )}
      </td>
      <td>{waiterControl}</td>
      <td className="small" title={formatDateTime(s.openedAt)}>
        {formatSince(s.openedAt, now)}
      </td>
      <td className="small">
        {formatSince(s.lastActivityAt, now)}
        {s.idle ? (
          <div>
            <span className="badge badge--grace">Idle</span>
          </div>
        ) : null}
      </td>
      {canClose ? (
        <td>
          {gap ? (
            <div
              className="bill-needed"
              role="alertdialog"
              aria-labelledby={`bill-needed-${s.id}`}
              aria-describedby={`bill-needed-text-${s.id}`}
            >
              <strong id={`bill-needed-${s.id}`}>This table has orders without a bill</strong>
              <p id={`bill-needed-text-${s.id}`} className="small">
                {billGapText(gap)}
                {canBill ? null : ' Ask someone who prepares bills.'}
              </p>
              <div className="inline-form">
                {canBill ? (
                  <Link className="button primary" to={`/bills?session=${s.id}`}>
                    Prepare bill
                  </Link>
                ) : null}
                <button type="button" onClick={() => setGap(null)}>
                  Cancel
                </button>
              </div>
            </div>
          ) : confirming ? (
            <div className="inline-form" role="group" aria-label={`Close table ${s.table.code}?`}>
              <button type="button" className="danger" disabled={busy} onClick={() => void close()}>
                {busy ? 'Closing…' : `Close ${s.table.code}`}
              </button>
              <button type="button" onClick={() => setConfirming(false)} disabled={busy}>
                Keep open
              </button>
            </div>
          ) : (
            <button
              type="button"
              onClick={() => setConfirming(true)}
              aria-label={`Close table ${s.table.code}`}
            >
              Close table
            </button>
          )}
        </td>
      ) : null}
    </tr>
  );
}
