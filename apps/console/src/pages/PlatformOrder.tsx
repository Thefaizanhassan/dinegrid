import {
  FOOD_TYPES,
  FULFILMENT_LABELS,
  FULFILMENT_TYPES,
  ORDER_SOURCE_LABELS,
  PLATFORM_PAYMENT_LABELS,
  PLATFORM_PAYMENT_STATUSES,
  PLATFORM_SOURCES,
  platformTotals,
  type CaptureOrderInput,
  type FoodType,
  type Fulfilment,
  type OrderDto,
  type OutletMenuDto,
  type PlatformPaymentStatus,
  type PlatformSource,
} from '@dinegrid/shared';
import { useMemo, useEffect, useRef, useState } from 'react';
import { Link } from 'react-router';
import { useOutlet } from '../components/OutletPicker';
import { Alert, PageHeader, SelectField, TextArea, TextField, LoadState } from '../components/ui';
import { api, ApiError, errorMessage } from '../lib/api';
import { paiseFrom } from '../lib/channels';
import { formatInr } from '../lib/format';
import { useLoad } from '../lib/hooks';
import { FOOD_TYPE_LABELS } from '../lib/menu';
import { useSession } from '../lib/session';
import { useUnsavedWork } from '../lib/unsaved';

/** One dish as staff type it: the menu dish it is (or none), and what the platform charged. */
type Line = {
  key: string;
  /** `itemId:variantId`, or '' for a dish not on the menu. */
  dish: string;
  name: string;
  foodType: FoodType;
  quantity: string;
  price: string;
  addons: string;
  note: string;
};

const blankLine = (): Line => ({
  key: crypto.randomUUID(),
  dish: '',
  name: '',
  foodType: 'veg',
  quantity: '1',
  price: '',
  addons: '',
  note: '',
});

/**
 * Staff type in an order taken on Zomato, Swiggy or another platform's own tablet or app
 * (D-215), so it reaches the kitchen like every other order. Dishes keep the platform's
 * name and price; matching one to the menu sends it to its station. The amounts must add
 * up to the total the platform shows. The same platform order id is never recorded twice.
 */
export function PlatformOrderPage() {
  const { branch, picker } = useOutlet();
  const { can } = useSession();
  const allowed = can('order.external.capture');
  const menu = useLoad(
    async (signal) =>
      branch
        ? (await api.get<{ menu: OutletMenuDto }>(`/tenant/branches/${branch.id}/menu`, signal))
            .menu
        : null,
    [branch?.id],
    { of: branch?.id },
  );
  const [source, setSource] = useState<PlatformSource>('zomato');
  const [otherName, setOtherName] = useState('');
  const [externalId, setExternalId] = useState('');
  const [fulfilment, setFulfilment] = useState<Fulfilment>('delivery');
  const [customerName, setCustomerName] = useState('');
  const [customerPhone, setCustomerPhone] = useState('');
  const [lines, setLines] = useState<Line[]>([blankLine()]);
  const [tax, setTax] = useState('');
  const [packaging, setPackaging] = useState('');
  const [delivery, setDelivery] = useState('');
  const [discount, setDiscount] = useState('');
  const [total, setTotal] = useState('');
  const [payment, setPayment] = useState<PlatformPaymentStatus>('paid_online');
  const [paymentMethod, setPaymentMethod] = useState('');
  const [note, setNote] = useState('');
  const [staffNote, setStaffNote] = useState('');
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [saved, setSaved] = useState<OrderDto | null>(null);
  const attemptKey = useRef<string | null>(null);
  // The form is long and sent from its end: go to where it says the order was sent.
  const sentNote = useRef<HTMLDivElement>(null);
  useEffect(() => {
    if (!saved) return;
    window.scrollTo({ top: 0 });
    sentNote.current?.focus({ preventScroll: true });
  }, [saved]);
  useUnsavedWork(
    [externalId, customerName, customerPhone, total, note, staffNote].some((v) => v !== '') ||
      lines.some((l) => l.dish !== '' || l.name !== '' || l.price !== ''),
  );

  const dishes = useMemo(
    () =>
      (menu.data?.categories ?? []).flatMap((c) =>
        c.items.flatMap((item) =>
          item.variants.map((v) => ({
            value: `${item.id}:${v.id}`,
            label: `${item.name}${item.variants.length > 1 ? ` (${v.name})` : ''}`,
            name: item.name,
            foodType: item.foodType,
            priceMinor: v.priceMinor,
          })),
        ),
      ),
    [menu.data],
  );

  const amounts = {
    tax: paiseFrom(tax),
    packaging: paiseFrom(packaging),
    delivery: paiseFrom(delivery),
    discount: paiseFrom(discount),
    total: total.trim() === '' ? null : paiseFrom(total),
  };
  const parsedLines = lines.map((l) => ({
    quantity: Number.parseInt(l.quantity, 10),
    unitPriceMinor: paiseFrom(l.price),
  }));
  const linesOk = parsedLines.every(
    (l) => Number.isInteger(l.quantity) && l.quantity >= 1 && l.unitPriceMinor !== null,
  );
  const addsUp =
    linesOk &&
    amounts.tax !== null &&
    amounts.packaging !== null &&
    amounts.delivery !== null &&
    amounts.discount !== null
      ? platformTotals({
          lines: parsedLines.map((l) => ({
            quantity: l.quantity,
            unitPriceMinor: l.unitPriceMinor ?? 0,
          })),
          taxMinor: amounts.tax,
          discountMinor: amounts.discount,
          deliveryChargeMinor: amounts.delivery,
          packagingChargeMinor: amounts.packaging,
        }).totalMinor
      : null;

  function change(key: string, patch: Partial<Line>) {
    setLines((ls) => ls.map((l) => (l.key === key ? { ...l, ...patch } : l)));
  }

  function chooseDish(line: Line, value: string) {
    const dish = dishes.find((d) => d.value === value);
    change(line.key, {
      dish: value,
      ...(dish
        ? {
            name: line.name.trim() === '' ? dish.name : line.name,
            foodType: dish.foodType,
            price: line.price.trim() === '' ? String(dish.priceMinor / 100) : line.price,
          }
        : {}),
    });
  }

  async function submit() {
    if (!branch) return;
    setError(null);
    if (!linesOk || addsUp === null || amounts.total === null) {
      setError('Check the quantities and amounts: use numbers like 249 or 249.50.');
      return;
    }
    const input: CaptureOrderInput = {
      branchId: branch.id,
      source,
      platformName: source === 'other' ? otherName : null,
      externalOrderId: externalId,
      fulfilment,
      customerName,
      customerPhone,
      lines: lines.map((l, i) => {
        const [itemId, variantId] = l.dish ? l.dish.split(':') : [];
        return {
          itemId: itemId ?? null,
          variantId: variantId ?? null,
          name: l.name,
          foodType: l.dish ? null : l.foodType,
          quantity: parsedLines[i]?.quantity ?? 1,
          unitPriceMinor: parsedLines[i]?.unitPriceMinor ?? 0,
          modifiers: l.addons
            .split(',')
            .map((a) => a.trim())
            .filter(Boolean)
            .map((name) => ({ name, priceMinor: 0 })),
          note: l.note,
        };
      }),
      taxMinor: amounts.tax ?? 0,
      packagingChargeMinor: amounts.packaging ?? 0,
      deliveryChargeMinor: amounts.delivery ?? 0,
      discountMinor: amounts.discount ?? 0,
      totalMinor: amounts.total,
      paymentStatus: payment,
      paymentMethod,
      note,
      staffNote,
    };
    attemptKey.current ??= crypto.randomUUID();
    setBusy(true);
    try {
      const res = await api.post<{ order: OrderDto }>('/tenant/orders/platform', input, {
        'Idempotency-Key': attemptKey.current,
      });
      setSaved(res.order);
      attemptKey.current = null;
      setExternalId('');
      setCustomerName('');
      setCustomerPhone('');
      setLines([blankLine()]);
      setTax('');
      setPackaging('');
      setDelivery('');
      setDiscount('');
      setTotal('');
      setNote('');
      setStaffNote('');
      setPaymentMethod('');
    } catch (e) {
      // A refused order may be sent again once corrected: a new attempt, a new key.
      if (e instanceof ApiError && e.status < 500) attemptKey.current = null;
      setError(errorMessage(e));
    } finally {
      setBusy(false);
    }
  }

  if (!allowed) {
    return (
      <>
        <PageHeader title="Record platform order" />
        <Alert>Your role cannot record orders from food ordering platforms.</Alert>
      </>
    );
  }

  return (
    <>
      <PageHeader title="Record platform order">
        <Link className="button" to={branch ? `/orders?outlet=${branch.id}` : '/orders'}>
          Orders
        </Link>
      </PageHeader>
      <p className="muted">
        For an order taken on the Zomato, Swiggy or another platform’s own tablet or app. It goes
        straight to the kitchen, marked with the platform. DineGrid does not bill or take payment
        for it.
      </p>
      {picker}
      {saved ? (
        <div ref={sentNote} tabIndex={-1}>
          <Alert kind="success">
            Order #{saved.number} ({saved.platform?.name} {saved.platform?.externalOrderId}) is sent
            to the kitchen. <Link to={`/orders?outlet=${saved.branchId}`}>See orders</Link>
          </Alert>
        </div>
      ) : null}
      <LoadState of={menu} />
      {branch ? (
        <form
          className="card form platform-order"
          onSubmit={(e) => {
            e.preventDefault();
            void submit();
          }}
        >
          <fieldset className="form-grid">
            <legend>The platform order</legend>
            <SelectField
              label="Platform"
              value={source}
              onChange={(e) => setSource(e.target.value as PlatformSource)}
              options={PLATFORM_SOURCES.map((s) => [s, ORDER_SOURCE_LABELS[s]] as const)}
            />
            {source === 'other' ? (
              <TextField
                label="Platform name"
                value={otherName}
                required
                maxLength={40}
                onChange={(e) => setOtherName(e.target.value)}
              />
            ) : null}
            <TextField
              label="Platform order id"
              hint="As the platform shows it, e.g. 7842913015"
              value={externalId}
              required
              maxLength={64}
              autoComplete="off"
              onChange={(e) => setExternalId(e.target.value)}
            />
            <SelectField
              label="Type"
              value={fulfilment}
              onChange={(e) => setFulfilment(e.target.value as Fulfilment)}
              options={FULFILMENT_TYPES.map((f) => [f, FULFILMENT_LABELS[f]] as const)}
            />
            <TextField
              label="Customer name (optional)"
              value={customerName}
              maxLength={80}
              autoComplete="off"
              onChange={(e) => setCustomerName(e.target.value)}
            />
            <TextField
              label="Customer phone (optional)"
              value={customerPhone}
              maxLength={20}
              inputMode="tel"
              autoComplete="off"
              onChange={(e) => setCustomerPhone(e.target.value)}
            />
          </fieldset>

          <fieldset>
            <legend>Dishes</legend>
            <ol className="platform-lines">
              {lines.map((l, index) => (
                <li key={l.key} className="platform-line">
                  <SelectField
                    label={`Dish ${index + 1} on your menu`}
                    value={l.dish}
                    onChange={(e) => chooseDish(l, e.target.value)}
                    options={[
                      ['', 'Not on my menu'],
                      ...dishes.map((d) => [d.value, d.label] as const),
                    ]}
                  />
                  <TextField
                    label="Name on the platform"
                    value={l.name}
                    required
                    maxLength={120}
                    onChange={(e) => change(l.key, { name: e.target.value })}
                  />
                  {l.dish === '' ? (
                    <SelectField
                      label="Food type"
                      value={l.foodType}
                      onChange={(e) => change(l.key, { foodType: e.target.value as FoodType })}
                      options={FOOD_TYPES.map((f) => [f, FOOD_TYPE_LABELS[f]] as const)}
                    />
                  ) : null}
                  <TextField
                    label="Quantity"
                    value={l.quantity}
                    required
                    inputMode="numeric"
                    onChange={(e) => change(l.key, { quantity: e.target.value })}
                  />
                  <TextField
                    label="Price of one (₹)"
                    hint="What the platform charged, add-ons included"
                    value={l.price}
                    required
                    inputMode="decimal"
                    onChange={(e) => change(l.key, { price: e.target.value })}
                  />
                  <TextField
                    label="Add-ons (optional)"
                    hint="Separate with commas"
                    value={l.addons}
                    onChange={(e) => change(l.key, { addons: e.target.value })}
                  />
                  <TextField
                    label="Instruction (optional)"
                    value={l.note}
                    maxLength={100}
                    onChange={(e) => change(l.key, { note: e.target.value })}
                  />
                  {lines.length > 1 ? (
                    <button
                      type="button"
                      className="link"
                      onClick={() => setLines((ls) => ls.filter((x) => x.key !== l.key))}
                    >
                      Remove dish {index + 1}
                    </button>
                  ) : null}
                </li>
              ))}
            </ol>
            <button type="button" onClick={() => setLines((ls) => [...ls, blankLine()])}>
              Add a dish
            </button>
          </fieldset>

          <fieldset className="form-grid">
            <legend>Amounts, as the platform shows them</legend>
            <TextField
              label="Tax (₹)"
              value={tax}
              inputMode="decimal"
              onChange={(e) => setTax(e.target.value)}
            />
            <TextField
              label="Packaging (₹)"
              value={packaging}
              inputMode="decimal"
              onChange={(e) => setPackaging(e.target.value)}
            />
            <TextField
              label="Delivery charge (₹)"
              value={delivery}
              inputMode="decimal"
              onChange={(e) => setDelivery(e.target.value)}
            />
            <TextField
              label="Discount (₹)"
              value={discount}
              inputMode="decimal"
              onChange={(e) => setDiscount(e.target.value)}
            />
            <TextField
              label="Total (₹)"
              value={total}
              required
              inputMode="decimal"
              hint={
                addsUp !== null ? `The amounts above add up to ${formatInr(addsUp)}` : undefined
              }
              onChange={(e) => setTotal(e.target.value)}
            />
            <SelectField
              label="Payment"
              value={payment}
              onChange={(e) => setPayment(e.target.value as PlatformPaymentStatus)}
              options={PLATFORM_PAYMENT_STATUSES.map(
                (s) => [s, PLATFORM_PAYMENT_LABELS[s]] as const,
              )}
            />
            <TextField
              label="Payment method (optional)"
              hint="As reported, e.g. UPI"
              value={paymentMethod}
              maxLength={40}
              onChange={(e) => setPaymentMethod(e.target.value)}
            />
          </fieldset>

          <TextArea
            label="Customer instructions (optional)"
            value={note}
            maxLength={200}
            onChange={(e) => setNote(e.target.value)}
          />
          <TextArea
            label="Note for staff (optional)"
            hint="Never shown to the customer"
            value={staffNote}
            maxLength={200}
            onChange={(e) => setStaffNote(e.target.value)}
          />
          {error ? <Alert>{error}</Alert> : null}
          <div className="form__actions">
            <button type="submit" className="primary" disabled={busy}>
              {busy ? 'Sending…' : 'Send to kitchen'}
            </button>
          </div>
        </form>
      ) : null}
    </>
  );
}
