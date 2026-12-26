import { useEffect, useRef, useSyncExternalStore, type ReactNode } from 'react';
import { useLocation } from 'react-router';
import { addToast, dismissToast, readToasts, subscribeToasts, type Toast } from '../lib/toasts';
import { Icon } from './Icon';

export type Notice = { kind: 'error' | 'success' | 'info'; text: ReactNode } | null;

/**
 * Tells the person what their action did, where they can see it however far down the page
 * they are. Errors stay until they are closed; the rest leave by themselves. Errors about a
 * form's fields stay in the form, next to its button.
 */
export function useNotice(): (notice: Notice) => void {
  return showNotice;
}

function showNotice(notice: Notice): void {
  if (notice) addToast({ kind: notice.kind, content: notice.text });
  else dismissToast((t) => t.kind === 'error');
}

/** For a page someone scans or prints: no earlier message stays in front of its code. */
export function useClearView(): void {
  useEffect(() => dismissToast(() => true), []);
}

/** Rendered once by the shell. */
export function Toaster() {
  const toasts = useSyncExternalStore(subscribeToasts, readToasts);
  const { pathname } = useLocation();

  // An error about the page that was left says nothing about the next one.
  useEffect(() => () => dismissToast((t) => t.kind === 'error'), [pathname]);

  return (
    <div className="toasts" aria-live="polite">
      {toasts.map((t) => (
        <ToastRow key={t.id} toast={t} />
      ))}
    </div>
  );
}

const SECONDS = { success: 5, info: 7 };

function ToastRow({ toast }: { toast: Toast }) {
  const held = useRef(false);
  const { id, kind, leaving } = toast;

  // The clock stops while it is being read (pointer or focus on it) and in a hidden tab.
  useEffect(() => {
    if (kind === 'error' || leaving) return;
    let left = SECONDS[kind] * 1000;
    const timer = setInterval(() => {
      if (held.current || document.visibilityState === 'hidden') return;
      left -= 250;
      if (left <= 0) dismissToast((t) => t.id === id);
    }, 250);
    return () => clearInterval(timer);
  }, [id, kind, leaving, toast.content]);

  return (
    <div
      className={`toast toast--${kind}`}
      data-leaving={leaving ? '' : undefined}
      role={kind === 'error' ? 'alert' : undefined}
      onPointerEnter={() => (held.current = true)}
      onPointerLeave={() => (held.current = false)}
      onFocus={() => (held.current = true)}
      onBlur={() => (held.current = false)}
    >
      <span className="toast__mark" aria-hidden="true">
        <Icon name={kind === 'error' ? 'alert' : 'check'} size={16} />
      </span>
      <div className="toast__text">{toast.content}</div>
      {toast.action ? (
        <button
          type="button"
          className="toast__action"
          onClick={() => {
            toast.action?.run();
            dismissToast((t) => t.id === id);
          }}
        >
          {toast.action.label}
        </button>
      ) : null}
      <button
        type="button"
        className="toast__close"
        aria-label="Dismiss"
        onClick={() => dismissToast((t) => t.id === id)}
      >
        <Icon name="close" size={16} />
      </button>
    </div>
  );
}
