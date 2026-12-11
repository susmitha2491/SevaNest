import { describe, it, expect, beforeEach, vi } from 'vitest';
import { render, screen, fireEvent, waitFor, within } from '@testing-library/react';
import { RouterProvider, createMemoryRouter } from 'react-router-dom';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { routes } from '../app/router/routes';
import { useAuthStore } from '../core/auth/authStore';
import { authRepository, getDefaultPermissionsForRole } from '../features/auth/data/authRepository';
import { AdminRole, AdminUser } from '../core/auth/authTypes';
import { getDefaultLandingRoute } from '../core/rbac/permissions';

function buildAdminUser(role: AdminRole, id: string, name: string, email: string): AdminUser {
  return {
    id,
    name,
    email,
    role,
    permissions: getDefaultPermissionsForRole(role),
    status: 'ACTIVE',
    userType: 'ADMIN',
  };
}

function renderApp(initialEntry = '/account') {
  const queryClient = new QueryClient({
    defaultOptions: { queries: { retry: false } },
  });
  const router = createMemoryRouter(routes, { initialEntries: [initialEntry] });
  return {
    ...render(
      <QueryClientProvider client={queryClient}>
        <RouterProvider router={router} />
      </QueryClientProvider>
    ),
    router,
  };
}

describe('Account Page Single Sign Out & Non-Redundant Profile Navigation', () => {
  beforeEach(() => {
    vi.restoreAllMocks();
    useAuthStore.getState().clearSession(false);
    window.localStorage.clear();
    window.sessionStorage.clear();
  });

  it('1. Displays only one Sign Out button on /account (in sidebar) and keeps Sign Out & Return to Workstation functional', async () => {
    const veUser = buildAdminUser(
      'VERIFICATION_EXECUTIVE',
      'usr-ve-01',
      'Verification Exec',
      've@sevanest.in'
    );
    useAuthStore.getState().setSession(veUser, 'token-ve');
    const logoutSpy = vi.spyOn(authRepository, 'logout').mockResolvedValue();

    const { router } = renderApp('/account');

    expect(await screen.findByRole('heading', { name: /My Account & Staff Profile/i })).toBeInTheDocument();

    // Only one Sign Out control on the page (in sidebar)
    const signOutButtons = screen.getAllByRole('button', { name: /Sign Out/i });
    expect(signOutButtons).toHaveLength(1);
    const sidebar = screen.getByRole('complementary');
    expect(within(sidebar).getByRole('button', { name: /Sign Out/i })).toBe(signOutButtons[0]);

    // Return to Workstation remains functional and navigates back to /verification
    const returnBtn = screen.getByTestId('return-workstation-button');
    fireEvent.click(returnBtn);
    await waitFor(() => {
      expect(router.state.location.pathname).toBe(getDefaultLandingRoute(veUser));
    });

    // Navigate back to /account and trigger Sign Out
    const profileBtnOnDashboard = await screen.findByTestId('header-profile-button');
    expect(profileBtnOnDashboard).toHaveAttribute('href', '/account');
    fireEvent.click(profileBtnOnDashboard);
    await waitFor(() => {
      expect(router.state.location.pathname).toBe('/account');
    });

    fireEvent.click(screen.getByRole('button', { name: /Sign Out/i }));
    await waitFor(() => {
      expect(logoutSpy).toHaveBeenCalledTimes(1);
      expect(router.state.location.pathname).toBe('/auth/login');
    });
  });

  it('2. Disables redundant self-navigation on header profile badge when already on /account while preserving link on other pages across all roles', async () => {
    const roles: Array<{ role: AdminRole; landing: string }> = [
      { role: 'SUPER_ADMIN', landing: '/dashboard' },
      { role: 'OPERATIONS_ADMIN', landing: '/dashboard' },
      { role: 'VERIFICATION_EXECUTIVE', landing: '/verification' },
      { role: 'SUPPORT_EXECUTIVE', landing: '/dashboard' },
    ];

    for (const entry of roles) {
      const user = buildAdminUser(
        entry.role,
        `usr-${entry.role.toLowerCase()}`,
        `${entry.role} User`,
        `${entry.role.toLowerCase()}@sevanest.in`
      );
      useAuthStore.getState().setSession(user, `token-${entry.role}`);

      // On /account: header profile badge is non-navigating with aria-current="page"
      const accountView = renderApp('/account');
      await screen.findByRole('heading', { name: /My Account & Staff Profile/i });

      expect(screen.getAllByRole('button', { name: /Sign Out/i })).toHaveLength(1);
      const headerTriggerOnAccount = screen.getByTestId('header-profile-button');
      expect(headerTriggerOnAccount.tagName).toBe('DIV');
      expect(headerTriggerOnAccount).not.toHaveAttribute('href');
      expect(headerTriggerOnAccount).toHaveAttribute('aria-current', 'page');
      accountView.unmount();

      // On non-account route: header profile badge links to /account
      const appView = renderApp(entry.landing);
      const headerLink = await screen.findByTestId('header-profile-button');
      expect(headerLink.tagName).toBe('A');
      expect(headerLink).toHaveAttribute('href', '/account');
      fireEvent.click(headerLink);
      await waitFor(() => {
        expect(appView.router.state.location.pathname).toBe('/account');
      });
      appView.unmount();
    }
  });
});
