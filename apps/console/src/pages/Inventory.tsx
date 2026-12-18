import {
  INGREDIENT_CATEGORY_MAX_LENGTH,
  INGREDIENT_NAME_MAX_LENGTH,
  INVENTORY_UNITS,
  STOCK_MOVEMENT_LABELS,
  UNIT_LABELS,
  costInput,
  costLabel,
  formatQuantity,
  parseCostPer1000,
  parseQuantity,
  quantityInput,
  type BranchDto,
  type BranchStockDto,
  type IngredientDto,
  type IngredientsDto,
  type InventoryUnit,
  type StockLineDto,
  type StockMovementsDto,
} from '@dinegrid/shared';
import { useState } from 'react';
import { Link } from 'react-router';
import { Icon } from '../components/Icon';
import { useOutlet } from '../components/OutletPicker';
import { Alert, Loading, PageHeader, SelectField, StatusBadge, TextField } from '../components/ui';
import { ApiError, api, errorMessage } from '../lib/api';
import { formatDateTime, formatInr } from '../lib/format';
import { fieldErrors } from '../lib/forms';
import { useLoad } from '../lib/hooks';
import { useSession } from '../lib/session';

type Message = { kind: 'error' | 'success'; text: string } | null;
type Tab = 'stock' | 'ingredients';

/** Answers `null` when the restaurant's plan has no inventory, so the page can say so. */
async function gated<T>(load: Promise<T>): Promise<T | null> {
  try {
    return await load;
  } catch (e) {
    if (e instanceof ApiError && e.code === 'FEATURE_NOT_IN_PLAN') return null;
    throw e;
  }
}

/**
 * Inventory (Task 5.1, D-222): the restaurant's ingredients, and each outlet's stock of them
 * kept as a ledger of movements. Ingredients are shared by every outlet, so only people who
 * work at every outlet change them; stock is per outlet.
 */
export function InventoryPage() {
  const { can, active } = useSession();
  const [tab, setTab] = useState<Tab>('stock');
  const { branch, picker } = useOutlet();
  const manage = can('inventory.manage');
  return (
    <>
      <PageHeader title="Inventory" />
      <div className="segmented" role="group" aria-label="Show">
        {(['stock', 'ingredients'] as const).map((t) => (
          <button key={t} type="button" aria-pressed={tab === t} onClick={() => setTab(t)}>
            {t === 'stock' ? 'Stock at an outlet' : 'Ingredients'}
          </button>
        ))}
      </div>
      {tab === 'stock' ? (
        <>
          {picker}
          {branch ? <OutletStock key={branch.id} branch={branch} manage={manage} /> : null}
        </>
      ) : (
        <Ingredients editable={manage && !!active?.allBranches} />
      )}
    </>
  );
}

function PlanGate() {
  const { can } = useSession();
  return (
    <section className="panel">
      <p className="empty">
        Inventory is part of the Professional and Enterprise plans. Your plan does not include it.{' '}
        {can('subscription.manage') ? (
          <Link to="/subscription">See plans on the Subscription page.</Link>
        ) : (
          'Ask the restaurant owner to move up a plan.'
        )}
      </p>
    </section>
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

  if (data.loading && data.data === undefined) return <Loading />;
  if (data.error) return <Alert>{data.error}</Alert>;
  if (!data.data) return <PlanGate />;
  const { lines, totalValueMinor, lowCount } = data.data;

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
        </div>
        {lines.length === 0 ? (
          <p className="empty">
            No ingredients yet. Add them under Ingredients, then set each one’s opening stock here.
          </p>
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
              {lines.map((line) => (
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
  const [editing, setEditing] = useState<'opening' | 'reorder' | null>(null);
  return (
    <>
      <tr>
        <td>
          <strong>{ingredient.name}</strong>
          {ingredient.category ? (
            <span className="small muted"> · {ingredient.category}</span>
          ) : null}
          {line.low ? (
            <>
              {' '}
              <StatusBadge status="low" />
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
            <QuantityForm
              branch={branch}
              line={line}
              kind={editing}
              onCancel={() => setEditing(null)}
              onDone={(text) => {
                setEditing(null);
                onDone(text);
              }}
            />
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
  return `₹${costInput(i.costPer1000Minor, i.unit)} ${costLabel(i.unit)}`;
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
