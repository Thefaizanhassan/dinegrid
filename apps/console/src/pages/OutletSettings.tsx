import type { BillingSettingsDto, BranchSettingsDto } from '@dinegrid/shared';
import { useState } from 'react';
import { Link } from 'react-router';
import { OrderAreaPanel } from '../components/OrderAreaPanel';
import { useOutlet } from '../components/OutletPicker';
import { Alert, Loading, PageHeader } from '../components/ui';
import { api, errorMessage } from '../lib/api';
import { useLoad } from '../lib/hooks';
import { useSession } from '../lib/session';

/**
 * What is switched on in one outlet (D-248, D-249). The owner, restaurant managers and the
 * outlet's branch managers change it; the server checks the outlet again.
 */
export function OutletSettingsPage() {
  const { branch, picker } = useOutlet();
  const { can } = useSession();
  if (!can('branch.settings.manage')) {
    return (
      <>
        <PageHeader title="Outlet settings" />
        <Alert>Your role cannot change outlet settings.</Alert>
      </>
    );
  }
  return (
    <>
      <PageHeader title="Outlet settings" />
      {picker}
      {branch ? <Features key={branch.id} branchId={branch.id} /> : null}
    </>
  );
}

function Features({ branchId }: { branchId: string }) {
  const data = useLoad(
    async (signal) => {
      const [branch, billing] = await Promise.all([
        api.get<{ settings: BranchSettingsDto }>(`/tenant/branches/${branchId}/settings`, signal),
        api.get<{ settings: BillingSettingsDto }>('/tenant/billing-settings', signal),
      ]);
      return { settings: branch.settings, hasUpi: billing.settings.upiId !== null };
    },
    [branchId],
  );
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);

  async function save(change: Partial<Pick<BranchSettingsDto, 'upiQrOnBills'>>) {
    if (!data.data) return;
    setBusy(true);
    setError(null);
    try {
      const res = await api.put<{ settings: BranchSettingsDto }>(
        `/tenant/branches/${branchId}/settings`,
        change,
      );
      data.setData({ ...data.data, settings: res.settings });
    } catch (e) {
      setError(errorMessage(e));
    } finally {
      setBusy(false);
    }
  }

  if (data.loading && !data.data) return <Loading />;
  if (data.error) return <Alert>{data.error}</Alert>;
  if (!data.data) return null;
  const { settings, hasUpi } = data.data;
  return (
    <>
      <section className="panel billing-settings" aria-labelledby="bill-features-title">
        <h2 id="bill-features-title">Bills</h2>
        {error ? <Alert>{error}</Alert> : null}
        <label className="check">
          <input
            type="checkbox"
            checked={settings.upiQrOnBills}
            disabled={busy}
            onChange={(e) => void save({ upiQrOnBills: e.target.checked })}
          />
          UPI QR code on bills
        </label>
        <p className="small muted">
          {hasUpi
            ? settings.upiQrOnBills
              ? 'Each unpaid bill shows and prints a code for the exact amount due.'
              : 'Bills of this outlet carry no code.'
            : 'No code is printed yet: the restaurant has no UPI ID. '}
          {hasUpi ? null : <Link to="/billing-settings">Add it in Billing settings</Link>}
        </p>
      </section>
      <OrderAreaPanel
        settings={settings}
        onSaved={(next) => data.setData({ settings: next, hasUpi })}
      />
    </>
  );
}
