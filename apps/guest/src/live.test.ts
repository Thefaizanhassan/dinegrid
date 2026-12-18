import { REALTIME_EVENT_TYPES } from '@dinegrid/shared';
import { describe, expect, it } from 'vitest';
import { changeFor } from './live';

describe('changeFor', () => {
  it('reads orders again for order events, help for requests and the table otherwise', () => {
    expect(changeFor('order.placed')).toEqual({ table: false, orders: true, help: false });
    expect(changeFor('order.rejected')).toEqual({ table: false, orders: true, help: false });
    expect(changeFor('assistance.updated')).toEqual({ table: false, orders: false, help: true });
    expect(changeFor('dining.guest_joined')).toEqual({ table: true, orders: false, help: false });
    expect(changeFor('dining.closed')).toEqual({ table: true, orders: false, help: true });
    for (const type of REALTIME_EVENT_TYPES) {
      const change = changeFor(type);
      expect(change.table || change.orders || change.help).toBe(true);
    }
  });
});
