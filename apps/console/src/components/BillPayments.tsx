import {
  lineShares,
  PAYMENT_METHOD_LABELS,
  recordPaymentSchema,
  splitEqually,
  STAFF_PAYMENT_METHODS,
  type BillDto,
  type StaffPaymentMethod,
} from '@dinegrid/shared';
import { useEffect, useId, useMemo, useRef, useState } from 'react';
import { api } from '../lib/api';
import {
  changeToGive,
  newPaymentForm,
  paymentDetails,
  paymentInput,
  rupeesInput,
  type PaymentForm,
} from '../lib/bills';
import { formatDateTime, formatInr } from '../lib/format';
import { useSubmit } from '../lib/forms';
import { useSession } from '../lib/session';
import { Alert, TextField } from './ui';

const MAX_EQUAL_PARTS = 12;

/** "cash", "card payment", "UPI payment", as said after an amount. */
function methodWords(method: StaffPaymentMethod): string {
  return method === 'cash' ? 'cash' : method === 'card' ? 'card payment' : 'UPI payment';
}

/**
 * Payments of an issued bill (Tasks 4.4 and 4.6): what has been paid, and a form to take
 * the next payment by cash, card or UPI. A bill can be paid in parts: the whole amount
 * due, an equal share, or the share of the items someone had. The server refuses a
 * payment if someone else took one for the bill meanwhile.
 */
export function BillPayments({ bill, onPaid }: { bill: BillDto; onPaid: () => void }) {
  const { can } = useSession();
  const billId = bill.id;
  const [form, setForm] = useState<PaymentForm>(() => newPaymentForm(bill.dueMinor));
  const [done, setDone] = useState<string | null>(null);
  const { busy, errors, message, setMessage, submit } = useSubmit();
  // One key per attempt: pressing again after a lost answer records the payment once.
  const attemptKey = useRef<string | null>(null);
  const formId = useId();
  const shownDue = useRef(bill.dueMinor);
  useEffect(() => {
    // What is due changed (a credit note, a payment elsewhere): an untouched amount follows.
    if (shownDue.current === bill.dueMinor) return;
    const before = rupeesInput(shownDue.current);
    shownDue.current = bill.dueMinor;
    setForm((f) => (f.amount === before ? { ...f, amount: rupeesInput(bill.dueMinor) } : f));
  }, [bill.dueMinor]);

  function change(next: Partial<PaymentForm>) {
    setForm((f) => ({ ...f, ...next }));
    attemptKey.current = null;
    setDone(null);
  }

  async function record() {
    if (!billId) return;
    setDone(null);
    attemptKey.current ??= crypto.randomUUID();
    const key = attemptKey.current;
    const body = paymentInput(form, bill.dueMinor);
    const result = await submit(recordPaymentSchema, body, (parsed) =>
      api.post<{ bill: BillDto }>(`/tenant/bills/${billId}/payments`, parsed, {
        'Idempotency-Key': key,
      }),
    );
    attemptKey.current = null;
    if (!result) {
      // Refused: another payment may have been taken. Show the bill as it is now.
      onPaid();
      return;
    }
    const after = result.bill;
    const changeMinor = body.method === 'cash' ? body.tenderedMinor - body.amountMinor : 0;
    const what = `${formatInr(body.amountMinor)} ${methodWords(body.method)} recorded.`;
    setDone(
      [
        what,
        changeMinor > 0 ? `Give ${formatInr(changeMinor)} change.` : null,
        after.dueMinor === 0
          ? 'The bill is paid in full.'
          : `${formatInr(after.dueMinor)} is still due.`,
      ]
        .filter(Boolean)
        .join(' '),
    );
    setForm(newPaymentForm(after.dueMinor));
    onPaid();
  }

  const canTake = can('payment.cash') && bill.dueMinor > 0 && billId !== null;
  const heldOnline =
    bill.dueMinor > 0 && bill.onlinePaymentUntil !== null && bill.onlinePaymentUntil > Date.now();
  const changeMinor = changeToGive(form);
  const amountShown = paymentInput(form, bill.dueMinor).amountMinor;

  return (
    <div className="bill-payments">
      {bill.payments.length > 0 ? (
        <table className="table bill-payments__list">
          <caption className="visually-hidden">Payments</caption>
          <thead>
            <tr>
              <th>Payment</th>
              <th>Paid by</th>
              <th>Taken</th>
              <th className="num">Amount</th>
            </tr>
          </thead>
          <tbody>
            {bill.payments.map((p) => (
              <tr key={p.id}>
                <td>{paymentDetails(p)}</td>
                <td>{p.payerLabel ?? '—'}</td>
                <td className="small">
                  {formatDateTime(p.receivedAt)}
                  {p.receivedBy ? ` · ${p.receivedBy.displayName}` : ''}
                </td>
                <td className="num">
                  {formatInr(p.amountMinor)}
                  {p.refundedMinor > 0 ? (
                    <div className="small muted">{formatInr(p.refundedMinor)} refunded</div>
                  ) : null}
                </td>
              </tr>
            ))}
          </tbody>
        </table>
      ) : null}
      <p className="bill-payments__due">
        {bill.dueMinor > 0 ? (
          <>
            <strong>Due {formatInr(bill.dueMinor)}</strong>
            {bill.paidMinor - bill.refundedMinor > 0 ? (
              <span className="small muted">
                {' '}
                · {formatInr(bill.paidMinor - bill.refundedMinor)} paid
              </span>
            ) : null}
            {bill.creditedMinor > 0 ? (
              <span className="small muted">
                {' '}
                · {formatInr(bill.creditedMinor)} in credit notes
              </span>
            ) : null}
          </>
        ) : bill.status === 'cancelled' ? (
          <strong>Cancelled with credit notes · nothing is due</strong>
        ) : (
          <strong>Paid</strong>
        )}
      </p>
      {done ? <Alert kind="success">{done}</Alert> : null}
      {heldOnline ? (
        <Alert kind="info">
          A guest is paying this bill online. Take payment here only if they stop: the hold ends at{' '}
          {formatDateTime(bill.onlinePaymentUntil)}.
        </Alert>
      ) : null}

      {canTake ? (
        <form
          className="bill-payments__form"
          aria-label={`Take payment for ${bill.invoice?.number ?? 'the bill'}`}
          onSubmit={(e) => {
            e.preventDefault();
            setMessage(null);
            void record();
          }}
        >
          <fieldset disabled={busy}>
            <legend>Take payment</legend>
            <div className="radio-row" role="radiogroup" aria-label="Payment method">
              {STAFF_PAYMENT_METHODS.map((m) => (
                <label key={m} className="check">
                  <input
                    type="radio"
                    name={`${formId}-method`}
                    checked={form.method === m}
                    onChange={() => change({ method: m })}
                  />
                  {PAYMENT_METHOD_LABELS[m]}
                </label>
              ))}
            </div>
            <SplitHelper
              bill={bill}
              onUse={(amountMinor, payer) =>
                change({ amount: rupeesInput(amountMinor), payer, tendered: '' })
              }
            />
            <div className="form-grid">
              <TextField
                label="Amount (₹)"
                inputMode="numeric"
                value={form.amount}
                error={errors.amountMinor}
                hint={`Up to ${formatInr(bill.dueMinor)}`}
                onChange={(e) => change({ amount: e.target.value })}
              />
              {form.method === 'cash' ? (
                <TextField
                  label="Cash received (₹)"
                  inputMode="numeric"
                  value={form.tendered}
                  error={errors.tenderedMinor}
                  hint={
                    changeMinor !== null
                      ? `Change to give: ${formatInr(changeMinor)}`
                      : 'Leave empty if the exact amount was handed over'
                  }
                  onChange={(e) => change({ tendered: e.target.value })}
                />
              ) : (
                <TextField
                  label={
                    form.method === 'card' ? 'Approval code or last 4 digits' : 'UPI reference'
                  }
                  value={form.reference}
                  maxLength={40}
                  autoComplete="off"
                  error={errors.reference}
                  hint={
                    form.method === 'card'
                      ? 'From the card machine slip. Never the card number.'
                      : 'The 12-digit UTR or transaction ID shown in the payment app'
                  }
                  onChange={(e) => change({ reference: e.target.value })}
                />
              )}
              <TextField
                label="Paid by (optional)"
                value={form.payer}
                maxLength={40}
                error={errors.payerLabel}
                hint="When the bill is split, who paid this part"
                onChange={(e) => change({ payer: e.target.value })}
              />
            </div>
            {message ? <Alert>{message}</Alert> : null}
            <button type="submit" className="primary">
              {busy
                ? 'Recording…'
                : Number.isInteger(amountShown) && amountShown > 0
                  ? `Record ${formatInr(amountShown)} ${methodWords(form.method)}`
                  : 'Record payment'}
            </button>
          </fieldset>
        </form>
      ) : bill.dueMinor > 0 && !can('payment.cash') ? (
        <p className="small muted">Payment is taken at the counter.</p>
      ) : null}
    </div>
  );
}

/**
 * Splitting the bill: equal shares of what is due, or the share of chosen items (each
 * item's part of the total, with its GST, discount and service charge). Choosing a share
 * fills in the amount; nothing is recorded until the payment is.
 */
function SplitHelper({
  bill,
  onUse,
}: {
  bill: BillDto;
  onUse: (amountMinor: number, payer: string) => void;
}) {
  const [parts, setParts] = useState(2);
  const [ticked, setTicked] = useState<ReadonlySet<string>>(new Set());
  const shares = useMemo(() => lineShares(bill.lines, bill.totals.totalMinor), [bill]);
  const equal = splitEqually(bill.dueMinor, parts);
  const itemsMinor = [...ticked].reduce((sum, id) => sum + (shares.get(id) ?? 0), 0);
  const itemsUsable = Math.min(itemsMinor, bill.dueMinor);

  return (
    <details className="split">
      <summary>Split the bill</summary>
      <div className="split__body">
        <div className="split__equal">
          <label className="field__label" htmlFor={`split-parts-${bill.id}`}>
            Equally between
          </label>
          <select
            id={`split-parts-${bill.id}`}
            value={parts}
            onChange={(e) => setParts(Number(e.target.value))}
          >
            {Array.from({ length: MAX_EQUAL_PARTS - 1 }, (_, i) => i + 2).map((n) => (
              <option key={n} value={n}>
                {n} people
              </option>
            ))}
          </select>
          <ul className="split__shares">
            {equal.map((amount, i) => (
              <li key={i}>
                <button
                  type="button"
                  disabled={amount === 0}
                  onClick={() => onUse(amount, `Share ${i + 1} of ${parts}`)}
                >
                  Share {i + 1}: {formatInr(amount)}
                </button>
              </li>
            ))}
          </ul>
        </div>
        <fieldset className="split__items">
          <legend>By items</legend>
          {bill.lines.map((l) => (
            <label key={l.orderItemId} className="check">
              <input
                type="checkbox"
                checked={ticked.has(l.orderItemId)}
                onChange={(e) =>
                  setTicked((prev) => {
                    const next = new Set(prev);
                    if (e.target.checked) next.add(l.orderItemId);
                    else next.delete(l.orderItemId);
                    return next;
                  })
                }
              />
              <span>
                {l.quantity} × {l.description}
              </span>
              <span className="num">{formatInr(shares.get(l.orderItemId) ?? 0)}</span>
            </label>
          ))}
          <button
            type="button"
            disabled={itemsUsable === 0}
            onClick={() => {
              onUse(itemsUsable, '');
              setTicked(new Set());
            }}
          >
            {itemsMinor > bill.dueMinor
              ? `Use ${formatInr(itemsUsable)} (all that is due)`
              : `Use ${formatInr(itemsUsable)} for the ticked items`}
          </button>
          <p className="small muted">
            Each item’s share includes its part of the GST, discount and service charge.
          </p>
        </fieldset>
      </div>
    </details>
  );
}
