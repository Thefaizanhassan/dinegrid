import {
  formatQuantity,
  parseQuantity,
  quantityInput,
  STOCK_REASON_MAX_LENGTH,
  UNIT_LABELS,
  type BranchDto,
  type StockLineDto,
} from '@dinegrid/shared';
import { useState } from 'react';
import { Alert, SelectField, TextField } from '../../components/ui';
import { api, errorMessage } from '../../lib/api';
import { fieldErrors } from '../../lib/forms';
import { useRequestId } from './shared';

const CHANGES = [
  ['wastage', 'Wasted'],
  ['add', 'Add to stock'],
  ['remove', 'Take from stock'],
] as const;
type Change = (typeof CHANGES)[number][0];

/** Wastage or an adjustment of one ingredient, always with the reason (Task 5.4). */
export function ChangeForm({
  branch,
  line,
  onCancel,
  onDone,
}: {
  branch: BranchDto;
  line: StockLineDto;
  onCancel: () => void;
  onDone: (text: string) => void;
}) {
  const { unit, name, id } = line.ingredient;
  const requestId = useRequestId();
  const [change, setChange] = useState<Change>('wastage');
  const [quantity, setQuantity] = useState('');
  const [reason, setReason] = useState('');
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);

  async function save() {
    setError(null);
    const typed = parseQuantity(quantity, unit);
    if (typed === null || typed <= 0) {
      return setError(`Type how much, in ${UNIT_LABELS[unit].large}, above zero.`);
    }
    setBusy(true);
    try {
      const { line: after } = await api.post<{ line: StockLineDto }>(
        `/tenant/branches/${branch.id}/stock/${id}/changes`,
        {
          requestId,
          kind: change === 'wastage' ? 'wastage' : 'adjustment',
          quantity: change === 'remove' ? -typed : typed,
          reason: reason.trim(),
        },
      );
      onDone(`${name}: ${formatQuantity(after.quantity, unit)} in stock now.`);
    } catch (e) {
      setError(Object.values(fieldErrors(e))[0] ?? errorMessage(e));
      setBusy(false);
    }
  }

  return (
    <form
      className="inline-form"
      aria-label={`Waste or adjust ${name}`}
      onSubmit={(e) => {
        e.preventDefault();
        void save();
      }}
    >
      <SelectField
        label="What happened"
        value={change}
        options={CHANGES}
        onChange={(e) => setChange(e.target.value as Change)}
      />
      <TextField
        label={`Quantity (${UNIT_LABELS[unit].large})`}
        inputMode="decimal"
        value={quantity}
        required
        autoFocus
        onChange={(e) => setQuantity(e.target.value)}
      />
      <TextField
        label="Reason"
        value={reason}
        required
        maxLength={STOCK_REASON_MAX_LENGTH}
        placeholder="Spoiled, spilt, lent to another outlet…"
        onChange={(e) => setReason(e.target.value)}
      />
      <button type="submit" className="primary" disabled={busy}>
        {busy ? 'Saving…' : 'Save'}
      </button>
      <button type="button" onClick={onCancel}>
        Cancel
      </button>
      {error ? <Alert>{error}</Alert> : null}
    </form>
  );
}

/**
 * A stock count (Task 5.4): type what is on the shelf for as many ingredients as were
 * counted; empty ones are left alone. The difference from the ledger shows as it is typed.
 */
export function CountForm({
  branch,
  lines,
  onCancel,
  onDone,
}: {
  branch: BranchDto;
  lines: StockLineDto[];
  onCancel: () => void;
  onDone: (text: string) => void;
}) {
  const requestId = useRequestId();
  const [typed, setTyped] = useState<Record<string, string>>({});
  const [reason, setReason] = useState('');
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const counted = lines.filter((l) => (typed[l.ingredient.id] ?? '').trim() !== '');

  async function save() {
    setError(null);
    const body: { ingredientId: string; quantity: number }[] = [];
    for (const { ingredient: i } of counted) {
      const quantity = parseQuantity(typed[i.id] ?? '', i.unit);
      if (quantity === null || quantity < 0) {
        return setError(`${i.name}: type what you counted in ${UNIT_LABELS[i.unit].large}.`);
      }
      body.push({ ingredientId: i.id, quantity });
    }
    setBusy(true);
    try {
      await api.post(`/tenant/branches/${branch.id}/stock/counts`, {
        requestId,
        reason: reason.trim() || null,
        lines: body,
      });
      onDone(`Count saved for ${body.length} ${body.length === 1 ? 'ingredient' : 'ingredients'}.`);
    } catch (e) {
      setError(Object.values(fieldErrors(e))[0] ?? errorMessage(e));
      setBusy(false);
    }
  }

  return (
    <form
      aria-label="Stock count"
      onSubmit={(e) => {
        e.preventDefault();
        void save();
      }}
    >
      <p className="small muted">
        Type what is on the shelf now. Leave empty what you did not count. Orders confirmed while
        you count are already taken out, so count when the kitchen is quiet.
      </p>
      <table className="table table--stack">
        <thead>
          <tr>
            <th>Ingredient</th>
            <th className="num">Should be</th>
            <th>Counted</th>
            <th className="num">Difference</th>
          </tr>
        </thead>
        <tbody>
          {lines.map(({ ingredient: i, quantity }) => {
            const text = typed[i.id] ?? '';
            const value = text.trim() === '' ? null : parseQuantity(text, i.unit);
            const difference = value === null ? null : value - quantity;
            return (
              <tr key={i.id}>
                <td>
                  <strong>{i.name}</strong>
                </td>
                <td className="num">{formatQuantity(quantity, i.unit)}</td>
                <td>
                  <TextField
                    label={`${i.name} counted (${UNIT_LABELS[i.unit].large})`}
                    inputMode="decimal"
                    value={text}
                    placeholder={quantityInput(Math.max(quantity, 0), i.unit)}
                    onChange={(e) => setTyped((t) => ({ ...t, [i.id]: e.target.value }))}
                  />
                </td>
                <td className="num">
                  {difference === null
                    ? '—'
                    : `${difference > 0 ? '+' : ''}${formatQuantity(difference, i.unit)}`}
                </td>
              </tr>
            );
          })}
        </tbody>
      </table>
      <div className="inline-form">
        <TextField
          label="Note (optional)"
          value={reason}
          maxLength={STOCK_REASON_MAX_LENGTH}
          onChange={(e) => setReason(e.target.value)}
        />
        <button type="submit" className="primary" disabled={busy || counted.length === 0}>
          {busy ? 'Saving…' : 'Save count'}
        </button>
        <button type="button" onClick={onCancel}>
          Cancel
        </button>
        {error ? <Alert>{error}</Alert> : null}
      </div>
    </form>
  );
}
