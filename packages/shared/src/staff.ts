import { z } from 'zod';
import { ROLE_PERMISSIONS, type Permission } from './permissions';
import { MEMBERSHIP_ROLES, type MembershipRole } from './tenancy';

/**
 * Staff on duty, automatic waiter assignment and staff notifications (D-210).
 *
 * A member who serves tables (`TABLE_SERVER_ROLES`) is on duty in an outlet from when they
 * (or a manager) switch it on until it is switched off. Only members on duty are given
 * tables automatically; managers may still assign anyone who works in the outlet.
 */

export const setDutySchema = z.strictObject({
  onDuty: z.boolean(),
  /** Someone else's duty (needs `table.assign`); omit for your own. */
  membershipId: z.uuid().optional(),
});
export type SetDutyInput = z.infer<typeof setDutySchema>;

/** What changed when a member's duty was set. */
export type DutyChangeDto = {
  membershipId: string;
  onDuty: boolean;
  /** Tables given to someone else (going off duty) or to this member (coming on duty). */
  tablesMoved: number;
  /** Tables left without a waiter because nobody else is on duty. */
  tablesReleased: number;
};

// ---------------------------------------------------------------- notifications

export const STAFF_NOTIFICATION_KINDS = [
  /** A guest placed an order from their phone. */
  'order.new',
  /** A guest called a waiter or asked for the bill. */
  'assistance.requested',
  /** The kitchen marked dishes ready to take to the table. */
  'order.ready',
  /** A table was given to you. */
  'table.assigned',
  /** Guests sat down but no waiter is on duty to take the table. */
  'table.unstaffed',
] as const;
export type StaffNotificationKind = (typeof STAFF_NOTIFICATION_KINDS)[number];

/**
 * What a member needs, in the outlet, to receive each kind. Every listed permission is
 * required, so "dishes ready" reaches floor staff, not the kitchen that made them.
 */
export const NOTIFICATION_KIND_PERMISSIONS: Record<StaffNotificationKind, readonly Permission[]> = {
  'order.new': ['order.confirm'],
  'assistance.requested': ['assistance.handle'],
  'order.ready': ['order.serve', 'assistance.handle'],
  'table.assigned': ['table.handover.own'],
  'table.unstaffed': ['table.assign'],
};

/** Roles that receive a kind of notification. */
export function rolesNotified(kind: StaffNotificationKind): MembershipRole[] {
  return MEMBERSHIP_ROLES.filter((role) =>
    NOTIFICATION_KIND_PERMISSIONS[kind].every((p) => ROLE_PERMISSIONS[role].includes(p)),
  );
}

/** Kinds a role can receive (the choices on its preferences screen). */
export function kindsForRole(role: MembershipRole): StaffNotificationKind[] {
  return STAFF_NOTIFICATION_KINDS.filter((kind) => rolesNotified(kind).includes(role));
}

/**
 * Who is told about table events (orders, calls, dishes ready):
 * - `assigned`: the table's waiter; everyone who handles that kind only when the table has
 *   no waiter (so nothing is missed);
 * - `everyone`: every member of the outlet who handles that kind, and the waiter.
 */
export const STAFF_ALERT_MODES = ['assigned', 'everyone'] as const;
export type StaffAlertMode = (typeof STAFF_ALERT_MODES)[number];
export const DEFAULT_STAFF_ALERTS: StaffAlertMode = 'assigned';
export const DEFAULT_AUTO_ASSIGN_WAITERS = true;

/** Notifications are kept this long, read or not. */
export const STAFF_NOTIFICATION_KEEP_MS = 7 * 24 * 60 * 60 * 1000;
export const STAFF_NOTIFICATION_PAGE_MAX = 50;

export type StaffNotificationDto = {
  id: string;
  kind: StaffNotificationKind;
  branchId: string;
  entity: { type: string; id: string };
  tableCode: string | null;
  /** Order number, for order kinds. */
  orderNumber: number | null;
  /** `waiter` or `bill`, for assistance requests. */
  requestKind: string | null;
  createdAt: number;
  readAt: number | null;
};

export const notificationListQuerySchema = z.strictObject({
  branchId: z.uuid().optional(),
  unread: z.enum(['1', '0']).optional(),
  limit: z.coerce.number().int().min(1).max(STAFF_NOTIFICATION_PAGE_MAX).default(20),
  /** The last id of the previous page. */
  cursor: z.uuid().optional(),
});
export type NotificationListQuery = z.infer<typeof notificationListQuerySchema>;

export const markNotificationsReadSchema = z.union([
  z.strictObject({ ids: z.array(z.uuid()).min(1).max(STAFF_NOTIFICATION_PAGE_MAX) }),
  z.strictObject({ all: z.literal(true), branchId: z.uuid().optional() }),
]);
export type MarkNotificationsReadInput = z.infer<typeof markNotificationsReadSchema>;

export const notificationPrefsSchema = z.strictObject({
  muted: z
    .array(z.enum(STAFF_NOTIFICATION_KINDS))
    .max(STAFF_NOTIFICATION_KINDS.length)
    .transform((kinds) => [...new Set(kinds)].sort()),
});
export type NotificationPrefsInput = z.infer<typeof notificationPrefsSchema>;

export type NotificationPrefsDto = {
  /** Kinds this member's role receives. */
  available: StaffNotificationKind[];
  muted: StaffNotificationKind[];
};

/** A short line for a notification, the same on every screen. */
export function notificationText(n: StaffNotificationDto): { title: string; body: string } {
  const table = n.tableCode ? `Table ${n.tableCode}` : 'Takeaway';
  const order = n.orderNumber === null ? 'An order' : `Order #${n.orderNumber}`;
  switch (n.kind) {
    case 'order.new':
      return { title: `New order · ${table}`, body: `${order} was placed from a phone.` };
    case 'assistance.requested':
      return n.requestKind === 'bill'
        ? { title: `Bill requested · ${table}`, body: 'The guests asked for the bill.' }
        : { title: `Waiter called · ${table}`, body: 'The guests called for a waiter.' };
    case 'order.ready':
      return { title: `Ready to serve · ${table}`, body: `${order} has dishes ready.` };
    case 'table.assigned':
      return { title: `${table} is yours`, body: 'You were given this table.' };
    case 'table.unstaffed':
      return {
        title: `No waiter · ${table}`,
        body: 'Guests are seated but nobody on duty could take the table.',
      };
  }
}

export const NOTIFICATION_KIND_LABELS: Record<StaffNotificationKind, string> = {
  'order.new': 'New orders from phones',
  'assistance.requested': 'Waiter calls and bill requests',
  'order.ready': 'Dishes ready to serve',
  'table.assigned': 'Tables given to me',
  'table.unstaffed': 'Tables with no waiter on duty',
};
