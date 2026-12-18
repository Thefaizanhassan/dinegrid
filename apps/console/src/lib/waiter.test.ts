import type { AssistanceRequestDto, OrderDto, WaiterTableDto } from '@dinegrid/shared';
import { describe, expect, it } from 'vitest';
import { callText, callsAt, newCalls, readyLines, tableSummary } from './waiter';

const line = (id: string, kitchenStatus: OrderDto['lines'][number]['kitchenStatus']) =>
  ({ id, kitchenStatus }) as OrderDto['lines'][number];
const order = (status: OrderDto['status'], lines: OrderDto['lines']) =>
  ({ id: crypto.randomUUID(), status, lines }) as OrderDto;
const call = (id: string, kind: 'call_waiter' | 'bill', tableId = 't1') =>
  ({ id, kind, table: { id: tableId, code: tableId.toUpperCase() } }) as AssistanceRequestDto;

describe('readyLines', () => {
  it('takes the lines at the pass of confirmed orders', () => {
    const orders = [
      order('confirmed', [line('a', 'ready'), line('b', 'preparing'), line('c', 'served')]),
      order('confirmed', [line('d', 'ready')]),
      order('placed', [line('e', null)]),
    ];
    expect(readyLines(orders)).toEqual(['a', 'd']);
  });
});

describe('newCalls', () => {
  it('finds calls not seen before, and none on the first look', () => {
    const now = [call('1', 'bill'), call('2', 'call_waiter')];
    expect(newCalls(null, now)).toEqual([]);
    expect(newCalls(['1'], now).map((r) => r.id)).toEqual(['2']);
    expect(newCalls(['1', '2'], now)).toEqual([]);
  });
});

describe('call wording and grouping', () => {
  it('says what the table wants and keeps each table’s calls on its card', () => {
    expect(callText(call('1', 'bill'))).toBe('Table T1 asks for the bill');
    expect(callText(call('1', 'call_waiter'))).toBe('Table T1 calls a waiter');
    const all = [call('1', 'bill'), call('2', 'call_waiter', 't2')];
    expect(callsAt(all, 't2').map((r) => r.id)).toEqual(['2']);
  });
});

describe('tableSummary', () => {
  it('counts guests and orders', () => {
    const table = (guests: number, orders: OrderDto[]) =>
      ({
        sitting: guests < 0 ? null : { guests: Array.from({ length: guests }) },
        orders,
      }) as unknown as WaiterTableDto;
    expect(tableSummary(table(-1, []))).toBe('No guests');
    expect(tableSummary(table(1, []))).toBe('1 guest · no orders yet');
    expect(
      tableSummary(table(3, [order('confirmed', []), order('rejected', []), order('placed', [])])),
    ).toBe('3 guests · 2 orders');
  });
});
