import {
  receiptRows,
  type BillDto,
  type GuestBillsDto,
  type OnlineCheckoutDto,
} from '@dinegrid/shared';
import { useCallback, useEffect, useRef, useState } from 'react';
import { getJson, sendJson } from './api';
import { Freshness } from './fresh';
import {
  billStatusText,
  checkoutOptions,
  confirmBody,
  loadCheckout,
  paymentsText,
  refundsText,
  type CheckoutSuccess,
} from './bills';
import { formatInr } from './menu';

/**
 * The table's bills once staff issue them, and paying online through the restaurant's own
 * Razorpay account (Task 4.5) when it has set one up. `version` changes when a live update
 * says something at the table changed (a bill issued or paid).
 */
export function BillsPanel({ version, themeColor }: { version: number; themeColor: string }) {
  const [data, setData] = useState<GuestBillsDto | null>(null);
  const [busy, setBusy] = useState<string | null>(null);
  const [notice, setNotice] = useState<{ kind: 'status' | 'alert'; text: string } | null>(null);

  const fresh = useRef(new Freshness()).current;
  const load = useCallback(
    async (signal?: AbortSignal) => {
      try {
        setData(await fresh.read(() => getJson<GuestBillsDto>('/guest/bills', signal)));
      } catch (e) {
        if (!signal?.aborted) setNotice({ kind: 'alert', text: message(e) });
      }
    },
    [fresh],
  );

  useEffect(() => {
    const controller = new AbortController();
    void load(controller.signal);
    return () => controller.abort();
  }, [load, version]);

  async function confirm(checkout: OnlineCheckoutDto, response: CheckoutSuccess) {
    setBusy(checkout.attemptId);
    setNotice({ kind: 'status', text: 'Checking the payment with Razorpay…' });
    try {
      const after = await sendJson<GuestBillsDto>(
        'POST',
        `/guest/online-payments/${encodeURIComponent(checkout.attemptId)}/confirm`,
        confirmBody(response),
      );
      fresh.changed();
      setData(after);
      setNotice({ kind: 'status', text: `Thank you. ${formatInr(checkout.amountMinor)} paid.` });
    } catch (e) {
      setNotice({ kind: 'alert', text: message(e) });
      await load();
    } finally {
      setBusy(null);
    }
  }

  async function pay(bill: BillDto) {
    if (!bill.id) return;
    setBusy(bill.id);
    setNotice(null);
    try {
      const [{ checkout }, Razorpay] = await Promise.all([
        sendJson<{ checkout: OnlineCheckoutDto }>(
          'POST',
          `/guest/bills/${encodeURIComponent(bill.id)}/online-payments`,
          {},
        ),
        loadCheckout(),
      ]);
      const rzp = new Razorpay(
        checkoutOptions(checkout, themeColor, {
          onSuccess: (response) => void confirm(checkout, response),
          onDismiss: () => {
            setBusy(null);
            void load();
          },
        }),
      );
      rzp.on('payment.failed', () =>
        setNotice({
          kind: 'alert',
          text: 'The payment did not go through. You can try again, or pay at the table.',
        }),
      );
      rzp.open();
    } catch (e) {
      setBusy(null);
      setNotice({ kind: 'alert', text: message(e) });
      await load();
    }
  }

  if (!data || data.bills.length === 0) {
    return notice?.kind === 'alert' ? <p role="alert">{notice.text}</p> : null;
  }
  const online = data.onlinePayment === 'available';
  return (
    <section className="bills" aria-labelledby="bills-title">
      <h2 id="bills-title">{data.bills.length === 1 ? 'Your bill' : 'Your bills'}</h2>
      <ul>
        {data.bills.map((bill) => {
          const payments = paymentsText(bill);
          const refunds = refundsText(bill);
          const due = bill.dueMinor > 0;
          return (
            <li key={bill.id} className={`bill bill--${bill.status}`}>
              <div className="bill__head">
                <strong>
                  {bill.documentKind === 'tax_invoice' ? 'Tax invoice' : 'Bill'}{' '}
                  {bill.invoice?.number}
                </strong>
                <span className="bill__total">{formatInr(bill.totals.totalMinor)}</span>
              </div>
              <p className="bill__status">{billStatusText(bill)}</p>
              {payments ? <p className="bill__payments">{payments}</p> : null}
              {refunds ? <p className="bill__payments">{refunds}</p> : null}
              <Receipt bill={bill} />
              {due && online ? (
                <button
                  type="button"
                  className="button button--primary"
                  disabled={busy !== null}
                  onClick={() => void pay(bill)}
                >
                  {busy === bill.id
                    ? 'Opening Razorpay…'
                    : `Pay ${formatInr(bill.dueMinor)} online`}
                </button>
              ) : due ? (
                <p className="bill__note">Please pay at the table or the counter.</p>
              ) : null}
            </li>
          );
        })}
      </ul>
      {notice ? (
        <p role={notice.kind} className={`bills__notice bills__notice--${notice.kind}`}>
          {notice.text}
        </p>
      ) : null}
    </section>
  );
}

function message(e: unknown): string {
  return e instanceof Error ? e.message : 'Something went wrong. Please try again.';
}

/**
 * The bill itemised, as printed by the restaurant (Task 4.8): "Print or save" opens the
 * phone's print dialog, which also saves a PDF; only this receipt is printed.
 */
function Receipt({ bill }: { bill: BillDto }) {
  const [open, setOpen] = useState(false);
  return (
    <div className={open ? 'receipt receipt--open' : 'receipt'}>
      <button type="button" className="button" aria-expanded={open} onClick={() => setOpen(!open)}>
        {open ? 'Hide receipt' : 'View receipt'}
      </button>
      {open ? (
        <div className="receipt__body">
          <p className="receipt__seller">
            <strong>{bill.seller.restaurantName}</strong>
            <br />
            {bill.seller.outletName}
            {bill.seller.gstin ? ` · GSTIN ${bill.seller.gstin}` : ''}
            <br />
            {bill.documentKind === 'tax_invoice' ? 'Tax invoice' : 'Bill'} {bill.invoice?.number}
            {bill.invoice ? ` · ${new Date(bill.invoice.issuedAt).toLocaleString('en-IN')}` : ''}
          </p>
          <table>
            <tbody>
              {bill.lines.map((l) => (
                <tr key={l.orderItemId}>
                  <td>
                    {l.quantity} × {l.description}
                  </td>
                  <td className="num">{formatInr(l.amountMinor)}</td>
                </tr>
              ))}
              {receiptRows(bill).map((r) => (
                <tr key={r.label} className={r.total ? 'receipt__total' : 'receipt__row'}>
                  <td>{r.label}</td>
                  <td className="num">
                    {r.amountMinor < 0 ? '−' : ''}
                    {formatInr(Math.abs(r.amountMinor))}
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
          <button type="button" className="button" onClick={() => window.print()}>
            Print or save
          </button>
        </div>
      ) : null}
    </div>
  );
}
