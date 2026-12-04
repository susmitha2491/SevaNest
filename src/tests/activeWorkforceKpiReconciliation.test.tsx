/* global */
import { describe, it, expect, beforeEach, afterEach, vi } from 'vitest';
import { render, screen, waitFor, fireEvent } from '@testing-library/react';
import React from 'react';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { MemoryRouter } from 'react-router-dom';
import { httpClient } from '../core/api/httpClient';
import { clearVerificationQueueCache } from '../features/verification/data/verificationQueueClient';
import { SuperAdminDashboard } from '../features/dashboard/presentation/SuperAdminDashboard';
import {
  dashboardRepository,
  RealDashboardRepository,
} from '../features/dashboard/data/dashboardRepository';
import { RealWorkerRepository } from '../features/workers/data/workerRepository';
import type { SuperAdminDashboardData } from '../features/dashboard/domain/types';

type RawWorkerRow = {
  id: string;
  name: string;
  phone: string;
  onboardingStatus: string;
  accountStatus: string;
  applicationStatus: string;
  verificationStatus: string;
  isFullyVerified: boolean;
  verified: boolean;
  signedOffAt?: string;
  activatedAt?: string;
  verificationLevel?: string;
  experienceMonths?: number;
  categories: Array<{ name: string }>;
};

function activeVerifiedWorker(index: number, overrides: Partial<RawWorkerRow> = {}): RawWorkerRow {
  const id = `W-${String(index).padStart(3, '0')}`;
  return {
    id,
    name: `Active Worker ${index}`,
    phone: `+9199000${String(10000 + index).slice(-5)}`,
    onboardingStatus: 'SUBMITTED',
    accountStatus: 'ACTIVE',
    applicationStatus: 'ACTIVE',
    verificationStatus: 'VERIFIED',
    isFullyVerified: true,
    verified: true,
    signedOffAt: '2026-01-05T10:00:00Z',
    activatedAt: '2026-01-06T10:00:00Z',
    verificationLevel: 'VERIFIED',
    experienceMonths: 24,
    categories: [{ name: 'Cook' }],
    ...overrides,
  };
}

/**
 * 35 backend rows for 33 "verified" rows:
 *  - 31 unique active & verified workers
 *  - 1 duplicate record for W-005 (same worker surfaced twice)
 *  - 1 suspended account that is flagged verified by the backend
 *  - 1 pending-verification worker and 1 rejected worker (not verified)
 */
function buildDataset(): RawWorkerRow[] {
  const rows: RawWorkerRow[] = [];
  for (let i = 1; i <= 31; i++) rows.push(activeVerifiedWorker(i));
  rows.push({ ...activeVerifiedWorker(5) });
  rows.push(
    activeVerifiedWorker(32, {
      name: 'Suspended Worker',
      accountStatus: 'SUSPENDED',
    })
  );
  rows.push(
    activeVerifiedWorker(33, {
      name: 'Pending Worker',
      verificationStatus: 'PENDING',
      isFullyVerified: false,
      verified: false,
      applicationStatus: 'UNDER_REVIEW',
      signedOffAt: undefined,
      activatedAt: undefined,
    })
  );
  rows.push(
    activeVerifiedWorker(34, {
      name: 'Rejected Worker',
      verificationStatus: 'REJECTED',
      isFullyVerified: false,
      verified: false,
      applicationStatus: 'REJECTED',
      signedOffAt: undefined,
      activatedAt: undefined,
    })
  );
  return rows;
}

function mockBackend(dataset: RawWorkerRow[], backendVerifiedAndActive = 33) {
  return vi.spyOn(httpClient, 'get').mockImplementation((async (
    url: string,
    config?: { params?: Record<string, unknown> }
  ) => {
    const params = config?.params || {};
    if (url === '/admin/dashboard') {
      return {
        data: {
          sections: {
            workers: { registered: 78, verifiedAndActive: backendVerifiedAndActive },
            pendingKyc: { submitted: 3, inReview: 4 },
            bookings: { grossBookings: 1420, byStatus: [] },
            complaints: { open: 1, inProgress: 1, escalated: 0, unassigned: 0 },
            replacements: { requested: 2, approved: 1 },
            alerts: { open: 0, critical: 0, warning: 0 },
            collections: [{ currency: 'INR', monthToDateMinor: 48520000 }],
          },
        },
      } as never;
    }
    if (url === '/admin/workers') {
      let rows = [...dataset];
      if (params.onboardingStatus) {
        rows = rows.filter((row) => row.onboardingStatus === params.onboardingStatus);
      }
      if (params.verified === true) {
        rows = rows.filter((row) => row.verified);
      } else if (params.verified === false) {
        rows = rows.filter((row) => !row.verified);
      }
      const page = Number(params.page || 1);
      const limit = Number(params.limit || 10);
      const start = (page - 1) * limit;
      return {
        data: {
          data: rows.slice(start, start + limit),
          meta: {
            total: rows.length,
            page,
            limit,
            totalPages: Math.max(1, Math.ceil(rows.length / limit)),
          },
        },
      } as never;
    }
    if (url === '/admin/verification/queue') {
      return { data: { data: [], meta: { total: 0 } } } as never;
    }
    return { data: {} } as never;
  }) as never);
}

function renderWithProviders(ui: React.ReactElement) {
  const queryClient = new QueryClient({
    defaultOptions: { queries: { retry: false, gcTime: 0 } },
  });
  return render(
    <QueryClientProvider client={queryClient}>
      <MemoryRouter>{ui}</MemoryRouter>
    </QueryClientProvider>
  );
}

describe('Active Workforce KPI reconciliation', () => {
  beforeEach(() => {
    vi.restoreAllMocks();
    clearVerificationQueueCache();
  });

  afterEach(() => {
    vi.restoreAllMocks();
  });

  it('matches the Worker Management Active + Verified filter and dedupes/ excludes ineligible workers', async () => {
    mockBackend(buildDataset());
    const dashboardRepo = new RealDashboardRepository();
    const workerRepo = new RealWorkerRepository();

    const dashboard = await dashboardRepo.getSuperAdminDashboard();
    const directory = await workerRepo.getWorkersPage(
      { verificationStatus: 'VERIFIED', verified: true },
      1,
      100
    );

    expect(directory.total).toBe(31);
    expect(dashboard.kpis.activeWorkforce).toBe(directory.total);
    expect(dashboard.sections?.workers?.verifiedAndActive).toBe(directory.total);

    const ids = directory.items.map((w) => w.id);
    expect(ids).not.toContain('W-032'); // suspended account
    expect(ids).not.toContain('W-033'); // pending verification
    expect(ids).not.toContain('W-034'); // rejected verification
    expect(new Set(ids).size).toBe(ids.length); // duplicate W-005 collapsed
  });

  it('reports the complete backend total regardless of page size or page number', async () => {
    mockBackend(buildDataset());
    const workerRepo = new RealWorkerRepository();
    const dashboardRepo = new RealDashboardRepository();

    const firstPage = await workerRepo.getWorkersPage(
      { verificationStatus: 'VERIFIED', verified: true },
      1,
      1
    );
    const lastPage = await workerRepo.getWorkersPage(
      { verificationStatus: 'VERIFIED', verified: true },
      4,
      10
    );
    const dashboard = await dashboardRepo.getSuperAdminDashboard();

    expect(firstPage.items).toHaveLength(1);
    expect(firstPage.total).toBe(31);
    expect(lastPage.items).toHaveLength(1);
    expect(lastPage.total).toBe(31);
    expect(lastPage.hasMore).toBe(false);
    expect(dashboard.kpis.activeWorkforce).toBe(31);
  });

  it('re-derives the KPI from backend data when the worker status changes', async () => {
    const dataset = buildDataset();
    mockBackend(dataset);
    const dashboardRepo = new RealDashboardRepository();

    expect((await dashboardRepo.getSuperAdminDashboard()).kpis.activeWorkforce).toBe(31);

    dataset.push(activeVerifiedWorker(35, { name: 'Newly Verified Worker' }));
    clearVerificationQueueCache();
    expect((await dashboardRepo.getSuperAdminDashboard()).kpis.activeWorkforce).toBe(32);

    dataset[0] = { ...dataset[0], accountStatus: 'SUSPENDED' };
    clearVerificationQueueCache();
    expect((await dashboardRepo.getSuperAdminDashboard()).kpis.activeWorkforce).toBe(31);
  });

  it('handles an empty verified dataset as zero instead of falling back to a stale backend count', async () => {
    mockBackend([], 33);
    const dashboard = await new RealDashboardRepository().getSuperAdminDashboard();
    expect(dashboard.kpis.activeWorkforce).toBe(0);
    expect(dashboard.sections?.workers?.verifiedAndActive).toBe(0);
  });

  it('falls back to the backend summary only when the workers endpoint is unavailable', async () => {
    vi.spyOn(httpClient, 'get').mockImplementation((async (url: string) => {
      if (url === '/admin/dashboard') {
        return {
          data: {
            sections: {
              workers: { registered: 78, verifiedAndActive: 33 },
              pendingKyc: { submitted: 3, inReview: 4 },
            },
          },
        } as never;
      }
      if (url === '/admin/workers') {
        throw new Error('503 Service Unavailable');
      }
      return { data: { data: [], meta: { total: 0 } } } as never;
    }) as never);

    const dashboard = await new RealDashboardRepository().getSuperAdminDashboard();
    expect(dashboard.kpis.activeWorkforce).toBe(33);
    expect(dashboard.sections?.workers?.verifiedAndActive).toBe(33);
  });

  it('refreshes the KPI card from backend data without affecting other KPI cards', async () => {
    const base = {
      kpis: {
        grossBookings: 1420,
        verificationQueue: 7,
        activeGrievances: 2,
        replacementVolume: 2,
        platformRevenueINR: 485200,
        scheduledTrials: 18,
        policeVerifDue: 9,
        registeredCustomers: 128,
      },
      queues: [],
    };

    const first: SuperAdminDashboardData = {
      ...base,
      kpis: { ...base.kpis, activeWorkforce: 31 },
      sections: {
        bookings: { byStatus: [], grossBookings: 1420 },
        workers: { registered: 78, verifiedAndActive: 31 },
        pendingKyc: { submitted: 3, inReview: 4 },
      },
    };
    const second: SuperAdminDashboardData = {
      ...first,
      kpis: { ...first.kpis, activeWorkforce: 32 },
      sections: {
        ...first.sections!,
        workers: { registered: 78, verifiedAndActive: 32 },
      },
    };

    const getSpy = vi
      .spyOn(dashboardRepository, 'getSuperAdminDashboard')
      .mockResolvedValueOnce(first)
      .mockResolvedValueOnce(second);

    renderWithProviders(<SuperAdminDashboard />);

    expect(await screen.findByText('Active Workforce')).toBeInTheDocument();
    expect(screen.getAllByText('31').length).toBeGreaterThanOrEqual(1);
    expect(screen.getByText('31 verified of 78 registered')).toBeInTheDocument();
    expect(screen.getByText('1420')).toBeInTheDocument();
    expect(screen.getByText('Gross Bookings')).toBeInTheDocument();
    expect(screen.getByText('Verification Queue')).toBeInTheDocument();

    fireEvent.click(screen.getByRole('button', { name: /^Refresh$/i }));

    await waitFor(() => {
      expect(screen.getByText('32 verified of 78 registered')).toBeInTheDocument();
    });
    expect(getSpy).toHaveBeenCalledTimes(2);
    // Unrelated KPI cards are untouched by the refresh.
    expect(screen.getByText('1420')).toBeInTheDocument();
    expect(screen.getByText('3 submitted, 4 in review')).toBeInTheDocument();
  });
});
