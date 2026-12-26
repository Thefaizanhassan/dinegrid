import { acceptInvitationSchema, ROLE_LABELS, type InvitationLookupDto } from '@dinegrid/shared';
import { useState, type FormEvent } from 'react';
import { Link, useLocation, useNavigate } from 'react-router';
import { KitchenDoodles } from '../components/KitchenDoodles';
import { Alert, Loading, TextField } from '../components/ui';
import { api } from '../lib/api';
import { formatDateTime } from '../lib/format';
import { useSubmit } from '../lib/forms';
import { useLoad } from '../lib/hooks';
import { CONSOLE_HOME } from '../lib/navigation';
import { useSession } from '../lib/session';
import { useTitle } from '../lib/title';

/**
 * The invitation link carries its token after `#`, so it never reaches server logs or the
 * Referer header. It is sent only in POST bodies. An invitation sent without an email
 * (D-227) asks for the person's own address. A new account chooses its password here and goes
 * straight into the restaurant: staff do not verify their email (D-245).
 */
export function AcceptInvitePage() {
  useTitle('Invitation');
  const location = useLocation();
  const token = new URLSearchParams(location.hash.slice(1)).get('token') ?? '';
  const { me, refresh, signOut } = useSession();
  const navigate = useNavigate();
  const lookup = useLoad(
    (_signal) => api.post<InvitationLookupDto>('/invitations/lookup', { token }),
    [token],
  );
  const [typed, setTyped] = useState({ email: '', displayName: '', password: '' });
  // The name the restaurant gave is filled in; the person can correct it.
  const [renamed, setRenamed] = useState(false);
  const values = renamed ? typed : { ...typed, displayName: lookup.data?.name ?? '' };
  const { busy, errors, message, submit } = useSubmit();

  async function accept(event: FormEvent) {
    event.preventDefault();
    const inv = lookup.data;
    let body: Record<string, string> = { token, ...values };
    if (inv?.accountExists) body = { token };
    else if (inv && !inv.email && me) body = { token, email: me.user.email };
    else if (inv?.email)
      body = { token, displayName: values.displayName, password: values.password };
    await submit(acceptInvitationSchema, body, async (input) => {
      await api.post('/invitations/accept', input);
      await refresh();
      navigate(CONSOLE_HOME, { replace: true });
    });
  }

  const here = `/accept-invite${location.hash}`;
  let body;
  if (!token)
    body = <Alert>This link is incomplete. Open the full link from your invitation.</Alert>;
  else if (lookup.loading) body = <Loading />;
  else if (lookup.error || !lookup.data)
    body = <Alert>{lookup.error ?? 'Invitation not found.'}</Alert>;
  else {
    const inv = lookup.data;
    const signedInAsOther = me && inv.email !== null && me.user.email !== inv.email;
    body = (
      <form onSubmit={accept} noValidate>
        <p>
          You are invited to join <strong>{inv.tenantName}</strong> as{' '}
          <strong>{ROLE_LABELS[inv.role]}</strong>.
        </p>
        <p className="small muted">
          For {inv.email ?? inv.name} · expires {formatDateTime(inv.expiresAt)}
        </p>
        <Alert>{message}</Alert>
        {signedInAsOther ? (
          <>
            <Alert kind="warning">
              You are signed in as {me.user.email}. Sign out to accept as {inv.email}.
            </Alert>
            <button type="button" onClick={() => signOut()}>
              Sign out
            </button>
          </>
        ) : inv.accountExists && !me ? (
          <>
            <p>You already have a DineGrid account. Sign in to accept.</p>
            <Link className="button primary" to={`/login?next=${encodeURIComponent(here)}`}>
              Sign in
            </Link>
          </>
        ) : inv.accountExists || (!inv.email && me) ? (
          <button type="submit" className="primary" disabled={busy}>
            {busy ? 'Joining…' : `Join ${inv.tenantName}`}
          </button>
        ) : (
          <>
            {inv.email ? null : (
              <TextField
                label="Your email"
                type="email"
                autoComplete="email"
                hint="You will sign in with it. Have an account? Sign in first."
                value={values.email}
                error={errors.email}
                onChange={(e) => setTyped({ ...typed, email: e.target.value })}
              />
            )}
            <TextField
              label="Your name"
              autoComplete="name"
              value={values.displayName}
              error={errors.displayName}
              onChange={(e) => {
                setRenamed(true);
                setTyped({ ...typed, displayName: e.target.value });
              }}
            />
            <TextField
              label="Choose a password"
              type="password"
              autoComplete="new-password"
              hint="At least 10 characters"
              value={values.password}
              error={errors.password}
              onChange={(e) => setTyped({ ...typed, password: e.target.value })}
            />
            <button type="submit" className="primary" disabled={busy}>
              {busy ? 'Creating account…' : 'Create account and join'}
            </button>
          </>
        )}
      </form>
    );
  }

  return (
    <div className="auth-page">
      <KitchenDoodles />
      <div className="auth-card">
        <div className="brand">DineGrid</div>
        <h1>Invitation</h1>
        {body}
      </div>
    </div>
  );
}
