import type { GuestLocation } from '@dinegrid/shared';
import { GuestApiError } from './api';

/**
 * Where this phone is, for outlets that take orders only nearby (D-249). Asked for when the
 * guest joins or orders, sent with that one request, and not kept by the app.
 */

const DENIED =
  'This outlet takes orders only from guests who are here. Allow location for this page in your browser, or place your order at the counter.';
const NOT_FOUND =
  'Your phone could not find its location. Turn on location and try again, or place your order at the counter.';

export function currentLocation(
  geolocation: Pick<Geolocation, 'getCurrentPosition'> | undefined = navigator.geolocation,
): Promise<GuestLocation> {
  return new Promise((resolve, reject) => {
    if (!geolocation) {
      reject(new Error(NOT_FOUND));
      return;
    }
    geolocation.getCurrentPosition(
      ({ coords }) =>
        resolve({
          latitude: coords.latitude,
          longitude: coords.longitude,
          accuracyM: coords.accuracy,
        }),
      // 1 is PERMISSION_DENIED; the others are "no position" and "took too long".
      (error) => reject(new Error(error.code === 1 ? DENIED : NOT_FOUND)),
      // Never an earlier position: someone refused outside may be walking in now.
      { enableHighAccuracy: true, timeout: 15_000, maximumAge: 0 },
    );
  });
}

/**
 * Sends a request with the phone's position when the outlet needs it. `needed` is what the
 * page knew when it opened; an outlet that turned this on since says so, and is asked again.
 */
export async function sendFromHere<T>(
  needed: boolean,
  send: (location: GuestLocation | undefined) => Promise<T>,
  locate: () => Promise<GuestLocation> = currentLocation,
): Promise<T> {
  if (needed) return send(await locate());
  try {
    return await send(undefined);
  } catch (error) {
    if (!(error instanceof GuestApiError) || error.code !== 'LOCATION_REQUIRED') throw error;
    return send(await locate());
  }
}
