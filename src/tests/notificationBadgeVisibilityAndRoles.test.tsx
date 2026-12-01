/* global Response */
import { describe, it, expect, beforeEach, afterEach, vi } from 'vitest';
import { render, screen, waitFor, fireEvent, act } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { MemoryRouter, RouterProvider, createMemoryRouter } from 'react-router-dom';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { routes } from '../app/router/routes';
import { useAuthStore } from '../core/auth/authStore';
import { NotificationBell } from '../features/notifications/presentation/NotificationBell';
import { formatNotificationBadgeCount } from '../features/notifications/domain/types';
import {
  notificationRepository,
  RealNotificationRepository,
} from '../features/notifications/data/notificationRepository';
import { authRepository } from '../features/auth/data/authRepository';
import { httpClient } from '../core/api/httpClient';
import { restoreSession, resetSessionRestorationState } from '../core/auth/sessionRestoration';
import { resetRefreshCoordinator } from '../core/auth/tokenRefreshCoordinator';
import { clearPopStateNavigation } from '../app/router/popstateTracker';
import { useSessionSecurityStore } from '../core/auth/sessionSecurityStore';
import { AdminRole } from '../core/auth/authTypes';

function renderBell(customQueryClient?: QueryClient) {
  const queryClient =
    customQueryClient ||
    new QueryClient({
      defaultOptions: {
        queries: { retry: false, gcTime: 0 },
      },
    });

  const view = render(
    <QueryClientProvider client={queryClient}>
      <MemoryRouter>
        <NotificationBell />
      </MemoryRouter>
    </QueryClientProvider>
  );

  return { ...view, queryClient };
}

function renderPortalApp(initialEntry = '/auth/login') {
  const queryClient = new QueryClient({
    defaultOptions: {
      queries: { retry: false, gcTime: 0 },
    },
  });

  const router = createMemoryRouter(routes, {
    initialEntries: [initialEntry],
  });

  return {
    ...render(
      <QueryClientProvider client={queryClient}>
        <RouterProvider router={router} />
      </QueryClientProvider>
    ),
    router,
    queryClient,
  };
}

describe('Notification Badge Visibility, Contrast, Boundaries & Role-Wise Counts', () => {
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
    vi.useRealTimers();
    vi.restoreAllMocks();
  });

  describe('1. Badge Contrast, Positioning, Accessibility & Boundary Formatting', () => {
    it('formats 0 (empty), 1..99 exact counts, and 99+ above 99', () => {
      expect(formatNotificationBadgeCount(0)).toBe('');
      expect(formatNotificationBadgeCount(-3)).toBe('');
      expect(formatNotificationBadgeCount(1)).toBe('1');
      expect(formatNotificationBadgeCount(9)).toBe('9');
      expect(formatNotificationBadgeCount(10)).toBe('10');
      expect(formatNotificationBadgeCount(19)).toBe('19');
      expect(formatNotificationBadgeCount(99)).toBe('99');
      expect(formatNotificationBadgeCount(100)).toBe('99+');
      expect(formatNotificationBadgeCount(245)).toBe('99+');
    });

    it.each([
      { count: 1, expected: '1' },
      { count: 9, expected: '9' },
      { count: 10, expected: '10' },
      { count: 99, expected: '99' },
      { count: 100, expected: '99+' },
      { count: 250, expected: '99+' },
    ])(
      'renders high-contrast visible top-right badge "$expected" for unread count $count',
      async ({ count, expected }) => {
        vi.spyOn(notificationRepository, 'getUnreadCount').mockResolvedValueOnce(count);

        useAuthStore.getState().setSession(
          {
            id: 'super-admin-1',
            name: 'Super Admin',
            email: 'sevanest@admin.in',
            role: 'SUPER_ADMIN',
            permissions: ['*'],
          },
          'token-super'
        );

        renderBell();

        const badge = await screen.findByTestId('notification-badge');
        expect(badge).toHaveTextContent(expected);

        const bellBtn = screen.getByTestId('notification-bell-button');
        expect(bellBtn).toHaveAttribute('aria-label', `Notifications (${count} unread)`);
        expect(bellBtn).toHaveStyle({ position: 'relative', overflow: 'visible' });
        expect(badge).toHaveStyle({
          position: 'absolute',
          top: '-5px',
          right: '-5px',
          backgroundColor: 'var(--color-error, #dc2626)',
          color: '#ffffff',
          fontWeight: '700',
        });
      }
    );

    it('hides the badge completely when unread count is 0 and preserves accessible label', async () => {
      vi.spyOn(notificationRepository, 'getUnreadCount').mockResolvedValueOnce(0);

      useAuthStore.getState().setSession(
        {
          id: 'verif-exec-1',
          name: 'Verification Executive',
          email: 'verification.executive@sevanest.example.com',
          role: 'VERIFICATION_EXECUTIVE',
          permissions: ['verification.review', 'worker.view', 'alert.view'],
        },
        'token-verif'
      );

      renderBell();

      const bellBtn = await screen.findByTestId('notification-bell-button');
      await waitFor(() => {
        expect(bellBtn).toHaveAttribute('aria-label', 'Notifications');
      });
      expect(screen.queryByTestId('notification-badge')).not.toBeInTheDocument();
    });
  });

  describe('2. Role-Wise Unread Counts Across All 4 Provisioned Roles', () => {
    const roleCounts: Array<{ role: AdminRole; email: string; permissions: string[]; count: number }> = [
      { role: 'SUPER_ADMIN', email: 'sevanest@admin.in', permissions: ['alert.view', 'admin.manage_users'], count: 19 },
      { role: 'OPERATIONS_ADMIN', email: 'operations.manager@sevanest.example.com', permissions: ['alert.view', 'booking.view'], count: 1 },
      { role: 'VERIFICATION_EXECUTIVE', email: 'verification.executive@sevanest.example.com', permissions: ['verification.review', 'alert.view'], count: 5 },
      { role: 'SUPPORT_EXECUTIVE', email: 'support.executive@sevanest.example.com', permissions: ['support.view', 'support.manage'], count: 12 },
    ];

    it.each(roleCounts)(
      '$role displays its own authorized unread count ($count) immediately after login without refresh',
      async ({ role, email, permissions, count }) => {
        const user = userEvent.setup();
        vi.spyOn(authRepository, 'login').mockResolvedValueOnce({
          accessToken: `jwt-${role}`,
          refreshToken: `rt-${role}`,
          user: {
            id: `id-${role}`,
            name: role,
            email,
            role,
            permissions,
          },
        });
        const countSpy = vi.spyOn(notificationRepository, 'getUnreadCount').mockResolvedValue(count);

        const { router } = renderPortalApp('/auth/login');

        await user.type(await screen.findByPlaceholderText('name@sevanest.internal', {}, { timeout: 4000 }), email);
        await user.type(screen.getByPlaceholderText('Enter password'), 'Password@2026');
        await user.click(screen.getByRole('button', { name: /^Sign In$/i }));

        await waitFor(() => {
          expect(router.state.location.pathname).toBe('/dashboard');
        });

        const badge = await screen.findByTestId('notification-badge', {}, { timeout: 5000 });
        expect(badge).toHaveTextContent(String(count));
        expect(countSpy).toHaveBeenCalled();
      }
    );

    it('displays accurate unread count after simulated browser refresh via restoreSession()', async () => {
      window.sessionStorage.setItem('sevanest_refresh_token', 'valid-rt-ops');
      vi.spyOn(authRepository, 'refreshToken').mockResolvedValueOnce({
        accessToken: 'refreshed-jwt-ops',
        refreshToken: 'valid-rt-ops-2',
        user: {
          id: 'ops-id',
          name: 'Operations Admin',
          email: 'operations.manager@sevanest.example.com',
          role: 'OPERATIONS_ADMIN',
          permissions: ['alert.view'],
        },
      });
      vi.spyOn(notificationRepository, 'getUnreadCount').mockResolvedValue(7);

      const restored = await restoreSession();
      expect(restored).toBe(true);

      renderPortalApp('/dashboard');

      const badge = await screen.findByTestId('notification-badge', {}, { timeout: 5000 });
      expect(badge).toHaveTextContent('7');
    });
  });

  describe('3. Live Updates, Mark-as-Read, Account Switching & Unauthorized Isolation', () => {
    it('decrements unread count immediately when marking a notification read and hides badge on Mark all read', async () => {
      let backendCount = 3;
      vi.spyOn(notificationRepository, 'getUnreadCount').mockImplementation(async () => backendCount);
      vi.spyOn(notificationRepository, 'getNotifications').mockImplementation(async () => ({
        items: [
          {
            id: 'n-1',
            event: 'BOOKING_CANCELLED',
            title: 'Booking cancelled',
            body: 'Booking B-100 was cancelled.',
            category: 'BOOKING',
            route: null,
            readAt: backendCount < 3 ? new Date().toISOString() : null,
            createdAt: new Date().toISOString(),
            targetRoles: ['OPERATIONS_ADMIN'],
          },
        ],
        total: 1,
        unreadCount: backendCount,
      }));
      vi.spyOn(notificationRepository, 'markAsRead').mockImplementation(async () => {
        backendCount = Math.max(0, backendCount - 1);
      });
      vi.spyOn(notificationRepository, 'markAllAsRead').mockImplementation(async () => {
        backendCount = 0;
      });

      useAuthStore.getState().setSession(
        {
          id: 'ops-1',
          name: 'Ops Admin',
          email: 'operations.manager@sevanest.example.com',
          role: 'OPERATIONS_ADMIN',
          permissions: ['alert.view'],
        },
        'token-ops'
      );

      renderBell();

      const badge = await screen.findByTestId('notification-badge');
      expect(badge).toHaveTextContent('3');

      fireEvent.click(screen.getByTestId('notification-bell-button'));
      const item = await screen.findByTestId('notification-item-n-1');
      fireEvent.click(item);

      await waitFor(() => {
        expect(screen.getByTestId('notification-badge')).toHaveTextContent('2');
      });

      fireEvent.click(screen.getByTestId('notification-bell-button'));
      const markAllBtn = await screen.findByTestId('mark-all-read-button');
      fireEvent.click(markAllBtn);

      await waitFor(() => {
        expect(screen.queryByTestId('notification-badge')).not.toBeInTheDocument();
      });
    });

    it('updates badge count automatically when new notifications arrive during polling', async () => {
      vi.useFakeTimers({ shouldAdvanceTime: true });
      let count = 2;
      vi.spyOn(notificationRepository, 'getUnreadCount').mockImplementation(async () => count);

      useAuthStore.getState().setSession(
        {
          id: 'super-poll',
          name: 'Super Admin',
          email: 'sevanest@admin.in',
          role: 'SUPER_ADMIN',
          permissions: ['*'],
        },
        'token-super'
      );

      renderBell();

      await waitFor(() => {
        expect(screen.getByTestId('notification-badge')).toHaveTextContent('2');
      });

      count = 14;
      await act(async () => {
        await vi.advanceTimersByTimeAsync(31_000);
      });

      await waitFor(() => {
        expect(screen.getByTestId('notification-badge')).toHaveTextContent('14');
      });
    });

    it('never displays previous user count when switching accounts', async () => {
      let resolveUserB!: (val: number) => void;
      const getCountSpy = vi
        .spyOn(notificationRepository, 'getUnreadCount')
        .mockResolvedValueOnce(19)
        .mockImplementationOnce(() => new Promise<number>((resolve) => { resolveUserB = resolve; }));

      useAuthStore.getState().setSession(
        {
          id: 'super-user',
          name: 'Super Admin',
          email: 'sevanest@admin.in',
          role: 'SUPER_ADMIN',
          permissions: ['*'],
        },
        'token-super'
      );

      const { rerender, queryClient } = renderBell();
      expect(await screen.findByTestId('notification-badge')).toHaveTextContent('19');

      // Switch directly to Operations Admin while User B count request is still pending
      act(() => {
        useAuthStore.getState().clearSession(false);
        useAuthStore.getState().setSession(
          {
            id: 'ops-user',
            name: 'Operations Admin',
            email: 'operations.manager@sevanest.example.com',
            role: 'OPERATIONS_ADMIN',
            permissions: ['alert.view'],
          },
          'token-ops'
        );
      });

      rerender(
        <QueryClientProvider client={queryClient}>
          <MemoryRouter>
            <NotificationBell />
          </MemoryRouter>
        </QueryClientProvider>
      );

      // Must NOT show User A's count (19) as placeholder while User B's request is loading
      expect(screen.queryByText('19')).not.toBeInTheDocument();

      await act(async () => {
        resolveUserB(1);
        await Promise.resolve();
      });

      await waitFor(() => {
        expect(screen.getByTestId('notification-badge')).toHaveTextContent('1');
      });
      expect(getCountSpy).toHaveBeenCalledTimes(2);
    });

    it('does not render bell or call getUnreadCount when unauthenticated or missing accessToken', async () => {
      const getCountSpy = vi.spyOn(notificationRepository, 'getUnreadCount');

      useAuthStore.setState({
        user: {
          id: 'ghost-user',
          name: 'Ghost',
          email: 'ghost@sevanest.in',
          role: 'SUPER_ADMIN',
          permissions: ['*'],
        },
        accessToken: null,
        isAuthenticated: false,
      });

      renderBell();
      expect(screen.queryByTestId('notification-bell-button')).not.toBeInTheDocument();
      expect(getCountSpy).not.toHaveBeenCalled();
    });

    it('RealNotificationRepository.getUnreadCount parses { count, unread } and nested { data: { count } } shapes safely', async () => {
      const realRepo = new RealNotificationRepository();
      vi.spyOn(httpClient, 'get')
        .mockResolvedValueOnce({ data: { count: 19, unread: 19 } })
        .mockResolvedValueOnce({ data: { data: { unread: 4 } } })
        .mockResolvedValueOnce({ data: { count: -2 } });

      expect(await realRepo.getUnreadCount()).toBe(19);
      expect(await realRepo.getUnreadCount()).toBe(4);
      expect(await realRepo.getUnreadCount()).toBe(0);
    });
  });
});
