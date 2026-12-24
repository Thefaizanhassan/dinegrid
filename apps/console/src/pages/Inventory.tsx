import {
  INGREDIENT_CATEGORY_MAX_LENGTH,
  INGREDIENT_NAME_MAX_LENGTH,
  FOOD_COST_HIGH_BPS,
  INVENTORY_UNITS,
  RECIPE_LINES_MAX,
  RECIPE_QUANTITY_MAX,
  STOCK_MOVEMENT_LABELS,
  UNIT_LABELS,
  costInput,
  costLabel,
  foodCostBps,
  formatFoodCost,
  formatQuantity,
  parseCostPer1000,
  parseQuantity,
  quantityInput,
  recipeCostMinor,
  type BranchDto,
  type BranchStockDto,
  type IngredientDto,
  type IngredientsDto,
  type InventoryUnit,
  type RecipeDto,
  type RecipesDto,
  type RecipeTargetDto,
  type StockLineDto,
  type StockMovementsDto,
} from '@dinegrid/shared';
import { useState } from 'react';
import { Link } from 'react-router';
import { Icon } from '../components/Icon';
import { useOutlet } from '../components/OutletPicker';
import {
  Alert,
  FilterSelect,
  Loading,
  PageHeader,
  SelectField,
  StatusBadge,
  TextField,
} from '../components/ui';
import { api, errorMessage } from '../lib/api';
import { formatDateTime, formatInr } from '../lib/format';
import { fieldErrors } from '../lib/forms';
import { useLoad } from '../lib/hooks';
import { costText as costOf } from '../lib/purchasing';
import { useSession } from '../lib/session';
import { FoodCostReport } from './inventory/FoodCostReport';
import { PurchaseOrders, Suppliers } from './inventory/Purchasing';
import { FoodCost, gated, PlanGate, type Message } from './inventory/shared';
import { ChangeForm, CountForm } from './inventory/StockForms';

type Tab = 'stock' | 'orders' | 'food-cost' | 'ingredients' | 'recipes' | 'suppliers';
const TAB_LABELS: Record<Tab, string> = {
  stock: 'Stock at an outlet',
  orders: 'Purchase orders',
  'food-cost': 'Food cost',
  ingredients: 'Ingredients',
  recipes: 'Recipes',
  suppliers: 'Suppliers',
};

const TABS = Object.keys(TAB_LABELS) as Tab[];

/**
 * Inventory (Phase 5, D-222, D-223, D-232 to D-235): per outlet its stock as a ledger of
 * movements, purchase orders and food cost; for the whole restaurant its ingredients,
 * recipes and suppliers, which only people who work at every outlet change.
 */
export function InventoryPage() {
  const { can, active } = useSession();
  const [tab, setTab] = useState<Tab>('stock');
  const { branch, picker } = useOutlet();
  const manage = can('inventory.manage');
  // Ingredients, recipes and suppliers belong to the whole restaurant.
  const shared = manage && !!active?.allBranches;
  return (
    <>
      <PageHeader title="Inventory" />
      <div className="segmented" role="group" aria-label="Show">
        {TABS.map((t) => (
          <button key={t} type="button" aria-pressed={tab === t} onClick={() => setTab(t)}>
            {TAB_LABELS[t]}
          </button>
        ))}
      </div>
      {tab === 'stock' || tab === 'orders' || tab === 'food-cost' ? picker : null}
      {tab === 'ingredients' ? (
        <Ingredients editable={shared} />
      ) : tab === 'recipes' ? (
        <Recipes editable={shared} />
      ) : tab === 'suppliers' ? (
        <Suppliers editable={shared} />
      ) : !branch ? null : tab === 'orders' ? (
        <PurchaseOrders key={branch.id} branch={branch} manage={manage} />
      ) : tab === 'food-cost' ? (
        <FoodCostReport key={branch.id} branch={branch} />
      ) : (
        <OutletStock key={branch.id} branch={branch} manage={manage} />
      )}
    </>
  );
}

// ---------------------------------------------------------------- stock

function OutletStock({ branch, manage }: { branch: BranchDto; manage: boolean }) {
  const data = useLoad(
    (signal) =>
      gated(
        api
          .get<{ stock: BranchStockDto }>(`/tenant/branches/${branch.id}/stock`, signal)
          .then((r) => r.stock),
      ),
    [],
  );
  const [message, setMessage] = useState<Message>(null);
  const [history, setHistory] = useState<string | null>(null);
  const [counting, setCounting] = useState(false);
  const [show, setShow] = useState<'all' | 'low'>('all');

  if (data.loading && data.data === undefined) return <Loading />;
  if (data.error) return <Alert>{data.error}</Alert>;
  if (!data.data) return <PlanGate />;
  const { lines, totalValueMinor, lowCount } = data.data;
  const shown = show === 'low' ? lines.filter((l) => l.flag !== null) : lines;

  function done(text: string) {
    setMessage({ kind: 'success', text });
    data.refresh();
  }

  return (
    <>
      {message ? <Alert kind={message.kind}>{message.text}</Alert> : null}
      <section className="panel" aria-labelledby="stock-title">
        <div className="section__head">
          <h2 id="stock-title">Stock at {branch.name}</h2>
          <p className="small muted">
            Value {formatInr(totalValueMinor)} · {lowCount} low
          </p>
          {lines.length > 0 && !counting ? (
            <div className="section__actions">
              <FilterSelect
                label="Show"
                value={show}
                options={[
                  ['all', 'All'],
                  ['low', 'Low only'],
                ]}
                onChange={(e) => setShow(e.target.value as 'all' | 'low')}
              />
              {manage ? (
                <button type="button" className="primary small" onClick={() => setCounting(true)}>
                  Count stock
                </button>
              ) : null}
            </div>
          ) : null}
        </div>
        {lines.length === 0 ? (
          <p className="empty">
            No ingredients yet. Add them under Ingredients, then set each one’s opening stock here.
          </p>
        ) : counting ? (
          <CountForm
            branch={branch}
            lines={lines}
            onCancel={() => setCounting(false)}
            onDone={(text) => {
              setCounting(false);
              done(text);
            }}
          />
        ) : shown.length === 0 ? (
          <p className="empty">Nothing is low.</p>
        ) : (
          <table className="table table--stack">
            <thead>
              <tr>
                <th>Ingredient</th>
                <th className="num">In stock</th>
                <th className="num">Reorder at</th>
                <th className="num">Value</th>
                <th aria-label="Actions" />
              </tr>
            </thead>
            <tbody>
              {shown.map((line) => (
                <StockRow
                  key={line.ingredient.id}
                  branch={branch}
                  line={line}
                  manage={manage}
                  onDone={done}
                  onHistory={() =>
                    setHistory(history === line.ingredient.id ? null : line.ingredient.id)
                  }
                  showHistory={history === line.ingredient.id}
                />
              ))}
            </tbody>
          </table>
        )}
      </section>
    </>
  );
}

function StockRow({
  branch,
  line,
  manage,
  onDone,
  onHistory,
  showHistory,
}: {
  branch: BranchDto;
  line: StockLineDto;
  manage: boolean;
  onDone: (text: string) => void;
  onHistory: () => void;
  showHistory: boolean;
}) {
  const { ingredient } = line;
  const [editing, setEditing] = useState<'opening' | 'reorder' | 'change' | null>(null);
  const close = () => setEditing(null);
  const saved = (text: string) => {
    close();
    onDone(text);
  };
  return (
    <>
      <tr>
        <td>
          <strong>{ingredient.name}</strong>
          {ingredient.category ? (
            <span className="small muted"> · {ingredient.category}</span>
          ) : null}
          {line.flag ? (
            <>
              {' '}
              <StatusBadge status={line.flag} />
            </>
          ) : null}
        </td>
        <td className="num">
          {line.started ? formatQuantity(line.quantity, ingredient.unit) : 'Not set'}
        </td>
        <td className="num">
          {line.reorderLevel === null ? '—' : formatQuantity(line.reorderLevel, ingredient.unit)}
        </td>
        <td className="num">{line.started ? formatInr(line.valueMinor) : '—'}</td>
        <td className="row-actions">
          {manage && !line.started ? (
            <button type="button" className="small" onClick={() => setEditing('opening')}>
              Set opening stock
            </button>
          ) : null}
          {manage ? (
            <button type="button" className="small" onClick={() => setEditing('reorder')}>
              Reorder level
            </button>
          ) : null}
          {manage && line.started ? (
            <button type="button" className="small" onClick={() => setEditing('change')}>
              Waste or adjust
            </button>
          ) : null}
          {line.started ? (
            <button type="button" className="small" aria-expanded={showHistory} onClick={onHistory}>
              History
            </button>
          ) : null}
        </td>
      </tr>
      {editing ? (
        <tr>
          <td colSpan={5}>
            {editing === 'change' ? (
              <ChangeForm branch={branch} line={line} onCancel={close} onDone={saved} />
            ) : (
              <QuantityForm
                branch={branch}
                line={line}
                kind={editing}
                onCancel={close}
                onDone={saved}
              />
            )}
          </td>
        </tr>
      ) : null}
      {showHistory ? (
        <tr>
          <td colSpan={5}>
            <Movements branch={branch} line={line} />
          </td>
        </tr>
      ) : null}
    </>
  );
}

function QuantityForm({
  branch,
  line,
  kind,
  onCancel,
  onDone,
}: {
  branch: BranchDto;
  line: StockLineDto;
  kind: 'opening' | 'reorder';
  onCancel: () => void;
  onDone: (text: string) => void;
}) {
  const { unit, name } = line.ingredient;
  const big = UNIT_LABELS[unit].large;
  const [quantity, setQuantity] = useState('');
  const [reorder, setReorder] = useState(
    line.reorderLevel === null ? '' : quantityInput(line.reorderLevel, unit),
  );
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);

  async function save() {
    setError(null);
    const level = reorder.trim() === '' ? null : parseQuantity(reorder, unit);
    if (level !== null && level < 0) return setError('A reorder level cannot be below zero.');
    if (reorder.trim() !== '' && level === null)
      return setError(`Type the reorder level in ${big}.`);
    const base = `/tenant/branches/${branch.id}/stock/${line.ingredient.id}`;
    setBusy(true);
    try {
      if (kind === 'opening') {
        const qty = parseQuantity(quantity, unit);
        if (qty === null || qty < 0) {
          setError(`Type the quantity in ${big}, zero or more.`);
          return;
        }
        await api.post(`${base}/opening`, { quantity: qty, reorderLevel: level });
        onDone(`Opening stock of ${name} is ${formatQuantity(qty, unit)}.`);
      } else {
        await api.put(`${base}/reorder-level`, { reorderLevel: level });
        onDone(
          level === null
            ? `${name} has no reorder level.`
            : `${name} shows as low at ${formatQuantity(level, unit)} or less.`,
        );
      }
    } catch (e) {
      const fields = fieldErrors(e);
      setError(Object.values(fields)[0] ?? errorMessage(e));
    } finally {
      setBusy(false);
    }
  }

  return (
    <form
      className="inline-form"
      onSubmit={(e) => {
        e.preventDefault();
        void save();
      }}
    >
      {kind === 'opening' ? (
        <TextField
          label={`Opening stock of ${name} (${big})`}
          inputMode="decimal"
          value={quantity}
          required
          autoFocus
          hint="What is on the shelf now. It can be set once; later changes are counts."
          onChange={(e) => setQuantity(e.target.value)}
        />
      ) : null}
      <TextField
        label={`Reorder level (${big})`}
        inputMode="decimal"
        value={reorder}
        autoFocus={kind === 'reorder'}
        hint="Shown as low at or below this. Leave empty for none."
        onChange={(e) => setReorder(e.target.value)}
      />
      <button type="submit" className="primary" disabled={busy}>
        {busy ? 'Saving…' : 'Save'}
      </button>
      <button type="button" onClick={onCancel}>
        Cancel
      </button>
      {error ? <Alert>{error}</Alert> : null}
    </form>
  );
}

function Movements({ branch, line }: { branch: BranchDto; line: StockLineDto }) {
  const { unit } = line.ingredient;
  const base = `/tenant/branches/${branch.id}/stock/${line.ingredient.id}/movements`;
  const first = useLoad((signal) => api.get<StockMovementsDto>(base, signal), []);
  const [more, setMore] = useState<StockMovementsDto['movements']>([]);
  const [cursor, setCursor] = useState<string | null | undefined>(undefined);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);

  if (first.loading && !first.data) return <Loading />;
  if (first.error || !first.data)
    return <Alert>{first.error ?? 'Could not load the history.'}</Alert>;
  const next = cursor === undefined ? first.data.nextCursor : cursor;
  const movements = [...first.data.movements, ...more];

  async function loadMore() {
    if (!next) return;
    setBusy(true);
    setError(null);
    try {
      const page = await api.get<StockMovementsDto>(`${base}?cursor=${encodeURIComponent(next)}`);
      setMore((m) => [...m, ...page.movements]);
      setCursor(page.nextCursor);
    } catch (e) {
      setError(errorMessage(e));
    } finally {
      setBusy(false);
    }
  }

  return (
    <div aria-label={`History of ${line.ingredient.name}`}>
      <table className="table table--stack">
        <thead>
          <tr>
            <th>When</th>
            <th>What</th>
            <th className="num">Change</th>
            <th className="num">Balance</th>
            <th>By</th>
          </tr>
        </thead>
        <tbody>
          {movements.map((m) => (
            <tr key={m.id}>
              <td>{formatDateTime(m.createdAt)}</td>
              <td>
                {STOCK_MOVEMENT_LABELS[m.kind]}
                {m.reason ? <span className="small muted"> · {m.reason}</span> : null}
              </td>
              <td className="num">
                {m.quantity > 0 ? '+' : ''}
                {formatQuantity(m.quantity, unit)}
              </td>
              <td className="num">{formatQuantity(m.balanceAfter, unit)}</td>
              <td>{m.by ?? '—'}</td>
            </tr>
          ))}
        </tbody>
      </table>
      {next ? (
        <button type="button" className="small" disabled={busy} onClick={() => void loadMore()}>
          {busy ? 'Loading…' : 'Load more'}
        </button>
      ) : null}
      {error ? <Alert>{error}</Alert> : null}
    </div>
  );
}

// ---------------------------------------------------------------- ingredients

const UNIT_OPTIONS = INVENTORY_UNITS.map((u) => [u, UNIT_LABELS[u].name] as const);
const STATUS_OPTIONS = [
  ['active', 'In use'],
  ['archived', 'Archived'],
] as const;

function Ingredients({ editable }: { editable: boolean }) {
  const [status, setStatus] = useState<'active' | 'archived'>('active');
  const data = useLoad(
    (signal) => gated(api.get<IngredientsDto>(`/tenant/ingredients?status=${status}`, signal)),
    [status],
  );
  const [message, setMessage] = useState<Message>(null);
  const [adding, setAdding] = useState(false);

  function done(text: string) {
    setMessage({ kind: 'success', text });
    data.refresh();
  }
  function failed(e: unknown) {
    setMessage({ kind: 'error', text: errorMessage(e) });
    data.refresh();
  }

  if (data.loading && data.data === undefined) return <Loading />;
  if (data.error) return <Alert>{data.error}</Alert>;
  if (!data.data) return <PlanGate />;
  const { ingredients } = data.data;

  return (
    <>
      {message ? <Alert kind={message.kind}>{message.text}</Alert> : null}
      <section className="panel" aria-labelledby="ingredients-title">
        <div className="section__head">
          <h2 id="ingredients-title">Ingredients</h2>
          <div className="section__actions">
            <SelectField
              label="Show"
              value={status}
              options={STATUS_OPTIONS}
              onChange={(e) => setStatus(e.target.value as 'active' | 'archived')}
            />
            {editable && status === 'active' && !adding ? (
              <button type="button" className="primary small" onClick={() => setAdding(true)}>
                <Icon name="plus" /> Add ingredient
              </button>
            ) : null}
          </div>
        </div>
        {!editable ? (
          <p className="small muted">
            Ingredients are shared by every outlet, so only people who work at every outlet with
            inventory rights can change them.
          </p>
        ) : null}
        {adding ? (
          <IngredientForm
            onCancel={() => setAdding(false)}
            onDone={(text) => {
              setAdding(false);
              done(text);
            }}
          />
        ) : null}
        {ingredients.length === 0 ? (
          <p className="empty">
            {status === 'active' ? 'No ingredients yet.' : 'No archived ingredients.'}
          </p>
        ) : (
          <table className="table table--stack">
            <thead>
              <tr>
                <th>Name</th>
                <th>Category</th>
                <th>Unit</th>
                <th className="num">Cost</th>
                <th aria-label="Actions" />
              </tr>
            </thead>
            <tbody>
              {ingredients.map((i) => (
                <IngredientRow
                  key={i.id}
                  ingredient={i}
                  editable={editable}
                  onDone={done}
                  onError={failed}
                />
              ))}
            </tbody>
          </table>
        )}
      </section>
    </>
  );
}

/** Cost per kg, litre or piece, as people price ingredients. */
function costText(i: Pick<IngredientDto, 'costPer1000Minor' | 'unit'>): string {
  if (i.costPer1000Minor === 0) return '—';
  return costOf(i.costPer1000Minor, i.unit);
}

function IngredientRow({
  ingredient: i,
  editable,
  onDone,
  onError,
}: {
  ingredient: IngredientDto;
  editable: boolean;
  onDone: (text: string) => void;
  onError: (e: unknown) => void;
}) {
  const [editing, setEditing] = useState(false);
  const [busy, setBusy] = useState(false);
  const archived = i.status === 'archived';

  async function toggle() {
    setBusy(true);
    try {
      await api.post(`/tenant/ingredients/${i.id}/${archived ? 'restore' : 'archive'}`, {});
      onDone(archived ? `${i.name} is back in use.` : `${i.name} is archived.`);
    } catch (e) {
      onError(e);
    } finally {
      setBusy(false);
    }
  }

  return (
    <>
      <tr>
        <td>
          <strong>{i.name}</strong> {archived ? <StatusBadge status="archived" /> : null}
        </td>
        <td>{i.category ?? '—'}</td>
        <td>{UNIT_LABELS[i.unit].name}</td>
        <td className="num">{costText(i)}</td>
        <td className="row-actions">
          {editable && !archived ? (
            <button type="button" className="small" onClick={() => setEditing(!editing)}>
              Edit
            </button>
          ) : null}
          {editable ? (
            <button type="button" className="small" disabled={busy} onClick={() => void toggle()}>
              {archived ? 'Restore' : 'Archive'}
            </button>
          ) : null}
        </td>
      </tr>
      {editing ? (
        <tr>
          <td colSpan={5}>
            <IngredientForm
              ingredient={i}
              onCancel={() => setEditing(false)}
              onDone={(text) => {
                setEditing(false);
                onDone(text);
              }}
            />
          </td>
        </tr>
      ) : null}
    </>
  );
}

function IngredientForm({
  ingredient,
  onCancel,
  onDone,
}: {
  ingredient?: IngredientDto;
  onCancel: () => void;
  onDone: (text: string) => void;
}) {
  const [name, setName] = useState(ingredient?.name ?? '');
  const [unit, setUnit] = useState<InventoryUnit>(ingredient?.unit ?? 'g');
  const [category, setCategory] = useState(ingredient?.category ?? '');
  const [cost, setCost] = useState(
    ingredient && ingredient.costPer1000Minor > 0
      ? costInput(ingredient.costPer1000Minor, ingredient.unit)
      : '',
  );
  const [errors, setErrors] = useState<Record<string, string>>({});
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const unitLocked = !!ingredient?.hasMovements;

  async function save() {
    setErrors({});
    setError(null);
    const costMinor = cost.trim() === '' ? 0 : parseCostPer1000(cost, unit);
    if (costMinor === null) {
      setErrors({ costPer1000Minor: 'Type the cost in rupees, with up to 2 decimals.' });
      return;
    }
    const body = {
      name: name.trim(),
      unit,
      category: category.trim() === '' ? null : category.trim(),
      costPer1000Minor: costMinor,
    };
    setBusy(true);
    try {
      if (ingredient) {
        const { name: n, category: c, costPer1000Minor: k } = body;
        await api.patch(
          `/tenant/ingredients/${ingredient.id}`,
          unitLocked ? { name: n, category: c, costPer1000Minor: k } : body,
        );
        onDone(`${body.name} is saved.`);
      } else {
        await api.post('/tenant/ingredients', body);
        onDone(`${body.name} is added. Set its opening stock at each outlet.`);
      }
    } catch (e) {
      const fields = fieldErrors(e);
      if (Object.keys(fields).length > 0) setErrors(fields);
      else setError(errorMessage(e));
    } finally {
      setBusy(false);
    }
  }

  return (
    <form
      className="inline-form create-form"
      onSubmit={(e) => {
        e.preventDefault();
        void save();
      }}
    >
      <TextField
        label="Name"
        value={name}
        required
        maxLength={INGREDIENT_NAME_MAX_LENGTH}
        placeholder="Paneer, Basmati rice…"
        autoFocus
        error={errors.name}
        onChange={(e) => setName(e.target.value)}
      />
      <SelectField
        label="Counted in"
        value={unit}
        options={UNIT_OPTIONS}
        disabled={unitLocked}
        hint={unitLocked ? 'Fixed once stock has moved.' : undefined}
        error={errors.unit}
        onChange={(e) => setUnit(e.target.value as InventoryUnit)}
      />
      <TextField
        label="Category"
        value={category}
        maxLength={INGREDIENT_CATEGORY_MAX_LENGTH}
        placeholder="Dairy, Grains…"
        error={errors.category}
        onChange={(e) => setCategory(e.target.value)}
      />
      <TextField
        label={`Cost ${costLabel(unit)} (₹)`}
        inputMode="decimal"
        value={cost}
        error={errors.costPer1000Minor}
        onChange={(e) => setCost(e.target.value)}
      />
      <button type="submit" className="primary" disabled={busy || name.trim() === ''}>
        {busy ? 'Saving…' : 'Save ingredient'}
      </button>
      <button type="button" onClick={onCancel}>
        Cancel
      </button>
      {error ? <Alert>{error}</Alert> : null}
    </form>
  );
}

// ---------------------------------------------------------------- recipes (Task 5.2)

type Kind = 'variant' | 'addon_option';
type DraftLine = { key: number; ingredientId: string; quantity: string };
let draftKey = 0;

function Recipes({ editable }: { editable: boolean }) {
  const data = useLoad((signal) => gated(api.get<RecipesDto>('/tenant/recipes', signal)), []);
  const ingredients = useLoad(
    (signal) =>
      gated(api.get<IngredientsDto>('/tenant/ingredients?status=active', signal)).then(
        (r) => r?.ingredients ?? [],
      ),
    [],
  );
  const [message, setMessage] = useState<Message>(null);
  const [editing, setEditing] = useState<string | null>(null);

  if ((data.loading && data.data === undefined) || ingredients.data === undefined) {
    return data.error || ingredients.error ? (
      <Alert>{data.error ?? ingredients.error}</Alert>
    ) : (
      <Loading />
    );
  }
  if (data.error) return <Alert>{data.error}</Alert>;
  if (!data.data) return <PlanGate />;
  const { items, addonGroups, withoutRecipe } = data.data;

  function saved(text: string) {
    setEditing(null);
    setMessage({ kind: 'success', text });
    data.refresh();
  }

  const rows = (kind: Kind, owner: string, targets: RecipeTargetDto[]) =>
    targets.map((t) => (
      <RecipeRow
        key={t.id}
        kind={kind}
        owner={owner}
        target={t}
        editable={editable}
        ingredients={ingredients.data ?? []}
        editing={editing === t.id}
        onEdit={() => {
          setMessage(null);
          setEditing(editing === t.id ? null : t.id);
        }}
        onSaved={saved}
      />
    ));

  return (
    <>
      {message ? <Alert kind={message.kind}>{message.text}</Alert> : null}
      <section className="panel" aria-labelledby="recipes-title">
        <div className="section__head">
          <h2 id="recipes-title">Recipes</h2>
          <p className="small muted">
            {withoutRecipe === 0
              ? 'Every dish on the menu has a recipe.'
              : `${withoutRecipe} price ${withoutRecipe === 1 ? 'option has' : 'options have'} no recipe yet.`}
          </p>
        </div>
        <p className="small muted">
          What one portion uses, and what it costs at today’s ingredient costs. Food cost of{' '}
          {formatFoodCost(FOOD_COST_HIGH_BPS)} of the price or more is marked. Confirming an order
          takes its dishes’ ingredients out of the outlet’s stock.
        </p>
        {!editable ? (
          <p className="small muted">
            Recipes are shared by every outlet, so only people who work at every outlet with
            inventory rights can change them.
          </p>
        ) : null}
        {items.length === 0 ? (
          <p className="empty">
            No dishes on the menu yet. Add them on the <Link to="/menu">Menu</Link> page.
          </p>
        ) : (
          <table className="table table--stack recipes">
            <thead>
              <tr>
                <th>Dish</th>
                <th className="num">Price</th>
                <th className="num">Portion cost</th>
                <th className="num">Food cost</th>
                <th aria-label="Actions" />
              </tr>
            </thead>
            <tbody>{items.map((item) => rows('variant', item.name, item.variants))}</tbody>
          </table>
        )}
      </section>
      {addonGroups.length > 0 ? (
        <section className="panel" aria-labelledby="addon-recipes-title">
          <div className="section__head">
            <h2 id="addon-recipes-title">Add-ons</h2>
          </div>
          <table className="table table--stack recipes">
            <thead>
              <tr>
                <th>Add-on</th>
                <th className="num">Price</th>
                <th className="num">Portion cost</th>
                <th className="num">Food cost</th>
                <th aria-label="Actions" />
              </tr>
            </thead>
            <tbody>{addonGroups.map((g) => rows('addon_option', g.name, g.options))}</tbody>
          </table>
        </section>
      ) : null}
    </>
  );
}

function RecipeRow({
  kind,
  owner,
  target: t,
  editable,
  ingredients,
  editing,
  onEdit,
  onSaved,
}: {
  kind: Kind;
  owner: string;
  target: RecipeTargetDto;
  editable: boolean;
  ingredients: IngredientDto[];
  editing: boolean;
  onEdit: () => void;
  onSaved: (text: string) => void;
}) {
  const label = `${owner} · ${t.name}`;
  const lines = t.recipe.lines;
  return (
    <>
      <tr>
        <td>
          <strong>{owner}</strong> <span className="muted">· {t.name}</span>
          {lines.length > 0 ? (
            <span className="recipe-summary small muted">
              {lines
                .map((l) => `${l.ingredient.name} ${formatQuantity(l.quantity, l.ingredient.unit)}`)
                .join(', ')}
            </span>
          ) : (
            <span className="recipe-summary small muted">No recipe yet</span>
          )}
        </td>
        <td className="num">{formatInr(t.priceMinor)}</td>
        <td className="num">{lines.length > 0 ? formatInr(t.recipe.costMinor) : '—'}</td>
        <td className="num">
          <FoodCost bps={t.foodCostBps} />
        </td>
        <td className="row-actions">
          {editable ? (
            <button
              type="button"
              className="small"
              aria-expanded={editing}
              aria-label={`${lines.length > 0 ? 'Edit' : 'Add'} recipe of ${label}`}
              onClick={onEdit}
            >
              {lines.length > 0 ? 'Edit recipe' : 'Add recipe'}
            </button>
          ) : null}
        </td>
      </tr>
      {editing ? (
        <tr>
          <td colSpan={5}>
            <RecipeForm
              kind={kind}
              label={label}
              target={t}
              ingredients={ingredients}
              onCancel={onEdit}
              onSaved={onSaved}
            />
          </td>
        </tr>
      ) : null}
    </>
  );
}

function RecipeForm({
  kind,
  label,
  target,
  ingredients,
  onCancel,
  onSaved,
}: {
  kind: Kind;
  label: string;
  target: RecipeTargetDto;
  ingredients: IngredientDto[];
  onCancel: () => void;
  onSaved: (text: string) => void;
}) {
  const [lines, setLines] = useState<DraftLine[]>(() =>
    target.recipe.lines.map((l) => ({
      key: ++draftKey,
      ingredientId: l.ingredient.id,
      quantity: String(l.quantity),
    })),
  );
  const [errors, setErrors] = useState<Record<string, string>>({});
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);

  // Ingredients to choose from: those in use, plus any archived one already in the recipe.
  const known = new Map<
    string,
    Pick<IngredientDto, 'id' | 'name' | 'unit' | 'costPer1000Minor' | 'status'>
  >(ingredients.map((i) => [i.id, i]));
  for (const l of target.recipe.lines)
    if (!known.has(l.ingredient.id)) known.set(l.ingredient.id, l.ingredient);
  const options = [
    ['', 'Choose an ingredient'] as const,
    ...[...known.values()].map(
      (i) => [i.id, i.status === 'archived' ? `${i.name} (archived)` : i.name] as const,
    ),
  ];

  const parsed = lines.map((l) => {
    const q = /^\d+$/.test(l.quantity.trim()) ? Number(l.quantity.trim()) : null;
    return { ...l, q, ingredient: known.get(l.ingredientId) };
  });
  const preview = recipeCostMinor(
    parsed.flatMap((l) =>
      l.ingredient && l.q !== null && l.q <= RECIPE_QUANTITY_MAX
        ? [{ quantity: l.q, costPer1000Minor: l.ingredient.costPer1000Minor }]
        : [],
    ),
  );
  const previewBps = foodCostBps(preview, target.priceMinor);

  function update(key: number, change: Partial<DraftLine>) {
    setLines((ls) => ls.map((l) => (l.key === key ? { ...l, ...change } : l)));
  }

  async function save() {
    setErrors({});
    setError(null);
    const local: Record<string, string> = {};
    parsed.forEach((l, i) => {
      if (!l.ingredientId) local[`lines.${i}.ingredientId`] = 'Choose an ingredient';
      if (l.q === null || l.q < 1 || l.q > RECIPE_QUANTITY_MAX) {
        local[`lines.${i}.quantity`] = 'A whole number, at least 1';
      }
    });
    if (Object.keys(local).length > 0) return setErrors(local);
    const path = kind === 'variant' ? 'variants' : 'addon-options';
    setBusy(true);
    try {
      const res = await api.put<{ target: RecipeTargetDto }>(
        `/tenant/recipes/${path}/${target.id}`,
        {
          lines: parsed.map((l) => ({ ingredientId: l.ingredientId, quantity: l.q ?? 0 })),
        },
      );
      const r: RecipeDto = res.target.recipe;
      onSaved(
        r.lines.length === 0
          ? `The recipe of ${label} is removed.`
          : `The recipe of ${label} is saved: a portion costs ${formatInr(r.costMinor)}.`,
      );
    } catch (e) {
      const fields = fieldErrors(e);
      if (Object.keys(fields).length > 0) setErrors(fields);
      else setError(errorMessage(e));
    } finally {
      setBusy(false);
    }
  }

  return (
    <form
      className="recipe-form"
      aria-label={`Recipe of ${label}`}
      onSubmit={(e) => {
        e.preventDefault();
        void save();
      }}
    >
      {parsed.length === 0 ? (
        <p className="small muted">No ingredients yet. Add what one portion uses.</p>
      ) : (
        <ol className="recipe-form__lines">
          {parsed.map((l, i) => {
            const unit = l.ingredient?.unit;
            return (
              <li key={l.key} className="recipe-form__line">
                <SelectField
                  label={`Ingredient ${i + 1}`}
                  value={l.ingredientId}
                  options={options}
                  error={errors[`lines.${i}.ingredientId`]}
                  onChange={(e) => update(l.key, { ingredientId: e.target.value })}
                />
                <TextField
                  label={`Quantity${unit ? ` (${UNIT_LABELS[unit].small})` : ''}`}
                  inputMode="numeric"
                  value={l.quantity}
                  error={errors[`lines.${i}.quantity`]}
                  hint={
                    l.ingredient?.status === 'archived'
                      ? 'Archived: remove it or restore it to save.'
                      : unit && l.q
                        ? formatQuantity(l.q, unit)
                        : undefined
                  }
                  onChange={(e) => update(l.key, { quantity: e.target.value })}
                />
                <button
                  type="button"
                  className="small"
                  aria-label={`Remove ingredient ${i + 1}`}
                  onClick={() => setLines((ls) => ls.filter((x) => x.key !== l.key))}
                >
                  Remove
                </button>
              </li>
            );
          })}
        </ol>
      )}
      <div className="recipe-form__foot">
        {lines.length < RECIPE_LINES_MAX ? (
          <button
            type="button"
            className="small"
            onClick={() =>
              setLines((ls) => [...ls, { key: ++draftKey, ingredientId: '', quantity: '' }])
            }
          >
            <Icon name="plus" /> Add ingredient
          </button>
        ) : null}
        <p className="recipe-form__cost" aria-live="polite">
          Portion cost <strong>{formatInr(preview)}</strong>
          {previewBps !== null && preview > 0 ? (
            <>
              {' '}
              · food cost <FoodCost bps={previewBps} />
            </>
          ) : null}
        </p>
        <button type="submit" className="primary" disabled={busy}>
          {busy ? 'Saving…' : 'Save recipe'}
        </button>
        <button type="button" onClick={onCancel}>
          Cancel
        </button>
      </div>
      {error ? <Alert>{error}</Alert> : null}
    </form>
  );
}
