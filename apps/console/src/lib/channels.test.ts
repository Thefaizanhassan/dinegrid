import { describe, expect, it } from 'vitest';
import { fulfilmentBadge, orderPlace, paiseFrom, sourceBadge } from './channels';

describe('order channels on staff screens (D-215)', () => {
  it('names table orders by table and platform orders by platform and id', () => {
    expect(orderPlace({ table: { id: 't', code: 'T4' }, platform: null })).toBe('Table T4');
    expect(
      orderPlace({
        table: null,
        platform: {
          name: 'Zomato',
          externalOrderId: '5521',
          capture: 'manual',
          customerName: null,
          customerPhone: null,
          paymentStatus: 'paid_online',
          paymentMethod: null,
          discountMinor: 0,
          deliveryChargeMinor: 0,
          packagingChargeMinor: 0,
          staffNote: null,
        },
      }),
    ).toBe('Zomato 5521');
  });

  it('badges platforms and non dine-in orders only', () => {
    expect(sourceBadge('dinegrid')).toBeNull();
    expect(sourceBadge('staff')).toBeNull();
    expect(sourceBadge('swiggy')?.text).toBe('Swiggy');
    expect(sourceBadge('other', 'Magicpin')?.text).toBe('Magicpin');
    expect(fulfilmentBadge('dine_in')).toBeNull();
    expect(fulfilmentBadge('delivery')).toBe('Delivery');
  });

  it('reads rupee amounts as paise', () => {
    expect(paiseFrom('249')).toBe(24900);
    expect(paiseFrom('249.5')).toBe(24950);
    expect(paiseFrom('')).toBe(0);
    expect(paiseFrom('12.345')).toBeNull();
    expect(paiseFrom('-3')).toBeNull();
  });
});
