import { describe, expect, it } from 'vitest';
import { ApiError } from './api';
import { billGapOf, billGapText } from './close-table';

describe('closing a table with orders not billed (D-226)', () => {
  it('reads the refusal and nothing else', () => {
    const refusal = new ApiError(409, 'BILL_REQUIRED', 'x', {
      waitingOrders: [3],
      unbilledOrders: [1, 2],
    });
    expect(billGapOf(refusal)).toEqual({ waitingOrders: [3], unbilledOrders: [1, 2] });
    expect(billGapOf(new ApiError(409, 'CONFLICT', 'x'))).toBeNull();
    expect(billGapOf(new Error('x'))).toBeNull();
    expect(billGapOf(new ApiError(409, 'BILL_REQUIRED', 'x', {}))).toEqual({
      waitingOrders: [],
      unbilledOrders: [],
    });
  });

  it('says what to do in words', () => {
    expect(billGapText({ waitingOrders: [3], unbilledOrders: [1, 2] })).toBe(
      'Order #3 is waiting for staff: confirm or turn it down. Orders #1, #2 are not on a bill yet. Prepare the bill, then close the table. Nothing has been closed.',
    );
    expect(billGapText({ waitingOrders: [], unbilledOrders: [4] })).toBe(
      'Order #4 is not on a bill yet. Prepare the bill, then close the table. Nothing has been closed.',
    );
    expect(billGapText({ waitingOrders: [], unbilledOrders: [] })).toMatch(/^An order came in/);
  });
});
