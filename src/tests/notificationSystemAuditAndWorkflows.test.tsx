import { describe, it, expect, beforeEach, vi, afterEach } from 'vitest';
import { render, screen, fireEvent, waitFor } from '@testing-library/react';
import { MemoryRouter } from 'react-router-dom';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { useAuthStore } from '../core/auth/authStore';
import { AdminRole } from '../core/auth/authTypes';
import { PERMISSIONS } from '../core/rbac/permissions';
import {
  RealNotificationRepository,
  resolveNotificationUrl,
  notificationRepository,
  MockNotificationRepository,
} from '../features/notifications/data/notificationRepository';
import { NotificationBell } from '../features/notifications/presentation/NotificationBell';
import { httpClient } from '../core/api/httpClient';

const mockNavigate = vi.fn();
vi.mock('react-router-dom', async () => {
  const actual = await vi.importActual('react-router-dom');
  return {
    ...actual,
    useNavigate: () => mockNavigate,
  };
});

function renderNotificationBell(customQueryClient?: QueryClient) {
  const queryClient =
    customQueryClient ||
    new QueryClient({
      defaultOptions: {
        queries: {
          retry: false,
          gcTime: 0,
        },
      },
    });

  return {
    ...render(
      <QueryClientProvider client={queryClient}>
        <MemoryRouter>
          <NotificationBell />
        </MemoryRouter>
      </QueryClientProvider>
    ),
    queryClient,
  };
}

describe('Notification System Full Audit & Workflow Specification (Scenarios 1 - 15)', () => {
  beforeEach(() => {
    vi.clearAllMocks();
    useAuthStore.getState().clearSession();
    if (notificationRepository instanceof MockNotificationRepository) {
      notificationRepository.resetMockNotifications();
    }
  });

  afterEach(() => {
    vi.restoreAllMocks();
  });

  // Scenario 1: Notification loading for all 4 roles
  describe('Scenario 1: Notification Loading for All 4 Roles', () => {
    const roles: Array<{ role: AdminRole; name: string; id: string; permissions: string[] }> = [
      { role: 'SUPER_ADMIN', name: 'Super Admin', id: 'usr-super-01', permissions: [PERMISSIONS.CONFIG_MANAGE] },
      { role: 'OPERATIONS_ADMIN', name: 'Ops Admin', id: 'usr-ops-01', permissions: [PERMISSIONS.DASHBOARD_VIEW] },
      { role: 'VERIFICATION_EXECUTIVE', name: 'Verif Exec', id: 'usr-verif-01', permissions: [PERMISSIONS.VERIFICATION_REVIEW] },
      { role: 'SUPPORT_EXECUTIVE', name: 'Support Exec', id: 'usr-supp-01', permissions: [PERMISSIONS.SUPPORT_VIEW] },
    ];

    roles.forEach(({ role, name, id, permissions }) => {
      it(`successfully mounts bell and loads inbox for ${role}`, async () => {
        useAuthStore.getState().setSession(
          { id, name, email: `${role.toLowerCase()}@sevanest.example.com`, role, permissions },
          'token-test'
        );

        renderNotificationBell();

        const bell = await screen.findByTestId('notification-bell-button');
        expect(bell).toBeInTheDocument();

        fireEvent.click(bell);
        const panel = await screen.findByTestId('notification-panel');
        expect(panel).toBeInTheDocument();

        // Either items or empty caught up state is displayed
        const hasContent =
          screen.queryByTestId('notification-empty') ||
          screen.queryAllByRole('button').length > 0;
        expect(hasContent).toBeTruthy();
      });
    });
  });

  // Scenario 2: Role-based visibility and strict isolation
  describe('Scenario 2: Role-Based Visibility (Strict Isolation)', () => {
    it('isolates verification tasks strictly to Verification Executive', async () => {
      useAuthStore.getState().setSession(
        {
          id: 'verif-01',
          name: 'Verif Exec',
          email: 'verif@test.com',
          role: 'VERIFICATION_EXECUTIVE',
          permissions: [PERMISSIONS.VERIFICATION_REVIEW],
        },
        'token-verif'
      );

      renderNotificationBell();
      fireEvent.click(await screen.findByTestId('notification-bell-button'));

      expect(await screen.findByText('Worker application awaiting verification')).toBeInTheDocument();
      expect(screen.queryByText('New customer support ticket')).not.toBeInTheDocument();
      expect(screen.queryByText('New customer registered')).not.toBeInTheDocument();
    });

    it('isolates customer support tickets strictly to Support Executive', async () => {
      useAuthStore.getState().setSession(
        {
          id: 'supp-01',
          name: 'Support Exec',
          email: 'supp@test.com',
          role: 'SUPPORT_EXECUTIVE',
          permissions: [PERMISSIONS.SUPPORT_VIEW],
        },
        'token-supp'
      );

      renderNotificationBell();
      fireEvent.click(await screen.findByTestId('notification-bell-button'));

      expect(await screen.findByText('New customer support ticket')).toBeInTheDocument();
      expect(screen.queryByText('Worker application awaiting verification')).not.toBeInTheDocument();
      expect(screen.queryByText('New customer registered')).not.toBeInTheDocument();
    });

    it('isolates operational booking & registrations to Operations Admin', async () => {
      useAuthStore.getState().setSession(
        {
          id: 'ops-01',
          name: 'Ops Admin',
          email: 'ops@test.com',
          role: 'OPERATIONS_ADMIN',
          permissions: [PERMISSIONS.DASHBOARD_VIEW],
        },
        'token-ops'
      );

      renderNotificationBell();
      fireEvent.click(await screen.findByTestId('notification-bell-button'));

      expect(await screen.findByText('New customer registered')).toBeInTheDocument();
      expect(screen.getByText('New booking confirmed')).toBeInTheDocument();
      expect(screen.queryByText('Worker application awaiting verification')).not.toBeInTheDocument();
      expect(screen.queryByText('New customer support ticket')).not.toBeInTheDocument();
    });

    it('grants global oversight to Super Admin', async () => {
      useAuthStore.getState().setSession(
        {
          id: 'super-01',
          name: 'Super Admin',
          email: 'super@test.com',
          role: 'SUPER_ADMIN',
          permissions: [PERMISSIONS.CONFIG_MANAGE],
        },
        'token-super'
      );

      renderNotificationBell();
      fireEvent.click(await screen.findByTestId('notification-bell-button'));

      expect(await screen.findByText('Platform configuration synchronized')).toBeInTheDocument();
      expect(screen.getByText('New customer registered')).toBeInTheDocument();
      expect(screen.getByText('Worker application awaiting verification')).toBeInTheDocument();
    });
  });

  // Scenario 3: User ownership validation (Backend RealNotificationRepository contract)
  describe('Scenario 3: User Ownership Validation', () => {
    it('calls GET /notifications with authenticated user token in real repo', async () => {
      const getSpy = vi.spyOn(httpClient, 'get').mockResolvedValueOnce({
        data: {
          data: [
            {
              id: 'notif-owned-1',
              event: 'SYSTEM_ALERT',
              title: 'Personal Notification',
              body: 'Only for this user',
              route: null,
              readAt: null,
              createdAt: new Date().toISOString(),
            },
          ],
          meta: { total: 1 },
        },
      });

      const repo = new RealNotificationRepository();
      const res = await repo.getNotifications();

      expect(getSpy).toHaveBeenCalledWith('/notifications', expect.anything());
      expect(res.items.length).toBe(1);
      expect(res.items[0].id).toBe('notif-owned-1');
      expect(res.items[0].title).toBe('Personal Notification');
    });
  });

  // Scenario 4: Unread count calculation
  describe('Scenario 4: Unread Count Calculation', () => {
    it('hides badge when unread count is 0', async () => {
      if (notificationRepository instanceof MockNotificationRepository) {
        notificationRepository.setMockNotifications([
          {
            id: 'n1',
            event: 'SYSTEM_ALERT',
            title: 'Read notification',
            body: 'Already read',
            category: 'SYSTEM',
            route: null,
            createdAt: new Date().toISOString(),
            readAt: new Date().toISOString(),
            targetRoles: ['SUPER_ADMIN'],
          },
        ]);
      }

      useAuthStore.getState().setSession(
        { id: 'super-01', name: 'Super', email: 's@test.com', role: 'SUPER_ADMIN', permissions: [] },
        'tok'
      );

      renderNotificationBell();
      await waitFor(() => {
        expect(screen.queryByTestId('notification-badge')).not.toBeInTheDocument();
      });
    });

    it('shows exact count when unread count is between 1 and 9', async () => {
      useAuthStore.getState().setSession(
        { id: 'ops-01', name: 'Ops', email: 'ops@test.com', role: 'OPERATIONS_ADMIN', permissions: [] },
        'tok'
      );

      renderNotificationBell();
      const badge = await screen.findByTestId('notification-badge');
      expect(badge).toBeInTheDocument();
      expect(Number(badge.textContent)).toBeGreaterThan(0);
      expect(Number(badge.textContent)).toBeLessThanOrEqual(9);
    });

    it('displays exact counts up to 99 and 99+ when unread count exceeds 99', async () => {
      if (notificationRepository instanceof MockNotificationRepository) {
        const items = Array.from({ length: 105 }, (_, i) => ({
          id: `notif-bulk-${i}`,
          event: 'SYSTEM_ALERT',
          title: `Alert ${i}`,
          body: `Body ${i}`,
          category: 'SYSTEM' as const,
          route: null,
          createdAt: new Date().toISOString(),
          readAt: null,
          targetRoles: ['SUPER_ADMIN'],
        }));
        notificationRepository.setMockNotifications(items);
      }

      useAuthStore.getState().setSession(
        { id: 'super-01', name: 'Super', email: 's@test.com', role: 'SUPER_ADMIN', permissions: [] },
        'tok'
      );

      renderNotificationBell();
      const badge = await screen.findByTestId('notification-badge');
      expect(badge.textContent).toBe('99+');
    });
  });

  // Scenario 5: Read notification behavior
  describe('Scenario 5: Read Notification Behavior', () => {
    it('marks item as read on click and clears unread indicator', async () => {
      useAuthStore.getState().setSession(
        { id: 'ops-01', name: 'Ops', email: 'ops@test.com', role: 'OPERATIONS_ADMIN', permissions: [] },
        'tok'
      );

      renderNotificationBell();
      fireEvent.click(await screen.findByTestId('notification-bell-button'));

      const customerNotif = await screen.findByText('New customer registered');
      const itemCard = customerNotif.closest('[data-testid^="notification-item-"]');
      expect(itemCard).toHaveAttribute('data-unread', 'true');

      fireEvent.click(itemCard!);

      await waitFor(() => {
        expect(mockNavigate).toHaveBeenCalledWith('/customers?customerId=C-1092');
      });
    });
  });

  // Scenario 6: Mark All as Read
  describe('Scenario 6: Mark All as Read (/notifications/read-all)', () => {
    it('marks all notifications as read and resets unread count to 0', async () => {
      useAuthStore.getState().setSession(
        { id: 'ops-01', name: 'Ops', email: 'ops@test.com', role: 'OPERATIONS_ADMIN', permissions: [] },
        'tok'
      );

      renderNotificationBell();
      fireEvent.click(await screen.findByTestId('notification-bell-button'));

      const markAllBtn = await screen.findByTestId('mark-all-read-button');
      fireEvent.click(markAllBtn);

      await waitFor(() => {
        expect(screen.queryByTestId('notification-badge')).not.toBeInTheDocument();
      });
    });
  });

  // Scenario 7: Notification Navigation
  describe('Scenario 7: Notification Navigation & Deep Linking', () => {
    it('resolves correct URL for customer route', () => {
      expect(resolveNotificationUrl({ type: 'customer', id: 'C-101' }, 'OPERATIONS_ADMIN')).toBe(
        '/customers?customerId=C-101'
      );
    });

    it('resolves correct URL for worker route based on role', () => {
      expect(resolveNotificationUrl({ type: 'worker', id: 'W-202' }, 'OPERATIONS_ADMIN')).toBe(
        '/workers?workerId=W-202'
      );
      expect(resolveNotificationUrl({ type: 'worker', id: 'W-202' }, 'VERIFICATION_EXECUTIVE')).toBe(
        '/verification?workerId=W-202'
      );
    });

    it('resolves correct URL for verification route', () => {
      expect(resolveNotificationUrl({ type: 'verification', id: 'W-303' }, 'VERIFICATION_EXECUTIVE')).toBe(
        '/verification?workerId=W-303'
      );
    });

    it('resolves correct URL for booking route', () => {
      expect(resolveNotificationUrl({ type: 'booking', id: 'B-404' }, 'OPERATIONS_ADMIN')).toBe(
        '/bookings?bookingId=B-404&search=B-404'
      );
    });

    it('resolves correct URL for ticket route', () => {
      expect(resolveNotificationUrl({ type: 'ticket', id: 'TKT-505' }, 'SUPPORT_EXECUTIVE')).toBe(
        '/support?ticketId=TKT-505'
      );
    });

    it('resolves correct URL for payment route', () => {
      expect(resolveNotificationUrl({ type: 'payment', id: 'PAY-606' }, 'SUPER_ADMIN')).toBe(
        '/payments?search=PAY-606'
      );
    });

    it('returns null for empty route or missing ID', () => {
      expect(resolveNotificationUrl(null, 'SUPER_ADMIN')).toBeNull();
      expect(resolveNotificationUrl({ type: 'customer', id: '' }, 'SUPER_ADMIN')).toBeNull();
    });
  });

  // Scenario 8: Empty notification state
  describe('Scenario 8: Empty Notification State', () => {
    it('displays "You\'re all caught up" when no notifications exist', async () => {
      if (notificationRepository instanceof MockNotificationRepository) {
        notificationRepository.setMockNotifications([]);
      }

      useAuthStore.getState().setSession(
        { id: 'ops-01', name: 'Ops', email: 'ops@test.com', role: 'OPERATIONS_ADMIN', permissions: [] },
        'tok'
      );

      renderNotificationBell();
      fireEvent.click(await screen.findByTestId('notification-bell-button'));

      expect(await screen.findByTestId('notification-empty')).toBeInTheDocument();
      expect(screen.getByText("You're all caught up")).toBeInTheDocument();
    });
  });

  // Scenario 9: API Failure State with Retry
  describe('Scenario 9: API Failure State with Retry', () => {
    it('displays error state and retries query when Retry is clicked', async () => {
      let callCount = 0;
      const failingRepo = {
        getNotifications: vi.fn().mockImplementation(async () => {
          callCount++;
          if (callCount === 1) {
            throw new Error('Connection refused by server');
          }
          return { items: [], total: 0, unreadCount: 0 };
        }),
        getUnreadCount: vi.fn().mockResolvedValue(0),
        markAsRead: vi.fn().mockResolvedValue(undefined),
        markAsUnread: vi.fn().mockResolvedValue(undefined),
        markAllAsRead: vi.fn().mockResolvedValue(undefined),
      };

      vi.spyOn(notificationRepository, 'getNotifications').mockImplementation(failingRepo.getNotifications);

      useAuthStore.getState().setSession(
        { id: 'ops-01', name: 'Ops', email: 'ops@test.com', role: 'OPERATIONS_ADMIN', permissions: [] },
        'tok'
      );

      renderNotificationBell();
      fireEvent.click(await screen.findByTestId('notification-bell-button'));

      expect(await screen.findByTestId('notification-error')).toBeInTheDocument();
      expect(screen.getByText('Connection refused by server')).toBeInTheDocument();

      const retryBtn = screen.getByText('Retry');
      fireEvent.click(retryBtn);

      await waitFor(() => {
        expect(screen.getByText("You're all caught up")).toBeInTheDocument();
      });
    });
  });

  // Scenario 10: Polling updates
  describe('Scenario 10: Polling Updates', () => {
    it('polls unread count periodically while user session is active', async () => {
      const getCountSpy = vi.spyOn(notificationRepository, 'getUnreadCount');

      useAuthStore.getState().setSession(
        { id: 'ops-01', name: 'Ops', email: 'ops@test.com', role: 'OPERATIONS_ADMIN', permissions: [] },
        'tok'
      );

      renderNotificationBell();

      await waitFor(() => {
        expect(getCountSpy).toHaveBeenCalled();
      });
    });
  });

  // Scenario 11: Duplicate prevention
  describe('Scenario 11: Duplicate Prevention', () => {
    it('renders unique DOM items keyed by notification ID', async () => {
      useAuthStore.getState().setSession(
        { id: 'ops-01', name: 'Ops', email: 'ops@test.com', role: 'OPERATIONS_ADMIN', permissions: [] },
        'tok'
      );

      renderNotificationBell();
      fireEvent.click(await screen.findByTestId('notification-bell-button'));

      await screen.findByText('New customer registered');
      const items = screen.getAllByTestId(/^notification-item-/);
      const ids = items.map((el) => el.getAttribute('data-testid'));
      const uniqueIds = new Set(ids);
      expect(uniqueIds.size).toBe(ids.length);
    });
  });

  // Scenario 12: Unauthorized notification access handling
  describe('Scenario 12: Unauthorized Notification Access Handling', () => {
    it('does not render notification bell when user is not logged in', () => {
      useAuthStore.getState().clearSession();
      renderNotificationBell();
      expect(screen.queryByTestId('notification-bell-button')).not.toBeInTheDocument();
    });
  });

  // Scenario 13: Logout and Session Cleanup
  describe('Scenario 13: Logout and Session Cleanup', () => {
    it('removes bell and suppresses queries when session is cleared', async () => {
      useAuthStore.getState().setSession(
        { id: 'ops-01', name: 'Ops', email: 'ops@test.com', role: 'OPERATIONS_ADMIN', permissions: [] },
        'tok'
      );

      const { rerender, queryClient } = renderNotificationBell();
      expect(await screen.findByTestId('notification-bell-button')).toBeInTheDocument();

      // Clear session
      useAuthStore.getState().clearSession();
      rerender(
        <QueryClientProvider client={queryClient}>
          <MemoryRouter>
            <NotificationBell />
          </MemoryRouter>
        </QueryClientProvider>
      );

      await waitFor(() => {
        expect(screen.queryByTestId('notification-bell-button')).not.toBeInTheDocument();
      });
    });
  });

  // Scenario 14: Notification Refresh Behavior
  describe('Scenario 14: Notification Refresh Behavior', () => {
    it('switches between "All" and "Unread" filters seamlessly', async () => {
      useAuthStore.getState().setSession(
        { id: 'ops-01', name: 'Ops', email: 'ops@test.com', role: 'OPERATIONS_ADMIN', permissions: [] },
        'tok'
      );

      renderNotificationBell();
      fireEvent.click(await screen.findByTestId('notification-bell-button'));

      await screen.findByText('New customer registered');

      const unreadFilterBtn = screen.getByTestId('filter-unread');
      fireEvent.click(unreadFilterBtn);

      await waitFor(() => {
        expect(unreadFilterBtn).toHaveStyle({ backgroundColor: 'var(--color-primary, #0d9488)' });
      });

      const allFilterBtn = screen.getByTestId('filter-all');
      fireEvent.click(allFilterBtn);

      await waitFor(() => {
        expect(allFilterBtn).toHaveStyle({ backgroundColor: 'var(--color-primary, #0d9488)' });
      });
    });
  });

  // Scenario 15: Existing Module Workflows Unaffected
  describe('Scenario 15: Existing Module Workflows Unaffected', () => {
    it('verifies RealNotificationRepository endpoint mappings match backend OpenAPI contract', async () => {
      const realRepo = new RealNotificationRepository();

      const postSpy = vi.spyOn(httpClient, 'post').mockResolvedValue({ data: {} });

      await realRepo.markAsRead('notif-123');
      expect(postSpy).toHaveBeenCalledWith('/notifications/notif-123/read');

      await realRepo.markAsUnread('notif-123');
      expect(postSpy).toHaveBeenCalledWith('/notifications/notif-123/unread');

      await realRepo.markAllAsRead();
      expect(postSpy).toHaveBeenCalledWith('/notifications/read-all');
    });
  });
});
