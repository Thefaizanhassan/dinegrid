import {
  useEffect,
  useId,
  useRef,
  type InputHTMLAttributes,
  type KeyboardEvent,
  type ReactNode,
  type SelectHTMLAttributes,
  type TextareaHTMLAttributes,
} from 'react';
import type { Loadable } from '../lib/hooks';
import { useTitle } from '../lib/title';
import { addToast, dismissToast } from '../lib/toasts';
import { Icon } from './Icon';

type FieldProps = { label: string; error?: string | undefined; hint?: ReactNode };

function FieldShell({
  label,
  error,
  hint,
  id,
  children,
}: FieldProps & { id: string; children: ReactNode }) {
  return (
    <div className={`field${error ? ' field--error' : ''}`}>
      <label htmlFor={id}>{label}</label>
      {children}
      {hint && !error ? (
        <p className="field__hint" id={`${id}-hint`}>
          {hint}
        </p>
      ) : null}
      {error ? (
        <p className="field__error" id={`${id}-error`} role="alert">
          {error}
        </p>
      ) : null}
    </div>
  );
}

function describedBy(id: string, error?: string, hint?: ReactNode) {
  return error ? `${id}-error` : hint ? `${id}-hint` : undefined;
}

export function TextField({
  label,
  error,
  hint,
  ...input
}: FieldProps & InputHTMLAttributes<HTMLInputElement>) {
  const id = useId();
  return (
    <FieldShell id={id} label={label} error={error} hint={hint}>
      <input
        id={id}
        aria-invalid={!!error}
        aria-describedby={describedBy(id, error, hint)}
        {...input}
      />
    </FieldShell>
  );
}

export function TextArea({
  label,
  error,
  hint,
  ...input
}: FieldProps & TextareaHTMLAttributes<HTMLTextAreaElement>) {
  const id = useId();
  return (
    <FieldShell id={id} label={label} error={error} hint={hint}>
      <textarea
        id={id}
        aria-invalid={!!error}
        aria-describedby={describedBy(id, error, hint)}
        {...input}
      />
    </FieldShell>
  );
}

export function SelectField({
  label,
  error,
  hint,
  options,
  groups = [],
  ...select
}: FieldProps &
  SelectHTMLAttributes<HTMLSelectElement> & {
    options: readonly (readonly [string, string])[];
    /** Further options under headings, for a long list. */
    groups?: readonly (readonly [string, readonly (readonly [string, string])[]])[];
  }) {
  const id = useId();
  return (
    <FieldShell id={id} label={label} error={error} hint={hint}>
      <select
        id={id}
        aria-invalid={!!error}
        aria-describedby={describedBy(id, error, hint)}
        {...select}
      >
        {options.map(([value, text]) => (
          <option key={value} value={value}>
            {text}
          </option>
        ))}
        {groups.map(([heading, list]) => (
          <optgroup key={heading} label={heading}>
            {list.map(([value, text]) => (
              <option key={value} value={value}>
                {text}
              </option>
            ))}
          </optgroup>
        ))}
      </select>
    </FieldShell>
  );
}

export function Alert({
  kind = 'error',
  children,
}: {
  kind?: 'error' | 'info' | 'success' | 'warning';
  children: ReactNode;
}) {
  if (!children) return null;
  return (
    <div className={`alert alert--${kind}`} role={kind === 'error' ? 'alert' : 'status'}>
      {children}
    </div>
  );
}

export function Loading({ label = 'Loading…' }: { label?: string }) {
  return (
    <p className="loading" role="status">
      {label}
    </p>
  );
}

/**
 * The three states of a load, the same on every page: waiting for the first answer, failed
 * with a way to try again, or nothing (the page shows its data). Once data is on screen it
 * stays there: a refresh shows only in the shell's bar, and a refresh that fails says so in a
 * message that does not move the page.
 */
export function LoadState({ of, label }: { of: Loadable; label?: string }) {
  const { data, error, loading, reload } = of;
  const id = useId();
  const shown = data !== undefined && data !== null;
  const retry = useRef(reload);
  retry.current = reload;

  useEffect(() => {
    if (!shown || !error) return;
    addToast({
      id,
      kind: 'error',
      content: `This page could not be updated: ${error}`,
      action: { label: 'Try again', run: () => retry.current() },
    });
    return () => dismissToast((t) => t.id === id);
  }, [id, shown, error]);

  if (shown) return null;
  if (error) {
    return (
      <div className="load-error" role="alert">
        <p>{error}</p>
        <button type="button" onClick={reload} disabled={loading}>
          {loading ? 'Trying…' : 'Try again'}
        </button>
      </div>
    );
  }
  return loading ? <Loading {...(label ? { label } : {})} /> : null;
}

/** "Refresh" that keeps its size and says it is working without the page moving. */
export function RefreshButton({
  of,
  label = 'Refresh',
  disabled = false,
}: {
  of: Pick<Loadable, 'loading' | 'reload'>;
  label?: string;
  /** Nothing to refresh yet (no outlet chosen). The button keeps its place. */
  disabled?: boolean;
}) {
  return (
    <button
      type="button"
      disabled={disabled}
      className={of.loading ? 'refresh refresh--busy' : 'refresh'}
      aria-busy={of.loading}
      onClick={() => of.reload()}
    >
      <Icon name="refresh" size={16} />
      {label}
    </button>
  );
}

/**
 * One choice out of a few, all of them visible: tabs inside a page, or a small setting. On a
 * phone the row scrolls sideways instead of wrapping into a block.
 */
export function Segmented<T extends string>({
  label,
  options,
  value,
  onChange,
  as = 'buttons',
}: {
  label: string;
  options: readonly (readonly [T, ReactNode])[];
  value: T;
  onChange: (value: T) => void;
  /** `radio` inside a form, where the choice is a field; `buttons` for views of a page. */
  as?: 'buttons' | 'radio';
}) {
  const row = useRef<HTMLDivElement>(null);

  // Keep the chosen one in sight when the row is wider than the screen.
  useEffect(() => {
    const box = row.current;
    const on = box?.querySelector<HTMLElement>('.is-active');
    if (!box || !on || box.scrollWidth <= box.clientWidth) return;
    box.scrollLeft = on.offsetLeft - (box.clientWidth - on.offsetWidth) / 2;
  }, [value, options.length]);

  function move(e: KeyboardEvent<HTMLDivElement>) {
    const step = { ArrowRight: 1, ArrowDown: 1, ArrowLeft: -1, ArrowUp: -1 }[e.key];
    if (as !== 'radio' || !step) return;
    e.preventDefault();
    const at = options.findIndex(([v]) => v === value);
    const next = options[(at + step + options.length) % options.length];
    if (!next) return;
    onChange(next[0]);
    row.current?.querySelectorAll<HTMLElement>('button')[options.indexOf(next)]?.focus();
  }

  return (
    <div
      ref={row}
      className="segmented"
      role={as === 'radio' ? 'radiogroup' : 'group'}
      aria-label={label}
      onKeyDown={move}
    >
      {options.map(([v, text]) => {
        const on = v === value;
        return (
          <button
            key={v}
            type="button"
            className={on ? 'is-active' : undefined}
            {...(as === 'radio'
              ? { role: 'radio', 'aria-checked': on, tabIndex: on ? 0 : -1 }
              : { 'aria-pressed': on })}
            onClick={() => onChange(v)}
          >
            {text}
          </button>
        );
      })}
    </div>
  );
}

export function PageHeader({
  title,
  tabTitle,
  children,
}: {
  title: string;
  /** The browser tab's text, when it says more than the page's name. */
  tabTitle?: string;
  children?: ReactNode;
}) {
  useTitle(title, tabTitle);
  return (
    <header className="page-header">
      <h1>{title}</h1>
      {children ? <div className="page-header__actions">{children}</div> : null}
    </header>
  );
}

/** "past_due" → "Past due": a stored status in words, for badges and filters. */
export function statusText(status: string): string {
  const words = status.replaceAll('_', ' ');
  return words.charAt(0).toUpperCase() + words.slice(1);
}

export function StatusBadge({ status }: { status: string }) {
  return <span className={`badge badge--${status}`}>{statusText(status)}</span>;
}

/** A titled block whose actions sit on the right of the heading row. */
export function Section({
  title,
  description,
  actions,
  panel = true,
  children,
}: {
  title: ReactNode;
  description?: ReactNode;
  actions?: ReactNode;
  panel?: boolean;
  children?: ReactNode;
}) {
  return (
    <section className={panel ? 'panel section' : 'section'}>
      <div className="section__head">
        <div className="section__title">
          <h2>{title}</h2>
          {description ? <p className="muted small">{description}</p> : null}
        </div>
        {actions ? <div className="section__actions">{actions}</div> : null}
      </div>
      {children}
    </section>
  );
}

/** A compact inline select for filtering a list ("Show: Active"). */
/** Finds rows in a list that is already on the page, as you type. */
export function FilterSearch({
  label,
  value,
  placeholder,
  onChange,
}: {
  label: string;
  value: string;
  placeholder?: string;
  onChange: (value: string) => void;
}) {
  const id = useId();
  return (
    <span className="filter">
      <label htmlFor={id}>{label}</label>
      <input
        id={id}
        type="search"
        value={value}
        placeholder={placeholder}
        enterKeyHint="search"
        onChange={(e) => onChange(e.target.value)}
      />
    </span>
  );
}

export function FilterSelect({
  label,
  options,
  ...select
}: {
  label: string;
  options: readonly (readonly [string, string])[];
} & SelectHTMLAttributes<HTMLSelectElement>) {
  const id = useId();
  return (
    <span className="filter">
      <label htmlFor={id}>{label}</label>
      <select id={id} {...select}>
        {options.map(([value, text]) => (
          <option key={value} value={value}>
            {text}
          </option>
        ))}
      </select>
    </span>
  );
}
