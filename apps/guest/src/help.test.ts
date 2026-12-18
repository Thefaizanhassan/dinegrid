import type { GuestAssistanceDto } from '@dinegrid/shared';
import { describe, expect, it } from 'vitest';
import { helpStatusText, openOf } from './help';

const request = (over: Partial<GuestAssistanceDto>): GuestAssistanceDto => ({
  id: 'r1',
  kind: 'call_waiter',
  status: 'open',
  createdAt: 1,
  acknowledgedAt: null,
  isYours: true,
  ...over,
});

describe('helpStatusText', () => {
  it('says what was asked for and whether a waiter has seen it', () => {
    expect(helpStatusText(request({}))).toBe('Waiter called. Someone will be with you shortly.');
    expect(helpStatusText(request({ status: 'acknowledged' }))).toBe('A waiter is on the way.');
    expect(helpStatusText(request({ kind: 'bill' }))).toBe(
      'Bill requested. Someone will be with you shortly.',
    );
    expect(helpStatusText(request({ kind: 'bill', status: 'acknowledged' }))).toBe(
      'Bill requested. A waiter is bringing it.',
    );
  });
});

describe('openOf', () => {
  it('finds the request of a kind that still needs someone', () => {
    const list = [
      request({ id: 'a', status: 'resolved' }),
      request({ id: 'b', kind: 'bill', status: 'acknowledged' }),
    ];
    expect(openOf(list, 'call_waiter')).toBeUndefined();
    expect(openOf(list, 'bill')?.id).toBe('b');
  });
});
