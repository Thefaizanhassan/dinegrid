import {
  creditNoteSchema,
  PAYMENT_METHOD_LABELS,
  refundPaymentSchema,
  refundUnappliedSchema,
  REFUND_STATUS_LABELS,
  type BillDto,
  type RefundDto,
} from '@dinegrid/shared';
import { useState } from 'react';
import { Link } from 'react-router';
import { api } from '../lib/api';
import { refundableOf, rupeesInput } from '../lib/bills';
import { formatDateTime, formatInr, inputToMinor } from '../lib/format';
import { useSubmit } from '../lib/forms';
import { useSession } from '../lib/session';
import { Alert, SelectField, TextField } from './ui';

const BADGE: Record<RefundDto['status'], string> = {
  processed: 'active',
  pending: 'pending',
  failed: 'expired',
};

/**
 * Credit notes and refunds of an issued bill (Task 4.7): what was taken off it and given
 * back, and, for those who may approve refunds, the forms to do it. A credit note lowers
 * what is due on a bill not yet paid in full; a refund gives back part of a payment and
 * issues the credit note with it. Online payments are refunded through Razorpay.
 */
export function BillRefunds({ bill, onChanged }: { bill: BillDto; onChanged: () => void }) {
  const { can } = useSession();
  const approve = can('refund.approve');
  const [done, setDone] = useState<string | null>(null);
  const refundable = bill.payments
    .map((p) => ({ payment: p, refundableMinor: refundableOf(p) }))
    .filter((p) => p.refundableMinor > 0);
  const nothingToShow =
    bill.creditNotes.length === 0 &&
    bill.refunds.length === 0 &&
    bill.unappliedOnline.length === 0 &&
    (!approve || (bill.dueMinor === 0 && refundable.length === 0));
  if (nothingToShow || bill.id === null) return null;

  function changed(message: string) {
    setDone(message);
    onChanged();
  }

  const paymentRefunds = bill.refunds.filter((r) => r.paymentId !== null);
  return (
    <div className="bill-refunds">
      {bill.creditNotes.length > 0 ? (
        <div>
          <p className="bill-refunds__title">Credit notes</p>
          <table className="table bill-refunds__list">
            <caption className="visually-hidden">Credit notes</caption>
            <thead>
              <tr>
                <th>Number</th>
                <th>Reason</th>
                <th className="num">Amount</th>
              </tr>
            </thead>
            <tbody>
              {bill.creditNotes.map((n) => (
                <tr key={n.id}>
                  <td>
                    {n.number}
                    <div className="small">
                      <Link to={`/bills/${bill.id}/print?note=${n.id}`}>Print</Link>
                    </div>
                  </td>
                  <td>
                    {n.reason}
                    <div className="small muted">
                      {formatDateTime(n.issuedAt)}
                      {n.issuedBy ? ` · ${n.issuedBy.displayName}` : ''}
                    </div>
                  </td>
                  <td className="num">−{formatInr(n.amountMinor)}</td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      ) : null}

      {paymentRefunds.length > 0 ? (
        <div>
          <p className="bill-refunds__title">Refunds</p>
          <table className="table bill-refunds__list">
            <caption className="visually-hidden">Refunds</caption>
            <thead>
              <tr>
                <th>Refund</th>
                <th>Status</th>
                <th className="num">Amount</th>
              </tr>
            </thead>
            <tbody>
              {paymentRefunds.map((r) => (
                <RefundRow key={r.id} refund={r} canRetry={approve} onChanged={changed} />
              ))}
            </tbody>
          </table>
        </div>
      ) : null}

      {bill.unappliedOnline.map((o) => (
        <div key={o.id} className="bill-refunds__unapplied">
          <p>
            <strong>{formatInr(o.amountMinor)} paid online</strong> on{' '}
            {formatDateTime(o.receivedAt)} after the bill was already paid
            {o.providerPaymentId ? ` (${o.providerPaymentId})` : ''}.
          </p>
          {o.refund && o.refund.status !== 'failed' ? (
            <p className="small">
              <span className={`badge badge--${BADGE[o.refund.status]}`}>
                {REFUND_STATUS_LABELS[o.refund.status]}
              </span>{' '}
              {o.refund.reference ? `Razorpay refund ${o.refund.reference}` : null}
              {o.refund.status === 'pending' && approve ? (
                <RetryButton refundId={o.refund.id} onChanged={changed} />
              ) : null}
            </p>
          ) : approve ? (
            <RefundUnappliedForm
              gatewayOrderId={o.id}
              amountMinor={o.amountMinor}
              failed={o.refund?.status === 'failed'}
              onDone={changed}
            />
          ) : (
            <p className="small muted">A manager can refund it to the guest.</p>
          )}
        </div>
      ))}

      {done ? <Alert kind="success">{done}</Alert> : null}

      {approve && bill.status === 'issued' && bill.dueMinor > 0 ? (
        <CreditNoteForm key={bill.dueMinor} bill={bill} onDone={changed} />
      ) : null}
      {approve && refundable.length > 0 ? (
        <RefundForm
          key={refundable.map((r) => `${r.payment.id}:${r.refundableMinor}`).join()}
          bill={bill}
          refundable={refundable}
          onDone={changed}
        />
      ) : null}
    </div>
  );
}

function RefundRow({
  refund: r,
  canRetry,
  onChanged,
}: {
  refund: RefundDto;
  canRetry: boolean;
  onChanged: (message: string) => void;
}) {
  return (
    <tr>
      <td>
        {PAYMENT_METHOD_LABELS[r.method]}
        {r.reference ? ` · ${r.reference}` : ''}
        <div className="small muted">
          {r.reason}
          {r.creditNoteNumber ? ` · credit note ${r.creditNoteNumber}` : ''}
          <br />
          {formatDateTime(r.createdAt)}
          {r.createdBy ? ` · ${r.createdBy.displayName}` : ''}
        </div>
      </td>
      <td>
        <span className={`badge badge--${BADGE[r.status]}`}>{REFUND_STATUS_LABELS[r.status]}</span>
        {r.status === 'pending' && canRetry ? (
          <RetryButton refundId={r.id} onChanged={onChanged} />
        ) : null}
      </td>
      <td className="num">−{formatInr(r.amountMinor)}</td>
    </tr>
  );
}

/** Finishes an online refund whose answer from Razorpay was lost. */
function RetryButton({
  refundId,
  onChanged,
}: {
  refundId: string;
  onChanged: (message: string) => void;
}) {
  const { busy, message, submit } = useSubmit();
  return (
    <>
      {' '}
      <button
        type="button"
        className="small"
        disabled={busy}
        onClick={() => {
          void submit(null, null, () =>
            api.post<{ bill: BillDto }>(`/tenant/refunds/${refundId}/retry`, {}),
          ).then((r) => {
            if (r) onChanged('The refund is finished.');
          });
        }}
      >
        {busy ? 'Trying…' : 'Try again'}
      </button>
      {message ? <span className="field__error"> {message}</span> : null}
    </>
  );
}

function CreditNoteForm({ bill, onDone }: { bill: BillDto; onDone: (m: string) => void }) {
  const [amount, setAmount] = useState('');
  const [reason, setReason] = useState('');
  const { busy, errors, message, submit } = useSubmit();
  const amountMinor = inputToMinor(amount) ?? Number.NaN;

  async function send() {
    const result = await submit(
      creditNoteSchema,
      { amountMinor, reason, expectedDueMinor: bill.dueMinor },
      (parsed) => api.post<{ bill: BillDto }>(`/tenant/bills/${bill.id}/credit-notes`, parsed),
    );
    if (!result) {
      onDone('');
      return;
    }
    const note = result.bill.creditNotes.at(-1);
    setAmount('');
    setReason('');
    onDone(
      `Credit note ${note?.number ?? ''} issued for ${formatInr(amountMinor)}. ` +
        (result.bill.status === 'cancelled'
          ? 'The bill is cancelled: nothing is due.'
          : `${formatInr(result.bill.dueMinor)} is due now.`),
    );
  }

  return (
    <details className="bill-refunds__form">
      <summary>Take an amount off this bill</summary>
      <form
        onSubmit={(e) => {
          e.preventDefault();
          void send();
        }}
      >
        <fieldset disabled={busy}>
          <legend className="visually-hidden">Credit note</legend>
          <p className="small muted">
            Issues a credit note in the outlet’s own series. Taking off all that is due cancels the
            bill.
          </p>
          <div className="form-grid">
            <TextField
              label="Amount (₹)"
              inputMode="numeric"
              value={amount}
              error={errors.amountMinor}
              hint={`Up to ${formatInr(bill.dueMinor)}`}
              onChange={(e) => setAmount(e.target.value)}
            />
            <TextField
              label="Reason"
              value={reason}
              maxLength={200}
              error={errors.reason}
              hint="Printed on the credit note, e.g. “Dish sent back”"
              onChange={(e) => setReason(e.target.value)}
            />
          </div>
          {message ? <Alert>{message}</Alert> : null}
          <button type="submit">
            {busy
              ? 'Issuing…'
              : Number.isInteger(amountMinor) && amountMinor > 0
                ? `Issue credit note for ${formatInr(amountMinor)}`
                : 'Issue credit note'}
          </button>
        </fieldset>
      </form>
    </details>
  );
}

function RefundForm({
  bill,
  refundable,
  onDone,
}: {
  bill: BillDto;
  refundable: { payment: BillDto['payments'][number]; refundableMinor: number }[];
  onDone: (m: string) => void;
}) {
  const [paymentId, setPaymentId] = useState(refundable[0]?.payment.id ?? '');
  const chosen = refundable.find((p) => p.payment.id === paymentId) ?? refundable[0];
  const [amount, setAmount] = useState(() => rupeesInput(chosen?.refundableMinor ?? 0));
  const [reason, setReason] = useState('');
  const [reference, setReference] = useState('');
  const { busy, errors, message, submit } = useSubmit();
  if (!chosen) return null;
  const method = chosen.payment.method;
  const amountMinor = inputToMinor(amount) ?? Number.NaN;

  async function send() {
    if (!chosen) return;
    const result = await submit(
      refundPaymentSchema,
      {
        paymentId: chosen.payment.id,
        amountMinor,
        reason,
        reference: method === 'card' || method === 'upi' ? reference.trim() || null : null,
        expectedRefundableMinor: chosen.refundableMinor,
      },
      (parsed) => api.post<{ bill: BillDto }>(`/tenant/bills/${bill.id}/refunds`, parsed),
    );
    if (!result) {
      onDone('');
      return;
    }
    setReason('');
    setReference('');
    onDone(
      method === 'online'
        ? `Razorpay is refunding ${formatInr(amountMinor)} to the guest’s account.`
        : method === 'cash'
          ? `Refund of ${formatInr(amountMinor)} recorded. Hand the cash back to the guest.`
          : `Refund of ${formatInr(amountMinor)} recorded.`,
    );
  }

  return (
    <details className="bill-refunds__form">
      <summary>Refund a payment</summary>
      <form
        onSubmit={(e) => {
          e.preventDefault();
          void send();
        }}
      >
        <fieldset disabled={busy}>
          <legend className="visually-hidden">Refund</legend>
          <p className="small muted">
            {method === 'online'
              ? 'Razorpay sends the money back to the guest with the restaurant’s keys.'
              : method === 'cash'
                ? 'Give the cash back from the drawer, then record it here.'
                : 'Reverse it on the card machine or in the bank app first, then record it here.'}{' '}
            A credit note for the same amount is issued with it.
          </p>
          <div className="form-grid">
            <SelectField
              label="Payment"
              value={chosen.payment.id}
              options={refundable.map(({ payment: p, refundableMinor }) => [
                p.id,
                `${PAYMENT_METHOD_LABELS[p.method]} ${formatInr(p.amountMinor)} · ${formatDateTime(p.receivedAt)}` +
                  (refundableMinor < p.amountMinor ? ` (${formatInr(refundableMinor)} left)` : ''),
              ])}
              onChange={(e) => {
                setPaymentId(e.target.value);
                const next = refundable.find((p) => p.payment.id === e.target.value);
                setAmount(rupeesInput(next?.refundableMinor ?? 0));
              }}
            />
            <TextField
              label="Amount (₹)"
              inputMode="numeric"
              value={amount}
              error={errors.amountMinor}
              hint={`Up to ${formatInr(chosen.refundableMinor)}`}
              onChange={(e) => setAmount(e.target.value)}
            />
            <TextField
              label="Reason"
              value={reason}
              maxLength={200}
              error={errors.reason}
              hint="Printed on the credit note"
              onChange={(e) => setReason(e.target.value)}
            />
            {method === 'card' || method === 'upi' ? (
              <TextField
                label="Reversal reference (optional)"
                value={reference}
                maxLength={40}
                autoComplete="off"
                error={errors.reference}
                hint={method === 'card' ? 'From the void or refund slip' : 'The refund’s UTR'}
                onChange={(e) => setReference(e.target.value)}
              />
            ) : null}
          </div>
          {message ? <Alert>{message}</Alert> : null}
          <button type="submit" className="danger">
            {busy
              ? 'Refunding…'
              : Number.isInteger(amountMinor) && amountMinor > 0
                ? `Refund ${formatInr(amountMinor)}`
                : 'Refund'}
          </button>
        </fieldset>
      </form>
    </details>
  );
}

function RefundUnappliedForm({
  gatewayOrderId,
  amountMinor,
  failed,
  onDone,
}: {
  gatewayOrderId: string;
  amountMinor: number;
  failed: boolean;
  onDone: (m: string) => void;
}) {
  const [reason, setReason] = useState('Paid twice');
  const { busy, errors, message, submit } = useSubmit();
  return (
    <form
      className="bill-refunds__inline"
      onSubmit={(e) => {
        e.preventDefault();
        void submit(refundUnappliedSchema, { reason }, (parsed) =>
          api.post<{ bill: BillDto }>(`/tenant/online-payments/${gatewayOrderId}/refund`, parsed),
        ).then((r) =>
          onDone(r ? `Razorpay is refunding ${formatInr(amountMinor)} to the guest.` : ''),
        );
      }}
    >
      {failed ? <p className="small">The last refund was refused by Razorpay.</p> : null}
      <TextField
        label="Reason"
        value={reason}
        maxLength={200}
        error={errors.reason}
        onChange={(e) => setReason(e.target.value)}
      />
      {message ? <Alert>{message}</Alert> : null}
      <button type="submit" className="danger" disabled={busy}>
        {busy ? 'Refunding…' : `Refund ${formatInr(amountMinor)} online`}
      </button>
    </form>
  );
}
