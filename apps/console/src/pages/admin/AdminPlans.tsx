import {
  PLAN_FEATURES,
  PLAN_LIMITS,
  updatePlanSchema,
  type PlanDto,
  type PlanFeature,
  type PlanLimit,
} from '@dinegrid/shared';
import { useState, type FormEvent } from 'react';
import { Alert, Loading, PageHeader, TextArea, TextField } from '../../components/ui';
import { api } from '../../lib/api';
import { formatInr, inputToMinor, minorToInput } from '../../lib/format';
import { useSubmit } from '../../lib/forms';
import { useLoad } from '../../lib/hooks';
import { FEATURE_LABELS } from '../../lib/plans';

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

  return (
    <>
      <PageHeader title="Plans" />
      <p className="small muted">
        Changes apply to every restaurant on the plan straight away. Lowering a limit does not
        remove anything; it only stops new additions above it.
      </p>
      {load.loading && !load.data ? <Loading /> : null}
      <Alert>{load.error}</Alert>
      {load.data?.plans.map((plan) =>
        editing === plan.id ? (
          <PlanForm
            key={plan.id}
            plan={plan}
            onCancel={() => setEditing(null)}
            onSaved={() => {
              setEditing(null);
              load.reload();
            }}
          />
        ) : (
          <section className="panel" key={plan.id}>
            <div className="page-header">
              <h2>
                {plan.name} <span className="small muted">({plan.code})</span>
              </h2>
              <button type="button" onClick={() => setEditing(plan.id)} disabled={editing !== null}>
                Edit
              </button>
            </div>
            <p>{plan.description}</p>
            <p>
              {formatInr(plan.priceMonthlyMinor)} / month · {formatInr(plan.priceQuarterlyMinor)} /
              quarter · {formatInr(plan.priceYearlyMinor)} / year
            </p>
            <p className="small">
              {PLAN_LIMITS.map((l) => `${LIMIT_LABELS[l]}: ${plan.limits[l] ?? 'unlimited'}`).join(
                ' · ',
              )}
            </p>
            <p className="small">
              {plan.isPublic ? 'Offered at sign-up' : 'Hidden from sign-up'}
              {plan.isPlaceholder ? ' · placeholder prices' : ''}
            </p>
          </section>
        ),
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
    <form className="panel" onSubmit={onSubmit} noValidate>
      <h2>Edit {plan.name}</h2>
      <Alert>{message}</Alert>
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
        {PLAN_LIMITS.map((l) => (
          <TextField
            key={l}
            label={LIMIT_LABELS[l]}
            inputMode="numeric"
            hint="Empty = unlimited"
            value={values.limits[l]}
            error={errors[`limits.${l}`]}
            onChange={(e) =>
              setValues({ ...values, limits: { ...values.limits, [l]: e.target.value } })
            }
          />
        ))}
      </div>
      <fieldset>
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
