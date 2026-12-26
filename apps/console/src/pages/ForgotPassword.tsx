import { forgotPasswordSchema } from '@dinegrid/shared';
import { useState, type FormEvent } from 'react';
import { Link } from 'react-router';
import { KitchenDoodles } from '../components/KitchenDoodles';
import { Alert, TextField } from '../components/ui';
import { api } from '../lib/api';
import { useSubmit } from '../lib/forms';
import { useTitle } from '../lib/title';

/**
 * "Forgot password?" (D-227). The answer is the same whether or not the address has an
 * account; the email itself carries a one-time link that works for 30 minutes.
 */
export function ForgotPasswordPage() {
  useTitle('Forgot your password?');
  const [email, setEmail] = useState('');
  const [done, setDone] = useState<{ devUrl?: string } | null>(null);
  const { busy, errors, message, submit } = useSubmit();

  async function onSubmit(event: FormEvent) {
    event.preventDefault();
    await submit(forgotPasswordSchema, { email }, async (input) => {
      setDone(await api.post<{ requested: true; devUrl?: string }>('/auth/forgot-password', input));
    });
  }

  return (
    <div className="auth-page">
      <KitchenDoodles />
      <div className="auth-card">
        <div className="brand">DineGrid</div>
        <h1>Forgot your password?</h1>
        {done ? (
          <>
            <Alert kind="success">
              If {email.trim()} has a DineGrid account, we have emailed it a link to choose a new
              password. The link works for 30 minutes.
            </Alert>
            {done.devUrl ? (
              <p className="small muted">
                Development only: <a href={done.devUrl}>open the reset link</a>.
              </p>
            ) : null}
            <Link className="button" to="/login">
              Back to sign in
            </Link>
          </>
        ) : (
          <form onSubmit={onSubmit} noValidate>
            <p className="muted">Enter your account’s email address and we will send you a link.</p>
            <Alert>{message}</Alert>
            <TextField
              label="Email"
              type="email"
              autoComplete="email"
              value={email}
              error={errors.email}
              onChange={(e) => setEmail(e.target.value)}
            />
            <button type="submit" className="primary" disabled={busy}>
              {busy ? 'Sending…' : 'Send reset link'}
            </button>
            <p className="small">
              <Link to="/login">Back to sign in</Link>
            </p>
          </form>
        )}
      </div>
    </div>
  );
}
