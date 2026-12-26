import {
  BILLING_PERIODS,
  setSubscriptionSchema,
  clearTenantSchema,
  suspendTenantSchema,
  type BillingPeriod,
  type PlanCode,
  type PlatformTenantDetailDto,
} from '@dinegrid/shared';
import { useId, useRef, useState, type FormEvent, type ReactNode } from 'react';
import { Link, useNavigate, useParams, useSearchParams } from 'react-router';
import { AuditTable } from '../../components/AuditTable';
import { OutletsPanel } from './OutletsPanel';
import { TeamAccess, TenantInsights } from './TenantPanels';
import { TenantPlanPanel } from './TenantPlanPanel';
import { Dialog } from '../../components/Dialog';
import { WasPrice } from '../../components/WasPrice';
import {
  Alert,
  LoadState,
  Section,
  Segmented,
  SelectField,
  StatusBadge,
  TextField,
} from '../../components/ui';
import { api, errorMessage } from '../../lib/api';
import {
  dateInputToEndOfDayIst,
  formatDate,
  formatDateTime,
  formatInrShort,
  formatPhone,
  msToDateInput,
} from '../../lib/format';
import { useSubmit } from '../../lib/forms';
import { useLoad } from '../../lib/hooks';
import { PERIOD_LABELS, PERIOD_UNIT } from '../../lib/plans';
import {
  planOptions,
  priceReason,
  SUBSCRIPTION_STATUS_TEXT,
  type SubscriptionView,
} from '../../lib/subscription';
import { useUnsavedWork } from '../../lib/unsaved';
import { useNotice } from '../../components/Toast';
import { useTitle } from '../../lib/title';

const DONE_TEXT = {
  approve: 'is approved',
  suspend: 'is suspended',
  reactivate: 'is active again',
};

const TABS = ['overview', 'plan', 'trading', 'outlets', 'team', 'activity'] as const;
type Tab = (typeof TABS)[number];

/**
 * Super Admin: one restaurant (approve, plan and price, trading, outlets, team, activity).
 * Each part is a tab kept in the address, so a link or a reload opens the same one.
 */
export function AdminTenantPage() {
  const { tenantId = '' } = useParams();
  const [params, setParams] = useSearchParams();
  const tab = TABS.find((t) => t === params.get('tab')) ?? 'overview';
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

  function open(next: Tab) {
    setParams(next === 'overview' ? {} : { tab: next }, { replace: true });
  }

  const pending = sub.requests.find((r) => r.status === 'pending');
  const canSuspend = tenant.status === 'active' || tenant.status === 'pending';
  const removalForm = removal ? (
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
  ) : null;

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
        </div>
      </header>
      {tenant.clearedAt !== null ? (
        <Alert kind="info">
          This restaurant is closed. All its data was cleared on {formatDateTime(tenant.clearedAt)}.
        </Alert>
      ) : null}
      {pending && tab !== 'plan' ? (
        <div className="callout">
          <p>
            Asks to move up to <strong>{pending.planName}</strong>, billed {pending.billingPeriod}.
          </p>
          <button type="button" className="small" onClick={() => open('plan')}>
            Review the request
          </button>
        </div>
      ) : null}
      {unfinished && !removing ? removalForm : null}
      <Segmented
        label="Parts of this restaurant"
        value={tab}
        onChange={open}
        options={[
          ['overview', 'Overview'],
          ['plan', 'Plan and price'],
          ['trading', 'Trading'],
          ['outlets', `Outlets (${tenant.outlets.length})`],
          ['team', `Team (${tenant.members.length})`],
          ['activity', 'Activity'],
        ]}
      />
      {tab === 'overview' ? (
        <>
          <div className="tenant-overview">
            <Section title="Restaurant">
              <dl className="facts facts--stacked">
                <dt>Owner</dt>
                <dd>
                  {tenant.ownerName ?? '—'}
                  {tenant.ownerEmail ? (
                    <span className="facts__sub">{tenant.ownerEmail}</span>
                  ) : null}
                </dd>
                <dt>Owner’s mobile</dt>
                <dd>{formatPhone(tenant.ownerPhone)}</dd>
                <dt>Members</dt>
                <dd>{tenant.memberCount}</dd>
                <dt>Outlets</dt>
                <dd>{tenant.branchCount}</dd>
                <dt>Registered</dt>
                <dd>{formatDateTime(tenant.createdAt)}</dd>
              </dl>
            </Section>
            <SubscriptionCard
              view={sub}
              onChange={tenant.status !== 'closed' ? () => setChangingPlan(true) : null}
            />
          </div>
          <Section
            title="Suspend or remove"
            description="Suspending can be undone. Clearing and deleting cannot."
          >
            {canSuspend && suspending ? (
              <form
                className="danger-form"
                onSubmit={(e) => {
                  e.preventDefault();
                  void transition('suspend');
                }}
                noValidate
              >
                <h3>Suspend {tenant.name}</h3>
                <TextField
                  label="Reason for suspension"
                  value={reason}
                  error={reasonError}
                  autoFocus
                  onChange={(e) => setReason(e.target.value)}
                />
                <div className="actions">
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
            {removing ? removalForm : null}
            <ul className="row-list">
              {canSuspend && !suspending ? (
                <DangerRow
                  title="Suspend for a while"
                  text="The team is locked out and guests cannot order until you reactivate it. Nothing is deleted."
                >
                  <button
                    type="button"
                    className="quiet-danger"
                    onClick={() => setSuspending(true)}
                  >
                    Suspend
                  </button>
                </DangerRow>
              ) : null}
              {tenant.status === 'suspended' && removing !== 'clear' ? (
                <DangerRow
                  title="Clear the data, keep the name"
                  text="Deletes outlets, menu, orders and bills, and closes the account."
                >
                  <button
                    type="button"
                    className="quiet-danger"
                    onClick={() => setRemoving('clear')}
                  >
                    Clear all data
                  </button>
                </DangerRow>
              ) : null}
              {removing !== 'delete' ? (
                <DangerRow
                  title="Delete the account"
                  text="Deletes the restaurant and everything in it. Its address name can be used again."
                >
                  <button
                    type="button"
                    className="quiet-danger"
                    onClick={() => setRemoving('delete')}
                  >
                    Delete restaurant
                  </button>
                </DangerRow>
              ) : null}
            </ul>
          </Section>
        </>
      ) : null}
      {tab === 'plan' ? (
        <>
          <SubscriptionCard
            view={sub}
            onChange={tenant.status !== 'closed' ? () => setChangingPlan(true) : null}
          />
          <TenantPlanPanel
            tenantId={tenant.id}
            view={sub}
            onChange={(next) => load.setData({ tenant, sub: next })}
          />
        </>
      ) : null}
      {tab === 'trading' ? (
        <TenantInsights key={tenant.clearedAt ?? 'insights'} tenantId={tenant.id} />
      ) : null}
      {tab === 'outlets' ? (
        <OutletsPanel
          tenant={tenant}
          onChanged={(next) => {
            setMessage(next);
            load.reload();
          }}
        />
      ) : null}
      {tab === 'team' ? <TeamAccess key={tenant.clearedAt ?? 'team'} tenant={tenant} /> : null}
      {tab === 'activity' ? <AuditTable path="/platform/audit-logs" tenantId={tenant.id} /> : null}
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
    </>
  );
}

function DangerRow(props: { title: string; text: string; children: ReactNode }) {
  return (
    <li>
      <div>
        <strong>{props.title}</strong>
        <p className="small muted">{props.text}</p>
      </div>
      {props.children}
    </li>
  );
}

/** The plan a restaurant is on, until when, and what it pays. */
function SubscriptionCard({
  view,
  onChange,
}: {
  view: SubscriptionView;
  /** Null for a closed restaurant. */
  onChange: (() => void) | null;
}) {
  const s = view.subscription;
  const line = view.pricing.find((p) => p.billingPeriod === s?.billingPeriod);
  return (
    <Section
      title="Subscription"
      actions={
        onChange ? (
          <button type="button" className="small" onClick={onChange}>
            Change subscription
          </button>
        ) : null
      }
    >
      <p className="tenant-plan">
        <strong>{s?.plan.name ?? 'None'}</strong> · {SUBSCRIPTION_STATUS_TEXT[view.status]}
      </p>
      <dl className="facts facts--stacked">
        <dt>Trial ends</dt>
        <dd>{formatDate(s?.trialEndsAt)}</dd>
        <dt>Paid until</dt>
        <dd>{formatDate(s?.currentPeriodEnd)}</dd>
        {line ? (
          <>
            <dt>Pays</dt>
            <dd>
              {formatInrShort(line.actualMinor)} a {PERIOD_UNIT[line.billingPeriod]}
              {priceReason(line) ? <span className="facts__sub">{priceReason(line)}</span> : null}
            </dd>
          </>
        ) : null}
        <dt>In use</dt>
        <dd>
          {view.usage.branches} {view.usage.branches === 1 ? 'outlet' : 'outlets'} ·{' '}
          {view.usage.staff} staff {view.usage.staff === 1 ? 'seat' : 'seats'}
        </dd>
      </dl>
    </Section>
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
      className="danger-form"
      onSubmit={onSubmit}
      noValidate
      aria-labelledby={`${kind}-heading`}
    >
      <h3 id={`${kind}-heading`}>
        {deleting
          ? `Delete ${tenant.name}`
          : unfinished
            ? `Finish clearing ${tenant.name}`
            : `Clear all data of ${tenant.name}`}
      </h3>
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
  const start = useRef(values);
  useUnsavedWork(values !== start.current);
  const formId = useId();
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
  const due = view.planPrices
    ?.find((p) => p.planCode === values.planCode)
    ?.pricing.find((p) => p.billingPeriod === values.billingPeriod);
  return (
    <Dialog
      title="Set subscription"
      dirty={values !== start.current}
      onClose={onCancel}
      footer={
        <>
          <button type="button" onClick={onCancel} disabled={busy}>
            Cancel
          </button>
          <button type="submit" form={formId} className="primary" disabled={busy}>
            {busy ? 'Saving…' : 'Save subscription'}
          </button>
        </>
      }
    >
      <form id={formId} onSubmit={onSubmit} noValidate>
        <p className="small muted">
          Record a payment you have received, or give a trial. Nothing is charged from here.
        </p>
        <Alert>{message}</Alert>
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
          options={planOptions(view.planPrices)}
          onChange={(e) => setValues({ ...values, planCode: e.target.value as PlanCode })}
        />
        {values.status === 'active' ? (
          <>
            <SelectField
              label="Billing period"
              value={values.billingPeriod}
              error={errors.billingPeriod}
              options={BILLING_PERIODS.map((p) => [p, PERIOD_LABELS[p]] as const)}
              onChange={(e) =>
                setValues({ ...values, billingPeriod: e.target.value as BillingPeriod })
              }
            />
            {due ? (
              <p className="amount-due" aria-live="polite">
                <span>To collect for one {PERIOD_UNIT[values.billingPeriod]}</span>
                <span className="amount-due__sum">
                  {due.actualMinor < due.standardMinor ? (
                    <WasPrice minor={due.standardMinor} />
                  ) : null}{' '}
                  <strong>{formatInrShort(due.actualMinor)}</strong>
                </span>
                {priceReason(due) ? <span className="small">{priceReason(due)}</span> : null}
              </p>
            ) : null}
          </>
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
      </form>
    </Dialog>
  );
}
