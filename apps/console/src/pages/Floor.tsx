import {
  DINING_EVENTS,
  FLOOR_STATUS_TEXT,
  FLOOR_TABLE_STATUSES,
  ORDER_EVENTS,
  type FloorTableDto,
  type FloorViewDto,
  type RealtimeEventType,
} from '@dinegrid/shared';
import { useEffect, useState, type ReactNode } from 'react';
import { Link } from 'react-router';
import { CloseTable } from '../components/CloseTable';
import { Floor3d } from '../components/Floor3d';
import { useOutlet } from '../components/OutletPicker';
import { useWaiterBoard, WaiterControl } from '../components/Staffing';
import { Alert, Loading, PageHeader } from '../components/ui';
import { api, ApiError, errorMessage } from '../lib/api';
import { ordersText, refreshDelay, tableDetail } from '../lib/floor';
import { readFloorView, saveFloorView, type FloorViewMode } from '../lib/floor3d';
import { useLoad } from '../lib/hooks';
import { LiveStatus, useBranchEvents } from '../lib/realtime';
import { useSession } from '../lib/session';

const LIVE_EVENTS: readonly RealtimeEventType[] = [
  ...DINING_EVENTS,
  ...ORDER_EVENTS,
  'assignment.changed',
  'table.updated',
];
/** How often "25 min" moves on. */
const TICK_MS = 30_000;

/**
 * The floor view (Task 3.5): every table of the outlet by floor, with its status as the
 * server works it out from sittings, orders and requests (free, seated, ordered, served,
 * bill requested, closed). It updates live, and reads again by itself when a closed table
 * is due to show free. The same tables can be shown in 3D, arranged as in the room (D-229).
 */
export function FloorPage() {
  const { branch, picker } = useOutlet();
  const { can } = useSession();
  const canTake = can('order.create');
  const canAssign = can('table.assign');
  const board = useWaiterBoard(branch?.id, canAssign);
  const canClose = can('table.session.close');
  const canBill = can('bill.manage');
  const canArrange = can('table.manage');
  const [mode, setMode] = useState<FloorViewMode>(readFloorView);
  const [selected, setSelected] = useState<string | null>(null);
  const [message, setMessage] = useState<{ kind: 'success' | 'error'; text: string } | null>(null);
  const [now, setNow] = useState(() => Date.now());
  const data = useLoad(
    async (signal) => {
      if (!branch) return null;
      const { floor } = await api.get<{ floor: FloorViewDto }>(
        `/tenant/branches/${branch.id}/floor`,
        signal,
      );
      return floor;
    },
    [branch?.id],
  );
  const live = useBranchEvents(branch?.id, LIVE_EVENTS, () => data.refresh());
  const view = data.data;

  useEffect(() => {
    const id = setInterval(() => setNow(Date.now()), TICK_MS);
    return () => clearInterval(id);
  }, []);
  // Times on the tiles count from when the floor was read, not from the last tick.
  useEffect(() => setNow(Date.now()), [view]);

  // A closed table turns free with time alone: read the floor again when that happens.
  const nextChangeAt = view?.nextChangeAt ?? null;
  const { refresh } = data;
  useEffect(() => {
    const delay = refreshDelay(nextChangeAt, Date.now());
    if (delay === null) return;
    const id = setTimeout(() => {
      setNow(Date.now());
      refresh();
    }, delay);
    return () => clearTimeout(id);
  }, [nextChangeAt, refresh]);

  function done(text: string) {
    setMessage({ kind: 'success', text });
    data.refresh();
  }
  const waiterControl = (t: FloorTableDto) => (
    <WaiterControl
      table={t.table}
      current={t.waiter}
      waiters={board.waiters}
      canAssign={canAssign}
      onDone={(text) => {
        done(text);
        board.refresh();
      }}
    />
  );
  const takeOrderHref = (t: FloorTableDto) =>
    canTake && branch ? `/take-order?outlet=${branch.id}&table=${t.table.id}` : null;

  /** The 3D panel's controls: the tile's, and closing the table. */
  function panelActions(t: FloorTableDto) {
    const href = takeOrderHref(t);
    return (
      <>
        <div>
          <span className="small muted">Waiter</span> {waiterControl(t)}
        </div>
        {href ? (
          <Link className="button primary" to={href}>
            Take order<span className="visually-hidden"> at {t.table.code}</span>
          </Link>
        ) : null}
        {t.sitting && canClose ? (
          <CloseTable
            key={t.sitting.id}
            sessionId={t.sitting.id}
            code={t.table.code}
            canBill={canBill}
            onDone={done}
            onError={(e) => {
              setMessage({ kind: 'error', text: errorMessage(e) });
              // Closed by someone else meanwhile: show what is true now.
              if (e instanceof ApiError && e.code === 'CONFLICT') data.refresh();
            }}
          />
        ) : null}
      </>
    );
  }

  return (
    <>
      <PageHeader title="Floor">
        {branch ? <LiveStatus status={live} /> : null}
        {view && view.floors.length > 0 ? (
          <div className="segmented" role="group" aria-label="Show the floor as">
            {(['list', '3d'] as const).map((m) => (
              <button
                key={m}
                type="button"
                aria-pressed={mode === m}
                onClick={() => {
                  setMode(m);
                  saveFloorView(m);
                }}
              >
                {m === 'list' ? 'List' : '3D'}
              </button>
            ))}
          </div>
        ) : null}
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
      {branch && view ? (
        view.floors.length === 0 ? (
          <p className="empty">This outlet has no tables yet. Add them on Tables &amp; QR.</p>
        ) : (
          <>
            <ul className="floor-legend" aria-label="Tables by status">
              {FLOOR_TABLE_STATUSES.map((s) => (
                <li key={s} className={`floor-legend__item floor-tile--${s}`}>
                  <strong>{view.counts[s]}</strong> {FLOOR_STATUS_TEXT[s]}
                </li>
              ))}
            </ul>
            {view.floors.map((f) =>
              mode === '3d' ? (
                <Floor3d
                  key={f.id}
                  branchId={branch.id}
                  floor={f}
                  canArrange={canArrange}
                  now={now}
                  selected={selected}
                  onSelect={setSelected}
                  onSaved={done}
                  actions={panelActions}
                />
              ) : (
                <section key={f.id} className="floor" aria-labelledby={`floor-${f.id}`}>
                  <h2 id={`floor-${f.id}`}>{f.name}</h2>
                  <ul className="floor__tables">
                    {f.tables.map((t) => (
                      <FloorTile
                        key={t.table.id}
                        table={t}
                        now={now}
                        waiterControl={waiterControl(t)}
                        takeOrderHref={takeOrderHref(t)}
                      />
                    ))}
                  </ul>
                </section>
              ),
            )}
          </>
        )
      ) : null}
    </>
  );
}

function FloorTile({
  table: t,
  now,
  waiterControl,
  takeOrderHref,
}: {
  table: FloorTableDto;
  now: number;
  waiterControl: ReactNode;
  takeOrderHref: string | null;
}) {
  const orders = ordersText(t.orders);
  return (
    <li
      className={`floor-tile floor-tile--${t.status}`}
      aria-label={`Table ${t.table.code}: ${FLOOR_STATUS_TEXT[t.status]}`}
    >
      <div className="floor-tile__head">
        <strong className="floor-tile__code">{t.table.code}</strong>
        <span className="floor-tile__status">{FLOOR_STATUS_TEXT[t.status]}</span>
      </div>
      <p className="small">{tableDetail(t, now)}</p>
      {orders ? <p className="small">{orders}</p> : null}
      {t.waiterCalled ? <span className="badge badge--call-call_waiter">Waiter called</span> : null}
      <div className="floor-tile__waiter">{waiterControl}</div>
      {takeOrderHref ? (
        <Link className="floor-tile__action" to={takeOrderHref}>
          Take order<span className="visually-hidden"> at {t.table.code}</span>
        </Link>
      ) : null}
    </li>
  );
}
