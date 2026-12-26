import { changeText, type PlatformInsightsDto } from '@dinegrid/shared';
import { Link } from 'react-router';
import { DailyBars, MonthTable, Tile } from '../../components/Growth';
import { LoadState, PageHeader, Section, statusText, StatusBadge } from '../../components/ui';
import { api } from '../../lib/api';
import { formatInr } from '../../lib/format';
import { useLoad } from '../../lib/hooks';

/**
 * How DineGrid is growing (owner request): restaurants, orders and sales across the
 * platform, month by month, and who trades most, for sales pitches and follow-ups.
 */
export function AdminGrowthPage() {
  const load = useLoad(() => api.get<{ insights: PlatformInsightsDto }>('/platform/insights'), []);
  const g = load.data?.insights;

  let body;
  if (!g) body = <LoadState of={load} />;
  else {
    const sum = (key: 'orders' | 'salesMinor' | 'newRestaurants') =>
      g.days.reduce((total, d) => total + d[key], 0);
    const [lastMonth, thisMonth] = g.months.slice(-2);
    const vsLastMonth = (key: 'orders' | 'salesMinor') =>
      thisMonth && lastMonth ? changeText(thisMonth[key], lastMonth[key]) : null;
    const subCount = (status: string) =>
      g.subscriptions.byStatus.find((s) => s.status === status)?.count ?? 0;
    const waiting = g.restaurants.byStatus.find((s) => s.status === 'pending')?.count ?? 0;
    body = (
      <>
        {waiting > 0 ? (
          <div className="callout">
            <p>
              <strong>{waiting.toLocaleString('en-IN')}</strong>{' '}
              {waiting === 1 ? 'restaurant is' : 'restaurants are'} waiting for approval.
            </p>
            <Link className="button small" to="/admin/tenants?status=pending">
              Review
            </Link>
          </div>
        ) : null}
        <div className="stats">
          <Tile
            icon="building"
            label="Restaurants"
            value={g.restaurants.total.toLocaleString('en-IN')}
            note={`${sum('newRestaurants')} joined in the last 30 days`}
          />
          <Tile
            icon="flame"
            label="Trading this week"
            value={g.restaurants.activeLast7Days.toLocaleString('en-IN')}
            note="Took at least one order in 7 days"
          />
          <Tile
            icon="clipboard"
            label="Orders, last 30 days"
            value={sum('orders').toLocaleString('en-IN')}
            note={
              vsLastMonth('orders')
                ? `${vsLastMonth('orders')} this month vs last`
                : 'No earlier month to compare'
            }
          />
          <Tile
            icon="receipt"
            label="Sales, last 30 days"
            value={formatInr(sum('salesMinor'))}
            note={
              vsLastMonth('salesMinor')
                ? `${vsLastMonth('salesMinor')} this month vs last`
                : 'No earlier month to compare'
            }
          />
        </div>

        <div className="growth-charts">
          <DailyBars caption="Orders a day" days={g.days} pick={(d) => d.orders} />
          <DailyBars caption="Sales a day" days={g.days} pick={(d) => d.salesMinor} money />
        </div>

        <div className="dash-cards">
          <section className="card dash-card">
            <h2>Subscriptions</h2>
            <dl className="figures">
              <div>
                <dt>On a free trial</dt>
                <dd>{subCount('trialing')}</dd>
              </div>
              <div>
                <dt>Paying</dt>
                <dd>{subCount('active')}</dd>
              </div>
              <div>
                <dt>Paid after a trial</dt>
                <dd>{g.subscriptions.convertedFromTrial}</dd>
              </div>
              <div>
                <dt>Trial ended, not paying</dt>
                <dd>{g.subscriptions.trialsLapsed}</dd>
              </div>
              <div>
                <dt>In grace or expired</dt>
                <dd>{subCount('grace') + subCount('expired')}</dd>
              </div>
            </dl>
            <p className="small muted">
              By plan:{' '}
              {g.subscriptions.byPlan
                .map((p) => `${statusText(p.plan)} ${p.count.toLocaleString('en-IN')}`)
                .join(' · ') || 'none yet'}
            </p>
          </section>
          <section className="card dash-card">
            <h2>Restaurants by status</h2>
            <ul className="status-list">
              {g.restaurants.byStatus.map((s) => (
                <li key={s.status}>
                  <Link to={`/admin/tenants?status=${s.status}`}>
                    <StatusBadge status={s.status} />
                  </Link>
                  <strong>{s.count.toLocaleString('en-IN')}</strong>
                </li>
              ))}
            </ul>
            <Link to="/admin/tenants">Open the restaurant list →</Link>
          </section>
        </div>

        <Section title="Highest sales, last 30 days">
          {g.topRestaurants.length === 0 ? (
            <p className="empty">No bills issued in the last 30 days.</p>
          ) : (
            <table className="table">
              <thead>
                <tr>
                  <th>Restaurant</th>
                  <th className="num">Orders</th>
                  <th className="num">Sales</th>
                </tr>
              </thead>
              <tbody>
                {g.topRestaurants.map((t) => (
                  <tr key={t.tenantId}>
                    <td>
                      <Link to={`/admin/tenants/${t.tenantId}`}>{t.name}</Link>
                    </td>
                    <td className="num">{t.orders.toLocaleString('en-IN')}</td>
                    <td className="num">{formatInr(t.salesMinor)}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          )}
        </Section>
        <Section title="Month by month">
          <MonthTable months={g.months} restaurants />
        </Section>
        <p className="small muted">
          Sales are bills issued, less credit notes. Days and months are India time. Figures include
          restaurants on trial.
        </p>
      </>
    );
  }

  return (
    <>
      <PageHeader title="Growth" />
      {body}
    </>
  );
}
