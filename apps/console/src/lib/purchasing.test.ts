import { describe, expect, it } from 'vitest';
import { orderMessage } from './purchasing';

describe('the message to a supplier', () => {
  it('names the restaurant, each ingredient, its quantity and agreed price', () => {
    const line = (name: string, quantity: number, costPer1000Minor: number) => ({
      ingredient: { id: name, name, unit: 'g' as const },
      quantity,
      receivedQuantity: 0,
      costPer1000Minor,
      amountMinor: 0,
    });
    expect(
      orderMessage(
        {
          number: 7,
          note: 'Before 9 am',
          lines: [line('Paneer', 5_000, 45_000), line('Salt', 500, 0)],
        },
        'Spice Route',
        'MG Road',
      ),
    ).toBe(
      'Purchase order #7 from Spice Route, MG Road\n- Paneer: 5 kg at ₹450 per kg\n- Salt: 500 g\nBefore 9 am',
    );
  });
});
