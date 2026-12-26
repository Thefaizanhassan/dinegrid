import { Link, Navigate, Outlet, useLocation } from 'react-router';
import { CONSOLE_HOME } from '../lib/navigation';
import { useState } from 'react';
import { pageAccess } from '../lib/nav';
import { useSession } from '../lib/session';
import { useTitle } from '../lib/title';
import { Loading, PageHeader } from './ui';

/** Sends signed-out visitors to the sign-in page, remembering where they were going. */
export function RequireAuth() {
  const { me, loading, signedOut, unreachable } = useSession();
  const location = useLocation();
  if (loading) {
    return (
      <div className="center-page">
        <Loading label="Opening DineGrid…" />
      </div>
    );
  }
  if (!me && unreachable) return <Unreachable reason={unreachable} />;
  if (!me && signedOut) return <Navigate to="/login" replace />;
  if (!me) {
    const next = location.pathname + location.search;
    return <Navigate to={`/login?next=${encodeURIComponent(next)}`} replace />;
  }
  return <Outlet />;
}

/** The sign-in could not be checked: the person stays where they are and tries again. */
function Unreachable({ reason }: { reason: string }) {
  const { refresh } = useSession();
  const [busy, setBusy] = useState(false);
  useTitle('Could not connect');
  return (
    <main className="center-page">
      <h1>Could not connect</h1>
      <p role="alert">{reason}</p>
      <p className="muted">You are still signed in. Check your connection, then try again.</p>
      <button
        type="button"
        className="primary"
        disabled={busy}
        onClick={() => {
          setBusy(true);
          void refresh()
            .catch(() => undefined)
            .finally(() => setBusy(false));
        }}
      >
        {busy ? 'Trying…' : 'Try again'}
      </button>
    </main>
  );
}

/**
 * Restaurant pages need an active restaurant chosen on the server-side session, and a
 * owner's verified email address: until then the API refuses everything but the account
 * (D-227). Staff who joined by invitation need not verify (D-245).
 */
export function RequireTenant() {
  const { me, active, can, isSuperAdmin } = useSession();
  const { pathname } = useLocation();
  if (me && me.user.mustVerifyEmail) return <Navigate to="/account" replace />;
  if (active) {
    const page = pageAccess(pathname, { active, can, isSuperAdmin });
    if (page && !page.allowed) return <NoAccess page={page.label} />;
    return <Outlet />;
  }
  if (me && me.memberships.length > 0) return <Navigate to="/choose-restaurant" replace />;
  if (isSuperAdmin) return <Navigate to="/admin/growth" replace />;
  return (
    <div className="panel">
      <h1>No restaurant yet</h1>
      <p>Your account is not part of any restaurant. Ask the owner for an invitation link.</p>
      <p>
        <Link to="/register">Register a new restaurant</Link>
      </p>
    </div>
  );
}

/** Why a restaurant that is not active opens nothing but its dashboard and subscription. */
const STATUS_REASON = {
  pending: 'This restaurant is waiting for approval.',
  suspended: 'This restaurant is suspended. Contact DineGrid support.',
  closed: 'This restaurant is closed.',
} as const;

/**
 * A page this person's role (or this restaurant's status) does not open, reached by its
 * address: says so and leads back, in place of a page whose every button would be refused.
 */
function NoAccess({ page }: { page: string }) {
  const { active } = useSession();
  const status = active?.tenantStatus ?? 'active';
  return (
    <>
      <PageHeader title={page} />
      <div className="empty" role="alert">
        <strong>
          {status !== 'active'
            ? STATUS_REASON[status]
            : `You do not have permission to open ${page}.`}
        </strong>
        <span>
          {status !== 'active'
            ? 'This page opens once the restaurant is active.'
            : 'Ask the owner or a manager if you need it for your work.'}
        </span>
        <Link className="button" to={CONSOLE_HOME}>
          Go to the dashboard
        </Link>
      </div>
    </>
  );
}

/** Platform pages. The API checks the role on every call; this only hides the screens. */
export function RequireSuperAdmin() {
  const { me, isSuperAdmin } = useSession();
  if (!isSuperAdmin) return <Navigate to={CONSOLE_HOME} replace />;
  if (me && me.user.mustVerifyEmail) return <Navigate to="/account" replace />;
  return <Outlet />;
}
