import { z } from 'zod';

/**
 * Audit log vocabulary. Every security- or business-relevant change writes one entry, in
 * the same D1 batch as the change itself. Entries are append-only.
 */
export const AUDIT_ACTIONS = [
  'auth.login_succeeded',
  'auth.login_failed',
  'auth.password_changed',
  /** A Super Admin made a password reset link for someone (never the link itself). */
  'auth.password_reset_link_created',
  /** Someone set a new password from a reset link. */
  'auth.password_reset',
  /** Someone asked "Forgot password?" for an existing account; a link was emailed (D-227). */
  'auth.password_reset_requested',
  /** Someone opened the link emailed to them and proved their address (D-227). */
  'auth.email_verified',
  /** Someone not yet verified corrected their email address (D-227). */
  'auth.email_changed',
  'tenant.registered',
  'tenant.approved',
  'tenant.suspended',
  'tenant.reactivated',
  'tenant.cleared',
  'tenant.deleted',
  'tenant.profile_updated',
  'tenant.branding_image_set',
  'tenant.branding_image_removed',
  /** The guest-menu design went live (draft saves are not logged; D-208). */
  'tenant.guest_design_published',
  'tenant.qr_design_updated',
  'branch.created',
  'branch.updated',
  'branch.archived',
  'branch.restored',
  'branch.deleted',
  'branch.settings_updated',
  'member.invited',
  'member.invitation_revoked',
  'member.joined',
  'member.updated',
  'member.disabled',
  'member.enabled',
  'subscription.started',
  'subscription.changed',
  /** A restaurant's own price, limit or plan upgrade (D-217). */
  'subscription.price_set',
  'subscription.limit_set',
  'subscription.upgrade_requested',
  'subscription.upgrade_decided',
  'subscription.upgraded',
  'plan.updated',
  'floor.created',
  'floor.updated',
  'floor.archived',
  'floor.restored',
  'floor.arranged',
  'table.created',
  'table.updated',
  'table.archived',
  'table.restored',
  'table.qr_regenerated',
  'table.assigned',
  'table.handed_over',
  'table.unassigned',
  /** A member went on or off duty in an outlet (D-210). */
  'staff.duty_changed',
  'menu.category_created',
  'menu.category_updated',
  'menu.category_archived',
  'menu.category_restored',
  'menu.categories_reordered',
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
  /** A platform order (Zomato, Swiggy, …) was typed in by staff or received from an integration (D-215). */
  'order.captured',
  'integration.requested',
  'integration.decided',
  'integration.connected',
  'integration.secret_rotated',
  'integration.disconnected',
  'integration.callback_set',
  'integration.mapping_set',
  'integration.mapping_removed',
  'integration.provider_set',
  'legal.page_set',
  'legal.page_reset',
  'legal.details_set',
  /** DineGrid's social media links on the public website (D-254). */
  'social.links_set',
  /** Inventory (Phase 5, D-222). */
  'inventory.ingredient_created',
  'inventory.ingredient_updated',
  'inventory.ingredient_archived',
  'inventory.ingredient_restored',
  'inventory.opening_set',
  'inventory.reorder_level_set',
  'inventory.recipe_set',
  /** Counts, wastage and adjustments (Task 5.4, D-233). */
  'inventory.counted',
  'inventory.wasted',
  'inventory.adjusted',
  /** Suppliers and purchase orders (Task 5.5, D-234). */
  'supplier.created',
  'supplier.updated',
  'supplier.archived',
  'supplier.restored',
  'purchase_order.created',
  'purchase_order.updated',
  'purchase_order.sent',
  'purchase_order.received',
  'purchase_order.cancelled',
  'purchase_order.closed',
  /** A platform order was called off by the platform, the customer or staff (D-215). */
  'order.cancelled',
  /** Staff changed a platform order's payment status (D-215). */
  'order.payment_updated',
  /** GST or service charge settings changed (Task 4.2). */
  'billing.settings_updated',
  'reviews.settings_updated',
  /** Guest feedback was followed up (Task 6.4, D-239). */
  'feedback.updated',
  /** Customers, loyalty and coupons (Phase 6, D-236 to D-238); never a phone number. */
  'customer.created',
  'customer.updated',
  'customer.deleted',
  'loyalty.settings_updated',
  'loyalty.adjusted',
  'coupon.created',
  'coupon.updated',
  'coupon.archived',
  'coupon.restored',
  /** Running costs and corrected shifts (Phase 7, D-241, D-243). */
  'running_cost.created',
  'running_cost.updated',
  'running_cost.deleted',
  'shift.added',
  'shift.corrected',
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
  /** A credit note took an amount off a bill not paid in full (Task 4.7). */
  'credit_note.issued',
  /** Money was handed back for a payment, with its credit note, or for an unapplied one. */
  'refund.recorded',
  /** An online refund Razorpay could not make: nothing was refunded (Task 4.7). */
  'refund.failed',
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
  'credit_note',
  'refund',
  'integration',
  'legal_page',
  'ingredient',
  'supplier',
  'purchase_order',
  'customer',
  'coupon',
  'feedback',
  'running_cost',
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
