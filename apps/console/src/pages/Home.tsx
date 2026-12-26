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
} from '../components/home/Scenes';
import { Pricing } from '../components/home/Pricing';
import { changedTable, scrollProgress, sceneStatuses } from '../lib/home';
import { CONSOLE_HOME } from '../lib/navigation';
import { useSession } from '../lib/session';
import '../home.css';
import { useTitle } from '../lib/title';

/**
 * The public homepage at `/`: what DineGrid is, for restaurant owners deciding whether to use
 * it. It needs no sign-in; staff reach the console through "Sign in" (or "Open console" when
 * they are already signed in). Everything it describes is a feature DineGrid has today; the
 * price list shows the plans offered for sign-up, straight from the API.
 */

const STEP_MS = 1400;

function useReducedMotion(): boolean {
  const [reduced, setReduced] = useState(
    () =>
      typeof window !== 'undefined' &&
      typeof window.matchMedia === 'function' &&
      window.matchMedia('(prefers-reduced-motion: reduce)').matches,
  );
  useEffect(() => {
    if (typeof window.matchMedia !== 'function') return;
    const query = window.matchMedia('(prefers-reduced-motion: reduce)');
    const onChange = () => setReduced(query.matches);
    query.addEventListener('change', onChange);
    return () => query.removeEventListener('change', onChange);
  }, []);
  return reduced;
}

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

/** Fades sections in as they scroll into view and feeds `--p` (0…1) to scroll-linked scenes. */
function usePageMotion(root: React.RefObject<HTMLElement | null>, reduced: boolean) {
  useEffect(() => {
    const el = root.current;
    if (!el) return;
    const reveals = Array.from(el.querySelectorAll<HTMLElement>('[data-reveal]'));
    if (reduced || typeof IntersectionObserver === 'undefined') {
      for (const r of reveals) r.classList.add('is-in');
      return;
    }
    const observer = new IntersectionObserver(
      (entries) => {
        for (const entry of entries) {
          if (entry.isIntersecting) {
            entry.target.classList.add('is-in');
            observer.unobserve(entry.target);
          }
        }
      },
      { rootMargin: '0px 0px -12% 0px' },
    );
    for (const r of reveals) observer.observe(r);

    const scrollers = Array.from(el.querySelectorAll<HTMLElement>('[data-scroll]'));
    let frame = 0;
    const update = () => {
      frame = 0;
      const vh = window.innerHeight;
      for (const s of scrollers) {
        const box = s.getBoundingClientRect();
        s.style.setProperty('--p', scrollProgress(box.top, box.height, vh).toFixed(3));
      }
    };
    const onScroll = () => {
      if (!frame) frame = window.requestAnimationFrame(update);
    };
    update();
    window.addEventListener('scroll', onScroll, { passive: true });
    window.addEventListener('resize', onScroll);
    return () => {
      observer.disconnect();
      window.removeEventListener('scroll', onScroll);
      window.removeEventListener('resize', onScroll);
      if (frame) window.cancelAnimationFrame(frame);
    };
  }, [root, reduced]);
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

function Window({ title, children }: { title: string; children: ReactNode }) {
  return (
    <div className="mk-win" aria-hidden="true">
      <div className="mk-win__bar">
        <i />
        <i />
        <i />
        <span>{title}</span>
      </div>
      <div className="mk-win__body">{children}</div>
    </div>
  );
}

function SrOnly({ children }: { children: ReactNode }) {
  return <span className="mk-sr">{children}</span>;
}

export function HomePage() {
  useTitle('Run your restaurant from one live grid');
  const { me } = useSession();
  const root = useRef<HTMLDivElement>(null);
  const hero = useRef<HTMLDivElement>(null);
  const reduced = useReducedMotion();
  const step = useStep(!reduced);
  usePageMotion(root, reduced);
  usePointerTilt(hero, reduced);

  useEffect(() => {
    const before = document.title;
    document.title = 'DineGrid · QR ordering, kitchen display and live floor for restaurants';
    return () => {
      document.title = before;
    };
  }, []);

  const statuses = sceneStatuses(step);
  const changed = changedTable(step);
  const origin = typeof window === 'undefined' ? 'https://dinegrid.app' : window.location.origin;

  return (
    <div className="mk" ref={root}>
      <a className="mk-skip" href="#main">
        Skip to content
      </a>
      <header className="mk-head">
        <Link to="/" className="mk-logo" aria-label="DineGrid home">
          <span className="mk-logo__mark" aria-hidden="true">
            <i />
            <i />
            <i />
            <i />
          </span>
          DineGrid
        </Link>
        <nav className="mk-head__nav" aria-label="On this page">
          <a href="#flow">How it works</a>
          <a href="#kitchen">Kitchen</a>
          <a href="#floor">Floor</a>
          <a href="#billing">Billing</a>
          <a href="#pricing">Pricing</a>
          <a href="#faq">FAQ</a>
        </nav>
        <div className="mk-head__cta">
          {me ? (
            <Link to={CONSOLE_HOME} className="mk-btn mk-btn--dark">
              Open console
            </Link>
          ) : (
            <>
              <Link to="/login" className="mk-link">
                Sign in
              </Link>
              <Link to="/register" className="mk-btn mk-btn--dark">
                Register
              </Link>
            </>
          )}
        </div>
      </header>

      <main id="main">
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
              Guests scan the QR on their table and order from their phone. The counter confirms,
              the kitchen cooks by station, and each table’s waiter is called straight to it. You
              see the whole floor change as it happens.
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
              The rush is the same. What changes is how many trips, shouts and corrections it takes
              to get through it.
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
                Your menu with sizes, add-ons and veg marks, in your logo and colours. Everyone at
                the table can order from their own phone.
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
                Each dish lands on its station’s screen. When it is ready, the table’s waiter sees
                it on their phone and marks it served.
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
                An illustration of the console’s floor page, with a count of tables in each state
                and a tile for every table.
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
                The bill builds itself from what the table ordered, priced by the server, so the
                total on the guest’s phone is the total on the invoice.
              </p>
              <ul className="mk-ticks mk-ticks--ink">
                <li>CGST and SGST worked out for you, rounded to the rupee</li>
                <li>Invoice numbers per outlet and financial year that never skip</li>
                <li>Split equally or by dish, then take cash, card or UPI</li>
                <li>Discounts with a reason, optional service charge</li>
                <li>Refunds as credit notes, printed on A4 or an 80 mm roll</li>
              </ul>
              <p className="mk-bill__note">
                <b>Guests paying from their phone</b> comes with Professional and Enterprise,
                through your own Razorpay account: the money goes to you, and a payment counts only
                once Razorpay confirms it.
              </p>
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
            <article className="mk-tile-f mk-tile-f--wide mk-tile-f--fire" data-reveal>
              <h3>Calls go to the right waiter</h3>
              <p>
                “Call a waiter” and “Ask for the bill” reach only the waiter assigned to that table,
                or the whole outlet when it has none. Handing a table over takes one tap.
              </p>
              <div className="mk-tile-f__art">
                <CallToast kind="call" />
              </div>
            </article>
            <article className="mk-tile-f" data-reveal>
              <h3>A menu that keeps up</h3>
              <p>
                Sizes, add-on groups, veg and non-veg marks, and availability per outlet: a dish
                marked sold out shows as sold out on guests’ phones.
              </p>
            </article>
            <article className="mk-tile-f" data-reveal>
              <h3>Your brand on every phone</h3>
              <p>Your logo, banner, colours and font on the menu your guests see.</p>
            </article>
            <article className="mk-tile-f" data-reveal>
              <h3>Many guests, one table</h3>
              <p>
                Each guest joins from their own phone and sees who else is there. Staff close the
                table when they leave.
              </p>
            </article>
            <article className="mk-tile-f mk-tile-f--dark" data-reveal>
              <h3>{MEMBERSHIP_ROLES.length} staff roles</h3>
              <p>
                Owner, managers, counter, waiters, kitchen and accountant. Each sees only the
                screens and outlets they work in.
              </p>
            </article>
            <article className="mk-tile-f" data-reveal>
              <h3>Many outlets, one account</h3>
              <p>Run several branches with their own tables, menus, staff and settings.</p>
            </article>
            <article className="mk-tile-f" data-reveal>
              <h3>Bills with GST numbering</h3>
              <p>
                Invoice numbers per outlet without gaps, split bills, cash, card and UPI, refunds
                with credit notes, and printable receipts.
              </p>
            </article>
            <article className="mk-tile-f" data-reveal>
              <h3>An activity log</h3>
              <p>See who changed prices, staff or settings, and when.</p>
            </article>
            <article className="mk-tile-f" data-reveal>
              <h3>Your data stays yours</h3>
              <p>
                Every restaurant’s menus, orders and guests are kept apart from every other
                restaurant’s.
              </p>
            </article>
          </div>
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
        <Pricing />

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

        {/* ───────────── Start ───────────── */}
        <section className="mk-start" id="start">
          <div className="mk-start__inner" data-reveal>
            <h2 className="mk-h2">
              Open your first table <em>this week.</em>
            </h2>
            <ol className="mk-steps">
              <li>
                <b>Register your restaurant</b>
                <span>Pick a plan and start a {TRIAL_DAYS}-day free trial.</span>
              </li>
              <li>
                <b>We review it</b>
                <span>DineGrid checks each new restaurant before it goes live.</span>
              </li>
              <li>
                <b>Set up and print</b>
                <span>Add outlets, tables and your menu, invite staff, print the QR codes.</span>
              </li>
            </ol>
            <div className="mk-hero__actions">
              <Link to="/register" className="mk-btn mk-btn--fire mk-btn--lg">
                Register your restaurant
                <span aria-hidden="true">→</span>
              </Link>
              <Link to={me ? CONSOLE_HOME : '/login'} className="mk-btn mk-btn--light mk-btn--lg">
                {me ? 'Open console' : 'Staff sign in'}
              </Link>
            </div>
          </div>
        </section>
      </main>

      <footer className="mk-foot">
        <span className="mk-logo mk-logo--small">
          <span className="mk-logo__mark" aria-hidden="true">
            <i />
            <i />
            <i />
            <i />
          </span>
          DineGrid
        </span>
        <nav aria-label="Footer">
          <a href="#flow">How it works</a>
          <a href="#features">Features</a>
          <a href="#billing">Billing</a>
          <a href="#pricing">Pricing</a>
          <a href="#faq">FAQ</a>
          <Link to="/login">Sign in</Link>
          <Link to="/legal/about">About</Link>
          <Link to="/legal/terms">Terms</Link>
          <Link to="/legal/privacy">Privacy</Link>
          <Link to="/legal/cookies">Cookies</Link>
          <Link to="/legal/contact">Contact</Link>
          <Link to="/legal">All policies</Link>
        </nav>
        <small>© {new Date().getFullYear()} DineGrid</small>
      </footer>
    </div>
  );
}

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
