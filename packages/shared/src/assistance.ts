import { z } from 'zod';
import type { TableAssignmentDto } from './assignments';
import type { DiningSessionDto } from './dining';
import type { OrderDto } from './orders';

/**
 * Guests asking for staff from their phone (Task 3.4, architecture.md §7.4): "call a
 * waiter" or "the bill, please". A request belongs to the table's sitting and reaches the
 * table's waiter only, or every member of the outlet who handles requests when the table has
 * no waiter. It follows the table: after a handover the new waiter sees it.
 *
 * At most one open request of each kind per sitting: asking again while one is open
 * returns the open one, so repeated taps never pile up.
 */

export const ASSISTANCE_KINDS = ['call_waiter', 'bill'] as const;
export type AssistanceKind = (typeof ASSISTANCE_KINDS)[number];

export const ASSISTANCE_STATUSES = [
  /** Sent, nobody has answered yet. */
  'open',
  /** A member of staff said they are coming. */
  'acknowledged',
  /** Done by staff. */
  'resolved',
  /** Taken back by a guest at the table. */
  'cancelled',
] as const;
export type AssistanceStatus = (typeof ASSISTANCE_STATUSES)[number];

/** Statuses of a request that still needs someone. */
export const ASSISTANCE_OPEN_STATUSES = ['open', 'acknowledged'] as const;

export const ASSISTANCE_KIND_TEXT: Record<AssistanceKind, string> = {
  call_waiter: 'Calls a waiter',
  bill: 'Asks for the bill',
};

export const createAssistanceSchema = z.strictObject({ kind: z.enum(ASSISTANCE_KINDS) });
export type CreateAssistanceInput = z.infer<typeof createAssistanceSchema>;

/** A request as staff see it. */
export type AssistanceRequestDto = {
  id: string;
  branchId: string;
  kind: AssistanceKind;
  status: AssistanceStatus;
  table: { id: string; code: string };
  diningSessionId: string;
  /** Who asked: the guest's number and first name at the table. */
  guest: { guestNumber: number; displayName: string | null };
  /** The table's waiter now (requests follow the table); null when it has none. */
  waiter: { membershipId: string; displayName: string } | null;
  createdAt: number;
  acknowledgedAt: number | null;
  acknowledgedBy: { userId: string; displayName: string } | null;
  closedAt: number | null;
  version: number;
};

/** A request as the guests at the table see it (no staff names). */
export type GuestAssistanceDto = {
  id: string;
  kind: AssistanceKind;
  status: AssistanceStatus;
  createdAt: number;
  acknowledgedAt: number | null;
  /** Sent from this phone. */
  isYours: boolean;
};
export type GuestAssistanceListDto = { requests: GuestAssistanceDto[] };

/** One of a waiter's tables on their phone (Task 3.4). */
export type WaiterTableDto = {
  assignment: TableAssignmentDto;
  /** The table's open sitting, if guests are there. */
  sitting: DiningSessionDto | null;
  /** The sitting's orders (turned-down ones left out), oldest first, with kitchen progress. */
  orders: OrderDto[];
};

/** The waiter's screen: their tables, and the calls they should answer. */
export type WaiterViewDto = {
  tables: WaiterTableDto[];
  /**
   * Calls and bill requests at their tables and at tables with no waiter, oldest first.
   * Empty for members who do not answer requests (`assistance.handle`).
   */
  requests: AssistanceRequestDto[];
};
