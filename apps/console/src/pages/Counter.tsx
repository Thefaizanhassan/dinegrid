import {
  DINING_EVENTS,
  ORDER_EVENTS,
  ORDER_WAIT_ALERT_MS,
  type BranchSettingsDto,
  type CounterDto,
  type OrderConfirmationMode,
} from '@dinegrid/shared';
import { useEffect, useRef, useState } from 'react';
import { Link } from 'react-router';
import { useOutlet } from '../components/OutletPicker';
import { Alert, Loading, PageHeader, SelectField } from '../components/ui';
import { orderPlace } from '../lib/channels';
import {
  arrivedOrders,
  counterTitle,
  createChimePlayer,
  FRESH_HIGHLIGHT_MS,
  overdueOrders,
  reminderDue,
  saveSound,
  soundSaved,
} from '../lib/alerts';
import { api, ApiError, errorMessage } from '../lib/api';
import { formatSince } from '../lib/format';
import { useLoad } from '../lib/hooks';
import { LiveStatus, useBranchEvents } from '../lib/realtime';
import { useSession } from '../lib/session';
import { OrderCard } from './Orders';
import { useWaiterBoard, WaiterControl } from '../components/Staffing';

const LIVE_EVENTS = [...ORDER_EVENTS, ...DINING_EVENTS];
/** Ages on the screen and the reminder chime are checked this often. */
const TICK_MS = 15_000;

type Message = { kind: 'error' | 'success'; text: string } | null;

const MODE_TEXT: Record<OrderConfirmationMode, string> = {
  staff: 'Staff confirm each phone order before the kitchen gets it',
  auto: 'Phone orders are confirmed automatically and go straight on',
};

function browserStorage(): Storage | undefined {
  try {
    return window.localStorage;
  } catch {
    return undefined;
  }
}

/**
 * The counter screen of one outlet (Task 3.2): orders waiting for staff, oldest first, with
 * a chime and a highlight when one arrives, the waiting count in the browser tab, and a
 * reminder while an order waits longer than the alert limit. Managers choose here whether
 * the outlet asks staff to confirm phone orders at all; the server enforces the choice.
 */
export function CounterPage() {
  const { branch, picker } = useOutlet();
  const { can } = useSession();
  const canDecide = can('order.confirm');
  const canAssign = can('table.assign');
  const board = useWaiterBoard(branch?.id, canAssign);
  const canManage = can('branch.settings.manage');
  const [message, setMessage] = useState<Message>(null);
  const data = useLoad(
    async (signal) => {
      if (!branch) return null;
      const res = await api.get<{ counter: CounterDto }>(
        `/tenant/branches/${branch.id}/counter`,
        signal,
      );
      return res.counter;
    },
    [branch?.id],
  );
  const live = useBranchEvents(branch?.id, LIVE_EVENTS, () => data.refresh());
  const counter = data.data ?? null;
  const waiting = counter?.waiting ?? [];

  // The clock the ages and the reminder run on.
  const [now, setNow] = useState(() => Date.now());
  useEffect(() => {
    const id = setInterval(() => setNow(Date.now()), TICK_MS);
    return () => clearInterval(id);
  }, []);

  // Sound: browsers only play it after a click on the page, so the saved choice is a wish
  // until then.
  const player = useRef<ReturnType<typeof createChimePlayer> | null>(null);
  player.current ??= createChimePlayer();
  const [soundWanted, setSoundWanted] = useState(() => soundSaved(browserStorage()));
  const [soundReady, setSoundReady] = useState(false);
  const soundOn = soundWanted && soundReady;
  // Read when an order arrives: switching sound on must not replay a chime.
  const soundOnNow = useRef(soundOn);
  soundOnNow.current = soundOn;
  useEffect(() => () => player.current?.close(), []);
  useEffect(() => {
    if (!soundWanted || soundReady) return;
    const unlock = () => {
      void player.current?.unlock().then(setSoundReady);
    };
    // On `click`, not `pointerdown`: unlocking hides the hint above, and doing that before
    // the click lands would move the button under the pointer (the click would miss).
    document.addEventListener('click', unlock, { once: true });
    document.addEventListener('keydown', unlock, { once: true });
    return () => {
      document.removeEventListener('click', unlock);
      document.removeEventListener('keydown', unlock);
    };
  }, [soundWanted, soundReady]);

  async function toggleSound() {
    if (soundOn) {
      setSoundWanted(false);
      saveSound(browserStorage(), false);
      return;
    }
    const ready = (await player.current?.unlock()) ?? false;
    setSoundReady(ready);
    setSoundWanted(true);
    saveSound(browserStorage(), true);
    if (ready) player.current?.play('arrived');
  }

  // New orders: highlight, announce and chime. Orders already waiting when the screen opens
  // (or the outlet changes) are not new.
  const seen = useRef<{ branchId: string; ids: string[] } | null>(null);
  const [fresh, setFresh] = useState<Set<string>>(new Set());
  const [announcement, setAnnouncement] = useState<string | null>(null);
  useEffect(() => {
    if (!branch || !counter) return;
    const previous = seen.current?.branchId === branch.id ? seen.current.ids : null;
    const arrived = arrivedOrders(previous, counter.waiting);
    seen.current = { branchId: branch.id, ids: counter.waiting.map((o) => o.id) };
    if (arrived.length === 0) return;
    const ids = arrived.map((o) => o.id);
    setFresh((s) => new Set([...s, ...ids]));
    const first = arrived[0];
    setAnnouncement(
      arrived.length === 1 && first
        ? `New order #${first.number} from ${first.table ? `table ${first.table.code}` : orderPlace(first)} needs confirming.`
        : `${arrived.length} new orders need confirming.`,
    );
    if (soundOnNow.current) player.current?.play('arrived');
    const timer = setTimeout(() => {
      setFresh((s) => new Set([...s].filter((id) => !ids.includes(id))));
    }, FRESH_HIGHLIGHT_MS);
    return () => clearTimeout(timer);
  }, [counter, branch?.id]);

  // Orders waiting too long: flagged on the card, and a reminder chime at most once a minute.
  const overdue = overdueOrders(waiting, now);
  const lastReminder = useRef<number | null>(null);
  useEffect(() => {
    if (soundOn && reminderDue(overdue.length, lastReminder.current, now)) {
      lastReminder.current = now;
      player.current?.play('reminder');
    }
  }, [now, overdue.length, soundOn]);

  // The waiting count in the browser tab, so it shows while staff use another tab.
  useEffect(() => {
    const before = document.title;
    return () => {
      document.title = before;
    };
  }, []);
  useEffect(() => {
    document.title = counterTitle(waiting.length);
  }, [waiting.length]);

  const [saving, setSaving] = useState(false);
  async function changeMode(mode: OrderConfirmationMode) {
    if (!branch || !counter) return;
    setSaving(true);
    setMessage(null);
    try {
      const res = await api.put<{ settings: BranchSettingsDto }>(
        `/tenant/branches/${branch.id}/settings`,
        { orderConfirmation: mode },
      );
      data.setData({ ...counter, orderConfirmation: res.settings.orderConfirmation });
      setMessage({
        kind: 'success',
        text:
          mode === 'auto'
            ? 'New phone orders are now confirmed automatically. Orders already waiting still need a decision.'
            : 'Staff now confirm each new phone order.',
      });
    } catch (error) {
      setMessage({ kind: 'error', text: errorMessage(error) });
    } finally {
      setSaving(false);
    }
  }

  const oldest = waiting[0];
  return (
    <>
      <PageHeader title="Counter">
        {branch ? <LiveStatus status={live} /> : null}
        {branch && player.current.supported() ? (
          <button
            type="button"
            aria-pressed={soundOn}
            onClick={() => void toggleSound()}
            title="Chime when an order arrives and while one waits too long"
          >
            {soundOn ? 'Sound on' : 'Turn on sound'}
          </button>
        ) : null}
        {branch ? (
          <button type="button" onClick={() => data.reload()} disabled={data.loading}>
            Refresh
          </button>
        ) : null}
      </PageHeader>
      {picker}
      {branch && soundWanted && !soundReady ? (
        <p className="small muted">
          The browser plays sound once you click or press a key on this page.
        </p>
      ) : null}
      {branch && !player.current.supported() ? (
        <p className="small muted">This browser cannot play sound alerts.</p>
      ) : null}
      {message ? <Alert kind={message.kind}>{message.text}</Alert> : null}
      {data.loading ? <Loading /> : null}
      {data.error ? <Alert>{data.error}</Alert> : null}
      {branch && counter ? (
        <>
          <ul className="tiles" aria-label="Summary">
            <Tile
              label={oldest ? `Waiting · oldest ${formatSince(oldest.placedAt, now)}` : 'Waiting'}
              value={waiting.length}
              alert={overdue.length > 0}
            />
            <Tile label="Orders today" value={counter.today.orders} />
            <Tile
              label="Confirmed by staff"
              value={counter.today.confirmed - counter.today.confirmedAutomatically}
            />
            <Tile label="Confirmed automatically" value={counter.today.confirmedAutomatically} />
            <Tile label="Turned down" value={counter.today.rejected} />
            <Tile label="Open tables" value={counter.openTables} />
          </ul>

          <div className="counter__setting">
            {canManage ? (
              <SelectField
                label="Phone orders"
                value={counter.orderConfirmation}
                disabled={saving}
                hint="Confirmed automatically, an order goes straight to the kitchen. Applies to orders placed from now on."
                options={[
                  ['staff', 'Staff confirm each one'],
                  ['auto', 'Confirmed automatically'],
                ]}
                onChange={(e) => void changeMode(e.target.value as OrderConfirmationMode)}
              />
            ) : (
              <p className="small muted">Phone orders: {MODE_TEXT[counter.orderConfirmation]}.</p>
            )}
          </div>

          {announcement ? (
            <p className="notice" role="status">
              {announcement}{' '}
              <button type="button" className="link" onClick={() => setAnnouncement(null)}>
                Dismiss
              </button>
            </p>
          ) : null}

          <h2>Waiting for confirmation</h2>
          {overdue.length > 0 ? (
            <Alert kind="warning">
              {overdue.length === 1 ? 'One order has' : `${overdue.length} orders have`} waited more
              than {Math.round(ORDER_WAIT_ALERT_MS / 60_000)} minutes.
            </Alert>
          ) : null}
          {waiting.length === 0 ? (
            <p className="empty">
              {counter.orderConfirmation === 'auto'
                ? 'Nothing waits: phone orders are confirmed automatically. '
                : 'No orders are waiting. New phone orders appear here with a chime. '}
              <Link to={`/orders?outlet=${branch.id}`}>See all orders</Link>
            </p>
          ) : (
            <ul className="orders">
              {waiting.map((o) => (
                <OrderCard
                  key={o.id}
                  order={o}
                  now={now}
                  canDecide={canDecide}
                  canCapture={can('order.external.capture')}
                  fresh={fresh.has(o.id)}
                  overdue={overdue.includes(o)}
                  onDone={(text) => {
                    setMessage({ kind: 'success', text });
                    data.refresh();
                  }}
                  onError={(error) => {
                    setMessage({ kind: 'error', text: errorMessage(error) });
                    if (error instanceof ApiError && error.code === 'CONFLICT') data.refresh();
                  }}
                  waiter={
                    canAssign && o.table ? (
                      <WaiterControl
                        table={o.table}
                        current={board.byTable.get(o.table.id)?.waiter ?? null}
                        waiters={board.waiters}
                        canAssign
                        onDone={(text) => {
                          setMessage({ kind: 'success', text });
                          board.refresh();
                        }}
                      />
                    ) : undefined
                  }
                />
              ))}
            </ul>
          )}
        </>
      ) : null}
    </>
  );
}

function Tile({ label, value, alert = false }: { label: string; value: number; alert?: boolean }) {
  return (
    <li className={`tile${alert ? ' tile--alert' : ''}`}>
      <span className="tile__value">{value}</span>
      <span className="tile__label">{label}</span>
    </li>
  );
}
