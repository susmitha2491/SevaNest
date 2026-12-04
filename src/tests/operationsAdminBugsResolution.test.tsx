import { describe, it, expect, beforeEach, afterEach, vi } from 'vitest';
import { render, screen, waitFor } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import React from 'react';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { MemoryRouter } from 'react-router-dom';
import { OperationsAdminDashboard } from '../features/dashboard/presentation/OperationsAdminDashboard';
import { dashboardRepository } from '../features/dashboard/data/dashboardRepository';
import { BookingsListPage } from '../features/bookings/presentation/BookingsListPage';
import { CandidateMatchingModal } from '../features/bookings/presentation/CandidateMatchingModal';
import { RealBookingRepository } from '../features/bookings/data/bookingRepository';
import { WorkerDetailModal } from '../features/workers/presentation/WorkerDetailModal';
import { RealWorkerRepository, workerRepository } from '../features/workers/data/workerRepository';
import { RealVerificationRepository } from '../features/verification/data/verificationRepository';
import { PaymentsListPage } from '../features/payments/presentation/PaymentsListPage';
import { ReportsDashboardPage } from '../features/reports/presentation/ReportsDashboardPage';
import { ConfigurationMastersPage } from '../features/configuration/presentation/ConfigurationMastersPage';
import { RealConfigurationRepository, configurationRepository } from '../features/configuration/data/configurationRepository';
import { useAuthStore } from '../core/auth/authStore';
import { PERMISSIONS } from '../core/rbac/permissions';
import { httpClient } from '../core/api/httpClient';
import { ForbiddenError, NotFoundError } from '../core/errors/DomainError';

const REAL_OPS_ADMIN_PERMISSIONS = [
  'alert.manage',
  'alert.view',
  'area.manage',
  'attendance.manage',
  'attendance.view',
  'booking.manage',
  'booking.view',
  'category.manage',
  'customer.manage',
  'customer.view',
  'matching.run',
  'notification.manage',
  'payment.view',
  'rating.moderate',
  'rating.view',
  'replacement.manage',
  'replacement.view',
  'report.view',
  'support.view',
  'user.view',
  'verification.reassign',
  'worker.activate',
  'worker.manage',
  'worker.view',
  'worker.reject',
];

function renderWithProviders(ui: React.ReactElement, initialRoute = '/') {
  const queryClient = new QueryClient({
    defaultOptions: { queries: { retry: false, gcTime: 0 } },
  });
  return render(
    <QueryClientProvider client={queryClient}>
      <MemoryRouter initialEntries={[initialRoute]}>{ui}</MemoryRouter>
    </QueryClientProvider>
  );
}

describe('Operations Admin Bugs Resolution Suite', () => {
  beforeEach(() => {
    vi.restoreAllMocks();
    useAuthStore.getState().setSession(
      {
        id: 'ops-mgr-01',
        name: 'Operations Manager',
        email: 'operations.manager@sevanest.example.com',
        role: 'OPERATIONS_ADMIN',
        permissions: REAL_OPS_ADMIN_PERMISSIONS,
      },
      'ops-jwt-token'
    );
  });

  afterEach(() => {
    vi.restoreAllMocks();
  });

  it('BUG-25/28/29: hides Recent Operational Activity card on OperationsAdminDashboard when unavailable instead of showing raw permission/endpoint text', async () => {
    vi.spyOn(dashboardRepository, 'getOperationsAdminDashboard').mockResolvedValueOnce({
      kpis: {
        totalBookings: 12,
        totalCustomers: 10,
        totalWorkers: 15,
        verifiedAndActiveWorkers: 5,
        newBookingRequests: 2,
        bookingsAwaitingMatching: 1,
        scheduledTrialsToday: 1,
        bookingsAwaitingConfirmation: 1,
        activeLiveEngagements: 4,
        replacementRequests: 0,
        pendingVerificationCases: 5,
        openDisputes: 1,
        pendingRefunds: 0,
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
      operationsOverview: {
        reportingDateIST: '2026-12-03',
        newCustomersToday: 1,
        newWorkersToday: 1,
        customersTotal: 10,
        customersVerified: 8,
        customersPendingVerification: 2,
        availableWorkers: 5,
        workersVerifiedCount: 5,
        workersWithActiveBooking: 2,
        openAlertsList: [],
        recentActivity: null,
        activityAvailable: false,
        activityUnavailableReason: 'Recent operational activity feed is restricted for this role.',
      },
    });

    renderWithProviders(<OperationsAdminDashboard />);

    expect(await screen.findByRole('heading', { name: 'Operations Command Console' })).toBeInTheDocument();
    expect(screen.queryByRole('region', { name: 'Recent Operational Activity' })).not.toBeInTheDocument();
    expect(screen.queryByText(/Recent Operational Activity/i)).not.toBeInTheDocument();
    expect(screen.queryByText(/audit\.view/i)).not.toBeInTheDocument();
    expect(screen.queryByText(/\/admin\/activity/i)).not.toBeInTheDocument();
  });

  it('BUG-18: resolves areaId UUID via /admin/service-areas and matches ISO language code "te" against "Telugu" in CandidateMatchingModal & matchCandidates', async () => {
    const repo = new RealBookingRepository();
    const postSpy = vi.spyOn(httpClient, 'post').mockResolvedValueOnce({
      data: {
        data: [
          {
            workerId: 'w-shabana-01',
            userId: 'u-shabana-01',
            name: 'Shabana Begum',
            experienceMonths: 36,
            categories: [{ id: 'cat-maid', name: 'House Maid' }],
            languages: ['hi', 'te', 'ur'],
            serviceAreas: [{ id: '01a11ef1-332a-772b-abde-71e625e89c0f', name: 'Gachibowli' }],
            engagementPreference: 'FULL_TIME',
          },
        ],
      },
    } as never);

    const getSpy = vi.spyOn(httpClient, 'get').mockResolvedValueOnce({
      data: {
        data: [{ id: '01a11ef1-332a-772b-abde-71e625e89c0f', name: 'Gachibowli' }],
      },
    } as never);

    const candidates = await repo.matchCandidates({
      category: 'HOUSE_MAID',
      areaId: '',
      locality: 'Gachibowli',
      engagement: 'FULL_TIME',
      availableFrom: '09:00',
      availableTo: '17:00',
      language: 'Telugu',
      minExperienceMonths: 1,
    });

    expect(getSpy).toHaveBeenCalledWith('/admin/service-areas', { params: { limit: 100 } });
    expect(postSpy).toHaveBeenCalledWith(
      '/admin/matching/candidates',
      expect.objectContaining({
        areaId: '01a11ef1-332a-772b-abde-71e625e89c0f',
      })
    );
    expect(candidates).toHaveLength(1);
    expect(candidates[0].workerName).toBe('Shabana Begum');

    renderWithProviders(
      <CandidateMatchingModal
        isOpen={true}
        onClose={vi.fn()}
        booking={{
          id: '01a1a608-6b22-731c-a1fb-f04f1877969b',
          customerId: 'c-1',
          customerName: 'Ramesh',
          customerPhoneMasked: '+91 98*** **100',
          customerLocality: 'Gachibowli',
          serviceCategory: 'House Maid',
          engagementType: 'FULL_TIME_LIVE_OUT',
          timingShift: '09:00 - 17:00',
          salaryBudgetMax: 12000,
          specialRequirements: '',
          status: 'REQUESTED',
          createdAt: '2026-12-01T10:00:00Z',
          platformFeePaid: true,
          platformFeeAmount: 499,
          internalNotes: [],
        }}
      />
    );

    const langInput = await screen.findByPlaceholderText(/e\.g\. Hindi, Telugu/i);
    await userEvent.type(langInput, 'Telugu');
    await waitFor(() => {
      expect(screen.queryByText(/Unable to load matching candidates right now/i)).not.toBeInTheDocument();
    });
  });

  it('BUG-24 & BUG-35: hides Authoritative Verification Level Unavailable error and restricts digital document verification for Operations Admin', async () => {
    const workerId = '01a22bae-41f2-7381-a1c6-f719cfac2e96';
    vi.spyOn(workerRepository, 'getWorkerById').mockResolvedValueOnce({
      id: workerId,
      name: 'Shruti',
      phoneMasked: '+91 99*** **111',
      category: 'House Maid',
      categories: ['House Maid'],
      locality: 'Kondapur',
      experienceYears: 2,
      experienceMonths: 24,
      ratingAverage: 4.5,
      totalReviews: 0,
      isFullyVerified: false,
      status: 'UNDER_REVIEW',
      accountStatus: 'ACTIVE',
      onboardingStatus: 'SUBMITTED',
      verificationStatus: 'IN_REVIEW',
      applicationStatus: 'UNDER_REVIEW',
      verificationLevel: '',
      level: '',
      serviceRadiusKm: 8,
      languages: ['Hindi'],
      bio: '',
      skills: ['House Maid'],
      preferredServiceArea: 'Kondapur',
      expectedCompensation: '₹12,000 / month',
      availability: 'Available',
      activeEngagementsCount: 0,
      completedBookingsCount: 0,
      replacementsIncurred: 0,
      documents: [
        {
          id: 'doc-1',
          documentType: 'AADHAAR',
          documentTypeName: 'Aadhaar Card',
          docNumberMasked: 'XXXX-XXXX-1234',
          status: 'SUBMITTED',
        },
      ],
      verification: {
        phoneOtpVerified: true,
        identityProofStatus: 'PENDING',
        addressProofStatus: 'PENDING',
        criminalRecordStatus: 'PENDING',
        skillProofStatus: 'NOT_APPLICABLE',
        referenceCheckStatus: 'PENDING',
        level: '',
      },
      recentEngagements: [],
      internalNotes: [],
    });

    renderWithProviders(
      <WorkerDetailModal workerId={workerId} initialStep="digital-docs" readOnly={true} onClose={vi.fn()} />
    );

    expect(await screen.findByTestId('digital-docs-restricted-notice')).toBeInTheDocument();
    expect(screen.queryByText(/Authoritative Verification Level Unavailable/i)).not.toBeInTheDocument();
    expect(screen.queryByRole('button', { name: /^Accept$/i })).not.toBeInTheDocument();
    expect(screen.queryByRole('button', { name: /^Reject$/i })).not.toBeInTheDocument();
  });

  it('BUG-14: RealVerificationRepository.rejectWorker surfaces ForbiddenError instead of swallowing 403 as missing verification record', async () => {
    const repo = new RealVerificationRepository();
    vi.spyOn(httpClient, 'post').mockRejectedValueOnce({
      response: { status: 404 },
    });
    vi.spyOn(httpClient, 'get').mockRejectedValueOnce({
      response: { status: 403 },
    });

    await expect(
      repo.rejectWorker('01a1c9c5-8e0d-72ee-b415-7ce4432d70a1', 'BLURRY_IMAGE', 'Blurry image uploaded')
    ).rejects.toThrow(ForbiddenError);
  });

  it('BUG-26: RealWorkerRepository.getWorkersPage finds Arjun by UUID and SEVA applicationReference even when filtered lookup falls back', async () => {
    const arjunUuid = '01a21c69-f19e-7044-b637-58b87213e055';
    const repo = new RealWorkerRepository();
    vi.spyOn(repo, 'getWorkerById').mockRejectedValueOnce(new NotFoundError('Worker not found'));
    vi.spyOn(httpClient, 'get').mockResolvedValueOnce({
      data: {
        data: [
          {
            id: arjunUuid,
            userId: '01a21c69-eb66-718a-9142-d21d84d7bbad',
            name: 'Arjun',
            onboardingStatus: 'SUBMITTED',
            applicationReference: 'SEVA00000059',
            applicationStatus: 'SUBMITTED',
            verificationLevel: 'NOT_STARTED',
            isFullyVerified: false,
            accountStatus: 'ACTIVE',
            categories: [{ id: 'cat-clean', name: 'Cleaning Helper' }],
          },
        ],
        meta: { total: 1, page: 1, limit: 100 },
      },
    } as never);

    const res = await repo.getWorkersPage({ searchTerm: arjunUuid, verificationStatus: 'ALL' }, 1, 10);
    expect(res.items.some((w) => w.id === arjunUuid && w.name === 'Arjun')).toBe(true);
  });

  it('BUG-27, BUG-30, BUG-31, BUG-32, BUG-34: renders dropdown filters cleanly and gates Export CSV (Backend) behind exports.generate', async () => {
    renderWithProviders(<BookingsListPage />);
    expect(await screen.findByTestId('bookings-status-filter')).toBeInTheDocument();

    renderWithProviders(<PaymentsListPage />);
    expect(await screen.findByTestId('payments-status-filter')).toBeInTheDocument();
    expect(screen.queryByRole('button', { name: /Export CSV \(Backend\)/i })).not.toBeInTheDocument();
    expect(screen.getByRole('button', { name: /Export Excel/i })).toBeInTheDocument();

    const refundsTab = screen.getByRole('button', { name: /Refund Records/i });
    await userEvent.click(refundsTab);
    expect(await screen.findByTestId('refunds-status-filter')).toBeInTheDocument();

    renderWithProviders(<ReportsDashboardPage />);
    expect(await screen.findByTestId('reports-category-filter')).toBeInTheDocument();
  });

  it('BUG-37: Add Notification Template modal shows clean SMS DLT section and requires DLT ID for SMS', async () => {
    useAuthStore.getState().setSession(
      {
        id: 'super-01',
        name: 'Super Admin',
        email: 'super@sevanest.example.com',
        role: 'SUPER_ADMIN',
        permissions: [PERMISSIONS.CONFIGURATION_MANAGE, PERMISSIONS.NOTIFICATION_MANAGE, PERMISSIONS.CATEGORY_MANAGE],
      },
      'token'
    );
    vi.spyOn(configurationRepository, 'getNotificationTemplates').mockResolvedValue([]);
    vi.spyOn(RealConfigurationRepository.prototype, 'getNotificationTemplates').mockResolvedValue([]);

    renderWithProviders(<ConfigurationMastersPage />, '/configuration?tab=templates');
    const addBtn = await screen.findByRole('button', { name: /Add Notification Template/i });
    await userEvent.click(addBtn);

    const channelSelect = await screen.findByLabelText(/Delivery Channel/i);
    await userEvent.selectOptions(channelSelect, 'SMS');

    expect(await screen.findByTestId('sms-dlt-section')).toBeInTheDocument();
    const provisionBtn = screen.getByRole('button', { name: /Provision Template/i });
    await userEvent.type(screen.getByLabelText(/Trigger Event Code/i), 'BOOKING_CONFIRMED');
    await userEvent.type(screen.getByLabelText(/Message Body/i), 'Booking confirmed.');
    expect(provisionBtn).toBeDisabled();

    await userEvent.type(screen.getByLabelText(/DLT Template ID/i), '1107161234567890123');
    expect(provisionBtn).toBeEnabled();
  });
});
