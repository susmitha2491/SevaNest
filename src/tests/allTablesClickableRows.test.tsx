import { describe, it, expect, beforeEach, vi } from 'vitest';
import { render, screen, fireEvent, waitFor, within } from '@testing-library/react';
import React from 'react';
import { MemoryRouter, useLocation } from 'react-router-dom';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { BookingsListPage } from '../features/bookings/presentation/BookingsListPage';
import { CustomersListPage } from '../features/customers/presentation/CustomersListPage';
import { PaymentsListPage } from '../features/payments/presentation/PaymentsListPage';
import { SupportTicketsPage } from '../features/support/presentation/SupportTicketsPage';
import { AuditTrailPage } from '../features/audit/presentation/AuditTrailPage';
import { AttendanceLogsPage } from '../features/attendance/presentation/AttendanceLogsPage';
import { RatingsReviewsPage } from '../features/ratings/presentation/RatingsReviewsPage';
import { ConfigurationMastersPage } from '../features/configuration/presentation/ConfigurationMastersPage';
import { CustomerDetailModal } from '../features/customers/presentation/CustomerDetailModal';
import { VerificationExecutiveDashboard } from '../features/dashboard/presentation/VerificationExecutiveDashboard';
import { VerificationCheckStatusView } from '../features/verification/presentation/VerificationCheckStatusView';
import { VerificationDocumentReviewView } from '../features/verification/presentation/VerificationDocumentReviewView';
import { bookingRepository } from '../features/bookings/data/bookingRepository';
import { ratingRepository } from '../features/ratings/data/ratingRepository';
import { configurationRepository } from '../features/configuration/data/configurationRepository';
import { dashboardRepository } from '../features/dashboard/data/dashboardRepository';
import { customerRepository } from '../features/customers/data/customerRepository';
import { verificationRepository } from '../features/verification/data/verificationRepository';
import { useAuthStore } from '../core/auth/authStore';
import { PERMISSIONS } from '../core/rbac/permissions';

function LocationProbe() {
  const location = useLocation();
  return <div data-testid="location-probe">{`${location.pathname}${location.search}`}</div>;
}

function renderWithProviders(ui: React.ReactElement, initialEntry = '/') {
  const queryClient = new QueryClient({
    defaultOptions: {
      queries: { retry: false, gcTime: 0 },
    },
  });

  return render(
    <QueryClientProvider client={queryClient}>
      <MemoryRouter initialEntries={[initialEntry]}>
        {ui}
        <LocationProbe />
      </MemoryRouter>
    </QueryClientProvider>
  );
}

describe('Portal-Wide Table Row-Click Isolation & Explicit Action Controls', () => {
  beforeEach(() => {
    vi.restoreAllMocks();
    useAuthStore.setState({
      user: {
        id: 'admin-01',
        name: 'Super Admin',
        email: 'admin@sevanest.internal',
        role: 'SUPER_ADMIN',
        permissions: Object.values(PERMISSIONS),
      },
      accessToken: 'test-token',
      isAuthenticated: true,
    });
  });

  it('Booking Management: clicking row does not open details; explicit View and Match Workers act independently', async () => {
    renderWithProviders(<BookingsListPage />);

    expect(await screen.findByRole('heading', { name: /Booking & Service Management/i })).toBeInTheDocument();
    const idCell = await screen.findByText('B-84920');
    const row = idCell.closest('tr')!;

    expect(row).not.toHaveAttribute('role', 'button');
    expect(row).not.toHaveClass('clickable-table-row');

    // Clicking informational cell or empty row area must NOT open Booking Details modal
    fireEvent.click(idCell);
    fireEvent.click(row);
    expect(screen.queryByRole('heading', { name: /Booking Details:/i })).not.toBeInTheDocument();

    // Other action buttons (e.g. Match Workers / Schedule Trial) open only their own workflow, NOT View Details
    const rowButtons = within(row).getAllByRole('button');
    const secondaryAction = rowButtons.find((btn) => !btn.textContent?.includes('View'));
    expect(secondaryAction).toBeDefined();
    fireEvent.click(secondaryAction!);
    expect(screen.queryByRole('heading', { name: /Booking Details:/i })).not.toBeInTheDocument();
    const closeBtn = screen.queryAllByRole('button', { name: /Close|Cancel/i })[0];
    if (closeBtn) fireEvent.click(closeBtn);

    // Explicit View button opens Booking Details
    fireEvent.click(within(row).getByRole('button', { name: /^View$/i }));
    await waitFor(() => {
      expect(screen.getByRole('heading', { name: /Booking Details:/i })).toBeInTheDocument();
    });
  });

  it('Customer Management: clicking row does not open details; View Profile and Suspend trigger only their own modals', async () => {
    renderWithProviders(<CustomersListPage />);

    expect(await screen.findByRole('heading', { name: /Customer Accounts & Households/i })).toBeInTheDocument();
    const customerName = await screen.findByText('Anand Sharma');
    const row = customerName.closest('tr')!;

    expect(row).not.toHaveAttribute('role', 'button');
    expect(row).not.toHaveClass('clickable-table-row');

    // Row click / cell click must NOT open Customer Profile modal
    fireEvent.click(customerName);
    fireEvent.click(row);
    expect(screen.queryByText(/1\. Profile & Household/i)).not.toBeInTheDocument();

    // Explicit Suspend button opens Suspend confirmation, NOT profile modal
    fireEvent.click(within(row).getByRole('button', { name: /Suspend customer Anand Sharma/i }));
    expect(await screen.findByRole('dialog')).toBeInTheDocument();
    expect(screen.queryByText(/1\. Profile & Household/i)).not.toBeInTheDocument();
    fireEvent.click(screen.getByRole('button', { name: /^Cancel$/i }));

    // Explicit View Profile opens customer detail modal
    fireEvent.click(within(row).getByRole('button', { name: /View profile for Anand Sharma/i }));
    await waitFor(() => {
      expect(screen.getByText(/1\. Profile & Household/i)).toBeInTheDocument();
    });
  });

  it('Payments Ledger: clicking row or pressing Enter does not open modal; View opens Transaction Details and Booking Link navigates independently', async () => {
    renderWithProviders(<PaymentsListPage />);

    expect(await screen.findByRole('heading', { name: /Financial Transactions/i })).toBeInTheDocument();
    const firstRow = (await screen.findAllByRole('button', { name: /^View$/i }))[0].closest('tr')!;

    expect(firstRow).not.toHaveAttribute('role', 'button');
    expect(firstRow).not.toHaveClass('clickable-table-row');

    fireEvent.click(firstRow);
    fireEvent.keyDown(firstRow, { key: 'Enter', code: 'Enter' });
    expect(screen.queryByRole('heading', { name: /Transaction:/i })).not.toBeInTheDocument();

    // Clicking explicit View opens Transaction Detail Modal
    fireEvent.click(within(firstRow).getByRole('button', { name: /^View$/i }));
    await waitFor(() => {
      expect(screen.getByRole('heading', { name: /Transaction:/i })).toBeInTheDocument();
    });

    // Close modal and click explicit booking link in row -> navigates without opening Transaction modal
    fireEvent.click(screen.getAllByRole('button', { name: /^Close$/i })[0]);
    const bookingLink = within(firstRow).queryByRole('link');
    if (bookingLink) {
      fireEvent.click(bookingLink);
      expect(screen.getByTestId('location-probe').textContent).toContain('/bookings?search=');
      expect(screen.queryByRole('heading', { name: /Transaction:/i })).not.toBeInTheDocument();
    }
  });

  it('Support Queue: clicking row does not open modal; View Chat and Resolve act independently', async () => {
    renderWithProviders(<SupportTicketsPage />);

    expect(await screen.findByRole('heading', { name: /Support Grievance & SLA Queue/i })).toBeInTheDocument();
    const viewBtns = await screen.findAllByRole('button', { name: /View Chat for support ticket/i });
    const firstRow = viewBtns[0].closest('tr')!;

    expect(firstRow).not.toHaveAttribute('role', 'button');
    expect(firstRow).not.toHaveClass('clickable-table-row');

    fireEvent.click(firstRow);
    expect(screen.queryByRole('heading', { name: /Grievance Case:/i })).not.toBeInTheDocument();

    // Explicit View Chat button opens Support Ticket Detail Modal
    fireEvent.click(viewBtns[0]);
    await waitFor(() => {
      expect(screen.getByRole('heading', { name: /Grievance Case:/i })).toBeInTheDocument();
    });
  });

  it('Audit Trail: clicking row does not open modal; explicit Inspect button opens Audit Detail Modal', async () => {
    renderWithProviders(<AuditTrailPage />);

    expect(await screen.findByRole('heading', { name: /Authoritative Platform Audit Trail/i })).toBeInTheDocument();
    const inspectBtns = await screen.findAllByRole('button', { name: /Inspect/i });
    const firstRow = inspectBtns[0].closest('tr')!;

    expect(firstRow).not.toHaveAttribute('role', 'button');
    expect(firstRow).not.toHaveClass('clickable-table-row');

    fireEvent.click(firstRow);
    expect(screen.queryByText(/Target Entity/i)).not.toBeInTheDocument();

    fireEvent.click(inspectBtns[0]);
    await waitFor(() => {
      expect(screen.getByText(/Target Entity/i)).toBeInTheDocument();
    });
  });

  it('Attendance & Daily Logs: row click does not open Details; Details button and Booking Ref link act independently', async () => {
    vi.spyOn(bookingRepository as Required<typeof bookingRepository>, 'getAllAttendanceOverview').mockResolvedValue({
      entries: [
        {
          id: 'att-row-1',
          bookingId: '01a11ef9-23f7-721c-9469-11b11aac0abb',
          workerId: 'WRK-101',
          date: '2026-12-10',
          status: 'PRESENT',
          markedByRole: 'WORKER',
          history: [],
        },
      ],
      bookings: [
        {
          id: '01a11ef9-23f7-721c-9469-11b11aac0abb',
          customerId: 'CUST-1',
          customerName: 'Ananya Rao',
          customerPhoneMasked: '+91 98*** 00001',
          customerLocality: 'Madhapur',
          assignedWorkerId: 'WRK-101',
          assignedWorkerName: 'Lakshmi Devi',
          serviceCategory: 'Cook',
          engagementType: 'FULL_TIME',
          timingShift: '08:00 - 18:00',
          salaryBudgetMax: 12000,
          status: 'ACTIVE',
          createdAt: '2026-12-01T00:00:00.000Z',
          serviceStartDate: '2026-12-02',
          actualStartDate: '2026-12-02',
          platformFeePaid: true,
          platformFeeAmount: 499,
          internalNotes: [],
        },
      ],
      isComplete: true,
      failedBookingsCount: 0,
    });

    renderWithProviders(<AttendanceLogsPage />);

    const detailsBtn = await screen.findByRole('button', { name: /^Details$/i });
    const row = detailsBtn.closest('tr')!;
    const customerCell = within(row).getByText('Ananya Rao');
    expect(row).not.toHaveClass('clickable-table-row');

    // Informational cell click does NOT open Attendance Details modal
    fireEvent.click(customerCell);
    expect(screen.queryByRole('heading', { name: /Attendance Log Details/i })).not.toBeInTheDocument();

    // Explicit Booking Ref link navigates without opening Details modal
    const bookingRefBtn = within(row).getByTitle('Booking ID: 01a11ef9-23f7-721c-9469-11b11aac0abb');
    fireEvent.click(bookingRefBtn);
    expect(screen.getByTestId('location-probe').textContent).toContain('/bookings?search=01a11ef9-23f7-721c-9469-11b11aac0abb');
    expect(screen.queryByRole('heading', { name: /Attendance Log Details/i })).not.toBeInTheDocument();

    // Explicit Details button opens Attendance Details modal
    fireEvent.click(within(row).getByRole('button', { name: /^Details$/i }));
    expect(await screen.findByRole('heading', { name: /Attendance Log Details/i })).toBeInTheDocument();
  });

  it('Ratings & Reviews: row click does not open detail modal; View and Booking Ref link act independently', async () => {
    vi.spyOn(ratingRepository, 'getRatings').mockResolvedValue({
      items: [
        {
          id: 'rat-1',
          bookingId: '01a11ef9-23f7-721c-9469-11b11aac0abb',
          workerId: 'WRK-101',
          workerName: 'Sita Devi',
          customerName: 'Kiran Patel',
          score: 5,
          review: 'Very punctual and thorough work.',
          tags: [],
          status: 'VISIBLE',
          createdAt: '2026-12-12T10:00:00.000Z',
        },
      ],
      total: 1,
      page: 1,
      limit: 10,
      totalPages: 1,
      overview: {
        total: 1,
        visible: 1,
        hidden: 0,
        averageScore: 5,
        isCompleteDataset: true,
        distribution: [{ score: 5, count: 1 }],
      },
    });
    vi.spyOn(ratingRepository, 'getRatingById').mockResolvedValue({
      id: 'rat-1',
      bookingId: '01a11ef9-23f7-721c-9469-11b11aac0abb',
      workerId: 'WRK-101',
      workerName: 'Sita Devi',
      customerName: 'Kiran Patel',
      score: 5,
      review: 'Very punctual and thorough work.',
      tags: [],
      status: 'VISIBLE',
      createdAt: '2026-12-12T10:00:00.000Z',
    });

    renderWithProviders(<RatingsReviewsPage />);

    const reviewCell = await screen.findByText('Very punctual and thorough work.');
    const row = reviewCell.closest('tr')!;
    expect(row).not.toHaveClass('clickable-table-row');

    // Informational cell click does NOT open rating detail modal
    fireEvent.click(reviewCell);
    expect(screen.queryByRole('dialog')).not.toBeInTheDocument();

    // Booking Ref button navigates independently
    const bookingBtn = within(row).getByTitle('01a11ef9-23f7-721c-9469-11b11aac0abb');
    fireEvent.click(bookingBtn);
    expect(screen.getByTestId('location-probe').textContent).toContain('/bookings?search=01a11ef9-23f7-721c-9469-11b11aac0abb');
    expect(screen.queryByRole('dialog')).not.toBeInTheDocument();

    // Explicit View button opens Rating Details modal
    fireEvent.click(within(row).getByRole('button', { name: /^View$/i }));
    expect(await screen.findByRole('dialog')).toBeInTheDocument();
  });

  it('Dashboard & Verification sub-views: row clicks do not trigger; explicit Review KYC / Inspect Checks / Start Document Review buttons do', async () => {
    vi.spyOn(dashboardRepository, 'getVerificationExecutiveDashboard').mockResolvedValue({
      overview: { pendingApplications: 1, inReview: 0, correctionsRequired: 0, recheckDue: 0 },
      statusDistribution: [],
      recentAttentionApplications: [
        {
          id: 'app-1',
          workerId: 'W-101',
          applicantName: 'Meera Kumari',
          applicationId: 'SEVA00000101',
          serviceCategory: 'Cook',
          submissionDate: '2026-12-10T09:00:00.000Z',
          status: 'PENDING_REVIEW',
        },
      ],
      kpis: {
        registeredWorkers: 1,
        verifiedAndActiveWorkers: 0,
        pendingKycSubmitted: 1,
        inReview: 0,
        openAlerts: 0,
        criticalAlerts: 0,
        warningAlerts: 0,
        pendingReview: 1,
        inProgressReview: 0,
        reCheckDue: 0,
        decisionsToday: 0,
        completedReviews: 0,
        correctionsRequired: 0,
        overdueReviews: 0,
        avgProcessingTimeMinutes: null,
      },
      queues: {
        PENDING_REVIEW: [],
        IN_REVIEW: [],
        RECHECK_DUE: [],
        REJECTED: [],
      },
    });

    renderWithProviders(<VerificationExecutiveDashboard />);
    const applicantCell = await screen.findByText('Meera Kumari');
    fireEvent.click(applicantCell);
    expect(screen.getByTestId('location-probe').textContent).toBe('/');

    fireEvent.click(screen.getByRole('button', { name: /Review KYC/i }));
    expect(screen.getByTestId('location-probe').textContent).toContain('/verification?workerId=W-101');

    // VerificationCheckStatusView & VerificationDocumentReviewView
    const onSelectChecks = vi.fn();
    vi.spyOn(verificationRepository, 'getVerificationQueue').mockResolvedValue({
      items: [
        {
          id: 'q-1',
          workerId: 'W-201',
          workerName: 'Radha Bai',
          category: 'Cook',
          locality: 'Kondapur',
          experienceYears: 4,
          phoneMasked: '+91 98***',
          submissionTime: '2026-12-10T10:00:00.000Z',
          status: 'IN_REVIEW',
          preCheckOtpVerified: true,
          pendingChecks: ['IDENTITY'],
          checks: {} as never,
        },
      ],
      totalCount: 1,
      page: 1,
      pageSize: 10,
      totalPages: 1,
    });
    renderWithProviders(
      <>
        <VerificationCheckStatusView onSelectDossier={onSelectChecks} />
        <VerificationDocumentReviewView selectedDossierId={null} onSelectDossier={onSelectChecks} />
      </>
    );

    await waitFor(() => {
      expect(screen.getAllByText('Radha Bai').length).toBeGreaterThanOrEqual(2);
    });
    const radhaCells = screen.getAllByText('Radha Bai');
    fireEvent.click(radhaCells[0]);
    fireEvent.click(radhaCells[1]);
    expect(onSelectChecks).not.toHaveBeenCalled();

    fireEvent.click(screen.getByRole('button', { name: /Inspect Checks/i }));
    fireEvent.click(screen.getByRole('button', { name: /Start Document Review/i }));
    expect(onSelectChecks).toHaveBeenCalledTimes(2);
    expect(onSelectChecks).toHaveBeenNthCalledWith(1, 'W-201');
    expect(onSelectChecks).toHaveBeenNthCalledWith(2, 'W-201');
  });

  it('Configuration: Clusters & Admin Accounts isolate row clicks to Edit / Change Role while Fee Structure without action buttons retains row focus', async () => {
    vi.spyOn(configurationRepository, 'getFeePlans').mockResolvedValue([
      {
        id: 'fee-1',
        parameterName: 'Booking Commitment Fee',
        classification: 'ONE_TIME_FEE',
        liveValueINR: 499,
        draftValueINR: 499,
        notes: 'Standard shortlist fee',
        decisionStatus: 'APPROVED',
      },
    ]);
    vi.spyOn(configurationRepository, 'getOperationalAreas').mockResolvedValue([
      {
        id: 'area-1',
        clusterName: 'Madhapur Central',
        cityName: 'Hyderabad',
        pincodes: ['500081'],
        status: 'ACTIVE',
        activeWorkersCount: 5,
      },
    ]);

    renderWithProviders(<ConfigurationMastersPage />);

    // 1. Table WITHOUT Actions column (Fee Structure) retains row click focusing inline input
    const feeLabel = await screen.findByText('Booking Commitment Fee');
    const feeRow = feeLabel.closest('tr')!;
    const feeInput = within(feeRow).getByRole('spinbutton');
    fireEvent.click(feeLabel);
    expect(document.activeElement).toBe(feeInput);

    // 2. Table WITH Actions column (Operational Areas) does NOT open modal on row click, only via Edit button
    const areasTab = screen.getByRole('button', { name: /Operational Areas/i });
    fireEvent.click(areasTab);
    const clusterCell = await screen.findByText('Madhapur Central');
    fireEvent.click(clusterCell);
    expect(screen.queryByRole('dialog')).not.toBeInTheDocument();

    fireEvent.click(within(clusterCell.closest('tr')!).getByRole('button', { name: /Edit/i }));
    expect(await screen.findByRole('dialog')).toBeInTheDocument();
  });

  it('CustomerDetailModal Bookings & Complaints tables without action buttons retain row navigation behavior', async () => {
    vi.spyOn(customerRepository, 'getCustomerById').mockResolvedValue({
      id: 'C-1092',
      name: 'Anand Sharma',
      maskedPhone: '+91 98*** **312',
      maskedEmail: 'a****@example.com',
      locality: 'Kondapur',
      fullAddress: 'Kondapur, Hyderabad',
      status: 'ACTIVE',
      verificationStatus: 'VERIFIED',
      registeredDate: '2026-10-01T10:00:00.000Z',
      totalBookings: 1,
      activeBookings: 1,
      totalSpendINR: 500,
      openGrievances: 1,
      bookings: [
        {
          bookingId: 'BK-RETAIN-1',
          category: 'House Maid',
          workerName: 'Sunita Devi',
          status: 'ACTIVE',
          date: '2026-10-10',
        },
      ],
      complaints: [
        {
          ticketId: 'TKT-RETAIN-1',
          disputeCategory: 'SERVICE_QUALITY',
          status: 'OPEN',
          createdAt: '2026-10-12',
        },
      ],
      notes: [],
    });

    const onClose = vi.fn();
    renderWithProviders(<CustomerDetailModal customerId="C-1092" onClose={onClose} />, '/customers');

    const bookingCell = await screen.findByText('BK-RETAIN-1');
    fireEvent.click(bookingCell.closest('tr')!);
    expect(onClose).toHaveBeenCalledTimes(1);
    expect(screen.getByTestId('location-probe').textContent).toBe('/bookings');
  });
});
