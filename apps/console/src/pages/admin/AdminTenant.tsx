import {
  BILLING_PERIODS,
  PLAN_CODES,
  setSubscriptionSchema,
  suspendTenantSchema,
  type BillingPeriod,
  type PlanCode,
  type PlatformTenantDetailDto,
} from '@dinegrid/shared';
import { useState, type FormEvent } from 'react';
import { Link, useParams } from 'react-router';
import { AuditTable } from '../../components/AuditTable';
import {
  Alert,
  Loading,
  PageHeader,
  SelectField,
  StatusBadge,
  TextField,
} from '../../components/ui';
import { api, errorMessage } from '../../lib/api';
import {
  dateInputToEndOfDayIst,
  formatDate,
  formatDateTime,
  msToDateInput,
} from '../../lib/format';
import { useSubmit } from '../../lib/forms';
import { useLoad } from '../../lib/hooks';
import { SUBSCRIPTION_STATUS_TEXT, type SubscriptionView } from '../../lib/subscription';

export function AdminTenantPage() {
  const { tenantId = '' } = useParams();
  const load = useLoad(
    async (signal) => {
      const [t, s] = await Promise.all([
        api.get<{ tenant: PlatformTenantDetailDto }>(`/platform/tenants/${tenantId}`, signal),
        api.get<SubscriptionView>(`/platform/tenants/${tenantId}/subscription`, signal),
      ]);
      return { tenant: t.tenant, sub: s };
    },
    [tenantId],
  );
  const [message, setMessage] = useState<{ kind: 'error' | 'success'; text: string } | null>(null);
  const [busy, setBusy] = useState(false);
  const [reason, setReason] = useState('');
  const [reasonError, setReasonError] = useState<string | undefined>();

  if (load.loading && !load.data) return <Loading />;
  if (load.error || !load.data) return <Alert>{load.error ?? 'Not found.'}</Alert>;
  const { tenant, sub } = load.data;

  async function transition(action: 'approve' | 'suspend' | 'reactivate') {
    let body: unknown = {};
    if (action === 'suspend') {
      const parsed = suspendTenantSchema.safeParse({ reason });
      if (!parsed.success) {
        setReasonError(parsed.error.issues[0]?.message);
        return;
      }
      body = parsed.data;
    }
    setReasonError(undefined);
    setBusy(true);
    setMessage(null);
    try {
      await api.post(`/platform/tenants/${tenant.id}/${action}`, body);
      setReason('');
      setMessage({ kind: 'success', text: `${tenant.name}: ${action} done.` });
      load.reload();
    } catch (e) {
      setMessage({ kind: 'error', text: errorMessage(e) });
    } finally {
      setBusy(false);
    }
  }

  return (
    <>
      <p>
        <Link to="/admin/tenants">← Restaurants</Link>
      </p>
      <PageHeader title={tenant.name}>
        <StatusBadge status={tenant.status} />
      </PageHeader>
      {message ? <Alert kind={message.kind}>{message.text}</Alert> : null}
      <div className="cards">
        <section className="card">
          <h2>Details</h2>
          <dl className="facts">
            <dt>Address</dt>
            <dd>{tenant.slug}</dd>
            <dt>Owner</dt>
            <dd>
              {tenant.ownerName ?? '—'} {tenant.ownerEmail ? `(${tenant.ownerEmail})` : ''}
            </dd>
            <dt>Members</dt>
            <dd>{tenant.memberCount}</dd>
            <dt>Outlets</dt>
            <dd>{tenant.branchCount}</dd>
            <dt>Registered</dt>
            <dd>{formatDateTime(tenant.createdAt)}</dd>
          </dl>
        </section>
        <section className="card">
          <h2>Status</h2>
          {tenant.status === 'pending' ? (
            <button
              type="button"
              className="primary"
              disabled={busy}
              onClick={() => transition('approve')}
            >
              Approve
            </button>
          ) : null}
          {tenant.status === 'suspended' ? (
            <button
              type="button"
              className="primary"
              disabled={busy}
              onClick={() => transition('reactivate')}
            >
              Reactivate
            </button>
          ) : null}
          {tenant.status === 'active' || tenant.status === 'pending' ? (
            <div className="suspend">
              <TextField
                label="Reason for suspension"
                value={reason}
                error={reasonError}
                onChange={(e) => setReason(e.target.value)}
              />
              <button
                type="button"
                className="danger"
                disabled={busy}
                onClick={() => transition('suspend')}
              >
                Suspend
              </button>
            </div>
          ) : null}
          {tenant.status === 'closed' ? <p className="muted">This restaurant is closed.</p> : null}
        </section>
        <section className="card">
          <h2>Subscription</h2>
          <p>
            {sub.subscription?.plan.name ?? 'None'} · {SUBSCRIPTION_STATUS_TEXT[sub.status]}
          </p>
          <p className="small">
            Trial ends {formatDate(sub.subscription?.trialEndsAt)} · Paid until{' '}
            {formatDate(sub.subscription?.currentPeriodEnd)}
          </p>
          <p className="small">
            Outlets {sub.usage.branches} · Staff seats {sub.usage.staff}
          </p>
        </section>
      </div>
      <SubscriptionForm tenantId={tenant.id} view={sub} onSaved={load.reload} />
      <h2>Activity</h2>
      <AuditTable path={`/platform/audit-logs`} key={tenant.id} tenantId={tenant.id} />
    </>
  );
}

function SubscriptionForm({
  tenantId,
  view,
  onSaved,
}: {
  tenantId: string;
  view: SubscriptionView;
  onSaved: () => void;
}) {
  const current = view.subscription;
  const [values, setValues] = useState({
    status: (current?.storedStatus ?? 'active') as 'trialing' | 'active',
    planCode: (current?.plan.code ?? 'starter') as PlanCode,
    billingPeriod: (current?.billingPeriod ?? 'monthly') as BillingPeriod,
    endDate: msToDateInput(current?.currentPeriodEnd ?? current?.trialEndsAt),
    note: '',
  });
  const [done, setDone] = useState(false);
  const { busy, errors, message, submit } = useSubmit();

  async function onSubmit(event: FormEvent) {
    event.preventDefault();
    setDone(false);
    const end = dateInputToEndOfDayIst(values.endDate) ?? 0;
    const note = values.note.trim() ? { note: values.note.trim() } : {};
    const body =
      values.status === 'trialing'
        ? { status: 'trialing', planCode: values.planCode, trialEndsAt: end, ...note }
        : {
            status: 'active',
            planCode: values.planCode,
            billingPeriod: values.billingPeriod,
            currentPeriodEnd: end,
            ...note,
          };
    await submit(setSubscriptionSchema, body, async (input) => {
      await api.put(`/platform/tenants/${tenantId}/subscription`, input);
      setDone(true);
      onSaved();
    });
  }

  const endError = errors.trialEndsAt ?? errors.currentPeriodEnd;
  return (
    <form className="panel" onSubmit={onSubmit} noValidate>
      <h2>Set subscription</h2>
      <p className="small muted">
        For offline payments. Online payment will set this only from a verified payment webhook.
      </p>
      {done ? <Alert kind="success">Subscription saved.</Alert> : null}
      <Alert>{message}</Alert>
      <div className="form-grid">
        <SelectField
          label="Status"
          value={values.status}
          options={[
            ['active', 'Active (paid)'],
            ['trialing', 'Trial'],
          ]}
          onChange={(e) =>
            setValues({ ...values, status: e.target.value as 'trialing' | 'active' })
          }
        />
        <SelectField
          label="Plan"
          value={values.planCode}
          error={errors.planCode}
          options={PLAN_CODES.map((c) => [c, c[0]?.toUpperCase() + c.slice(1)] as const)}
          onChange={(e) => setValues({ ...values, planCode: e.target.value as PlanCode })}
        />
        {values.status === 'active' ? (
          <SelectField
            label="Billing period"
            value={values.billingPeriod}
            error={errors.billingPeriod}
            options={BILLING_PERIODS.map((p) => [p, p] as const)}
            onChange={(e) =>
              setValues({ ...values, billingPeriod: e.target.value as BillingPeriod })
            }
          />
        ) : null}
        <TextField
          label={values.status === 'active' ? 'Paid until' : 'Trial ends'}
          type="date"
          value={values.endDate}
          error={endError ? 'Choose a date' : undefined}
          onChange={(e) => setValues({ ...values, endDate: e.target.value })}
        />
        <TextField
          label="Note (optional)"
          maxLength={500}
          value={values.note}
          error={errors.note}
          onChange={(e) => setValues({ ...values, note: e.target.value })}
        />
      </div>
      <button type="submit" className="primary" disabled={busy}>
        {busy ? 'Saving…' : 'Save subscription'}
      </button>
    </form>
  );
}
