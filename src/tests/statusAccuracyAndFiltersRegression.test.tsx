import React from 'react';
import { describe, it, expect, beforeEach, vi } from 'vitest';
import { render, screen, waitFor } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { MemoryRouter, Routes, Route } from 'react-router-dom';
import { httpClient } from '../core/api/httpClient';
import { useAuthStore } from '../core/auth/authStore';
import { PERMISSIONS } from '../core/rbac/permissions';
import {
  deriveCanonicalApplicationStatus,
  deriveWorkerLifecycleStatus,
  isRecheckCheck,
} from '../features/verification/domain/statusDerivation';
import {
  RealVerificationRepository,
  clearWorkerEnrichmentCache,
  verificationRepository,
} from '../features/verification/data/verificationRepository';
import { clearVerificationQueueCache } from '../features/verification/data/verificationQueueClient';
import { RealWorkerRepository, workerRepository } from '../features/workers/data/workerRepository';
import { VerificationQueuePage } from '../features/verification/presentation/VerificationQueuePage';
import { WorkersListPage } from '../features/workers/presentation/WorkersListPage';
import { VerificationDossier } from '../features/verification/domain/types';

function setExecAuth(userId = 'exec-me-01') {
  useAuthStore.setState({
    user: {
      id: userId,
      name: 'Verification Executive',
      email: 'verification.executive@sevanest.example.com',
      role: 'VERIFICATION_EXECUTIVE',
      permissions: [
        PERMISSIONS.WORKER_VIEW,
        PERMISSIONS.VERIFICATION_REVIEW,
        PERMISSIONS.VERIFICATION_DOCUMENT_VIEW,
        PERMISSIONS.VERIFICATION_DECIDE,
      ],
    },
    accessToken: 'test-token',
    isAuthenticated: true,
  });
}

function renderWithQuery(ui: React.ReactElement, initialRoute: string, routePath: string) {
  const queryClient = new QueryClient({
    defaultOptions: {
      queries: { retry: false, gcTime: 0 },
    },
  });

  return render(
    <QueryClientProvider client={queryClient}>
      <MemoryRouter initialEntries={[initialRoute]}>
        <Routes>
          <Route path={routePath} element={ui} />
        </Routes>
      </MemoryRouter>
    </QueryClientProvider>
  );
}

describe('Part 1 & Part 2 Regression: New Worker Status Accuracy and Rejected/Recheck Filters', () => {
  beforeEach(() => {
    vi.restoreAllMocks();
    clearWorkerEnrichmentCache();
    clearVerificationQueueCache();
    setExecAuth();
  });

  it('1, 2 & 3. keeps newly registered/submitted workers as UNSUBMITTED or PENDING_REVIEW until an Executive moves a check to IN_REVIEW', () => {
    // 1. Newly registered DRAFT worker with 0 checks -> UNSUBMITTED
    const draftLifecycle = deriveWorkerLifecycleStatus({
      rawChecks: [],
      worker: {
        applicationStatus: 'DRAFT',
        verificationLevel: 'NOT_STARTED',
        isFullyVerified: false,
      },
      applicationStatus: 'DRAFT',
      level: 'NOT_STARTED',
      queueHasData: true,
    });
    expect(draftLifecycle).toBe('UNSUBMITTED');

    // 2. Newly submitted application where backend returns UNDER_REVIEW + IN_PROGRESS
    // before any Executive has opened/started review (checks are SUBMITTED / NOT_SUBMITTED, unclaimed)
    const newlySubmittedStatus = deriveCanonicalApplicationStatus({
      rawChecks: [
        { checkId: 'chk-id-1', checkType: 'IDENTITY', status: 'SUBMITTED', reviewerUserId: null, claimedAt: null },
        { checkId: 'chk-addr-1', checkType: 'ADDRESS', status: 'SUBMITTED', reviewerUserId: null, claimedAt: null },
        { checkId: 'chk-emp-1', checkType: 'PREVIOUS_EMPLOYMENT', status: 'NOT_SUBMITTED', reviewerUserId: null, claimedAt: null },
      ],
      worker: {
        applicationStatus: 'UNDER_REVIEW',
        verificationLevel: 'IN_PROGRESS',
        isFullyVerified: false,
        signedOffAt: null,
        activatedAt: null,
      },
      applicationStatus: 'UNDER_REVIEW',
      level: 'IN_PROGRESS',
      isFullyVerified: false,
    });
    expect(newlySubmittedStatus).toBe('PENDING_REVIEW');

    // 3. Starting review on one check transitions status to IN_REVIEW
    const startedReviewStatus = deriveCanonicalApplicationStatus({
      rawChecks: [
        {
          checkId: 'chk-id-1',
          checkType: 'IDENTITY',
          status: 'IN_REVIEW',
          reviewerUserId: 'exec-me-01',
          claimedAt: '2026-12-03T05:10:00Z',
        },
        { checkId: 'chk-addr-1', checkType: 'ADDRESS', status: 'SUBMITTED' },
      ],
      applicationStatus: 'UNDER_REVIEW',
      level: 'IN_PROGRESS',
    });
    expect(startedReviewStatus).toBe('IN_REVIEW');
  });

  it('4, 5, 6, 7 & 8. enforces accurate Rejected and Recheck classification, live dossier enrichment, and resolution removal', async () => {
    const repo = new RealVerificationRepository();

    let recheckResolved = false;

    vi.spyOn(httpClient, 'get').mockImplementation(async (url: string, config?: unknown) => {
      if (url === '/admin/verification/queue') {
        const status = (config as { params?: Record<string, unknown> })?.params?.status;
        if (status === 'IN_REVIEW') {
          return {
            data: {
              data: [
                // Ordinary IN_REVIEW check (no recheck history)
                {
                  checkId: 'chk-ord-1',
                  workerId: 'w-ordinary',
                  workerName: 'Ordinary Review Worker',
                  checkType: 'IDENTITY',
                  status: 'IN_REVIEW',
                },
                // Queue row for recheck worker omits `history` (matches live backend!)
                ...(!recheckResolved
                  ? [
                      {
                        checkId: 'chk-rec-1',
                        workerId: 'w-john-recheck',
                        workerName: 'John Recheck',
                        checkType: 'IDENTITY',
                        status: 'IN_REVIEW',
                      },
                    ]
                  : []),
              ],
              meta: { total: recheckResolved ? 1 : 2 },
            },
          } as never;
        }
        if (status === 'REJECTED') {
          return {
            data: {
              data: [
                {
                  checkId: 'chk-term-1',
                  workerId: 'w-rejected',
                  workerName: 'Rejected Worker',
                  checkType: 'POLICE_VERIFICATION',
                  status: 'REJECTED',
                  terminal: true,
                  rejectionCode: 'CRIMINAL_RECORD_DISQUALIFIED',
                  applicationStatus: 'REJECTED',
                },
              ],
              meta: { total: 1 },
            },
          } as never;
        }
        if (status === 'APPROVED') {
          return {
            data: {
              data: [
                {
                  checkId: 'chk-app-1',
                  workerId: 'w-approved',
                  workerName: 'Approved Worker',
                  checkType: 'IDENTITY',
                  status: 'APPROVED',
                  applicationStatus: 'ACTIVE',
                  signedOffAt: '2026-11-20T10:00:00Z',
                  activatedAt: '2026-11-20T11:00:00Z',
                },
                ...(recheckResolved
                  ? [
                      {
                        checkId: 'chk-rec-1',
                        workerId: 'w-john-recheck',
                        workerName: 'John Recheck',
                        checkType: 'IDENTITY',
                        status: 'APPROVED',
                        applicationStatus: 'ACTIVE',
                        signedOffAt: '2026-12-03T06:00:00Z',
                        activatedAt: '2026-12-03T06:05:00Z',
                      },
                    ]
                  : []),
              ],
              meta: { total: recheckResolved ? 2 : 1 },
            },
          } as never;
        }
        return { data: { data: [], meta: { total: 0 } } } as never;
      }

      if (url === '/admin/workers/w-ordinary/verification') {
        return {
          data: {
            workerId: 'w-ordinary',
            applicationStatus: 'UNDER_REVIEW',
            level: 'IN_PROGRESS',
            checks: [
              {
                checkId: 'chk-ord-1',
                checkType: 'IDENTITY',
                status: 'IN_REVIEW',
                history: [{ fromStatus: 'SUBMITTED', toStatus: 'IN_REVIEW', createdAt: '2026-12-03T05:00:00Z' }],
              },
            ],
          },
        } as never;
      }

      if (url === '/admin/workers/w-john-recheck/verification') {
        return {
          data: {
            workerId: 'w-john-recheck',
            applicationStatus: 'UNDER_REVIEW',
            level: 'IN_PROGRESS',
            checks: [
              {
                checkId: 'chk-rec-1',
                checkType: 'IDENTITY',
                status: 'IN_REVIEW',
                history: [{ fromStatus: 'APPROVED', toStatus: 'IN_REVIEW', createdAt: '2026-12-03T05:00:00Z' }],
              },
            ],
          },
        } as never;
      }

      if (url === '/admin/workers') {
        return { data: { data: [], meta: { total: 0 } } } as never;
      }

      return { data: { data: [] } } as never;
    });

    // Rejected excludes approved, ordinary IN_REVIEW, and pending recheck
    const rejectedRes = await repo.getVerificationQueue({ status: 'REJECTED' });
    expect(rejectedRes.items.map((i) => i.workerName)).toEqual(['Rejected Worker']);

    // Recheck detects John Recheck from dossier history and excludes ordinary IN_REVIEW
    const recheckRes = await repo.getVerificationQueue({ status: 'RECHECK_DUE' });
    expect(recheckRes.items.map((i) => i.workerName)).toEqual(['John Recheck']);

    // Once resolved (re-approved / resubmitted), John disappears from Recheck
    recheckResolved = true;
    const recheckAfter = await repo.getVerificationQueue({ status: 'RECHECK_DUE' });
    expect(recheckAfter.items).toHaveLength(0);

    // Rejected check with earlier recheck history is NOT classified as RECHECK_DUE
    expect(
      isRecheckCheck({
        checkId: 'chk-rej-after-rec',
        status: 'REJECTED',
        history: [
          { fromStatus: 'APPROVED', toStatus: 'IN_REVIEW', createdAt: '2026-12-02T10:00:00Z' },
          { fromStatus: 'IN_REVIEW', toStatus: 'REJECTED', createdAt: '2026-12-02T11:00:00Z' },
        ],
      })
    ).toBe(false);
  });

  it('9, 10 & 11. combines Search with Rejected & Recheck filters and aggregates across multiple API pages (>100 records)', async () => {
    const repo = new RealVerificationRepository();

    const page1Checks = Array.from({ length: 100 }, (_, idx) => ({
      checkId: `chk-p1-${idx}`,
      workerId: `w-p1-${idx}`,
      workerName: `Worker PageOne ${idx}`,
      checkType: 'POLICE_VERIFICATION',
      status: 'REJECTED',
      terminal: true,
      rejectionCode: 'CRIMINAL_RECORD_DISQUALIFIED',
      applicationStatus: 'REJECTED',
      submittedAt: '2026-11-01T10:00:00Z',
    }));
    const page2Checks = [
      {
        checkId: 'chk-p2-101',
        workerId: 'w-p2-target',
        workerName: 'Kiran PageTwo Rejected',
        checkType: 'POLICE_VERIFICATION',
        status: 'REJECTED',
        terminal: true,
        rejectionCode: 'CRIMINAL_RECORD_DISQUALIFIED',
        applicationStatus: 'REJECTED',
        submittedAt: '2026-11-02T10:00:00Z',
      },
    ];

    vi.spyOn(httpClient, 'get').mockImplementation(async (url: string, config?: unknown) => {
      if (url === '/admin/verification/queue') {
        const params = (config as { params?: Record<string, unknown> })?.params || {};
        if (params.status === 'REJECTED') {
          if (params.search === 'Kiran') {
            return { data: { data: page2Checks, meta: { page: 1, limit: 100, total: 1 } } } as never;
          }
          if (params.page === 2) {
            return { data: { data: page2Checks, meta: { page: 2, limit: 100, total: 101 } } } as never;
          }
          return { data: { data: page1Checks, meta: { page: 1, limit: 100, total: 101 } } } as never;
        }
        if (params.status === 'IN_REVIEW') {
          return {
            data: {
              data: [
                {
                  checkId: 'chk-rc-1',
                  workerId: 'w-rc-kiran',
                  workerName: 'Kiran Recheck',
                  checkType: 'IDENTITY',
                  status: 'IN_REVIEW',
                  isRecheck: true,
                },
                {
                  checkId: 'chk-rc-2',
                  workerId: 'w-rc-other',
                  workerName: 'Other Recheck',
                  checkType: 'IDENTITY',
                  status: 'IN_REVIEW',
                  isRecheck: true,
                },
              ],
              meta: { page: 1, limit: 100, total: 2 },
            },
          } as never;
        }
        return { data: { data: [], meta: { total: 0 } } } as never;
      }
      if (url === '/admin/workers') {
        return { data: { data: [], meta: { total: 0 } } } as never;
      }
      return { data: { data: [] } } as never;
    });

    const multiPageRejected = await repo.getVerificationQueue({ status: 'REJECTED', page: 11, pageSize: 10 });
    expect(multiPageRejected.totalCount).toBe(101);
    expect(multiPageRejected.items.map((i) => i.workerName)).toEqual(['Kiran PageTwo Rejected']);

    const searchRejected = await repo.getVerificationQueue({ status: 'REJECTED', searchTerm: 'Kiran' });
    expect(searchRejected.items.map((i) => i.workerName)).toEqual(['Kiran PageTwo Rejected']);

    const searchRecheck = await repo.getVerificationQueue({ status: 'RECHECK_DUE', searchTerm: 'Kiran' });
    expect(searchRecheck.items.map((i) => i.workerName)).toEqual(['Kiran Recheck']);
  });

  it('12 & 13. Reset Filters restores complete eligible list and Refresh preserves active filter selection', async () => {
    const user = userEvent.setup();
    const dataset: VerificationDossier[] = [
      {
        id: 'w-1',
        workerId: 'w-1',
        workerName: 'Pending One',
        category: 'Cook',
        locality: 'Madhapur',
        phoneMasked: '+91 90000 *****',
        submissionTime: '2026-12-01T10:00:00Z',
        status: 'PENDING_REVIEW',
        preCheckOtpVerified: true,
        checks: {},
      },
      {
        id: 'w-2',
        workerId: 'w-2',
        workerName: 'Rejected Two',
        category: 'Driver',
        locality: 'Gachibowli',
        phoneMasked: '+91 90001 *****',
        submissionTime: '2026-12-02T10:00:00Z',
        status: 'REJECTED',
        preCheckOtpVerified: true,
        checks: {},
      },
    ];

    const queueSpy = vi.spyOn(verificationRepository, 'getVerificationQueue').mockImplementation(async (filter) => {
      const items =
        filter?.status && filter.status !== 'ALL'
          ? dataset.filter((d) => d.status === filter.status)
          : dataset;
      return {
        items,
        totalCount: items.length,
        page: 1,
        pageSize: 10,
        totalPages: 1,
      };
    });

    renderWithQuery(<VerificationQueuePage viewMode="all" />, '/verification', '/verification');

    expect(await screen.findByText('Pending One')).toBeInTheDocument();
    expect(screen.getByText('Rejected Two')).toBeInTheDocument();

    await user.selectOptions(screen.getByTestId('verification-status-filter'), 'REJECTED');
    await waitFor(() => {
      expect(screen.queryByText('Pending One')).not.toBeInTheDocument();
      expect(screen.getByText('Rejected Two')).toBeInTheDocument();
    });

    // Click Refresh while Rejected filter is active
    await user.click(screen.getByRole('button', { name: /^Refresh$/i }));
    await waitFor(() => {
      expect(queueSpy).toHaveBeenLastCalledWith(expect.objectContaining({ status: 'REJECTED' }));
    });
    expect(screen.getByText('Rejected Two')).toBeInTheDocument();

    // Click Reset Filters -> restores full list
    await user.click(await screen.findByTestId('verification-reset-filters'));
    await waitFor(() => {
      expect(screen.getByText('Pending One')).toBeInTheDocument();
      expect(screen.getByText('Rejected Two')).toBeInTheDocument();
    });
  });

  it('14. My Reviews sends assignedTo=me and excludes other reviewers or unassigned directory rejected entries', async () => {
    const repo = new RealVerificationRepository();

    vi.spyOn(httpClient, 'get').mockImplementation(async (url: string) => {
      if (url === '/admin/verification/queue') {
        return {
          data: {
            data: [
              {
                checkId: 'chk-mine',
                workerId: 'w-mine',
                workerName: 'My Assigned Worker',
                status: 'IN_REVIEW',
                reviewerUserId: 'exec-me-01',
              },
              {
                checkId: 'chk-other',
                workerId: 'w-other',
                workerName: 'Other Exec Worker',
                status: 'IN_REVIEW',
                reviewerUserId: 'exec-someone-else',
              },
            ],
            meta: { total: 2 },
          },
        } as never;
      }
      if (url === '/admin/workers') {
        return {
          data: {
            data: [
              {
                id: 'w-unassigned-rej',
                name: 'Unassigned Directory Rejected',
                onboardingStatus: 'SUBMITTED',
                applicationStatus: 'REJECTED',
                verificationLevel: 'REJECTED',
              },
            ],
            meta: { total: 1 },
          },
        } as never;
      }
      return { data: { data: [] } } as never;
    });

    const myRes = await repo.getVerificationQueue({ assignedTo: 'me', status: 'ALL' });
    expect(myRes.items.map((i) => i.workerName)).toEqual(['My Assigned Worker']);
  });

  it('15. Worker Management Rejected/Recheck filters classify workers by application lifecycle and support Reset Filters', async () => {
    const workerRepo = new RealWorkerRepository();

    vi.spyOn(httpClient, 'get').mockImplementation(async (url: string) => {
      if (url === '/admin/workers') {
        return {
          data: {
            data: [
              {
                id: 'w-new-submitted',
                name: 'Sandy Submitted',
                onboardingStatus: 'SUBMITTED',
                applicationStatus: 'UNDER_REVIEW',
                verificationLevel: 'IN_PROGRESS',
                isFullyVerified: false,
                signedOffAt: null,
                activatedAt: null,
                accountStatus: 'ACTIVE',
                categories: [{ id: 'cat-1', name: 'Cook' }],
              },
              {
                id: 'w-rej',
                name: 'Devi Rejected',
                onboardingStatus: 'SUBMITTED',
                applicationStatus: 'ACTION_REQUIRED',
                verificationLevel: 'IN_PROGRESS',
                isFullyVerified: false,
                signedOffAt: null,
                activatedAt: null,
                accountStatus: 'ACTIVE',
                categories: [{ id: 'cat-1', name: 'Cook' }],
              },
              {
                id: 'w-rec',
                name: 'John Recheck',
                onboardingStatus: 'SUBMITTED',
                applicationStatus: 'UNDER_REVIEW',
                verificationLevel: 'RECHECK_DUE',
                isFullyVerified: false,
                signedOffAt: null,
                activatedAt: null,
                accountStatus: 'ACTIVE',
                categories: [{ id: 'cat-1', name: 'Cook' }],
              },
              {
                id: 'w-active',
                name: 'Sarojini Active',
                onboardingStatus: 'SUBMITTED',
                applicationStatus: 'ACTIVE',
                verificationLevel: 'VERIFIED',
                isFullyVerified: true,
                signedOffAt: '2026-11-20T10:00:00Z',
                activatedAt: '2026-11-20T10:05:00Z',
                matchingEligible: true,
                accountStatus: 'ACTIVE',
                categories: [{ id: 'cat-1', name: 'Cook' }],
              },
            ],
            meta: { total: 4, page: 1, limit: 100 },
          },
        } as never;
      }
      if (url === '/admin/verification/queue') {
        return {
          data: {
            data: [
              { checkId: 'c-sandy-1', workerId: 'w-new-submitted', checkType: 'IDENTITY', status: 'SUBMITTED' },
              {
                checkId: 'c-devi-1',
                workerId: 'w-rej',
                checkType: 'IDENTITY',
                status: 'REJECTED',
                terminal: false,
                rejectionCode: 'BLURRY_IMAGE',
              },
              {
                checkId: 'c-john-1',
                workerId: 'w-rec',
                checkType: 'IDENTITY',
                status: 'IN_REVIEW',
                isRecheck: true,
              },
              { checkId: 'c-sarojini-1', workerId: 'w-active', checkType: 'IDENTITY', status: 'APPROVED' },
            ],
            meta: { total: 4 },
          },
        } as never;
      }
      return { data: { data: [] } } as never;
    });

    const pendingPage = await workerRepo.getWorkersPage({ verificationStatus: 'PENDING' }, 1, 10);
    expect(pendingPage.items.map((w) => w.name)).toEqual(['Sandy Submitted']);

    const rejectedPage = await workerRepo.getWorkersPage({ verificationStatus: 'REJECTED' }, 1, 10);
    expect(rejectedPage.items.map((w) => w.name)).toEqual(['Devi Rejected']);

    const recheckPage = await workerRepo.getWorkersPage({ verificationStatus: 'RECHECK_DUE' }, 1, 10);
    expect(recheckPage.items.map((w) => w.name)).toEqual(['John Recheck']);

    // UI Reset Filters test on WorkersListPage
    const user = userEvent.setup();
    vi.spyOn(workerRepository, 'getWorkersPage').mockImplementation(async (criteria) => {
      if (criteria?.verificationStatus === 'REJECTED') {
        return { items: rejectedPage.items, total: 1, page: 1, limit: 10, hasMore: false };
      }
      return {
        items: [...pendingPage.items, ...rejectedPage.items, ...recheckPage.items],
        total: 3,
        page: 1,
        limit: 10,
        hasMore: false,
      };
    });

    renderWithQuery(<WorkersListPage />, '/workers?verificationStatus=REJECTED', '/workers');
    expect(await screen.findByText('Devi Rejected')).toBeInTheDocument();
    expect(screen.queryByText('Sandy Submitted')).not.toBeInTheDocument();

    await user.click(await screen.findByTestId('workers-reset-filters'));
    await waitFor(() => {
      expect(screen.getByText('Sandy Submitted')).toBeInTheDocument();
      expect(screen.getByText('Devi Rejected')).toBeInTheDocument();
      expect(screen.getByText('John Recheck')).toBeInTheDocument();
    });
  });
});
