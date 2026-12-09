import { createBrowserRouter, Link } from 'react-router';
import { Layout } from './components/Layout';
import { RequireAuth, RequireSuperAdmin, RequireTenant } from './components/guards';
import { AccountPage } from './pages/Account';
import { AcceptInvitePage } from './pages/AcceptInvite';
import { AuditPage } from './pages/Audit';
import { BranchesPage } from './pages/Branches';
import { BrandingPage } from './pages/Branding';
import { ChooseRestaurantPage } from './pages/ChooseRestaurant';
import { DashboardPage } from './pages/Dashboard';
import { LoginPage } from './pages/Login';
import { RegisterPage } from './pages/Register';
import { StaffPage } from './pages/Staff';
import { SubscriptionPage } from './pages/Subscription';
import { AdminAuditPage } from './pages/admin/AdminAudit';
import { AdminPlansPage } from './pages/admin/AdminPlans';
import { AdminTenantPage } from './pages/admin/AdminTenant';
import { AdminTenantsPage } from './pages/admin/AdminTenants';

function NotFound() {
  return (
    <div className="center-page">
      <h1>Page not found</h1>
      <p>
        <Link to="/">Go to the dashboard</Link>
      </p>
    </div>
  );
}

export const router = createBrowserRouter([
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
              { path: '/', element: <DashboardPage /> },
              { path: '/branches', element: <BranchesPage /> },
              { path: '/staff', element: <StaffPage /> },
              { path: '/branding', element: <BrandingPage /> },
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
