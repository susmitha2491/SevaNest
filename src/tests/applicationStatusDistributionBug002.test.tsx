import { describe, it, expect, beforeEach, vi } from 'vitest';
import { render, screen } from '@testing-library/react';
import { MemoryRouter, Routes, Route } from 'react-router-dom';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { VerificationExecutiveDashboard } from '../features/dashboard/presentation/VerificationExecutiveDashboard';
import { dashboardRepository } from '../features/dashboard/data/dashboardRepository';
import { VerificationExecutiveDashboardData } from '../features/dashboard/domain/types';

describe('BUG 002 — Application Status Distribution Count Wording Audit', () => {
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
      pendingApplications: 7,
      inReview: 3,
      correctionsRequired: 2,
      recheckDue: 1,
    },
    statusDistribution: [
      { status: 'PENDING_REVIEW', label: 'Pending Review', count: 7, color: '#F59E0B' },
      { status: 'IN_REVIEW', label: 'In Review', count: 3, color: '#3B82F6' },
      { status: 'REJECTED', label: 'Corrections Required / Rejected', count: 2, color: '#EF4444' },
      { status: 'RECHECK_DUE', label: 'Re-check Due', count: 1, color: '#8B5CF6' },
      { status: 'APPROVED', label: 'Approved', count: 15, color: '#10B981' },
    ],
    queues: {
      PENDING_REVIEW: [],
      IN_REVIEW: [],
      RECHECK_DUE: [],
      REJECTED: [],
    },
    recentAttentionApplications: [],
    slaOverview: {
      withinSla: 10,
      approachingSla: 2,
      slaExceeded: 1,
      notes: 'Authoritative SLA metrics',
    },
    kpis: {
      registeredWorkers: 40,
      verifiedAndActiveWorkers: 15,
      pendingKycSubmitted: 7,
      inReview: 3,
      openAlerts: 0,
      criticalAlerts: 0,
      warningAlerts: 0,
      pendingReview: 7,
      inProgressReview: 3,
      reCheckDue: 1,
      decisionsToday: 0,
      completedReviews: 0,
      correctionsRequired: 2,
      overdueReviews: 1,
    },
  };

  it('renders "applications" consistently as count suffix for all status rows in Application Status Distribution card', async () => {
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

    // 1. Locate the card
    expect(await screen.findByText('Application Status Distribution')).toBeInTheDocument();
    expect(screen.getByText('28 Total')).toBeInTheDocument();

    // 2. Verify all count labels use the full word "applications"
    expect(screen.getByText('7 applications')).toBeInTheDocument();
    expect(screen.getByText('3 applications')).toBeInTheDocument();
    expect(screen.getByText('2 applications')).toBeInTheDocument();
    expect(screen.getByText('1 applications')).toBeInTheDocument();
    expect(screen.getByText('15 applications')).toBeInTheDocument();

    // 3. Verify the abbreviation "apps" or "app" is NOT used as count suffix
    expect(screen.queryByText('7 apps')).not.toBeInTheDocument();
    expect(screen.queryByText('3 apps')).not.toBeInTheDocument();
    expect(screen.queryByText('2 apps')).not.toBeInTheDocument();
    expect(screen.queryByText('1 app')).not.toBeInTheDocument();
    expect(screen.queryByText('1 apps')).not.toBeInTheDocument();
    expect(screen.queryByText('15 apps')).not.toBeInTheDocument();
    expect(screen.queryByText(/\bapps\b/i)).not.toBeInTheDocument();
  });

  it('reconciles Application Status Distribution Total with Registered Workers when Not Submitted workers are included', async () => {
    vi.spyOn(dashboardRepository, 'getVerificationExecutiveDashboard').mockResolvedValueOnce({
      ...mockDashboardData,
      statusDistribution: [
        ...mockDashboardData.statusDistribution!,
        { status: 'UNSUBMITTED', label: 'Not Submitted', count: 12, color: '#64748B' },
      ],
    });

    render(
      <QueryClientProvider client={queryClient}>
        <MemoryRouter initialEntries={['/dashboard']}>
          <Routes>
            <Route path="/dashboard" element={<VerificationExecutiveDashboard />} />
          </Routes>
        </MemoryRouter>
      </QueryClientProvider>
    );

    expect(await screen.findByText('Application Status Distribution')).toBeInTheDocument();
    expect(screen.getByText('40 Total')).toBeInTheDocument();
    expect(screen.getByText('Not Submitted')).toBeInTheDocument();
    expect(screen.getByText('12 applications')).toBeInTheDocument();
  });
});
