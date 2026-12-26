import { chargesNote, type OutletMenuDto, type PublicTableDto } from '@dinegrid/shared';
import { useCallback, useEffect, useMemo, useRef, useState, type ReactNode } from 'react';
import { getJson, GuestApiError } from './api';
import {
  addLine,
  itemCount,
  loadCart,
  loadHere,
  priceCart,
  saveCart,
  saveHere,
  type CartLine,
} from './cart';
import { AfterServicePanel } from './AfterServicePanel';
import { BillsPanel } from './BillsPanel';
import { CartSheet } from './CartSheet';
import { formatInr, tokenFromPath } from './menu';
import { useTableLive } from './live';
import { MenuView } from './MenuView';
import { followedOrder, OrdersPanel, OrderTracker } from './OrdersPanel';
import { GameCorner } from './games/GameCorner';
import { OffersPanel } from './OffersPanel';
import { AccountView } from './AccountView';
import { PhonePanel } from './PhonePanel';
import { AppBar, HelpFab, TabBar, TableActionsSheet, type Tab } from './Shell';
import { isActive } from './tracking';
import { useGuest, useTableOrders } from './useGuest';
import { TablePanel } from './TablePanel';
import { isPreview, usePreviewDesign } from './templates/preview';
import { designOf, designStyle, pageColour, schemeOf } from './templates/theme';
import { TEMPLATE_VIEWS } from './templates';
import { sampleBasket } from './templates/sample';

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
  // The console's design preview (D-208): nothing is saved, joined or ordered.
  const [preview] = useState(() => isPreview());
  const previewDesign = usePreviewDesign(preview);
  // Gallery thumbnails leave out the join panel to show more of the menu.
  const [compact] = useState(
    () => preview && new URLSearchParams(window.location.search).has('compact'),
  );
  const [state, setState] = useState<State>({ kind: 'loading' });
  const [cart, setCart] = useState<CartLine[]>(() => (token && !preview ? loadCart(token) : []));
  const [cartOpen, setCartOpen] = useState(false);
  const [ordersVersion, setOrdersVersion] = useState(0);
  const [justPlaced, setJustPlaced] = useState<string | null>(null);
  const [tab, setTabState] = useState<Tab>('menu');
  const [actionsOpen, setActionsOpen] = useState(false);
  const menuScroll = useRef(0);
  const [tableVersion, setTableVersion] = useState(0);
  const [helpVersion, setHelpVersion] = useState(0);

  useEffect(() => {
    if (token && !preview) saveCart(token, cart);
  }, [token, cart, preview]);

  // The gallery's previews show the basket bar with two dishes of the real menu.
  const menuForSample = state.kind === 'ready' ? state.menu : null;
  useEffect(() => {
    if (preview && menuForSample && new URLSearchParams(window.location.search).has('basket')) {
      setCart((lines) => (lines.length > 0 ? lines : sampleBasket(menuForSample)));
    }
  }, [preview, menuForSample]);

  const tableId = state.kind === 'ready' ? state.table.table.id : null;
  const guest = useGuest(state.kind === 'ready' && !preview && token !== null, tableVersion);
  const session = guest.state?.session ?? null;
  const joinedHere = tableId !== null && session?.diningSession.table.id === tableId;
  // While the server is asked, go by the last visit: the join card does not flash in or out.
  const [wasHere] = useState(() => token !== null && !preview && loadHere(token));
  const known = guest.state !== null;
  useEffect(() => {
    if (token && !preview && known) saveHere(token, joinedHere);
  }, [token, preview, known, joinedHere]);

  // While at this table, the staff's decisions and other guests' changes arrive by themselves.
  const live = useTableLive(joinedHere, (change) => {
    if (change.table) setTableVersion((v) => v + 1);
    if (change.orders) setOrdersVersion((v) => v + 1);
    if (change.help) setHelpVersion((v) => v + 1);
  });

  const tableOrders = useTableOrders(joinedHere, ordersVersion, live === 'live');
  const activeOrders = (tableOrders.orders ?? []).filter((o) => o.isYours && isActive(o)).length;

  // The menu keeps its place: switching away and back returns to the same dish.
  const setTab = useCallback((next: Tab) => {
    setTabState((was) => {
      if (was === next) return was;
      if (was === 'menu') menuScroll.current = window.scrollY;
      return next;
    });
  }, []);
  const shownTab = useRef(tab);
  useEffect(() => {
    if (shownTab.current === tab) return;
    shownTab.current = tab;
    window.scrollTo({ top: tab === 'menu' ? menuScroll.current : 0 });
    // Screen readers and keyboards continue in the section that was opened.
    document.querySelector<HTMLElement>('main:not([hidden])')?.focus({ preventScroll: true });
  }, [tab]);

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

  const counts = useMemo(() => {
    const map = new Map<string, number>();
    for (const l of cart) map.set(l.itemId, (map.get(l.itemId) ?? 0) + l.quantity);
    return map;
  }, [cart]);

  const restaurant = state.kind === 'ready' ? state.table.restaurant : null;
  const design = restaurant ? designOf(restaurant, previewDesign) : null;

  useEffect(() => {
    if (!restaurant || !design) return;
    document.title = `${restaurant.name} · Menu`;
    const page = pageColour(design, restaurant);
    document.body.style.background = page ?? '';
    document
      .querySelector('meta[name="theme-color"]')
      ?.setAttribute('content', page ?? restaurant.primaryColor);
  }, [restaurant, design]);

  if (state.kind === 'loading') {
    return (
      <main className="guest guest--waiting">
        <p className="visually-hidden" role="status">
          Loading the menu…
        </p>
        <MenuOutline />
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
  const d = designOf(r, previewDesign);
  const view = TEMPLATE_VIEWS[d.templateId];
  const canOrder = joinedHere || preview;
  const signedIn = session?.customer != null;
  const showHelp = joinedHere || preview;
  const openActions = () => setActionsOpen(true);
  const followed = tableOrders.orders ? followedOrder(tableOrders.orders, justPlaced) : null;
  const hasCart = canOrder && cart.length > 0;

  const joinCard = preview ? (
    compact ? null : (
      <section className="seat" aria-labelledby="seat-title">
        <h2 id="seat-title">Join table {table.code}</h2>
        <p className="seat__hint">
          This is a preview. Guests join the table here; joining and ordering are off.
        </p>
        <button type="button" className="button button--primary" disabled>
          Join table
        </button>
      </section>
    )
  ) : token ? (
    <TablePanel
      table={table}
      qrToken={token}
      needsLocation={branch.needsLocation}
      state={guest.state}
      loadError={guest.error}
      onState={guest.setState}
      onReload={() => void guest.reload()}
    />
  ) : null;

  return (
    <div
      className={`guest guest--${schemeOf(d, r)} tpl tpl--app tpl-${d.templateId}${preview ? ' tpl--preview' : ''}${hasCart && tab === 'menu' ? ' tpl--cart' : ''}`}
      style={designStyle(d, r)}
    >
      <AppBar
        name={r.name}
        tableCode={table.code}
        tab={tab}
        signedIn={signedIn}
        onAccount={() => setTab(tab === 'account' ? 'menu' : 'account')}
        onHelp={showHelp && d.tableActions === 'header' ? openActions : null}
      />
      <main className="tabs__menu" tabIndex={-1} hidden={tab !== 'menu'}>
        <view.Header restaurant={r} branch={branch} table={table} design={d} menu={state.menu} />
        {d.showPromo && r.promoMessage ? <p className="guest__promo">{r.promoMessage}</p> : null}
        {joinedHere || (!known && wasHere) || tab !== 'menu' ? null : joinCard}
        <MenuView
          menu={state.menu}
          view={view}
          design={d}
          table={table}
          counts={counts}
          vegDefault={session?.customer?.prefersVeg ?? false}
          onAdd={
            canOrder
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
        {hasCart ? (
          <view.CartBar
            count={itemCount(cart)}
            total={cartTotal(state.menu, cart)}
            onOpen={() => setCartOpen(true)}
          />
        ) : null}
      </main>
      {tab === 'orders' ? (
        <main className="tabs__panel" tabIndex={-1} aria-label="Your orders">
          {preview ? (
            <Empty title="Order tracking">
              This is a preview. After ordering, guests follow each order here: placed, confirmed,
              being prepared, ready and served.
            </Empty>
          ) : !joinedHere ? (
            <Empty title="No orders yet" action={['Join the table', () => setTab('table')]}>
              Join the table to order from your phone and follow your order here.
            </Empty>
          ) : tableOrders.orders === null ? (
            tableOrders.error ? (
              <Empty
                title="Could not load orders"
                action={['Try again', () => void tableOrders.reload()]}
              >
                {tableOrders.error}
              </Empty>
            ) : (
              <p className="tabs__loading" role="status">
                Loading orders…
              </p>
            )
          ) : tableOrders.orders.length === 0 ? (
            <Empty title="No orders yet" action={['Browse the menu', () => setTab('menu')]}>
              Orders placed at this table appear here, with where each one stands.
            </Empty>
          ) : (
            <>
              {followed ? <OrderTracker order={followed} /> : null}
              {followed ? <GameCorner order={followed} /> : null}
              <OrdersPanel
                orders={tableOrders.orders}
                error={tableOrders.error}
                onRefresh={() => void tableOrders.reload()}
              />
            </>
          )}
        </main>
      ) : null}
      {tab === 'table' ? (
        <main className="tabs__panel" tabIndex={-1} aria-label={`Table ${table.code}`}>
          {joinCard}
          {joinedHere ? <BillsPanel version={tableVersion} themeColor={r.primaryColor} /> : null}
          {joinedHere ? <AfterServicePanel version={tableVersion} /> : null}
          {joinedHere ? <OffersPanel /> : null}
          {joinedHere ? (
            <section className="seat tabs__help">
              <h2>Need anything?</h2>
              <p className="seat__hint">Call a waiter or ask for the bill from your phone.</p>
              <button type="button" className="button" onClick={openActions}>
                Call a waiter or ask for the bill
              </button>
            </section>
          ) : null}
        </main>
      ) : null}
      {tab === 'account' ? (
        <main className="tabs__panel" tabIndex={-1} aria-label="Your account">
          {preview ? (
            <Empty title="Your account">
              This is a preview. Guests sign in here with a code sent to their phone, then see their
              details, settings and past orders.
            </Empty>
          ) : !joinedHere || !session ? (
            <>
              <Empty title="Sign in with your phone">
                Join the table first; then verify your number to keep your orders and settings with
                this restaurant.
              </Empty>
              {joinCard}
            </>
          ) : session.customer ? (
            <AccountView
              session={session}
              onState={guest.setState}
              onPreferences={() => void guest.reload()}
            />
          ) : guest.state?.phoneVerification ? (
            <section className="seat">
              <PhonePanel session={session} onState={guest.setState} startOpen />
              <p className="seat__hint">
                Your number becomes your account with this restaurant: your name, settings and past
                orders. It is never shown in full.
              </p>
            </section>
          ) : (
            <Empty title="Accounts are not available here">
              This restaurant does not offer sign-in by phone yet. You can still order as a guest.
            </Empty>
          )}
          <nav className="legal-links" aria-label="DineGrid policies">
            <a href="/legal/privacy">Privacy</a>
            <a href="/legal/terms">Terms</a>
            <a href="/legal/cookies">Cookies</a>
            <a href="/legal/refunds">Refunds</a>
            <a href="/legal/contact">Contact</a>
          </nav>
        </main>
      ) : null}
      {showHelp && d.tableActions === 'floating' ? (
        <HelpFab onClick={openActions} raised={hasCart && tab === 'menu'} />
      ) : null}
      <TabBar
        tab={tab}
        onTab={setTab}
        activeOrders={activeOrders}
        onHelp={showHelp && d.tableActions === 'tab-bar' ? openActions : null}
      />
      {actionsOpen ? (
        <TableActionsSheet
          placement={d.tableActions}
          tableCode={table.code}
          joined={joinedHere}
          preview={preview}
          helpVersion={helpVersion}
          live={live === 'live'}
          onState={guest.setState}
          onClose={() => setActionsOpen(false)}
        />
      ) : null}
      {cartOpen ? (
        <CartSheet
          menu={state.menu}
          preview={preview}
          needsLocation={branch.needsLocation}
          lines={cart}
          onChange={setCart}
          onPlaced={(order) => {
            setCart([]);
            setJustPlaced(order.id);
            setOrdersVersion((v) => v + 1);
            setCartOpen(false);
            setTab('orders');
          }}
          onMenuStale={() => void load(undefined, true)}
          onClose={() => setCartOpen(false)}
        />
      ) : null}
    </div>
  );
}

/** The shape of a menu, while it is on its way. */
function MenuOutline() {
  return (
    <div className="outline" aria-hidden="true">
      <span className="outline__bar" />
      <span className="outline__title" />
      <span className="outline__card" />
      {Array.from({ length: 5 }, (_, i) => (
        <span key={i} className="outline__dish" />
      ))}
    </div>
  );
}

/** A calm empty or explanatory state for a tab, with one way forward. */
function Empty({
  title,
  children,
  action,
}: {
  title: string;
  children: ReactNode;
  action?: [string, () => void];
}) {
  return (
    <section className="empty">
      <h2>{title}</h2>
      <p>{children}</p>
      {action ? (
        <button type="button" className="button button--primary" onClick={action[1]}>
          {action[0]}
        </button>
      ) : null}
    </section>
  );
}

/** "₹850" for the basket bar, or '' while a line cannot be priced. */
function cartTotal(menu: OutletMenuDto, cart: CartLine[]): string {
  const { pricing, problems } = priceCart(menu, cart);
  return pricing && problems.size === 0 ? formatInr(pricing.totalMinor) : '';
}

function errorText(error: unknown): string {
  return error instanceof Error ? error.message : 'Something went wrong. Please try again.';
}
