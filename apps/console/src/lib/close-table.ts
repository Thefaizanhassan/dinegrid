import { ApiError } from './api';

/** What a table still has to bill, from a `BILL_REQUIRED` refusal (D-226). */
export type BillGap = { waitingOrders: number[]; unbilledOrders: number[] };

const numbers = (list: number[]) => list.map((n) => `#${n}`).join(', ');

/** The refusal's details when closing was refused for a missing bill, else null. */
export function billGapOf(error: unknown): BillGap | null {
  if (!(error instanceof ApiError) || error.code !== 'BILL_REQUIRED') return null;
  const list = (v: unknown) =>
    Array.isArray(v) ? v.filter((n): n is number => typeof n === 'number') : [];
  return {
    waitingOrders: list(error.details.waitingOrders),
    unbilledOrders: list(error.details.unbilledOrders),
  };
}

/** One plain sentence on what to do before the table can close. */
export function billGapText(gap: BillGap): string {
  const parts: string[] = [];
  if (gap.waitingOrders.length > 0) {
    parts.push(
      `${gap.waitingOrders.length === 1 ? 'Order' : 'Orders'} ${numbers(gap.waitingOrders)} ${
        gap.waitingOrders.length === 1 ? 'is' : 'are'
      } waiting for staff: confirm or turn ${gap.waitingOrders.length === 1 ? 'it' : 'them'} down.`,
    );
  }
  if (gap.unbilledOrders.length > 0) {
    parts.push(
      `${gap.unbilledOrders.length === 1 ? 'Order' : 'Orders'} ${numbers(gap.unbilledOrders)} ${
        gap.unbilledOrders.length === 1 ? 'is' : 'are'
      } not on a bill yet.`,
    );
  }
  if (parts.length === 0) parts.push('An order came in while closing.');
  return `${parts.join(' ')} Prepare the bill, then close the table. Nothing has been closed.`;
}
