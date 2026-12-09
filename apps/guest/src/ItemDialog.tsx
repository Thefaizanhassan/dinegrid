import { useEffect, useRef } from 'react';
import { FoodMark } from './FoodMark';
import { addonPrice, choiceRule, formatInr, type MenuItem } from './menu';

/** A dish's details: photo, description, every price and its add-ons. */
export function ItemDialog({ item, onClose }: { item: MenuItem; onClose: () => void }) {
  const ref = useRef<HTMLDialogElement>(null);

  useEffect(() => {
    const dialog = ref.current;
    if (dialog && !dialog.open) dialog.showModal();
  }, []);

  return (
    <dialog
      ref={ref}
      className="sheet"
      aria-labelledby="sheet-title"
      onClose={onClose}
      onClick={(e) => {
        // A tap on the dimmed backdrop (the dialog itself, outside its content) closes it.
        if (e.target === e.currentTarget) ref.current?.close();
      }}
    >
      <div className="sheet__body">
        {item.imageUrl ? (
          <img className="sheet__photo" src={item.imageUrl} alt={`Photo of ${item.name}`} />
        ) : null}
        <h2 id="sheet-title">
          <FoodMark type={item.foodType} /> {item.name}
        </h2>
        {item.availability === 'sold_out' ? (
          <p className="sheet__sold-out">Sold out right now</p>
        ) : null}
        {item.description ? <p>{item.description}</p> : null}

        <h3>{item.variants.length > 1 ? 'Prices' : 'Price'}</h3>
        <ul className="sheet__list">
          {item.variants.map((v) => (
            <li key={v.id}>
              <span>{v.name}</span>
              <span>{formatInr(v.priceMinor)}</span>
            </li>
          ))}
        </ul>

        {item.addonGroups.map((g) => (
          <section key={g.id} aria-label={g.name}>
            <h3>
              {g.name} <span className="sheet__rule">{choiceRule(g.minSelect, g.maxSelect)}</span>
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
        ))}
        <p className="sheet__note">To order, please ask a member of staff.</p>
        <button type="button" className="button sheet__close" onClick={() => ref.current?.close()}>
          Close
        </button>
      </div>
    </dialog>
  );
}
