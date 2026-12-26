import {
  BILLING_PERIODS,
  planPriceFor,
  TRIAL_DAYS,
  type BillingPeriod,
  type PlanDto,
} from '@dinegrid/shared';
import { useState } from 'react';
import { Link } from 'react-router';
import type { SitePlans } from '../site/Site';
import { WasPrice } from '../WasPrice';
import { formatInrShort } from '../../lib/format';
import {
  discountText,
  featureLines,
  limitLines,
  monthlyEquivalent,
  PERIOD_LABELS,
  PERIOD_UNIT,
  periodOffer,
  registerHref,
  savingPercent,
} from '../../lib/plans';

/**
 * The price list on the public home page. The plans, prices, limits and features are the
 * ones the API offers for sign-up (`GET /plans`, the same list the registration form
 * shows), so the Super Admin changes them without a deploy. Each plan links to the
 * sign-up form with that plan and billing period already chosen.
 */
export function Pricing({ plans }: { plans: SitePlans }) {
  const [period, setPeriod] = useState<BillingPeriod>('monthly');
  const list = plans.data?.plans ?? [];
  const indicative = list.some((p) => p.isPlaceholder);

  return (
    <section className="mk-sec mk-pricing" id="pricing" aria-labelledby="pricing-title">
      <div className="mk-sec__head mk-pricing__head" data-reveal>
        <p className="mk-kicker">Pricing</p>
        <h2 className="mk-h2" id="pricing-title">
          Pick a plan. <em>Start free.</em>
        </h2>
        <p className="mk-pricing__lede">
          Every plan starts with a {TRIAL_DAYS}-day free trial, with no payment to begin. Change
          plan as you add outlets.
        </p>
      </div>

      <div className="mk-period" role="group" aria-label="Billing period">
        {BILLING_PERIODS.map((p) => {
          const offer = periodOffer(list, p);
          return (
            <button
              key={p}
              type="button"
              aria-pressed={period === p}
              className={period === p ? 'is-on' : undefined}
              onClick={() => setPeriod(p)}
            >
              {PERIOD_LABELS[p]}
              {offer ? <span className="mk-period__save">{offer}</span> : null}
            </button>
          );
        })}
      </div>

      {plans.loading && !plans.data ? (
        <p className="mk-sr" role="status">
          Loading plans…
        </p>
      ) : null}
      {plans.loading && !plans.data ? (
        <div className="mk-plans" aria-busy="true">
          {[0, 1, 2].map((i) => (
            <div key={i} className="mk-plan mk-plan--ghost" aria-hidden="true">
              <i />
              <i />
              <i />
              <i />
            </div>
          ))}
        </div>
      ) : plans.error ? (
        <div className="mk-plans__note" role="alert">
          <p>The plans could not be loaded. {plans.error}</p>
          <button type="button" className="mk-btn mk-btn--ghost" onClick={plans.reload}>
            Try again
          </button>
        </div>
      ) : list.length === 0 ? (
        <div className="mk-plans__note">
          <p>Plans are being updated. Please check back soon.</p>
        </div>
      ) : (
        <ul
          className="mk-plans"
          aria-label={`Plans, billed ${PERIOD_LABELS[period].toLowerCase()}`}
        >
          {list.map((plan, i) => (
            <PlanCard key={plan.id} plan={plan} period={period} index={i} />
          ))}
        </ul>
      )}

      <p className="mk-pricing__fine">
        Prices in Indian rupees, per restaurant.
        {indicative ? ' Prices shown are indicative and may change before launch.' : ''} You choose
        monthly, quarterly or yearly billing when your trial ends. Features marked “later” are part
        of the plan and arrive in a coming release.
      </p>
    </section>
  );
}

function PlanCard({
  plan,
  period,
  index,
}: {
  plan: PlanDto;
  period: BillingPeriod;
  index: number;
}) {
  const price = planPriceFor(plan, period);
  const save = savingPercent(plan, period);
  const titleId = `plan-${plan.code}`;
  return (
    <li
      className={index === 1 ? 'mk-plan mk-plan--dark' : 'mk-plan'}
      style={{ '--d': index } as React.CSSProperties}
      aria-labelledby={titleId}
    >
      <div className="mk-plan__top">
        <h3 id={titleId}>{plan.name}</h3>
        {price.discount ? (
          <span className="mk-plan__save">{discountText(price.discount)}</span>
        ) : save > 0 ? (
          <span className="mk-plan__save">Save {save}%</span>
        ) : null}
      </div>
      <p className="mk-plan__desc">{plan.description}</p>
      <p className="mk-plan__price">
        {price.discount ? <WasPrice minor={price.listMinor} /> : null}
        <b>{formatInrShort(price.payableMinor)}</b>
        <span>/ {PERIOD_UNIT[period]}</span>
      </p>
      <p className="mk-plan__per">
        {period === 'monthly'
          ? 'Billed monthly'
          : `${formatInrShort(monthlyEquivalent(plan, period))} a month, billed ${PERIOD_LABELS[period].toLowerCase()}`}
        {price.discount && save > 0 ? ` · ${save}% less than monthly` : ''}
      </p>
      <Link
        to={registerHref(plan.code, period)}
        className="mk-btn mk-btn--dark mk-plan__cta"
        aria-label={`Start a free trial of ${plan.name}`}
      >
        Start free trial <span aria-hidden="true">→</span>
      </Link>
      <ul className="mk-plan__limits" aria-label={`${plan.name} limits`}>
        {limitLines(plan).map((line) => (
          <li key={line}>{line}</li>
        ))}
      </ul>
      <ul className="mk-plan__features" aria-label={`${plan.name} features`}>
        {featureLines(plan).map((f) => (
          <li
            key={f.feature}
            className={!f.included ? 'is-off' : f.released ? 'is-on' : 'is-later'}
          >
            <span aria-hidden="true">{f.included ? '✓' : '–'}</span>
            {f.label}
            {f.included && !f.released ? <em>later</em> : null}
            <span className="mk-sr">
              {!f.included
                ? ': not included'
                : f.released
                  ? ': included'
                  : ': included, coming later'}
            </span>
          </li>
        ))}
      </ul>
    </li>
  );
}
