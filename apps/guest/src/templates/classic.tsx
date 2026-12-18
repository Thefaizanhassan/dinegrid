import { ClassicDish } from './Dish';
import { cartLabel, type TemplateView } from './types';

/** Classic: DineGrid's own menu, in the restaurant's colours (the default; D-208). */
export const classic: TemplateView = {
  searchPlaceholder: 'Search dishes',

  Header: ({ restaurant: r, branch, table }) => (
    <>
      {r.bannerUrl ? <img className="guest__banner" src={r.bannerUrl} alt="" /> : null}
      <header className="guest__head">
        {r.logoUrl ? (
          <img className="guest__logo" src={r.logoUrl} alt={`Logo of ${r.name}`} />
        ) : null}
        <div>
          <h1>{r.name}</h1>
          <p className="guest__outlet">{branch.name}</p>
        </div>
        <p className="guest__table" aria-label="Your table">
          <span className="guest__table-code">Table {table.code}</span>
          <span className="guest__floor">{table.floorName}</span>
        </p>
      </header>
    </>
  ),

  Nav: ({ sections, active }) => (
    <nav className="menu__sections" aria-label="Menu sections">
      {sections.map((c) => (
        <a key={c.id} href={`#section-${c.id}`} aria-current={active === c.id ? 'true' : undefined}>
          {c.name}
        </a>
      ))}
    </nav>
  ),

  Section: ({ section, design, onOpen }) => (
    <ul className="dishes">
      {section.items.map((item) => (
        <li key={item.id}>
          <ClassicDish item={item} design={design} onOpen={() => onOpen(item)} />
        </li>
      ))}
    </ul>
  ),

  CartBar: ({ count, total, onOpen }) => (
    <button
      type="button"
      className="button button--primary cart-bar"
      aria-haspopup="dialog"
      onClick={onOpen}
    >
      {cartLabel(count, total)}
    </button>
  ),
};
