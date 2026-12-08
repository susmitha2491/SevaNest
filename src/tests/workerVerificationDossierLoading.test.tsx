import { describe, it, expect, vi, beforeEach } from 'vitest';
import { render, screen, waitFor } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import axios from 'axios';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { MemoryRouter } from 'react-router-dom';
import { httpClient } from '../core/api/httpClient';
import { useAuthStore } from '../core/auth/authStore';
import { PERMISSIONS } from '../core/rbac/permissions';
import { ForbiddenError, ServerFailureError } from '../core/errors/DomainError';
import {
  RealVerificationRepository,
  verificationRepository,
} from '../features/verification/data/verificationRepository';
import { workerRepository } from '../features/workers/data/workerRepository';
import { WorkerDetailModal } from '../features/workers/presentation/WorkerDetailModal';

const SHRUTI_WORKER_ID = '01a22bae-41f2-7381-a1c6-f719cfac2e96';

const BACKEND_OPS_ADMIN_PERMISSIONS = [
  'alert.manage',
  'alert.view',
  'area.manage',
  'attendance.manage',
  'attendance.view',
  'booking.manage',
  'booking.view',
  'category.manage',
  'customer.manage',
  'customer.view',
  'matching.run',
  'notification.manage',
  'payment.view',
  'rating.moderate',
  'rating.view',
  'replacement.manage',
  'replacement.view',
  'report.view',
  'support.view',
  'user.view',
  'verification.reassign',
  'worker.activate',
  'worker.manage',
  'worker.view',
  'worker.reject',
  'worker.emergency_contact.update',
];

function renderModal(workerId = SHRUTI_WORKER_ID, initialStep: 'worker-info' | 'digital-docs' = 'digital-docs') {
  const queryClient = new QueryClient({
    defaultOptions: {
      queries: { retry: false, gcTime: 0 },
    },
  });

  return render(
    <QueryClientProvider client={queryClient}>
      <MemoryRouter>
        <WorkerDetailModal workerId={workerId} initialStep={initialStep} onClose={vi.fn()} />
      </MemoryRouter>
    </QueryClientProvider>
  );
}

describe('Worker Verification Dossier Loading & RBAC Investigation Regression Suite', () => {
  beforeEach(() => {
    vi.restoreAllMocks();
    useAuthStore.getState().clearSession(false);
  });

  it('requests GET /admin/workers/{workerId}/verification with exact workerId and parses backend dossier & reviewable documents', async () => {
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
        ],
      },
      'jwt-verif-token'
    );

    const getSpy = vi.spyOn(httpClient, 'get').mockImplementation(async (url: string) => {
      if (url === `/admin/workers/${encodeURIComponent(SHRUTI_WORKER_ID)}/verification`) {
        return {
          data: {
            workerId: SHRUTI_WORKER_ID,
            applicationReference: 'SEVA00000061',
            applicationStatus: 'UNDER_REVIEW',
            verificationLevel: 'IN_PROGRESS',
            requiredChecks: ['IDENTITY'],
            checks: [
              {
                checkType: 'IDENTITY',
                checkId: '01a22bb0-1bb5-7278-8867-b49edbc27fdb',
                status: 'IN_REVIEW',
                required: true,
                documents: [
                  {
                    id: '01a22fbd-db99-720b-b877-93e8eb65781f',
                    documentId: '01a22fbd-db99-720b-b877-93e8eb65781f',
                    documentType: 'IDENTITY',
                    contentType: 'application/pdf',
                    status: 'UPLOADED',
                    availability: 'AVAILABLE',
                    available: true,
                    reviewable: true,
                    createdAt: '2026-12-01T03:55:01.401Z',
                  },
                  {
                    id: 'discarded-doc-1',
                    documentId: 'discarded-doc-1',
                    documentType: 'IDENTITY',
                    status: 'PENDING_UPLOAD',
                    availability: 'DISCARDED',
                    available: false,
                    reviewable: false,
                  },
                ],
              },
            ],
          },
        };
      }
      if (url === `/admin/workers/${encodeURIComponent(SHRUTI_WORKER_ID)}`) {
        return {
          data: {
            id: SHRUTI_WORKER_ID,
            name: 'Shruti',
            onboardingStatus: 'SUBMITTED',
          },
        };
      }
      if (url === `/admin/workers/${encodeURIComponent(SHRUTI_WORKER_ID)}/availability`) {
        return { data: {} };
      }
      throw new Error(`Unexpected GET ${url}`);
    });

    const repo = new RealVerificationRepository();
    const dossier = await repo.getDossierById(SHRUTI_WORKER_ID);

    expect(getSpy).toHaveBeenCalledWith(`/admin/workers/${SHRUTI_WORKER_ID}/verification`);
    expect(dossier).not.toBeNull();
    expect(dossier?.workerId).toBe(SHRUTI_WORKER_ID);
    expect(dossier?.level).toBe('IN_PROGRESS');
    expect(dossier?.submittedDocuments).toHaveLength(1);
    expect(dossier?.submittedDocuments?.[0].documentId).toBe('01a22fbd-db99-720b-b877-93e8eb65781f');
  });

  it('propagates ForbiddenError when backend returns HTTP 403 for /admin/workers/{workerId}/verification', async () => {
    const repo = new RealVerificationRepository();
    const err403 = new axios.AxiosError(
      'Forbidden',
      'ERR_BAD_REQUEST',
      undefined,
      undefined,
      {
        status: 403,
        statusText: 'Forbidden',
        headers: {},
        config: {} as never,
        data: { code: 'FORBIDDEN', message: 'You do not have permission to perform this action' },
      }
    );

    vi.spyOn(httpClient, 'get').mockImplementation(async (url: string) => {
      if (url.endsWith('/verification')) {
        throw err403;
      }
      return { data: {} };
    });

    await expect(repo.getDossierById(SHRUTI_WORKER_ID)).rejects.toBeInstanceOf(ForbiddenError);
  });

  it('renders loading spinner while dossier is in-flight, then displays authoritative level and submitted documents', async () => {
    useAuthStore.getState().setSession(
      {
        id: 'verif-exec-2',
        name: 'Verification Executive',
        email: 'verification.executive@sevanest.example.com',
        role: 'VERIFICATION_EXECUTIVE',
        permissions: [
          PERMISSIONS.WORKER_VIEW,
          PERMISSIONS.VERIFICATION_REVIEW,
          PERMISSIONS.VERIFICATION_DOCUMENT_VIEW,
        ],
      },
      'jwt-verif-token'
    );

    vi.spyOn(workerRepository, 'getWorkerById').mockResolvedValueOnce({
      id: SHRUTI_WORKER_ID,
      name: 'Shruti',
      phoneMasked: '+91 97*** **736',
      category: 'House Maid',
      categories: ['House Maid'],
      locality: 'Kukatpally',
      experienceYears: 6,
      ratingAverage: 4.5,
      totalReviews: 0,
      isFullyVerified: false,
      status: 'UNDER_REVIEW',
      onboardingStatus: 'SUBMITTED',
      applicationStatus: 'UNDER_REVIEW',
      serviceRadiusKm: 10,
      languages: ['Hindi'],
      bio: '',
      skills: [],
      preferredServiceArea: 'Kukatpally',
      availability: 'Available',
      activeEngagementsCount: 0,
      completedBookingsCount: 0,
      replacementsIncurred: 0,
      verification: {
        phoneOtpVerified: true,
        identityProofStatus: 'PENDING',
        addressProofStatus: 'PENDING',
        criminalRecordStatus: 'PENDING',
        skillProofStatus: 'NOT_APPLICABLE',
        referenceCheckStatus: 'PENDING',
      },
      recentEngagements: [],
      internalNotes: [],
    });

    let resolveDossier!: (value: Awaited<ReturnType<typeof verificationRepository.getDossierById>>) => void;
    const pendingDossier = new Promise<Awaited<ReturnType<typeof verificationRepository.getDossierById>>>((resolve) => {
      resolveDossier = resolve;
    });
    vi.spyOn(verificationRepository, 'getDossierById').mockReturnValueOnce(pendingDossier);

    renderModal();

    expect(screen.getByText(/Loading worker profile and verification details/i)).toBeInTheDocument();
    expect(screen.queryByText(/Authoritative Verification Level Unavailable/i)).not.toBeInTheDocument();

    resolveDossier({
      id: SHRUTI_WORKER_ID,
      applicationId: 'SEVA00000061',
      workerId: SHRUTI_WORKER_ID,
      workerName: 'Shruti',
      category: 'House Maid',
      locality: 'Kukatpally',
      experienceYears: 6,
      phoneMasked: '+91 97*** **736',
      submissionTime: '2026-11-30T09:01:30.897Z',
      status: 'IN_REVIEW',
      level: 'IN_PROGRESS',
      preCheckOtpVerified: true,
      requiredChecks: ['IDENTITY'],
      checks: {
        IDENTITY: {
          id: 'chk-id-1',
          type: 'IDENTITY',
          title: 'Identity Proof',
          status: 'IN_REVIEW',
          evaluationMethod: 'DOCUMENT_INSPECTION',
        },
      },
      submittedDocuments: [
        {
          id: 'doc-id-1',
          documentId: 'doc-id-1',
          documentTypeName: 'Aadhaar Card',
          docNumberMasked: 'XXXX-XXXX-4321',
          status: 'SUBMITTED',
          submittedAt: '2026-12-01T03:55:01.401Z',
          checkType: 'IDENTITY',
          checkId: 'chk-id-1',
          available: true,
          reviewable: true,
        },
      ],
      overallRemarks: '',
    });

    expect(await screen.findByText('Level: IN_PROGRESS')).toBeInTheDocument();
    expect(screen.getAllByText(/Submitted Documents \(1\)/i).length).toBeGreaterThan(0);
    expect(screen.getByText('Aadhaar Card')).toBeInTheDocument();
    expect(screen.queryByText(/Authoritative Verification Level Unavailable/i)).not.toBeInTheDocument();
  });

  it('renders empty documents state cleanly when authorized worker dossier has zero submitted documents', async () => {
    useAuthStore.getState().setSession(
      {
        id: 'super-admin-1',
        name: 'Super Admin',
        email: 'sevanest@admin.in',
        role: 'SUPER_ADMIN',
        permissions: ['*'],
      },
      'jwt-super-token'
    );

    vi.spyOn(workerRepository, 'getWorkerById').mockResolvedValueOnce({
      id: SHRUTI_WORKER_ID,
      name: 'Shruti',
      phoneMasked: '+91 97*** **736',
      category: 'House Maid',
      locality: 'Kukatpally',
      experienceYears: 6,
      ratingAverage: 4.5,
      totalReviews: 0,
      isFullyVerified: false,
      status: 'SUBMITTED',
      serviceRadiusKm: 10,
      languages: ['Hindi'],
      bio: '',
      skills: [],
      preferredServiceArea: 'Kukatpally',
      availability: 'Available',
      activeEngagementsCount: 0,
      completedBookingsCount: 0,
      replacementsIncurred: 0,
      verification: {
        phoneOtpVerified: true,
        identityProofStatus: 'PENDING',
        addressProofStatus: 'PENDING',
        criminalRecordStatus: 'PENDING',
        skillProofStatus: 'NOT_APPLICABLE',
        referenceCheckStatus: 'PENDING',
      },
      recentEngagements: [],
      internalNotes: [],
    });

    vi.spyOn(verificationRepository, 'getDossierById').mockResolvedValueOnce({
      id: SHRUTI_WORKER_ID,
      applicationId: 'SEVA00000061',
      workerId: SHRUTI_WORKER_ID,
      workerName: 'Shruti',
      category: 'House Maid',
      locality: 'Kukatpally',
      experienceYears: 6,
      phoneMasked: '+91 97*** **736',
      submissionTime: '2026-11-30T09:01:30.897Z',
      status: 'PENDING_REVIEW',
      level: 'NOT_STARTED',
      preCheckOtpVerified: true,
      requiredChecks: ['IDENTITY'],
      checks: {},
      submittedDocuments: [],
      overallRemarks: '',
    });

    renderModal();

    expect(await screen.findByText('Level: NOT_STARTED')).toBeInTheDocument();
    expect(screen.getByTestId('no-documents-submitted')).toBeInTheDocument();
    expect(screen.queryByText(/Authoritative Verification Level Unavailable/i)).not.toBeInTheDocument();
  });

  it('displays Authoritative Verification Level Unavailable with Retry when backend fails for an authorized role', async () => {
    useAuthStore.getState().setSession(
      {
        id: 'verif-exec-3',
        name: 'Verification Executive',
        email: 'verification.executive@sevanest.example.com',
        role: 'VERIFICATION_EXECUTIVE',
        permissions: [PERMISSIONS.WORKER_VIEW, PERMISSIONS.VERIFICATION_REVIEW],
      },
      'jwt-verif-token'
    );

    vi.spyOn(workerRepository, 'getWorkerById').mockResolvedValue({
      id: SHRUTI_WORKER_ID,
      name: 'Shruti',
      phoneMasked: '+91 97*** **736',
      category: 'House Maid',
      locality: 'Kukatpally',
      experienceYears: 6,
      ratingAverage: 4.5,
      totalReviews: 0,
      isFullyVerified: false,
      status: 'UNDER_REVIEW',
      serviceRadiusKm: 10,
      languages: ['Hindi'],
      bio: '',
      skills: [],
      preferredServiceArea: 'Kukatpally',
      availability: 'Available',
      activeEngagementsCount: 0,
      completedBookingsCount: 0,
      replacementsIncurred: 0,
      verification: {
        phoneOtpVerified: true,
        identityProofStatus: 'PENDING',
        addressProofStatus: 'PENDING',
        criminalRecordStatus: 'PENDING',
        skillProofStatus: 'NOT_APPLICABLE',
        referenceCheckStatus: 'PENDING',
      },
      recentEngagements: [],
      internalNotes: [],
    });

    const dossierSpy = vi
      .spyOn(verificationRepository, 'getDossierById')
      .mockRejectedValueOnce(new ServerFailureError('Backend verification service unavailable'))
      .mockResolvedValueOnce({
        id: SHRUTI_WORKER_ID,
        workerId: SHRUTI_WORKER_ID,
        workerName: 'Shruti',
        category: 'House Maid',
        locality: 'Kukatpally',
        experienceYears: 6,
        phoneMasked: '+91 97*** **736',
        submissionTime: '2026-11-30T09:01:30.897Z',
        status: 'IN_REVIEW',
        level: 'IN_PROGRESS',
        preCheckOtpVerified: true,
        checks: {},
        submittedDocuments: [],
        overallRemarks: '',
      });

    renderModal();

    expect(await screen.findByText(/Authoritative Verification Level Unavailable/i)).toBeInTheDocument();
    expect(screen.getByText(/GET \/api\/v1\/admin\/workers\/01a22bae-41f2-7381-a1c6-f719cfac2e96\/verification/i)).toBeInTheDocument();

    const retryBtn = screen.getByRole('button', { name: /^Retry$/i });
    await userEvent.click(retryBtn);

    await waitFor(() => {
      expect(dossierSpy).toHaveBeenCalledTimes(2);
    });
    expect(await screen.findByText('Level: IN_PROGRESS')).toBeInTheDocument();
  });

  it('prevents Operations Admin without backend verification permissions from calling /verification and shows restricted notice instead of error banner', async () => {
    useAuthStore.getState().setSession(
      {
        id: 'ops-admin-live',
        name: 'Operations Manager',
        email: 'operations.manager@sevanest.example.com',
        role: 'OPERATIONS_ADMIN',
        permissions: BACKEND_OPS_ADMIN_PERMISSIONS,
      },
      'jwt-ops-token'
    );

    vi.spyOn(workerRepository, 'getWorkerById').mockResolvedValueOnce({
      id: SHRUTI_WORKER_ID,
      name: 'Shruti',
      phoneMasked: '+91 97*** **736',
      category: 'House Maid',
      locality: 'Kukatpally',
      experienceYears: 6,
      ratingAverage: 4.5,
      totalReviews: 0,
      isFullyVerified: false,
      status: 'UNDER_REVIEW',
      onboardingStatus: 'SUBMITTED',
      applicationStatus: 'UNDER_REVIEW',
      serviceRadiusKm: 10,
      languages: ['Hindi'],
      bio: '',
      skills: [],
      preferredServiceArea: 'Kukatpally',
      availability: 'Available',
      activeEngagementsCount: 0,
      completedBookingsCount: 0,
      replacementsIncurred: 0,
      verification: {
        phoneOtpVerified: true,
        identityProofStatus: 'PENDING',
        addressProofStatus: 'PENDING',
        criminalRecordStatus: 'PENDING',
        skillProofStatus: 'NOT_APPLICABLE',
        referenceCheckStatus: 'PENDING',
      },
      recentEngagements: [],
      internalNotes: [],
    });

    const dossierSpy = vi.spyOn(verificationRepository, 'getDossierById');

    renderModal();

    expect(await screen.findByTestId('digital-docs-restricted-notice')).toBeInTheDocument();
    expect(screen.queryByText(/Authoritative Verification Level Unavailable/i)).not.toBeInTheDocument();
    expect(dossierSpy).not.toHaveBeenCalled();
  });
});
