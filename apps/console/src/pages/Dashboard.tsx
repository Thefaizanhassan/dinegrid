import { ROLE_LABELS } from '@dinegrid/shared';
import { Link } from 'react-router';
import { Icon } from '../components/Icon';
import { Alert, Loading, PageHeader, StatusBadge } from '../components/ui';
import { api } from '../lib/api';
import { formatDate } from '../lib/format';
import { useLoad } from '../lib/hooks';
import { consoleNav } from '../lib/nav';
import { CONSOLE_HOME } from '../lib/navigation';
import { useSession } from '../lib/session';
import { limitText, SUBSCRIPTION_STATUS_TEXT, type SubscriptionView } from '../lib/subscription';

export function DashboardPage() {
  const { active, can, isSuperAdmin } = useSession();
  const canSeeSubscription = can('subscription.view');
  const sub = useLoad(
    (signal) =>
      canSeeSubscription
        ? api.get<SubscriptionView>('/tenant/subscription', signal)
        : Promise.resolve(null),
    [active?.tenantId, canSeeSubscription],
  );
  if (!active) return null;

  const view = sub.data;
  const plan = view?.subscription?.plan;
  // The pages this person can open, minus the dashboard itself, as shortcuts.
  const shortcuts = consoleNav({ active, can, isSuperAdmin })
    .map((g) => ({ ...g, links: g.links.filter((l) => l.to !== CONSOLE_HOME) }))
    .filter((g) => g.links.length > 0 && g.title !== 'Platform');
  return (
    <>
      <PageHeader title={active.tenantName}>
        <StatusBadge status={active.tenantStatus} />
      </PageHeader>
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

      <div className="cards cards--summary">
        <section className="card">
          <h2>Your role</h2>
          <p>{ROLE_LABELS[active.role]}</p>
          <p className="small muted">{active.allBranches ? 'All outlets' : 'Selected outlets'}</p>
        </section>
        {canSeeSubscription ? (
          <section className="card">
            <h2>Subscription</h2>
            {sub.loading ? <Loading /> : null}
            {sub.error ? <Alert>{sub.error}</Alert> : null}
            {view ? (
              <>
                <p>
                  {plan?.name ?? '—'} · {SUBSCRIPTION_STATUS_TEXT[view.status]}
                </p>
                <p className="small">
                  Outlets {limitText(view.usage.branches, plan?.limits.maxBranches ?? null)} · Staff{' '}
                  {limitText(view.usage.staff, plan?.limits.maxStaff ?? null)}
                </p>
                <Link to="/subscription">Details</Link>
              </>
            ) : null}
          </section>
        ) : null}
        {active.tenantStatus === 'active' ? (
          <section className="card">
            <h2>Get started</h2>
            <ul className="plain">
              {can('tenant.profile.manage') ? (
                <li>
                  <Link to="/branding">Set your logo and colours</Link>
                </li>
              ) : null}
              {can('branch.manage') ? (
                <li>
                  <Link to="/branches">Add your outlets</Link>
                </li>
              ) : null}
              {can('staff.manage') ? (
                <li>
                  <Link to="/staff">Invite your staff</Link>
                </li>
              ) : null}
            </ul>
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
