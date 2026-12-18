import type { CSSProperties } from 'react';
import { FoodMark } from '../FoodMark';
import { DishPhoto } from './DishPhoto';
import { priceLabel, type MenuItem } from '../menu';
import { cartLabel, type TemplateView } from './types';

/** Thali Royale (D-208): maroon and brass; sections sit as katoris around a thali. */

/** Katoris that fit around the platter; further sections are listed under it. */
const KATORIS = 6;

function Dish({
  item,
  count,
  showDescription,
  showPhoto,
  onOpen,
}: {
  item: MenuItem;
  count: number;
  showDescription: boolean;
  showPhoto: boolean;
  onOpen: () => void;
}) {
  const soldOut = item.availability === 'sold_out';
  return (
    <button
      type="button"
      className={`dish thali-dish${soldOut ? ' dish--sold-out' : ''}`}
      aria-haspopup="dialog"
      onClick={onOpen}
    >
      <DishPhoto src={showPhoto ? item.imageUrl : null} className="thali-dish__photo" size={64} />
      <FoodMark type={item.foodType} />
      <span className="thali-dish__text">
        <span className="thali-dish__name">{item.name}</span>
        {showDescription && item.description ? (
          <span className="dish__description">{item.description}</span>
        ) : null}
        {soldOut ? <span className="dish__tag">Sold out</span> : null}
      </span>
      <span className="thali-dish__side">
        <span className="thali-dish__price">{priceLabel(item.variants)}</span>
        {soldOut ? null : (
          <span className="thali-dish__add" aria-hidden="true">
            {count > 0 ? `${count} added` : 'Add'}
          </span>
        )}
      </span>
    </button>
  );
}

export const thaliRoyale: TemplateView = {
  searchPlaceholder: 'Search the thali',

  Header: ({ restaurant: r, branch, table, design }) => (
    <header className="thali__head">
      {r.logoUrl ? <img className="thali__logo" src={r.logoUrl} alt={`Logo of ${r.name}`} /> : null}
      <p className="thali__crest">{branch.name}</p>
      <h1 className={design.showRestaurantName ? 'thali__name' : 'visually-hidden'}>{r.name}</h1>
      <p className="thali__divider" aria-hidden="true">
        <span>◇</span>
      </p>
      <p className="thali__table" aria-label="Your table">
        <span className="thali__table-code">Table {table.code}</span>
        <span className="thali__floor">{table.floorName}</span>
      </p>
    </header>
  ),

  Nav: ({ sections, active, table, design }) => {
    const around = design.showPlatter ? sections.slice(0, KATORIS) : [];
    const listed = sections.slice(around.length);
    return (
      <nav className="thali__nav" aria-label="Menu sections">
        {around.length > 0 ? (
          <div className="thali__platter">
            <span className="thali__centre" aria-hidden="true">
              <span>Table</span>
              <strong>{table.code}</strong>
            </span>
            {around.map((c, i) => (
              <a
                key={c.id}
                href={`#section-${c.id}`}
                className="thali__katori"
                style={{ '--angle': `${(360 / around.length) * i - 90}deg` } as CSSProperties}
                aria-current={active === c.id ? 'true' : undefined}
              >
                <span>{c.name}</span>
              </a>
            ))}
          </div>
        ) : null}
        {listed.length > 0 ? (
          <div className="menu__sections thali__links">
            {listed.map((c) => (
              <a
                key={c.id}
                href={`#section-${c.id}`}
                aria-current={active === c.id ? 'true' : undefined}
              >
                {c.name}
              </a>
            ))}
          </div>
        ) : null}
      </nav>
    );
  },

  Section: ({ section, design, counts, onOpen }) => (
    <ul className="dishes thali__dishes">
      {section.items.map((item) => (
        <li key={item.id}>
          <Dish
            item={item}
            count={counts.get(item.id) ?? 0}
            showDescription={design.showDescriptions}
            showPhoto={design.showPhotos}
            onOpen={() => onOpen(item)}
          />
        </li>
      ))}
    </ul>
  ),

  CartBar: ({ count, total, onOpen }) => (
    <button
      type="button"
      className="thali-dock"
      aria-haspopup="dialog"
      aria-label={cartLabel(count, total)}
      onClick={onOpen}
    >
      <span className="thali-dock__label">
        Your thali · {count} {count === 1 ? 'dish' : 'dishes'}
      </span>
      {total ? <span className="thali-dock__total">{total}</span> : null}
    </button>
  ),
};
