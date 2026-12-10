import type { OutletMenuDto } from '@dinegrid/shared';
import { describe, expect, it } from 'vitest';
import {
  addLine,
  itemCount,
  orderStatusText,
  placedNotice,
  priceCart,
  setQuantity,
  type CartLine,
} from './cart';

const MENU: OutletMenuDto = {
  branchId: 'b1',
  pricesIncludeTax: false,
  gstRateBps: 500,
  serviceChargeBps: 0,
  categories: [
    {
      id: 'mains',
      name: 'Mains',
      description: null,
      items: [
        {
          id: 'curry',
          name: 'Paneer Curry',
          description: null,
          foodType: 'veg',
          taxRateBps: 500,
          imageUrl: null,
          availability: 'available',
          variants: [
            { id: 'half', name: 'Half', priceMinor: 20000 },
            { id: 'full', name: 'Full', priceMinor: 35000 },
          ],
          addonGroups: [
            {
              id: 'spice',
              name: 'Spice level',
              minSelect: 1,
              maxSelect: 1,
              options: [
                { id: 'mild', name: 'Mild', priceMinor: 0, foodType: 'veg' },
                { id: 'hot', name: 'Hot', priceMinor: 0, foodType: 'veg' },
              ],
            },
          ],
        },
        {
          id: 'lassi',
          name: 'Lassi',
          description: null,
          foodType: 'veg',
          taxRateBps: 500,
          imageUrl: null,
          availability: 'sold_out',
          variants: [{ id: 'lassi-v', name: 'Regular', priceMinor: 9000 }],
          addonGroups: [],
        },
      ],
    },
  ],
};

const curry = (patch: Partial<CartLine> = {}): Omit<CartLine, 'key'> => ({
  itemId: 'curry',
  variantId: 'half',
  quantity: 1,
  addonOptionIds: ['mild'],
  note: null,
  ...patch,
});

describe('addLine', () => {
  it('adds to the line already there when the dish and its choices match', () => {
    let lines = addLine([], curry(), 'a');
    lines = addLine(lines, curry({ quantity: 2 }), 'b');
    expect(lines).toEqual([{ ...curry(), quantity: 3, key: 'a' }]);
  });

  it('keeps different choices, sizes and notes apart', () => {
    let lines = addLine([], curry(), 'a');
    lines = addLine(lines, curry({ addonOptionIds: ['hot'] }), 'b');
    lines = addLine(lines, curry({ variantId: 'full' }), 'c');
    lines = addLine(lines, curry({ note: 'No onion' }), 'd');
    expect(lines.map((l) => l.key)).toEqual(['a', 'b', 'c', 'd']);
  });

  it('caps one line at 20 and a basket at 30 lines', () => {
    const lines = addLine(addLine([], curry({ quantity: 15 }), 'a'), curry({ quantity: 15 }), 'b');
    expect(lines[0]?.quantity).toBe(20);
    let many: CartLine[] = [];
    for (let i = 0; i < 31; i++) many = addLine(many, curry({ note: `n${i}` }), `k${i}`);
    expect(many).toHaveLength(30);
  });
});

describe('setQuantity and itemCount', () => {
  it('changes, caps and removes lines', () => {
    let lines = addLine(addLine([], curry(), 'a'), curry({ variantId: 'full' }), 'b');
    lines = setQuantity(lines, 'a', 4);
    expect(itemCount(lines)).toBe(5);
    lines = setQuantity(lines, 'b', 99);
    expect(lines[1]?.quantity).toBe(20);
    lines = setQuantity(lines, 'a', 0);
    expect(lines.map((l) => l.key)).toEqual(['b']);
  });
});

describe('priceCart', () => {
  it('prices the basket with GST added on top', () => {
    const lines = addLine(
      addLine([], curry({ quantity: 2 }), 'a'),
      curry({ variantId: 'full' }),
      'b',
    );
    const { pricing, lines: priced, problems } = priceCart(MENU, lines);
    expect(problems.size).toBe(0);
    expect(pricing).toMatchObject({ subtotalMinor: 75000, taxMinor: 3750, totalMinor: 78750 });
    expect(priced.get('b')?.totalMinor).toBe(36750);
  });

  it('names the lines the menu no longer allows and prices the rest', () => {
    const lines: CartLine[] = [
      { ...curry(), key: 'a' },
      {
        itemId: 'lassi',
        variantId: 'lassi-v',
        quantity: 1,
        addonOptionIds: [],
        note: null,
        key: 'b',
      },
      { ...curry({ addonOptionIds: [] }), key: 'c' },
      { ...curry({ itemId: 'gone' }), key: 'd' },
    ];
    const { pricing, problems } = priceCart(MENU, lines);
    expect(problems.get('b')).toBe('Lassi is sold out');
    expect(problems.get('c')).toBe('Choose 1 Spice level');
    expect(problems.get('d')).toBe('This dish is no longer on the menu');
    expect(pricing?.totalMinor).toBe(21000);
  });

  it('has no total when nothing can be ordered', () => {
    const lines: CartLine[] = [{ ...curry({ itemId: 'gone' }), key: 'a' }];
    expect(priceCart(MENU, lines).pricing).toBeNull();
  });
});

describe('orderStatusText', () => {
  it('says where an order stands', () => {
    const manual = { rejectReason: null, confirmedAutomatically: false };
    expect(orderStatusText({ ...manual, status: 'placed' })).toBe('Sent, waiting for the staff');
    expect(orderStatusText({ ...manual, status: 'confirmed' })).toBe('Confirmed by the staff');
    expect(
      orderStatusText({ status: 'confirmed', rejectReason: null, confirmedAutomatically: true }),
    ).toBe('Confirmed');
    expect(orderStatusText({ ...manual, status: 'rejected', rejectReason: 'Kitchen closed' })).toBe(
      'Not accepted: Kitchen closed',
    );
    expect(orderStatusText({ ...manual, status: 'rejected' })).toBe('Not accepted');
  });

  it('follows the kitchen once the order is confirmed', () => {
    const confirmed = {
      status: 'confirmed',
      rejectReason: null,
      confirmedAutomatically: false,
    } as const;
    expect(orderStatusText({ ...confirmed, progress: 'queued' })).toBe('Confirmed by the staff');
    expect(orderStatusText({ ...confirmed, progress: null })).toBe('Confirmed by the staff');
    expect(orderStatusText({ ...confirmed, progress: 'preparing' })).toBe('Being prepared');
    expect(orderStatusText({ ...confirmed, progress: 'partially_ready' })).toBe('Partly ready');
    expect(orderStatusText({ ...confirmed, progress: 'ready' })).toBe('Ready to serve');
    expect(orderStatusText({ ...confirmed, progress: 'served' })).toBe('Served');
  });

  it('tells the guest whether the order still needs the staff', () => {
    expect(placedNotice({ number: 4, status: 'placed' })).toBe(
      'Order #4 is sent. The staff will confirm it shortly.',
    );
    expect(placedNotice({ number: 5, status: 'confirmed' })).toBe(
      'Order #5 is sent and confirmed.',
    );
  });
});
