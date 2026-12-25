import {
  changeEmailSchema,
  changePasswordSchema,
  type EmailOutcome,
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
      {me.user.mustVerifyEmail ? null : <NotificationPreferences />}
      {me.user.emailVerified ? null : <VerifyEmailPanel />}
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
type LinkSent = { emailed: EmailOutcome; devUrl?: string };

/** What the person sees after a link is sent: where it went, or why it did not go. */
function SentNote({ sent, email }: { sent: LinkSent; email: string }) {
  if (sent.emailed === 'sent') {
    return <Alert kind="success">We sent a new link to {email}. It works for 30 minutes.</Alert>;
  }
  return (
    <Alert>
      {sent.emailed === 'failed'
        ? 'The email could not be sent just now. Try again in a few minutes.'
        : 'Email is not set up on this server yet.'}
      {sent.devUrl ? (
        <>
          {' '}
          Development only: <a href={sent.devUrl}>open the verification link</a>.
        </>
      ) : null}
    </Alert>
  );
}

/**
 * Until an owner verifies the email address, the account section is all that works (D-227):
 * send the link again, or correct a mistyped address. For staff it is a choice (D-245): a
 * reset link for a forgotten password only helps if the address is right.
 */
function VerifyEmailPanel() {
  const { me, refresh } = useSession();
  const [sent, setSent] = useState<LinkSent | null>(null);
  const [resendError, setResendError] = useState<string | null>(null);
  const [resending, setResending] = useState(false);
  const [editing, setEditing] = useState(false);
  const [values, setValues] = useState({ email: '', password: '' });
  const change = useSubmit();
  if (!me) return null;
  const required = me.user.mustVerifyEmail;

  async function resend() {
    setResending(true);
    setResendError(null);
    try {
      setSent(await api.post<LinkSent>('/auth/resend-verification', {}));
    } catch (error) {
      setResendError(errorMessage(error));
    } finally {
      setResending(false);
    }
  }

  async function onChange(event: FormEvent) {
    event.preventDefault();
    await change.submit(changeEmailSchema, values, async (input) => {
      const res = await api.post<LinkSent & { email: string }>('/auth/change-email', input);
      setSent(res);
      setEditing(false);
      setValues({ email: '', password: '' });
      await refresh();
    });
  }

  return (
    <section className="panel form-narrow verify-email" aria-labelledby="verify-email-title">
      <h2 id="verify-email-title">
        {required ? 'Verify your email address' : 'Verify your email address (optional)'}
      </h2>
      {required ? (
        <p>
          We sent a verification link to <strong>{me.user.email}</strong>. Open it to start using
          DineGrid; until then only this Account page works.
        </p>
      ) : (
        <p>
          You can work without this. If you forget your password, the reset link goes to{' '}
          <strong>{me.user.email}</strong>, so check that the address is right.
        </p>
      )}
      {sent ? <SentNote sent={sent} email={me.user.email} /> : null}
      <Alert>{resendError}</Alert>
      <div className="actions">
        <button type="button" className="button" disabled={resending} onClick={() => void resend()}>
          {resending ? 'Sending…' : required ? 'Send the link again' : 'Send a verification link'}
        </button>
        <button
          type="button"
          className="button button--secondary"
          aria-expanded={editing}
          onClick={() => setEditing(!editing)}
        >
          Change email address
        </button>
        <button type="button" className="button button--secondary" onClick={() => void refresh()}>
          I have verified
        </button>
      </div>
      {editing ? (
        <form onSubmit={onChange} noValidate>
          <Alert>{change.message}</Alert>
          <TextField
            label="Correct email address"
            type="email"
            autoComplete="email"
            value={values.email}
            error={change.errors.email}
            onChange={(e) => setValues({ ...values, email: e.target.value })}
          />
          <TextField
            label="Your password"
            type="password"
            autoComplete="current-password"
            value={values.password}
            error={change.errors.password}
            onChange={(e) => setValues({ ...values, password: e.target.value })}
          />
          <button type="submit" className="button" disabled={change.busy}>
            {change.busy ? 'Saving…' : 'Save and send a new link'}
          </button>
        </form>
      ) : null}
    </section>
  );
}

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
