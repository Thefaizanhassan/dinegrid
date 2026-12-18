/**
 * Time conventions: instants are stored and passed as Unix epoch **milliseconds, UTC**
 * (INTEGER columns in D1). Conversion to a tenant's or branch's timezone happens only
 * at the edges (display, reports, fiscal-year calculation).
 *
 * Code that needs "now" takes a `Clock` instead of calling `Date.now()` directly, so tests
 * can control time (session expiry, OTP windows, subscription periods).
 *
 * Workers note: inside a request, `Date.now()` advances only after I/O, so many calls in one
 * synchronous stretch return the same value. Code must not rely on it to order events.
 */

export interface Clock {
  now(): number;
}

export const systemClock: Clock = { now: () => Date.now() };

export const SECOND_MS = 1_000;
export const MINUTE_MS = 60 * SECOND_MS;
export const HOUR_MS = 60 * MINUTE_MS;
export const DAY_MS = 24 * HOUR_MS;

export function isEpochMs(value: unknown): value is number {
  return Number.isSafeInteger(value) && (value as number) >= 0;
}

/** ISO-8601 UTC string for an epoch-ms instant, e.g. for API responses and logs. */
export function toIsoString(epochMs: number): string {
  if (!isEpochMs(epochMs)) {
    throw new RangeError(`epochMs must be a non-negative safe integer, got ${String(epochMs)}`);
  }
  return new Date(epochMs).toISOString();
}
