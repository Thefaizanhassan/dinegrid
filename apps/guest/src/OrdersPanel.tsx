import { orderSourceLabel, type GuestOrderDto, type GuestOrdersDto } from '@dinegrid/shared';
import { useCallback, useEffect, useState } from 'react';
import { getJson } from './api';
import { orderStatusText } from './cart';
import { formatInr } from './menu';

/** While an order waits for the staff and the phone is not live, look again this often. */
const WAITING_REFRESH_MS = 20_000;

/**
 * Every order placed at this table in this visit, newest first, with its state. `version`
 * changes when the list should be read again: this phone placed an order, or a live update
 * says an order at the table changed. `live`: updates arrive by themselves, so no polling.
 */
export function OrdersPanel({ version, live = false }: { version: number; live?: boolean }) {
  const [orders, setOrders] = useState<GuestOrderDto[] | null>(null);
  const [error, setError] = useState<string | null>(null);

  const load = useCallback(async (signal?: AbortSignal) => {
    try {
      const data = await getJson<GuestOrdersDto>('/guest/orders', signal);
      setOrders(data.orders);
      setError(null);
    } catch (e) {
      if (!signal?.aborted) setError(e instanceof Error ? e.message : 'Could not load orders.');
    }
  }, []);

  useEffect(() => {
    const controller = new AbortController();
    void load(controller.signal);
    return () => controller.abort();
  }, [load, version]);

  const waiting = orders?.some((o) => o.status === 'placed') ?? false;
  useEffect(() => {
    if (!waiting || live) return;
    const timer = setInterval(() => {
      if (document.visibilityState === 'visible') void load();
    }, WAITING_REFRESH_MS);
    return () => clearInterval(timer);
  }, [waiting, live, load]);

  if (orders === null || orders.length === 0) {
    return error ? <p role="alert">{error}</p> : null;
  }
  return (
    <section className="orders" aria-labelledby="orders-title">
      <div className="orders__head">
        <h2 id="orders-title">Orders at this table</h2>
        <button type="button" className="button" onClick={() => void load()}>
          Refresh
        </button>
      </div>
      <ul>
        {[...orders].reverse().map((o) => (
          <li key={o.id} className={`order order--${o.status}`}>
            <div className="order__head">
              <strong>Order #{o.number}</strong>
              <span>{o.isYours ? 'You' : orderSourceLabel(o.guest)}</span>
              <span className="order__status">{orderStatusText(o)}</span>
            </div>
            <ul className="order__lines">
              {o.lines.map((l) => (
                <li key={l.id}>
                  {l.quantity} × {l.itemName}
                  {l.variantName !== 'Regular' ? ` (${l.variantName})` : ''}
                  {l.addons.length > 0 ? ` · ${l.addons.map((a) => a.name).join(', ')}` : ''}
                </li>
              ))}
            </ul>
            <div className="order__total">
              {formatInr(o.totalMinor)}
              <span className="seat__optional">
                {o.taxInclusive ? ' incl. GST' : ` incl. ${formatInr(o.taxMinor)} GST`}
              </span>
            </div>
          </li>
        ))}
      </ul>
      {error ? <p role="alert">{error}</p> : null}
    </section>
  );
}
