import {
  FULFILMENT_LABELS,
  ORDER_EVENTS,
  type KitchenItemDto,
  type KitchenItemStatus,
  type KitchenTicketDto,
  type KitchenViewDto,
} from '@dinegrid/shared';
import { useEffect, useState } from 'react';
import { Link, useSearchParams } from 'react-router';
import { FoodMark } from '../components/FoodMark';
import { useOutlet } from '../components/OutletPicker';
import { Alert, Loading, PageHeader } from '../components/ui';
import { api, ApiError, errorMessage } from '../lib/api';
import { formatDateTime, formatSince } from '../lib/format';
import { useLoad } from '../lib/hooks';
import { itemsAt, KITCHEN_STATUS_TEXT, kitchenActions, stationParam } from '../lib/kitchen';
import { LiveStatus, useBranchEvents } from '../lib/realtime';
import { useSession } from '../lib/session';

/** Ages on the screen are worked out again this often. */
const TICK_MS = 15_000;

type Message = { kind: 'error' | 'success'; text: string } | null;
type Move = (itemIds: string[], from: KitchenItemStatus, to: KitchenItemStatus) => Promise<void>;

/**
 * The kitchen display of one outlet (Task 3.3): confirmed orders whose items are not yet
 * served, oldest first, for one station or all of them, updated live. Kitchen staff start
 * items and mark them ready; front-of-house staff mark them served. An item moves one step
 * at a time, and the server refuses a step someone else already made.
 */
export function KitchenPage() {
  const { branch, picker } = useOutlet();
  const { can } = useSession();
  const rights = { kitchen: can('kitchen.update'), serve: can('order.serve') };
  const [params, setParams] = useSearchParams();
  const requested = params.get('station');
  const [message, setMessage] = useState<Message>(null);

  const data = useLoad(
    async (signal) => {
      if (!branch) return null;
      const path = `/tenant/branches/${branch.id}/kitchen`;
      try {
        const query = requested ? `?station=${encodeURIComponent(requested)}` : '';
        return (await api.get<{ kitchen: KitchenViewDto }>(`${path}${query}`, signal)).kitchen;
      } catch (error) {
        // A station from an old link (archived since, or another outlet's): show all.
        if (!requested || !(error instanceof ApiError) || ![404, 422].includes(error.status)) {
          throw error;
        }
        return (await api.get<{ kitchen: KitchenViewDto }>(path, signal)).kitchen;
      }
    },
    [branch?.id, requested],
  );
  const live = useBranchEvents(branch?.id, ORDER_EVENTS, () => data.refresh());
  const kitchen = data.data ?? null;
  const stationIds = kitchen?.stations.map((s) => s.id) ?? [];
  const station = stationParam(requested, stationIds);

  // A station that no longer exists in the address: show all stations instead.
  useEffect(() => {
    if (kitchen && requested && requested !== station) {
      setParams(
        (p) => {
          p.delete('station');
          return p;
        },
        { replace: true },
      );
    }
  }, [kitchen, requested, station, setParams]);

  const [now, setNow] = useState(() => Date.now());
  useEffect(() => {
    const id = setInterval(() => setNow(Date.now()), TICK_MS);
    return () => clearInterval(id);
  }, []);

  function choose(value: string) {
    setMessage(null);
    setParams((p) => {
      if (value === 'all') p.delete('station');
      else p.set('station', value);
      return p;
    });
  }

  const move: Move = async (itemIds, from, to) => {
    setMessage(null);
    try {
      await api.post('/tenant/kitchen/items/move', { itemIds, from, to });
      data.refresh();
    } catch (error) {
      setMessage({ kind: 'error', text: errorMessage(error) });
      // Someone else moved it meanwhile: show what is true now.
      if (error instanceof ApiError && error.code === 'CONFLICT') data.refresh();
    }
  };

  const tickets = kitchen?.tickets ?? [];
  return (
    <>
      <PageHeader title="Kitchen">
        {branch ? <LiveStatus status={live} /> : null}
        {branch ? (
          <button type="button" onClick={() => data.reload()} disabled={data.loading}>
            Refresh
          </button>
        ) : null}
      </PageHeader>
      {picker}
      {branch && kitchen ? (
        <div className="segmented" role="group" aria-label="Station">
          {[
            ['all', 'All stations'] as const,
            ...kitchen.stations.map(
              (s) => [s.id, s.status === 'archived' ? `${s.name} (archived)` : s.name] as const,
            ),
            ...(kitchen.stations.length > 0 ? [['none', 'No station'] as const] : []),
          ].map(([value, label]) => (
            <button
              key={value}
              type="button"
              aria-pressed={station === value}
              onClick={() => choose(value)}
            >
              {label}
            </button>
          ))}
        </div>
      ) : null}
      {message ? <Alert kind={message.kind}>{message.text}</Alert> : null}
      {data.loading && !kitchen ? <Loading /> : null}
      {data.error ? <Alert>{data.error}</Alert> : null}
      {branch && kitchen ? (
        <>
          {kitchen.stations.length === 0 && can('branch.settings.manage') ? (
            <p className="small muted">
              Every dish shows here. To split the work,{' '}
              <Link to={`/stations?outlet=${branch.id}`}>set up kitchen stations</Link>.
            </p>
          ) : null}
          {kitchen.truncated ? (
            <Alert kind="warning">
              Only the oldest items are shown. Serve some, or choose one station.
            </Alert>
          ) : null}
          {tickets.length === 0 ? (
            <p className="empty">
              Nothing to prepare. Confirmed orders appear here as they come in.
            </p>
          ) : (
            <ul className="tickets" aria-label="Orders in the kitchen">
              {tickets.map((t) => (
                <Ticket key={t.orderId} ticket={t} now={now} rights={rights} move={move} />
              ))}
            </ul>
          )}
        </>
      ) : null}
    </>
  );
}

function Ticket({
  ticket: t,
  now,
  rights,
  move,
}: {
  ticket: KitchenTicketDto;
  now: number;
  rights: { kitchen: boolean; serve: boolean };
  move: Move;
}) {
  const [busy, setBusy] = useState(false);
  const title = `Order #${t.number}`;
  const queued = itemsAt(t, 'queued');
  const preparing = itemsAt(t, 'preparing');
  const ready = itemsAt(t, 'ready');

  async function run(itemIds: string[], from: KitchenItemStatus, to: KitchenItemStatus) {
    setBusy(true);
    try {
      await move(itemIds, from, to);
    } finally {
      setBusy(false);
    }
  }

  return (
    <li className="card ticket" aria-label={title}>
      <div className="ticket__head">
        <h2>
          {title} ·{' '}
          {t.platform
            ? `${t.platform.name} ${t.platform.externalOrderId}`
            : `Table ${t.tableCode ?? ''}`}
        </h2>
        {t.platform || t.fulfilment !== 'dine_in' ? (
          <span className="order__badges">
            {t.platform ? (
              <span className={`badge badge--source badge--source-${t.source}`}>
                {t.platform.name}
              </span>
            ) : null}
            {t.fulfilment !== 'dine_in' ? (
              <span className="badge badge--fulfilment">{FULFILMENT_LABELS[t.fulfilment]}</span>
            ) : null}
          </span>
        ) : null}
        <span className="small muted" title={formatDateTime(t.queuedAt)}>
          {formatSince(t.queuedAt, now)}
        </span>
      </div>
      {t.guestName ? <p className="small muted">{t.guestName}</p> : null}
      {t.platform?.customerName ? (
        <p className="small muted">For {t.platform.customerName}</p>
      ) : null}
      {t.note ? <p className="order__note">Note for the staff: {t.note}</p> : null}
      <ul className="ticket__items">
        {t.items.map((item) => (
          <TicketItem
            key={item.id}
            item={item}
            rights={rights}
            busy={busy}
            onMove={(from, to) => void run([item.id], from, to)}
          />
        ))}
      </ul>
      <div className="actions">
        {rights.kitchen && queued.length > 1 ? (
          <button
            type="button"
            disabled={busy}
            onClick={() => void run(queued, 'queued', 'preparing')}
          >
            Start all
          </button>
        ) : null}
        {rights.kitchen && preparing.length > 1 ? (
          <button
            type="button"
            disabled={busy}
            onClick={() => void run(preparing, 'preparing', 'ready')}
          >
            All ready
          </button>
        ) : null}
        {rights.serve && ready.length > 1 ? (
          <button type="button" disabled={busy} onClick={() => void run(ready, 'ready', 'served')}>
            Serve all ready
          </button>
        ) : null}
      </div>
    </li>
  );
}

function TicketItem({
  item,
  rights,
  busy,
  onMove,
}: {
  item: KitchenItemDto;
  rights: { kitchen: boolean; serve: boolean };
  busy: boolean;
  onMove: (from: KitchenItemStatus, to: KitchenItemStatus) => void;
}) {
  const name = `${item.itemName}${item.variantName !== 'Regular' ? ` (${item.variantName})` : ''}`;
  return (
    <li className={`ticket__item ticket__item--${item.status}`}>
      <span>
        <FoodMark type={item.foodType} /> <strong>{item.quantity} ×</strong> {name}
        {item.addons.length > 0 ? (
          <span className="small muted"> · {item.addons.join(', ')}</span>
        ) : null}
        {item.note ? <span className="order__note">Note: {item.note}</span> : null}
      </span>
      <span className="ticket__controls">
        <span className={`badge badge--kitchen-${item.status}`}>
          {KITCHEN_STATUS_TEXT[item.status]}
        </span>
        {kitchenActions(item.status, rights).map((a) => (
          <button
            key={a.to}
            type="button"
            className={a.undo ? 'link' : 'primary'}
            disabled={busy}
            onClick={() => onMove(a.from, a.to)}
            aria-label={`${a.label}: ${item.quantity} × ${name}`}
          >
            {a.label}
          </button>
        ))}
      </span>
    </li>
  );
}
