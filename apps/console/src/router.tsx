import { AdminLegalPage } from './pages/admin/AdminLegal';
import { LegalIndexPage, LegalPage } from './pages/Legal';
import { createBrowserRouter, Link, Navigate } from 'react-router';
import { Layout } from './components/Layout';
import { RequireAuth, RequireSuperAdmin, RequireTenant } from './components/guards';
import { CONSOLE_HOME } from './lib/navigation';
import { AccountPage } from './pages/Account';
import { AcceptInvitePage } from './pages/AcceptInvite';
import { ResetPasswordPage } from './pages/ResetPassword';
import { ForgotPasswordPage } from './pages/ForgotPassword';
import { VerifyEmailPage } from './pages/VerifyEmail';
import { AddonGroupsPage } from './pages/AddonGroups';
import { AssignmentsPage } from './pages/Assignments';
import { AuditPage } from './pages/Audit';
import { BranchesPage } from './pages/Branches';
import { GuestMenuGalleryPage } from './pages/GuestMenuGallery';
import { GuestMenuStudioPage } from './pages/GuestMenuStudio';
import { QrStudioPage } from './pages/QrStudio';
import { BrandingPage } from './pages/Branding';
import { ReviewsPage } from './pages/Reviews';
import { ChooseRestaurantPage } from './pages/ChooseRestaurant';
import { DashboardPage } from './pages/Dashboard';
import { HomePage } from './pages/Home';
import { LoginPage } from './pages/Login';
import { MenuPage } from './pages/Menu';
import { MenuAvailabilityPage } from './pages/MenuAvailability';
import { MenuItemPage } from './pages/MenuItem';
import { MyTablesPage } from './pages/MyTables';
import { CustomerPage, CustomersPage } from './pages/Customers';
import { ReportsPage } from './pages/Reports';
import { LoyaltyPage } from './pages/Loyalty';
import { CounterPage } from './pages/Counter';
import { KitchenPage } from './pages/Kitchen';
import { StationsPage } from './pages/Stations';
import { InventoryPage } from './pages/Inventory';
import { OrdersPage } from './pages/Orders';
import { PlatformOrderPage } from './pages/PlatformOrder';
import { FloorPage } from './pages/Floor';
import { OpenTablesPage } from './pages/OpenTables';
import { PrintBillPage } from './pages/PrintBill';
import { PrintQrPage } from './pages/PrintQr';
import { RegisterPage } from './pages/Register';
import { StaffPage } from './pages/Staff';
import { SubscriptionPage } from './pages/Subscription';
import { TablesPage } from './pages/Tables';
import { BillingSettingsPage } from './pages/BillingSettings';
import { OutletSettingsPage } from './pages/OutletSettings';
import { IntegrationsPage } from './pages/Integrations';
import { OnlinePaymentsPage } from './pages/OnlinePayments';
import { AdminIntegrationsPage } from './pages/admin/AdminIntegrations';
import { BillsPage } from './pages/Bills';
import { TakeOrderPage } from './pages/TakeOrder';
import { AdminAuditPage } from './pages/admin/AdminAudit';
import { AdminPlansPage } from './pages/admin/AdminPlans';
import { AdminTenantPage } from './pages/admin/AdminTenant';
import { AdminGrowthPage } from './pages/admin/AdminGrowth';
import { AdminTenantsPage } from './pages/admin/AdminTenants';

function NotFound() {
  return (
    <div className="center-page">
      <h1>Page not found</h1>
      <p>
        <Link to={CONSOLE_HOME}>Go to the dashboard</Link> · <Link to="/">DineGrid home</Link>
      </p>
    </div>
  );
}

export const router = createBrowserRouter([
  { path: '/', element: <HomePage /> },
  { path: '/login', element: <LoginPage /> },
  { path: '/register', element: <RegisterPage /> },
  { path: '/accept-invite', element: <AcceptInvitePage /> },
  { path: '/reset-password', element: <ResetPasswordPage /> },
  { path: '/forgot-password', element: <ForgotPasswordPage /> },
  { path: '/verify-email', element: <VerifyEmailPage /> },
  { path: '/legal', element: <LegalIndexPage /> },
  { path: '/legal/:slug', element: <LegalPage /> },
  {
    element: <RequireAuth />,
    children: [
      { path: '/choose-restaurant', element: <ChooseRestaurantPage /> },
      {
        element: <Layout />,
        children: [
          { path: '/account', element: <AccountPage /> },
          {
            element: <RequireTenant />,
            children: [
              { path: CONSOLE_HOME, element: <DashboardPage /> },
              { path: '/branches', element: <BranchesPage /> },
              { path: '/tables', element: <TablesPage /> },
              { path: '/tables/print', element: <PrintQrPage /> },
              { path: '/assignments', element: <AssignmentsPage /> },
              { path: '/my-tables', element: <MyTablesPage /> },
              { path: '/counter', element: <CounterPage /> },
              { path: '/take-order', element: <TakeOrderPage /> },
              { path: '/bills', element: <BillsPage /> },
              { path: '/bills/:id/print', element: <PrintBillPage /> },
              { path: '/orders', element: <OrdersPage /> },
              { path: '/orders/platform/new', element: <PlatformOrderPage /> },
              { path: '/kitchen', element: <KitchenPage /> },
              { path: '/stations', element: <StationsPage /> },
              { path: '/inventory', element: <InventoryPage /> },
              { path: '/floor', element: <FloorPage /> },
              { path: '/open-tables', element: <OpenTablesPage /> },
              { path: '/menu', element: <MenuPage /> },
              { path: '/menu/items/new', element: <MenuItemPage /> },
              { path: '/menu/items/:itemId', element: <MenuItemPage /> },
              { path: '/menu/addon-groups', element: <AddonGroupsPage /> },
              { path: '/menu-availability', element: <MenuAvailabilityPage /> },
              { path: '/staff', element: <StaffPage /> },
              { path: '/branding', element: <BrandingPage /> },
              { path: '/reviews', element: <ReviewsPage /> },
              { path: '/customers', element: <CustomersPage /> },
              { path: '/customers/:id', element: <CustomerPage /> },
              { path: '/loyalty', element: <LoyaltyPage /> },
              { path: '/reports', element: <ReportsPage /> },
              { path: '/guest-menu', element: <GuestMenuGalleryPage /> },
              { path: '/guest-menu/studio', element: <GuestMenuStudioPage /> },
              { path: '/qr-studio', element: <QrStudioPage /> },
              { path: '/billing-settings', element: <BillingSettingsPage /> },
              { path: '/outlet-settings', element: <OutletSettingsPage /> },
              { path: '/online-payments', element: <OnlinePaymentsPage /> },
              { path: '/integrations', element: <IntegrationsPage /> },
              { path: '/subscription', element: <SubscriptionPage /> },
              { path: '/audit', element: <AuditPage /> },
            ],
          },
          {
            path: '/admin',
            element: <RequireSuperAdmin />,
            children: [
              // /admin on its own (typed or bookmarked) opens the first platform page.
              { index: true, element: <Navigate to="growth" replace /> },
              { path: 'growth', element: <AdminGrowthPage /> },
              { path: 'tenants', element: <AdminTenantsPage /> },
              { path: 'tenants/:tenantId', element: <AdminTenantPage /> },
              { path: 'plans', element: <AdminPlansPage /> },
              { path: 'integrations', element: <AdminIntegrationsPage /> },
              { path: 'legal', element: <AdminLegalPage /> },
              { path: 'audit', element: <AdminAuditPage /> },
            ],
          },
        ],
      },
    ],
  },
  { path: '*', element: <NotFound /> },
]);
