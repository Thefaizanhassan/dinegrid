import { describe, expect, it } from 'vitest';
import type { OutletMenuDto } from './menu';
import { taxIncludedIn } from './money';
import { IDEMPOTENCY_KEY_PATTERN, placeOrderSchema, priceOrder, rejectOrderSchema } from './orders';

const id = (n: number) => `00000000-0000-4000-8000-${String(n).padStart(12, '0')}`;

const menu: OutletMenuDto = {
  branchId: id(1),
  pricesIncludeTax: false,
  gstRateBps: 500,
  serviceChargeBps: 0,
  categories: [
    {
      id: id(2),
      name: 'Mains',
      description: null,
      items: [
        {
          id: id(10),
          name: 'Paneer Tikka',
          description: null,
          foodType: 'veg',
          taxRateBps: 500,
          imageUrl: null,
          availability: 'available',
          variants: [
            { id: id(11), name: 'Half', priceMinor: 18_000 },
            { id: id(12), name: 'Full', priceMinor: 32_000 },
          ],
          addonGroups: [
            {
              id: id(20),
              name: 'Spice level',
              minSelect: 1,
              maxSelect: 1,
              options: [
                { id: id(21), name: 'Mild', priceMinor: 0, foodType: 'veg' },
                { id: id(22), name: 'Hot', priceMinor: 0, foodType: 'veg' },
              ],
            },
            {
              id: id(30),
              name: 'Extras',
              minSelect: 0,
              maxSelect: 2,
              options: [
                { id: id(31), name: 'Cheese', priceMinor: 3_000, foodType: 'veg' },
                { id: id(32), name: 'Butter', priceMinor: 1_500, foodType: 'veg' },
                { id: id(33), name: 'Mint dip', priceMinor: 1_000, foodType: 'veg' },
              ],
            },
          ],
        },
        {
          id: id(40),
          name: 'Lassi',
          description: null,
          foodType: 'veg',
          taxRateBps: 1800,
          imageUrl: null,
          availability: 'sold_out',
          variants: [{ id: id(41), name: 'Regular', priceMinor: 9_900 }],
          addonGroups: [],
        },
        {
          id: id(50),
          name: 'Water',
          description: null,
          foodType: 'veg',
          taxRateBps: 1250,
          imageUrl: null,
          availability: 'available',
          variants: [{ id: id(51), name: 'Regular', priceMinor: 333 }],
          addonGroups: [],
        },
      ],
    },
  ],
};

const tikka = (
  extra: Partial<{ variantId: string; quantity: number; addonOptionIds: string[] }> = {},
) => ({
  itemId: id(10),
  variantId: id(12),
  quantity: 2,
  addonOptionIds: [id(22), id(31)],
  ...extra,
});

describe('order pricing', () => {
  it('prices sizes, add-ons and quantity, with GST added per line', () => {
    const result = priceOrder(
      menu,
      [tikka(), { itemId: id(50), variantId: id(51), quantity: 3, addonOptionIds: [] }],
      {
        taxInclusive: false,
      },
    );
    if (!result.ok) throw new Error('expected a price');
    const [line, water] = result.pricing.lines;
    expect(line).toMatchObject({
      itemName: 'Paneer Tikka',
      variantName: 'Full',
      unitPriceMinor: 35_000,
      subtotalMinor: 70_000,
      taxMinor: 3_500,
      totalMinor: 73_500,
      note: null,
    });
    expect(line?.addons.map((a) => `${a.groupName}: ${a.name}`)).toEqual([
      'Spice level: Hot',
      'Extras: Cheese',
    ]);
    // 3 × ₹3.33 = ₹9.99; 12.5 % of it is 124.875 paise → 125 (rounded once, per line).
    expect(water).toMatchObject({ subtotalMinor: 999, taxMinor: 125, totalMinor: 1_124 });
    expect(result.pricing).toMatchObject({
      subtotalMinor: 70_999,
      taxMinor: 3_625,
      totalMinor: 74_624,
      taxInclusive: false,
    });
  });

  it('can treat menu prices as including GST', () => {
    const result = priceOrder(menu, [tikka()], { taxInclusive: true });
    if (!result.ok) throw new Error('expected a price');
    expect(result.pricing).toMatchObject({ subtotalMinor: 70_000, totalMinor: 70_000 });
    expect(result.pricing.taxMinor).toBe(taxIncludedIn(70_000, 500));
    expect(result.pricing.taxMinor).toBe(3_333);
  });

  it('refuses what the outlet does not offer, one message per problem', () => {
    const result = priceOrder(
      menu,
      [
        { itemId: id(99), variantId: id(11), quantity: 1, addonOptionIds: [] },
        { itemId: id(40), variantId: id(41), quantity: 1, addonOptionIds: [] },
        tikka({ variantId: id(41) }),
        tikka({ addonOptionIds: [id(31)] }),
        tikka({ addonOptionIds: [id(21), id(22)] }),
        tikka({ addonOptionIds: [id(21), id(31), id(32), id(33)] }),
        tikka({ addonOptionIds: [id(21), id(99)] }),
        tikka({ addonOptionIds: [id(21), id(21)] }),
        tikka({ quantity: 21 }),
      ],
      { taxInclusive: false },
    );
    expect(result.ok).toBe(false);
    if (result.ok) return;
    expect(result.issues).toEqual([
      { line: 0, field: 'itemId', message: 'This dish is no longer on the menu' },
      { line: 1, field: 'itemId', message: 'Lassi is sold out' },
      { line: 2, field: 'variantId', message: 'This size of Paneer Tikka is no longer offered' },
      { line: 3, field: 'addonOptionIds', message: 'Choose 1 Spice level' },
      { line: 4, field: 'addonOptionIds', message: 'Choose 1 Spice level' },
      { line: 5, field: 'addonOptionIds', message: 'Choose up to 2 Extras' },
      {
        line: 6,
        field: 'addonOptionIds',
        message: 'An add-on for Paneer Tikka is no longer offered',
      },
      { line: 7, field: 'addonOptionIds', message: 'An add-on is chosen twice' },
      { line: 8, field: 'quantity', message: 'Order between 1 and 20' },
    ]);
  });
});

describe('taxIncludedIn', () => {
  it('splits a gross amount so net + tax is exact', () => {
    expect(taxIncludedIn(10_500, 500)).toBe(500);
    expect(taxIncludedIn(0, 500)).toBe(0);
    expect(taxIncludedIn(1_000, 0)).toBe(0);
    expect(taxIncludedIn(11_800, 1800)).toBe(1_800);
  });
});

describe('order schemas', () => {
  const valid = {
    lines: [{ itemId: id(10), variantId: id(12), quantity: 1, note: '  less oil ' }],
    expectedTotalMinor: 33_600,
  };

  it('accepts an order and tidies notes', () => {
    const parsed = placeOrderSchema.parse({ ...valid, note: '   ' });
    expect(parsed.lines[0]).toMatchObject({ addonOptionIds: [], note: 'less oil' });
    expect(parsed.note).toBeNull();
  });

  it('refuses empty, oversized and malformed orders', () => {
    expect(placeOrderSchema.safeParse({ ...valid, lines: [] }).success).toBe(false);
    expect(
      placeOrderSchema.safeParse({ ...valid, lines: Array(31).fill(valid.lines[0]) }).success,
    ).toBe(false);
    expect(
      placeOrderSchema.safeParse({ ...valid, lines: [{ ...valid.lines[0], quantity: 0 }] }).success,
    ).toBe(false);
    expect(
      placeOrderSchema.safeParse({ ...valid, lines: [{ ...valid.lines[0], quantity: 1.5 }] })
        .success,
    ).toBe(false);
    expect(
      placeOrderSchema.safeParse({ ...valid, lines: [{ ...valid.lines[0], note: 'a\u0007b' }] })
        .success,
    ).toBe(false);
    expect(placeOrderSchema.safeParse({ ...valid, priceMinor: 1 }).success).toBe(false);
    expect(placeOrderSchema.safeParse({ ...valid, expectedTotalMinor: 1.5 }).success).toBe(false);
    expect(
      placeOrderSchema.safeParse({ ...valid, lines: [{ ...valid.lines[0], unitPriceMinor: 1 }] })
        .success,
    ).toBe(false);
  });

  it('needs a reason to turn an order down', () => {
    expect(rejectOrderSchema.safeParse({ reason: '  ' }).success).toBe(false);
    expect(rejectOrderSchema.parse({ reason: ' Kitchen closed ' }).reason).toBe('Kitchen closed');
  });

  it('accepts idempotency keys of the right form', () => {
    expect(IDEMPOTENCY_KEY_PATTERN.test('0193f4b2-7c1d-7e2a-9f00-123456789abc')).toBe(true);
    expect(IDEMPOTENCY_KEY_PATTERN.test('short')).toBe(false);
    expect(IDEMPOTENCY_KEY_PATTERN.test('a'.repeat(65))).toBe(false);
    expect(IDEMPOTENCY_KEY_PATTERN.test('has spaces in the key!!')).toBe(false);
  });
});
