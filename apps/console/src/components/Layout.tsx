import { NavLink, Outlet } from 'react-router';
import { useSession } from '../lib/session';

/** Signed-in frame: navigation by permission, restaurant name, account menu. */
export function Layout() {
  const { me, active, can, isSuperAdmin, signOut } = useSession();
  if (!me) return null;

  // A restaurant waiting for approval (or suspended) only reaches its dashboard and plan.
  const open = active?.tenantStatus === 'active';
  const tenantLinks: [string, string, boolean][] = active
    ? [
        ['/dashboard', 'Dashboard', true],
        ['/branches', 'Outlets', open && can('branch.view')],
        ['/tables', 'Tables & QR', open && can('branch.view')],
        ['/counter', 'Counter', open && can('order.confirm')],
        ['/orders', 'Orders', open && can('branch.view')],
        ['/kitchen', 'Kitchen', open && (can('kitchen.update') || can('order.serve'))],
        ['/stations', 'Kitchen stations', open && can('branch.settings.manage')],
        ['/floor', 'Floor', open && can('branch.view')],
        ['/open-tables', 'Open tables', open && can('branch.view')],
        ['/assignments', 'Waiter assignments', open && can('table.assign')],
        ['/my-tables', 'My tables', open && can('table.handover.own')],
        ['/menu', 'Menu', open],
        ['/menu-availability', 'Menu availability', open && can('menu.manage')],
        ['/staff', 'Staff', open && can('staff.view')],
        ['/branding', 'Profile & branding', open],
        ['/subscription', 'Subscription', can('subscription.view')],
        ['/audit', 'Activity log', open && can('audit.view') && active.allBranches],
      ]
    : [];
  const adminLinks: [string, string][] = isSuperAdmin
    ? [
        ['/admin/tenants', 'Restaurants'],
        ['/admin/plans', 'Plans'],
        ['/admin/audit', 'Platform activity'],
      ]
    : [];

  return (
    <div className="shell">
      <aside className="sidebar">
        <div className="brand">DineGrid</div>
        {active ? (
          <div className="sidebar__tenant">
            <strong>{active.tenantName}</strong>
            {me.memberships.length > 1 ? (
              <NavLink to="/choose-restaurant" className="small">
                Switch restaurant
              </NavLink>
            ) : null}
          </div>
        ) : null}
        <nav aria-label="Main">
          <ul>
            {tenantLinks
              .filter(([, , show]) => show)
              .map(([to, label]) => (
                <li key={to}>
                  <NavLink to={to} end={to === '/dashboard'}>
                    {label}
                  </NavLink>
                </li>
              ))}
          </ul>
          {adminLinks.length > 0 ? (
            <>
              <p className="sidebar__section">Platform</p>
              <ul>
                {adminLinks.map(([to, label]) => (
                  <li key={to}>
                    <NavLink to={to}>{label}</NavLink>
                  </li>
                ))}
              </ul>
            </>
          ) : null}
        </nav>
        <div className="sidebar__account">
          <span className="small">{me.user.displayName}</span>
          <NavLink to="/account" className="small">
            Account
          </NavLink>
          <button type="button" className="link small" onClick={() => void signOut()}>
            Sign out
          </button>
        </div>
      </aside>
      <main className="content">
        <Outlet />
      </main>
    </div>
  );
}
