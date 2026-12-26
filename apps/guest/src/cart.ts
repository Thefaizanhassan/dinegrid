import { type CartLine as SharedCartLine, type GuestOrderDto } from '@dinegrid/shared';

/**
 * The guest's basket (Task 2.9): kept on the phone, per table code, until the order is
 * placed. Prices shown here come from the same `priceOrder` the server uses; the server
 * prices the order again and refuses it if its total differs from the one shown.
 */

export type CartLine = SharedCartLine;
export { addLine, itemCount, priceCart, setQuantity, type CartPrice } from '@dinegrid/shared';

const storageKey = (qrToken: string) => `dg-cart:${qrToken}`;

export function loadCart(qrToken: string): CartLine[] {
  try {
    const raw = window.localStorage.getItem(storageKey(qrToken));
    const parsed: unknown = raw ? JSON.parse(raw) : [];
    return Array.isArray(parsed) ? parsed.filter(isCartLine) : [];
  } catch {
    return [];
  }
}

const hereKey = (qrToken: string) => `${storageKey(qrToken)}:here`;

/** Whether this phone was at the table when it last asked. A hint for the first paint only. */
export function loadHere(qrToken: string): boolean {
  try {
    return window.localStorage.getItem(hereKey(qrToken)) !== null;
  } catch {
    return false;
  }
}

export function saveHere(qrToken: string, here: boolean) {
  try {
    if (here) window.localStorage.setItem(hereKey(qrToken), '1');
    else window.localStorage.removeItem(hereKey(qrToken));
  } catch {
    // Without storage the join card may appear for a moment, as before.
  }
}

export function saveCart(qrToken: string, lines: CartLine[]) {
  try {
    if (lines.length === 0) window.localStorage.removeItem(storageKey(qrToken));
    else window.localStorage.setItem(storageKey(qrToken), JSON.stringify(lines));
  } catch {
    // Private browsing or a full store: the basket still works until the page is closed.
  }
}

function isCartLine(value: unknown): value is CartLine {
  if (typeof value !== 'object' || value === null) return false;
  const v = value as Record<string, unknown>;
  return (
    typeof v.key === 'string' &&
    typeof v.itemId === 'string' &&
    typeof v.variantId === 'string' &&
    Number.isInteger(v.quantity) &&
    Array.isArray(v.addonOptionIds) &&
    v.addonOptionIds.every((id) => typeof id === 'string') &&
    (v.note === null || typeof v.note === 'string')
  );
}

/** The notice shown right after this phone placed an order. */
export function placedNotice(order: Pick<GuestOrderDto, 'number' | 'status'>): string {
  return order.status === 'confirmed'
    ? `Order #${order.number} is sent and confirmed.`
    : `Order #${order.number} is sent. The staff will confirm it shortly.`;
}

/** What the guest sees about an order's progress. */
export function orderStatusText(
  order: Pick<GuestOrderDto, 'status' | 'rejectReason' | 'confirmedAutomatically'> & {
    progress?: GuestOrderDto['progress'];
  },
): string {
  switch (order.status) {
    case 'placed':
      return 'Sent, waiting for the staff';
    case 'confirmed':
      // Once the kitchen has started, say how far it got (Task 3.3).
      switch (order.progress) {
        case 'preparing':
          return 'Being prepared';
        case 'partially_ready':
          return 'Partly ready';
        case 'ready':
          return 'Ready to serve';
        case 'served':
          return 'Served';
        default:
          // The outlet sends phone orders straight on (Task 3.2): nobody confirmed it by hand.
          return order.confirmedAutomatically ? 'Confirmed' : 'Confirmed by the staff';
      }
    case 'rejected':
      return order.rejectReason ? `Not accepted: ${order.rejectReason}` : 'Not accepted';
    case 'cancelled':
      // Only platform orders are cancelled; a guest never sees one (D-215).
      return 'Cancelled';
  }
}
