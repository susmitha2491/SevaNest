import { describe, it, expect, beforeEach, vi } from 'vitest';
import { render, screen, within } from '@testing-library/react';
import { createMemoryRouter, RouterProvider } from 'react-router-dom';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { routes } from '../app/router/routes';
import { useAuthStore } from '../core/auth/authStore';
import { AdminRole } from '../core/auth/authTypes';
import { getDefaultPermissionsForRole } from '../features/auth/data/authRepository';
import { getAccessibleNavigation, isRouteAccessibleForUser } from '../core/rbac/navigationRegistry';
import { AppShell } from '../app/layouts/AppShell';
import { workerRepository } from '../features/workers/data/workerRepository';
import { SuperAdminDashboard } from '../features/dashboard/presentation/SuperAdminDashboard';

const ALL_ROLES: { role: AdminRole; email: string; name: string }[] = [
  { role: 'SUPER_ADMIN', email: 'sevanest@admin.in', name: 'Super Admin' },
  { role: 'OPERATIONS_ADMIN', email: 'operations.manager@sevanest.example.com', name: 'Operations Admin' },
  { role: 'VERIFICATION_EXECUTIVE', email: 'verification.executive@sevanest.example.com', name: 'Verification Executive' },
  { role: 'SUPPORT_EXECUTIVE', email: 'support.executive@sevanest.example.com', name: 'Support Executive' },
];

function renderWithAppRouter(initialPath: string) {
  const queryClient = new QueryClient({
    defaultOptions: {
      queries: { retry: false, gcTime: 0 },
      mutations: { retry: false },
    },
  });
  const memoryRouter = createMemoryRouter(routes, { initialEntries: [initialPath] });
  return render(
    <QueryClientProvider client={queryClient}>
      <RouterProvider router={memoryRouter} />
    </QueryClientProvider>
  );
}

describe('Directory Module Complete Removal across All Roles', () => {
  beforeEach(() => {
    vi.restoreAllMocks();
    vi.spyOn(workerRepository, 'getWorkersPage').mockResolvedValue({
      items: [],
      total: 0,
      page: 1,
      limit: 25,
      hasMore: false,
    });
  });

  it.each(ALL_ROLES)(
    'omits Directory and Workers Directory from sidebar and blocks /directory & /workers/directory for $role',
    async ({ role, email, name }) => {
      const user = {
        id: `usr-${role.toLowerCase()}`,
        name,
        email,
        role,
        permissions: getDefaultPermissionsForRole(role),
      };

      const nav = getAccessibleNavigation(user);
      expect(nav.some((m) => m.id === 'directory' || m.path === '/directory' || m.path === '/workers/directory')).toBe(false);
      expect(isRouteAccessibleForUser('/directory', user)).toBe(false);
      expect(isRouteAccessibleForUser('/directory/sub', user)).toBe(false);
      expect(isRouteAccessibleForUser('/workers/directory', user)).toBe(false);
      expect(isRouteAccessibleForUser('/workers', user)).toBe(true);

      useAuthStore.setState({
        isAuthenticated: true,
        isInitialized: true,
        isRestoring: false,
        user,
        accessToken: 'test-token',
      });

      const { unmount } = renderWithAppRouter('/directory');
      expect(await screen.findByText(/Access Restricted/i)).toBeInTheDocument();
      unmount();

      const { unmount: unmountWorkersDir } = renderWithAppRouter('/workers/directory');
      expect(await screen.findByText(/Access Restricted/i)).toBeInTheDocument();
      unmountWorkersDir();

      // Workers Management (/workers) stays accessible and sidebar omits Directory & Workers Directory
      renderWithAppRouter('/workers');
      expect(screen.queryByText(/Access Restricted/i)).not.toBeInTheDocument();
      const sidebar = await screen.findByRole('navigation');
      expect(within(sidebar).queryByRole('link', { name: /^Directory$/i })).not.toBeInTheDocument();
      expect(within(sidebar).queryByRole('link', { name: /Workers Directory/i })).not.toBeInTheDocument();
      expect(within(sidebar).getByRole('link', { name: /^Worker(s)? Management$/i })).toBeInTheDocument();
    }
  );

  it('removes Directory shortcut badges from SuperAdminDashboard while keeping Worker Management & Customer Management', async () => {
    const saUser = {
      id: 'sa-01',
      name: 'Super Admin',
      email: 'sevanest@admin.in',
      role: 'SUPER_ADMIN' as const,
      permissions: ['*'],
    };
    useAuthStore.setState({
      isAuthenticated: true,
      isInitialized: true,
      isRestoring: false,
      user: saUser,
      accessToken: 'sa-token',
    });

    const queryClient = new QueryClient({
      defaultOptions: { queries: { retry: false, gcTime: 0 } },
    });
    const memoryRouter = createMemoryRouter(
      [
        {
          path: '/',
          element: <AppShell />,
          children: [{ path: 'dashboard', element: <SuperAdminDashboard /> }],
        },
      ],
      { initialEntries: ['/dashboard'] }
    );

    render(
      <QueryClientProvider client={queryClient}>
        <RouterProvider router={memoryRouter} />
      </QueryClientProvider>
    );

    expect(await screen.findByText(/Platform Administrative Modules & Workstations/i)).toBeInTheDocument();
    expect(screen.queryByText(/^Directory$/)).not.toBeInTheDocument();
    expect(screen.getAllByText(/Worker Management/i).length).toBeGreaterThanOrEqual(1);
    expect(screen.getAllByText(/Customer Management/i).length).toBeGreaterThanOrEqual(1);
  });
});
