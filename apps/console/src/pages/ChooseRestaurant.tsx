import { ROLE_LABELS } from '@dinegrid/shared';
import { useState } from 'react';
import { Link, useNavigate } from 'react-router';
import { Alert, StatusBadge } from '../components/ui';
import { api, errorMessage } from '../lib/api';
import { CONSOLE_HOME } from '../lib/navigation';
import { useSession } from '../lib/session';
import { useTitle } from '../lib/title';

export function ChooseRestaurantPage() {
  useTitle('Choose a restaurant');
  const { me, refresh, isSuperAdmin } = useSession();
  const navigate = useNavigate();
  const [busy, setBusy] = useState<string | null>(null);
  const [message, setMessage] = useState<string | null>(null);
  if (!me) return null;

  async function choose(tenantId: string) {
    setBusy(tenantId);
    setMessage(null);
    try {
      await api.post('/auth/switch-tenant', { tenantId });
      await refresh();
      navigate(CONSOLE_HOME, { replace: true });
    } catch (error) {
      setMessage(errorMessage(error));
    } finally {
      setBusy(null);
    }
  }

  return (
    <div className="auth-page">
      <div className="auth-card auth-card--wide">
        <div className="brand">DineGrid</div>
        <h1>Choose a restaurant</h1>
        <Alert>{message}</Alert>
        <ul className="choice-list">
          {me.memberships.map((m) => (
            <li key={m.tenantId}>
              <button type="button" onClick={() => choose(m.tenantId)} disabled={busy !== null}>
                <strong>{m.tenantName}</strong>
                <span className="small">
                  {ROLE_LABELS[m.role]} {m.tenantId === me.activeTenantId ? '· current' : ''}
                </span>
                {m.tenantStatus !== 'active' ? <StatusBadge status={m.tenantStatus} /> : null}
              </button>
            </li>
          ))}
        </ul>
        {isSuperAdmin ? <Link to="/admin/tenants">Go to platform administration</Link> : null}
      </div>
    </div>
  );
}
