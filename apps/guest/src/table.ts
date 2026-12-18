import { guestLabel, type GuestEndedReason, type GuestSessionDto } from '@dinegrid/shared';

/** Why this phone is no longer at a table, in the guest's words. */
export function endedMessage(reason: GuestEndedReason): string {
  switch (reason) {
    case 'session_closed':
      return 'Your table has been closed. Thank you for visiting!';
    case 'expired':
      return 'Your earlier visit has timed out.';
    case 'moved':
      return 'This phone joined another table.';
    case 'left':
      return 'You left the table.';
  }
}

/** "You (Asha), Guest 2 and Ravi": everyone at the table, you first. */
export function peopleAtTable(guests: GuestSessionDto['diningSession']['guests']): string {
  const you = guests.find((g) => g.isYou);
  const names = [
    ...(you ? [you.displayName ? `You (${you.displayName})` : 'You'] : []),
    ...guests.filter((g) => !g.isYou).map(guestLabel),
  ];
  if (names.length <= 1) return names.join('');
  return `${names.slice(0, -1).join(', ')} and ${names[names.length - 1]}`;
}

/** "1 person" / "3 people". */
export function peopleCount(n: number): string {
  return n === 1 ? '1 person' : `${n} people`;
}

/** Whole seconds from `now` until `at` (both epoch ms), never below zero. */
export function secondsUntil(at: number, now: number): number {
  return Math.max(0, Math.ceil((at - now) / 1000));
}
