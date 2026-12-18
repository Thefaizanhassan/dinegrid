import {
  BILLING_PERIODS,
  LIMIT_LABELS,
  PLAN_CODES,
  PRICE_OVERRIDE_KINDS,
  PRICE_OVERRIDE_LABELS,
  type BillingPeriod,
  type LimitDto,
  type LimitMode,
  type PlanCode,
  type PriceOverrideKind,
} from '@dinegrid/shared';
import { useState, type FormEvent } from 'react';
import { Alert, SelectField, TextField } from '../../components/ui';
import { api, errorMessage } from '../../lib/api';
import {
  dateInputToEndOfDayIst,
  formatDate,
  formatInr,
  inputToMinor,
  msToDateInput,
} from '../../lib/format';
import { describePriceChange, remainingText, type SubscriptionView } from '../../lib/subscription';

const DAY_MS = 86_400_000;
const PERIOD_OPTIONS = BILLING_PERIODS.map(
  (p) => [p, p.charAt(0).toUpperCase() + p.slice(1)] as const,
);
const isPercent = (k: PriceOverrideKind) => k.endsWith('_percent');

/** What the value field holds for a kind: rupees, a percentage, or nothing. */
export function priceValue(kind: PriceOverrideKind, text: string): number | null | undefined {
  if (kind === 'standard') return null;
  if (isPercent(kind)) {
    const n = Number(text);
    return text.trim() === '' || !Number.isFinite(n) ? undefined : Math.round(n * 100);
  }
  return inputToMinor(text) ?? undefined;
}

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
  const [done, setDone] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);

  async function send(run: () => Promise<SubscriptionView>, message: string) {
    setBusy(true);
    setError(null);
    setDone(null);
    try {
      onChange(await run());
      setDone(message);
      return true;
    } catch (err) {
      setError(errorMessage(err));
      return false;
    } finally {
      setBusy(false);
    }
  }

  const pending = view.requests.find((r) => r.status === 'pending');
  const planCode = view.subscription?.plan.code ?? 'starter';

  return (
    <section className="card tenant-plan-panel" aria-labelledby="own-price-title">
      <h2 id="own-price-title">Price and limits for this restaurant</h2>
      {error ? <Alert>{error}</Alert> : null}
      {done ? <Alert kind="success">{done}</Alert> : null}
      {pending ? (
        <PendingRequest
          planName={pending.planName}
          period={pending.billingPeriod}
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

      <h3>Price</h3>
      <table className="table table--stack">
        <thead>
          <tr>
            <th scope="col">Billed</th>
            <th scope="col">Standard</th>
            <th scope="col">This restaurant pays</th>
            <th scope="col">Next change</th>
          </tr>
        </thead>
        <tbody>
          {view.pricing.map((line) => (
            <tr key={line.billingPeriod}>
              <td>{line.billingPeriod}</td>
              <td data-label="Standard">{formatInr(line.standardMinor)}</td>
              <td data-label="Pays">
                <strong>{formatInr(line.actualMinor)}</strong>
                {line.current ? (
                  <span className="small muted"> · {describePriceChange(line.current)}</span>
                ) : null}
              </td>
              <td data-label="Next">
                {line.upcoming && line.upcomingMinor !== null
                  ? `${formatInr(line.upcomingMinor)} from ${formatDate(line.upcoming.effectiveFrom)}`
                  : '—'}
              </td>
            </tr>
          ))}
        </tbody>
      </table>
      <PriceForm
        defaultPlan={planCode}
        busy={busy}
        onSave={(body) =>
          send(() => api.post<SubscriptionView>(`${base}/prices`, body), 'Price saved.')
        }
      />
      {view.priceHistory.length > 0 ? (
        <details className="sub-history">
          <summary>Price history ({view.priceHistory.length})</summary>
          <ul className="small">
            {view.priceHistory.map((h) => (
              <li key={h.id}>
                From {formatDate(h.effectiveFrom)}: {h.planCode}, {h.billingPeriod},{' '}
                {describePriceChange(h)} — {h.reason}
                {h.createdByName ? ` (${h.createdByName}, ${formatDate(h.createdAt)})` : ''}
              </li>
            ))}
          </ul>
        </details>
      ) : null}

      <h3>Limits</h3>
      <table className="table table--stack">
        <thead>
          <tr>
            <th scope="col">Limit</th>
            <th scope="col">Plan</th>
            <th scope="col">Applies</th>
            <th scope="col">In use</th>
            <th scope="col">Change</th>
          </tr>
        </thead>
        <tbody>
          {view.limits.map((l) => (
            <LimitRow
              key={l.limit}
              row={l}
              busy={busy}
              onSave={(body) =>
                send(
                  () => api.put<SubscriptionView>(`${base}/limits`, body),
                  `${LIMIT_LABELS[l.limit]} saved.`,
                )
              }
            />
          ))}
        </tbody>
      </table>
      <p className="small muted">
        Lowering a limit removes nothing: the restaurant keeps what it has and cannot add more until
        it is under the limit.
      </p>
    </section>
  );
}

function PendingRequest(props: {
  planName: string;
  period: BillingPeriod;
  note: string | null;
  requestedAt: number;
  busy: boolean;
  onDecide: (action: 'complete' | 'decline', note: string | null) => Promise<boolean>;
}) {
  const [note, setNote] = useState('');
  return (
    <div className="sub-request" role="group" aria-label="Request for a higher plan">
      <span>
        Asks for <strong>{props.planName}</strong>, billed {props.period}, on{' '}
        {formatDate(props.requestedAt)}
        {props.note ? `: “${props.note}”` : ''}. Complete it once payment is arranged.
      </span>
      <TextField
        label="Note"
        value={note}
        maxLength={500}
        onChange={(e) => setNote(e.target.value)}
      />
      <div className="section__actions">
        <button
          type="button"
          className="button"
          disabled={props.busy}
          onClick={() => void props.onDecide('complete', note.trim() || null)}
        >
          Complete
        </button>
        <button
          type="button"
          className="button button--secondary"
          disabled={props.busy}
          onClick={() => void props.onDecide('decline', note.trim() || null)}
        >
          Turn down
        </button>
      </div>
    </div>
  );
}

function PriceForm({
  defaultPlan,
  busy,
  onSave,
}: {
  defaultPlan: PlanCode;
  busy: boolean;
  onSave: (body: unknown) => Promise<boolean>;
}) {
  const [plan, setPlan] = useState<PlanCode>(defaultPlan);
  const [period, setPeriod] = useState<BillingPeriod>('monthly');
  const [kind, setKind] = useState<PriceOverrideKind>('discount_percent');
  const [value, setValue] = useState('');
  const [from, setFrom] = useState(msToDateInput(Date.now()));
  const [reason, setReason] = useState('');
  const [fieldError, setFieldError] = useState<string | undefined>();

  async function submit(e: FormEvent) {
    e.preventDefault();
    const v = priceValue(kind, value);
    const end = dateInputToEndOfDayIst(from);
    if (v === undefined || end === null) {
      setFieldError(v === undefined ? 'Enter a value' : 'Choose a date');
      return;
    }
    setFieldError(undefined);
    const ok = await onSave({
      planCode: plan,
      billingPeriod: period,
      kind,
      value: v,
      effectiveFrom: end - DAY_MS + 1,
      reason: reason.trim(),
    });
    if (ok) {
      setValue('');
      setReason('');
    }
  }

  return (
    <form className="form-grid" onSubmit={(e) => void submit(e)} aria-label="Change the price">
      <SelectField
        label="Plan"
        value={plan}
        onChange={(e) => setPlan(e.target.value as PlanCode)}
        options={PLAN_CODES.map((c) => [c, c.charAt(0).toUpperCase() + c.slice(1)] as const)}
      />
      <SelectField
        label="Billed"
        value={period}
        onChange={(e) => setPeriod(e.target.value as BillingPeriod)}
        options={PERIOD_OPTIONS}
      />
      <SelectField
        label="Change"
        value={kind}
        onChange={(e) => setKind(e.target.value as PriceOverrideKind)}
        options={PRICE_OVERRIDE_KINDS.map((k) => [k, PRICE_OVERRIDE_LABELS[k]] as const)}
      />
      {kind !== 'standard' ? (
        <TextField
          label={isPercent(kind) ? 'Percent' : 'Amount (₹)'}
          inputMode="decimal"
          value={value}
          error={fieldError}
          onChange={(e) => setValue(e.target.value)}
        />
      ) : null}
      <TextField label="From" type="date" value={from} onChange={(e) => setFrom(e.target.value)} />
      <TextField
        label="Reason"
        required
        maxLength={500}
        value={reason}
        onChange={(e) => setReason(e.target.value)}
      />
      <div className="actions">
        <button type="submit" className="button" disabled={busy || reason.trim() === ''}>
          Save price
        </button>
      </div>
    </form>
  );
}

function LimitRow({
  row,
  busy,
  onSave,
}: {
  row: LimitDto;
  busy: boolean;
  onSave: (body: unknown) => Promise<boolean>;
}) {
  const [open, setOpen] = useState(false);
  const [mode, setMode] = useState<LimitMode>(
    !row.overridden ? 'plan' : row.value === null ? 'unlimited' : 'custom',
  );
  const [value, setValue] = useState(row.value === null ? '' : String(row.value));
  const [reason, setReason] = useState('');
  const show = (n: number | null) => (n === null ? 'Unlimited' : n.toLocaleString('en-IN'));
  const left = remainingText(row);

  async function save(e: FormEvent) {
    e.preventDefault();
    const ok = await onSave({
      limit: row.limit,
      mode,
      value: mode === 'custom' ? Number(value) : null,
      reason: reason.trim(),
    });
    if (ok) {
      setOpen(false);
      setReason('');
    }
  }

  return (
    <tr>
      <th scope="row">{LIMIT_LABELS[row.limit]}</th>
      <td data-label="Plan">{show(row.planValue)}</td>
      <td data-label="Applies">
        {show(row.value)}
        {row.overridden ? <span className="small muted"> · own ({row.reason})</span> : null}
      </td>
      <td data-label="In use">
        {row.used === null ? '—' : row.used.toLocaleString('en-IN')}
        {left ? <span className="small muted"> · {left}</span> : null}
      </td>
      <td data-label="">
        {open ? (
          <form
            className="limit-form"
            onSubmit={(e) => void save(e)}
            aria-label={LIMIT_LABELS[row.limit]}
          >
            <SelectField
              label="Set to"
              value={mode}
              onChange={(e) => setMode(e.target.value as LimitMode)}
              options={[
                ['plan', "The plan's value"],
                ['unlimited', 'Unlimited'],
                ['custom', 'A number'],
              ]}
            />
            {mode === 'custom' ? (
              <TextField
                label="Number"
                type="number"
                min={1}
                value={value}
                onChange={(e) => setValue(e.target.value)}
              />
            ) : null}
            <TextField
              label="Reason"
              required
              maxLength={500}
              value={reason}
              onChange={(e) => setReason(e.target.value)}
            />
            <div className="section__actions">
              <button type="submit" className="button" disabled={busy || reason.trim() === ''}>
                Save
              </button>
              <button
                type="button"
                className="button button--secondary"
                onClick={() => setOpen(false)}
              >
                Cancel
              </button>
            </div>
          </form>
        ) : (
          <button type="button" className="small" onClick={() => setOpen(true)}>
            Change
          </button>
        )}
      </td>
    </tr>
  );
}
