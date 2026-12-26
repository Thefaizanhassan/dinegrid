import {
  PLAN_FEATURES,
  PLAN_LIMITS,
  updatePlanSchema,
  type PlanDto,
  type PlanFeature,
  type PlanLimit,
} from '@dinegrid/shared';
import { useRef, useState, type FormEvent } from 'react';
import { Link } from 'react-router';
import { Alert, PageHeader, TextArea, TextField, LoadState } from '../../components/ui';
import { api } from '../../lib/api';
import { formatDate, formatInr, inputToMinor, minorToInput } from '../../lib/format';
import { useSubmit } from '../../lib/forms';
import { useLoad } from '../../lib/hooks';
import { FEATURE_LABELS } from '../../lib/plans';
import { useUnsavedWork } from '../../lib/unsaved';
import { useNotice } from '../../components/Toast';

const LIMIT_LABELS: Record<PlanLimit, string> = {
  maxBranches: 'Outlets',
  maxStaff: 'Staff seats',
  maxTables: 'Tables',
  maxMonthlyOrders: 'Orders per month',
  maxStorageMb: 'Storage (MB)',
};
const PRICE_FIELDS = [
  ['priceMonthlyMinor', 'Monthly price (₹)'],
  ['priceQuarterlyMinor', 'Quarterly price (₹)'],
  ['priceYearlyMinor', 'Yearly price (₹)'],
] as const;

export function AdminPlansPage() {
  const load = useLoad((signal) => api.get<{ plans: PlanDto[] }>('/platform/plans', signal));
  const [editing, setEditing] = useState<string | null>(null);

  const plans = load.data?.plans ?? [];
  const editingPlan = plans.find((p) => p.id === editing);

  return (
    <>
      <PageHeader title="Plans" />
      <p className="muted page-intro">
        Changes apply to every restaurant on the plan straight away. Lowering a limit does not
        remove anything; it only stops new additions above it. A restaurant's own price or limits
        are set on its page.
      </p>
      <PlanRequests />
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
              <div className="plan-card__head">
                <h2>{plan.name}</h2>
                <span className="plan-card__code">{plan.code}</span>
              </div>
              <p className="plan-card__tags">
                <span className={`badge ${plan.isPublic ? 'badge--active' : 'badge--archived'}`}>
                  {plan.isPublic ? 'Offered at sign-up' : 'Hidden from sign-up'}
                </span>
                {plan.isPlaceholder ? (
                  <span className="badge badge--pending">Placeholder prices</span>
                ) : null}
              </p>
              <p className="plan-card__desc muted">{plan.description}</p>
              <p className="plan-card__price">
                <strong>{formatInr(plan.priceMonthlyMinor)}</strong> <span>/ month</span>
              </p>
              <p className="small muted plan-card__periods">
                {formatInr(plan.priceQuarterlyMinor)} / quarter · {formatInr(plan.priceYearlyMinor)}{' '}
                / year
              </p>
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
                  <li key={f}>{FEATURE_LABELS[f]}</li>
                ))}
              </ul>
              <button
                type="button"
                className="plan-card__edit"
                aria-label={`Edit ${plan.name}`}
                onClick={() => setEditing(plan.id)}
              >
                Edit plan
              </button>
            </li>
          ))}
        </ul>
      )}
    </>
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
    priceMonthlyMinor: minorToInput(plan.priceMonthlyMinor),
    priceQuarterlyMinor: minorToInput(plan.priceQuarterlyMinor),
    priceYearlyMinor: minorToInput(plan.priceYearlyMinor),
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
  const [priceErrors, setPriceErrors] = useState<Record<string, string>>({});
  const { busy, errors, message, submit } = useSubmit();

  async function onSubmit(event: FormEvent) {
    event.preventDefault();
    // Rupees are typed as text and converted to integer paise without floating point.
    const prices: Record<string, number> = {};
    const bad: Record<string, string> = {};
    for (const [key] of PRICE_FIELDS) {
      const minor = inputToMinor(values[key]);
      if (minor === null) bad[key] = 'Enter an amount like 999 or 999.50';
      else prices[key] = minor;
    }
    setPriceErrors(bad);
    if (Object.keys(bad).length > 0) return;
    const limits = Object.fromEntries(
      PLAN_LIMITS.map((l) => [l, values.limits[l].trim() === '' ? null : Number(values.limits[l])]),
    );
    const body = {
      name: values.name,
      description: values.description,
      ...prices,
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
      <h2>Edit {plan.name}</h2>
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
      <h3 className="form-subhead">Prices</h3>
      <div className="form-grid form-grid--3">
        {PRICE_FIELDS.map(([key, label]) => (
          <TextField
            key={key}
            label={label}
            inputMode="decimal"
            value={values[key]}
            error={priceErrors[key] ?? errors[key]}
            onChange={(e) => setValues({ ...values, [key]: e.target.value })}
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
            {FEATURE_LABELS[f]}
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
  billingPeriod: string;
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
    <section className="card" aria-labelledby="plan-requests-title">
      <h2 id="plan-requests-title">Waiting to move up a plan</h2>
      <ul className="plan-requests">
        {requests.map((r) => (
          <li key={r.id}>
            <Link to={`/admin/tenants/${r.tenantId}`}>{r.tenantName}</Link> asks for{' '}
            <strong>{r.planName}</strong>, billed {r.billingPeriod} ({formatDate(r.requestedAt)}
            {r.requestedByName ? `, ${r.requestedByName}` : ''}){r.note ? `: “${r.note}”` : ''}
          </li>
        ))}
      </ul>
    </section>
  );
}
