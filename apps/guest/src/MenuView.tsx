import type { OutletMenuDto } from '@dinegrid/shared';
import type { CartLine } from './cart';
import { useMemo, useState } from 'react';
import { FoodMark } from './FoodMark';
import { ItemDialog } from './ItemDialog';
import { filterMenu, priceLabel, type MenuItem } from './menu';

/** The outlet's menu: sections, search, "veg only", and a dish's details on tap. */
export function MenuView({
  menu,
  onAdd,
}: {
  menu: OutletMenuDto;
  /** Adds a dish to the guest's order; absent until the guest joins the table. */
  onAdd?: ((line: Omit<CartLine, 'key'>) => void) | undefined;
}) {
  const [query, setQuery] = useState('');
  const [vegOnly, setVegOnly] = useState(false);
  const [openId, setOpenId] = useState<string | null>(null);
  const shown = useMemo(
    () => filterMenu(menu.categories, { query, vegOnly }),
    [menu.categories, query, vegOnly],
  );
  // Look the open dish up in the current menu, so a refresh shows its latest state.
  const open = menu.categories.flatMap((c) => c.items).find((i) => i.id === openId);

  if (menu.categories.length === 0) {
    return (
      <p className="guest__empty">
        The menu is not available yet. A member of staff will be happy to help.
      </p>
    );
  }

  return (
    <main className="menu">
      <div className="menu__tools">
        <input
          type="search"
          className="menu__search"
          placeholder="Search dishes"
          aria-label="Search the menu"
          value={query}
          onChange={(e) => setQuery(e.target.value)}
        />
        <label className="menu__veg">
          <input type="checkbox" checked={vegOnly} onChange={(e) => setVegOnly(e.target.checked)} />
          Veg only
        </label>
      </div>
      {shown.length > 1 ? (
        <nav className="menu__sections" aria-label="Menu sections">
          {shown.map((c) => (
            <a key={c.id} href={`#section-${c.id}`}>
              {c.name}
            </a>
          ))}
        </nav>
      ) : null}
      {shown.length === 0 ? (
        <div className="guest__empty">
          <p>No dishes match.</p>
          <button
            type="button"
            className="button"
            onClick={() => {
              setQuery('');
              setVegOnly(false);
            }}
          >
            Show the whole menu
          </button>
        </div>
      ) : null}
      {shown.map((c) => (
        <section
          key={c.id}
          id={`section-${c.id}`}
          className="menu__section"
          aria-labelledby={`heading-${c.id}`}
        >
          <h2 id={`heading-${c.id}`}>{c.name}</h2>
          {c.description ? <p className="menu__section-note">{c.description}</p> : null}
          <ul className="dishes">
            {c.items.map((item) => (
              <li key={item.id}>
                <Dish item={item} onOpen={() => setOpenId(item.id)} />
              </li>
            ))}
          </ul>
        </section>
      ))}
      {open ? (
        <ItemDialog item={open} menu={menu} onAdd={onAdd} onClose={() => setOpenId(null)} />
      ) : null}
    </main>
  );
}

function Dish({ item, onOpen }: { item: MenuItem; onOpen: () => void }) {
  const soldOut = item.availability === 'sold_out';
  return (
    <button
      type="button"
      className={`dish${soldOut ? ' dish--sold-out' : ''}`}
      aria-haspopup="dialog"
      onClick={onOpen}
    >
      <span className="dish__text">
        <span className="dish__name">
          <FoodMark type={item.foodType} /> {item.name}
        </span>
        <span className="dish__price">{priceLabel(item.variants)}</span>
        {soldOut ? <span className="dish__tag">Sold out</span> : null}
        {item.description ? <span className="dish__description">{item.description}</span> : null}
      </span>
      {item.imageUrl ? (
        <img
          className="dish__photo"
          src={item.imageUrl}
          alt=""
          width={88}
          height={88}
          loading="lazy"
        />
      ) : null}
    </button>
  );
}
