/* global */
import { describe, it, expect, beforeEach, vi } from 'vitest';
import { render, screen, waitFor } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import React from 'react';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { MemoryRouter, useLocation } from 'react-router-dom';
import { useAuthStore } from '../core/auth/authStore';
import { PERMISSIONS } from '../core/rbac/permissions';
import { httpClient } from '../core/api/httpClient';
import { SuperAdminDashboard } from '../features/dashboard/presentation/SuperAdminDashboard';
import {
  dashboardRepository,
  resolveReconciledVerifiedWorkforceCount,
} from '../features/dashboard/data/dashboardRepository';
import { FunnelChart } from '../features/dashboard/presentation/analytics/charts/FunnelChart';
import { BarChart } from '../features/dashboard/presentation/analytics/charts/BarChart';
import { PaymentsListPage } from '../features/payments/presentation/PaymentsListPage';
import { paymentRepository } from '../features/payments/data/paymentRepository';
import { RealSupportRepository } from '../features/support/data/supportRepository';
import { TicketDetailModal } from '../features/support/presentation/TicketDetailModal';
import { BookingDetailModal } from '../features/bookings/presentation/BookingDetailModal';
import { BookingsListPage } from '../features/bookings/presentation/BookingsListPage';
import { bookingRepository } from '../features/bookings/data/bookingRepository';
import { CustomersListPage } from '../features/customers/presentation/CustomersListPage';
import { customerRepository } from '../features/customers/data/customerRepository';
import { isPartialWorkerIdSearch, workerRepository } from '../features/workers/data/workerRepository';
import { RealVerificationRepository, verificationRepository } from '../features/verification/data/verificationRepository';
import { VerificationQueuePage } from '../features/verification/presentation/VerificationQueuePage';
import { ConfigurationMastersPage } from '../features/configuration/presentation/ConfigurationMastersPage';
import { configurationRepository } from '../features/configuration/data/configurationRepository';
import { authRepository } from '../features/auth/data/authRepository';

const LocationDisplay: React.FC = () => {
  const loc = useLocation();
  return <div data-testid="current-route">{loc.pathname + loc.search}</div>;
};

function renderWithProviders(ui: React.ReactElement, initialPath = '/') {
  const queryClient = new QueryClient({
    defaultOptions: {
      queries: { retry: false, gcTime: 0 },
      mutations: { retry: false },
    },
  });

  return render(
    <QueryClientProvider client={queryClient}>
      <MemoryRouter initialEntries={[initialPath]}>
        {ui}
        <LocationDisplay />
      </MemoryRouter>
    </QueryClientProvider>
  );
}

describe('Super Admin Sheet — Open Bugs Regression Suite', () => {
  beforeEach(() => {
    vi.restoreAllMocks();
    useAuthStore.getState().setSession(
      {
        id: 'STAFF-SUPER-01',
        name: 'Super Administrator',
        email: 'sevanest@admin.in',
        role: 'SUPER_ADMIN',
        permissions: Object.values(PERMISSIONS),
      },
      'super-admin-token'
    );
  });

  it('BUG-25: supports partial hyphenated numeric/hex UUID fragments in worker search', () => {
    expect(isPartialWorkerIdSearch('7254-8890')).toBe(true);
    expect(isPartialWorkerIdSearch('01a23c66-3fcd')).toBe(true);
    expect(isPartialWorkerIdSearch('17ae45c8')).toBe(true);
    expect(isPartialWorkerIdSearch('Sunita Devi')).toBe(false);
  });

  it('BUG-33 & BUG-49: excludes unassigned escalated/replacement tickets from Open Inquiries count and list', async () => {
    const repo = new RealSupportRepository();
    vi.spyOn(httpClient, 'get').mockResolvedValue({
      data: {
        success: true,
        data: [
          { id: 'TKT-OPEN-1', status: 'OPEN', createdAt: '2026-12-01T10:00:00Z' },
          { id: 'TKT-ESC-UNASSIGNED', status: 'ESCALATED', createdAt: '2026-12-01T09:00:00Z' },
          { id: 'TKT-REP-UNASSIGNED', status: 'REPLACEMENT_INITIATED', createdAt: '2026-12-01T08:00:00Z' },
          { id: 'TKT-CLOSED-1', status: 'CLOSED', createdAt: '2026-12-01T07:00:00Z' },
        ],
        meta: { total: 4, page: 1, limit: 10 },
      },
    } as never);

    const res = await repo.getTickets({ status: 'CREATED', page: 1, pageSize: 10 });
    expect(res.unassignedCount).toBe(1);
    expect(res.escalatedCount).toBe(2);
    expect(res.resolvedTodayCount).toBe(1);
    expect(res.totalCount).toBe(1);
    expect(res.items.map((t) => t.id)).toEqual(['TKT-OPEN-1']);
  });

  it('BUG-34: TicketDetailModal normalizes CLOSED ticket badge and archive banner to RESOLVED', () => {
    renderWithProviders(
      <TicketDetailModal
        isOpen={true}
        onClose={() => { }}
        ticket={{
          id: 'TKT-CLOSED-42',
          complainantId: 'C-1',
          complainantName: 'Ramesh',
          complainantType: 'CUSTOMER',
          complainantPhoneMasked: '+91 90000 11111',
          serviceCategory: 'Cook',
          disputeCategory: 'OTHER',
          description: 'Resolved issue',
          priority: 'LOW',
          slaStatus: 'NORMAL',
          status: 'CLOSED',
          createdAt: '2026-12-01T10:00:00Z',
          caseNotes: [],
        }}
      />
    );

    expect(screen.getByText('Resolved')).toBeInTheDocument();
    expect(screen.queryByText('Closed')).not.toBeInTheDocument();
    expect(screen.getByText(/This grievance case has been/i)).toHaveTextContent('RESOLVED');
  });

  it('BUG-44: PaymentsListPage replaces USD receipt icon with FileText on ledger KPI and tab', async () => {
    vi.spyOn(paymentRepository, 'getTransactions').mockResolvedValue({
      items: [],
      totalCount: 0,
      page: 1,
      pageSize: 10,
      totalPages: 1,
      totalGrossCollectionsINR: 5000,
    } as never);
    vi.spyOn(paymentRepository, 'getFinancialOverview').mockResolvedValue({
      grossSettledCollectionsINR: 5000,
      totalLedgerRecords: 15,
      pendingSettlementsINR: 0,
      pendingSettlementsCount: 0,
      refundedINR: 0,
      refundedCount: 0,
    } as never);

    const { container } = renderWithProviders(<PaymentsListPage />, '/payments');
    await screen.findByText('Total Ledger Records');

    expect(container.querySelector('svg.lucide-receipt')).toBeNull();
    expect(container.querySelectorAll('svg.lucide-file-text').length).toBeGreaterThanOrEqual(2);
  });

  it('BUG-50 & BUG-57: Dashboard Replacement Volume and Police Verif Due KPI cards navigate to filtered queues', async () => {
    const user = userEvent.setup();
    vi.spyOn(dashboardRepository, 'getSuperAdminDashboard').mockResolvedValue({
      kpis: {
        grossBookings: 10,
        activeWorkforce: 5,
        verificationQueue: 4,
        activeGrievances: 2,
        replacementVolume: 6,
        platformRevenueINR: 1500,
        scheduledTrials: 3,
        policeVerifDue: 5,
      },
      queues: [],
    });

    renderWithProviders(<SuperAdminDashboard />, '/dashboard');

    await user.click(await screen.findByText(/Replacement Volume/i));
    await waitFor(() => {
      expect(screen.getByTestId('current-route')).toHaveTextContent(
        '/bookings?status=REPLACEMENT_REQUESTED'
      );
    });

    await user.click(screen.getByText(/Police Verif Due/i));
    await waitFor(() => {
      expect(screen.getByTestId('current-route')).toHaveTextContent(
        '/verification?checkType=POLICE_CLEARANCE'
      );
    });

    expect(resolveReconciledVerifiedWorkforceCount(33, 31)).toBe(31);
    expect(resolveReconciledVerifiedWorkforceCount(33, null)).toBe(33);

    await user.click(screen.getByText(/Active Workforce/i));
    await waitFor(() => {
      expect(screen.getByTestId('current-route')).toHaveTextContent(
        '/workers?verificationStatus=VERIFIED'
      );
    });
  });

  it('BUG-50 & BUG-56: RealVerificationRepository filters by checkType and VerificationQueuePage exposes ACTION_REQUIRED and police filter chip', async () => {
    const repo = new RealVerificationRepository();
    vi.spyOn(httpClient, 'get').mockImplementation((async (url: string) => {
      if (url === '/admin/workers') {
        return { data: { data: [], meta: { total: 0 } } };
      }
      return {
        data: {
          data: [
            {
              id: 'chk-1',
              workerId: 'w-police-due',
              workerName: 'Ravi Kumar',
              checkType: 'POLICE_CLEARANCE',
              status: 'SUBMITTED',
            },
            {
              id: 'chk-2',
              workerId: 'w-police-done',
              workerName: 'Anita Devi',
              checkType: 'POLICE_CLEARANCE',
              status: 'APPROVED',
            },
          ],
          meta: { total: 2 },
        },
      };
    }) as never);

    const queueRes = await repo.getVerificationQueue({ checkType: 'POLICE_CLEARANCE' });
    expect(queueRes.items.map((d) => d.workerId)).toEqual(['w-police-due']);

    vi.spyOn(verificationRepository, 'getVerificationQueue').mockResolvedValue({
      items: [],
      totalCount: 0,
      page: 1,
      pageSize: 10,
      totalPages: 1,
    });

    renderWithProviders(<VerificationQueuePage />, '/verification?checkType=POLICE_CLEARANCE');
    expect(await screen.findByTestId('verification-check-type-chip')).toHaveTextContent('Police Verification Due');

    const getSpy = vi.spyOn(httpClient, 'get').mockResolvedValue({ data: { data: [], meta: { total: 0 } } } as never);
    await repo.getVerificationQueue({ status: 'APPROVED' });
    expect(getSpy).toHaveBeenCalledWith(
      '/admin/verification/queue',
      expect.objectContaining({ params: expect.objectContaining({ status: 'REJECTED' }) })
    );
  });

  it('BUG-51: ConfigurationMastersPage filters Active Administrator Token Sessions to Last 3 Days and paginates at 10 rows per page without View Older Sessions', async () => {
    const user = userEvent.setup();
    const now = Date.now();
    vi.spyOn(configurationRepository, 'getServiceCategories').mockResolvedValue([]);
    vi.spyOn(authRepository, 'listSessions').mockResolvedValue(
      Array.from({ length: 12 }, (_, idx) => ({
        id: `sess-${idx + 1}`,
        deviceName: `Browser Device ${idx + 1}`,
        createdAt: new Date(now - (idx + 1) * 3600 * 1000).toISOString(),
        lastActiveAt: new Date(now - idx * 1800 * 1000).toISOString(),
        isCurrent: idx === 0,
      }))
    );

    renderWithProviders(<ConfigurationMastersPage />, '/configuration?tab=security');
    expect(await screen.findByTestId('sessions-window-badge')).toHaveTextContent('Last 3 Days');
    expect(screen.queryByTestId('toggle-older-sessions-btn')).not.toBeInTheDocument();
    expect(await screen.findByTestId('active-sessions-pagination')).toHaveTextContent(
      'Showing 1–10 of 12 sessions'
    );
    expect(screen.getByText('Page 1 of 2')).toBeInTheDocument();
    expect(screen.getByRole('button', { name: 'Previous' })).toBeDisabled();
    expect(screen.getByText('Browser Device 1')).toBeInTheDocument();
    expect(screen.queryByText('Browser Device 11')).not.toBeInTheDocument();

    await user.click(screen.getByRole('button', { name: 'Next' }));
    expect(screen.getByTestId('active-sessions-pagination')).toHaveTextContent(
      'Showing 11–12 of 12 sessions'
    );
    expect(screen.getByText('Page 2 of 2')).toBeInTheDocument();
    expect(screen.getByRole('button', { name: 'Next' })).toBeDisabled();
    expect(screen.getByText('Browser Device 11')).toBeInTheDocument();
  });

  it('BUG-53 & BUG-54: FunnelChart keeps stage badges unwrapped and BarChart rotates crowded X-axis labels', () => {
    render(
      <div>
        <FunnelChart
          stages={[
            { name: 'Requested Bookings', count: 20 },
            { name: 'Trial Completed', count: 10 },
          ]}
        />
        <BarChart
          data={[
            { label: 'House Maid', value: 12 },
            { label: 'Cook', value: 9 },
            { label: 'Driver', value: 7 },
            { label: 'Babysitter', value: 5 },
            { label: 'Elderly Care Helper', value: 4 },
            { label: 'Cleaning Helper', value: 3 },
          ]}
        />
      </div>
    );

    const stageBadge = screen.getByText('Stage 1');
    expect(stageBadge).toHaveStyle({ whiteSpace: 'nowrap' });

    const rotatedAxisText = screen.getByText('House Maid').closest('text');
    expect(rotatedAxisText?.getAttribute('transform')).toContain('rotate(-35');
  });

  it('BUG-58: BookingDetailModal formats cancellation reason spacing cleanly', () => {
    renderWithProviders(
      <BookingDetailModal
        isOpen={true}
        onClose={() => { }}
        booking={{
          id: 'BK-901',
          customerId: 'C-1',
          customerName: 'Asha',
          customerPhoneMasked: '+91 90000 11111',
          customerLocality: 'Kondapur',
          serviceCategory: 'House Maid',
          engagementType: 'FULL_TIME_LIVE_OUT',
          timingShift: 'Daily',
          salaryBudgetMax: 12000,
          status: 'CANCELLED',
          cancelReason: 'Other:QA functional test',
          createdAt: '2026-12-01T10:00:00Z',
          platformFeePaid: true,
          platformFeeAmount: 499,
          internalNotes: [],
        }}
      />
    );

    expect(screen.getByTestId('booking-cancel-reason-row')).toHaveTextContent(
      'Cancellation Reason: Other - QA functional test'
    );
    expect(screen.getByTestId('booking-cancel-reason-value')).toHaveTextContent('Other - QA functional test');
  });

  it('BUG-59: closing booking or customer detail modals opened via deep link does not auto-reopen', async () => {
    const user = userEvent.setup();
    vi.spyOn(workerRepository as Required<typeof workerRepository>, 'getServiceCategoriesCatalog').mockResolvedValue([]);
    vi.spyOn(workerRepository as Required<typeof workerRepository>, 'getServiceAreasCatalog').mockResolvedValue([]);
    vi.spyOn(bookingRepository, 'getBookings').mockResolvedValue({
      items: [],
      totalCount: 0,
      page: 1,
      pageSize: 6,
      totalPages: 1,
    } as never);
    vi.spyOn(bookingRepository, 'getBookingById').mockResolvedValue({
      id: 'BK-LINK-1',
      customerId: 'C-1',
      customerName: 'Priya',
      customerPhoneMasked: '+91 90000 11111',
      customerLocality: 'Madhapur',
      serviceCategory: 'Cook',
      engagementType: 'PART_TIME',
      timingShift: 'Morning',
      salaryBudgetMax: 5000,
      status: 'CANCELLED',
      createdAt: '2026-12-01T10:00:00Z',
      platformFeePaid: true,
      platformFeeAmount: 499,
      internalNotes: [],
    });

    const { unmount } = renderWithProviders(<BookingsListPage />, '/bookings?bookingId=BK-LINK-1');
    expect(await screen.findByText(/Booking Details: BK-LINK-1/i)).toBeInTheDocument();
    await user.click(screen.getByRole('button', { name: /Close booking modal/i }));
    await waitFor(() => {
      expect(screen.queryByText(/Booking Details: BK-LINK-1/i)).not.toBeInTheDocument();
      expect(screen.getByTestId('current-route')).not.toHaveTextContent('bookingId=');
    });
    unmount();

    vi.spyOn(customerRepository, 'getCustomersPage').mockResolvedValue({
      items: [],
      totalCount: 0,
      page: 1,
      pageSize: 10,
      totalPages: 1,
    } as never);
    vi.spyOn(customerRepository, 'getCustomerById').mockResolvedValue({
      id: 'CUST-LINK-1',
      name: 'Kavya',
      maskedPhone: '+91 98888 77777',
      maskedEmail: 'k***@example.com',
      locality: 'Kondapur',
      status: 'ACTIVE',
      totalBookings: 1,
      registeredDate: '2026-12-01T10:00:00Z',
      fullAddress: 'Kondapur, Hyderabad',
      addresses: [],
      activeBookings: 0,
      totalSpendINR: 5000,
      openGrievances: 0,
      bookings: [],
      complaints: [],
      notes: [],
    });

    renderWithProviders(<CustomersListPage />, '/customers?customerId=CUST-LINK-1');
    expect(await screen.findByText('Kavya')).toBeInTheDocument();
    await user.click(screen.getByRole('button', { name: /Close dossier/i }));
    await waitFor(() => {
      expect(screen.queryByRole('dialog')).not.toBeInTheDocument();
      expect(screen.getByTestId('current-route')).not.toHaveTextContent('customerId=');
    });
  });
});
