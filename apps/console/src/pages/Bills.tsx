import {
  bpsToPercent,
  issueBillSchema,
  PAYMENT_METHOD_LABELS,
  PAYMENT_METHODS,
  type BillDto,
  type BillOfferDto,
  type BillTotals,
  type BranchBillingDto,
  type RealtimeEventType,
  type SessionBillingDto,
} from '@dinegrid/shared';
import { useCallback, useMemo, useRef, useState } from 'react';
import { Link, useSearchParams } from 'react-router';
import { BillOffers, EMPTY_OFFER, offerPending, type OfferForm } from '../components/BillOffers';
import { BillHistory } from '../components/BillHistory';
import { BillPayments } from '../components/BillPayments';
import { BillRefunds } from '../components/BillRefunds';
import { useOutlet } from '../components/OutletPicker';
import { UpiCode } from '../components/UpiCode';
import { Alert, PageHeader, TextField, LoadState } from '../components/ui';
import { api } from '../lib/api';
import {
  billTitle,
  customerText,
  discountInput,
  NO_DISCOUNT,
  NO_OFFER,
  preparedBill,
  billStatusLabel,
  taxLines,
  type DiscountForm,
} from '../lib/bills';
import { formatDateTime, formatInr } from '../lib/format';
import { useSubmit } from '../lib/forms';
import { useLoad } from '../lib/hooks';
import { LiveStatus, useBranchEvents } from '../lib/realtime';
import { useSession } from '../lib/session';

/** Anything that changes what a table owes or has still to be billed. */
const LIVE_EVENTS: readonly RealtimeEventType[] = [
  'order.placed',
  'order.confirmed',
  'order.rejected',
  'table.updated',
  'dining.closed',
];

/**
 * Bills (Tasks 4.2 to 4.4 and 4.6): the outlet's tables with something to bill or collect,
 * and a table's bill. Staff prepare the bill (a discount with a reason, or the service
 * charge taken off at the guest's request) and issue it; the server prices it again, gives
 * it the next invoice number and refuses it if it differs from what was shown here. Then
 * they take payment, whole or in parts, by cash, card or UPI.
 */
export function BillsPage() {
  const { branch, picker } = useOutlet();
  const { can } = useSession();
  const [params, setParams] = useSearchParams();
  const sessionId = params.get('session') ?? '';
  const data = useLoad(
    async (signal) =>
      branch
        ? await api.get<BranchBillingDto>(`/tenant/branches/${branch.id}/billing`, signal)
        : null,
    [branch?.id],
    { of: branch?.id },
  );
  const [version, setVersion] = useState(0);
  // Bills issued or paid here: the history below shows them at once.
  const [changes, setChanges] = useState(0);
  const live = useBranchEvents(branch?.id, LIVE_EVENTS, () => {
    data.refresh();
    setVersion((v) => v + 1);
  });

  function choose(id: string) {
    setParams((p) => {
      if (id) p.set('session', id);
      else p.delete('session');
      return p;
    });
  }

  if (!can('bill.manage')) {
    return (
      <>
        <PageHeader title="Bills" />
        <Alert>Your role cannot prepare bills.</Alert>
      </>
    );
  }

  const tables = data.data?.tables ?? [];
  return (
    <>
      <PageHeader title="Bills">
        <LiveStatus status={live} off={!branch} />
      </PageHeader>
      {picker}
      <LoadState of={data} />
      {branch && data.data ? (
        <>
          <div className="bills">
            <section className="bills__tables" aria-labelledby="bills-tables-title">
              <h2 id="bills-tables-title">Tables</h2>
              {tables.length === 0 ? (
                <p className="empty">No table is open and no bill is waiting to be paid.</p>
              ) : (
                <ul className="bills__list">
                  {tables.map((t) => (
                    <li key={t.diningSessionId}>
                      <button
                        type="button"
                        className={`bills__table${t.diningSessionId === sessionId ? ' is-current' : ''}`}
                        aria-current={t.diningSessionId === sessionId ? 'true' : undefined}
                        onClick={() => choose(t.diningSessionId)}
                      >
                        <strong>{t.table.code}</strong>
                        <span className="small muted">
                          {t.sessionStatus === 'open' ? 'Open' : 'Closed'}
                          {t.waitingOrders > 0
                            ? ` · ${t.waitingOrders} order${t.waitingOrders > 1 ? 's' : ''} waiting`
                            : ''}
                        </span>
                        <span className="bills__amounts">
                          {t.unbilledMinor > 0 ? (
                            <span>To bill {formatInr(t.unbilledMinor)}</span>
                          ) : null}
                          {t.dueMinor > 0 ? <span>Due {formatInr(t.dueMinor)}</span> : null}
                          {t.unbilledMinor === 0 && t.dueMinor === 0 ? (
                            <span className="muted">Nothing to bill</span>
                          ) : null}
                        </span>
                      </button>
                    </li>
                  ))}
                </ul>
              )}
            </section>
            <section className="bills__bill" aria-label="Bill">
              {sessionId ? (
                <SessionBill
                  key={sessionId}
                  sessionId={sessionId}
                  version={version}
                  onChanged={() => {
                    data.refresh();
                    setChanges((v) => v + 1);
                  }}
                />
              ) : (
                <p className="empty">Choose a table to see its bill.</p>
              )}
            </section>
          </div>
          <section className="bills__today" aria-labelledby="bills-today-title">
            <h2 id="bills-today-title">Issued today</h2>
            <TakenToday taken={data.data.takenToday} />
            {data.data.issuedToday.length === 0 ? (
              <p className="empty">No bill has been issued here today.</p>
            ) : (
              <table className="table table--stack">
                <thead>
                  <tr>
                    <th>Number</th>
                    <th>Table</th>
                    <th>Issued</th>
                    <th>By</th>
                    <th className="num">Total</th>
                    <th className="num">Due</th>
                    <th>Status</th>
                  </tr>
                </thead>
                <tbody>
                  {data.data.issuedToday.map((b) => (
                    <tr key={b.id}>
                      <td>
                        <button
                          type="button"
                          className="link"
                          onClick={() => {
                            choose(b.diningSessionId);
                            window.scrollTo({ top: 0 });
                          }}
                        >
                          {b.invoice?.number}
                        </button>
                      </td>
                      <td>{b.table.code}</td>
                      <td>{formatDateTime(b.invoice?.issuedAt)}</td>
                      <td>{b.invoice?.issuedBy?.displayName ?? '—'}</td>
                      <td className="num">{formatInr(b.totals.totalMinor)}</td>
                      <td className="num">{formatInr(b.dueMinor)}</td>
                      <td>{billStatusLabel(b)}</td>
                    </tr>
                  ))}
                </tbody>
              </table>
            )}
          </section>
          <BillHistory
            key={branch.id}
            branchId={branch.id}
            version={version + changes}
            onOpen={(id) => {
              choose(id);
              window.scrollTo({ top: 0 });
            }}
          />
        </>
      ) : null}
    </>
  );
}

/** One table's bill: the draft to prepare and issue, and the bills issued for it. */
function SessionBill({
  sessionId,
  version,
  onChanged,
}: {
  sessionId: string;
  version: number;
  onChanged: () => void;
}) {
  const { can } = useSession();
  const data = useLoad(
    (signal) => api.get<SessionBillingDto>(`/tenant/dining-sessions/${sessionId}/billing`, signal),
    [sessionId, version],
    { of: sessionId },
  );
  const [discount, setDiscount] = useState<DiscountForm>(NO_DISCOUNT);
  const [scRemoved, setScRemoved] = useState(false);
  const [offer, setOffer] = useState<OfferForm>(EMPTY_OFFER);
  const [issued, setIssued] = useState<BillDto | null>(null);
  const { busy, errors, message, setMessage, submit } = useSubmit();
  // One key per attempt: pressing again after a lost answer cannot issue a second bill.
  const attemptKey = useRef<string | null>(null);

  const view = data.data;
  const prepared = useMemo(
    () =>
      view?.draft
        ? preparedBill(
            view.draft,
            view.serviceChargeBps,
            discountInput(discount),
            scRemoved,
            view.offers
              ? {
                  customerId: offer.customer?.id ?? null,
                  ...(offer.quote && discount.kind === 'none'
                    ? {
                        couponCode: offer.quote.coupon?.code ?? null,
                        redeemPoints: offer.quote.points.redeemed,
                        discountMinor: offer.quote.discountMinor,
                      }
                    : { couponCode: null, redeemPoints: 0, discountMinor: 0 }),
                }
              : NO_OFFER,
          )
        : null,
    [view, discount, scRemoved, offer],
  );
  // What was typed but not applied, or applied before the table ordered more.
  const unapplied =
    !!view?.offers &&
    discount.kind === 'none' &&
    offerPending(offer, prepared?.totals.subtotalMinor ?? 0);

  function changeDiscount(next: DiscountForm) {
    setDiscount(next);
    attemptKey.current = null;
  }

  async function issue() {
    if (!prepared) return;
    setIssued(null);
    attemptKey.current ??= crypto.randomUUID();
    const key = attemptKey.current;
    const result = await submit(issueBillSchema, prepared.body, (body) =>
      api.post<{ bill: BillDto }>(`/tenant/dining-sessions/${sessionId}/bills`, body, {
        'Idempotency-Key': key,
      }),
    );
    if (!result) {
      // Refused (the orders changed, or something is wrong): show the table as it is now.
      // A line can be billed only once, so a fresh key cannot bill anything twice.
      attemptKey.current = null;
      data.refresh();
    } else {
      attemptKey.current = null;
      setIssued(result.bill);
      setDiscount(NO_DISCOUNT);
      setScRemoved(false);
      setOffer(EMPTY_OFFER);
      data.refresh();
      onChanged();
    }
  }

  // On a phone the bill is below the list of tables: choosing a table goes to its bill.
  const show = useCallback((bill: HTMLDivElement | null) => {
    if (!bill || bill.getBoundingClientRect().top < window.innerHeight / 2) return;
    bill.scrollIntoView({ block: 'start' });
    bill.querySelector('h2')?.focus({ preventScroll: true });
  }, []);

  if (!view) return <LoadState of={data} />;

  const draft = view.draft;
  return (
    <div className="bill-view" ref={show}>
      <LoadState of={data} />
      <h2 tabIndex={-1}>
        Table {view.table.code}
        {view.sessionStatus === 'closed' ? <span className="small muted"> · closed</span> : null}
      </h2>
      {issued ? (
        <Alert kind="success">
          {billTitle(issued)} is issued for {formatInr(issued.totals.totalMinor)}.
        </Alert>
      ) : null}
      {view.waitingOrders.length > 0 ? (
        <Alert kind="warning">
          {view.waitingOrders.length === 1
            ? `Order #${view.waitingOrders[0]} is waiting for staff.`
            : `Orders ${view.waitingOrders.map((n) => `#${n}`).join(', ')} are waiting for staff.`}{' '}
          Confirm or reject {view.waitingOrders.length === 1 ? 'it' : 'them'} on the{' '}
          <Link to="/counter">Counter</Link> before billing.
        </Alert>
      ) : null}

      {draft && prepared ? (
        <div className="card bill-card">
          <h3>To bill</h3>
          {draft.customer ? (
            <p className="small">Customer: {customerText(draft.customer)}</p>
          ) : null}
          <BillLines bill={draft} />
          {can('bill.discount') ? (
            <fieldset className="bill-card__discount" disabled={busy}>
              <legend>Discount</legend>
              <div className="radio-row">
                {(
                  [
                    ['none', 'None'],
                    ['percent', 'Percent'],
                    ['amount', 'Amount'],
                  ] as const
                ).map(([kind, label]) => (
                  <label key={kind} className="check">
                    <input
                      type="radio"
                      name="discount-kind"
                      checked={discount.kind === kind}
                      onChange={() => changeDiscount({ ...discount, kind })}
                    />
                    {label}
                  </label>
                ))}
              </div>
              {discount.kind !== 'none' ? (
                <div className="form-grid">
                  <TextField
                    label={discount.kind === 'percent' ? 'Discount (%)' : 'Discount (₹)'}
                    inputMode="decimal"
                    value={discount.value}
                    error={errors['discount.bps'] ?? errors['discount.minor']}
                    onChange={(e) => changeDiscount({ ...discount, value: e.target.value })}
                  />
                  <TextField
                    label="Reason"
                    value={discount.reason}
                    maxLength={200}
                    hint="Kept with the bill and in the activity log"
                    error={errors['discount.reason']}
                    onChange={(e) => changeDiscount({ ...discount, reason: e.target.value })}
                  />
                </div>
              ) : null}
            </fieldset>
          ) : null}
          {view.offers ? (
            <BillOffers
              sessionId={sessionId}
              subtotalMinor={prepared.totals.subtotalMinor}
              guests={view.offers.guests}
              form={offer}
              onChange={(next) => {
                setOffer(next);
                attemptKey.current = null;
              }}
              discounted={discount.kind !== 'none'}
              disabled={busy}
            />
          ) : null}
          {view.serviceChargeBps > 0 ? (
            <label className="check">
              <input
                type="checkbox"
                checked={scRemoved}
                disabled={busy}
                onChange={(e) => {
                  setScRemoved(e.target.checked);
                  attemptKey.current = null;
                }}
              />
              Take the service charge off (the guest asked)
            </label>
          ) : null}
          <Totals
            totals={prepared.totals}
            serviceChargeBps={scRemoved ? 0 : view.serviceChargeBps}
            discountLabel={
              discount.kind === 'percent' ? `Discount ${discount.value} %` : 'Discount'
            }
          />
          {draft.documentKind === 'bill' && prepared.totals.taxMinor > 0 ? (
            <p className="small muted">
              This outlet has no GSTIN, so this is a bill, not a tax invoice. Add the GSTIN on
              Outlets.
            </p>
          ) : null}
          {message ? <Alert>{message}</Alert> : null}
          {unapplied ? (
            <p className="small muted">Press Apply to use the coupon or points, or clear them.</p>
          ) : null}
          <button
            type="button"
            className="primary"
            disabled={busy || unapplied || view.waitingOrders.length > 0}
            onClick={() => {
              setMessage(null);
              void issue();
            }}
          >
            {busy ? 'Issuing…' : `Issue bill for ${formatInr(prepared.totals.totalMinor)}`}
          </button>
        </div>
      ) : view.waitingOrders.length === 0 ? (
        <p className="empty">Every order of this table is billed.</p>
      ) : null}

      {view.bills.map((b) => (
        <article key={b.id} className="card bill-card" aria-label={billTitle(b)}>
          <div className="bill-card__head">
            <h3>{billTitle(b)}</h3>
            <span className="bill-card__print">
              <Link className="button small" to={`/bills/${b.id}/print`}>
                Print A4
              </Link>
              <Link className="button small" to={`/bills/${b.id}/print?size=80mm`}>
                Print receipt
              </Link>
            </span>
          </div>
          <p className="small muted">
            {b.seller.restaurantName} · {b.seller.outletName}
            {b.seller.gstin ? ` · GSTIN ${b.seller.gstin}` : ''}
            <br />
            Issued {formatDateTime(b.invoice?.issuedAt)}
            {b.invoice?.issuedBy ? ` by ${b.invoice.issuedBy.displayName}` : ''}
            {b.customer ? (
              <>
                <br />
                Bill for {customerText(b.customer)}
              </>
            ) : null}
          </p>
          <BillLines bill={b} />
          <Totals
            totals={b.totals}
            serviceChargeBps={b.serviceCharge.removed ? 0 : b.serviceCharge.rateBps}
            discountLabel={
              b.discount?.kind === 'percent'
                ? `Discount ${bpsToPercent(b.discount.bps)} %`
                : 'Discount'
            }
          />
          {b.discount ? (
            <p className="small muted">
              Discount: {b.discount.reason}
              {b.discount.by ? ` (${b.discount.by.displayName})` : ''}
            </p>
          ) : null}
          <BillOfferNote offer={view.offers?.bills.find((o) => o.billId === b.id)} />
          {b.serviceCharge.removed ? (
            <p className="small muted">Service charge taken off at the guest’s request.</p>
          ) : null}
          {b.upi ? <UpiCode upi={b.upi} size={150} /> : null}
          <BillPayments
            bill={b}
            onPaid={() => {
              data.refresh();
              onChanged();
            }}
          />
          <BillRefunds
            bill={b}
            onChanged={() => {
              data.refresh();
              onChanged();
            }}
          />
        </article>
      ))}
    </div>
  );
}

/** Whose bill it is, and the points it used and earned. */
function BillOfferNote({ offer }: { offer: BillOfferDto | undefined }) {
  if (!offer?.customer) return null;
  const { customer, pointsEarned, pointsRedeemed } = offer;
  return (
    <p className="small muted">
      Customer: {customer.name ?? 'Customer'} {customer.phoneMasked}
      {pointsRedeemed > 0 ? ` · used ${pointsRedeemed} points` : ''}
      {pointsEarned > 0 ? ` · earned ${pointsEarned} points` : ''}
    </p>
  );
}

/** "Taken today: Cash ₹1,200 · UPI ₹640", the methods that took anything. */
function TakenToday({ taken }: { taken: BranchBillingDto['takenToday'] }) {
  const parts = PAYMENT_METHODS.filter((m) => taken[m] > 0);
  const total = parts.reduce((sum, m) => sum + taken[m], 0);
  if (parts.length === 0) return null;
  return (
    <p className="bills__taken">
      <strong>Taken today {formatInr(total)}</strong>
      <span className="muted">
        {' · '}
        {parts.map((m) => `${PAYMENT_METHOD_LABELS[m]} ${formatInr(taken[m])}`).join(' · ')}
      </span>
    </p>
  );
}

function BillLines({ bill }: { bill: Pick<BillDto, 'lines'> }) {
  return (
    <table className="table bill-lines">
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
            <td>
              {l.description}
              <span className="small muted"> · #{l.orderNumber}</span>
            </td>
            <td className="num">{l.quantity}</td>
            <td className="num">{formatInr(l.unitPriceMinor)}</td>
            <td className="num">{formatInr(l.amountMinor)}</td>
          </tr>
        ))}
      </tbody>
    </table>
  );
}

function Totals({
  totals,
  serviceChargeBps,
  discountLabel,
}: {
  totals: BillTotals;
  serviceChargeBps: number;
  discountLabel: string;
}) {
  return (
    <dl className="pos__totals bill-totals">
      <dt>Items</dt>
      <dd>{formatInr(totals.subtotalMinor)}</dd>
      {totals.discountMinor > 0 ? (
        <>
          <dt>{discountLabel}</dt>
          <dd>−{formatInr(totals.discountMinor)}</dd>
        </>
      ) : null}
      {totals.serviceChargeMinor > 0 ? (
        <>
          <dt>Service charge {bpsToPercent(serviceChargeBps)} %</dt>
          <dd>{formatInr(totals.serviceChargeMinor)}</dd>
        </>
      ) : null}
      {taxLines(totals).map((t) => (
        <FragmentRow key={t.label} label={t.label} amount={t.amountMinor} />
      ))}
      {totals.roundOffMinor !== 0 ? (
        <>
          <dt>Round off</dt>
          <dd>
            {totals.roundOffMinor < 0 ? '−' : ''}
            {formatInr(Math.abs(totals.roundOffMinor))}
          </dd>
        </>
      ) : null}
      <dt>
        <strong>Total</strong>
      </dt>
      <dd>
        <strong>{formatInr(totals.totalMinor)}</strong>
      </dd>
    </dl>
  );
}

function FragmentRow({ label, amount }: { label: string; amount: number }) {
  return (
    <>
      <dt>{label}</dt>
      <dd>{formatInr(amount)}</dd>
    </>
  );
}
