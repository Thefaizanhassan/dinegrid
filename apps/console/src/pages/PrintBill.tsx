import { PAYMENT_METHOD_LABELS, receiptRows, type BillDto } from '@dinegrid/shared';
import { Link, useParams, useSearchParams } from 'react-router';
import { UpiCode } from '../components/UpiCode';
import { Alert, LoadState } from '../components/ui';
import { api } from '../lib/api';
import { billTitle, customerText } from '../lib/bills';
import { formatDateTime, formatInr } from '../lib/format';
import { useLoad } from '../lib/hooks';
import { useSession } from '../lib/session';
import { useTitle } from '../lib/title';
import { useClearView } from '../components/Toast';

/** Paper sizes the print view lays out for. */
const SIZES = { a4: 'A4', '80mm': '80 mm roll' } as const;
type Size = keyof typeof SIZES;

/**
 * A bill, or one of its credit notes (`?note=<id>`), laid out to print (Task 4.8): A4 for a
 * printer, or an 80 mm roll for a thermal receipt printer (`?size=80mm`). Only the document
 * prints; the browser's print dialog also saves it as a PDF.
 */
export function PrintBillPage() {
  useClearView();
  const { id = '' } = useParams();
  const [params, setParams] = useSearchParams();
  const size: Size = params.get('size') === '80mm' ? '80mm' : 'a4';
  const noteId = params.get('note');
  const { active } = useSession();
  const data = useLoad(
    (signal) => api.get<{ bill: BillDto }>(`/tenant/bills/${id}`, signal),
    [id],
    { of: id },
  );
  const bill = data.data?.bill;
  const note = noteId ? bill?.creditNotes.find((n) => n.id === noteId) : undefined;

  useTitle(note ? `Credit note ${note.number}` : bill ? billTitle(bill) : 'Print bill');

  return (
    <>
      <style>{`@page { size: ${size === '80mm' ? '80mm auto' : 'A4'}; margin: ${size === '80mm' ? '3mm' : '14mm'}; }`}</style>
      <div className="no-print print-bar">
        <Link className="button" to="/bills">
          Back to bills
        </Link>
        <div className="radio-row" role="radiogroup" aria-label="Paper">
          {(Object.keys(SIZES) as Size[]).map((s) => (
            <label key={s} className="check">
              <input
                type="radio"
                name="paper"
                checked={size === s}
                onChange={() =>
                  setParams((p) => {
                    p.set('size', s);
                    return p;
                  })
                }
              />
              {SIZES[s]}
            </label>
          ))}
        </div>
        <button type="button" className="primary" disabled={!bill} onClick={() => window.print()}>
          Print
        </button>
      </div>
      <LoadState of={data} />
      {noteId && bill && !note ? <Alert>This credit note is not on this bill.</Alert> : null}
      {bill ? (
        <article className={`receipt receipt--${size}`} aria-label="Printable bill">
          <header className="receipt__head">
            {active?.logoUrl ? <img className="receipt__logo" src={active.logoUrl} alt="" /> : null}
            <strong className="receipt__name">{bill.seller.restaurantName}</strong>
            <span>{bill.seller.outletName}</span>
            {bill.seller.address ? <span>{bill.seller.address}</span> : null}
            {bill.seller.gstin ? <span>GSTIN {bill.seller.gstin}</span> : null}
          </header>

          {note ? (
            <>
              <h1 className="receipt__title">Credit note {note.number}</h1>
              <dl className="receipt__meta">
                <dt>Date</dt>
                <dd>{formatDateTime(note.issuedAt)}</dd>
                <dt>Against</dt>
                <dd>
                  {billTitle(bill)}, {formatDateTime(bill.invoice?.issuedAt)}
                </dd>
                <dt>Reason</dt>
                <dd>{note.reason}</dd>
              </dl>
              <table className="receipt__rows">
                <tbody>
                  <Row label="Taxable value" amount={note.taxableMinor} />
                  {note.cgstMinor > 0 ? <Row label="CGST" amount={note.cgstMinor} /> : null}
                  {note.sgstMinor > 0 ? <Row label="SGST" amount={note.sgstMinor} /> : null}
                  <Row label="Credit note total" amount={note.amountMinor} total />
                </tbody>
              </table>
            </>
          ) : (
            <>
              <h1 className="receipt__title">{billTitle(bill)}</h1>
              <dl className="receipt__meta">
                <dt>Date</dt>
                <dd>{formatDateTime(bill.invoice?.issuedAt)}</dd>
                <dt>Table</dt>
                <dd>{bill.table.code}</dd>
                {bill.customer ? (
                  <>
                    <dt>Customer</dt>
                    <dd>{customerText(bill.customer)}</dd>
                  </>
                ) : null}
                {bill.status === 'cancelled' ? (
                  <>
                    <dt>Status</dt>
                    <dd>Cancelled by credit notes</dd>
                  </>
                ) : null}
              </dl>
              <table className="receipt__lines">
                <thead>
                  <tr>
                    <th>Item</th>
                    <th className="num">Qty</th>
                    <th className="num">Rate</th>
                    <th className="num">Amount</th>
                  </tr>
                </thead>
                <tbody>
                  {bill.lines.map((l) => (
                    <tr key={l.orderItemId}>
                      <td>{l.description}</td>
                      <td className="num">{l.quantity}</td>
                      <td className="num">{formatInr(l.unitPriceMinor)}</td>
                      <td className="num">{formatInr(l.amountMinor)}</td>
                    </tr>
                  ))}
                </tbody>
              </table>
              <table className="receipt__rows">
                <tbody>
                  {receiptRows(bill).map((r) => (
                    <Row
                      key={r.label}
                      label={r.label}
                      amount={r.amountMinor}
                      total={r.total ?? false}
                    />
                  ))}
                </tbody>
              </table>
              {bill.payments.length > 0 ? (
                <p className="receipt__small">
                  Paid by{' '}
                  {bill.payments
                    .map(
                      (p) =>
                        `${PAYMENT_METHOD_LABELS[p.method]} ${formatInr(p.amountMinor)}` +
                        (p.refundedMinor > 0 ? ` (${formatInr(p.refundedMinor)} refunded)` : ''),
                    )
                    .join(', ')}
                </p>
              ) : null}
              {bill.creditNotes.length > 0 ? (
                <p className="receipt__small">
                  Credit notes:{' '}
                  {bill.creditNotes
                    .map((n) => `${n.number} (${formatInr(n.amountMinor)})`)
                    .join(', ')}
                </p>
              ) : null}
              {bill.serviceCharge.removed ? null : bill.totals.serviceChargeMinor > 0 ? (
                <p className="receipt__small">Service charge is voluntary.</p>
              ) : null}
              {bill.upi ? <UpiCode upi={bill.upi} size={size === '80mm' ? 170 : 150} /> : null}
            </>
          )}
          <footer className="receipt__foot">Thank you for dining with us</footer>
        </article>
      ) : null}
    </>
  );
}

function Row({ label, amount, total }: { label: string; amount: number; total?: boolean }) {
  return (
    <tr className={total ? 'receipt__total' : undefined}>
      <th scope="row">{label}</th>
      <td className="num">
        {amount < 0 ? '−' : ''}
        {formatInr(Math.abs(amount))}
      </td>
    </tr>
  );
}
