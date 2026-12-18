import type { GuestDesign, OutletMenuDto, PublicTableDto } from '@dinegrid/shared';
import type { CartLine } from './cart';
import { useEffect, useMemo, useState } from 'react';
import { ItemDialog } from './ItemDialog';
import { filterMenu } from './menu';
import type { TemplateView } from './templates';

/**
 * The outlet's menu: sections, search, "veg only", and a dish's details on tap. The
 * template (D-208) draws the section links and dishes; what they hold and do is the same.
 */
export function MenuView({
  menu,
  onAdd,
  view,
  design,
  table,
  counts,
  vegDefault = false,
}: {
  menu: OutletMenuDto;
  /** Adds a dish to the guest's order; absent until the guest joins the table. */
  onAdd?: ((line: Omit<CartLine, 'key'>) => void) | undefined;
  view: TemplateView;
  design: GuestDesign;
  table: PublicTableDto['table'];
  /** Dishes in the basket, by item id. */
  counts: ReadonlyMap<string, number>;
  /** The signed-in customer's own setting (D-214): open with "Veg only" on. */
  vegDefault?: boolean;
}) {
  const [query, setQuery] = useState('');
  const [vegOnly, setVegOnly] = useState(vegDefault);
  useEffect(() => setVegOnly(vegDefault), [vegDefault]);
  const [openId, setOpenId] = useState<string | null>(null);
  const shown = useMemo(
    () => filterMenu(menu.categories, { query, vegOnly }),
    [menu.categories, query, vegOnly],
  );
  const active = useActiveSection(shown.map((c) => c.id));
  // Look the open dish up in the current menu, so a refresh shows its latest state.
  const open = menu.categories.flatMap((c) => c.items).find((i) => i.id === openId);
  const { Nav, Section } = view;

  if (menu.categories.length === 0) {
    return (
      <p className="guest__empty">
        The menu is not available yet. A member of staff will be happy to help.
      </p>
    );
  }

  return (
    <main className={`menu menu--${design.layout}`}>
      <div className="menu__tools">
        <input
          type="search"
          className="menu__search"
          placeholder={view.searchPlaceholder}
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
        <Nav sections={shown} active={active} table={table} design={design} />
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
      <div className="menu__body">
        {shown.map((c, index) => (
          <section
            key={c.id}
            id={`section-${c.id}`}
            className="menu__section"
            aria-labelledby={`heading-${c.id}`}
          >
            <div className="menu__section-head">
              <h2 id={`heading-${c.id}`}>{c.name}</h2>
              <span className="menu__count">
                {c.items.length} {c.items.length === 1 ? 'dish' : 'dishes'}
              </span>
            </div>
            {c.description ? <p className="menu__section-note">{c.description}</p> : null}
            <Section
              section={c}
              index={index}
              design={design}
              counts={counts}
              onOpen={(item) => setOpenId(item.id)}
            />
          </section>
        ))}
      </div>
      {open ? (
        <ItemDialog item={open} menu={menu} onAdd={onAdd} onClose={() => setOpenId(null)} />
      ) : null}
    </main>
  );
}

/** The section nearest the top of the screen, for the "current" section link. */
function useActiveSection(ids: string[]): string | null {
  const [active, setActive] = useState<string | null>(null);
  const key = ids.join(',');
  useEffect(() => {
    if (typeof IntersectionObserver === 'undefined' || !key) return undefined;
    const visible = new Set<string>();
    const order = key.split(',');
    const observer = new IntersectionObserver(
      (entries) => {
        for (const e of entries) {
          const id = e.target.id.replace(/^section-/, '');
          if (e.isIntersecting) visible.add(id);
          else visible.delete(id);
        }
        setActive(order.find((id) => visible.has(id)) ?? null);
      },
      { rootMargin: '-20% 0px -60% 0px' },
    );
    for (const id of order) {
      const el = document.getElementById(`section-${id}`);
      if (el) observer.observe(el);
    }
    return () => observer.disconnect();
  }, [key]);
  return active;
}
