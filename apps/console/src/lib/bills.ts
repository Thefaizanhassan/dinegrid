import {
  computeBill,
  PAYMENT_METHOD_LABELS,
  type BillDiscountInput,
  type BillDto,
  type BillTotals,
  type IssueBillInput,
  type PaymentDto,
  type RecordPaymentInput,
  type StaffPaymentMethod,
  type TableCustomerDto,
} from '@dinegrid/shared';
import { formatInr, inputToMinor } from './format';
import { percentToBps } from './menu';

/** The discount part of the Bills screen, as typed. */
export type DiscountForm = { kind: 'none' | 'percent' | 'amount'; value: string; reason: string };

export const NO_DISCOUNT: DiscountForm = { kind: 'none', value: '', reason: '' };

/**
 * The discount to send, read from the form: null for none. Unreadable numbers become NaN,
 * so the shared schema reports them ("Enter the discount") like any other mistake.
 */
export function discountInput(form: DiscountForm): BillDiscountInput | null {
  if (form.kind === 'none') return null;
  return form.kind === 'percent'
    ? { kind: 'percent', bps: percentToBps(form.value) ?? Number.NaN, reason: form.reason }
    : { kind: 'amount', minor: inputToMinor(form.value) ?? Number.NaN, reason: form.reason };
}

/** The customer on the bill, and what their coupon and points take off (the server's figure). */
export type BillOffer = {
  customerId: string | null;
  couponCode: string | null;
  redeemPoints: number;
  discountMinor: number;
};
export const NO_OFFER: BillOffer = {
  customerId: null,
  couponCode: null,
  redeemPoints: 0,
  discountMinor: 0,
};

/**
 * The bill as the screen shows it, and what to send to issue exactly that: the draft's lines
 * priced with the discount and service charge chosen here. The server prices it again and
 * refuses it if it comes to anything else.
 */
export function preparedBill(
  draft: Pick<BillDto, 'lines'>,
  serviceChargeBps: number,
  discount: BillDiscountInput | null,
  serviceChargeRemoved: boolean,
  offer: BillOffer = NO_OFFER,
): { totals: BillTotals; body: IssueBillInput } {
  const usable =
    discount !== null &&
    (discount.kind === 'percent'
      ? Number.isInteger(discount.bps)
      : Number.isInteger(discount.minor));
  const totals = computeBill({
    lines: draft.lines,
    discount:
      offer.discountMinor > 0
        ? { kind: 'amount', minor: offer.discountMinor }
        : usable && discount
          ? discount.kind === 'percent'
            ? { kind: 'percent', bps: Math.min(Math.max(discount.bps, 0), 10_000) }
            : { kind: 'amount', minor: Math.max(discount.minor, 0) }
          : null,
    serviceChargeBps: serviceChargeRemoved ? 0 : serviceChargeBps,
  });
  return {
    totals,
    body: {
      discount,
      serviceChargeRemoved,
      customerId: offer.customerId,
      couponCode: offer.couponCode,
      redeemPoints: offer.redeemPoints,
      expectedLineCount: draft.lines.length,
      expectedTotalMinor: totals.totalMinor,
    },
  };
}

/** "GST 5 %" lines of a bill: one per rate charged, CGST and SGST shown separately. */
export function taxLines(totals: BillTotals): { label: string; amountMinor: number }[] {
  return totals.taxBreakup
    .filter((t) => t.rateBps > 0)
    .flatMap((t) => {
      // Rates are in steps of 0.25 %, so half of one is a multiple of 1/8: exact in binary.
      const half = String(t.rateBps / 200);
      return [
        { label: `CGST ${half} %`, amountMinor: t.cgstMinor },
        { label: `SGST ${half} %`, amountMinor: t.sgstMinor },
      ];
    });
}

/** "Tax invoice BLR01/12 · 2026-27", or "Bill" for one without GST. */
export function billTitle(bill: Pick<BillDto, 'documentKind' | 'invoice'>): string {
  const kind = bill.documentKind === 'tax_invoice' ? 'Tax invoice' : 'Bill';
  return bill.invoice ? `${kind} ${bill.invoice.number} · ${bill.invoice.financialYear}` : kind;
}

/** The payment part of a bill, as typed (Tasks 4.4 and 4.6). */
export type PaymentForm = {
  method: StaffPaymentMethod;
  amount: string;
  tendered: string;
  reference: string;
  payer: string;
};

/** A new payment form for a bill with `dueMinor` to pay: the whole amount, by cash. */
export function newPaymentForm(dueMinor: number): PaymentForm {
  return { method: 'cash', amount: rupeesInput(dueMinor), tendered: '', reference: '', payer: '' };
}

/** Paise → what to put in an amount field: "1331", or "1331.50". */
export function rupeesInput(minor: number): string {
  return minor % 100 === 0 ? String(minor / 100) : (minor / 100).toFixed(2);
}

/**
 * What to send for the form. Unreadable numbers become NaN so the shared schema reports
 * them; cash received left empty means the exact amount was handed over.
 */
export function paymentInput(form: PaymentForm, dueMinor: number): RecordPaymentInput {
  const amountMinor = inputToMinor(form.amount) ?? Number.NaN;
  const common = { amountMinor, payerLabel: form.payer, expectedDueMinor: dueMinor };
  if (form.method === 'cash') {
    const tendered = form.tendered.trim() === '' ? amountMinor : inputToMinor(form.tendered);
    return { method: 'cash', ...common, tenderedMinor: tendered ?? Number.NaN };
  }
  return { method: form.method, ...common, reference: form.reference };
}

/** The change to give for a cash form, when both amounts can be read and cover it. */
export function changeToGive(form: PaymentForm): number | null {
  if (form.method !== 'cash' || form.tendered.trim() === '') return null;
  const amount = inputToMinor(form.amount);
  const tendered = inputToMinor(form.tendered);
  return amount !== null && tendered !== null && tendered >= amount ? tendered - amount : null;
}

/** "Cash · ₹500 received, ₹400 change", "Card · AUTH 4821" for a payment's details. */
export function paymentDetails(p: PaymentDto): string {
  const label = PAYMENT_METHOD_LABELS[p.method];
  if (p.method === 'cash' && p.tenderedMinor !== null && p.changeMinor !== null) {
    return p.changeMinor > 0
      ? `${label} · ${formatInr(p.tenderedMinor)} received, ${formatInr(p.changeMinor)} change`
      : label;
  }
  return p.reference ? `${label} · ${p.reference}` : label;
}

/** What can still be refunded of a payment (refunds under way count as refunded). */
export function refundableOf(p: Pick<PaymentDto, 'amountMinor' | 'refundedMinor'>): number {
  return Math.max(p.amountMinor - p.refundedMinor, 0);
}

/** "Paid", "Part paid", "Unpaid" or "Cancelled", for lists of bills. */
export function billStatusLabel(
  b: Pick<BillDto, 'status' | 'paidMinor' | 'refundedMinor' | 'creditedMinor'>,
): string {
  if (b.status === 'cancelled') return 'Cancelled';
  if (b.status === 'paid') return b.refundedMinor > 0 ? 'Paid (part refunded)' : 'Paid';
  return b.paidMinor - b.refundedMinor > 0 ? 'Part paid' : 'Unpaid';
}

/** "Asha Rao, +91 ••••••3210"; null when the bill is for nobody in particular. */
export function customerText(customer: TableCustomerDto | null): string | null {
  return [customer?.name, customer?.phoneMasked].filter(Boolean).join(', ') || null;
}
