import { GUEST_NAME_MAX_LENGTH, type GuestStateDto, type PublicTableDto } from '@dinegrid/shared';
import { useState, type FormEvent } from 'react';
import { GuestApiError, sendJson } from './api';
import { sendFromHere } from './location';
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
  needsLocation,
  state,
  loadError,
  onState,
  onReload,
}: {
  table: Table;
  qrToken: string;
  /** This outlet checks that the phone is there before it joins. */
  needsLocation: boolean;
  /** The guest's place as the server last answered (null while it loads). */
  state: GuestStateDto | null;
  loadError: string | null;
  onState: (state: GuestStateDto) => void;
  onReload: () => void;
}) {
  const [name, setName] = useState('');
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [editing, setEditing] = useState(false);
  const [confirmLeave, setConfirmLeave] = useState(false);

  async function act(run: () => Promise<GuestStateDto>) {
    setBusy(true);
    setError(null);
    try {
      onState(await run());
      setEditing(false);
      setConfirmLeave(false);
    } catch (e) {
      setError(message(e));
      // A table closed meanwhile: show what the server says now.
      if (e instanceof GuestApiError && (e.status === 401 || e.status === 409)) onReload();
    } finally {
      setBusy(false);
    }
  }

  const join = (e: FormEvent) => {
    e.preventDefault();
    void act(() =>
      sendFromHere(needsLocation, (location) =>
        sendJson<GuestStateDto>('POST', '/guest/session', {
          qrToken,
          displayName: name.trim() === '' ? null : name,
          ...(location ? { location } : {}),
        }),
      ),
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

  if (state === null && loadError) {
    return (
      <section className="seat" aria-label="Your table">
        <p role="alert">{loadError}</p>
        <button type="button" className="button" onClick={onReload}>
          Try again
        </button>
      </section>
    );
  }

  // Until the server answers, the form is there but waits: nothing moves when it does.
  const session = state?.session ?? null;
  const here = session !== null && session.diningSession.table.id === table.id;

  if (!here) {
    return (
      <section className="seat" aria-labelledby="seat-title">
        <h2 id="seat-title">Join table {table.code}</h2>
        {state?.ended ? <p role="status">{endedMessage(state.ended)}</p> : null}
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
        {needsLocation ? (
          <p className="seat__hint">
            This outlet takes orders only from guests who are here, so your phone will ask for your
            location. It is used for this check and not stored.
          </p>
        ) : null}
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
          <button
            type="submit"
            className="button button--primary"
            disabled={busy || state === null}
          >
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
        <div className="seat__actions" role="group" aria-label="Leave table?">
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
        <div className="seat__actions seat__actions--pair">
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
            Leave table
          </button>
        </div>
      )}
      {error ? <p role="alert">{error}</p> : null}
    </section>
  );
}

function message(error: unknown): string {
  if (error instanceof GuestApiError && error.status === 422) return 'Use letters and spaces only.';
  return error instanceof Error ? error.message : 'Something went wrong. Please try again.';
}
