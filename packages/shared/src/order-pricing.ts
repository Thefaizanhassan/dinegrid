import type { FoodType, OutletMenuDto } from './menu';
import { multiplyMinor, percentOf, sumMinor, taxIncludedIn } from './money';

/**
 * Order pricing (Task 2.9): one pure function, used by the API to price every order from
 * the outlet's current menu and by the guest app to show the same totals in the cart.
 * The server never trusts a price from the browser; the guest app only shows an estimate
 * and sends the total it showed, so a price change is caught instead of charged.
 *
 * Kept free of zod so the guest bundle stays small.
 */

/** Most lines in one order, and most of one dish in one line. */
export const ORDER_LINES_MAX = 30;
export const ORDER_LINE_QUANTITY_MAX = 20;

export type OrderLineInput = {
  itemId: string;
  variantId: string;
  quantity: number;
  addonOptionIds: string[];
  note?: string | null | undefined;
};

export type PricedAddon = {
  groupId: string;
  groupName: string;
  optionId: string;
  name: string;
  priceMinor: number;
  foodType: FoodType;
};

export type PricedLine = {
  itemId: string;
  itemName: string;
  variantId: string;
  variantName: string;
  foodType: FoodType;
  taxRateBps: number;
  quantity: number;
  addons: PricedAddon[];
  /** Variant price plus the chosen add-ons, for one. */
  unitPriceMinor: number;
  /** `unitPriceMinor × quantity`, as the menu shows prices. */
  subtotalMinor: number;
  /** GST on the line: added on top, or the part already inside the price. */
  taxMinor: number;
  /** What the line costs the guest. */
  totalMinor: number;
  note: string | null;
};

export type OrderPricing = {
  lines: PricedLine[];
  subtotalMinor: number;
  taxMinor: number;
  totalMinor: number;
  taxInclusive: boolean;
};

export type PricingIssue = { line: number; field: string; message: string };

export type PricingResult =
  { ok: true; pricing: OrderPricing } | { ok: false; issues: PricingIssue[] };

type MenuItem = OutletMenuDto['categories'][number]['items'][number];

/** Every item the outlet offers, by id. */
export function menuItemsById(menu: OutletMenuDto): Map<string, MenuItem> {
  return new Map(menu.categories.flatMap((c) => c.items.map((i) => [i.id, i] as const)));
}

/**
 * Prices `lines` against `menu`. Fails with one issue per problem, worded for the guest,
 * when a dish is gone or sold out, a size or add-on is not offered, or an add-on group's
 * choice rule is not met.
 *
 * Tax: when `taxInclusive` is false, GST is added to each line (`percentOf`, rounded per
 * line); when true, the menu price already includes it and the tax is the part inside.
 */
export function priceOrder(
  menu: OutletMenuDto,
  lines: readonly OrderLineInput[],
  options: { taxInclusive: boolean },
): PricingResult {
  const items = menuItemsById(menu);
  const issues: PricingIssue[] = [];
  const priced: PricedLine[] = [];

  lines.forEach((input, index) => {
    const issue = (field: string, message: string) => issues.push({ line: index, field, message });
    const item = items.get(input.itemId);
    if (!item) return issue('itemId', 'This dish is no longer on the menu');
    if (item.availability === 'sold_out') return issue('itemId', `${item.name} is sold out`);
    const variant = item.variants.find((v) => v.id === input.variantId);
    if (!variant) return issue('variantId', `This size of ${item.name} is no longer offered`);
    if (
      !Number.isSafeInteger(input.quantity) ||
      input.quantity < 1 ||
      input.quantity > ORDER_LINE_QUANTITY_MAX
    ) {
      return issue('quantity', `Order between 1 and ${ORDER_LINE_QUANTITY_MAX}`);
    }

    const chosen = new Set(input.addonOptionIds);
    if (chosen.size !== input.addonOptionIds.length) {
      return issue('addonOptionIds', 'An add-on is chosen twice');
    }
    const addons: PricedAddon[] = [];
    let problem = false;
    for (const group of item.addonGroups) {
      const picked = group.options.filter((o) => chosen.has(o.id));
      picked.forEach((o) => chosen.delete(o.id));
      if (picked.length < group.minSelect || picked.length > group.maxSelect) {
        issue('addonOptionIds', choiceRule(group.name, group.minSelect, group.maxSelect));
        problem = true;
      }
      for (const o of picked) {
        addons.push({
          groupId: group.id,
          groupName: group.name,
          optionId: o.id,
          name: o.name,
          priceMinor: o.priceMinor,
          foodType: o.foodType,
        });
      }
    }
    if (chosen.size > 0) {
      issue('addonOptionIds', `An add-on for ${item.name} is no longer offered`);
      problem = true;
    }
    if (problem) return;

    const unitPriceMinor = sumMinor([variant.priceMinor, ...addons.map((a) => a.priceMinor)]);
    const subtotalMinor = multiplyMinor(unitPriceMinor, input.quantity);
    const taxMinor = options.taxInclusive
      ? taxIncludedIn(subtotalMinor, item.taxRateBps)
      : percentOf(subtotalMinor, item.taxRateBps);
    priced.push({
      itemId: item.id,
      itemName: item.name,
      variantId: variant.id,
      variantName: variant.name,
      foodType: item.foodType,
      taxRateBps: item.taxRateBps,
      quantity: input.quantity,
      addons,
      unitPriceMinor,
      subtotalMinor,
      taxMinor,
      totalMinor: options.taxInclusive ? subtotalMinor : sumMinor([subtotalMinor, taxMinor]),
      note: input.note ?? null,
    });
  });

  if (issues.length > 0) return { ok: false, issues };
  return {
    ok: true,
    pricing: {
      lines: priced,
      subtotalMinor: sumMinor(priced.map((l) => l.subtotalMinor)),
      taxMinor: sumMinor(priced.map((l) => l.taxMinor)),
      totalMinor: sumMinor(priced.map((l) => l.totalMinor)),
      taxInclusive: options.taxInclusive,
    },
  };
}

/** "Choose 1 Spice level", "Choose up to 3 Toppings", "Choose 1 to 2 Sauces". */
function choiceRule(groupName: string, min: number, max: number): string {
  if (min === max) return `Choose ${min} ${groupName}`;
  if (min === 0) return `Choose up to ${max} ${groupName}`;
  return `Choose ${min} to ${max} ${groupName}`;
}
