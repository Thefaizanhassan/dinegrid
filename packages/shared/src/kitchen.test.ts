import { describe, expect, it } from 'vitest';
import {
  createStationSchema,
  KITCHEN_ITEM_STATUSES,
  kitchenChangeSchema,
  kitchenStep,
  kitchenStepPermission,
  nextKitchenStatus,
  orderProgress,
  setStationRoutesSchema,
  updateStationSchema,
} from './kitchen';

const A = '0190b2a4-1c2d-7e3f-8a4b-5c6d7e8f9a0b';
const B = '0190b2a4-1c2d-7e3f-8a4b-5c6d7e8f9a0c';

describe('kitchen steps', () => {
  it('allow one step on or one back, never a skip or standing still', () => {
    expect(kitchenStep('queued', 'preparing')).toBe('forward');
    expect(kitchenStep('preparing', 'ready')).toBe('forward');
    expect(kitchenStep('ready', 'served')).toBe('forward');
    expect(kitchenStep('served', 'ready')).toBe('back');
    expect(kitchenStep('preparing', 'queued')).toBe('back');
    expect(kitchenStep('queued', 'ready')).toBeNull();
    expect(kitchenStep('queued', 'served')).toBeNull();
    expect(kitchenStep('served', 'queued')).toBeNull();
    for (const s of KITCHEN_ITEM_STATUSES) expect(kitchenStep(s, s)).toBeNull();
  });

  it('name the next step', () => {
    expect(nextKitchenStatus('queued')).toBe('preparing');
    expect(nextKitchenStatus('ready')).toBe('served');
    expect(nextKitchenStatus('served')).toBeNull();
  });

  it('leave serving to front-of-house staff', () => {
    expect(kitchenStepPermission('ready', 'served')).toBe('order.serve');
    expect(kitchenStepPermission('served', 'ready')).toBe('order.serve');
    expect(kitchenStepPermission('preparing', 'ready')).toBe('kitchen.update');
    expect(kitchenStepPermission('ready', 'preparing')).toBe('kitchen.update');
  });
});

describe('orderProgress', () => {
  it('works out where an order stands from its lines', () => {
    expect(orderProgress([])).toBeNull();
    expect(orderProgress([null, null])).toBeNull();
    expect(orderProgress(['queued', 'queued'])).toBe('queued');
    expect(orderProgress(['queued', 'preparing'])).toBe('preparing');
    expect(orderProgress(['preparing', 'ready'])).toBe('partially_ready');
    expect(orderProgress(['queued', 'served'])).toBe('partially_ready');
    expect(orderProgress(['ready', 'served'])).toBe('ready');
    expect(orderProgress(['ready', 'ready'])).toBe('ready');
    expect(orderProgress(['served', 'served'])).toBe('served');
    // Lines without a kitchen item do not count.
    expect(orderProgress([null, 'served'])).toBe('served');
  });
});

describe('station schemas', () => {
  it('trim names and need something to change', () => {
    expect(createStationSchema.parse({ name: '  Tandoor ' })).toEqual({ name: 'Tandoor' });
    expect(createStationSchema.safeParse({ name: ' ' }).success).toBe(false);
    expect(createStationSchema.safeParse({ name: 'x'.repeat(41) }).success).toBe(false);
    expect(updateStationSchema.safeParse({}).success).toBe(false);
    expect(updateStationSchema.parse({ isDefault: true })).toEqual({ isDefault: true });
  });

  it('take each dish once, with a station or none', () => {
    expect(
      setStationRoutesSchema.safeParse({ routes: [{ itemId: A, stationId: null }] }).success,
    ).toBe(true);
    expect(setStationRoutesSchema.safeParse({ routes: [] }).success).toBe(false);
    expect(
      setStationRoutesSchema.safeParse({
        routes: [
          { itemId: A, stationId: B },
          { itemId: A, stationId: null },
        ],
      }).success,
    ).toBe(false);
  });
});

describe('kitchenChangeSchema', () => {
  it('moves distinct items one step', () => {
    expect(
      kitchenChangeSchema.safeParse({ itemIds: [A, B], from: 'queued', to: 'preparing' }).success,
    ).toBe(true);
    expect(
      kitchenChangeSchema.safeParse({ itemIds: [A], from: 'queued', to: 'ready' }).success,
    ).toBe(false);
    expect(
      kitchenChangeSchema.safeParse({ itemIds: [A, A], from: 'queued', to: 'preparing' }).success,
    ).toBe(false);
    expect(
      kitchenChangeSchema.safeParse({ itemIds: [], from: 'queued', to: 'preparing' }).success,
    ).toBe(false);
    expect(
      kitchenChangeSchema.safeParse({ itemIds: Array(51).fill(A), from: 'queued', to: 'preparing' })
        .success,
    ).toBe(false);
  });
});
