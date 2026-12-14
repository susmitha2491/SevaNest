import React from 'react';
import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';
import { render, screen, waitFor } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { MemoryRouter, Route, Routes, useLocation } from 'react-router-dom';
import { useAuthStore } from '../core/auth/authStore';
import { PERMISSIONS } from '../core/rbac/permissions';
import { dashboardRepository } from '../features/dashboard/data/dashboardRepository';
import { paymentRepository } from '../features/payments/data/paymentRepository';
import { OperationalAlertItem, OperationsAdminDashboardData } from '../features/dashboard/domain/types';
import { PaymentTransaction } from '../features/payments/domain/types';
import { OperationalAlertsPage } from '../features/dashboard/presentation/OperationalAlertsPage';
import { OperationalAlertsDrawer } from '../features/dashboard/presentation/OperationalAlertsDrawer';
import { OperationsAdminDashboard } from '../features/dashboard/presentation/OperationsAdminDashboard';
import { PaymentsListPage } from '../features/payments/presentation/PaymentsListPage';

const EXCEPTION_ID = 'cf717490-db3f-4e03-9a7f-d36a017d07f4';
const PAYMENT_ID = '01a1b03d-8c42-7225-8e5a-9636ab262af7';
const BOOKING_ID = '01a1b038-15fb-770d-89c1-9ce39a725db7';
const TICKET_ID = '01a2544d-b6cc-701b-a982-0eeda1b6b9af';
const WORKER_PROFILE_ID = '01a25e3a-13b9-710c-9a53-1929d896cd12';

const REFUND_STUCK_ALERT: OperationalAlertItem = {
  id: '2ef104ab-d312-4a10-93fe-289852d67025',
  type: 'PAYMENT_EXCEPTION',
  severity: 'CRITICAL',
  status: 'OPEN',
  title: 'Money problem: REFUND_STUCK',
  entityType: 'payment_exception',
  entityId: EXCEPTION_ID,
  detail: {
    kind: 'REFUND_STUCK',
    paymentId: PAYMENT_ID,
    requiredAction: 'CHECK_GATEWAY_DASHBOARD_AND_RECONCILE_MANUALLY',
  },
  occurrences: 1,
  createdAt: '2026-12-02T17:34:01.382Z',
  lastSeenAt: '2026-12-02T17:34:01.382Z',
  acknowledgedAt: null,
  resolvedAt: null,
  resolutionNote: null,
};

const OTHER_ALERTS: OperationalAlertItem[] = [
  {
    id: 'alt-booking-1',
    type: 'BOOKING_NEEDS_MATCH',
    severity: 'WARNING',
    status: 'OPEN',
    title: 'A booking has no worker: the matched worker did not respond in time',
    entityType: 'booking',
    entityId: BOOKING_ID,
    occurrences: 1,
    createdAt: '2026-12-11T04:15:11.773Z',
  },
  {
    id: 'alt-ticket-1',
    type: 'SUPPORT_SLA_BREACH',
    severity: 'CRITICAL',
    status: 'OPEN',
    title: 'Support SLA breach on priority grievance',
    entityType: 'support_ticket',
    entityId: TICKET_ID,
    detail: { priority: 'HIGH' },
    occurrences: 1,
    createdAt: '2026-12-09T06:18:28.940Z',
  },
  {
    id: 'alt-worker-1',
    type: 'WORKER_VERIFIED',
    severity: 'INFO',
    status: 'OPEN',
    title: 'Worker SEVA00000095 is verified and ready for activation',
    entityType: 'worker_profile',
    entityId: WORKER_PROFILE_ID,
    detail: { applicationReference: 'SEVA00000095' },
    occurrences: 1,
    createdAt: '2026-12-10T04:38:19.945Z',
  },
];

const MATCHING_REFUND_PAYMENT: PaymentTransaction = {
  id: PAYMENT_ID,
  customerId: '01a17bcf-d1a5-714e-bf97-7a9a6cefe4a0',
  customerName: 'Kavitha Sharma',
  customerPhoneMasked: '+91 98*** **321',
  bookingRef: 'BK-01A1B038',
  bookingId: BOOKING_ID,
  serviceCategory: 'Cook',
  feeType: 'BOOKING_FEE',
  feeCode: 'BOOKING_FEE',
  feeDescription: 'Initial Matching & Candidate Shortlist Fee',
  amountINR: 500,
  amountMinor: 50000,
  paymentMethod: 'netbanking',
  paymentMethodDetail: 'BARB_R',
  gatewayRef: 'pay_TwqPwtcAUtADpx',
  providerOrderId: 'order_TwqP70yOwKVFAm',
  providerPaymentId: 'pay_TwqPwtcAUtADpx',
  receiptNumber: 'RCPT-20261106-2A5B0B66',
  status: 'REFUND_PENDING',
  rawStatus: 'REFUND_PENDING',
  refundStatus: 'REFUND_PENDING',
  timestamp: '2026-11-06T09:44:00.578Z',
  createdAt: '2026-11-06T09:43:06.050Z',
  paidAt: '2026-11-06T09:44:00.578Z',
  breakdown: {
    baseAmount: 423.73,
    gstAmount: 76.27,
    platformCommission: 423.73,
  },
  refund: {
    refundStatus: 'REFUND_PENDING',
    refundAmountINR: 500,
    refundReason: 'Customer requested cancellation refund',
  },
};

function createTestQueryClient() {
  return new QueryClient({
    defaultOptions: {
      queries: { retry: false, gcTime: 0 },
      mutations: { retry: false },
    },
  });
}

const LocationProbe: React.FC = () => {
  const location = useLocation();
  return <div data-testid="location-probe">{`${location.pathname}${location.search}`}</div>;
};

function renderWithRouter(ui: React.ReactElement, initialEntry = '/alerts') {
  const queryClient = createTestQueryClient();
  return render(
    <QueryClientProvider client={queryClient}>
      <MemoryRouter initialEntries={[initialEntry]}>
        <LocationProbe />
        {ui}
      </MemoryRouter>
    </QueryClientProvider>
  );
}

function buildDashboardPayload(alerts: OperationalAlertItem[]): OperationsAdminDashboardData {
  return {
    generatedAt: '2026-12-11T06:00:00.000Z',
    kpis: {
      totalBookings: 10,
      totalCustomers: 20,
      totalWorkers: 15,
      verifiedAndActiveWorkers: 12,
      newBookingRequests: 2,
      bookingsAwaitingMatching: 1,
      scheduledTrialsToday: 1,
      bookingsAwaitingConfirmation: 1,
      activeLiveEngagements: 4,
      replacementRequests: 0,
      pendingVerificationCases: 1,
      openDisputes: 0,
      pendingRefunds: 1,
      expiringVerifications: 0,
    },
    queues: {
      NEW_REQUESTS: [],
      MATCHING: [],
      TRIALS: [],
      CONFIRMATIONS: [],
      ACTIVE_SERVICES: [],
      REPLACEMENTS: [],
      REFUNDS: [],
      FOLLOW_UPS: [],
      SUPPORT_HANDOFFS: [],
    },
    sections: {
      alerts: {
        open: alerts.length,
        critical: alerts.filter((a) => a.severity === 'CRITICAL').length,
        warning: alerts.filter((a) => a.severity === 'WARNING').length,
        info: alerts.filter((a) => a.severity === 'INFO').length,
      },
    },
    operationsOverview: {
      reportingDateIST: '2026-12-11',
      newCustomersToday: 1,
      newWorkersToday: 1,
      customersTotal: 20,
      customersVerified: 18,
      customersPendingVerification: 2,
      availableWorkers: 8,
      workersVerifiedCount: 12,
      workersWithActiveBooking: 4,
      openAlertsList: alerts,
      recentActivity: [],
      activityAvailable: true,
    },
  };
}

describe('REFUND_STUCK Operational Alert Inspection Navigation', () => {
  beforeEach(() => {
    vi.restoreAllMocks();
    useAuthStore.setState({
      isAuthenticated: true,
      accessToken: 'super-admin-token',
      user: {
        id: '01a11eec-ff90-73c8-972a-b88e3151ada0',
        name: 'Super Administrator',
        email: 'sevanest@admin.in',
        role: 'SUPER_ADMIN',
        permissions: ['*'],
      },
    });
  });

  afterEach(() => {
    vi.restoreAllMocks();
  });

  it('uses detail.paymentId instead of exception entityId on /alerts and opens the matching payment', async () => {
    const user = userEvent.setup();

    vi.spyOn(dashboardRepository as Required<typeof dashboardRepository>, 'getOperationalAlerts').mockResolvedValue({
      items: [REFUND_STUCK_ALERT],
      total: 1,
      page: 1,
      limit: 15,
      totalPages: 1,
    });

    const getTransactionsSpy = vi
      .spyOn(paymentRepository, 'getTransactions')
      .mockImplementation(async (filter) => {
        if (filter?.searchTerm === PAYMENT_ID) {
          return {
            items: [MATCHING_REFUND_PAYMENT],
            totalCount: 1,
            page: 1,
            pageSize: 10,
            totalPages: 1,
            totalGrossCollectionsINR: 0,
          };
        }
        return {
          items: [],
          totalCount: 0,
          page: 1,
          pageSize: 10,
          totalPages: 1,
          totalGrossCollectionsINR: 0,
        };
      });

    vi.spyOn(paymentRepository, 'getFinancialOverview').mockResolvedValue({
      grossSettledCollectionsINR: 5000,
      totalLedgerRecords: 24,
      totalRefundedINR: 500,
    });

    const queryClient = createTestQueryClient();
    render(
      <QueryClientProvider client={queryClient}>
        <MemoryRouter initialEntries={['/alerts']}>
          <LocationProbe />
          <Routes>
            <Route path="/alerts" element={<OperationalAlertsPage />} />
            <Route path="/payments" element={<PaymentsListPage />} />
          </Routes>
        </MemoryRouter>
      </QueryClientProvider>
    );

    expect(await screen.findByText('Money problem: REFUND_STUCK')).toBeInTheDocument();
    const openPaymentBtn = screen.getByRole('button', { name: /Open Payment/i });
    await user.click(openPaymentBtn);

    await waitFor(() => {
      expect(screen.getByTestId('location-probe')).toHaveTextContent(
        `/payments?search=${PAYMENT_ID}`
      );
      expect(screen.getByTestId('location-probe').textContent).not.toContain(EXCEPTION_ID);
    });

    await waitFor(() => {
      expect(getTransactionsSpy).toHaveBeenCalledWith(
        expect.objectContaining({ searchTerm: PAYMENT_ID })
      );
    });

    expect(await screen.findByText('Kavitha Sharma')).toBeInTheDocument();
    expect(screen.getByText('BK-01A1B038')).toBeInTheDocument();

    await user.click(screen.getByRole('button', { name: /^View$/i }));
    expect(
      await screen.findByText(/Refund Settlement Details: Refund Pending/i)
    ).toBeInTheDocument();
    expect(screen.getByText(/Refund status: Pending confirmation from the payment service\./i)).toBeInTheDocument();
    expect(screen.queryByText(/gateway availability in this environment/i)).not.toBeInTheDocument();
    expect(screen.getByText('Customer requested cancellation refund')).toBeInTheDocument();
  });

  it('uses detail.paymentId instead of exception entityId in OperationsAdminDashboard Inspect action', async () => {
    const user = userEvent.setup();

    vi.spyOn(dashboardRepository, 'getOperationsAdminDashboard').mockResolvedValue(
      buildDashboardPayload([REFUND_STUCK_ALERT])
    );

    renderWithRouter(<OperationsAdminDashboard />, '/dashboard');

    expect(await screen.findByText('Money problem: REFUND_STUCK')).toBeInTheDocument();
    const inspectBtn = screen.getByRole('button', { name: /^Inspect$/i });
    await user.click(inspectBtn);

    expect(screen.getByTestId('location-probe')).toHaveTextContent(
      `/payments?search=${PAYMENT_ID}`
    );
    expect(screen.getByTestId('location-probe').textContent).not.toContain(EXCEPTION_ID);
  });

  it('uses detail.paymentId instead of exception entityId in OperationalAlertsDrawer', async () => {
    const user = userEvent.setup();
    const onClose = vi.fn();

    vi.spyOn(dashboardRepository as Required<typeof dashboardRepository>, 'getOperationalAlerts').mockResolvedValue({
      items: [REFUND_STUCK_ALERT],
      total: 1,
      page: 1,
      limit: 15,
      totalPages: 1,
    });

    renderWithRouter(<OperationalAlertsDrawer isOpen={true} onClose={onClose} />, '/dashboard');

    expect(await screen.findByText('Money problem: REFUND_STUCK')).toBeInTheDocument();
    await user.click(screen.getByRole('button', { name: /Open Payment/i }));

    expect(onClose).toHaveBeenCalledTimes(1);
    expect(screen.getByTestId('location-probe')).toHaveTextContent(
      `/payments?search=${PAYMENT_ID}`
    );
    expect(screen.getByTestId('location-probe').textContent).not.toContain(EXCEPTION_ID);
  });

  it('preserves existing navigation behavior for booking, support ticket, worker, and direct payment alerts', async () => {
    const user = userEvent.setup();
    const directPaymentAlert: OperationalAlertItem = {
      id: 'alt-direct-pay-1',
      type: 'PAYMENT_SETTLEMENT_DELAY',
      severity: 'WARNING',
      status: 'OPEN',
      title: 'Payment settlement delayed',
      entityType: 'payment',
      entityId: 'PAY-DIRECT-101',
      occurrences: 1,
      createdAt: '2026-12-11T05:00:00.000Z',
    };

    const allAlerts = [...OTHER_ALERTS, directPaymentAlert];

    vi.spyOn(dashboardRepository as Required<typeof dashboardRepository>, 'getOperationalAlerts').mockResolvedValue({
      items: allAlerts,
      total: allAlerts.length,
      page: 1,
      limit: 15,
      totalPages: 1,
    });

    const { unmount } = renderWithRouter(<OperationalAlertsPage />, '/alerts');
    expect(await screen.findByText('Payment settlement delayed')).toBeInTheDocument();

    await user.click(screen.getByRole('button', { name: /Open Booking/i }));
    expect(screen.getByTestId('location-probe')).toHaveTextContent(`/bookings?search=${BOOKING_ID}`);

    await user.click(screen.getByRole('button', { name: /Open Ticket/i }));
    expect(screen.getByTestId('location-probe')).toHaveTextContent(`/support?ticketId=${TICKET_ID}`);

    await user.click(screen.getByRole('button', { name: /Open Worker/i }));
    expect(screen.getByTestId('location-probe')).toHaveTextContent(`/workers?workerId=${WORKER_PROFILE_ID}`);

    await user.click(screen.getByRole('button', { name: /Open Payment/i }));
    expect(screen.getByTestId('location-probe')).toHaveTextContent('/payments?search=PAY-DIRECT-101');
    unmount();

    vi.spyOn(dashboardRepository, 'getOperationsAdminDashboard').mockResolvedValue(
      buildDashboardPayload(OTHER_ALERTS)
    );
    renderWithRouter(<OperationsAdminDashboard />, '/dashboard');
    expect(await screen.findByText('Support SLA breach on priority grievance')).toBeInTheDocument();

    const inspectBtns = screen.getAllByRole('button', { name: /^Inspect$/i });
    expect(inspectBtns).toHaveLength(3);
    await user.click(inspectBtns[0]);
    expect(screen.getByTestId('location-probe')).toHaveTextContent(`/bookings?search=${BOOKING_ID}`);
    await user.click(inspectBtns[1]);
    expect(screen.getByTestId('location-probe')).toHaveTextContent(`/support?ticketId=${TICKET_ID}`);
    await user.click(inspectBtns[2]);
    expect(screen.getByTestId('location-probe')).toHaveTextContent(`/workers?workerId=${WORKER_PROFILE_ID}`);
  });

  it('handles missing or invalid detail.paymentId safely without routing to exception entityId or unrelated payments', async () => {
    const invalidRefundAlerts: OperationalAlertItem[] = [
      {
        ...REFUND_STUCK_ALERT,
        id: 'alt-missing-detail',
        title: 'Money problem: REFUND_STUCK (missing detail)',
        detail: undefined,
      },
      {
        ...REFUND_STUCK_ALERT,
        id: 'alt-empty-pid',
        title: 'Money problem: REFUND_STUCK (blank paymentId)',
        detail: { kind: 'REFUND_STUCK', paymentId: '   ' },
      },
      {
        ...REFUND_STUCK_ALERT,
        id: 'alt-null-str-pid',
        title: 'Money problem: REFUND_STUCK (null literal)',
        detail: { kind: 'REFUND_STUCK', paymentId: 'null' },
      },
      {
        ...REFUND_STUCK_ALERT,
        id: 'alt-non-string-pid',
        title: 'Money problem: REFUND_STUCK (numeric paymentId)',
        detail: { kind: 'REFUND_STUCK', paymentId: 12345 },
      },
    ];

    vi.spyOn(dashboardRepository as Required<typeof dashboardRepository>, 'getOperationalAlerts').mockResolvedValue({
      items: invalidRefundAlerts,
      total: invalidRefundAlerts.length,
      page: 1,
      limit: 15,
      totalPages: 1,
    });

    const pageRender = renderWithRouter(<OperationalAlertsPage />, '/alerts');
    expect(await screen.findByText('Money problem: REFUND_STUCK (missing detail)')).toBeInTheDocument();
    expect(screen.queryByRole('button', { name: /Open Payment/i })).not.toBeInTheDocument();
    // Acknowledge and Resolve remain available
    expect(screen.getAllByRole('button', { name: /^Acknowledge$/i })).toHaveLength(4);
    expect(screen.getAllByRole('button', { name: /^Resolve$/i })).toHaveLength(4);
    pageRender.unmount();

    const drawerRender = renderWithRouter(
      <OperationalAlertsDrawer isOpen={true} onClose={vi.fn()} />,
      '/dashboard'
    );
    expect(await screen.findByText('Money problem: REFUND_STUCK (blank paymentId)')).toBeInTheDocument();
    expect(screen.queryByRole('button', { name: /Open Payment/i })).not.toBeInTheDocument();
    drawerRender.unmount();

    vi.spyOn(dashboardRepository, 'getOperationsAdminDashboard').mockResolvedValue(
      buildDashboardPayload(invalidRefundAlerts)
    );
    renderWithRouter(<OperationsAdminDashboard />, '/dashboard');
    expect(await screen.findByText('Money problem: REFUND_STUCK (numeric paymentId)')).toBeInTheDocument();
    expect(screen.queryByRole('button', { name: /^Inspect$/i })).not.toBeInTheDocument();
  });

  it('hides payment inspection navigation when user lacks payment.view permission', async () => {
    useAuthStore.setState({
      isAuthenticated: true,
      accessToken: 'ops-no-payment-token',
      user: {
        id: 'ops-no-pay-1',
        name: 'Restricted Ops Admin',
        email: 'ops.restricted@sevanest.example.com',
        role: 'OPERATIONS_ADMIN',
        permissions: [
          PERMISSIONS.DASHBOARD_VIEW,
          PERMISSIONS.ALERT_VIEW,
          PERMISSIONS.ALERT_MANAGE,
          PERMISSIONS.BOOKINGS_VIEW,
        ],
      },
    });

    const alerts = [REFUND_STUCK_ALERT, OTHER_ALERTS[0]];

    vi.spyOn(dashboardRepository as Required<typeof dashboardRepository>, 'getOperationalAlerts').mockResolvedValue({
      items: alerts,
      total: alerts.length,
      page: 1,
      limit: 15,
      totalPages: 1,
    });

    const pageRender = renderWithRouter(<OperationalAlertsPage />, '/alerts');
    expect(await screen.findByText('Money problem: REFUND_STUCK')).toBeInTheDocument();
    expect(screen.queryByRole('button', { name: /Open Payment/i })).not.toBeInTheDocument();
    expect(screen.getByRole('button', { name: /Open Booking/i })).toBeInTheDocument();
    pageRender.unmount();

    const drawerRender = renderWithRouter(
      <OperationalAlertsDrawer isOpen={true} onClose={vi.fn()} />,
      '/dashboard'
    );
    expect(await screen.findByText('Money problem: REFUND_STUCK')).toBeInTheDocument();
    expect(screen.queryByRole('button', { name: /Open Payment/i })).not.toBeInTheDocument();
    expect(screen.getByRole('button', { name: /Open Booking/i })).toBeInTheDocument();
    drawerRender.unmount();

    vi.spyOn(dashboardRepository, 'getOperationsAdminDashboard').mockResolvedValue(
      buildDashboardPayload(alerts)
    );
    renderWithRouter(<OperationsAdminDashboard />, '/dashboard');
    expect(await screen.findByText('Money problem: REFUND_STUCK')).toBeInTheDocument();
    // Only the booking alert gets an Inspect button; REFUND_STUCK does not
    const inspectBtns = screen.getAllByRole('button', { name: /^Inspect$/i });
    expect(inspectBtns).toHaveLength(1);
    await userEvent.setup().click(inspectBtns[0]);
    expect(screen.getByTestId('location-probe')).toHaveTextContent(`/bookings?search=${BOOKING_ID}`);
  });
});
