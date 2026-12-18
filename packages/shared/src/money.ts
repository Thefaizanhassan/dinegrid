/**
 * Money arithmetic in integer minor units (paise for INR).
 *
 * Rules:
 * - Amounts are safe integers (`Number.isSafeInteger`). Floats are rejected, never rounded silently.
 * - Rates are integer basis points: 1% = 100 bps, 5% = 500 bps, 100% = 10_000 bps.
 * - Products and quotients are computed exactly with BigInt, then rounded once.
 * - Rounding is "half away from zero": 0.5 → 1 and -0.5 → -1, so a refund mirrors its charge.
 * - Any result outside the safe-integer range throws instead of losing precision.
 */

export const BASIS_POINTS_PER_UNIT = 10_000;

export const SUPPORTED_CURRENCIES = ['INR'] as const;
export type CurrencyCode = (typeof SUPPORTED_CURRENCIES)[number];

/** Number of minor-unit digits per currency (INR: 1 rupee = 100 paise). */
export const CURRENCY_MINOR_DIGITS: Record<CurrencyCode, number> = { INR: 2 };

export function isMinorUnits(value: unknown): value is number {
  return Number.isSafeInteger(value);
}

export function assertMinorUnits(value: unknown, name = 'amount'): asserts value is number {
  if (!isMinorUnits(value)) {
    throw new RangeError(`${name} must be a safe integer in minor units, got ${String(value)}`);
  }
}

export function assertBasisPoints(value: unknown, name = 'rate'): asserts value is number {
  if (!Number.isSafeInteger(value) || (value as number) < 0) {
    throw new RangeError(
      `${name} must be a non-negative integer in basis points, got ${String(value)}`,
    );
  }
}

function toSafeNumber(value: bigint, operation: string): number {
  if (value > BigInt(Number.MAX_SAFE_INTEGER) || value < BigInt(Number.MIN_SAFE_INTEGER)) {
    throw new RangeError(`${operation} result is outside the safe integer range`);
  }
  return Number(value);
}

/** numerator / denominator, rounded half away from zero. `denominator` must be positive. */
function divideRounded(numerator: bigint, denominator: bigint): bigint {
  const quotient = numerator / denominator; // BigInt division truncates toward zero
  const remainder = numerator % denominator;
  const absRemainder = remainder < 0n ? -remainder : remainder;
  if (absRemainder * 2n >= denominator) {
    return quotient + (numerator < 0n ? -1n : 1n);
  }
  return quotient;
}

/**
 * The given share of an amount, e.g. tax or a percentage discount.
 * `percentOf(10_000, 500)` → 500 (5% of ₹100.00 is ₹5.00).
 */
export function percentOf(amount: number, basisPoints: number): number {
  assertMinorUnits(amount);
  assertBasisPoints(basisPoints);
  return toSafeNumber(
    divideRounded(BigInt(amount) * BigInt(basisPoints), BigInt(BASIS_POINTS_PER_UNIT)),
    'percentOf',
  );
}

/**
 * The tax already contained in a tax-inclusive amount: `amount − amount ÷ (1 + rate)`,
 * the net part rounded once, so net + tax always equals `amount`.
 * `taxIncludedIn(10_500, 500)` → 500 (₹105.00 at 5 % holds ₹5.00 of tax).
 */
export function taxIncludedIn(amount: number, basisPoints: number): number {
  assertMinorUnits(amount);
  assertBasisPoints(basisPoints);
  const net = divideRounded(
    BigInt(amount) * BigInt(BASIS_POINTS_PER_UNIT),
    BigInt(BASIS_POINTS_PER_UNIT + basisPoints),
  );
  return toSafeNumber(BigInt(amount) - net, 'taxIncludedIn');
}

/**
 * `amount × numerator ÷ denominator`, rounded once, half away from zero. For shares that
 * basis points cannot express exactly, e.g. half of a 2.5 % GST rate (CGST at 1.25 %):
 * `fractionOf(10_000, 250, 20_000)` → 125.
 */
export function fractionOf(amount: number, numerator: number, denominator: number): number {
  assertMinorUnits(amount);
  if (!Number.isSafeInteger(numerator) || numerator < 0) {
    throw new RangeError(`numerator must be a non-negative integer, got ${String(numerator)}`);
  }
  if (!Number.isSafeInteger(denominator) || denominator <= 0) {
    throw new RangeError(`denominator must be a positive integer, got ${String(denominator)}`);
  }
  return toSafeNumber(
    divideRounded(BigInt(amount) * BigInt(numerator), BigInt(denominator)),
    'fractionOf',
  );
}

/** Unit price × quantity, e.g. a line total. Quantity must be a non-negative integer. */
export function multiplyMinor(unitAmount: number, quantity: number): number {
  assertMinorUnits(unitAmount, 'unitAmount');
  if (!Number.isSafeInteger(quantity) || quantity < 0) {
    throw new RangeError(`quantity must be a non-negative integer, got ${String(quantity)}`);
  }
  return toSafeNumber(BigInt(unitAmount) * BigInt(quantity), 'multiplyMinor');
}

/** Sum of amounts; throws on a non-integer value or an unsafe total. */
export function sumMinor(amounts: readonly number[]): number {
  let total = 0n;
  amounts.forEach((amount, index) => {
    assertMinorUnits(amount, `amounts[${index}]`);
    total += BigInt(amount);
  });
  return toSafeNumber(total, 'sumMinor');
}

/**
 * Rounds an amount to the nearest multiple of `increment`, half away from zero.
 * Used for bill rounding, e.g. `roundToNearest(12_350, 100)` → 12_400 (₹123.50 → ₹124).
 * The rounding adjustment to show on a bill is `result - amount`.
 */
export function roundToNearest(amount: number, increment: number): number {
  assertMinorUnits(amount);
  if (!Number.isSafeInteger(increment) || increment <= 0) {
    throw new RangeError(`increment must be a positive integer, got ${String(increment)}`);
  }
  const step = BigInt(increment);
  return toSafeNumber(divideRounded(BigInt(amount), step) * step, 'roundToNearest');
}

/**
 * Splits an amount into parts proportional to `weights`, losing no minor unit:
 * the parts always sum to exactly `amount`.
 *
 * Each part gets the floor of its exact share; the leftover units go one each to the
 * parts with the largest fractional remainders (ties: earlier index first).
 * Used for split bills and for spreading a bill-level discount across lines.
 *
 * `allocate(100, [1, 1, 1])` → [34, 33, 33]
 */
export function allocate(amount: number, weights: readonly number[]): number[] {
  assertMinorUnits(amount);
  if (weights.length === 0) {
    throw new RangeError('weights must not be empty');
  }
  let totalWeight = 0n;
  weights.forEach((weight, index) => {
    if (!Number.isSafeInteger(weight) || weight < 0) {
      throw new RangeError(
        `weights[${index}] must be a non-negative integer, got ${String(weight)}`,
      );
    }
    totalWeight += BigInt(weight);
  });
  if (totalWeight === 0n) {
    throw new RangeError('at least one weight must be positive');
  }

  // Allocate the magnitude, then restore the sign, so negative amounts mirror positive ones.
  const sign = amount < 0 ? -1n : 1n;
  const magnitude = BigInt(Math.abs(amount));

  const parts = weights.map((weight, index) => {
    const exact = magnitude * BigInt(weight);
    return { index, base: exact / totalWeight, remainder: exact % totalWeight };
  });

  let leftover = magnitude - parts.reduce((sum, part) => sum + part.base, 0n);
  const byRemainder = [...parts].sort((a, b) =>
    a.remainder === b.remainder ? a.index - b.index : a.remainder > b.remainder ? -1 : 1,
  );
  for (const part of byRemainder) {
    if (leftover === 0n) break;
    part.base += 1n;
    leftover -= 1n;
  }

  return parts.map((part) => Number(sign * part.base));
}

/** Basis points → "5", "5.25", "18.5" (per cent, without the sign) for labels and inputs. */
export function bpsToPercent(bps: number): string {
  assertBasisPoints(bps);
  const whole = Math.trunc(bps / 100);
  const fraction = String(bps % 100)
    .padStart(2, '0')
    .replace(/0+$/, '');
  return fraction ? `${whole}.${fraction}` : String(whole);
}

const rupeesWhole = new Intl.NumberFormat('en-IN', {
  style: 'currency',
  currency: 'INR',
  maximumFractionDigits: 0,
});
const rupeesPaise = new Intl.NumberFormat('en-IN', {
  style: 'currency',
  currency: 'INR',
  minimumFractionDigits: 2,
});

/** Integer paise → "₹1,331", or "₹1,331.50" with paise, for messages from the server. */
export function rupeesText(minor: number): string {
  assertMinorUnits(minor);
  return minor % 100 === 0 ? rupeesWhole.format(minor / 100) : rupeesPaise.format(minor / 100);
}
