import {
  useEffect,
  useId,
  useLayoutEffect,
  useRef,
  useState,
  type ReactNode,
  type SyntheticEvent,
} from 'react';
import { Icon } from './Icon';

/**
 * The console's one dialog, on the browser's own <dialog>: focus moves in and stays in,
 * Escape and a tap outside close it, and focus returns to the control that opened it. On
 * phones it rises from the bottom, in reach of the thumb. Render it while it is open.
 */
export function Dialog({
  title,
  titleHidden = false,
  size = 'medium',
  role,
  describedBy,
  footer,
  dirty = false,
  onClose,
  children,
}: {
  title: ReactNode;
  titleHidden?: boolean;
  size?: 'small' | 'medium' | 'large';
  role?: 'alertdialog' | undefined;
  describedBy?: string;
  /** Actions that stay in reach however long the content is. */
  footer?: ReactNode;
  /** Something was typed: Escape, the backdrop and × ask before it is thrown away. */
  dirty?: boolean;
  onClose: () => void;
  children?: ReactNode;
}) {
  const ref = useRef<HTMLDialogElement>(null);
  const titleId = useId();
  const pressedBackdrop = useRef(false);

  useLayoutEffect(() => {
    const dialog = ref.current;
    if (!dialog) return;
    if (!dialog.open) dialog.showModal();
    // The safe answer when there is one, else the title: a field would open the keyboard.
    dialog.querySelector<HTMLElement>('[data-autofocus], h2')?.focus();
    // Closing (not only removing) the dialog is what gives focus back to its opener.
    return () => dialog.close();
  }, []);

  async function leave() {
    if (
      dirty &&
      !(await confirmAction({
        title: 'Close without saving?',
        body: 'What you entered here will be lost.',
        confirmLabel: 'Discard',
        cancelLabel: 'Keep editing',
        danger: true,
      }))
    )
      return;
    ref.current?.close();
  }

  function closed(e: SyntheticEvent<HTMLDialogElement>) {
    // The event arrives late: a dialog that is open again (React's double effects) stays.
    if (e.target === ref.current && !ref.current.open) onClose();
  }

  return (
    <dialog
      ref={ref}
      className={`dialog dialog--${size}`}
      aria-labelledby={titleId}
      aria-describedby={describedBy}
      {...(role ? { role } : {})}
      onClose={closed}
      onCancel={(e) => {
        if (!dirty || e.target !== e.currentTarget) return;
        e.preventDefault();
        void leave();
      }}
      onPointerDown={(e) => {
        pressedBackdrop.current = e.target === e.currentTarget;
      }}
      onClick={(e) => {
        // A press that starts and ends on the dimmed backdrop closes it; one that started
        // inside (selecting text, say) does not.
        if (pressedBackdrop.current && e.target === e.currentTarget) void leave();
      }}
    >
      <div className="dialog__box">
        <header className={titleHidden ? 'dialog__head dialog__head--bare' : 'dialog__head'}>
          <h2 id={titleId} tabIndex={-1} className={titleHidden ? 'visually-hidden' : undefined}>
            {title}
          </h2>
          <button
            type="button"
            className="icon-button icon-button--quiet"
            aria-label="Close"
            onClick={() => void leave()}
          >
            <Icon name="close" />
          </button>
        </header>
        <div className="dialog__body">{children}</div>
        {footer ? <footer className="dialog__foot">{footer}</footer> : null}
      </div>
    </dialog>
  );
}

export type Confirmation = {
  title: string;
  body?: ReactNode;
  /** Names the action ("Archive table"), never "OK". */
  confirmLabel: string;
  cancelLabel?: string;
  danger?: boolean;
};

type Pending = Confirmation & { resolve: (yes: boolean) => void };
let show: ((next: Pending) => void) | null = null;

/** Asks a yes-or-no question in the console's own dialog; resolves to the answer. */
export function confirmAction(question: Confirmation): Promise<boolean> {
  return new Promise((resolve) => {
    if (show) show({ ...question, resolve });
    else resolve(false);
  });
}

/** Rendered once by the app: shows what `confirmAction()` asks. */
export function ConfirmHost() {
  const [pending, setPending] = useState<Pending | null>(null);
  const bodyId = useId();

  useEffect(() => {
    show = (next) =>
      setPending((was) => {
        was?.resolve(false);
        return next;
      });
    return () => {
      show = null;
    };
  }, []);

  if (!pending) return null;
  const answer = (yes: boolean) => {
    pending.resolve(yes);
    setPending(null);
  };
  return (
    <Dialog
      title={pending.title}
      size="small"
      role="alertdialog"
      {...(pending.body ? { describedBy: bodyId } : {})}
      onClose={() => answer(false)}
      footer={
        <>
          {/* Focused first, so Enter pressed out of habit does not destroy anything. */}
          <button type="button" data-autofocus="" onClick={() => answer(false)}>
            {pending.cancelLabel ?? 'Cancel'}
          </button>
          <button
            type="button"
            className={pending.danger ? 'danger' : 'primary'}
            onClick={() => answer(true)}
          >
            {pending.confirmLabel}
          </button>
        </>
      }
    >
      {pending.body ? <div id={bodyId}>{pending.body}</div> : null}
    </Dialog>
  );
}
