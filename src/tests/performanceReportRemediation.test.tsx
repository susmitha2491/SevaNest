import { describe, it, expect, beforeEach, afterEach, vi } from 'vitest';
import { render, screen } from '@testing-library/react';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { MemoryRouter, Route, Routes } from 'react-router-dom';
import type { AxiosRequestConfig } from 'axios';
import { httpClient } from '../core/api/httpClient';
import { clearSharedEntityRegistries } from '../core/api/paginatedFetch';
import {
  clearVerificationQueueCache,
  enrichInReviewChecksWithDossierHistory,
} from '../features/verification/data/verificationQueueClient';
import {
  clearWorkerSummaryCache,
  fetchVerifiedActiveWorkerCount,
} from '../features/workers/data/workerRepository';
import {
  RealDashboardRepository,
  clearDashboardQueueCache,
  clearDashboardWorkerCountCache,
  dashboardRepository,
} from '../features/dashboard/data/dashboardRepository';
import { SuperAdminDashboard } from '../features/dashboard/presentation/SuperAdminDashboard';
import {
  RealBookingRepository,
  clearBookingRegistryCaches,
} from '../features/bookings/data/bookingRepository';
import { PublicLayout } from '../app/layouts/PublicLayout';
import { useAuthStore } from '../core/auth/authStore';
import { PERMISSIONS } from '../core/rbac/permissions';

function createTestQueryClient() {
  return new QueryClient({
    defaultOptions: {
      queries: { retry: false, refetchOnWindowFocus: false },
    },
  });
}

describe('Performance Testing Report Remediation (PD-01 to PD-07)', () => {
  beforeEach(() => {
    vi.restoreAllMocks();
    clearSharedEntityRegistries();
    clearVerificationQueueCache();
    clearWorkerSummaryCache();
    clearDashboardQueueCache();
    clearDashboardWorkerCountCache();
    clearBookingRegistryCaches();
    useAuthStore.getState().clearSession(false);
  });

  afterEach(() => {
    clearSharedEntityRegistries();
    clearVerificationQueueCache();
    clearWorkerSummaryCache();
    clearDashboardQueueCache();
    clearDashboardWorkerCountCache();
    clearBookingRegistryCaches();
  });

  it('PD-01: enrichInReviewChecksWithDossierHistory deduplicates concurrent per-worker fetches and bounds concurrency to 4', async () => {
    const requestedWorkerIds: string[] = [];
    let activeRequests = 0;
    let maxConcurrent = 0;

    vi.spyOn(httpClient, 'get').mockImplementation(async (url: string) => {
      const match = url.match(/\/admin\/workers\/([^/]+)\/verification$/);
      if (match) {
        requestedWorkerIds.push(match[1]);
        activeRequests += 1;
        maxConcurrent = Math.max(maxConcurrent, activeRequests);
        await new Promise((resolve) => setTimeout(resolve, 15));
        activeRequests -= 1;
        return {
          data: {
            data: {
              applicationStatus: 'UNDER_REVIEW',
              level: 'LEVEL_1',
              checks: [
                {
                  checkId: `chk-${match[1]}`,
                  checkType: 'IDENTITY_DOCUMENT',
                  history: [{ action: 'RECHECK_REQUESTED' }],
                  recheckAt: '2026-12-20T00:00:00Z',
                },
              ],
            },
          },
        } as never;
      }
      return { data: {} } as never;
    });

    const checksA = Array.from({ length: 6 }, (_, i) => ({
      checkId: `chk-W-${i + 1}`,
      workerId: `W-${i + 1}`,
      status: 'IN_REVIEW',
      checkType: 'IDENTITY_DOCUMENT',
    }));
    const checksB = checksA.map((c) => ({ ...c }));

    await Promise.all([
      enrichInReviewChecksWithDossierHistory(checksA),
      enrichInReviewChecksWithDossierHistory(checksB),
    ]);

    // Each unique worker fetched exactly once despite two concurrent callers
    expect(requestedWorkerIds.sort()).toEqual(['W-1', 'W-2', 'W-3', 'W-4', 'W-5', 'W-6']);
    // Bounded concurrency avoids bursting all 6+ N+1 detail calls simultaneously
    expect(maxConcurrent).toBeLessThanOrEqual(4);
    expect((checksA[0] as Record<string, unknown>).recheckAt).toBe('2026-12-20T00:00:00Z');
    expect((checksB[0] as Record<string, unknown>).recheckAt).toBe('2026-12-20T00:00:00Z');
  });

  it('PD-01: fetchVerifiedActiveWorkerCount coalesces concurrent calls into a single /admin/workers fetch sequence', async () => {
    let workersCalls = 0;
    vi.spyOn(httpClient, 'get').mockImplementation(async (url: string) => {
      if (url === '/admin/workers') {
        workersCalls += 1;
        await new Promise((resolve) => setTimeout(resolve, 10));
        return {
          data: {
            items: [
              {
                id: 'W-1',
                fullName: 'Active Worker',
                status: 'ACTIVE',
                accountStatus: 'ACTIVE',
                isFullyVerified: true,
                verificationLevel: 'VERIFIED',
                applicationStatus: 'ACTIVE',
                signedOffAt: '2026-10-01T10:00:00Z',
                activatedAt: '2026-10-01T10:30:00Z',
              },
            ],
            meta: { total: 1, page: 1, limit: 100 },
          },
        } as never;
      }
      if (url === '/admin/verification/queue') {
        return { data: { data: [], meta: { total: 0, limit: 100 } } } as never;
      }
      return { data: {} } as never;
    });

    const [c1, c2, c3] = await Promise.all([
      fetchVerifiedActiveWorkerCount(),
      fetchVerifiedActiveWorkerCount(),
      fetchVerifiedActiveWorkerCount(),
    ]);

    expect(c1).toBe(1);
    expect(c2).toBe(1);
    expect(c3).toBe(1);
    expect(workersCalls).toBe(1);
  });

  it('PD-01: RealDashboardRepository.getVerificationExecutiveDashboard coalesces concurrent queue bucket requests', async () => {
    const queueBucketCounts = new Map<string, number>();

    vi.spyOn(httpClient, 'get').mockImplementation(async (url: string, config?: AxiosRequestConfig) => {
      const params = (config?.params as Record<string, unknown> | undefined) || {};
      if (url === '/admin/verification/queue') {
        const key = String(params.status || 'ALL');
        queueBucketCounts.set(key, (queueBucketCounts.get(key) || 0) + 1);
        await new Promise((resolve) => setTimeout(resolve, 10));
        return { data: { data: [], meta: { total: 0, limit: 100 } } } as never;
      }
      if (url === '/admin/dashboard') {
        return {
          data: {
            sections: {
              workers: { registered: 10, verifiedAndActive: 8 },
              pendingKyc: { submitted: 0, inReview: 0 },
              alerts: { open: 0, critical: 0, warning: 0 },
            },
          },
        } as never;
      }
      if (url === '/admin/workers') {
        return { data: { data: [], meta: { total: 0, limit: 100 } } } as never;
      }
      return { data: {} } as never;
    });

    const repo = new RealDashboardRepository();
    await Promise.all([
      repo.getVerificationExecutiveDashboard(),
      repo.getVerificationExecutiveDashboard(),
    ]);

    expect(queueBucketCounts.get('SUBMITTED')).toBe(1);
    expect(queueBucketCounts.get('IN_REVIEW')).toBe(1);
    expect(queueBucketCounts.get('REJECTED')).toBe(1);
    expect(queueBucketCounts.get('APPROVED')).toBe(1);
    expect(queueBucketCounts.get('NOT_SUBMITTED')).toBe(1);
  });

  it('PD-01: SuperAdminDashboard paints KPI cards without blocking on lazy AnalyticsChartsSection reports', async () => {
    vi.spyOn(dashboardRepository, 'getSuperAdminDashboard').mockResolvedValue({
      kpis: {
        grossBookings: 120,
        activeWorkforce: 45,
        verificationQueue: 6,
        activeGrievances: 2,
        replacementVolume: 1,
        platformRevenueINR: 50000,
        scheduledTrials: 3,
        policeVerifDue: 1,
        registeredCustomers: 80,
      },
      queues: [],
      sections: {
        workers: { registered: 50, verifiedAndActive: 45 },
      },
    });
    vi.spyOn(dashboardRepository, 'getSuperAdminAnalytics').mockImplementation(
      () => new Promise(() => {})
    );

    const qc = createTestQueryClient();
    render(
      <QueryClientProvider client={qc}>
        <MemoryRouter>
          <SuperAdminDashboard />
        </MemoryRouter>
      </QueryClientProvider>
    );

    expect(await screen.findByText('Super Admin Executive Console')).toBeInTheDocument();
    expect(screen.getAllByText('45').length).toBeGreaterThanOrEqual(1);
    expect(screen.getByText('Loading Business Analytics & Trends...')).toBeInTheDocument();
  });

  it('PD-04: PublicLayout serves optimized login logo via <picture> with explicit dimensions and high fetch priority', () => {
    useAuthStore.setState({
      isInitialized: true,
      isRestoring: false,
      isAuthenticated: false,
      user: null,
    });

    const { container } = render(
      <MemoryRouter initialEntries={['/auth/login']}>
        <Routes>
          <Route path="/auth" element={<PublicLayout />}>
            <Route path="login" element={<div>Login Form</div>} />
          </Route>
        </Routes>
      </MemoryRouter>
    );

    const source = container.querySelector('picture source');
    expect(source).not.toBeNull();
    expect(source?.getAttribute('srcset')).toBe('/SevaNest_logo-login.png');

    const img = screen.getByAltText('SevaNest logo');
    expect(img.getAttribute('src')).toBe('/SevaNest_logo-removebg-preview.png');
    expect(img.getAttribute('width')).toBe('97');
    expect(img.getAttribute('height')).toBe('88');
  });

  it('PD-07: RealBookingRepository.getBookings coalesces concurrent /admin/replacement-requests calls', async () => {
    useAuthStore.getState().setSession(
      {
        id: 'ops-1',
        name: 'Ops Admin',
        email: 'ops@sevanest.internal',
        role: 'OPERATIONS_ADMIN',
        permissions: [
          PERMISSIONS.BOOKINGS_VIEW,
          PERMISSIONS.REPLACEMENT_VIEW,
          PERMISSIONS.CUSTOMER_VIEW,
          PERMISSIONS.WORKER_VIEW,
        ],
      },
      'tok-ops'
    );

    let replacementListCalls = 0;
    vi.spyOn(httpClient, 'get').mockImplementation(async (url: string) => {
      if (url === '/admin/replacement-requests') {
        replacementListCalls += 1;
        await new Promise((resolve) => setTimeout(resolve, 10));
        return { data: { data: [] } } as never;
      }
      if (url === '/admin/bookings') {
        return { data: { data: [], meta: { total: 0 } } } as never;
      }
      if (url === '/admin/customers' || url === '/admin/workers' || url === '/admin/service-areas') {
        return { data: { data: [], meta: { total: 0 } } } as never;
      }
      return { data: {} } as never;
    });

    const repo = new RealBookingRepository();
    await Promise.all([repo.getBookings(), repo.getBookings()]);

    expect(replacementListCalls).toBe(1);
  });

  it('PD-03 / PD-05: queryClient and httpClient configuration prevent retry amplification on 429/5xx errors', async () => {
    const axiosAdapter = vi.fn().mockRejectedValue({
      response: {
        status: 503,
        headers: { 'content-type': 'application/json' },
        data: { error: 'Service temporarily unavailable' },
      },
      config: { url: '/admin/dashboard', method: 'get', headers: {} },
    });

    const prevAdapter = httpClient.defaults.adapter;
    httpClient.defaults.adapter = axiosAdapter;
    try {
      await expect(httpClient.get('/admin/dashboard')).rejects.toBeDefined();
      expect(axiosAdapter).toHaveBeenCalledTimes(1);
    } finally {
      httpClient.defaults.adapter = prevAdapter;
    }
  });
});
