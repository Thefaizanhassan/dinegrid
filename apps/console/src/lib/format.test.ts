import { describe, expect, it } from 'vitest';
import { dateInputToEndOfDayIst, inputToMinor, minorToInput, msToDateInput } from './format';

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
