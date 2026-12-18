import {
  INTEGRATION_PROVIDER_LABELS,
  INTEGRATION_PROVIDERS,
  INTEGRATION_STATUS_LABELS,
  type IntegrationDetailDto,
  type IntegrationDto,
  type IntegrationProvider,
  type IntegrationSecretDto,
  type OutletMenuDto,
  type ProviderDto,
} from '@dinegrid/shared';
import { useMemo, useState, type FormEvent } from 'react';
import { Link } from 'react-router';
import { useOutlet } from '../components/OutletPicker';
import { Alert, Loading, PageHeader, SelectField, TextArea, TextField } from '../components/ui';
import { api, errorMessage } from '../lib/api';
import { formatDateTime } from '../lib/format';
import { useLoad } from '../lib/hooks';

type View = { providers: ProviderDto[]; integrations: IntegrationDto[]; canStoreSecrets: boolean };
type Notice = { kind: 'success' | 'info' | 'error'; text: string } | null;

/**
 * Restaurant Settings → Integrations (D-216). Orders from Zomato and Swiggy reach DineGrid
 * only through an authorised integration partner; this page asks DineGrid support to turn
 * a connection on for an outlet, then gives the partner its address and signing secret.
 */
export function IntegrationsPage() {
  const { branch, picker } = useOutlet();
  const data = useLoad((signal) => api.get<View>('/tenant/integrations', signal), []);
  const view = data.data;
  const mine = (view?.integrations ?? []).filter((i) => i.branch.id === branch?.id);

  return (
    <>
      <PageHeader title="Integrations">{picker}</PageHeader>
      <section className="panel integrations__intro">
        <h2>Orders from Zomato and Swiggy</h2>
        <p>
          Zomato and Swiggy do not offer a public order API. Their orders reach a restaurant’s
          system through an <strong>authorised integration partner</strong> (a POS or aggregator
          partner they work with). Ask for a connection here; once DineGrid support approves it,
          give your partner the address and secret shown below, and their orders appear on your
          Orders and Counter screens to accept.
        </p>
        <p className="muted">
          Until a connection is live, type platform orders in with{' '}
          <Link to="/orders/platform/new">Record platform order</Link>. Nothing here logs in to your
          Zomato or Swiggy account.
        </p>
      </section>
      {data.loading ? <Loading /> : null}
      {data.error ? <Alert>{data.error}</Alert> : null}
      {view && !view.canStoreSecrets ? (
        <Alert kind="warning">
          This server cannot store connection secrets yet (its PAYMENT_CREDENTIALS_KEY secret is not
          set), so connections cannot be completed.
        </Alert>
      ) : null}
      {view && !branch ? <p>Choose an outlet.</p> : null}
      {view && branch ? (
        <div className="integrations">
          {INTEGRATION_PROVIDERS.map((code) => (
            <ProviderCard
              key={`${branch.id}:${code}`}
              branchId={branch.id}
              provider={view.providers.find((p) => p.code === code) ?? null}
              code={code}
              integration={mine.find((i) => i.provider === code) ?? null}
              onChange={() => data.reload()}
            />
          ))}
        </div>
      ) : null}
    </>
  );
}

function ProviderCard({
  branchId,
  code,
  provider,
  integration,
  onChange,
}: {
  branchId: string;
  code: IntegrationProvider;
  provider: ProviderDto | null;
  integration: IntegrationDto | null;
  onChange: () => void;
}) {
  const name = INTEGRATION_PROVIDER_LABELS[code];
  const offered = provider?.enabled === true;
  const canAsk =
    !integration || integration.status === 'rejected' || integration.status === 'revoked';
  return (
    <section className="panel integration" aria-labelledby={`int-${code}`}>
      <header className="integration__head">
        <h2 id={`int-${code}`}>{name}</h2>
        <span
          className={`badge badge--integration-${integration?.connected ? 'live' : (integration?.status ?? 'none')}`}
        >
          {integration?.connected
            ? 'Connected'
            : integration
              ? INTEGRATION_STATUS_LABELS[integration.status]
              : offered
                ? 'Not requested'
                : 'Not offered yet'}
        </span>
      </header>
      {integration ? <Status integration={integration} /> : null}
      {!offered && !integration ? (
        <p className="muted">DineGrid support has not turned {name} connections on yet.</p>
      ) : null}
      {canAsk && offered ? (
        <RequestForm
          branchId={branchId}
          provider={code}
          again={integration !== null}
          onDone={onChange}
        />
      ) : null}
      {integration?.status === 'requested' ? (
        <p className="muted">
          Waiting for DineGrid support to approve it. You will see the result here.
        </p>
      ) : null}
      {integration?.status === 'suspended' ? (
        <Alert kind="warning">
          Suspended by DineGrid support
          {integration.decisionNote ? `: ${integration.decisionNote}` : ''}. Orders sent meanwhile
          are refused; type them in instead.
        </Alert>
      ) : null}
      {integration && (integration.status === 'approved' || integration.status === 'suspended') ? (
        <Connection integration={integration} onChange={onChange} />
      ) : null}
    </section>
  );
}

function Status({ integration: i }: { integration: IntegrationDto }) {
  return (
    <dl className="integration__facts">
      <div>
        <dt>Partner</dt>
        <dd>{i.partnerName}</dd>
      </div>
      <div>
        <dt>Store id</dt>
        <dd>{i.externalStoreId}</dd>
      </div>
      <div>
        <dt>Last order</dt>
        <dd>{i.lastOrderAt ? formatDateTime(i.lastOrderAt) : 'None yet'}</dd>
      </div>
      <div>
        <dt>Last message</dt>
        <dd>{i.lastEventAt ? formatDateTime(i.lastEventAt) : 'None yet'}</dd>
      </div>
      <div>
        <dt>Orders received</dt>
        <dd>
          {i.usage.orders} ({i.usage.duplicates} repeats ignored, {i.usage.rejected} refused)
        </dd>
      </div>
      {i.decisionNote && i.status !== 'suspended' ? (
        <div>
          <dt>Note from DineGrid</dt>
          <dd>{i.decisionNote}</dd>
        </div>
      ) : null}
      {i.lastError ? (
        <div className="integration__error">
          <dt>Last problem</dt>
          <dd>
            {i.lastError} <span className="muted">({formatDateTime(i.lastErrorAt)})</span>
          </dd>
        </div>
      ) : null}
    </dl>
  );
}

function RequestForm({
  branchId,
  provider,
  again,
  onDone,
}: {
  branchId: string;
  provider: IntegrationProvider;
  again: boolean;
  onDone: () => void;
}) {
  const [storeId, setStoreId] = useState('');
  const [partner, setPartner] = useState('');
  const [note, setNote] = useState('');
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);

  async function send(e: FormEvent) {
    e.preventDefault();
    setBusy(true);
    setError(null);
    try {
      await api.post('/tenant/integrations', {
        branchId,
        provider,
        externalStoreId: storeId.trim(),
        partnerName: partner.trim(),
        note: note.trim() || null,
      });
      onDone();
    } catch (err) {
      setError(errorMessage(err));
    } finally {
      setBusy(false);
    }
  }

  return (
    <form className="form integration__request" onSubmit={send}>
      <TextField
        label="Store id"
        hint={`This outlet’s id on ${INTEGRATION_PROVIDER_LABELS[provider]} or at your partner`}
        value={storeId}
        onChange={(e) => setStoreId(e.target.value)}
        required
        maxLength={64}
      />
      <TextField
        label="Integration partner"
        hint="The authorised partner that will send the orders"
        value={partner}
        onChange={(e) => setPartner(e.target.value)}
        required
        maxLength={60}
      />
      <TextArea
        label="Note for DineGrid support (optional)"
        value={note}
        onChange={(e) => setNote(e.target.value)}
        maxLength={300}
      />
      {error ? <Alert>{error}</Alert> : null}
      <button className="button" disabled={busy}>
        {again ? 'Ask again' : 'Ask for this connection'}
      </button>
    </form>
  );
}

function Connection({
  integration,
  onChange,
}: {
  integration: IntegrationDto;
  onChange: () => void;
}) {
  const detail = useLoad(
    (signal) =>
      api
        .get<{ integration: IntegrationDetailDto }>(
          `/tenant/integrations/${integration.id}`,
          signal,
        )
        .then((r) => r.integration),
    [integration.id, integration.version],
  );
  const [secret, setSecret] = useState<string | null>(null);
  const [notice, setNotice] = useState<Notice>(null);
  const [busy, setBusy] = useState(false);
  const [confirmOff, setConfirmOff] = useState(false);
  const [callback, setCallback] = useState(integration.callbackUrl ?? '');

  async function act(path: string, done: string, body?: unknown, method: 'post' | 'put' = 'post') {
    setBusy(true);
    setNotice(null);
    try {
      const result =
        method === 'put'
          ? await api.put<unknown>(`/tenant/integrations/${integration.id}/${path}`, body)
          : await api.post<unknown>(`/tenant/integrations/${integration.id}/${path}`, body);
      const issued = (result as Partial<IntegrationSecretDto>).signingSecret;
      if (issued) setSecret(issued);
      setNotice({ kind: 'success', text: done });
      setConfirmOff(false);
      onChange();
    } catch (err) {
      setNotice({ kind: 'error', text: errorMessage(err) });
    } finally {
      setBusy(false);
    }
  }

  const live = integration.webhookUrl !== null;
  return (
    <div className="integration__connection">
      {notice ? <Alert kind={notice.kind}>{notice.text}</Alert> : null}
      {secret ? (
        <Alert kind="info">
          <strong>Signing secret (shown once):</strong>{' '}
          <code className="integration__secret">{secret}</code>
          <br />
          Give it to your integration partner now. DineGrid keeps it encrypted and will not show it
          again; make a new one if it is lost.
        </Alert>
      ) : null}
      {!live ? (
        <>
          <p>Approved. Connect it to get the address and signing secret for your partner.</p>
          <button className="button" disabled={busy} onClick={() => act('connect', 'Connected.')}>
            Connect
          </button>
        </>
      ) : (
        <>
          <h3>For your integration partner</h3>
          <dl className="integration__facts">
            <div>
              <dt>Order address</dt>
              <dd>
                <code className="integration__url">{integration.webhookUrl}</code>
              </dd>
            </div>
            <div>
              <dt>Signing secret</dt>
              <dd>{integration.secretHint}</dd>
            </div>
          </dl>
          <details className="integration__how">
            <summary>How the partner sends orders</summary>
            <p>
              <code>POST</code> the order as JSON with these headers:{' '}
              <code>X-DineGrid-Timestamp</code> (Unix seconds), <code>X-DineGrid-Delivery</code>{' '}
              (their id for the message, used once) and{' '}
              <code>
                X-DineGrid-Signature: v1=&lt;hex HMAC-SHA256 of "timestamp.body" with the secret&gt;
              </code>
              . The body is <code>{'{"event":"order.created","order":{…}}'}</code> or{' '}
              <code>{'{"event":"order.cancelled","externalOrderId":"…","reason":"…"}'}</code>. The
              full contract is in DineGrid’s integration guide.
            </p>
          </details>
          <div className="actions">
            <button
              className="button button--secondary"
              disabled={busy}
              onClick={() => act('rotate-secret', 'New secret made. The old one no longer works.')}
            >
              Make a new secret
            </button>
            {confirmOff ? (
              <>
                <button
                  className="button button--danger"
                  disabled={busy}
                  onClick={() =>
                    act('disconnect', 'Disconnected. Orders are refused until you connect again.')
                  }
                >
                  Yes, disconnect
                </button>
                <button className="button button--secondary" onClick={() => setConfirmOff(false)}>
                  Keep it
                </button>
              </>
            ) : (
              <button
                className="button button--secondary"
                disabled={busy}
                onClick={() => setConfirmOff(true)}
              >
                Disconnect
              </button>
            )}
          </div>
          <form
            className="form integration__callback"
            onSubmit={(e) => {
              e.preventDefault();
              void act(
                'callback',
                callback.trim()
                  ? 'Status reports will be sent there.'
                  : 'Status reports turned off.',
                { callbackUrl: callback.trim() || null },
                'put',
              );
            }}
          >
            <TextField
              label="Status report address (optional)"
              hint="https address at your partner; accepted, turned-down and cancelled orders are reported there, signed with the same secret"
              type="url"
              value={callback}
              onChange={(e) => setCallback(e.target.value)}
              maxLength={300}
            />
            <button className="button button--secondary" disabled={busy}>
              Save address
            </button>
          </form>
        </>
      )}
      {detail.data ? <Activity detail={detail.data} onChange={onChange} /> : null}
    </div>
  );
}

function Activity({ detail, onChange }: { detail: IntegrationDetailDto; onChange: () => void }) {
  return (
    <>
      <h3>Recent messages</h3>
      {detail.deliveries.length === 0 ? (
        <p className="muted">No orders received yet.</p>
      ) : (
        <ul className="integration__deliveries">
          {detail.deliveries.map((d) => (
            <li key={d.id} className={`delivery delivery--${d.outcome}`}>
              <span>{formatDateTime(d.receivedAt)}</span>
              <span>{d.externalOrderId ?? d.deliveryId}</span>
              <span>
                {d.outcome === 'accepted'
                  ? d.orderNumber
                    ? `Order #${d.orderNumber}`
                    : 'Accepted'
                  : d.outcome === 'duplicate'
                    ? 'Repeat, ignored'
                    : `Refused: ${d.error ?? ''}`}
              </span>
            </li>
          ))}
        </ul>
      )}
      <Mappings detail={detail} onChange={onChange} />
      <h3>History</h3>
      <ul className="integration__history">
        {detail.history.map((h, index) => (
          <li key={index}>
            {formatDateTime(h.at)}: {h.kind.replace('_', ' ')}
            {h.by ? ` by ${h.by}` : ''}
            {h.note ? ` (${h.note})` : ''}
          </li>
        ))}
      </ul>
    </>
  );
}

function Mappings({ detail, onChange }: { detail: IntegrationDetailDto; onChange: () => void }) {
  const menu = useLoad(
    async (signal) =>
      (await api.get<{ menu: OutletMenuDto }>(`/tenant/branches/${detail.branch.id}/menu`, signal))
        .menu,
    [detail.branch.id],
  );
  const dishes = useMemo(
    () =>
      (menu.data?.categories ?? []).flatMap((c) =>
        c.items.flatMap((item) =>
          item.variants.map(
            (v) =>
              [
                `${item.id}:${v.id}`,
                `${item.name}${item.variants.length > 1 ? ` (${v.name})` : ''}`,
              ] as const,
          ),
        ),
      ),
    [menu.data],
  );
  const [choice, setChoice] = useState<Record<string, string>>({});
  const [error, setError] = useState<string | null>(null);

  async function save(ref: string) {
    const [itemId, variantId] = (choice[ref] ?? '').split(':');
    if (!itemId || !variantId) return;
    setError(null);
    try {
      await api.put(`/tenant/integrations/${detail.id}/mappings`, {
        platformItemRef: ref,
        itemId,
        variantId,
      });
      onChange();
    } catch (err) {
      setError(errorMessage(err));
    }
  }

  async function remove(ref: string) {
    setError(null);
    try {
      await api.del(`/tenant/integrations/${detail.id}/mappings/${encodeURIComponent(ref)}`);
      onChange();
    } catch (err) {
      setError(errorMessage(err));
    }
  }

  if (detail.unmatched.length === 0 && detail.mappings.length === 0) return null;
  return (
    <>
      <h3>Platform dishes and your menu</h3>
      <p className="muted">
        Match a platform dish to yours so later orders show it as your dish. Orders already received
        keep what they had; nothing is repriced.
      </p>
      {error ? <Alert>{error}</Alert> : null}
      <ul className="integration__mappings">
        {detail.unmatched.map((u) => (
          <li key={u.platformItemRef}>
            <span>
              {u.name}{' '}
              <span className="muted">
                ({u.platformItemRef}, {u.times}×)
              </span>
            </span>
            <SelectField
              label="Your dish"
              value={choice[u.platformItemRef] ?? ''}
              onChange={(e) => setChoice({ ...choice, [u.platformItemRef]: e.target.value })}
              options={[['', 'Choose a dish'], ...dishes]}
            />
            <button
              className="button button--secondary"
              onClick={() => void save(u.platformItemRef)}
            >
              Match
            </button>
          </li>
        ))}
        {detail.mappings.map((m) => (
          <li key={m.platformItemRef}>
            <span>
              {m.platformItemRef} → {m.itemName} ({m.variantName})
            </span>
            <button
              className="button button--secondary"
              onClick={() => void remove(m.platformItemRef)}
            >
              Remove
            </button>
          </li>
        ))}
      </ul>
    </>
  );
}
