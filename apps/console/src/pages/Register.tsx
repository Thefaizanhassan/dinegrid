import {
  BILLING_PERIODS,
  planPriceFor,
  type BillingPeriod,
  type PlanCode,
  type PlanDto,
} from '@dinegrid/shared';
import { useState } from 'react';
import { Link, Navigate, useSearchParams } from 'react-router';
import { KitchenDoodles } from '../components/KitchenDoodles';
import { RegisterForm } from '../components/site/RegisterForm';
import { Alert, Segmented } from '../components/ui';
import { WasPrice } from '../components/WasPrice';
import { api } from '../lib/api';
import { formatInrShort } from '../lib/format';
import { useLoad } from '../lib/hooks';
import { CONSOLE_HOME } from '../lib/navigation';
import {
  chosenPlan,
  discountText,
  featureLines,
  limitLines,
  parsePeriod,
  parsePlanCode,
  PERIOD_LABELS,
  PERIOD_UNIT,
  savingPercent,
} from '../lib/plans';
import { useSession } from '../lib/session';
import { useTitle } from '../lib/title';

export function RegisterPage() {
  useTitle('Register your restaurant');
  const { me } = useSession();
  const plans = useLoad((signal) => api.get<{ plans: PlanDto[] }>('/plans', signal));
  // The plan and billing period live in the address (`?plan=professional&period=yearly`),
  // so a choice made on the home page's price list arrives here, and survives a reload or
  // going back. Only plans the API offers can be chosen.
  // The choice is also kept in state so the radio changes at once (the address updates a
  // moment later).
  const [params, setParams] = useSearchParams();
  const [picked, setPicked] = useState(() => parsePlanCode(params.get('plan')));
  const [period, setPeriod] = useState(() => parsePeriod(params.get('period')));
  const publicPlans = plans.data?.plans ?? [];
  const planCode = chosenPlan(publicPlans, picked);
  const plan = publicPlans.find((p) => p.code === planCode) ?? null;

  if (me) return <Navigate to={CONSOLE_HOME} replace />;

  function choose(next: { plan?: PlanCode; period?: BillingPeriod }) {
    if (next.plan) setPicked(next.plan);
    if (next.period) setPeriod(next.period);
    const p = new URLSearchParams(params);
    if (next.plan) p.set('plan', next.plan);
    if (next.period) {
      if (next.period === 'monthly') p.delete('period');
      else p.set('period', next.period);
    }
    setParams(p, { replace: true });
  }

  return (
    <div className="auth-page">
      <KitchenDoodles />
      <RegisterForm
        plan={plan}
        onPlanGone={plans.reload}
        className="auth-card auth-card--wide"
        intro={
          <>
            <div className="brand">DineGrid</div>
            <h1>Register your restaurant</h1>
            <p className="muted">
              Your restaurant starts with a free trial. DineGrid reviews new restaurants before they
              go live.
            </p>
          </>
        }
        after={
          <>
            <p className="small">
              Already registered? <Link to="/login">Sign in</Link>
            </p>
            <p className="small">
              <Link to="/">← Back to the DineGrid home page</Link>
            </p>
          </>
        }
      >
        <fieldset className="plans" aria-describedby={plan ? 'plan-summary' : undefined}>
          <legend>Plan</legend>
          <div className="plans__period">
            <Segmented
              label="Show prices"
              options={BILLING_PERIODS.map((p) => [p, PERIOD_LABELS[p]] as const)}
              value={period}
              onChange={(p) => choose({ period: p })}
            />
          </div>
          {plans.loading && !plans.data ? <PlansOutline /> : null}
          {plans.error ? (
            <div className="plans__error">
              <Alert>The plans could not be loaded. {plans.error}</Alert>
              <button type="button" onClick={plans.reload}>
                Try again
              </button>
            </div>
          ) : null}
          {plans.data && publicPlans.length === 0 ? (
            <Alert kind="warning">No plan is open for sign-up right now. Please try later.</Alert>
          ) : null}
          {publicPlans.map((p) => {
            const save = savingPercent(p, period);
            const price = planPriceFor(p, period);
            const [outlets, staff] = limitLines(p);
            return (
              <label
                key={p.code}
                className={`plan-option${planCode === p.code ? ' is-selected' : ''}`}
              >
                <input
                  type="radio"
                  name="planCode"
                  value={p.code}
                  checked={planCode === p.code}
                  onChange={() => choose({ plan: p.code })}
                />
                <strong>{p.name}</strong>
                <span>
                  {price.discount ? <WasPrice minor={price.listMinor} /> : null}{' '}
                  {formatInrShort(price.payableMinor)} / {PERIOD_UNIT[period]}
                </span>
                <span className="small">
                  {outlets} · {staff}
                </span>
                {price.discount ? (
                  <span className="small plan-option__save">{discountText(price.discount)}</span>
                ) : save > 0 ? (
                  <span className="small plan-option__save">Save {save}%</span>
                ) : null}
                {p.isPlaceholder ? <span className="small muted">Indicative price</span> : null}
              </label>
            );
          })}
          {plan ? (
            <div className="plan-summary plans__wide" id="plan-summary">
              <p>
                <strong>{plan.name}</strong>: {plan.description}
              </p>
              <ul className="plan-summary__list">
                {limitLines(plan).map((line) => (
                  <li key={line}>{line}</li>
                ))}
                {featureLines(plan)
                  .filter((f) => f.included)
                  .map((f) => (
                    <li key={f.feature}>
                      {f.label}
                      {f.released ? null : <span className="muted"> (later)</span>}
                    </li>
                  ))}
              </ul>
            </div>
          ) : null}
        </fieldset>
      </RegisterForm>
    </div>
  );
}

/** Holds the place of the plans while they load, so the fields below do not move. */
function PlansOutline() {
  return (
    <>
      <p className="visually-hidden" role="status">
        Loading plans…
      </p>
      {[1, 2, 3].map((n) => (
        <div key={n} className="plans__outline skeleton" aria-hidden="true" />
      ))}
      <div className="plans__outline plans__outline--summary skeleton" aria-hidden="true" />
    </>
  );
}
