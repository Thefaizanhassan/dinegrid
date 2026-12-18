import { describe, expect, it } from 'vitest';
import {
  receiptRows,
  billLineDescription,
  chargesNote,
  computeBill,
  effectiveGstRateBps,
  effectiveServiceChargeBps,
  financialYearOf,
  invoiceNumber,
  invoicePrefix,
  issueBillSchema,
  INVOICE_NUMBER_MAX_LENGTH,
  updateBillingSettingsSchema,
} from './billing';
import { bpsToPercent, fractionOf } from './money';

const line = (amountMinor: number, taxRateBps = 500) => ({ amountMinor, taxRateBps });

describe('computeBill', () => {
  it('adds GST at 5 % as CGST and SGST of 2.5 % each, and rounds to the rupee', () => {
    // ₹700 + ₹99 = ₹799; GST ₹39.95 → ₹19.98 + ₹19.98 (each rounded) = ₹39.96; ₹838.96 → ₹839.
    const bill = computeBill({
      lines: [line(70_000), line(9_900)],
      discount: null,
      serviceChargeBps: 0,
    });
    expect(bill).toEqual({
      subtotalMinor: 79_900,
      discountMinor: 0,
      serviceChargeMinor: 0,
      taxableMinor: 79_900,
      cgstMinor: 1_998,
      sgstMinor: 1_998,
      taxMinor: 3_996,
      roundOffMinor: 4,
      totalMinor: 83_900,
      taxBreakup: [{ rateBps: 500, taxableMinor: 79_900, cgstMinor: 1_998, sgstMinor: 1_998 }],
    });
  });

  it('rounds half a rupee up and less than half down', () => {
    const up = computeBill({ lines: [line(10_050, 0)], discount: null, serviceChargeBps: 0 });
    expect([up.totalMinor, up.roundOffMinor]).toEqual([10_100, 50]);
    const down = computeBill({ lines: [line(10_049, 0)], discount: null, serviceChargeBps: 0 });
    expect([down.totalMinor, down.roundOffMinor]).toEqual([10_000, -49]);
  });

  it('charges no GST when the restaurant has it off (rate 0)', () => {
    const bill = computeBill({ lines: [line(12_345, 0)], discount: null, serviceChargeBps: 0 });
    expect(bill.taxMinor).toBe(0);
    expect(bill.totalMinor).toBe(12_300);
    expect(bill.taxBreakup).toEqual([
      { rateBps: 0, taxableMinor: 12_345, cgstMinor: 0, sgstMinor: 0 },
    ]);
  });

  it('takes a percentage discount before service charge and GST, and taxes the service charge', () => {
    // ₹1,000 − 10 % = ₹900; service charge 10 % = ₹90; taxable ₹990; GST 5 % = ₹49.50.
    const bill = computeBill({
      lines: [line(100_000)],
      discount: { kind: 'percent', bps: 1000 },
      serviceChargeBps: 1000,
    });
    expect(bill).toMatchObject({
      subtotalMinor: 100_000,
      discountMinor: 10_000,
      serviceChargeMinor: 9_000,
      taxableMinor: 99_000,
      cgstMinor: 2_475,
      sgstMinor: 2_475,
      taxMinor: 4_950,
      roundOffMinor: 50,
      totalMinor: 104_000,
    });
  });

  it('spreads a discount over GST rates in proportion, losing no paisa', () => {
    const bill = computeBill({
      lines: [line(30_000, 500), line(10_000, 1800), line(10_000, 500)],
      discount: { kind: 'amount', minor: 10_001 },
      serviceChargeBps: 0,
    });
    // ₹400 at 5 % and ₹100 at 18 %: ₹100.01 off splits 80.01 / 20.00.
    expect(bill.taxBreakup.map((t) => t.taxableMinor)).toEqual([31_999, 8_000]);
    expect(bill.taxableMinor).toBe(50_000 - 10_001);
    expect(bill.cgstMinor).toBe(fractionOf(31_999, 500, 20_000) + fractionOf(8_000, 1800, 20_000));
    expect(bill.cgstMinor).toBe(bill.sgstMinor);
  });

  it('never discounts more than the bill, and gives a zero bill for no lines', () => {
    const all = computeBill({
      lines: [line(5_000)],
      discount: { kind: 'amount', minor: 9_999 },
      serviceChargeBps: 1000,
    });
    expect(all).toMatchObject({ discountMinor: 5_000, serviceChargeMinor: 0, totalMinor: 0 });
    const none = computeBill({
      lines: [],
      discount: { kind: 'percent', bps: 500 },
      serviceChargeBps: 0,
    });
    expect(none).toMatchObject({
      subtotalMinor: 0,
      discountMinor: 0,
      totalMinor: 0,
      taxBreakup: [],
    });
  });

  it('keeps the total equal to its parts for many bills', () => {
    for (let i = 1; i < 400; i++) {
      const bill = computeBill({
        lines: [line(i * 137, 500), line(i * 59, 1800), line(i * 11, 0)],
        discount: i % 3 === 0 ? { kind: 'percent', bps: 750 } : null,
        serviceChargeBps: i % 2 === 0 ? 500 : 0,
      });
      expect(bill.totalMinor % 100).toBe(0);
      expect(bill.totalMinor).toBe(bill.taxableMinor + bill.taxMinor + bill.roundOffMinor);
      expect(bill.taxableMinor).toBe(
        bill.subtotalMinor - bill.discountMinor + bill.serviceChargeMinor,
      );
      expect(bill.roundOffMinor).toBeGreaterThanOrEqual(-49);
      expect(bill.roundOffMinor).toBeLessThanOrEqual(50);
    }
  });
});

describe('billing settings', () => {
  const base = {
    version: null,
    gstEnabled: true,
    gstRateBps: 500,
    serviceChargeEnabled: false,
    serviceChargeBps: 0,
  };
  it('accepts GST on or off and an optional service charge', () => {
    expect(updateBillingSettingsSchema.safeParse(base).success).toBe(true);
    expect(
      updateBillingSettingsSchema.safeParse({ ...base, gstEnabled: false, gstRateBps: 0 }).success,
    ).toBe(true);
    expect(
      updateBillingSettingsSchema.safeParse({
        ...base,
        serviceChargeEnabled: true,
        serviceChargeBps: 750,
      }).success,
    ).toBe(true);
  });

  it('needs a rate for what is turned on, in steps of 0.25 % within limits', () => {
    const issues = (v: object) =>
      updateBillingSettingsSchema
        .safeParse({ ...base, ...v })
        .error?.issues.map((i) => i.path.join('.'));
    expect(issues({ gstRateBps: 0 })).toEqual(['gstRateBps']);
    expect(issues({ serviceChargeEnabled: true })).toEqual(['serviceChargeBps']);
    expect(issues({ gstRateBps: 510 })).toEqual(['gstRateBps']);
    expect(issues({ gstRateBps: 4100 })).toEqual(['gstRateBps']);
    expect(issues({ serviceChargeBps: 2100 })).toEqual(['serviceChargeBps']);
  });

  it('prices with no GST or service charge when they are off', () => {
    expect(effectiveGstRateBps({ gstEnabled: false, gstRateBps: 500 })).toBe(0);
    expect(effectiveGstRateBps({ gstEnabled: true, gstRateBps: 1800 })).toBe(1800);
    expect(effectiveServiceChargeBps({ serviceChargeEnabled: false, serviceChargeBps: 1000 })).toBe(
      0,
    );
    expect(effectiveServiceChargeBps({ serviceChargeEnabled: true, serviceChargeBps: 1000 })).toBe(
      1000,
    );
  });

  it('asks a reason for a discount', () => {
    const issue = (discount: unknown) =>
      issueBillSchema.safeParse({
        discount,
        serviceChargeRemoved: false,
        expectedLineCount: 2,
        expectedTotalMinor: 10_000,
      }).success;
    expect(issue(null)).toBe(true);
    expect(issue({ kind: 'percent', bps: 1000, reason: 'Regular' })).toBe(true);
    expect(issue({ kind: 'amount', minor: 500, reason: ' ' })).toBe(false);
    expect(issue({ kind: 'percent', bps: 10_100, reason: 'Too much' })).toBe(false);
    expect(issue({ kind: 'percent', bps: 1010, reason: 'Odd rate' })).toBe(false);
  });
});

describe('invoice numbers', () => {
  it('follow the Indian financial year in India time', () => {
    // 31 March 2027, 23:59 in India is still 2026-27; a minute later is 2027-28.
    const lastMinute = Date.UTC(2027, 2, 31, 18, 29);
    expect(financialYearOf(lastMinute)).toEqual({
      startYear: 2026,
      label: '2026-27',
      code: '2627',
    });
    expect(financialYearOf(lastMinute + 60_000)).toEqual({
      startYear: 2027,
      label: '2027-28',
      code: '2728',
    });
    expect(financialYearOf(Date.UTC(2099, 11, 1)).label).toBe('2099-00');
  });

  it('use the outlet code without hyphens and fit in 16 characters', () => {
    expect(invoicePrefix('blr-01')).toBe('BLR01');
    expect(invoicePrefix('INDIRANAGAR-MAIN')).toBe('INDIRANA');
    expect(invoiceNumber('BLR01', 123)).toBe('BLR01/123');
    expect(invoiceNumber(invoicePrefix('INDIRANAGAR-MAIN'), 9_999_999).length).toBeLessThanOrEqual(
      INVOICE_NUMBER_MAX_LENGTH,
    );
  });
});

describe('billLineDescription', () => {
  it('names the size unless it is the only one, then the add-ons', () => {
    expect(billLineDescription('Lassi', 'Regular', [])).toBe('Lassi');
    expect(billLineDescription('Paneer Tikka', 'Full', ['Cheese dip', 'Mint chutney'])).toBe(
      'Paneer Tikka (Full) · Cheese dip, Mint chutney',
    );
  });
});

describe('chargesNote', () => {
  it('tells guests what is added, and that service charge is voluntary', () => {
    const menu = { pricesIncludeTax: false, gstRateBps: 500, serviceChargeBps: 0 };
    expect(chargesNote(menu)).toBe('Prices do not include GST; 5 % GST is added to your bill.');
    expect(chargesNote({ ...menu, gstRateBps: 0 })).toBe('');
    expect(chargesNote({ ...menu, gstRateBps: 0, serviceChargeBps: 750 })).toBe(
      'A service charge of 7.5 % is added to the bill. It is voluntary: ask staff if you would like it taken off.',
    );
    expect(bpsToPercent(1225)).toBe('12.25');
  });
});

describe('receiptRows (Task 4.8)', () => {
  const totals = {
    subtotalMinor: 1_280_00,
    discountMinor: 128_00,
    serviceChargeMinor: 115_20,
    taxableMinor: 1_267_20,
    cgstMinor: 31_68,
    sgstMinor: 31_68,
    taxMinor: 63_36,
    roundOffMinor: 44,
    totalMinor: 1_331_00,
    taxBreakup: [{ rateBps: 500, taxableMinor: 1_267_20, cgstMinor: 31_68, sgstMinor: 31_68 }],
  };
  const base = {
    totals,
    discount: { kind: 'percent' as const, bps: 1000, reason: 'Regulars', by: null },
    serviceCharge: { rateBps: 1000, removed: false },
    paidMinor: 0,
    refundedMinor: 0,
    creditedMinor: 0,
    dueMinor: 1_331_00,
  };

  it('lists the bill’s amounts in order, GST split per rate', () => {
    expect(receiptRows(base)).toEqual([
      { label: 'Items', amountMinor: 1_280_00 },
      { label: 'Discount 10 %', amountMinor: -128_00 },
      { label: 'Service charge 10 %', amountMinor: 115_20 },
      { label: 'CGST 2.5 %', amountMinor: 31_68 },
      { label: 'SGST 2.5 %', amountMinor: 31_68 },
      { label: 'Round off', amountMinor: 44 },
      { label: 'Total', amountMinor: 1_331_00, total: true },
    ]);
  });

  it('adds credit notes, what was kept of payments and what is due', () => {
    const rows = receiptRows({
      ...base,
      paidMinor: 500_00,
      refundedMinor: 100_00,
      creditedMinor: 131_00,
      dueMinor: 800_00,
    });
    expect(rows.slice(-3)).toEqual([
      { label: 'Credit notes', amountMinor: -131_00 },
      { label: 'Paid', amountMinor: 400_00 },
      { label: 'Due', amountMinor: 800_00, total: true },
    ]);
  });
});
