import { describe, expect, it } from 'vitest';
import {
  allocate,
  assertBasisPoints,
  assertMinorUnits,
  isMinorUnits,
  multiplyMinor,
  percentOf,
  roundToNearest,
  sumMinor,
} from './money';

const MAX = Number.MAX_SAFE_INTEGER;

describe('isMinorUnits / assertMinorUnits', () => {
  it('accepts safe integers, including zero and negatives', () => {
    for (const v of [0, 1, -1, 12_345, MAX, -MAX]) expect(isMinorUnits(v)).toBe(true);
  });

  it('rejects floats, unsafe integers, NaN, Infinity and non-numbers', () => {
    for (const v of [0.5, 10.01, MAX + 1, NaN, Infinity, '100', null, undefined]) {
      expect(isMinorUnits(v)).toBe(false);
    }
    expect(() => assertMinorUnits(99.5, 'price')).toThrow(/price must be a safe integer/);
  });
});

describe('assertBasisPoints', () => {
  it('rejects negative or fractional rates', () => {
    expect(() => assertBasisPoints(-1)).toThrow(RangeError);
    expect(() => assertBasisPoints(2.5)).toThrow(RangeError);
    expect(() => assertBasisPoints(0)).not.toThrow();
  });
});

describe('percentOf', () => {
  it('computes exact shares', () => {
    expect(percentOf(10_000, 500)).toBe(500); // 5% of ₹100.00
    expect(percentOf(10_000, 1_800)).toBe(1_800);
    expect(percentOf(12_345, 10_000)).toBe(12_345); // 100%
    expect(percentOf(12_345, 0)).toBe(0);
    expect(percentOf(0, 500)).toBe(0);
  });

  it('rounds half away from zero', () => {
    expect(percentOf(10, 500)).toBe(1); // 0.5 → 1
    expect(percentOf(9, 500)).toBe(0); // 0.45 → 0
    expect(percentOf(29, 250)).toBe(1); // 0.725 → 1
    expect(percentOf(-10, 500)).toBe(-1); // -0.5 → -1, so refunds mirror charges
    expect(percentOf(-9, 500)).toBe(0);
  });

  // Each case is a real amount where computing in rupees with floats rounds the wrong way,
  // e.g. 20.70 * 0.05 * 100 === 103.49999999999999 → 103, while the exact value is 103.5 → 104.
  it.each([
    [2_070, 500, 104],
    [290, 500, 15],
    [70, 500, 4],
    [125, 1_800, 23],
    [575, 1_800, 104],
    [675, 1_800, 122],
  ])('is exact where float arithmetic is not: %i paise at %i bps → %i', (amount, bps, expected) => {
    expect(percentOf(amount, bps)).toBe(expected);
  });

  it('handles the largest safe amounts without precision loss', () => {
    expect(percentOf(MAX, 10_000)).toBe(MAX);
    expect(percentOf(MAX, 5_000)).toBe(4_503_599_627_370_496); // MAX / 2 = ...495.5 → ...496
  });

  it('throws when the result would be unsafe', () => {
    expect(() => percentOf(MAX, 10_001)).toThrow(/outside the safe integer range/);
  });

  it('rejects invalid inputs', () => {
    expect(() => percentOf(100.5, 500)).toThrow(RangeError);
    expect(() => percentOf(100, -500)).toThrow(RangeError);
    expect(() => percentOf(100, 12.5)).toThrow(RangeError);
  });
});

describe('multiplyMinor', () => {
  it('multiplies unit price by quantity', () => {
    expect(multiplyMinor(12_550, 3)).toBe(37_650);
    expect(multiplyMinor(12_550, 0)).toBe(0);
    expect(multiplyMinor(-500, 2)).toBe(-1_000);
  });

  it('rejects fractional or negative quantities and unsafe results', () => {
    expect(() => multiplyMinor(100, 1.5)).toThrow(/quantity/);
    expect(() => multiplyMinor(100, -1)).toThrow(/quantity/);
    expect(() => multiplyMinor(MAX, 2)).toThrow(/outside the safe integer range/);
  });
});

describe('sumMinor', () => {
  it('sums amounts', () => {
    expect(sumMinor([])).toBe(0);
    expect(sumMinor([100, 250, -50])).toBe(300);
  });

  it('names the offending element and rejects unsafe totals', () => {
    expect(() => sumMinor([100, 0.1])).toThrow(/amounts\[1\]/);
    expect(() => sumMinor([MAX, 1])).toThrow(/outside the safe integer range/);
  });
});

describe('roundToNearest', () => {
  it('rounds to the nearest rupee, half away from zero', () => {
    expect(roundToNearest(12_349, 100)).toBe(12_300);
    expect(roundToNearest(12_350, 100)).toBe(12_400);
    expect(roundToNearest(12_300, 100)).toBe(12_300);
    expect(roundToNearest(-12_350, 100)).toBe(-12_400);
    expect(roundToNearest(49, 100)).toBe(0);
  });

  it('supports other increments', () => {
    expect(roundToNearest(12_324, 50)).toBe(12_300);
    expect(roundToNearest(12_325, 50)).toBe(12_350);
  });

  it('rejects a non-positive or fractional increment', () => {
    expect(() => roundToNearest(100, 0)).toThrow(RangeError);
    expect(() => roundToNearest(100, -100)).toThrow(RangeError);
    expect(() => roundToNearest(100, 0.5)).toThrow(RangeError);
  });
});

describe('allocate', () => {
  it('splits evenly with the leftover going to the earliest parts', () => {
    expect(allocate(100, [1, 1, 1])).toEqual([34, 33, 33]);
    expect(allocate(101, [1, 1])).toEqual([51, 50]);
    expect(allocate(1, [1, 1, 1])).toEqual([1, 0, 0]);
  });

  it('splits by weight', () => {
    expect(allocate(1_000, [3, 7])).toEqual([300, 700]);
    // Exact shares 33.33.. / 66.66.. → floors 33 / 66, the leftover unit goes to the larger remainder.
    expect(allocate(100, [1, 2])).toEqual([33, 67]);
    expect(allocate(5, [0, 1])).toEqual([0, 5]);
  });

  it('mirrors negative amounts', () => {
    expect(allocate(-100, [1, 1, 1])).toEqual([-34, -33, -33]);
  });

  it('handles zero', () => {
    expect(allocate(0, [1, 2])).toEqual([0, 0]);
  });

  it('never loses or creates a minor unit', () => {
    // Deterministic pseudo-random cases (no Math.random, so failures are reproducible).
    let seed = 42;
    const next = () => (seed = (seed * 1_103_515_245 + 12_345) % 2_147_483_648);
    for (let i = 0; i < 500; i++) {
      const amount = (next() % 2_000_001) - 1_000_000;
      const weights = Array.from({ length: (next() % 8) + 1 }, () => next() % 1_000);
      if (!weights.some((w) => w > 0)) weights[0] = 1;
      const parts = allocate(amount, weights);
      expect(sumMinor(parts)).toBe(amount);
      parts.forEach((part, j) => {
        if (weights[j] === 0) expect(part).toBe(0);
        // Each part is within one unit of its exact proportional share.
        const exact = (amount * (weights[j] ?? 0)) / weights.reduce((s, w) => s + w, 0);
        expect(Math.abs(part - exact)).toBeLessThan(1);
      });
    }
  });

  it('rejects invalid weights', () => {
    expect(() => allocate(100, [])).toThrow(/must not be empty/);
    expect(() => allocate(100, [0, 0])).toThrow(/at least one weight/);
    expect(() => allocate(100, [1, -1])).toThrow(/weights\[1\]/);
    expect(() => allocate(100, [1, 0.5])).toThrow(/weights\[1\]/);
    expect(() => allocate(100.5, [1])).toThrow(RangeError);
  });
});
