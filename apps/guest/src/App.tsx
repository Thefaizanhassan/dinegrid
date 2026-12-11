import {
  chargesNote,
  FONT_STACKS,
  type GuestStateDto,
  type OutletMenuDto,
  type PublicTableDto,
} from '@dinegrid/shared';
import { useCallback, useEffect, useState, type CSSProperties } from 'react';
import { getJson, GuestApiError } from './api';
import {
  addLine,
  itemCount,
  loadCart,
  placedNotice,
  priceCart,
  saveCart,
  type CartLine,
} from './cart';
import { BillsPanel } from './BillsPanel';
import { CartSheet } from './CartSheet';
import { formatInr, tokenFromPath } from './menu';
import { useTableLive } from './live';
import { HelpPanel } from './HelpPanel';
import { MenuView } from './MenuView';
import { OrdersPanel } from './OrdersPanel';
import { TablePanel } from './TablePanel';

type State =
  | { kind: 'loading' }
  | { kind: 'not-found' }
  | { kind: 'error'; message: string }
  | { kind: 'ready'; table: PublicTableDto; menu: OutletMenuDto };

/**
 * What a table's QR code opens (Task 2.6): the restaurant's branding, the table, the
 * guest's place at it (Task 2.7), the menu of its outlet as the server offers it now, and,
 * once the guest has joined the table, their order (Task 2.9), kept up to date live (Task 3.1),
 * buttons to call a waiter or ask for the bill (Task 3.4), and the table's bills, paid
 * online when the restaurant has connected its Razorpay account (Task 4.5).
 */
export function App() {
  const [token] = useState(() => tokenFromPath(window.location.pathname));
  const [state, setState] = useState<State>({ kind: 'loading' });
  const [joinedHere, setJoinedHere] = useState(false);
  const [cart, setCart] = useState<CartLine[]>(() => (token ? loadCart(token) : []));
  const [cartOpen, setCartOpen] = useState(false);
  const [ordersVersion, setOrdersVersion] = useState(0);
  const [placed, setPlaced] = useState<string | null>(null);
  const [tableVersion, setTableVersion] = useState(0);
  const [helpVersion, setHelpVersion] = useState(0);

  useEffect(() => {
    if (token) saveCart(token, cart);
  }, [token, cart]);

  const tableId = state.kind === 'ready' ? state.table.table.id : null;
  const onGuestState = useCallback(
    (guest: GuestStateDto) => setJoinedHere(guest.session?.diningSession.table.id === tableId),
    [tableId],
  );

  // While at this table, the staff's decisions and other guests' changes arrive by themselves.
  const live = useTableLive(joinedHere, (change) => {
    if (change.table) setTableVersion((v) => v + 1);
    if (change.orders) setOrdersVersion((v) => v + 1);
    if (change.help) setHelpVersion((v) => v + 1);
  });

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
      {token ? (
        <TablePanel table={table} qrToken={token} onState={onGuestState} version={tableVersion} />
      ) : null}
      {placed !== null ? (
        <p className="guest__placed" role="status">
          {placed}
        </p>
      ) : null}
      {joinedHere ? <HelpPanel version={helpVersion} live={live === 'live'} /> : null}
      {joinedHere ? <BillsPanel version={tableVersion} themeColor={r.primaryColor} /> : null}
      {joinedHere ? <OrdersPanel version={ordersVersion} live={live === 'live'} /> : null}
      <MenuView
        menu={state.menu}
        onAdd={
          joinedHere
            ? (line) => setCart((lines) => addLine(lines, line, crypto.randomUUID()))
            : undefined
        }
      />
      <footer className="guest__note">
        {chargesNote(state.menu)}{' '}
        {joinedHere
          ? 'Tap a dish to add it to your order.'
          : 'Join the table above to order from your phone, or order with a member of staff.'}
      </footer>
      {joinedHere && cart.length > 0 ? (
        <button
          type="button"
          className="button button--primary cart-bar"
          aria-haspopup="dialog"
          onClick={() => setCartOpen(true)}
        >
          View order · {itemCount(cart)} {itemCount(cart) === 1 ? 'item' : 'items'}
          {cartTotal(state.menu, cart)}
        </button>
      ) : null}
      {cartOpen ? (
        <CartSheet
          menu={state.menu}
          lines={cart}
          onChange={setCart}
          onPlaced={(order) => {
            setCart([]);
            setPlaced(placedNotice(order));
            setOrdersVersion((v) => v + 1);
          }}
          onMenuStale={() => void load(undefined, true)}
          onClose={() => setCartOpen(false)}
        />
      ) : null}
    </div>
  );
}

/** " · ₹850" for the basket bar, or nothing while a line cannot be priced. */
function cartTotal(menu: OutletMenuDto, cart: CartLine[]): string {
  const { pricing, problems } = priceCart(menu, cart);
  return pricing && problems.size === 0 ? ` · ${formatInr(pricing.totalMinor)}` : '';
}

function errorText(error: unknown): string {
  return error instanceof Error ? error.message : 'Something went wrong. Please try again.';
}
