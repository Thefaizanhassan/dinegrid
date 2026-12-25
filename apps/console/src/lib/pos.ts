import {
  priceOrder,
  type CartLine,
  type FloorViewDto,
  type OutletMenuDto,
  type takeOrderSchema,
} from '@dinegrid/shared';
import type { z } from 'zod';

/**
 * Taking an order at a table on a staff screen (Task 4.1). The basket and its prices are
 * the shared ones the guest app uses (`addLine`, `priceCart`); these helpers add what the
 * staff screen needs: finding dishes, deciding when a dish needs choices, and the request.
 */

export type MenuItem = OutletMenuDto['categories'][number]['items'][number];

/** A dish with one size and no add-ons goes straight into the basket; others ask first. */
export function needsChoice(item: MenuItem): boolean {
  return item.variants.length > 1 || item.addonGroups.some((g) => g.options.length > 0);
}

/** The categories and dishes whose name (or category name) contains `query`; all when blank. */
export function findDishes(menu: OutletMenuDto, query: string): OutletMenuDto['categories'] {
  const q = query.trim().toLocaleLowerCase('en-IN');
  if (!q) return menu.categories.filter((c) => c.items.length > 0);
  return menu.categories
    .map((c) =>
      c.name.toLocaleLowerCase('en-IN').includes(q)
        ? c
        : { ...c, items: c.items.filter((i) => i.name.toLocaleLowerCase('en-IN').includes(q)) },
    )
    .filter((c) => c.items.length > 0);
}

/**
 * Whether the choices made for one dish can be ordered; the reason when not (a size or an
 * add-on rule), worded as the server words it.
 */
export function choiceProblem(menu: OutletMenuDto, line: Omit<CartLine, 'key'>): string | null {
  const result = priceOrder(menu, [line], { taxInclusive: menu.pricesIncludeTax });
  return result.ok ? null : (result.issues[0]?.message ?? 'This cannot be ordered');
}

/** The request body: the lines as chosen and the total the screen shows. */
/** The customer fields as typed. */
export type CustomerForm = { name: string; phone: string };
export const NO_CUSTOMER: CustomerForm = { name: '', phone: '' };

/** What to send for them: null when nothing was typed, so the table keeps who it has. */
export function customerBody(form: CustomerForm): CustomerForm | null {
  return form.name.trim() === '' && form.phone.trim() === '' ? null : form;
}

export function takeOrderBody(
  lines: readonly CartLine[],
  note: string,
  expectedTotalMinor: number,
  customer: CustomerForm = NO_CUSTOMER,
): z.input<typeof takeOrderSchema> {
  return {
    lines: lines.map((l) => ({
      itemId: l.itemId,
      variantId: l.variantId,
      quantity: l.quantity,
      addonOptionIds: l.addonOptionIds,
      note: l.note,
    })),
    note: note.trim() === '' ? null : note.trim(),
    expectedTotalMinor,
    customer: customerBody(customer),
  };
}

export type TableChoice = { id: string; code: string; label: string };

/** Every table of the outlet for the table picker, by floor: "Ground · T4 (Seated)". */
export function tableChoices(
  floor: FloorViewDto,
  statusText: (status: FloorViewDto['floors'][number]['tables'][number]['status']) => string,
): TableChoice[] {
  return floor.floors.flatMap((f) =>
    f.tables.map((t) => ({
      id: t.table.id,
      code: t.table.code,
      label: `${f.name} · ${t.table.code} (${statusText(t.status)})`,
    })),
  );
}
