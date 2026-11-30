import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';
import { render, screen, fireEvent, waitFor, act } from '@testing-library/react';
import { MemoryRouter, Routes, Route } from 'react-router-dom';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { SignInPage } from '../features/auth/presentation/SignInPage';
import { authRepository } from '../features/auth/data/authRepository';
import { useAuthStore } from '../core/auth/authStore';
import {
  UnauthorizedError,
  TimeoutError,
} from '../core/errors/DomainError';
import { NotificationBell } from '../features/notifications/presentation/NotificationBell';
import { notificationRepository } from '../features/notifications/data/notificationRepository';
import { TIMEOUT_TIERS } from '../core/api/timeoutConfig';

describe('SevaNest Admin Portal — Auth Loading & Performance Audit', () => {
  let queryClient: QueryClient;
  const originalOnLine = navigator.onLine;

  beforeEach(() => {
    vi.restoreAllMocks();
    useAuthStore.getState().clearSession(false);
    window.localStorage.clear();
    window.sessionStorage.clear();
    queryClient = new QueryClient({
      defaultOptions: {
        queries: { retry: false, gcTime: 0 },
      },
    });
    Object.defineProperty(navigator, 'onLine', {
      writable: true,
      value: true,
    });
  });

  afterEach(() => {
    Object.defineProperty(navigator, 'onLine', {
      writable: true,
      value: originalOnLine,
    });
  });

  describe('1. Rotating Spinner & Loading State Presentation', () => {
    it('renders a smooth circular rotating spinner centered with "Authenticating..." while in-flight', async () => {
      let resolveLogin: (val: unknown) => void;
      const slowLoginPromise = new Promise((resolve) => {
        resolveLogin = resolve;
      });

      vi.spyOn(authRepository, 'login').mockImplementation(() => slowLoginPromise as never);

      render(
        <QueryClientProvider client={queryClient}>
          <MemoryRouter initialEntries={['/auth/login']}>
            <Routes>
              <Route path="/auth/login" element={<SignInPage />} />
            </Routes>
          </MemoryRouter>
        </QueryClientProvider>
      );

      fireEvent.change(screen.getByLabelText(/Admin Email Address/i), {
        target: { value: 'sevanest@admin.in' },
      });
      fireEvent.change(screen.getByLabelText(/Password \*/i), {
        target: { value: 'Sevanest@2026' },
      });

      const submitBtn = screen.getByRole('button', { name: /^Sign In$/i });
      fireEvent.click(submitBtn);

      await waitFor(() => {
        expect(submitBtn).toBeDisabled();
        expect(screen.getByText('Authenticating...')).toBeInTheDocument();
      });

      // The spinner should be present inside the button with animate-spin class
      const spinner = submitBtn.querySelector('svg.animate-spin');
      expect(spinner).toBeInTheDocument();
      expect(spinner).toHaveAttribute('aria-hidden', 'true');

      // Clean up in-flight promise
      act(() => {
        resolveLogin!({
          accessToken: 'jwt-123',
          user: { id: 'adm-001', role: 'SUPER_ADMIN', permissions: ['*'], name: 'Super Admin', email: 'sevanest@admin.in' },
        });
      });
    });

    it('enforces a safe, finite client timeout of 30 seconds for login requests', () => {
      expect(TIMEOUT_TIERS.AUTH_LOGIN).toBe(30_000);
      expect(TIMEOUT_TIERS.AUTH_LOGIN).toBeGreaterThan(0);
    });
  });

  describe('2. Immediate Termination of Loading State on Errors', () => {
    it('stops loading immediately on 401 Unauthorized, displays error, and allows immediate retry', async () => {
      vi.spyOn(authRepository, 'login').mockRejectedValueOnce(
        new UnauthorizedError('Invalid credentials')
      );

      render(
        <QueryClientProvider client={queryClient}>
          <MemoryRouter initialEntries={['/auth/login']}>
            <Routes>
              <Route path="/auth/login" element={<SignInPage />} />
            </Routes>
          </MemoryRouter>
        </QueryClientProvider>
      );

      fireEvent.change(screen.getByLabelText(/Admin Email Address/i), {
        target: { value: 'sevanest@admin.in' },
      });
      fireEvent.change(screen.getByLabelText(/Password \*/i), {
        target: { value: 'wrongpass' },
      });

      const submitBtn = screen.getByRole('button', { name: /^Sign In$/i });
      await act(async () => {
        fireEvent.click(submitBtn);
      });

      // Loading state must be completely cleared
      expect(screen.queryByText('Authenticating...')).not.toBeInTheDocument();
      expect(submitBtn).not.toBeDisabled();
      expect(screen.getByRole('alert')).toHaveTextContent('Invalid email id or password');
    });

    it('stops loading immediately on server 500 / timeout error and presents immediate retry option', async () => {
      vi.spyOn(authRepository, 'login').mockRejectedValueOnce(
        new TimeoutError('Request timed out')
      );

      render(
        <QueryClientProvider client={queryClient}>
          <MemoryRouter initialEntries={['/auth/login']}>
            <Routes>
              <Route path="/auth/login" element={<SignInPage />} />
            </Routes>
          </MemoryRouter>
        </QueryClientProvider>
      );

      fireEvent.change(screen.getByLabelText(/Admin Email Address/i), {
        target: { value: 'sevanest@admin.in' },
      });
      fireEvent.change(screen.getByLabelText(/Password \*/i), {
        target: { value: 'Sevanest@2026' },
      });

      const submitBtn = screen.getByRole('button', { name: /^Sign In$/i });
      await act(async () => {
        fireEvent.click(submitBtn);
      });

      expect(screen.queryByText('Authenticating...')).not.toBeInTheDocument();
      expect(submitBtn).not.toBeDisabled();
      expect(screen.getByRole('alert')).toHaveTextContent(
        'Authentication service is temporarily unavailable. Please try again later.'
      );
      // Retry button is available for immediate re-attempt
      const retryBtn = screen.getByRole('button', { name: /Retry Sign In Now/i });
      expect(retryBtn).toBeInTheDocument();
      expect(retryBtn).not.toBeDisabled();
    });

    it('stops loading immediately when network is offline', async () => {
      Object.defineProperty(navigator, 'onLine', { writable: true, value: false });

      render(
        <QueryClientProvider client={queryClient}>
          <MemoryRouter initialEntries={['/auth/login']}>
            <Routes>
              <Route path="/auth/login" element={<SignInPage />} />
            </Routes>
          </MemoryRouter>
        </QueryClientProvider>
      );

      fireEvent.change(screen.getByLabelText(/Admin Email Address/i), {
        target: { value: 'sevanest@admin.in' },
      });
      fireEvent.change(screen.getByLabelText(/Password \*/i), {
        target: { value: 'Sevanest@2026' },
      });

      const submitBtn = screen.getByRole('button', { name: /^Sign In$/i });
      await act(async () => {
        fireEvent.click(submitBtn);
      });

      expect(screen.queryByText('Authenticating...')).not.toBeInTheDocument();
      expect(screen.getByRole('alert')).toHaveTextContent('No internet connection');
    });
  });

  describe('3. Multi-Role Authentication & Redirection', () => {
    const rolesToTest = [
      {
        title: 'Super Admin',
        email: 'sevanest@admin.in',
        password: 'Sevanest@2026',
        role: 'SUPER_ADMIN' as const,
        permissions: ['*'],
      },
      {
        title: 'Operations Admin',
        email: 'operations.manager@sevanest.example.com',
        password: 'Operations@2026',
        role: 'OPERATIONS_ADMIN' as const,
        permissions: ['dashboard.view', 'customer.view', 'worker.view'],
      },
      {
        title: 'Verification Executive',
        email: 'verification.executive@sevanest.example.com',
        password: 'Verification@2026',
        role: 'VERIFICATION_EXECUTIVE' as const,
        permissions: ['verification.review', 'verification.decide'],
      },
      {
        title: 'Support Executive',
        email: 'support.executive@sevanest.example.com',
        password: 'Support@2026',
        role: 'SUPPORT_EXECUTIVE' as const,
        permissions: ['support.view', 'support.manage'],
      },
    ];

    rolesToTest.forEach(({ title, email, password, role, permissions }) => {
      it(`authenticates ${title} and transitions to /dashboard without getting stuck`, async () => {
        vi.spyOn(authRepository, 'login').mockResolvedValueOnce({
          accessToken: `token-${role}`,
          refreshToken: `refresh-${role}`,
          user: {
            id: `user-${role}`,
            name: `${title} User`,
            email,
            role,
            permissions,
          },
        });

        render(
          <QueryClientProvider client={queryClient}>
            <MemoryRouter initialEntries={['/auth/login']}>
              <Routes>
                <Route path="/auth/login" element={<SignInPage />} />
                <Route path="/dashboard" element={<div data-testid="dashboard-screen">Dashboard for {title}</div>} />
              </Routes>
            </MemoryRouter>
          </QueryClientProvider>
        );

        fireEvent.change(screen.getByLabelText(/Admin Email Address/i), {
          target: { value: email },
        });
        fireEvent.change(screen.getByLabelText(/Password \*/i), {
          target: { value: password },
        });

        const submitBtn = screen.getByRole('button', { name: /^Sign In$/i });
        await act(async () => {
          fireEvent.click(submitBtn);
        });

        await waitFor(() => {
          expect(screen.getByTestId('dashboard-screen')).toBeInTheDocument();
        });

        expect(useAuthStore.getState().isAuthenticated).toBe(true);
        expect(useAuthStore.getState().user?.role).toBe(role);
      });
    });
  });

  describe('4. Post-Login Network Optimization', () => {
    it('defers fetching notifications list until bell dropdown is opened', async () => {
      const unreadCountSpy = vi.spyOn(notificationRepository, 'getUnreadCount').mockResolvedValue(2);
      const getNotificationsSpy = vi.spyOn(notificationRepository, 'getNotifications').mockResolvedValue({
        items: [],
        total: 0,
        unreadCount: 2,
      });

      useAuthStore.getState().setSession(
        {
          id: 'user-001',
          name: 'Super Admin',
          email: 'sevanest@admin.in',
          role: 'SUPER_ADMIN',
          permissions: ['*'],
        },
        'token-123'
      );

      render(
        <QueryClientProvider client={queryClient}>
          <MemoryRouter>
            <NotificationBell />
          </MemoryRouter>
        </QueryClientProvider>
      );

      // Unread count is fetched for header badge
      await waitFor(() => {
        expect(unreadCountSpy).toHaveBeenCalled();
      });

      // Full notifications list is deferred while bell panel is closed
      expect(getNotificationsSpy).not.toHaveBeenCalled();

      // Open the bell dropdown
      const bellButton = screen.getByRole('button', { name: /notifications/i });
      await act(async () => {
        fireEvent.click(bellButton);
      });

      // Now the list is fetched on-demand
      await waitFor(() => {
        expect(getNotificationsSpy).toHaveBeenCalledTimes(1);
      });
    });
  });
});
