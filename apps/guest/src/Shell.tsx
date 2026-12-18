import type { GuestStateDto, TableActionPlacement } from '@dinegrid/shared';
import { useEffect, useRef, useState, type ReactNode } from 'react';
import { sendJson } from './api';
import { HelpPanel } from './HelpPanel';
import { BellIcon, LeaveIcon, MenuIcon, OrdersIcon, TableIcon, UserIcon } from './icons';
import { errorText } from './useGuest';

export type Tab = 'menu' | 'orders' | 'table' | 'account';

/**
 * The guest app's frame (D-214): a slim top bar with the table and the account button, and a
 * bottom bar to move between the menu, the table's orders and the table itself. Both take the
 * template's colours and fonts, so each template keeps its look.
 */
export function AppBar({
  name,
  tableCode,
  tab,
  signedIn,
  onAccount,
  onHelp,
}: {
  name: string;
  tableCode: string;
  tab: Tab;
  signedIn: boolean;
  onAccount: () => void;
  /** Set when the restaurant puts the waiter button in the top bar. */
  onHelp: (() => void) | null;
}) {
  return (
    <header className="appbar">
      <p className="appbar__title">
        <span className="appbar__name">{name}</span>
        <span className="appbar__table">Table {tableCode}</span>
      </p>
      {onHelp ? (
        <button
          type="button"
          className="appbar__button"
          onClick={onHelp}
          aria-label="Call a waiter"
        >
          <BellIcon />
        </button>
      ) : null}
      <button
        type="button"
        className={`appbar__button appbar__account${signedIn ? ' appbar__account--in' : ''}`}
        onClick={onAccount}
        aria-label={signedIn ? 'Your account' : 'Account and sign in'}
        aria-current={tab === 'account' ? 'page' : undefined}
      >
        <UserIcon />
      </button>
    </header>
  );
}

export function TabBar({
  tab,
  onTab,
  activeOrders,
  onHelp,
}: {
  tab: Tab;
  onTab: (tab: Tab) => void;
  /** Orders of this phone's still on their way, as a badge. */
  activeOrders: number;
  /** Set when the restaurant puts the waiter button in the bottom bar. */
  onHelp: (() => void) | null;
}) {
  const item = (id: Tab, label: string, icon: ReactNode, badge = 0) => (
    <button
      type="button"
      className="tabbar__item"
      aria-current={tab === id ? 'page' : undefined}
      onClick={() => onTab(id)}
    >
      <span className="tabbar__icon">
        {icon}
        {badge > 0 ? (
          <span className="tabbar__badge" aria-hidden="true">
            {badge}
          </span>
        ) : null}
      </span>
      <span className="tabbar__label">
        {label}
        {badge > 0 ? <span className="visually-hidden"> ({badge} on the way)</span> : null}
      </span>
    </button>
  );
  return (
    <nav className="tabbar" aria-label="Sections">
      {item('menu', 'Menu', <MenuIcon />)}
      {item('orders', 'Orders', <OrdersIcon />, activeOrders)}
      {onHelp ? (
        <button type="button" className="tabbar__item tabbar__help" onClick={onHelp}>
          <span className="tabbar__icon">
            <BellIcon />
          </span>
          <span className="tabbar__label">Waiter</span>
        </button>
      ) : null}
      {item('table', 'Table', <TableIcon />)}
    </nav>
  );
}

/** The round waiter button, for restaurants that choose the floating placement. */
export function HelpFab({ onClick, raised }: { onClick: () => void; raised: boolean }) {
  return (
    <button
      type="button"
      className={`help-fab${raised ? ' help-fab--raised' : ''}`}
      onClick={onClick}
      aria-label="Call a waiter"
    >
      <BellIcon />
    </button>
  );
}

/**
 * What the waiter button opens: call a waiter or ask for the bill (Task 3.4), and leave the
 * table, with a second tap to confirm. In the console's preview it only says what it does.
 */
export function TableActionsSheet({
  placement,
  tableCode,
  joined,
  preview,
  helpVersion,
  live,
  onState,
  onClose,
}: {
  placement: TableActionPlacement;
  tableCode: string;
  joined: boolean;
  preview: boolean;
  helpVersion: number;
  live: boolean;
  onState: (state: GuestStateDto) => void;
  onClose: () => void;
}) {
  const ref = useRef<HTMLDialogElement>(null);
  const [confirm, setConfirm] = useState(false);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    const dialog = ref.current;
    if (dialog && !dialog.open) dialog.showModal();
  }, []);

  async function leave() {
    setBusy(true);
    setError(null);
    try {
      onState(await sendJson<GuestStateDto>('DELETE', '/guest/session'));
      ref.current?.close();
    } catch (e) {
      setError(errorText(e));
    } finally {
      setBusy(false);
    }
  }

  return (
    <dialog
      ref={ref}
      className={`sheet sheet--actions sheet--from-${placement}`}
      aria-labelledby="actions-title"
      onClose={onClose}
      onClick={(e) => {
        if (e.target === e.currentTarget) ref.current?.close();
      }}
    >
      <div className="sheet__body">
        <h2 id="actions-title">Table {tableCode}</h2>
        {preview ? (
          <p className="seat__hint">
            This is a preview. Guests call a waiter, ask for the bill or leave the table from here.
          </p>
        ) : !joined ? (
          <p className="seat__hint">Join the table first to call a waiter.</p>
        ) : (
          <>
            <HelpPanel version={helpVersion} live={live} />
            <div className="actions__leave">
              {confirm ? (
                <div
                  className="seat__actions seat__actions--pair"
                  role="group"
                  aria-label="Leave the table?"
                >
                  <button
                    type="button"
                    className="button"
                    disabled={busy}
                    onClick={() => void leave()}
                  >
                    {busy ? 'Leaving…' : 'Yes, leave'}
                  </button>
                  <button type="button" className="button" onClick={() => setConfirm(false)}>
                    Stay
                  </button>
                </div>
              ) : (
                <button
                  type="button"
                  className="button button--quiet"
                  onClick={() => setConfirm(true)}
                >
                  <LeaveIcon /> Leave table {tableCode}
                </button>
              )}
              {error ? <p role="alert">{error}</p> : null}
            </div>
          </>
        )}
        <button type="button" className="button sheet__close" onClick={() => ref.current?.close()}>
          Close
        </button>
      </div>
    </dialog>
  );
}
