import type { ReactElement } from 'react';
import { describe, it, expect, beforeEach, vi } from 'vitest';
import { render, screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { MemoryRouter, Routes, Route, useLocation } from 'react-router-dom';
import {
  RealVerificationRepository,
  MockVerificationRepository,
  mapCheckTypeToBackendParam,
  matchesCheckTypeDueFilter,
  clearWorkerEnrichmentCache,
  verificationRepository,
} from '../features/verification/data/verificationRepository';
import { VerificationQueuePage } from '../features/verification/presentation/VerificationQueuePage';
import { SuperAdminDashboard } from '../features/dashboard/presentation/SuperAdminDashboard';
import { dashboardRepository } from '../features/dashboard/data/dashboardRepository';
import { httpClient } from '../core/api/httpClient';
import { useAuthStore } from '../core/auth/authStore';
import { PERMISSIONS } from '../core/rbac/permissions';
import type { AdminUser } from '../core/auth/authTypes';

const SUPER_ADMIN_USER: AdminUser = {
  id: '01a11eec-ff90-73c8-972a-b88e3151ada0',
  name: 'Super Administrator',
  email: 'sevanest@admin.in',
  role: 'SUPER_ADMIN',
  permissions: ['*', PERMISSIONS.DASHBOARD_VIEW, PERMISSIONS.WORKER_VIEW, PERMISSIONS.VERIFICATION_REVIEW],
};

function RouteLocationSpy() {
  const loc = useLocation();
  return <div data-testid="current-route">{loc.pathname + loc.search}</div>;
}

function renderWithQueryAndRouter(ui: ReactElement, initialEntry = '/verification?checkType=POLICE_CLEARANCE') {
  const qc = new QueryClient({
    defaultOptions: { queries: { retry: false, gcTime: 0 } },
  });
  return {
    qc,
    ...render(
      <QueryClientProvider client={qc}>
        <MemoryRouter initialEntries={[initialEntry]}>
          <RouteLocationSpy />
          {ui}
        </MemoryRouter>
      </QueryClientProvider>
    ),
  };
}

describe('Police Verification Due — Dashboard Count & Verification Queue Filter Reconciliation', () => {
  beforeEach(() => {
    vi.restoreAllMocks();
    clearWorkerEnrichmentCache();
    useAuthStore.setState({
      user: SUPER_ADMIN_USER,
      isAuthenticated: true,
      accessToken: 'test-token',
    });
  });

  it('maps POLICE_CLEARANCE to backend enum POLICE_VERIFICATION and excludes synthetic PENDING placeholders', () => {
    expect(mapCheckTypeToBackendParam('POLICE_CLEARANCE')).toBe('POLICE_VERIFICATION');
    expect(mapCheckTypeToBackendParam('police_clearance')).toBe('POLICE_VERIFICATION');
    expect(mapCheckTypeToBackendParam('POLICE_VERIFICATION')).toBe('POLICE_VERIFICATION');
    expect(mapCheckTypeToBackendParam('REFERENCE')).toBe('PREVIOUS_EMPLOYMENT');
    expect(mapCheckTypeToBackendParam('ALL')).toBeUndefined();

    // Synthetic defaultCheck placeholder (no checkId, status PENDING) must NOT match
    expect(
      matchesCheckTypeDueFilter(
        {
          checks: {
            POLICE_CLEARANCE: {
              type: 'POLICE_CLEARANCE',
              title: 'Police Clearance Certificate',
              status: 'PENDING',
              evaluationMethod: 'CERTIFICATE_TRACKING',
            },
          } as never,
        },
        'POLICE_CLEARANCE'
      )
    ).toBe(false);

    // Real submitted / in-review / recheck / id-backed checks DO match
    expect(
      matchesCheckTypeDueFilter(
        {
          checks: {
            POLICE_CLEARANCE: {
              id: 'chk-pol-1',
              type: 'POLICE_CLEARANCE',
              title: 'Police Clearance Certificate',
              status: 'SUBMITTED',
              evaluationMethod: 'CERTIFICATE_TRACKING',
            },
          } as never,
        },
        'POLICE_CLEARANCE'
      )
    ).toBe(true);

    expect(
      matchesCheckTypeDueFilter(
        {
          checks: {
            POLICE_CLEARANCE: {
              id: 'chk-pol-2',
              type: 'POLICE_CLEARANCE',
              title: 'Police Clearance Certificate',
              status: 'IN_REVIEW',
              evaluationMethod: 'CERTIFICATE_TRACKING',
            },
          } as never,
        },
        'POLICE_CLEARANCE'
      )
    ).toBe(true);

    expect(
      matchesCheckTypeDueFilter(
        {
          checks: {
            POLICE_CLEARANCE: {
              id: 'chk-pol-3',
              type: 'POLICE_CLEARANCE',
              title: 'Police Clearance Certificate',
              status: 'NOT_SUBMITTED',
              evaluationMethod: 'CERTIFICATE_TRACKING',
            },
          } as never,
        },
        'POLICE_CLEARANCE'
      )
    ).toBe(false);
  });

  it('passes checkType=POLICE_VERIFICATION to backend, excludes unrelated Identity/Corrections workers without police due, and avoids duplicate detail calls', async () => {
    const repo = new RealVerificationRepository();
    const queueCalls: Array<Record<string, unknown> | undefined> = [];
    const detailCalls: string[] = [];

    vi.spyOn(httpClient, 'get').mockImplementation((async (url: string, config?: { params?: Record<string, unknown> }) => {
      if (url === '/admin/workers') {
        return {
          data: {
            data: [
              { id: 'w-pol-1', fullName: 'QA Test Worker', applicationReference: 'SEVA00000070', applicationStatus: 'UNDER_REVIEW', verificationLevel: 'VERIFIED' },
              { id: 'w-pol-2', fullName: 'John Doe', applicationReference: 'SEVA00000065', applicationStatus: 'UNDER_REVIEW', verificationLevel: 'IN_PROGRESS' },
              { id: 'w-id-only', fullName: 'Identity Only Worker', applicationReference: 'SEVA00000090', applicationStatus: 'SUBMITTED', verificationLevel: 'NOT_STARTED' },
              { id: 'w-corr-only', fullName: 'Corrections No Police', applicationReference: 'SEVA00000091', applicationStatus: 'ACTION_REQUIRED', verificationLevel: 'IN_PROGRESS' },
              { id: 'w-pol-ns', fullName: 'Not Submitted Police', applicationReference: 'SEVA00000092', applicationStatus: 'SUBMITTED', verificationLevel: 'IN_PROGRESS' },
            ],
            meta: { total: 5 },
          },
        };
      }

      if (url === '/admin/verification/queue') {
        queueCalls.push(config?.params);
        const allRows = [
          {
            checkId: 'chk-pol-1',
            workerId: 'w-pol-1',
            workerName: 'QA Test Worker',
            applicationReference: 'SEVA00000070',
            checkType: 'POLICE_VERIFICATION',
            status: 'SUBMITTED',
            submittedAt: '2026-12-01T10:00:00Z',
          },
          {
            checkId: 'chk-pol-2',
            workerId: 'w-pol-2',
            workerName: 'John Doe',
            applicationReference: 'SEVA00000065',
            checkType: 'POLICE_VERIFICATION',
            status: 'IN_REVIEW',
            submittedAt: '2026-12-02T10:00:00Z',
          },
          // Unrelated workers (even if a backend/proxy returned them) must still be filtered out:
          {
            checkId: 'chk-id-90',
            workerId: 'w-id-only',
            workerName: 'Identity Only Worker',
            applicationReference: 'SEVA00000090',
            checkType: 'IDENTITY',
            status: 'SUBMITTED',
            submittedAt: '2026-12-05T10:00:00Z',
          },
          {
            checkId: 'chk-corr-91',
            workerId: 'w-corr-only',
            workerName: 'Corrections No Police',
            applicationReference: 'SEVA00000091',
            checkType: 'IDENTITY',
            status: 'REJECTED',
            submittedAt: '2026-12-06T10:00:00Z',
          },
          {
            checkId: 'chk-pol-ns',
            workerId: 'w-pol-ns',
            workerName: 'Not Submitted Police',
            applicationReference: 'SEVA00000092',
            checkType: 'POLICE_VERIFICATION',
            status: 'NOT_SUBMITTED',
            submittedAt: '2026-12-04T10:00:00Z',
          },
        ];
        return { data: { data: allRows, meta: { total: allRows.length } } };
      }

      if (url.startsWith('/admin/workers/') && url.endsWith('/verification')) {
        detailCalls.push(url);
        const wId = url.split('/')[3];
        if (wId === 'w-pol-1') {
          return {
            data: {
              workerId: 'w-pol-1',
              applicationStatus: 'UNDER_REVIEW',
              level: 'VERIFIED',
              checks: [
                { checkId: 'chk-id-1', checkType: 'IDENTITY', status: 'APPROVED' },
                { checkId: 'chk-addr-1', checkType: 'ADDRESS', status: 'APPROVED' },
                { checkId: 'chk-emg-1', checkType: 'EMERGENCY_CONTACT', status: 'APPROVED' },
                { checkId: 'chk-pol-1', checkType: 'POLICE_VERIFICATION', status: 'SUBMITTED' },
              ],
            },
          };
        }
        if (wId === 'w-pol-2') {
          return {
            data: {
              workerId: 'w-pol-2',
              applicationStatus: 'UNDER_REVIEW',
              level: 'IN_PROGRESS',
              checks: [
                { checkId: 'chk-id-2', checkType: 'IDENTITY', status: 'IN_REVIEW' },
                { checkId: 'chk-pol-2', checkType: 'POLICE_VERIFICATION', status: 'IN_REVIEW' },
              ],
            },
          };
        }
      }

      return { data: { data: [] } };
    }) as never);

    const res = await repo.getVerificationQueue({ checkType: 'POLICE_CLEARANCE', page: 1, pageSize: 10 });

    // Server-side param uses backend enum POLICE_VERIFICATION and executes once without APPROVED/REJECTED/NOT_SUBMITTED scans
    expect(queueCalls).toHaveLength(1);
    expect(queueCalls[0]?.checkType).toBe('POLICE_VERIFICATION');
    expect(queueCalls[0]?.status).toBeUndefined();

    // Exact filtered results: only the 2 genuine police verification due cases
    expect(res.totalCount).toBe(2);
    expect(res.items.map((i) => i.workerId)).toEqual(['w-pol-1', 'w-pol-2']);

    // Enriched checks reflect approved prerequisite steps without duplicate /verification calls
    expect(res.items[0].checks.IDENTITY.status).toBe('APPROVED');
    expect(detailCalls.filter((u) => u.includes('w-pol-2'))).toHaveLength(1);
  });

  it('MockVerificationRepository also enforces checkType due filtering cleanly', async () => {
    const mockRepo = new MockVerificationRepository();
    const full = await mockRepo.getVerificationQueue({ page: 1, pageSize: 50 });
    const filtered = await mockRepo.getVerificationQueue({ checkType: 'POLICE_CLEARANCE', page: 1, pageSize: 50 });

    expect(full.totalCount).toBeGreaterThan(filtered.totalCount);
    filtered.items.forEach((item) => {
      const st = item.checks.POLICE_CLEARANCE?.status;
      expect(['PENDING', 'SUBMITTED', 'IN_REVIEW', 'RECHECK_DUE']).toContain(st);
    });
  });

  it('Dashboard Police Verif Due navigates with POLICE_CLEARANCE, preserves filter on pagination, search, refresh (F5), and restores full queue on Reset Filters', async () => {
    const user = userEvent.setup();

    vi.spyOn(dashboardRepository, 'getSuperAdminDashboard').mockResolvedValue({
      kpis: {
        grossBookings: 79,
        activeWorkforce: 34,
        verificationQueue: 15,
        activeGrievances: 2,
        replacementVolume: 0,
        platformRevenueINR: 98,
        scheduledTrials: 0,
        policeVerifDue: 12,
        registeredCustomers: 50,
      },
      queues: [],
      sections: {
        pendingKyc: { submitted: 10, inReview: 5 },
      },
    } as never);

    // 12 police-due items + 3 non-police items = 15 full queue items
    const policeWorkers = Array.from({ length: 12 }, (_, idx) => ({
      id: `w-pol-${idx + 1}`,
      workerId: `w-pol-${idx + 1}`,
      applicationId: `SEVA0001${String(idx + 1).padStart(2, '0')}`,
      workerName: `Police Worker ${String(idx + 1).padStart(2, '0')}`,
      category: 'House Maid',
      locality: 'Hyderabad',
      submissionTime: `2026-12-${String(idx + 1).padStart(2, '0')}T10:00:00Z`,
      status: 'IN_REVIEW' as const,
      preCheckOtpVerified: true,
      checks: {
        IDENTITY: { id: `chk-id-${idx + 1}`, type: 'IDENTITY', title: 'Identity Proof', status: 'APPROVED', evaluationMethod: 'DOCUMENT_INSPECTION' },
        ADDRESS: { id: `chk-addr-${idx + 1}`, type: 'ADDRESS', title: 'Address Proof', status: 'APPROVED', evaluationMethod: 'DOCUMENT_INSPECTION' },
        EMERGENCY_CONTACT: { id: `chk-emg-${idx + 1}`, type: 'EMERGENCY_CONTACT', title: 'Emergency Contact', status: 'APPROVED', evaluationMethod: 'TELEPHONIC_VETTING' },
        REFERENCE: { id: `chk-ref-${idx + 1}`, type: 'REFERENCE', title: 'Employer Reference', status: 'APPROVED', evaluationMethod: 'TELEPHONIC_VETTING' },
        POLICE_CLEARANCE: { id: `chk-pol-${idx + 1}`, type: 'POLICE_CLEARANCE', title: 'Police Clearance', status: 'SUBMITTED', evaluationMethod: 'CERTIFICATE_TRACKING' },
      },
    }));

    const nonPoliceWorkers = Array.from({ length: 3 }, (_, idx) => ({
      id: `w-id-${idx + 1}`,
      workerId: `w-id-${idx + 1}`,
      applicationId: `SEVA0002${String(idx + 1).padStart(2, '0')}`,
      workerName: `Identity Stage ${idx + 1}`,
      category: 'Cook',
      locality: 'Secunderabad',
      submissionTime: `2026-12-2${idx + 1}T10:00:00Z`,
      status: 'PENDING_REVIEW' as const,
      preCheckOtpVerified: true,
      checks: {
        IDENTITY: { id: `chk-id-np-${idx + 1}`, type: 'IDENTITY', title: 'Identity Proof', status: 'SUBMITTED', evaluationMethod: 'DOCUMENT_INSPECTION' },
        POLICE_CLEARANCE: { type: 'POLICE_CLEARANCE', title: 'Police Clearance', status: 'PENDING', evaluationMethod: 'CERTIFICATE_TRACKING' },
      },
    }));

    const allDossiers = [...policeWorkers, ...nonPoliceWorkers];

    vi.spyOn(verificationRepository, 'getVerificationQueue').mockImplementation(async (filter) => {
      let rows = [...allDossiers];
      if (filter?.checkType && filter.checkType !== 'ALL') {
        rows = rows.filter((d) => matchesCheckTypeDueFilter(d as never, filter.checkType));
      }
      if (filter?.searchTerm) {
        const q = filter.searchTerm.toLowerCase();
        rows = rows.filter((d) => d.workerName.toLowerCase().includes(q));
      }
      const page = filter?.page || 1;
      const pageSize = filter?.pageSize || 10;
      return {
        items: rows.slice((page - 1) * pageSize, page * pageSize) as never,
        totalCount: rows.length,
        page,
        pageSize,
        totalPages: Math.ceil(rows.length / pageSize) || 1,
      };
    });

    const qc = new QueryClient({ defaultOptions: { queries: { retry: false, gcTime: 0 } } });
    render(
      <QueryClientProvider client={qc}>
        <MemoryRouter initialEntries={['/dashboard']}>
          <RouteLocationSpy />
          <Routes>
            <Route path="/dashboard" element={<SuperAdminDashboard />} />
            <Route path="/verification" element={<VerificationQueuePage />} />
          </Routes>
        </MemoryRouter>
      </QueryClientProvider>
    );

    // 1. Dashboard shows 12 and navigates on click to /verification?checkType=POLICE_CLEARANCE
    const cardTitle = await screen.findByText('Police Verif Due');
    expect(cardTitle).toBeInTheDocument();
    await user.click(cardTitle);

    await waitFor(() => {
      expect(screen.getByTestId('current-route')).toHaveTextContent('/verification?checkType=POLICE_CLEARANCE');
    });

    // 2. Filtered count = 12 across pagination (Page 1 of 2), no Identity Stage workers
    expect(await screen.findByText('Worker Verification Queue (12)')).toBeInTheDocument();
    expect(screen.getByTestId('verification-check-type-chip')).toHaveTextContent('Police Verification Due');
    expect(screen.queryByText('Identity Stage 1')).not.toBeInTheDocument();

    // 3. Pagination preserves checkType filter and totalCount (12)
    await user.click(screen.getByRole('button', { name: /Next/i }));
    expect(await screen.findByText('Police Worker 11')).toBeInTheDocument();
    expect(screen.getByText('Page 2 of 2 (12 total)')).toBeInTheDocument();
    expect(screen.getByTestId('current-route')).toHaveTextContent('checkType=POLICE_CLEARANCE');

    // 4. Search preserves filter & updates count accurately
    const searchInput = screen.getByLabelText('Search verification queue');
    await user.type(searchInput, 'Police Worker 03');
    expect(await screen.findByText('Worker Verification Queue (1)')).toBeInTheDocument();
    expect(screen.getByTestId('verification-check-type-chip')).toHaveTextContent('Police Verification Due');

    // 5. Reset Filters restores full queue (15 total including non-police workers)
    await user.click(screen.getByTestId('verification-reset-filters'));
    expect(await screen.findByText('Worker Verification Queue (15)')).toBeInTheDocument();
    expect(screen.queryByTestId('verification-check-type-chip')).not.toBeInTheDocument();
    expect(screen.getByTestId('current-route').textContent).not.toContain('checkType=');
  });

  it('preserves Police Clearance filter after browser refresh (re-mount from URL ?checkType=POLICE_CLEARANCE)', async () => {
    vi.spyOn(verificationRepository, 'getVerificationQueue').mockResolvedValue({
      items: [],
      totalCount: 9,
      page: 1,
      pageSize: 10,
      totalPages: 1,
    });

    renderWithQueryAndRouter(<VerificationQueuePage />, '/verification?checkType=POLICE_CLEARANCE');

    expect(await screen.findByTestId('verification-check-type-chip')).toHaveTextContent('Police Verification Due');
    const heading = await screen.findByRole('heading', { name: /Worker Verification Queue \(9\)/i });
    expect(heading).toBeInTheDocument();
    expect(within(screen.getByTestId('verification-check-type-chip')).getByRole('button', { name: 'Clear check filter' })).toBeInTheDocument();
  });
});
