import {
  ORDER_LINE_NOTE_MAX_LENGTH,
  ORDER_LINE_QUANTITY_MAX,
  priceOrder,
  type OutletMenuDto,
} from '@dinegrid/shared';
import { useState } from 'react';
import type { CartLine } from './cart';
import { Sheet } from './Sheet';
import { FoodMark } from './FoodMark';
import { addonPrice, choiceRule, formatInr, type MenuItem } from './menu';

/**
 * A dish's details: photo, description, every price and its add-ons. When the guest has
 * joined the table (`onAdd` given) and the dish is available, they choose a size, add-ons,
 * quantity and a note, and add it to their order.
 */
export function ItemDialog({
  item,
  menu,
  onAdd,
  onClose,
}: {
  item: MenuItem;
  menu: OutletMenuDto;
  /** Absent when this phone has not joined the table. */
  onAdd: ((line: Omit<CartLine, 'key'>) => void) | undefined;
  onClose: () => void;
}) {
  const soldOut = item.availability === 'sold_out';
  const canOrder = onAdd !== undefined && !soldOut;

  const [variantId, setVariantId] = useState(item.variants[0]?.id ?? '');
  const [chosen, setChosen] = useState<string[]>([]);
  const [quantity, setQuantity] = useState(1);
  const [note, setNote] = useState('');
  const [tried, setTried] = useState(false);

  const line = { itemId: item.id, variantId, quantity, addonOptionIds: chosen };
  const priced = priceOrder(menu, [line], { taxInclusive: menu.pricesIncludeTax });

  function toggle(groupId: string, optionId: string) {
    const group = item.addonGroups.find((g) => g.id === groupId);
    if (!group) return;
    const inGroup = new Set(group.options.map((o) => o.id));
    setChosen((current) => {
      if (current.includes(optionId)) return current.filter((id) => id !== optionId);
      // One choice: picking another replaces it.
      if (group.maxSelect === 1) return [...current.filter((id) => !inGroup.has(id)), optionId];
      const picked = current.filter((id) => inGroup.has(id)).length;
      return picked >= group.maxSelect ? current : [...current, optionId];
    });
  }

  /** As many as the group allows are chosen: the others wait until one is taken off. */
  function full(group: MenuItem['addonGroups'][number], optionId: string): boolean {
    return (
      group.maxSelect > 1 &&
      !chosen.includes(optionId) &&
      group.options.filter((o) => chosen.includes(o.id)).length >= group.maxSelect
    );
  }

  function add(close: () => void) {
    setTried(true);
    if (!priced.ok || !onAdd) return;
    onAdd({ ...line, note: note.trim() === '' ? null : note.trim() });
    close();
  }

  return (
    <Sheet labelledBy="sheet-title" onClose={onClose}>
      {(close) => (
        <>
          {item.imageUrl ? (
            <img className="sheet__photo" src={item.imageUrl} alt={`Photo of ${item.name}`} />
          ) : null}
          <h2 id="sheet-title">
            <FoodMark type={item.foodType} /> {item.name}
          </h2>
          {soldOut ? <p className="sheet__sold-out">Sold out right now</p> : null}
          {item.description ? <p>{item.description}</p> : null}

          {canOrder && item.variants.length > 1 ? (
            <fieldset className="choices">
              <legend>Size</legend>
              {item.variants.map((v) => (
                <label key={v.id} className="choice">
                  <input
                    type="radio"
                    name="variant"
                    checked={variantId === v.id}
                    onChange={() => setVariantId(v.id)}
                  />
                  <span>{v.name}</span>
                  <span>{formatInr(v.priceMinor)}</span>
                </label>
              ))}
            </fieldset>
          ) : (
            <>
              <h3>{item.variants.length > 1 ? 'Prices' : 'Price'}</h3>
              <ul className="sheet__list">
                {item.variants.map((v) => (
                  <li key={v.id}>
                    <span>{v.name}</span>
                    <span>{formatInr(v.priceMinor)}</span>
                  </li>
                ))}
              </ul>
            </>
          )}

          {item.addonGroups.map((g) =>
            canOrder ? (
              <fieldset key={g.id} className="choices">
                <legend>
                  {g.name}{' '}
                  <span className="sheet__rule">{choiceRule(g.minSelect, g.maxSelect)}</span>
                </legend>
                {g.options.map((o) => (
                  <label key={o.id} className={full(g, o.id) ? 'choice choice--full' : 'choice'}>
                    <input
                      type={g.maxSelect === 1 ? 'radio' : 'checkbox'}
                      name={`group-${g.id}`}
                      checked={chosen.includes(o.id)}
                      disabled={full(g, o.id)}
                      onChange={() => toggle(g.id, o.id)}
                      onClick={(e) => {
                        // Lets an optional single choice be cleared by tapping it again.
                        if (g.maxSelect === 1 && g.minSelect === 0 && chosen.includes(o.id)) {
                          e.preventDefault();
                          toggle(g.id, o.id);
                        }
                      }}
                    />
                    <span>
                      <FoodMark type={o.foodType} /> {o.name}
                    </span>
                    <span>{addonPrice(o.priceMinor)}</span>
                  </label>
                ))}
              </fieldset>
            ) : (
              <section key={g.id} aria-label={g.name}>
                <h3>
                  {g.name}{' '}
                  <span className="sheet__rule">{choiceRule(g.minSelect, g.maxSelect)}</span>
                </h3>
                <ul className="sheet__list">
                  {g.options.map((o) => (
                    <li key={o.id}>
                      <span>
                        <FoodMark type={o.foodType} /> {o.name}
                      </span>
                      <span>{addonPrice(o.priceMinor)}</span>
                    </li>
                  ))}
                </ul>
              </section>
            ),
          )}

          {canOrder ? (
            <>
              <label className="sheet__field">
                Note for the kitchen <span className="seat__optional">(optional)</span>
                <input
                  value={note}
                  onChange={(e) => setNote(e.target.value)}
                  maxLength={ORDER_LINE_NOTE_MAX_LENGTH}
                  placeholder="e.g. less spicy"
                />
              </label>
              {/* Stays in reach at the foot of the sheet however long the add-ons run. */}
              <div className="sheet__order">
                <div className="stepper" role="group" aria-label="Quantity">
                  <button
                    type="button"
                    className="button"
                    aria-label="One less"
                    disabled={quantity <= 1}
                    onClick={() => setQuantity((q) => Math.max(1, q - 1))}
                  >
                    −
                  </button>
                  <output aria-live="polite">{quantity}</output>
                  <button
                    type="button"
                    className="button"
                    aria-label="One more"
                    disabled={quantity >= ORDER_LINE_QUANTITY_MAX}
                    onClick={() => setQuantity((q) => Math.min(ORDER_LINE_QUANTITY_MAX, q + 1))}
                  >
                    +
                  </button>
                </div>
                {tried && !priced.ok ? (
                  <p role="alert">{priced.issues.map((i) => i.message).join('. ')}</p>
                ) : null}
                <button type="button" className="button button--primary" onClick={() => add(close)}>
                  {priced.ok
                    ? `Add to order · ${formatInr(priced.pricing.subtotalMinor)}`
                    : 'Add to order'}
                </button>
              </div>
            </>
          ) : (
            <p className="sheet__note">
              {soldOut
                ? 'This dish cannot be ordered right now.'
                : 'Join the table at the top of the page to order from your phone.'}
            </p>
          )}
          <button type="button" className="button sheet__close" onClick={close}>
            Close
          </button>
        </>
      )}
    </Sheet>
  );
}
