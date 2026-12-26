import {
  planPriceFor,
  SOCIAL_LABELS,
  TRIAL_DAYS,
  type PlanCode,
  type PlanDto,
  type SocialLinkDto,
} from '@dinegrid/shared';
import { useEffect, useRef, useState } from 'react';
import {
  Link,
  NavLink,
  Outlet,
  useLocation,
  useNavigationType,
  useOutletContext,
} from 'react-router';
import { api } from '../../lib/api';
import { formatInrShort } from '../../lib/format';
import { useLoad } from '../../lib/hooks';
import { CONSOLE_HOME } from '../../lib/navigation';
import { chosenPlan, discountText } from '../../lib/plans';
import { useSession } from '../../lib/session';
import { FEATURES } from '../../lib/site-features';
import { SocialIcon } from '../SocialIcon';
import { Alert, SelectField } from '../ui';
import { RegisterForm } from './RegisterForm';

/**
 * The frame of the public website (D-255): one header, and one footer with the registration
 * form, the links and DineGrid's social media pages, on every page a visitor can open.
 */

function usePlans() {
  return useLoad((signal) => api.get<{ plans: PlanDto[] }>('/plans', signal));
}
export type SitePlans = ReturnType<typeof usePlans>;

/** The plans on offer, loaded once for the whole site (price list, features and footer). */
export function useSitePlans(): SitePlans {
  return useOutletContext<SitePlans>();
}

/** Home, features, legal pages and "not found": header, page, footer. */
export function SiteLayout() {
  const plans = usePlans();
  const main = useRef<HTMLElement>(null);
  usePlace(main);
  return (
    <div className="mk">
      <a className="mk-skip" href="#main">
        Skip to content
      </a>
      <SiteHeader />
      <main id="main" ref={main} tabIndex={-1}>
        <Outlet context={plans} />
      </main>
      <SiteFooter plans={plans} />
    </div>
  );
}

/**
 * Sign-in, password and registration pages: their own card, with the site's footer below.
 * `form` is off where the page is the form, and on the pages opened from a personal link
 * (an invitation, a new password, an email check), whose reader already has an account.
 */
export function AccountLayout({ form = false }: { form?: boolean }) {
  return (
    <>
      <main>
        <Outlet />
      </main>
      <div className="mk mk--foot">{form ? <FooterWithPlans /> : <SiteFooter />}</div>
    </>
  );
}

function FooterWithPlans() {
  return <SiteFooter plans={usePlans()} />;
}

/** Opens a new page at its top, or at the part its address names (`/#pricing`). */
function usePlace(main: React.RefObject<HTMLElement | null>) {
  const { pathname, hash, key } = useLocation();
  const type = useNavigationType();
  const before = useRef<string | null>(null);
  useEffect(() => {
    const samePage = before.current === pathname;
    const first = before.current === null;
    before.current = pathname;
    const part = hash ? document.getElementById(hash.slice(1)) : null;
    if (part) {
      part.scrollIntoView({ behavior: samePage ? 'auto' : 'instant', block: 'start' });
      return;
    }
    if (first || samePage) return;
    if (type !== 'POP') window.scrollTo({ top: 0, behavior: 'instant' });
    main.current?.focus({ preventScroll: true });
  }, [pathname, hash, key]);
}

function Logo({ small = false }: { small?: boolean }) {
  return (
    <Link
      to="/"
      className={`mk-logo${small ? ' mk-logo--small' : ''}`}
      aria-label={small ? 'DineGrid' : 'DineGrid home'}
    >
      <span className="mk-logo__mark" aria-hidden="true">
        <i />
        <i />
        <i />
        <i />
      </span>
      DineGrid
    </Link>
  );
}

const HEADER_LINKS: readonly (readonly [string, string])[] = [
  ['/features', 'Features'],
  ['/#flow', 'How it works'],
  ['/#pricing', 'Pricing'],
  ['/#faq', 'FAQ'],
  ['/legal/contact', 'Contact'],
];

function SiteLink({ to, children }: { to: string; children: string }) {
  // A part of the home page is never "the current page".
  return to.includes('#') ? <Link to={to}>{children}</Link> : <NavLink to={to}>{children}</NavLink>;
}

function SiteHeader() {
  const { me } = useSession();
  const { key } = useLocation();
  const [open, setOpen] = useState(false);
  const toggle = useRef<HTMLButtonElement>(null);
  // Choosing a link closes the menu.
  useEffect(() => setOpen(false), [key]);
  return (
    <header
      className={`mk-head${open ? ' is-open' : ''}`}
      onKeyDown={(e) => {
        if (e.key !== 'Escape' || !open) return;
        setOpen(false);
        toggle.current?.focus();
      }}
    >
      <Logo />
      <nav className="mk-head__nav" id="site-menu" aria-label="Website">
        {HEADER_LINKS.map(([to, label]) => (
          <SiteLink key={to} to={to}>
            {label}
          </SiteLink>
        ))}
        {me ? null : (
          <Link className="mk-head__signin" to="/login">
            Staff sign in
          </Link>
        )}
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
        <button
          type="button"
          ref={toggle}
          className="mk-menu"
          aria-expanded={open}
          aria-controls="site-menu"
          aria-label="Menu"
          onClick={() => setOpen((o) => !o)}
        >
          <span aria-hidden="true" />
        </button>
      </div>
    </header>
  );
}

const FOOTER_LINKS: readonly (readonly [string, readonly (readonly [string, string])[]])[] = [
  [
    'Features',
    [
      ...FEATURES.filter((f) => f.footer).map((f) => [`/features/${f.slug}`, f.name] as const),
      ['/features', 'All features'],
    ],
  ],
  [
    'DineGrid',
    [
      ['/#flow', 'How it works'],
      ['/#pricing', 'Pricing'],
      ['/#faq', 'FAQ'],
      ['/legal/about', 'About'],
      ['/legal/contact', 'Contact'],
      ['/login', 'Sign in'],
    ],
  ],
  [
    'Policies',
    [
      ['/legal/terms', 'Terms'],
      ['/legal/privacy', 'Privacy'],
      ['/legal/cookies', 'Cookies'],
      ['/legal', 'All policies'],
    ],
  ],
];

/** With `plans`, the footer carries the registration form; without, a link to it. */
export function SiteFooter({ plans }: { plans?: SitePlans }) {
  const { me } = useSession();
  return (
    <footer className="mk-foot">
      {plans ? <FooterRegister plans={plans} /> : null}
      <div className="mk-foot__links">
        <div className="mk-foot__brand">
          <Logo small />
          <p>QR ordering, kitchen display, live floor and GST billing for restaurants in India.</p>
          <SocialLinks />
          {!plans && !me ? (
            <Link to="/register" className="mk-foot__register">
              Register your restaurant
            </Link>
          ) : null}
        </div>
        <nav aria-label="Footer">
          {FOOTER_LINKS.map(([title, links]) => (
            <div key={title}>
              <h3>{title}</h3>
              <ul>
                {links.map(([to, label]) => (
                  <li key={to}>
                    <Link to={to}>{label}</Link>
                  </li>
                ))}
              </ul>
            </div>
          ))}
        </nav>
      </div>
      <small className="mk-foot__fine">© {new Date().getFullYear()} DineGrid</small>
    </footer>
  );
}

/** DineGrid's own pages, as the Super Admin set them (D-254). None set, nothing shown. */
function SocialLinks() {
  const { data } = useLoad((signal) =>
    api.get<{ links: SocialLinkDto[] }>('/social-links', signal),
  );
  if (!data?.links.length) return null;
  return (
    <ul className="mk-social" aria-label="DineGrid on social media">
      {data.links.map((l) => (
        <li key={l.platform}>
          <a href={l.url} target="_blank" rel="noopener noreferrer">
            <SocialIcon platform={l.platform} />
            <span className="mk-sr">DineGrid on {SOCIAL_LABELS[l.platform]} (opens a new tab)</span>
          </a>
        </li>
      ))}
    </ul>
  );
}

function FooterRegister({ plans }: { plans: SitePlans }) {
  const { me } = useSession();
  const [picked, setPicked] = useState<PlanCode | null>(null);
  const offered = plans.data?.plans ?? [];
  const code = chosenPlan(offered, picked);
  const plan = offered.find((p) => p.code === code) ?? null;
  return (
    <section className="mk-join" id="register" aria-labelledby="join-title">
      <div className="mk-join__copy">
        <h2 className="mk-h2" id="join-title">
          Open your first table <em>this week.</em>
        </h2>
        <ol className="mk-steps">
          <li>
            <b>Register your restaurant</b>
            <span>Pick a plan and start a {TRIAL_DAYS}-day free trial. No payment to begin.</span>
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
      </div>
      {me ? (
        <div className="mk-join__card mk-join__card--in">
          <h3>You are signed in</h3>
          <p>Your restaurants, tables and orders are in the console.</p>
          <Link to={CONSOLE_HOME} className="mk-btn mk-btn--dark mk-btn--lg">
            Open console
          </Link>
        </div>
      ) : (
        <RegisterForm
          plan={plan}
          onPlanGone={plans.reload}
          className="mk-join__card"
          label="Register your restaurant"
          intro={<h3>Register your restaurant</h3>}
          after={
            <p className="small">
              Already registered? <Link to="/login">Sign in</Link> ·{' '}
              <Link to="/#pricing">Compare the plans</Link>
            </p>
          }
        >
          <div className="mk-join__plan">
            <SelectField
              label="Plan"
              value={code ?? ''}
              disabled={!offered.length}
              onChange={(e) => setPicked(e.target.value as PlanCode)}
              options={
                offered.length
                  ? offered.map((p) => [p.code, planLine(p)] as const)
                  : [['', plans.loading ? 'Loading plans…' : 'No plan to choose']]
              }
            />
            {plans.error && !plans.data ? (
              <>
                <Alert>The plans could not be loaded. {plans.error}</Alert>
                <button type="button" onClick={plans.reload}>
                  Try again
                </button>
              </>
            ) : null}
            {plans.data && !offered.length ? (
              <Alert kind="warning">No plan is open for sign-up right now. Please try later.</Alert>
            ) : null}
          </div>
        </RegisterForm>
      )}
    </section>
  );
}

/** "Professional: ₹2,186.62 a month (12.5% off)". */
function planLine(plan: PlanDto): string {
  const { payableMinor, discount } = planPriceFor(plan, 'monthly');
  const off = discount ? ` (${discountText(discount)})` : '';
  return `${plan.name}: ${formatInrShort(payableMinor)} a month${off}`;
}
