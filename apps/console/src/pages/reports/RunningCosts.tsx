import {
  RUNNING_COST_CATEGORIES,
  RUNNING_COST_LABELS,
  runningCostSchema,
  updateRunningCostSchema,
  type RunningCostCategory,
  type RunningCostDto,
} from '@dinegrid/shared';
import { useState, type FormEvent } from 'react';
import { Alert, Loading, Section, SelectField, TextField } from '../../components/ui';
import { api, errorMessage } from '../../lib/api';
import { formatInr, inputToMinor, minorToInput } from '../../lib/format';
import { useSubmit } from '../../lib/forms';
import { useLoad } from '../../lib/hooks';
import { groupLabel } from '../../lib/reports';
import type { Message } from '../inventory/shared';

type Outlet = { id: string; name: string };

/** What each outlet pays every month; only used to estimate operating profit (D-241). */
export function RunningCosts({ outlets }: { outlets: Outlet[] }) {
  const load = useLoad((signal) =>
    api.get<{ costs: RunningCostDto[] }>('/tenant/running-costs', signal).then((r) => r.costs),
  );
  const [editing, setEditing] = useState<RunningCostDto | 'new' | null>(null);
  const [message, setMessage] = useState<Message>(null);
  const nameOf = (id: string) => outlets.find((b) => b.id === id)?.name ?? '';

  function done(text: string) {
    setMessage({ kind: 'success', text });
    setEditing(null);
    load.refresh();
  }
  async function remove(c: RunningCostDto) {
    if (!window.confirm(`Remove ${c.name}? It also leaves the profit of past months.`)) return;
    try {
      await api.del(`/tenant/running-costs/${c.id}`);
      done(`${c.name} was removed.`);
    } catch (e) {
      setMessage({ kind: 'error', text: errorMessage(e) });
    }
  }

  return (
    <Section
      title="Running costs"
      description="What an outlet pays every month: rent, salaries, electricity. Shared out by day, they turn gross profit into an estimated operating profit. When an amount changes, set a last month on the old one and add the new one."
      actions={
        editing === null ? (
          <button type="button" className="primary" onClick={() => setEditing('new')}>
            Add a cost
          </button>
        ) : null
      }
    >
      {message ? <Alert kind={message.kind}>{message.text}</Alert> : null}
      {editing !== null ? (
        <CostForm
          key={editing === 'new' ? 'new' : editing.id}
          cost={editing === 'new' ? null : editing}
          outlets={outlets}
          onDone={done}
          onCancel={() => setEditing(null)}
        />
      ) : null}
      {load.loading && !load.data ? <Loading /> : null}
      {load.error ? <Alert>{load.error}</Alert> : null}
      {load.data?.length === 0 && editing === null ? (
        <p className="empty">No running costs yet.</p>
      ) : null}
      {load.data && load.data.length > 0 ? (
        <table className="table table--stack">
          <thead>
            <tr>
              <th>Cost</th>
              <th>Outlet</th>
              <th className="num">Per month</th>
              <th>Months</th>
              <th />
            </tr>
          </thead>
          <tbody>
            {load.data.map((c) => (
              <tr key={c.id}>
                <td>
                  <strong>{c.name}</strong>
                  <span className="small muted recipe-summary">
                    {RUNNING_COST_LABELS[c.category]}
                  </span>
                </td>
                <td>{nameOf(c.branchId)}</td>
                <td className="num">{formatInr(c.amountMinor)}</td>
                <td>
                  {c.toMonth
                    ? `${groupLabel(c.fromMonth, 'month')} to ${groupLabel(c.toMonth, 'month')}`
                    : `Since ${groupLabel(c.fromMonth, 'month')}`}
                </td>
                <td className="row-actions">
                  <button type="button" onClick={() => setEditing(c)}>
                    Edit
                  </button>
                  <button type="button" onClick={() => void remove(c)}>
                    Remove
                  </button>
                </td>
              </tr>
            ))}
          </tbody>
        </table>
      ) : null}
    </Section>
  );
}

function CostForm({
  cost,
  outlets,
  onDone,
  onCancel,
}: {
  cost: RunningCostDto | null;
  outlets: Outlet[];
  onDone: (message: string) => void;
  onCancel: () => void;
}) {
  const [form, setForm] = useState({
    branchId: cost?.branchId ?? (outlets.length === 1 ? (outlets[0]?.id ?? '') : ''),
    category: cost?.category ?? ('rent' as RunningCostCategory),
    name: cost?.name ?? '',
    amount: cost ? minorToInput(cost.amountMinor) : '',
    fromMonth: cost?.fromMonth ?? '',
    toMonth: cost?.toMonth ?? '',
  });
  const set = (patch: Partial<typeof form>) => setForm({ ...form, ...patch });
  const { busy, errors, message, submit } = useSubmit();

  async function save(e: FormEvent) {
    e.preventDefault();
    const body = {
      branchId: form.branchId,
      category: form.category,
      name: form.name,
      amountMinor: inputToMinor(form.amount) ?? NaN,
      fromMonth: form.fromMonth,
      toMonth: form.toMonth || null,
    };
    const ok = cost
      ? await submit(updateRunningCostSchema, { ...body, version: cost.version }, (input) =>
          api.put(`/tenant/running-costs/${cost.id}`, input),
        )
      : await submit(runningCostSchema, body, (input) => api.post('/tenant/running-costs', input));
    if (ok) onDone(cost ? 'The cost was saved.' : 'The cost was added.');
  }

  return (
    <form className="form-grid report-form" onSubmit={(e) => void save(e)} noValidate>
      <SelectField
        label="Outlet"
        value={form.branchId}
        error={errors.branchId ? 'Choose an outlet' : undefined}
        options={[['', 'Choose an outlet'], ...outlets.map((b) => [b.id, b.name] as const)]}
        onChange={(e) => set({ branchId: e.target.value })}
      />
      <SelectField
        label="Kind"
        value={form.category}
        options={RUNNING_COST_CATEGORIES.map((c) => [c, RUNNING_COST_LABELS[c]] as const)}
        onChange={(e) => set({ category: e.target.value as RunningCostCategory })}
      />
      <TextField
        label="Name"
        placeholder="Shop rent"
        value={form.name}
        error={errors.name}
        onChange={(e) => set({ name: e.target.value })}
      />
      <TextField
        label="Amount per month (₹)"
        inputMode="decimal"
        value={form.amount}
        error={errors.amountMinor}
        onChange={(e) => set({ amount: e.target.value })}
      />
      <TextField
        label="First month"
        type="month"
        value={form.fromMonth}
        error={errors.fromMonth}
        onChange={(e) => set({ fromMonth: e.target.value })}
      />
      <TextField
        label="Last month"
        type="month"
        value={form.toMonth}
        error={errors.toMonth}
        hint="Leave empty while it goes on"
        onChange={(e) => set({ toMonth: e.target.value })}
      />
      <div className="report-form__end">
        {message ? <Alert>{message}</Alert> : null}
        <button type="submit" className="primary" disabled={busy}>
          {cost ? 'Save' : 'Add cost'}
        </button>
        <button type="button" onClick={onCancel}>
          Cancel
        </button>
      </div>
    </form>
  );
}
