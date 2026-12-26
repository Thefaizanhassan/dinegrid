import type { ComponentType } from 'react';
import { createBrowserRouter, Link, Navigate, type RouteObject } from 'react-router';
import { Layout } from './components/Layout';
import { AccountLayout, SiteLayout } from './components/site/Site';
import { RequireAuth, RequireSuperAdmin, RequireTenant } from './components/guards';
import { CONSOLE_HOME } from './lib/navigation';
import { useTitle } from './lib/title';
import { Loading } from './components/ui';

/** A page fetched the first time it is opened, so a phone at the pass loads only its own. */
const page = (load: () => Promise<ComponentType>) => async () => ({ Component: await load() });

function NotFound() {
  useTitle('Page not found');
  return (
    <div className="mk-missing">
      <h1 className="mk-h1">Page not found</h1>
      <p className="mk-lede">
        The address may be mistyped, or the page has moved. <Link to="/">DineGrid home</Link>,{' '}
        <Link to="/features">features</Link> or, for restaurants,{' '}
        <Link to={CONSOLE_HOME}>the dashboard</Link>.
      </p>
    </div>
  );
}

/**
 * A page that broke, or whose files could not be fetched: the connection dropped, or a new
 * version replaced them while this tab was open. Loading the page again fixes both.
 */
function PageError() {
  useTitle('Something went wrong');
  return (
    <div className="center-page" role="alert">
      <h1>This page did not open</h1>
      <p>Check the connection, then load it again. If it keeps happening, tell DineGrid support.</p>
      <div className="actions">
        <button type="button" className="primary" onClick={() => window.location.reload()}>
          Load again
        </button>
        <a className="button" href={CONSOLE_HOME}>
          Go to the dashboard
        </a>
      </div>
    </div>
  );
}

const routes: RouteObject[] = [
  {
    // The public website: one header and footer around every page a visitor reads (D-255).
    element: <SiteLayout />,
    children: [
      { path: '/', lazy: page(() => import('./pages/Home').then((m) => m.HomePage)) },
      {
        path: '/features',
        lazy: page(() => import('./pages/Features').then((m) => m.FeaturesPage)),
      },
      {
        path: '/features/:slug',
        lazy: page(() => import('./pages/Features').then((m) => m.FeaturePage)),
      },
      { path: '/legal', lazy: page(() => import('./pages/Legal').then((m) => m.LegalIndexPage)) },
      { path: '/legal/:slug', lazy: page(() => import('./pages/Legal').then((m) => m.LegalPage)) },
      { path: '*', element: <NotFound /> },
    ],
  },
  {
    element: <AccountLayout form />,
    children: [
      { path: '/login', lazy: page(() => import('./pages/Login').then((m) => m.LoginPage)) },
      {
        path: '/forgot-password',
        lazy: page(() => import('./pages/ForgotPassword').then((m) => m.ForgotPasswordPage)),
      },
    ],
  },
  {
    // The registration page is the form itself; the others are opened from a personal link.
    element: <AccountLayout />,
    children: [
      {
        path: '/register',
        lazy: page(() => import('./pages/Register').then((m) => m.RegisterPage)),
      },
      {
        path: '/accept-invite',
        lazy: page(() => import('./pages/AcceptInvite').then((m) => m.AcceptInvitePage)),
      },
      {
        path: '/reset-password',
        lazy: page(() => import('./pages/ResetPassword').then((m) => m.ResetPasswordPage)),
      },
      {
        path: '/verify-email',
        lazy: page(() => import('./pages/VerifyEmail').then((m) => m.VerifyEmailPage)),
      },
    ],
  },
  {
    element: <RequireAuth />,
    children: [
      {
        path: '/choose-restaurant',
        lazy: page(() => import('./pages/ChooseRestaurant').then((m) => m.ChooseRestaurantPage)),
      },
      {
        element: <Layout />,
        children: [
          {
            path: '/account',
            lazy: page(() => import('./pages/Account').then((m) => m.AccountPage)),
          },
          {
            // The menu around a page that broke keeps working.
            errorElement: <PageError />,
            element: <RequireTenant />,
            children: [
              {
                path: CONSOLE_HOME,
                lazy: page(() => import('./pages/Dashboard').then((m) => m.DashboardPage)),
              },
              {
                path: '/branches',
                lazy: page(() => import('./pages/Branches').then((m) => m.BranchesPage)),
              },
              {
                path: '/tables',
                lazy: page(() => import('./pages/Tables').then((m) => m.TablesPage)),
              },
              {
                path: '/tables/print',
                lazy: page(() => import('./pages/PrintQr').then((m) => m.PrintQrPage)),
              },
              {
                path: '/assignments',
                lazy: page(() => import('./pages/Assignments').then((m) => m.AssignmentsPage)),
              },
              {
                path: '/my-tables',
                lazy: page(() => import('./pages/MyTables').then((m) => m.MyTablesPage)),
              },
              {
                path: '/counter',
                lazy: page(() => import('./pages/Counter').then((m) => m.CounterPage)),
              },
              {
                path: '/take-order',
                lazy: page(() => import('./pages/TakeOrder').then((m) => m.TakeOrderPage)),
              },
              {
                path: '/bills',
                lazy: page(() => import('./pages/Bills').then((m) => m.BillsPage)),
              },
              {
                path: '/bills/:id/print',
                lazy: page(() => import('./pages/PrintBill').then((m) => m.PrintBillPage)),
              },
              {
                path: '/orders',
                lazy: page(() => import('./pages/Orders').then((m) => m.OrdersPage)),
              },
              {
                path: '/orders/platform/new',
                lazy: page(() => import('./pages/PlatformOrder').then((m) => m.PlatformOrderPage)),
              },
              {
                path: '/kitchen',
                lazy: page(() => import('./pages/Kitchen').then((m) => m.KitchenPage)),
              },
              {
                path: '/stations',
                lazy: page(() => import('./pages/Stations').then((m) => m.StationsPage)),
              },
              {
                path: '/inventory',
                lazy: page(() => import('./pages/Inventory').then((m) => m.InventoryPage)),
              },
              {
                path: '/floor',
                lazy: page(() => import('./pages/Floor').then((m) => m.FloorPage)),
              },
              {
                path: '/open-tables',
                lazy: page(() => import('./pages/OpenTables').then((m) => m.OpenTablesPage)),
              },
              { path: '/menu', lazy: page(() => import('./pages/Menu').then((m) => m.MenuPage)) },
              {
                path: '/menu/items/new',
                lazy: page(() => import('./pages/MenuItem').then((m) => m.MenuItemPage)),
              },
              {
                path: '/menu/items/:itemId',
                lazy: page(() => import('./pages/MenuItem').then((m) => m.MenuItemPage)),
              },
              {
                path: '/menu/addon-groups',
                lazy: page(() => import('./pages/AddonGroups').then((m) => m.AddonGroupsPage)),
              },
              {
                path: '/menu-availability',
                lazy: page(() =>
                  import('./pages/MenuAvailability').then((m) => m.MenuAvailabilityPage),
                ),
              },
              {
                path: '/staff',
                lazy: page(() => import('./pages/Staff').then((m) => m.StaffPage)),
              },
              {
                path: '/branding',
                lazy: page(() => import('./pages/Branding').then((m) => m.BrandingPage)),
              },
              {
                path: '/reviews',
                lazy: page(() => import('./pages/Reviews').then((m) => m.ReviewsPage)),
              },
              {
                path: '/customers',
                lazy: page(() => import('./pages/Customers').then((m) => m.CustomersPage)),
              },
              {
                path: '/customers/:id',
                lazy: page(() => import('./pages/Customers').then((m) => m.CustomerPage)),
              },
              {
                path: '/loyalty',
                lazy: page(() => import('./pages/Loyalty').then((m) => m.LoyaltyPage)),
              },
              {
                path: '/reports',
                lazy: page(() => import('./pages/Reports').then((m) => m.ReportsPage)),
              },
              {
                path: '/guest-menu',
                lazy: page(() =>
                  import('./pages/GuestMenuGallery').then((m) => m.GuestMenuGalleryPage),
                ),
              },
              {
                path: '/guest-menu/studio',
                lazy: page(() =>
                  import('./pages/GuestMenuStudio').then((m) => m.GuestMenuStudioPage),
                ),
              },
              {
                path: '/qr-studio',
                lazy: page(() => import('./pages/QrStudio').then((m) => m.QrStudioPage)),
              },
              {
                path: '/billing-settings',
                lazy: page(() =>
                  import('./pages/BillingSettings').then((m) => m.BillingSettingsPage),
                ),
              },
              {
                path: '/outlet-settings',
                lazy: page(() =>
                  import('./pages/OutletSettings').then((m) => m.OutletSettingsPage),
                ),
              },
              {
                path: '/online-payments',
                lazy: page(() =>
                  import('./pages/OnlinePayments').then((m) => m.OnlinePaymentsPage),
                ),
              },
              {
                path: '/integrations',
                lazy: page(() => import('./pages/Integrations').then((m) => m.IntegrationsPage)),
              },
              {
                path: '/subscription',
                lazy: page(() => import('./pages/Subscription').then((m) => m.SubscriptionPage)),
              },
              {
                path: '/audit',
                lazy: page(() => import('./pages/Audit').then((m) => m.AuditPage)),
              },
            ],
          },
          {
            path: '/admin',
            errorElement: <PageError />,
            element: <RequireSuperAdmin />,
            children: [
              // /admin on its own (typed or bookmarked) opens the first platform page.
              { index: true, element: <Navigate to="growth" replace /> },
              {
                path: 'growth',
                lazy: page(() =>
                  import('./pages/admin/AdminGrowth').then((m) => m.AdminGrowthPage),
                ),
              },
              {
                path: 'tenants',
                lazy: page(() =>
                  import('./pages/admin/AdminTenants').then((m) => m.AdminTenantsPage),
                ),
              },
              {
                path: 'tenants/:tenantId',
                lazy: page(() =>
                  import('./pages/admin/AdminTenant').then((m) => m.AdminTenantPage),
                ),
              },
              {
                path: 'plans',
                lazy: page(() => import('./pages/admin/AdminPlans').then((m) => m.AdminPlansPage)),
              },
              {
                path: 'integrations',
                lazy: page(() =>
                  import('./pages/admin/AdminIntegrations').then((m) => m.AdminIntegrationsPage),
                ),
              },
              {
                path: 'legal',
                lazy: page(() => import('./pages/admin/AdminLegal').then((m) => m.AdminLegalPage)),
              },
              {
                path: 'social',
                lazy: page(() =>
                  import('./pages/admin/AdminSocial').then((m) => m.AdminSocialPage),
                ),
              },
              {
                path: 'audit',
                lazy: page(() => import('./pages/admin/AdminAudit').then((m) => m.AdminAuditPage)),
              },
            ],
          },
        ],
      },
    ],
  },
];

export const router = createBrowserRouter([
  {
    errorElement: <PageError />,
    hydrateFallbackElement: <Loading />,
    children: routes,
  },
]);
