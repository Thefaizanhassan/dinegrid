import { z } from 'zod';
import { guestLocationSchema } from './location';
import { GUEST_NAME_MAX_LENGTH } from './dining-display';
import { QR_TOKEN_PATTERN } from './tables';
import type { CustomerSummaryDto } from './customers';

export * from './dining-display';

/**
 * Dining and guest sessions (Task 2.7, architecture.md §7.4).
 *
 * A **dining session** is one sitting at a table: it opens when the first guest joins
 * the table from its QR code and closes when staff close it (the table is free again),
 * when it has been idle too long, or when the table or outlet is archived. A table has at
 * most one open dining session.
 *
 * A **guest session** is one phone at that table. Several guests can join the same dining
 * session; each gets a number (Guest 1, Guest 2, …) and may give a first name. The phone
 * holds the session in an HttpOnly cookie; only a hash of its secret is stored.
 */

export const DINING_SESSION_STATUSES = ['open', 'closed'] as const;
export type DiningSessionStatus = (typeof DINING_SESSION_STATUSES)[number];

/** Why a dining session closed. */
export const DINING_CLOSE_REASONS = [
  /** A member of staff closed it: the guests have left and the table is free. */
  'closed_by_staff',
  /** Nobody did anything at the table for `DINING_IDLE_LIMIT_MS`. */
  'expired',
  /** The table or its outlet was archived. */
  'table_archived',
] as const;
export type DiningCloseReason = (typeof DINING_CLOSE_REASONS)[number];

/** Why a guest's session ended. */
export const GUEST_END_REASONS = [
  /** The guest tapped "Leave the table". */
  'left',
  /** The dining session closed (for any reason). */
  'session_closed',
  /** The same phone joined another table. */
  'moved',
] as const;
export type GuestEndReason = (typeof GUEST_END_REASONS)[number];

/**
 * A dining session with no activity for this long counts as over: the next guest to join
 * the table starts a new one, and its guests' phones show it as ended.
 */
export const DINING_IDLE_LIMIT_MS = 4 * 60 * 60 * 1000;
/** A guest's cookie lasts this long, renewed while the guest uses the table. */
export const GUEST_SESSION_TTL_MS = 12 * 60 * 60 * 1000;
/** How often a guest reading their session counts as table activity (limits writes). */
export const GUEST_ACTIVITY_INTERVAL_MS = 5 * 60 * 1000;
/** Most phones one dining session may have at once (stops a scripted flood). */
export const GUESTS_PER_TABLE_MAX = 20;

const displayName = z
  .string()
  .trim()
  .max(GUEST_NAME_MAX_LENGTH, `At most ${GUEST_NAME_MAX_LENGTH} characters`)
  // Letters, marks, digits, spaces and a little punctuation: a first name or a nickname,
  // never markup or control characters.
  .regex(/^[\p{L}\p{M}\p{N} .'-]*$/u, 'Use letters, numbers and spaces only')
  .transform((v) => (v === '' ? null : v))
  .nullable()
  .optional();

/** Join the table behind a QR code (opens its dining session if none is open). */
export const joinTableSchema = z.strictObject({
  qrToken: z.string().regex(QR_TOKEN_PATTERN, 'This QR code is not valid'),
  displayName,
  /** Needed where the outlet has an ordering area (D-249); used for that check only. */
  location: guestLocationSchema.optional(),
});
export type JoinTableInput = z.infer<typeof joinTableSchema>;

export const updateGuestSchema = z.strictObject({ displayName });
export type UpdateGuestInput = z.infer<typeof updateGuestSchema>;

/** A guest cookie's secret: 32 random bytes, base64url. */
export const GUEST_TOKEN_PATTERN = /^[A-Za-z0-9_-]{43}$/;

/**
 * Why a phone is no longer at its table: what `GuestEndReason` says, or `expired` when the
 * cookie ran out or the table was idle for `DINING_IDLE_LIMIT_MS`.
 */
export type GuestEndedReason = GuestEndReason | 'expired';

/** What a guest's phone knows about its own session. */
export type GuestSessionDto = {
  id: string;
  guestNumber: number;
  displayName: string | null;
  joinedAt: number;
  /** The verified phone number, masked ("+91 ••••••3210"); null when not verified (2.8). */
  phone: string | null;
  /** The restaurant's customer behind the verified number (D-211); null when not verified. */
  customer: CustomerSummaryDto | null;
  diningSession: {
    id: string;
    openedAt: number;
    table: { id: string; code: string; floorName: string };
    branch: { id: string; name: string };
    /** Everyone at the table now, this guest included, in the order they joined. */
    guests: { guestNumber: number; displayName: string | null; isYou: boolean }[];
  };
};

/**
 * Answer to "where am I sitting?": the phone's session, or null with the reason it ended
 * (null too when the phone never joined a table).
 */
export type GuestStateDto = {
  session: GuestSessionDto | null;
  ended: GuestEndedReason | null;
  /** True when this deployment can send verification codes (2.8); the app offers it only then. */
  phoneVerification: boolean;
};

/** A guest at a table, as staff see them. */
export type DiningGuestDto = {
  id: string;
  guestNumber: number;
  displayName: string | null;
  joinedAt: number;
  lastSeenAt: number;
  /** The guest verified a phone number (the number itself is not shown here). */
  verified: boolean;
};

/** A table's sitting, as staff see it. */
export type DiningSessionDto = {
  id: string;
  branchId: string;
  table: { id: string; code: string; floorName: string };
  status: DiningSessionStatus;
  openedAt: number;
  lastActivityAt: number;
  /** True when nobody has done anything at the table for `DINING_IDLE_LIMIT_MS`. */
  idle: boolean;
  closedAt: number | null;
  closeReason: DiningCloseReason | null;
  /** Who closed it; null unless closed by staff (or that account no longer exists). */
  closedBy: { userId: string; displayName: string } | null;
  /** The table's waiter now, if it has one. */
  waiter: { membershipId: string; displayName: string } | null;
  /** Guests still at the table (all of them for a closed session). */
  guests: DiningGuestDto[];
};
