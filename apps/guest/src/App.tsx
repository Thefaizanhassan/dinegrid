import { FONT_STACKS, type OutletMenuDto, type PublicTableDto } from '@dinegrid/shared';
import { useCallback, useEffect, useState, type CSSProperties } from 'react';
import { getJson, GuestApiError } from './api';
import { tokenFromPath } from './menu';
import { MenuView } from './MenuView';
import { TablePanel } from './TablePanel';

type State =
  | { kind: 'loading' }
  | { kind: 'not-found' }
  | { kind: 'error'; message: string }
  | { kind: 'ready'; table: PublicTableDto; menu: OutletMenuDto };

/**
 * What a table's QR code opens (Task 2.6): the restaurant's branding, the table, the
 * guest's place at it (Task 2.7), and the menu of its outlet as the server offers it now. Ordering arrives in later tasks; until
 * then the page says so instead of showing buttons that do nothing.
 */
export function App() {
  const [token] = useState(() => tokenFromPath(window.location.pathname));
  const [state, setState] = useState<State>({ kind: 'loading' });

  /** `quietly`: a refresh in the background keeps the menu on screen if it fails. */
  const load = useCallback(
    async (signal?: AbortSignal, quietly = false) => {
      if (!token) {
        setState({ kind: 'not-found' });
        return;
      }
      const path = `/public/tables/${encodeURIComponent(token)}`;
      try {
        const [table, { menu }] = await Promise.all([
          getJson<PublicTableDto>(path, signal),
          getJson<{ menu: OutletMenuDto }>(`${path}/menu`, signal),
        ]);
        setState({ kind: 'ready', table, menu });
      } catch (error) {
        if (signal?.aborted) return;
        if (error instanceof GuestApiError && error.status === 404) setState({ kind: 'not-found' });
        else if (!quietly) setState({ kind: 'error', message: errorText(error) });
      }
    },
    [token],
  );

  useEffect(() => {
    const controller = new AbortController();
    void load(controller.signal);
    return () => controller.abort();
  }, [load]);

  // Items sell out during service: look again whenever the guest comes back to the page.
  useEffect(() => {
    const onVisible = () => {
      if (document.visibilityState === 'visible') void load(undefined, true);
    };
    document.addEventListener('visibilitychange', onVisible);
    return () => document.removeEventListener('visibilitychange', onVisible);
  }, [load]);

  useEffect(() => {
    if (state.kind !== 'ready') return;
    const r = state.table.restaurant;
    document.title = `${r.name} · Menu`;
    document.querySelector('meta[name="theme-color"]')?.setAttribute('content', r.primaryColor);
  }, [state]);

  if (state.kind === 'loading') {
    return (
      <main className="guest guest--plain">
        <p role="status">Loading the menu…</p>
      </main>
    );
  }
  if (state.kind === 'not-found') {
    return (
      <main className="guest guest--plain">
        <h1>This QR code is not active</h1>
        <p>Please ask a member of staff for help.</p>
      </main>
    );
  }
  if (state.kind === 'error') {
    return (
      <main className="guest guest--plain">
        <h1>Something went wrong</h1>
        <p role="alert">{state.message}</p>
        <button type="button" className="button" onClick={() => void load()}>
          Try again
        </button>
      </main>
    );
  }

  const { restaurant: r, branch, table } = state.table;
  const style = {
    '--guest-primary': r.primaryColor,
    '--guest-accent': r.accentColor,
    fontFamily: FONT_STACKS[r.fontFamily],
  } as CSSProperties;

  return (
    <div className={`guest guest--${r.themeMode}`} style={style}>
      {r.bannerUrl ? <img className="guest__banner" src={r.bannerUrl} alt="" /> : null}
      <header className="guest__head">
        {r.logoUrl ? (
          <img className="guest__logo" src={r.logoUrl} alt={`Logo of ${r.name}`} />
        ) : null}
        <div>
          <h1>{r.name}</h1>
          <p className="guest__outlet">{branch.name}</p>
        </div>
        <p className="guest__table" aria-label="Your table">
          <span className="guest__table-code">Table {table.code}</span>
          <span className="guest__floor">{table.floorName}</span>
        </p>
      </header>
      {r.promoMessage ? <p className="guest__promo">{r.promoMessage}</p> : null}
      {token ? <TablePanel table={table} qrToken={token} /> : null}
      <MenuView menu={state.menu} />
      <footer className="guest__note">
        Ordering from your phone is not available here yet. A member of staff will take your order.
      </footer>
    </div>
  );
}

function errorText(error: unknown): string {
  return error instanceof Error ? error.message : 'Something went wrong. Please try again.';
}
