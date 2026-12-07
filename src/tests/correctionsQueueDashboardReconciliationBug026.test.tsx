import { describe, it, expect, beforeEach, vi } from 'vitest';
import { render, screen, waitFor } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { createMemoryRouter, RouterProvider } from 'react-router-dom';
import { routes } from '../app/router/routes';
import { RealDashboardRepository } from '../features/dashboard/data/dashboardRepository';
import {
  RealVerificationRepository,
  clearWorkerEnrichmentCache,
  verificationRepository,
} from '../features/verification/data/verificationRepository';
import { clearVerificationQueueCache } from '../features/verification/data/verificationQueueClient';
import { httpClient } from '../core/api/httpClient';
import { useAuthStore } from '../core/auth/authStore';
import { PERMISSIONS, hasPermission } from '../core/rbac/permissions';
import { isRouteAccessibleForUser } from '../core/rbac/navigationRegistry';
import type { AdminUser } from '../core/auth/authTypes';

const VERIF_EXEC_USER: AdminUser = {
  id: 'exec-01',
  name: 'Verification Executive',
  email: 'verif.exec@sevanest.internal',
  role: 'VERIFICATION_EXECUTIVE',
  permissions: [
    PERMISSIONS.WORKER_VIEW,
    PERMISSIONS.VERIFICATION_REVIEW,
    PERMISSIONS.VERIFICATION_DECIDE,
    PERMISSIONS.VERIFICATION_DOCUMENT_VIEW,
    PERMISSIONS.VERIFICATION_SIGNOFF,
  ],
};

function createBackendDataset(actionRequiredCount: number, terminalRejectedCount = 0) {
  const workers: Array<Record<string, unknown>> = [];
  const checks: Array<Record<string, unknown>> = [];

  for (let i = 1; i <= actionRequiredCount; i++) {
    const workerId = `w-corr-${String(i).padStart(2, '0')}`;
    const workerName = `Correction Worker ${String(i).padStart(2, '0')}`;
    const submittedAt = `2026-11-${String(Math.min(i, 28)).padStart(2, '0')}T10:00:00.000Z`;
    workers.push({
      id: workerId,
      fullName: workerName,
      applicationReference: `SEVA00001${String(i).padStart(2, '0')}`,
      applicationStatus: 'ACTION_REQUIRED',
      verificationLevel: 'IN_PROGRESS',
      isFullyVerified: false,
      signedOffAt: null,
      activatedAt: null,
      categories: [{ name: i % 2 === 0 ? 'Cook' : 'House Maid' }],
    });
    // Multi-check per worker (one non-terminal REJECTED check + one SUBMITTED/APPROVED check)
    checks.push(
      {
        checkId: `chk-rej-a-${i}`,
        workerId,
        workerName,
        checkType: 'IDENTITY',
        status: 'REJECTED',
        applicationReference: `SEVA00001${String(i).padStart(2, '0')}`,
        submittedAt,
      },
      {
        checkId: `chk-sub-b-${i}`,
        workerId,
        workerName,
        checkType: 'ADDRESS',
        status: i % 3 === 0 ? 'APPROVED' : 'SUBMITTED',
        applicationReference: `SEVA00001${String(i).padStart(2, '0')}`,
        submittedAt,
      }
    );
  }

  for (let j = 1; j <= terminalRejectedCount; j++) {
    const workerId = `w-term-${String(j).padStart(2, '0')}`;
    const workerName = `Terminal Rejected ${j}`;
    workers.push({
      id: workerId,
      fullName: workerName,
      applicationReference: `SEVA00002${String(j).padStart(2, '0')}`,
      applicationStatus: 'REJECTED',
      verificationLevel: 'REJECTED',
      isFullyVerified: false,
      signedOffAt: null,
      activatedAt: null,
      categories: [{ name: 'Driver' }],
    });
    checks.push({
      checkId: `chk-term-${j}`,
      workerId,
      workerName,
      checkType: 'POLICE_VERIFICATION',
      status: 'REJECTED',
      terminal: true,
      rejectionCode: 'CRIMINAL_RECORD_DISQUALIFIED',
      applicationReference: `SEVA00002${String(j).padStart(2, '0')}`,
      submittedAt: '2026-11-15T10:00:00.000Z',
    });
  }

  // Add one pending, one in-review, and one approved dossier
  workers.push(
    {
      id: 'w-pending-01',
      fullName: 'Pending Applicant',
      applicationReference: 'SEVA0000301',
      applicationStatus: 'SUBMITTED',
      verificationLevel: 'NOT_STARTED',
      isFullyVerified: false,
    },
    {
      id: 'w-inrev-01',
      fullName: 'In Review Applicant',
      applicationReference: 'SEVA0000302',
      applicationStatus: 'UNDER_REVIEW',
      verificationLevel: 'IN_PROGRESS',
      isFullyVerified: false,
    },
    {
      id: 'w-app-01',
      fullName: 'Approved Applicant',
      applicationReference: 'SEVA0000303',
      applicationStatus: 'ACTIVE',
      verificationLevel: 'VERIFIED',
      isFullyVerified: true,
      signedOffAt: '2026-11-01T10:00:00.000Z',
      activatedAt: '2026-11-01T11:00:00.000Z',
    }
  );
  checks.push(
    {
      checkId: 'chk-pend-1',
      workerId: 'w-pending-01',
      workerName: 'Pending Applicant',
      checkType: 'IDENTITY',
      status: 'SUBMITTED',
      submittedAt: '2026-11-29T09:00:00.000Z',
    },
    {
      checkId: 'chk-rev-1',
      workerId: 'w-inrev-01',
      workerName: 'In Review Applicant',
      checkType: 'IDENTITY',
      status: 'IN_REVIEW',
      submittedAt: '2026-11-28T09:00:00.000Z',
    },
    {
      checkId: 'chk-app-1',
      workerId: 'w-app-01',
      workerName: 'Approved Applicant',
      checkType: 'IDENTITY',
      status: 'APPROVED',
      applicationStatus: 'ACTIVE',
      signedOffAt: '2026-11-01T10:00:00.000Z',
      activatedAt: '2026-11-01T11:00:00.000Z',
      submittedAt: '2026-10-20T09:00:00.000Z',
    }
  );

  return { workers, checks };
}

function mockBackendHttp(dataset: { workers: Array<Record<string, unknown>>; checks: Array<Record<string, unknown>> }) {
  return vi.spyOn(httpClient, 'get').mockImplementation(async (url, config) => {
    const params = (config as { params?: Record<string, unknown> })?.params || {};
    if (url === '/admin/dashboard') {
      return {
        data: {
          sections: {
            workers: { registered: dataset.workers.length, verifiedAndActive: 1 },
            pendingKyc: { submitted: 1, inReview: 1 },
            alerts: { open: 0, critical: 0, warning: 0 },
          },
        },
      } as never;
    }
    if (url === '/admin/workers') {
      return {
        data: {
          data: dataset.workers,
          meta: { total: dataset.workers.length, page: 1, limit: 100 },
        },
      } as never;
    }
    if (url === '/admin/verification/queue') {
      const st = params.status as string | undefined;
      if (st === 'ACTION_REQUIRED' || st === 'PENDING_REVIEW' || st === 'CORRECTIONS') {
        const err = new Error('Bad Request: invalid check status enum') as Error & { response?: { status: number } };
        err.response = { status: 400 };
        throw err;
      }
      const filtered = st
        ? dataset.checks.filter((c) => c.status === st)
        : dataset.checks.filter((c) => c.status === 'SUBMITTED' || c.status === 'IN_REVIEW');
      return {
        data: {
          data: filtered,
          meta: { total: filtered.length, page: 1, limit: 100 },
        },
      } as never;
    }
    return { data: {} } as never;
  });
}

describe('BUG-026: Corrections Required Dashboard KPI vs Workstation Queue Reconciliation', () => {
  beforeEach(() => {
    vi.restoreAllMocks();
    clearWorkerEnrichmentCache();
    clearVerificationQueueCache();
    useAuthStore.setState({
      user: VERIF_EXEC_USER,
      accessToken: 'test-token',
      isAuthenticated: true,
    });
  });

  it('reconciles Dashboard correctionsRequired (10) with RealVerificationRepository CORRECTIONS queue across multi-check workers', async () => {
    const dataset = createBackendDataset(9, 1); // 9 ACTION_REQUIRED + 1 terminal REJECTED = 10 KPI total
    mockBackendHttp(dataset);

    const dashRepo = new RealDashboardRepository();
    const verifRepo = new RealVerificationRepository();

    const [dashboard, correctionsQueue, rejectedOnlyQueue] = await Promise.all([
      dashRepo.getVerificationExecutiveDashboard(),
      verifRepo.getVerificationQueue({ status: 'CORRECTIONS', page: 1, pageSize: 20 }),
      verifRepo.getVerificationQueue({ status: 'REJECTED', page: 1, pageSize: 20 }),
    ]);

    expect(dashboard.overview?.correctionsRequired).toBe(9);
    const correctionsDistItem = dashboard.statusDistribution?.find((d) => d.status === 'ACTION_REQUIRED');
    const rejectedDistItem = dashboard.statusDistribution?.find((d) => d.status === 'REJECTED');
    expect(correctionsDistItem?.count).toBe(9);
    expect(rejectedDistItem?.count).toBe(1);

    // Corrections Required queue (ACTION_REQUIRED only) excludes terminal REJECTED cases (BUG-039)
    expect(correctionsQueue.totalCount).toBe(9);
    expect(correctionsQueue.items).toHaveLength(9);
    const uniqueWorkers = new Set(correctionsQueue.items.map((item) => item.workerId));
    expect(uniqueWorkers.size).toBe(9);
    expect(correctionsQueue.items.some((i) => i.workerId === 'w-term-01')).toBe(false);

    // Rejected queue shows only terminal REJECTED cases cleanly separated from Corrections Required
    expect(rejectedOnlyQueue.totalCount).toBe(1);
    expect(rejectedOnlyQueue.items.map((i) => i.workerId)).toEqual(['w-term-01']);
  });

  it('paginates 11 correction-required dossiers across page 1 (10) and page 2 (1) without duplicates or omissions', async () => {
    const dataset = createBackendDataset(11, 0); // Mirrors live backend: 11 ACTION_REQUIRED, 0 terminal REJECTED
    mockBackendHttp(dataset);

    const dashRepo = new RealDashboardRepository();
    const verifRepo = new RealVerificationRepository();

    const [dashboard, page1, page2] = await Promise.all([
      dashRepo.getVerificationExecutiveDashboard(),
      verifRepo.getVerificationQueue({ status: 'CORRECTIONS', page: 1, pageSize: 10 }),
      verifRepo.getVerificationQueue({ status: 'CORRECTIONS', page: 2, pageSize: 10 }),
    ]);

    expect(dashboard.overview?.correctionsRequired).toBe(11);
    expect(page1.totalCount).toBe(11);
    expect(page1.totalPages).toBe(2);
    expect(page1.items).toHaveLength(10);
    expect(page2.items).toHaveLength(1);

    const combinedIds = [...page1.items, ...page2.items].map((item) => item.workerId);
    expect(new Set(combinedIds).size).toBe(11);
  });

  it('opens /verification/corrections via router with Corrections Required filter active (not Rejected), renders all 10 dossiers, and switches tabs accurately', async () => {
    const user = userEvent.setup();
    const dataset = createBackendDataset(10, 0);
    mockBackendHttp(dataset);

    const getQueueSpy = vi.spyOn(verificationRepository, 'getVerificationQueue').mockImplementation((filter) =>
      new RealVerificationRepository().getVerificationQueue(filter)
    );

    const queryClient = new QueryClient({
      defaultOptions: { queries: { retry: false, gcTime: 0 } },
    });
    const router = createMemoryRouter(routes, { initialEntries: ['/verification/corrections'] });

    render(
      <QueryClientProvider client={queryClient}>
        <RouterProvider router={router} />
      </QueryClientProvider>
    );

    expect(await screen.findByText('Correction Cases Queue (10)', {}, { timeout: 5000 })).toBeInTheDocument();
    expect(screen.queryByText('No worker dossiers found')).not.toBeInTheDocument();

    // Corrections Required option is active in status dropdown; Rejected is NOT selected
    const statusSelect = screen.getByTestId('verification-status-filter');
    expect(statusSelect).toHaveValue('CORRECTIONS');

    // Switching to Rejected separates terminal REJECTED (0 in this all-ACTION_REQUIRED dataset) from Corrections Required
    await user.selectOptions(statusSelect, 'REJECTED');
    await waitFor(() => {
      expect(screen.getByText('Correction Cases Queue (0)')).toBeInTheDocument();
    });

    // Switching to All shows all 13 dossiers (10 corrections + 1 pending + 1 in-review + 1 approved) and stays on All
    await user.selectOptions(statusSelect, 'ALL');
    await waitFor(() => {
      expect(screen.getByText('Correction Cases Queue (13)')).toBeInTheDocument();
    });

    expect(getQueueSpy).toHaveBeenCalledWith(expect.objectContaining({ status: 'CORRECTIONS' }));
    expect(getQueueSpy).toHaveBeenCalledWith(expect.objectContaining({ status: 'REJECTED' }));
    expect(getQueueSpy).toHaveBeenCalledWith(expect.objectContaining({ status: 'ALL' }));
  });

  it('displays an explicit error alert with Retry when initial queue loading fails', async () => {
    vi.spyOn(verificationRepository, 'getVerificationQueue').mockRejectedValue(
      new Error('Verification service unavailable')
    );

    const queryClient = new QueryClient({
      defaultOptions: { queries: { retry: false, gcTime: 0 } },
    });
    const router = createMemoryRouter(routes, { initialEntries: ['/verification/corrections'] });

    render(
      <QueryClientProvider client={queryClient}>
        <RouterProvider router={router} />
      </QueryClientProvider>
    );

    expect(await screen.findByRole('alert', {}, { timeout: 4000 })).toBeInTheDocument();
    expect(screen.getByText(/Failed to load verification queue/i)).toBeInTheDocument();
    expect(screen.getByRole('button', { name: /Retry/i })).toBeInTheDocument();
  });

  it('preserves RBAC restrictions for Operations Admin and Support Executive on /verification/corrections', () => {
    const opsAdmin: AdminUser = {
      id: 'ops-1',
      name: 'Ops Admin',
      email: 'ops@sevanest.internal',
      role: 'OPERATIONS_ADMIN',
      permissions: [PERMISSIONS.DASHBOARD_VIEW, PERMISSIONS.WORKER_VIEW, PERMISSIONS.BOOKINGS_VIEW],
    };
    const supportExec: AdminUser = {
      id: 'sup-1',
      name: 'Support Exec',
      email: 'support@sevanest.internal',
      role: 'SUPPORT_EXECUTIVE',
      permissions: [PERMISSIONS.DASHBOARD_VIEW, PERMISSIONS.SUPPORT_VIEW],
    };

    expect(isRouteAccessibleForUser('/verification/corrections', VERIF_EXEC_USER)).toBe(true);
    expect(isRouteAccessibleForUser('/verification/corrections', opsAdmin)).toBe(false);
    expect(isRouteAccessibleForUser('/verification/corrections', supportExec)).toBe(false);
    expect(hasPermission(opsAdmin.permissions, PERMISSIONS.VERIFICATION_SIGNOFF)).toBe(false);
  });
});
