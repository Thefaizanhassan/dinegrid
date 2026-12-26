import {
  INTEGRATION_PROVIDER_LABELS,
  INTEGRATION_STATUS_LABELS,
  INTEGRATION_STATUSES,
  INTEGRATION_TRANSITIONS,
  type AdminIntegrationDto,
  type IntegrationAdminAction,
  type IntegrationDetailDto,
  type ProviderDto,
} from '@dinegrid/shared';
import { useState } from 'react';
import { confirmAction } from '../../components/Dialog';
import { useNotice } from '../../components/Toast';
import {
  Alert,
  FilterSelect,
  LoadState,
  PageHeader,
  Section,
  statusText,
  TextField,
} from '../../components/ui';
import { api, errorMessage } from '../../lib/api';
import { formatDateTime } from '../../lib/format';
import { useLoad } from '../../lib/hooks';

const ACTION_LABELS: Record<IntegrationAdminAction, string> = {
  approve: 'Approve',
  reject: 'Turn down',
  suspend: 'Suspend',
  resume: 'Resume',
  revoke: 'Revoke',
};

/**
 * Super Admin → Integrations: order aggregators (D-216): providers on or off for every
 * restaurant, and each restaurant's connections to approve, turn down, suspend, resume or
 * revoke, with their errors and use. Enforced by the server; this page only asks.
 */
export function AdminIntegrationsPage() {
  const [status, setStatus] = useState<string>('requested');
  const providers = useLoad(
    (signal) => api.get<{ providers: ProviderDto[] }>('/platform/integration-providers', signal),
    [],
  );
  const list = useLoad(
    (signal) =>
      api.get<{ integrations: AdminIntegrationDto[] }>(
        `/platform/integrations${status ? `?status=${status}` : ''}`,
        signal,
      ),
    [status],
  );
  const [open, setOpen] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [switching, setSwitching] = useState<string | null>(null);
  const setNotice = useNotice();

  async function toggle(p: ProviderDto) {
    setError(null);
    if (
      p.enabled &&
      !(await confirmAction({
        title: `Turn off ${p.name} for every restaurant?`,
        body: 'No restaurant can ask for a connection, and orders sent to existing ones are refused until it is on again.',
        confirmLabel: `Turn off ${p.name}`,
        danger: true,
      }))
    )
      return;
    setSwitching(p.code);
    try {
      const result = await api.put<{ providers: ProviderDto[] }>(
        `/platform/integration-providers/${p.code}`,
        { enabled: !p.enabled, note: null },
      );
      providers.setData(result);
      setNotice({ kind: 'success', text: `${p.name} is ${p.enabled ? 'off' : 'on'}.` });
    } catch (err) {
      setError(errorMessage(err));
    } finally {
      setSwitching(null);
    }
  }

  return (
    <>
      <PageHeader title="Integrations" />
      {error ? <Alert>{error}</Alert> : null}
      <Section
        title="Order aggregators"
        description="Off: no restaurant can ask for a connection, and orders sent to existing ones are refused until it is on again. Orders arrive only from authorised integration partners."
      >
        <LoadState of={providers} />
        <ul className="row-list admin-providers">
          {(providers.data?.providers ?? []).map((p) => (
            <li key={p.code}>
              <div>
                <strong>{p.name}</strong>{' '}
                <span
                  className={`badge ${p.enabled ? 'badge--integration-live' : 'badge--integration-none'}`}
                >
                  {p.enabled ? 'On' : 'Off'}
                </span>
              </div>
              <button
                type="button"
                className="small"
                aria-label={`Turn ${p.enabled ? 'off' : 'on'} ${p.name}`}
                disabled={switching !== null}
                onClick={() => void toggle(p)}
              >
                {p.enabled ? 'Turn off' : 'Turn on'}
              </button>
            </li>
          ))}
        </ul>
      </Section>
      <Section
        title="Restaurant connections"
        description="Open one to approve it, turn it down, or see its messages."
        actions={
          <FilterSelect
            label="Show"
            value={status}
            onChange={(e) => setStatus(e.target.value)}
            options={[
              ['', 'All connections'],
              ...INTEGRATION_STATUSES.map((s) => [s, INTEGRATION_STATUS_LABELS[s]] as const),
            ]}
          />
        }
      >
        <LoadState of={list} />
        {list.data && list.data.integrations.length === 0 ? (
          <p className="empty">
            {status === 'requested' ? 'Nothing is waiting for you.' : 'No connections here.'}
          </p>
        ) : null}
        <ul className="admin-integrations">
          {(list.data?.integrations ?? []).map((i) => (
            <li key={i.id} className="admin-integration">
              <button
                type="button"
                className="admin-integration__row"
                aria-expanded={open === i.id}
                onClick={() => setOpen(open === i.id ? null : i.id)}
              >
                <span>
                  <strong>{i.tenant.name}</strong> · {i.branch.name}
                </span>
                <span>{INTEGRATION_PROVIDER_LABELS[i.provider]}</span>
                <span className={`badge badge--integration-${i.connected ? 'live' : i.status}`}>
                  {i.connected ? 'Connected' : INTEGRATION_STATUS_LABELS[i.status]}
                </span>
                <span className="muted">Asked {formatDateTime(i.requestedAt)}</span>
              </button>
              {open === i.id ? <AdminDetail id={i.id} onChange={() => list.reload()} /> : null}
            </li>
          ))}
        </ul>
      </Section>
    </>
  );
}

function AdminDetail({ id, onChange }: { id: string; onChange: () => void }) {
  const detail = useLoad(
    (signal) =>
      api
        .get<{ integration: IntegrationDetailDto & AdminIntegrationDto }>(
          `/platform/integrations/${id}`,
          signal,
        )
        .then((r) => r.integration),
    [id],
  );
  const [note, setNote] = useState('');
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const i = detail.data;
  if (!detail.data) return <LoadState of={detail} />;
  if (!i) return null;
  const actions = (Object.keys(INTEGRATION_TRANSITIONS) as IntegrationAdminAction[]).filter((a) =>
    INTEGRATION_TRANSITIONS[a].from.includes(i.status),
  );

  async function decide(action: IntegrationAdminAction) {
    if (
      action === 'revoke' &&
      !(await confirmAction({
        title: `Revoke the connection of ${detail.data?.tenant.name}?`,
        body: 'Its orders stop arriving. The restaurant has to ask again to connect.',
        confirmLabel: 'Revoke',
        danger: true,
      }))
    )
      return;
    setBusy(true);
    setError(null);
    try {
      const result = await api.post<{ integration: IntegrationDetailDto & AdminIntegrationDto }>(
        `/platform/integrations/${id}/decision`,
        { action, note: note.trim() || null },
      );
      detail.setData(result.integration);
      setNote('');
      onChange();
    } catch (err) {
      setError(errorMessage(err));
    } finally {
      setBusy(false);
    }
  }

  return (
    <div className="admin-integration__detail">
      <LoadState of={detail} />
      <dl className="integration__facts">
        <div>
          <dt>Restaurant</dt>
          <dd>
            {i.tenant.name} ({statusText(i.tenant.status).toLowerCase()})
          </dd>
        </div>
        <div>
          <dt>Partner / store id</dt>
          <dd>
            {i.partnerName} / {i.externalStoreId}
          </dd>
        </div>
        <div>
          <dt>Their note</dt>
          <dd>{i.requestNote ?? '—'}</dd>
        </div>
        <div>
          <dt>Use</dt>
          <dd>
            {i.usage.orders} orders · {i.usage.duplicates} repeats · {i.usage.rejected} refused ·{' '}
            {i.usage.callbacksFailed} reports failed
          </dd>
        </div>
        <div>
          <dt>Last order / message</dt>
          <dd>
            {i.lastOrderAt ? formatDateTime(i.lastOrderAt) : 'None'} /{' '}
            {i.lastEventAt ? formatDateTime(i.lastEventAt) : 'None'}
          </dd>
        </div>
        {i.lastError ? (
          <div className="integration__error">
            <dt>Last problem</dt>
            <dd>
              {i.lastError} ({formatDateTime(i.lastErrorAt)})
            </dd>
          </div>
        ) : null}
      </dl>
      {actions.length > 0 ? (
        <div className="admin-integration__decide">
          <TextField
            label="Note to the restaurant"
            hint="Needed to turn down, suspend or revoke"
            value={note}
            onChange={(e) => setNote(e.target.value)}
            maxLength={300}
          />
          <div className="actions">
            {actions.map((a) => (
              <button
                key={a}
                type="button"
                className={
                  a === 'approve' || a === 'resume'
                    ? 'primary'
                    : a === 'revoke'
                      ? 'quiet-danger'
                      : undefined
                }
                disabled={busy}
                onClick={() => void decide(a)}
              >
                {ACTION_LABELS[a]}
              </button>
            ))}
          </div>
        </div>
      ) : (
        <p className="muted">Nothing to decide. The restaurant can ask again.</p>
      )}
      {error ? <Alert>{error}</Alert> : null}
      <h3>Recent messages</h3>
      {i.deliveries.length === 0 ? <p className="muted">None.</p> : null}
      <ul className="integration__deliveries">
        {i.deliveries.map((d) => (
          <li key={d.id} className={`delivery delivery--${d.outcome}`}>
            <span>{formatDateTime(d.receivedAt)}</span>
            <span>{d.externalOrderId ?? d.deliveryId}</span>
            <span>
              {d.outcome === 'rejected' ? `Refused: ${d.error ?? ''}` : statusText(d.outcome)}
            </span>
          </li>
        ))}
      </ul>
      <h3>History</h3>
      <ul className="integration__history">
        {i.history.map((h, index) => (
          <li key={index}>
            {formatDateTime(h.at)}: {statusText(h.kind)}
            {h.by ? ` by ${h.by}` : ''}
            {h.note ? ` (${h.note})` : ''}
          </li>
        ))}
      </ul>
    </div>
  );
}
