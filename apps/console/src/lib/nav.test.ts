import {
  roleHasPermission,
  type MembershipRole,
  type MembershipSummary,
  type Permission,
} from '@dinegrid/shared';
import { describe, expect, it } from 'vitest';
import { consoleNav, initials, pageAccess } from './nav';
import { CONSOLE_HOME } from './navigation';

function member(
  role: MembershipRole,
  over: Partial<MembershipSummary> = {},
): { active: MembershipSummary; can: (p: Permission) => boolean } {
  const active: MembershipSummary = {
    membershipId: 'm',
    tenantId: 't',
    tenantSlug: 'masala',
    tenantName: 'Masala House',
    tenantStatus: 'active',
    role,
    allBranches: true,
    logoUrl: null,
    ...over,
  };
  return { active, can: (p) => roleHasPermission(role, p) };
}

function labels(groups: ReturnType<typeof consoleNav>): string[] {
  return groups.flatMap((g) => g.links.map((l) => l.label));
}

describe('the console navigation', () => {
  it('shows an owner every restaurant page, grouped by how a restaurant works', () => {
    const groups = consoleNav({ ...member('owner'), isSuperAdmin: false });
    expect(groups.map((g) => g.title)).toEqual([
      null,
      'Service',
      'Menu',
      'Guests',
      'Stock & reports',
      'Team',
      'Restaurant',
      'Settings',
      'Account',
    ]);
    expect(labels(groups)).toEqual([
      'Dashboard',
      'Counter',
      'Take order',
      'Platform order',
      'Bills',
      'Orders',
      'Kitchen',
      'Floor',
      'Open tables',
      'My tables',
      'Menu',
      'Menu availability',
      'Guest menu design',
      'Customers',
      'Loyalty & coupons',
      'Reviews & feedback',
      'Inventory',
      'Reports',
      'Staff',
      'Waiter assignments',
      'Outlets',
      'Tables & QR',
      'QR code studio',
      'Kitchen stations',
      'Profile & branding',
      'Outlet settings',
      'Billing settings',
      'Online payments',
      'Integrations',
      'Subscription',
      'Activity log',
    ]);
    expect(groups[0]?.links[0]?.to).toBe(CONSOLE_HOME);
  });

  it('shows each link only to roles that may use its page', () => {
    const waiter = labels(consoleNav({ ...member('waiter'), isSuperAdmin: false }));
    expect(waiter).toContain('My tables');
    expect(waiter).toContain('Counter');
    expect(waiter).toContain('Take order');
    expect(waiter).toContain('Bills');
    expect(waiter).not.toContain('Staff');
    expect(waiter).not.toContain('Menu availability');
    expect(waiter).not.toContain('Subscription');
    expect(waiter).not.toContain('Kitchen stations');
    expect(waiter).not.toContain('Inventory');
    expect(waiter).not.toContain('Online payments');

    const manager = labels(consoleNav({ ...member('restaurant_manager'), isSuperAdmin: false }));
    expect(manager).toContain('Billing settings');
    expect(manager).not.toContain('Online payments');

    const cook = labels(consoleNav({ ...member('kitchen_staff'), isSuperAdmin: false }));
    expect(cook).toContain('Kitchen');
    expect(cook).not.toContain('Counter');
    expect(cook).not.toContain('Take order');
    expect(cook).not.toContain('Bills');
    expect(cook).not.toContain('My tables');
  });

  it('keeps the activity log for staff who cover every outlet', () => {
    const one = consoleNav({ ...member('owner', { allBranches: false }), isSuperAdmin: false });
    expect(labels(one)).not.toContain('Activity log');
  });

  it('gives a restaurant awaiting approval only its dashboard and plan', () => {
    const pending = consoleNav({
      ...member('owner', { tenantStatus: 'pending' }),
      isSuperAdmin: false,
    });
    expect(labels(pending)).toEqual(['Dashboard', 'Subscription']);
    expect(pending.every((g) => g.links.length > 0)).toBe(true);
  });

  it('adds the platform pages for a super admin, with or without a restaurant', () => {
    const admin = consoleNav({ active: null, can: () => false, isSuperAdmin: true });
    expect(admin).toEqual([
      {
        title: 'Platform',
        links: expect.arrayContaining([
          expect.objectContaining({ to: '/admin/tenants', label: 'Restaurants' }),
        ]),
      },
    ]);
    expect(labels(admin)).toEqual([
      'Growth',
      'Restaurants',
      'Plans and pricing',
      'Integrations',
      'Legal pages',
      'Social links',
      'Platform activity',
    ]);
    expect(consoleNav({ active: null, can: () => false, isSuperAdmin: false })).toEqual([]);
  });

  it('gives every link a hint and a unique address', () => {
    const links = consoleNav({ ...member('owner'), isSuperAdmin: true }).flatMap((g) => g.links);
    expect(new Set(links.map((l) => l.to)).size).toBe(links.length);
    for (const l of links) expect(l.hint.length).toBeGreaterThan(0);
  });
});

describe('the menu an owner reads', () => {
  const groups = consoleNav({ ...member('owner'), isSuperAdmin: false });
  it('keeps every group short enough to scan', () => {
    for (const g of groups) expect(g.links.length, String(g.title)).toBeLessThanOrEqual(9);
  });
  it('gives every page its own icon', () => {
    const icons = groups.flatMap((g) => g.links.map((l) => l.icon));
    expect(new Set(icons).size).toBe(icons.length);
  });
});

describe('opening a page by its address', () => {
  it('follows the menu, and leaves pages outside it to themselves', () => {
    const waiter = { ...member('waiter'), isSuperAdmin: false };
    expect(pageAccess('/staff', waiter)).toEqual({ label: 'Staff', allowed: false });
    expect(pageAccess('/my-tables', waiter)).toEqual({ label: 'My tables', allowed: true });
    expect(pageAccess('/bills/b1/print', waiter)).toBeNull();
    expect(pageAccess('/account', waiter)).toBeNull();
  });
  it('keeps a restaurant that is not active to its dashboard and plan', () => {
    const pending = { ...member('owner', { tenantStatus: 'pending' }), isSuperAdmin: false };
    expect(pageAccess('/orders', pending)?.allowed).toBe(false);
    expect(pageAccess('/subscription', pending)?.allowed).toBe(true);
  });
});

describe('avatar initials', () => {
  it('takes the first and last initials', () => {
    expect(initials('Asha Rao')).toBe('AR');
    expect(initials('  ravi  kumar singh ')).toBe('RS');
    expect(initials('Meera')).toBe('M');
    expect(initials('   ')).toBe('?');
  });
});
