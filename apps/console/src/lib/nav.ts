import type { MembershipSummary, Permission } from '@dinegrid/shared';
import type { IconName } from '../components/Icon';
import { CONSOLE_HOME } from './navigation';

/**
 * The console's navigation, grouped the way a restaurant works: running the service, the
 * menu, its guests, stock and team, then setting up the restaurant. Each link is shown only to people whose
 * role may use the page (the pages and the API check again). No group holds more than nine
 * links, and no two links of one menu share an icon.
 */

export type NavLinkItem = { to: string; label: string; icon: IconName; hint: string };
export type NavGroup = { title: string | null; links: NavLinkItem[] };

type Who = {
  active: MembershipSummary | null;
  can: (permission: Permission) => boolean;
  isSuperAdmin: boolean;
};

type Entry = NavLinkItem & { show: boolean };

type EntryGroup = { title: string | null; entries: Entry[] };

export function consoleNav(who: Who): NavGroup[] {
  return consoleEntries(who)
    .map(({ title, entries }) => ({
      title,
      links: entries.filter((e) => e.show).map(({ show: _show, ...link }) => link),
    }))
    .filter((g) => g.links.length > 0);
}

/**
 * Whether this person's menu holds the page at `path`; null for pages that are not in any
 * menu. It decides what is shown only: the API checks every call.
 */
export function pageAccess(path: string, who: Who): { label: string; allowed: boolean } | null {
  const entry = consoleEntries(who)
    .flatMap((g) => g.entries)
    .find((e) => e.to === path);
  return entry ? { label: entry.label, allowed: entry.show } : null;
}

function consoleEntries({ active, can, isSuperAdmin }: Who): EntryGroup[] {
  const groups: EntryGroup[] = [];
  if (active) {
    // A restaurant waiting for approval (or suspended) only reaches its dashboard and plan.
    const open = active.tenantStatus === 'active';
    const view = open && can('branch.view');
    groups.push(
      {
        title: null,
        entries: [
          {
            to: CONSOLE_HOME,
            label: 'Dashboard',
            icon: 'home',
            hint: 'Your restaurant at a glance',
            show: true,
          },
        ],
      },
      {
        title: 'Service',
        entries: [
          {
            to: '/counter',
            label: 'Counter',
            icon: 'bell',
            hint: 'Confirm new orders',
            show: open && can('order.confirm'),
          },
          {
            to: '/take-order',
            label: 'Take order',
            icon: 'pencil',
            hint: 'Order for a table',
            show: open && can('order.create'),
          },
          {
            to: '/orders/platform/new',
            label: 'Platform order',
            icon: 'bag',
            hint: 'Type in a Zomato or Swiggy order',
            show: open && can('order.external.capture'),
          },
          {
            to: '/bills',
            label: 'Bills',
            icon: 'receipt',
            hint: 'Prepare and issue bills',
            show: open && can('bill.manage'),
          },
          {
            to: '/orders',
            label: 'Orders',
            icon: 'clipboard',
            hint: 'Every order and its progress',
            show: view,
          },
          {
            to: '/kitchen',
            label: 'Kitchen',
            icon: 'flame',
            hint: 'Tickets by station',
            show: open && (can('kitchen.update') || can('order.serve')),
          },
          {
            to: '/floor',
            label: 'Floor',
            icon: 'grid',
            hint: 'Every table’s status, live',
            show: view,
          },
          {
            to: '/open-tables',
            label: 'Open tables',
            icon: 'table',
            hint: 'Guests seated now',
            show: view,
          },
          {
            to: '/my-tables',
            label: 'My tables',
            icon: 'hand',
            hint: 'Your calls and tables',
            show: open && can('table.handover.own'),
          },
        ],
      },
      {
        title: 'Menu',
        entries: [
          { to: '/menu', label: 'Menu', icon: 'book', hint: 'Dishes, prices, add-ons', show: open },
          {
            to: '/menu-availability',
            label: 'Menu availability',
            icon: 'toggle',
            hint: 'Sold out per outlet',
            show: open && can('menu.manage'),
          },
          {
            to: '/guest-menu',
            label: 'Guest menu design',
            icon: 'layout',
            hint: 'Templates, colours, preview',
            show: open && can('tenant.profile.manage'),
          },
        ],
      },
      {
        title: 'Guests',
        entries: [
          {
            to: '/customers',
            label: 'Customers',
            icon: 'users',
            hint: 'Visits, spending and points',
            show: open && can('customer.view'),
          },
          {
            to: '/loyalty',
            label: 'Loyalty & coupons',
            icon: 'tag',
            hint: 'Points, tiers and offers',
            show: open && can('promotion.manage'),
          },
          {
            to: '/reviews',
            label: 'Reviews & feedback',
            icon: 'star',
            hint: 'Review links and guest feedback',
            show: open && (can('tenant.profile.manage') || can('feedback.view')),
          },
        ],
      },
      {
        title: 'Stock & reports',
        entries: [
          {
            to: '/inventory',
            label: 'Inventory',
            icon: 'box',
            hint: 'Ingredients and stock',
            show: open && can('inventory.view'),
          },
          {
            to: '/reports',
            label: 'Reports',
            icon: 'chart',
            hint: 'Sales, profit, kitchen and staff',
            show:
              open &&
              (can('report.financial.view') ||
                can('report.operations.view') ||
                can('report.staff.view')),
          },
        ],
      },
      {
        title: 'Team',
        entries: [
          {
            to: '/staff',
            label: 'Staff',
            icon: 'user',
            hint: 'Invite and manage staff',
            show: open && can('staff.view'),
          },
          {
            to: '/assignments',
            label: 'Waiter assignments',
            icon: 'usercheck',
            hint: 'Who serves which table',
            show: open && can('table.assign'),
          },
        ],
      },
      {
        title: 'Restaurant',
        entries: [
          {
            to: '/branches',
            label: 'Outlets',
            icon: 'store',
            hint: 'Branches and addresses',
            show: view,
          },
          {
            to: '/tables',
            label: 'Tables & QR',
            icon: 'qr',
            hint: 'Floors, tables, QR codes',
            show: view,
          },
          {
            to: '/qr-studio',
            label: 'QR code studio',
            icon: 'palette',
            hint: 'Styled codes and table stands',
            show: open && can('tenant.profile.manage'),
          },
          {
            to: '/stations',
            label: 'Kitchen stations',
            icon: 'layers',
            hint: 'Which station cooks what',
            show: open && can('branch.settings.manage'),
          },
          {
            to: '/branding',
            label: 'Profile & branding',
            icon: 'building',
            hint: 'Logo, colours, contact details',
            show: open,
          },
        ],
      },
      {
        title: 'Settings',
        entries: [
          {
            to: '/outlet-settings',
            label: 'Outlet settings',
            icon: 'sliders',
            hint: 'What is on in each outlet',
            show: open && can('branch.settings.manage'),
          },
          {
            to: '/billing-settings',
            label: 'Billing settings',
            icon: 'settings',
            hint: 'GST, service charge and UPI',
            show: open,
          },
          {
            to: '/online-payments',
            label: 'Online payments',
            icon: 'card',
            hint: 'Your Razorpay account',
            show: open && can('payment.gateway.manage'),
          },
          {
            to: '/integrations',
            label: 'Integrations',
            icon: 'plug',
            hint: 'Zomato and Swiggy connections',
            show: open && can('integration.manage'),
          },
        ],
      },
      {
        title: 'Account',
        entries: [
          {
            to: '/subscription',
            label: 'Subscription',
            icon: 'shield',
            hint: 'Plan and usage',
            show: can('subscription.view'),
          },
          {
            to: '/audit',
            label: 'Activity log',
            icon: 'history',
            hint: 'Who changed what',
            show: open && can('audit.view') && active.allBranches,
          },
        ],
      },
    );
  }
  if (isSuperAdmin) {
    groups.push({
      title: 'Platform',
      entries: [
        {
          to: '/admin/growth',
          label: 'Growth',
          icon: 'chart',
          hint: 'Restaurants, orders, sales',
          show: true,
        },
        {
          to: '/admin/tenants',
          label: 'Restaurants',
          icon: 'building',
          hint: 'Approve and manage',
          show: true,
        },
        {
          to: '/admin/plans',
          label: 'Plans and pricing',
          icon: 'card',
          hint: 'Prices, discounts and limits',
          show: true,
        },
        {
          to: '/admin/integrations',
          label: 'Integrations',
          icon: 'plug',
          hint: 'Order aggregators',
          show: true,
        },
        {
          to: '/admin/legal',
          label: 'Legal pages',
          icon: 'book',
          hint: 'Terms, privacy and policies',
          show: true,
        },
        {
          to: '/admin/social',
          label: 'Social links',
          icon: 'globe',
          hint: 'Instagram, Facebook, LinkedIn',
          show: true,
        },
        {
          to: '/admin/audit',
          label: 'Platform activity',
          icon: 'shield',
          hint: 'Platform-wide log',
          show: true,
        },
      ],
    });
  }
  return groups;
}

/** Two letters for a person's avatar: first and last initials. */
export function initials(name: string): string {
  const parts = name.trim().split(/\s+/).filter(Boolean);
  const first = parts[0]?.[0] ?? '';
  const last = parts.length > 1 ? (parts[parts.length - 1]?.[0] ?? '') : '';
  return (first + last).toUpperCase() || '?';
}
