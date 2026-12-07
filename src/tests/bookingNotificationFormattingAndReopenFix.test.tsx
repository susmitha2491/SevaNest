import type React from 'react';
import { describe, it, expect, beforeEach, afterEach, vi } from 'vitest';
import { render, screen, waitFor, cleanup } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { MemoryRouter, Routes, Route, useLocation } from 'react-router-dom';
import { BookingDetailModal } from '../features/bookings/presentation/BookingDetailModal';
import { formatCancellationReason } from '../features/bookings/domain/cancellationReason';
import { BookingsListPage } from '../features/bookings/presentation/BookingsListPage';
import { WorkersListPage } from '../features/workers/presentation/WorkersListPage';
import { CustomersListPage } from '../features/customers/presentation/CustomersListPage';
import { DirectoryPage } from '../features/directory/presentation/DirectoryPage';
import { NotificationBell } from '../features/notifications/presentation/NotificationBell';
import { notificationRepository } from '../features/notifications/data/notificationRepository';
import { bookingRepository } from '../features/bookings/data/bookingRepository';
import { workerRepository } from '../features/workers/data/workerRepository';
import { customerRepository } from '../features/customers/data/customerRepository';
import { BookingDetail } from '../features/bookings/domain/types';
import { useAuthStore } from '../core/auth/authStore';
import { PERMISSIONS } from '../core/rbac/permissions';
import { env } from '../core/config/env';

function RouteDisplay() {
  const loc = useLocation();
  return <div data-testid="current-route">{`${loc.pathname}${loc.search}`}</div>;
}

function renderApp(ui: React.ReactElement, initialRoute = '/bookings') {
  const qc = new QueryClient({
    defaultOptions: {
      queries: { retry: false, gcTime: 0 },
      mutations: { retry: false },
    },
  });
  const utils = render(
    <QueryClientProvider client={qc}>
      <MemoryRouter initialEntries={[initialRoute]}>
        {ui}
        <RouteDisplay />
      </MemoryRouter>
    </QueryClientProvider>
  );
  return { ...utils, qc };
}

function makeCancelledBooking(overrides: Partial<BookingDetail> = {}): BookingDetail {
  return {
    id: 'BK-CANCEL-01',
    customerId: 'CUST-101',
    customerName: 'Deepak Verma',
    customerPhoneMasked: '+91 98***12345',
    customerLocality: 'Jubilee Hills',
    serviceCategory: 'Cook',
    engagementType: 'PART_TIME',
    timingShift: 'Morning (08:00 AM - 11:00 AM)',
    salaryBudgetMax: 10000,
    status: 'CANCELLED',
    cancelReason: 'Other: QA functional test',
    createdAt: '2026-12-01T10:00:00.000Z',
    updatedAt: '2026-12-02T11:30:00.000Z',
    platformFeePaid: true,
    platformFeeAmount: 499,
    internalNotes: [],
    ...overrides,
  };
}

describe('Booking Notification Cancellation Formatting & Profile Reopen Prevention', () => {
  const originalMockAuth = env.VITE_USE_MOCK_AUTH;

  beforeEach(() => {
    vi.restoreAllMocks();
    env.VITE_USE_MOCK_AUTH = true;
    useAuthStore.setState({
      user: {
        id: 'ops-admin-1',
        name: 'Operations Admin',
        email: 'ops@sevanest.internal',
        role: 'OPERATIONS_ADMIN',
        permissions: [
          PERMISSIONS.BOOKINGS_VIEW,
          PERMISSIONS.BOOKINGS_MANAGE,
          PERMISSIONS.CUSTOMER_VIEW,
          PERMISSIONS.WORKER_VIEW,
          PERMISSIONS.SUPPORT_VIEW,
        ],
      },
      isAuthenticated: true,
      accessToken: 'jwt-ops-valid',
    });
  });

  afterEach(() => {
    env.VITE_USE_MOCK_AUTH = originalMockAuth;
    cleanup();
  });

  describe('Issue 1: Cancellation Reason Formatting in Intake & Lifecycle Telemetry', () => {
    it('formats cancellation reason categories with remarks using " - " separator and proper label spacing', () => {
      expect(formatCancellationReason('Other: QA functional test')).toBe('Other - QA functional test');
      expect(formatCancellationReason('Other:QA functional test')).toBe('Other - QA functional test');
      expect(formatCancellationReason('OTHER:   QA   functional   test  ')).toBe('Other - QA functional test');
      expect(formatCancellationReason('CUSTOMER_REQUEST: Plans postponed by family')).toBe(
        'Customer Request - Plans postponed by family'
      );
      expect(formatCancellationReason('Worker Unavailable: Relocation out of city')).toBe(
        'Worker Unavailable - Relocation out of city'
      );
      expect(formatCancellationReason('Other - QA functional test')).toBe('Other - QA functional test');
      expect(formatCancellationReason('Cancellation Reason: Other: Duplicate request')).toBe(
        'Other - Duplicate request'
      );
    });

    it('handles cancellation reason without remarks and avoids dangling separators or labels', () => {
      expect(formatCancellationReason('Other')).toBe('Other');
      expect(formatCancellationReason('Other:')).toBe('Other');
      expect(formatCancellationReason('CUSTOMER_REQUEST')).toBe('Customer Request');
      expect(formatCancellationReason('Customer requested schedule cancellation')).toBe(
        'Customer requested schedule cancellation'
      );
    });

    it('returns null for missing or whitespace-only cancellation reasons', () => {
      expect(formatCancellationReason(undefined)).toBeNull();
      expect(formatCancellationReason(null)).toBeNull();
      expect(formatCancellationReason('')).toBeNull();
      expect(formatCancellationReason('    ')).toBeNull();
    });

    it('renders "Cancellation Reason: Other - QA functional test" cleanly in BookingDetailModal telemetry without missing space', () => {
      const { rerender } = renderApp(
        <BookingDetailModal
          isOpen={true}
          onClose={vi.fn()}
          booking={makeCancelledBooking({ cancelReason: 'Other: QA functional test' })}
        />
      );

      const row = screen.getByTestId('booking-cancel-reason-row');
      expect(row.textContent).toBe('Cancellation Reason: Other - QA functional test');
      expect(screen.getByTestId('booking-cancel-reason-value')).toHaveTextContent('Other - QA functional test');

      rerender(
        <QueryClientProvider client={new QueryClient()}>
          <MemoryRouter>
            <BookingDetailModal
              isOpen={true}
              onClose={vi.fn()}
              booking={makeCancelledBooking({ cancelReason: '   ' })}
            />
          </MemoryRouter>
        </QueryClientProvider>
      );
      expect(screen.queryByTestId('booking-cancel-reason-row')).not.toBeInTheDocument();
    });
  });

  describe('Issue 2: Profile / Booking Modal Does Not Reopen After Closing', () => {
    it('opens from booking-cancelled notification, closes completely across multiple open-close cycles, ignores background notification polling, and reopens only on explicit click', async () => {
      const user = userEvent.setup();
      const cancelledBooking = makeCancelledBooking();

      vi.spyOn(workerRepository as Required<typeof workerRepository>, 'getServiceCategoriesCatalog').mockResolvedValue([]);
      vi.spyOn(workerRepository as Required<typeof workerRepository>, 'getServiceAreasCatalog').mockResolvedValue([]);
      vi.spyOn(bookingRepository, 'getBookings').mockResolvedValue({
        items: [cancelledBooking],
        totalCount: 1,
        page: 1,
        pageSize: 6,
        totalPages: 1,
      } as never);
      vi.spyOn(bookingRepository, 'getBookingById').mockResolvedValue(cancelledBooking);
      vi.spyOn(customerRepository, 'getCustomerById').mockResolvedValue(null as never);
      vi.spyOn(notificationRepository, 'getUnreadCount').mockResolvedValue(1);
      vi.spyOn(notificationRepository, 'getNotifications').mockResolvedValue({
        items: [
          {
            id: 'notif-cancel-1',
            event: 'BOOKING_CANCELLED',
            title: 'Booking cancellation alert',
            body: 'Booking BK-CANCEL-01 was cancelled by customer Deepak Verma.',
            category: 'BOOKING',
            targetRoles: ['SUPER_ADMIN', 'OPERATIONS_ADMIN'],
            route: { type: 'booking', id: 'BK-CANCEL-01' },
            createdAt: '2026-12-07T08:00:00.000Z',
            readAt: null,
          },
        ],
        total: 1,
        unreadCount: 1,
      });
      vi.spyOn(notificationRepository, 'markAsRead').mockResolvedValue(undefined);

      const { qc } = renderApp(
        <div>
          <NotificationBell />
          <Routes>
            <Route path="/bookings" element={<BookingsListPage />} />
            <Route path="/dashboard" element={<div>Dashboard</div>} />
          </Routes>
        </div>,
        '/dashboard'
      );

      // 1. Open notification bell and click booking-cancelled notification
      await user.click(await screen.findByTestId('notification-bell-button'));
      await user.click(await screen.findByTestId('notification-item-notif-cancel-1'));

      expect(await screen.findByTestId('booking-detail-modal')).toBeInTheDocument();
      expect(screen.getByTestId('booking-cancel-reason-row').textContent).toBe(
        'Cancellation Reason: Other - QA functional test'
      );

      // 2. Close the modal and verify it stays closed (no reopen)
      await user.click(screen.getByTestId('close-booking-modal-button'));
      await waitFor(() => {
        expect(screen.queryByTestId('booking-detail-modal')).not.toBeInTheDocument();
        expect(screen.getByTestId('current-route')).not.toHaveTextContent('bookingId=');
      });

      // 3. Background notification query invalidation must NOT reopen the modal
      await qc.invalidateQueries({ queryKey: ['notifications'] });
      await waitFor(() => {
        expect(screen.queryByTestId('booking-detail-modal')).not.toBeInTheDocument();
      });

      // 4. Repeat explicit open ("View" button) & close cycle 3 times
      for (let cycle = 0; cycle < 3; cycle++) {
        await user.click(await screen.findByRole('button', { name: /^View$/i }));
        expect(await screen.findByTestId('booking-detail-modal')).toBeInTheDocument();
        await user.click(screen.getByTestId('bottom-close-button'));
        await waitFor(() => {
          expect(screen.queryByTestId('booking-detail-modal')).not.toBeInTheDocument();
        });
      }

      // 5. Clicking notification again explicitly opens it cleanly
      await user.click(screen.getByTestId('notification-bell-button'));
      await user.click(await screen.findByTestId('notification-item-notif-cancel-1'));
      expect(await screen.findByTestId('booking-detail-modal')).toBeInTheDocument();
    });

    it('keeps Worker Profile and Directory Profile modals closed after dismissal even if searchParams update concurrently', async () => {
      const user = userEvent.setup();
      vi.spyOn(workerRepository, 'getWorkersPage').mockResolvedValue({
        items: [
          {
            id: 'W-CANCEL-01',
            name: 'Sunita Devi',
            phoneMasked: '+91 98***44112',
            category: 'Cook',
            locality: 'Madhapur',
            experienceYears: 4,
            verificationStatus: 'VERIFIED',
            onboardingStatus: 'ACTIVE',
            status: 'ACTIVE',
            isAvailable: true,
          } as never,
        ],
        total: 1,
        page: 1,
        limit: 10,
        hasMore: false,
      });
      vi.spyOn(workerRepository, 'getWorkerById').mockResolvedValue({
        id: 'W-CANCEL-01',
        name: 'Sunita Devi',
        phoneMasked: '+91 98***44112',
        category: 'Cook',
        locality: 'Madhapur',
        experienceYears: 4,
        verificationStatus: 'VERIFIED',
        onboardingStatus: 'ACTIVE',
        status: 'ACTIVE',
        isAvailable: true,
        checks: [],
        documents: [],
      } as never);
      vi.spyOn(workerRepository as Required<typeof workerRepository>, 'getServiceCategoriesCatalog').mockResolvedValue([]);

      const workersView = renderApp(<WorkersListPage />, '/workers?workerId=W-CANCEL-01');
      const workerCloseBtn = await screen.findByRole('button', { name: /Close dossier/i });
      await user.click(workerCloseBtn);
      await waitFor(() => {
        expect(screen.queryByRole('dialog')).not.toBeInTheDocument();
        expect(screen.getByTestId('current-route')).not.toHaveTextContent('workerId=');
      });
      workersView.unmount();

      // DirectoryPage profile modal (previously had selectedWorkerId in useEffect deps)
      const dirView = renderApp(<DirectoryPage />, '/directory?tab=workers&workerId=W-CANCEL-01');
      const dirCloseBtn = await screen.findByRole('button', { name: /Close modal/i });
      await user.click(dirCloseBtn);
      await waitFor(() => {
        expect(screen.queryByRole('dialog')).not.toBeInTheDocument();
        expect(screen.getByTestId('current-route')).not.toHaveTextContent('workerId=');
      });
      dirView.unmount();

      // CustomersListPage customer profile deep link close & reopen stability
      vi.spyOn(customerRepository, 'getCustomersPage').mockResolvedValue({
        items: [],
        totalCount: 0,
        page: 1,
        pageSize: 20,
        totalPages: 1,
      } as never);
      vi.spyOn(customerRepository, 'getCustomerById').mockResolvedValue({
        id: 'CUST-101',
        name: 'Deepak Verma',
        maskedPhone: '+91 98***12345',
        maskedEmail: 'd***@example.com',
        locality: 'Jubilee Hills',
        status: 'ACTIVE',
        totalBookings: 2,
        registeredDate: '2026-12-01T10:00:00Z',
        fullAddress: 'Jubilee Hills, Hyderabad',
        addresses: [],
        activeBookings: 0,
        totalSpendINR: 5000,
        openGrievances: 0,
        bookings: [],
        complaints: [],
        notes: [],
      });

      renderApp(<CustomersListPage />, '/customers?customerId=CUST-101');
      const custCloseBtn = await screen.findByRole('button', { name: /Close dossier/i });
      await user.click(custCloseBtn);
      await waitFor(() => {
        expect(screen.queryByRole('dialog')).not.toBeInTheDocument();
        expect(screen.getByTestId('current-route')).not.toHaveTextContent('customerId=');
      });
    });

    it('preserves unaffected navigation for non-booking notifications (support ticket & customer registered)', async () => {
      const user = userEvent.setup();
      vi.spyOn(notificationRepository, 'getUnreadCount').mockResolvedValue(2);
      vi.spyOn(notificationRepository, 'getNotifications').mockResolvedValue({
        items: [
          {
            id: 'notif-tkt-1',
            event: 'TICKET_CREATED',
            title: 'New customer support ticket',
            body: 'Ticket TKT-501 opened.',
            category: 'SUPPORT',
            targetRoles: ['SUPER_ADMIN', 'OPERATIONS_ADMIN'],
            route: { type: 'ticket', id: 'TKT-501' },
            createdAt: '2026-12-07T08:05:00.000Z',
            readAt: null,
          },
          {
            id: 'notif-cust-1',
            event: 'CUSTOMER_REGISTERED',
            title: 'New customer registered',
            body: 'Meera registered.',
            category: 'CUSTOMER',
            targetRoles: ['SUPER_ADMIN', 'OPERATIONS_ADMIN'],
            route: { type: 'customer', id: 'CUST-999' },
            createdAt: '2026-12-07T08:04:00.000Z',
            readAt: null,
          },
        ],
        total: 2,
        unreadCount: 2,
      });
      vi.spyOn(notificationRepository, 'markAsRead').mockResolvedValue(undefined);

      renderApp(
        <div>
          <NotificationBell />
          <Routes>
            <Route path="/dashboard" element={<div>Dashboard</div>} />
            <Route path="/support" element={<div>Support Page</div>} />
            <Route path="/customers" element={<div>Customers Page</div>} />
          </Routes>
        </div>,
        '/dashboard'
      );

      await user.click(await screen.findByTestId('notification-bell-button'));
      await user.click(await screen.findByTestId('notification-item-notif-tkt-1'));
      expect(await screen.findByTestId('current-route')).toHaveTextContent('/support?ticketId=TKT-501');

      await user.click(screen.getByTestId('notification-bell-button'));
      await user.click(await screen.findByTestId('notification-item-notif-cust-1'));
      expect(await screen.findByTestId('current-route')).toHaveTextContent('/customers?customerId=CUST-999');
    });
  });
});
