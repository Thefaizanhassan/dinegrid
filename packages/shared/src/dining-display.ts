/**
 * Dining-session values the guest app needs at run time. Kept apart from dining.ts (which
 * builds zod schemas) so the guest bundle does not pull in zod.
 */

export const GUEST_NAME_MAX_LENGTH = 30;

/** Guest label: "Asha" or "Guest 2". */
export function guestLabel(guest: { guestNumber: number; displayName: string | null }) {
  return guest.displayName ?? `Guest ${guest.guestNumber}`;
}

/**
 * Who an order came from: the guest's label, or the member of staff who took it at the
 * table (Task 4.1). Guests are not shown staff names: `staffName` is left out for them.
 */
export function orderSourceLabel(
  guest: { guestNumber: number; displayName: string | null } | null,
  staffName?: string | null,
) {
  if (guest) return guestLabel(guest);
  return staffName ? `Taken by ${staffName}` : 'Taken by staff';
}
