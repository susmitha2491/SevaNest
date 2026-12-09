import React from 'react';
import { describe, it, expect, vi, beforeEach } from 'vitest';
import { render, screen, waitFor } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { MemoryRouter, Routes, Route, useLocation, useNavigate } from 'react-router-dom';
import { AppShell } from '../app/layouts/AppShell';
import { PublicLayout } from '../app/layouts/PublicLayout';
import { ProtectedRoute } from '../app/router/ProtectedRoute';
import { DashboardPage } from '../features/dashboard/presentation/DashboardPage';
import { useAuthStore } from '../core/auth/authStore';
import { AdminRole } from '../core/auth/authTypes';
import { PERMISSIONS } from '../core/rbac/permissions';

const RouteSpy: React.FC = () => {
  const location = useLocation();
  const navigate = useNavigate();
  return (
    <div>
      <span data-testid="current-pathname">{location.pathname}</span>
      <button type="button" onClick={() => navigate(-1)} data-testid="history-back">
        Back
      </button>
      <button type="button" onClick={() => navigate(1)} data-testid="history-forward">
        Forward
      </button>
    </div>
  );
};

function setAuthenticatedRole(
  role: AdminRole,
  permissions: string[],
  name = `${role} User`
) {
  useAuthStore.setState({
    user: {
      id: `user-${role.toLowerCase()}`,
      name,
      email: `${role.toLowerCase()}@sevanest.test`,
      role,
      permissions,
    },
    accessToken: 'test-token',
    isAuthenticated: true,
    isLoading: false,
    isInitialized: true,
    isRestoring: false,
    restorationError: null,
  });
}

function renderPortalAt(initialEntry: string) {
  const queryClient = new QueryClient({
    defaultOptions: { queries: { retry: false, gcTime: 0 } },
  });

  const PageStub: React.FC<{ label: string }> = ({ label }) => (
    <div>
      <h1>{label}</h1>
      <RouteSpy />
    </div>
  );

  return render(
    <QueryClientProvider client={queryClient}>
      <MemoryRouter initialEntries={[initialEntry]}>
        <Routes>
          <Route path="/auth" element={<PublicLayout />}>
            <Route path="login" element={<PageStub label="Sign In Console" />} />
          </Route>
          <Route
            path="/"
            element={
              <ProtectedRoute>
                <AppShell />
              </ProtectedRoute>
            }
          >
            <Route
              path="dashboard"
              element={
                <ProtectedRoute permission={PERMISSIONS.DASHBOARD_VIEW}>
                  <div>
                    <DashboardPage />
                    <RouteSpy />
                  </div>
                </ProtectedRoute>
              }
            />
            <Route
              path="customers"
              element={
                <ProtectedRoute permission={PERMISSIONS.CUSTOMER_VIEW}>
                  <PageStub label="Customers Module" />
                </ProtectedRoute>
              }
            />
            <Route
              path="workers"
              element={
                <ProtectedRoute permission={PERMISSIONS.WORKER_VIEW}>
                  <PageStub label="Workers Module" />
                </ProtectedRoute>
              }
            />
            <Route
              path="verification"
              element={
                <ProtectedRoute permission={PERMISSIONS.VERIFICATION_REVIEW}>
                  <PageStub label="Verification Queue Module" />
                </ProtectedRoute>
              }
            />
            <Route
              path="bookings"
              element={
                <ProtectedRoute permission={PERMISSIONS.BOOKINGS_VIEW}>
                  <PageStub label="Bookings Module" />
                </ProtectedRoute>
              }
            />
            <Route
              path="payments"
              element={
                <ProtectedRoute permission={PERMISSIONS.PAYMENTS_VIEW}>
                  <PageStub label="Payments Module" />
                </ProtectedRoute>
              }
            />
            <Route
              path="support"
              element={
                <ProtectedRoute permission={PERMISSIONS.SUPPORT_VIEW}>
                  <PageStub label="Support Tickets Module" />
                </ProtectedRoute>
              }
            />
            <Route
              path="reports"
              element={
                <ProtectedRoute permission={PERMISSIONS.REPORTS_VIEW}>
                  <PageStub label="Reports Module" />
                </ProtectedRoute>
              }
            />
            <Route
              path="configuration"
              element={
                <ProtectedRoute permission={PERMISSIONS.CONFIGURATION_MANAGE}>
                  <PageStub label="Configuration Module" />
                </ProtectedRoute>
              }
            />
            <Route
              path="audit"
              element={
                <ProtectedRoute permission={PERMISSIONS.AUDIT_VIEW}>
                  <PageStub label="Audit Trail Module" />
                </ProtectedRoute>
              }
            />
          </Route>
        </Routes>
      </MemoryRouter>
    </QueryClientProvider>
  );
}

const ROLE_MATRIX: Array<{
  role: AdminRole;
  permissions: string[];
  routes: string[];
  dashboardExpectedText: RegExp;
}> = [
  {
    role: 'SUPER_ADMIN',
    permissions: ['*'],
    routes: [
      '/reports',
      '/bookings',
      '/customers',
      '/workers',
      '/verification',
      '/payments',
      '/support',
      '/configuration',
      '/audit',
    ],
    dashboardExpectedText: /Super Admin Executive Console/i,
  },
  {
    role: 'OPERATIONS_ADMIN',
    permissions: [
      PERMISSIONS.DASHBOARD_VIEW,
      PERMISSIONS.CUSTOMER_VIEW,
      PERMISSIONS.WORKER_VIEW,
      PERMISSIONS.WORKER_MANAGE,
      PERMISSIONS.BOOKINGS_VIEW,
      PERMISSIONS.PAYMENTS_VIEW,
      PERMISSIONS.SUPPORT_VIEW,
      PERMISSIONS.REPORTS_VIEW,
    ],
    routes: ['/customers', '/reports'],
    dashboardExpectedText: /Operations Command Console/i,
  },
  {
    role: 'VERIFICATION_EXECUTIVE',
    permissions: [
      'alert.view',
      PERMISSIONS.WORKER_VIEW,
      PERMISSIONS.VERIFICATION_REVIEW,
      PERMISSIONS.VERIFICATION_DECIDE,
    ],
    routes: ['/verification', '/workers'],
    dashboardExpectedText: /Trust & Verification Console/i,
  },
  {
    role: 'SUPPORT_EXECUTIVE',
    permissions: [
      PERMISSIONS.CUSTOMER_VIEW,
      PERMISSIONS.WORKER_VIEW,
      PERMISSIONS.SUPPORT_VIEW,
      PERMISSIONS.SUPPORT_MANAGE,
    ],
    routes: ['/support', '/customers'],
    dashboardExpectedText: /Support operations overview and ticket monitoring/i,
  },
];

describe('Bug 35 — SevaNest Logo Navigation for All Roles', () => {
  beforeEach(() => {
    vi.restoreAllMocks();
  });

  it.each(
    ROLE_MATRIX.flatMap((entry) =>
      entry.routes.map((route) => ({
        role: entry.role,
        permissions: entry.permissions,
        route,
        dashboardExpectedText: entry.dashboardExpectedText,
      }))
    )
  )(
    'navigates $role from $route to role-specific Dashboard on logo click',
    async ({ role, permissions, route, dashboardExpectedText }) => {
      setAuthenticatedRole(role, permissions);
      const user = userEvent.setup();
      renderPortalAt(route);

      expect(await screen.findByTestId('current-pathname')).toHaveTextContent(route);
      const logoLink = screen.getByTestId('sidebar-brand-logo-link');
      expect(logoLink).toHaveAttribute('href', '/dashboard');
      expect(logoLink).toHaveStyle({ cursor: 'pointer' });
      expect(logoLink).toHaveAccessibleName('Go to Dashboard');

      await user.click(logoLink);

      await waitFor(() => {
        expect(screen.getByTestId('current-pathname')).toHaveTextContent('/dashboard');
        expect(screen.getByText(dashboardExpectedText)).toBeInTheDocument();
      });
    }
  );

  it('supports keyboard activation, collapsed sidebar state, same-page click, browser history, and sidebar nav', async () => {
    setAuthenticatedRole('SUPER_ADMIN', ['*']);
    const user = userEvent.setup();
    renderPortalAt('/bookings');

    expect(await screen.findByTestId('current-pathname')).toHaveTextContent('/bookings');

    // Works in collapsed sidebar state and via keyboard Enter
    await user.click(screen.getByTestId('sidebar-toggle-btn'));
    const collapsedLogoLink = screen.getByTestId('sidebar-brand-logo-link');
    collapsedLogoLink.focus();
    expect(collapsedLogoLink).toHaveFocus();
    await user.keyboard('{Enter}');

    await waitFor(() => {
      expect(screen.getByTestId('current-pathname')).toHaveTextContent('/dashboard');
      expect(screen.getByText(/Super Admin Executive Console/i)).toBeInTheDocument();
    });

    // Clicking logo while already on Dashboard does not throw or break state
    await user.click(screen.getByTestId('sidebar-brand-logo-link'));
    expect(screen.getByTestId('current-pathname')).toHaveTextContent('/dashboard');
    expect(screen.getByText(/Super Admin Executive Console/i)).toBeInTheDocument();

    // Browser Back returns to /bookings and Forward returns to /dashboard
    await user.click(screen.getByTestId('history-back'));
    await waitFor(() => {
      expect(screen.getByTestId('current-pathname')).toHaveTextContent('/bookings');
    });
    await user.click(screen.getByTestId('history-forward'));
    await waitFor(() => {
      expect(screen.getByTestId('current-pathname')).toHaveTextContent('/dashboard');
    });

    // Existing sidebar navigation continues working
    await user.click(screen.getByRole('link', { name: /Customer Management/i }));
    await waitFor(() => {
      expect(screen.getByTestId('current-pathname')).toHaveTextContent('/customers');
    });
  });

  it('preserves RBAC protection and keeps unauthenticated login logo non-navigating', async () => {
    // 1. Authenticated user without DASHBOARD_VIEW stays blocked by ProtectedRoute on /dashboard
    setAuthenticatedRole('OPERATIONS_ADMIN', [PERMISSIONS.CUSTOMER_VIEW], 'Restricted Staff');
    const user = userEvent.setup();
    const { unmount } = renderPortalAt('/customers');

    expect(await screen.findByTestId('current-pathname')).toHaveTextContent('/customers');
    await user.click(screen.getByTestId('sidebar-brand-logo-link'));
    expect(await screen.findByText(/Access Restricted/i)).toBeInTheDocument();
    unmount();

    // 2. Unauthenticated user on /auth/login sees non-navigating logo (does not bypass login)
    useAuthStore.setState({
      user: null,
      accessToken: null,
      isAuthenticated: false,
      isLoading: false,
      isInitialized: true,
      isRestoring: false,
      restorationError: null,
    });
    renderPortalAt('/auth/login');
    const loginLogo = await screen.findByAltText('SevaNest logo');
    expect(loginLogo.closest('a, button')).toBeNull();
  });
});
