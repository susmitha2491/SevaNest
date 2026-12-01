import { describe, it, expect, beforeEach, vi } from 'vitest';
import { render, screen, fireEvent, waitFor } from '@testing-library/react';
import { RouterProvider, createMemoryRouter } from 'react-router-dom';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { routes } from '../app/router/routes';
import { useAuthStore } from '../core/auth/authStore';
import { PERMISSIONS } from '../core/rbac/permissions';
import {
  notificationRepository,
  MockNotificationRepository,
  resolveNotificationUrl,
} from '../features/notifications/data/notificationRepository';

function renderApp(initialEntry = '/dashboard') {
  const queryClient = new QueryClient({
    defaultOptions: {
      queries: {
        retry: false,
        gcTime: 0,
      },
    },
  });

  const memoryRouter = createMemoryRouter(routes, {
    initialEntries: [initialEntry],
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

describe('Global Role-Based Notifications Specification Suite', () => {
  beforeEach(() => {
    vi.clearAllMocks();
    useAuthStore.getState().clearSession();
    if (notificationRepository instanceof MockNotificationRepository) {
      notificationRepository.resetMockNotifications();
    }
  });

  describe('1. Global Notification Bell Presence & Visibility', () => {
    it('renders the notification bell in the top-right header for Operations Admin', async () => {
      useAuthStore.getState().setSession(
        {
          id: 'ops-admin-01',
          name: 'Operations Director',
          email: 'ops@sevanest.internal',
          role: 'OPERATIONS_ADMIN',
          permissions: [PERMISSIONS.DASHBOARD_VIEW, PERMISSIONS.CUSTOMER_VIEW],
        },
        'token-ops'
      );

      renderApp('/dashboard');

      const bellBtn = await screen.findByTestId('notification-bell-button');
      expect(bellBtn).toBeInTheDocument();
      expect(bellBtn).toHaveAttribute('aria-haspopup', 'dialog');
      expect(bellBtn).toHaveAttribute('aria-expanded', 'false');

      // Unread badge should be visible with positive count
      const badge = await screen.findByTestId('notification-badge');
      expect(badge).toBeInTheDocument();
      expect(Number(badge.textContent)).toBeGreaterThan(0);
    });

    it('renders the notification bell for Verification Executive', async () => {
      useAuthStore.getState().setSession(
        {
          id: 'verif-exec-01',
          name: 'Verification Officer',
          email: 'verif@sevanest.internal',
          role: 'VERIFICATION_EXECUTIVE',
          permissions: [PERMISSIONS.VERIFICATION_REVIEW, PERMISSIONS.WORKER_VIEW],
        },
        'token-verif'
      );

      renderApp('/verification/all');

      const bellBtn = await screen.findByTestId('notification-bell-button');
      expect(bellBtn).toBeInTheDocument();
    });

    it('renders the notification bell for Support Executive', async () => {
      useAuthStore.getState().setSession(
        {
          id: 'supp-exec-01',
          name: 'Support Officer',
          email: 'support@sevanest.internal',
          role: 'SUPPORT_EXECUTIVE',
          permissions: [PERMISSIONS.SUPPORT_VIEW],
        },
        'token-supp'
      );

      renderApp('/support');

      const bellBtn = await screen.findByTestId('notification-bell-button');
      expect(bellBtn).toBeInTheDocument();
    });

    it('renders the notification bell for Super Admin', async () => {
      useAuthStore.getState().setSession(
        {
          id: 'super-admin-01',
          name: 'Super Administrator',
          email: 'super@sevanest.internal',
          role: 'SUPER_ADMIN',
          permissions: [PERMISSIONS.ROLE_MANAGE, PERMISSIONS.CONFIG_MANAGE],
        },
        'token-super'
      );

      renderApp('/dashboard');

      const bellBtn = await screen.findByTestId('notification-bell-button');
      expect(bellBtn).toBeInTheDocument();
    });

    it('does NOT render the notification bell when user is unauthenticated', () => {
      renderApp('/login');

      expect(screen.queryByTestId('notification-bell-button')).not.toBeInTheDocument();
    });
  });

  describe('2. Role-Based Notification Delivery & Isolation', () => {
    it('delivers customer registration, worker registration, and booking notifications to Operations Admin', async () => {
      useAuthStore.getState().setSession(
        {
          id: 'ops-admin-01',
          name: 'Operations Director',
          email: 'ops@sevanest.internal',
          role: 'OPERATIONS_ADMIN',
          permissions: [PERMISSIONS.DASHBOARD_VIEW, PERMISSIONS.CUSTOMER_VIEW, PERMISSIONS.WORKER_VIEW],
        },
        'token-ops'
      );

      renderApp('/dashboard');

      const bellBtn = await screen.findByTestId('notification-bell-button');
      fireEvent.click(bellBtn);

      expect(await screen.findByTestId('notification-panel')).toBeInTheDocument();

      // Operations Admin MUST see:
      expect(await screen.findByText('New customer registered')).toBeInTheDocument();
      expect(screen.getByText('Anand Sharma has joined SevaNest.')).toBeInTheDocument();
      expect(screen.getByText('New worker registered')).toBeInTheDocument();
      expect(screen.getByText('Ravi Kumar has joined SevaNest.')).toBeInTheDocument();
      expect(screen.getByText('New booking confirmed')).toBeInTheDocument();
      expect(screen.getByText('Worker activation readiness')).toBeInTheDocument();

      // Operations Admin MUST NOT see verification document queue or isolated ticket queue:
      expect(screen.queryByText('Documents submitted for verification')).not.toBeInTheDocument();
      expect(screen.queryByText('Re-check due')).not.toBeInTheDocument();
      expect(screen.queryByText('New customer support ticket')).not.toBeInTheDocument();
    });

    it('delivers worker verification applications and rechecks strictly to Verification Executive', async () => {
      useAuthStore.getState().setSession(
        {
          id: 'verif-exec-01',
          name: 'Verification Officer',
          email: 'verif@sevanest.internal',
          role: 'VERIFICATION_EXECUTIVE',
          permissions: [PERMISSIONS.VERIFICATION_REVIEW],
        },
        'token-verif'
      );

      renderApp('/verification/all');

      const bellBtn = await screen.findByTestId('notification-bell-button');
      fireEvent.click(bellBtn);

      expect(await screen.findByTestId('notification-panel')).toBeInTheDocument();

      // Verification Executive MUST see:
      expect(await screen.findByText('Worker application awaiting verification')).toBeInTheDocument();
      expect(screen.getByText('Documents submitted for verification')).toBeInTheDocument();
      expect(screen.getByText('Re-check due')).toBeInTheDocument();

      // Verification Executive MUST NOT see customer registrations or support tickets:
      expect(screen.queryByText('New customer registered')).not.toBeInTheDocument();
      expect(screen.queryByText('New customer support ticket')).not.toBeInTheDocument();
      expect(screen.queryByText('New booking confirmed')).not.toBeInTheDocument();
    });

    it('delivers support tickets, customer complaints, and SLA breaches strictly to Support Executive', async () => {
      useAuthStore.getState().setSession(
        {
          id: 'supp-exec-01',
          name: 'Support Officer',
          email: 'support@sevanest.internal',
          role: 'SUPPORT_EXECUTIVE',
          permissions: [PERMISSIONS.SUPPORT_VIEW],
        },
        'token-supp'
      );

      renderApp('/support');

      const bellBtn = await screen.findByTestId('notification-bell-button');
      fireEvent.click(bellBtn);

      expect(await screen.findByTestId('notification-panel')).toBeInTheDocument();

      // Support Executive MUST see:
      expect(await screen.findByText('New customer support ticket')).toBeInTheDocument();
      expect(screen.getByText('Customer complaint escalated')).toBeInTheDocument();
      expect(screen.getByText('Support SLA breach warning')).toBeInTheDocument();

      // Support Executive MUST NOT see worker applications or customer registrations:
      expect(screen.queryByText('New customer registered')).not.toBeInTheDocument();
      expect(screen.queryByText('Worker application awaiting verification')).not.toBeInTheDocument();
      expect(screen.queryByText('New booking confirmed')).not.toBeInTheDocument();
    });

    it('delivers global operational alerts and system-level notifications to Super Admin', async () => {
      useAuthStore.getState().setSession(
        {
          id: 'super-admin-01',
          name: 'Super Administrator',
          email: 'super@sevanest.internal',
          role: 'SUPER_ADMIN',
          permissions: [PERMISSIONS.CONFIG_MANAGE],
        },
        'token-super'
      );

      renderApp('/dashboard');

      const bellBtn = await screen.findByTestId('notification-bell-button');
      fireEvent.click(bellBtn);

      expect(await screen.findByTestId('notification-panel')).toBeInTheDocument();

      // Super Admin sees global notifications including system platform alerts:
      expect(await screen.findByText('Platform configuration synchronized')).toBeInTheDocument();
      expect(screen.getByText('New customer registered')).toBeInTheDocument();
    });
  });

  describe('3. Notification Panel Interaction & Filtering', () => {
    it('opens and closes the notification panel via bell button and Escape key', async () => {
      useAuthStore.getState().setSession(
        {
          id: 'ops-admin-01',
          name: 'Operations Director',
          email: 'ops@sevanest.internal',
          role: 'OPERATIONS_ADMIN',
          permissions: [PERMISSIONS.DASHBOARD_VIEW],
        },
        'token-ops'
      );

      renderApp('/dashboard');

      const bellBtn = await screen.findByTestId('notification-bell-button');
      expect(screen.queryByTestId('notification-panel')).not.toBeInTheDocument();

      // Open panel
      fireEvent.click(bellBtn);
      expect(await screen.findByTestId('notification-panel')).toBeInTheDocument();
      expect(bellBtn).toHaveAttribute('aria-expanded', 'true');

      // Close panel with Escape key
      fireEvent.keyDown(window, { key: 'Escape' });
      await waitFor(() => {
        expect(screen.queryByTestId('notification-panel')).not.toBeInTheDocument();
      });
      expect(bellBtn).toHaveAttribute('aria-expanded', 'false');
    });

    it('filters between All and Unread notifications', async () => {
      useAuthStore.getState().setSession(
        {
          id: 'ops-admin-01',
          name: 'Operations Director',
          email: 'ops@sevanest.internal',
          role: 'OPERATIONS_ADMIN',
          permissions: [PERMISSIONS.DASHBOARD_VIEW],
        },
        'token-ops'
      );

      renderApp('/dashboard');

      const bellBtn = await screen.findByTestId('notification-bell-button');
      fireEvent.click(bellBtn);

      const filterUnreadBtn = await screen.findByTestId('filter-unread');
      fireEvent.click(filterUnreadBtn);

      // Verify unread filter remains active
      expect(filterUnreadBtn).toHaveStyle({ color: '#ffffff' });
    });
  });

  describe('4. Notification Click, Mark-as-Read & Deep Link Navigation', () => {
    it('clicking a customer registration notification marks it as read and navigates to the customer profile', async () => {
      useAuthStore.getState().setSession(
        {
          id: 'ops-admin-01',
          name: 'Operations Director',
          email: 'ops@sevanest.internal',
          role: 'OPERATIONS_ADMIN',
          permissions: [PERMISSIONS.DASHBOARD_VIEW, PERMISSIONS.CUSTOMER_VIEW],
        },
        'token-ops'
      );

      const markAsReadSpy = vi.spyOn(notificationRepository, 'markAsRead');

      renderApp('/dashboard');

      const bellBtn = await screen.findByTestId('notification-bell-button');
      const initialBadge = await screen.findByTestId('notification-badge');
      const initialCount = Number(initialBadge.textContent);

      fireEvent.click(bellBtn);

      const customerItem = await screen.findByTestId('notification-item-notif-ops-01');
      expect(customerItem).toHaveAttribute('data-unread', 'true');

      // Click customer notification
      fireEvent.click(customerItem);

      // Verify markAsRead was called with correct ID
      await waitFor(() => {
        expect(markAsReadSpy).toHaveBeenCalledWith('notif-ops-01');
      });

      // Verify navigation to customer detail modal page occurred
      expect(await screen.findByText('Customer Accounts & Households', {}, { timeout: 4000 })).toBeInTheDocument();

      // Verify panel closed
      expect(screen.queryByTestId('notification-panel')).not.toBeInTheDocument();

      // Verify badge count decremented
      await waitFor(() => {
        const updatedBadge = screen.getByTestId('notification-badge');
        expect(Number(updatedBadge.textContent)).toBe(initialCount - 1);
      });
    });

    it('clicking a worker registration notification navigates to the worker profile for Operations Admin', async () => {
      useAuthStore.getState().setSession(
        {
          id: 'ops-admin-01',
          name: 'Operations Director',
          email: 'ops@sevanest.internal',
          role: 'OPERATIONS_ADMIN',
          permissions: [PERMISSIONS.DASHBOARD_VIEW, PERMISSIONS.WORKER_VIEW],
        },
        'token-ops'
      );

      renderApp('/dashboard');

      const bellBtn = await screen.findByTestId('notification-bell-button');
      fireEvent.click(bellBtn);

      const workerItem = await screen.findByTestId('notification-item-notif-ops-02');
      fireEvent.click(workerItem);

      // Verify navigation to workers directory occurred
      expect(
        await screen.findByRole('heading', { name: /Domestic Worker Roster & Profiles/i }, { timeout: 4000 })
      ).toBeInTheDocument();
    });

    it('clicking a worker registration notification navigates to verification queue for Verification Executive', async () => {
      useAuthStore.getState().setSession(
        {
          id: 'verif-exec-01',
          name: 'Verification Officer',
          email: 'verif@sevanest.internal',
          role: 'VERIFICATION_EXECUTIVE',
          permissions: [PERMISSIONS.VERIFICATION_REVIEW],
        },
        'token-verif'
      );

      const { router } = renderApp('/verification/all');

      const bellBtn = await screen.findByTestId('notification-bell-button');
      fireEvent.click(bellBtn);

      const verifItem = await screen.findByTestId('notification-item-notif-ops-02');
      fireEvent.click(verifItem);

      // Verify navigation to verification dossier route
      await waitFor(() => {
        expect(router.state.location.pathname).toContain('/verification');
        expect(router.state.location.search).toContain('workerId=W-10482');
      });
    });

    it('clicking "Mark all read" marks all notifications read and hides the badge', async () => {
      useAuthStore.getState().setSession(
        {
          id: 'ops-admin-01',
          name: 'Operations Director',
          email: 'ops@sevanest.internal',
          role: 'OPERATIONS_ADMIN',
          permissions: [PERMISSIONS.DASHBOARD_VIEW],
        },
        'token-ops'
      );

      const markAllSpy = vi.spyOn(notificationRepository, 'markAllAsRead');

      renderApp('/dashboard');

      const bellBtn = await screen.findByTestId('notification-bell-button');
      expect(await screen.findByTestId('notification-badge')).toBeInTheDocument();

      fireEvent.click(bellBtn);

      const markAllBtn = await screen.findByTestId('mark-all-read-button');
      fireEvent.click(markAllBtn);

      await waitFor(() => {
        expect(markAllSpy).toHaveBeenCalled();
      });

      // Badge must disappear when all are read
      await waitFor(() => {
        expect(screen.queryByTestId('notification-badge')).not.toBeInTheDocument();
      });

      // Filter unread must now display empty state
      const filterUnreadBtn = screen.getByTestId('filter-unread');
      fireEvent.click(filterUnreadBtn);

      expect(await screen.findByTestId('notification-empty')).toBeInTheDocument();
      expect(screen.getByText("You're all caught up")).toBeInTheDocument();
    });
  });

  describe('5. Error Handling & Edge Cases', () => {
    it('displays error state with functional Retry button when notification query fails', async () => {
      useAuthStore.getState().setSession(
        {
          id: 'ops-admin-01',
          name: 'Operations Director',
          email: 'ops@sevanest.internal',
          role: 'OPERATIONS_ADMIN',
          permissions: [PERMISSIONS.DASHBOARD_VIEW],
        },
        'token-ops'
      );

      vi.spyOn(notificationRepository, 'getNotifications').mockRejectedValueOnce(
        new Error('Network connectivity lost to notification service.')
      );

      renderApp('/dashboard');

      const bellBtn = await screen.findByTestId('notification-bell-button');
      fireEvent.click(bellBtn);

      expect(await screen.findByTestId('notification-error')).toBeInTheDocument();
      expect(screen.getByText('Network connectivity lost to notification service.')).toBeInTheDocument();

      const retryBtn = screen.getByRole('button', { name: /Retry/i });
      expect(retryBtn).toBeInTheDocument();
    });

    it('resolves correct deep link URL paths across entity types', () => {
      expect(resolveNotificationUrl({ type: 'customer', id: 'C-1092' })).toBe('/customers?customerId=C-1092');
      expect(resolveNotificationUrl({ type: 'worker', id: 'W-10482' }, 'OPERATIONS_ADMIN')).toBe('/workers?workerId=W-10482');
      expect(resolveNotificationUrl({ type: 'worker', id: 'W-10482' }, 'VERIFICATION_EXECUTIVE')).toBe('/verification?workerId=W-10482');
      expect(resolveNotificationUrl({ type: 'verification', id: 'W-10482' })).toBe('/verification?workerId=W-10482');
      expect(resolveNotificationUrl({ type: 'booking', id: 'B-90210' })).toBe('/bookings?bookingId=B-90210&search=B-90210');
      expect(resolveNotificationUrl({ type: 'ticket', id: 'TKT-1082' })).toBe('/support?ticketId=TKT-1082');
      expect(resolveNotificationUrl({ type: 'payment', id: 'TXN-101' })).toBe('/payments?search=TXN-101');
      expect(resolveNotificationUrl(null)).toBeNull();
    });
  });
});
