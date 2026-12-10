import {
  computeBill,
  type BillDiscountInput,
  type BillDto,
  type BillTotals,
  type IssueBillInput,
} from '@dinegrid/shared';
import { inputToMinor } from './format';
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
): { totals: BillTotals; body: IssueBillInput } {
  const usable =
    discount !== null &&
    (discount.kind === 'percent'
      ? Number.isInteger(discount.bps)
      : Number.isInteger(discount.minor));
  const totals = computeBill({
    lines: draft.lines,
    discount:
      usable && discount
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
