import { TRIAL_DAYS, type PlanDto, type PlanFeature } from '@dinegrid/shared';
import { Link, useParams } from 'react-router';
import { FeatureArt } from '../components/site/FeatureArt';
import { useSitePlans } from '../components/site/Site';
import { CONSOLE_HOME } from '../lib/navigation';
import { useSession } from '../lib/session';
import {
  FEATURE_GROUPS,
  featureBySlug,
  FEATURES,
  nextFeatures,
  type SiteFeature,
} from '../lib/site-features';
import { useDescription, useTitle } from '../lib/title';

/** `/features`: everything DineGrid does today, in the order a restaurant meets it. */
export function FeaturesPage() {
  useTitle('Features for restaurants');
  useDescription(
    `What DineGrid does for a restaurant: ${FEATURES.map((f) => f.name.toLowerCase()).join(', ')}.`,
  );
  return (
    <>
      <section className="mk-page-head">
        <p className="mk-kicker">Features</p>
        <h1 className="mk-h1">
          One system, <em>from the door to the books.</em>
        </h1>
        <p className="mk-lede">
          What DineGrid does, in plain words: what each part is for, how you use it and what it
          depends on. All of it works today.
        </p>
        <Actions />
      </section>
      {FEATURE_GROUPS.map((g, i) => (
        <section key={g.name} className="mk-group" aria-labelledby={`group-${i}`}>
          <div className="mk-group__head">
            <h2 id={`group-${i}`}>{g.name}</h2>
            <p>{g.lede}</p>
          </div>
          <ul className="mk-cards">
            {g.features.map((f) => (
              <FeatureCard key={f.slug} feature={f} />
            ))}
          </ul>
        </section>
      ))}
    </>
  );
}

function FeatureCard({ feature }: { feature: SiteFeature }) {
  return (
    <li className="mk-fcard">
      <h3>
        <Link to={`/features/${feature.slug}`}>{feature.name}</Link>
      </h3>
      <p>{feature.lede}</p>
      <span className="mk-fcard__go" aria-hidden="true">
        Read more →
      </span>
    </li>
  );
}

function Actions() {
  const { me } = useSession();
  return (
    <div className="mk-hero__actions">
      {me ? (
        <Link to={CONSOLE_HOME} className="mk-btn mk-btn--fire mk-btn--lg">
          Open console <span aria-hidden="true">→</span>
        </Link>
      ) : (
        <Link to="/register" className="mk-btn mk-btn--fire mk-btn--lg">
          Register your restaurant <span aria-hidden="true">→</span>
        </Link>
      )}
      <Link to="/#pricing" className="mk-btn mk-btn--ghost mk-btn--lg">
        See the plans
      </Link>
    </div>
  );
}

/** "In every plan", or the plans that have it, as the price list says now. */
function planText(needs: PlanFeature | undefined, plans: readonly PlanDto[]): string | null {
  if (!plans.length) return null;
  const having = needs ? plans.filter((p) => p.features.includes(needs)) : plans;
  if (having.length === plans.length) return 'In every plan';
  if (!having.length) return null;
  const names = having.map((p) => p.name);
  return `In ${names.length > 1 ? `${names.slice(0, -1).join(', ')} and ${names.at(-1)}` : names[0]}`;
}

/** `/features/:slug`: one feature: what it does, what it gives, how it is used, what it needs. */
export function FeaturePage() {
  const { slug } = useParams();
  const feature = featureBySlug(slug);
  return feature ? <Feature key={feature.slug} feature={feature} /> : <NoFeature />;
}

function NoFeature() {
  useTitle('Page not found');
  return (
    <div className="mk-missing">
      <h1 className="mk-h1">Page not found</h1>
      <p className="mk-lede">
        There is no such feature page. See <Link to="/features">all features</Link>.
      </p>
    </div>
  );
}

function Feature({ feature }: { feature: SiteFeature }) {
  const plans = useSitePlans();
  useTitle(feature.name);
  useDescription(feature.lede);
  const plan = planText(feature.needs, plans.data?.plans ?? []);
  return (
    <article>
      <section className="mk-feature">
        <div>
          <nav className="mk-crumb" aria-label="Breadcrumb">
            <Link to="/features">Features</Link> <span aria-hidden="true">/</span>{' '}
            <span aria-current="page">{feature.name}</span>
          </nav>
          <h1 className="mk-h1">
            {feature.title[0]} <em>{feature.title[1]}</em>
          </h1>
          <p className="mk-lede">{feature.lede}</p>
          <Actions />
          <p className="mk-fine">
            {plan ? `${plan} · ` : ''}
            {TRIAL_DAYS}-day free trial
          </p>
        </div>
        <FeatureArt art={feature.art} />
      </section>

      <section className="mk-sec mk-does" aria-labelledby="does">
        <h2 className="mk-h2" id="does">
          What <em>it does</em>
        </h2>
        <dl>
          {feature.does.map(([name, text]) => (
            <div key={name}>
              <dt>{name}</dt>
              <dd>{text}</dd>
            </div>
          ))}
        </dl>
      </section>

      <section className="mk-sec mk-gives" aria-label="Benefits and use">
        <div>
          <h2>What changes for you</h2>
          <ul className="mk-ticks mk-ticks--ink">
            {feature.benefits.map((b) => (
              <li key={b}>{b}</li>
            ))}
          </ul>
        </div>
        <div>
          <h2>How it goes</h2>
          <ol>
            {feature.steps.map((s) => (
              <li key={s}>{s}</li>
            ))}
          </ol>
        </div>
        <div className="mk-gives__know">
          <h2>Good to know</h2>
          <ul>
            {feature.know.map((k) => (
              <li key={k}>{k}</li>
            ))}
          </ul>
        </div>
      </section>

      <section className="mk-group" aria-labelledby="next">
        <div className="mk-group__head">
          <h2 id="next">Read next</h2>
          <p>
            <Link to="/features">See all features</Link>
          </p>
        </div>
        <ul className="mk-cards">
          {nextFeatures(feature).map((f) => (
            <FeatureCard key={f.slug} feature={f} />
          ))}
        </ul>
      </section>
    </article>
  );
}
