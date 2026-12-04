import { describe, it, expect, beforeEach, vi } from 'vitest';
import { render, screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { MemoryRouter, Routes, Route } from 'react-router-dom';
import { httpClient } from '../core/api/httpClient';
import { useAuthStore } from '../core/auth/authStore';
import { PERMISSIONS } from '../core/rbac/permissions';
import {
  RealVerificationRepository,
  clearWorkerEnrichmentCache,
  verificationRepository,
} from '../features/verification/data/verificationRepository';
import { clearVerificationQueueCache } from '../features/verification/data/verificationQueueClient';
import { deriveEffectiveKycLevel } from '../features/verification/domain/kycPolicy';
import { VerificationQueuePage } from '../features/verification/presentation/VerificationQueuePage';
import { WorkerVerificationReviewModal } from '../features/verification/presentation/WorkerVerificationReviewModal';
import type { VerificationCheck, VerificationDossier } from '../features/verification/domain/types';

function setVerifExecSession() {
  useAuthStore.setState({
    user: {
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
        PERMISSIONS.WORKER_REJECT,
      ],
    },
    accessToken: 'test-token',
    isAuthenticated: true,
  });
}

function buildDossier(overrides: Partial<VerificationDossier> = {}): VerificationDossier {
  return {
    id: 'w-shiv',
    workerId: 'w-shiv',
    applicationId: 'SEVA00000068',
    workerName: 'Shiv',
    category: 'DEMO',
    locality: 'HITEC City',
    experienceYears: 6,
    phoneMasked: '+91 97679 *****',
    submissionTime: '2026-12-02T05:07:39.735Z',
    status: 'IN_REVIEW',
    applicationStatus: 'UNDER_REVIEW',
    level: 'IN_PROGRESS',
    preCheckOtpVerified: true,
    requiredChecks: ['IDENTITY'],
    checks: {
      IDENTITY: {
        id: 'chk-id-shiv',
        checkId: 'chk-id-shiv',
        type: 'IDENTITY',
        title: 'Identity Proof',
        status: 'APPROVED',
        required: true,
        evaluationMethod: 'DOCUMENT_INSPECTION',
      },
      ADDRESS: {
        id: 'chk-addr-shiv',
        checkId: 'chk-addr-shiv',
        type: 'ADDRESS',
        title: 'Address Proof',
        status: 'APPROVED',
        required: true,
        evaluationMethod: 'DOCUMENT_INSPECTION',
      },
      EMERGENCY_CONTACT: {
        id: 'chk-ec-shiv',
        checkId: 'chk-ec-shiv',
        type: 'EMERGENCY_CONTACT',
        title: 'Emergency Contact',
        status: 'APPROVED',
        required: true,
        evaluationMethod: 'TELEPHONIC_VETTING',
      },
      REFERENCE: {
        id: 'chk-ref-shiv',
        checkId: 'chk-ref-shiv',
        type: 'REFERENCE',
        title: 'Employer Reference',
        status: 'APPROVED',
        required: true,
        evaluationMethod: 'TELEPHONIC_VETTING',
      },
      POLICE_CLEARANCE: {
        id: 'chk-pcc-shiv',
        checkId: 'chk-pcc-shiv',
        type: 'POLICE_CLEARANCE',
        title: 'Police Clearance',
        status: 'APPROVED',
        required: true,
        evaluationMethod: 'CERTIFICATE_TRACKING',
      },
    } as unknown as Record<string, VerificationCheck>,
    ...overrides,
  };
}

describe('Rejected Verification Queue & Step 5 Final Approval State', () => {
  beforeEach(() => {
    vi.restoreAllMocks();
    clearWorkerEnrichmentCache();
    clearVerificationQueueCache();
    setVerifExecSession();
  });

  describe('Issue 1: Rejected Applications in Verification Queue (/verification?status=REJECTED)', () => {
    it('enriches queue REJECTED rows missing terminal/rejectionCode and displays rejected workers with accurate count & pagination', async () => {
      const repo = new RealVerificationRepository();

      // 11 terminally rejected workers (12+ rejected checks total -> deduplicated to 11 unique dossiers)
      // + 1 non-terminal ACTION_REQUIRED worker (must stay excluded from REJECTED)
      // + 1 PENDING worker (SUBMITTED)
      const workers = [
        ...Array.from({ length: 11 }, (_, idx) => ({
          id: `w-rej-${idx + 1}`,
          fullName: `Rejected Worker ${String(idx + 1).padStart(2, '0')}`,
          applicationReference: `SEVA009${idx + 1}`,
          // Simulate backend still listing ACTION_REQUIRED on /admin/workers even when check is terminal
          applicationStatus: idx < 10 ? 'ACTION_REQUIRED' : 'REJECTED',
          verificationLevel: idx < 10 ? 'IN_PROGRESS' : 'REJECTED',
          submittedAt: `2026-11-${String(idx + 10).padStart(2, '0')}T10:00:00.000Z`,
          categories: [{ name: 'Cook' }],
        })),
        {
          id: 'w-corr-only',
          fullName: 'Corrections Only Worker',
          applicationReference: 'SEVA00801',
          applicationStatus: 'ACTION_REQUIRED',
          verificationLevel: 'IN_PROGRESS',
          submittedAt: '2026-11-25T10:00:00.000Z',
          categories: [{ name: 'House Maid' }],
        },
        {
          id: 'w-pend-01',
          fullName: 'Pending Worker',
          applicationReference: 'SEVA00802',
          applicationStatus: 'SUBMITTED',
          verificationLevel: 'NOT_STARTED',
          submittedAt: '2026-11-26T10:00:00.000Z',
          categories: [{ name: 'Driver' }],
        },
      ];

      // Queue rows intentionally omit rejectionCode & terminal (matching live backend /admin/verification/queue)
      const rejectedQueueRows = [
        ...Array.from({ length: 10 }, (_, idx) => ({
          checkId: `chk-term-${idx + 1}`,
          workerId: `w-rej-${idx + 1}`,
          workerName: `Rejected Worker ${String(idx + 1).padStart(2, '0')}`,
          checkType: 'POLICE_VERIFICATION',
          status: 'REJECTED',
          submittedAt: `2026-11-${String(idx + 10).padStart(2, '0')}T10:00:00.000Z`,
          applicationReference: `SEVA009${idx + 1}`,
        })),
        // Duplicate check for w-rej-1 to ensure check-level rows deduplicate to 1 dossier
        {
          checkId: 'chk-term-1b',
          workerId: 'w-rej-1',
          workerName: 'Rejected Worker 01',
          checkType: 'IDENTITY',
          status: 'REJECTED',
          submittedAt: '2026-11-10T10:00:00.000Z',
          applicationReference: 'SEVA0091',
        },
        // Non-terminal correction worker
        {
          checkId: 'chk-corr-1',
          workerId: 'w-corr-only',
          workerName: 'Corrections Only Worker',
          checkType: 'IDENTITY',
          status: 'REJECTED',
          submittedAt: '2026-11-25T10:00:00.000Z',
          applicationReference: 'SEVA00801',
        },
      ];

      vi.spyOn(httpClient, 'get').mockImplementation(async (url, config) => {
        const params = (config as { params?: Record<string, unknown> })?.params || {};
        if (url === '/admin/workers') {
          return { data: { data: workers, meta: { total: workers.length, page: 1, limit: 100 } } } as never;
        }
        if (url === '/admin/verification/queue') {
          const st = params.status as string | undefined;
          if (st === 'REJECTED') {
            return { data: { data: rejectedQueueRows, meta: { total: rejectedQueueRows.length, page: 1, limit: 100 } } } as never;
          }
          if (!st || st === 'SUBMITTED') {
            return {
              data: {
                data: [{ checkId: 'chk-pend', workerId: 'w-pend-01', workerName: 'Pending Worker', status: 'SUBMITTED' }],
                meta: { total: 1, page: 1, limit: 100 },
              },
            } as never;
          }
          return { data: { data: [], meta: { total: 0, page: 1, limit: 100 } } } as never;
        }
        // Individual verification record exposes authoritative terminal / rejectionCode
        const match = url.match(/\/admin\/workers\/([^/]+)\/verification$/);
        if (match) {
          const wId = match[1];
          if (wId.startsWith('w-rej-')) {
            return {
              data: {
                workerId: wId,
                applicationStatus: 'REJECTED',
                level: 'REJECTED',
                checks: [
                  {
                    checkId: `chk-${wId}`,
                    checkType: 'POLICE_VERIFICATION',
                    status: 'REJECTED',
                    terminal: true,
                    rejectionCode: 'CRIMINAL_RECORD_DISQUALIFIED',
                  },
                ],
              },
            } as never;
          }
          if (wId === 'w-corr-only') {
            return {
              data: {
                workerId: wId,
                applicationStatus: 'ACTION_REQUIRED',
                level: 'IN_PROGRESS',
                checks: [
                  {
                    checkId: 'chk-corr-1',
                    checkType: 'IDENTITY',
                    status: 'REJECTED',
                    terminal: false,
                    rejectionCode: 'BLURRY_IMAGE',
                  },
                ],
              },
            } as never;
          }
        }
        return { data: {} } as never;
      });

      const page1 = await repo.getVerificationQueue({ status: 'REJECTED', page: 1, pageSize: 10 });
      const page2 = await repo.getVerificationQueue({ status: 'REJECTED', page: 2, pageSize: 10 });
      const pending = await repo.getVerificationQueue({ status: 'PENDING_REVIEW', page: 1, pageSize: 10 });

      // Total count is 11 unique rejected workers (10 enriched terminal + 1 directory REJECTED with 0 check rows), excluding Corrections Only Worker
      expect(page1.totalCount).toBe(11);
      expect(page1.totalPages).toBe(2);
      expect(page1.items).toHaveLength(10);
      expect(page2.items).toHaveLength(1);

      const allIds = [...page1.items, ...page2.items].map((i) => i.workerId);
      expect(new Set(allIds).size).toBe(11);
      expect(allIds).toContain('w-rej-11'); // directory-level REJECTED included
      expect(allIds).not.toContain('w-corr-only');
      expect(allIds).not.toContain('w-pend-01');

      // Other filters retain normal behavior
      expect(pending.totalCount).toBe(1);
      expect(pending.items[0].workerId).toBe('w-pend-01');
    });

    it('renders rejected applications on /verification?status=REJECTED&page=1 and preserves list after Refresh', async () => {
      const user = userEvent.setup();
      const rejectedDossier = buildDossier({
        id: 'w-rej-ui-1',
        workerId: 'w-rej-ui-1',
        workerName: 'Terminally Rejected Candidate',
        status: 'REJECTED',
        applicationStatus: 'REJECTED',
        level: 'REJECTED',
      });

      const spy = vi.spyOn(verificationRepository, 'getVerificationQueue').mockResolvedValue({
        items: [rejectedDossier],
        totalCount: 1,
        page: 1,
        pageSize: 10,
        totalPages: 1,
      });

      const queryClient = new QueryClient({
        defaultOptions: { queries: { retry: false, gcTime: 0 } },
      });

      render(
        <QueryClientProvider client={queryClient}>
          <MemoryRouter initialEntries={['/verification?status=REJECTED&page=1']}>
            <Routes>
              <Route path="/verification" element={<VerificationQueuePage viewMode="all" />} />
            </Routes>
          </MemoryRouter>
        </QueryClientProvider>
      );

      expect(await screen.findByText('Worker Verification Queue (1)')).toBeInTheDocument();
      expect(screen.getByText('Terminally Rejected Candidate')).toBeInTheDocument();
      expect(screen.queryByText('No worker dossiers found')).not.toBeInTheDocument();

      await user.click(screen.getByRole('button', { name: /Refresh/i }));
      await waitFor(() => {
        expect(spy).toHaveBeenCalledTimes(2);
      });
      expect(screen.getByText('Terminally Rejected Candidate')).toBeInTheDocument();
    });
  });

  describe('Issue 2: Step 5 Final Approval UI & Persistence After Rejection', () => {
    it('deriveEffectiveKycLevel returns REJECTED when application is rejected and keeps IN_PROGRESS only for non-terminal corrections', () => {
      expect(
        deriveEffectiveKycLevel({
          backendLevel: 'IN_PROGRESS',
          allMandatoryPassed: false,
          hasRejectedCheck: true,
          isApplicationRejected: true,
          approvedChecksCount: 0,
          hasInReviewOrSubmitted: false,
        })
      ).toBe('REJECTED');

      expect(
        deriveEffectiveKycLevel({
          backendLevel: 'IN_PROGRESS',
          allMandatoryPassed: false,
          hasRejectedCheck: true,
          isApplicationRejected: false,
          approvedChecksCount: 2,
          hasInReviewOrSubmitted: false,
        })
      ).toBe('IN_PROGRESS');
    });

    it('throws NO_ACTIONABLE_CHECKS in RealVerificationRepository.rejectWorker when backend 404s and checks are already non-terminal REJECTED (Shiv scenario)', async () => {
      const repo = new RealVerificationRepository();

      vi.spyOn(httpClient, 'post').mockImplementation(async (url: string) => {
        if (url.includes('/admin/workers/w-shiv/reject')) {
          const err = new Error('Not found') as Error & { response?: { status: number } };
          err.response = { status: 404 };
          throw err;
        }
        return { data: {} } as never;
      });

      vi.spyOn(httpClient, 'get').mockResolvedValue({
        data: {
          workerId: 'w-shiv',
          applicationStatus: 'ACTION_REQUIRED',
          level: 'IN_PROGRESS',
          checks: [
            { checkId: 'chk-1', checkType: 'IDENTITY', status: 'REJECTED', terminal: false, rejectionCode: 'BLURRY_IMAGE' },
            { checkId: '', checkType: 'POLICE_VERIFICATION', status: 'NOT_SUBMITTED' },
          ],
        },
      } as never);

      await expect(
        repo.rejectWorker('w-shiv', 'OTHER', 'All checks are unreadable')
      ).rejects.toThrow(/No verification record or actionable checks exist/i);
    });

    it('updates Step 5 UI, App Status badge, KYC Level badge to Rejected and removes Reject Application action after confirmed rejection, persisting on reopen', async () => {
      const user = userEvent.setup();
      let isRejectedOnBackend = false;

      const initial = buildDossier();
      vi.spyOn(verificationRepository, 'getDossierById').mockImplementation(async () => {
        if (!isRejectedOnBackend) {
          return JSON.parse(JSON.stringify(initial));
        }
        return JSON.parse(
          JSON.stringify({
            ...initial,
            status: 'REJECTED',
            applicationStatus: 'REJECTED',
            level: 'REJECTED',
            checks: {
              ...initial.checks,
              POLICE_CLEARANCE: {
                ...initial.checks.POLICE_CLEARANCE,
                status: 'REJECTED',
                terminal: true,
                rejectionCode: 'CRIMINAL_RECORD_DISQUALIFIED',
              },
            },
          })
        );
      });

      vi.spyOn(verificationRepository, 'rejectWorker').mockImplementation(async () => {
        isRejectedOnBackend = true;
        return {
          workerId: 'w-shiv',
          status: 'REJECTED',
          applicationStatus: 'REJECTED',
          level: 'REJECTED',
          requiredChecks: ['IDENTITY'],
          checks: [
            {
              checkId: 'chk-pcc-shiv',
              checkType: 'POLICE_VERIFICATION',
              status: 'REJECTED',
              required: true,
              rejectionCode: 'CRIMINAL_RECORD_DISQUALIFIED',
            },
          ],
        };
      });

      const queryClient = new QueryClient({
        defaultOptions: { queries: { retry: false, gcTime: 0 }, mutations: { retry: false } },
      });

      const { unmount } = render(
        <QueryClientProvider client={queryClient}>
          <WorkerVerificationReviewModal dossierId="w-shiv" initialDossier={initial} onClose={vi.fn()} />
        </QueryClientProvider>
      );

      const dialog = await screen.findByRole('dialog');
      await user.click(within(dialog).getByTestId('step-bubble-4'));
      expect(await screen.findByText(/Step 4 — Final Review & Approval/i)).toBeInTheDocument();

      const rejectBtn = screen.getByTestId('reject-application-btn');
      expect(rejectBtn).toBeEnabled();
      await user.click(rejectBtn);

      await user.selectOptions(
        screen.getByTestId('reject-app-reason-category-select'),
        'SUSPECTED_TAMPERING'
      );
      await user.type(
        screen.getByPlaceholderText(/Enter mandatory rejection remarks \/ rationale/i),
        'Terminal compliance failure confirmed on verification check.'
      );
      await user.click(screen.getByRole('checkbox'));
      await user.click(screen.getByRole('button', { name: /Confirm Reject Application/i }));

      // Remains on Step 4 and reflects rejected terminal state immediately
      await waitFor(() => {
        expect(screen.getByTestId('application-rejected-notice')).toBeInTheDocument();
      });
      expect(screen.queryByTestId('reject-application-btn')).not.toBeInTheDocument();
      expect(screen.getByTestId('application-rejected-header-banner')).toBeInTheDocument();
      expect(screen.getByText(/App Status:/i).parentElement).toHaveTextContent('Rejected');
      expect(screen.getByText(/KYC Level:/i).parentElement).toHaveTextContent('Rejected');
      expect(screen.getByText(/KYC Level:/i).parentElement).not.toHaveTextContent('In progress');

      // Reopen dossier fresh and verify persisted rejected state
      unmount();
      const freshClient = new QueryClient({
        defaultOptions: { queries: { retry: false, gcTime: 0 } },
      });
      render(
        <QueryClientProvider client={freshClient}>
          <WorkerVerificationReviewModal dossierId="w-shiv" onClose={vi.fn()} />
        </QueryClientProvider>
      );

      vi.spyOn(httpClient, 'get').mockResolvedValue({ data: { data: [] } } as never);
      const reopenedDialog = await screen.findByRole('dialog');
      expect((await within(reopenedDialog).findByText(/KYC Level:/i)).parentElement).toHaveTextContent('Rejected');
      expect(within(reopenedDialog).getByText(/App Status:/i).parentElement).toHaveTextContent('Rejected');
      await user.click(within(reopenedDialog).getByTestId('step-bubble-4'));
      expect(await screen.findByTestId('application-rejected-notice')).toBeInTheDocument();
      expect(screen.queryByTestId('reject-application-btn')).not.toBeInTheDocument();
    });

    it('RealVerificationRepository.getDossierById derives REJECTED applicationStatus and level from terminal check rejection', async () => {
      const repo = new RealVerificationRepository();

      vi.spyOn(httpClient, 'get').mockImplementation(async (url: string) => {
        if (url.endsWith('/verification')) {
          return {
            data: {
              workerId: 'w-term-open',
              applicationStatus: 'ACTION_REQUIRED', // Backend omitted setting REJECTED at app level
              level: 'IN_PROGRESS',
              requiredChecks: ['IDENTITY'],
              checks: [
                {
                  checkId: 'chk-pcc-term',
                  checkType: 'POLICE_VERIFICATION',
                  status: 'REJECTED',
                  terminal: true,
                  rejectionCode: 'CRIMINAL_RECORD_DISQUALIFIED',
                  remarks: 'Disqualified',
                },
              ],
            },
          } as never;
        }
        return { data: { id: 'w-term-open', name: 'Terminal Applicant' } } as never;
      });

      const dossier = await repo.getDossierById('w-term-open');
      expect(dossier?.status).toBe('REJECTED');
      expect(dossier?.applicationStatus).toBe('REJECTED');
      expect(dossier?.level).toBe('REJECTED');
    });
  });
});
