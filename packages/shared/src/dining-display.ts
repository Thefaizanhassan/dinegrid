/**
 * Dining-session values the guest app needs at run time. Kept apart from dining.ts (which
 * builds zod schemas) so the guest bundle does not pull in zod.
 */

export const GUEST_NAME_MAX_LENGTH = 30;

/** Guest label: "Asha" or "Guest 2". */
export function guestLabel(guest: { guestNumber: number; displayName: string | null }) {
  return guest.displayName ?? `Guest ${guest.guestNumber}`;
}
