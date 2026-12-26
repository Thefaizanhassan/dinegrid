import { loginSchema, TRIAL_DAYS } from '@dinegrid/shared';
import { useState, type FormEvent } from 'react';
import { Link, Navigate, useNavigate, useSearchParams } from 'react-router';
import { KitchenDoodles } from '../components/KitchenDoodles';
import { Alert, TextField } from '../components/ui';
import { api } from '../lib/api';
import { useSubmit } from '../lib/forms';
import { homeFor, safeNext } from '../lib/navigation';
import { useSession } from '../lib/session';
import { useTitle } from '../lib/title';

export function LoginPage() {
  useTitle('Sign in');
  const { me, refresh } = useSession();
  const navigate = useNavigate();
  const [params] = useSearchParams();
  const next = safeNext(params.get('next'));
  const [values, setValues] = useState({ email: '', password: '' });
  const { busy, errors, message, submit } = useSubmit();

  if (me) return <Navigate to={homeFor(me, next)} replace />;

  async function onSubmit(event: FormEvent) {
    event.preventDefault();
    await submit(loginSchema, values, async (input) => {
      await api.post('/auth/login', input);
      const fresh = await refresh();
      if (fresh) navigate(homeFor(fresh, next), { replace: true });
    });
  }

  return (
    <div className="auth-page auth-page--split">
      <KitchenDoodles />
      <Link className="auth-back" to="/">
        ← Back to the DineGrid home page
      </Link>
      <aside className="auth-aside">
        <div className="brand">DineGrid</div>
        <h2 className="auth-aside__title">
          Every table, order and bill, <em>in one place.</em>
        </h2>
        <ul className="auth-aside__points">
          <li>Guests scan the table’s QR code and order from their phone</li>
          <li>Orders reach the kitchen display and waiters live</li>
          <li>GST bills, split payments, refunds and printed receipts</li>
        </ul>
      </aside>
      <form className="auth-card" onSubmit={onSubmit} noValidate>
        <h1>Sign in</h1>
        <p className="muted">Welcome back. Sign in to your restaurant’s console.</p>
        <Alert>{message}</Alert>
        <TextField
          label="Email"
          type="email"
          autoComplete="email"
          value={values.email}
          error={errors.email}
          onChange={(e) => setValues({ ...values, email: e.target.value })}
        />
        <TextField
          label="Password"
          type="password"
          autoComplete="current-password"
          value={values.password}
          error={errors.password}
          onChange={(e) => setValues({ ...values, password: e.target.value })}
        />
        <p className="small auth-forgot">
          <Link to="/forgot-password">Forgot password?</Link>
        </p>
        <button type="submit" className="primary" disabled={busy}>
          {busy ? 'Signing in…' : 'Sign in'}
        </button>
        <div className="auth-trial">
          <div>
            <strong>New restaurant?</strong>
            <span className="small muted">{TRIAL_DAYS} days free, no card needed</span>
          </div>
          <Link className="button" to="/register">
            Start a free trial →
          </Link>
        </div>
      </form>
    </div>
  );
}
