import { useCallback, useEffect, useRef, type ReactNode } from 'react';

/** A little longer than the closing move in styles.css. */
const LEAVE_MS = 200;

/**
 * A sheet over the page: a native modal dialog, so the page behind it cannot be reached,
 * Escape and the phone's back gesture close it and focus returns to what opened it. A tap on
 * the dimmed page closes it too. It leaves the way it came: `onClose` runs once it is gone.
 */
export function Sheet({
  labelledBy,
  className = '',
  onClose,
  children,
}: {
  labelledBy: string;
  className?: string;
  onClose: () => void;
  /** Given what closes the sheet, for its own buttons. */
  children: (close: () => void) => ReactNode;
}) {
  const ref = useRef<HTMLDialogElement>(null);
  const leaving = useRef<ReturnType<typeof setTimeout> | undefined>(undefined);
  const close = useCallback(() => ref.current?.close(), []);

  useEffect(() => {
    const dialog = ref.current;
    if (dialog && !dialog.open) dialog.showModal();
    return () => clearTimeout(leaving.current);
  }, []);

  return (
    <dialog
      ref={ref}
      className={`sheet ${className}`.trim()}
      aria-labelledby={labelledBy}
      onClose={(e) => {
        if (e.target === e.currentTarget) leaving.current = setTimeout(onClose, LEAVE_MS);
      }}
      onClick={(e) => {
        if (e.target === e.currentTarget) close();
      }}
    >
      <div className="sheet__body">{children(close)}</div>
    </dialog>
  );
}
