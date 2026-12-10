import { GUEST_NAME_MAX_LENGTH, type GuestStateDto, type PublicTableDto } from '@dinegrid/shared';
import { useCallback, useEffect, useState, type FormEvent } from 'react';
import { getJson, GuestApiError, sendJson } from './api';
import { PhonePanel } from './PhonePanel';
import { endedMessage, peopleAtTable, peopleCount } from './table';

type Table = PublicTableDto['table'];

/**
 * The guest's place at the table (Task 2.7). Joining is a deliberate tap, so a quick scan
 * to read the menu does not open the table. Everyone at the table can join from their own
 * phone; each sees who else has joined. The server keeps the place in an HttpOnly cookie,
 * so this component only ever sees what the server answers.
 */
export function TablePanel({
  table,
  qrToken,
  onState,
  version = 0,
}: {
  table: Table;
  qrToken: string;
  /** Changes when the place should be read again (a live update about this table). */
  version?: number;
  /** Told whenever the guest's place changes (the app shows ordering only once joined). */
  onState?: (state: GuestStateDto) => void;
}) {
  const [state, setState] = useState<GuestStateDto | null>(null);
  const [name, setName] = useState('');
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [editing, setEditing] = useState(false);
  const [confirmLeave, setConfirmLeave] = useState(false);

  useEffect(() => {
    if (state) onState?.(state);
  }, [state, onState]);

  const load = useCallback(async (signal?: AbortSignal) => {
    try {
      setState(await getJson<GuestStateDto>('/guest/session', signal));
    } catch (e) {
      if (!signal?.aborted) setError(message(e));
    }
  }, []);

  useEffect(() => {
    const controller = new AbortController();
    void load(controller.signal);
    // The table may have been closed by staff while the phone was put away.
    const onVisible = () => {
      if (document.visibilityState === 'visible') void load();
    };
    document.addEventListener('visibilitychange', onVisible);
    return () => {
      controller.abort();
      document.removeEventListener('visibilitychange', onVisible);
    };
  }, [load]);

  useEffect(() => {
    if (version === 0) return;
    const controller = new AbortController();
    void load(controller.signal);
    return () => controller.abort();
  }, [version, load]);

  async function act(run: () => Promise<GuestStateDto>) {
    setBusy(true);
    setError(null);
    try {
      setState(await run());
      setEditing(false);
      setConfirmLeave(false);
    } catch (e) {
      setError(message(e));
      // A table closed meanwhile: show what the server says now.
      if (e instanceof GuestApiError && (e.status === 401 || e.status === 409)) void load();
    } finally {
      setBusy(false);
    }
  }

  const join = (e: FormEvent) => {
    e.preventDefault();
    void act(() =>
      sendJson<GuestStateDto>('POST', '/guest/session', {
        qrToken,
        displayName: name.trim() === '' ? null : name,
      }),
    );
  };

  const rename = (e: FormEvent) => {
    e.preventDefault();
    void act(() =>
      sendJson<GuestStateDto>('PATCH', '/guest/session', {
        displayName: name.trim() === '' ? null : name,
      }),
    );
  };

  if (state === null) {
    return error ? (
      <section className="seat" aria-label="Your table">
        <p role="alert">{error}</p>
        <button type="button" className="button" onClick={() => void load()}>
          Try again
        </button>
      </section>
    ) : null;
  }

  const session = state.session;
  const here = session !== null && session.diningSession.table.id === table.id;

  if (!here) {
    return (
      <section className="seat" aria-labelledby="seat-title">
        <h2 id="seat-title">Join table {table.code}</h2>
        {state.ended ? <p role="status">{endedMessage(state.ended)}</p> : null}
        {session ? (
          <p>
            This phone is at table {session.diningSession.table.code}. Joining here moves you to
            this table.
          </p>
        ) : null}
        <p className="seat__hint">
          Let the restaurant know you are at this table. Everyone at the table can join from their
          own phone.
        </p>
        <form className="seat__form" onSubmit={join}>
          <label>
            Your first name <span className="seat__optional">(optional)</span>
            <input
              value={name}
              onChange={(e) => setName(e.target.value)}
              maxLength={GUEST_NAME_MAX_LENGTH}
              autoComplete="given-name"
            />
          </label>
          <button type="submit" className="button button--primary" disabled={busy}>
            {busy ? 'Joining…' : 'Join table'}
          </button>
        </form>
        {error ? <p role="alert">{error}</p> : null}
      </section>
    );
  }

  const guests = session.diningSession.guests;
  return (
    <section className="seat seat--joined" aria-labelledby="seat-title">
      <h2 id="seat-title">You are at table {table.code}</h2>
      <p>
        {peopleCount(guests.length)} at this table: {peopleAtTable(guests)}
      </p>
      {editing ? (
        <form className="seat__form" onSubmit={rename}>
          <label>
            Your first name
            <input
              value={name}
              onChange={(e) => setName(e.target.value)}
              maxLength={GUEST_NAME_MAX_LENGTH}
              autoComplete="given-name"
              autoFocus
            />
          </label>
          <div className="seat__actions">
            <button type="submit" className="button button--primary" disabled={busy}>
              Save name
            </button>
            <button type="button" className="button" onClick={() => setEditing(false)}>
              Cancel
            </button>
          </div>
        </form>
      ) : confirmLeave ? (
        <div className="seat__actions" role="group" aria-label="Leave the table?">
          <span>Leave table {table.code}?</span>
          <button
            type="button"
            className="button"
            disabled={busy}
            onClick={() => void act(() => sendJson<GuestStateDto>('DELETE', '/guest/session'))}
          >
            Leave
          </button>
          <button type="button" className="button" onClick={() => setConfirmLeave(false)}>
            Stay
          </button>
        </div>
      ) : (
        <div className="seat__actions">
          <button
            type="button"
            className="button"
            onClick={() => {
              setName(session.displayName ?? '');
              setEditing(true);
            }}
          >
            {session.displayName ? 'Change name' : 'Add your name'}
          </button>
          <button type="button" className="button" onClick={() => setConfirmLeave(true)}>
            Leave the table
          </button>
        </div>
      )}
      {error ? <p role="alert">{error}</p> : null}
      {state.phoneVerification ? <PhonePanel session={session} onState={setState} /> : null}
    </section>
  );
}

function message(error: unknown): string {
  if (error instanceof GuestApiError && error.status === 422) return 'Use letters and spaces only.';
  return error instanceof Error ? error.message : 'Something went wrong. Please try again.';
}
