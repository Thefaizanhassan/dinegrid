import { changePasswordSchema } from '@dinegrid/shared';
import { useState, type FormEvent } from 'react';
import { Alert, PageHeader, TextField } from '../components/ui';
import { api } from '../lib/api';
import { useSubmit } from '../lib/forms';
import { useSession } from '../lib/session';

export function AccountPage() {
  const { me } = useSession();
  const [values, setValues] = useState({ currentPassword: '', newPassword: '' });
  const [done, setDone] = useState(false);
  const { busy, errors, message, submit } = useSubmit();
  if (!me) return null;

  async function onSubmit(event: FormEvent) {
    event.preventDefault();
    setDone(false);
    await submit(changePasswordSchema, values, async (input) => {
      await api.post('/auth/change-password', input);
      setValues({ currentPassword: '', newPassword: '' });
      setDone(true);
    });
  }

  return (
    <>
      <PageHeader title="Account" />
      <section className="panel">
        <dl className="facts">
          <dt>Name</dt>
          <dd>{me.user.displayName}</dd>
          <dt>Email</dt>
          <dd>{me.user.email}</dd>
        </dl>
      </section>
      <form className="panel" onSubmit={onSubmit} noValidate>
        <h2>Change password</h2>
        {done ? (
          <Alert kind="success">Password changed. Your other sessions were signed out.</Alert>
        ) : null}
        <Alert>{message}</Alert>
        <TextField
          label="Current password"
          type="password"
          autoComplete="current-password"
          value={values.currentPassword}
          error={errors.currentPassword}
          onChange={(e) => setValues({ ...values, currentPassword: e.target.value })}
        />
        <TextField
          label="New password"
          type="password"
          autoComplete="new-password"
          hint="At least 10 characters"
          value={values.newPassword}
          error={errors.newPassword}
          onChange={(e) => setValues({ ...values, newPassword: e.target.value })}
        />
        <button type="submit" className="primary" disabled={busy}>
          {busy ? 'Saving…' : 'Change password'}
        </button>
      </form>
    </>
  );
}
