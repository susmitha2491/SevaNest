import { describe, it, expect, vi, beforeEach } from 'vitest';
import { render, screen, waitFor } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import axios from 'axios';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { MemoryRouter } from 'react-router-dom';
import { httpClient } from '../core/api/httpClient';
import { useAuthStore } from '../core/auth/authStore';
import { PERMISSIONS } from '../core/rbac/permissions';
import { RealVerificationRepository, verificationRepository } from '../features/verification/data/verificationRepository';
import { deriveEffectiveKycLevel } from '../features/verification/domain/kycPolicy';
import {
  getNextActionDescription,
  getVerificationProgressStage,
} from '../features/verification/domain/verificationWorkflow';
import { WorkerVerificationReviewModal } from '../features/verification/presentation/WorkerVerificationReviewModal';
import { VerificationInsightsPage } from '../features/verification/presentation/VerificationInsightsPage';
import { WorkerDirectoryModal } from '../features/workers/presentation/WorkerDirectoryModal';
import { workerRepository } from '../features/workers/data/workerRepository';
import { MockConfigurationRepository } from '../features/configuration/data/configurationRepository';
import { getDefaultPermissionsForRole } from '../features/auth/data/authRepository';

function renderReviewModal(dossierId: string) {
  const queryClient = new QueryClient({
    defaultOptions: {
      queries: { retry: false, gcTime: 0 },
      mutations: { retry: false },
    },
  });
  return render(
    <QueryClientProvider client={queryClient}>
      <MemoryRouter>
        <WorkerVerificationReviewModal dossierId={dossierId} onClose={vi.fn()} />
      </MemoryRouter>
    </QueryClientProvider>
  );
}

describe('SevaNest Verification Lifecycle Audit Corrections', () => {
  beforeEach(() => {
    vi.restoreAllMocks();
    useAuthStore.getState().clearSession(false);
    useAuthStore.getState().setSession(
      {
        id: 'verif-exec-1',
        name: 'Verification Executive',
        email: 'verification.executive@sevanest.example.com',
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
      'jwt-verif-token'
    );
  });

  describe('Correction 1: Preserve ACTION_REQUIRED when all submitted checks have non-terminal rejections', () => {
    it('deriveEffectiveKycLevel keeps IN_PROGRESS even when allSubmittedChecksRejected is true for non-rejected application', () => {
      expect(
        deriveEffectiveKycLevel({
          backendLevel: 'IN_PROGRESS',
          allMandatoryPassed: false,
          hasRejectedCheck: true,
          isApplicationRejected: false,
          allSubmittedChecksRejected: true,
          approvedChecksCount: 0,
          hasInReviewOrSubmitted: false,
        })
      ).toBe('IN_PROGRESS');

      expect(
        deriveEffectiveKycLevel({
          backendLevel: 'IN_PROGRESS',
          allMandatoryPassed: false,
          hasRejectedCheck: true,
          isApplicationRejected: true,
          allSubmittedChecksRejected: true,
          approvedChecksCount: 0,
          hasInReviewOrSubmitted: false,
        })
      ).toBe('REJECTED');
    });

    it('keeps Arjun-like ACTION_REQUIRED dossier open for corrections without rendering application-rejected banner', async () => {
      const arjunId = '01a21c69-f19e-7044-b637-58b87213e055';
      const arjunBackendResponse = {
        workerId: arjunId,
        applicationReference: 'SEVA00000059',
        applicationStatus: 'ACTION_REQUIRED',
        level: 'IN_PROGRESS',
        signedOffAt: null,
        activatedAt: null,
        applicationRejection: null,
        requiredChecks: ['IDENTITY'],
        checks: [
          {
            checkType: 'IDENTITY',
            checkId: 'chk-id-arjun',
            status: 'REJECTED',
            required: true,
            terminal: false,
            rejectionCode: 'BLURRY_IMAGE',
            remarks: 'blur',
            documents: [
              {
                id: 'doc-arjun-1',
                documentId: 'doc-arjun-1',
                documentType: 'IDENTITY',
                status: 'UPLOADED',
                availability: 'AVAILABLE',
                available: true,
                reviewable: true,
              },
            ],
          },
          {
            checkType: 'ADDRESS',
            checkId: 'chk-addr-arjun',
            status: 'REJECTED',
            required: false,
            terminal: false,
            rejectionCode: 'DOCUMENT_EXPIRED',
            remarks: 'expired',
            documents: [],
          },
          {
            checkType: 'PREVIOUS_EMPLOYMENT',
            checkId: '',
            status: 'NOT_SUBMITTED',
            required: false,
            terminal: false,
            documents: [],
          },
        ],
      };

      vi.spyOn(httpClient, 'get').mockImplementation(async (url: string) => {
        if (url === `/admin/workers/${encodeURIComponent(arjunId)}/verification`) {
          return { data: arjunBackendResponse };
        }
        if (url === `/admin/workers/${encodeURIComponent(arjunId)}`) {
          return { data: { id: arjunId, name: 'Arjun', onboardingStatus: 'SUBMITTED' } };
        }
        if (url === `/admin/workers/${encodeURIComponent(arjunId)}/availability`) {
          return { data: {} };
        }
        throw new axios.AxiosError('Unexpected GET', 'ERR_BAD_REQUEST');
      });

      const realRepo = new RealVerificationRepository();
      const dossier = await realRepo.getDossierById(arjunId);
      expect(dossier).not.toBeNull();
      expect(dossier?.status).toBe('ACTION_REQUIRED');
      expect(dossier?.applicationStatus).toBe('ACTION_REQUIRED');
      expect(dossier?.level).toBe('IN_PROGRESS');

      vi.spyOn(verificationRepository, 'getDossierById').mockResolvedValue(dossier);

      renderReviewModal(arjunId);

      const actionRequiredBanner = await screen.findByTestId('application-action-required-header-banner');
      expect(actionRequiredBanner).toHaveTextContent(/Authoritative Application Status:\s*ACTION_REQUIRED/i);
      expect(screen.queryByTestId('application-rejected-header-banner')).not.toBeInTheDocument();
      expect(screen.getAllByText(/ACTION_REQUIRED|Action required/i).length).toBeGreaterThan(0);
      expect(screen.getAllByText(/IN_PROGRESS|In progress/i).length).toBeGreaterThan(0);
      expect(screen.queryByText(/Worker Application Rejected — Close Dossier/i)).not.toBeInTheDocument();
    });
  });

  describe('Correction 2: Separate final Reject Application from document/check rejection', () => {
    function buildActionRequiredArjunDossier(overrides: Partial<Record<string, unknown>> = {}) {
      return {
        workerId: 'w-arjun-c2',
        applicationReference: 'SEVA00000059',
        applicationStatus: 'ACTION_REQUIRED',
        level: 'IN_PROGRESS',
        signedOffAt: null,
        activatedAt: null,
        applicationRejection: null,
        requiredChecks: ['IDENTITY'],
        checks: [
          {
            checkType: 'IDENTITY',
            checkId: 'chk-id-c2',
            status: 'REJECTED',
            required: true,
            terminal: false,
            rejectionCode: 'BLURRY_IMAGE',
            remarks: 'blurry image',
            documents: [
              {
                id: 'doc-id-c2',
                documentId: 'doc-id-c2',
                documentType: 'IDENTITY',
                status: 'UPLOADED',
                availability: 'AVAILABLE',
                available: true,
                reviewable: true,
              },
            ],
          },
          {
            checkType: 'ADDRESS',
            checkId: 'chk-addr-c2',
            status: 'NOT_SUBMITTED',
            required: false,
            terminal: false,
            documents: [],
          },
        ],
        ...overrides,
      };
    }

    it('allows authorized reviewer to submit final Reject Application on ACTION_REQUIRED dossier via worker-level endpoint only', async () => {
      const user = userEvent.setup();
      const workerId = 'w-arjun-c2';
      let backendRejected = false;

      vi.spyOn(httpClient, 'get').mockImplementation(async (url: string) => {
        if (url === `/admin/workers/${workerId}/verification`) {
          return {
            data: buildActionRequiredArjunDossier(
              backendRejected
                ? {
                    applicationStatus: 'REJECTED',
                    level: 'REJECTED',
                    applicationRejection: {
                      reasonCode: 'OTHER',
                      reason: 'Applicant repeatedly failed verification checks.',
                      rejectedAt: '2026-12-08T10:00:00Z',
                    },
                  }
                : {}
            ),
          };
        }
        if (url === `/admin/workers/${workerId}`) {
          return { data: { id: workerId, name: 'Arjun', onboardingStatus: backendRejected ? 'REJECTED' : 'SUBMITTED' } };
        }
        if (url === `/admin/workers/${workerId}/availability`) {
          return { data: {} };
        }
        return { data: {} };
      });

      const realRepo = new RealVerificationRepository();
      vi.spyOn(verificationRepository, 'getDossierById').mockImplementation((id) => realRepo.getDossierById(id));
      vi.spyOn(verificationRepository, 'rejectWorker').mockImplementation((id, cat, rem) =>
        realRepo.rejectWorker(id, cat, rem)
      );
      const rejectCheckSpy = vi.spyOn(verificationRepository, 'rejectCheck');

      const postSpy = vi.spyOn(httpClient, 'post').mockImplementation(async (url: string) => {
        if (url === `/admin/workers/${workerId}/reject`) {
          backendRejected = true;
          return {
            data: {
              workerId,
              status: 'REJECTED',
              applicationStatus: 'REJECTED',
              level: 'REJECTED',
              checks: [],
            },
          } as never;
        }
        throw new Error(`Unexpected POST ${url}`);
      });

      renderReviewModal(workerId);

      await user.click(await screen.findByTestId('step-bubble-2'));
      const footerRejectBtn = await screen.findByTestId('footer-reject-application-btn');
      await user.click(footerRejectBtn);

      await user.selectOptions(await screen.findByTestId('reject-app-reason-category-select'), 'OTHER');
      await user.type(
        screen.getByPlaceholderText(/Enter mandatory rejection remarks \/ rationale/i),
        'Applicant repeatedly failed verification checks.'
      );
      await user.click(screen.getByRole('checkbox'));
      await user.click(screen.getByRole('button', { name: /Confirm Reject Application/i }));

      await waitFor(() => {
        expect(postSpy).toHaveBeenCalledWith(
          `/admin/workers/${workerId}/reject`,
          expect.objectContaining({
            category: 'OTHER',
            reasonCode: 'OTHER',
            remarks: 'Applicant repeatedly failed verification checks.',
          })
        );
      });
      expect(rejectCheckSpy).not.toHaveBeenCalled();
      expect(await screen.findByTestId('application-rejected-header-banner')).toBeInTheDocument();
      expect(screen.queryByTestId('footer-reject-application-btn')).not.toBeInTheDocument();
      expect(screen.queryByTestId('reject-application-btn')).not.toBeInTheDocument();
    });

    it('hides Reject Application for users without worker.reject and for already REJECTED dossiers', async () => {
      const workerId = 'w-unauth-c2';
      vi.spyOn(httpClient, 'get').mockImplementation(async (url: string) => {
        if (url === `/admin/workers/${workerId}/verification`) {
          return { data: buildActionRequiredArjunDossier({ workerId }) };
        }
        if (url === `/admin/workers/${workerId}`) {
          return { data: { id: workerId, name: 'Arjun', onboardingStatus: 'SUBMITTED' } };
        }
        return { data: {} };
      });
      const realRepo = new RealVerificationRepository();
      vi.spyOn(verificationRepository, 'getDossierById').mockImplementation((id) => realRepo.getDossierById(id));

      useAuthStore.getState().setSession(
        {
          id: 'ops-1',
          name: 'Ops Admin',
          email: 'ops@sevanest.example.com',
          role: 'OPERATIONS_ADMIN',
          permissions: [PERMISSIONS.WORKER_VIEW, PERMISSIONS.VERIFICATION_REVIEW],
        },
        'jwt-ops-token'
      );

      renderReviewModal(workerId);
      await screen.findByTestId('application-action-required-header-banner');
      expect(screen.queryByTestId('footer-reject-application-btn')).not.toBeInTheDocument();
      expect(screen.queryByTestId('reject-application-btn')).not.toBeInTheDocument();
    });

    it('keeps individual check rejection separate from worker-level rejection', async () => {
      const realRepo = new RealVerificationRepository();
      const postSpy = vi.spyOn(httpClient, 'post').mockResolvedValueOnce({
        data: {
          workerId: 'w-chk-only',
          applicationStatus: 'ACTION_REQUIRED',
          level: 'IN_PROGRESS',
          checks: [{ checkId: 'chk-id-c2', checkType: 'IDENTITY', status: 'REJECTED', terminal: false }],
        },
      } as never);

      await realRepo.rejectCheck('chk-id-c2', 'IDENTITY', 'BLURRY_IMAGE', 'Image is blurry');
      expect(postSpy).toHaveBeenCalledTimes(1);
      expect(postSpy).toHaveBeenCalledWith(
        '/admin/verification/checks/chk-id-c2/reject',
        expect.objectContaining({ reasonCode: 'BLURRY_IMAGE', remarks: 'Image is blurry' })
      );
    });
  });

  describe('Correction 3: Distinct REJECTED vs ACTION_REQUIRED workflow presentation', () => {
    it('returns distinct Rejected stage/label/nextAction for finally REJECTED dossiers while preserving Corrections Required for ACTION_REQUIRED', () => {
      const rejectedDossier = {
        id: 'w-rej-c3',
        workerId: 'w-rej-c3',
        workerName: 'Bhanusree',
        category: 'House Maid',
        status: 'REJECTED' as const,
        applicationStatus: 'REJECTED',
        level: 'REJECTED' as const,
        checks: {
          IDENTITY: { id: 'c1', type: 'IDENTITY' as const, title: 'Identity', status: 'APPROVED' as const, evaluationMethod: 'DOCUMENT_INSPECTION' as const },
        },
        submittedAt: '2026-12-08T00:00:00Z',
        updatedAt: '2026-12-08T00:00:00Z',
      };

      const actionRequiredDossier = {
        ...rejectedDossier,
        id: 'w-ar-c3',
        workerId: 'w-ar-c3',
        workerName: 'Arjun',
        status: 'ACTION_REQUIRED' as const,
        applicationStatus: 'ACTION_REQUIRED',
        level: 'IN_PROGRESS' as const,
      };

      const rejectedStage = getVerificationProgressStage(rejectedDossier);
      expect(rejectedStage.stage).toBe('Rejected');
      expect(rejectedStage.label).toBe('Application Rejected');
      expect(getNextActionDescription(rejectedDossier)).toBe('Application Rejected');

      const correctionsStage = getVerificationProgressStage(actionRequiredDossier);
      expect(correctionsStage.stage).toBe('Corrections Required');
      expect(correctionsStage.label).toBe('Corrections Needed');
      expect(getNextActionDescription(actionRequiredDossier)).toBe('Review Corrections');
    });
  });

  describe('Correction 4: Separate Corrections Required vs Rejected metrics in VerificationInsightsPage', () => {
    it('queries CORRECTIONS and REJECTED separately without sending ACTION_REQUIRED and computes separate counts, approval rate, and rejection reasons', async () => {
      const requestedStatuses: string[] = [];
      vi.spyOn(verificationRepository, 'getVerificationQueue').mockImplementation(async (filters) => {
        const st = String(filters?.status || '');
        requestedStatuses.push(st);
        if (st === 'CORRECTIONS') {
          return {
            items: [
              {
                id: 'w-corr-1',
                workerId: 'w-corr-1',
                workerName: 'Arjun',
                category: 'Cleaning',
                locality: 'Hyderabad',
                phoneMasked: '+91 98*** *****',
                submissionTime: '2026-12-08T00:00:00Z',
                preCheckOtpVerified: true,
                status: 'ACTION_REQUIRED',
                applicationStatus: 'ACTION_REQUIRED',
                level: 'IN_PROGRESS',
                checks: {
                  IDENTITY: {
                    id: 'chk-c1',
                    type: 'IDENTITY',
                    title: 'Identity',
                    status: 'REJECTED',
                    evaluationMethod: 'DOCUMENT_INSPECTION',
                    rejectionCategory: 'BLURRY_IMAGE',
                  },
                },
                submittedAt: '2026-12-08T00:00:00Z',
                updatedAt: '2026-12-08T00:00:00Z',
              },
            ],
            totalCount: 5,
            page: 1,
            pageSize: 50,
            totalPages: 1,
          };
        }
        if (st === 'REJECTED') {
          return {
            items: [
              {
                id: 'w-rej-1',
                workerId: 'w-rej-1',
                workerName: 'Bhanusree',
                category: 'House Maid',
                locality: 'Hyderabad',
                phoneMasked: '+91 98*** *****',
                submissionTime: '2026-12-08T00:00:00Z',
                preCheckOtpVerified: true,
                status: 'REJECTED',
                applicationStatus: 'REJECTED',
                level: 'REJECTED',
                applicationRejection: { reasonCode: 'SUSPECTED_TAMPERING' },
                checks: {},
                submittedAt: '2026-12-08T00:00:00Z',
                updatedAt: '2026-12-08T00:00:00Z',
              },
            ],
            totalCount: 1,
            page: 1,
            pageSize: 50,
            totalPages: 1,
          };
        }
        if (st === 'APPROVED') {
          return {
            items: [
              {
                id: 'w-app-1',
                workerId: 'w-app-1',
                workerName: 'Shruti',
                category: 'Cook',
                locality: 'Hyderabad',
                phoneMasked: '+91 98*** *****',
                submissionTime: '2026-12-08T00:00:00Z',
                preCheckOtpVerified: true,
                status: 'APPROVED',
                applicationStatus: 'ACTIVE',
                level: 'VERIFIED',
                checks: {},
                submittedAt: '2026-12-08T00:00:00Z',
                updatedAt: '2026-12-08T00:00:00Z',
              },
            ],
            totalCount: 3,
            page: 1,
            pageSize: 50,
            totalPages: 1,
          };
        }
        return { items: [], totalCount: 0, page: 1, pageSize: 50, totalPages: 1 };
      });

      const queryClient = new QueryClient({ defaultOptions: { queries: { retry: false, gcTime: 0 } } });
      render(
        <QueryClientProvider client={queryClient}>
          <MemoryRouter>
            <VerificationInsightsPage />
          </MemoryRouter>
        </QueryClientProvider>
      );

      expect(await screen.findByText('Corrections Workload')).toBeInTheDocument();
      expect(requestedStatuses).toContain('CORRECTIONS');
      expect(requestedStatuses).toContain('REJECTED');
      expect(requestedStatuses).not.toContain('ACTION_REQUIRED');

      // Approval rate = 3 / (3 + 1) = 75% (not 3 / (3 + 5) = 38%)
      expect(screen.getByText('75%')).toBeInTheDocument();
      expect(screen.getByText(/Based on 4 decided applications/i)).toBeInTheDocument();
      expect(screen.getByText('Corrections Required')).toBeInTheDocument();
      expect(screen.getByText(/^5 \(56%\)$/)).toBeInTheDocument();
      expect(screen.getByText(/^Rejected$/)).toBeInTheDocument();
      expect(screen.getByText(/^1 \(11%\)$/)).toBeInTheDocument();

      // Rejection reasons come from REJECTED items only, never CORRECTIONS check defects
      expect(screen.getByText('SUSPECTED TAMPERING')).toBeInTheDocument();
      expect(screen.queryByText('BLURRY IMAGE')).not.toBeInTheDocument();
    });
  });

  describe('Correction 5: RBAC guards before WorkerDirectoryModal dossier and signed document requests', () => {
    const testWorkerId = 'w-dir-rbac-1';

    function setupWorkerDetailMock() {
      vi.spyOn(workerRepository, 'getWorkerById').mockResolvedValue({
        id: testWorkerId,
        name: 'Kiran',
        phone: '+919999999999',
        phoneMasked: '+91 99999 *****',
        category: 'House Maid',
        categories: ['House Maid'],
        experienceYears: 3,
        ratingAverage: 4.5,
        totalReviews: 10,
        locality: 'Jubilee Hills',
        status: 'ACTIVE',
        isFullyVerified: true,
        verificationLevel: 'VERIFIED',
        verificationStatus: 'VERIFIED',
        documents: [
          {
            id: 'doc-kiran-1',
            documentId: 'doc-kiran-1',
            checkId: 'chk-kiran-1',
            checkType: 'IDENTITY',
            documentType: 'IDENTITY',
            documentTypeName: 'Aadhaar Card',
            docNumberMasked: 'XXXX-XXXX-1234',
            status: 'VERIFIED',
          },
        ],
      } as never);
    }

    it('skips getDossierById and getSignedDocumentUrl for Operations Admin and Support Executive without verification permissions', async () => {
      const user = userEvent.setup();
      setupWorkerDetailMock();
      const dossierSpy = vi.spyOn(verificationRepository, 'getDossierById').mockResolvedValue(null);
      const signedUrlSpy = vi.spyOn(verificationRepository, 'getSignedDocumentUrl').mockResolvedValue({
        signedUrl: 'https://example.com/signed.jpg',
        mimeType: 'image/jpeg',
        expiresAt: '2026-12-31T00:00:00Z',
      });

      for (const roleCase of [
        { role: 'OPERATIONS_ADMIN' as const, permissions: [PERMISSIONS.WORKER_VIEW, PERMISSIONS.WORKER_MANAGE] },
        { role: 'SUPPORT_EXECUTIVE' as const, permissions: [PERMISSIONS.WORKER_VIEW, PERMISSIONS.SUPPORT_VIEW] },
      ]) {
        dossierSpy.mockClear();
        signedUrlSpy.mockClear();
        useAuthStore.getState().setSession(
          {
            id: `u-${roleCase.role}`,
            name: roleCase.role,
            email: `${roleCase.role.toLowerCase()}@sevanest.example.com`,
            role: roleCase.role,
            permissions: roleCase.permissions,
          },
          'jwt-token'
        );

        const queryClient = new QueryClient({ defaultOptions: { queries: { retry: false, gcTime: 0 } } });
        const { unmount } = render(
          <QueryClientProvider client={queryClient}>
            <MemoryRouter>
              <WorkerDirectoryModal workerId={testWorkerId} onClose={vi.fn()} />
            </MemoryRouter>
          </QueryClientProvider>
        );

        expect(await screen.findByRole('heading', { name: 'Kiran' })).toBeInTheDocument();
        expect(dossierSpy).not.toHaveBeenCalled();

        await user.click(screen.getByRole('tab', { name: /Verified Documents/i }));
        await user.click(screen.getByRole('button', { name: /View Document/i }));

        expect(
          await screen.findByText(/Document preview is restricted: Verification Document View permission is required/i)
        ).toBeInTheDocument();
        expect(signedUrlSpy).not.toHaveBeenCalled();
        unmount();
      }
    });

    it('fetches dossier and signed document link for Super Admin and Verification Executive with permissions', async () => {
      const user = userEvent.setup();
      setupWorkerDetailMock();
      const dossierSpy = vi.spyOn(verificationRepository, 'getDossierById').mockResolvedValue(null);
      const signedUrlSpy = vi.spyOn(verificationRepository, 'getSignedDocumentUrl').mockResolvedValue({
        signedUrl: 'https://example.com/signed.jpg',
        mimeType: 'image/jpeg',
        expiresAt: '2026-12-31T00:00:00Z',
      });

      for (const roleCase of [
        {
          role: 'SUPER_ADMIN' as const,
          permissions: [PERMISSIONS.WORKER_VIEW, PERMISSIONS.VERIFICATION_REVIEW, PERMISSIONS.VERIFICATION_DOCUMENT_VIEW],
        },
        {
          role: 'VERIFICATION_EXECUTIVE' as const,
          permissions: [PERMISSIONS.WORKER_VIEW, PERMISSIONS.VERIFICATION_REVIEW, PERMISSIONS.VERIFICATION_DOCUMENT_VIEW],
        },
      ]) {
        dossierSpy.mockClear();
        signedUrlSpy.mockClear();
        useAuthStore.getState().setSession(
          {
            id: `u-${roleCase.role}`,
            name: roleCase.role,
            email: `${roleCase.role.toLowerCase()}@sevanest.example.com`,
            role: roleCase.role,
            permissions: roleCase.permissions,
          },
          'jwt-token'
        );

        const queryClient = new QueryClient({ defaultOptions: { queries: { retry: false, gcTime: 0 } } });
        const { unmount } = render(
          <QueryClientProvider client={queryClient}>
            <MemoryRouter>
              <WorkerDirectoryModal workerId={testWorkerId} onClose={vi.fn()} />
            </MemoryRouter>
          </QueryClientProvider>
        );

        expect(await screen.findByRole('heading', { name: 'Kiran' })).toBeInTheDocument();
        await waitFor(() => expect(dossierSpy).toHaveBeenCalledWith(testWorkerId));

        await user.click(screen.getByRole('tab', { name: /Verified Documents/i }));
        await user.click(screen.getByRole('button', { name: /View Document/i }));

        await waitFor(() =>
          expect(signedUrlSpy).toHaveBeenCalledWith(testWorkerId, 'IDENTITY', 'doc-kiran-1')
        );
        unmount();
      }
    });
  });

  describe('Correction 6: Align mock OPERATIONS_ADMIN role permissions without verification.signoff', () => {
    it('excludes verification.signoff, verification.review, and verification.document.view from mock OPERATIONS_ADMIN definitions', async () => {
      const roles = await new MockConfigurationRepository().getRolePermissions();
      const opsRole = roles.find((r) => r.role === 'OPERATIONS_ADMIN');
      expect(opsRole).toBeDefined();
      expect(opsRole?.permissions).not.toContain('verification.signoff');
      expect(opsRole?.permissions).not.toContain('verification.review');
      expect(opsRole?.permissions).not.toContain('verification.document.view');

      const defaultOpsPerms = getDefaultPermissionsForRole('OPERATIONS_ADMIN');
      expect(defaultOpsPerms).not.toContain(PERMISSIONS.VERIFICATION_SIGNOFF);
      expect(defaultOpsPerms).not.toContain(PERMISSIONS.VERIFICATION_REVIEW);
      expect(defaultOpsPerms).not.toContain(PERMISSIONS.VERIFICATION_DOCUMENT_VIEW);
    });
  });
});
