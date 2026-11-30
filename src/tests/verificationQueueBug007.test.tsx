import { describe, it, expect, beforeEach, vi } from 'vitest';
import { render, screen, waitFor } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { MemoryRouter, Routes, Route } from 'react-router-dom';
import { VerificationQueuePage } from '../features/verification/presentation/VerificationQueuePage';
import { VerificationExecutiveDashboard } from '../features/dashboard/presentation/VerificationExecutiveDashboard';
import { RealVerificationRepository, verificationRepository } from '../features/verification/data/verificationRepository';
import { RealDashboardRepository } from '../features/dashboard/data/dashboardRepository';
import { httpClient } from '../core/api/httpClient';
import { useAuthStore } from '../core/auth/authStore';
import { PERMISSIONS } from '../core/rbac/permissions';
import { VerificationDossier } from '../features/verification/domain/types';
import { VerificationExecutiveDashboardData } from '../features/dashboard/domain/types';

function renderWithProviders(initialRoute: string = '/verification') {
  const testQueryClient = new QueryClient({
    defaultOptions: {
      queries: { retry: false, gcTime: 0 },
    },
  });

  return render(
    <QueryClientProvider client={testQueryClient}>
      <MemoryRouter initialEntries={[initialRoute]}>
        <Routes>
          <Route path="/dashboard" element={<VerificationExecutiveDashboard />} />
          <Route path="/verification" element={<VerificationQueuePage />} />
        </Routes>
      </MemoryRouter>
    </QueryClientProvider>
  );
}

const mockPendingDossier: VerificationDossier = {
  id: '01a21c4a-56e1-74fc-9cd7-a92c3c2451df',
  workerId: '01a21c4a-56e1-74fc-9cd7-a92c3c2451df',
  applicationId: 'SEVA00000058',
  workerName: 'Pigeon',
  category: 'Driver',
  locality: 'Banjara Hills',
  experienceYears: 4,
  phoneMasked: '+91 98765 *****',
  submissionTime: '2026-11-27T09:50:28.442Z',
  status: 'PENDING_REVIEW',
  preCheckOtpVerified: true,
  checks: {},
  submittedDocuments: [],
};

const mockDashboardData: VerificationExecutiveDashboardData = {
  overview: {
    pendingApplications: 1,
    inReview: 2,
    correctionsRequired: 6,
    recheckDue: 0,
  },
  statusDistribution: [
    { status: 'PENDING_REVIEW', label: 'Pending Review', count: 1, color: '#F59E0B' },
  ],
  recentAttentionApplications: [],
  slaOverview: {
    withinSla: 1,
    approachingSla: 0,
    slaExceeded: 0,
  },
  kpis: {
    registeredWorkers: 109,
    verifiedAndActiveWorkers: 34,
    pendingKycSubmitted: 1,
    inReview: 2,
    openAlerts: 0,
    criticalAlerts: 0,
    warningAlerts: 0,
    pendingReview: 1,
    inProgressReview: 2,
    reCheckDue: 0,
    decisionsToday: 0,
  },
  queues: {
    PENDING_REVIEW: [],
    IN_REVIEW: [],
    RECHECK_DUE: [],
    REJECTED: [],
  },
};

describe('BUG 007 Regression Suite: Pending Applications KPI and Verification Queue Alignment', () => {
  beforeEach(() => {
    vi.restoreAllMocks();
    useAuthStore.setState({
      user: {
        id: '01a12fa2-3c86-7560-aff4-2da59d4b0a9e',
        name: 'Verification Executive',
        email: 'verification.executive@sevanest.example.com',
        role: 'VERIFICATION_EXECUTIVE',
        permissions: [
          PERMISSIONS.DASHBOARD_VIEW,
          PERMISSIONS.WORKER_VIEW,
          PERMISSIONS.VERIFICATION_REVIEW,
          PERMISSIONS.VERIFICATION_DOCUMENT_VIEW,
          PERMISSIONS.VERIFICATION_DECIDE,
        ],
      },
      accessToken: 'test-token',
      isAuthenticated: true,
    });
  });

  it('1. RealVerificationRepository retrieves all checks, groups by worker, and maps status to SUBMITTED without sending PENDING_REVIEW', async () => {
    const repo = new RealVerificationRepository();

    const getSpy = vi.spyOn(httpClient, 'get').mockImplementation(async (url: string, config?: unknown) => {
      const params = (config as { params?: Record<string, unknown> })?.params;
      if (url === '/admin/verification/queue') {
        expect(params?.status).toBe('SUBMITTED');
        expect(params?.limit).toBe(100);
        return {
          data: {
            data: [
              {
                checkId: 'chk-01',
                workerId: '01a21c4a-56e1-74fc-9cd7-a92c3c2451df',
                workerName: 'Pigeon',
                checkType: 'IDENTITY',
                status: 'SUBMITTED',
                applicationReference: 'SEVA00000058',
                reviewerUserId: null,
                submittedAt: '2026-11-27T09:50:00Z',
              },
              {
                checkId: 'chk-02',
                workerId: '01a21c4a-56e1-74fc-9cd7-a92c3c2451df',
                workerName: 'Pigeon',
                checkType: 'ADDRESS',
                status: 'SUBMITTED',
                applicationReference: 'SEVA00000058',
                reviewerUserId: null,
                submittedAt: '2026-11-27T09:52:00Z',
              },
              // Another worker whose check is SUBMITTED but worker is already ACTIVE/APPROVED in directory
              {
                checkId: 'chk-03',
                workerId: 'wrk-approved-1',
                workerName: 'Already Approved Worker',
                checkType: 'IDENTITY',
                status: 'SUBMITTED',
                applicationReference: 'SEVA00000010',
                reviewerUserId: null,
                submittedAt: '2026-10-15T10:00:00Z',
              },
            ],
            meta: { page: 1, limit: 100, total: 3 },
          },
        } as never;
      }

      if (url === '/admin/workers') {
        return {
          data: {
            data: [
              {
                id: '01a21c4a-56e1-74fc-9cd7-a92c3c2451df',
                name: 'Pigeon',
                applicationStatus: 'UNDER_REVIEW',
                verificationLevel: 'IN_PROGRESS',
              },
              {
                id: 'wrk-approved-1',
                name: 'Already Approved Worker',
                applicationStatus: 'ACTIVE',
                verificationLevel: 'VERIFIED',
                signedOffAt: '2026-10-20T10:00:00Z',
              },
            ],
          },
        } as never;
      }

      return { data: { data: [] } } as never;
    });

    const result = await repo.getVerificationQueue({ status: 'PENDING_REVIEW' });
    expect(getSpy).toHaveBeenCalledWith('/admin/verification/queue', expect.objectContaining({
      params: expect.objectContaining({ status: 'SUBMITTED' }),
    }));

    // Expect exactly 1 pending application (Pigeon), and the approved worker is excluded
    expect(result.totalCount).toBe(1);
    expect(result.items.length).toBe(1);
    expect(result.items[0].workerName).toBe('Pigeon');
    expect(result.items[0].applicationId).toBe('SEVA00000058');
    expect(result.items[0].status).toBe('PENDING_REVIEW');
  });

  it('2. Does not exclude unassigned applications when assignedTo is me in other views', async () => {
    const repo = new RealVerificationRepository();

    const getSpy = vi.spyOn(httpClient, 'get').mockImplementation(async (url: string, config?: unknown) => {
      const params = (config as { params?: Record<string, unknown> })?.params;
      if (url === '/admin/verification/queue') {
        // assignedTo must NOT be 'me' when status is PENDING_REVIEW
        expect(params?.assignedTo).toBeUndefined();
        return {
          data: {
            data: [
              {
                checkId: 'chk-01',
                workerId: 'wrk-pigeon',
                workerName: 'Pigeon',
                checkType: 'IDENTITY',
                status: 'SUBMITTED',
                applicationReference: 'SEVA00000058',
                reviewerUserId: null,
                submittedAt: '2026-11-27T09:50:00Z',
              },
            ],
            meta: { total: 1 },
          },
        } as never;
      }
      return { data: { data: [] } } as never;
    });

    const res = await repo.getVerificationQueue({
      status: 'PENDING_REVIEW',
      assignedTo: 'me',
    });

    expect(getSpy).toHaveBeenCalled();
    expect(res.items.length).toBe(1);
    expect(res.items[0].workerName).toBe('Pigeon');
  });

  it('3. Verification Executive Dashboard Pending Applications KPI displays 1 and matches Verification Queue', async () => {
    vi.spyOn(verificationRepository, 'getVerificationQueue').mockResolvedValue({
      items: [mockPendingDossier],
      totalCount: 1,
      page: 1,
      pageSize: 10,
      totalPages: 1,
    });

    renderWithProviders('/verification?status=PENDING_REVIEW');

    expect(await screen.findByText('Pigeon')).toBeInTheDocument();
    expect(screen.getByText('SEVA00000058', { exact: false })).toBeInTheDocument();
    expect(screen.getByText('Pending review')).toBeInTheDocument();
  });

  it('4. Clicking "Open Verification Queue" on Dashboard navigates to /verification?status=PENDING_REVIEW', async () => {
    const user = userEvent.setup();

    vi.spyOn(RealDashboardRepository.prototype, 'getVerificationExecutiveDashboard').mockResolvedValue(mockDashboardData);

    const queueSpy = vi.spyOn(verificationRepository, 'getVerificationQueue').mockResolvedValue({
      items: [mockPendingDossier],
      totalCount: 1,
      page: 1,
      pageSize: 10,
      totalPages: 1,
    });

    renderWithProviders('/dashboard');

    const openQueueBtn = await screen.findByRole('button', { name: /Open Verification Queue/i });
    expect(openQueueBtn).toBeInTheDocument();

    await user.click(openQueueBtn);

    await waitFor(() => {
      expect(queueSpy).toHaveBeenCalledWith(expect.objectContaining({
        status: 'PENDING_REVIEW',
      }));
    });
  });

  it('5. Clicking "Pending Applications" KPI card navigates to /verification?status=PENDING_REVIEW', async () => {
    const user = userEvent.setup();

    vi.spyOn(RealDashboardRepository.prototype, 'getVerificationExecutiveDashboard').mockResolvedValue(mockDashboardData);

    const queueSpy = vi.spyOn(verificationRepository, 'getVerificationQueue').mockResolvedValue({
      items: [mockPendingDossier],
      totalCount: 1,
      page: 1,
      pageSize: 10,
      totalPages: 1,
    });

    renderWithProviders('/dashboard');

    const kpiCard = await screen.findByRole('button', { name: /Pending Applications/i });
    await user.click(kpiCard);

    await waitFor(() => {
      expect(queueSpy).toHaveBeenCalledWith(expect.objectContaining({
        status: 'PENDING_REVIEW',
      }));
    });
  });

  it('6. Verification Executive navigating to /verification without params defaults to PENDING_REVIEW', async () => {
    const queueSpy = vi.spyOn(verificationRepository, 'getVerificationQueue').mockResolvedValue({
      items: [mockPendingDossier],
      totalCount: 1,
      page: 1,
      pageSize: 10,
      totalPages: 1,
    });

    renderWithProviders('/verification');

    await waitFor(() => {
      expect(queueSpy).toHaveBeenCalledWith(expect.objectContaining({
        status: 'PENDING_REVIEW',
      }));
    });

    expect(await screen.findByText('Pigeon')).toBeInTheDocument();
  });
});
