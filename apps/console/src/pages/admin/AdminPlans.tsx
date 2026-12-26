import {
  BILLING_PERIODS,
  discountedMinor,
  PLAN_DISCOUNT_KINDS,
  PLAN_FEATURES,
  PLAN_LIMITS,
  PLAN_PRICE_FIELD,
  planPriceFor,
  RELEASED_PLAN_FEATURES,
  updatePlanSchema,
  type BillingPeriod,
  type PlanDiscount,
  type PlanDiscountKind,
  type PlanDto,
  type PlanFeature,
  type PlanLimit,
} from '@dinegrid/shared';
import { useEffect, useRef, useState, type FormEvent } from 'react';
import { Link } from 'react-router';
import {
  Alert,
  LoadState,
  PageHeader,
  Section,
  SelectField,
  TextArea,
  TextField,
} from '../../components/ui';
import { WasPrice } from '../../components/WasPrice';
import { api } from '../../lib/api';
import { formatDate, formatInrShort, inputToMinor, minorToInput } from '../../lib/format';
import { useSubmit } from '../../lib/forms';
import { useLoad } from '../../lib/hooks';
import { discountText, FEATURE_LABELS, PERIOD_LABELS, PERIOD_UNIT } from '../../lib/plans';
import { priceValue } from '../../lib/subscription';
import { useUnsavedWork } from '../../lib/unsaved';
import { useNotice } from '../../components/Toast';

const LIMIT_LABELS: Record<PlanLimit, string> = {
  maxBranches: 'Outlets',
  maxStaff: 'Staff seats',
  maxTables: 'Tables',
  maxMonthlyOrders: 'Orders per month',
  maxStorageMb: 'Storage (MB)',
};
const DISCOUNT_LABELS: Record<PlanDiscountKind, string> = {
  percent: 'Percent off',
  amount: 'Amount off (₹)',
};

export function AdminPlansPage() {
  const load = useLoad((signal) => api.get<{ plans: PlanDto[] }>('/platform/plans', signal));
  const [editing, setEditing] = useState<string | null>(null);

  const plans = load.data?.plans ?? [];
  const editingPlan = plans.find((p) => p.id === editing);

  return (
    <>
      <PageHeader title="Plans and pricing" />
      {editingPlan ? null : (
        <>
          <p className="muted page-intro">
            Changes apply to every restaurant on the plan straight away. A discount shows on the
            public price list and lowers what restaurants on the plan pay; one with its own agreed
            price keeps that price. Lowering a limit removes nothing: it only stops new additions
            above it.
          </p>
          <PlanRequests />
        </>
      )}
      <LoadState of={load} />
      {editingPlan ? (
        <PlanForm
          key={editingPlan.id}
          plan={editingPlan}
          onCancel={() => setEditing(null)}
          onSaved={() => {
            setEditing(null);
            load.reload();
          }}
        />
      ) : (
        <ul className="plan-grid" aria-label="Plans">
          {plans.map((plan) => (
            <li key={plan.id} className="card plan-card" aria-label={plan.name}>
              <h2>{plan.name}</h2>
              <p className="plan-card__tags">
                <span className={`badge ${plan.isPublic ? 'badge--active' : 'badge--archived'}`}>
                  {plan.isPublic ? 'Offered at sign-up' : 'Hidden from sign-up'}
                </span>
                {plan.isPlaceholder ? (
                  <span className="badge badge--pending">Placeholder prices</span>
                ) : null}
              </p>
              <p className="plan-card__desc muted">{plan.description}</p>
              <ul className="plan-prices" aria-label={`${plan.name} prices`}>
                {BILLING_PERIODS.map((period) => {
                  const price = planPriceFor(plan, period);
                  return (
                    <li key={period}>
                      <span className="plan-prices__period">
                        {PERIOD_LABELS[period]}
                        {price.discount ? (
                          <span className="offer-tag">{discountText(price.discount)}</span>
                        ) : null}
                      </span>
                      <span className="plan-prices__amount">
                        {price.discount ? <WasPrice minor={price.listMinor} /> : null}
                        <strong>{formatInrShort(price.payableMinor)}</strong>
                      </span>
                    </li>
                  );
                })}
              </ul>
              <dl className="plan-card__limits">
                {PLAN_LIMITS.map((l) => (
                  <div key={l}>
                    <dt>{LIMIT_LABELS[l]}</dt>
                    <dd>{plan.limits[l]?.toLocaleString('en-IN') ?? 'Unlimited'}</dd>
                  </div>
                ))}
              </dl>
              <ul className="plan-card__features">
                {plan.features.map((f) => (
                  <li
                    key={f}
                    className={RELEASED_PLAN_FEATURES.includes(f) ? undefined : 'is-later'}
                  >
                    {FEATURE_LABELS[f]}
                    {RELEASED_PLAN_FEATURES.includes(f) ? null : (
                      <span className="muted"> (later)</span>
                    )}
                  </li>
                ))}
              </ul>
              <button
                type="button"
                className="plan-card__edit"
                aria-label={`Edit ${plan.name} plan and discounts`}
                onClick={() => setEditing(plan.id)}
              >
                Edit plan and discounts
              </button>
            </li>
          ))}
        </ul>
      )}
    </>
  );
}

type DiscountInput = { kind: PlanDiscountKind | 'none'; value: string };

function byPeriod<T>(value: (period: BillingPeriod) => T): Record<BillingPeriod, T> {
  return { monthly: value('monthly'), quarterly: value('quarterly'), yearly: value('yearly') };
}

function discountInput(d: PlanDiscount | undefined): DiscountInput {
  if (!d) return { kind: 'none', value: '' };
  return { kind: d.kind, value: d.kind === 'percent' ? `${d.value / 100}` : minorToInput(d.value) };
}

/** What was typed as a discount: null for none, undefined when it is not a number. */
function readDiscount({ kind, value }: DiscountInput): PlanDiscount | null | undefined {
  if (kind === 'none') return null;
  const n = priceValue(kind === 'percent' ? 'discount_percent' : 'discount_amount', value);
  return n === undefined || n === null ? undefined : { kind, value: n };
}

/** One billing period's price and discount, with what a restaurant then pays. */
function PeriodPrice(props: {
  period: BillingPeriod;
  price: string;
  discount: DiscountInput;
  priceError: string | undefined;
  discountError: string | undefined;
  onPrice: (price: string) => void;
  onDiscount: (discount: DiscountInput) => void;
}) {
  const { period, discount } = props;
  const list = inputToMinor(props.price);
  const typed = readDiscount(discount);
  const payable =
    list === null || typed === undefined || (typed?.kind === 'percent' && typed.value > 10_000)
      ? null
      : discountedMinor(list, typed);
  return (
    <fieldset className="price-card">
      <legend>{PERIOD_LABELS[period]}</legend>
      <TextField
        label="Price (₹)"
        inputMode="decimal"
        value={props.price}
        error={props.priceError}
        onChange={(e) => props.onPrice(e.target.value)}
      />
      <SelectField
        label="Discount"
        value={discount.kind}
        options={[
          ['none', 'No discount'],
          ...PLAN_DISCOUNT_KINDS.map((k) => [k, DISCOUNT_LABELS[k]] as const),
        ]}
        onChange={(e) =>
          props.onDiscount({ kind: e.target.value as DiscountInput['kind'], value: '' })
        }
      />
      {discount.kind !== 'none' ? (
        <TextField
          label={DISCOUNT_LABELS[discount.kind]}
          inputMode="decimal"
          autoComplete="off"
          value={discount.value}
          error={props.discountError}
          onChange={(e) => props.onDiscount({ ...discount, value: e.target.value })}
        />
      ) : null}
      <p className="price-card__pays" aria-live="polite">
        Restaurants pay{' '}
        {payable === null ? (
          '…'
        ) : (
          <>
            {typed && list !== null ? <WasPrice minor={list} /> : null}{' '}
            <strong>{formatInrShort(payable)}</strong> a {PERIOD_UNIT[period]}
          </>
        )}
      </p>
    </fieldset>
  );
}

function PlanForm({
  plan,
  onSaved,
  onCancel,
}: {
  plan: PlanDto;
  onSaved: () => void;
  onCancel: () => void;
}) {
  const [values, setValues] = useState({
    name: plan.name,
    description: plan.description,
    prices: byPeriod((p) => minorToInput(plan[PLAN_PRICE_FIELD[p]])),
    discounts: byPeriod((p) => discountInput(plan.discounts[p])),
    limits: Object.fromEntries(
      PLAN_LIMITS.map((l) => [l, plan.limits[l]?.toString() ?? '']),
    ) as Record<PlanLimit, string>,
    features: plan.features,
    isPublic: plan.isPublic,
    isPlaceholder: plan.isPlaceholder,
  });
  const start = useRef(values);
  useUnsavedWork(values !== start.current);
  const setNotice = useNotice();
  const [inputErrors, setInputErrors] = useState<Record<string, string>>({});
  const heading = useRef<HTMLHeadingElement>(null);
  // The form takes the place of the plans: start reading at its top.
  useEffect(() => {
    window.scrollTo(0, 0);
    heading.current?.focus();
  }, []);
  const { busy, errors, message, submit } = useSubmit();

  async function onSubmit(event: FormEvent) {
    event.preventDefault();
    // Rupees are typed as text and converted to integer paise without floating point.
    const prices: Record<string, number> = {};
    const discounts: Record<string, PlanDiscount | null> = {};
    const bad: Record<string, string> = {};
    for (const period of BILLING_PERIODS) {
      const field = PLAN_PRICE_FIELD[period];
      const price = inputToMinor(values.prices[period]);
      if (price === null) bad[field] = 'Enter an amount like 999 or 999.50';
      else prices[field] = price;
      const typed = values.discounts[period];
      const discount = readDiscount(typed);
      if (discount === undefined) {
        bad[`discounts.${period}.value`] =
          typed.kind === 'percent' ? 'Enter a percentage like 20' : 'Enter an amount like 500';
      } else discounts[period] = discount;
    }
    setInputErrors(bad);
    if (Object.keys(bad).length > 0) return;
    const limits = Object.fromEntries(
      PLAN_LIMITS.map((l) => [l, values.limits[l].trim() === '' ? null : Number(values.limits[l])]),
    );
    const body = {
      name: values.name,
      description: values.description,
      ...prices,
      discounts,
      limits,
      features: values.features,
      isPublic: values.isPublic,
      isPlaceholder: values.isPlaceholder,
    };
    await submit(updatePlanSchema, body, async (input) => {
      await api.patch(`/platform/plans/${plan.id}`, input);
      setNotice({ kind: 'success', text: `${values.name} saved.` });
      onSaved();
    });
  }

  function toggleFeature(f: PlanFeature, on: boolean) {
    setValues({
      ...values,
      features: on ? [...values.features, f] : values.features.filter((x) => x !== f),
    });
  }

  return (
    <form className="panel plan-form" onSubmit={onSubmit} noValidate>
      <h2 ref={heading} tabIndex={-1}>
        Edit {plan.name}
      </h2>
      <Alert>{message}</Alert>
      <h3 className="form-subhead">About</h3>
      <div className="form-grid">
        <TextField
          label="Name"
          value={values.name}
          error={errors.name}
          onChange={(e) => setValues({ ...values, name: e.target.value })}
        />
        <TextArea
          label="Description"
          rows={2}
          value={values.description}
          error={errors.description}
          onChange={(e) => setValues({ ...values, description: e.target.value })}
        />
      </div>
      <h3 className="form-subhead">Prices and discounts</h3>
      <p className="small muted">
        A discount applies until you take it off. Choose “No discount” to go back to the full price.
      </p>
      <div className="price-cards">
        {BILLING_PERIODS.map((period) => (
          <PeriodPrice
            key={period}
            period={period}
            price={values.prices[period]}
            discount={values.discounts[period]}
            priceError={inputErrors[PLAN_PRICE_FIELD[period]] ?? errors[PLAN_PRICE_FIELD[period]]}
            discountError={
              inputErrors[`discounts.${period}.value`] ?? errors[`discounts.${period}.value`]
            }
            onPrice={(price) =>
              setValues({ ...values, prices: { ...values.prices, [period]: price } })
            }
            onDiscount={(discount) =>
              setValues({ ...values, discounts: { ...values.discounts, [period]: discount } })
            }
          />
        ))}
      </div>
      <h3 className="form-subhead">Limits</h3>
      <p className="small muted">Leave a limit empty for unlimited.</p>
      <div className="form-grid form-grid--3">
        {PLAN_LIMITS.map((l) => (
          <TextField
            key={l}
            label={LIMIT_LABELS[l]}
            inputMode="numeric"
            placeholder="Unlimited"
            value={values.limits[l]}
            error={errors[`limits.${l}`]}
            onChange={(e) =>
              setValues({ ...values, limits: { ...values.limits, [l]: e.target.value } })
            }
          />
        ))}
      </div>
      <fieldset className="plan-form__features">
        <legend>Features</legend>
        {PLAN_FEATURES.map((f) => (
          <label key={f} className="check">
            <input
              type="checkbox"
              checked={values.features.includes(f)}
              onChange={(e) => toggleFeature(f, e.target.checked)}
            />
            <span>
              {FEATURE_LABELS[f]}
              {RELEASED_PLAN_FEATURES.includes(f) ? null : <span className="muted"> (later)</span>}
            </span>
          </label>
        ))}
      </fieldset>
      <label className="check">
        <input
          type="checkbox"
          checked={values.isPublic}
          onChange={(e) => setValues({ ...values, isPublic: e.target.checked })}
        />
        Offer at sign-up
      </label>
      <label className="check">
        <input
          type="checkbox"
          checked={values.isPlaceholder}
          onChange={(e) => setValues({ ...values, isPlaceholder: e.target.checked })}
        />
        Prices are placeholders
      </label>
      <div className="actions">
        <button type="submit" className="primary" disabled={busy}>
          {busy ? 'Saving…' : 'Save plan'}
        </button>
        <button type="button" onClick={onCancel} disabled={busy}>
          Cancel
        </button>
      </div>
    </form>
  );
}

type PendingRequest = {
  id: string;
  tenantId: string;
  tenantName: string;
  planName: string;
  billingPeriod: BillingPeriod;
  note: string | null;
  requestedAt: number;
  requestedByName: string | null;
};

/** Restaurants waiting to move up a plan (D-217); each is completed on its own page. */
function PlanRequests() {
  const load = useLoad((signal) =>
    api.get<{ requests: PendingRequest[] }>('/platform/plan-requests', signal),
  );
  if (load.error && !load.data) return <LoadState of={load} />;
  const requests = load.data?.requests ?? [];
  if (requests.length === 0) return null;
  return (
    <Section
      title="Waiting to move up a plan"
      description="Arrange payment, then complete the request on the restaurant’s page."
    >
      <ul className="row-list">
        {requests.map((r) => (
          <li key={r.id}>
            <div>
              <strong>{r.tenantName}</strong> asks for <strong>{r.planName}</strong>, billed{' '}
              {r.billingPeriod}
              <p className="small muted">
                {formatDate(r.requestedAt)}
                {r.requestedByName ? ` · ${r.requestedByName}` : ''}
                {r.note ? ` · “${r.note}”` : ''}
              </p>
            </div>
            <Link
              className="button small"
              to={`/admin/tenants/${r.tenantId}?tab=plan`}
              aria-label={`Review the request of ${r.tenantName}`}
            >
              Review
            </Link>
          </li>
        ))}
      </ul>
    </Section>
  );
}
