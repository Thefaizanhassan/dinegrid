import {
  kindsForRole,
  notificationText,
  type StaffNotificationDto,
  type StaffNotificationKind,
} from '@dinegrid/shared';
import { useCallback, useEffect, useRef, useState } from 'react';
import { useNavigate } from 'react-router';
import { api } from '../lib/api';
import { formatSince } from '../lib/format';
import { useSession } from '../lib/session';
import { Icon } from './Icon';

/** How often the bell asks for news (live hubs are per outlet; the bell is for all of them). */
const POLL_MS = 15_000;

/**
 * Where a notification leads: a page this person may open. My tables is for people who serve
 * tables; a manager or the counter sees the same call on the floor.
 */
function notificationHref(
  n: StaffNotificationDto,
  servesTables: boolean,
  kind: StaffNotificationKind = n.kind,
) {
  const outlet = `?outlet=${n.branchId}`;
  switch (kind) {
    case 'order.new':
      return `/orders${outlet}`;
    case 'assistance.requested':
    case 'order.ready':
    case 'table.assigned':
      return `${servesTables ? '/my-tables' : '/floor'}${outlet}`;
    case 'table.unstaffed':
      return `/assignments${outlet}`;
  }
}

/**
 * The member's notifications (D-210): the unread count, kept fresh by polling and on
 * focus; the list is read when the panel opens. Buzzes the phone when new ones arrive.
 */
export function useNotifications(enabled: boolean) {
  const [unread, setUnread] = useState(0);
  const [items, setItems] = useState<StaffNotificationDto[] | null>(null);
  const last = useRef<number | null>(null);

  const load = useCallback(async () => {
    if (!enabled) return;
    try {
      const res = await api.get<{ notifications: StaffNotificationDto[]; unread: number }>(
        '/tenant/notifications?limit=20',
      );
      setItems(res.notifications);
      setUnread(res.unread);
      if (last.current !== null && res.unread > last.current && 'vibrate' in navigator) {
        navigator.vibrate(150);
      }
      last.current = res.unread;
    } catch {
      // Offline or signed out: the bell keeps what it showed; the next poll tries again.
    }
  }, [enabled]);

  useEffect(() => {
    if (!enabled) return;
    void load();
    const id = setInterval(() => {
      if (document.visibilityState === 'visible') void load();
    }, POLL_MS);
    const onFocus = () => void load();
    window.addEventListener('focus', onFocus);
    return () => {
      clearInterval(id);
      window.removeEventListener('focus', onFocus);
    };
  }, [enabled, load]);

  const markRead = useCallback(async (body: { ids: string[] } | { all: true }) => {
    const res = await api.post<{ unread: number }>('/tenant/notifications/read', body);
    setUnread(res.unread);
    last.current = res.unread;
    const now = Date.now();
    setItems((list) =>
      (list ?? []).map((n) =>
        'all' in body || body.ids.includes(n.id) ? { ...n, readAt: n.readAt ?? now } : n,
      ),
    );
  }, []);

  return { unread, items, load, markRead };
}

/** Whether the signed-in member's role receives any notifications. */
export function useNotificationsEnabled() {
  const { active } = useSession();
  return active ? kindsForRole(active.role).length > 0 : false;
}

/**
 * The bell and its panel. The layout shows it in the top bar on phones and in the sidebar
 * on wider screens, both from one `useNotifications` state.
 */
export function NotificationBell({
  state,
  where,
}: {
  state: ReturnType<typeof useNotifications>;
  where: 'top' | 'side';
}) {
  const { unread, items, load, markRead } = state;
  const [open, setOpen] = useState(false);
  const navigate = useNavigate();
  const { can } = useSession();
  const panel = useRef<HTMLDivElement>(null);
  const box = useRef<HTMLDivElement>(null);
  const button = useRef<HTMLButtonElement>(null);

  useEffect(() => {
    if (!open) return;
    box.current?.focus();
    const onKey = (e: KeyboardEvent) => {
      if (e.key !== 'Escape') return;
      setOpen(false);
      button.current?.focus();
    };
    // Tabbing past the last notification leaves the panel, so it closes.
    const onFocus = (e: FocusEvent) => {
      if (panel.current && !panel.current.contains(e.target as Node)) setOpen(false);
    };
    const onClick = (e: MouseEvent) => {
      if (panel.current && !panel.current.contains(e.target as Node)) setOpen(false);
    };
    window.addEventListener('keydown', onKey);
    window.addEventListener('mousedown', onClick);
    window.addEventListener('focusin', onFocus);
    return () => {
      window.removeEventListener('keydown', onKey);
      window.removeEventListener('mousedown', onClick);
      window.removeEventListener('focusin', onFocus);
    };
  }, [open]);

  const now = Date.now();
  const panelId = `bell-panel-${where}`;
  return (
    <div className={`bell bell--${where}`} ref={panel}>
      <button
        ref={button}
        type="button"
        className="bell__button"
        aria-expanded={open}
        aria-controls={panelId}
        onClick={() => {
          setOpen((v) => !v);
          if (!open) void load();
        }}
      >
        <Icon name="bell" size={20} />
        {unread > 0 ? (
          <span className="bell__count" aria-hidden="true">
            {unread > 99 ? '99+' : unread}
          </span>
        ) : null}
        <span className="visually-hidden">
          Notifications{unread > 0 ? `, ${unread} unread` : ''}
        </span>
      </button>
      {open ? (
        <div
          ref={box}
          tabIndex={-1}
          className="bell__panel"
          id={panelId}
          role="dialog"
          aria-label="Notifications"
        >
          <div className="bell__head">
            <strong>Notifications</strong>
            <button
              type="button"
              className="link"
              disabled={unread === 0}
              onClick={() => void markRead({ all: true })}
            >
              Mark all read
            </button>
          </div>
          {items === null ? (
            <p className="small muted bell__empty">Loading…</p>
          ) : items.length === 0 ? (
            <p className="small muted bell__empty">
              Nothing yet. New orders, calls and tables given to you show up here.
            </p>
          ) : (
            <ul className="bell__list">
              {items.map((n) => {
                const text = notificationText(n);
                return (
                  <li key={n.id} className={n.readAt ? undefined : 'bell__item--unread'}>
                    <button
                      type="button"
                      className="bell__item"
                      onClick={() => {
                        if (!n.readAt) void markRead({ ids: [n.id] });
                        setOpen(false);
                        void navigate(notificationHref(n, can('table.handover.own')));
                      }}
                    >
                      <span className="bell__title">{text.title}</span>
                      <span className="small muted">
                        {text.body} · {formatSince(n.createdAt, now)}
                      </span>
                    </button>
                  </li>
                );
              })}
            </ul>
          )}
        </div>
      ) : null}
    </div>
  );
}
