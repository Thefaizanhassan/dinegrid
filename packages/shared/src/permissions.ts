import type { MembershipRole } from './tenancy';

/**
 * Permission codes: what a member may do inside a restaurant. Roles map to permission sets
 * here, in one place; the API checks permissions (never role names) with `authorize()`.
 * Branch-limited members get these only for their branches (Task 1.8).
 * The matrix follows docs/architecture.md §8.3.
 */
export const PERMISSIONS = [
  'subscription.manage',
  'subscription.view',
  'tenant.profile.manage',
  'branch.view',
  'branch.manage',
  'branch.settings.manage',
  'staff.view',
  'staff.manage',
  'menu.manage',
  'table.manage',
  'order.confirm',
  /** Take an order at a table on a staff screen (Task 4.1); opens the table if needed. */
  'order.create',
  /** Mark kitchen items served (taken to the table), or undo that (Task 3.3). */
  'order.serve',
  /** Type in an order taken on Zomato, Swiggy or another platform, and update it (D-215). */
  'order.external.capture',
  /** Ask for, connect and look after food ordering platform integrations (D-216). */
  'integration.manage',
  'table.assign',
  'table.handover.own',
  'table.session.close',
  /** Answer guests' calls and bill requests: their tables' calls, or any table without a waiter (Task 3.4). */
  'assistance.handle',
  'kitchen.update',
  /** Restaurant-wide GST and service charge settings (Task 4.2). */
  'billing.settings.manage',
  /** Prepare and issue a table's bill; take the service charge off at the guest's request (Task 4.2). */
  'bill.manage',
  /** Give a discount on a bill, with a reason (Task 4.2). */
  'bill.discount',
  /** Record payments taken by staff against a bill: cash, card or UPI (Task 4.4). */
  'payment.cash',
  /** Connect the restaurant's own payment gateway account: enter its keys (Task 4.5). Owner only. */
  'payment.gateway.manage',
  'refund.approve',
  'report.financial.view',
  'audit.view',
  /** See ingredients, stock, recipes and food cost (Phase 5); needs the plan feature `inventory`. */
  'inventory.view',
  /** Change ingredients, stock, recipes, suppliers and purchase orders (Phase 5). */
  'inventory.manage',
  /** Read guests' feedback after service (D-228). */
  'feedback.view',
  /** Follow up feedback: its status and an internal note (Task 6.4). */
  'feedback.manage',
  /** See customers, their visits, spending and points (Phase 6); needs the plan feature `loyalty`. */
  'customer.view',
  /** Add and edit customers, and correct their points (Phase 6). */
  'customer.manage',
  /** Set the loyalty programme and coupons, for the whole restaurant (Phase 6). */
  'promotion.manage',
  /** Orders, kitchen and table times in Reports (Phase 7); plan feature `advanced_reports`. */
  'report.operations.view',
  /** What each member of staff did, and everyone's shifts (Phase 7). */
  'report.staff.view',
  /** Enter rent, salaries and other running costs, for the estimated profit (Phase 7). */
  'expense.manage',
] as const;
export type Permission = (typeof PERMISSIONS)[number];

const ALL: readonly Permission[] = PERMISSIONS;

export const ROLE_PERMISSIONS: Record<MembershipRole, readonly Permission[]> = {
  owner: ALL,
  restaurant_manager: ALL.filter(
    (p) => p !== 'subscription.manage' && p !== 'payment.gateway.manage',
  ),
  branch_manager: [
    'branch.view',
    'branch.settings.manage',
    'staff.view',
    'staff.manage',
    'menu.manage',
    'table.manage',
    'order.confirm',
    'order.create',
    'order.serve',
    'order.external.capture',
    'table.assign',
    'table.session.close',
    'assistance.handle',
    'kitchen.update',
    'bill.manage',
    'bill.discount',
    'payment.cash',
    'refund.approve',
    'report.financial.view',
    'inventory.view',
    'inventory.manage',
    'feedback.view',
    'feedback.manage',
    'customer.view',
    'customer.manage',
    'report.operations.view',
    'report.staff.view',
    'expense.manage',
  ],
  counter: [
    'branch.view',
    'order.confirm',
    'order.create',
    'order.serve',
    'order.external.capture',
    'table.assign',
    'table.session.close',
    'assistance.handle',
    'bill.manage',
    'payment.cash',
  ],
  waiter: [
    'branch.view',
    'order.confirm',
    'order.create',
    'order.serve',
    'table.handover.own',
    'table.session.close',
    'assistance.handle',
    'bill.manage',
  ],
  kitchen_manager: [
    'branch.view',
    'order.serve',
    'kitchen.update',
    'inventory.view',
    'inventory.manage',
    'report.operations.view',
  ],
  kitchen_staff: ['branch.view', 'kitchen.update'],
  accountant: ['branch.view', 'report.financial.view', 'inventory.view', 'expense.manage'],
};

export function roleHasPermission(role: MembershipRole, permission: Permission): boolean {
  return ROLE_PERMISSIONS[role].includes(permission);
}
