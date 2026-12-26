import { describe, expect, it } from 'vitest';
import {
  dateInputToEndOfDayIst,
  formatInrCompact,
  formatPhone,
  formatSince,
  inputToMinor,
  minorToInput,
  msToDateInput,
} from './format';

describe('inputToMinor', () => {
  it('turns rupee text into integer paise without floating point', () => {
    expect(inputToMinor('999')).toBe(99_900);
    expect(inputToMinor('999.5')).toBe(99_950);
    expect(inputToMinor('999.05')).toBe(99_905);
    expect(inputToMinor(' 0.10 ')).toBe(10);
    // 0.1 + 0.2 style errors cannot happen: 1.15 is not 114.99999.
    expect(inputToMinor('1.15')).toBe(115);
    expect(inputToMinor('2499.99')).toBe(249_999);
  });

  it('rejects anything that is not a plain amount', () => {
    for (const bad of ['', '-1', '1.234', '1,000', '1e3', 'abc', '.5', '12345678901']) {
      expect(inputToMinor(bad)).toBeNull();
    }
  });

  it('round-trips with minorToInput', () => {
    for (const minor of [0, 5, 99, 100, 99_900, 249_999]) {
      expect(inputToMinor(minorToInput(minor))).toBe(minor);
    }
    expect(minorToInput(99_905)).toBe('999.05');
  });
});

describe('dates in India time', () => {
  it('a date input means the end of that day in IST', () => {
    const ms = dateInputToEndOfDayIst('2027-03-31');
    expect(ms).toBe(Date.UTC(2027, 2, 31, 18, 29, 59));
    expect(msToDateInput(ms)).toBe('2027-03-31');
    expect(dateInputToEndOfDayIst('31/03/2027')).toBeNull();
  });

  it('shows the IST calendar day even late in the UTC day', () => {
    expect(msToDateInput(Date.UTC(2027, 0, 1, 20, 0))).toBe('2027-01-02');
    expect(msToDateInput(null)).toBe('');
  });
});

describe('formatSince', () => {
  const now = Date.UTC(2027, 0, 1, 12, 0);
  const ago = (min: number) => now - min * 60_000;
  it('rounds down to minutes, hours and days', () => {
    expect(formatSince(now - 30_000, now)).toBe('just now');
    expect(formatSince(ago(12), now)).toBe('12 min');
    expect(formatSince(ago(60), now)).toBe('1 h');
    expect(formatSince(ago(125), now)).toBe('2 h 5 min');
    expect(formatSince(ago(60 * 24), now)).toBe('1 day');
    expect(formatSince(ago(60 * 72), now)).toBe('3 days');
    // A clock slightly behind the server never shows a negative time.
    expect(formatSince(now + 5_000, now)).toBe('just now');
  });
});

describe('formatPhone', () => {
  it('spaces Indian mobile numbers and leaves others as stored', () => {
    expect(formatPhone('+919876543210')).toBe('+91 98765 43210');
    expect(formatPhone('+447911123456')).toBe('+447911123456');
    expect(formatPhone(null)).toBe('Not given');
  });
});

describe('formatInrCompact', () => {
  it('uses thousands, lakh and crore, the way large amounts are read in India', () => {
    expect([0, 86_000, 100_000, 1_240_000].map(formatInrCompact)).toEqual([
      '₹0',
      '₹860',
      '₹1k',
      '₹12.4k',
    ]);
    expect([9_994_900, 9_995_000, 904_210_000, 1_100_000_000].map(formatInrCompact)).toEqual([
      '₹99.9k',
      '₹1 lakh',
      '₹90.4 lakh',
      '₹1.1 crore',
    ]);
  });
});
