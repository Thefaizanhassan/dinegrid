import {
  ORDER_LINE_QUANTITY_MAX,
  ORDER_LINES_MAX,
  priceOrder,
  type OrderLineInput,
  type OrderPricing,
  type PricedLine,
} from './order-pricing';
import type { OutletMenuDto } from './menu';

/**
 * A basket of dishes before it is sent as an order: the guest's on their phone (Task 2.9)
 * and the one staff build when they take an order at a table (Task 4.1). Prices come from
 * the same `priceOrder` the server uses; the server prices the order again and refuses it
 * if its total differs from the one shown.
 *
 * Kept free of zod so the guest bundle stays small.
 */

export type CartLine = OrderLineInput & { key: string; note: string | null };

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
