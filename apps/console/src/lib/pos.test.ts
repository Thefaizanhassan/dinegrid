import type { FloorViewDto, OutletMenuDto } from '@dinegrid/shared';
import { describe, expect, it } from 'vitest';
import {
  choiceProblem,
  findDishes,
  needsChoice,
  tableChoices,
  takeOrderBody,
  customerBody,
} from './pos';

const ids = {
  tikka: '0190a000-0000-7000-8000-000000000001',
  half: '0190a000-0000-7000-8000-000000000002',
  full: '0190a000-0000-7000-8000-000000000003',
  spice: '0190a000-0000-7000-8000-000000000004',
  hot: '0190a000-0000-7000-8000-000000000005',
  lassi: '0190a000-0000-7000-8000-000000000006',
  regular: '0190a000-0000-7000-8000-000000000007',
};

const menu: OutletMenuDto = {
  branchId: 'b',
  pricesIncludeTax: false,
  gstRateBps: 500,
  serviceChargeBps: 0,
  categories: [
    {
      id: 'c1',
      name: 'Starters',
      description: null,
      items: [
        {
          id: ids.tikka,
          name: 'Paneer Tikka',
          description: null,
          foodType: 'veg',
          taxRateBps: 500,
          imageUrl: null,
          availability: 'available',
          variants: [
            { id: ids.half, name: 'Half', priceMinor: 18000 },
            { id: ids.full, name: 'Full', priceMinor: 32000 },
          ],
          addonGroups: [
            {
              id: ids.spice,
              name: 'Spice level',
              minSelect: 1,
              maxSelect: 1,
              options: [{ id: ids.hot, name: 'Hot', priceMinor: 0, foodType: 'veg' }],
            },
          ],
        },
      ],
    },
    {
      id: 'c2',
      name: 'Drinks',
      description: null,
      items: [
        {
          id: ids.lassi,
          name: 'Sweet Lassi',
          description: null,
          foodType: 'veg',
          taxRateBps: 500,
          imageUrl: null,
          availability: 'available',
          variants: [{ id: ids.regular, name: 'Regular', priceMinor: 9900 }],
          addonGroups: [],
        },
      ],
    },
    { id: 'c3', name: 'Empty', description: null, items: [] },
  ],
};

describe('taking an order at a table', () => {
  it('asks for choices only when a dish has sizes or add-ons', () => {
    expect(needsChoice(menu.categories[0]!.items[0]!)).toBe(true);
    expect(needsChoice(menu.categories[1]!.items[0]!)).toBe(false);
  });

  it('finds dishes by name or category, and hides empty categories', () => {
    expect(findDishes(menu, '').map((c) => c.name)).toEqual(['Starters', 'Drinks']);
    expect(findDishes(menu, 'lassi').map((c) => c.items.map((i) => i.name))).toEqual([
      ['Sweet Lassi'],
    ]);
    expect(findDishes(menu, 'STARTERS')[0]?.items).toHaveLength(1);
    expect(findDishes(menu, 'biryani')).toEqual([]);
  });

  it('names what is missing in a dish’s choices', () => {
    const line = { itemId: ids.tikka, variantId: ids.half, quantity: 1, note: null };
    expect(choiceProblem(menu, { ...line, addonOptionIds: [] })).toBe('Choose 1 Spice level');
    expect(choiceProblem(menu, { ...line, addonOptionIds: [ids.hot] })).toBeNull();
  });

  it('sends the lines, a trimmed note and the total shown', () => {
    const body = takeOrderBody(
      [
        {
          key: 'k',
          itemId: ids.lassi,
          variantId: ids.regular,
          quantity: 2,
          addonOptionIds: [],
          note: null,
        },
      ],
      '  window seat ',
      20790,
    );
    expect(body).toEqual({
      lines: [
        { itemId: ids.lassi, variantId: ids.regular, quantity: 2, addonOptionIds: [], note: null },
      ],
      note: 'window seat',
      expectedTotalMinor: 20790,
      customer: null,
    });
    expect(takeOrderBody([], '   ', 0).note).toBeNull();
  });

  it('lists tables by floor with their status', () => {
    const floor = {
      floors: [
        {
          id: 'f',
          name: 'Ground',
          tables: [{ table: { id: 't1', code: 'T1' }, status: 'free' }],
        },
      ],
    } as unknown as FloorViewDto;
    expect(tableChoices(floor, (s) => (s === 'free' ? 'Free' : s))).toEqual([
      { id: 't1', code: 'T1', label: 'Ground · T1 (Free)' },
    ]);
  });
});

describe('the customer on an order (D-247)', () => {
  it('is sent as typed, or not at all', () => {
    expect(customerBody({ name: ' ', phone: '' })).toBeNull();
    expect(takeOrderBody([], '', 100).customer).toBeNull();
    expect(takeOrderBody([], '', 100, { name: 'Asha', phone: '' }).customer).toEqual({
      name: 'Asha',
      phone: '',
    });
  });
});
