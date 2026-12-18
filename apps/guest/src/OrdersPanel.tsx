import { orderSourceLabel, type GuestOrderDto } from '@dinegrid/shared';
import { orderStatusText } from './cart';
import { CheckIcon, CrossIcon } from './icons';
import { formatInr } from './menu';
import { isActive, trackOrder } from './tracking';

const timeFormat = new Intl.DateTimeFormat('en-IN', { hour: 'numeric', minute: '2-digit' });

/** The order to follow: the one this phone just placed, else its latest one still on its way. */
export function followedOrder(
  orders: readonly GuestOrderDto[],
  justPlaced: string | null,
): GuestOrderDto | null {
  const placed = justPlaced ? orders.find((o) => o.id === justPlaced) : undefined;
  if (placed) return placed;
  return [...orders].reverse().find((o) => o.isYours && isActive(o)) ?? null;
}

/**
 * Order tracking (D-214): a stepper for one order, from the server's status and the
 * kitchen's progress only. A turned-down order stops the steps and says why.
 */
export function OrderTracker({ order }: { order: GuestOrderDto }) {
  const t = trackOrder(order);
  return (
    <section
      className={`tracker tracker--${t.outcome}`}
      aria-labelledby="tracker-title"
      aria-live="polite"
    >
      <p className="tracker__eyebrow">
        Order #{order.number} · {timeFormat.format(order.placedAt)}
      </p>
      <h2 id="tracker-title" className="tracker__title">
        {t.title}
      </h2>
      <p className="tracker__detail">{t.detail}</p>
      <ol className="tracker__steps">
        {t.steps.map((s) => (
          <li
            key={s.step}
            className={`tracker__step tracker__step--${s.state}`}
            aria-current={s.state === 'current' ? 'step' : undefined}
          >
            <span className="tracker__dot" aria-hidden="true">
              {s.state === 'done' ? <CheckIcon /> : s.state === 'stopped' ? <CrossIcon /> : null}
            </span>
            <span className="tracker__label">
              {s.label}
              <span className="visually-hidden">
                {s.state === 'done'
                  ? ' (done)'
                  : s.state === 'current'
                    ? ' (now)'
                    : s.state === 'stopped'
                      ? ''
                      : ' (next)'}
              </span>
            </span>
          </li>
        ))}
      </ol>
      <ul className="tracker__lines">
        {order.lines.map((l) => (
          <li key={l.id}>{lineText(l)}</li>
        ))}
      </ul>
      <p className="tracker__total">
        {formatInr(order.totalMinor)}
        <span className="seat__optional">
          {order.taxInclusive ? ' incl. GST' : ` incl. ${formatInr(order.taxMinor)} GST`}
        </span>
      </p>
    </section>
  );
}

/** Every order at this table in this visit, newest first, each with where it stands. */
export function OrdersPanel({
  orders,
  error,
  onRefresh,
}: {
  orders: readonly GuestOrderDto[];
  error: string | null;
  onRefresh: () => void;
}) {
  const rest = [...orders].reverse();
  return (
    <section className="orders" aria-labelledby="orders-title">
      <div className="orders__head">
        <h2 id="orders-title">All orders at this table</h2>
        <button type="button" className="button button--small" onClick={onRefresh}>
          Refresh
        </button>
      </div>
      <ul>
        {rest.map((o) => (
          <li key={o.id} className={`order order--${o.status}`}>
            <div className="order__head">
              <strong>Order #{o.number}</strong>
              <span>{o.isYours ? 'You' : orderSourceLabel(o.guest)}</span>
              <span className="order__status">{orderStatusText(o)}</span>
            </div>
            <ul className="order__lines">
              {o.lines.map((l) => (
                <li key={l.id}>{lineText(l)}</li>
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

export function lineText(l: GuestOrderDto['lines'][number]): string {
  return (
    `${l.quantity} × ${l.itemName}` +
    (l.variantName !== 'Regular' ? ` (${l.variantName})` : '') +
    (l.addons.length > 0 ? ` · ${l.addons.map((a) => a.name).join(', ')}` : '')
  );
}
