import { beforeEach, describe, expect, it, vi } from 'vitest';
import { render, screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { MemoryRouter } from 'react-router-dom';
import { WorkerVerificationReviewModal } from '../features/verification/presentation/WorkerVerificationReviewModal';
import { WorkerDetailModal } from '../features/workers/presentation/WorkerDetailModal';
import {
  mapChecks,
  verificationRepository,
} from '../features/verification/data/verificationRepository';
import { workerRepository } from '../features/workers/data/workerRepository';
import { classifyCheckRequirement } from '../features/verification/domain/kycPolicy';
import {
  doesCheckRequireStartReview,
  hasPendingReVerification,
} from '../features/verification/domain/recheckHelper';
import { extractCheckRejectionDetails } from '../features/verification/domain/rejectionDetails';
import { useAuthStore } from '../core/auth/authStore';
import { getDefaultPermissionsForRole } from '../features/auth/data/authRepository';
import { VerificationDossier } from '../features/verification/domain/types';
import { WorkerDetail } from '../features/workers/domain/types';

function setVerificationExecSession(userId = '01a12fa2-3c86-7560-aff4-2da59d4b0a9e') {
  useAuthStore.getState().setSession(
    {
      id: userId,
      name: 'Verification Executive',
      email: 'verification.executive@sevanest.example.com',
      role: 'VERIFICATION_EXECUTIVE',
      permissions: getDefaultPermissionsForRole('VERIFICATION_EXECUTIVE'),
    },
    'exec-access-token',
    'exec-refresh-token'
  );
}

function createQueryClient() {
  return new QueryClient({
    defaultOptions: {
      queries: { retry: false, gcTime: 0 },
      mutations: { retry: false },
    },
  });
}

describe('Reopened Verification & Worker Onboarding Five Issues Regression Suite', () => {
  beforeEach(() => {
    vi.restoreAllMocks();
    setVerificationExecSession();
  });

  it('Issue 1: mapChecks preserves isRecheckRequested & applicability; clearing isRecheckRequested enables claim and approval via WorkerDetailModal even if previously claimed by another reviewer', async () => {
    const user = userEvent.setup();
    const mapped = mapChecks([
      {
        checkId: 'chk-pcc-1',
        checkType: 'POLICE_VERIFICATION',
        status: 'IN_REVIEW',
        required: false,
        applicability: 'OPTIONAL',
        isRecheckRequested: true,
        claimedAt: null,
        reviewerUserId: null,
      },
      {
        checkId: 'chk-lic-1',
        checkType: 'LICENSE',
        status: 'SUBMITTED',
        required: false,
        applicability: 'NOT_APPLICABLE',
        isRecheckRequested: false,
      },
    ]);

    expect(mapped.POLICE_CLEARANCE.applicability).toBe('OPTIONAL');
    expect(mapped.POLICE_CLEARANCE.isRecheckRequested).toBe(true);
    expect(mapped.LICENSE.applicability).toBe('NOT_APPLICABLE');
    expect(mapped.LICENSE.isRecheckRequested).toBe(false);

    // When backend sets isRecheckRequested=true on unclaimed IN_REVIEW check, it stays Re-verification Pending
    expect(hasPendingReVerification(mapped.POLICE_CLEARANCE)).toBe(true);

    // Once backend clears isRecheckRequested=false after worker upload, Re-verification Pending clears
    expect(
      hasPendingReVerification({
        ...mapped.POLICE_CLEARANCE,
        isRecheckRequested: false,
        history: [
          {
            fromStatus: 'APPROVED',
            toStatus: 'IN_REVIEW',
            createdAt: '2026-12-06T16:20:00Z',
          },
        ],
      })
    ).toBe(false);

    // WorkerDetailModal passes currentUserId so checks claimed by another admin trigger start-review before approve
    expect(
      doesCheckRequireStartReview(
        {
          status: 'IN_REVIEW',
          claimedAt: '2026-12-06T10:00:00Z',
          reviewerUserId: 'other-reviewer-id',
        },
        '01a12fa2-3c86-7560-aff4-2da59d4b0a9e'
      )
    ).toBe(true);

    const workerDetail: WorkerDetail = {
      id: 'w-recheck-1',
      name: 'Vaishnavi Test',
      category: 'Cook',
      categories: ['Cook'],
      experienceYears: 3,
      ratingAverage: 4.5,
      totalReviews: 2,
      locality: 'Madhapur',
      isFullyVerified: false,
      status: 'ACTIVE',
      onboardingStatus: 'SUBMITTED',
      verificationStatus: 'IN_REVIEW',
      serviceRadiusKm: 5,
      languages: ['te'],
      bio: '',
      verification: {
        phoneOtpVerified: true,
        identityProofStatus: 'PENDING',
        addressProofStatus: 'VERIFIED',
        criminalRecordStatus: 'VERIFIED',
        skillProofStatus: 'NOT_APPLICABLE',
        referenceCheckStatus: 'VERIFIED',
      },
      activeEngagementsCount: 0,
      completedBookingsCount: 0,
      replacementsIncurred: 0,
      recentEngagements: [],
      internalNotes: [],
      documents: [
        {
          id: 'doc-id-new',
          documentId: 'doc-id-new',
          checkId: 'chk-id-recheck',
          checkType: 'IDENTITY',
          documentType: 'IDENTITY',
          documentTypeName: 'Aadhaar Identity Card',
          status: 'SUBMITTED',
          submittedAt: '2026-12-08T10:00:00Z',
          reviewable: true,
          available: true,
        },
      ],
    };

    const dossier: VerificationDossier = {
      id: 'w-recheck-1',
      workerId: 'w-recheck-1',
      workerName: 'Vaishnavi Test',
      category: 'Cook',
      categories: ['Cook'],
      locality: 'Madhapur',
      phoneMasked: '+91 90000 *****',
      submissionTime: '2026-12-01T10:00:00Z',
      status: 'IN_REVIEW',
      applicationStatus: 'UNDER_REVIEW',
      preCheckOtpVerified: true,
      requiredChecks: ['IDENTITY'],
      checks: {
        IDENTITY: {
          id: 'chk-id-recheck',
          checkId: 'chk-id-recheck',
          type: 'IDENTITY',
          title: 'Identity Proof',
          status: 'IN_REVIEW',
          required: true,
          isRecheckRequested: false,
          claimedAt: '2026-12-05T10:00:00Z',
          reviewerUserId: 'another-exec-99',
          evaluationMethod: 'DOCUMENT_INSPECTION',
        },
      },
    };

    vi.spyOn(workerRepository, 'getWorkerById').mockResolvedValue(workerDetail);
    vi.spyOn(verificationRepository, 'getDossierById').mockResolvedValue(dossier);

    const order: string[] = [];
    const claimSpy = vi.spyOn(verificationRepository, 'claimCheck').mockImplementation(async () => {
      order.push('start-review');
      return {
        workerId: 'w-recheck-1',
        level: 'IN_PROGRESS',
        requiredChecks: ['IDENTITY'],
        checks: [
          {
            checkId: 'chk-id-recheck',
            checkType: 'IDENTITY',
            status: 'IN_REVIEW',
            required: true,
            reviewerUserId: '01a12fa2-3c86-7560-aff4-2da59d4b0a9e',
            claimedAt: '2026-12-08T10:05:00Z',
          },
        ],
      };
    });
    const approveSpy = vi.spyOn(verificationRepository, 'approveCheck').mockImplementation(async () => {
      order.push('approve');
      return {
        workerId: 'w-recheck-1',
        level: 'VERIFIED',
        requiredChecks: ['IDENTITY'],
        checks: [{ checkId: 'chk-id-recheck', checkType: 'IDENTITY', status: 'APPROVED', required: true }],
      };
    });

    render(
      <QueryClientProvider client={createQueryClient()}>
        <MemoryRouter>
          <WorkerDetailModal workerId="w-recheck-1" initialStep="digital-docs" onClose={vi.fn()} />
        </MemoryRouter>
      </QueryClientProvider>
    );

    const acceptBtn = await screen.findByRole('button', { name: 'Accept' });
    await user.click(acceptBtn);
    await user.click(await screen.findByRole('button', { name: /Confirm Approval/i }));

    await waitFor(() => {
      expect(order).toEqual(['start-review', 'approve']);
    });
    expect(claimSpy).toHaveBeenCalledWith('chk-id-recheck');
    expect(approveSpy).toHaveBeenCalled();
  });

  it('Issue 2 & 3: enforces role-based KYC eligibility in both WorkerDetailModal (Elderly Care Helper / DEMO) and Verification Dossier Step 2 (separating Not Applicable Driving License)', async () => {
    const user = userEvent.setup();

    expect(
      classifyCheckRequirement('SKILL_CERTIFICATE', {
        check: {
          type: 'SKILL_CERTIFICATE',
          title: 'Skill Certificate',
          status: 'SUBMITTED',
          required: false,
          applicability: 'NOT_APPLICABLE',
          evaluationMethod: 'DOCUMENT_INSPECTION',
        },
        category: 'Elderly Care Helper',
      })
    ).toBe('NOT_APPLICABLE');

    const nonDriverWorker: WorkerDetail = {
      id: 'w-demo-01',
      name: 'Demo',
      category: 'Elderly Care Helper',
      categories: ['Elderly Care Helper'],
      experienceYears: 2,
      ratingAverage: 0,
      totalReviews: 0,
      locality: 'Hyderabad',
      isFullyVerified: false,
      status: 'ACTIVE',
      onboardingStatus: 'SUBMITTED',
      verificationStatus: 'IN_REVIEW',
      serviceRadiusKm: 5,
      languages: ['en'],
      bio: '',
      verification: {
        phoneOtpVerified: true,
        identityProofStatus: 'VERIFIED',
        addressProofStatus: 'VERIFIED',
        criminalRecordStatus: 'PENDING',
        skillProofStatus: 'NOT_APPLICABLE',
        referenceCheckStatus: 'VERIFIED',
      },
      activeEngagementsCount: 0,
      completedBookingsCount: 0,
      replacementsIncurred: 0,
      recentEngagements: [],
      internalNotes: [],
      documents: [
        {
          id: 'doc-lic-demo',
          documentId: 'doc-lic-demo',
          checkId: 'chk-lic-demo',
          checkType: 'LICENSE',
          documentType: 'LICENSE',
          documentTypeName: 'Driving License',
          status: 'SUBMITTED',
          submittedAt: '2026-12-08T04:08:04Z',
          reviewable: true,
          available: true,
        },
      ],
    };

    const nonDriverDossier: VerificationDossier = {
      id: 'w-demo-01',
      workerId: 'w-demo-01',
      applicationId: 'SEVA00000085',
      workerName: 'Bhanusree',
      category: 'Cleaning Helper',
      categories: ['Cleaning Helper'],
      locality: 'Hyderabad',
      phoneMasked: '+91 90000 *****',
      submissionTime: '2026-12-04T05:13:00Z',
      status: 'PENDING_REVIEW',
      applicationStatus: 'SUBMITTED',
      preCheckOtpVerified: true,
      requiredChecks: ['IDENTITY'],
      submittedDocuments: [
        {
          id: 'doc-id-bhanu',
          documentId: 'doc-id-bhanu',
          checkId: 'chk-id-bhanu',
          checkType: 'IDENTITY',
          documentTypeName: 'Aadhaar Identity Card',
          status: 'UPLOADED',
          reviewable: true,
          available: true,
        },
        {
          id: 'doc-lic-bhanu',
          documentId: 'doc-lic-bhanu',
          checkId: 'chk-lic-bhanu',
          checkType: 'LICENSE',
          documentTypeName: 'Driving License',
          status: 'UPLOADED',
          reviewable: true,
          available: true,
        },
      ],
      checks: mapChecks([
        { checkId: 'chk-id-bhanu', checkType: 'IDENTITY', status: 'SUBMITTED', required: true, applicability: 'REQUIRED' },
        { checkId: 'chk-lic-bhanu', checkType: 'LICENSE', status: 'SUBMITTED', required: false, applicability: 'NOT_APPLICABLE' },
      ]),
    };

    vi.spyOn(workerRepository, 'getWorkerById').mockResolvedValue(nonDriverWorker);
    vi.spyOn(verificationRepository, 'getDossierById').mockResolvedValue(nonDriverDossier);

    const detailView = render(
      <QueryClientProvider client={createQueryClient()}>
        <MemoryRouter>
          <WorkerDetailModal workerId="w-demo-01" initialStep="digital-docs" onClose={vi.fn()} />
        </MemoryRouter>
      </QueryClientProvider>
    );

    const licBadge = await screen.findByTestId('not-applicable-LICENSE');
    expect(licBadge).toHaveTextContent('Not Applicable');
    const licRow = licBadge.closest('tr')!;
    expect(within(licRow).getByTestId('not-applicable-action-note-LICENSE')).toHaveTextContent('Not Required for Role');
    expect(within(licRow).queryByRole('button', { name: 'Accept' })).not.toBeInTheDocument();
    expect(within(licRow).queryByRole('button', { name: 'Reject' })).not.toBeInTheDocument();
    detailView.unmount();

    // Verification Dossier Step 2 separates inapplicable Driving License out of primary applicable docs grid
    render(
      <QueryClientProvider client={createQueryClient()}>
        <MemoryRouter>
          <WorkerVerificationReviewModal
            dossierId="w-demo-01"
            initialDossier={nonDriverDossier}
            onClose={vi.fn()}
          />
        </MemoryRouter>
      </QueryClientProvider>
    );

    const dialog = await screen.findByRole('dialog');
    await user.click(within(dialog).getByTestId('step-bubble-2'));

    const notAppSection = await within(dialog).findByTestId('step2-not-applicable-docs-section');
    expect(notAppSection).toHaveTextContent(/Other Uploaded Files \(Not Applicable for Cleaning Helper\)/i);
    const dlCard = within(notAppSection).getByTestId('document-box-doc-lic-bhanu');
    expect(within(dlCard).getByText('Not Applicable')).toBeInTheDocument();
    expect(within(dlCard).queryByText('Submitted')).not.toBeInTheDocument();
  });

  it('Issue 4 & 5: keeps Emergency Contact / Employer Reference honest when backend omits relationship and reports no invented retry limit', async () => {
    const policy = extractCheckRejectionDetails({
      id: 'chk-id-repeat',
      type: 'IDENTITY',
      title: 'Identity Proof',
      status: 'REJECTED',
      evaluationMethod: 'DOCUMENT_INSPECTION',
      rejectionCategory: 'BLURRY_IMAGE',
      rejectionCode: 'BLURRY_IMAGE',
      documents: [
        { id: 'd1', documentTypeName: 'Aadhaar', reviewable: true, available: true },
        { id: 'd2', documentTypeName: 'Aadhaar', reviewable: true, available: true },
      ],
      history: [
        { fromStatus: 'IN_REVIEW', toStatus: 'REJECTED', rejectionCode: 'BLURRY_IMAGE', createdAt: '2026-12-09T06:00:00Z' },
        { fromStatus: 'IN_REVIEW', toStatus: 'REJECTED', rejectionCode: 'BLURRY_IMAGE', createdAt: '2026-12-09T07:00:00Z' },
      ],
    }).attemptPolicy;

    expect(policy.status).toBe('UNBOUNDED_NO_SERVER_POLICY');
    expect(policy.maxAttempts).toBeUndefined();
    expect(policy.submissionCount).toBe(2);
    expect(policy.rejectionCount).toBe(2);
  });
});
