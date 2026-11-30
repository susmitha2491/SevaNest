import { describe, it, expect, beforeEach, vi } from 'vitest';
import { render, screen } from '@testing-library/react';
import { MemoryRouter, Routes, Route } from 'react-router-dom';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { VerificationExecutiveDashboard } from '../features/dashboard/presentation/VerificationExecutiveDashboard';
import { dashboardRepository } from '../features/dashboard/data/dashboardRepository';
import { VerificationExecutiveDashboardData } from '../features/dashboard/domain/types';

describe('BUG 003 — Recent Applications Requiring Attention Column Header', () => {
  let queryClient: QueryClient;

  beforeEach(() => {
    vi.clearAllMocks();
    queryClient = new QueryClient({
      defaultOptions: {
        queries: { retry: false, gcTime: 0 },
      },
    });
  });

  const mockDashboardData: VerificationExecutiveDashboardData = {
    overview: {
      pendingApplications: 1,
      inReview: 1,
      correctionsRequired: 0,
      recheckDue: 0,
    },
    statusDistribution: [
      { status: 'PENDING_REVIEW', label: 'Pending Review', count: 1, color: '#F59E0B' },
      { status: 'IN_REVIEW', label: 'In Review', count: 1, color: '#3B82F6' },
      { status: 'REJECTED', label: 'Corrections Required / Rejected', count: 0, color: '#EF4444' },
      { status: 'RECHECK_DUE', label: 'Re-check Due', count: 0, color: '#8B5CF6' },
      { status: 'APPROVED', label: 'Approved', count: 5, color: '#10B981' },
    ],
    queues: {
      PENDING_REVIEW: [],
      IN_REVIEW: [],
      RECHECK_DUE: [],
      REJECTED: [],
    },
    recentAttentionApplications: [
      {
        id: 'app-001',
        workerId: 'worker-001',
        applicationId: 'APP-998811',
        applicantName: 'Ramesh Kumar',
        serviceCategory: 'Housekeeper',
        submissionDate: '2026-03-20T10:00:00Z',
        status: 'PENDING_REVIEW',
        isOverdue: false,
      },
    ],
    slaOverview: {
      withinSla: 2,
      approachingSla: 0,
      slaExceeded: 0,
      notes: 'Authoritative SLA metrics',
    },
    kpis: {
      registeredWorkers: 10,
      verifiedAndActiveWorkers: 5,
      pendingKycSubmitted: 1,
      inReview: 1,
      openAlerts: 0,
      criticalAlerts: 0,
      warningAlerts: 0,
      pendingReview: 1,
      inProgressReview: 1,
      reCheckDue: 0,
      decisionsToday: 0,
      completedReviews: 0,
      correctionsRequired: 0,
      overdueReviews: 0,
    },
  };

  it('renders "Application ID" as column header and ensures "Worker / Application ID" is absent', async () => {
    vi.spyOn(dashboardRepository, 'getVerificationExecutiveDashboard').mockResolvedValueOnce(mockDashboardData);

    render(
      <QueryClientProvider client={queryClient}>
        <MemoryRouter initialEntries={['/dashboard']}>
          <Routes>
            <Route path="/dashboard" element={<VerificationExecutiveDashboard />} />
          </Routes>
        </MemoryRouter>
      </QueryClientProvider>
    );

    // 1. Locate the table section
    expect(await screen.findByText('Recent Applications Requiring Attention')).toBeInTheDocument();

    // 2. Verify all column headers
    const headers = screen.getAllByRole('columnheader').map((th) => th.textContent?.trim());
    expect(headers).toContain('Applicant Name');
    expect(headers).toContain('Application ID');
    expect(headers).toContain('Service Category');
    expect(headers).toContain('Submission Date');
    expect(headers).toContain('Verification Status');
    expect(headers).toContain('SLA Status');
    expect(headers).toContain('Action');

    // 3. Confirm exact new header is present
    expect(screen.getByRole('columnheader', { name: 'Application ID' })).toBeInTheDocument();

    // 4. Confirm old header "Worker / Application ID" is completely absent
    expect(screen.queryByText('Worker / Application ID')).not.toBeInTheDocument();
    expect(screen.queryByText(/Worker \/ Application ID/i)).not.toBeInTheDocument();

    // 5. Confirm underlying application ID data is rendered correctly
    expect(screen.getByText('APP-998811')).toBeInTheDocument();
    expect(screen.getByText('Ramesh Kumar')).toBeInTheDocument();
  });
});
