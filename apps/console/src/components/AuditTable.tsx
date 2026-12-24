import { AUDIT_ACTIONS, type AuditAction, type AuditLogDto } from '@dinegrid/shared';
import { useEffect, useMemo, useState } from 'react';
import { Link } from 'react-router';
import {
  ACTIVITY_GROUPS,
  dayLabel,
  describeActivity,
  groupOf,
  orderPathOf,
  timeText,
  type ActivityGroup,
  type ActivityNames,
} from '../lib/activity';
import { request, errorMessage } from '../lib/api';
import { formatDateTime } from '../lib/format';
import { AuditOrder } from './AuditOrder';
import { Icon, type IconName } from './Icon';
import { Alert, Loading, SelectField, TextField } from './ui';

const GROUP_ICON: Record<ActivityGroup, IconName> = {
  orders: 'clipboard',
  money: 'receipt',
  menu: 'book',
  tables: 'table',
  team: 'users',
  kitchen: 'flame',
  restaurant: 'store',
  customers: 'users',
  sign_in: 'shield',
};

const GROUP_TEXT = Object.fromEntries(ACTIVITY_GROUPS) as Record<ActivityGroup, string>;

/** "menu.item_availability_set" → "Item availability set". */
function actionText(action: AuditAction) {
  const [, verb = action] = action.split('.');
  const words = verb.replace(/_/g, ' ');
  return words.charAt(0).toUpperCase() + words.slice(1);
}

const ACTION_OPTIONS: [string, string][] = [
  ['', 'Everything'],
  ...ACTIVITY_GROUPS.flatMap(([group, text]) =>
    AUDIT_ACTIONS.filter((a) => groupOf(a) === group).map(
      (a) => [a, `${text} · ${actionText(a)}`] as [string, string],
    ),
  ),
];

/** Newest-first activity in plain words, grouped by day, 50 at a time. */
export function AuditTable({
  path,
  showTenant = false,
  tenantId,
}: {
  path: string;
  showTenant?: boolean;
  /** Platform log only: one restaurant's entries. */
  tenantId?: string;
}) {
  const platform = path.startsWith('/platform');
  const [action, setAction] = useState('');
  const [search, setSearch] = useState('');
  const [entries, setEntries] = useState<AuditLogDto[]>([]);
  const [names, setNames] = useState<ActivityNames>({});
  const [cursor, setCursor] = useState<string | null>(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);

  async function fetchPage(after: string | null, replace: boolean) {
    setLoading(true);
    setError(null);
    const params = new URLSearchParams({ limit: '50' });
    if (action) params.set('action', action);
    if (tenantId) params.set('tenantId', tenantId);
    if (after) params.set('cursor', after);
    try {
      const { data, meta } = await request<{ entries: AuditLogDto[]; names?: ActivityNames }>(
        'GET',
        `${path}?${params}`,
      );
      setEntries((prev) => (replace ? data.entries : [...prev, ...data.entries]));
      setNames((prev) => (replace ? (data.names ?? {}) : { ...prev, ...data.names }));
      setCursor(meta.nextCursor ?? null);
    } catch (e) {
      setError(errorMessage(e));
    } finally {
      setLoading(false);
    }
  }

  useEffect(() => {
    void fetchPage(null, true);
  }, [action, path, tenantId]);

  const days = useMemo(() => {
    const now = Date.now();
    const words = search.trim().toLowerCase();
    const out: {
      label: string;
      items: { entry: AuditLogDto; who: string; a: ReturnType<typeof describeActivity> }[];
    }[] = [];
    for (const entry of entries) {
      const a = describeActivity(entry, names);
      const who = entry.actorName ?? entry.actorEmail ?? 'System';
      if (words) {
        const haystack = [
          a.title,
          who,
          ...a.details.map((d) => d.value),
          ...a.changes.map((c) => `${c.label} ${c.from} ${c.to}`),
        ]
          .join(' ')
          .toLowerCase();
        if (!haystack.includes(words)) continue;
      }
      const label = dayLabel(entry.createdAt, now);
      const last = out.at(-1);
      if (last && last.label === label) last.items.push({ entry, who, a });
      else out.push({ label, items: [{ entry, who, a }] });
    }
    return out;
  }, [entries, names, search]);

  return (
    <>
      <div className="toolbar activity-filters">
        <SelectField
          label="Show"
          value={action}
          options={ACTION_OPTIONS}
          onChange={(e) => setAction(e.target.value)}
        />
        <TextField
          label="Search what is loaded"
          type="search"
          placeholder="A table, dish, bill or person"
          value={search}
          onChange={(e) => setSearch(e.target.value)}
        />
      </div>
      <Alert>{error}</Alert>
      {days.length === 0 && !loading ? (
        <p className="empty">
          {search ? 'Nothing loaded matches that search.' : 'No activity yet.'}
        </p>
      ) : null}
      {days.map((day) => (
        <section className="activity-day" key={day.label}>
          <h2 className="activity-day__label">{day.label}</h2>
          <ol className="activity">
            {day.items.map(({ entry, who, a }) => (
              <li
                key={entry.id}
                className={`activity__item${a.warning ? ' activity__item--warn' : ''}`}
              >
                <span className={`activity__icon activity__icon--${a.group}`} aria-hidden="true">
                  <Icon name={GROUP_ICON[a.group]} />
                </span>
                <div className="activity__body">
                  <p className="activity__title">{a.title}</p>
                  <p className="activity__meta">
                    <span>{who}</span>
                    <span title={formatDateTime(entry.createdAt)}>{timeText(entry.createdAt)}</span>
                    <span>{GROUP_TEXT[a.group]}</span>
                    {showTenant && entry.tenantId ? (
                      <Link to={`/admin/tenants/${entry.tenantId}`}>
                        {names[entry.tenantId] ?? 'Open restaurant'}
                      </Link>
                    ) : null}
                  </p>
                  {a.changes.length > 0 ? (
                    <ul className="activity__changes" aria-label="What changed">
                      {a.changes.map((c) => (
                        <li key={c.label}>
                          <span className="activity__field">{c.label}</span>
                          <span className="activity__from">{c.from}</span>
                          <span aria-label="changed to">→</span>
                          <span className="activity__to">{c.to}</span>
                        </li>
                      ))}
                    </ul>
                  ) : null}
                  {a.details.length > 0 ? (
                    <dl className="activity__details">
                      {a.details.map((d) => (
                        <div key={d.label}>
                          <dt>{d.label}</dt>
                          <dd>{d.value}</dd>
                        </div>
                      ))}
                    </dl>
                  ) : null}
                  {orderPathOf(entry, platform) ? (
                    <AuditOrder path={orderPathOf(entry, platform) ?? ''} />
                  ) : null}
                </div>
              </li>
            ))}
          </ol>
        </section>
      ))}
      {loading ? <Loading /> : null}
      {cursor && !loading ? (
        <button type="button" onClick={() => fetchPage(cursor, false)}>
          Load older activity
        </button>
      ) : null}
    </>
  );
}
