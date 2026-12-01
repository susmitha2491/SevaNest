/* global PopStateEvent, Response */
import { describe, it, expect, beforeEach, afterEach, vi } from 'vitest';
import { render, screen, waitFor, act } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { RouterProvider, createMemoryRouter } from 'react-router-dom';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import axios from 'axios';
import { routes } from '../app/router/routes';
import { useAuthStore } from '../core/auth/authStore';
import {
  useSessionSecurityStore,
  LAST_ACTIVITY_KEY,
} from '../core/auth/sessionSecurityStore';
import { authRepository, RealAuthRepository } from '../features/auth/data/authRepository';
import { dashboardRepository } from '../features/dashboard/data/dashboardRepository';
import { httpClient } from '../core/api/httpClient';
import { restoreSession, resetSessionRestorationState } from '../core/auth/sessionRestoration';
import { resetRefreshCoordinator } from '../core/auth/tokenRefreshCoordinator';
import { clearPopStateNavigation, triggerPopStateForTesting } from '../app/router/popstateTracker';
import { UnauthorizedError, NetworkError } from '../core/errors/DomainError';

function renderApp(initialEntries: string[] = ['/auth/login'], initialIndex = 0) {
  const queryClient = new QueryClient({
    defaultOptions: {
      queries: { retry: false, gcTime: 0 },
    },
  });

  const memoryRouter = createMemoryRouter(routes, {
    initialEntries,
    initialIndex,
  });

  return {
    ...render(
      <QueryClientProvider client={queryClient}>
        <RouterProvider router={memoryRouter} />
      </QueryClientProvider>
    ),
    router: memoryRouter,
    queryClient,
  };
}

describe('SevaNest Admin Portal — Immediate Post-Login Transition Without Refresh', () => {
  beforeEach(() => {
    vi.restoreAllMocks();
    clearPopStateNavigation();
    resetRefreshCoordinator();
    resetSessionRestorationState();
    useAuthStore.getState().clearSession(false);
    useSessionSecurityStore.getState().resetPolicy();
    window.localStorage.clear();
    window.sessionStorage.clear();
    vi.spyOn(window, 'fetch').mockResolvedValue(new Response(JSON.stringify({ ok: true }), { status: 200 }));
  });

  afterEach(() => {
    clearPopStateNavigation();
    vi.restoreAllMocks();
  });

  describe('1. Immediate Single-Step Login Transition for All 4 Provisioned Roles', () => {
    const roleCases = [
      {
        label: 'SUPER_ADMIN',
        email: 'sevanest@admin.in',
        password: 'Sevanest@2026',
        // Real backend login payload shape: omits dashboard.view, grants alert.view
        permissions: ['alert.view', 'worker.view', 'customer.view', 'booking.view', 'admin.manage_users'],
        heading: /Super Admin Executive Console/i,
      },
      {
        label: 'OPERATIONS_ADMIN',
        email: 'operations.manager@sevanest.example.com',
        password: 'Operations@2026',
        permissions: ['alert.view', 'worker.view', 'customer.view', 'booking.view', 'verification.signoff'],
        heading: /Operations Command Console/i,
      },
      {
        label: 'VERIFICATION_EXECUTIVE',
        email: 'verification.executive@sevanest.example.com',
        password: 'Verification@2026',
        permissions: ['worker.view', 'verification.review', 'verification.decide', 'verification.document.view', 'alert.view'],
        heading: /Trust & Verification Console/i,
      },
      {
        label: 'SUPPORT_EXECUTIVE',
        email: 'support.executive@sevanest.example.com',
        password: 'Support@2026',
        // Real backend omits both dashboard.view and alert.view; access granted via support.view / support.manage
        permissions: ['customer.view', 'worker.view', 'booking.view', 'rating.view', 'support.view', 'support.manage'],
        heading: /^Dashboard$/i,
      },
    ] as const;

    it.each(roleCases)(
      '$label logs in once, updates store & tokens, redirects to /dashboard, and renders dashboard without refresh',
      async ({ label, email, password, permissions, heading }) => {
        const user = userEvent.setup();
        const loginSpy = vi.spyOn(authRepository, 'login').mockResolvedValueOnce({
          accessToken: `access-${label}`,
          refreshToken: `refresh-${label}`,
          user: {
            id: `id-${label}`,
            name: label,
            email,
            role: label,
            permissions: [...permissions],
          },
        });

        const { router } = renderApp(['/auth/login']);

        const emailInput = await screen.findByPlaceholderText('name@sevanest.internal', {}, { timeout: 4000 });
        const passwordInput = screen.getByPlaceholderText('Enter password');
        const submitBtn = screen.getByRole('button', { name: /^Sign In$/i });

        await user.type(emailInput, email);
        await user.type(passwordInput, password);
        await user.click(submitBtn);

        await waitFor(() => {
          expect(router.state.location.pathname).toBe('/dashboard');
        });

        expect(loginSpy).toHaveBeenCalledTimes(1);
        expect(useAuthStore.getState().isAuthenticated).toBe(true);
        expect(useAuthStore.getState().accessToken).toBe(`access-${label}`);
        expect(window.sessionStorage.getItem('sevanest_refresh_token')).toBe(`refresh-${label}`);
        expect(await screen.findByRole('heading', { name: heading }, { timeout: 8000 })).toBeInTheDocument();
        expect(screen.queryByRole('heading', { name: /Access Restricted/i })).not.toBeInTheDocument();
      }
    );
  });

  describe('2. Stale Inactivity Timestamp Does Not Immediately Terminate Fresh Login', () => {
    it('stays logged in when in-memory lastActivityTime was > 15m old prior to login', async () => {
      const user = userEvent.setup();
      // Simulate an expired in-memory activity timestamp (e.g. user idled on /auth/login or previously timed out)
      const thirtyMinutesAgo = Date.now() - 30 * 60 * 1000;
      useSessionSecurityStore.setState({
        autoLogoutEnabled: true,
        timeoutMinutes: 15,
        warningDurationSeconds: 60,
        lastActivityTime: thirtyMinutesAgo,
      });

      const { router } = renderApp(['/auth/login']);

      const emailInput = await screen.findByPlaceholderText('name@sevanest.internal', {}, { timeout: 4000 });
      await user.type(emailInput, 'sevanest@admin.in');
      await user.type(screen.getByPlaceholderText('Enter password'), 'Sevanest@2026');
      await user.click(screen.getByRole('button', { name: /^Sign In$/i }));

      await waitFor(() => {
        expect(router.state.location.pathname).toBe('/dashboard');
      });

      expect(await screen.findByRole('heading', { name: /Super Admin Executive Console/i }, { timeout: 4000 })).toBeInTheDocument();
      expect(useAuthStore.getState().isAuthenticated).toBe(true);
      expect(Date.now() - useSessionSecurityStore.getState().lastActivityTime).toBeLessThan(5000);
    });

    it('clearSession resets in-memory lastActivityTime so immediate re-login is never kicked back to /auth/login', async () => {
      const user = userEvent.setup();
      useSessionSecurityStore.setState({
        lastActivityTime: Date.now() - 25 * 60 * 1000,
      });

      useAuthStore.getState().clearSession(false);
      expect(Date.now() - useSessionSecurityStore.getState().lastActivityTime).toBeLessThan(2000);
      expect(window.sessionStorage.getItem(LAST_ACTIVITY_KEY)).toBeNull();

      const { router } = renderApp(['/auth/login']);
      const emailInput = await screen.findByPlaceholderText('name@sevanest.internal', {}, { timeout: 4000 });
      await user.type(emailInput, 'verification.executive@sevanest.example.com');
      await user.type(screen.getByPlaceholderText('Enter password'), 'Verification@2026');
      await user.click(screen.getByRole('button', { name: /^Sign In$/i }));

      await waitFor(() => {
        expect(router.state.location.pathname).toBe('/dashboard');
      });
      expect(useAuthStore.getState().isAuthenticated).toBe(true);
    });

    it('ignores stale LAST_ACTIVITY_KEY in localStorage when a new tab has no refresh token', async () => {
      // Simulate leftover localStorage activity timestamp from an older closed tab
      window.localStorage.setItem(LAST_ACTIVITY_KEY, String(Date.now() - 45 * 60 * 1000));
      window.sessionStorage.clear();

      vi.resetModules();
      const { useSessionSecurityStore: freshSecurityStore } = await import('../core/auth/sessionSecurityStore');
      expect(Date.now() - freshSecurityStore.getState().lastActivityTime).toBeLessThan(5000);
    });
  });

  describe('3. Async Logout, Session Restoration, and Pre-Login Request Races', () => {
    it('slow async logout on /auth/login mount cannot wipe a subsequent login submitted before logout resolves', async () => {
      const user = userEvent.setup();
      let resolveLogout!: () => void;
      const slowLogoutPromise = new Promise<void>((resolve) => {
        resolveLogout = resolve;
      });
      vi.spyOn(authRepository, 'logout').mockImplementation(() => slowLogoutPromise);

      // Simulate navigating to /auth/login when a stored refresh token/session still exists
      window.sessionStorage.setItem('sevanest_refresh_token', 'old-refresh-token');
      useAuthStore.setState({
        isInitialized: true,
        isRestoring: false,
        isAuthenticated: false,
        user: null,
        accessToken: 'old-access-token',
        refreshToken: 'old-refresh-token',
      });

      const { router } = renderApp(['/auth/login']);

      // SignInPage clears the old session synchronously so the form renders
      const emailInput = await screen.findByPlaceholderText('name@sevanest.internal', {}, { timeout: 4000 });
      await user.type(emailInput, 'operations.manager@sevanest.example.com');
      await user.type(screen.getByPlaceholderText('Enter password'), 'Operations@2026');
      await user.click(screen.getByRole('button', { name: /^Sign In$/i }));

      await waitFor(() => {
        expect(router.state.location.pathname).toBe('/dashboard');
      });
      expect(useAuthStore.getState().isAuthenticated).toBe(true);
      expect(useAuthStore.getState().user?.role).toBe('OPERATIONS_ADMIN');

      // Now the slow /auth/logout from mounting /auth/login resolves AFTER the new login completed
      await act(async () => {
        resolveLogout();
        await Promise.resolve();
      });

      // The brand-new session MUST remain intact!
      expect(useAuthStore.getState().isAuthenticated).toBe(true);
      expect(useAuthStore.getState().user?.role).toBe('OPERATIONS_ADMIN');
      expect(window.sessionStorage.getItem('sevanest_refresh_token')).not.toBeNull();
    });

    it('popstate back to /auth/login clears session synchronously and slow logout does not wipe fast re-login', async () => {
      const user = userEvent.setup();
      let resolveLogout!: () => void;
      vi.spyOn(authRepository, 'logout').mockImplementation(
        () => new Promise<void>((resolve) => { resolveLogout = resolve; })
      );

      window.sessionStorage.setItem('sevanest_refresh_token', 'prev-refresh');
      useAuthStore.getState().setSession(
        {
          id: 'prev-id',
          name: 'Prev Admin',
          email: 'sevanest@admin.in',
          role: 'SUPER_ADMIN',
          permissions: ['*'],
        },
        'prev-access',
        'prev-refresh'
      );

      const { router } = renderApp(['/auth/login', '/dashboard'], 1);

      await act(async () => {
        await router.navigate('/auth/login');
        triggerPopStateForTesting();
        window.dispatchEvent(new PopStateEvent('popstate'));
      });

      const emailInput = await screen.findByPlaceholderText('name@sevanest.internal', {}, { timeout: 4000 });
      await user.type(emailInput, 'support.executive@sevanest.example.com');
      await user.type(screen.getByPlaceholderText('Enter password'), 'Support@2026');
      await user.click(screen.getByRole('button', { name: /^Sign In$/i }));

      await waitFor(() => {
        expect(router.state.location.pathname).toBe('/dashboard');
      });

      await act(async () => {
        resolveLogout();
        await Promise.resolve();
      });

      expect(useAuthStore.getState().isAuthenticated).toBe(true);
      expect(useAuthStore.getState().user?.role).toBe('SUPPORT_EXECUTIVE');
    });

    it('in-flight restoreSession failure (401) finishing after manual login does NOT clear the new login session', async () => {
      window.sessionStorage.setItem('sevanest_refresh_token', 'expired-refresh-token');

      let rejectRefresh!: (err: unknown) => void;
      vi.spyOn(authRepository, 'refreshToken').mockImplementation(
        () => new Promise((_, reject) => { rejectRefresh = reject; })
      );

      const restorePromise = restoreSession();

      // User logs in manually before restoreSession's refresh call completes
      useAuthStore.getState().setSession(
        {
          id: 'fresh-user',
          name: 'Fresh Ops',
          email: 'operations.manager@sevanest.example.com',
          role: 'OPERATIONS_ADMIN',
          permissions: ['alert.view'],
        },
        'fresh-access-token',
        'fresh-refresh-token'
      );

      // Now the stale restoreSession rejects with 401
      rejectRefresh(new UnauthorizedError('Expired refresh token'));
      await restorePromise;

      expect(useAuthStore.getState().isAuthenticated).toBe(true);
      expect(useAuthStore.getState().accessToken).toBe('fresh-access-token');
      expect(window.sessionStorage.getItem('sevanest_refresh_token')).toBe('fresh-refresh-token');
    });

    it('stale 401 from an earlier sessionVersion request cannot clear a newer authenticated session', async () => {
      const adapterSpy = vi.fn().mockRejectedValue({
        response: { status: 401, data: { message: 'Expired old token' } },
        config: {},
      });

      // Establish Session A (version N)
      useAuthStore.getState().setSession(
        { id: 'u1', name: 'A', email: 'a@sevanest.in', role: 'SUPER_ADMIN', permissions: ['*'] },
        'token-A',
        null
      );

      const config = await httpClient.interceptors.request.handlers![0].fulfilled!({
        url: '/admin/dashboard',
        headers: new axios.AxiosHeaders(),
        _retry: true,
      } as never);

      // Before that 401 response arrives, user logs into Session B (version N+1)
      useAuthStore.getState().setSession(
        { id: 'u2', name: 'B', email: 'b@sevanest.in', role: 'OPERATIONS_ADMIN', permissions: ['alert.view'] },
        'token-B',
        'refresh-B'
      );

      // Feed the 401 response for Session A into the response error interceptor
      await expect(
        httpClient.interceptors.response.handlers![0].rejected!({
          response: { status: 401, data: { message: 'Old session 401' } },
          config,
        })
      ).rejects.toThrow();

      // Session B must remain authenticated and untouched
      expect(useAuthStore.getState().isAuthenticated).toBe(true);
      expect(useAuthStore.getState().accessToken).toBe('token-B');
      expect(adapterSpy).not.toHaveBeenCalled();
    });
  });

  describe('4. Error Handling, Retry, and Immediate Authenticated Data Fetch After Login', () => {
    it('shows error on invalid credentials or network failure and succeeds immediately on next login without refresh', async () => {
      const user = userEvent.setup();
      const loginSpy = vi
        .spyOn(authRepository, 'login')
        .mockRejectedValueOnce(new UnauthorizedError('Invalid credentials'))
        .mockRejectedValueOnce(new NetworkError('Network Error'))
        .mockResolvedValueOnce({
          accessToken: 'jwt-valid-after-retry',
          refreshToken: 'refresh-valid-after-retry',
          user: {
            id: 'adm-001',
            name: 'Super Admin',
            email: 'sevanest@admin.in',
            role: 'SUPER_ADMIN',
            permissions: ['*'],
          },
        });

      const { router } = renderApp(['/auth/login']);

      const emailInput = await screen.findByPlaceholderText('name@sevanest.internal', {}, { timeout: 4000 });
      const passwordInput = screen.getByPlaceholderText('Enter password');
      const submitBtn = screen.getByRole('button', { name: /^Sign In$/i });

      // 1. Invalid credentials
      await user.type(emailInput, 'sevanest@admin.in');
      await user.type(passwordInput, 'WrongPass123!');
      await user.click(submitBtn);

      expect(await screen.findByRole('alert')).toHaveTextContent(/Invalid email id or password/i);
      expect(router.state.location.pathname).toBe('/auth/login');
      expect(useAuthStore.getState().isAuthenticated).toBe(false);

      // 2. Network failure
      await user.type(passwordInput, 'Sevanest@2026');
      await user.click(submitBtn);

      expect(await screen.findByRole('alert')).toHaveTextContent(/temporarily unavailable/i);
      expect(useAuthStore.getState().isAuthenticated).toBe(false);

      // 3. Valid retry -> immediate transition to /dashboard
      await user.click(submitBtn);

      await waitFor(() => {
        expect(router.state.location.pathname).toBe('/dashboard');
      });
      expect(loginSpy).toHaveBeenCalledTimes(3);
      expect(useAuthStore.getState().isAuthenticated).toBe(true);
      expect(useAuthStore.getState().accessToken).toBe('jwt-valid-after-retry');
      expect(await screen.findByRole('heading', { name: /Super Admin Executive Console/i }, { timeout: 4000 })).toBeInTheDocument();
    });

    it('RealAuthRepository.login + setSession immediately sends Bearer token on dashboard queries without refresh', async () => {
      const realAuth = new RealAuthRepository();
      const postSpy = vi.spyOn(httpClient, 'post').mockResolvedValueOnce({
        data: {
          accessToken: 'live-jwt-super-123',
          refreshToken: 'live-refresh-super-123',
          tokenType: 'Bearer',
          expiresIn: 900,
          user: {
            id: '01a11eec-ff90-73c8-972a-b88e3151ada0',
            type: 'ADMIN',
            isNewUser: false,
            roles: ['SUPER_ADMIN'],
            permissions: ['alert.view', 'worker.view'],
          },
        },
      });

      const result = await realAuth.login({
        email: 'sevanest@admin.in',
        password: 'Sevanest@2026',
      });

      expect(postSpy).toHaveBeenCalledTimes(1);
      useAuthStore.getState().setSession(result.user, result.accessToken, result.refreshToken);

      const reqConfig = await httpClient.interceptors.request.handlers![0].fulfilled!({
        url: '/admin/dashboard',
        headers: new axios.AxiosHeaders(),
      } as never);

      expect(reqConfig.headers.Authorization).toBe('Bearer live-jwt-super-123');
    });

    it('switches role cleanly on logout -> re-login without browser refresh and loads new role dashboard', async () => {
      const user = userEvent.setup();
      const dashSuperSpy = vi.spyOn(dashboardRepository, 'getSuperAdminDashboard');
      const dashVerifSpy = vi.spyOn(dashboardRepository, 'getVerificationExecutiveDashboard');

      const { router } = renderApp(['/auth/login']);

      // Login as Super Admin
      await user.type(await screen.findByPlaceholderText('name@sevanest.internal', {}, { timeout: 4000 }), 'sevanest@admin.in');
      await user.type(screen.getByPlaceholderText('Enter password'), 'Sevanest@2026');
      await user.click(screen.getByRole('button', { name: /^Sign In$/i }));

      await waitFor(() => {
        expect(router.state.location.pathname).toBe('/dashboard');
      });
      expect(await screen.findByRole('heading', { name: /Super Admin Executive Console/i }, { timeout: 4000 })).toBeInTheDocument();
      expect(dashSuperSpy).toHaveBeenCalled();

      // Sign out
      await user.click(await screen.findByRole('button', { name: /Sign Out/i }, { timeout: 4000 }));
      await waitFor(() => {
        expect(router.state.location.pathname).toBe('/auth/login');
      });

      // Re-login as Verification Executive without refreshing
      await user.type(await screen.findByPlaceholderText('name@sevanest.internal', {}, { timeout: 4000 }), 'verification.executive@sevanest.example.com');
      await user.type(screen.getByPlaceholderText('Enter password'), 'Verification@2026');
      await user.click(screen.getByRole('button', { name: /^Sign In$/i }));

      await waitFor(() => {
        expect(router.state.location.pathname).toBe('/dashboard');
      });
      expect(await screen.findByRole('heading', { name: /Trust & Verification Console/i }, { timeout: 4000 })).toBeInTheDocument();
      expect(dashVerifSpy).toHaveBeenCalled();
    });
  });
});
