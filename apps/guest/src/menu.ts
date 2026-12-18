import type { OutletMenuDto } from '@dinegrid/shared';

export type MenuCategory = OutletMenuDto['categories'][number];
export type MenuItem = MenuCategory['items'][number];

/** The QR token in `/t/<token>`, or null for any other address. */
export function tokenFromPath(pathname: string): string | null {
  const match = /^\/t\/([^/]+)\/?$/.exec(pathname);
  if (!match?.[1]) return null;
  try {
    return decodeURIComponent(match[1]);
  } catch {
    return null;
  }
}

const whole = new Intl.NumberFormat('en-IN', {
  style: 'currency',
  currency: 'INR',
  maximumFractionDigits: 0,
});
const exact = new Intl.NumberFormat('en-IN', {
  style: 'currency',
  currency: 'INR',
  minimumFractionDigits: 2,
});

/** Integer paise → "₹180" or "₹180.50". Display only. */
export function formatInr(minor: number): string {
  return minor % 100 === 0 ? whole.format(minor / 100) : exact.format(minor / 100);
}

/** "₹150" for a single "Regular" price, otherwise "Half ₹180 · Full ₹320". */
export function priceLabel(variants: MenuItem['variants']): string {
  const [only] = variants;
  if (variants.length === 1 && only?.name === 'Regular') return formatInr(only.priceMinor);
  // A no-break space keeps each size with its price: "Full ₹800" never splits over two lines.
  return variants.map((v) => `${v.name}\u00a0${formatInr(v.priceMinor)}`).join('\u00a0· ');
}

/** An add-on's price as a guest reads it: "Free" or "+₹30". */
export function addonPrice(minor: number): string {
  return minor === 0 ? 'Free' : `+${formatInr(minor)}`;
}

/** How many options of an add-on group a guest chooses, in words. */
export function choiceRule(minSelect: number, maxSelect: number): string {
  if (minSelect === 0) return maxSelect === 1 ? 'Optional' : `Optional, up to ${maxSelect}`;
  if (minSelect === maxSelect) return `Choose ${minSelect}`;
  return `Choose ${minSelect} to ${maxSelect}`;
}

export type MenuFilter = { query: string; vegOnly: boolean };

/**
 * The categories and items that match a search (name or description, ignoring case and
 * accents) and the "veg only" switch; categories left empty are dropped.
 */
export function filterMenu(categories: MenuCategory[], filter: MenuFilter): MenuCategory[] {
  const words = fold(filter.query).split(/\s+/).filter(Boolean);
  const matches = (item: MenuItem) => {
    if (filter.vegOnly && item.foodType !== 'veg') return false;
    const text = fold(`${item.name} ${item.description ?? ''}`);
    return words.every((w) => text.includes(w));
  };
  return categories
    .map((c) => ({ ...c, items: c.items.filter(matches) }))
    .filter((c) => c.items.length > 0);
}

function fold(text: string): string {
  return text
    .normalize('NFD')
    .replace(/\p{Diacritic}/gu, '')
    .toLowerCase();
}
