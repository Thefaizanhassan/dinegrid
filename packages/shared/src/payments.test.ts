import { describe, expect, it } from 'vitest';
import { rupeesText } from './money';
import { lineShares, recordPaymentSchema, splitEqually } from './payments';

describe('splitEqually', () => {
  it('shares whole rupees, odd rupees to the first payers, always adding up', () => {
    expect(splitEqually(1_331_00, 3)).toEqual([444_00, 444_00, 443_00]);
    expect(splitEqually(1_000_00, 4)).toEqual([250_00, 250_00, 250_00, 250_00]);
    expect(splitEqually(500_00, 1)).toEqual([500_00]);
    expect(splitEqually(2_00, 3)).toEqual([1_00, 1_00, 0]);
    for (const parts of [2, 3, 5, 7]) {
      expect(splitEqually(9_999_00, parts).reduce((a, b) => a + b, 0)).toBe(9_999_00);
    }
  });

  it('refuses no payers or an amount with paise', () => {
    expect(() => splitEqually(100_00, 0)).toThrow(RangeError);
    expect(() => splitEqually(100_50, 2)).toThrow(RangeError);
  });
});

describe('lineShares', () => {
  const lines = [
    { orderItemId: 'a', amountMinor: 300_00 },
    { orderItemId: 'b', amountMinor: 200_00 },
    { orderItemId: 'c', amountMinor: 99_00 },
  ];

  it('spreads the total (with GST and the rest) over the lines in proportion', () => {
    const shares = lineShares(lines, 630_00);
    expect([...shares.entries()]).toEqual([
      ['a', 316_00],
      ['b', 210_00],
      ['c', 104_00],
    ]);
    expect([...shares.values()].reduce((x, y) => x + y, 0)).toBe(630_00);
  });

  it('shares a total among free lines equally, and has nothing for no lines', () => {
    expect([...lineShares([{ orderItemId: 'a', amountMinor: 0 }], 0).values()]).toEqual([0]);
    expect(lineShares([], 100_00).size).toBe(0);
  });
});

describe('recordPaymentSchema', () => {
  const ok = (body: Record<string, unknown>) =>
    recordPaymentSchema.safeParse({ payerLabel: null, expectedDueMinor: 1_000_00, ...body });
  const messages = (body: Record<string, unknown>) =>
    ok(body).error?.issues.map((i) => `${i.path.join('.')}: ${i.message}`) ?? [];

  it('takes cash with change, and card or UPI with a reference', () => {
    expect(ok({ method: 'cash', amountMinor: 600_00, tenderedMinor: 2_000_00 }).success).toBe(true);
    const card = ok({ method: 'card', amountMinor: 1_000_00, reference: ' 0042-AX ' });
    expect(card.data).toMatchObject({ reference: '0042-AX', payerLabel: null });
    expect(ok({ method: 'upi', amountMinor: 100_00, reference: '412345678901' }).success).toBe(
      true,
    );
    expect(
      ok({ method: 'upi', amountMinor: 100_00, reference: 'T2512101530', payerLabel: '  ' }).data,
    ).toMatchObject({ payerLabel: null });
  });

  it('refuses what cannot be right', () => {
    expect(messages({ method: 'cash', amountMinor: 1_100_00, tenderedMinor: 1_100_00 })).toEqual([
      'amountMinor: That is more than is due on the bill',
    ]);
    expect(messages({ method: 'cash', amountMinor: 0, tenderedMinor: 0 })).toEqual([
      'amountMinor: The amount must be at least ₹1',
      'tenderedMinor: The cash received must be at least ₹1',
    ]);
    expect(messages({ method: 'cash', amountMinor: 100_00, tenderedMinor: 2_100_00 })).toEqual([
      'tenderedMinor: The change would be ₹2,000 or more. Check the cash received.',
    ]);
    expect(
      messages({ method: 'card', amountMinor: 100_00, reference: '4111-1111-1111-1111' }),
    ).toEqual([
      'reference: Do not enter a card number: use the approval code or the last 4 digits',
    ]);
    expect(messages({ method: 'card', amountMinor: 100_00, reference: '#1234' })).toEqual([
      'reference: Use letters, digits, spaces, dots, slashes or hyphens',
    ]);
    expect(ok({ method: 'card', amountMinor: 100_00 }).success).toBe(false);
    expect(ok({ method: 'online', amountMinor: 100_00 }).success).toBe(false);
    expect(
      ok({ method: 'cash', amountMinor: 100_00, tenderedMinor: 100_00, reference: 'X123' }).success,
    ).toBe(false);
  });
});

describe('rupeesText', () => {
  it('writes rupees the Indian way', () => {
    expect(rupeesText(1_331_00)).toBe('₹1,331');
    expect(rupeesText(1_23_456_50)).toBe('₹1,23,456.50');
  });
});
