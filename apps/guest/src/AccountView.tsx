import {
  GUEST_NAME_MAX_LENGTH,
  type CustomerAccountDto,
  type CustomerOrderDto,
  type CustomerPointsDto,
  type GuestOrderDto,
  type GuestSessionDto,
  type GuestStateDto,
} from '@dinegrid/shared';
import { useCallback, useEffect, useState, type FormEvent } from 'react';
import { GuestApiError, getJson, sendJson } from './api';
import { orderStatusText } from './cart';
import { formatInr } from './menu';
import { lineText, OrderTracker } from './OrdersPanel';
import { isActive } from './tracking';
import { errorText } from './useGuest';

const dateFormat = new Intl.DateTimeFormat('en-IN', {
  day: 'numeric',
  month: 'short',
  year: 'numeric',
});

/**
 * The verified customer's own account with this restaurant (D-211, D-214): their name, the
 * number (masked), the veg-only setting and their orders, current and past, each opening to
 * its details. Every read and change goes through the table's cookie and the verified number
 * behind it, so a phone only ever sees its own customer's data.
 */
export function AccountView({
  session,
  onState,
  onPreferences,
}: {
  session: GuestSessionDto;
  onState: (state: GuestStateDto) => void;
  /** The saved settings changed: the menu follows them. */
  onPreferences: () => void;
}) {
  const [account, setAccount] = useState<CustomerAccountDto | null>(null);
  const [loadError, setLoadError] = useState<string | null>(null);
  const [editing, setEditing] = useState(false);
  const [name, setName] = useState('');
  const [busy, setBusy] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [saved, setSaved] = useState<string | null>(null);

  const load = useCallback(async (signal?: AbortSignal) => {
    try {
      setAccount(await getJson<CustomerAccountDto>('/guest/session/account', signal));
      setLoadError(null);
    } catch (e) {
      if (!signal?.aborted) setLoadError(errorText(e));
    }
  }, []);

  useEffect(() => {
    const controller = new AbortController();
    void load(controller.signal);
    return () => controller.abort();
  }, [load]);

  async function run(what: string, task: () => Promise<void>, done: string | null = null) {
    setBusy(what);
    setError(null);
    setSaved(null);
    try {
      await task();
      setSaved(done);
    } catch (e) {
      setError(message(e));
    } finally {
      setBusy(null);
    }
  }

  const rename = (e: FormEvent) => {
    e.preventDefault();
    void run(
      'name',
      async () => {
        onState(
          await sendJson<GuestStateDto>('PATCH', '/guest/session', {
            displayName: name.trim() === '' ? null : name,
          }),
        );
        setEditing(false);
        await load();
      },
      'Name saved.',
    );
  };

  const setVeg = (prefersVeg: boolean) =>
    void run(
      'veg',
      async () => {
        setAccount(
          await sendJson<CustomerAccountDto>('PATCH', '/guest/session/account', { prefersVeg }),
        );
        onPreferences();
      },
      'Saved.',
    );

  const setOffers = (marketingOptIn: boolean) =>
    void run(
      'offers',
      async () =>
        setAccount(
          await sendJson<CustomerAccountDto>('PATCH', '/guest/session/account', { marketingOptIn }),
        ),
      'Saved.',
    );

  const shownName = account?.name ?? session.customer?.name ?? session.displayName;
  const current = account?.orders.filter((o) => o.thisVisit && o.status !== 'rejected') ?? [];
  const past = account?.orders.filter((o) => !current.includes(o)) ?? [];

  return (
    <div className="account">
      <section className="account__card" aria-labelledby="account-title">
        <span className="account__avatar" aria-hidden="true">
          {(shownName ?? '').trim().charAt(0).toUpperCase() || '☺'}
        </span>
        <div className="account__who">
          <h2 id="account-title">{shownName ?? 'Your account'}</h2>
          <p className="account__welcome">
            {session.customer?.returning
              ? `Welcome back${shownName ? `, ${shownName}` : ''}!`
              : `You are saved as a guest of this restaurant${shownName ? `, ${shownName}` : ''}.`}
          </p>
          <p className="seat__hint">
            {session.phone}
            {account
              ? ` · guest since ${dateFormat.format(account.since)} · ${account.visits} ${
                  account.visits === 1 ? 'visit' : 'visits'
                }`
              : ''}
          </p>
        </div>
      </section>

      {account?.loyalty ? <PointsCard points={account.loyalty} /> : null}

      <section className="account__section" aria-labelledby="profile-title">
        <h3 id="profile-title">Your details</h3>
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
            <div className="seat__actions seat__actions--pair">
              <button type="submit" className="button button--primary" disabled={busy !== null}>
                {busy === 'name' ? 'Saving…' : 'Save name'}
              </button>
              <button type="button" className="button" onClick={() => setEditing(false)}>
                Cancel
              </button>
            </div>
          </form>
        ) : (
          <dl className="account__details">
            <div>
              <dt>Name</dt>
              <dd>{shownName ?? 'Not given'}</dd>
            </div>
            <div>
              <dt>Mobile</dt>
              <dd>{session.phone}</dd>
            </div>
          </dl>
        )}
        {editing ? null : (
          <div className="seat__actions seat__actions--pair">
            <button
              type="button"
              className="button"
              onClick={() => {
                setName(shownName ?? '');
                setEditing(true);
              }}
            >
              Edit name
            </button>
            <button
              type="button"
              className="button"
              disabled={busy !== null}
              onClick={() =>
                void run('phone', async () =>
                  onState(await sendJson<GuestStateDto>('DELETE', '/guest/session/phone')),
                )
              }
            >
              {busy === 'phone' ? 'Signing out…' : 'Not my number'}
            </button>
          </div>
        )}
      </section>

      <section className="account__section" aria-labelledby="prefs-title">
        <h3 id="prefs-title">Preferences</h3>
        <label className="switch">
          <span>
            Show vegetarian dishes only
            <span className="seat__hint switch__hint">The menu opens with Veg only on.</span>
          </span>
          <input
            type="checkbox"
            role="switch"
            checked={account?.prefersVeg ?? session.customer?.prefersVeg ?? false}
            disabled={account === null || busy !== null}
            onChange={(e) => setVeg(e.target.checked)}
          />
        </label>
        <label className="switch">
          <span>
            Tell me about offers
            <span className="seat__hint switch__hint">
              This restaurant may contact you about offers. Turn it off at any time.
            </span>
          </span>
          <input
            type="checkbox"
            role="switch"
            checked={account?.marketingOptIn ?? false}
            disabled={account === null || busy !== null}
            onChange={(e) => setOffers(e.target.checked)}
          />
        </label>
      </section>

      {saved ? (
        <p className="account__saved" role="status">
          {saved}
        </p>
      ) : null}
      {error ? <p role="alert">{error}</p> : null}

      {account === null ? (
        loadError ? (
          <div className="account__section">
            <p role="alert">{loadError}</p>
            <button type="button" className="button" onClick={() => void load()}>
              Try again
            </button>
          </div>
        ) : (
          <p className="account__section" role="status">
            Loading your orders…
          </p>
        )
      ) : (
        <>
          <OrderList title="Current orders" orders={current} empty="Nothing on its way." />
          <OrderList title="Previous orders" orders={past} empty="No earlier orders yet." />
        </>
      )}
    </div>
  );
}

/** The customer's points here, what they are worth and the way to the next tier (D-237). */
function PointsCard({ points: p }: { points: CustomerPointsDto }) {
  return (
    <section className="account__section points" aria-labelledby="points-title">
      <h3 id="points-title">Your points{p.tier ? ` · ${p.tier} member` : ''}</h3>
      <p className="points__balance">
        <strong>{p.balance}</strong>{' '}
        {p.worthMinor > 0 ? `worth ${formatInr(p.worthMinor)} on a bill` : 'points'}
      </p>
      <p className="seat__hint">
        You earn {p.pointsPer100} for every ₹100 paid on a bill in your name.{' '}
        {p.balance >= p.minRedeemPoints
          ? 'Ask staff to use them when they prepare your bill.'
          : `You can use them from ${p.minRedeemPoints} points.`}
        {p.next ? ` ${formatInr(p.next.needMinor)} more makes you a ${p.next.name} member.` : ''}
      </p>
    </section>
  );
}

function OrderList({
  title,
  orders,
  empty,
}: {
  title: string;
  orders: CustomerOrderDto[];
  empty: string;
}) {
  const id = `orders-${title.split(' ')[0]?.toLowerCase()}`;
  return (
    <section className="account__section" aria-labelledby={id}>
      <h3 id={id}>{title}</h3>
      {orders.length === 0 ? (
        <p className="seat__hint">{empty}</p>
      ) : (
        <ul className="account__orders">
          {orders.map((o) => (
            <PastOrder key={o.id} order={o} />
          ))}
        </ul>
      )}
    </section>
  );
}

/** One order of the customer's, opening to its lines and where it stands. */
function PastOrder({ order: o }: { order: CustomerOrderDto }) {
  const [open, setOpen] = useState(false);
  const [detail, setDetail] = useState<GuestOrderDto | null>(null);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);

  async function toggle() {
    if (open) {
      setOpen(false);
      return;
    }
    setOpen(true);
    if (detail) return;
    setBusy(true);
    setError(null);
    try {
      const data = await getJson<{ order: GuestOrderDto }>(
        `/guest/session/account/orders/${encodeURIComponent(o.id)}`,
      );
      setDetail(data.order);
    } catch (e) {
      setError(errorText(e));
    } finally {
      setBusy(false);
    }
  }

  const panel = `order-detail-${o.id}`;
  return (
    <li className="account__order">
      <button
        type="button"
        className="account__order-head"
        aria-expanded={open}
        aria-controls={panel}
        onClick={() => void toggle()}
      >
        <span className="account__when">
          {o.thisVisit ? 'This visit' : dateFormat.format(o.placedAt)}
        </span>
        <span>
          Order #{o.number} · {o.itemCount} {o.itemCount === 1 ? 'item' : 'items'}
          {o.status === 'rejected' ? ' · not accepted' : ''}
        </span>
        <span className="account__meta">
          {o.branchName} · Table {o.tableCode}
        </span>
        <strong className="account__total">{formatInr(o.totalMinor)}</strong>
      </button>
      {open ? (
        <div id={panel} className="account__detail">
          {busy ? <p role="status">Loading…</p> : null}
          {error ? (
            <p role="alert">
              {error}{' '}
              <button
                type="button"
                className="button button--small"
                onClick={() => {
                  setOpen(false);
                  void toggle();
                }}
              >
                Try again
              </button>
            </p>
          ) : null}
          {detail ? (
            o.thisVisit && isActive(detail) ? (
              <OrderTracker order={detail} />
            ) : (
              <>
                <p className="order__status">{orderStatusText(detail)}</p>
                <ul className="order__lines">
                  {detail.lines.map((l) => (
                    <li key={l.id}>{lineText(l)}</li>
                  ))}
                </ul>
              </>
            )
          ) : null}
        </div>
      ) : null}
    </li>
  );
}

function message(error: unknown): string {
  if (error instanceof GuestApiError && error.status === 422) return 'Use letters and spaces only.';
  return errorText(error);
}
