import { describe, expect, it } from 'vitest';
import { changeText, istDayKey, istMonthKey, lastIstDays, lastIstMonths } from './insights';

describe('insights helpers', () => {
  it('names India days, which start at 18:30 UTC', () => {
    expect(istDayKey(Date.UTC(2026, 11, 14, 18, 29))).toBe('2026-12-14');
    expect(istDayKey(Date.UTC(2026, 11, 14, 18, 30))).toBe('2026-12-15');
  });

  it('lists the last days, today last', () => {
    const days = lastIstDays(Date.UTC(2026, 11, 15, 6, 0), 3);
    expect(days.map((d) => d.key)).toEqual(['2026-12-13', '2026-12-14', '2026-12-15']);
    expect(days[2]?.start).toBe(Date.UTC(2026, 11, 14, 18, 30));
  });

  it('says how much a figure changed', () => {
    expect(changeText(112, 100)).toBe('+12 %');
    expect(changeText(96, 100)).toBe('−4 %');
    expect(changeText(100, 100)).toBe('0 %');
    expect(changeText(5, 0)).toBeNull();
  });
});

describe('months', () => {
  it('lists India months oldest first, crossing a year', () => {
    const now = Date.UTC(2026, 0, 31, 20, 0); // 1 Feb 2026, 1:30 am in India
    const months = lastIstMonths(now, 3);
    expect(months.map((m) => m.key)).toEqual(['2025-12', '2026-01', '2026-02']);
    expect(istMonthKey(months[2]!.start)).toBe('2026-02');
    expect(istMonthKey(months[2]!.start - 1)).toBe('2026-01');
  });
});
