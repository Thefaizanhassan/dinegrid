import {
  changeText,
  PASSWORD_RESET_LINK_HOURS,
  ROLE_LABELS,
  type MembershipRole,
  type PasswordResetLinkDto,
  type PlatformTenantDetailDto,
  type TenantInsightsDto,
} from '@dinegrid/shared';
import { useState } from 'react';
import { DailyBars, MonthTable, Tile } from '../../components/Growth';
import { Alert, Loading, StatusBadge } from '../../components/ui';
import { api, errorMessage } from '../../lib/api';
import { formatDate, formatDateTime, formatInr } from '../../lib/format';
import { useLoad } from '../../lib/hooks';

/** One restaurant's trading, for support and sales conversations (owner request). */
export function TenantInsights({ tenantId }: { tenantId: string }) {
  const load = useLoad(
    () => api.get<{ insights: TenantInsightsDto }>(`/platform/tenants/${tenantId}/insights`),
    [tenantId],
  );
  const t = load.data?.insights;
  if (load.loading && !t) return <Loading />;
  if (load.error || !t) return <Alert>{load.error ?? 'Could not load the figures.'}</Alert>;
  const vs = (now: number, before: number) => {
    const text = changeText(now, before);
    return text ? `${text} vs the 30 days before` : 'Nothing to compare with yet';
  };
  return (
    <section className="growth-section" aria-labelledby="trading-title">
      <h2 id="trading-title">Trading, last 30 days</h2>
      <div className="stats">
        <Tile
          icon="receipt"
          label="Sales"
          value={formatInr(t.last30Days.salesMinor)}
          note={vs(t.last30Days.salesMinor, t.previous30Days.salesMinor)}
        />
        <Tile
          icon="clipboard"
          label="Orders"
          value={t.last30Days.orders.toLocaleString('en-IN')}
          note={vs(t.last30Days.orders, t.previous30Days.orders)}
        />
        <Tile
          icon="card"
          label="Average bill"
          value={
            t.last30Days.averageBillMinor === null ? '—' : formatInr(t.last30Days.averageBillMinor)
          }
          note={`Collected ${formatInr(t.last30Days.collectedMinor)}`}
        />
        <Tile
          icon="flame"
          label="Days with orders"
          value={`${t.last30Days.tradingDays} of 30`}
          note={
            t.lastSignInAt
              ? `Last sign-in ${formatDateTime(t.lastSignInAt)}`
              : 'Nobody has signed in'
          }
        />
      </div>
      <div className="growth-charts">
        <DailyBars caption="Orders a day" days={t.days} pick={(d) => d.orders} />
        <DailyBars caption="Sales a day" days={t.days} pick={(d) => d.salesMinor} money />
      </div>
      <div className="dash-cards">
        <section className="card dash-card">
          <h2>Setup and all time</h2>
          <dl className="figures">
            <div>
              <dt>Outlets</dt>
              <dd>{t.setup.outlets}</dd>
            </div>
            <div>
              <dt>Tables</dt>
              <dd>{t.setup.tables}</dd>
            </div>
            <div>
              <dt>Staff</dt>
              <dd>{t.setup.staff}</dd>
            </div>
            <div>
              <dt>Dishes</dt>
              <dd>{t.setup.dishes}</dd>
            </div>
            <div>
              <dt>Orders ever</dt>
              <dd>{t.allTime.orders.toLocaleString('en-IN')}</dd>
            </div>
            <div>
              <dt>Sales ever</dt>
              <dd>{formatInr(t.allTime.salesMinor)}</dd>
            </div>
          </dl>
          <p className="small muted">
            {t.allTime.firstOrderAt
              ? `First order ${formatDate(t.allTime.firstOrderAt)}, latest ${formatDateTime(t.allTime.lastOrderAt)}.`
              : 'No orders yet.'}
          </p>
        </section>
        <section className="card dash-card">
          <h2>Most ordered, last 30 days</h2>
          {t.topDishes.length === 0 ? (
            <p className="empty">No orders in the last 30 days.</p>
          ) : (
            <table className="table">
              <thead>
                <tr>
                  <th>Dish</th>
                  <th className="num">Quantity</th>
                  <th className="num">Ordered value</th>
                </tr>
              </thead>
              <tbody>
                {t.topDishes.map((d) => (
                  <tr key={d.name}>
                    <td>{d.name}</td>
                    <td className="num">{d.quantity}</td>
                    <td className="num">{formatInr(d.salesMinor)}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          )}
        </section>
      </div>
      <h3>Month by month</h3>
      <MonthTable months={t.months} />
    </section>
  );
}

/**
 * The team, with a password reset link for someone who forgot theirs. DineGrid sends no
 * email yet: the link is shown here once to copy, and works once within its time.
 */
export function TeamAccess({ tenant }: { tenant: PlatformTenantDetailDto }) {
  const [busyFor, setBusyFor] = useState<string | null>(null);
  const [link, setLink] = useState<PasswordResetLinkDto | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [copied, setCopied] = useState(false);

  async function makeLink(userId: string) {
    setBusyFor(userId);
    setError(null);
    setCopied(false);
    try {
      const { link: made } = await api.post<{ link: PasswordResetLinkDto }>(
        `/platform/tenants/${tenant.id}/password-reset-links`,
        { userId },
      );
      setLink(made);
    } catch (e) {
      setError(errorMessage(e));
    } finally {
      setBusyFor(null);
    }
  }

  async function copy() {
    if (!link) return;
    try {
      await navigator.clipboard.writeText(link.url);
      setCopied(true);
    } catch {
      setError('Copying is blocked in this browser: select the link and copy it by hand.');
    }
  }

  const mail = link
    ? `mailto:${link.user.email}?subject=${encodeURIComponent('Reset your DineGrid password')}&body=${encodeURIComponent(
        `Hello ${link.user.displayName},\n\nOpen this link to choose a new DineGrid password. It works once, until ${formatDateTime(link.expiresAt)}:\n\n${link.url}\n\nDineGrid support`,
      )}`
    : '';

  return (
    <section className="card growth-section" aria-labelledby="team-title">
      <h2 id="team-title">Team and sign-in help</h2>
      <p className="small muted">
        When someone forgets their password, make a reset link and send it to them. It works once,
        for {PASSWORD_RESET_LINK_HOURS} hours; a newer link stops the older one.
      </p>
      <Alert>{error}</Alert>
      <ul className="members">
        {tenant.members.map((m) => (
          <li key={m.userId}>
            <span>
              <strong>{m.displayName}</strong>{' '}
              <span className="small muted">
                {m.email} · {ROLE_LABELS[m.role as MembershipRole] ?? m.role}
              </span>{' '}
              {m.status !== 'active' ? <StatusBadge status={m.status} /> : null}
            </span>
            <button
              type="button"
              className="small"
              disabled={busyFor !== null}
              onClick={() => makeLink(m.userId)}
            >
              {busyFor === m.userId
                ? 'Making link…'
                : link?.user.id === m.userId
                  ? 'Make a new link'
                  : 'Password reset link'}
            </button>
          </li>
        ))}
      </ul>
      {link ? (
        <div className="reset-link" role="status">
          <strong>Reset link for {link.user.displayName}</strong>
          <code>{link.url}</code>
          <p className="small muted">
            Works once, until {formatDateTime(link.expiresAt)}. It is shown only now: copy it before
            leaving this page.
          </p>
          <div className="actions">
            <button type="button" className="primary small" onClick={copy}>
              {copied ? 'Copied' : 'Copy link'}
            </button>
            <a className="button small" href={mail}>
              Write an email
            </a>
          </div>
        </div>
      ) : null}
    </section>
  );
}
