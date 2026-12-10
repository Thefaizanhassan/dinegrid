import { AUDIT_ACTIONS, type AuditLogDto } from '@dinegrid/shared';
import { useEffect, useState } from 'react';
import { Link } from 'react-router';
import { request, errorMessage } from '../lib/api';
import { formatDateTime } from '../lib/format';
import { Alert, Loading, SelectField } from './ui';

function summary(data: Record<string, unknown>) {
  const text = Object.entries(data)
    .map(([k, v]) => `${k}: ${typeof v === 'object' ? JSON.stringify(v) : String(v)}`)
    .join(' · ');
  return text.length > 160 ? `${text.slice(0, 157)}…` : text;
}

/** Newest-first activity, 50 at a time, with "Load more" following the API cursor. */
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
  const [action, setAction] = useState('');
  const [entries, setEntries] = useState<AuditLogDto[]>([]);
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
      const { data, meta } = await request<{ entries: AuditLogDto[] }>('GET', `${path}?${params}`);
      setEntries((prev) => (replace ? data.entries : [...prev, ...data.entries]));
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

  return (
    <>
      <div className="toolbar">
        <SelectField
          label="Action"
          value={action}
          options={[['', 'All actions'], ...AUDIT_ACTIONS.map((a) => [a, a] as const)]}
          onChange={(e) => setAction(e.target.value)}
        />
      </div>
      <Alert>{error}</Alert>
      {entries.length === 0 && !loading ? <p className="empty">No activity yet.</p> : null}
      {entries.length > 0 ? (
        <table className="table table--log">
          <thead>
            <tr>
              <th>When</th>
              <th>Who</th>
              <th>Action</th>
              {showTenant ? <th>Restaurant</th> : null}
              <th>Details</th>
            </tr>
          </thead>
          <tbody>
            {entries.map((e) => (
              <tr key={e.id}>
                <td>{formatDateTime(e.createdAt)}</td>
                <td>{e.actorName ?? e.actorEmail ?? 'System'}</td>
                <td>
                  <code>{e.action}</code>
                </td>
                {showTenant ? (
                  <td>
                    {e.tenantId ? <Link to={`/admin/tenants/${e.tenantId}`}>Open</Link> : '—'}
                  </td>
                ) : null}
                <td className="small">{summary(e.data)}</td>
              </tr>
            ))}
          </tbody>
        </table>
      ) : null}
      {loading ? <Loading /> : null}
      {cursor && !loading ? (
        <button type="button" onClick={() => fetchPage(cursor, false)}>
          Load more
        </button>
      ) : null}
    </>
  );
}
