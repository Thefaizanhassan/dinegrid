import {
  ASSISTANCE_KINDS,
  type AssistanceKind,
  type GuestAssistanceDto,
  type GuestAssistanceListDto,
} from '@dinegrid/shared';
import { useCallback, useEffect, useRef, useState } from 'react';
import { getJson, sendJson } from './api';
import { Freshness } from './fresh';
import { HELP_BUTTON_TEXT, helpStatusText, openOf } from './help';

/** While a request waits and the phone is not live, look again this often. */
const WAITING_REFRESH_MS = 20_000;

/**
 * Call a waiter or ask for the bill (Task 3.4). The server keeps one open request of each
 * kind per table, so a second tap (or another phone at the table) shows the same request.
 * `version` changes when a live update says a request at the table changed.
 */
export function HelpPanel({ version, live = false }: { version: number; live?: boolean }) {
  const [requests, setRequests] = useState<GuestAssistanceDto[] | null>(null);
  const [busy, setBusy] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);

  const fresh = useRef(new Freshness()).current;
  const load = useCallback(
    async (signal?: AbortSignal) => {
      try {
        const data = await fresh.read(() =>
          getJson<GuestAssistanceListDto>('/guest/assistance', signal),
        );
        setRequests(data.requests);
        setError(null);
      } catch (e) {
        if (!signal?.aborted) setError(message(e));
      }
    },
    [fresh],
  );

  useEffect(() => {
    const controller = new AbortController();
    void load(controller.signal);
    return () => controller.abort();
  }, [load, version]);

  const waiting = (requests ?? []).length > 0;
  useEffect(() => {
    if (!waiting || live) return;
    const timer = setInterval(() => {
      if (document.visibilityState === 'visible') void load();
    }, WAITING_REFRESH_MS);
    return () => clearInterval(timer);
  }, [waiting, live, load]);

  async function ask(kind: AssistanceKind) {
    setBusy(kind);
    setError(null);
    try {
      await sendJson('POST', '/guest/assistance', { kind });
      fresh.changed();
      await load();
    } catch (e) {
      setError(message(e));
    } finally {
      setBusy(null);
    }
  }

  async function cancel(id: string) {
    setBusy(id);
    setError(null);
    try {
      const data = await sendJson<GuestAssistanceListDto>(
        'POST',
        `/guest/assistance/${encodeURIComponent(id)}/cancel`,
      );
      fresh.changed();
      setRequests(data.requests);
    } catch (e) {
      setError(message(e));
      await load();
    } finally {
      setBusy(null);
    }
  }

  if (requests === null && error) {
    return (
      <section className="help" aria-labelledby="help-title">
        <h2 id="help-title">Need anything?</h2>
        <p role="alert">{error}</p>
        <button type="button" className="button" onClick={() => void load()}>
          Try again
        </button>
      </section>
    );
  }
  return (
    <section className="help" aria-labelledby="help-title">
      <h2 id="help-title">Need anything?</h2>
      <div className="help__buttons">
        {ASSISTANCE_KINDS.map((kind) => {
          const open = openOf(requests ?? [], kind);
          return open ? (
            <div key={kind} className={`help__state help__state--${open.status}`}>
              <p role="status">{helpStatusText(open)}</p>
              <button
                type="button"
                className="button"
                disabled={busy !== null}
                onClick={() => void cancel(open.id)}
                aria-label={kind === 'bill' ? 'Cancel the bill request' : 'Cancel the call'}
              >
                Cancel
              </button>
            </div>
          ) : (
            <button
              key={kind}
              type="button"
              className="button help__ask"
              disabled={busy !== null || requests === null}
              onClick={() => void ask(kind)}
            >
              {busy === kind ? 'Sending…' : HELP_BUTTON_TEXT[kind]}
            </button>
          );
        })}
      </div>
      {error ? <p role="alert">{error}</p> : null}
    </section>
  );
}

function message(e: unknown): string {
  return e instanceof Error ? e.message : 'Something went wrong. Please try again.';
}
