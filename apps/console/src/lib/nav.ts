import type { MembershipSummary, Permission } from '@dinegrid/shared';
import type { IconName } from '../components/Icon';
import { CONSOLE_HOME } from './navigation';

/**
 * The console's navigation, grouped the way a restaurant works: running the service, the
 * menu, setting up the restaurant, and the account. Each link is shown only to people whose
 * role may use the page (the pages and the API check again).
 */

export type NavLinkItem = { to: string; label: string; icon: IconName; hint: string };
export type NavGroup = { title: string | null; links: NavLinkItem[] };

type Who = {
  active: MembershipSummary | null;
  can: (permission: Permission) => boolean;
  isSuperAdmin: boolean;
};

type Entry = NavLinkItem & { show: boolean };

export function consoleNav({ active, can, isSuperAdmin }: Who): NavGroup[] {
  const groups: { title: string | null; entries: Entry[] }[] = [];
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
            icon: 'clipboard',
            hint: 'Order for a table',
            show: open && can('order.create'),
          },
          {
            to: '/orders/platform/new',
            label: 'Platform order',
            icon: 'clipboard',
            hint: 'Type in a Zomato or Swiggy order',
            show: open && can('order.external.capture'),
          },
          {
            to: '/bills',
            label: 'Bills',
            icon: 'card',
            hint: 'Prepare and issue bills',
            show: open && can('bill.manage'),
          },
          {
            to: '/orders',
            label: 'Orders',
            icon: 'receipt',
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
            icon: 'clipboard',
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
            to: '/stations',
            label: 'Kitchen stations',
            icon: 'layers',
            hint: 'Which station cooks what',
            show: open && can('branch.settings.manage'),
          },
          {
            to: '/inventory',
            label: 'Inventory',
            icon: 'clipboard',
            hint: 'Ingredients and stock',
            show: open && can('inventory.view'),
          },
          {
            to: '/assignments',
            label: 'Waiter assignments',
            icon: 'users',
            hint: 'Who serves which table',
            show: open && can('table.assign'),
          },
          {
            to: '/staff',
            label: 'Staff',
            icon: 'user',
            hint: 'Invite and manage staff',
            show: open && can('staff.view'),
          },
          {
            to: '/billing-settings',
            label: 'Billing settings',
            icon: 'settings',
            hint: 'GST, service charge and UPI',
            show: open,
          },
          {
            to: '/outlet-settings',
            label: 'Outlet settings',
            icon: 'toggle',
            hint: 'What is on in each outlet',
            show: open && can('branch.settings.manage'),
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
            icon: 'swap',
            hint: 'Zomato and Swiggy connections',
            show: open && can('integration.manage'),
          },
          {
            to: '/branding',
            label: 'Profile & branding',
            icon: 'palette',
            hint: 'Logo, colours, contact details',
            show: open,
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
            icon: 'receipt',
            hint: 'Points, tiers and offers',
            show: open && can('promotion.manage'),
          },
          {
            to: '/reviews',
            label: 'Reviews & feedback',
            icon: 'book',
            hint: 'Review links and guest feedback',
            show: open && (can('tenant.profile.manage') || can('feedback.view')),
          },
          {
            to: '/guest-menu',
            label: 'Guest menu design',
            icon: 'grid',
            hint: 'Templates, colours, preview',
            show: open && can('tenant.profile.manage'),
          },
          {
            to: '/qr-studio',
            label: 'QR code studio',
            icon: 'qr',
            hint: 'Styled codes and table stands',
            show: open && can('tenant.profile.manage'),
          },
        ],
      },
      {
        title: 'Account',
        entries: [
          {
            to: '/subscription',
            label: 'Subscription',
            icon: 'card',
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
          icon: 'home',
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
        { to: '/admin/plans', label: 'Plans', icon: 'card', hint: 'Prices and limits', show: true },
        {
          to: '/admin/integrations',
          label: 'Integrations',
          icon: 'swap',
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
          to: '/admin/audit',
          label: 'Platform activity',
          icon: 'shield',
          hint: 'Platform-wide log',
          show: true,
        },
      ],
    });
  }
  return groups
    .map(({ title, entries }) => ({
      title,
      links: entries.filter((e) => e.show).map(({ show: _show, ...link }) => link),
    }))
    .filter((g) => g.links.length > 0);
}

/** Two letters for a person's avatar: first and last initials. */
export function initials(name: string): string {
  const parts = name.trim().split(/\s+/).filter(Boolean);
  const first = parts[0]?.[0] ?? '';
  const last = parts.length > 1 ? (parts[parts.length - 1]?.[0] ?? '') : '';
  return (first + last).toUpperCase() || '?';
}
