import { AUDIT_ACTIONS, type AuditAction, type AuditLogDto } from '@dinegrid/shared';
import { useMemo, useState } from 'react';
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
import { request } from '../lib/api';
import { formatDateTime } from '../lib/format';
import { AuditOrder } from './AuditOrder';
import { Icon, type IconName } from './Icon';
import { LoadState, SelectField, TextField } from './ui';
import { usePages } from '../lib/pages';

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
  const list = usePages(
    async (cursor, signal) => {
      const params = new URLSearchParams({ limit: '50' });
      if (action) params.set('action', action);
      if (tenantId) params.set('tenantId', tenantId);
      if (cursor) params.set('cursor', cursor);
      const { data, meta } = await request<{ entries: AuditLogDto[]; names?: ActivityNames }>(
        'GET',
        `${path}?${params}`,
        { signal },
      );
      const names = data.names ?? {};
      return {
        items: data.entries.map((entry) => ({ entry, names })),
        next: meta.nextCursor ?? null,
      };
    },
    [action, path, tenantId],
  );
  const { items } = list;

  const days = useMemo(() => {
    const now = Date.now();
    const words = search.trim().toLowerCase();
    const out: {
      label: string;
      items: {
        entry: AuditLogDto;
        names: ActivityNames;
        who: string;
        a: ReturnType<typeof describeActivity>;
      }[];
    }[] = [];
    for (const { entry, names } of items) {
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
      if (last && last.label === label) last.items.push({ entry, names, who, a });
      else out.push({ label, items: [{ entry, names, who, a }] });
    }
    return out;
  }, [items, search]);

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
      <LoadState of={list} />
      {list.data && days.length === 0 ? (
        <p className="empty">
          {search ? 'Nothing loaded matches that search.' : 'No activity yet.'}
        </p>
      ) : null}
      {days.map((day) => (
        <section className="activity-day" key={day.label}>
          <h2 className="activity-day__label">{day.label}</h2>
          <ol className="activity">
            {day.items.map(({ entry, names, who, a }) => (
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
      {list.next ? (
        <button type="button" disabled={list.loading} onClick={list.more}>
          {list.loading ? 'Loading…' : 'Load older activity'}
        </button>
      ) : null}
    </>
  );
}
