import { describe, expect, it } from 'vitest';
import { describePriceChange, priceReason, remainingText } from './subscription';

describe('describePriceChange', () => {
  it('says what each change does', () => {
    expect(describePriceChange({ kind: 'discount_percent', value: 1_250 })).toBe('12.5% off');
    expect(describePriceChange({ kind: 'custom', value: 49_900 })).toMatch(
      /499\.00 \(custom price\)/,
    );
    expect(describePriceChange({ kind: 'increase_amount', value: 10_000 })).toMatch(/100\.00 more/);
    expect(describePriceChange({ kind: 'standard', value: null })).toBe('Standard price');
  });
});

describe('remainingText', () => {
  it('counts what is left', () => {
    expect(remainingText({ value: null, used: 3, remaining: null })).toBe('unlimited');
    expect(remainingText({ value: 5, used: 3, remaining: 2 })).toBe('2 left');
    expect(remainingText({ value: 1, used: 3, remaining: 0 })).toMatch(/^over by 2/);
    expect(remainingText({ value: 100, used: null, remaining: null })).toBeNull();
  });
});

describe('priceReason', () => {
  it('names the own price first, then the plan discount, else nothing', () => {
    const planDiscount = { kind: 'percent', value: 2_000 } as const;
    expect(priceReason({ current: null, planDiscount: null })).toBeNull();
    expect(priceReason({ current: null, planDiscount })).toBe('20% off (plan discount)');
    const current = { kind: 'discount_percent', value: 1_000 } as never;
    expect(priceReason({ current, planDiscount: null })).toBe('10% off');
  });
});
