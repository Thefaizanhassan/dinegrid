import { z } from 'zod';

/**
 * Ordering area (D-249): an outlet may accept guests' phones only within some metres of
 * it. The phone sends where it is; the server measures. A guest's position is used for that
 * one check and is never stored or logged.
 */

export const ORDER_RADIUS_PRESETS = [100, 200, 300, 400, 500] as const;
export const ORDER_RADIUS_MIN_M = 10;
export const ORDER_RADIUS_MAX_M = 50_000;
export const DEFAULT_ORDER_RADIUS_M = 200;

const latitude = z
  .number('Enter the latitude, e.g. 12.971599')
  .min(-90, 'Latitude is between -90 and 90')
  .max(90, 'Latitude is between -90 and 90');
const longitude = z
  .number('Enter the longitude, e.g. 77.594566')
  .min(-180, 'Longitude is between -180 and 180')
  .max(180, 'Longitude is between -180 and 180');

/** Six decimals is about 11 cm: enough for an outlet, and what maps show. */
const sixDecimals = (value: number) => Math.round(value * 1e6) / 1e6;

export type GeoPoint = { latitude: number; longitude: number };

/** Where an outlet is. 0, 0 is open sea and what an empty form would send. */
export const outletLocationSchema = z
  .strictObject({ latitude, longitude })
  .refine((p) => p.latitude !== 0 || p.longitude !== 0, 'Set where the outlet is')
  .transform((p) => ({
    latitude: sixDecimals(p.latitude),
    longitude: sixDecimals(p.longitude),
  }));

export const orderRadiusSchema = z
  .number('Enter the distance in metres')
  .int('Use whole metres')
  .min(ORDER_RADIUS_MIN_M, `The distance is at least ${ORDER_RADIUS_MIN_M} metres`)
  .max(ORDER_RADIUS_MAX_M, `The distance is at most ${ORDER_RADIUS_MAX_M / 1000} km`);

/** Where a guest's phone says it is, and how sure it is (metres). */
export const guestLocationSchema = z.strictObject({
  latitude,
  longitude,
  accuracyM: z.number().min(0).max(10_000_000),
});
export type GuestLocation = z.infer<typeof guestLocationSchema>;

const EARTH_RADIUS_M = 6_371_008.8;

/** Metres between two points along the ground (haversine). */
export function distanceMeters(a: GeoPoint, b: GeoPoint): number {
  const rad = (degrees: number) => (degrees * Math.PI) / 180;
  const dLat = rad(b.latitude - a.latitude);
  const dLon = rad(b.longitude - a.longitude);
  const h =
    Math.sin(dLat / 2) ** 2 +
    Math.cos(rad(a.latitude)) * Math.cos(rad(b.latitude)) * Math.sin(dLon / 2) ** 2;
  return 2 * EARTH_RADIUS_M * Math.asin(Math.min(1, Math.sqrt(h)));
}

export const TOO_FAR_MESSAGE =
  'You are too far away from this outlet. Please visit the restaurant or place your order at the counter.';

/**
 * - `inside`: within the allowed distance;
 * - `outside`: too far away;
 * - `unclear`: measured too far, but the phone's own margin of error reaches the area (an
 *   approximate position). Refused too, with advice that can help.
 */
export type OrderAreaResult = 'inside' | 'outside' | 'unclear';

export function checkOrderArea(
  outlet: GeoPoint,
  radiusM: number,
  guest: GuestLocation,
): OrderAreaResult {
  const distance = distanceMeters(outlet, guest);
  if (distance <= radiusM) return 'inside';
  return distance - guest.accuracyM <= radiusM ? 'unclear' : 'outside';
}
