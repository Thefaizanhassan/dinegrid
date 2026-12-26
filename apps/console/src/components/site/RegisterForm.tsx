import { registerRestaurantSchema, TRIAL_DAYS, type PlanDto } from '@dinegrid/shared';
import { useCallback, useEffect, useRef, useState, type FormEvent, type ReactNode } from 'react';
import { Link, useNavigate } from 'react-router';
import { Alert, TextField } from '../ui';
import { api, ApiError } from '../../lib/api';
import { useSubmit } from '../../lib/forms';
import { CONSOLE_HOME } from '../../lib/navigation';
import { slugify } from '../../lib/slug';
import { useSession } from '../../lib/session';
import { Turnstile, TURNSTILE_SITE_KEY } from '../../lib/turnstile';

type SlugCheck = { slug: string; available: boolean; message?: string };

/**
 * The one registration form, on `/register` and in the footer of the public pages: the same
 * fields, checks, messages and request in both places. Whoever shows it brings the way to
 * choose a plan, as `children`.
 */
export function RegisterForm({
  plan,
  onPlanGone,
  className,
  label,
  intro,
  children,
  after,
}: {
  plan: PlanDto | null;
  /** The chosen plan was taken off the price list meanwhile: load the list again. */
  onPlanGone: () => void;
  className: string;
  /** Names the form where no heading inside it does. */
  label?: string;
  intro: ReactNode;
  children: ReactNode;
  after?: ReactNode;
}) {
  const { refresh } = useSession();
  const navigate = useNavigate();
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
  // The security check loads once someone starts to fill in the form, not on every public page.
  const [started, setStarted] = useState(false);
  // Cloudflare accepts each answer once, so a refused request needs a new one.
  const [attempt, setAttempt] = useState(0);
  const { busy, errors, message, setMessage, submit } = useSubmit();

  // The button is at the end of a long form: bring what is wrong into view.
  const form = useRef<HTMLFormElement>(null);
  useEffect(() => {
    if (Object.keys(errors).length)
      form.current?.querySelector<HTMLElement>('[aria-invalid="true"]')?.focus();
    else if (message)
      form.current?.querySelector('[role="alert"]')?.scrollIntoView({ block: 'nearest' });
  }, [errors, message]);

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

  function set<K extends keyof typeof values>(key: K, value: (typeof values)[K]) {
    setValues((v) => {
      const next = { ...v, [key]: value };
      if (key === 'restaurantName' && !slugEdited) next.slug = slugify(String(value));
      return next;
    });
  }

  async function onSubmit(event: FormEvent) {
    event.preventDefault();
    if (!plan) {
      setMessage('Choose a plan to start your free trial.');
      return;
    }
    const body = {
      ...values,
      planCode: plan.code,
      ...(token ? { turnstileToken: token } : {}),
    };
    // Wrong fields are named first; the security check is the last thing asked for.
    if (TURNSTILE_SITE_KEY && !token && registerRestaurantSchema.safeParse(body).success) {
      setMessage('Please complete the security check.');
      return;
    }
    await submit(registerRestaurantSchema, body, async (input) => {
      try {
        await api.post('/registration', input);
      } catch (error) {
        // The plan was taken off the price list meanwhile: show the current list.
        if (error instanceof ApiError && error.fields.some((f) => f.path === 'planCode'))
          onPlanGone();
        setToken(null);
        // What the server just said about the address counts, not the earlier check.
        setSlugCheck(null);
        setAttempt((n) => n + 1);
        throw error;
      }
      await refresh();
      navigate(CONSOLE_HOME, { replace: true });
    });
  }

  return (
    <form
      ref={form}
      className={className}
      aria-label={label}
      onSubmit={onSubmit}
      onFocus={() => setStarted(true)}
      noValidate
    >
      {intro}
      <Alert>{message}</Alert>
      {children}
      {errors.planCode ? (
        <p className="field__error" role="alert">
          {errors.planCode}
        </p>
      ) : null}

      <TextField
        label="Restaurant name"
        value={values.restaurantName}
        error={errors.restaurantName}
        onChange={(e) => set('restaurantName', e.target.value)}
      />
      <TextField
        label="Restaurant address (used in links)"
        value={values.slug}
        error={slugCheck ? (slugCheck.available ? undefined : slugCheck.message) : errors.slug}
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
      {started ? <Turnstile key={attempt} onToken={onToken} /> : null}
      {plan ? (
        <p className="plan-confirm">
          You are starting a {TRIAL_DAYS}-day free trial of <strong>{plan.name}</strong>. No payment
          now; you choose monthly, quarterly or yearly billing when the trial ends.
        </p>
      ) : null}
      <p className="small muted register-terms">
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
      {after}
    </form>
  );
}
