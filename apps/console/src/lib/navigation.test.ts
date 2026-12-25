import { describe, expect, it } from 'vitest';
import type { SessionUser } from '@dinegrid/shared';
import { homeFor, safeNext } from './navigation';
import type { Me } from './session';

const user = {
  id: 'u',
  email: 'a@b.co',
  displayName: 'A',
  phoneE164: null,
  platformRole: null,
  emailVerified: true,
  mustVerifyEmail: false,
} satisfies SessionUser;
const membership = {
  membershipId: 'm',
  tenantId: 't',
  tenantSlug: 's',
  tenantName: 'T',
  tenantStatus: 'active' as const,
  role: 'owner' as const,
  allBranches: true,
  logoUrl: null,
};
const me = (over: Partial<Me>): Me => ({
  user,
  session: { expiresAt: 0 },
  activeTenantId: null,
  memberships: [],
  ...over,
});

describe('safeNext', () => {
  it('keeps same-site paths only', () => {
    expect(safeNext('/staff?x=1')).toBe('/staff?x=1');
    expect(safeNext('//evil.example/x')).toBeNull();
    expect(safeNext('https://evil.example')).toBeNull();
    expect(safeNext('/\\evil.example')).toBeNull();
    expect(safeNext('javascript:alert(1)')).toBeNull();
    expect(safeNext(null)).toBeNull();
  });
});

describe('homeFor', () => {
  it('goes where the user was heading first', () => {
    expect(homeFor(me({ activeTenantId: 't', memberships: [membership] }), '/staff')).toBe(
      '/staff',
    );
  });
  it('then the dashboard, restaurant chooser or platform pages', () => {
    expect(homeFor(me({ activeTenantId: 't', memberships: [membership] }), null)).toBe(
      '/dashboard',
    );
    expect(homeFor(me({ memberships: [membership] }), null)).toBe('/choose-restaurant');
    expect(homeFor(me({ user: { ...user, platformRole: 'super_admin' } }), null)).toBe(
      '/admin/growth',
    );
    expect(homeFor(me({}), null)).toBe('/dashboard');
  });
  it('sends an owner whose email is not verified to Account (D-227)', () => {
    const unverified = { ...user, emailVerified: false, mustVerifyEmail: true };
    expect(
      homeFor(me({ user: unverified, activeTenantId: 't', memberships: [membership] }), null),
    ).toBe('/account');
    // Staff need not verify (D-245).
    const staff = { ...user, emailVerified: false };
    expect(homeFor(me({ user: staff, activeTenantId: 't', memberships: [membership] }), null)).toBe(
      '/dashboard',
    );
  });
});
