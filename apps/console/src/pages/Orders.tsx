import {
  orderSourceLabel,
  ORDER_EVENTS,
  ORDER_LIST_FILTERS,
  ORDER_REJECT_REASON_MAX_LENGTH,
  type OrderDto,
} from '@dinegrid/shared';
import { useState } from 'react';
import { useOutlet } from '../components/OutletPicker';
import { Alert, Loading, PageHeader, TextField } from '../components/ui';
import { api, ApiError, errorMessage } from '../lib/api';
import { formatDateTime, formatInr, formatSince } from '../lib/format';
import { useLoad } from '../lib/hooks';
import { KITCHEN_STATUS_TEXT, ORDER_PROGRESS_TEXT } from '../lib/kitchen';
import { LiveStatus, useBranchEvents } from '../lib/realtime';
import { useSession } from '../lib/session';

type Filter = (typeof ORDER_LIST_FILTERS)[number];
type Message = { kind: 'error' | 'success'; text: string } | null;

const FILTER_LABELS: Record<Filter, string> = {
  placed: 'New',
  confirmed: 'Confirmed',
  rejected: 'Turned down',
  all: 'All',
};

const STATUS_TEXT: Record<OrderDto['status'], string> = {
  placed: 'New',
  confirmed: 'Confirmed',
  rejected: 'Turned down',
};

/**
 * Orders guests sent from their phones (Task 2.9). New orders wait here, oldest first,
 * until a member of staff confirms or turns them down; the guest's phone shows which.
 * The list updates by itself as orders arrive and are decided (Task 3.1).
 */
export function OrdersPage() {
  const { branch, picker } = useOutlet();
  const { can } = useSession();
  const canDecide = can('order.confirm');
  const [filter, setFilter] = useState<Filter>('placed');
  const [message, setMessage] = useState<Message>(null);
  const data = useLoad(
    async (signal) => {
      if (!branch) return null;
      const res = await api.get<{ orders: OrderDto[] }>(
        `/tenant/branches/${branch.id}/orders?status=${filter}`,
        signal,
      );
      return { orders: res.orders, loadedAt: Date.now() };
    },
    [branch?.id, filter],
  );
  const [notice, setNotice] = useState<string | null>(null);
  const live = useBranchEvents(branch?.id, ORDER_EVENTS, (events) => {
    data.refresh();
    const placed = events.filter((e) => e.type === 'order.placed');
    const last = placed.at(-1)?.data;
    if (placed.length === 1 && last) {
      setNotice(
        `New order #${String(last.number)} from table ${String(last.tableCode)}${
          last.autoConfirmed ? ', confirmed automatically' : ''
        }.`,
      );
    } else if (placed.length > 1) {
      setNotice(`${placed.length} new orders.`);
    }
  });

  function done(text: string) {
    setMessage({ kind: 'success', text });
    data.reload();
  }
  function failed(error: unknown) {
    setMessage({ kind: 'error', text: errorMessage(error) });
    // Decided by someone else meanwhile: show what is true now.
    if (error instanceof ApiError && error.code === 'CONFLICT') data.reload();
  }

  return (
    <>
      <PageHeader title="Orders">
        {branch ? <LiveStatus status={live} /> : null}
        {branch ? (
          <button type="button" onClick={() => data.reload()} disabled={data.loading}>
            Refresh
          </button>
        ) : null}
      </PageHeader>
      {picker}
      {branch ? (
        <div className="segmented" role="group" aria-label="Show orders">
          {ORDER_LIST_FILTERS.map((f) => (
            <button
              key={f}
              type="button"
              aria-pressed={filter === f}
              onClick={() => {
                setFilter(f);
                setMessage(null);
              }}
            >
              {FILTER_LABELS[f]}
            </button>
          ))}
        </div>
      ) : null}
      {message ? <Alert kind={message.kind}>{message.text}</Alert> : null}
      {notice ? (
        <p className="notice" role="status">
          {notice}{' '}
          <button type="button" className="link" onClick={() => setNotice(null)}>
            Dismiss
          </button>
        </p>
      ) : null}
      {data.loading ? <Loading /> : null}
      {data.error ? <Alert>{data.error}</Alert> : null}
      {branch && data.data ? (
        data.data.orders.length === 0 ? (
          <p className="empty">
            {filter === 'placed'
              ? 'No new orders. Orders that guests send from their phones appear here.'
              : 'No orders to show.'}
          </p>
        ) : (
          <ul className="orders">
            {data.data.orders.map((o) => (
              <OrderCard
                key={o.id}
                order={o}
                now={data.data?.loadedAt ?? Date.now()}
                canDecide={canDecide}
                onDone={done}
                onError={failed}
              />
            ))}
          </ul>
        )
      ) : null}
    </>
  );
}

/** One order with its lines and, while it waits, the buttons to confirm or turn it down. */
export function OrderCard({
  order: o,
  now,
  canDecide,
  onDone,
  onError,
  fresh = false,
  overdue = false,
}: {
  order: OrderDto;
  now: number;
  canDecide: boolean;
  onDone: (text: string) => void;
  onError: (error: unknown) => void;
  /** Just arrived: highlighted for a few seconds (counter screen). */
  fresh?: boolean;
  /** Waited longer than the alert limit (counter screen). */
  overdue?: boolean;
}) {
  const [rejecting, setRejecting] = useState(false);
  const [reason, setReason] = useState('');
  const [busy, setBusy] = useState(false);
  const title = `Order #${o.number}`;

  async function decide(path: 'confirm' | 'reject') {
    setBusy(true);
    try {
      await api.post<{ order: OrderDto }>(
        `/tenant/orders/${o.id}/${path}`,
        path === 'reject' ? { reason: reason.trim() } : undefined,
      );
      onDone(
        path === 'confirm'
          ? `${title} for table ${o.table.code} is confirmed.`
          : `${title} for table ${o.table.code} is turned down. The guest sees why.`,
      );
    } catch (error) {
      onError(error);
    } finally {
      setBusy(false);
    }
  }

  return (
    <li
      className={`card order order--${o.status}${fresh ? ' order--fresh' : ''}${overdue ? ' order--overdue' : ''}`}
      aria-label={title}
    >
      <div className="order__head">
        <h2>
          {title} · Table {o.table.code}
        </h2>
        <span className="order__badges">
          {overdue ? (
            <span className="badge badge--overdue">Waiting {formatSince(o.placedAt, now)}</span>
          ) : null}
          <span className={`badge badge--order-${o.status}`}>{STATUS_TEXT[o.status]}</span>
          {o.progress ? (
            <span className={`badge badge--progress-${o.progress}`}>
              {ORDER_PROGRESS_TEXT[o.progress]}
            </span>
          ) : null}
        </span>
      </div>
      <p className="small muted">
        {orderSourceLabel(o.guest, o.takenBy?.displayName)} ·{' '}
        <span title={formatDateTime(o.placedAt)}>{formatSince(o.placedAt, now)}</span>
      </p>
      <ul className="order__lines">
        {o.lines.map((l) => (
          <li key={l.id}>
            <span>
              <strong>{l.quantity} ×</strong> {l.itemName}
              {l.variantName !== 'Regular' ? ` (${l.variantName})` : ''}
              {l.addons.length > 0 ? (
                <span className="small muted"> · {l.addons.map((a) => a.name).join(', ')}</span>
              ) : null}
              {l.note ? <span className="order__note">Note: {l.note}</span> : null}
            </span>
            <span>
              {l.kitchenStatus ? (
                <span className={`badge badge--kitchen-${l.kitchenStatus}`}>
                  {KITCHEN_STATUS_TEXT[l.kitchenStatus]}
                </span>
              ) : null}{' '}
              {formatInr(l.totalMinor)}
            </span>
          </li>
        ))}
      </ul>
      {o.note ? <p className="order__note">Note for the staff: {o.note}</p> : null}
      <p className="order__total">
        Total {formatInr(o.totalMinor)}
        <span className="small muted">
          {' '}
          (GST {formatInr(o.taxMinor)}
          {o.taxInclusive ? ' included' : ''})
        </span>
      </p>
      {o.status !== 'placed' ? (
        <p className="small muted">
          {o.status === 'confirmed'
            ? o.confirmedAutomatically
              ? 'Confirmed automatically (the outlet does not ask staff to confirm)'
              : 'Confirmed'
            : 'Turned down'}
          {o.decidedBy ? ` by ${o.decidedBy.displayName}` : ''}
          {o.decidedAt ? `, ${formatDateTime(o.decidedAt)}` : ''}
          {o.rejectReason ? `: ${o.rejectReason}` : ''}
        </p>
      ) : canDecide ? (
        rejecting ? (
          <form
            className="inline-form"
            onSubmit={(e) => {
              e.preventDefault();
              void decide('reject');
            }}
          >
            <TextField
              label="Reason the guest will see"
              value={reason}
              required
              maxLength={ORDER_REJECT_REASON_MAX_LENGTH}
              onChange={(e) => setReason(e.target.value)}
            />
            <button type="submit" className="danger" disabled={busy || reason.trim() === ''}>
              {busy ? 'Turning down…' : 'Turn down'}
            </button>
            <button type="button" onClick={() => setRejecting(false)} disabled={busy}>
              Keep it
            </button>
          </form>
        ) : (
          <div className="order__actions">
            <button
              type="button"
              className="primary"
              disabled={busy}
              onClick={() => void decide('confirm')}
              aria-label={`Confirm order #${o.number}`}
            >
              {busy ? 'Confirming…' : 'Confirm'}
            </button>
            <button
              type="button"
              disabled={busy}
              onClick={() => setRejecting(true)}
              aria-label={`Turn down order #${o.number}`}
            >
              Turn down
            </button>
          </div>
        )
      ) : null}
    </li>
  );
}
