import {
  ORDER_LINE_QUANTITY_MAX,
  ORDER_LINES_MAX,
  priceOrder,
  type GuestOrderDto,
  type OrderLineInput,
  type OrderPricing,
  type OutletMenuDto,
  type PricedLine,
} from '@dinegrid/shared';

/**
 * The guest's basket (Task 2.9): kept on the phone, per table code, until the order is
 * placed. Prices shown here come from the same `priceOrder` the server uses; the server
 * prices the order again and refuses it if its total differs from the one shown.
 */

export type CartLine = OrderLineInput & { key: string; note: string | null };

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

const sameChoice = (a: CartLine, b: Omit<CartLine, 'key'>) =>
  a.itemId === b.itemId &&
  a.variantId === b.variantId &&
  a.note === b.note &&
  [...a.addonOptionIds].sort().join() === [...b.addonOptionIds].sort().join();

/**
 * Adds a dish to the basket. The same dish with the same choices and note adds to the
 * line already there (up to the most one line can hold).
 */
export function addLine(lines: CartLine[], line: Omit<CartLine, 'key'>, key: string): CartLine[] {
  const same = lines.find((l) => sameChoice(l, line));
  if (same) {
    return lines.map((l) =>
      l === same
        ? { ...l, quantity: Math.min(ORDER_LINE_QUANTITY_MAX, l.quantity + line.quantity) }
        : l,
    );
  }
  if (lines.length >= ORDER_LINES_MAX) return lines;
  return [...lines, { ...line, key }];
}

/** Sets a line's quantity; 0 removes it. */
export function setQuantity(lines: CartLine[], key: string, quantity: number): CartLine[] {
  if (quantity <= 0) return lines.filter((l) => l.key !== key);
  const q = Math.min(ORDER_LINE_QUANTITY_MAX, quantity);
  return lines.map((l) => (l.key === key ? { ...l, quantity: q } : l));
}

export function itemCount(lines: CartLine[]): number {
  return lines.reduce((n, l) => n + l.quantity, 0);
}

export type CartPrice = {
  /** The lines that can be ordered, priced together; null when none can. */
  pricing: OrderPricing | null;
  /** Each orderable line's price, by line key. */
  lines: Map<string, PricedLine>;
  /** Lines that cannot be ordered as they are, with the reason. */
  problems: Map<string, string>;
};

/** Prices the basket against the menu as it is now; lines the menu no longer allows are named. */
export function priceCart(menu: OutletMenuDto, lines: CartLine[]): CartPrice {
  const options = { taxInclusive: menu.pricesIncludeTax };
  const problems = new Map<string, string>();
  const good: CartLine[] = [];
  for (const line of lines) {
    const result = priceOrder(menu, [line], options);
    if (result.ok) good.push(line);
    else problems.set(line.key, result.issues[0]?.message ?? 'This cannot be ordered');
  }
  const all = good.length > 0 ? priceOrder(menu, good, options) : null;
  const pricing = all?.ok ? all.pricing : null;
  const priced = new Map<string, PricedLine>();
  pricing?.lines.forEach((line, i) => {
    const key = good[i]?.key;
    if (key !== undefined) priced.set(key, line);
  });
  return { pricing, lines: priced, problems };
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
  }
}
