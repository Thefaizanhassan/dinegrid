import {
  CANCEL_REASON_MAX_LENGTH,
  FULFILMENT_LABELS,
  FULFILMENT_TYPES,
  orderSourceLabel,
  ORDER_EVENTS,
  ORDER_LIST_FILTERS,
  ORDER_REJECT_REASON_MAX_LENGTH,
  ORDER_SOURCE_LABELS,
  ORDER_SOURCES,
  PLATFORM_PAYMENT_LABELS,
  PLATFORM_PAYMENT_STATUSES,
  type Fulfilment,
  type OrderDto,
  type OrderSource,
  type PlatformPaymentStatus,
} from '@dinegrid/shared';
import { useState, type ReactNode } from 'react';
import { Link } from 'react-router';
import { useOutlet } from '../components/OutletPicker';
import { useWaiterBoard, WaiterControl } from '../components/Staffing';
import { Alert, Loading, PageHeader, SelectField, TextField } from '../components/ui';
import { fulfilmentBadge, orderPlace, sourceBadge } from '../lib/channels';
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
  cancelled: 'Cancelled',
  all: 'All',
};

const STATUS_TEXT: Record<OrderDto['status'], string> = {
  placed: 'New',
  confirmed: 'Confirmed',
  rejected: 'Turned down',
  cancelled: 'Cancelled',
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
  const canAssign = can('table.assign');
  const showWaiter = canAssign || can('table.handover.own');
  const board = useWaiterBoard(branch?.id, showWaiter);
  const canCapture = can('order.external.capture');
  const [filter, setFilter] = useState<Filter>('placed');
  const [source, setSource] = useState<OrderSource | ''>('');
  const [fulfilment, setFulfilment] = useState<Fulfilment | ''>('');
  const [message, setMessage] = useState<Message>(null);
  const data = useLoad(
    async (signal) => {
      if (!branch) return null;
      const query = new URLSearchParams({ status: filter });
      if (source) query.set('source', source);
      if (fulfilment) query.set('fulfilment', fulfilment);
      const res = await api.get<{ orders: OrderDto[] }>(
        `/tenant/branches/${branch.id}/orders?${query.toString()}`,
        signal,
      );
      return { orders: res.orders, loadedAt: Date.now() };
    },
    [branch?.id, filter, source, fulfilment],
  );
  const [notice, setNotice] = useState<string | null>(null);
  const live = useBranchEvents(branch?.id, ORDER_EVENTS, (events) => {
    data.refresh();
    const placed = events.filter((e) => e.type === 'order.placed');
    const last = placed.at(-1)?.data;
    if (placed.length === 1 && last) {
      setNotice(
        `New order #${String(last.number)} ${
          last.platform ? `from ${String(last.platform)}` : `from table ${String(last.tableCode)}`
        }${last.autoConfirmed ? ', confirmed automatically' : ''}.`,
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
        {branch && canCapture ? (
          <Link className="button" to="/orders/platform/new">
            Record platform order
          </Link>
        ) : null}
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
      {branch ? (
        <div className="filters">
          <SelectField
            label="Source"
            value={source}
            onChange={(e) => setSource(e.target.value as OrderSource | '')}
            options={[
              ['', 'All sources'],
              ...ORDER_SOURCES.map((s) => [s, ORDER_SOURCE_LABELS[s]] as const),
            ]}
          />
          <SelectField
            label="Type"
            value={fulfilment}
            onChange={(e) => setFulfilment(e.target.value as Fulfilment | '')}
            options={[
              ['', 'All types'],
              ...FULFILMENT_TYPES.map((f) => [f, FULFILMENT_LABELS[f]] as const),
            ]}
          />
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
            {filter === 'placed' && !source && !fulfilment
              ? 'No new orders. Orders that guests send from their phones, and platform orders from connected integrations, appear here.'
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
                canCapture={canCapture}
                onDone={done}
                onError={failed}
                waiter={
                  showWaiter && o.table ? (
                    <WaiterControl
                      table={o.table}
                      current={board.byTable.get(o.table.id)?.waiter ?? null}
                      waiters={board.waiters}
                      canAssign={canAssign}
                      onDone={(text) => {
                        setMessage({ kind: 'success', text });
                        board.refresh();
                      }}
                      onError={failed}
                    />
                  ) : undefined
                }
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
  canCapture = false,
  onDone,
  onError,
  fresh = false,
  overdue = false,
  waiter,
}: {
  order: OrderDto;
  /** May cancel platform orders and change their payment status (D-215). */
  canCapture?: boolean;
  /** The table's waiter, with the control to change it where allowed (D-210). */
  waiter?: ReactNode;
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
  const place = orderPlace(o);
  const which = o.table ? `${title} for table ${o.table.code}` : `${title} from ${place}`;
  const source = sourceBadge(o.source, o.platform?.name);
  const fulfilment = fulfilmentBadge(o.fulfilment);

  async function decide(path: 'confirm' | 'reject') {
    setBusy(true);
    try {
      await api.post<{ order: OrderDto }>(
        `/tenant/orders/${o.id}/${path}`,
        path === 'reject' ? { reason: reason.trim() } : undefined,
      );
      onDone(
        path === 'confirm'
          ? `${which} is confirmed.`
          : `${which} is turned down.${o.platform ? '' : ' The guest sees why.'}`,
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
          {title} · {place}
        </h2>
        <span className="order__badges">
          {source ? <span className={source.className}>{source.text}</span> : null}
          {fulfilment ? <span className="badge badge--fulfilment">{fulfilment}</span> : null}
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
        {o.platform
          ? o.platform.capture === 'manual'
            ? `Recorded by ${o.takenBy?.displayName ?? 'staff'} (typed in)`
            : `Received from ${o.platform.name}`
          : orderSourceLabel(o.guest, o.takenBy?.displayName)}{' '}
        · <span title={formatDateTime(o.placedAt)}>{formatSince(o.placedAt, now)}</span>
      </p>
      {waiter ? <div className="order__waiter small">Waiter: {waiter}</div> : null}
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
      {o.note ? (
        <p className="order__note">
          {o.platform ? 'Customer instructions' : 'Note for the staff'}: {o.note}
        </p>
      ) : null}
      {o.platform ? <PlatformDetails order={o} /> : null}
      <p className="order__total">
        Total {formatInr(o.totalMinor)}
        <span className="small muted">
          {' '}
          {o.platform
            ? '(as reported by the platform)'
            : `(GST ${formatInr(o.taxMinor)}${o.taxInclusive ? ' included' : ''})`}
        </span>
      </p>
      {o.status === 'cancelled' ? (
        <p className="small muted">
          Cancelled{o.cancelledAt ? `, ${formatDateTime(o.cancelledAt)}` : ''}
          {o.cancelReason ? `: ${o.cancelReason}` : ''}
        </p>
      ) : o.status !== 'placed' ? (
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
      {o.platform && canCapture && (o.status === 'placed' || o.status === 'confirmed') ? (
        <PlatformActions order={o} onDone={onDone} onError={onError} />
      ) : null}
    </li>
  );
}

/** What a platform order carries beyond the dishes: customer, payment and charges (D-215). */
function PlatformDetails({ order: o }: { order: OrderDto }) {
  const p = o.platform;
  if (!p) return null;
  return (
    <dl className="order__platform small">
      {p.customerName || p.customerPhone ? (
        <>
          <dt>Customer</dt>
          <dd>{[p.customerName, p.customerPhone].filter(Boolean).join(' · ')}</dd>
        </>
      ) : null}
      <dt>Payment</dt>
      <dd>
        {PLATFORM_PAYMENT_LABELS[p.paymentStatus]}
        {p.paymentMethod ? ` (${p.paymentMethod})` : ''}
      </dd>
      <dt>Dishes</dt>
      <dd>{formatInr(o.subtotalMinor)}</dd>
      {o.taxMinor > 0 ? (
        <>
          <dt>Tax</dt>
          <dd>{formatInr(o.taxMinor)}</dd>
        </>
      ) : null}
      {p.packagingChargeMinor > 0 ? (
        <>
          <dt>Packaging</dt>
          <dd>{formatInr(p.packagingChargeMinor)}</dd>
        </>
      ) : null}
      {p.deliveryChargeMinor > 0 ? (
        <>
          <dt>Delivery</dt>
          <dd>{formatInr(p.deliveryChargeMinor)}</dd>
        </>
      ) : null}
      {p.discountMinor > 0 ? (
        <>
          <dt>Discount</dt>
          <dd>−{formatInr(p.discountMinor)}</dd>
        </>
      ) : null}
      {p.staffNote ? (
        <>
          <dt>Staff note</dt>
          <dd>{p.staffNote}</dd>
        </>
      ) : null}
    </dl>
  );
}

/** Cancel a platform order as the platform shows it, or record its payment (D-215). */
function PlatformActions({
  order: o,
  onDone,
  onError,
}: {
  order: OrderDto;
  onDone: (text: string) => void;
  onError: (error: unknown) => void;
}) {
  const [cancelling, setCancelling] = useState(false);
  const [reason, setReason] = useState('');
  const [busy, setBusy] = useState(false);
  const p = o.platform;
  if (!p) return null;

  async function run(action: () => Promise<unknown>, text: string) {
    setBusy(true);
    try {
      await action();
      onDone(text);
    } catch (error) {
      onError(error);
    } finally {
      setBusy(false);
    }
  }

  return cancelling ? (
    <form
      className="inline-form"
      onSubmit={(e) => {
        e.preventDefault();
        void run(
          () => api.post(`/tenant/orders/${o.id}/cancel`, { reason: reason.trim() }),
          `Order #${o.number} is cancelled. Its dishes left the kitchen screen.`,
        );
      }}
    >
      <TextField
        label="Why it was cancelled"
        value={reason}
        required
        maxLength={CANCEL_REASON_MAX_LENGTH}
        onChange={(e) => setReason(e.target.value)}
      />
      <button type="submit" className="danger" disabled={busy || reason.trim() === ''}>
        {busy ? 'Cancelling…' : 'Cancel order'}
      </button>
      <button type="button" onClick={() => setCancelling(false)} disabled={busy}>
        Keep it
      </button>
    </form>
  ) : (
    <div className="order__actions">
      <SelectField
        label="Payment"
        value={p.paymentStatus}
        disabled={busy}
        onChange={(e) => {
          const next = e.target.value as PlatformPaymentStatus;
          void run(
            () => api.patch(`/tenant/orders/${o.id}/platform-payment`, { paymentStatus: next }),
            `Payment of order #${o.number}: ${PLATFORM_PAYMENT_LABELS[next]}.`,
          );
        }}
        options={PLATFORM_PAYMENT_STATUSES.map((s) => [s, PLATFORM_PAYMENT_LABELS[s]] as const)}
      />
      <button
        type="button"
        disabled={busy}
        onClick={() => setCancelling(true)}
        aria-label={`Cancel order #${o.number}`}
      >
        Cancelled on {p.name}…
      </button>
    </div>
  );
}
