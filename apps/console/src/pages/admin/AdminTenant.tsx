import {
  BILLING_PERIODS,
  PLAN_CODES,
  setSubscriptionSchema,
  clearTenantSchema,
  suspendTenantSchema,
  type BillingPeriod,
  type PlanCode,
  type PlatformTenantDetailDto,
} from '@dinegrid/shared';
import { useState, type FormEvent } from 'react';
import { Link, useNavigate, useParams } from 'react-router';
import { AuditTable } from '../../components/AuditTable';
import { OutletsPanel } from './OutletsPanel';
import { TeamAccess, TenantInsights } from './TenantPanels';
import { TenantPlanPanel } from './TenantPlanPanel';
import { Alert, SelectField, StatusBadge, TextField, LoadState } from '../../components/ui';
import { api, errorMessage } from '../../lib/api';
import {
  dateInputToEndOfDayIst,
  formatDate,
  formatDateTime,
  formatPhone,
  msToDateInput,
} from '../../lib/format';
import { useSubmit } from '../../lib/forms';
import { useLoad } from '../../lib/hooks';
import { SUBSCRIPTION_STATUS_TEXT, type SubscriptionView } from '../../lib/subscription';
import { useNotice } from '../../components/Toast';
import { useTitle } from '../../lib/title';

const DONE_TEXT = {
  approve: 'is approved',
  suspend: 'is suspended',
  reactivate: 'is active again',
};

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
    { of: tenantId },
  );
  const setMessage = useNotice();
  const [busy, setBusy] = useState(false);
  const [reason, setReason] = useState('');
  const [reasonError, setReasonError] = useState<string | undefined>();
  const [suspending, setSuspending] = useState(false);
  const [removing, setRemoving] = useState<RemovalKind | null>(null);
  const navigate = useNavigate();
  const [changingPlan, setChangingPlan] = useState(false);

  useTitle(load.data?.tenant.name ?? 'Restaurant');

  if (!load.data) return <LoadState of={load} />;
  const { tenant, sub } = load.data;

  // Closed but not marked cleared: the clearing stopped half-way and can be continued.
  const unfinished = tenant.status === 'closed' && tenant.clearedAt === null;
  // An unfinished one offers to finish until something else is chosen.
  const removal = removing ?? (unfinished ? 'clear' : null);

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
      setSuspending(false);
      setMessage({ kind: 'success', text: `${tenant.name} ${DONE_TEXT[action]}.` });
      load.reload();
    } catch (e) {
      setMessage({ kind: 'error', text: errorMessage(e) });
    } finally {
      setBusy(false);
    }
  }

  return (
    <>
      <LoadState of={load} />
      <nav className="breadcrumb" aria-label="Breadcrumb">
        <Link to="/admin/tenants">Restaurants</Link>
        <span aria-hidden="true">/</span>
        <span>{tenant.name}</span>
      </nav>
      <header className="page-header tenant-head">
        <div className="tenant-head__title">
          <h1>{tenant.name}</h1>
          <p className="tenant-head__meta">
            <StatusBadge status={tenant.status} />
            <span>{tenant.slug}</span>
            <span>Registered {formatDate(tenant.createdAt)}</span>
          </p>
        </div>
        <div className="page-header__actions">
          {tenant.status === 'pending' ? (
            <button
              type="button"
              className="primary"
              disabled={busy}
              onClick={() => void transition('approve')}
            >
              Approve
            </button>
          ) : null}
          {tenant.status === 'suspended' ? (
            <button
              type="button"
              className="primary"
              disabled={busy}
              onClick={() => void transition('reactivate')}
            >
              Reactivate
            </button>
          ) : null}
          {tenant.status === 'suspended' && removing !== 'clear' ? (
            <button type="button" className="quiet-danger" onClick={() => setRemoving('clear')}>
              Clear all data
            </button>
          ) : null}
          {(tenant.status === 'active' || tenant.status === 'pending') && !suspending ? (
            <button type="button" className="quiet-danger" onClick={() => setSuspending(true)}>
              Suspend
            </button>
          ) : null}
          {removing !== 'delete' ? (
            <button type="button" className="quiet-danger" onClick={() => setRemoving('delete')}>
              Delete restaurant
            </button>
          ) : null}
        </div>
      </header>
      {suspending && (tenant.status === 'active' || tenant.status === 'pending') ? (
        <form
          className="panel suspend-box"
          onSubmit={(e) => {
            e.preventDefault();
            void transition('suspend');
          }}
          noValidate
        >
          <h2>Suspend {tenant.name}</h2>
          <p className="small muted">
            The team is locked out of the console and guests cannot order until you reactivate it.
            Nothing is deleted.
          </p>
          <div className="inline-form">
            <TextField
              label="Reason for suspension"
              value={reason}
              error={reasonError}
              autoFocus
              onChange={(e) => setReason(e.target.value)}
            />
            <button type="submit" className="danger" disabled={busy}>
              Suspend restaurant
            </button>
            <button
              type="button"
              onClick={() => {
                setSuspending(false);
                setReason('');
                setReasonError(undefined);
              }}
            >
              Cancel
            </button>
          </div>
        </form>
      ) : null}
      {tenant.clearedAt !== null ? (
        <Alert kind="info">
          This restaurant is closed. All its data was cleared on {formatDateTime(tenant.clearedAt)}.
        </Alert>
      ) : null}
      {removal ? (
        <RemovalForm
          key={removal}
          kind={removal}
          tenant={tenant}
          unfinished={unfinished}
          onCancel={removing ? () => setRemoving(null) : null}
          onDone={(complete) => {
            if (complete && removal === 'delete') {
              const text = `${tenant.name} and all its data are deleted.`;
              void navigate('/admin/tenants', { replace: true, state: { message: text } });
              return;
            }
            if (complete) setRemoving(null);
            setMessage(
              complete
                ? { kind: 'success', text: `All data of ${tenant.name} is cleared.` }
                : {
                    kind: 'error',
                    text: `${tenant.name} has more data than one step can delete. Confirm once more below to carry on.`,
                  },
            );
            load.reload();
          }}
        />
      ) : null}
      <div className="tenant-overview">
        <section className="card">
          <h2>Restaurant</h2>
          <dl className="facts facts--stacked">
            <dt>Owner</dt>
            <dd>
              {tenant.ownerName ?? '—'}
              {tenant.ownerEmail ? <span className="facts__sub">{tenant.ownerEmail}</span> : null}
            </dd>
            <dt>Owner's mobile</dt>
            <dd>{formatPhone(tenant.ownerPhone)}</dd>
            <dt>Members</dt>
            <dd>{tenant.memberCount}</dd>
            <dt>Outlets</dt>
            <dd>{tenant.branchCount}</dd>
            <dt>Registered</dt>
            <dd>{formatDateTime(tenant.createdAt)}</dd>
          </dl>
        </section>
        <section className="card">
          <div className="section__head">
            <h2>Subscription</h2>
            {!changingPlan && tenant.status !== 'closed' ? (
              <div className="section__actions">
                <button type="button" className="small" onClick={() => setChangingPlan(true)}>
                  Change subscription
                </button>
              </div>
            ) : null}
          </div>
          <p className="tenant-plan">
            <strong>{sub.subscription?.plan.name ?? 'None'}</strong> ·{' '}
            {SUBSCRIPTION_STATUS_TEXT[sub.status]}
          </p>
          <dl className="facts facts--stacked">
            <dt>Trial ends</dt>
            <dd>{formatDate(sub.subscription?.trialEndsAt)}</dd>
            <dt>Paid until</dt>
            <dd>{formatDate(sub.subscription?.currentPeriodEnd)}</dd>
            <dt>In use</dt>
            <dd>
              {sub.usage.branches} {sub.usage.branches === 1 ? 'outlet' : 'outlets'} ·{' '}
              {sub.usage.staff} staff {sub.usage.staff === 1 ? 'seat' : 'seats'}
            </dd>
          </dl>
        </section>
      </div>
      {changingPlan ? (
        <SubscriptionForm
          tenantId={tenant.id}
          view={sub}
          onCancel={() => setChangingPlan(false)}
          onSaved={() => {
            setChangingPlan(false);
            setMessage({ kind: 'success', text: 'Subscription saved.' });
            load.reload();
          }}
        />
      ) : null}
      <TenantPlanPanel
        tenantId={tenant.id}
        view={sub}
        onChange={(next) => load.setData({ tenant, sub: next })}
      />
      <TenantInsights key={tenant.clearedAt ?? 'insights'} tenantId={tenant.id} />
      <OutletsPanel
        tenant={tenant}
        onChanged={(next) => {
          setMessage(next);
          load.reload();
        }}
      />
      <TeamAccess key={tenant.clearedAt ?? 'team'} tenant={tenant} />
      <h2>Activity</h2>
      <AuditTable
        path={`/platform/audit-logs`}
        key={`${tenant.id}:${tenant.status}:${tenant.clearedAt ?? ''}:${tenant.outlets.length}`}
        tenantId={tenant.id}
      />
    </>
  );
}

type RemovalKind = 'clear' | 'delete';

/**
 * Clearing a restaurant (D-230) or deleting it (D-250), for good: the address name is typed,
 * never offered, so the wrong restaurant is not lost by a slip.
 */
function RemovalForm({
  kind,
  tenant,
  unfinished,
  onCancel,
  onDone,
}: {
  kind: RemovalKind;
  tenant: PlatformTenantDetailDto;
  unfinished: boolean;
  onCancel: (() => void) | null;
  /** `complete` is false when there is more data than one step can delete. */
  onDone: (complete: boolean) => void;
}) {
  const [values, setValues] = useState({ slug: '', reason: '' });
  const { busy, errors, message, submit } = useSubmit();
  const deleting = kind === 'delete';

  async function onSubmit(event: FormEvent) {
    event.preventDefault();
    await submit(clearTenantSchema, values, async (input) => {
      const path = `/platform/tenants/${tenant.id}`;
      if (deleting) {
        onDone((await api.post<{ deleted: boolean }>(`${path}/delete`, input)).deleted);
      } else {
        const res = await api.post<{ tenant: PlatformTenantDetailDto }>(`${path}/clear`, input);
        onDone(res.tenant.clearedAt !== null);
      }
    });
  }

  return (
    <form
      className="panel suspend-box"
      onSubmit={onSubmit}
      noValidate
      aria-labelledby={`${kind}-heading`}
    >
      <h2 id={`${kind}-heading`}>
        {deleting
          ? `Delete ${tenant.name}`
          : unfinished
            ? `Finish clearing ${tenant.name}`
            : `Clear all data of ${tenant.name}`}
      </h2>
      <p>
        <strong>This cannot be undone.</strong>{' '}
        {deleting ? 'The restaurant account and everything in it go: outlets' : 'Outlets'}, tables,
        QR codes, menu, photos, orders, bills, tax invoices, payments, customers, stock
        {deleting ? ', settings' : ''} and the activity log are deleted, and so are the accounts of
        staff who work nowhere else. Give the owner their bill records first if the law asks them to
        keep them.
      </p>
      <p className="small muted">
        {deleting
          ? 'Its team and guests are locked out at once. Only a record of who deleted it, when and why stays in the platform activity, and its address name can be used again.'
          : 'Kept: the restaurant’s name and address name, marked closed, and a record of who cleared it, when and why.'}
      </p>
      <Alert>{message}</Alert>
      <div className="form-grid">
        <TextField
          label="Type the restaurant’s address name to confirm"
          hint={`Shown under the restaurant’s name: ${tenant.slug}`}
          autoComplete="off"
          autoCapitalize="none"
          spellCheck={false}
          value={values.slug}
          error={errors.slug}
          onChange={(e) => setValues({ ...values, slug: e.target.value })}
        />
        <TextField
          label={deleting ? 'Reason for deleting' : 'Reason for clearing'}
          maxLength={500}
          value={values.reason}
          error={errors.reason}
          onChange={(e) => setValues({ ...values, reason: e.target.value })}
        />
      </div>
      <div className="actions">
        <button
          type="submit"
          className="danger"
          disabled={busy || values.slug.trim() !== tenant.slug}
        >
          {deleting
            ? busy
              ? 'Deleting…'
              : 'Delete restaurant for good'
            : busy
              ? 'Clearing…'
              : 'Clear all data for good'}
        </button>
        {onCancel ? (
          <button type="button" onClick={onCancel} disabled={busy}>
            Cancel
          </button>
        ) : null}
      </div>
    </form>
  );
}

function SubscriptionForm({
  tenantId,
  view,
  onSaved,
  onCancel,
}: {
  tenantId: string;
  view: SubscriptionView;
  onSaved: () => void;
  onCancel: () => void;
}) {
  const current = view.subscription;
  const [values, setValues] = useState({
    status: (current?.storedStatus ?? 'active') as 'trialing' | 'active',
    planCode: (current?.plan.code ?? 'starter') as PlanCode,
    billingPeriod: (current?.billingPeriod ?? 'monthly') as BillingPeriod,
    endDate: msToDateInput(current?.currentPeriodEnd ?? current?.trialEndsAt),
    note: '',
  });
  const { busy, errors, message, submit } = useSubmit();

  async function onSubmit(event: FormEvent) {
    event.preventDefault();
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
      <div className="actions">
        <button type="submit" className="primary" disabled={busy}>
          {busy ? 'Saving…' : 'Save subscription'}
        </button>
        <button type="button" onClick={onCancel} disabled={busy}>
          Cancel
        </button>
      </div>
    </form>
  );
}
