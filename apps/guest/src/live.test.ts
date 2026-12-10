import { REALTIME_EVENT_TYPES } from '@dinegrid/shared';
import { describe, expect, it } from 'vitest';
import { changeFor } from './live';

describe('changeFor', () => {
  it('reads orders again for order events and the table for everything else', () => {
    expect(changeFor('order.placed')).toEqual({ table: false, orders: true });
    expect(changeFor('order.rejected')).toEqual({ table: false, orders: true });
    expect(changeFor('dining.guest_joined')).toEqual({ table: true, orders: false });
    expect(changeFor('dining.closed')).toEqual({ table: true, orders: false });
    for (const type of REALTIME_EVENT_TYPES) {
      const change = changeFor(type);
      expect(change.table || change.orders).toBe(true);
    }
  });
});
