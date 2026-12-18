import { describe, expect, it } from 'vitest';
import { DAY_MS, HOUR_MS, isEpochMs, MINUTE_MS, systemClock, toIsoString } from './time';

describe('time helpers', () => {
  it('formats epoch ms as ISO-8601 UTC', () => {
    expect(toIsoString(0)).toBe('1970-01-01T00:00:00.000Z');
    expect(toIsoString(Date.UTC(2026, 11, 9, 4, 5, 6, 7))).toBe('2026-12-09T04:05:06.007Z');
  });

  it('rejects values that are not epoch milliseconds', () => {
    for (const v of [-1, 1.5, NaN, '0']) expect(isEpochMs(v)).toBe(false);
    expect(() => toIsoString(1.5)).toThrow(RangeError);
  });

  it('has consistent duration constants', () => {
    expect(MINUTE_MS).toBe(60_000);
    expect(HOUR_MS).toBe(3_600_000);
    expect(DAY_MS).toBe(86_400_000);
  });

  it('systemClock returns epoch ms', () => {
    expect(isEpochMs(systemClock.now())).toBe(true);
  });
});
