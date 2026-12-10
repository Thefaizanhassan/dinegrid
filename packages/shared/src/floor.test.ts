import { describe, expect, it } from 'vitest';
import {
  countStages,
  floorTableStatus,
  orderStage,
  TABLE_CLOSED_HOLD_MS,
  type OrderStageCounts,
} from './floor';

const none: OrderStageCounts = { waiting: 0, in_kitchen: 0, ready: 0, served: 0 };
const at = (orders: Partial<OrderStageCounts>, billRequested = false) => ({
  sitting: { orders: { ...none, ...orders }, billRequested },
  lastClosedAt: null,
});
const NOW = 1_000_000_000;

describe('orderStage', () => {
  it('follows the order and its kitchen items; turned-down orders do not count', () => {
    expect(orderStage({ status: 'rejected', progress: null })).toBeNull();
    expect(orderStage({ status: 'placed', progress: null })).toBe('waiting');
    expect(orderStage({ status: 'confirmed', progress: 'queued' })).toBe('in_kitchen');
    expect(orderStage({ status: 'confirmed', progress: 'preparing' })).toBe('in_kitchen');
    expect(orderStage({ status: 'confirmed', progress: 'partially_ready' })).toBe('ready');
    expect(orderStage({ status: 'confirmed', progress: 'ready' })).toBe('ready');
    expect(orderStage({ status: 'confirmed', progress: 'served' })).toBe('served');
    // Confirmed before the kitchen display existed: cannot be followed, counts as served.
    expect(orderStage({ status: 'confirmed', progress: null })).toBe('served');
  });

  it('counts stages', () => {
    expect(countStages(['waiting', null, 'served', 'served'])).toEqual({
      waiting: 1,
      in_kitchen: 0,
      ready: 0,
      served: 2,
    });
  });
});

describe('floorTableStatus', () => {
  it('free with no sitting, and closed for a while after one closes', () => {
    expect(floorTableStatus({ sitting: null, lastClosedAt: null }, NOW)).toBe('free');
    expect(floorTableStatus({ sitting: null, lastClosedAt: NOW }, NOW)).toBe('closed');
    expect(
      floorTableStatus({ sitting: null, lastClosedAt: NOW - TABLE_CLOSED_HOLD_MS + 1 }, NOW),
    ).toBe('closed');
    expect(floorTableStatus({ sitting: null, lastClosedAt: NOW - TABLE_CLOSED_HOLD_MS }, NOW)).toBe(
      'free',
    );
  });

  it('seated, ordered and served follow the orders', () => {
    expect(floorTableStatus(at({}), NOW)).toBe('seated');
    expect(floorTableStatus(at({ waiting: 1 }), NOW)).toBe('ordered');
    expect(floorTableStatus(at({ in_kitchen: 1, served: 3 }), NOW)).toBe('ordered');
    expect(floorTableStatus(at({ ready: 1 }), NOW)).toBe('ordered');
    expect(floorTableStatus(at({ served: 2 }), NOW)).toBe('served');
  });

  it('a bill request comes first while it is open; an open sitting is never closed', () => {
    expect(floorTableStatus(at({}, true), NOW)).toBe('bill_requested');
    expect(floorTableStatus(at({ in_kitchen: 1 }, true), NOW)).toBe('bill_requested');
    expect(floorTableStatus({ ...at({}), lastClosedAt: NOW }, NOW)).toBe('seated');
  });
});
