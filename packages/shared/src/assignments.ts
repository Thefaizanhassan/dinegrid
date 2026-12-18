import { z } from 'zod';
import { ROLE_PERMISSIONS } from './permissions';
import { MEMBERSHIP_ROLES, type MembershipRole } from './tenancy';

/**
 * Waiter table assignments and handover (Task 2.2, architecture.md §7.4). A table has at
 * most one active waiter; a waiter can serve any number of tables. Assignments are never
 * edited: a handover releases the current row and inserts a new one.
 */

/** Why an assignment ended. */
export const ASSIGNMENT_RELEASE_REASONS = [
  /** Given to another waiter. */
  'handover',
  /** Taken off the waiter without a new one. */
  'unassigned',
  /** The waiter was disabled, lost access to the outlet, or got a role that does not serve. */
  'staff_changed',
  /** The table or its outlet was archived. */
  'table_archived',
] as const;
export type AssignmentReleaseReason = (typeof ASSIGNMENT_RELEASE_REASONS)[number];

/**
 * Roles that can be given tables: those allowed to hand over their own tables. Today that is
 * waiters plus owners and restaurant managers (who hold every permission), so a small
 * restaurant's owner can also serve.
 */
export const TABLE_SERVER_ROLES: readonly MembershipRole[] = MEMBERSHIP_ROLES.filter((role) =>
  ROLE_PERMISSIONS[role].includes('table.handover.own'),
);

export const ASSIGNMENT_NOTE_MAX_LENGTH = 200;
/** Most tables one bulk handover may move (keeps the D1 batch small). */
export const HANDOVER_MAX_TABLES = 50;

const note = z
  .string()
  .trim()
  .max(ASSIGNMENT_NOTE_MAX_LENGTH, `At most ${ASSIGNMENT_NOTE_MAX_LENGTH} characters`)
  .transform((v) => (v === '' ? null : v))
  .nullable()
  .optional();

/**
 * Assign a table, or hand it over when it already has a waiter. `currentAssignmentId` is the
 * assignment the caller saw (`null`: none); when sent, a table changed meanwhile gives 409.
 */
export const assignTableSchema = z.strictObject({
  waiterMembershipId: z.uuid('Choose a waiter'),
  note,
  currentAssignmentId: z.uuid().nullable().optional(),
});
export type AssignTableInput = z.infer<typeof assignTableSchema>;

export const unassignTableSchema = z.strictObject({
  currentAssignmentId: z.uuid().optional(),
});
export type UnassignTableInput = z.infer<typeof unassignTableSchema>;

/**
 * Hand several tables of one outlet to another waiter, e.g. at the end of a shift.
 * `fromMembershipId` defaults to the caller; `tableIds` defaults to all of that waiter's
 * tables in the outlet.
 */
export const bulkHandoverSchema = z
  .strictObject({
    toMembershipId: z.uuid('Choose a waiter'),
    fromMembershipId: z.uuid().optional(),
    tableIds: z
      .array(z.uuid())
      .min(1, 'Choose at least one table')
      .max(HANDOVER_MAX_TABLES, `At most ${HANDOVER_MAX_TABLES} tables at once`)
      .refine((ids) => new Set(ids).size === ids.length, 'A table is listed twice')
      .optional(),
    note,
  })
  .refine((v) => v.fromMembershipId !== v.toMembershipId, {
    path: ['toMembershipId'],
    message: 'Choose a different waiter',
  });
export type BulkHandoverInput = z.infer<typeof bulkHandoverSchema>;

export const assignmentHistoryQuerySchema = z.strictObject({
  cursor: z.uuid().optional(),
  limit: z.coerce.number().int().min(1).max(200).default(50),
});

export type PersonRef = { membershipId: string; userId: string; displayName: string };

export type TableAssignmentDto = {
  id: string;
  branchId: string;
  table: { id: string; code: string; floorName: string };
  waiter: PersonRef;
  /** Who made the assignment; null if that account no longer exists. */
  assignedBy: { userId: string; displayName: string } | null;
  assignedAt: number;
  /** The assignment this one replaced in a handover. */
  handoverFromId: string | null;
  note: string | null;
  releasedAt: number | null;
  releasedBy: { userId: string; displayName: string } | null;
  releaseReason: AssignmentReleaseReason | null;
};

/** A member who can be given tables in an outlet, with how many they serve there now. */
export type AssignableWaiterDto = PersonRef & {
  role: MembershipRole;
  activeTables: number;
  /** Of those, tables with guests seated now. */
  busyTables: number;
  /** On duty in this outlet: only they are given tables automatically (D-210). */
  onDuty: boolean;
};
