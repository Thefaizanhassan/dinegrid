import {
  createCategorySchema,
  updateCategorySchema,
  type MenuCatalogueDto,
  type MenuCategoryDto,
  type MenuItemDto,
} from '@dinegrid/shared';
import { useState, type FormEvent } from 'react';
import { Link, useLocation } from 'react-router';
import { FoodMark } from '../components/FoodMark';
import { Icon } from '../components/Icon';
import {
  Alert,
  FilterSelect,
  Loading,
  PageHeader,
  Section,
  StatusBadge,
  TextField,
} from '../components/ui';
import { api, errorMessage } from '../lib/api';
import { useSubmit } from '../lib/forms';
import { useLoad } from '../lib/hooks';
import { outletSummary, priceSummary } from '../lib/menu';
import { useSession } from '../lib/session';

type Filter = 'active' | 'archived' | 'all';
type Message = { kind: 'error' | 'success'; text: string } | null;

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
  const [message, setMessage] = useState<Message>(
    typeof location.state?.message === 'string'
      ? { kind: 'success', text: location.state.message as string }
      : null,
  );
  const menu = useLoad(loadCatalogue, []);
  const done = (text: string) => {
    setMessage({ kind: 'success', text });
    menu.reload();
  };
  const failed = (error: unknown) => setMessage({ kind: 'error', text: errorMessage(error) });

  const categories = menu.data?.categories ?? [];
  const items = (menu.data?.items ?? []).filter((i) => filter === 'all' || i.status === filter);
  const groupName = new Map((menu.data?.addonGroups ?? []).map((g) => [g.id, g.name]));
  const hasActiveCategory = categories.some((c) => c.status === 'active');
  const shown = categories.filter(
    (c) =>
      items.some((i) => i.categoryId === c.id) || (filter !== 'archived' && c.status === 'active'),
  );

  return (
    <>
      <PageHeader title="Menu">
        {canEdit && hasActiveCategory ? (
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
      {message ? <Alert kind={message.kind}>{message.text}</Alert> : null}
      {menu.loading ? <Loading /> : null}
      {menu.error ? <Alert>{menu.error}</Alert> : null}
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
            <p className="empty">No items to show.</p>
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
  const [editing, setEditing] = useState<{ id: string; name: string; sortOrder: string } | null>(
    null,
  );
  const [busy, setBusy] = useState(false);
  const add = useSubmit();
  const rename = useSubmit();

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
    const saved = await rename.submit(
      updateCategorySchema,
      { name: editing.name, sortOrder: Number(editing.sortOrder) },
      (body) =>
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
      {categories.length > 0 ? (
        <ul className="plain floor-list">
          {categories.map((c) => (
            <li key={c.id}>
              {editing?.id === c.id ? (
                <form className="inline-form" onSubmit={onSave} noValidate>
                  <TextField
                    label={`New name for ${c.name}`}
                    value={editing.name}
                    error={rename.errors.name}
                    onChange={(e) => setEditing({ ...editing, name: e.target.value })}
                  />
                  <TextField
                    label="Position"
                    hint="Lower numbers come first"
                    type="number"
                    min={0}
                    value={editing.sortOrder}
                    error={rename.errors.sortOrder}
                    onChange={(e) => setEditing({ ...editing, sortOrder: e.target.value })}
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
                            onClick={() =>
                              setEditing({ id: c.id, name: c.name, sortOrder: String(c.sortOrder) })
                            }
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
    if (archive && !window.confirm(`Archive ${item.name}? Guests will no longer see it.`)) return;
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
