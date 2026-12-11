import { createBrowserRouter, Link } from 'react-router';
import { Layout } from './components/Layout';
import { RequireAuth, RequireSuperAdmin, RequireTenant } from './components/guards';
import { CONSOLE_HOME } from './lib/navigation';
import { AccountPage } from './pages/Account';
import { AcceptInvitePage } from './pages/AcceptInvite';
import { AddonGroupsPage } from './pages/AddonGroups';
import { AssignmentsPage } from './pages/Assignments';
import { AuditPage } from './pages/Audit';
import { BranchesPage } from './pages/Branches';
import { BrandingPage } from './pages/Branding';
import { ChooseRestaurantPage } from './pages/ChooseRestaurant';
import { DashboardPage } from './pages/Dashboard';
import { HomePage } from './pages/Home';
import { LoginPage } from './pages/Login';
import { MenuPage } from './pages/Menu';
import { MenuAvailabilityPage } from './pages/MenuAvailability';
import { MenuItemPage } from './pages/MenuItem';
import { MyTablesPage } from './pages/MyTables';
import { CounterPage } from './pages/Counter';
import { KitchenPage } from './pages/Kitchen';
import { StationsPage } from './pages/Stations';
import { OrdersPage } from './pages/Orders';
import { FloorPage } from './pages/Floor';
import { OpenTablesPage } from './pages/OpenTables';
import { PrintQrPage } from './pages/PrintQr';
import { RegisterPage } from './pages/Register';
import { StaffPage } from './pages/Staff';
import { SubscriptionPage } from './pages/Subscription';
import { TablesPage } from './pages/Tables';
import { BillingSettingsPage } from './pages/BillingSettings';
import { OnlinePaymentsPage } from './pages/OnlinePayments';
import { BillsPage } from './pages/Bills';
import { TakeOrderPage } from './pages/TakeOrder';
import { AdminAuditPage } from './pages/admin/AdminAudit';
import { AdminPlansPage } from './pages/admin/AdminPlans';
import { AdminTenantPage } from './pages/admin/AdminTenant';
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
              { path: '/orders', element: <OrdersPage /> },
              { path: '/kitchen', element: <KitchenPage /> },
              { path: '/stations', element: <StationsPage /> },
              { path: '/floor', element: <FloorPage /> },
              { path: '/open-tables', element: <OpenTablesPage /> },
              { path: '/menu', element: <MenuPage /> },
              { path: '/menu/items/new', element: <MenuItemPage /> },
              { path: '/menu/items/:itemId', element: <MenuItemPage /> },
              { path: '/menu/addon-groups', element: <AddonGroupsPage /> },
              { path: '/menu-availability', element: <MenuAvailabilityPage /> },
              { path: '/staff', element: <StaffPage /> },
              { path: '/branding', element: <BrandingPage /> },
              { path: '/billing-settings', element: <BillingSettingsPage /> },
              { path: '/online-payments', element: <OnlinePaymentsPage /> },
              { path: '/subscription', element: <SubscriptionPage /> },
              { path: '/audit', element: <AuditPage /> },
            ],
          },
          {
            path: '/admin',
            element: <RequireSuperAdmin />,
            children: [
              { path: 'tenants', element: <AdminTenantsPage /> },
              { path: 'tenants/:tenantId', element: <AdminTenantPage /> },
              { path: 'plans', element: <AdminPlansPage /> },
              { path: 'audit', element: <AdminAuditPage /> },
            ],
          },
        ],
      },
    ],
  },
  { path: '*', element: <NotFound /> },
]);
