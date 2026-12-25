import { describe, expect, it } from 'vitest';
import {
  addShiftSchema,
  bpsText,
  daysIn,
  durationText,
  groupKey,
  groupSales,
  periodBefore,
  presetPeriod,
  reportQuerySchema,
  runningCostSchema,
  runningCostShare,
  SHIFT_LONG_MS,
  shiftWorked,
  toCsv,
} from './reports';

/** Reports (Phase 7, D-240 to D-243). */

const HOUR = 3_600_000;
const ID = '0190a7c4-0000-7000-8000-000000000001';

describe('periods', () => {
  // 1 January 2027, 02:00 in India: still 31 December in UTC.
  const now = Date.UTC(2026, 11, 31, 20, 30);

  it('follow the India calendar, across months and years', () => {
    expect(presetPeriod('today', now)).toEqual({ from: '2027-01-01', to: '2027-01-01' });
    expect(presetPeriod('yesterday', now)).toEqual({ from: '2026-12-31', to: '2026-12-31' });
    expect(presetPeriod('last_month', now)).toEqual({ from: '2026-12-01', to: '2026-12-31' });
    expect(presetPeriod('last12', now)).toEqual({ from: '2026-02-01', to: '2027-01-01' });
    const may = Date.UTC(2026, 4, 20, 6);
    expect(presetPeriod('quarter', may)).toEqual({ from: '2026-04-01', to: '2026-05-20' });
    expect(presetPeriod('last7', may)).toEqual({ from: '2026-05-14', to: '2026-05-20' });
  });

  it('compare with as many days before', () => {
    expect(periodBefore('2026-03-01', '2026-03-07')).toEqual({
      from: '2026-02-22',
      to: '2026-02-28',
    });
    expect(daysIn('2026-02-22', '2026-02-28')).toBe(7);
  });

  it('are at most three years and in order', () => {
    const ok = (from: string, to: string) => reportQuerySchema.safeParse({ from, to }).success;
    expect(ok('2024-01-01', '2026-12-31')).toBe(true);
    expect(ok('2024-01-01', '2027-01-01')).toBe(false);
    expect(ok('2026-02-02', '2026-02-01')).toBe(false);
    expect(ok('yesterday', '2026-02-01')).toBe(false);
  });

  it('group into Monday weeks, months and years, empty ones included', () => {
    expect(groupKey('2026-12-27', 'week')).toBe('2026-12-21'); // a Sunday
    expect(groupKey('2026-12-28', 'week')).toBe('2026-12-28'); // a Monday
    const day = (d: string, salesMinor: number) => ({
      day: d,
      salesMinor,
      bills: 1,
      platformOrders: 0,
    });
    const days = [day('2026-11-30', 100), day('2027-01-01', 200), day('2027-01-02', 300)];
    expect(
      groupSales(days, '2026-11-30', '2027-01-02', 'month').map((g) => [g.key, g.salesMinor]),
    ).toEqual([
      ['2026-11', 100],
      ['2026-12', 0],
      ['2027-01', 500],
    ]);
    expect(groupSales(days, '2026-11-30', '2027-01-02', 'year').map((g) => g.bills)).toEqual([
      1, 2,
    ]);
  });
});

describe('running costs', () => {
  const rent = { amountMinor: 3_100_00, fromMonth: '2026-01', toMonth: null };

  it('are shared out by the days of each month', () => {
    expect(runningCostShare(rent, '2026-01-01', '2026-01-31')).toBe(3_100_00);
    expect(runningCostShare(rent, '2026-01-10', '2026-01-10')).toBe(100_00);
    // 1 of 31 days, all of February, 2 of 31 days.
    expect(runningCostShare(rent, '2026-01-31', '2026-03-02')).toBe(100_00 + 3_100_00 + 200_00);
    expect(runningCostShare(rent, '2025-11-05', '2026-01-01')).toBe(100_00);
    expect(runningCostShare({ ...rent, toMonth: '2026-01' }, '2026-02-01', '2026-02-28')).toBe(0);
  });

  it('need months in order and an amount', () => {
    const input = {
      branchId: ID,
      category: 'rent',
      name: 'Shop rent',
      ...rent,
    };
    expect(runningCostSchema.safeParse(input).success).toBe(true);
    expect(runningCostSchema.safeParse({ ...input, toMonth: '2025-12' }).success).toBe(false);
    expect(runningCostSchema.safeParse({ ...input, amountMinor: 0 }).success).toBe(false);
    expect(runningCostSchema.safeParse({ ...input, fromMonth: '2026-13' }).success).toBe(false);
  });
});

describe('shifts', () => {
  it('count to their end; one left open counts at most 16 hours and is flagged', () => {
    expect(shiftWorked(0, 8 * HOUR, 99 * HOUR)).toEqual({ workedMs: 8 * HOUR, check: false });
    expect(shiftWorked(0, null, 5 * HOUR)).toEqual({ workedMs: 5 * HOUR, check: false });
    expect(shiftWorked(0, null, 40 * HOUR)).toEqual({ workedMs: SHIFT_LONG_MS, check: true });
  });

  it('are entered in order and up to 24 hours', () => {
    const ids = { membershipId: ID, branchId: ID };
    const ok = (startedAt: number, endedAt: number) =>
      addShiftSchema.safeParse({ ...ids, startedAt, endedAt }).success;
    expect(ok(HOUR, 9 * HOUR)).toBe(true);
    expect(ok(HOUR, HOUR)).toBe(false);
    expect(ok(HOUR, 26 * HOUR)).toBe(false);
  });

  it('read as hours and minutes', () => {
    expect([45_000, 60_000, 90 * 60_000, 2 * HOUR, null].map(durationText)).toEqual([
      '45 s',
      '1 min',
      '1 h 30 min',
      '2 h',
      '—',
    ]);
  });
});

describe('bpsText', () => {
  it('has one decimal, and a sign below zero', () => {
    expect([3_254, -400, 12_000, null].map(bpsText)).toEqual(['32.5 %', '−4 %', '120 %', '—']);
  });
});

describe('toCsv', () => {
  it('quotes, keeps numbers as numbers and defuses formulas', () => {
    expect(
      toCsv([
        ['Dish', 'Sales'],
        ['Tikka, "half"', 12.5],
        ['=HYPERLINK("x")', -3],
        ['+91', null],
      ]),
    ).toBe('\uFEFFDish,Sales\r\n"Tikka, ""half""",12.5\r\n"\'=HYPERLINK(""x"")",-3\r\n\'+91,\r\n');
  });
});
