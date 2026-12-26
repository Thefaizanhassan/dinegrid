import { TENANT_STATUSES, type PlatformTenantDto } from '@dinegrid/shared';
import { useEffect, useState, type FormEvent } from 'react';
import { Link, useLocation } from 'react-router';
import {
  LoadState,
  PageHeader,
  SelectField,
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
  const [status, setStatus] = useState('');
  const [q, setQ] = useState('');
  const [query, setQuery] = useState('');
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
    setQuery(q.trim());
  }

  return (
    <>
      <PageHeader title="Restaurants" />
      <form className="toolbar" onSubmit={onSearch}>
        <TextField
          label="Search"
          placeholder="Name, address or owner email"
          maxLength={40}
          value={q}
          onChange={(e) => setQ(e.target.value)}
        />
        <SelectField
          label="Status"
          value={status}
          options={[['', 'All'], ...TENANT_STATUSES.map((s) => [s, statusText(s)] as const)]}
          onChange={(e) => setStatus(e.target.value)}
        />
        <button type="submit">Search</button>
      </form>
      <LoadState of={list} />
      {list.data && list.items.length === 0 ? <p className="empty">No restaurants match.</p> : null}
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
