import { describe, expect, it } from 'vitest';
import {
  effectivePriceMinor,
  higherPlans,
  limitOverrideSchema,
  priceOverrideSchema,
  ruleAt,
} from './plan-overrides';

describe('effectivePriceMinor', () => {
  it('applies each kind of change and never goes below zero', () => {
    expect(effectivePriceMinor(99_900, null)).toBe(99_900);
    expect(effectivePriceMinor(99_900, { kind: 'standard', value: null })).toBe(99_900);
    expect(effectivePriceMinor(99_900, { kind: 'custom', value: 50_000 })).toBe(50_000);
    expect(effectivePriceMinor(99_900, { kind: 'custom', value: 0 })).toBe(0);
    expect(effectivePriceMinor(99_900, { kind: 'discount_percent', value: 1_000 })).toBe(89_910);
    expect(effectivePriceMinor(99_900, { kind: 'discount_percent', value: 10_000 })).toBe(0);
    expect(effectivePriceMinor(99_900, { kind: 'discount_amount', value: 200_000 })).toBe(0);
    expect(effectivePriceMinor(99_900, { kind: 'increase_percent', value: 2_500 })).toBe(124_875);
    expect(effectivePriceMinor(99_900, { kind: 'increase_amount', value: 100 })).toBe(100_000);
    // 333 × 33.33% = 110.99 → 111
    expect(effectivePriceMinor(333, { kind: 'discount_percent', value: 3_333 })).toBe(222);
  });
});

describe('ruleAt', () => {
  it('takes the latest start not after now, and the next one', () => {
    const rules = [
      { id: 'a', effectiveFrom: 100, createdAt: 1 },
      { id: 'b', effectiveFrom: 200, createdAt: 2 },
      { id: 'c', effectiveFrom: 200, createdAt: 3 },
      { id: 'd', effectiveFrom: 500, createdAt: 4 },
    ];
    expect(ruleAt(rules, 50)).toEqual({ current: null, upcoming: rules[0] });
    expect(ruleAt(rules, 250).current?.id).toBe('c');
    expect(ruleAt(rules, 250).upcoming?.id).toBe('d');
    expect(ruleAt(rules, 900)).toEqual({ current: rules[3], upcoming: null });
  });
});

describe('schemas', () => {
  const base = {
    planCode: 'starter',
    billingPeriod: 'monthly',
    effectiveFrom: 1,
    reason: 'Launch offer',
  };
  it('checks the value against the kind', () => {
    const ok = (kind: string, value: number | null) =>
      priceOverrideSchema.safeParse({ ...base, kind, value }).success;
    expect(ok('standard', null)).toBe(true);
    expect(ok('standard', 5)).toBe(false);
    expect(ok('custom', null)).toBe(false);
    expect(ok('custom', 0)).toBe(true);
    expect(ok('discount_percent', 10_000)).toBe(true);
    expect(ok('discount_percent', 10_001)).toBe(false);
    expect(ok('discount_amount', 0)).toBe(false);
    expect(ok('increase_percent', 100_001)).toBe(false);
    expect(
      priceOverrideSchema.safeParse({ ...base, kind: 'custom', value: 1, reason: ' ' }).success,
    ).toBe(false);
  });
  it('limit modes', () => {
    const ok = (mode: string, value: number | null) =>
      limitOverrideSchema.safeParse({ limit: 'maxStaff', mode, value, reason: 'Deal' }).success;
    expect(ok('custom', 25)).toBe(true);
    expect(ok('custom', null)).toBe(false);
    expect(ok('unlimited', null)).toBe(true);
    expect(ok('plan', 3)).toBe(false);
  });
  it('higher plans', () => {
    expect(higherPlans('starter')).toEqual(['professional', 'enterprise']);
    expect(higherPlans('enterprise')).toEqual([]);
  });
});
