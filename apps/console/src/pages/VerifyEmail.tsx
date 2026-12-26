import { useEffect, useRef, useState } from 'react';
import { Link, useLocation } from 'react-router';
import { KitchenDoodles } from '../components/KitchenDoodles';
import { Alert, Loading } from '../components/ui';
import { api, errorMessage } from '../lib/api';
import { CONSOLE_HOME } from '../lib/navigation';
import { useSession } from '../lib/session';
import { useTitle } from '../lib/title';

/**
 * Opening the link from the verification email (D-227). The token is read once, sent in a
 * POST body and taken out of the address bar and history straight away.
 */
export function VerifyEmailPage() {
  useTitle('Verify your email');
  const location = useLocation();
  const { me, refresh } = useSession();
  const [token] = useState(() => new URLSearchParams(location.search).get('token') ?? '');
  const [state, setState] = useState<'working' | 'done' | 'failed'>(token ? 'working' : 'failed');
  const [message, setMessage] = useState<string | null>(
    token ? null : 'This link is incomplete. Open the full link from the email.',
  );
  const started = useRef(false);

  useEffect(() => {
    window.history.replaceState(null, '', '/verify-email');
    if (!token || started.current) return;
    started.current = true;
    api
      .post('/auth/verify-email', { token })
      .then(async () => {
        setState('done');
        await refresh().catch(() => null);
      })
      .catch((error: unknown) => {
        setState('failed');
        setMessage(errorMessage(error));
      });
  }, [token, refresh]);

  return (
    <div className="auth-page">
      <KitchenDoodles />
      <div className="auth-card">
        <div className="brand">DineGrid</div>
        <h1>Verify your email</h1>
        {state === 'working' ? <Loading label="Verifying…" /> : null}
        {state === 'done' ? (
          <>
            <Alert kind="success">Your email address is verified. Welcome to DineGrid!</Alert>
            <Link className="button primary" to={me ? CONSOLE_HOME : '/login'}>
              {me ? 'Open the console' : 'Sign in'}
            </Link>
          </>
        ) : null}
        {state === 'failed' ? (
          <>
            <Alert>{message}</Alert>
            <Link className="button" to={me ? '/account' : '/login'}>
              {me ? 'Send a new link from Account' : 'Sign in to send a new link'}
            </Link>
          </>
        ) : null}
      </div>
    </div>
  );
}
