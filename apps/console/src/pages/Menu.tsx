import {
  createCategorySchema,
  updateCategorySchema,
  type MenuCatalogueDto,
  type MenuCategoryDto,
  type MenuItemDto,
} from '@dinegrid/shared';
import {
  useEffect,
  useRef,
  useState,
  type FormEvent,
  type KeyboardEvent,
  type PointerEvent as ReactPointerEvent,
} from 'react';
import { Link, useLocation } from 'react-router';
import { FoodMark } from '../components/FoodMark';
import { Icon } from '../components/Icon';
import {
  Alert,
  FilterSearch,
  FilterSelect,
  PageHeader,
  Section,
  StatusBadge,
  TextField,
  LoadState,
} from '../components/ui';
import { api, errorMessage } from '../lib/api';
import { useSubmit } from '../lib/forms';
import { useLoad } from '../lib/hooks';
import { dropIndex, inOrder, moved, outletSummary, priceSummary } from '../lib/menu';
import { useSession } from '../lib/session';
import { useNotice } from '../components/Toast';
import { confirmAction } from '../components/Dialog';

type Filter = 'active' | 'archived' | 'all';
/**
 * Who may change the catalogue: `menu.manage` and work in every outlet (D-093). The API
 * checks the same; this only decides which buttons to show.
 */
export function useMenuEditor() {
  const { can, active } = useSession();
  return {
    canEdit: can('menu.manage') && !!active?.allBranches,
    canSetAvailability: can('menu.manage'),
  };
}

export function loadCatalogue(signal: AbortSignal) {
  return api.get<MenuCatalogueDto>('/tenant/menu?status=all', signal);
}

/** The restaurant's menu: categories and their items (Task 2.5). */
export function MenuPage() {
  const { canEdit, canSetAvailability } = useMenuEditor();
  const location = useLocation();
  const [filter, setFilter] = useState<Filter>('active');
  const [query, setQuery] = useState('');
  const setMessage = useNotice();
  // What the page before this one did ("Dish added"), said once.
  const arrived: unknown = location.state?.message;
  useEffect(() => {
    if (typeof arrived === 'string') setMessage({ kind: 'success', text: arrived });
  }, [arrived, setMessage]);
  const menu = useLoad(loadCatalogue, []);
  const done = (text: string) => {
    setMessage({ kind: 'success', text });
    menu.reload();
  };
  const failed = (error: unknown) => setMessage({ kind: 'error', text: errorMessage(error) });

  const categories = menu.data?.categories ?? [];
  const categoryName = new Map(categories.map((c) => [c.id, c.name.toLowerCase()]));
  const wanted = query.trim().toLowerCase();
  const items = (menu.data?.items ?? []).filter(
    (i) =>
      (filter === 'all' || i.status === filter) &&
      (wanted === '' ||
        i.name.toLowerCase().includes(wanted) ||
        (categoryName.get(i.categoryId) ?? '').includes(wanted)),
  );
  const groupName = new Map((menu.data?.addonGroups ?? []).map((g) => [g.id, g.name]));
  const hasActiveCategory = categories.some((c) => c.status === 'active');
  const shown = categories.filter(
    (c) =>
      items.some((i) => i.categoryId === c.id) ||
      (wanted === '' && filter !== 'archived' && c.status === 'active'),
  );

  return (
    <>
      <PageHeader title="Menu">
        {canEdit && (hasActiveCategory || !menu.data) ? (
          <Link className="button primary" to="/menu/items/new">
            Add item
          </Link>
        ) : null}
        <Link className="button" to="/menu/addon-groups">
          Add-on groups
        </Link>
        {canSetAvailability ? (
          <Link className="button" to="/menu-availability">
            Availability by outlet
          </Link>
        ) : null}
      </PageHeader>
      {canSetAvailability && !canEdit ? (
        <Alert kind="info">
          The menu is shared by all outlets, so only members who work in every outlet can change it.
          You can mark items sold out or not sold in your outlets under Availability by outlet.
        </Alert>
      ) : null}
      <LoadState of={menu} />
      {menu.data ? (
        <>
          <CategoriesSection
            categories={categories}
            itemCount={(id) =>
              menu.data?.items.filter((i) => i.categoryId === id && i.status === 'active').length ??
              0
            }
            canEdit={canEdit}
            onDone={done}
            onError={failed}
          />
          <div className="section__head section__head--bare">
            <h2>Items</h2>
            <div className="section__actions">
              <FilterSearch
                label="Find an item"
                placeholder="Item or category"
                value={query}
                onChange={setQuery}
              />
              <FilterSelect
                label="Show items"
                value={filter}
                options={[
                  ['active', 'Active'],
                  ['archived', 'Archived'],
                  ['all', 'All'],
                ]}
                onChange={(e) => setFilter(e.target.value as Filter)}
              />
            </div>
          </div>
          {canEdit && !hasActiveCategory ? (
            <p className="empty">Add a category first; every item belongs to one.</p>
          ) : null}
          {shown.map((c) => (
            <CategoryItems
              key={c.id}
              category={c}
              items={items.filter((i) => i.categoryId === c.id)}
              groupName={groupName}
              canEdit={canEdit}
              onDone={done}
              onError={failed}
            />
          ))}
          {items.length === 0 && hasActiveCategory ? (
            <p className="empty">
              {wanted === '' ? 'No items to show.' : `No item matches “${query.trim()}”.`}
            </p>
          ) : null}
        </>
      ) : null}
    </>
  );
}

function CategoriesSection({
  categories,
  itemCount,
  canEdit,
  onDone,
  onError,
}: {
  categories: MenuCategoryDto[];
  itemCount: (categoryId: string) => number;
  canEdit: boolean;
  onDone: (text: string) => void;
  onError: (error: unknown) => void;
}) {
  const [name, setName] = useState('');
  const [adding, setAdding] = useState(false);
  const [editing, setEditing] = useState<{ id: string; name: string } | null>(null);
  const [busy, setBusy] = useState(false);
  const add = useSubmit();
  const rename = useSubmit();
  /** The order being arranged, until it is saved or dropped (D-246). */
  const [order, setOrder] = useState<string[] | null>(null);
  const [drag, setDrag] = useState<{ id: string; dy: number; to: number } | null>(null);
  const start = useRef<{ y: number; from: number; middles: number[] } | null>(null);
  const list = useRef<HTMLUListElement>(null);

  const saved = categories.filter((c) => c.status === 'active');
  const active = order ? inOrder(saved, order) : saved;
  const rows = [...active, ...categories.filter((c) => c.status !== 'active')];
  const changed = active.some((c, i) => c.id !== saved[i]?.id);

  function place(from: number, to: number) {
    setOrder(moved(active, from, to).map((c) => c.id));
  }

  function onGrab(e: ReactPointerEvent<HTMLButtonElement>, from: number, id: string) {
    if (e.button !== 0) return;
    const items = [...(list.current?.children ?? [])].slice(0, active.length);
    const middles = items.map((li) => {
      const box = li.getBoundingClientRect();
      return box.top + box.height / 2;
    });
    e.currentTarget.setPointerCapture(e.pointerId);
    start.current = { y: e.clientY, from, middles };
    setDrag({ id, dy: 0, to: from });
  }

  function onDrag(e: ReactPointerEvent<HTMLButtonElement>) {
    const s = start.current;
    if (!s || !drag) return;
    const dy = e.clientY - s.y;
    setDrag({ ...drag, dy, to: dropIndex(s.middles, s.from, (s.middles[s.from] ?? 0) + dy) });
  }

  function onDrop(e: ReactPointerEvent<HTMLButtonElement>) {
    const s = start.current;
    if (s && drag && e.type === 'pointerup' && drag.to !== s.from) place(s.from, drag.to);
    start.current = null;
    setDrag(null);
  }

  function onKey(e: KeyboardEvent<HTMLButtonElement>, from: number) {
    const step = e.key === 'ArrowUp' ? -1 : e.key === 'ArrowDown' ? 1 : 0;
    if (step === 0) return;
    e.preventDefault();
    if (from + step >= 0 && from + step < active.length) place(from, from + step);
  }

  async function saveOrder() {
    setBusy(true);
    try {
      await api.put('/tenant/menu/categories/order', { categoryIds: active.map((c) => c.id) });
      onDone('Category order saved.');
    } catch (error) {
      onError(error);
    } finally {
      setOrder(null);
      setBusy(false);
    }
  }

  /** The line that shows where the dragged row will land. */
  function dropMark(index: number): string | undefined {
    const from = start.current?.from;
    if (!drag || from === undefined || drag.to !== index || drag.to === from) return undefined;
    return drag.to < from ? 'drop-before' : 'drop-after';
  }

  async function onAdd(e: FormEvent) {
    e.preventDefault();
    const saved = await add.submit(createCategorySchema, { name }, (body) =>
      api.post<{ category: MenuCategoryDto }>('/tenant/menu/categories', body),
    );
    if (saved) {
      setName('');
      setAdding(false);
      onDone(`Category ${saved.category.name} added.`);
    }
  }

  async function onSave(e: FormEvent) {
    e.preventDefault();
    if (!editing) return;
    const saved = await rename.submit(updateCategorySchema, { name: editing.name }, (body) =>
      api.patch<{ category: MenuCategoryDto }>(`/tenant/menu/categories/${editing.id}`, body),
    );
    if (saved) {
      setEditing(null);
      onDone(`Category ${saved.category.name} saved.`);
    }
  }

  async function setArchived(c: MenuCategoryDto, archive: boolean) {
    setBusy(true);
    try {
      await api.post(`/tenant/menu/categories/${c.id}/${archive ? 'archive' : 'restore'}`);
      onDone(`Category ${c.name} ${archive ? 'archived' : 'restored'}.`);
    } catch (error) {
      onError(error);
    } finally {
      setBusy(false);
    }
  }

  return (
    <Section
      title="Categories"
      actions={
        canEdit && !adding ? (
          <button type="button" className="primary small" onClick={() => setAdding(true)}>
            <Icon name="plus" /> Add category
          </button>
        ) : null
      }
    >
      {adding ? (
        <form className="inline-form create-form" onSubmit={onAdd} noValidate>
          <TextField
            label="New category name"
            placeholder="e.g. Starters, Mains, Drinks"
            value={name}
            error={add.errors.name}
            autoFocus
            onChange={(e) => setName(e.target.value)}
          />
          <button type="submit" className="primary" disabled={add.busy}>
            Save category
          </button>
          <button
            type="button"
            onClick={() => {
              setAdding(false);
              setName('');
            }}
          >
            Cancel
          </button>
          {add.message ? <Alert>{add.message}</Alert> : null}
        </form>
      ) : null}
      {categories.length === 0 && !adding ? <p className="empty">No categories yet.</p> : null}
      {canEdit && active.length > 1 ? (
        <p className="small muted">
          Drag the categories into the order guests should see, then save. With a keyboard, use the
          arrow keys on a handle.
        </p>
      ) : null}
      {changed ? (
        <div className="order-bar" role="status">
          <span>The new order is not saved yet.</span>
          <button
            type="button"
            className="primary small"
            disabled={busy}
            onClick={() => void saveOrder()}
          >
            {busy ? 'Saving…' : 'Save order'}
          </button>
          <button type="button" className="small" disabled={busy} onClick={() => setOrder(null)}>
            Undo
          </button>
        </div>
      ) : null}
      {categories.length > 0 ? (
        <ul className="plain floor-list" ref={list}>
          {rows.map((c, index) => (
            <li
              key={c.id}
              className={drag?.id === c.id ? 'dragging' : dropMark(index)}
              style={drag?.id === c.id ? { transform: `translateY(${drag.dy}px)` } : undefined}
            >
              {editing?.id === c.id ? (
                <form className="inline-form" onSubmit={onSave} noValidate>
                  <TextField
                    label={`New name for ${c.name}`}
                    value={editing.name}
                    error={rename.errors.name}
                    onChange={(e) => setEditing({ ...editing, name: e.target.value })}
                  />
                  <button type="submit" className="primary" disabled={rename.busy}>
                    Save
                  </button>
                  <button type="button" onClick={() => setEditing(null)}>
                    Cancel
                  </button>
                  {rename.message ? <Alert>{rename.message}</Alert> : null}
                </form>
              ) : (
                <>
                  {canEdit && c.status === 'active' && active.length > 1 ? (
                    <button
                      type="button"
                      className="drag-handle"
                      aria-label={`Move ${c.name}, position ${index + 1} of ${active.length}`}
                      title="Drag to move, or use the arrow keys"
                      disabled={busy}
                      onPointerDown={(e) => onGrab(e, index, c.id)}
                      onPointerMove={onDrag}
                      onPointerUp={onDrop}
                      onPointerCancel={onDrop}
                      onKeyDown={(e) => onKey(e, index)}
                    >
                      <Icon name="grip" />
                    </button>
                  ) : null}
                  <span>{c.name}</span>{' '}
                  <span className="small muted">
                    {itemCount(c.id)} {itemCount(c.id) === 1 ? 'item' : 'items'}
                  </span>{' '}
                  <StatusBadge status={c.status} />
                  {canEdit ? (
                    <span className="row-actions">
                      {c.status === 'active' ? (
                        <>
                          <button
                            type="button"
                            aria-label={`Edit category ${c.name}`}
                            disabled={busy}
                            onClick={() => setEditing({ id: c.id, name: c.name })}
                          >
                            Edit
                          </button>
                          <button
                            type="button"
                            className="quiet-danger"
                            aria-label={`Archive category ${c.name}`}
                            disabled={busy}
                            onClick={() => void setArchived(c, true)}
                          >
                            Archive
                          </button>
                        </>
                      ) : (
                        <button
                          type="button"
                          aria-label={`Restore category ${c.name}`}
                          disabled={busy}
                          onClick={() => void setArchived(c, false)}
                        >
                          Restore
                        </button>
                      )}
                    </span>
                  ) : null}
                </>
              )}
            </li>
          ))}
        </ul>
      ) : null}
    </Section>
  );
}

function CategoryItems({
  category,
  items,
  groupName,
  canEdit,
  onDone,
  onError,
}: {
  category: MenuCategoryDto;
  items: MenuItemDto[];
  groupName: Map<string, string>;
  canEdit: boolean;
  onDone: (text: string) => void;
  onError: (error: unknown) => void;
}) {
  const [busy, setBusy] = useState(false);

  async function setArchived(item: MenuItemDto, archive: boolean) {
    if (
      archive &&
      !(await confirmAction({
        title: `Archive ${item.name}?`,
        body: 'Guests will no longer see it.',
        confirmLabel: 'Archive item',
        danger: true,
      }))
    )
      return;
    setBusy(true);
    try {
      await api.post(`/tenant/menu/items/${item.id}/${archive ? 'archive' : 'restore'}`);
      onDone(`${item.name} ${archive ? 'archived' : 'restored'}.`);
    } catch (error) {
      onError(error);
    } finally {
      setBusy(false);
    }
  }

  return (
    <section className="menu-category">
      <h3>
        {category.name} {category.status === 'archived' ? <StatusBadge status="archived" /> : null}
      </h3>
      {items.length === 0 ? (
        <p className="muted small">
          No items in {category.name}.{' '}
          {canEdit && category.status === 'active' ? (
            <Link to={`/menu/items/new?category=${category.id}`}>Add one</Link>
          ) : null}
        </p>
      ) : (
        <table className="table table--fixed table--stack">
          <colgroup>
            <col />
            <col className="col-prices" />
            <col className="col-addons" />
            <col className="col-status" />
            {canEdit ? <col className="col-actions" /> : null}
          </colgroup>
          <thead>
            <tr>
              <th>Item</th>
              <th>Prices</th>
              <th>Add-ons</th>
              <th>Status</th>
              {canEdit ? <th aria-label="Actions" /> : null}
            </tr>
          </thead>
          <tbody>
            {items.map((item) => (
              <tr key={item.id}>
                <td>
                  <div className="menu-item-cell">
                    {item.image ? (
                      <img className="menu-thumb" src={item.image.url} alt="" loading="lazy" />
                    ) : null}
                    <div>
                      <FoodMark type={item.foodType} /> <strong>{item.name}</strong>
                      {item.description ? (
                        <div className="small muted">{item.description}</div>
                      ) : null}
                    </div>
                  </div>
                </td>
                <td>{priceSummary(item.variants)}</td>
                <td className="small">
                  {item.addonGroupIds.map((id) => groupName.get(id) ?? '—').join(', ') || '—'}
                </td>
                <td>
                  <StatusBadge status={item.status} />
                  {item.outlets.length > 0 ? (
                    <div className="small muted">{outletSummary(item.outlets)}</div>
                  ) : null}
                </td>
                {canEdit ? (
                  <td className="row-actions">
                    {item.status === 'active' ? (
                      <>
                        <Link
                          className="button"
                          to={`/menu/items/${item.id}`}
                          aria-label={`Edit ${item.name}`}
                        >
                          Edit
                        </Link>
                        <button
                          type="button"
                          className="quiet-danger"
                          aria-label={`Archive ${item.name}`}
                          disabled={busy}
                          onClick={() => void setArchived(item, true)}
                        >
                          Archive
                        </button>
                      </>
                    ) : (
                      <button
                        type="button"
                        aria-label={`Restore ${item.name}`}
                        disabled={busy}
                        onClick={() => void setArchived(item, false)}
                      >
                        Restore
                      </button>
                    )}
                  </td>
                ) : null}
              </tr>
            ))}
          </tbody>
        </table>
      )}
    </section>
  );
}
