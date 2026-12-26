import {
  createItemSchema,
  DEFAULT_TAX_RATE_BPS,
  FOOD_TYPES,
  IMAGE_TYPES,
  MEDIA_RULES,
  updateItemSchema,
  VARIANTS_PER_ITEM_MAX,
  type FoodType,
  type MenuCatalogueDto,
  type MenuItemDto,
} from '@dinegrid/shared';
import { useEffect, useRef, useState, type FormEvent } from 'react';
import { Link, useLocation, useNavigate, useParams, useSearchParams } from 'react-router';
import {
  Alert,
  Loading,
  PageHeader,
  SelectField,
  TextArea,
  TextField,
  LoadState,
} from '../components/ui';
import { api, ApiError, errorMessage } from '../lib/api';
import { formatBytes, inputToMinor, minorToInput } from '../lib/format';
import { useSubmit } from '../lib/forms';
import { useLoad } from '../lib/hooks';
import { bpsToPercent, FOOD_TYPE_LABELS, move, percentToBps, selectionRule } from '../lib/menu';
import { loadCatalogue, useMenuEditor } from './Menu';
import { useUnsavedWork } from '../lib/unsaved';
import { useNotice } from '../components/Toast';

type VariantRow = { key: number; id?: string; name: string; price: string };
type FormValues = {
  categoryId: string;
  name: string;
  description: string;
  foodType: FoodType;
  tax: string;
  variants: VariantRow[];
  addonGroupIds: string[];
};

let rowKey = 0;
const nextKey = () => ++rowKey;

function blankForm(categoryId: string): FormValues {
  return {
    categoryId,
    name: '',
    description: '',
    foodType: 'veg',
    tax: bpsToPercent(DEFAULT_TAX_RATE_BPS),
    variants: [{ key: nextKey(), name: 'Regular', price: '' }],
    addonGroupIds: [],
  };
}

function toForm(item: MenuItemDto): FormValues {
  return {
    categoryId: item.categoryId,
    name: item.name,
    description: item.description ?? '',
    foodType: item.foodType,
    tax: bpsToPercent(item.taxRateBps),
    variants: item.variants.map((v) => ({
      key: nextKey(),
      id: v.id,
      name: v.name,
      price: minorToInput(v.priceMinor),
    })),
    addonGroupIds: item.addonGroupIds,
  };
}

/**
 * Form text → the API's shape. Unreadable numbers become NaN so the shared schema reports
 * them on the right field ("Enter a price"); the server validates everything again.
 */
function toInput(values: FormValues) {
  return {
    categoryId: values.categoryId,
    name: values.name,
    description: values.description,
    foodType: values.foodType,
    taxRateBps: percentToBps(values.tax) ?? Number.NaN,
    variants: values.variants.map((v) => ({
      ...(v.id ? { id: v.id } : {}),
      name: v.name,
      priceMinor: inputToMinor(v.price) ?? Number.NaN,
    })),
    addonGroupIds: values.addonGroupIds,
  };
}

/** Add (`/menu/items/new`) or edit (`/menu/items/:itemId`) one menu item (Task 2.5). */
export function MenuItemPage() {
  const { itemId } = useParams();
  const catalogue = useLoad(loadCatalogue, [itemId]);
  const item = itemId ? catalogue.data?.items.find((i) => i.id === itemId) : undefined;
  // After "Add item" the address changes before the new catalogue arrives: keep waiting.
  if (catalogue.loading && catalogue.data && itemId && !item) return <Loading />;
  if (!catalogue.data) return <LoadState of={catalogue} />;
  if (itemId && !item) {
    return (
      <>
        <PageHeader title="Menu item" />
        <Alert>This item does not exist.</Alert>
        <p>
          <Link to="/menu">Back to the menu</Link>
        </p>
      </>
    );
  }
  return (
    <ItemEditor
      key={item ? `${item.id}:${item.version}` : 'new'}
      catalogue={catalogue.data}
      initial={item}
      onReload={catalogue.reload}
    />
  );
}

function ItemEditor({
  catalogue,
  initial,
  onReload,
}: {
  catalogue: MenuCatalogueDto;
  initial: MenuItemDto | undefined;
  onReload: () => void;
}) {
  const { canEdit } = useMenuEditor();
  const navigate = useNavigate();
  const location = useLocation();
  const [params] = useSearchParams();
  const [item, setItem] = useState(initial);
  const [values, setValues] = useState<FormValues>(() => {
    if (initial) return toForm(initial);
    const wanted = params.get('category');
    const active = catalogue.categories.filter((c) => c.status === 'active');
    return blankForm(active.find((c) => c.id === wanted)?.id ?? active[0]?.id ?? '');
  });
  const setNotice = useNotice();
  // What saving a new item said on the page before this one.
  const arrived: unknown = location.state?.message;
  useEffect(() => {
    if (typeof arrived === 'string') setNotice({ kind: 'success', text: arrived });
  }, [arrived, setNotice]);
  const start = useRef(values);
  const saved = useUnsavedWork(canEdit && values !== start.current);
  const [conflict, setConflict] = useState(false);
  const [restoring, setRestoring] = useState(false);
  const { busy, errors, message, setMessage, submit } = useSubmit();

  const archived = item?.status === 'archived';
  const editable = canEdit && !archived;
  const categories = catalogue.categories.filter(
    (c) => c.status === 'active' || c.id === values.categoryId,
  );
  // Active groups, plus any archived group still linked so it can be unticked.
  const groups = catalogue.addonGroups.filter(
    (g) => g.status === 'active' || values.addonGroupIds.includes(g.id),
  );
  const set =
    (key: 'name' | 'description' | 'tax' | 'categoryId') => (e: { target: { value: string } }) =>
      setValues({ ...values, [key]: e.target.value });
  const setVariant = (i: number, patch: Partial<VariantRow>) =>
    setValues({
      ...values,
      variants: values.variants.map((v, j) => (j === i ? { ...v, ...patch } : v)),
    });

  function toggleGroup(id: string, on: boolean) {
    setValues({
      ...values,
      addonGroupIds: on
        ? [...values.addonGroupIds, id]
        : values.addonGroupIds.filter((g) => g !== id),
    });
  }

  async function onSubmit(event: FormEvent) {
    event.preventDefault();
    setNotice(null);
    setConflict(false);
    const input = toInput(values);
    if (!item) {
      const created = await submit(createItemSchema, input, (body) =>
        api.post<{ item: MenuItemDto }>('/tenant/menu/items', body),
      );
      if (created) {
        saved();
        navigate(`/menu/items/${created.item.id}`, {
          state: { message: `${created.item.name} added. You can add a photo now.` },
        });
      }
      return;
    }
    const updated = await submit(updateItemSchema, { version: item.version, ...input }, (body) =>
      api.put<{ item: MenuItemDto }>(`/tenant/menu/items/${item.id}`, body).catch((e: unknown) => {
        if (e instanceof ApiError && e.code === 'CONFLICT') setConflict(true);
        throw e;
      }),
    );
    if (updated) {
      saved();
      navigate('/menu', { state: { message: `${updated.item.name} saved.` } });
    }
  }

  async function restore() {
    if (!item) return;
    setRestoring(true);
    setMessage(null);
    try {
      const res = await api.post<{ item: MenuItemDto }>(`/tenant/menu/items/${item.id}/restore`);
      setItem(res.item);
      setNotice({ kind: 'success', text: `${res.item.name} restored.` });
    } catch (e) {
      setMessage(errorMessage(e));
    } finally {
      setRestoring(false);
    }
  }

  /**
   * A photo change raises the item's version. Take the new version only when nobody else
   * saved in between; otherwise saving the form would overwrite their change.
   */
  function onPhotoChange(next: MenuItemDto) {
    if (!item) return;
    if (next.version === item.version + 1) setItem(next);
    else {
      setItem({ ...item, image: next.image });
      setConflict(true);
    }
  }

  return (
    <>
      <PageHeader title={item ? `Edit ${item.name}` : 'Add menu item'}>
        <Link className="button" to="/menu">
          Back to the menu
        </Link>
      </PageHeader>
      {!canEdit ? (
        <Alert kind="info">
          Only members with menu rights who work in every outlet can change the menu.
        </Alert>
      ) : null}
      {archived ? (
        <Alert kind="warning">
          This item is archived; guests do not see it.{' '}
          {canEdit ? (
            <button type="button" onClick={() => void restore()} disabled={restoring}>
              Restore it
            </button>
          ) : null}
        </Alert>
      ) : null}
      <div className="two-col">
        <form className="panel" onSubmit={onSubmit} noValidate>
          <Alert>{message}</Alert>
          {conflict ? (
            <p>
              Someone else changed this item.{' '}
              <button type="button" onClick={onReload}>
                Load the latest version
              </button>
            </p>
          ) : null}
          <fieldset disabled={!editable || busy}>
            <div className="form-grid">
              <SelectField
                label="Category"
                value={values.categoryId}
                error={errors.categoryId}
                options={[
                  ...(values.categoryId ? [] : [['', 'Choose a category'] as const]),
                  ...categories.map(
                    (c) => [c.id, c.status === 'active' ? c.name : `${c.name} (archived)`] as const,
                  ),
                ]}
                onChange={set('categoryId')}
              />
              <TextField
                label="Item name"
                value={values.name}
                error={errors.name}
                maxLength={80}
                onChange={set('name')}
              />
              <SelectField
                label="Food type"
                value={values.foodType}
                error={errors.foodType}
                options={FOOD_TYPES.map((t) => [t, FOOD_TYPE_LABELS[t]] as const)}
                onChange={(e) => setValues({ ...values, foodType: e.target.value as FoodType })}
              />
              <div className="field">
                <span className="field__label">GST</span>
                <p className="field__hint">
                  Set once for the whole restaurant in{' '}
                  <Link to="/billing-settings">Billing settings</Link>.
                </p>
              </div>
            </div>
            <TextArea
              label="Description"
              rows={2}
              maxLength={500}
              hint="Optional, shown to guests under the name"
              value={values.description}
              error={errors.description}
              onChange={set('description')}
            />

            <h2>Prices</h2>
            <p className="small muted">
              One price, or one per size or portion (e.g. Half and Full). Prices are in rupees.
            </p>
            {errors.variants ? <Alert>{errors.variants}</Alert> : null}
            <ol className="plain variant-list">
              {values.variants.map((v, i) => (
                <li key={v.key} className="variant-row">
                  <TextField
                    label={`Variant ${i + 1} name`}
                    value={v.name}
                    maxLength={40}
                    error={errors[`variants.${i}.name`]}
                    onChange={(e) => setVariant(i, { name: e.target.value })}
                  />
                  <TextField
                    label={`Variant ${i + 1} price (₹)`}
                    inputMode="decimal"
                    placeholder="0.00"
                    value={v.price}
                    error={errors[`variants.${i}.priceMinor`]}
                    onChange={(e) => setVariant(i, { price: e.target.value })}
                  />
                  {values.variants.length > 1 ? (
                    <span className="row-actions">
                      <button
                        type="button"
                        aria-label={`Move variant ${i + 1} up`}
                        disabled={i === 0}
                        onClick={() =>
                          setValues({ ...values, variants: move(values.variants, i, -1) })
                        }
                      >
                        ↑
                      </button>
                      <button
                        type="button"
                        aria-label={`Move variant ${i + 1} down`}
                        disabled={i === values.variants.length - 1}
                        onClick={() =>
                          setValues({ ...values, variants: move(values.variants, i, 1) })
                        }
                      >
                        ↓
                      </button>
                      <button
                        type="button"
                        aria-label={`Remove variant ${i + 1}`}
                        onClick={() =>
                          setValues({
                            ...values,
                            variants: values.variants.filter((_, j) => j !== i),
                          })
                        }
                      >
                        Remove
                      </button>
                    </span>
                  ) : null}
                </li>
              ))}
            </ol>
            {values.variants.length < VARIANTS_PER_ITEM_MAX ? (
              <button
                type="button"
                onClick={() =>
                  setValues({
                    ...values,
                    variants: [...values.variants, { key: nextKey(), name: '', price: '' }],
                  })
                }
              >
                Add another price
              </button>
            ) : null}

            <h2>Add-ons</h2>
            {errors.addonGroupIds ? <Alert>{errors.addonGroupIds}</Alert> : null}
            {groups.length === 0 ? (
              <p className="small muted">
                No add-on groups yet. <Link to="/menu/addon-groups">Create one</Link> (e.g. Extra
                toppings) and link it here.
              </p>
            ) : (
              <>
                <p className="small muted">Guests see the groups in the order you tick them.</p>
                {groups.map((g) => {
                  const position = values.addonGroupIds.indexOf(g.id);
                  return (
                    <label key={g.id} className="check">
                      <input
                        type="checkbox"
                        checked={position >= 0}
                        onChange={(e) => toggleGroup(g.id, e.target.checked)}
                      />
                      <span>
                        {g.name}{' '}
                        <span className="small muted">
                          {g.status === 'archived'
                            ? '(archived, not offered)'
                            : `${selectionRule(g.minSelect, g.maxSelect)} · ${g.options.length} options`}
                          {position >= 0 ? ` · shown ${position + 1}` : ''}
                        </span>
                      </span>
                    </label>
                  );
                })}
              </>
            )}

            {editable ? (
              <div className="actions">
                <button type="submit" className="primary">
                  {busy ? 'Saving…' : item ? 'Save item' : 'Add item'}
                </button>
                <Link className="button" to="/menu">
                  Cancel
                </Link>
              </div>
            ) : null}
          </fieldset>
        </form>
        <aside className="panel">
          <h2>Photo</h2>
          {item ? (
            <ItemPhoto item={item} canEdit={editable} onChange={onPhotoChange} />
          ) : (
            <p className="small muted">You can add a photo once the item is saved.</p>
          )}
        </aside>
      </div>
    </>
  );
}

function ItemPhoto({
  item,
  canEdit,
  onChange,
}: {
  item: MenuItemDto;
  canEdit: boolean;
  onChange: (item: MenuItemDto) => void;
}) {
  const rules = MEDIA_RULES.menu_item;
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);

  async function run(action: () => Promise<{ item: MenuItemDto }>) {
    setBusy(true);
    setError(null);
    try {
      onChange((await action()).item);
    } catch (e) {
      setError(errorMessage(e));
    } finally {
      setBusy(false);
    }
  }

  function upload(file: File | undefined) {
    if (!file) return;
    // Quick checks for a friendly message; the server checks the bytes themselves.
    if (!(IMAGE_TYPES as readonly string[]).includes(file.type)) {
      setError('Use a PNG, JPEG or WebP image.');
      return;
    }
    if (file.size > rules.maxBytes) {
      setError(`The photo must be at most ${formatBytes(rules.maxBytes)}.`);
      return;
    }
    void run(() => api.upload<{ item: MenuItemDto }>(`/tenant/menu/items/${item.id}/image`, file));
  }

  return (
    <div>
      {item.image ? (
        <img src={item.image.url} alt={`Photo of ${item.name}`} className="menu-photo" />
      ) : (
        <p className="muted small">No photo yet.</p>
      )}
      <p className="small muted">
        PNG, JPEG or WebP, up to {formatBytes(rules.maxBytes)}, at least {rules.minWidth}×
        {rules.minHeight} px.
      </p>
      <Alert>{error}</Alert>
      {canEdit ? (
        <div className="actions">
          <label className="button">
            {busy ? 'Working…' : item.image ? 'Replace photo' : 'Upload photo'}
            <input
              type="file"
              accept={IMAGE_TYPES.join(',')}
              className="visually-hidden"
              disabled={busy}
              aria-label="Upload photo"
              onChange={(e) => {
                upload(e.target.files?.[0]);
                e.target.value = '';
              }}
            />
          </label>
          {item.image ? (
            <button
              type="button"
              disabled={busy}
              onClick={() =>
                void run(() =>
                  api.del<{ item: MenuItemDto }>(`/tenant/menu/items/${item.id}/image`),
                )
              }
            >
              Remove photo
            </button>
          ) : null}
        </div>
      ) : null}
    </div>
  );
}
