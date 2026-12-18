import { describe, it, expect, beforeEach, afterEach, vi } from 'vitest';
import { render, screen, within, waitFor, cleanup } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { MemoryRouter, useLocation } from 'react-router-dom';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { useAuthStore } from '../core/auth/authStore';
import { PERMISSIONS } from '../core/rbac/permissions';
import { httpClient } from '../core/api/httpClient';
import { NotificationBell } from '../features/notifications/presentation/NotificationBell';
import {
  clearNotificationAllEntityCaches,
  notificationRepository,
  RealNotificationRepository,
} from '../features/notifications/data/notificationRepository';

const RouteDisplay = () => {
  const loc = useLocation();
  return <div data-testid="route-display">{`${loc.pathname}${loc.search}`}</div>;
};

function renderBell(initialRoute = '/dashboard') {
  const qc = new QueryClient({
    defaultOptions: {
      queries: { retry: false, gcTime: 0 },
      mutations: { retry: false },
    },
  });
  const utils = render(
    <QueryClientProvider client={qc}>
      <MemoryRouter initialEntries={[initialRoute]}>
        <NotificationBell />
        <RouteDisplay />
      </MemoryRouter>
    </QueryClientProvider>
  );
  return { ...utils, qc };
}

describe('All Notification Categories Structured Enrichment & UI', () => {
  beforeEach(() => {
    vi.restoreAllMocks();
    clearNotificationAllEntityCaches();
    useAuthStore.getState().clearSession(false);
    useAuthStore.getState().setSession(
      {
        id: 'super-admin-01',
        name: 'Super Admin',
        email: 'sevanest@admin.in',
        role: 'SUPER_ADMIN',
        permissions: ['*'],
      },
      'token-sa-all'
    );
  });

  afterEach(() => {
    cleanup();
    vi.restoreAllMocks();
  });

  it('enriches Booking, Customer, Worker, Payment, Attendance, and Rating notifications in batch and renders structured UI cards', async () => {
    const user = userEvent.setup();
    const repo = new RealNotificationRepository();

    const bookingUuid = '01a21645-ba29-73ec-b516-3f0f79632e57';
    const payUuid = 'pay-uuid-01';
    const custUuid = 'cust-uuid-01';
    const workerUuid = 'wrk-uuid-01';
    const ratingUuid = 'rat-uuid-01';

    const getSpy = vi.spyOn(httpClient, 'get').mockImplementation(async (url: string) => {
      if (url === '/notifications') {
        return {
          data: {
            data: [
              {
                id: 'n-bk-1',
                event: 'BOOKING_CONFIRMED',
                title: 'New booking confirmed',
                body: 'Booking confirmed for scheduled service.',
                route: { type: 'booking', id: bookingUuid },
                readAt: null,
                createdAt: new Date(Date.now() - 2 * 60_000).toISOString(),
              },
              {
                id: 'n-cust-1',
                event: 'CUSTOMER_REGISTERED',
                title: 'New customer registered',
                body: 'A new customer joined SevaNest.',
                route: { type: 'customer', id: custUuid },
                readAt: null,
                createdAt: new Date(Date.now() - 5 * 60_000).toISOString(),
              },
              {
                id: 'n-wrk-1',
                event: 'WORKER_ACTIVATED',
                title: 'Worker activation readiness',
                body: 'Worker verification complete and ready for activation.',
                route: { type: 'worker', id: workerUuid },
                readAt: null,
                createdAt: new Date(Date.now() - 8 * 60_000).toISOString(),
              },
              {
                id: 'n-pay-1',
                event: 'PAYMENT_FAILED',
                title: 'Payment processing failed',
                body: 'Payment attempt declined by issuing bank.',
                route: { type: 'payment', id: payUuid },
                readAt: null,
                createdAt: new Date(Date.now() - 12 * 60_000).toISOString(),
              },
              {
                id: 'n-att-1',
                event: 'ATTENDANCE_EXCEPTION',
                title: 'Attendance exception logged',
                body: 'Worker shift attendance flagged for review.',
                route: { type: 'booking', id: bookingUuid },
                metadata: { date: '2026-12-14', status: 'ABSENT' },
                readAt: null,
                createdAt: new Date(Date.now() - 15 * 60_000).toISOString(),
              },
              {
                id: 'n-rat-1',
                event: 'RATING_RECEIVED',
                title: 'New rating / review received',
                body: 'A customer submitted feedback for a completed shift.',
                route: null,
                metadata: { ratingId: ratingUuid, bookingId: bookingUuid },
                readAt: null,
                createdAt: new Date(Date.now() - 18 * 60_000).toISOString(),
              },
            ],
            meta: { total: 6 },
          },
        } as never;
      }

      if (url === '/admin/bookings') {
        return {
          data: {
            data: [
              {
                id: bookingUuid,
                status: 'CONFIRMED',
                category: { name: 'Elderly Care Helper' },
                customerUserId: custUuid,
                workerId: workerUuid,
              },
            ],
            meta: { page: 1, limit: 100, total: 1, totalPages: 1 },
          },
        } as never;
      }

      if (url === '/admin/customers') {
        return {
          data: {
            data: [
              {
                id: custUuid,
                userId: custUuid,
                name: 'Anand Sharma',
                verificationStatus: 'VERIFIED',
                accountStatus: 'ACTIVE',
              },
            ],
            meta: { page: 1, limit: 100, total: 1, totalPages: 1 },
          },
        } as never;
      }

      if (url === '/admin/workers') {
        return {
          data: {
            data: [
              {
                id: workerUuid,
                userId: 'wrk-user-01',
                name: 'Sunita Devi',
                onboardingStatus: 'VERIFIED',
              },
            ],
            meta: { page: 1, limit: 100, total: 1, totalPages: 1 },
          },
        } as never;
      }

      if (url === '/admin/payments') {
        return {
          data: {
            data: [
              {
                id: payUuid,
                bookingId: bookingUuid,
                amountMinor: 49900,
                status: 'FAILED',
                receiptNumber: 'RCPT-9001',
              },
            ],
            meta: { page: 1, limit: 100, total: 1, totalPages: 1 },
          },
        } as never;
      }

      if (url === '/admin/ratings') {
        return {
          data: {
            data: [
              {
                id: ratingUuid,
                bookingId: bookingUuid,
                workerId: workerUuid,
                customerUserId: custUuid,
                score: 2,
                review: 'Arrived 40 minutes past shift start time.',
              },
            ],
            meta: { page: 1, limit: 100, total: 1, totalPages: 1 },
          },
        } as never;
      }

      return { data: { data: [] } } as never;
    });

    const page = await repo.getNotifications();
    expect(page.items).toHaveLength(6);

    // Confirm single batched calls (no per-notification N+1 fan-out and no per-booking attendance fan-out)
    expect(getSpy.mock.calls.filter(([u]) => u === '/admin/bookings')).toHaveLength(1);
    expect(getSpy.mock.calls.filter(([u]) => u === '/admin/customers')).toHaveLength(1);
    expect(getSpy.mock.calls.filter(([u]) => u === '/admin/workers')).toHaveLength(1);
    expect(getSpy.mock.calls.filter(([u]) => u === '/admin/payments')).toHaveLength(1);
    expect(getSpy.mock.calls.filter(([u]) => u === '/admin/ratings')).toHaveLength(1);

    // Mock repository calls with the enriched page to verify UI rendering in NotificationBell
    vi.spyOn(notificationRepository, 'getUnreadCount').mockResolvedValue(6);
    vi.spyOn(notificationRepository, 'getNotifications').mockResolvedValue(page);
    vi.spyOn(notificationRepository, 'markAsRead').mockResolvedValue(undefined);

    renderBell();
    await user.click(await screen.findByTestId('notification-bell-button'));

    // 1. Booking card
    const bkCard = await screen.findByTestId('notification-item-n-bk-1');
    expect(within(bkCard).getByTestId('notification-event-type')).toHaveTextContent('Booking Confirmed');
    expect(within(bkCard).getByTestId('notification-person-summary')).toHaveTextContent('Customer: Anand Sharma');
    expect(within(bkCard).getByTestId('notification-person-summary')).toHaveTextContent('Worker: Sunita Devi');
    expect(within(bkCard).getByTestId('notification-entity-details')).toHaveTextContent(
      'Booking: BK-79632E57 · Service: Elderly Care Helper'
    );
    expect(within(bkCard).getByText('View Booking')).toBeInTheDocument();
    expect(within(bkCard).queryByText(bookingUuid)).not.toBeInTheDocument();

    // 2. Customer card
    const custCard = screen.getByTestId('notification-item-n-cust-1');
    expect(within(custCard).getByTestId('notification-event-type')).toHaveTextContent('New Customer');
    expect(within(custCard).getByTestId('notification-status-badge')).toHaveTextContent('KYC: Verified');
    expect(within(custCard).getByTestId('notification-person-summary')).toHaveTextContent('Customer: Anand Sharma');
    expect(within(custCard).getByText('View Customer')).toBeInTheDocument();

    // 3. Worker card
    const wrkCard = screen.getByTestId('notification-item-n-wrk-1');
    expect(within(wrkCard).getByTestId('notification-event-type')).toHaveTextContent('Worker Activated');
    expect(within(wrkCard).getByTestId('notification-person-summary')).toHaveTextContent('Worker: Sunita Devi');
    expect(within(wrkCard).getByTestId('notification-action-required')).toHaveTextContent(
      'Action: Confirm operational availability'
    );
    expect(within(wrkCard).getByText('View Worker')).toBeInTheDocument();

    // 4. Payment card
    const payCard = screen.getByTestId('notification-item-n-pay-1');
    expect(within(payCard).getByTestId('notification-event-type')).toHaveTextContent('Payment Failed');
    expect(within(payCard).getByTestId('notification-status-badge')).toHaveTextContent('Failed');
    expect(within(payCard).getByTestId('notification-person-summary')).toHaveTextContent('Customer: Anand Sharma');
    expect(within(payCard).getByTestId('notification-entity-details')).toHaveTextContent(
      'Booking: BK-79632E57 · Amount: ₹499.00 · Ref: RCPT-9001'
    );
    expect(within(payCard).getByTestId('notification-action-required')).toHaveTextContent(
      'Action: Investigate payment failure'
    );
    expect(within(payCard).getByText('View Payment')).toBeInTheDocument();

    // 5. Attendance card
    const attCard = screen.getByTestId('notification-item-n-att-1');
    expect(within(attCard).getByTestId('notification-event-type')).toHaveTextContent('Attendance Exception');
    expect(within(attCard).getByTestId('notification-status-badge')).toHaveTextContent('Absent');
    expect(within(attCard).getByTestId('notification-person-summary')).toHaveTextContent('Worker: Sunita Devi');
    expect(within(attCard).getByTestId('notification-entity-details')).toHaveTextContent(
      'Booking: BK-79632E57 · Service: Elderly Care Helper · Date: 14 Dec 2026'
    );
    expect(within(attCard).getByTestId('notification-action-required')).toHaveTextContent(
      'Action: Review attendance exception'
    );
    expect(within(attCard).getByText('View Booking')).toBeInTheDocument();

    // 6. Rating & Review card
    const ratCard = screen.getByTestId('notification-item-n-rat-1');
    expect(within(ratCard).getByTestId('notification-event-type')).toHaveTextContent('Rating & Review');
    expect(within(ratCard).getByTestId('notification-status-badge')).toHaveTextContent('2.0 ★');
    expect(within(ratCard).getByTestId('notification-person-summary')).toHaveTextContent('Customer: Anand Sharma');
    expect(within(ratCard).getByTestId('notification-person-summary')).toHaveTextContent('Worker: Sunita Devi');
    expect(within(ratCard).getByTestId('notification-review-text')).toHaveTextContent(
      'Arrived 40 minutes past shift start time.'
    );
    expect(within(ratCard).getByTestId('notification-action-required')).toHaveTextContent(
      'Action: Review low customer feedback'
    );
    expect(within(ratCard).getByText('View Review')).toBeInTheDocument();

    // Click Payment card -> navigates to /payments?search=pay-uuid-01
    await user.click(payCard);
    await waitFor(() => {
      expect(screen.getByTestId('route-display')).toHaveTextContent(`/payments?search=${payUuid}`);
    });
  });

  it('respects RBAC permissions by skipping unauthorized enrichment endpoints and hiding restricted categories', async () => {
    useAuthStore.getState().setSession(
      {
        id: 'ops-limited',
        name: 'Booking Only Ops',
        email: 'ops.booking@sevanest.in',
        role: 'OPERATIONS_ADMIN',
        permissions: [PERMISSIONS.BOOKINGS_VIEW],
      },
      'tok-ops-limited'
    );

    const repo = new RealNotificationRepository();
    const getSpy = vi.spyOn(httpClient, 'get').mockImplementation(async (url: string) => {
      if (url === '/notifications') {
        return {
          data: {
            data: [
              {
                id: 'n-pay-blocked',
                event: 'PAYMENT_FAILED',
                title: 'Payment failed',
                body: 'Declined',
                route: { type: 'payment', id: 'pay-99' },
                readAt: null,
                createdAt: new Date().toISOString(),
              },
              {
                id: 'n-rat-blocked',
                event: 'RATING_RECEIVED',
                title: 'New rating',
                body: '5 stars',
                route: { type: 'rating', id: 'rat-99' },
                readAt: null,
                createdAt: new Date().toISOString(),
              },
              {
                id: 'n-bk-allowed',
                event: 'BOOKING_CONFIRMED',
                title: 'Booking confirmed',
                body: 'Confirmed',
                route: { type: 'booking', id: 'bk-99' },
                readAt: null,
                createdAt: new Date().toISOString(),
              },
            ],
            meta: { total: 3 },
          },
        } as never;
      }
      if (url === '/admin/bookings') {
        return { data: { data: [], meta: { page: 1, limit: 100, total: 0, totalPages: 1 } } } as never;
      }
      return { data: { data: [] } } as never;
    });

    const result = await repo.getNotifications();
    expect(result.items.map((i) => i.id)).toEqual(['n-bk-allowed']);
    expect(getSpy.mock.calls.filter(([u]) => u === '/admin/payments')).toHaveLength(0);
    expect(getSpy.mock.calls.filter(([u]) => u === '/admin/ratings')).toHaveLength(0);
  });
});
