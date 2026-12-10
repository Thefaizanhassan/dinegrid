import {
  DEFAULT_SIGNUP_PLAN,
  registerRestaurantSchema,
  type PlanCode,
  type PlanDto,
} from '@dinegrid/shared';
import { useCallback, useEffect, useState, type FormEvent } from 'react';
import { Link, Navigate, useNavigate } from 'react-router';
import { Alert, TextField } from '../components/ui';
import { api } from '../lib/api';
import { formatInr } from '../lib/format';
import { useSubmit } from '../lib/forms';
import { useLoad } from '../lib/hooks';
import { CONSOLE_HOME } from '../lib/navigation';
import { useSession } from '../lib/session';
import { Turnstile, TURNSTILE_SITE_KEY } from '../lib/turnstile';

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
  const { me, refresh } = useSession();
  const navigate = useNavigate();
  const plans = useLoad((signal) => api.get<{ plans: PlanDto[] }>('/plans', signal));
  const [values, setValues] = useState({
    restaurantName: '',
    slug: '',
    ownerName: '',
    email: '',
    password: '',
    phone: '',
    planCode: DEFAULT_SIGNUP_PLAN as PlanCode,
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

  async function onSubmit(event: FormEvent) {
    event.preventDefault();
    if (TURNSTILE_SITE_KEY && !token) {
      setMessage('Please complete the security check.');
      return;
    }
    const body = {
      ...values,
      phone: values.phone.trim() || undefined,
      ...(token ? { turnstileToken: token } : {}),
    };
    await submit(registerRestaurantSchema, body, async (input) => {
      await api.post('/registration', input);
      await refresh();
      navigate(CONSOLE_HOME, { replace: true });
    });
  }

  const publicPlans = plans.data?.plans ?? [];
  return (
    <div className="auth-page">
      <form className="auth-card auth-card--wide" onSubmit={onSubmit} noValidate>
        <div className="brand">DineGrid</div>
        <h1>Register your restaurant</h1>
        <p className="muted">
          Your restaurant starts with a free trial. DineGrid reviews new restaurants before they go
          live.
        </p>
        <Alert>{message}</Alert>

        <fieldset className="plans">
          <legend>Plan</legend>
          {plans.error ? <Alert>{plans.error}</Alert> : null}
          {publicPlans.map((plan) => (
            <label
              key={plan.code}
              className={`plan-option${values.planCode === plan.code ? ' is-selected' : ''}`}
            >
              <input
                type="radio"
                name="planCode"
                value={plan.code}
                checked={values.planCode === plan.code}
                onChange={() => set('planCode', plan.code)}
              />
              <strong>{plan.name}</strong>
              <span>{formatInr(plan.priceMonthlyMinor)} / month</span>
              <span className="small">
                {plan.limits.maxBranches === null
                  ? 'Unlimited outlets'
                  : `${plan.limits.maxBranches} outlet(s)`}{' '}
                ·{' '}
                {plan.limits.maxStaff === null
                  ? 'unlimited staff'
                  : `${plan.limits.maxStaff} staff`}
              </span>
              {plan.isPlaceholder ? <span className="small muted">Indicative price</span> : null}
            </label>
          ))}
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
          label="Mobile (optional)"
          type="tel"
          autoComplete="tel"
          placeholder="+919876543210"
          value={values.phone}
          error={errors.phone}
          onChange={(e) => set('phone', e.target.value)}
        />
        <Turnstile onToken={onToken} />
        <button type="submit" className="primary" disabled={busy}>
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
