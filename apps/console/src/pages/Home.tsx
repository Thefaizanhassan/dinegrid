import {
  FLOOR_STATUS_TEXT,
  FLOOR_TABLE_STATUSES,
  MEMBERSHIP_ROLES,
  TRIAL_DAYS,
} from '@dinegrid/shared';
import { useEffect, useRef, useState, type ReactNode } from 'react';
import { Link } from 'react-router';
import { QrCode } from '../components/QrCode';
import {
  CallToast,
  ConsoleMock,
  FloorScene,
  KitchenScene,
  PhoneMock,
  Receipt,
  TicketCard,
  Window,
} from '../components/home/Scenes';
import { Pricing } from '../components/home/Pricing';
import { useSitePlans } from '../components/site/Site';
import { usePageMotion, useReducedMotion } from '../components/site/motion';
import { featureBySlug, FEATURES } from '../lib/site-features';
import { changedTable, sceneStatuses } from '../lib/home';
import { CONSOLE_HOME } from '../lib/navigation';
import { useSession } from '../lib/session';
import { useTitle } from '../lib/title';

/**
 * The public homepage at `/`: what DineGrid is, for restaurant owners deciding whether to use
 * it. It needs no sign-in; staff reach the console through "Sign in" (or "Open console" when
 * they are already signed in). Everything it describes is a feature DineGrid has today; the
 * price list shows the plans offered for sign-up, straight from the API.
 */

const STEP_MS = 1400;

/** An animation step that ticks while the hero is on screen and motion is allowed. */
function useStep(enabled: boolean): number {
  const [step, setStep] = useState(0);
  useEffect(() => {
    if (!enabled) return;
    const id = window.setInterval(() => setStep((s) => s + 1), STEP_MS);
    return () => window.clearInterval(id);
  }, [enabled]);
  return step;
}

/** Tilts the hero scene a little toward the pointer. */
function usePointerTilt(target: React.RefObject<HTMLElement | null>, reduced: boolean) {
  useEffect(() => {
    const el = target.current;
    if (!el || reduced) return;
    let frame = 0;
    const onMove = (e: PointerEvent) => {
      if (e.pointerType !== 'mouse') return;
      const box = el.getBoundingClientRect();
      const x = (e.clientX - box.left) / box.width - 0.5;
      const y = (e.clientY - box.top) / box.height - 0.5;
      if (frame) window.cancelAnimationFrame(frame);
      frame = window.requestAnimationFrame(() => {
        el.style.setProperty('--tx', x.toFixed(3));
        el.style.setProperty('--ty', y.toFixed(3));
      });
    };
    const onLeave = () => {
      el.style.setProperty('--tx', '0');
      el.style.setProperty('--ty', '0');
    };
    el.addEventListener('pointermove', onMove);
    el.addEventListener('pointerleave', onLeave);
    return () => {
      el.removeEventListener('pointermove', onMove);
      el.removeEventListener('pointerleave', onLeave);
      if (frame) window.cancelAnimationFrame(frame);
    };
  }, [target, reduced]);
}

function SrOnly({ children }: { children: ReactNode }) {
  return <span className="mk-sr">{children}</span>;
}

export function HomePage() {
  useTitle('', 'DineGrid · QR ordering, kitchen display and live floor for restaurants');
  const { me } = useSession();
  const plans = useSitePlans();
  const root = useRef<HTMLDivElement>(null);
  const hero = useRef<HTMLDivElement>(null);
  const reduced = useReducedMotion();
  const step = useStep(!reduced);
  usePageMotion(root, reduced);
  usePointerTilt(hero, reduced);

  const statuses = sceneStatuses(step);
  const changed = changedTable(step);
  const origin = typeof window === 'undefined' ? 'https://dinegrid.app' : window.location.origin;

  return (
    <div ref={root}>
      {/* ───────────── Hero ───────────── */}
      <section className="mk-hero">
        <div className="mk-hero__copy">
          <p className="mk-eyebrow">
            <span className="mk-pulse" aria-hidden="true" /> For restaurants, cafés and cloud
            kitchens
          </p>
          <h1 className="mk-h1">
            Run every table
            <br />
            from one <em>live grid.</em>
          </h1>
          <p className="mk-lede">
            Guests scan the QR on their table and order from their phone. The counter confirms, the
            kitchen cooks by station, and each table’s waiter is called straight to it. You see the
            whole floor change as it happens.
          </p>
          <div className="mk-hero__actions">
            <Link to="/register" className="mk-btn mk-btn--fire mk-btn--lg">
              Register your restaurant
              <span aria-hidden="true">→</span>
            </Link>
            <a href="#flow" className="mk-btn mk-btn--ghost mk-btn--lg">
              See how it works
            </a>
          </div>
          <ul className="mk-assure" aria-label="At a glance">
            <li>No app for guests</li>
            <li>Runs on the phones and tablets you have</li>
            <li>GST invoices built in</li>
          </ul>
          <p className="mk-fine">
            {TRIAL_DAYS}-day free trial · Staff already on DineGrid?{' '}
            <Link to={me ? CONSOLE_HOME : '/login'}>{me ? 'Open the console' : 'Sign in'}</Link>
          </p>
        </div>

        <div className="mk-hero__stage" ref={hero}>
          <FloorScene statuses={statuses} changed={changed} />
          <div className="mk-float mk-float--phone">
            <PhoneMock />
          </div>
          <div className="mk-float mk-float--ticket">
            <TicketCard compact />
          </div>
          <div className="mk-float mk-float--toast">
            <CallToast />
          </div>
          <SrOnly>
            An illustration of a restaurant floor in DineGrid: eight tables, each coloured by its
            live status, beside a guest’s phone menu, a kitchen ticket and a waiter’s call.
          </SrOnly>
        </div>
      </section>

      <div className="mk-states" aria-label="The six table states DineGrid tracks">
        <div className="mk-states__track">
          {[0, 1].map((copy) => (
            <ul key={copy} aria-hidden={copy === 1 ? 'true' : undefined}>
              {FLOOR_TABLE_STATUSES.map((s) => (
                <li key={s} className={`mk-st mk-st--${s}`}>
                  <span className="mk-st__dot" />
                  {FLOOR_STATUS_TEXT[s]}
                </li>
              ))}
            </ul>
          ))}
        </div>
      </div>

      {/* ───────────── Before and after ───────────── */}
      <section className="mk-sec mk-shift" id="why" aria-labelledby="why-title">
        <div className="mk-sec__head" data-reveal>
          <p className="mk-kicker">A busy night</p>
          <h2 className="mk-h2" id="why-title">
            Less running. <em>More serving.</em>
          </h2>
          <p className="mk-sec__lede">
            The rush is the same. What changes is how many trips, shouts and corrections it takes to
            get through it.
          </p>
        </div>
        <div className="mk-shift__table" data-reveal>
          <div className="mk-shift__head" aria-hidden="true">
            <span>Without DineGrid</span>
            <span>With DineGrid</span>
          </div>
          <ul>
            {SHIFT.map(([before, after], i) => (
              <li key={before} style={{ '--d': i } as React.CSSProperties}>
                <p className="mk-shift__before">
                  <span className="visually-hidden">Without DineGrid: </span>
                  {before}
                </p>
                <span className="mk-shift__arrow" aria-hidden="true" />
                <p className="mk-shift__after">
                  <span className="visually-hidden">With DineGrid: </span>
                  {after}
                </p>
              </li>
            ))}
          </ul>
        </div>
      </section>

      {/* ───────────── Flow ───────────── */}
      <section className="mk-sec" id="flow">
        <div className="mk-sec__head" data-reveal>
          <p className="mk-kicker">How it works</p>
          <h2 className="mk-h2">
            Scan, order, cook, serve.
            <br />
            <em>In one flow.</em>
          </h2>
          <p className="mk-sec__lede">
            No app for guests to install and no paper tickets to carry. Every step shows up on the
            screen of the person who acts on it.
          </p>
        </div>
        <ol className="mk-flow">
          <li className="mk-card" data-reveal style={{ '--d': 0 } as React.CSSProperties}>
            <Window title="Table T4 · QR">
              <div className="mk-qr">
                <QrCode value={origin} label="Example QR code" size={132} />
                <span>Scan to order</span>
              </div>
            </Window>
            <span className="mk-card__n">01</span>
            <h3>Guests scan the table</h3>
            <p>
              Each table has its own QR code, printed straight from the console. The menu opens in
              the phone’s browser: no app, no sign-up. Guests tap Join table.
            </p>
          </li>
          <li className="mk-card" data-reveal style={{ '--d': 1 } as React.CSSProperties}>
            <Window title="Guest menu">
              <ul className="mk-mini">
                <li>
                  <b>Paneer Tikka</b>
                  <span className="mk-chip is-on">Half</span>
                  <span className="mk-chip">Full</span>
                </li>
                <li>
                  <b>+ Extra mint chutney</b>
                  <span>₹20</span>
                </li>
                <li className="mk-mini__total">
                  <b>Place order</b>
                  <span>₹200</span>
                </li>
              </ul>
            </Window>
            <span className="mk-card__n">02</span>
            <h3>They order from their phone</h3>
            <p>
              Your menu with sizes, add-ons and veg marks, in your logo and colours. Everyone at the
              table can order from their own phone.
            </p>
          </li>
          <li className="mk-card" data-reveal style={{ '--d': 2 } as React.CSSProperties}>
            <Window title="Counter">
              <ul className="mk-mini">
                <li>
                  <b>#42 · Table T4</b>
                  <span className="mk-chip is-fire">New</span>
                </li>
                <li>
                  <span>3 items · ₹519</span>
                  <span className="mk-chip is-ok">Confirm</span>
                </li>
              </ul>
            </Window>
            <span className="mk-card__n">03</span>
            <h3>The counter confirms</h3>
            <p>
              New orders chime at the counter. Confirm each one, or let an outlet confirm
              automatically. Confirmed orders go straight to the kitchen.
            </p>
          </li>
          <li className="mk-card" data-reveal style={{ '--d': 3 } as React.CSSProperties}>
            <Window title="Kitchen · Tandoor">
              <ul className="mk-mini">
                <li>
                  <b>2 × Paneer Tikka</b>
                  <em className="mk-k mk-k--ready">Ready</em>
                </li>
                <li>
                  <b>1 × Chicken Wings</b>
                  <em className="mk-k mk-k--preparing">Preparing</em>
                </li>
              </ul>
            </Window>
            <span className="mk-card__n">04</span>
            <h3>The kitchen cooks, the waiter serves</h3>
            <p>
              Each dish lands on its station’s screen. When it is ready, the table’s waiter sees it
              on their phone and marks it served.
            </p>
          </li>
        </ol>
      </section>

      {/* ───────────── Kitchen (dark) ───────────── */}
      <section className="mk-dark" id="kitchen">
        <div className="mk-dark__inner">
          <div className="mk-dark__copy" data-reveal>
            <p className="mk-kicker mk-kicker--fire">Kitchen display</p>
            <h2 className="mk-h2">
              Every station sees <em>only its dishes.</em>
            </h2>
            <p className="mk-sec__lede">
              Split the kitchen into stations (tandoor, fryer, bar) and each screen shows just the
              dishes it cooks, oldest first. Cooks tap a dish to start it and again when it is
              ready; the order’s status follows on its own.
            </p>
            <ul className="mk-ticks">
              <li>Tickets move live, with no refresh</li>
              <li>Item-by-item progress: waiting, preparing, ready</li>
              <li>Waiters see what is ready for their tables</li>
              <li>Works on any tablet or screen with a browser</li>
            </ul>
            <MoreLink slug="kitchen-display" />
          </div>
          <div className="mk-dark__stage" data-scroll>
            <KitchenScene />
            <SrOnly>
              An illustration of the kitchen display: tickets stacked in three station lanes,
              tandoor, fryer and bar, each dish marked waiting, preparing or ready.
            </SrOnly>
          </div>
        </div>
      </section>

      {/* ───────────── Floor ───────────── */}
      <section className="mk-sec mk-floor" id="floor">
        <div className="mk-sec__head" data-reveal>
          <p className="mk-kicker">Live floor</p>
          <h2 className="mk-h2">
            Know every table <em>at a glance.</em>
          </h2>
          <p className="mk-sec__lede">
            The floor view groups tables by floor and colours each by what is happening there.
            Managers see who is waiting, what is in the kitchen and which bill to bring next.
          </p>
          <MoreLink slug="live-floor" />
        </div>
        <div className="mk-floor__grid">
          <ul className="mk-legend" data-reveal>
            {FLOOR_TABLE_STATUSES.map((s) => (
              <li key={s} className={`mk-st mk-st--${s}`}>
                <span className="mk-st__dot" aria-hidden="true" />
                <div>
                  <b>{FLOOR_STATUS_TEXT[s]}</b>
                  <span>{LEGEND_TEXT[s]}</span>
                </div>
              </li>
            ))}
          </ul>
          <div className="mk-floor__stage" data-scroll>
            <ConsoleMock />
            <SrOnly>
              An illustration of the console’s floor page, with a count of tables in each state and
              a tile for every table.
            </SrOnly>
          </div>
        </div>
      </section>

      {/* ───────────── Billing ───────────── */}
      <section className="mk-sec mk-bill" id="billing" aria-labelledby="billing-title">
        <div className="mk-bill__grid">
          <div className="mk-bill__copy" data-reveal>
            <p className="mk-kicker">Billing and payments</p>
            <h2 className="mk-h2" id="billing-title">
              From the last dish <em>to a GST invoice.</em>
            </h2>
            <p className="mk-sec__lede">
              The bill builds itself from what the table ordered, priced by the server, so the total
              on the guest’s phone is the total on the invoice.
            </p>
            <ul className="mk-ticks mk-ticks--ink">
              <li>CGST and SGST worked out for you, rounded to the rupee</li>
              <li>Invoice numbers per outlet and financial year that never skip</li>
              <li>Split equally or by dish, then take cash, card or UPI</li>
              <li>Discounts with a reason, optional service charge</li>
              <li>Refunds as credit notes, printed on A4 or an 80 mm roll</li>
            </ul>
            <p className="mk-bill__note">
              <b>Guests paying from their phone</b> comes with Professional and Enterprise, through
              your own Razorpay account: the money goes to you, and a payment counts only once
              Razorpay confirms it.
            </p>
            <MoreLink slug="billing-and-payments" />
          </div>
          <div className="mk-bill__stage" data-reveal>
            <Receipt />
            <span className="mk-bill__tag mk-bill__tag--split" aria-hidden="true">
              Split 2 ways
            </span>
            <span className="mk-bill__tag mk-bill__tag--paid" aria-hidden="true">
              <i /> Paid in full
            </span>
          </div>
        </div>
      </section>

      {/* ───────────── Features ───────────── */}
      <section className="mk-sec" id="features">
        <div className="mk-sec__head" data-reveal>
          <p className="mk-kicker">Built for service</p>
          <h2 className="mk-h2">
            Everything a busy floor needs. <em>Nothing it doesn’t.</em>
          </h2>
        </div>
        <div className="mk-bento">
          {TILES.map(([slug, title, text], i) => (
            <article
              key={title}
              className={`mk-tile-f${i === 0 ? ' mk-tile-f--wide mk-tile-f--fire' : ''}${slug === 'staff-and-roles' ? ' mk-tile-f--dark' : ''}`}
              data-reveal
            >
              <h3>
                <Link to={`/features/${slug}`}>{title}</Link>
              </h3>
              <p>{text}</p>
              {i === 0 ? (
                <div className="mk-tile-f__art">
                  <CallToast kind="call" />
                </div>
              ) : null}
            </article>
          ))}
        </div>
        <p className="mk-bento__all" data-reveal>
          <Link to="/features" className="mk-btn mk-btn--ghost mk-btn--lg">
            See all {FEATURES.length} features <span aria-hidden="true">→</span>
          </Link>
        </p>
      </section>

      {/* ───────────── Facts ───────────── */}
      <section className="mk-facts" aria-label="DineGrid in numbers">
        {[
          ['0', 'apps for guests to install'],
          [String(FLOOR_TABLE_STATUSES.length), 'table states, updated live'],
          [String(MEMBERSHIP_ROLES.length), 'staff roles with their own screens'],
          ['1', 'QR code per table'],
        ].map(([n, label]) => (
          <div key={label} className="mk-fact" data-reveal>
            <b>{n}</b>
            <span>{label}</span>
          </div>
        ))}
      </section>

      {/* ───────────── Pricing ───────────── */}
      <Pricing plans={plans} />

      {/* ───────────── Questions ───────────── */}
      <section className="mk-sec mk-faq" id="faq" aria-labelledby="faq-title">
        <div className="mk-faq__grid">
          <div className="mk-sec__head" data-reveal>
            <p className="mk-kicker">Questions</p>
            <h2 className="mk-h2" id="faq-title">
              Straight <em>answers.</em>
            </h2>
            <p className="mk-sec__lede">
              What owners ask before they put DineGrid on their tables.
            </p>
          </div>
          <div className="mk-faq__list" data-reveal>
            {FAQ.map(([q, a]) => (
              <details key={q} className="mk-q">
                <summary>
                  {q}
                  <span className="mk-q__icon" aria-hidden="true" />
                </summary>
                <p>{a}</p>
              </details>
            ))}
          </div>
        </div>
      </section>
    </div>
  );
}

/** Leads from a section to the page that explains the feature in full. */
function MoreLink({ slug }: { slug: string }) {
  const feature = featureBySlug(slug);
  return feature ? (
    <p className="mk-more">
      <Link to={`/features/${slug}`}>
        More about {feature.name.toLowerCase()} <span aria-hidden="true">→</span>
      </Link>
    </p>
  ) : null;
}

/** The features worth knowing before reading on: features page, title, text. */
const TILES: readonly (readonly [string, string, string])[] = [
  [
    'waiter-calls',
    'Calls go to the right waiter',
    '“Call a waiter” and “Ask for the bill” reach only the waiter assigned to that table, or the whole outlet when it has none. Handing a table over takes one tap.',
  ],
  [
    'location-based-ordering',
    'Orders only from your area',
    'Switch on an order area for an outlet, and phones can order only within the distance you choose.',
  ],
  [
    'menu-management',
    'A menu that keeps up',
    'Sizes, add-on groups, veg and non-veg marks, and availability per outlet: a dish marked sold out shows as sold out on guests’ phones.',
  ],
  [
    'guest-menu-design',
    'Your brand on every phone',
    'Your logo, banner, colours and font on the menu your guests see.',
  ],
  [
    'staff-and-roles',
    `${MEMBERSHIP_ROLES.length} staff roles`,
    'Owner, managers, counter, waiters, kitchen and accountant. Each sees only the screens and outlets they work in.',
  ],
  [
    'qr-ordering',
    'Many guests, one table',
    'Each guest joins from their own phone and sees who else is there. Staff close the table when they leave.',
  ],
  [
    'outlets',
    'Many outlets, one account',
    'Run several branches with their own tables, staff, stock and settings.',
  ],
  [
    'inventory',
    'Stock that counts itself down',
    'Write a recipe once, and every confirmed order takes its ingredients out of stock.',
  ],
  [
    'reports',
    'Numbers you can act on',
    'Sales, profit, busy hours and kitchen times, to read on screen or open in Excel.',
  ],
];

/** A busy night without and with DineGrid: each line names something the product does today. */
const SHIFT: readonly (readonly [string, string])[] = [
  [
    'Guests wave across the room to get noticed',
    '“Call a waiter” goes to the phone of that table’s own waiter',
  ],
  [
    'Orders are scribbled, misheard and re-told at the counter',
    'Guests order themselves, and the server prices every order',
  ],
  [
    'The kitchen hears orders shouted across the pass',
    'Each station sees only the dishes it cooks',
  ],
  [
    'Nobody knows which table has waited longest',
    'The floor shows every table’s state the moment it changes',
  ],
  [
    'Bills are added up by hand and argued over',
    'GST bills that add up, with invoice numbers that never skip',
  ],
];

/** Questions owners ask, answered only with what DineGrid does today. */
const FAQ: readonly (readonly [string, string])[] = [
  [
    'Do guests need to download an app?',
    'No. The QR code on the table opens your menu in the phone’s browser. Guests tap Join table, order and track it from there, with no app and no sign-up.',
  ],
  [
    'What if a guest would rather order from a waiter?',
    'Staff take the order on Take order from any phone or tablet. It is priced and sent to the kitchen exactly like an order from a guest’s phone.',
  ],
  [
    'Do I need to buy new hardware?',
    'No. The console, the waiter’s screen and the kitchen display run in a browser on the phones, tablets and laptops you already have. QR codes print on any printer, and receipts on an 80 mm printer.',
  ],
  [
    'Does it work if the internet goes down?',
    'DineGrid needs a connection, so every screen shows the same orders at the same moment. A phone hotspot keeps service going; we do not offer an offline mode.',
  ],
  [
    'How do online payments work?',
    'On Professional and Enterprise, guests can pay the bill from their phone through your own Razorpay account, so the money goes straight to you. Cash, card and UPI taken by staff are recorded on every plan.',
  ],
  [
    'Can it take my Zomato and Swiggy orders?',
    'Staff enter platform orders once, marked with their source; a second copy is refused and they reach the kitchen like any other order. Automatic intake works only through an authorised integration partner: we never use your dashboard logins.',
  ],
  [
    'Is my restaurant’s data kept private?',
    'Yes. Every restaurant’s menus, orders and guests are kept apart from every other restaurant’s, staff see only the outlets they work in, and every change is in your activity log.',
  ],
  [
    'What happens when the free trial ends?',
    `The trial lasts ${TRIAL_DAYS} days. To carry on, choose monthly, quarterly or yearly billing; your menu, tables, staff and orders stay exactly as they are.`,
  ],
];

const LEGEND_TEXT: Record<(typeof FLOOR_TABLE_STATUSES)[number], string> = {
  free: 'Ready for the next guests',
  seated: 'Guests joined, no order yet',
  ordered: 'An order is with the kitchen',
  served: 'Everything has reached the table',
  bill_requested: 'Someone asked for the bill',
  closed: 'Just left, being cleared',
};
