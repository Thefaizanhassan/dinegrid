import { describe, expect, it } from 'vitest';
import {
  ASSIGNABLE_ROLES,
  canAssign,
  INVITABLE_ROLES,
  inviteMemberSchema,
  MEMBERSHIP_ROLES,
  updateMemberSchema,
  type RoleScope,
} from './tenancy';
import { roleHasPermission } from './permissions';

const B1 = '01936f1e-0000-7000-8000-000000000001';
const B2 = '01936f1e-0000-7000-8000-000000000002';

const scope = (
  role: RoleScope['role'],
  allBranches = true,
  branchIds: string[] = [],
): RoleScope => ({ role, allBranches, branchIds });

describe('canAssign', () => {
  it('never lets anyone assign the owner role, or a role at or above their own', () => {
    for (const actor of MEMBERSHIP_ROLES) {
      expect(canAssign(scope(actor), scope('owner'))).toBe(false);
      if (actor !== 'owner') expect(canAssign(scope(actor), scope(actor))).toBe(false);
    }
    expect(canAssign(scope('restaurant_manager'), scope('restaurant_manager'))).toBe(false);
  });

  it('gives assignment powers only to roles that can manage staff', () => {
    for (const role of MEMBERSHIP_ROLES) {
      const canManage = roleHasPermission(role, 'staff.manage');
      expect(ASSIGNABLE_ROLES[role].length > 0).toBe(canManage);
    }
  });

  it('lets owners and restaurant managers assign their lower roles anywhere', () => {
    expect(canAssign(scope('owner'), scope('restaurant_manager'))).toBe(true);
    expect(canAssign(scope('restaurant_manager'), scope('branch_manager', false, [B1]))).toBe(true);
    expect(canAssign(scope('restaurant_manager'), scope('accountant'))).toBe(true);
  });

  it('keeps branch-limited managers inside their own branches', () => {
    const manager = scope('branch_manager', false, [B1]);
    expect(canAssign(manager, scope('waiter', false, [B1]))).toBe(true);
    expect(canAssign(manager, scope('waiter', false, [B1, B2]))).toBe(false);
    expect(canAssign(manager, scope('waiter', false, [B2]))).toBe(false);
    expect(canAssign(manager, scope('waiter', true))).toBe(false);
    expect(canAssign(manager, scope('waiter', false, []))).toBe(false);
    expect(canAssign(manager, scope('accountant', false, [B1]))).toBe(false);
  });
});

describe('inviteMemberSchema', () => {
  const base = { name: 'Ravi', phone: '9876543210', email: ' Waiter@Example.com ', role: 'waiter' };

  it('normalises the email and de-duplicates branch ids', () => {
    expect(
      inviteMemberSchema.parse({ ...base, allBranches: false, branchIds: [B1, B1, B2] }),
    ).toEqual({
      name: 'Ravi',
      phone: '+919876543210',
      email: 'waiter@example.com',
      role: 'waiter',
      allBranches: false,
      branchIds: [B1, B2],
    });
  });

  it('requires a consistent branch scope', () => {
    expect(inviteMemberSchema.safeParse({ ...base, allBranches: false }).success).toBe(false);
    expect(
      inviteMemberSchema.safeParse({ ...base, allBranches: true, branchIds: [B1] }).success,
    ).toBe(false);
    expect(inviteMemberSchema.parse({ ...base, allBranches: true }).branchIds).toEqual([]);
  });

  it('cannot invite an owner', () => {
    expect(INVITABLE_ROLES).not.toContain('owner');
    expect(
      inviteMemberSchema.safeParse({ ...base, role: 'owner', allBranches: true }).success,
    ).toBe(false);
  });
});

describe('updateMemberSchema', () => {
  it('accepts a role change alone, or a full scope change', () => {
    expect(updateMemberSchema.parse({ role: 'counter' })).toEqual({ role: 'counter' });
    expect(updateMemberSchema.parse({ allBranches: false, branchIds: [B1] })).toEqual({
      allBranches: false,
      branchIds: [B1],
    });
  });

  it('rejects empty updates and half scope changes', () => {
    expect(updateMemberSchema.safeParse({}).success).toBe(false);
    expect(updateMemberSchema.safeParse({ branchIds: [B1] }).success).toBe(false);
    expect(updateMemberSchema.safeParse({ allBranches: false, branchIds: [] }).success).toBe(false);
    expect(updateMemberSchema.safeParse({ role: 'owner' }).success).toBe(false);
  });
});
