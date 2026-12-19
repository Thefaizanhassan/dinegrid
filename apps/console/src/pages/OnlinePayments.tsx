import {
  savePaymentGatewaySchema,
  type GatewayCheckDto,
  type PaymentGatewayViewDto,
} from '@dinegrid/shared';
import { useEffect, useState, type FormEvent } from 'react';
import { Link } from 'react-router';
import { Alert, Loading, PageHeader, TextField } from '../components/ui';
import { api, errorMessage } from '../lib/api';
import { formatDateTime } from '../lib/format';
import { useSubmit } from '../lib/forms';
import { gatewayInput, toGatewayForm, type GatewayForm } from '../lib/gateway';
import { useLoad } from '../lib/hooks';

/**
 * The restaurant's own Razorpay account (Task 4.5, D-016, D-195). Guests' money goes
 * straight to it; DineGrid never holds it. The owner pastes the keys from the Razorpay
 * Dashboard; the secrets are stored encrypted and never shown again.
 */
export function OnlinePaymentsPage() {
  const data = useLoad(async (signal) =>
    api.get<PaymentGatewayViewDto>('/tenant/payment-gateway', signal),
  );
  const [form, setForm] = useState<GatewayForm | null>(null);
  const [notice, setNotice] = useState<{ kind: 'success' | 'info' | 'error'; text: string } | null>(
    null,
  );
  const [checking, setChecking] = useState(false);
  const [confirmRemove, setConfirmRemove] = useState(false);
  const { busy, errors, message, setMessage, submit } = useSubmit();

  useEffect(() => {
    if (data.data) setForm(toGatewayForm(data.data.gateway));
  }, [data.data]);

  const view = data.data;
  const gateway = view?.gateway ?? null;
  /** Keys can be saved only with the server's key and a plan that includes online payments. */
  const editable = (view?.canStoreKeys ?? false) && (view?.inPlan ?? false);

  async function save(e: FormEvent) {
    e.preventDefault();
    if (!form || !view) return;
    setNotice(null);
    const result = await submit(
      savePaymentGatewaySchema,
      gatewayInput(form, gateway?.version ?? null),
      (body) => api.put<PaymentGatewayViewDto>('/tenant/payment-gateway', body),
    );
    if (result) {
      data.setData(result);
      setNotice({
        kind: 'success',
        text: result.gateway?.enabled
          ? 'Keys saved. Check them with Razorpay before guests pay.'
          : 'Keys saved. Guests are not offered online payment while it is off.',
      });
    }
  }

  async function check() {
    setNotice(null);
    setMessage(null);
    setChecking(true);
    try {
      const result = await api.post<GatewayCheckDto>('/tenant/payment-gateway/check');
      setNotice({
        kind: result.result === 'ok' ? 'success' : 'error',
        text: result.message,
      });
    } catch (error) {
      setNotice({ kind: 'error', text: errorMessage(error) });
    } finally {
      setChecking(false);
    }
  }

  async function remove() {
    if (!gateway) return;
    setNotice(null);
    const result = await submit(null, null, () =>
      api.del<PaymentGatewayViewDto>('/tenant/payment-gateway', { version: gateway.version }),
    );
    setConfirmRemove(false);
    if (result) {
      data.setData(result);
      setNotice({
        kind: 'info',
        text: 'Razorpay disconnected. Guests pay at the table or the counter.',
      });
    }
  }

  return (
    <>
      <PageHeader title="Online payments" />
      {data.loading ? <Loading /> : null}
      {data.error ? <Alert>{data.error}</Alert> : null}
      {view && form ? (
        <div className="online-payments">
          <section className="panel">
            <h2>Your Razorpay account</h2>
            <p>
              Guests can pay their bill from their phone. The money goes straight to your own
              Razorpay account and is settled to your bank by Razorpay. DineGrid never holds it.
            </p>
            {gateway ? (
              <dl className="online-payments__status">
                <div>
                  <dt>Status</dt>
                  <dd>
                    {!view.inPlan
                      ? 'Off: online payments are not in your plan'
                      : !gateway.keysReadable
                        ? 'Paste the secrets again'
                        : gateway.enabled
                          ? 'Guests can pay online'
                          : 'Off: guests are not offered online payment'}
                  </dd>
                </div>
                <div>
                  <dt>Mode</dt>
                  <dd>{gateway.mode === 'live' ? 'Live (real money)' : 'Test (no real money)'}</dd>
                </div>
                <div>
                  <dt>Key secret</dt>
                  <dd>
                    <code>{gateway.keySecretHint}</code>
                  </dd>
                </div>
                <div>
                  <dt>Webhook secret</dt>
                  <dd>{gateway.webhookSecretSet ? 'Saved' : 'Not set'}</dd>
                </div>
              </dl>
            ) : (
              <p className="muted">Not connected. Guests pay at the table or the counter.</p>
            )}
          </section>

          {!view.inPlan ? (
            <Alert kind="info">
              Online payments come with the Professional and Enterprise plans. Your guests can still
              pay at the table or the counter by cash, card or UPI.{' '}
              <Link to="/subscription">See plans on the Subscription page.</Link>
              {gateway ? ' You can remove the saved keys below.' : ''}
            </Alert>
          ) : null}
          {view.inPlan && !view.canStoreKeys ? (
            <Alert>
              This server cannot store payment keys yet: its PAYMENT_CREDENTIALS_KEY secret is not
              set. Whoever runs DineGrid sets it once (see the setup guide); then you can save your
              keys here.
            </Alert>
          ) : null}
          {gateway && !gateway.keysReadable ? (
            <Alert>
              The saved secrets can no longer be read (the server&apos;s encryption key changed).
              Paste the key secret and webhook secret again.
            </Alert>
          ) : null}

          <form className="panel online-payments__form" onSubmit={(e) => void save(e)} noValidate>
            <fieldset disabled={busy || !editable}>
              <legend>API keys</legend>
              <p className="small muted">
                In the Razorpay Dashboard, open Account &amp; Settings, then API Keys. Use test keys
                first; switch to live keys once a test payment works.
              </p>
              <TextField
                label="Key Id"
                autoComplete="off"
                spellCheck={false}
                placeholder="rzp_test_…"
                value={form.keyId}
                error={errors.keyId}
                onChange={(e) => setForm({ ...form, keyId: e.target.value })}
              />
              <TextField
                label="Key secret"
                type="password"
                autoComplete="new-password"
                spellCheck={false}
                value={form.keySecret}
                error={errors.keySecret}
                hint={
                  gateway?.keysReadable
                    ? `Saved (${gateway.keySecretHint}). Leave empty to keep it.`
                    : 'Shown only once in Razorpay. It is stored encrypted and never shown here.'
                }
                onChange={(e) => setForm({ ...form, keySecret: e.target.value })}
              />
            </fieldset>

            <fieldset disabled={busy || !editable}>
              <legend>Webhook</legend>
              <p className="small muted">
                Optional but recommended: Razorpay tells DineGrid about a payment even if the
                guest&apos;s phone loses its connection. In the Razorpay Dashboard, open Webhooks,
                add the address below, tick <strong>payment.captured</strong> and{' '}
                <strong>order.paid</strong>, and choose a secret.
              </p>
              {gateway ? (
                <div className="copy-row">
                  <input
                    readOnly
                    value={gateway.webhookUrl}
                    aria-label="Webhook address"
                    onFocus={(e) => e.target.select()}
                  />
                  <button
                    type="button"
                    onClick={() => void navigator.clipboard?.writeText(gateway.webhookUrl)}
                  >
                    Copy
                  </button>
                </div>
              ) : (
                <p className="small muted">The address appears once the keys are saved.</p>
              )}
              <TextField
                label="Webhook secret"
                type="password"
                autoComplete="new-password"
                spellCheck={false}
                value={form.webhookSecret}
                disabled={form.removeWebhookSecret}
                error={errors.webhookSecret}
                hint={
                  gateway?.webhookSecretSet
                    ? 'Saved. Leave empty to keep it.'
                    : 'The secret you chose for the webhook in Razorpay.'
                }
                onChange={(e) => setForm({ ...form, webhookSecret: e.target.value })}
              />
              {gateway?.webhookSecretSet ? (
                <label className="check">
                  <input
                    type="checkbox"
                    checked={form.removeWebhookSecret}
                    onChange={(e) => setForm({ ...form, removeWebhookSecret: e.target.checked })}
                  />
                  Remove the webhook secret
                </label>
              ) : null}
            </fieldset>

            <fieldset disabled={busy || !editable}>
              <legend>Guests</legend>
              <label className="check">
                <input
                  type="checkbox"
                  checked={form.enabled}
                  onChange={(e) => setForm({ ...form, enabled: e.target.checked })}
                />
                Offer online payment to guests
              </label>
            </fieldset>

            {gateway?.updatedAt ? (
              <p className="small muted">
                Last changed {formatDateTime(gateway.updatedAt)}
                {gateway.updatedBy ? ` by ${gateway.updatedBy.displayName}` : ''}.
              </p>
            ) : null}
            {message ? <Alert>{message}</Alert> : null}
            {notice ? <Alert kind={notice.kind}>{notice.text}</Alert> : null}
            <div className="actions">
              <button type="submit" className="primary" disabled={busy || !editable}>
                {busy ? 'Saving…' : 'Save keys'}
              </button>
              {gateway?.keysReadable && view.inPlan ? (
                <button type="button" disabled={checking || busy} onClick={() => void check()}>
                  {checking ? 'Checking…' : 'Check keys with Razorpay'}
                </button>
              ) : null}
              {gateway && !confirmRemove ? (
                <button
                  type="button"
                  className="quiet-danger"
                  disabled={busy}
                  onClick={() => setConfirmRemove(true)}
                >
                  Disconnect
                </button>
              ) : null}
            </div>
            {confirmRemove ? (
              <div
                className="online-payments__confirm"
                role="group"
                aria-label="Disconnect Razorpay"
              >
                <p>
                  Remove the keys? Guests will no longer be offered online payment. Payments already
                  recorded stay on their bills.
                </p>
                <div className="actions">
                  <button
                    type="button"
                    className="danger"
                    disabled={busy}
                    onClick={() => void remove()}
                  >
                    Remove the keys
                  </button>
                  <button type="button" disabled={busy} onClick={() => setConfirmRemove(false)}>
                    Keep them
                  </button>
                </div>
              </div>
            ) : null}
          </form>
        </div>
      ) : null}
    </>
  );
}
