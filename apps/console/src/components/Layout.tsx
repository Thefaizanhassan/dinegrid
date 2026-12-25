import { ROLE_LABELS } from '@dinegrid/shared';
import { useEffect, useState } from 'react';
import { Link, NavLink, Outlet, useLocation } from 'react-router';
import { consoleNav, initials } from '../lib/nav';
import { CONSOLE_HOME } from '../lib/navigation';
import { useSession } from '../lib/session';
import { Icon } from './Icon';
import { NotificationBell, useNotifications, useNotificationsEnabled } from './Notifications';

/**
 * Signed-in frame: navigation grouped by job and filtered by permission, the restaurant's
 * name and the account. On small screens the navigation is a drawer opened from the top bar.
 */
export function Layout() {
  const { me, active, can, isSuperAdmin, signOut } = useSession();
  const location = useLocation();
  const [open, setOpen] = useState(false);
  // Until an owner's email is verified only Account works (D-227): no other links, no bell.
  const verified = me ? !me.user.mustVerifyEmail : false;
  const notify = useNotificationsEnabled() && verified;
  const notes = useNotifications(notify);

  // Close the drawer after navigating, and with Escape.
  useEffect(() => setOpen(false), [location.pathname]);
  useEffect(() => {
    if (!open) return;
    const onKey = (e: KeyboardEvent) => {
      if (e.key === 'Escape') setOpen(false);
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [open]);

  if (!me) return null;
  const groups = verified ? consoleNav({ active, can, isSuperAdmin }) : [];

  return (
    <div className={`shell${open ? ' shell--nav-open' : ''}`}>
      <header className="topbar">
        <button
          type="button"
          className="icon-button"
          aria-expanded={open}
          aria-controls="console-sidebar"
          onClick={() => setOpen((v) => !v)}
        >
          <Icon name={open ? 'close' : 'menu'} size={20} />
          <span className="visually-hidden">{open ? 'Close navigation' : 'Open navigation'}</span>
        </button>
        {active?.logoUrl ? (
          <Link to={CONSOLE_HOME} className="tenant-brand">
            <img className="tenant-brand__logo" src={active.logoUrl} alt="" />
            <span className="tenant-brand__name">{active.tenantName}</span>
          </Link>
        ) : (
          <>
            <Link to={CONSOLE_HOME} className="logo">
              <DineGridMark />
              DineGrid
            </Link>
            {active ? <span className="topbar__tenant">{active.tenantName}</span> : null}
          </>
        )}
        {notify ? <NotificationBell state={notes} where="top" /> : null}
      </header>

      <aside className="sidebar" id="console-sidebar">
        {active?.logoUrl ? (
          // The restaurant's own logo heads its console; DineGrid steps back to a small credit.
          <div className="sidebar__brand">
            <Link to={CONSOLE_HOME} className="sidebar__brand-logo">
              <img src={active.logoUrl} alt={`${active.tenantName} logo`} />
            </Link>
            <span className="sidebar__powered">
              <DineGridMark />
              DineGrid
            </span>
          </div>
        ) : (
          <Link to={CONSOLE_HOME} className="logo sidebar__logo">
            <DineGridMark />
            DineGrid
          </Link>
        )}
        {active ? (
          <div className="sidebar__tenant">
            {active.logoUrl ? null : (
              <span className="sidebar__tenant-mark" aria-hidden="true">
                {initials(active.tenantName)}
              </span>
            )}
            <div>
              <strong>{active.tenantName}</strong>
              {me.memberships.length > 1 ? (
                <NavLink to="/choose-restaurant" className="sidebar__switch">
                  <Icon name="swap" size={13} />
                  Switch restaurant
                </NavLink>
              ) : (
                <span className="sidebar__role">{ROLE_LABELS[active.role]}</span>
              )}
            </div>
          </div>
        ) : null}
        <nav aria-label="Main" className="sidebar__nav">
          {groups.map((group) => (
            <div key={group.title ?? 'top'} className="sidebar__group">
              {group.title ? <p className="sidebar__section">{group.title}</p> : null}
              <ul>
                {group.links.map((link) => (
                  <li key={link.to}>
                    <NavLink to={link.to} end={link.to === CONSOLE_HOME}>
                      <Icon name={link.icon} />
                      <span>{link.label}</span>
                    </NavLink>
                  </li>
                ))}
              </ul>
            </div>
          ))}
        </nav>
        <div className="sidebar__account">
          <span className="avatar" aria-hidden="true">
            {initials(me.user.displayName)}
          </span>
          <div className="sidebar__who">
            <span className="sidebar__name">{me.user.displayName}</span>
            <NavLink to="/account" className="sidebar__account-link">
              Account
            </NavLink>
          </div>
          {notify ? <NotificationBell state={notes} where="side" /> : null}
          <button
            type="button"
            className="icon-button icon-button--quiet"
            onClick={() => void signOut()}
            title="Sign out"
          >
            <Icon name="logout" />
            <span className="visually-hidden">Sign out</span>
          </button>
        </div>
      </aside>
      <button
        type="button"
        className="shell__scrim"
        tabIndex={-1}
        aria-hidden="true"
        onClick={() => setOpen(false)}
      />
      <main className="content">
        <div className="content__inner" key={location.pathname}>
          <Outlet />
        </div>
      </main>
    </div>
  );
}

/** DineGrid's four-square mark. */
function DineGridMark() {
  return (
    <span className="logo__mark" aria-hidden="true">
      <i />
      <i />
      <i />
      <i />
    </span>
  );
}
