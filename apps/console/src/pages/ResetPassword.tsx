import { passwordResetSchema } from '@dinegrid/shared';
import { useState, type FormEvent } from 'react';
import { Link, useLocation } from 'react-router';
import { KitchenDoodles } from '../components/KitchenDoodles';
import { Alert, TextField } from '../components/ui';
import { api } from '../lib/api';
import { useSubmit } from '../lib/forms';
import { useTitle } from '../lib/title';

/**
 * Setting a new password from an emailed "Forgot password?" link, or one DineGrid support
 * made (D-205, D-227). The token travels
 * after `#`, so it never reaches server logs or the Referer header; it is sent only in
 * the POST body. Using the link signs the person out everywhere.
 */
export function ResetPasswordPage() {
  useTitle('Set a new password');
  const location = useLocation();
  const token = new URLSearchParams(location.hash.slice(1)).get('token') ?? '';
  const [values, setValues] = useState({ newPassword: '', confirm: '' });
  const [mismatch, setMismatch] = useState<string | null>(null);
  const [done, setDone] = useState(false);
  const { busy, errors, message, submit } = useSubmit();

  async function save(event: FormEvent) {
    event.preventDefault();
    setMismatch(null);
    if (values.newPassword !== values.confirm) {
      setMismatch('The two passwords are not the same');
      return;
    }
    await submit(passwordResetSchema, { token, newPassword: values.newPassword }, async (input) => {
      await api.post('/auth/reset-password', input);
      // The link is spent: take its token out of the address bar and history.
      window.history.replaceState(null, '', '/reset-password');
      setDone(true);
    });
  }

  let body;
  if (done) {
    body = (
      <>
        <Alert kind="success">Your password is changed. Sign in with the new one.</Alert>
        <Link className="button primary" to="/login">
          Sign in
        </Link>
      </>
    );
  } else if (!token) {
    body = (
      <Alert>
        This link is incomplete. Open the full link from the email, or{' '}
        <Link to="/forgot-password">ask for a new one</Link>.
      </Alert>
    );
  } else {
    body = (
      <form onSubmit={save} noValidate>
        <p className="muted">
          Choose a new password for your DineGrid account. You will be signed out on every device.
        </p>
        <Alert>{message}</Alert>
        <TextField
          label="New password"
          type="password"
          autoComplete="new-password"
          hint="At least 10 characters"
          value={values.newPassword}
          error={errors.newPassword ?? errors.token}
          onChange={(e) => setValues({ ...values, newPassword: e.target.value })}
        />
        <TextField
          label="Type it again"
          type="password"
          autoComplete="new-password"
          value={values.confirm}
          error={mismatch ?? undefined}
          onChange={(e) => setValues({ ...values, confirm: e.target.value })}
        />
        <button type="submit" className="primary" disabled={busy}>
          {busy ? 'Saving…' : 'Set new password'}
        </button>
      </form>
    );
  }

  return (
    <div className="auth-page">
      <KitchenDoodles />
      <div className="auth-card">
        <div className="brand">DineGrid</div>
        <h1>Set a new password</h1>
        {body}
      </div>
    </div>
  );
}
