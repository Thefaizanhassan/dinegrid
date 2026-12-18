import { useLayoutEffect, useRef, type CSSProperties } from 'react';
import { FoodMark } from '../FoodMark';
import { DishPhoto } from './DishPhoto';
import { priceLabel, type MenuItem } from '../menu';
import { ClassicDish } from './Dish';
import { cartLabel, type HeaderProps, type TemplateView } from './types';

/** Neon Chaat (D-208): street-food energy on near-black, pink and lime. */

function Headline({ text, as: Tag }: { text: string; as: 'h1' | 'p' }) {
  const words = text.trim().split(/\s+/).filter(Boolean);
  // The type shrinks until the longest word fits on one line: a name is never split mid-word.
  const longest = Math.max(4, ...words.map((w) => [...w].length));
  const ref = useRef<HTMLHeadingElement & HTMLParagraphElement>(null);
  // The CSS size assumes letters about 1em wide; a wider face (or W and M) is measured and
  // scaled down so no word overflows.
  useLayoutEffect(() => {
    const el = ref.current;
    if (!el) return;
    const fit = () => {
      el.style.removeProperty('font-size');
      const room = el.clientWidth;
      const widest = Math.max(...[...el.children].map((w) => (w as HTMLElement).offsetWidth));
      if (room > 0 && widest > room) {
        el.style.fontSize = `${(parseFloat(getComputedStyle(el).fontSize) * room) / widest}px`;
      }
    };
    fit();
    let width = el.clientWidth;
    const observer = new ResizeObserver(() => {
      if (el.clientWidth === width) return; // height changes come from fit() itself
      width = el.clientWidth;
      fit();
    });
    observer.observe(el.parentElement ?? el);
    void document.fonts?.ready.then(fit);
    return () => observer.disconnect();
  }, [text]);
  return (
    <Tag ref={ref} className="neon__headline" style={{ '--longest': longest } as CSSProperties}>
      {words.map((w, i) => (
        <span
          key={i}
          className={
            i === words.length - 1 && words.length > 1
              ? 'neon__word neon__word--accent'
              : i === 1
                ? 'neon__word neon__word--outline'
                : 'neon__word'
          }
        >
          {w}{' '}
        </span>
      ))}
    </Tag>
  );
}

function Header({ restaurant: r, branch, table, design, menu }: HeaderProps) {
  const names = menu.categories.map((c) => c.name);
  const marquee = names.length > 0 ? `✦ ${names.join(' ✦ ')} ` : '';
  const custom = design.headline.trim();
  return (
    <header className="neon__head">
      {design.showMarquee && marquee ? (
        <div className="neon__marquee" aria-hidden="true">
          <span>
            {marquee.repeat(4)}
            {marquee.repeat(4)}
          </span>
        </div>
      ) : null}
      <div className="neon__bar">
        {r.logoUrl ? (
          <img className="neon__logo" src={r.logoUrl} alt={`Logo of ${r.name}`} />
        ) : null}
        {custom ? (
          <h1 className={design.showRestaurantName ? 'neon__wordmark' : 'visually-hidden'}>
            {r.name}
          </h1>
        ) : design.showRestaurantName ? (
          <p className="neon__wordmark" aria-hidden="true">
            {r.name}
          </p>
        ) : null}
        <p className="neon__outlet">{branch.name}</p>
      </div>
      <div className="neon__hero">
        <Headline text={custom || r.name} as={custom ? 'p' : 'h1'} />
        <p className="neon__sticker" aria-label="Your table">
          <span className="neon__table">Table {table.code}</span>
          <span className="neon__floor">{table.floorName}</span>
        </p>
      </div>
    </header>
  );
}

function Card({
  item,
  tone,
  showPhoto,
  onOpen,
}: {
  item: MenuItem;
  tone: number;
  showPhoto: boolean;
  onOpen: () => void;
}) {
  const soldOut = item.availability === 'sold_out';
  return (
    <button
      type="button"
      className={`dish neon-card neon-card--${tone % 2 === 0 ? 'primary' : 'accent'}${soldOut ? ' dish--sold-out' : ''}`}
      aria-haspopup="dialog"
      onClick={onOpen}
    >
      <span className="neon-card__text">
        <span className="neon-card__name">
          <FoodMark type={item.foodType} /> {item.name}
        </span>
        {item.description ? (
          <span className="neon-card__description">{item.description}</span>
        ) : null}
        {soldOut ? <span className="dish__tag">Sold out</span> : null}
        <span className="neon-card__price">{priceLabel(item.variants)}</span>
      </span>
      {showPhoto ? (
        <DishPhoto src={item.imageUrl} className="neon-card__plate" size={160} placeholder />
      ) : null}
      <span className="neon-card__plus" aria-hidden="true">
        +
      </span>
    </button>
  );
}

export const neonChaat: TemplateView = {
  searchPlaceholder: 'Search the menu',
  Header,

  Nav: ({ sections, active }) => (
    <nav className="menu__sections neon__chips" aria-label="Menu sections">
      {sections.map((c) => (
        <a key={c.id} href={`#section-${c.id}`} aria-current={active === c.id ? 'true' : undefined}>
          {c.name}
        </a>
      ))}
    </nav>
  ),

  Section: ({ section, index, design, onOpen }) => {
    // The first section opens with its first two dishes as large cards, as in the design.
    const featured = index === 0 && section.items.length >= 3 ? section.items.slice(0, 2) : [];
    const rest = section.items.slice(featured.length);
    return (
      <>
        {featured.length > 0 ? (
          <ul className="neon__featured">
            {featured.map((item, i) => (
              <li key={item.id}>
                <Card
                  item={item}
                  tone={i}
                  showPhoto={design.showPhotos}
                  onOpen={() => onOpen(item)}
                />
              </li>
            ))}
          </ul>
        ) : null}
        <ul className="dishes">
          {rest.map((item) => (
            <li key={item.id}>
              <ClassicDish item={item} design={design} onOpen={() => onOpen(item)} />
            </li>
          ))}
        </ul>
      </>
    );
  },

  CartBar: ({ count, total, onOpen }) => (
    <button
      type="button"
      className="neon-dock"
      aria-haspopup="dialog"
      aria-label={cartLabel(count, total)}
      onClick={onOpen}
    >
      <span className="neon-dock__label">View order ({count})</span>
      {total ? <span className="neon-dock__total">{total}</span> : null}
    </button>
  ),
};
