import {
  addLine,
  FLOOR_STATUS_TEXT,
  ORDER_LINE_NOTE_MAX_LENGTH,
  ORDER_LINE_QUANTITY_MAX,
  ORDER_NOTE_MAX_LENGTH,
  priceCart,
  setQuantity,
  takeOrderSchema,
  type CartLine,
  type FloorViewDto,
  type OrderDto,
  type OutletMenuDto,
} from '@dinegrid/shared';
import { useEffect, useId, useMemo, useRef, useState, type FormEvent } from 'react';
import { Link, useSearchParams } from 'react-router';
import { FoodMark } from '../components/FoodMark';
import { OrderCustomer } from '../components/OrderCustomer';
import { useOutlet } from '../components/OutletPicker';
import { Alert, PageHeader, SelectField, LoadState, RefreshButton } from '../components/ui';
import { api, ApiError, errorMessage } from '../lib/api';
import { formatInr } from '../lib/format';
import { zodErrors, fieldErrors, type FieldErrors } from '../lib/forms';
import { useLoad } from '../lib/hooks';
import {
  choiceProblem,
  findDishes,
  needsChoice,
  NO_CUSTOMER,
  tableChoices,
  takeOrderBody,
  type MenuItem,
} from '../lib/pos';
import { useSession } from '../lib/session';
import { confirmAction, Dialog } from '../components/Dialog';
import { useUnsavedWork } from '../lib/unsaved';

type Loaded = { menu: OutletMenuDto; floor: FloorViewDto };

/**
 * Take an order at a table (Task 4.1): for a guest without a phone, or anyone who would
 * rather order with staff. Choose the table, add dishes, send. The server prices the order
 * from the menu, refuses it if the total differs from the one shown here, and sends it
 * straight to the kitchen; the table is opened if nobody has opened it yet.
 */
export function TakeOrderPage() {
  const { branch, picker } = useOutlet();
  const { can } = useSession();
  const [params, setParams] = useSearchParams();
  const tableId = params.get('table') ?? '';
  const [lines, setLines] = useState<CartLine[]>([]);
  const [note, setNote] = useState('');
  const [customer, setCustomer] = useState(NO_CUSTOMER);
  const [customerErrors, setCustomerErrors] = useState<FieldErrors>({});
  const [query, setQuery] = useState('');
  const [choosing, setChoosing] = useState<MenuItem | null>(null);
  const [sending, setSending] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [sent, setSent] = useState<{ order: OrderDto; waiter: string | null } | null>(null);
  // Sending empties the order, so the button pressed is gone from under the finger: the
  // answer takes its place, in sight and read out.
  const sentNote = useRef<HTMLDivElement>(null);
  useEffect(() => {
    if (!sent) return;
    sentNote.current?.scrollIntoView({ block: 'nearest' });
    sentNote.current?.focus({ preventScroll: true });
  }, [sent]);
  // A basket not sent yet is work: leaving the page asks first.
  useUnsavedWork(lines.length > 0);
  // One key per attempt: a retry after a lost answer cannot place the order twice.
  const attemptKey = useRef<string | null>(null);

  const data = useLoad(
    async (signal): Promise<Loaded | null> => {
      if (!branch) return null;
      const [menu, floor] = await Promise.all([
        api.get<{ menu: OutletMenuDto }>(`/tenant/branches/${branch.id}/menu`, signal),
        api.get<{ floor: FloorViewDto }>(`/tenant/branches/${branch.id}/floor`, signal),
      ]);
      return { menu: menu.menu, floor: floor.floor };
    },
    [branch?.id],
    { of: branch?.id },
  );
  const menu = data.data?.menu ?? null;
  const tables = useMemo(
    () => (data.data ? tableChoices(data.data.floor, (s) => FLOOR_STATUS_TEXT[s]) : []),
    [data.data],
  );
  const table = tables.find((t) => t.id === tableId) ?? null;
  const price = useMemo(() => (menu ? priceCart(menu, lines) : null), [menu, lines]);
  const pricing = price?.pricing ?? null;
  const canSend =
    !!table && lines.length > 0 && !!pricing && (price?.problems.size ?? 0) === 0 && !sending;

  function chooseTable(id: string) {
    setParams((p) => {
      if (id) p.set('table', id);
      else p.delete('table');
      return p;
    });
    setSent(null);
    // Whoever was typed was for the other table.
    setCustomer(NO_CUSTOMER);
    setCustomerErrors({});
  }

  function change(next: CartLine[]) {
    setLines(next);
    attemptKey.current = null;
    setError(null);
    setSent(null);
  }

  async function clear() {
    const yes = await confirmAction({
      title: 'Clear this order?',
      body: `${dishCount(lines)} ${dishCount(lines) === 1 ? 'dish' : 'dishes'} will be taken off.`,
      confirmLabel: 'Clear order',
      danger: true,
    });
    if (yes) change([]);
  }

  function add(line: Omit<CartLine, 'key'>) {
    change(addLine(lines, line, crypto.randomUUID()));
  }

  function tap(item: MenuItem) {
    if (item.availability === 'sold_out') return;
    if (needsChoice(item)) setChoosing(item);
    else {
      const variant = item.variants[0];
      if (variant) {
        add({
          itemId: item.id,
          variantId: variant.id,
          quantity: 1,
          addonOptionIds: [],
          note: null,
        });
      }
    }
  }

  async function send() {
    if (!branch || !table || !pricing) return;
    setError(null);
    const body = takeOrderSchema.safeParse(
      takeOrderBody(lines, note, pricing.totalMinor, customer),
    );
    if (!body.success) {
      setCustomerErrors(zodErrors(body.error));
      setError('Check the customer and the dishes.');
      return;
    }
    setCustomerErrors({});
    setSending(true);
    attemptKey.current ??= crypto.randomUUID();
    try {
      const { order, waiter } = await api.post<{
        order: OrderDto;
        waiter: { membershipId: string; displayName: string } | null;
      }>(`/tenant/tables/${table.id}/orders`, body.data, {
        'Idempotency-Key': attemptKey.current,
      });
      setSent({ order, waiter: waiter?.displayName ?? null });
      setLines([]);
      setNote('');
      setCustomer(NO_CUSTOMER);
      attemptKey.current = null;
      data.refresh();
    } catch (e) {
      // Prices or the menu changed: show the menu as it is now, keep the basket.
      if (e instanceof ApiError && (e.status === 409 || e.status === 422)) {
        attemptKey.current = null;
        data.refresh();
      }
      setCustomerErrors(fieldErrors(e));
      setError(errorMessage(e));
    } finally {
      setSending(false);
    }
  }

  if (!can('order.create')) {
    return (
      <>
        <PageHeader title="Take order" />
        <Alert>Your role cannot take orders.</Alert>
      </>
    );
  }

  return (
    <>
      <PageHeader title="Take order">
        <RefreshButton of={data} label="Refresh menu" disabled={!branch} />
      </PageHeader>
      {picker}
      <LoadState of={data} />
      {branch && data.data && menu ? (
        <>
          <div className="toolbar">
            <SelectField
              label="Table"
              value={tableId}
              options={[['', 'Choose a table'], ...tables.map((t) => [t.id, t.label] as const)]}
              onChange={(e) => chooseTable(e.target.value)}
            />
          </div>
          {tables.length === 0 ? (
            <p className="empty">This outlet has no tables yet. Add them on Tables &amp; QR.</p>
          ) : null}
          <div className="pos">
            <section className="pos__menu" aria-labelledby="pos-menu-title">
              <h2 id="pos-menu-title" className="visually-hidden">
                Menu
              </h2>
              <label className="field pos__search">
                <span className="field__label">Find a dish</span>
                <input
                  type="search"
                  value={query}
                  placeholder="Name or category"
                  onChange={(e) => setQuery(e.target.value)}
                />
              </label>
              {findDishes(menu, query).map((c) => (
                <div key={c.id} className="pos__category">
                  <h3>{c.name}</h3>
                  <ul className="pos__dishes">
                    {c.items.map((item) => (
                      <li key={item.id}>
                        <button
                          type="button"
                          className="pos__dish"
                          disabled={item.availability === 'sold_out'}
                          onClick={() => tap(item)}
                          aria-label={`Add ${item.name}`}
                        >
                          <FoodMark type={item.foodType} />
                          <span className="pos__dish-name">{item.name}</span>
                          <span className="pos__dish-price">
                            {item.availability === 'sold_out'
                              ? 'Sold out'
                              : formatInr(Math.min(...item.variants.map((v) => v.priceMinor)))}
                            {item.variants.length > 1 ? '+' : ''}
                          </span>
                        </button>
                      </li>
                    ))}
                  </ul>
                </div>
              ))}
              {findDishes(menu, query).length === 0 ? (
                <p className="empty">No dish matches “{query}”.</p>
              ) : null}
              {lines.length > 0 ? (
                // Phones and tablets: the order sits below the whole menu, so a bar
                // stays at the foot of the screen to jump to it (hidden on wide screens).
                <a className="button primary pos__jump" href="#pos-ticket">
                  <span>Review order</span>
                  <span>
                    {dishCount(lines)} {dishCount(lines) === 1 ? 'dish' : 'dishes'}
                    {pricing ? ` · ${formatInr(pricing.totalMinor)}` : ''}
                  </span>
                </a>
              ) : null}
            </section>

            <section
              id="pos-ticket"
              className="pos__ticket card"
              aria-labelledby="pos-ticket-title"
            >
              <h2 id="pos-ticket-title">{table ? `Order for ${table.code}` : 'Order'}</h2>
              {sent ? (
                <div ref={sentNote} tabIndex={-1} className="pos__sent">
                  <Alert kind="success">
                    Order #{sent.order.number} for table {sent.order.table?.code} is sent to the
                    kitchen.{' '}
                    {sent.waiter
                      ? `${sent.waiter} is the table's waiter. `
                      : 'No waiter could be given this table: add a waiter to the outlet. '}
                    <Link to={`/orders?outlet=${branch.id}`}>See orders</Link>
                  </Alert>
                </div>
              ) : null}
              {lines.length === 0 ? (
                <p className="muted small">Tap a dish to add it.</p>
              ) : (
                <ul className="pos__lines" aria-label="Dishes in this order">
                  {lines.map((l) => {
                    const priced = price?.lines.get(l.key);
                    const problem = price?.problems.get(l.key);
                    const name = priced
                      ? `${priced.itemName}${priced.variantName !== 'Regular' ? ` (${priced.variantName})` : ''}`
                      : 'Dish no longer on the menu';
                    return (
                      <li key={l.key} className="pos__line">
                        <div>
                          <strong>{name}</strong>
                          {priced && priced.addons.length > 0 ? (
                            <span className="small muted">
                              {' '}
                              · {priced.addons.map((a) => a.name).join(', ')}
                            </span>
                          ) : null}
                          {l.note ? <span className="order__note">Note: {l.note}</span> : null}
                          {problem ? <span className="field__error">{problem}</span> : null}
                        </div>
                        <div className="pos__qty">
                          <button
                            type="button"
                            aria-label={`One less ${name}`}
                            onClick={() => change(setQuantity(lines, l.key, l.quantity - 1))}
                          >
                            −
                          </button>
                          <span aria-label={`${l.quantity} of ${name}`}>{l.quantity}</span>
                          <button
                            type="button"
                            aria-label={`One more ${name}`}
                            disabled={l.quantity >= ORDER_LINE_QUANTITY_MAX}
                            onClick={() => change(setQuantity(lines, l.key, l.quantity + 1))}
                          >
                            +
                          </button>
                        </div>
                        <span className="pos__amount">
                          {priced ? formatInr(priced.subtotalMinor) : '—'}
                        </span>
                      </li>
                    );
                  })}
                </ul>
              )}
              <OrderCustomer
                tableId={table?.id ?? null}
                version={sent?.order.number ?? 0}
                form={customer}
                errors={customerErrors}
                onChange={(update) => {
                  setCustomer(update);
                  setCustomerErrors({});
                  attemptKey.current = null;
                }}
              />
              <label className="field">
                <span className="field__label">Note for the kitchen (optional)</span>
                <input
                  value={note}
                  maxLength={ORDER_NOTE_MAX_LENGTH}
                  onChange={(e) => setNote(e.target.value)}
                />
              </label>
              {pricing ? (
                <dl className="pos__totals">
                  <dt>Items</dt>
                  <dd>{formatInr(pricing.subtotalMinor)}</dd>
                  <dt>{pricing.taxInclusive ? 'GST included' : 'GST'}</dt>
                  <dd>{formatInr(pricing.taxMinor)}</dd>
                  <dt>Total</dt>
                  <dd>
                    <strong>{formatInr(pricing.totalMinor)}</strong>
                  </dd>
                </dl>
              ) : null}
              {error ? <Alert>{error}</Alert> : null}
              {!table && lines.length > 0 ? (
                <p className="small muted">Choose the table to send the order.</p>
              ) : null}
              <button
                type="button"
                className="primary pos__send"
                disabled={!canSend}
                onClick={() => void send()}
              >
                {sending ? 'Sending…' : 'Send to kitchen'}
              </button>
              {lines.length > 0 ? (
                <button type="button" onClick={() => void clear()}>
                  Clear
                </button>
              ) : null}
            </section>
          </div>
          {choosing ? (
            <DishChooser
              menu={menu}
              item={choosing}
              onCancel={() => setChoosing(null)}
              onAdd={(line) => {
                add(line);
                setChoosing(null);
              }}
            />
          ) : null}
        </>
      ) : null}
    </>
  );
}

/** Size, add-ons, quantity and a note for one dish; checked with the server's own rules. */
function DishChooser({
  menu,
  item,
  onCancel,
  onAdd,
}: {
  menu: OutletMenuDto;
  item: MenuItem;
  onCancel: () => void;
  onAdd: (line: Omit<CartLine, 'key'>) => void;
}) {
  const [variantId, setVariantId] = useState(item.variants[0]?.id ?? '');
  const [addons, setAddons] = useState<string[]>([]);
  const [quantity, setQty] = useState(1);
  const [note, setNote] = useState('');
  const [tried, setTried] = useState(false);
  const formId = useId();
  const line = {
    itemId: item.id,
    variantId,
    quantity,
    addonOptionIds: addons,
    note: note.trim() === '' ? null : note.trim(),
  };
  const problem = choiceProblem(menu, line);

  function toggle(groupId: string, optionId: string, single: boolean) {
    const group = item.addonGroups.find((g) => g.id === groupId);
    const inGroup = new Set(group?.options.map((o) => o.id));
    setAddons((current) => {
      if (current.includes(optionId)) return current.filter((id) => id !== optionId);
      return single
        ? [...current.filter((id) => !inGroup.has(id)), optionId]
        : [...current, optionId];
    });
  }

  function submit(e: FormEvent) {
    e.preventDefault();
    setTried(true);
    if (!problem) onAdd(line);
  }

  return (
    <Dialog
      title={
        <>
          <FoodMark type={item.foodType} /> {item.name}
        </>
      }
      onClose={onCancel}
      footer={
        <>
          {/* Said beside the button: the group it is about may be scrolled away. */}
          {tried && problem ? (
            <p className="field__error" role="alert">
              {problem}
            </p>
          ) : null}
          <button type="button" onClick={onCancel}>
            Cancel
          </button>
          <button type="submit" form={formId} className="primary">
            Add to order
          </button>
        </>
      }
    >
      <form id={formId} className="pos-chooser" onSubmit={submit}>
        {item.variants.length > 1 ? (
          <fieldset className="pos-chooser__group">
            <legend>Size</legend>
            {item.variants.map((v) => (
              <label key={v.id} className="check">
                <input
                  type="radio"
                  name="variant"
                  checked={variantId === v.id}
                  onChange={() => setVariantId(v.id)}
                />
                {v.name} · {formatInr(v.priceMinor)}
              </label>
            ))}
          </fieldset>
        ) : null}
        {item.addonGroups
          .filter((g) => g.options.length > 0)
          .map((g) => {
            const single = g.maxSelect === 1;
            return (
              <fieldset key={g.id} className="pos-chooser__group">
                <legend>
                  {g.name}{' '}
                  <span className="small muted">
                    {g.minSelect === 0
                      ? `optional, up to ${g.maxSelect}`
                      : g.minSelect === g.maxSelect
                        ? `choose ${g.minSelect}`
                        : `choose ${g.minSelect}–${g.maxSelect}`}
                  </span>
                </legend>
                {g.options.map((o) => (
                  <label key={o.id} className="check">
                    <input
                      type={single ? 'radio' : 'checkbox'}
                      name={`group-${g.id}`}
                      checked={addons.includes(o.id)}
                      onChange={() => toggle(g.id, o.id, single)}
                    />
                    {o.name}
                    {o.priceMinor > 0 ? ` · +${formatInr(o.priceMinor)}` : ''}
                  </label>
                ))}
              </fieldset>
            );
          })}
        <div className="pos-chooser__row">
          <span className="field__label">Quantity</span>
          <div className="pos__qty">
            <button
              type="button"
              aria-label="One less"
              disabled={quantity <= 1}
              onClick={() => setQty((q) => Math.max(1, q - 1))}
            >
              −
            </button>
            <span>{quantity}</span>
            <button
              type="button"
              aria-label="One more"
              disabled={quantity >= ORDER_LINE_QUANTITY_MAX}
              onClick={() => setQty((q) => Math.min(ORDER_LINE_QUANTITY_MAX, q + 1))}
            >
              +
            </button>
          </div>
        </div>
        <label className="field">
          <span className="field__label">Note for this dish (optional)</span>
          <input
            value={note}
            maxLength={ORDER_LINE_NOTE_MAX_LENGTH}
            onChange={(e) => setNote(e.target.value)}
          />
        </label>
      </form>
    </Dialog>
  );
}

function dishCount(lines: readonly CartLine[]): number {
  return lines.reduce((sum, l) => sum + l.quantity, 0);
}
