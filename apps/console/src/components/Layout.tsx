import { ROLE_LABELS } from '@dinegrid/shared';
import { useEffect, useRef, useState, type RefObject } from 'react';
import { Link, NavLink, Outlet, useLocation, useNavigation, useNavigationType } from 'react-router';
import { useBusy } from '../lib/busy';
import { consoleNav, initials } from '../lib/nav';
import { CONSOLE_HOME } from '../lib/navigation';
import { useSession } from '../lib/session';
import { confirmLosingWork } from '../lib/unsaved';
import { ConfirmHost } from './Dialog';
import { Icon } from './Icon';
import { NotificationBell, useNotifications, useNotificationsEnabled } from './Notifications';
import { Toaster } from './Toast';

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

  const loading = useBusy();
  const busy = useNavigation().state !== 'idle' || loading;
  const main = useRef<HTMLElement>(null);
  const sidebar = useRef<HTMLElement>(null);
  const menuButton = useRef<HTMLButtonElement>(null);
  useNewPage(main, sidebar);

  // Close the drawer after navigating, and with Escape. While it is open the page behind it
  // cannot be scrolled or reached; closing it by hand gives focus back to its button.
  useEffect(() => setOpen(false), [location.pathname]);
  useEffect(() => {
    if (!open) return;
    const before = location.pathname;
    sidebar.current?.querySelector<HTMLElement>('.sidebar__close')?.focus();
    const onKey = (e: KeyboardEvent) => {
      if (e.key === 'Escape') setOpen(false);
    };
    window.addEventListener('keydown', onKey);
    document.documentElement.classList.add('is-locked');
    return () => {
      window.removeEventListener('keydown', onKey);
      document.documentElement.classList.remove('is-locked');
      if (window.location.pathname === before) menuButton.current?.focus();
    };
  }, [open]);

  if (!me) return null;
  const groups = verified ? consoleNav({ active, can, isSuperAdmin }) : [];

  return (
    <div className={`shell${open ? ' shell--nav-open' : ''}`}>
      <button type="button" className="skip-link" onClick={() => main.current?.focus()}>
        Skip to the page
      </button>
      <div className={busy ? 'busy-bar busy-bar--on' : 'busy-bar'} aria-hidden="true" />
      <header className="topbar" inert={open}>
        <button
          ref={menuButton}
          type="button"
          className="icon-button"
          aria-expanded={open}
          aria-controls="console-sidebar"
          onClick={() => setOpen(true)}
        >
          <Icon name="menu" size={20} />
          <span className="visually-hidden">Open navigation</span>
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

      <aside className="sidebar" id="console-sidebar" ref={sidebar}>
        <button
          type="button"
          className="icon-button icon-button--quiet sidebar__close"
          aria-label="Close navigation"
          onClick={() => setOpen(false)}
        >
          <Icon name="close" size={20} />
        </button>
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
            onClick={() => {
              void confirmLosingWork().then((leave) => (leave ? signOut() : undefined));
            }}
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
      <main className="content" ref={main} tabIndex={-1} inert={open}>
        <div className="content__inner">
          <Outlet key={location.pathname} />
        </div>
      </main>
      <Toaster />
      <ConfirmHost />
    </div>
  );
}

/**
 * What a full page load does by itself and a client-side one does not: a new page starts at
 * its top, screen readers and the keyboard start at its content, and the menu shows where
 * the person is. Back and Forward keep the place the browser restores.
 */
function useNewPage(main: RefObject<HTMLElement | null>, sidebar: RefObject<HTMLElement | null>) {
  const { pathname } = useLocation();
  const type = useNavigationType();
  const first = useRef(true);
  useEffect(() => {
    sidebar.current
      ?.querySelector('.sidebar__nav [aria-current="page"]')
      ?.scrollIntoView({ block: 'nearest' });
    if (first.current) {
      first.current = false;
      return;
    }
    if (type !== 'POP') window.scrollTo(0, 0);
    // A field the new page focused by itself keeps the focus.
    if (!main.current?.contains(document.activeElement)) {
      main.current?.focus({ preventScroll: true });
    }
  }, [pathname]);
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
