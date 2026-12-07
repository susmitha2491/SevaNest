import { type ReactElement } from 'react';
import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';
import { render, screen, within } from '@testing-library/react';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { MemoryRouter } from 'react-router-dom';
import { VerificationQueuePage } from '../features/verification/presentation/VerificationQueuePage';
import { VerificationHistoryPage } from '../features/verification/presentation/VerificationHistoryPage';
import { VerificationExecutiveDashboard } from '../features/dashboard/presentation/VerificationExecutiveDashboard';
import { ReportsDashboardPage } from '../features/reports/presentation/ReportsDashboardPage';
import { AuditTrailPage } from '../features/audit/presentation/AuditTrailPage';
import { verificationRepository } from '../features/verification/data/verificationRepository';
import { verificationHistoryRepository } from '../features/verification/data/verificationHistoryRepository';
import { dashboardRepository } from '../features/dashboard/data/dashboardRepository';
import { reportRepository } from '../features/reports/data/reportRepository';
import { auditRepository } from '../features/audit/data/auditRepository';
import { useAuthStore } from '../core/auth/authStore';
import { PERMISSIONS } from '../core/rbac/permissions';

function renderWithProviders(ui: ReactElement) {
  const queryClient = new QueryClient({
    defaultOptions: {
      queries: { retry: false, gcTime: 0 },
    },
  });
  return render(
    <QueryClientProvider client={queryClient}>
      <MemoryRouter>{ui}</MemoryRouter>
    </QueryClientProvider>
  );
}

describe('Mobile Responsive Cards for Verification Queue & History', () => {
  const originalMatchMedia = window.matchMedia;

  beforeEach(() => {
    vi.restoreAllMocks();
    useAuthStore.setState({
      user: {
        id: 've-mob-01',
        name: 'Mobile Verifier',
        email: 'verifier@sevanest.internal',
        role: 'VERIFICATION_EXECUTIVE',
        permissions: [
          PERMISSIONS.WORKER_VIEW,
          PERMISSIONS.VERIFICATION_REVIEW,
          PERMISSIONS.VERIFICATION_DECIDE,
          PERMISSIONS.VERIFICATION_SIGNOFF,
          PERMISSIONS.VERIFICATION_DOCUMENT_VIEW,
          PERMISSIONS.DASHBOARD_VIEW,
          PERMISSIONS.REPORTS_VIEW,
          PERMISSIONS.AUDIT_VIEW,
        ],
      },
      isAuthenticated: true,
      accessToken: 'test-token',
    });

    vi.stubGlobal(
      'matchMedia',
      vi.fn().mockImplementation((query: string) => ({
        matches: query.includes('max-width: 767px'),
        media: query,
        onchange: null,
        addListener: vi.fn(),
        removeListener: vi.fn(),
        addEventListener: vi.fn(),
        removeEventListener: vi.fn(),
        dispatchEvent: vi.fn(),
      }))
    );
  });

  afterEach(() => {
    window.matchMedia = originalMatchMedia;
  });

  it('renders mobile verification record cards on narrow viewports with readable fields and accessible action button', async () => {
    vi.spyOn(verificationRepository, 'getVerificationQueue').mockResolvedValue({
      items: [
        {
          id: 'w-mob-1',
          workerId: 'w-mob-1',
          applicationId: 'SEVA00000101',
          workerName: 'Radha Kumari',
          category: 'House Maid',
          locality: 'Madhapur',
          experienceYears: 4,
          status: 'IN_REVIEW',
          phoneMasked: '+91 98765 *****',
          preCheckOtpVerified: true,
          checks: {},
          submissionTime: '2026-12-01T10:00:00Z',
          checkId: 'chk-mob-1',
        },
      ],
      totalCount: 1,
      page: 1,
      pageSize: 10,
      totalPages: 1,
    });

    renderWithProviders(<VerificationQueuePage viewMode="all" />);
    const mobileCards = await screen.findByTestId('verification-queue-mobile-cards');
    expect(within(mobileCards).getByText('Radha Kumari')).toBeInTheDocument();
    expect(within(mobileCards).getByText(/SEVA00000101/)).toBeInTheDocument();
    expect(within(mobileCards).getByRole('button', { name: /Continue Review/i })).toBeEnabled();
  });

  it('renders mobile history cards on narrow viewports preserving timestamp, actor, and result', async () => {
    vi.spyOn(verificationHistoryRepository, 'getVerificationHistory').mockResolvedValue({
      entries: [
        {
          id: 'hist-mob-1',
          workerId: 'w-mob-hist',
          workerName: 'Sita Devi',
          applicationReference: 'SEVA00000099',
          actionKey: 'IDENTITY_APPROVED',
          actionLabel: 'Identity Proof Approved',
          performedByName: 'Verification Executive',
          performedByRole: 'VERIFICATION_EXECUTIVE',
          resultStatus: 'APPROVED',
          previousStatus: 'IN_REVIEW',
          timestamp: '2026-12-01T11:30:00Z',
          formattedTimestamp: '01 Dec 2026, 05:00 PM IST',
        },
      ],
      totalCount: 1,
      page: 1,
      pageSize: 10,
      totalPages: 1,
    });

    renderWithProviders(<VerificationHistoryPage />);
    const mobileHistory = await screen.findByTestId('verification-history-mobile-cards');
    expect(within(mobileHistory).getByText('Sita Devi')).toBeInTheDocument();
    expect(within(mobileHistory).getByText('Identity Proof Approved')).toBeInTheDocument();
    expect(within(mobileHistory).getByText('01 Dec 2026, 05:00 PM IST')).toBeInTheDocument();
  });

  it('renders mobile cards for Recent Applications Requiring Attention on VerificationExecutiveDashboard below 768px and preserves table above 768px', async () => {
    vi.spyOn(dashboardRepository, 'getVerificationExecutiveDashboard').mockResolvedValue({
      overview: {
        pendingApplications: 2,
        inReview: 1,
        correctionsRequired: 0,
        recheckDue: 0,
      },
      statusDistribution: [
        { status: 'PENDING_REVIEW', label: 'Pending Review', count: 2, color: '#f59e0b' },
      ],
      recentAttentionApplications: [
        {
          id: 'app-rec-1',
          workerId: 'w-rec-1',
          applicationId: 'SEVA00000222',
          applicantName: 'Lakshmi Devi',
          serviceCategory: 'Elderly Care',
          submissionDate: '2026-12-02T09:15:00Z',
          status: 'PENDING_REVIEW',
        },
      ],
      totalActionableApplications: 1,
      kpis: { pendingReview: 2, inProgressReview: 1 },
      queues: { PENDING_REVIEW: [], IN_REVIEW: [], RECHECK_DUE: [], REJECTED: [] },
    });

    const { unmount } = renderWithProviders(<VerificationExecutiveDashboard />);
    const cards = await screen.findByTestId('recent-applications-mobile-cards');
    expect(within(cards).getByText('Lakshmi Devi')).toBeInTheDocument();
    expect(within(cards).getByText(/SEVA00000222/)).toBeInTheDocument();
    expect(within(cards).getByText('Elderly Care')).toBeInTheDocument();
    expect(within(cards).getByRole('button', { name: /Review KYC/i })).toBeEnabled();
    expect(screen.queryByRole('table')).not.toBeInTheDocument();
    unmount();

    vi.stubGlobal(
      'matchMedia',
      vi.fn().mockImplementation((query: string) => ({
        matches: false,
        media: query,
        onchange: null,
        addListener: vi.fn(),
        removeListener: vi.fn(),
        addEventListener: vi.fn(),
        removeEventListener: vi.fn(),
        dispatchEvent: vi.fn(),
      }))
    );

    renderWithProviders(<VerificationExecutiveDashboard />);
    expect(await screen.findByRole('table')).toBeInTheDocument();
    expect(screen.queryByTestId('recent-applications-mobile-cards')).not.toBeInTheDocument();
  });

  it('renders mobile report catalog cards and mobile audit cards without compressed tables below 768px', async () => {
    vi.spyOn(reportRepository, 'getReports').mockResolvedValue([
      {
        id: 'rep-1',
        requirement: 'REQ-01',
        name: 'Daily Bookings Summary',
        description: 'Tracks confirmed and completed bookings across zones.',
        category: 'BOOKINGS',
        cadence: 'Daily',
        supportedFilters: { dateRange: true },
        previewColumns: [],
        previewRows: [],
      },
    ] as unknown as Awaited<ReturnType<typeof reportRepository.getReports>>);

    renderWithProviders(<ReportsDashboardPage />);
    const reportCards = await screen.findByTestId('reports-registry-mobile-cards');
    expect(within(reportCards).getByText('Daily Bookings Summary')).toBeInTheDocument();
    expect(within(reportCards).getByRole('button', { name: /View Report: Daily Bookings Summary/i })).toBeEnabled();

    vi.spyOn(auditRepository, 'getAuditLogs').mockResolvedValue({
      items: [
        {
          id: 'evt-901',
          actorStaffId: 'staff-001',
          actorName: 'Super Admin',
          actorRole: 'SUPER_ADMIN',
          actionType: 'FEE_UPDATED',
          outcome: 'SUCCESS',
          targetEntityType: 'Configuration',
          targetRecordId: 'FEE-BOOKING',
          summary: 'Updated platform booking fee baseline cleanly.',
          timestamp: '02 Dec 2026, 02:45 PM IST',
        },
      ],
      page: 1,
      pageSize: 8,
      totalCount: 1,
      totalPages: 1,
    });

    renderWithProviders(<AuditTrailPage />);
    const auditCards = await screen.findByTestId('audit-mobile-cards');
    expect(within(auditCards).getByText('Updated platform booking fee baseline cleanly.')).toBeInTheDocument();
    expect(within(auditCards).getByRole('button', { name: /Inspect/i })).toBeEnabled();
  });
});
