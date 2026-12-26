import { TENANT_STATUSES, type PlatformTenantDto } from '@dinegrid/shared';
import { useEffect, useState, type FormEvent } from 'react';
import { Link, useLocation, useSearchParams } from 'react-router';
import {
  LoadState,
  PageHeader,
  Segmented,
  statusText,
  StatusBadge,
  TextField,
} from '../../components/ui';
import { request } from '../../lib/api';
import { formatDate } from '../../lib/format';
import { useNotice } from '../../components/Toast';
import { usePages } from '../../lib/pages';

export function AdminTenantsPage() {
  // Left by the page of a restaurant that was just deleted (D-250).
  const state: unknown = useLocation().state;
  const notice =
    typeof state === 'object' && state && 'message' in state && typeof state.message === 'string'
      ? state.message
      : null;
  const setNotice = useNotice();
  useEffect(() => {
    if (notice) setNotice({ kind: 'success', text: notice });
  }, [notice, setNotice]);
  // Search and status live in the address: going back from a restaurant returns to them.
  const [params, setParams] = useSearchParams();
  const status = TENANT_STATUSES.find((x) => x === params.get('status')) ?? '';
  const query = params.get('q') ?? '';
  const [q, setQ] = useState(query);

  function show(change: { status?: string; q?: string }) {
    const next = { status, q: query, ...change };
    setParams(
      Object.entries(next).filter(([, value]) => value !== ''),
      { replace: true, state },
    );
  }
  const list = usePages(
    async (cursor, signal) => {
      const params = new URLSearchParams({ limit: '50' });
      if (status) params.set('status', status);
      if (query) params.set('q', query);
      if (cursor) params.set('cursor', cursor);
      const { data, meta } = await request<{ tenants: PlatformTenantDto[] }>(
        'GET',
        `/platform/tenants?${params}`,
        { signal },
      );
      return { items: data.tenants, next: meta.nextCursor ?? null };
    },
    [status, query],
  );

  function onSearch(event: FormEvent) {
    event.preventDefault();
    show({ q: q.trim() });
  }

  return (
    <>
      <PageHeader title="Restaurants" />
      <form className="search-row" role="search" onSubmit={onSearch}>
        <TextField
          label="Search"
          type="search"
          enterKeyHint="search"
          placeholder="Name, address or owner email"
          maxLength={40}
          value={q}
          onChange={(e) => {
            setQ(e.target.value);
            // The field's own × clears the list too.
            if (e.target.value === '' && query) show({ q: '' });
          }}
        />
        <button type="submit" className="primary">
          Search
        </button>
      </form>
      <Segmented
        label="Show restaurants"
        value={status}
        options={[['', 'All'], ...TENANT_STATUSES.map((s) => [s, statusText(s)] as const)]}
        onChange={(next) => show({ status: next })}
      />
      <LoadState of={list} />
      {list.data && list.items.length === 0 ? (
        <p className="empty">
          {query || status ? 'No restaurants match.' : 'No restaurant has registered yet.'}
        </p>
      ) : null}
      {list.items.length > 0 ? (
        <p className="small muted result-count" role="status">
          {list.next
            ? `The newest ${list.items.length} shown`
            : `${list.items.length} ${list.items.length === 1 ? 'restaurant' : 'restaurants'}`}
          {query ? ` for “${query}”` : ''}
        </p>
      ) : null}
      {list.items.length > 0 ? (
        <table className="table table--stack">
          <thead>
            <tr>
              <th>Restaurant</th>
              <th>Owner</th>
              <th>Status</th>
              <th>Registered</th>
            </tr>
          </thead>
          <tbody>
            {list.items.map((t) => (
              <tr key={t.id}>
                <td>
                  <Link to={`/admin/tenants/${t.id}`}>{t.name}</Link>
                  <div className="small muted">{t.slug}</div>
                </td>
                <td>
                  {t.ownerName ?? '—'}
                  <div className="small muted">{t.ownerEmail}</div>
                </td>
                <td>
                  <StatusBadge status={t.status} />
                </td>
                <td>{formatDate(t.createdAt)}</td>
              </tr>
            ))}
          </tbody>
        </table>
      ) : null}
      {list.next ? (
        <button type="button" disabled={list.loading} onClick={list.more}>
          {list.loading ? 'Loading…' : 'Load more'}
        </button>
      ) : null}
    </>
  );
}
