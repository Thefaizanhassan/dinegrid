import {
  costInput,
  costLabel,
  formatQuantity,
  parseCostPer1000,
  parseQuantity,
  PURCHASE_LINES_MAX,
  PURCHASE_ORDER_STATUS_LABELS,
  quantityInput,
  stockValueMinor,
  SUPPLIER_NAME_MAX_LENGTH,
  SUPPLIER_NOTE_MAX_LENGTH,
  UNIT_LABELS,
  type BranchDto,
  type IngredientDto,
  type IngredientsDto,
  type PurchaseOrderDto,
  type PurchaseOrderStatus,
  type PurchaseOrderSummaryDto,
  type SupplierDto,
} from '@dinegrid/shared';
import { useState } from 'react';
import { CopyButton } from '../../components/CopyButton';
import { Icon } from '../../components/Icon';
import {
  Alert,
  FilterSelect,
  Loading,
  Section,
  SelectField,
  StatusBadge,
  TextField,
} from '../../components/ui';
import { api, errorMessage } from '../../lib/api';
import { formatDate, formatDateTime, formatInr, formatPhone } from '../../lib/format';
import { fieldErrors } from '../../lib/forms';
import { useLoad } from '../../lib/hooks';
import { costText, orderMessage } from '../../lib/purchasing';
import { useSession } from '../../lib/session';
import { gated, PlanGate, useRequestId, type Message } from './shared';

function OrderStatus({ status }: { status: PurchaseOrderStatus }) {
  return (
    <span className={`badge badge--po-${status}`}>{PURCHASE_ORDER_STATUS_LABELS[status]}</span>
  );
}

// ---------------------------------------------------------------- purchase orders

/** An outlet's purchase orders (Task 5.5): draft, sent, then received in one or more parts. */
export function PurchaseOrders({ branch, manage }: { branch: BranchDto; manage: boolean }) {
  const [show, setShow] = useState<'open' | 'all'>('open');
  const data = useLoad(
    (signal) =>
      gated(
        api.get<{ orders: PurchaseOrderSummaryDto[] }>(
          `/tenant/branches/${branch.id}/purchase-orders?show=${show}`,
          signal,
        ),
      ),
    [show],
  );
  const [message, setMessage] = useState<Message>(null);
  const [creating, setCreating] = useState(false);
  const [opened, setOpened] = useState<string | null>(null);

  if (data.loading && data.data === undefined) return <Loading />;
  if (data.error) return <Alert>{data.error}</Alert>;
  if (!data.data) return <PlanGate />;
  const { orders } = data.data;

  function done(text: string) {
    setMessage({ kind: 'success', text });
    data.refresh();
  }

  return (
    <>
      {message ? <Alert kind={message.kind}>{message.text}</Alert> : null}
      <Section
        title={`Purchase orders for ${branch.name}`}
        description="What you ordered from suppliers. A delivery adds stock and averages the cost."
        actions={
          <>
            <FilterSelect
              label="Show"
              value={show}
              options={[
                ['open', 'Open'],
                ['all', 'All'],
              ]}
              onChange={(e) => setShow(e.target.value as 'open' | 'all')}
            />
            {manage && !creating ? (
              <button type="button" className="primary small" onClick={() => setCreating(true)}>
                <Icon name="plus" /> New order
              </button>
            ) : null}
          </>
        }
      >
        {creating ? (
          <OrderForm
            branch={branch}
            onCancel={() => setCreating(false)}
            onDone={(order) => {
              setCreating(false);
              setOpened(order.id);
              done(`Purchase order #${order.number} is saved as a draft.`);
            }}
          />
        ) : null}
        {orders.length === 0 ? (
          <p className="empty">
            {show === 'open' ? 'No open purchase orders.' : 'No purchase orders yet.'}
          </p>
        ) : (
          <table className="table table--stack">
            <thead>
              <tr>
                <th>Order</th>
                <th>Supplier</th>
                <th>Status</th>
                <th className="num">Amount</th>
                <th aria-label="Actions" />
              </tr>
            </thead>
            <tbody>
              {orders.map((o) => (
                <OrderRow
                  key={o.id}
                  branch={branch}
                  order={o}
                  manage={manage}
                  open={opened === o.id}
                  onToggle={() => setOpened(opened === o.id ? null : o.id)}
                  onDone={done}
                />
              ))}
            </tbody>
          </table>
        )}
      </Section>
    </>
  );
}

function OrderRow({
  branch,
  order,
  manage,
  open,
  onToggle,
  onDone,
}: {
  branch: BranchDto;
  order: PurchaseOrderSummaryDto;
  manage: boolean;
  open: boolean;
  onToggle: () => void;
  onDone: (text: string) => void;
}) {
  return (
    <>
      <tr>
        <td>
          <strong>#{order.number}</strong>{' '}
          <span className="small muted">{formatDate(order.createdAt)}</span>
        </td>
        <td>{order.supplier.name}</td>
        <td>
          <OrderStatus status={order.status} />
        </td>
        <td className="num">{formatInr(order.amountMinor)}</td>
        <td className="row-actions">
          <button
            type="button"
            className="small"
            aria-expanded={open}
            aria-label={`${open ? 'Close' : 'Open'} purchase order #${order.number}`}
            onClick={onToggle}
          >
            {open ? 'Close' : 'Open'}
          </button>
        </td>
      </tr>
      {open ? (
        <tr>
          <td colSpan={5}>
            <OrderDetails branch={branch} id={order.id} manage={manage} onDone={onDone} />
          </td>
        </tr>
      ) : null}
    </>
  );
}

function OrderDetails({
  branch,
  id,
  manage,
  onDone,
}: {
  branch: BranchDto;
  id: string;
  manage: boolean;
  onDone: (text: string) => void;
}) {
  const { active } = useSession();
  const data = useLoad(
    (signal) =>
      api
        .get<{ order: PurchaseOrderDto }>(`/tenant/purchase-orders/${id}`, signal)
        .then((r) => r.order),
    [id],
  );
  const [mode, setMode] = useState<'edit' | 'receive' | null>(null);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);

  if (data.loading && !data.data) return <Loading />;
  if (data.error || !data.data) return <Alert>{data.error ?? 'Could not load the order.'}</Alert>;
  const order = data.data;

  // The server answers with the order as it is now, so the next step never starts from old figures.
  function changed(text: string, now: PurchaseOrderDto) {
    setMode(null);
    data.setData(now);
    onDone(text);
  }
  async function act(action: 'send' | 'cancel', text: string) {
    setBusy(true);
    setError(null);
    try {
      const saved = await api.post<{ order: PurchaseOrderDto }>(
        `/tenant/purchase-orders/${id}/${action}`,
        {},
      );
      changed(text, saved.order);
    } catch (e) {
      setError(errorMessage(e));
      data.refresh();
    } finally {
      setBusy(false);
    }
  }

  if (mode === 'edit') {
    return (
      <OrderForm
        branch={branch}
        order={order}
        onCancel={() => setMode(null)}
        onDone={(o) => changed(`Purchase order #${o.number} is saved.`, o)}
      />
    );
  }
  const label = `#${order.number}`;
  const receivable = order.status === 'sent' || order.status === 'part_received';
  return (
    <div className="purchase" role="region" aria-label={`Purchase order ${label}`}>
      <p className="small muted">
        {order.supplier.phone ? `${formatPhone(order.supplier.phone)} · ` : ''}
        {order.sentAt ? `Sent ${formatDate(order.sentAt)}` : 'Not sent yet'}
        {order.by ? ` · by ${order.by}` : ''}
        {order.note ? ` · ${order.note}` : ''}
      </p>
      {mode === 'receive' ? (
        <ReceiveForm
          order={order}
          onCancel={() => setMode(null)}
          onRefused={data.refresh}
          onDone={changed}
        />
      ) : (
        <table className="table table--stack">
          <thead>
            <tr>
              <th>Ingredient</th>
              <th className="num">Ordered</th>
              <th className="num">Received</th>
              <th className="num">Price</th>
              <th className="num">Amount</th>
            </tr>
          </thead>
          <tbody>
            {order.lines.map((l) => (
              <tr key={l.ingredient.id}>
                <td>{l.ingredient.name}</td>
                <td className="num">{formatQuantity(l.quantity, l.ingredient.unit)}</td>
                <td className="num">{formatQuantity(l.receivedQuantity, l.ingredient.unit)}</td>
                <td className="num">{costText(l.costPer1000Minor, l.ingredient.unit)}</td>
                <td className="num">{formatInr(l.amountMinor)}</td>
              </tr>
            ))}
          </tbody>
        </table>
      )}
      {order.receipts.length > 0 ? (
        <ul className="purchase__receipts small">
          {order.receipts.map((r) => (
            <li key={r.id}>
              <strong>Delivery {formatDateTime(r.receivedAt)}</strong>
              {r.by ? ` · ${r.by}` : ''} · {formatInr(r.amountMinor)} ·{' '}
              {r.lines
                .map((l) => `${l.ingredient.name} ${formatQuantity(l.quantity, l.ingredient.unit)}`)
                .join(', ')}
              {r.note ? ` · ${r.note}` : ''}
            </li>
          ))}
        </ul>
      ) : null}
      {mode === null ? (
        <div className="purchase__actions">
          {manage && order.status === 'draft' ? (
            <>
              <button
                type="button"
                className="primary small"
                disabled={busy}
                onClick={() => void act('send', `Purchase order ${label} is marked as sent.`)}
              >
                Mark as sent
              </button>
              <button type="button" className="small" onClick={() => setMode('edit')}>
                Edit
              </button>
            </>
          ) : null}
          {manage && receivable ? (
            <button type="button" className="primary small" onClick={() => setMode('receive')}>
              Receive delivery
            </button>
          ) : null}
          {order.status === 'draft' || order.status === 'sent' ? (
            <CopyButton
              text={orderMessage(order, active?.tenantName ?? '', branch.name)}
              label="Copy for supplier"
              className="small"
            />
          ) : null}
          {manage && (order.status === 'draft' || receivable) ? (
            <button
              type="button"
              className="small"
              disabled={busy}
              onClick={() =>
                void act(
                  'cancel',
                  order.status === 'part_received'
                    ? `Purchase order ${label} is closed: the rest is not coming.`
                    : `Purchase order ${label} is cancelled.`,
                )
              }
            >
              {order.status === 'part_received' ? 'Close: the rest is not coming' : 'Cancel order'}
            </button>
          ) : null}
        </div>
      ) : null}
      {order.status === 'draft' ? (
        <p className="small muted">
          DineGrid does not contact the supplier. Copy the order, send it yourself, then mark it as
          sent.
        </p>
      ) : null}
      {error ? <Alert>{error}</Alert> : null}
    </div>
  );
}

type DraftLine = { key: number; ingredientId: string; quantity: string; cost: string };
let draftKey = 0;

function OrderForm({
  branch,
  order,
  onCancel,
  onDone,
}: {
  branch: BranchDto;
  order?: PurchaseOrderDto;
  onCancel: () => void;
  onDone: (order: PurchaseOrderDto) => void;
}) {
  const data = useLoad(
    (signal) =>
      Promise.all([
        api.get<{ suppliers: SupplierDto[] }>('/tenant/suppliers', signal),
        api.get<IngredientsDto>('/tenant/ingredients', signal),
      ]).then(([s, i]) => ({ suppliers: s.suppliers, ingredients: i.ingredients })),
    [],
  );
  const [supplierId, setSupplierId] = useState(order?.supplier.id ?? '');
  const [note, setNote] = useState(order?.note ?? '');
  const [lines, setLines] = useState<DraftLine[]>(
    () =>
      order?.lines.map((l) => ({
        key: ++draftKey,
        ingredientId: l.ingredient.id,
        quantity: quantityInput(l.quantity, l.ingredient.unit),
        cost: costInput(l.costPer1000Minor, l.ingredient.unit),
      })) ?? [{ key: ++draftKey, ingredientId: '', quantity: '', cost: '' }],
  );
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);

  if (data.loading && !data.data) return <Loading />;
  if (data.error || !data.data) return <Alert>{data.error ?? 'Could not load the form.'}</Alert>;
  const { suppliers, ingredients } = data.data;
  if (suppliers.length === 0 || ingredients.length === 0) {
    return (
      <Alert kind="info">
        {suppliers.length === 0
          ? 'Add a supplier first, under Suppliers.'
          : 'Add ingredients first, under Ingredients.'}
      </Alert>
    );
  }
  const byId = new Map<string, IngredientDto>(ingredients.map((i) => [i.id, i]));
  const read = (l: DraftLine) => {
    const ingredient = byId.get(l.ingredientId);
    if (!ingredient) return null;
    const quantity = parseQuantity(l.quantity, ingredient.unit);
    const cost = parseCostPer1000(l.cost, ingredient.unit);
    return quantity !== null && quantity > 0 && cost !== null
      ? { ingredientId: ingredient.id, quantity, costPer1000Minor: cost }
      : null;
  };
  const total = lines.reduce((sum, l) => {
    const line = read(l);
    return sum + (line ? stockValueMinor(line.quantity, line.costPer1000Minor) : 0);
  }, 0);
  const update = (key: number, change: Partial<DraftLine>) =>
    setLines((ls) => ls.map((l) => (l.key === key ? { ...l, ...change } : l)));

  async function save() {
    setError(null);
    const read_ = lines.map(read);
    const wrong = read_.findIndex((l) => l === null);
    if (supplierId === '') return setError('Choose a supplier.');
    if (wrong !== -1) {
      return setError(`Line ${wrong + 1}: choose an ingredient and type its quantity and price.`);
    }
    const body = { supplierId, note: note.trim() || null, lines: read_ };
    setBusy(true);
    try {
      const saved = order
        ? await api.put<{ order: PurchaseOrderDto }>(`/tenant/purchase-orders/${order.id}`, body)
        : await api.post<{ order: PurchaseOrderDto }>(
            `/tenant/branches/${branch.id}/purchase-orders`,
            body,
          );
      onDone(saved.order);
    } catch (e) {
      setError(Object.values(fieldErrors(e))[0] ?? errorMessage(e));
      setBusy(false);
    }
  }

  return (
    <form
      className="purchase-form"
      aria-label={order ? `Edit purchase order #${order.number}` : 'New purchase order'}
      onSubmit={(e) => {
        e.preventDefault();
        void save();
      }}
    >
      <div className="inline-form">
        <SelectField
          label="Supplier"
          value={supplierId}
          options={[['', 'Choose…'], ...suppliers.map((s) => [s.id, s.name] as const)]}
          onChange={(e) => setSupplierId(e.target.value)}
        />
        <TextField
          label="Note (optional)"
          value={note}
          maxLength={SUPPLIER_NOTE_MAX_LENGTH}
          onChange={(e) => setNote(e.target.value)}
        />
      </div>
      <ol className="purchase-form__lines">
        {lines.map((l, i) => {
          const chosen = byId.get(l.ingredientId);
          const unit = chosen?.unit ?? 'g';
          return (
            <li key={l.key} className="purchase-form__line">
              <SelectField
                label={`Ingredient ${i + 1}`}
                value={l.ingredientId}
                options={[
                  ['', 'Choose…'],
                  ...ingredients
                    .filter(
                      (x) => x.id === l.ingredientId || !lines.some((o) => o.ingredientId === x.id),
                    )
                    .map((x) => [x.id, x.name] as const),
                ]}
                onChange={(e) => {
                  const next = byId.get(e.target.value);
                  update(l.key, {
                    ingredientId: e.target.value,
                    cost:
                      next && next.costPer1000Minor > 0
                        ? costInput(next.costPer1000Minor, next.unit)
                        : '',
                  });
                }}
              />
              <TextField
                label={`Quantity (${UNIT_LABELS[unit].large})`}
                inputMode="decimal"
                value={l.quantity}
                onChange={(e) => update(l.key, { quantity: e.target.value })}
              />
              <TextField
                label={`Price ${costLabel(unit)} (₹)`}
                inputMode="decimal"
                value={l.cost}
                onChange={(e) => update(l.key, { cost: e.target.value })}
              />
              <button
                type="button"
                className="small"
                aria-label={`Remove line ${i + 1}`}
                disabled={lines.length === 1}
                onClick={() => setLines((ls) => ls.filter((x) => x.key !== l.key))}
              >
                Remove
              </button>
            </li>
          );
        })}
      </ol>
      <div className="purchase__actions">
        {lines.length < PURCHASE_LINES_MAX ? (
          <button
            type="button"
            className="small"
            onClick={() =>
              setLines((ls) => [
                ...ls,
                { key: ++draftKey, ingredientId: '', quantity: '', cost: '' },
              ])
            }
          >
            <Icon name="plus" /> Add line
          </button>
        ) : null}
        <span aria-live="polite">
          Total <strong>{formatInr(total)}</strong>
        </span>
        <button type="submit" className="primary" disabled={busy}>
          {busy ? 'Saving…' : 'Save draft'}
        </button>
        <button type="button" onClick={onCancel}>
          Cancel
        </button>
      </div>
      {error ? <Alert>{error}</Alert> : null}
    </form>
  );
}

/** A delivery: starts filled with what is still to come at the agreed price. */
function ReceiveForm({
  order,
  onCancel,
  onRefused,
  onDone,
}: {
  order: PurchaseOrderDto;
  onCancel: () => void;
  /** Someone else may have received part of it: load what is still to come. */
  onRefused: () => void;
  onDone: (text: string, now: PurchaseOrderDto) => void;
}) {
  const requestId = useRequestId();
  const due = order.lines.filter((l) => l.receivedQuantity < l.quantity);
  const [typed, setTyped] = useState<Record<string, { quantity: string; cost: string }>>(() =>
    Object.fromEntries(
      due.map((l) => [
        l.ingredient.id,
        {
          quantity: quantityInput(l.quantity - l.receivedQuantity, l.ingredient.unit),
          cost: costInput(l.costPer1000Minor, l.ingredient.unit),
        },
      ]),
    ),
  );
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const update = (id: string, change: Partial<{ quantity: string; cost: string }>) =>
    setTyped((t) => ({ ...t, [id]: { quantity: '', cost: '', ...t[id], ...change } }));

  async function save() {
    setError(null);
    const lines = [];
    for (const { ingredient: i } of due) {
      const { quantity: q = '', cost: c = '' } = typed[i.id] ?? {};
      if (q.trim() === '' || q.trim() === '0') continue;
      const quantity = parseQuantity(q, i.unit);
      const costPer1000Minor = parseCostPer1000(c, i.unit);
      if (quantity === null || quantity < 0 || costPer1000Minor === null) {
        return setError(`${i.name}: type the quantity that came and the price paid.`);
      }
      lines.push({ ingredientId: i.id, quantity, costPer1000Minor });
    }
    if (lines.length === 0) return setError('Type what arrived.');
    setBusy(true);
    try {
      const saved = await api.post<{ order: PurchaseOrderDto }>(
        `/tenant/purchase-orders/${order.id}/receipts`,
        { requestId, lines },
      );
      onDone(
        saved.order.status === 'received'
          ? `Purchase order #${order.number} is fully received. Stock and costs are updated.`
          : `Delivery saved for purchase order #${order.number}. The rest is still to come.`,
        saved.order,
      );
    } catch (e) {
      onRefused();
      setError(Object.values(fieldErrors(e))[0] ?? errorMessage(e));
      setBusy(false);
    }
  }

  return (
    <form
      className="purchase-form"
      aria-label={`Receive purchase order #${order.number}`}
      onSubmit={(e) => {
        e.preventDefault();
        void save();
      }}
    >
      <ol className="purchase-form__lines">
        {due.map((l) => {
          const { id, name, unit } = l.ingredient;
          return (
            <li key={id} className="purchase-form__line">
              <p>
                <strong>{name}</strong>
                <br />
                <span className="small muted">
                  {formatQuantity(l.quantity - l.receivedQuantity, unit)} to come
                </span>
              </p>
              <TextField
                label={`${name} received (${UNIT_LABELS[unit].large})`}
                inputMode="decimal"
                value={typed[id]?.quantity ?? ''}
                onChange={(e) => update(id, { quantity: e.target.value })}
              />
              <TextField
                label={`${name} price ${costLabel(unit)} (₹)`}
                inputMode="decimal"
                value={typed[id]?.cost ?? ''}
                onChange={(e) => update(id, { cost: e.target.value })}
              />
            </li>
          );
        })}
      </ol>
      <div className="purchase__actions">
        <button type="submit" className="primary" disabled={busy}>
          {busy ? 'Saving…' : 'Add to stock'}
        </button>
        <button type="button" onClick={onCancel}>
          Cancel
        </button>
      </div>
      {error ? <Alert>{error}</Alert> : null}
    </form>
  );
}

// ---------------------------------------------------------------- suppliers

/** Who the restaurant buys from; shared by every outlet, like ingredients. */
export function Suppliers({ editable }: { editable: boolean }) {
  const [status, setStatus] = useState<'active' | 'archived'>('active');
  const data = useLoad(
    (signal) =>
      gated(api.get<{ suppliers: SupplierDto[] }>(`/tenant/suppliers?status=${status}`, signal)),
    [status],
  );
  const [message, setMessage] = useState<Message>(null);
  const [editing, setEditing] = useState<string | 'new' | null>(null);

  if (data.loading && data.data === undefined) return <Loading />;
  if (data.error) return <Alert>{data.error}</Alert>;
  if (!data.data) return <PlanGate />;
  const { suppliers } = data.data;

  function done(text: string) {
    setEditing(null);
    setMessage({ kind: 'success', text });
    data.refresh();
  }
  async function toggle(s: SupplierDto) {
    const archived = s.status === 'archived';
    try {
      await api.post(`/tenant/suppliers/${s.id}/${archived ? 'restore' : 'archive'}`, {});
      done(archived ? `${s.name} is back in use.` : `${s.name} is archived.`);
    } catch (e) {
      setMessage({ kind: 'error', text: errorMessage(e) });
    }
  }

  return (
    <>
      {message ? <Alert kind={message.kind}>{message.text}</Alert> : null}
      <Section
        title="Suppliers"
        actions={
          <>
            <FilterSelect
              label="Show"
              value={status}
              options={[
                ['active', 'In use'],
                ['archived', 'Archived'],
              ]}
              onChange={(e) => setStatus(e.target.value as 'active' | 'archived')}
            />
            {editable && status === 'active' && editing !== 'new' ? (
              <button type="button" className="primary small" onClick={() => setEditing('new')}>
                <Icon name="plus" /> Add supplier
              </button>
            ) : null}
          </>
        }
      >
        {!editable ? (
          <p className="small muted">
            Suppliers are shared by every outlet, so only people who work at every outlet with
            inventory rights can change them.
          </p>
        ) : null}
        {editing === 'new' ? (
          <SupplierForm onCancel={() => setEditing(null)} onDone={done} />
        ) : null}
        {suppliers.length === 0 ? (
          <p className="empty">
            {status === 'active' ? 'No suppliers yet.' : 'No archived suppliers.'}
          </p>
        ) : (
          <table className="table table--stack">
            <thead>
              <tr>
                <th>Name</th>
                <th>Phone</th>
                <th>Note</th>
                <th aria-label="Actions" />
              </tr>
            </thead>
            <tbody>
              {suppliers.map((s) =>
                editing === s.id ? (
                  <tr key={s.id}>
                    <td colSpan={4}>
                      <SupplierForm supplier={s} onCancel={() => setEditing(null)} onDone={done} />
                    </td>
                  </tr>
                ) : (
                  <tr key={s.id}>
                    <td>
                      <strong>{s.name}</strong>{' '}
                      {s.status === 'archived' ? <StatusBadge status="archived" /> : null}
                    </td>
                    <td>{s.phone ? <a href={`tel:${s.phone}`}>{formatPhone(s.phone)}</a> : '—'}</td>
                    <td>{s.note ?? '—'}</td>
                    <td className="row-actions">
                      {editable && s.status === 'active' ? (
                        <button type="button" className="small" onClick={() => setEditing(s.id)}>
                          Edit
                        </button>
                      ) : null}
                      {editable ? (
                        <button type="button" className="small" onClick={() => void toggle(s)}>
                          {s.status === 'archived' ? 'Restore' : 'Archive'}
                        </button>
                      ) : null}
                    </td>
                  </tr>
                ),
              )}
            </tbody>
          </table>
        )}
      </Section>
    </>
  );
}

function SupplierForm({
  supplier,
  onCancel,
  onDone,
}: {
  supplier?: SupplierDto;
  onCancel: () => void;
  onDone: (text: string) => void;
}) {
  const [name, setName] = useState(supplier?.name ?? '');
  const [phone, setPhone] = useState(supplier?.phone ?? '');
  const [note, setNote] = useState(supplier?.note ?? '');
  const [errors, setErrors] = useState<Record<string, string>>({});
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);

  async function save() {
    setErrors({});
    setError(null);
    setBusy(true);
    const body = { name: name.trim(), phone: phone.trim() || null, note: note.trim() || null };
    try {
      if (supplier) await api.put(`/tenant/suppliers/${supplier.id}`, body);
      else await api.post('/tenant/suppliers', body);
      onDone(`${body.name} is ${supplier ? 'saved' : 'added'}.`);
    } catch (e) {
      const fields = fieldErrors(e);
      if (Object.keys(fields).length > 0) setErrors(fields);
      else setError(errorMessage(e));
      setBusy(false);
    }
  }

  return (
    <form
      className="inline-form create-form"
      aria-label={supplier ? `Edit ${supplier.name}` : 'New supplier'}
      onSubmit={(e) => {
        e.preventDefault();
        void save();
      }}
    >
      <TextField
        label="Supplier name"
        value={name}
        required
        autoFocus
        maxLength={SUPPLIER_NAME_MAX_LENGTH}
        error={errors.name}
        onChange={(e) => setName(e.target.value)}
      />
      <TextField
        label="Mobile number (optional)"
        inputMode="tel"
        value={phone}
        error={errors.phone}
        onChange={(e) => setPhone(e.target.value)}
      />
      <TextField
        label="Note (optional)"
        value={note}
        maxLength={SUPPLIER_NOTE_MAX_LENGTH}
        error={errors.note}
        onChange={(e) => setNote(e.target.value)}
      />
      <button type="submit" className="primary" disabled={busy || name.trim() === ''}>
        {busy ? 'Saving…' : 'Save supplier'}
      </button>
      <button type="button" onClick={onCancel}>
        Cancel
      </button>
      {error ? <Alert>{error}</Alert> : null}
    </form>
  );
}
