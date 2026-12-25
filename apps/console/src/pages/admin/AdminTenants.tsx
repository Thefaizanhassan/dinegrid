import { TENANT_STATUSES, type PlatformTenantDto } from '@dinegrid/shared';
import { useEffect, useState, type FormEvent } from 'react';
import { Link, useLocation } from 'react-router';
import {
  Alert,
  Loading,
  PageHeader,
  SelectField,
  StatusBadge,
  TextField,
} from '../../components/ui';
import { errorMessage, request } from '../../lib/api';
import { formatDate } from '../../lib/format';

export function AdminTenantsPage() {
  // Left by the page of a restaurant that was just deleted (D-250).
  const state: unknown = useLocation().state;
  const notice =
    typeof state === 'object' && state && 'message' in state && typeof state.message === 'string'
      ? state.message
      : null;
  const [status, setStatus] = useState('');
  const [q, setQ] = useState('');
  const [query, setQuery] = useState('');
  const [tenants, setTenants] = useState<PlatformTenantDto[]>([]);
  const [cursor, setCursor] = useState<string | null>(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);

  async function fetchPage(after: string | null) {
    setLoading(true);
    setError(null);
    const params = new URLSearchParams({ limit: '50' });
    if (status) params.set('status', status);
    if (query) params.set('q', query);
    if (after) params.set('cursor', after);
    try {
      const { data, meta } = await request<{ tenants: PlatformTenantDto[] }>(
        'GET',
        `/platform/tenants?${params}`,
      );
      setTenants((prev) => (after ? [...prev, ...data.tenants] : data.tenants));
      setCursor(meta.nextCursor ?? null);
    } catch (e) {
      setError(errorMessage(e));
    } finally {
      setLoading(false);
    }
  }

  useEffect(() => {
    void fetchPage(null);
  }, [status, query]);

  function onSearch(event: FormEvent) {
    event.preventDefault();
    setQuery(q.trim());
  }

  return (
    <>
      <PageHeader title="Restaurants" />
      {notice ? <Alert kind="success">{notice}</Alert> : null}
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
          options={[['', 'All'], ...TENANT_STATUSES.map((s) => [s, s] as const)]}
          onChange={(e) => setStatus(e.target.value)}
        />
        <button type="submit">Search</button>
      </form>
      <Alert>{error}</Alert>
      {tenants.length === 0 && !loading ? <p className="empty">No restaurants match.</p> : null}
      {tenants.length > 0 ? (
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
            {tenants.map((t) => (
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
      {loading ? <Loading /> : null}
      {cursor && !loading ? (
        <button type="button" onClick={() => fetchPage(cursor)}>
          Load more
        </button>
      ) : null}
    </>
  );
}
