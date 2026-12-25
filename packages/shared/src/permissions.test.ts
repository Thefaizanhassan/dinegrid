import { describe, expect, it } from 'vitest';
import { PERMISSIONS, ROLE_PERMISSIONS, roleHasPermission, type Permission } from './permissions';
import { MEMBERSHIP_ROLES, type MembershipRole } from './tenancy';

/**
 * The role matrix, written out in full so that any change to who may do what is a
 * deliberate, reviewed edit to this table (docs/architecture.md §8.3).
 */
const EXPECTED: Record<Permission, MembershipRole[]> = {
  'subscription.manage': ['owner'],
  'subscription.view': ['owner', 'restaurant_manager'],
  'tenant.profile.manage': ['owner', 'restaurant_manager'],
  'branch.view': [...MEMBERSHIP_ROLES],
  'branch.manage': ['owner', 'restaurant_manager'],
  'branch.settings.manage': ['owner', 'restaurant_manager', 'branch_manager'],
  'staff.view': ['owner', 'restaurant_manager', 'branch_manager'],
  'staff.manage': ['owner', 'restaurant_manager', 'branch_manager'],
  'menu.manage': ['owner', 'restaurant_manager', 'branch_manager'],
  'table.manage': ['owner', 'restaurant_manager', 'branch_manager'],
  'order.confirm': ['owner', 'restaurant_manager', 'branch_manager', 'counter', 'waiter'],
  'order.create': ['owner', 'restaurant_manager', 'branch_manager', 'counter', 'waiter'],
  'order.serve': [
    'owner',
    'restaurant_manager',
    'branch_manager',
    'counter',
    'waiter',
    'kitchen_manager',
  ],
  'order.external.capture': ['owner', 'restaurant_manager', 'branch_manager', 'counter'],
  'integration.manage': ['owner', 'restaurant_manager'],
  'table.assign': ['owner', 'restaurant_manager', 'branch_manager', 'counter'],
  'table.handover.own': ['owner', 'restaurant_manager', 'waiter'],
  'table.session.close': ['owner', 'restaurant_manager', 'branch_manager', 'counter', 'waiter'],
  'assistance.handle': ['owner', 'restaurant_manager', 'branch_manager', 'counter', 'waiter'],
  'kitchen.update': [
    'owner',
    'restaurant_manager',
    'branch_manager',
    'kitchen_manager',
    'kitchen_staff',
  ],
  'billing.settings.manage': ['owner', 'restaurant_manager'],
  'bill.manage': ['owner', 'restaurant_manager', 'branch_manager', 'counter', 'waiter'],
  'bill.discount': ['owner', 'restaurant_manager', 'branch_manager'],
  'payment.cash': ['owner', 'restaurant_manager', 'branch_manager', 'counter'],
  'payment.gateway.manage': ['owner'],
  'refund.approve': ['owner', 'restaurant_manager', 'branch_manager'],
  'report.financial.view': ['owner', 'restaurant_manager', 'branch_manager', 'accountant'],
  'audit.view': ['owner', 'restaurant_manager'],
  'inventory.view': [
    'owner',
    'restaurant_manager',
    'branch_manager',
    'kitchen_manager',
    'accountant',
  ],
  'inventory.manage': ['owner', 'restaurant_manager', 'branch_manager', 'kitchen_manager'],
  'feedback.view': ['owner', 'restaurant_manager', 'branch_manager'],
  'feedback.manage': ['owner', 'restaurant_manager', 'branch_manager'],
  'customer.view': ['owner', 'restaurant_manager', 'branch_manager'],
  'customer.manage': ['owner', 'restaurant_manager', 'branch_manager'],
  'promotion.manage': ['owner', 'restaurant_manager'],
  'report.operations.view': ['owner', 'restaurant_manager', 'branch_manager', 'kitchen_manager'],
  'report.staff.view': ['owner', 'restaurant_manager', 'branch_manager'],
  'expense.manage': ['owner', 'restaurant_manager', 'branch_manager', 'accountant'],
};

describe('role matrix', () => {
  it.each(PERMISSIONS.map((p) => [p]))('%s is granted to exactly the expected roles', (p) => {
    const granted = MEMBERSHIP_ROLES.filter((role) => roleHasPermission(role, p));
    expect([...granted].sort()).toEqual([...EXPECTED[p]].sort());
  });

  it('only uses known permission codes', () => {
    for (const perms of Object.values(ROLE_PERMISSIONS)) {
      for (const p of perms) expect(PERMISSIONS).toContain(p);
    }
  });
});
