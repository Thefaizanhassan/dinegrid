import { loginSchema } from '@dinegrid/shared';
import { useState, type FormEvent } from 'react';
import { Link, Navigate, useNavigate, useSearchParams } from 'react-router';
import { Alert, TextField } from '../components/ui';
import { api } from '../lib/api';
import { useSubmit } from '../lib/forms';
import { homeFor, safeNext } from '../lib/navigation';
import { useSession } from '../lib/session';

export function LoginPage() {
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
    <div className="auth-page">
      <form className="auth-card" onSubmit={onSubmit} noValidate>
        <div className="brand">DineGrid</div>
        <h1>Sign in</h1>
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
        <button type="submit" className="primary" disabled={busy}>
          {busy ? 'Signing in…' : 'Sign in'}
        </button>
        <p className="small">
          New restaurant? <Link to="/register">Start a free trial</Link>
        </p>
        <p className="small">
          <Link to="/">← Back to the DineGrid home page</Link>
        </p>
      </form>
    </div>
  );
}
