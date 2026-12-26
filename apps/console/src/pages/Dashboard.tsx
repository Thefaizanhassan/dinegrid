import {
  changeText,
  formatQuantity,
  ORDER_SOURCE_LABELS,
  ROLE_LABELS,
  type TenantDashboardDto,
} from '@dinegrid/shared';
import { Link } from 'react-router';
import { Icon, type IconName } from '../components/Icon';
import { MyShift } from '../components/MyShift';
import { UsageMeter } from '../components/UsageMeter';
import { Alert, StatusBadge, LoadState } from '../components/ui';
import { api } from '../lib/api';
import { formatDate, formatInr, formatInrCompact } from '../lib/format';
import { useLoad } from '../lib/hooks';
import { consoleNav } from '../lib/nav';
import { CONSOLE_HOME } from '../lib/navigation';
import { useSession } from '../lib/session';
import { SUBSCRIPTION_STATUS_TEXT, type SubscriptionView } from '../lib/subscription';
import { useTitle } from '../lib/title';

/** "Good evening", by the hour in India. */
function greeting(now: number): string {
  const hour = new Date(now + 19_800_000).getUTCHours();
  return hour < 12 ? 'Good morning' : hour < 17 ? 'Good afternoon' : 'Good evening';
}

export function DashboardPage() {
  useTitle('Dashboard');
  const { me, active, can, isSuperAdmin } = useSession();
  const canSeeSubscription = can('subscription.view');
  const sub = useLoad(
    (signal) =>
      canSeeSubscription
        ? api.get<SubscriptionView>('/tenant/subscription', signal)
        : Promise.resolve(null),
    [active?.tenantId, canSeeSubscription],
  );
  const live = active?.tenantStatus === 'active';
  const figures = useLoad(
    (signal) =>
      live ? api.get<TenantDashboardDto>('/tenant/dashboard', signal) : Promise.resolve(null),
    [active?.tenantId, live],
  );
  if (!active) return null;

  const now = Date.now();
  const view = sub.data;
  const plan = view?.subscription?.plan;
  const trialEnds = view?.status === 'trialing' ? (view.subscription?.trialEndsAt ?? null) : null;
  const trialDaysLeft = trialEnds ? Math.max(0, Math.ceil((trialEnds - now) / 86_400_000)) : null;
  const steps = [
    {
      done: active.logoUrl !== null,
      label: 'Set your logo and colours',
      to: '/branding',
      show: can('tenant.profile.manage'),
    },
    {
      done: (view?.usage.branches ?? 0) > 0,
      label: 'Add your outlets',
      to: '/branches',
      show: can('branch.manage'),
    },
    {
      done: (view?.usage.tables ?? 0) > 0,
      label: 'Add tables and print their QR codes',
      to: '/tables',
      show: can('branch.manage'),
    },
    {
      done: (view?.usage.staff ?? 0) > 1,
      label: 'Invite your staff',
      to: '/staff',
      show: can('staff.manage'),
    },
  ].filter((s) => s.show);
  const stepsDone = steps.filter((s) => s.done).length;
  // The pages this person can open, minus the dashboard itself, as shortcuts.
  const shortcuts = consoleNav({ active, can, isSuperAdmin })
    .map((g) => ({ ...g, links: g.links.filter((l) => l.to !== CONSOLE_HOME) }))
    .filter((g) => g.links.length > 0 && g.title !== 'Platform');
  const today = figures.data?.today;
  const days = figures.data?.days ?? [];
  const lowStock = figures.data?.lowStock;
  const yesterday = days[days.length - 2];
  const money = today?.salesMinor !== null && today?.salesMinor !== undefined;
  const peak = Math.max(1, ...days.map((d) => (money ? (d.salesMinor ?? 0) : d.orders)));

  return (
    <>
      <header className="dash-hero">
        {active.logoUrl ? <img className="dash-hero__logo" src={active.logoUrl} alt="" /> : null}
        <div>
          <p className="dash-hero__hello">
            {greeting(now)}, {me?.user.displayName.split(' ')[0]}
          </p>
          <h1 className="dash-hero__title">
            {active.tenantName} <StatusBadge status={active.tenantStatus} />
          </h1>
          <p className="small muted dash-hero__meta">
            <span>{formatDate(now)}</span>
            <span>{ROLE_LABELS[active.role]}</span>
            <span>{active.allBranches ? 'All outlets' : 'Your outlets'}</span>
          </p>
        </div>
      </header>
      {active.tenantStatus === 'pending' ? (
        <Alert kind="info">
          Your restaurant is waiting for approval by DineGrid. Outlets, staff and branding open once
          it is approved.
        </Alert>
      ) : null}
      {active.tenantStatus === 'suspended' ? (
        <Alert kind="warning">This restaurant is suspended. Contact DineGrid support.</Alert>
      ) : null}
      {view && !view.subscription?.usable && active.tenantStatus === 'active' ? (
        <Alert kind="warning">
          Your subscription is {SUBSCRIPTION_STATUS_TEXT[view.status].toLowerCase()}. Changes are
          paused until it is renewed.
        </Alert>
      ) : null}
      {view?.status === 'grace' ? (
        <Alert kind="warning">
          Your subscription has ended. Changes stop on {formatDate(view.subscription?.graceEndsAt)}.
        </Alert>
      ) : null}

      {live && active.role !== 'owner' ? <MyShift /> : null}

      {today ? (
        <section className="today" aria-labelledby="today-title">
          <h2 id="today-title">Today at a glance</h2>
          <div className="stats">
            {today.salesMinor !== null ? (
              <Stat
                icon="receipt"
                label="Sales"
                value={formatInr(today.salesMinor)}
                note={
                  yesterday && yesterday.salesMinor !== null
                    ? changeVsYesterday(today.salesMinor, yesterday.salesMinor)
                    : null
                }
              />
            ) : null}
            {today.collectedMinor !== null ? (
              <Stat
                icon="card"
                label="Collected"
                value={formatInr(today.collectedMinor)}
                note="Payments less refunds"
              />
            ) : null}
            <Stat
              icon="clipboard"
              label="Orders"
              value={String(today.orders)}
              note={yesterday ? changeVsYesterday(today.orders, yesterday.orders) : null}
            />
            <Stat
              icon="table"
              label="Tables seated now"
              value={String(today.openTables)}
              note={`${today.billsIssued} bills issued today`}
            />
          </div>
          {days.length > 0 ? (
            <figure className="trend">
              <figcaption>{money ? 'Sales' : 'Orders'}, last 7 days</figcaption>
              <ol className="trend__bars">
                {days.map((d, i) => {
                  const value = money ? (d.salesMinor ?? 0) : d.orders;
                  return (
                    <li key={d.day} className={i === days.length - 1 ? 'is-today' : undefined}>
                      <span className="trend__value">
                        {money ? formatInrCompact(value) : value}
                      </span>
                      <span
                        className="trend__bar"
                        style={{ height: `${Math.max(3, (value / peak) * 100)}%` }}
                      />
                      <span className="trend__day">{weekday(d.day, i === days.length - 1)}</span>
                    </li>
                  );
                })}
              </ol>
            </figure>
          ) : null}
          {(figures.data?.bySource.length ?? 0) > 0 ? (
            <figure className="sources">
              <figcaption>Orders by source, last 7 days</figcaption>
              <ul className="sources__list">
                {figures.data?.bySource.map((s) => (
                  <li key={s.source}>
                    <span className={`badge badge--source badge--source-${s.source}`}>
                      {ORDER_SOURCE_LABELS[s.source]}
                    </span>
                    <strong>{s.orders}</strong>
                    {s.totalMinor !== null ? (
                      <span className="small muted">{formatInrCompact(s.totalMinor)}</span>
                    ) : null}
                  </li>
                ))}
              </ul>
            </figure>
          ) : null}
        </section>
      ) : figures.error ? (
        <LoadState of={figures} />
      ) : live && figures.loading ? (
        <TodayPlaceholder money={can('report.financial.view')} />
      ) : null}

      <div className="dash-cards">
        {lowStock && lowStock.total > 0 ? (
          <section className="card dash-card">
            <div className="dash-card__head">
              <span className="dash-card__icon">
                <Icon name="layers" size={20} />
              </span>
              <h2>Low stock</h2>
              <Link className="dash-card__more" to="/inventory">
                Inventory →
              </Link>
            </div>
            <ul className="low-stock">
              {lowStock.lines.map((l) => (
                <li key={`${l.branchId}:${l.ingredient.id}`}>
                  <Link to={`/inventory?outlet=${l.branchId}`}>{l.ingredient.name}</Link>
                  <span className="small muted"> · {l.branchName}</span>
                  <strong className={l.quantity < 0 ? 'low-stock__below' : undefined}>
                    {formatQuantity(l.quantity, l.ingredient.unit)}
                  </strong>
                </li>
              ))}
            </ul>
            {lowStock.total > lowStock.lines.length ? (
              <p className="small muted">
                and {lowStock.total - lowStock.lines.length} more on the Inventory page
              </p>
            ) : null}
          </section>
        ) : null}
        {canSeeSubscription ? (
          <section className="card dash-card">
            <div className="dash-card__head">
              <span className="dash-card__icon">
                <Icon name="card" size={20} />
              </span>
              <h2>Subscription</h2>
              <Link className="dash-card__more" to="/subscription">
                Details →
              </Link>
            </div>
            <LoadState of={sub} />
            {view ? (
              <>
                <p className="dash-card__lead">
                  {plan?.name ?? 'No plan'} <StatusBadge status={view.status} />
                </p>
                {trialDaysLeft !== null ? (
                  <p className="small">
                    {trialDaysLeft === 0
                      ? 'Your trial ends today.'
                      : `${trialDaysLeft} day${trialDaysLeft === 1 ? '' : 's'} left in your free trial.`}
                  </p>
                ) : null}
                <UsageMeter
                  label="Outlets"
                  used={view.usage.branches}
                  max={plan?.limits.maxBranches ?? null}
                />
                <UsageMeter
                  label="Staff"
                  used={view.usage.staff}
                  max={plan?.limits.maxStaff ?? null}
                />
                <UsageMeter
                  label="Tables"
                  used={view.usage.tables}
                  max={plan?.limits.maxTables ?? null}
                />
              </>
            ) : null}
          </section>
        ) : null}
        {live && steps.length > 0 ? (
          <section className="card dash-card">
            <div className="dash-card__head">
              <span className="dash-card__icon">
                <Icon name="clipboard" size={20} />
              </span>
              <h2>{stepsDone === steps.length ? 'All set' : 'Get started'}</h2>
              <span className="small muted">
                {stepsDone} of {steps.length} done
              </span>
            </div>
            {stepsDone === steps.length ? (
              <p className="muted">
                Your restaurant is set up. Guests can scan a table&apos;s QR code to see the menu
                and order; new orders appear on the Counter.
              </p>
            ) : (
              <>
                <div className="meter__bar" aria-hidden="true">
                  <span style={{ width: `${(stepsDone / steps.length) * 100}%` }} />
                </div>
                <ul className="steps">
                  {steps.map((s) => (
                    <li key={s.to} className={s.done ? 'is-done' : undefined}>
                      <span className="steps__mark" aria-hidden="true" />
                      {s.done ? (
                        <span>
                          {s.label} <span className="visually-hidden">(done)</span>
                        </span>
                      ) : (
                        <Link to={s.to}>{s.label}</Link>
                      )}
                    </li>
                  ))}
                </ul>
              </>
            )}
          </section>
        ) : null}
      </div>

      {shortcuts.length > 0 ? (
        <section className="shortcuts" aria-labelledby="shortcuts-title">
          <h2 id="shortcuts-title">Go to</h2>
          {shortcuts.map((group) => (
            <div key={group.title ?? 'top'} className="shortcuts__group">
              {group.title ? <p className="shortcuts__title">{group.title}</p> : null}
              <ul className="shortcuts__list">
                {group.links.map((link) => (
                  <li key={link.to}>
                    <Link to={link.to} className="shortcut">
                      <span className="shortcut__icon">
                        <Icon name={link.icon} size={20} />
                      </span>
                      <span className="shortcut__text">
                        <strong>{link.label}</strong>
                        <span>{link.hint}</span>
                      </span>
                      <span className="shortcut__arrow">
                        <Icon name="arrow" size={16} />
                      </span>
                    </Link>
                  </li>
                ))}
              </ul>
            </div>
          ))}
        </section>
      ) : null}
    </>
  );
}

/** The same boxes as the figures that are on their way, so nothing below moves. */
function TodayPlaceholder({ money }: { money: boolean }) {
  return (
    <section className="today today--waiting">
      <h2>Today at a glance</h2>
      <p className="visually-hidden" role="status">
        Loading…
      </p>
      <div className="stats" aria-hidden="true">
        {Array.from({ length: money ? 4 : 2 }, (_, i) => (
          <div key={i} className="stat skeleton" />
        ))}
      </div>
      <div className="trend skeleton" aria-hidden="true" />
      <div className="sources skeleton" aria-hidden="true" />
    </section>
  );
}

function Stat({
  icon,
  label,
  value,
  note,
}: {
  icon: IconName;
  label: string;
  value: string;
  note: string | null;
}) {
  return (
    <div className="stat">
      <span className="stat__icon">
        <Icon name={icon} size={18} />
      </span>
      <span className="stat__label">{label}</span>
      <strong className="stat__value">{value}</strong>
      {note ? <span className="stat__note">{note}</span> : null}
    </div>
  );
}

function changeVsYesterday(now: number, before: number): string {
  const change = changeText(now, before);
  return change
    ? `${change} vs yesterday`
    : before === 0 && now === 0
      ? 'Nothing yet'
      : 'First today';
}

/** "Mon", or "Today". */
function weekday(day: string, isToday: boolean): string {
  return isToday
    ? 'Today'
    : new Date(`${day}T12:00:00Z`).toLocaleDateString('en-IN', { weekday: 'short' });
}
