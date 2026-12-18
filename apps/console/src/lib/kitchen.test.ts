import type { KitchenItemDto, KitchenTicketDto, MenuItemDto } from '@dinegrid/shared';
import { describe, expect, it } from 'vitest';
import {
  dishesByCategory,
  draftFrom,
  itemsAt,
  kitchenActions,
  routeChanges,
  stationParam,
} from './kitchen';

const all = { kitchen: true, serve: true };

describe('kitchenActions', () => {
  it('offers the next step and the step back', () => {
    expect(kitchenActions('queued', all).map((a) => [a.label, a.to])).toEqual([
      ['Start', 'preparing'],
    ]);
    expect(kitchenActions('preparing', all).map((a) => [a.label, a.to])).toEqual([
      ['Ready', 'ready'],
      ['Undo', 'queued'],
    ]);
    expect(kitchenActions('ready', all).map((a) => [a.label, a.to])).toEqual([
      ['Served', 'served'],
      ['Undo', 'preparing'],
    ]);
    expect(kitchenActions('served', all).map((a) => [a.label, a.to])).toEqual([['Undo', 'ready']]);
  });

  it('never skips a step', () => {
    const order = ['queued', 'preparing', 'ready', 'served'] as const;
    for (const status of order) {
      for (const action of kitchenActions(status, all)) {
        expect(Math.abs(order.indexOf(action.to) - order.indexOf(status))).toBe(1);
        expect(action.from).toBe(status);
      }
    }
  });

  it('keeps serving for front-of-house staff and the kitchen steps for the kitchen', () => {
    const kitchen = { kitchen: true, serve: false };
    expect(kitchenActions('ready', kitchen).map((a) => a.label)).toEqual(['Undo']);
    expect(kitchenActions('served', kitchen)).toEqual([]);
    const waiter = { kitchen: false, serve: true };
    expect(kitchenActions('queued', waiter)).toEqual([]);
    expect(kitchenActions('preparing', waiter)).toEqual([]);
    expect(kitchenActions('ready', waiter).map((a) => a.label)).toEqual(['Served']);
    expect(kitchenActions('served', waiter).map((a) => a.label)).toEqual(['Undo']);
  });
});

function item(id: string, status: KitchenItemDto['status']): KitchenItemDto {
  return {
    id,
    orderId: 'o',
    stationId: null,
    status,
    itemName: 'Dish',
    variantName: 'Regular',
    foodType: 'veg',
    quantity: 1,
    addons: [],
    note: null,
    queuedAt: 1,
    startedAt: null,
    readyAt: null,
    version: 1,
  };
}

describe('itemsAt', () => {
  it('picks the items a ticket button moves', () => {
    const ticket: KitchenTicketDto = {
      orderId: 'o',
      number: 1,
      tableCode: 'T1',
      guestName: null,
      note: null,
      source: 'dinegrid',
      fulfilment: 'dine_in',
      platform: null,
      queuedAt: 1,
      items: [item('a', 'queued'), item('b', 'preparing'), item('c', 'queued')],
    };
    expect(itemsAt(ticket, 'queued')).toEqual(['a', 'c']);
    expect(itemsAt(ticket, 'preparing')).toEqual(['b']);
    expect(itemsAt(ticket, 'ready')).toEqual([]);
  });
});

describe('stationParam', () => {
  it('keeps known stations and falls back to all', () => {
    expect(stationParam(null, ['s1'])).toBe('all');
    expect(stationParam('none', ['s1'])).toBe('none');
    expect(stationParam('s1', ['s1'])).toBe('s1');
    expect(stationParam('gone', ['s1'])).toBe('all');
  });
});

describe('routing helpers', () => {
  it('groups dishes by category in menu order and leaves out empty ones', () => {
    const cat = (id: string, sortOrder: number) => ({
      id,
      name: id,
      description: null,
      sortOrder,
      status: 'active' as const,
      archivedAt: null,
      createdAt: 0,
      updatedAt: 0,
    });
    const dish = (id: string, categoryId: string, sortOrder: number) =>
      ({ id, categoryId, sortOrder }) as MenuItemDto;
    const groups = dishesByCategory({
      categories: [cat('mains', 2), cat('starters', 1), cat('empty', 0)],
      items: [dish('b', 'starters', 2), dish('a', 'starters', 1), dish('c', 'mains', 1)],
    });
    expect(groups.map((g) => [g.category.id, g.items.map((i) => i.id)])).toEqual([
      ['starters', ['a', 'b']],
      ['mains', ['c']],
    ]);
  });

  it('sends only what changed, and null for the default station', () => {
    const saved = [
      { itemId: 'a', stationId: 's1' },
      { itemId: 'b', stationId: 's1' },
    ];
    const draft = { ...draftFrom(saved), a: 's2', b: '', c: 's1', d: '' };
    expect(routeChanges(saved, draft)).toEqual([
      [
        { itemId: 'a', stationId: 's2' },
        { itemId: 'b', stationId: null },
        { itemId: 'c', stationId: 's1' },
      ],
    ]);
    expect(routeChanges(saved, draftFrom(saved))).toEqual([]);
  });

  it('splits large changes into requests the API takes', () => {
    const draft = Object.fromEntries(
      Array.from({ length: 205 }, (_, i) => [`d${String(i).padStart(3, '0')}`, 's1']),
    );
    expect(routeChanges([], draft).map((c) => c.length)).toEqual([100, 100, 5]);
  });
});
