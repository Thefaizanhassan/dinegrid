import { FULFILMENT_LABELS, ORDER_SOURCE_LABELS, type OrderDto } from '@dinegrid/shared';
import { useState } from 'react';
import { orderLineText } from '../lib/activity';
import { api, errorMessage } from '../lib/api';
import { formatDateTime, formatInr } from '../lib/format';

const STATUS_TEXT: Record<OrderDto['status'], string> = {
  placed: 'New',
  confirmed: 'Confirmed',
  rejected: 'Turned down',
  cancelled: 'Cancelled',
};

/**
 * "Show order" under an activity entry about an order: read when first opened, with the
 * reader's own permissions, and kept while the page is open.
 */
export function AuditOrder({ path }: { path: string }) {
  const [state, setState] = useState<
    | { kind: 'idle' }
    | { kind: 'loading' }
    | { kind: 'ready'; order: OrderDto }
    | { kind: 'error'; text: string }
  >({ kind: 'idle' });

  async function load() {
    if (state.kind !== 'idle' && state.kind !== 'error') return;
    setState({ kind: 'loading' });
    try {
      const { order } = await api.get<{ order: OrderDto }>(path);
      setState({ kind: 'ready', order });
    } catch (e) {
      setState({ kind: 'error', text: errorMessage(e) });
    }
  }

  return (
    <details
      className="activity__order"
      onToggle={(e) => {
        if (e.currentTarget.open) void load();
      }}
    >
      <summary>Show order</summary>
      {state.kind === 'loading' ? <p className="small">Loading the order…</p> : null}
      {state.kind === 'error' ? <p className="small field__error">{state.text}</p> : null}
      {state.kind === 'ready' ? <OrderSummary order={state.order} /> : null}
    </details>
  );
}

function OrderSummary({ order: o }: { order: OrderDto }) {
  const where = o.table
    ? `Table ${o.table.code}`
    : `${ORDER_SOURCE_LABELS[o.source]} · ${FULFILMENT_LABELS[o.fulfilment]}`;
  const by = o.takenBy
    ? `taken by ${o.takenBy.displayName}`
    : o.guest
      ? `from guest ${o.guest.displayName ?? o.guest.guestNumber}`
      : null;
  return (
    <div className="activity__order-body">
      <p className="activity__order-head">
        <strong>Order #{o.number}</strong> · {where} · {STATUS_TEXT[o.status]}
        {by ? ` · ${by}` : ''} · {formatDateTime(o.placedAt)}
      </p>
      <ul className="activity__order-lines" aria-label={`Dishes in order ${o.number}`}>
        {o.lines.map((l) => (
          <li key={l.id}>
            <span>
              {orderLineText(l)}
              {l.note ? <span className="activity__order-note"> · {l.note}</span> : null}
            </span>
            <span>{formatInr(l.totalMinor)}</span>
          </li>
        ))}
      </ul>
      {o.note ? <p className="small">Note: {o.note}</p> : null}
      <dl className="activity__order-totals">
        <div>
          <dt>Subtotal</dt>
          <dd>{formatInr(o.subtotalMinor)}</dd>
        </div>
        <div>
          <dt>Tax{o.taxInclusive ? ' (included)' : ''}</dt>
          <dd>{formatInr(o.taxMinor)}</dd>
        </div>
        <div>
          <dt>Total</dt>
          <dd>{formatInr(o.totalMinor)}</dd>
        </div>
      </dl>
    </div>
  );
}
