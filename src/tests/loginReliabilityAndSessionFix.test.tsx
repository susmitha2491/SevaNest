/* global Event, Response */
import React from 'react';
import { describe, it, expect, beforeEach, afterEach, vi } from 'vitest';
import { render, screen, fireEvent, waitFor, act } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { RouterProvider, createMemoryRouter } from 'react-router-dom';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { routes } from '../app/router/routes';
import { useAuthStore } from '../core/auth/authStore';
import { authRepository, RealAuthRepository } from '../features/auth/data/authRepository';
import { httpClient } from '../core/api/httpClient';
import { mapHttpErrorToDomainError, parseRetryAfterSeconds } from '../core/errors/errorMapper';
import { normalizeAuthError } from '../core/errors/authErrorNormalizer';
import { resetSessionRestorationState } from '../core/auth/sessionRestoration';
import { resetRefreshCoordinator } from '../core/auth/tokenRefreshCoordinator';
import { clearPopStateNavigation } from '../app/router/popstateTracker';
import { useSessionSecurityStore } from '../core/auth/sessionSecurityStore';
import {
  NetworkError,
  RateLimitExceededError,
  ServerFailureError,
  TimeoutError,
  UnauthorizedError,
} from '../core/errors/DomainError';

function renderPortal(initialEntries: string[] = ['/auth/login'], strict = false) {
  const queryClient = new QueryClient({
    defaultOptions: {
      queries: { retry: false, gcTime: 0 },
    },
  });

  const memoryRouter = createMemoryRouter(routes, {
    initialEntries,
  });

  const tree = (
    <QueryClientProvider client={queryClient}>
      <RouterProvider router={memoryRouter} />
    </QueryClientProvider>
  );

  return {
    ...render(strict ? <React.StrictMode>{tree}</React.StrictMode> : tree),
    router: memoryRouter,
    queryClient,
  };
}

describe('Login Reliability & Authentication Session Regression Suite', () => {
  const originalOnLine = navigator.onLine;

  beforeEach(() => {
    vi.restoreAllMocks();
    clearPopStateNavigation();
    resetRefreshCoordinator();
    resetSessionRestorationState();
    useAuthStore.getState().clearSession(false);
    useSessionSecurityStore.getState().resetPolicy();
    window.localStorage.clear();
    window.sessionStorage.clear();
    Object.defineProperty(navigator, 'onLine', { writable: true, value: true });
    vi.spyOn(window, 'fetch').mockResolvedValue(new Response(JSON.stringify({ ok: true }), { status: 200 }));
  });

  afterEach(() => {
    vi.useRealTimers();
    clearPopStateNavigation();
    Object.defineProperty(navigator, 'onLine', { writable: true, value: originalOnLine });
    vi.restoreAllMocks();
  });

  it('1. Logs in successfully on the first attempt and updates session/navigation immediately without refresh', async () => {
    const user = userEvent.setup();
    const loginSpy = vi.spyOn(authRepository, 'login').mockResolvedValueOnce({
      accessToken: 'first-attempt-access-token',
      refreshToken: 'first-attempt-refresh-token',
      user: {
        id: 'adm-001',
        name: 'Super Administrator',
        email: 'sevanest@admin.in',
        role: 'SUPER_ADMIN',
        permissions: ['*'],
      },
    });

    const { router } = renderPortal(['/auth/login']);

    await user.type(await screen.findByPlaceholderText('name@sevanest.internal', {}, { timeout: 4000 }), 'sevanest@admin.in');
    await user.type(screen.getByPlaceholderText('Enter password'), 'Sevanest@2026');
    await user.click(screen.getByRole('button', { name: /^Sign In$/i }));

    await waitFor(() => {
      expect(router.state.location.pathname).toBe('/dashboard');
    });

    expect(loginSpy).toHaveBeenCalledTimes(1);
    expect(useAuthStore.getState().isAuthenticated).toBe(true);
    expect(useAuthStore.getState().accessToken).toBe('first-attempt-access-token');
    expect(window.sessionStorage.getItem('sevanest_refresh_token')).toBe('first-attempt-refresh-token');
    expect(window.localStorage.getItem('sevanest_refresh_token')).toBeNull();
    expect(await screen.findByRole('heading', { name: /Super Admin Executive Console/i }, { timeout: 4000 })).toBeInTheDocument();
  });

  it('2. Rapid repeated clicks produce strictly one login request, and offline disconnect resets lock for clean retry', async () => {
    let resolveFirst!: (value: unknown) => void;
    const firstPromise = new Promise((resolve) => {
      resolveFirst = resolve;
    });

    const loginSpy = vi
      .spyOn(authRepository, 'login')
      .mockImplementationOnce(() => firstPromise as never)
      .mockResolvedValueOnce({
        accessToken: 'recovered-access-token',
        refreshToken: 'recovered-refresh-token',
        user: {
          id: 'adm-001',
          name: 'Super Administrator',
          email: 'sevanest@admin.in',
          role: 'SUPER_ADMIN',
          permissions: ['*'],
        },
      });

    const { router } = renderPortal(['/auth/login']);

    const emailInput = await screen.findByPlaceholderText('name@sevanest.internal', {}, { timeout: 4000 });
    const passInput = screen.getByPlaceholderText('Enter password');
    fireEvent.change(emailInput, { target: { value: 'sevanest@admin.in' } });
    fireEvent.change(passInput, { target: { value: 'Sevanest@2026' } });

    const submitBtn = screen.getByRole('button', { name: /^Sign In$/i });
    await act(async () => {
      fireEvent.click(submitBtn);
      fireEvent.click(submitBtn);
      fireEvent.click(submitBtn);
      fireEvent.click(submitBtn);
    });

    expect(loginSpy).toHaveBeenCalledTimes(1);
    expect(submitBtn).toBeDisabled();

    // Simulate network drop while first login request is stuck pending, then coming back online
    act(() => {
      Object.defineProperty(navigator, 'onLine', { writable: true, value: false });
      window.dispatchEvent(new Event('offline'));
    });

    expect(screen.getByRole('alert')).toHaveTextContent(/No internet connection/i);
    expect(submitBtn).not.toBeDisabled();

    act(() => {
      Object.defineProperty(navigator, 'onLine', { writable: true, value: true });
      window.dispatchEvent(new Event('online'));
    });

    // Even before the orphaned first request resolves, user can log in immediately without refreshing
    await act(async () => {
      fireEvent.click(submitBtn);
    });

    await waitFor(() => {
      expect(router.state.location.pathname).toBe('/dashboard');
    });
    expect(loginSpy).toHaveBeenCalledTimes(2);
    expect(useAuthStore.getState().accessToken).toBe('recovered-access-token');

    // Late rejection from orphaned first promise must not overwrite the recovered active session
    await act(async () => {
      resolveFirst(Promise.reject(new TimeoutError('Stale abort')));
      await Promise.resolve();
    });
    expect(useAuthStore.getState().isAuthenticated).toBe(true);
    expect(useAuthStore.getState().accessToken).toBe('recovered-access-token');
  });

  it('3. Invalid credentials display exact error, clear password, do not auto-retry, and start no timer', async () => {
    const loginSpy = vi
      .spyOn(authRepository, 'login')
      .mockRejectedValueOnce(new UnauthorizedError('Invalid credentials', 'req-401-abc'));

    renderPortal(['/auth/login']);

    const emailInput = await screen.findByPlaceholderText('name@sevanest.internal', {}, { timeout: 4000 });
    const passInput = screen.getByPlaceholderText('Enter password') as HTMLInputElement;
    fireEvent.change(emailInput, { target: { value: 'sevanest@admin.in' } });
    fireEvent.change(passInput, { target: { value: 'WrongPassword123' } });

    const submitBtn = screen.getByRole('button', { name: /^Sign In$/i });
    await act(async () => {
      fireEvent.click(submitBtn);
    });

    expect(loginSpy).toHaveBeenCalledTimes(1);
    expect(screen.getByRole('alert')).toHaveTextContent('Invalid email id or password');
    expect(passInput.value).toBe('');
    expect(submitBtn).not.toBeDisabled();
    expect(screen.queryByText(/Wait \d+s/i)).not.toBeInTheDocument();
  });

  it('4. Network/timeout/5xx errors show unavailable message with zero rate-limit timer and allow immediate retry', async () => {
    // Verify normalizer isolates NetworkError/TimeoutError/proxy 502 even if message text contains "cloudflare" or "timeout"
    const networkWithProxyText = new NetworkError('Unable to reach cloudflare origin gateway');
    const normNet = normalizeAuthError(networkWithProxyText);
    expect(normNet.errorCode).toBe('BACKEND_UNAVAILABLE');
    expect(normNet.cooldownSeconds).toBe(0);
    expect(normNet.isRetryable).toBe(true);

    const normTimeout = normalizeAuthError(new TimeoutError('Request timed out'));
    expect(normTimeout.errorCode).toBe('BACKEND_UNAVAILABLE');
    expect(normTimeout.cooldownSeconds).toBe(0);

    const normServer = normalizeAuthError(new ServerFailureError('Gateway error cloudflare origin 502'));
    expect(normServer.errorCode).toBe('BACKEND_UNAVAILABLE');
    expect(normServer.cooldownSeconds).toBe(0);

    const loginSpy = vi
      .spyOn(authRepository, 'login')
      .mockRejectedValueOnce(new NetworkError('Network Error'))
      .mockResolvedValueOnce({
        accessToken: 'jwt-after-network',
        refreshToken: 'refresh-after-network',
        user: {
          id: 'adm-001',
          name: 'Super Admin',
          email: 'sevanest@admin.in',
          role: 'SUPER_ADMIN',
          permissions: ['*'],
        },
      });

    const { router } = renderPortal(['/auth/login']);
    const emailInput = await screen.findByPlaceholderText('name@sevanest.internal', {}, { timeout: 4000 });
    const passInput = screen.getByPlaceholderText('Enter password');
    fireEvent.change(emailInput, { target: { value: 'sevanest@admin.in' } });
    fireEvent.change(passInput, { target: { value: 'Sevanest@2026' } });

    await act(async () => {
      fireEvent.click(screen.getByRole('button', { name: /^Sign In$/i }));
    });

    expect(screen.getByRole('alert')).toHaveTextContent('Authentication service is temporarily unavailable. Please try again later.');
    expect(screen.queryByText(/Wait \d+s/i)).not.toBeInTheDocument();
    const retryBtn = screen.getByRole('button', { name: /Retry Sign In Now/i });
    expect(retryBtn).not.toBeDisabled();

    await act(async () => {
      fireEvent.click(retryBtn);
    });

    await waitFor(() => {
      expect(router.state.location.pathname).toBe('/dashboard');
    });
    expect(loginSpy).toHaveBeenCalledTimes(2);
  });

  it('5. Genuine HTTP 429 respects Retry-After/X-RateLimit-Reset countdown without artificial bypass or fake 60s defaults', async () => {
    vi.useFakeTimers();
    const nowSec = Math.floor(Date.now() / 1000);

    // Parses Unix epoch X-RateLimit-Reset accurately (not raw 10-digit epoch seconds)
    expect(parseRetryAfterSeconds({ 'x-ratelimit-reset': String(nowSec + 15) })).toBe(15);

    // Cloudflare 429 challenge without Retry-After must not invent 60s in errorMapper
    const cf429NoRetryAfter = mapHttpErrorToDomainError({
      isAxiosError: true,
      response: {
        status: 429,
        headers: { 'cf-mitigated': 'challenge' },
        data: '<html><title>Just a moment...</title></html>',
      },
    });
    expect(cf429NoRetryAfter).toBeInstanceOf(RateLimitExceededError);
    expect((cf429NoRetryAfter as RateLimitExceededError).retryAfterSeconds).toBeUndefined();

    // Backend 429 whose text says "temporarily unavailable" must still classify as rate limit with Retry-After
    const axios429 = {
      isAxiosError: true,
      response: {
        status: 429,
        headers: { 'retry-after': '4' },
        data: { code: 'RATE_LIMIT_EXCEEDED', message: 'Service temporarily unavailable due to rate limit' },
      },
    };
    const mapped429 = mapHttpErrorToDomainError(axios429);
    const norm429 = normalizeAuthError(mapped429);
    expect(norm429.cooldownSeconds).toBe(4);
    expect(norm429.errorCode).toBe('RATE_LIMIT_EXCEEDED');

    const loginSpy = vi
      .spyOn(authRepository, 'login')
      .mockRejectedValueOnce(mapped429)
      .mockResolvedValueOnce({
        accessToken: 'after-cooldown-token',
        refreshToken: 'after-cooldown-refresh',
        user: { id: 'adm-001', name: 'Super Admin', email: 'sevanest@admin.in', role: 'SUPER_ADMIN', permissions: ['*'] },
      });

    renderPortal(['/auth/login']);

    const emailInput = screen.getByPlaceholderText('name@sevanest.internal');
    const passInput = screen.getByPlaceholderText('Enter password');
    fireEvent.change(emailInput, { target: { value: 'sevanest@admin.in' } });
    fireEvent.change(passInput, { target: { value: 'Sevanest@2026' } });

    const submitBtn = screen.getByRole('button', { name: /^Sign In$/i });
    await act(async () => {
      fireEvent.click(submitBtn);
    });

    expect(screen.getByText('Wait 4s to Sign In')).toBeInTheDocument();
    expect(submitBtn).toBeDisabled();

    // Typing into email/password must NOT bypass the active backend 429 cooldown
    fireEvent.change(emailInput, { target: { value: 'sevanest2@admin.in' } });
    expect(screen.getByText('Wait 4s to Sign In')).toBeInTheDocument();
    expect(submitBtn).toBeDisabled();

    act(() => {
      vi.advanceTimersByTime(4000);
    });

    expect(submitBtn).not.toBeDisabled();
    expect(screen.getByText('Sign In')).toBeInTheDocument();

    fireEvent.change(emailInput, { target: { value: 'sevanest@admin.in' } });
    await act(async () => {
      fireEvent.click(submitBtn);
    });

    expect(loginSpy).toHaveBeenCalledTimes(2);
    expect(useAuthStore.getState().isAuthenticated).toBe(true);
  });

  it('6. RealAuthRepository /users/me fallback during login skips refresh interceptor so stale refresh tokens cannot clobber login', async () => {
    window.sessionStorage.setItem('sevanest_refresh_token', 'stale-old-refresh-token');
    const repo = new RealAuthRepository();

    vi.spyOn(httpClient, 'post').mockResolvedValueOnce({
      data: {
        data: {
          tokens: {
            accessToken: 'brand-new-access-token',
            refreshToken: 'brand-new-refresh-token',
          },
        },
      },
    });

    const getSpy = vi.spyOn(httpClient, 'get').mockResolvedValueOnce({
      data: {
        id: 'adm-ops',
        email: 'operations.manager@sevanest.example.com',
        name: 'Operations Manager',
        role: 'OPERATIONS_ADMIN',
      },
    });

    const result = await repo.login({
      email: 'operations.manager@sevanest.example.com',
      password: 'Operations@2026',
    });

    expect(result.accessToken).toBe('brand-new-access-token');
    expect(result.refreshToken).toBe('brand-new-refresh-token');
    expect(getSpy).toHaveBeenCalledWith('/users/me', expect.objectContaining({
      _skipAuthRefresh: true,
      headers: { Authorization: 'Bearer brand-new-access-token' },
    }));

    // Verify response interceptor honors _skipAuthRefresh on 401 without calling clearSession or refresh
    const clearSpy = vi.spyOn(useAuthStore.getState(), 'clearSession');
    const resHandler = (httpClient.interceptors.response as unknown as {
      handlers: Array<{ rejected: (err: unknown) => Promise<unknown> }>;
    }).handlers[0].rejected;

    await expect(
      resHandler({
        isAxiosError: true,
        config: { url: '/users/me', _skipAuthRefresh: true },
        response: { status: 401, data: { message: 'Unauthorized' } },
      })
    ).rejects.toThrow(UnauthorizedError);
    expect(clearSpy).not.toHaveBeenCalled();
  });

  it('7. Page refresh restores authenticated session cleanly even on /auth/login or protected routes without wiping token', async () => {
    window.sessionStorage.setItem('sevanest_refresh_token', 'refresh-oper-1720000000');
    useAuthStore.setState({
      isInitialized: false,
      isRestoring: true,
      isAuthenticated: false,
      user: null,
      accessToken: null,
      refreshToken: 'refresh-oper-1720000000',
    });

    const logoutSpy = vi.spyOn(authRepository, 'logout');
    const refreshSpy = vi.spyOn(authRepository, 'refreshToken');

    // Simulates refreshing while URL is /auth/login: PublicLayout waits on restoration instead of letting SignInPage wipe the session
    const { router } = renderPortal(['/auth/login']);

    await waitFor(() => {
      expect(useAuthStore.getState().isAuthenticated).toBe(true);
    }, { timeout: 4000 });

    await waitFor(() => {
      expect(router.state.location.pathname).toBe('/dashboard');
    }, { timeout: 4000 });

    expect(refreshSpy).toHaveBeenCalledTimes(1);
    expect(logoutSpy).not.toHaveBeenCalled();
    expect(useAuthStore.getState().user?.role).toBe('OPERATIONS_ADMIN');
  });

  it('8. Expired or invalid refresh tokens clear storage and redirect to login cleanly without infinite loops', async () => {
    window.sessionStorage.setItem('sevanest_refresh_token', 'expired-refresh-xyz');
    useAuthStore.setState({
      isInitialized: false,
      isRestoring: true,
      isAuthenticated: false,
      user: null,
      accessToken: null,
      refreshToken: 'expired-refresh-xyz',
    });

    const { router } = renderPortal(['/workers']);

    await waitFor(() => {
      expect(router.state.location.pathname).toBe('/auth/login');
    }, { timeout: 4000 });

    expect(useAuthStore.getState().isAuthenticated).toBe(false);
    expect(window.sessionStorage.getItem('sevanest_refresh_token')).toBeNull();
    expect(await screen.findByText('Staff Sign In', {}, { timeout: 4000 })).toBeInTheDocument();
  });

  it('9. Preserves role-based navigation and dashboard rendering across all supported admin roles', async () => {
    const roleCases = [
      {
        email: 'sevanest@admin.in',
        password: 'Sevanest@2026',
        role: 'SUPER_ADMIN' as const,
        permissions: ['*'],
        heading: /Super Admin Executive Console/i,
      },
      {
        email: 'operations.manager@sevanest.example.com',
        password: 'Operations@2026',
        role: 'OPERATIONS_ADMIN' as const,
        permissions: ['alert.view', 'booking.view'],
        heading: /Operations Command Console/i,
      },
      {
        email: 'verification.executive@sevanest.example.com',
        password: 'Verification@2026',
        role: 'VERIFICATION_EXECUTIVE' as const,
        permissions: ['alert.view', 'worker.view', 'verification.review', 'verification.decide', 'verification.document.view'],
        heading: /Trust & Verification Console/i,
      },
      {
        email: 'support.executive@sevanest.example.com',
        password: 'Support@2026',
        role: 'SUPPORT_EXECUTIVE' as const,
        permissions: ['support.view', 'support.manage'],
        heading: /^Dashboard$/i,
      },
    ];

    for (const tc of roleCases) {
      useAuthStore.getState().clearSession(false);
      window.sessionStorage.clear();

      vi.spyOn(authRepository, 'login').mockResolvedValueOnce({
        accessToken: `token-${tc.role}`,
        refreshToken: `refresh-${tc.role}`,
        user: {
          id: `id-${tc.role}`,
          name: tc.role,
          email: tc.email,
          role: tc.role,
          permissions: tc.permissions,
        },
      });

      const { unmount, router } = renderPortal(['/auth/login']);
      fireEvent.change(await screen.findByPlaceholderText('name@sevanest.internal', {}, { timeout: 4000 }), {
        target: { value: tc.email },
      });
      fireEvent.change(screen.getByPlaceholderText('Enter password'), {
        target: { value: tc.password },
      });
      await act(async () => {
        fireEvent.click(screen.getByRole('button', { name: /^Sign In$/i }));
      });

      await waitFor(() => {
        expect(router.state.location.pathname).toBe('/dashboard');
      });
      expect(await screen.findByRole('heading', { name: tc.heading }, { timeout: 4000 })).toBeInTheDocument();
      unmount();
    }
  });

  it('10. Auth initialization in StrictMode causes zero login/users/me/unauthenticated-logout calls and cleans up listeners', async () => {
    // Stale refresh token with no access token must NOT fire unauthenticated POST /auth/logout
    window.sessionStorage.setItem('sevanest_refresh_token', 'stale-refresh-only');
    useAuthStore.setState({
      isInitialized: true,
      isRestoring: false,
      isAuthenticated: false,
      user: null,
      accessToken: null,
      refreshToken: 'stale-refresh-only',
    });

    const loginSpy = vi.spyOn(authRepository, 'login');
    const logoutSpy = vi.spyOn(authRepository, 'logout');
    const getSpy = vi.spyOn(httpClient, 'get');
    const removeListenerSpy = vi.spyOn(window, 'removeEventListener');

    const { unmount } = renderPortal(['/auth/login'], true);

    expect(await screen.findByText('Staff Sign In', {}, { timeout: 4000 })).toBeInTheDocument();
    expect(loginSpy).not.toHaveBeenCalled();
    expect(logoutSpy).not.toHaveBeenCalled();
    expect(getSpy).not.toHaveBeenCalled();
    expect(window.sessionStorage.getItem('sevanest_refresh_token')).toBeNull();

    unmount();
    expect(removeListenerSpy).toHaveBeenCalledWith('offline', expect.any(Function));
    expect(removeListenerSpy).toHaveBeenCalledWith('online', expect.any(Function));
  });
});
