import { FoodMark } from '../FoodMark';
import { DishPhoto } from './DishPhoto';
import { priceLabel } from '../menu';
import { cartLabel, type TemplateView } from './types';

/** Ticket Counter (D-208): an order slip in mono type, hard edges and a yellow bar. */

const two = (n: number) => String(n).padStart(2, '0');

function slipTime(now: Date) {
  return `${two(now.getDate())}.${two(now.getMonth() + 1)}.${String(now.getFullYear()).slice(2)} · ${two(now.getHours())}:${two(now.getMinutes())}`;
}

export const ticketCounter: TemplateView = {
  searchPlaceholder: 'Find a dish',

  Header: ({ restaurant: r, branch, table, design }) => (
    <header className="slip">
      <div className="slip__top">
        {r.logoUrl ? (
          <img className="slip__logo" src={r.logoUrl} alt={`Logo of ${r.name}`} />
        ) : null}
        <div className="slip__who">
          <h1 className={design.showRestaurantName ? 'slip__name' : 'visually-hidden'}>{r.name}</h1>
          <p className="slip__outlet">{branch.name}</p>
        </div>
        <p className="slip__table" aria-label="Your table">
          <span className="slip__table-code">Table {table.code}</span>
          <span className="slip__floor">{table.floorName}</span>
        </p>
      </div>
      <p className="slip__meta">
        <span>Order slip</span>
        <span>{slipTime(new Date())}</span>
      </p>
    </header>
  ),

  Nav: ({ sections, active }) => (
    <nav className="menu__sections slip__tabs" aria-label="Menu sections">
      {sections.map((c, i) => (
        <a key={c.id} href={`#section-${c.id}`} aria-current={active === c.id ? 'true' : undefined}>
          <span className="slip__tab-no" aria-hidden="true">
            {two(i + 1)}
          </span>{' '}
          {c.name}
        </a>
      ))}
    </nav>
  ),

  Section: ({ section, design, counts, onOpen }) => (
    <div className="ledger">
      <p className="ledger__head" aria-hidden="true">
        <span>No</span>
        <span>Item</span>
        <span>₹</span>
        <span>Qty</span>
      </p>
      <ul className="dishes ledger__rows">
        {section.items.map((item, i) => {
          const soldOut = item.availability === 'sold_out';
          const count = counts.get(item.id) ?? 0;
          return (
            <li key={item.id}>
              <button
                type="button"
                className={`dish ledger__row${soldOut ? ' dish--sold-out' : ''}`}
                aria-haspopup="dialog"
                onClick={() => onOpen(item)}
              >
                <span className="ledger__no" aria-hidden="true">
                  {two(i + 1)}
                </span>
                <span className="ledger__item">
                  <DishPhoto
                    src={design.showPhotos ? item.imageUrl : null}
                    className="ledger__photo"
                    size={56}
                  />
                  <span className="dish__name">
                    <FoodMark type={item.foodType} /> {item.name}
                  </span>
                  {design.showDescriptions && item.description ? (
                    <span className="dish__description">{item.description}</span>
                  ) : null}
                  {soldOut ? <span className="ledger__sold-out">Sold out today</span> : null}
                </span>
                <span className="ledger__price">
                  {/* One price per line: "Half ₹150" never breaks inside. */}
                  {priceLabel(item.variants)
                    .split('\u00a0· ')
                    .map((p) => (
                      <span key={p} className="ledger__variant">
                        {p}
                      </span>
                    ))}
                </span>
                <span
                  className={`ledger__qty${count > 0 ? ' ledger__qty--on' : ''}`}
                  aria-hidden="true"
                >
                  {soldOut ? '×' : count > 0 ? count : '+'}
                </span>
              </button>
            </li>
          );
        })}
      </ul>
    </div>
  ),

  CartBar: ({ count, total, onOpen }) => (
    <button
      type="button"
      className="slip-bar"
      aria-haspopup="dialog"
      aria-label={cartLabel(count, total)}
      onClick={onOpen}
    >
      <span className="slip-bar__main">
        <span className="slip-bar__count">
          {count} {count === 1 ? 'item' : 'items'}
        </span>
        <span className="slip-bar__go">Review order →</span>
      </span>
      {total ? <span className="slip-bar__total">{total}</span> : null}
    </button>
  ),
};
