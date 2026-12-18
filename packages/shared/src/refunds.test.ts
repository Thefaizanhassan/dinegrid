import { describe, expect, it } from 'vitest';
import {
  billDueMinor,
  creditNoteNumber,
  creditNoteSchema,
  creditNoteSplit,
  prefixOfInvoice,
  refundPaymentSchema,
} from './refunds';

describe('credit note numbers', () => {
  it('have their own series beside the invoices, within 16 characters', () => {
    expect(creditNoteNumber('BLR01', 12)).toBe('BLR01/C12');
    expect(prefixOfInvoice('BLR01/123')).toBe('BLR01');
    expect(creditNoteNumber(prefixOfInvoice('ABCDEFGH/99'), 999_999).length).toBeLessThanOrEqual(
      16,
    );
  });
});

describe('billDueMinor', () => {
  it('takes credit notes off the total and counts only money kept', () => {
    const bill = { totalMinor: 1000_00, paidMinor: 0, creditedMinor: 0, refundedMinor: 0 };
    expect(billDueMinor(bill)).toBe(1000_00);
    expect(billDueMinor({ ...bill, creditedMinor: 200_00 })).toBe(800_00);
    expect(billDueMinor({ ...bill, paidMinor: 1000_00 })).toBe(0);
    // Paid, then ₹300 refunded with a ₹300 credit note: still settled.
    expect(
      billDueMinor({ ...bill, paidMinor: 1000_00, creditedMinor: 300_00, refundedMinor: 300_00 }),
    ).toBe(0);
  });
});

describe('creditNoteSplit', () => {
  // ₹1,050: ₹1,000 taxable, ₹25 CGST and ₹25 SGST.
  const bill = { totalMinor: 1050_00, cgstMinor: 25_00, sgstMinor: 25_00 };

  it('gives back GST in proportion to the amount', () => {
    expect(creditNoteSplit(bill, 0, 210_00)).toEqual({
      taxableMinor: 200_00,
      cgstMinor: 5_00,
      sgstMinor: 5_00,
      taxMinor: 10_00,
    });
  });

  it('credit notes covering the whole bill return exactly its tax, to the paisa', () => {
    const odd = { totalMinor: 1001_00, cgstMinor: 23_83, sgstMinor: 23_84 };
    const amounts = [333_00, 333_00, 335_00];
    let credited = 0;
    let cgst = 0;
    let sgst = 0;
    for (const a of amounts) {
      const s = creditNoteSplit(odd, credited, a);
      expect(s.taxableMinor + s.taxMinor).toBe(a);
      cgst += s.cgstMinor;
      sgst += s.sgstMinor;
      credited += a;
    }
    expect([cgst, sgst]).toEqual([23_83, 23_84]);
  });

  it('has no tax when the bill had none, and never passes the total', () => {
    expect(creditNoteSplit({ totalMinor: 500_00, cgstMinor: 0, sgstMinor: 0 }, 0, 500_00)).toEqual({
      taxableMinor: 500_00,
      cgstMinor: 0,
      sgstMinor: 0,
      taxMinor: 0,
    });
    expect(() => creditNoteSplit(bill, 1000_00, 100_00)).toThrow(RangeError);
  });
});

describe('request rules', () => {
  it('want whole rupees and a reason', () => {
    expect(
      creditNoteSchema.safeParse({ amountMinor: 150, reason: 'Cold dish', expectedDueMinor: 500 })
        .success,
    ).toBe(false);
    expect(
      creditNoteSchema.safeParse({ amountMinor: 100_00, reason: 'ok', expectedDueMinor: 500_00 })
        .success,
    ).toBe(false);
    expect(
      creditNoteSchema.safeParse({
        amountMinor: 100_00,
        reason: 'Cold dish',
        expectedDueMinor: 500_00,
      }).success,
    ).toBe(true);
  });

  it('never take a card number as a refund reference', () => {
    const base = {
      paymentId: '01a26f00-0000-7000-8000-000000000001',
      amountMinor: 100_00,
      reason: 'Overcharged',
      expectedRefundableMinor: 500_00,
    };
    expect(refundPaymentSchema.parse(base).reference).toBeNull();
    expect(
      refundPaymentSchema.safeParse({ ...base, reference: '4111 1111 1111 1111' }).success,
    ).toBe(false);
    expect(refundPaymentSchema.safeParse({ ...base, reference: 'RRN 4321' }).success).toBe(true);
  });
});
