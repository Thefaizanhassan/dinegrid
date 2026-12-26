import {
  BILLING_PERIODS,
  LIMIT_LABELS,
  TRIAL_DAYS,
  type BillingPeriod,
  type PriceLineDto,
} from '@dinegrid/shared';
import { useState } from 'react';
import { UsageMeter } from '../components/UsageMeter';
import { Alert, PageHeader, SelectField, StatusBadge, TextArea, LoadState } from '../components/ui';
import { api, errorMessage } from '../lib/api';
import { formatDate, formatInr } from '../lib/format';
import { useLoad } from '../lib/hooks';
import { featureLines, limitLines, PERIOD_LABELS, savingAgainstMonthly } from '../lib/plans';
import { useSession } from '../lib/session';
import {
  priceReason,
  remainingText,
  SUBSCRIPTION_STATUS_TEXT,
  type SubscriptionView,
} from '../lib/subscription';

/** The restaurant's price for a period: its own if it differs, with the standard beside it. */
function PriceAmount({ line }: { line: PriceLineDto }) {
  const own = line.actualMinor !== line.standardMinor;
  const reason = priceReason(line);
  return (
    <>
      <strong className="sub-price__amount">{formatInr(line.actualMinor)}</strong>
      {own ? (
        <span className="small">
          Standard <s>{formatInr(line.standardMinor)}</s>
          {reason ? ` · ${reason}` : ''}
        </span>
      ) : null}
    </>
  );
}

export function SubscriptionPage() {
  const { can } = useSession();
  const load = useLoad((signal) => api.get<SubscriptionView>('/tenant/subscription', signal));
  const [period, setPeriod] = useState<BillingPeriod>('monthly');
  const [note, setNote] = useState('');
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [done, setDone] = useState<string | null>(null);
  if (!load.data) {
    return (
      <>
        <PageHeader title="Subscription" />
        <LoadState of={load} />
      </>
    );
  }
  const { subscription: sub, status, pricing, limits, requests, upgrades } = load.data;
  const canChange = can('subscription.manage');
  const pending = requests.find((r) => r.status === 'pending');

  async function upgrade(planCode: string, name: string) {
    setBusy(true);
    setError(null);
    setDone(null);
    try {
      const result = await api.post<SubscriptionView & { applied: boolean }>(
        '/tenant/subscription/upgrade',
        { planCode, billingPeriod: period, note: note.trim() || null },
      );
      load.setData(result);
      setNote('');
      setDone(
        result.applied
          ? `You are now on ${name}. Its limits apply at once.`
          : `Your request for ${name} is sent. DineGrid will contact you to arrange payment.`,
      );
    } catch (err) {
      setError(errorMessage(err));
    } finally {
      setBusy(false);
    }
  }

  async function cancel(id: string) {
    setBusy(true);
    setError(null);
    try {
      load.setData(
        await api.post<SubscriptionView>(`/tenant/subscription/upgrade/${id}/cancel`, {}),
      );
      setDone('Your request is withdrawn.');
    } catch (err) {
      setError(errorMessage(err));
    } finally {
      setBusy(false);
    }
  }
  const plan = sub?.plan;
  const now = Date.now();
  const trialLeft =
    status === 'trialing' && sub?.trialEndsAt
      ? Math.max(0, Math.ceil((sub.trialEndsAt - now) / 86_400_000))
      : null;
  const features = plan ? featureLines(plan) : [];

  return (
    <>
      <PageHeader title="Subscription" />
      <LoadState of={load} />
      {!sub ? (
        <Alert kind="warning">This restaurant has no subscription. Contact DineGrid.</Alert>
      ) : null}
      {sub && !sub.usable ? (
        <Alert kind="warning">
          {SUBSCRIPTION_STATUS_TEXT[status]}: you can still view everything, but changes are paused
          until DineGrid renews the subscription.
        </Alert>
      ) : null}
      {plan && sub ? (
        <>
          <section className="plan-hero" aria-label="Your plan">
            <div className="plan-hero__main">
              <p className="plan-hero__eyebrow">Your plan</p>
              <h2 className="plan-hero__name">
                {plan.name} <StatusBadge status={status} />
              </h2>
              {plan.description ? <p className="plan-hero__desc">{plan.description}</p> : null}
            </div>
            <div className="plan-hero__when">
              {trialLeft !== null ? (
                <>
                  <strong className="plan-hero__big">
                    {trialLeft} day{trialLeft === 1 ? '' : 's'}
                  </strong>
                  <span>left in your free trial · ends {formatDate(sub.trialEndsAt)}</span>
                  <div className="plan-hero__bar" aria-hidden="true">
                    <span
                      style={{
                        width: `${Math.min(100, ((TRIAL_DAYS - trialLeft) / TRIAL_DAYS) * 100)}%`,
                      }}
                    />
                  </div>
                </>
              ) : sub.currentPeriodEnd ? (
                <>
                  <span>Paid until</span>
                  <strong className="plan-hero__big">{formatDate(sub.currentPeriodEnd)}</strong>
                  {sub.billingPeriod ? <span>Billed {sub.billingPeriod}</span> : null}
                </>
              ) : (
                <span>{SUBSCRIPTION_STATUS_TEXT[status]}</span>
              )}
              {sub.graceEndsAt && status !== 'trialing' && status !== 'active' ? (
                <span>Changes stop after {formatDate(sub.graceEndsAt)}</span>
              ) : null}
            </div>
          </section>

          <section className="sub-section" aria-labelledby="usage-title">
            <h2 id="usage-title">Usage</h2>
            <div className="sub-usage">
              {limits
                .filter((l) => l.used !== null)
                .map((l) => (
                  <div key={l.limit}>
                    <UsageMeter
                      label={
                        l.limit === 'maxMonthlyOrders' ? 'Orders this month' : LIMIT_LABELS[l.limit]
                      }
                      used={l.used ?? 0}
                      max={l.value}
                    />
                    <p className="small muted sub-usage__left">
                      {remainingText(l)}
                      {l.overridden ? ' · your own limit' : ''}
                    </p>
                  </div>
                ))}
            </div>
            <p className="small muted">
              Staff seats count active members and open invitations; tables count those not
              archived, across all outlets. Orders count every order placed since the 1st of this
              month (India time).
            </p>
          </section>

          <section className="sub-section" aria-labelledby="price-title">
            <h2 id="price-title">Price</h2>
            <div className="sub-prices">
              {BILLING_PERIODS.map((p) => {
                const line = pricing.find((x) => x.billingPeriod === p);
                const monthly = pricing.find((x) => x.billingPeriod === 'monthly');
                const saving =
                  line && monthly
                    ? savingAgainstMonthly(monthly.actualMinor, line.actualMinor, p)
                    : 0;
                return (
                  <div
                    key={p}
                    className={sub.billingPeriod === p ? 'sub-price is-current' : 'sub-price'}
                  >
                    <span className="sub-price__period">
                      {PERIOD_LABELS[p]}
                      {sub.billingPeriod === p ? ' · current' : ''}
                    </span>
                    {line ? <PriceAmount line={line} /> : null}
                    <span className="small muted">
                      {p === 'monthly'
                        ? 'per month'
                        : p === 'quarterly'
                          ? 'per quarter'
                          : 'per year'}
                      {saving > 0 ? ` · save ${saving}%` : ''}
                    </span>
                    {line?.upcoming && line.upcomingMinor !== null ? (
                      <span className="small">
                        From {formatDate(line.upcoming.effectiveFrom)}:{' '}
                        {formatInr(line.upcomingMinor)}
                      </span>
                    ) : null}
                  </div>
                );
              })}
            </div>
            {plan.isPlaceholder ? (
              <p className="small muted">Prices are indicative and not final.</p>
            ) : null}
          </section>

          {upgrades.length > 0 || requests.length > 0 ? (
            <section className="sub-section" aria-labelledby="upgrade-title">
              <h2 id="upgrade-title">Move up a plan</h2>
              {error ? <Alert>{error}</Alert> : null}
              {done ? <Alert kind="success">{done}</Alert> : null}
              {pending ? (
                <div className="sub-request">
                  <span>
                    Waiting for DineGrid: <strong>{pending.planName}</strong>, billed{' '}
                    {pending.billingPeriod}, asked {formatDate(pending.requestedAt)}.
                  </span>
                  {canChange ? (
                    <button
                      type="button"
                      className="button button--secondary"
                      disabled={busy}
                      onClick={() => void cancel(pending.id)}
                    >
                      Withdraw
                    </button>
                  ) : null}
                </div>
              ) : null}
              {upgrades.length > 0 && !pending ? (
                <>
                  <p className="small muted">
                    {status === 'trialing'
                      ? 'During your free trial the new plan applies at once, with its limits.'
                      : 'DineGrid contacts you to arrange payment, then moves you. Nothing is charged here.'}
                  </p>
                  {canChange ? (
                    <div className="sub-upgrade__controls">
                      <SelectField
                        label="Billed"
                        value={period}
                        onChange={(e) => setPeriod(e.target.value as BillingPeriod)}
                        options={BILLING_PERIODS.map((p) => [p, PERIOD_LABELS[p]] as const)}
                      />
                      <TextArea
                        label="Note for DineGrid (optional)"
                        value={note}
                        maxLength={500}
                        onChange={(e) => setNote(e.target.value)}
                      />
                    </div>
                  ) : null}
                  <div className="sub-upgrades">
                    {upgrades.map(({ plan: next, pricing: nextPricing }) => {
                      const line = nextPricing.find((x) => x.billingPeriod === period);
                      return (
                        <article key={next.code} className="sub-upgrade" aria-label={next.name}>
                          <h3>{next.name}</h3>
                          {line ? <PriceAmount line={line} /> : null}
                          <span className="small muted">billed {period}</span>
                          <ul className="small">
                            {limitLines(next).map((l) => (
                              <li key={l}>{l}</li>
                            ))}
                          </ul>
                          {canChange ? (
                            <button
                              type="button"
                              className="button"
                              disabled={busy}
                              onClick={() => void upgrade(next.code, next.name)}
                            >
                              {status === 'trialing'
                                ? `Move to ${next.name}`
                                : `Ask for ${next.name}`}
                            </button>
                          ) : (
                            <span className="small muted">Only the owner can change the plan.</span>
                          )}
                        </article>
                      );
                    })}
                  </div>
                </>
              ) : null}
              {requests.some((r) => r.status !== 'pending') ? (
                <details className="sub-history">
                  <summary>Earlier requests</summary>
                  <ul className="small">
                    {requests
                      .filter((r) => r.status !== 'pending')
                      .map((r) => (
                        <li key={r.id}>
                          {formatDate(r.requestedAt)}: {r.planName} ({r.billingPeriod}) — {r.status}
                          {r.decisionNote ? ` · ${r.decisionNote}` : ''}
                        </li>
                      ))}
                  </ul>
                </details>
              ) : null}
            </section>
          ) : null}

          <section className="sub-section" aria-labelledby="features-title">
            <h2 id="features-title">What your plan includes</h2>
            <ul className="sub-features">
              {features.map((f) => (
                <li key={f.feature} className={f.included ? 'is-on' : 'is-off'}>
                  <span className="sub-features__mark" aria-hidden="true">
                    {f.included ? '✓' : '–'}
                  </span>
                  <span>
                    {f.label}
                    {!f.included ? <span className="visually-hidden"> (not included)</span> : null}
                    {f.included && !f.released ? (
                      <span className="sub-features__later">coming later</span>
                    ) : null}
                  </span>
                </li>
              ))}
            </ul>
          </section>
        </>
      ) : null}
      <aside className="sub-help">
        <strong>Need a smaller plan, or ready to renew?</strong>
        <span>
          Contact DineGrid and we will change it for you. Paying for the subscription online is not
          available yet.
        </span>
      </aside>
    </>
  );
}
