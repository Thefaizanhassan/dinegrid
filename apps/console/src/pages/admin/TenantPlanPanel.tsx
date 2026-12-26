import {
  BILLING_PERIODS,
  LIMIT_LABELS,
  PRICE_OVERRIDE_KINDS,
  PRICE_OVERRIDE_LABELS,
  type BillingPeriod,
  type LimitDto,
  type LimitMode,
  type PlanCode,
  type PriceOverrideKind,
} from '@dinegrid/shared';
import { useId, useRef, useState, type FormEvent } from 'react';
import { Dialog } from '../../components/Dialog';
import { useNotice } from '../../components/Toast';
import { Alert, Section, SelectField, TextField } from '../../components/ui';
import { WasPrice } from '../../components/WasPrice';
import { api, errorMessage } from '../../lib/api';
import {
  dateInputToEndOfDayIst,
  formatDate,
  formatInrShort,
  msToDateInput,
} from '../../lib/format';
import { PERIOD_LABELS, PERIOD_UNIT } from '../../lib/plans';
import {
  describePriceChange,
  isPercentKind,
  planOptions,
  priceReason,
  priceValue,
  remainingText,
  type SubscriptionView,
} from '../../lib/subscription';
import { useUnsavedWork } from '../../lib/unsaved';

const DAY_MS = 86_400_000;

/**
 * Super Admin: a restaurant's own price and limits, and its requests for a higher plan
 * (D-217). Each change needs a reason and is kept in the history and the activity log.
 */
export function TenantPlanPanel({
  tenantId,
  view,
  onChange,
}: {
  tenantId: string;
  view: SubscriptionView;
  onChange: (view: SubscriptionView) => void;
}) {
  const base = `/platform/tenants/${tenantId}/subscription`;
  const [error, setError] = useState<string | null>(null);
  const setNotice = useNotice();
  const [busy, setBusy] = useState(false);

  async function send(run: () => Promise<SubscriptionView>, message: string) {
    setBusy(true);
    setError(null);
    setNotice(null);
    try {
      onChange(await run());
      setNotice({ kind: 'success', text: message });
      return true;
    } catch (err) {
      setError(errorMessage(err));
      return false;
    } finally {
      setBusy(false);
    }
  }

  const [pricing, setPricing] = useState(false);
  const [limit, setLimit] = useState<LimitDto | null>(null);
  const pending = view.requests.find((r) => r.status === 'pending');
  const plans = planOptions(view.planPrices);
  const planName = (code: PlanCode) => plans.find(([c]) => c === code)?.[1] ?? code;
  const due = view.planPrices
    ?.find((p) => p.planCode === pending?.planCode)
    ?.pricing.find((p) => p.billingPeriod === pending?.billingPeriod);

  return (
    <section aria-label="Price and limits for this restaurant">
      {/* A refused save shows inside its own dialog. */}
      {error && !pricing && !limit ? <Alert>{error}</Alert> : null}
      {pending ? (
        <PendingRequest
          planName={pending.planName}
          period={pending.billingPeriod}
          due={due ? formatInrShort(due.actualMinor) : null}
          note={pending.note}
          requestedAt={pending.requestedAt}
          busy={busy}
          onDecide={(action, note) =>
            send(
              () =>
                api.post<SubscriptionView>(`${base}/requests/${pending.id}/decision`, {
                  action,
                  note,
                }),
              action === 'complete' ? `Moved to ${pending.planName}.` : 'Request turned down.',
            )
          }
        />
      ) : null}

      <Section
        title="Price"
        description="An own price wins over the plan’s price and over any discount on the plan."
        actions={
          <button type="button" className="small" onClick={() => setPricing(true)}>
            Set an own price
          </button>
        }
      >
        <table className="table table--stack">
          <thead>
            <tr>
              <th scope="col">Billed</th>
              <th scope="col">Plan price</th>
              <th scope="col">Pays</th>
              <th scope="col">Why</th>
              <th scope="col">Next change</th>
            </tr>
          </thead>
          <tbody>
            {view.pricing.map((line) => (
              <tr key={line.billingPeriod}>
                <td>{PERIOD_LABELS[line.billingPeriod]}</td>
                <td>
                  {line.actualMinor < line.standardMinor ? (
                    <WasPrice minor={line.standardMinor} />
                  ) : (
                    <span>{formatInrShort(line.standardMinor)}</span>
                  )}
                </td>
                <td>
                  <strong>{formatInrShort(line.actualMinor)}</strong>
                </td>
                <td>{priceReason(line) ?? 'Plan price'}</td>
                <td>
                  {line.upcoming && line.upcomingMinor !== null
                    ? `${formatInrShort(line.upcomingMinor)} from ${formatDate(line.upcoming.effectiveFrom)}`
                    : '—'}
                </td>
              </tr>
            ))}
          </tbody>
        </table>
        {view.priceHistory.length > 0 ? (
          <details className="sub-history">
            <summary>Price history ({view.priceHistory.length})</summary>
            <ul className="row-list small">
              {view.priceHistory.map((h) => (
                <li key={h.id}>
                  <div>
                    <strong>
                      {planName(h.planCode)}, {PERIOD_LABELS[h.billingPeriod].toLowerCase()}:{' '}
                      {describePriceChange(h)}
                    </strong>
                    <p className="muted">
                      From {formatDate(h.effectiveFrom)} · {h.reason}
                      {h.createdByName
                        ? ` · set by ${h.createdByName} on ${formatDate(h.createdAt)}`
                        : ''}
                    </p>
                  </div>
                </li>
              ))}
            </ul>
          </details>
        ) : null}
      </Section>

      <Section
        title="Limits"
        description="Lowering a limit removes nothing: the restaurant keeps what it has and cannot add more until it is under the limit."
      >
        <table className="table table--stack">
          <thead>
            <tr>
              <th scope="col">Limit</th>
              <th scope="col">Plan</th>
              <th scope="col">Applies</th>
              <th scope="col">In use</th>
              <th scope="col" aria-label="Actions" />
            </tr>
          </thead>
          <tbody>
            {view.limits.map((l) => {
              const left = remainingText(l);
              return (
                <tr key={l.limit}>
                  <td>{LIMIT_LABELS[l.limit]}</td>
                  <td>{amount(l.planValue)}</td>
                  <td>
                    <span>
                      <strong>{amount(l.value)}</strong>
                      {l.overridden ? <span className="muted"> · own ({l.reason})</span> : null}
                    </span>
                  </td>
                  <td>
                    <span>
                      {l.used === null ? '—' : l.used.toLocaleString('en-IN')}
                      {left && l.used !== null ? <span className="muted"> · {left}</span> : null}
                    </span>
                  </td>
                  <td className="col-actions">
                    <button
                      type="button"
                      className="small"
                      aria-label={`Change ${LIMIT_LABELS[l.limit]}`}
                      onClick={() => setLimit(l)}
                    >
                      Change
                    </button>
                  </td>
                </tr>
              );
            })}
          </tbody>
        </table>
      </Section>

      {pricing ? (
        <PriceForm
          plans={plans}
          defaultPlan={view.subscription?.plan.code ?? 'starter'}
          defaultPeriod={view.subscription?.billingPeriod ?? 'monthly'}
          busy={busy}
          error={error}
          onCancel={() => {
            setError(null);
            setPricing(false);
          }}
          onSave={async (body) => {
            const saved = await send(
              () => api.post<SubscriptionView>(`${base}/prices`, body),
              'Price saved.',
            );
            if (saved) setPricing(false);
          }}
        />
      ) : null}
      {limit ? (
        <LimitForm
          row={limit}
          busy={busy}
          error={error}
          onCancel={() => {
            setError(null);
            setLimit(null);
          }}
          onSave={async (body) => {
            const saved = await send(
              () => api.put<SubscriptionView>(`${base}/limits`, body),
              `${LIMIT_LABELS[limit.limit]} saved.`,
            );
            if (saved) setLimit(null);
          }}
        />
      ) : null}
    </section>
  );
}

const amount = (n: number | null) => (n === null ? 'Unlimited' : n.toLocaleString('en-IN'));

function PendingRequest(props: {
  planName: string;
  period: BillingPeriod;
  /** What one billing period costs this restaurant on that plan. */
  due: string | null;
  note: string | null;
  requestedAt: number;
  busy: boolean;
  onDecide: (action: 'complete' | 'decline', note: string | null) => Promise<boolean>;
}) {
  const [note, setNote] = useState('');
  return (
    <div className="panel plan-request" role="group" aria-label="Request for a higher plan">
      <h2>Asks for {props.planName}</h2>
      <p>
        Billed {props.period}, asked on {formatDate(props.requestedAt)}
        {props.note ? `: “${props.note}”` : ''}.{' '}
        {props.due ? (
          <>
            Collect <strong>{props.due}</strong> for one {PERIOD_UNIT[props.period]}, then complete
            it.
          </>
        ) : (
          'Complete it once payment is arranged.'
        )}
      </p>
      <TextField
        label="Note"
        hint="The restaurant sees this"
        value={note}
        maxLength={500}
        onChange={(e) => setNote(e.target.value)}
      />
      <div className="actions">
        <button
          type="button"
          className="primary"
          disabled={props.busy}
          onClick={() => void props.onDecide('complete', note.trim() || null)}
        >
          Complete
        </button>
        <button
          type="button"
          disabled={props.busy}
          onClick={() => void props.onDecide('decline', note.trim() || null)}
        >
          Turn down
        </button>
      </div>
    </div>
  );
}

/** The restaurant's own price for a plan and billing period, from a day on. */
function PriceForm(props: {
  plans: (readonly [PlanCode, string])[];
  defaultPlan: PlanCode;
  defaultPeriod: BillingPeriod;
  busy: boolean;
  error: string | null;
  onCancel: () => void;
  onSave: (body: unknown) => Promise<void>;
}) {
  const [values, setValues] = useState({
    plan: props.defaultPlan,
    period: props.defaultPeriod,
    kind: 'discount_percent' as PriceOverrideKind,
    value: '',
    from: msToDateInput(Date.now()),
    reason: '',
  });
  const [errors, setErrors] = useState<{ value?: string; from?: string; reason?: string }>({});
  const start = useRef(values);
  const dirty = values !== start.current;
  useUnsavedWork(dirty);
  const formId = useId();
  const { kind } = values;

  async function submit(e: FormEvent) {
    e.preventDefault();
    const value = priceValue(kind, values.value);
    const end = dateInputToEndOfDayIst(values.from);
    const reason = values.reason.trim();
    const bad = {
      ...(value === undefined ? { value: 'Enter a value' } : {}),
      ...(end === null ? { from: 'Choose a date' } : {}),
      ...(reason === '' ? { reason: 'Give a reason' } : {}),
    };
    setErrors(bad);
    if (Object.keys(bad).length > 0 || end === null) return;
    await props.onSave({
      planCode: values.plan,
      billingPeriod: values.period,
      kind,
      value,
      effectiveFrom: end - DAY_MS + 1,
      reason,
    });
  }

  return (
    <Dialog
      title="Set an own price"
      dirty={dirty}
      onClose={props.onCancel}
      footer={
        <>
          <button type="button" onClick={props.onCancel} disabled={props.busy}>
            Cancel
          </button>
          <button type="submit" form={formId} className="primary" disabled={props.busy}>
            Save price
          </button>
        </>
      }
    >
      <form id={formId} onSubmit={(e) => void submit(e)} noValidate>
        <Alert>{props.error}</Alert>
        <SelectField
          label="Plan"
          value={values.plan}
          options={props.plans}
          onChange={(e) => setValues({ ...values, plan: e.target.value as PlanCode })}
        />
        <SelectField
          label="Billed"
          value={values.period}
          options={BILLING_PERIODS.map((p) => [p, PERIOD_LABELS[p]] as const)}
          onChange={(e) => setValues({ ...values, period: e.target.value as BillingPeriod })}
        />
        <SelectField
          label="Change"
          value={kind}
          options={PRICE_OVERRIDE_KINDS.map((k) => [k, PRICE_OVERRIDE_LABELS[k]] as const)}
          onChange={(e) => setValues({ ...values, kind: e.target.value as PriceOverrideKind })}
        />
        {kind !== 'standard' ? (
          <TextField
            label={isPercentKind(kind) ? 'Percent' : 'Amount (₹)'}
            hint="Worked out from the plan’s price before any discount on the plan"
            inputMode="decimal"
            autoComplete="off"
            value={values.value}
            error={errors.value}
            onChange={(e) => setValues({ ...values, value: e.target.value })}
          />
        ) : null}
        <TextField
          label="From"
          type="date"
          value={values.from}
          error={errors.from}
          onChange={(e) => setValues({ ...values, from: e.target.value })}
        />
        <TextField
          label="Reason"
          maxLength={500}
          value={values.reason}
          error={errors.reason}
          onChange={(e) => setValues({ ...values, reason: e.target.value })}
        />
      </form>
    </Dialog>
  );
}

function LimitForm(props: {
  row: LimitDto;
  busy: boolean;
  error: string | null;
  onCancel: () => void;
  onSave: (body: unknown) => Promise<void>;
}) {
  const { row } = props;
  const [values, setValues] = useState({
    mode: (!row.overridden ? 'plan' : row.value === null ? 'unlimited' : 'custom') as LimitMode,
    value: row.value === null ? '' : String(row.value),
    reason: '',
  });
  const [errors, setErrors] = useState<{ value?: string; reason?: string }>({});
  const start = useRef(values);
  const dirty = values !== start.current;
  useUnsavedWork(dirty);
  const formId = useId();
  const name = LIMIT_LABELS[row.limit];

  async function submit(e: FormEvent) {
    e.preventDefault();
    const custom = values.mode === 'custom';
    const reason = values.reason.trim();
    const bad = {
      ...(custom && !/^[1-9]\d*$/.test(values.value.trim())
        ? { value: 'Enter a whole number, 1 or more' }
        : {}),
      ...(reason === '' ? { reason: 'Give a reason' } : {}),
    };
    setErrors(bad);
    if (Object.keys(bad).length > 0) return;
    await props.onSave({
      limit: row.limit,
      mode: values.mode,
      value: custom ? Number(values.value) : null,
      reason,
    });
  }

  return (
    <Dialog
      title={`Change the limit: ${name}`}
      size="small"
      dirty={dirty}
      onClose={props.onCancel}
      footer={
        <>
          <button type="button" onClick={props.onCancel} disabled={props.busy}>
            Cancel
          </button>
          <button type="submit" form={formId} className="primary" disabled={props.busy}>
            Save limit
          </button>
        </>
      }
    >
      <form id={formId} onSubmit={(e) => void submit(e)} noValidate>
        <Alert>{props.error}</Alert>
        <SelectField
          label="Set to"
          value={values.mode}
          options={[
            ['plan', `The plan’s value (${amount(row.planValue)})`],
            ['unlimited', 'Unlimited'],
            ['custom', 'A number'],
          ]}
          onChange={(e) => setValues({ ...values, mode: e.target.value as LimitMode })}
        />
        {values.mode === 'custom' ? (
          <TextField
            label="Number"
            inputMode="numeric"
            value={values.value}
            error={errors.value}
            onChange={(e) => setValues({ ...values, value: e.target.value })}
          />
        ) : null}
        <TextField
          label="Reason"
          maxLength={500}
          value={values.reason}
          error={errors.reason}
          onChange={(e) => setValues({ ...values, reason: e.target.value })}
        />
      </form>
    </Dialog>
  );
}
