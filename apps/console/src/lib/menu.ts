import type { FoodType, ItemAvailability, MenuVariantDto } from '@dinegrid/shared';
import { formatInr } from './format';

export const FOOD_TYPE_LABELS: Record<FoodType, string> = {
  veg: 'Veg',
  non_veg: 'Non-veg',
  egg: 'Egg',
};

export const AVAILABILITY_LABELS: Record<ItemAvailability, string> = {
  available: 'Available',
  sold_out: 'Sold out',
  hidden: 'Not sold here',
};

/**
 * "5", "5.25" or "18.5" (per cent) → basis points (500, 525, 1850), parsed as text so no
 * floating point is involved. Returns null for anything else; the shared schema then
 * checks the range and the 0.25 % steps.
 */
export function percentToBps(value: string): number | null {
  const match = /^(\d{1,3})(?:\.(\d{1,2}))?$/.exec(value.trim());
  if (!match) return null;
  return Number(match[1]) * 100 + Number((match[2] ?? '').padEnd(2, '0'));
}

/** Basis points → "5", "5.25", "18.5" (now shared, kept here for the menu pages). */
export { bpsToPercent } from '@dinegrid/shared';

/** "Half ₹180.00 · Full ₹320.00", or just "₹150.00" for a single "Regular" price. */
export function priceSummary(variants: Pick<MenuVariantDto, 'name' | 'priceMinor'>[]): string {
  const [only] = variants;
  if (variants.length === 1 && only) {
    return only.name === 'Regular'
      ? formatInr(only.priceMinor)
      : `${only.name} ${formatInr(only.priceMinor)}`;
  }
  return variants.map((v) => `${v.name} ${formatInr(v.priceMinor)}`).join(' · ');
}

/** Moves entry `i` one place up (-1) or down (+1); out-of-range moves return the list. */
export function move<T>(list: T[], i: number, by: -1 | 1): T[] {
  const j = i + by;
  if (i < 0 || j < 0 || i >= list.length || j >= list.length) return list;
  const next = [...list];
  [next[i], next[j]] = [next[j] as T, next[i] as T];
  return next;
}

/** "Sold out in 1 outlet · Not sold in 2 outlets", or "" when available everywhere. */
export function outletSummary(outlets: { availability: 'sold_out' | 'hidden' }[]): string {
  const count = (state: 'sold_out' | 'hidden') =>
    outlets.filter((o) => o.availability === state).length;
  const plural = (n: number) => `${n} ${n === 1 ? 'outlet' : 'outlets'}`;
  const parts: string[] = [];
  if (count('sold_out') > 0) parts.push(`Sold out in ${plural(count('sold_out'))}`);
  if (count('hidden') > 0) parts.push(`Not sold in ${plural(count('hidden'))}`);
  return parts.join(' · ');
}

/** How many options a guest picks from an add-on group, in words. */
export function selectionRule(minSelect: number, maxSelect: number): string {
  if (minSelect === 0) return `Optional, up to ${maxSelect}`;
  if (minSelect === maxSelect) return `Pick exactly ${minSelect}`;
  return `Pick ${minSelect} to ${maxSelect}`;
}

/** The list with the entry at `from` moved to `to` (kept inside the list). */
export function moved<T>(list: readonly T[], from: number, to: number): T[] {
  const next = [...list];
  const entry = next.splice(from, 1);
  next.splice(Math.max(0, Math.min(to, list.length - 1)), 0, ...entry);
  return next;
}

/** `list` in the order of `ids`; entries not named keep their place after them (D-246). */
export function inOrder<T extends { id: string }>(list: readonly T[], ids: readonly string[]): T[] {
  const at = new Map(ids.map((id, i) => [id, i]));
  return [...list].sort((a, b) => (at.get(a.id) ?? ids.length) - (at.get(b.id) ?? ids.length));
}

/**
 * Where a dragged row lands: `middles` are the rows' vertical middles as the drag started,
 * `y` the dragged row's own middle now.
 */
export function dropIndex(middles: readonly number[], from: number, y: number): number {
  return middles.filter((middle, i) => i !== from && middle < y).length;
}
