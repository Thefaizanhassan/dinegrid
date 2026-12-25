import { Link, Navigate, Outlet, useLocation } from 'react-router';
import { CONSOLE_HOME } from '../lib/navigation';
import { useSession } from '../lib/session';
import { Loading } from './ui';

/** Sends signed-out visitors to the sign-in page, remembering where they were going. */
export function RequireAuth() {
  const { me, loading, signedOut } = useSession();
  const location = useLocation();
  if (loading) return <Loading />;
  if (!me && signedOut) return <Navigate to="/login" replace />;
  if (!me) {
    const next = location.pathname + location.search;
    return <Navigate to={`/login?next=${encodeURIComponent(next)}`} replace />;
  }
  return <Outlet />;
}

/**
 * Restaurant pages need an active restaurant chosen on the server-side session, and a
 * owner's verified email address: until then the API refuses everything but the account
 * (D-227). Staff who joined by invitation need not verify (D-245).
 */
export function RequireTenant() {
  const { me, active, isSuperAdmin } = useSession();
  if (me && me.user.mustVerifyEmail) return <Navigate to="/account" replace />;
  if (active) return <Outlet />;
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

/** Platform pages. The API checks the role on every call; this only hides the screens. */
export function RequireSuperAdmin() {
  const { me, isSuperAdmin } = useSession();
  if (!isSuperAdmin) return <Navigate to={CONSOLE_HOME} replace />;
  if (me && me.user.mustVerifyEmail) return <Navigate to="/account" replace />;
  return <Outlet />;
}
