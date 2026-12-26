import {
  BILLING_PERIODS,
  registerRestaurantSchema,
  TRIAL_DAYS,
  type BillingPeriod,
  type PlanCode,
  type PlanDto,
} from '@dinegrid/shared';
import { useCallback, useEffect, useState, type FormEvent } from 'react';
import { Link, Navigate, useNavigate, useSearchParams } from 'react-router';
import { KitchenDoodles } from '../components/KitchenDoodles';
import { Alert, TextField, Segmented } from '../components/ui';
import { api, ApiError } from '../lib/api';
import { formatInrShort } from '../lib/format';
import { useSubmit } from '../lib/forms';
import { useLoad } from '../lib/hooks';
import { CONSOLE_HOME } from '../lib/navigation';
import {
  chosenPlan,
  featureLines,
  limitLines,
  parsePeriod,
  parsePlanCode,
  PERIOD_LABELS,
  PERIOD_UNIT,
  planPrice,
  savingPercent,
} from '../lib/plans';
import { useSession } from '../lib/session';
import { Turnstile, TURNSTILE_SITE_KEY } from '../lib/turnstile';
import { useTitle } from '../lib/title';

type SlugCheck = { slug: string; available: boolean; message?: string };

function slugify(name: string) {
  return name
    .toLowerCase()
    .normalize('NFKD')
    .replace(/[^a-z0-9]+/g, '-')
    .replace(/^-+|-+$/g, '')
    .slice(0, 40);
}

export function RegisterPage() {
  useTitle('Register your restaurant');
  const { me, refresh } = useSession();
  const navigate = useNavigate();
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
  const [values, setValues] = useState({
    restaurantName: '',
    slug: '',
    ownerName: '',
    email: '',
    password: '',
    phone: '',
  });
  const [slugEdited, setSlugEdited] = useState(false);
  const [slugCheck, setSlugCheck] = useState<SlugCheck | null>(null);
  const [token, setToken] = useState<string | null>(null);
  const onToken = useCallback((t: string | null) => setToken(t), []);
  const { busy, errors, message, setMessage, submit } = useSubmit();

  // Ask the server whether the address is free, shortly after typing stops.
  useEffect(() => {
    const slug = values.slug.trim();
    if (slug.length < 3) {
      setSlugCheck(null);
      return;
    }
    const controller = new AbortController();
    const timer = setTimeout(() => {
      api
        .get<SlugCheck>(
          `/registration/slug-availability?slug=${encodeURIComponent(slug)}`,
          controller.signal,
        )
        .then(setSlugCheck)
        .catch(() => setSlugCheck(null));
    }, 400);
    return () => {
      clearTimeout(timer);
      controller.abort();
    };
  }, [values.slug]);

  if (me) return <Navigate to={CONSOLE_HOME} replace />;

  function set<K extends keyof typeof values>(key: K, value: (typeof values)[K]) {
    setValues((v) => {
      const next = { ...v, [key]: value };
      if (key === 'restaurantName' && !slugEdited) next.slug = slugify(String(value));
      return next;
    });
  }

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

  async function onSubmit(event: FormEvent) {
    event.preventDefault();
    if (!planCode) {
      setMessage('Choose a plan to start your free trial.');
      return;
    }
    if (TURNSTILE_SITE_KEY && !token) {
      setMessage('Please complete the security check.');
      return;
    }
    const body = {
      ...values,
      planCode,
      ...(token ? { turnstileToken: token } : {}),
    };
    await submit(registerRestaurantSchema, body, async (input) => {
      try {
        await api.post('/registration', input);
      } catch (error) {
        // The plan was taken off the price list meanwhile: show the current list.
        if (error instanceof ApiError && error.fields.some((f) => f.path === 'planCode'))
          plans.reload();
        throw error;
      }
      await refresh();
      navigate(CONSOLE_HOME, { replace: true });
    });
  }

  return (
    <div className="auth-page">
      <KitchenDoodles />
      <form className="auth-card auth-card--wide" onSubmit={onSubmit} noValidate>
        <div className="brand">DineGrid</div>
        <h1>Register your restaurant</h1>
        <p className="muted">
          Your restaurant starts with a free trial. DineGrid reviews new restaurants before they go
          live.
        </p>
        <Alert>{message}</Alert>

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
                  {formatInrShort(planPrice(p, period))} / {PERIOD_UNIT[period]}
                </span>
                <span className="small">
                  {outlets} · {staff}
                </span>
                {save > 0 ? <span className="small plan-option__save">Save {save}%</span> : null}
                {p.isPlaceholder ? <span className="small muted">Indicative price</span> : null}
              </label>
            );
          })}
          {errors.planCode ? (
            <p className="field__error plans__wide" role="alert">
              {errors.planCode}
            </p>
          ) : null}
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

        <TextField
          label="Restaurant name"
          value={values.restaurantName}
          error={errors.restaurantName}
          onChange={(e) => set('restaurantName', e.target.value)}
        />
        <TextField
          label="Restaurant address (used in links)"
          value={values.slug}
          error={errors.slug ?? (slugCheck && !slugCheck.available ? slugCheck.message : undefined)}
          hint={
            slugCheck?.available
              ? `${slugCheck.slug} is available`
              : 'Lower-case letters, digits and hyphens'
          }
          onChange={(e) => {
            setSlugEdited(true);
            set('slug', e.target.value);
          }}
        />
        <TextField
          label="Your name"
          autoComplete="name"
          value={values.ownerName}
          error={errors.ownerName}
          onChange={(e) => set('ownerName', e.target.value)}
        />
        <TextField
          label="Email"
          type="email"
          autoComplete="email"
          value={values.email}
          error={errors.email}
          onChange={(e) => set('email', e.target.value)}
        />
        <TextField
          label="Password"
          type="password"
          autoComplete="new-password"
          value={values.password}
          error={errors.password}
          hint="At least 10 characters"
          onChange={(e) => set('password', e.target.value)}
        />
        <TextField
          label="Mobile number"
          type="tel"
          autoComplete="tel"
          required
          placeholder="+91 98765 43210"
          hint="With country code; a 10-digit Indian number gets +91"
          value={values.phone}
          error={errors.phone}
          onChange={(e) => set('phone', e.target.value)}
        />
        <Turnstile onToken={onToken} />
        {plan ? (
          <p className="plan-confirm">
            You are starting a {TRIAL_DAYS}-day free trial of <strong>{plan.name}</strong>. No
            payment now; you choose monthly, quarterly or yearly billing when the trial ends.
          </p>
        ) : null}
        <p className="small muted">
          By creating a restaurant you agree to the{' '}
          <Link to="/legal/terms" target="_blank">
            Terms of Service
          </Link>
          ,{' '}
          <Link to="/legal/acceptable-use" target="_blank">
            Acceptable Use Policy
          </Link>{' '}
          and{' '}
          <Link to="/legal/data-security" target="_blank">
            Data Processing and Security
          </Link>{' '}
          terms, and have read the{' '}
          <Link to="/legal/privacy" target="_blank">
            Privacy Policy
          </Link>
          .
        </p>
        <button type="submit" className="primary" disabled={busy || !plan}>
          {busy ? 'Creating…' : 'Create restaurant'}
        </button>
        <p className="small">
          Already registered? <Link to="/login">Sign in</Link>
        </p>
        <p className="small">
          <Link to="/">← Back to the DineGrid home page</Link>
        </p>
      </form>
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
