import { describe, expect, it } from 'vitest';
import { billTitle, discountInput, NO_DISCOUNT, preparedBill, taxLines } from './bills';

const draft = {
  lines: [
    {
      orderItemId: 'a',
      orderNumber: 1,
      description: 'Paneer Tikka (Full)',
      quantity: 2,
      unitPriceMinor: 35_000,
      amountMinor: 70_000,
      taxRateBps: 500,
    },
    {
      orderItemId: 'b',
      orderNumber: 1,
      description: 'Lassi',
      quantity: 1,
      unitPriceMinor: 9_900,
      amountMinor: 9_900,
      taxRateBps: 500,
    },
  ],
};

describe('discountInput', () => {
  it('reads a percentage or an amount in rupees, and none', () => {
    expect(discountInput(NO_DISCOUNT)).toBeNull();
    expect(discountInput({ kind: 'percent', value: '12.5', reason: 'Regular' })).toEqual({
      kind: 'percent',
      bps: 1250,
      reason: 'Regular',
    });
    expect(discountInput({ kind: 'amount', value: '50', reason: 'Late dish' })).toEqual({
      kind: 'amount',
      minor: 5_000,
      reason: 'Late dish',
    });
    expect(discountInput({ kind: 'amount', value: 'abc', reason: 'x' })).toMatchObject({
      minor: Number.NaN,
    });
  });
});

describe('preparedBill', () => {
  it('prices the draft as the server will, and says what the screen showed', () => {
    const plain = preparedBill(draft, 1000, null, false);
    expect(plain.totals).toMatchObject({ serviceChargeMinor: 7_990, totalMinor: 92_300 });
    expect(plain.body).toEqual({
      discount: null,
      serviceChargeRemoved: false,
      expectedLineCount: 2,
      expectedTotalMinor: 92_300,
    });

    const off = preparedBill(draft, 1000, null, true);
    expect(off.totals).toMatchObject({ serviceChargeMinor: 0, totalMinor: 83_900 });
    expect(off.body.serviceChargeRemoved).toBe(true);

    const discount = { kind: 'percent' as const, bps: 1000, reason: 'Regular guest' };
    const less = preparedBill(draft, 0, discount, false);
    expect(less.totals).toMatchObject({ discountMinor: 7_990, totalMinor: 75_500 });
    expect(less.body.discount).toBe(discount);
  });

  it('shows the bill without a discount it cannot read yet', () => {
    const typing = preparedBill(draft, 0, { kind: 'amount', minor: Number.NaN, reason: '' }, false);
    expect(typing.totals.discountMinor).toBe(0);
  });
});

describe('taxLines and billTitle', () => {
  it('split each GST rate into CGST and SGST, and name the document', () => {
    const { totals } = preparedBill(draft, 0, null, false);
    expect(taxLines(totals)).toEqual([
      { label: 'CGST 2.5 %', amountMinor: 1_998 },
      { label: 'SGST 2.5 %', amountMinor: 1_998 },
    ]);
    expect(
      billTitle({
        documentKind: 'tax_invoice',
        invoice: { number: 'BLR01/7', financialYear: '2026-27', issuedAt: 0, issuedBy: null },
      }),
    ).toBe('Tax invoice BLR01/7 · 2026-27');
    expect(billTitle({ documentKind: 'bill', invoice: null })).toBe('Bill');
  });
});
