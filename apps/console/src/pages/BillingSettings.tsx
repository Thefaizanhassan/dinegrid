import {
  bpsToPercent,
  GST_RATE_MAX_BPS,
  SERVICE_CHARGE_MAX_BPS,
  updateBillingSettingsSchema,
  type BillingSettingsDto,
} from '@dinegrid/shared';
import { useEffect, useState, type FormEvent } from 'react';
import { Alert, PageHeader, TextField, LoadState } from '../components/ui';
import { api } from '../lib/api';
import { formatDateTime } from '../lib/format';
import { useSubmit } from '../lib/forms';
import { useLoad } from '../lib/hooks';
import { percentToBps } from '../lib/menu';
import { useSession } from '../lib/session';
import { useUnsavedWork } from '../lib/unsaved';
import { useNotice } from '../components/Toast';

type Form = {
  gstEnabled: boolean;
  gst: string;
  serviceChargeEnabled: boolean;
  serviceCharge: string;
  upiId: string;
  upiPayeeName: string;
};

function toForm(s: BillingSettingsDto): Form {
  return {
    gstEnabled: s.gstEnabled,
    gst: s.gstRateBps > 0 ? bpsToPercent(s.gstRateBps) : '5',
    serviceChargeEnabled: s.serviceChargeEnabled,
    serviceCharge: s.serviceChargeBps > 0 ? bpsToPercent(s.serviceChargeBps) : '',
    upiId: s.upiId ?? '',
    upiPayeeName: s.upiPayeeName ?? '',
  };
}

/**
 * GST, service charge and the UPI ID for the whole restaurant (Task 4.2, D-186, D-187, D-248). Everyone sees
 * what applies; the owner and restaurant managers who cover every outlet change it.
 */
export function BillingSettingsPage() {
  const { can, active } = useSession();
  const editable = can('billing.settings.manage') && !!active?.allBranches;
  const data = useLoad(
    async (signal) =>
      (await api.get<{ settings: BillingSettingsDto }>('/tenant/billing-settings', signal))
        .settings,
  );
  const [form, setForm] = useState<Form | null>(null);
  const [start, setStart] = useState<Form | null>(null);
  const setNotice = useNotice();
  useUnsavedWork(editable && form !== start);
  const { busy, errors, message, submit } = useSubmit();

  useEffect(() => {
    if (!data.data) return;
    const now = toForm(data.data);
    setForm(now);
    setStart(now);
  }, [data.data]);

  async function save(e: FormEvent) {
    e.preventDefault();
    if (!form || !data.data) return;
    setNotice(null);
    const values = {
      version: data.data.version,
      gstEnabled: form.gstEnabled,
      gstRateBps: form.gstEnabled ? (percentToBps(form.gst) ?? Number.NaN) : 0,
      serviceChargeEnabled: form.serviceChargeEnabled,
      serviceChargeBps: form.serviceChargeEnabled
        ? (percentToBps(form.serviceCharge) ?? Number.NaN)
        : 0,
      upiId: form.upiId,
      upiPayeeName: form.upiPayeeName,
    };
    const result = await submit(updateBillingSettingsSchema, values, (body) =>
      api.put<{ settings: BillingSettingsDto }>('/tenant/billing-settings', body),
    );
    if (result) {
      data.setData(result.settings);
      setNotice({ kind: 'success', text: 'Billing settings saved.' });
    }
  }

  const settings = data.data;
  return (
    <>
      <PageHeader title="Billing settings" />
      <LoadState of={data} />
      {settings && form ? (
        <form className="panel billing-settings" onSubmit={(e) => void save(e)} noValidate>
          {!editable ? (
            <Alert kind="info">
              These apply to every outlet. The owner or a restaurant manager can change them.
            </Alert>
          ) : null}
          <fieldset disabled={!editable || busy}>
            <legend>GST</legend>
            <label className="check">
              <input
                type="checkbox"
                checked={form.gstEnabled}
                onChange={(e) => setForm({ ...form, gstEnabled: e.target.checked })}
              />
              Charge GST on bills
            </label>
            {form.gstEnabled ? (
              <TextField
                label="GST rate (%)"
                inputMode="decimal"
                value={form.gst}
                error={errors.gstRateBps}
                hint={`Restaurant service is usually 5 %. Up to ${bpsToPercent(GST_RATE_MAX_BPS)} %, in steps of 0.25 %. Charged as CGST and SGST, half each.`}
                onChange={(e) => setForm({ ...form, gst: e.target.value })}
              />
            ) : (
              <p className="small muted">
                Bills carry no GST. Turn this off only if the restaurant is not registered for GST.
              </p>
            )}
          </fieldset>
          <fieldset disabled={!editable || busy}>
            <legend>Service charge</legend>
            <label className="check">
              <input
                type="checkbox"
                checked={form.serviceChargeEnabled}
                onChange={(e) => setForm({ ...form, serviceChargeEnabled: e.target.checked })}
              />
              Add a service charge to bills
            </label>
            {form.serviceChargeEnabled ? (
              <TextField
                label="Service charge (%)"
                inputMode="decimal"
                value={form.serviceCharge}
                error={errors.serviceChargeBps}
                hint={`Up to ${bpsToPercent(SERVICE_CHARGE_MAX_BPS)} %. Guests are told it is voluntary, and staff can take it off any bill they ask about. GST is charged on it.`}
                onChange={(e) => setForm({ ...form, serviceCharge: e.target.value })}
              />
            ) : null}
          </fieldset>
          <fieldset disabled={!editable || busy}>
            <legend>UPI payments on bills</legend>
            <TextField
              label="UPI ID"
              autoComplete="off"
              autoCapitalize="none"
              spellCheck={false}
              value={form.upiId}
              error={errors.upiId}
              hint="Like name@bank. Every unpaid bill then carries a QR code for its exact amount. Leave empty for no code. The money goes straight to this account, so check it with a small payment first."
              onChange={(e) => setForm({ ...form, upiId: e.target.value })}
            />
            <TextField
              label="UPI payee name"
              autoComplete="off"
              value={form.upiPayeeName}
              placeholder={active?.tenantName}
              error={errors.upiPayeeName}
              hint={`Leave empty to use the restaurant’s name, ${active?.tenantName ?? ''}.`}
              onChange={(e) => setForm({ ...form, upiPayeeName: e.target.value })}
            />
            <p className="small muted">
              DineGrid cannot see UPI payments: staff check that the money arrived and record it on
              the bill. Switch the code on or off per outlet in Outlet settings.
            </p>
          </fieldset>
          <p className="small muted">
            New orders are priced at these rates. Orders already placed keep the GST rate they were
            placed at. Bills are rounded to the nearest rupee.
          </p>
          {settings.updatedAt ? (
            <p className="small muted">
              Last changed {formatDateTime(settings.updatedAt)}
              {settings.updatedBy ? ` by ${settings.updatedBy.displayName}` : ''}.
            </p>
          ) : null}
          {message ? <Alert>{message}</Alert> : null}
          {editable ? (
            <div className="actions">
              <button type="submit" className="primary" disabled={busy}>
                {busy ? 'Saving…' : 'Save'}
              </button>
            </div>
          ) : null}
        </form>
      ) : null}
    </>
  );
}
