import type { FloorTableDto } from '@dinegrid/shared';
import { describe, expect, it } from 'vitest';
import { ordersText, refreshDelay, tableDetail } from './floor';

const NOW = 10_000_000;
const tile = (over: Partial<FloorTableDto>): FloorTableDto => ({
  table: { id: 't1', code: 'T1', seats: 4, position: null },
  status: 'free',
  sitting: null,
  waiter: null,
  waiterCalled: false,
  orders: { waiting: 0, in_kitchen: 0, ready: 0, served: 0 },
  closedAt: null,
  freeAt: null,
  ...over,
});

describe('ordersText', () => {
  it('names what is not yet served', () => {
    expect(ordersText({ waiting: 1, in_kitchen: 2, ready: 1, served: 3 })).toBe(
      '1 waiting · 2 in the kitchen · 1 ready',
    );
    expect(ordersText({ waiting: 0, in_kitchen: 0, ready: 0, served: 2 })).toBe('');
  });
});

describe('tableDetail', () => {
  it('guests and time for an open table, the wait for a closed one, seats for a free one', () => {
    expect(tableDetail(tile({}), NOW)).toBe('4 seats');
    expect(
      tableDetail(tile({ sitting: { id: 's', openedAt: NOW - 25 * 60_000, guests: 1 } }), NOW),
    ).toMatch(/^1 guest · /);
    expect(tableDetail(tile({ status: 'closed', freeAt: NOW + 2.5 * 60_000 }), NOW)).toBe(
      'Free again in 3 min',
    );
    expect(tableDetail(tile({ status: 'closed', freeAt: NOW - 1 }), NOW)).toBe(
      'Free again in 1 min',
    );
  });
});

describe('refreshDelay', () => {
  it('waits until just after the next change, at least a second', () => {
    expect(refreshDelay(null, NOW)).toBeNull();
    expect(refreshDelay(NOW + 60_000, NOW)).toBe(60_500);
    expect(refreshDelay(NOW - 5_000, NOW)).toBe(1_000);
  });
});
