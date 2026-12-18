import type { OutletMenuDto } from '@dinegrid/shared';
import type { CartLine } from '../cart';

/**
 * Two dishes of the restaurant's own menu for the gallery's previews, so each template's
 * basket bar shows. Only dishes that can be ordered as they are (available, no required
 * choices); preview baskets are never saved or sent.
 */
export function sampleBasket(menu: OutletMenuDto, size = 2): CartLine[] {
  const lines: CartLine[] = [];
  for (const item of menu.categories.flatMap((c) => c.items)) {
    if (lines.length >= size) break;
    const variant = item.variants[0];
    const needsChoice = item.addonGroups.some((g) => g.minSelect > 0);
    if (item.availability !== 'available' || !variant || needsChoice) continue;
    lines.push({
      key: `sample-${item.id}`,
      itemId: item.id,
      variantId: variant.id,
      quantity: 1,
      addonOptionIds: [],
      note: null,
    });
  }
  return lines;
}
