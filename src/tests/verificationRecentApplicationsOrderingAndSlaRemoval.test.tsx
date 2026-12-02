import { describe, it, expect, beforeEach, vi } from 'vitest';
import { render, screen, fireEvent } from '@testing-library/react';
import { MemoryRouter, Routes, Route, useLocation } from 'react-router-dom';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { VerificationExecutiveDashboard } from '../features/dashboard/presentation/VerificationExecutiveDashboard';
import { RealDashboardRepository, dashboardRepository } from '../features/dashboard/data/dashboardRepository';
import { VerificationExecutiveDashboardData } from '../features/dashboard/domain/types';
import { httpClient } from '../core/api/httpClient';
import { useAuthStore } from '../core/auth/authStore';
import { PERMISSIONS } from '../core/rbac/permissions';

const LocationDisplay = () => {
  const location = useLocation();
  return <div data-testid="location-display">{location.pathname + location.search}</div>;
};

describe('Verification Executive Dashboard — Recent Applications Ordering & SLA Removal', () => {
  let queryClient: QueryClient;

  beforeEach(() => {
    vi.restoreAllMocks();
    queryClient = new QueryClient({
      defaultOptions: { queries: { retry: false, gcTime: 0 } },
    });
    useAuthStore.setState({
      user: {
        id: 'verif-exec-01',
        name: 'Verification Executive',
        email: 'verif.exec@sevanest.internal',
        role: 'VERIFICATION_EXECUTIVE',
        permissions: [
          PERMISSIONS.DASHBOARD_VIEW,
          PERMISSIONS.WORKER_VIEW,
          PERMISSIONS.VERIFICATION_REVIEW,
          PERMISSIONS.VERIFICATION_DECIDE,
        ],
      },
      accessToken: 'verif-token',
      isAuthenticated: true,
      isInitialized: true,
    });
  });

  const renderDashboard = () =>
    render(
      <QueryClientProvider client={queryClient}>
        <MemoryRouter initialEntries={['/dashboard']}>
          <Routes>
            <Route
              path="/dashboard"
              element={
                <>
                  <VerificationExecutiveDashboard />
                  <LocationDisplay />
                </>
              }
            />
            <Route path="/verification" element={<LocationDisplay />} />
          </Routes>
        </MemoryRouter>
      </QueryClientProvider>
    );

  it('orders newest submissions first regardless of SLA flags, excludes non-actionable statuses, removes SLA column/badges, and preserves Review KYC navigation', async () => {
    const dashboardData: VerificationExecutiveDashboardData = {
      overview: {
        pendingApplications: 2,
        inReview: 1,
        correctionsRequired: 1,
        recheckDue: 0,
      },
      statusDistribution: [
        { status: 'PENDING_REVIEW', label: 'Pending Review', count: 2, color: '#F59E0B' },
        { status: 'IN_REVIEW', label: 'In Review', count: 1, color: '#3B82F6' },
      ],
      queues: { PENDING_REVIEW: [], IN_REVIEW: [], RECHECK_DUE: [], REJECTED: [] },
      kpis: {
        registeredWorkers: 10,
        verifiedAndActiveWorkers: 4,
        pendingKycSubmitted: 2,
        inReview: 1,
        pendingReview: 2,
        inProgressReview: 1,
        reCheckDue: 0,
        decisionsToday: 0,
        correctionsRequired: 1,
      },
      recentAttentionApplications: [
        {
          id: 'app-old-overdue',
          workerId: 'w-old-overdue',
          applicationId: 'SEVA00000010',
          applicantName: 'Older Overdue Applicant',
          serviceCategory: 'House Maid',
          submissionDate: '2026-10-10T08:00:00.000Z',
          status: 'PENDING_REVIEW',
          isOverdue: true,
          slaFlags: ['OVERDUE'],
        },
        {
          id: 'app-missing-date',
          workerId: 'w-missing-date',
          applicationId: 'SEVA00000011',
          applicantName: 'Missing Timestamp Applicant',
          serviceCategory: 'Cook',
          submissionDate: '',
          status: 'IN_REVIEW',
          isOverdue: false,
          slaFlags: ['APPROACHING'],
        },
        {
          id: 'app-approved-non-actionable',
          workerId: 'w-approved',
          applicationId: 'SEVA00000099',
          applicantName: 'Already Approved Worker',
          serviceCategory: 'Nanny',
          submissionDate: '2026-11-30T10:00:00.000Z',
          status: 'APPROVED',
        },
        {
          id: 'app-rejected-non-actionable',
          workerId: 'w-rejected',
          applicationId: 'SEVA00000098',
          applicantName: 'Terminally Rejected Worker',
          serviceCategory: 'Driver',
          submissionDate: '2026-11-29T10:00:00.000Z',
          status: 'REJECTED',
        },
        {
          id: 'app-newest',
          workerId: 'w-newest',
          applicationId: 'SEVA00000105',
          applicantName: 'Newest Submitted Applicant',
          serviceCategory: 'Elderly Care',
          submissionDate: '2026-11-28T15:45:00.000Z',
          status: 'PENDING_REVIEW',
          isOverdue: false,
          slaFlags: [],
        },
        {
          id: 'app-middle',
          workerId: 'w-middle',
          applicationId: 'SEVA00000050',
          applicantName: 'Middle Submitted Applicant',
          serviceCategory: 'Babysitter',
          submissionDate: '2026-11-15T09:00:00.000Z',
          status: 'IN_REVIEW',
          isOverdue: false,
          slaFlags: [],
        },
      ],
    };

    vi.spyOn(dashboardRepository, 'getVerificationExecutiveDashboard').mockResolvedValueOnce(dashboardData);
    renderDashboard();

    expect(await screen.findByText('Recent Applications Requiring Attention')).toBeInTheDocument();

    // Subtitle removes SLA-specific wording
    expect(screen.getByText(/Most recently submitted actionable applications awaiting verification/i)).toBeInTheDocument();
    expect(screen.queryByText(/SLA urgency/i)).not.toBeInTheDocument();

    // Actionable count matches filtered actionable records (4 of 6)
    expect(screen.getByText('4 Actionable')).toBeInTheDocument();

    // Exact 6 required columns, zero SLA Status column or badges
    const headers = screen.getAllByRole('columnheader').map((th) => th.textContent?.trim());
    expect(headers).toEqual([
      'Applicant Name',
      'Application ID',
      'Service Category',
      'Submission Date',
      'Verification Status',
      'Action',
    ]);
    expect(screen.queryByRole('columnheader', { name: 'SLA Status' })).not.toBeInTheDocument();
    expect(screen.queryByText('Within SLA')).not.toBeInTheDocument();
    expect(screen.queryByText('Overdue')).not.toBeInTheDocument();
    expect(screen.queryByText('Approaching')).not.toBeInTheDocument();

    // Non-actionable records excluded
    expect(screen.queryByText('Already Approved Worker')).not.toBeInTheDocument();
    expect(screen.queryByText('Terminally Rejected Worker')).not.toBeInTheDocument();

    // Row ordering: Newest -> Middle -> Older Overdue -> Missing Timestamp (last, showing '—')
    const rows = screen.getAllByRole('row').slice(1);
    expect(rows).toHaveLength(4);
    expect(rows[0]).toHaveTextContent('Newest Submitted Applicant');
    expect(rows[1]).toHaveTextContent('Middle Submitted Applicant');
    expect(rows[2]).toHaveTextContent('Older Overdue Applicant');
    expect(rows[3]).toHaveTextContent('Missing Timestamp Applicant');
    expect(rows[3]).toHaveTextContent('—');

    // Review KYC click navigates to newest applicant's verification dossier
    const reviewButtons = screen.getAllByRole('button', { name: /Review KYC/i });
    fireEvent.click(reviewButtons[0]);
    expect(screen.getByTestId('location-display')).toHaveTextContent(
      '/verification?workerId=w-newest&dossierId=w-newest'
    );
  });

  it('caps rendered rows at display limit while reporting total actionable count accurately', async () => {
    const items = Array.from({ length: 12 }, (_, idx) => {
      const day = String(idx + 1).padStart(2, '0');
      return {
        id: `app-${idx}`,
        workerId: `w-${idx}`,
        applicationId: `SEVA000001${day}`,
        applicantName: `Applicant ${day}`,
        serviceCategory: 'House Maid',
        submissionDate: `2026-11-${day}T10:00:00.000Z`,
        status: 'PENDING_REVIEW',
      };
    });

    vi.spyOn(dashboardRepository, 'getVerificationExecutiveDashboard').mockResolvedValueOnce({
      overview: { pendingApplications: 12, inReview: 0, correctionsRequired: 0, recheckDue: 0 },
      statusDistribution: [],
      queues: { PENDING_REVIEW: [], IN_REVIEW: [], RECHECK_DUE: [], REJECTED: [] },
      kpis: {
        registeredWorkers: 20,
        verifiedAndActiveWorkers: 8,
        pendingKycSubmitted: 12,
        inReview: 0,
        pendingReview: 12,
        inProgressReview: 0,
        reCheckDue: 0,
        decisionsToday: 0,
      },
      recentAttentionApplications: items,
      totalActionableApplications: 12,
    });

    renderDashboard();

    expect(await screen.findByText('Showing 10 of 12 Actionable')).toBeInTheDocument();
    const rows = screen.getAllByRole('row').slice(1);
    expect(rows).toHaveLength(10);
    // Nov 12 (idx 11) is first, Nov 03 (idx 2) is 10th, Nov 02 / Nov 01 are trimmed
    expect(rows[0]).toHaveTextContent('Applicant 12');
    expect(rows[9]).toHaveTextContent('Applicant 03');
    expect(screen.queryByText('Applicant 01')).not.toBeInTheDocument();
  });

  it('RealDashboardRepository fetches all paginated queue pages, ignores registration createdAt, and sorts newest submissions first', async () => {
    vi.spyOn(httpClient, 'get').mockImplementation(async (url, config) => {
      const params = (config as { params?: Record<string, unknown> })?.params;
      if (url === '/admin/dashboard') {
        return { data: { sections: { workers: { registered: 5, verifiedAndActive: 1 } } } } as never;
      }
      if (url === '/admin/workers') {
        return {
          data: {
            data: [
              // Registered earlier/later than submission date — createdAt must NOT override missing/actual submission timestamp
              { id: 'w-p1', name: 'Page1 Oldest', applicationStatus: 'SUBMITTED', createdAt: '2026-12-01T00:00:00.000Z' },
              { id: 'w-p2', name: 'Page2 Middle', applicationStatus: 'SUBMITTED', createdAt: '2026-01-01T00:00:00.000Z' },
              { id: 'w-p3', name: 'Page3 Newest', applicationStatus: 'SUBMITTED', createdAt: '2026-01-01T00:00:00.000Z' },
              { id: 'w-no-sub', name: 'No Submission Date', applicationStatus: 'SUBMITTED', createdAt: '2026-12-01T12:00:00.000Z' },
              { id: 'w-app', name: 'Approved Worker', applicationStatus: 'ACTIVE', verificationLevel: 'APPROVED', isFullyVerified: true, signedOffAt: '2026-11-30T00:00:00Z' },
            ],
            meta: { total: 5, totalPages: 1, limit: 100 },
          },
        } as never;
      }
      if (url === '/admin/verification/queue') {
        const status = params?.status;
        const page = params?.page;
        if (status === 'SUBMITTED') {
          if (page === 1) {
            return {
              data: {
                data: [
                  {
                    checkId: 'c-p1',
                    workerId: 'w-p1',
                    workerName: 'Page1 Oldest',
                    applicationReference: 'APP-P1',
                    status: 'SUBMITTED',
                    applicationSubmittedAt: '2026-10-05T10:00:00.000Z',
                    isOverdue: true,
                    slaFlags: ['OVERDUE'],
                  },
                ],
                meta: { total: 4, limit: 1, totalPages: 4 },
              },
            } as never;
          }
          if (page === 2) {
            return {
              data: {
                data: [
                  {
                    checkId: 'c-p2',
                    workerId: 'w-p2',
                    workerName: 'Page2 Middle',
                    applicationReference: 'APP-P2',
                    status: 'SUBMITTED',
                    applicationSubmittedAt: '2026-11-10T10:00:00.000Z',
                  },
                ],
                meta: { total: 4, limit: 1, totalPages: 4 },
              },
            } as never;
          }
          if (page === 3) {
            return {
              data: {
                data: [
                  {
                    checkId: 'c-p3',
                    workerId: 'w-p3',
                    workerName: 'Page3 Newest',
                    applicationReference: 'APP-P3',
                    status: 'SUBMITTED',
                    applicationSubmittedAt: '2026-11-29T18:00:00.000Z',
                  },
                ],
                meta: { total: 4, limit: 1, totalPages: 4 },
              },
            } as never;
          }
          if (page === 4) {
            return {
              data: {
                data: [
                  {
                    checkId: 'c-no-sub',
                    workerId: 'w-no-sub',
                    workerName: 'No Submission Date',
                    applicationReference: 'APP-NOSUB',
                    status: 'SUBMITTED',
                    // Only createdAt present — must NOT be used as submission date
                    createdAt: '2026-12-01T12:00:00.000Z',
                  },
                ],
                meta: { total: 4, limit: 1, totalPages: 4 },
              },
            } as never;
          }
        }
        if (status === 'APPROVED') {
          return {
            data: {
              data: [
                {
                  checkId: 'c-app',
                  workerId: 'w-app',
                  workerName: 'Approved Worker',
                  applicationReference: 'APP-DONE',
                  status: 'APPROVED',
                  applicationSubmittedAt: '2026-12-01T00:00:00.000Z',
                },
              ],
              meta: { total: 1, limit: 100, totalPages: 1 },
            },
          } as never;
        }
        return { data: { data: [], meta: { total: 0 } } } as never;
      }
      return { data: { data: [], meta: { total: 0 } } } as never;
    });

    const repo = new RealDashboardRepository();
    const res = await repo.getVerificationExecutiveDashboard();

    const names = (res.recentAttentionApplications || []).map((a) => a.applicantName);
    expect(names).toEqual([
      'Page3 Newest',
      'Page2 Middle',
      'Page1 Oldest',
      'No Submission Date',
    ]);
    expect(names).not.toContain('Approved Worker');
    // Missing submission timestamp must stay empty rather than adopting registration createdAt
    expect(res.recentAttentionApplications?.[3].submissionDate).toBe('');
  });
});
