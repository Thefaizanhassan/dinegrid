import { z } from 'zod';

/**
 * Audit log vocabulary. Every security- or business-relevant change writes one entry, in
 * the same D1 batch as the change itself. Entries are append-only.
 */
export const AUDIT_ACTIONS = [
  'auth.login_succeeded',
  'auth.login_failed',
  'auth.password_changed',
  'tenant.registered',
  'tenant.approved',
  'tenant.suspended',
  'tenant.reactivated',
  'tenant.profile_updated',
  'tenant.branding_image_set',
  'tenant.branding_image_removed',
  'branch.created',
  'branch.updated',
  'branch.archived',
  'branch.restored',
  'branch.settings_updated',
  'member.invited',
  'member.invitation_revoked',
  'member.joined',
  'member.updated',
  'member.disabled',
  'member.enabled',
  'subscription.started',
  'subscription.changed',
  'plan.updated',
  'floor.created',
  'floor.updated',
  'floor.archived',
  'floor.restored',
  'table.created',
  'table.updated',
  'table.archived',
  'table.restored',
  'table.qr_regenerated',
  'table.assigned',
  'table.handed_over',
  'table.unassigned',
  'menu.category_created',
  'menu.category_updated',
  'menu.category_archived',
  'menu.category_restored',
  'menu.item_created',
  'menu.item_updated',
  'menu.item_archived',
  'menu.item_restored',
  'menu.item_image_set',
  'menu.item_image_removed',
  'menu.item_availability_set',
  'menu.addon_group_created',
  'menu.addon_group_updated',
  'menu.addon_group_archived',
  'menu.addon_group_restored',
  'dining_session.closed',
  'order.confirmed',
  'order.rejected',
  /** Taken at the table by a member of staff (Task 4.1). */
  'order.taken',
  /** GST or service charge settings changed (Task 4.2). */
  'billing.settings_updated',
  /** A bill was issued with its invoice number (Task 4.3). */
  'bill.issued',
  /** Staff recorded a cash, card or UPI payment against a bill (Task 4.4). */
  'payment.recorded',
  /** The restaurant's gateway keys were saved, changed or removed (Task 4.5); never the keys. */
  'payment_gateway.updated',
  'payment_gateway.removed',
  /** A guest paid online and the server confirmed it with the gateway (Task 4.5). */
  'payment.online_received',
  /** An online payment arrived for a bill that no longer needed it: refund it (Task 4.5). */
  'payment.online_unapplied',
  'station.created',
  'station.updated',
  'station.archived',
  'station.routes_updated',
] as const;
export type AuditAction = (typeof AUDIT_ACTIONS)[number];

export const AUDIT_ENTITY_TYPES = [
  'user',
  'tenant',
  'branch',
  'membership',
  'invitation',
  'subscription',
  'plan',
  'floor',
  'table',
  'menu_category',
  'menu_item',
  'addon_group',
  'dining_session',
  'order',
  'station',
  'bill',
  'payment',
] as const;
export type AuditEntityType = (typeof AUDIT_ENTITY_TYPES)[number];

export type AuditLogDto = {
  id: string;
  tenantId: string | null;
  actorUserId: string | null;
  /** Display name and email of the actor at read time, when they still exist. */
  actorName: string | null;
  actorEmail: string | null;
  action: AuditAction;
  entityType: AuditEntityType;
  entityId: string;
  data: Record<string, unknown>;
  ip: string | null;
  requestId: string | null;
  createdAt: number;
};

/** Cursor pagination over UUIDv7 ids, newest first (docs/architecture.md §9). */
export const paginationQuerySchema = z.object({
  limit: z.coerce.number().int().min(1).max(200).default(50),
  cursor: z.uuid('Invalid cursor').optional(),
});

export const auditLogQuerySchema = paginationQuerySchema.extend({
  action: z.enum(AUDIT_ACTIONS).optional(),
  entityId: z.uuid().optional(),
});

export const platformAuditLogQuerySchema = auditLogQuerySchema.extend({
  tenantId: z.uuid().optional(),
});
