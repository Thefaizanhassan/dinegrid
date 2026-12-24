import { describe, expect, it } from 'vitest';
import {
  billStatusLabel,
  billTitle,
  changeToGive,
  discountInput,
  newPaymentForm,
  NO_DISCOUNT,
  paymentDetails,
  paymentInput,
  preparedBill,
  refundableOf,
  rupeesInput,
  taxLines,
} from './bills';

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
      customerId: null,
      couponCode: null,
      redeemPoints: 0,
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

  it('takes off what the server said a coupon and points are worth, not as a staff discount', () => {
    const offer = {
      customerId: 'c',
      couponCode: 'WELCOME10',
      redeemPoints: 50,
      discountMinor: 7_990,
    };
    const { totals, body } = preparedBill(draft, 0, null, false, offer);
    expect(totals).toMatchObject({ discountMinor: 7_990, totalMinor: 75_500 });
    expect(body).toMatchObject({
      discount: null,
      customerId: 'c',
      couponCode: 'WELCOME10',
      redeemPoints: 50,
      expectedTotalMinor: 75_500,
    });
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

describe('payment form', () => {
  const base = { method: 'cash' as const, amount: '600', tendered: '', reference: '', payer: '' };

  it('starts with the whole amount due, by cash', () => {
    expect(newPaymentForm(1_331_00)).toEqual({ ...base, amount: '1331' });
    expect(rupeesInput(1_331_50)).toBe('1331.50');
  });

  it('sends cash with what was handed over, or the exact amount when left empty', () => {
    expect(paymentInput(base, 1_331_00)).toEqual({
      method: 'cash',
      amountMinor: 600_00,
      tenderedMinor: 600_00,
      payerLabel: '',
      expectedDueMinor: 1_331_00,
    });
    expect(paymentInput({ ...base, tendered: '2000' }, 1_331_00)).toMatchObject({
      tenderedMinor: 2_000_00,
    });
    expect(changeToGive({ ...base, tendered: '2000' })).toBe(1_400_00);
    expect(changeToGive({ ...base, tendered: '500' })).toBeNull();
    expect(changeToGive(base)).toBeNull();
  });

  it('sends card and UPI with their reference, and unreadable amounts as NaN', () => {
    expect(
      paymentInput({ ...base, method: 'upi', reference: 'RRN1', payer: 'Ravi' }, 600_00),
    ).toEqual({
      method: 'upi',
      amountMinor: 600_00,
      reference: 'RRN1',
      payerLabel: 'Ravi',
      expectedDueMinor: 600_00,
    });
    expect(paymentInput({ ...base, amount: 'six' }, 600_00).amountMinor).toBeNaN();
  });

  it('describes payments', () => {
    const p = {
      id: 'p',
      method: 'cash' as const,
      amountMinor: 100_00,
      tenderedMinor: 500_00,
      changeMinor: 400_00,
      reference: null,
      payerLabel: null,
      receivedAt: 0,
      receivedBy: null,
      refundedMinor: 0,
    };
    expect(paymentDetails(p)).toBe('Cash · ₹500.00 received, ₹400.00 change');
    expect(paymentDetails({ ...p, tenderedMinor: 100_00, changeMinor: 0 })).toBe('Cash');
    expect(
      paymentDetails({
        ...p,
        method: 'card',
        tenderedMinor: null,
        changeMinor: null,
        reference: 'AUTH 4821',
      }),
    ).toBe('Card · AUTH 4821');
  });
});

describe('refunds and credit notes on the bill (Task 4.7)', () => {
  it('a payment can be refunded up to what is not refunded yet', () => {
    expect(refundableOf({ amountMinor: 500_00, refundedMinor: 0 })).toBe(500_00);
    expect(refundableOf({ amountMinor: 500_00, refundedMinor: 120_00 })).toBe(380_00);
    expect(refundableOf({ amountMinor: 500_00, refundedMinor: 500_00 })).toBe(0);
  });

  it('names the state of a bill in lists', () => {
    const base = { paidMinor: 0, refundedMinor: 0, creditedMinor: 0 };
    expect(billStatusLabel({ ...base, status: 'issued' })).toBe('Unpaid');
    expect(billStatusLabel({ ...base, status: 'issued', paidMinor: 100_00 })).toBe('Part paid');
    // Everything paid was given back: nothing is kept.
    expect(
      billStatusLabel({ ...base, status: 'issued', paidMinor: 100_00, refundedMinor: 100_00 }),
    ).toBe('Unpaid');
    expect(billStatusLabel({ ...base, status: 'paid', paidMinor: 100_00 })).toBe('Paid');
    expect(
      billStatusLabel({
        status: 'paid',
        paidMinor: 100_00,
        refundedMinor: 20_00,
        creditedMinor: 20_00,
      }),
    ).toBe('Paid (part refunded)');
    expect(billStatusLabel({ ...base, status: 'cancelled', creditedMinor: 100_00 })).toBe(
      'Cancelled',
    );
  });
});
