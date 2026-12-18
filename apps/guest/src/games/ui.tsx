import type { ReactNode } from 'react';

/** A row of choices, one pressed. */
export function Choices<T extends string | number>({
  label,
  value,
  options,
  onChange,
}: {
  label: string;
  value: T;
  options: readonly (readonly [T, string])[];
  onChange: (v: T) => void;
}) {
  return (
    <div className="g-choices" role="group" aria-label={label}>
      {options.map(([v, text]) => (
        <button
          key={String(v)}
          type="button"
          className="g-chip"
          aria-pressed={v === value}
          onClick={() => onChange(v)}
        >
          {text}
        </button>
      ))}
    </div>
  );
}

/** What the game says now: whose turn, who won. Read out to screen readers. */
export function Status({
  children,
  tone,
}: {
  children: ReactNode;
  tone?: 'win' | 'lose' | undefined;
}) {
  return (
    <p className={`g-status${tone ? ` g-status--${tone}` : ''}`} role="status" aria-live="polite">
      {children}
    </p>
  );
}

export function Scores({ items }: { items: readonly (readonly [string, number | string])[] }) {
  return (
    <dl className="g-scores">
      {items.map(([k, v]) => (
        <div key={k}>
          <dt>{k}</dt>
          <dd>{v}</dd>
        </div>
      ))}
    </dl>
  );
}

export function Die({ value, rolling }: { value: number | null; rolling: boolean }) {
  const faces = ['', '⚀', '⚁', '⚂', '⚃', '⚄', '⚅'];
  return (
    <span className={`g-die${rolling ? ' g-die--rolling' : ''}`} aria-hidden="true">
      {value ? faces[value] : '🎲'}
    </span>
  );
}

/** A pause that resolves only while the game is on screen. */
export const wait = (ms: number) => new Promise<void>((r) => window.setTimeout(r, ms));
