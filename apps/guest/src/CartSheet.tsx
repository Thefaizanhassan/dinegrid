import {
  ORDER_LINE_QUANTITY_MAX,
  ORDER_NOTE_MAX_LENGTH,
  type GuestOrderDto,
  type OutletMenuDto,
} from '@dinegrid/shared';
import { useEffect, useRef, useState } from 'react';
import { GuestApiError, sendJson } from './api';
import { priceCart, setQuantity, type CartLine } from './cart';
import { FoodMark } from './FoodMark';
import { sendFromHere } from './location';
import { formatInr } from './menu';

/**
 * The guest's basket before sending: change quantities, remove lines, add a note, see the
 * total with GST, and place the order. One idempotency key is kept for one attempt, so
 * tapping again after a dropped connection does not order twice; it changes when the
 * basket does.
 */
export function CartSheet({
  menu,
  lines,
  onChange,
  onPlaced,
  onMenuStale,
  onClose,
  preview = false,
  needsLocation = false,
}: {
  menu: OutletMenuDto;
  /** The console's design preview: nothing can be placed. */
  preview?: boolean;
  /** This outlet checks that the phone is there before it takes the order. */
  needsLocation?: boolean;
  lines: CartLine[];
  onChange: (lines: CartLine[]) => void;
  onPlaced: (order: GuestOrderDto) => void;
  /** The server's prices differ: fetch the menu again. */
  onMenuStale: () => void;
  onClose: () => void;
}) {
  const ref = useRef<HTMLDialogElement>(null);
  const [note, setNote] = useState('');
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [attempt, setAttempt] = useState<{ key: string; body: string } | null>(null);

  useEffect(() => {
    const dialog = ref.current;
    if (dialog && !dialog.open) dialog.showModal();
  }, []);

  const { pricing, lines: pricedLines, problems } = priceCart(menu, lines);
  const items = new Map(menu.categories.flatMap((c) => c.items.map((i) => [i.id, i] as const)));

  async function place() {
    if (preview) return;
    if (!pricing || problems.size > 0) return;
    const body = {
      lines: lines.map(({ itemId, variantId, quantity, addonOptionIds, note: lineNote }) => ({
        itemId,
        variantId,
        quantity,
        addonOptionIds,
        note: lineNote,
      })),
      note: note.trim() === '' ? null : note.trim(),
      expectedTotalMinor: pricing.totalMinor,
    };
    const text = JSON.stringify(body);
    // The same order sent again (a retry) reuses its key; a changed order gets a new one.
    const key = attempt?.body === text ? attempt.key : crypto.randomUUID();
    setAttempt({ key, body: text });
    setBusy(true);
    setError(null);
    try {
      const { order } = await sendFromHere(needsLocation, (location) =>
        sendJson<{ order: GuestOrderDto }>(
          'POST',
          '/guest/orders',
          location ? { ...body, location } : body,
          { 'Idempotency-Key': key },
        ),
      );
      setAttempt(null);
      onPlaced(order);
      ref.current?.close();
    } catch (e) {
      if (e instanceof GuestApiError && e.status === 409 && /changed/.test(e.message)) {
        onMenuStale();
        setAttempt(null);
      }
      setError(
        e instanceof GuestApiError && e.fields.length > 0
          ? e.fields.map((f) => f.message).join('. ')
          : e instanceof Error
            ? e.message
            : 'Something went wrong. Please try again.',
      );
    } finally {
      setBusy(false);
    }
  }

  return (
    <dialog
      ref={ref}
      className="sheet"
      aria-labelledby="cart-title"
      onClose={onClose}
      onClick={(e) => {
        if (e.target === e.currentTarget) ref.current?.close();
      }}
    >
      <div className="sheet__body">
        <h2 id="cart-title">Your order</h2>
        {lines.length === 0 ? <p>Nothing here yet. Add dishes from the menu.</p> : null}
        <ul className="cart">
          {lines.map((line) => {
            const item = items.get(line.itemId);
            const priced = pricedLines.get(line.key);
            const problem = problems.get(line.key);
            const variant = item?.variants.find((v) => v.id === line.variantId);
            const addonNames = item?.addonGroups
              .flatMap((g) => g.options)
              .filter((o) => line.addonOptionIds.includes(o.id))
              .map((o) => o.name);
            return (
              <li key={line.key} className="cart__line">
                <div className="cart__what">
                  <strong>
                    {item ? <FoodMark type={item.foodType} /> : null} {item?.name ?? 'A dish'}
                  </strong>
                  {variant && item && item.variants.length > 1 ? (
                    <span className="cart__extra">{variant.name}</span>
                  ) : null}
                  {addonNames && addonNames.length > 0 ? (
                    <div className="cart__extra">{addonNames.join(', ')}</div>
                  ) : null}
                  {line.note ? <div className="cart__extra">“{line.note}”</div> : null}
                  {problem ? <div role="alert">{problem}</div> : null}
                </div>
                <div
                  className="stepper"
                  role="group"
                  aria-label={`Quantity of ${item?.name ?? 'dish'}`}
                >
                  <button
                    type="button"
                    className="button"
                    aria-label={line.quantity === 1 ? 'Remove' : 'One less'}
                    onClick={() => onChange(setQuantity(lines, line.key, line.quantity - 1))}
                  >
                    −
                  </button>
                  <output>{line.quantity}</output>
                  <button
                    type="button"
                    className="button"
                    aria-label="One more"
                    disabled={line.quantity >= ORDER_LINE_QUANTITY_MAX || problem !== undefined}
                    onClick={() => onChange(setQuantity(lines, line.key, line.quantity + 1))}
                  >
                    +
                  </button>
                </div>
                <span className="cart__price">
                  {priced ? formatInr(priced.subtotalMinor) : '—'}
                </span>
              </li>
            );
          })}
        </ul>
        {problems.size > 0 ? (
          <p role="alert">Remove the dishes that cannot be ordered to continue.</p>
        ) : null}

        {pricing ? (
          <>
            <label className="sheet__field">
              Note for the staff <span className="seat__optional">(optional)</span>
              <input
                value={note}
                onChange={(e) => setNote(e.target.value)}
                maxLength={ORDER_NOTE_MAX_LENGTH}
              />
            </label>
            <dl className="totals">
              <dt>Items</dt>
              <dd>{formatInr(pricing.subtotalMinor)}</dd>
              <dt>{pricing.taxInclusive ? 'GST included' : 'GST'}</dt>
              <dd>{formatInr(pricing.taxMinor)}</dd>
              <dt>Total</dt>
              <dd>
                <strong>{formatInr(pricing.totalMinor)}</strong>
              </dd>
            </dl>
            <p className="sheet__note">
              {preview
                ? 'This is a preview: orders cannot be placed from it.'
                : 'You pay at the end of your meal. The staff confirm each order.'}
            </p>
            <div className="sheet__order">
              <button
                type="button"
                className="button button--primary"
                disabled={preview || busy || problems.size > 0}
                onClick={() => void place()}
              >
                {busy ? 'Sending…' : `Place order · ${formatInr(pricing.totalMinor)}`}
              </button>
            </div>
          </>
        ) : null}
        {error ? <p role="alert">{error}</p> : null}
        <button type="button" className="button sheet__close" onClick={() => ref.current?.close()}>
          {lines.length === 0 ? 'Close' : 'Add more dishes'}
        </button>
      </div>
    </dialog>
  );
}
