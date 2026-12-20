import { useEffect, useRef, useState } from 'react';
import { copyText } from '../lib/copy';

/**
 * The one copy button (owner request, D-225): copies `text`, says "Copied" for a moment or
 * that copying was blocked, and announces the result to screen readers.
 */
export function CopyButton({
  text,
  label = 'Copy link',
  className,
  describedBy,
}: {
  text: string;
  label?: string;
  className?: string;
  /** What is copied, for screen readers ("Copy link" alone is ambiguous in a list). */
  describedBy?: string;
}) {
  const [state, setState] = useState<'idle' | 'copied' | 'failed'>('idle');
  const timer = useRef<number | undefined>(undefined);
  useEffect(() => () => window.clearTimeout(timer.current), []);
  // A new link starts fresh.
  useEffect(() => setState('idle'), [text]);

  async function copy() {
    const ok = await copyText(text);
    setState(ok ? 'copied' : 'failed');
    window.clearTimeout(timer.current);
    timer.current = window.setTimeout(() => setState('idle'), ok ? 2500 : 6000);
  }

  return (
    <span className="copy-button">
      <button
        type="button"
        className={['copy-button__button', className].filter(Boolean).join(' ')}
        onClick={() => void copy()}
        aria-describedby={describedBy}
        data-state={state}
      >
        {state === 'copied' ? 'Copied' : label}
      </button>
      <span className="copy-button__note" role="status" aria-live="polite">
        {state === 'failed' ? 'Copying is blocked here: select the link and copy it.' : ''}
        {state === 'copied' ? (
          <span className="visually-hidden">Copied to the clipboard</span>
        ) : null}
      </span>
    </span>
  );
}
