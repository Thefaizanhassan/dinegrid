import {
  changePasswordSchema,
  NOTIFICATION_KIND_LABELS,
  type NotificationPrefsDto,
  type StaffNotificationKind,
} from '@dinegrid/shared';
import { useState, type FormEvent } from 'react';
import { Alert, PageHeader, TextField } from '../components/ui';
import { api, errorMessage } from '../lib/api';
import { formatPhone } from '../lib/format';
import { useLoad } from '../lib/hooks';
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
      <section className="panel form-narrow">
        <dl className="facts">
          <dt>Name</dt>
          <dd>{me.user.displayName}</dd>
          <dt>Email</dt>
          <dd>{me.user.email}</dd>
          <dt>Mobile number</dt>
          <dd>{formatPhone(me.user.phoneE164)}</dd>
        </dl>
      </section>
      <NotificationPreferences />
      <form className="panel form-narrow" onSubmit={onSubmit} noValidate>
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

/** What this member is told about (D-210); only kinds their role receives are offered. */
function NotificationPreferences() {
  const prefs = useLoad(
    async (signal) =>
      (
        await api.get<{ preferences: NotificationPrefsDto }>(
          '/tenant/notifications/preferences',
          signal,
        )
      ).preferences,
    [],
  );
  const [error, setError] = useState<string | null>(null);
  const p = prefs.data;
  if (!p || p.available.length === 0) return null;

  async function toggle(kind: StaffNotificationKind, on: boolean) {
    if (!p) return;
    setError(null);
    const muted = on ? p.muted.filter((k) => k !== kind) : [...p.muted, kind];
    try {
      const res = await api.put<{ preferences: NotificationPrefsDto }>(
        '/tenant/notifications/preferences',
        { muted },
      );
      prefs.setData(res.preferences);
    } catch (e) {
      setError(errorMessage(e));
    }
  }

  return (
    <section className="panel form-narrow" aria-labelledby="notify-heading">
      <h2 id="notify-heading">Notifications</h2>
      <p className="small muted">
        The bell tells you about these in every outlet you work in. Your outlet decides whether
        everyone hears them or only the table&apos;s waiter.
      </p>
      {error ? <Alert>{error}</Alert> : null}
      {p.available.map((kind) => (
        <label key={kind} className="check">
          <input
            type="checkbox"
            checked={!p.muted.includes(kind)}
            onChange={(e) => void toggle(kind, e.target.checked)}
          />
          {NOTIFICATION_KIND_LABELS[kind]}
        </label>
      ))}
    </section>
  );
}
