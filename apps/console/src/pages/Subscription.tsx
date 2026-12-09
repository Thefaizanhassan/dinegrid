import { PLAN_FEATURES, type PlanFeature } from '@dinegrid/shared';
import { Alert, Loading, PageHeader, StatusBadge } from '../components/ui';
import { api } from '../lib/api';
import { formatDate, formatInr } from '../lib/format';
import { useLoad } from '../lib/hooks';
import { limitText, SUBSCRIPTION_STATUS_TEXT, type SubscriptionView } from '../lib/subscription';

export const FEATURE_LABELS: Record<PlanFeature, string> = {
  qr_ordering: 'QR table ordering',
  waiter_app: 'Waiter app',
  kitchen_display: 'Kitchen display',
  online_payments: 'Online payments',
  inventory: 'Inventory',
  advanced_reports: 'Advanced reports',
  multi_branch_reports: 'Multi-outlet reports',
  whatsapp_notifications: 'WhatsApp notifications',
  api_access: 'API access',
  custom_domain: 'Custom domain',
  priority_support: 'Priority support',
};

export function SubscriptionPage() {
  const load = useLoad((signal) => api.get<SubscriptionView>('/tenant/subscription', signal));
  if (load.loading && !load.data) return <Loading />;
  if (load.error || !load.data)
    return <Alert>{load.error ?? 'Could not load the subscription.'}</Alert>;
  const { subscription: sub, status, usage } = load.data;
  const plan = sub?.plan;

  return (
    <>
      <PageHeader title="Subscription">
        <StatusBadge status={status} />
      </PageHeader>
      {!sub ? (
        <Alert kind="warning">This restaurant has no subscription. Contact DineGrid.</Alert>
      ) : null}
      {sub && !sub.usable ? (
        <Alert kind="warning">
          {SUBSCRIPTION_STATUS_TEXT[status]}: you can still view everything, but changes are paused
          until DineGrid renews the subscription.
        </Alert>
      ) : null}
      {plan ? (
        <div className="cards">
          <section className="card">
            <h2>{plan.name}</h2>
            <p>{plan.description}</p>
            <p>
              {formatInr(plan.priceMonthlyMinor)} / month · {formatInr(plan.priceQuarterlyMinor)} /
              quarter · {formatInr(plan.priceYearlyMinor)} / year
            </p>
            {plan.isPlaceholder ? (
              <p className="small muted">Prices are indicative and not final.</p>
            ) : null}
          </section>
          <section className="card">
            <h2>Dates</h2>
            <dl className="facts">
              <dt>Status</dt>
              <dd>{SUBSCRIPTION_STATUS_TEXT[status]}</dd>
              {sub?.trialEndsAt ? (
                <>
                  <dt>Trial ends</dt>
                  <dd>{formatDate(sub.trialEndsAt)}</dd>
                </>
              ) : null}
              {sub?.currentPeriodEnd ? (
                <>
                  <dt>Paid until</dt>
                  <dd>{formatDate(sub.currentPeriodEnd)}</dd>
                </>
              ) : null}
              {sub?.billingPeriod ? (
                <>
                  <dt>Billing</dt>
                  <dd>{sub.billingPeriod}</dd>
                </>
              ) : null}
              <dt>Changes stop after</dt>
              <dd>{formatDate(sub?.graceEndsAt)}</dd>
            </dl>
          </section>
          <section className="card">
            <h2>Usage</h2>
            <dl className="facts">
              <dt>Outlets</dt>
              <dd>{limitText(usage.branches, plan.limits.maxBranches)}</dd>
              <dt>Staff seats</dt>
              <dd>{limitText(usage.staff, plan.limits.maxStaff)}</dd>
              <dt>Tables</dt>
              <dd>{limitText(usage.tables, plan.limits.maxTables)}</dd>
              <dt>Orders this month</dt>
              <dd>{limitText(usage.ordersThisMonth, plan.limits.maxMonthlyOrders)}</dd>
            </dl>
            <p className="small muted">
              Staff seats count active members and open invitations; tables count those not
              archived, across all outlets. Orders count every order guests placed since the 1st of
              this month (India time).
            </p>
          </section>
          <section className="card">
            <h2>Included</h2>
            <ul className="features">
              {PLAN_FEATURES.map((f) => (
                <li key={f} className={plan.features.includes(f) ? 'is-on' : 'is-off'}>
                  {plan.features.includes(f) ? '✓' : '–'} {FEATURE_LABELS[f]}
                </li>
              ))}
            </ul>
            <p className="small muted">Most features arrive in later releases.</p>
          </section>
        </div>
      ) : null}
      <p className="small muted">
        To change plan or renew, contact DineGrid. Online payment is not available yet.
      </p>
    </>
  );
}
