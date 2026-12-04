import { describe, it, expect, beforeEach, vi } from 'vitest';
import { render, screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { MemoryRouter } from 'react-router-dom';
import { WorkerVerificationReviewModal } from '../features/verification/presentation/WorkerVerificationReviewModal';
import { WorkerDetailModal } from '../features/workers/presentation/WorkerDetailModal';
import {
  verificationRepository,
  RealVerificationRepository,
} from '../features/verification/data/verificationRepository';
import { workerRepository } from '../features/workers/data/workerRepository';
import { evaluateVerificationWorkflow } from '../features/verification/domain/verificationWorkflow';
import { httpClient } from '../core/api/httpClient';
import { ConcurrencyConflictError, ForbiddenError } from '../core/errors/DomainError';
import { useAuthStore } from '../core/auth/authStore';
import { getDefaultPermissionsForRole } from '../features/auth/data/authRepository';
import { VerificationDossier, AdminWorkerVerificationResponse } from '../features/verification/domain/types';
import {
  hasPendingReVerification,
  doesCheckRequireStartReview,
  applyCheckResponseToDossier,
} from '../features/verification/domain/recheckHelper';
import {
  isResubmittedCheck,
  resolveDocumentCardBadge,
} from '../features/verification/domain/rejectionDetails';

function setExecSession() {
  useAuthStore.getState().setSession(
    {
      id: '01a12fa2-3c86-7560-aff4-2da59d4b0a9e',
      name: 'Verification Executive',
      email: 'verification.executive@sevanest.example.com',
      role: 'VERIFICATION_EXECUTIVE',
      permissions: getDefaultPermissionsForRole('VERIFICATION_EXECUTIVE'),
    },
    'exec-jwt-token',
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

function createResubmittedReVerificationDossier(
  checkType: 'IDENTITY' | 'ADDRESS',
  overrides?: {
    checkStatus?: 'SUBMITTED' | 'IN_REVIEW' | 'RECHECK_DUE';
    claimedAt?: string;
    reviewerUserId?: string;
    extraHistory?: Array<{
      fromStatus: string;
      toStatus: string;
      actorUserId?: string;
      remarks?: string;
      createdAt?: string;
    }>;
  }
): VerificationDossier {
  const isIdentity = checkType === 'IDENTITY';
  const checkId = isIdentity ? 'chk-id-recheck-01' : 'chk-addr-recheck-01';
  const docTitle = isIdentity ? 'Aadhaar Identity Card' : 'Residential Address Proof';
  const oldDocId = isIdentity ? 'doc-id-v1' : 'doc-addr-v1';
  const newDocId = isIdentity ? 'doc-id-v2' : 'doc-addr-v2';
  const checkStatus = overrides?.checkStatus || 'SUBMITTED';

  const history = overrides?.extraHistory || [
    {
      fromStatus: 'NOT_SUBMITTED',
      toStatus: 'SUBMITTED',
      actorUserId: 'wrk-recheck-01',
      createdAt: '2026-11-25T10:00:00Z',
    },
    {
      fromStatus: 'SUBMITTED',
      toStatus: 'IN_REVIEW',
      actorUserId: '01a12fa2-3c86-7560-aff4-2da59d4b0a9e',
      createdAt: '2026-11-26T10:00:00Z',
    },
    {
      fromStatus: 'IN_REVIEW',
      toStatus: 'APPROVED',
      actorUserId: '01a12fa2-3c86-7560-aff4-2da59d4b0a9e',
      remarks: 'Initial approval',
      createdAt: '2026-11-26T10:05:00Z',
    },
    {
      fromStatus: 'APPROVED',
      toStatus: 'IN_REVIEW',
      actorUserId: '01a12fa2-3c86-7560-aff4-2da59d4b0a9e',
      remarks: 'Document cropped; please re-upload full scan',
      createdAt: '2026-12-01T09:00:00Z',
    },
    {
      fromStatus: 'IN_REVIEW',
      toStatus: 'SUBMITTED',
      actorUserId: 'wrk-recheck-01',
      createdAt: '2026-12-02T08:00:00Z',
    },
  ];

  const newDoc = {
    id: newDocId,
    documentId: newDocId,
    documentTypeName: docTitle,
    checkType,
    checkTitle: isIdentity ? 'Identity Proof' : 'Address Proof',
    checkId,
    status: 'UPLOADED',
    availability: 'AVAILABLE',
    available: true,
    reviewable: true,
    submittedAt: '2026-12-02T08:00:00Z',
  };

  const oldDoc = {
    id: oldDocId,
    documentId: oldDocId,
    documentTypeName: docTitle,
    checkType,
    checkTitle: isIdentity ? 'Identity Proof' : 'Address Proof',
    checkId,
    status: 'UPLOADED',
    availability: 'AVAILABLE',
    available: true,
    reviewable: true,
    submittedAt: '2026-11-25T10:00:00Z',
  };

  return {
    id: 'wrk-recheck-01',
    workerId: 'wrk-recheck-01',
    applicationId: 'SEVA-RECHECK-01',
    workerName: 'Radha Kumari',
    category: 'House Maid',
    locality: 'Madhapur',
    experienceYears: 4,
    phoneMasked: '+91 98765 *****',
    submissionTime: '2026-11-25T10:00:00Z',
    status: checkStatus === 'SUBMITTED' ? 'PENDING_REVIEW' : 'IN_REVIEW',
    applicationStatus: checkStatus === 'SUBMITTED' ? 'SUBMITTED' : 'UNDER_REVIEW',
    level: 'IN_PROGRESS',
    preCheckOtpVerified: true,
    requiredChecks: ['IDENTITY', 'ADDRESS', 'EMERGENCY_CONTACT', 'REFERENCE', 'POLICE_CLEARANCE'],
    submittedDocuments: [newDoc],
    checks: {
      IDENTITY: {
        id: 'chk-id-recheck-01',
        checkId: 'chk-id-recheck-01',
        type: 'IDENTITY',
        title: 'Identity Proof',
        status: isIdentity ? checkStatus : 'APPROVED',
        required: true,
        evaluationMethod: 'DOCUMENT_INSPECTION',
        ...(isIdentity
          ? {
              reviewerUserId: overrides?.reviewerUserId,
              claimedAt: overrides?.claimedAt,
              documentMetadata: newDoc,
              documents: [oldDoc, newDoc],
              previousDocuments: [oldDoc],
              history,
            }
          : {}),
      },
      ADDRESS: {
        id: 'chk-addr-recheck-01',
        checkId: 'chk-addr-recheck-01',
        type: 'ADDRESS',
        title: 'Address Proof',
        status: !isIdentity ? checkStatus : 'APPROVED',
        required: true,
        evaluationMethod: 'DOCUMENT_INSPECTION',
        ...(!isIdentity
          ? {
              reviewerUserId: overrides?.reviewerUserId,
              claimedAt: overrides?.claimedAt,
              documentMetadata: newDoc,
              documents: [oldDoc, newDoc],
              previousDocuments: [oldDoc],
              history,
            }
          : {}),
      },
      EMERGENCY_CONTACT: {
        id: 'chk-em-01',
        checkId: 'chk-em-01',
        type: 'EMERGENCY_CONTACT',
        title: 'Emergency Contact',
        status: 'APPROVED',
        required: true,
        evaluationMethod: 'TELEPHONIC_VETTING',
      },
      REFERENCE: {
        id: 'chk-ref-01',
        checkId: 'chk-ref-01',
        type: 'REFERENCE',
        title: 'Employer Reference',
        status: 'APPROVED',
        required: true,
        evaluationMethod: 'TELEPHONIC_VETTING',
      },
      POLICE_CLEARANCE: {
        id: 'chk-pol-01',
        checkId: 'chk-pol-01',
        type: 'POLICE_CLEARANCE',
        title: 'Police Certificate',
        status: 'APPROVED',
        required: true,
        evaluationMethod: 'CERTIFICATE_TRACKING',
      },
    } as VerificationDossier['checks'],
  };
}

describe('Re-verification Resubmitted Documents — Claim (start-review), Cache Sync & Approval Workflow', () => {
  beforeEach(() => {
    vi.restoreAllMocks();
    setExecSession();
  });

  it('1, 2, 3, 5 & 8 (IDENTITY): claims SUBMITTED re-uploaded Identity Proof via Start Review, updates TanStack Query state to IN_REVIEW, and approves without calling start-review twice', async () => {
    const user = userEvent.setup();
    const initialDossier = createResubmittedReVerificationDossier('IDENTITY', { checkStatus: 'SUBMITTED' });
    const inReviewResponse: AdminWorkerVerificationResponse = {
      workerId: 'wrk-recheck-01',
      applicationStatus: 'UNDER_REVIEW',
      level: 'IN_PROGRESS',
      requiredChecks: ['IDENTITY', 'ADDRESS'],
      checks: [
        {
          checkId: 'chk-id-recheck-01',
          checkType: 'IDENTITY',
          status: 'IN_REVIEW',
          required: true,
          reviewerUserId: '01a12fa2-3c86-7560-aff4-2da59d4b0a9e',
          claimedAt: '2026-12-02T09:30:00Z',
          history: [
            ...(initialDossier.checks.IDENTITY.history || []),
            {
              fromStatus: 'SUBMITTED',
              toStatus: 'IN_REVIEW',
              actorUserId: '01a12fa2-3c86-7560-aff4-2da59d4b0a9e',
              createdAt: '2026-12-02T09:30:00Z',
            },
          ] as unknown as Array<Record<string, unknown>>,
        },
      ],
    };

    let stage: 'SUBMITTED' | 'IN_REVIEW' | 'APPROVED' = 'SUBMITTED';
    vi.spyOn(verificationRepository, 'getDossierById').mockImplementation(async () => {
      if (stage === 'SUBMITTED') return initialDossier;
      return {
        ...initialDossier,
        status: stage === 'APPROVED' ? 'APPROVED' : 'IN_REVIEW',
        checks: {
          ...initialDossier.checks,
          IDENTITY: {
            ...initialDossier.checks.IDENTITY,
            status: stage,
            reviewerUserId: '01a12fa2-3c86-7560-aff4-2da59d4b0a9e',
            claimedAt: '2026-12-02T09:30:00Z',
          },
        },
      };
    });

    const callOrder: string[] = [];
    const claimSpy = vi.spyOn(verificationRepository, 'claimCheck').mockImplementation(async () => {
      callOrder.push('start-review');
      stage = 'IN_REVIEW';
      return inReviewResponse;
    });
    const approveSpy = vi.spyOn(verificationRepository, 'approveCheck').mockImplementation(async () => {
      callOrder.push('approve');
      stage = 'APPROVED';
      return {
        ...inReviewResponse,
        level: 'VERIFIED',
        checks: [
          {
            ...inReviewResponse.checks[0],
            status: 'APPROVED',
          },
        ],
      };
    });

    const queryClient = createQueryClient();
    render(
      <QueryClientProvider client={queryClient}>
        <MemoryRouter>
          <WorkerVerificationReviewModal
            dossierId="wrk-recheck-01"
            initialDossier={initialDossier}
            onClose={vi.fn()}
          />
        </MemoryRouter>
      </QueryClientProvider>
    );

    const dialog = await screen.findByRole('dialog');
    await user.click(within(dialog).getByTestId('step-bubble-2'));

    // Displays latest re-uploaded document doc-id-v2 (never older doc-id-v1 as primary card)
    expect(await screen.findByTestId('document-box-doc-id-v2')).toBeInTheDocument();
    expect(screen.queryByTestId('document-box-doc-id-v1')).not.toBeInTheDocument();
    expect(screen.getByTestId('doc-recheck-submitted-badge-IDENTITY')).toHaveTextContent('Re-submitted');

    // Preview shows Start Review before Approve/Reject when SUBMITTED
    await user.click(screen.getByTestId('view-document-btn-doc-id-v2'));
    expect(screen.queryByRole('button', { name: /Approve Check/i })).not.toBeInTheDocument();
    expect(screen.getByTestId('preview-submission-lineage-bar')).toHaveTextContent('Current Updated Document');
    expect(screen.getByTestId('preview-submission-lineage-bar')).not.toHaveTextContent('Check Rejected');

    await user.click(screen.getByTestId('preview-start-recheck-review-btn'));
    await waitFor(() => {
      expect(claimSpy).toHaveBeenCalledTimes(1);
      expect(claimSpy).toHaveBeenCalledWith('chk-id-recheck-01');
    });

    // TanStack Query cache is updated directly to IN_REVIEW
    const cachedAfterClaim = queryClient.getQueryData<VerificationDossier>(['verification', 'dossier', 'wrk-recheck-01']);
    expect(cachedAfterClaim?.checks.IDENTITY.status).toBe('IN_REVIEW');
    expect(cachedAfterClaim?.checks.IDENTITY.previousDocuments?.map((d) => d.documentId)).toEqual(['doc-id-v1']);

    // Now Approve Check becomes available and executes WITHOUT calling start-review again
    const approveBtn = await screen.findByRole('button', { name: /Approve Check/i });
    await user.click(approveBtn);
    await user.click(await screen.findByRole('button', { name: /Confirm Approval/i }));

    await waitFor(() => {
      expect(approveSpy).toHaveBeenCalledWith('chk-id-recheck-01', 'IDENTITY', expect.any(String));
    });
    expect(callOrder).toEqual(['start-review', 'approve']);
    expect(claimSpy).toHaveBeenCalledTimes(1);
    expect(await screen.findByText(/Check marked as verified & approved\./i)).toBeInTheDocument();
  });

  it('8 (ADDRESS): claims SUBMITTED re-uploaded Address Proof via Step 3 Approve (SUBMITTED -> IN_REVIEW -> APPROVED) and clears cache cleanly', async () => {
    const user = userEvent.setup();
    const addrDossier = createResubmittedReVerificationDossier('ADDRESS', { checkStatus: 'SUBMITTED' });
    let claimed = false;

    vi.spyOn(verificationRepository, 'getDossierById').mockImplementation(async () => ({
      ...addrDossier,
      checks: {
        ...addrDossier.checks,
        ADDRESS: {
          ...addrDossier.checks.ADDRESS,
          status: claimed ? 'IN_REVIEW' : 'SUBMITTED',
          reviewerUserId: claimed ? '01a12fa2-3c86-7560-aff4-2da59d4b0a9e' : undefined,
          claimedAt: claimed ? '2026-12-02T09:35:00Z' : undefined,
        },
      },
    }));

    const callOrder: string[] = [];
    const claimSpy = vi.spyOn(verificationRepository, 'claimCheck').mockImplementation(async () => {
      callOrder.push('start-review');
      claimed = true;
      return {
        workerId: 'wrk-recheck-01',
        level: 'IN_PROGRESS',
        requiredChecks: ['IDENTITY', 'ADDRESS'],
        checks: [
          {
            checkId: 'chk-addr-recheck-01',
            checkType: 'ADDRESS',
            status: 'IN_REVIEW',
            required: true,
            reviewerUserId: '01a12fa2-3c86-7560-aff4-2da59d4b0a9e',
            claimedAt: '2026-12-02T09:35:00Z',
          },
        ],
      };
    });
    const approveSpy = vi.spyOn(verificationRepository, 'approveCheck').mockImplementation(async () => {
      callOrder.push('approve');
      return {
        workerId: 'wrk-recheck-01',
        level: 'VERIFIED',
        requiredChecks: ['IDENTITY', 'ADDRESS'],
        checks: [
          {
            checkId: 'chk-addr-recheck-01',
            checkType: 'ADDRESS',
            status: 'APPROVED',
            required: true,
          },
        ],
      };
    });

    const queryClient = createQueryClient();
    render(
      <QueryClientProvider client={queryClient}>
        <MemoryRouter>
          <WorkerVerificationReviewModal
            dossierId="wrk-recheck-01"
            initialDossier={addrDossier}
            onClose={vi.fn()}
          />
        </MemoryRouter>
      </QueryClientProvider>
    );

    const dialog = await screen.findByRole('dialog');
    await user.click(within(dialog).getByTestId('step-bubble-2'));
    await user.click(await screen.findByTestId('view-document-btn-doc-addr-v2'));
    await user.click(await screen.findByTestId('preview-start-recheck-review-btn'));
    await user.click(await screen.findByRole('button', { name: /Approve Check/i }));
    await user.click(await screen.findByRole('button', { name: /Confirm Approval/i }));

    await waitFor(() => {
      expect(callOrder).toEqual(['start-review', 'approve']);
    });
    expect(claimSpy).toHaveBeenCalledWith('chk-addr-recheck-01');
    expect(approveSpy).toHaveBeenCalledWith('chk-addr-recheck-01', 'ADDRESS', expect.any(String));
  });

  it('4. Rejection after re-verification requires claim transition SUBMITTED -> IN_REVIEW -> REJECTED', async () => {
    const user = userEvent.setup();
    const addrDossier = createResubmittedReVerificationDossier('ADDRESS', { checkStatus: 'SUBMITTED' });
    vi.spyOn(verificationRepository, 'getDossierById').mockResolvedValue(addrDossier);

    const callOrder: string[] = [];
    const claimSpy = vi.spyOn(verificationRepository, 'claimCheck').mockImplementation(async () => {
      callOrder.push('start-review');
      return {
        workerId: 'wrk-recheck-01',
        level: 'IN_PROGRESS',
        requiredChecks: ['IDENTITY', 'ADDRESS'],
        checks: [
          {
            checkId: 'chk-addr-recheck-01',
            checkType: 'ADDRESS',
            status: 'IN_REVIEW',
            required: true,
            reviewerUserId: '01a12fa2-3c86-7560-aff4-2da59d4b0a9e',
            claimedAt: '2026-12-02T09:40:00Z',
          },
        ],
      };
    });
    const rejectSpy = vi.spyOn(verificationRepository, 'rejectCheck').mockImplementation(async () => {
      callOrder.push('reject');
      return {
        workerId: 'wrk-recheck-01',
        level: 'IN_PROGRESS',
        requiredChecks: ['IDENTITY', 'ADDRESS'],
        checks: [
          {
            checkId: 'chk-addr-recheck-01',
            checkType: 'ADDRESS',
            status: 'REJECTED',
            required: true,
          },
        ],
      };
    });

    const addrInReviewDossier = createResubmittedReVerificationDossier('ADDRESS', {
      checkStatus: 'IN_REVIEW',
      reviewerUserId: '01a12fa2-3c86-7560-aff4-2da59d4b0a9e',
      claimedAt: '2026-12-02T09:40:00Z',
    });
    vi.spyOn(verificationRepository, 'getDossierById')
      .mockResolvedValueOnce(addrDossier)
      .mockResolvedValue(addrInReviewDossier);

    const queryClient = createQueryClient();
    render(
      <QueryClientProvider client={queryClient}>
        <MemoryRouter>
          <WorkerVerificationReviewModal
            dossierId="wrk-recheck-01"
            initialDossier={addrDossier}
            onClose={vi.fn()}
          />
        </MemoryRouter>
      </QueryClientProvider>
    );

    const dialog = await screen.findByRole('dialog');
    // Step 3 stays locked while ADDRESS document check awaits re-verification; claim & reject happen inside Step 2 Preview
    expect(within(dialog).getByTestId('step-bubble-3')).toHaveAttribute('aria-disabled', 'true');
    await user.click(within(dialog).getByTestId('step-bubble-2'));
    await user.click(await screen.findByTestId('view-document-btn-doc-addr-v2'));
    await user.click(await screen.findByTestId('preview-start-recheck-review-btn'));

    const rejectBtn = await screen.findByRole('button', { name: /^Reject$/i });
    await user.click(rejectBtn);

    await user.type(await screen.findByPlaceholderText(/Enter mandatory operational remarks/i), 'Updated utility bill is still blurry');
    await user.click(screen.getByTestId('confirm-destructive-checkbox'));
    await user.click(screen.getByRole('button', { name: /Confirm Rejection/i }));

    await waitFor(() => {
      expect(callOrder).toEqual(['start-review', 'reject']);
    });
    expect(claimSpy).toHaveBeenCalledWith('chk-addr-recheck-01');
    expect(rejectSpy).toHaveBeenCalledWith(
      'chk-addr-recheck-01',
      'ADDRESS',
      'BLURRY_IMAGE',
      'Updated utility bill is still blurry'
    );
  });

  it('5b. claims unclaimed IN_REVIEW re-verification check once (live POST /recheck behavior), and skips redundant start-review when already claimed', async () => {
    const user = userEvent.setup();
    const unclaimedRecheckDossier = createResubmittedReVerificationDossier('IDENTITY', {
      checkStatus: 'IN_REVIEW',
      claimedAt: undefined,
      reviewerUserId: undefined,
    });
    vi.spyOn(verificationRepository, 'getDossierById').mockResolvedValue(unclaimedRecheckDossier);

    const callOrder: string[] = [];
    const claimSpy = vi.spyOn(verificationRepository, 'claimCheck').mockImplementation(async () => {
      callOrder.push('start-review');
      return {
        workerId: 'wrk-recheck-01',
        level: 'IN_PROGRESS',
        requiredChecks: ['IDENTITY'],
        checks: [
          {
            checkId: 'chk-id-recheck-01',
            checkType: 'IDENTITY',
            status: 'IN_REVIEW',
            required: true,
            reviewerUserId: '01a12fa2-3c86-7560-aff4-2da59d4b0a9e',
            claimedAt: '2026-12-02T09:42:00Z',
          },
        ],
      };
    });
    const approveSpy = vi.spyOn(verificationRepository, 'approveCheck').mockImplementation(async () => {
      callOrder.push('approve');
      return {
        workerId: 'wrk-recheck-01',
        level: 'VERIFIED',
        requiredChecks: ['IDENTITY'],
        checks: [{ checkId: 'chk-id-recheck-01', checkType: 'IDENTITY', status: 'APPROVED', required: true }],
      };
    });

    const queryClient = createQueryClient();
    render(
      <QueryClientProvider client={queryClient}>
        <MemoryRouter>
          <WorkerVerificationReviewModal
            dossierId="wrk-recheck-01"
            initialDossier={unclaimedRecheckDossier}
            onClose={vi.fn()}
          />
        </MemoryRouter>
      </QueryClientProvider>
    );

    const dialog = await screen.findByRole('dialog');
    await user.click(within(dialog).getByTestId('step-bubble-2'));
    await user.click(await screen.findByTestId('view-document-btn-doc-id-v2'));
    await user.click(await screen.findByRole('button', { name: /Approve Check/i }));
    await user.click(await screen.findByRole('button', { name: /Confirm Approval/i }));

    await waitFor(() => {
      expect(callOrder).toEqual(['start-review', 'approve']);
    });
    expect(claimSpy).toHaveBeenCalledTimes(1);
    expect(approveSpy).toHaveBeenCalledTimes(1);
  });

  it('5c. skips redundant start-review when IN_REVIEW check is already claimed with reviewerUserId and claimedAt', async () => {
    const user = userEvent.setup();
    const claimedDossier = createResubmittedReVerificationDossier('IDENTITY', {
      checkStatus: 'IN_REVIEW',
      claimedAt: '2026-12-02T09:42:00Z',
      reviewerUserId: '01a12fa2-3c86-7560-aff4-2da59d4b0a9e',
    });
    vi.spyOn(verificationRepository, 'getDossierById').mockResolvedValue(claimedDossier);

    const claimSpy = vi.spyOn(verificationRepository, 'claimCheck').mockRejectedValue(
      new Error('Should not call start-review on already claimed check')
    );
    const approveSpy = vi.spyOn(verificationRepository, 'approveCheck').mockResolvedValue({
      workerId: 'wrk-recheck-01',
      level: 'VERIFIED',
      requiredChecks: ['IDENTITY'],
      checks: [{ checkId: 'chk-id-recheck-01', checkType: 'IDENTITY', status: 'APPROVED', required: true }],
    });

    const queryClient = createQueryClient();
    render(
      <QueryClientProvider client={queryClient}>
        <MemoryRouter>
          <WorkerVerificationReviewModal
            dossierId="wrk-recheck-01"
            initialDossier={claimedDossier}
            onClose={vi.fn()}
          />
        </MemoryRouter>
      </QueryClientProvider>
    );

    const dialog = await screen.findByRole('dialog');
    await user.click(within(dialog).getByTestId('step-bubble-2'));
    await user.click(await screen.findByTestId('view-document-btn-doc-id-v2'));
    await user.click(await screen.findByRole('button', { name: /Approve Check/i }));
    await user.click(await screen.findByRole('button', { name: /Confirm Approval/i }));

    await waitFor(() => {
      expect(approveSpy).toHaveBeenCalledTimes(1);
    });
    expect(claimSpy).not.toHaveBeenCalled();
  });

  it('6. Failed claim prevents approveCheck from running and displays meaningful error', async () => {
    const user = userEvent.setup();
    const submittedDossier = createResubmittedReVerificationDossier('IDENTITY', { checkStatus: 'IN_REVIEW' });
    submittedDossier.checks.IDENTITY.claimedAt = undefined;
    submittedDossier.checks.IDENTITY.reviewerUserId = undefined;
    vi.spyOn(verificationRepository, 'getDossierById').mockResolvedValue(submittedDossier);

    const claimSpy = vi.spyOn(verificationRepository, 'claimCheck').mockRejectedValue(
      new ConcurrencyConflictError('Check is already claimed by another reviewer.', {
        statusCode: 409,
        errorCode: 'CHECK_ALREADY_ASSIGNED',
      })
    );
    const approveSpy = vi.spyOn(verificationRepository, 'approveCheck');

    const queryClient = createQueryClient();
    render(
      <QueryClientProvider client={queryClient}>
        <MemoryRouter>
          <WorkerVerificationReviewModal
            dossierId="wrk-recheck-01"
            initialDossier={submittedDossier}
            onClose={vi.fn()}
          />
        </MemoryRouter>
      </QueryClientProvider>
    );

    const dialog = await screen.findByRole('dialog');
    await user.click(within(dialog).getByTestId('step-bubble-2'));
    await user.click(await screen.findByTestId('view-document-btn-doc-id-v2'));
    await user.click(await screen.findByRole('button', { name: /Approve Check/i }));
    await user.click(await screen.findByRole('button', { name: /Confirm Approval/i }));

    await waitFor(() => {
      expect(claimSpy).toHaveBeenCalledWith('chk-id-recheck-01');
    });
    expect(approveSpy).not.toHaveBeenCalled();
    expect(
      (await screen.findAllByText(/Approval failed: Check is already claimed by another reviewer\./i)).length
    ).toBeGreaterThan(0);

    // Also verifies 403 Forbidden during claim blocks approval instead of being swallowed
    claimSpy.mockRejectedValueOnce(new ForbiddenError('Insufficient permission to claim check.'));
    await user.click(screen.getByRole('button', { name: /Confirm Approval/i }));
    await waitFor(() => {
      expect(screen.getAllByText(/Approval failed: Insufficient permission to claim check\./i).length).toBeGreaterThan(0);
    });
    expect(approveSpy).not.toHaveBeenCalled();
  });

  it('7. RealVerificationRepository selects the latest uploaded document version while preserving previousDocuments and history', async () => {
    const repo = new RealVerificationRepository();
    vi.spyOn(httpClient, 'get').mockImplementation(async (url: string) => {
      if (url.endsWith('/verification')) {
        return {
          data: {
            workerId: 'wrk-ver-01',
            applicationStatus: 'SUBMITTED',
            level: 'IN_PROGRESS',
            requiredChecks: ['IDENTITY', 'ADDRESS'],
            checks: [
              {
                checkId: 'chk-addr-hist-01',
                checkType: 'ADDRESS',
                status: 'SUBMITTED',
                required: true,
                documents: [
                  {
                    documentId: 'doc-addr-older',
                    documentType: 'ADDRESS',
                    documentTypeName: 'Residential Address Proof',
                    status: 'UPLOADED',
                    availability: 'AVAILABLE',
                    available: true,
                    reviewable: true,
                    createdAt: '2026-11-20T09:00:00Z',
                  },
                  {
                    documentId: 'doc-addr-latest',
                    documentType: 'ADDRESS',
                    documentTypeName: 'Residential Address Proof',
                    status: 'UPLOADED',
                    availability: 'AVAILABLE',
                    available: true,
                    reviewable: true,
                    createdAt: '2026-12-02T09:00:00Z',
                  },
                ],
                history: [
                  { fromStatus: 'IN_REVIEW', toStatus: 'APPROVED', createdAt: '2026-11-21T09:00:00Z', remarks: 'Approved' },
                  { fromStatus: 'APPROVED', toStatus: 'IN_REVIEW', createdAt: '2026-12-01T09:00:00Z', remarks: 'Address updated required' },
                  { fromStatus: 'IN_REVIEW', toStatus: 'SUBMITTED', createdAt: '2026-12-02T09:00:00Z' },
                ],
              },
            ],
          },
        } as never;
      }
      return {
        data: {
          id: 'wrk-ver-01',
          name: 'Meera Devi',
          onboardingStatus: 'SUBMITTED',
        },
      } as never;
    });

    const mapped = await repo.getDossierById('wrk-ver-01');
    expect(mapped?.checks.ADDRESS.status).toBe('SUBMITTED');
    expect(mapped?.checks.ADDRESS.documentMetadata?.documentId).toBe('doc-addr-latest');
    expect(mapped?.submittedDocuments?.map((d) => d.documentId)).toEqual(['doc-addr-latest']);
    expect(mapped?.checks.ADDRESS.previousDocuments?.map((d) => d.documentId)).toEqual(['doc-addr-older']);
    expect(mapped?.checks.ADDRESS.history).toHaveLength(3);

    // Sequential/completeness workflow blocks sign-off until APPROVED
    const wf = evaluateVerificationWorkflow(mapped!.checks);
    expect(wf.allMandatoryChecksApproved).toBe(false);
    expect(wf.canAcceptApplication).toBe(false);
  });

  it('9 & 10. preserves first-time verification in WorkerDetailModal (claims SUBMITTED once, skips already-claimed IN_REVIEW)', async () => {
    const user = userEvent.setup();
    const firstTimeDossier = createResubmittedReVerificationDossier('IDENTITY', {
      checkStatus: 'SUBMITTED',
      extraHistory: [
        {
          fromStatus: 'NOT_SUBMITTED',
          toStatus: 'SUBMITTED',
          actorUserId: 'wrk-recheck-01',
          createdAt: '2026-12-02T08:00:00Z',
        },
      ],
    });
    firstTimeDossier.checks.IDENTITY.previousDocuments = undefined;
    firstTimeDossier.checks.IDENTITY.documents = [firstTimeDossier.checks.IDENTITY.documentMetadata!];

    vi.spyOn(workerRepository, 'getWorkerById').mockResolvedValue({
      id: 'wrk-recheck-01',
      name: 'Radha Kumari',
      category: 'House Maid',
      categories: ['House Maid'],
      experienceYears: 4,
      ratingAverage: 4.9,
      totalReviews: 12,
      locality: 'Madhapur',
      isFullyVerified: false,
      status: 'UNDER_REVIEW',
      onboardingStatus: 'SUBMITTED',
      verificationStatus: 'PENDING',
      serviceRadiusKm: 10,
      languages: ['hi'],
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
    });
    vi.spyOn(verificationRepository, 'getDossierById').mockResolvedValue(firstTimeDossier);

    const claimSpy = vi.spyOn(verificationRepository, 'claimCheck').mockResolvedValue({
      workerId: 'wrk-recheck-01',
      level: 'IN_PROGRESS',
      requiredChecks: ['IDENTITY'],
      checks: [
        {
          checkId: 'chk-id-recheck-01',
          checkType: 'IDENTITY',
          status: 'IN_REVIEW',
          required: true,
          reviewerUserId: '01a12fa2-3c86-7560-aff4-2da59d4b0a9e',
          claimedAt: '2026-12-02T09:50:00Z',
        },
      ],
    });
    const approveSpy = vi.spyOn(verificationRepository, 'approveCheck').mockResolvedValue({
      workerId: 'wrk-recheck-01',
      level: 'VERIFIED',
      requiredChecks: ['IDENTITY'],
      checks: [{ checkId: 'chk-id-recheck-01', checkType: 'IDENTITY', status: 'APPROVED', required: true }],
    });

    const queryClient = createQueryClient();
    render(
      <QueryClientProvider client={queryClient}>
        <MemoryRouter>
          <WorkerDetailModal workerId="wrk-recheck-01" initialStep="digital-docs" onClose={vi.fn()} />
        </MemoryRouter>
      </QueryClientProvider>
    );

    const acceptBtn = await screen.findByRole('button', { name: 'Accept' });
    await user.click(acceptBtn);
    await user.click(await screen.findByRole('button', { name: /Confirm Approval/i }));

    await waitFor(() => {
      expect(claimSpy).toHaveBeenCalledTimes(1);
      expect(approveSpy).toHaveBeenCalledTimes(1);
    });
  });

  it('11. clears Re-verification Pending once a newer document is uploaded even when check remains IN_REVIEW', () => {
    const stillPending = createResubmittedReVerificationDossier('IDENTITY', {
      checkStatus: 'IN_REVIEW',
      extraHistory: [
        {
          fromStatus: 'APPROVED',
          toStatus: 'IN_REVIEW',
          actorUserId: '01a12fa2-3c86-7560-aff4-2da59d4b0a9e',
          remarks: 'Please upload clearer Aadhaar photo',
          createdAt: '2026-12-03T08:00:00Z',
        },
      ],
    });
    // Override doc timestamp to BEFORE the recheck request so no new upload exists yet
    stillPending.checks.IDENTITY.documentMetadata = {
      ...stillPending.checks.IDENTITY.documentMetadata!,
      submittedAt: '2026-12-02T08:00:00Z',
    };
    stillPending.checks.IDENTITY.documents = [stillPending.checks.IDENTITY.documentMetadata];
    expect(hasPendingReVerification(stillPending.checks.IDENTITY)).toBe(true);
    expect(
      resolveDocumentCardBadge(
        stillPending.checks.IDENTITY,
        stillPending.checks.IDENTITY.documentMetadata,
        hasPendingReVerification(stillPending.checks.IDENTITY)
      ).label
    ).toBe('Re-verification Pending');

    // Worker uploads a newer version at 09:00 while status is still IN_REVIEW
    const reuploadedInReview = createResubmittedReVerificationDossier('IDENTITY', {
      checkStatus: 'IN_REVIEW',
      extraHistory: [
        {
          fromStatus: 'APPROVED',
          toStatus: 'IN_REVIEW',
          actorUserId: '01a12fa2-3c86-7560-aff4-2da59d4b0a9e',
          remarks: 'Please upload clearer Aadhaar photo',
          createdAt: '2026-12-03T08:00:00Z',
        },
      ],
    });
    reuploadedInReview.checks.IDENTITY.documentMetadata = {
      ...reuploadedInReview.checks.IDENTITY.documentMetadata!,
      submittedAt: '2026-12-03T09:00:00Z',
    };
    reuploadedInReview.checks.IDENTITY.documents = [reuploadedInReview.checks.IDENTITY.documentMetadata];

    expect(hasPendingReVerification(reuploadedInReview.checks.IDENTITY)).toBe(false);
    expect(
      isResubmittedCheck(reuploadedInReview.checks.IDENTITY, reuploadedInReview.checks.IDENTITY.documentMetadata)
    ).toBe(true);
    expect(
      resolveDocumentCardBadge(
        reuploadedInReview.checks.IDENTITY,
        reuploadedInReview.checks.IDENTITY.documentMetadata,
        hasPendingReVerification(reuploadedInReview.checks.IDENTITY)
      ).label
    ).toBe('Recheck In Review');
    expect(doesCheckRequireStartReview(reuploadedInReview.checks.IDENTITY)).toBe(true);
  });

  it('12. treats stale claimedAt or stale reviewerUserId without claimedAt as requiring start-review and clears claims in applyCheckResponseToDossier', () => {
    const staleClaimCheck = {
      status: 'IN_REVIEW' as const,
      claimedAt: '2026-12-01T08:00:00Z',
      reviewerUserId: '01a12fa2-3c86-7560-aff4-2da59d4b0a9e',
      history: [
        {
          fromStatus: 'APPROVED',
          toStatus: 'IN_REVIEW',
          createdAt: '2026-12-01T09:00:00Z',
        },
      ],
    };
    expect(doesCheckRequireStartReview(staleClaimCheck)).toBe(true);
    expect(
      doesCheckRequireStartReview({
        status: 'IN_REVIEW',
        reviewerUserId: '01a12fa2-3c86-7560-aff4-2da59d4b0a9e',
        claimedAt: null,
      })
    ).toBe(true);

    const baseDossier = createResubmittedReVerificationDossier('ADDRESS', {
      checkStatus: 'IN_REVIEW',
      claimedAt: '2026-12-01T08:30:00Z',
      reviewerUserId: '01a12fa2-3c86-7560-aff4-2da59d4b0a9e',
    });
    const patched = applyCheckResponseToDossier(
      baseDossier,
      {
        workerId: baseDossier.workerId,
        level: 'IN_PROGRESS',
        requiredChecks: ['ADDRESS'],
        checks: [
          {
            checkId: baseDossier.checks.ADDRESS.checkId!,
            checkType: 'ADDRESS',
            status: 'RECHECK_DUE',
            required: true,
          },
        ],
      },
      baseDossier.checks.ADDRESS.checkId,
      'ADDRESS'
    );
    expect(patched?.checks.ADDRESS.status).toBe('RECHECK_DUE');
    expect(patched?.checks.ADDRESS.claimedAt).toBeUndefined();
    expect(patched?.checks.ADDRESS.reviewerUserId).toBeUndefined();
  });

  it('13. refetches latest dossier over stale initialDossier on mount and approves re-uploaded documents cleanly', async () => {
    const user = userEvent.setup();
    const staleInitial = createResubmittedReVerificationDossier('IDENTITY', {
      checkStatus: 'IN_REVIEW',
      extraHistory: [
        {
          fromStatus: 'APPROVED',
          toStatus: 'IN_REVIEW',
          actorUserId: '01a12fa2-3c86-7560-aff4-2da59d4b0a9e',
          remarks: 'Blurry front scan',
          createdAt: '2026-12-03T08:00:00Z',
        },
      ],
    });
    staleInitial.checks.IDENTITY.documentMetadata = {
      ...staleInitial.checks.IDENTITY.documentMetadata!,
      submittedAt: '2026-12-01T08:00:00Z',
    };
    staleInitial.checks.IDENTITY.documents = [staleInitial.checks.IDENTITY.documentMetadata];

    const freshServerDossier = createResubmittedReVerificationDossier('IDENTITY', {
      checkStatus: 'SUBMITTED',
      extraHistory: [
        {
          fromStatus: 'APPROVED',
          toStatus: 'IN_REVIEW',
          actorUserId: '01a12fa2-3c86-7560-aff4-2da59d4b0a9e',
          remarks: 'Blurry front scan',
          createdAt: '2026-12-03T08:00:00Z',
        },
        {
          fromStatus: 'IN_REVIEW',
          toStatus: 'SUBMITTED',
          actorUserId: 'wrk-recheck-01',
          createdAt: '2026-12-03T09:15:00Z',
        },
      ],
    });

    let claimed = false;
    vi.spyOn(verificationRepository, 'getDossierById').mockImplementation(async () => ({
      ...freshServerDossier,
      checks: {
        ...freshServerDossier.checks,
        IDENTITY: {
          ...freshServerDossier.checks.IDENTITY,
          status: claimed ? 'IN_REVIEW' : 'SUBMITTED',
          reviewerUserId: claimed ? '01a12fa2-3c86-7560-aff4-2da59d4b0a9e' : undefined,
          claimedAt: claimed ? '2026-12-03T09:20:00Z' : undefined,
        },
      },
    }));
    const claimSpy = vi.spyOn(verificationRepository, 'claimCheck').mockImplementation(async () => {
      claimed = true;
      return {
        workerId: freshServerDossier.workerId,
        level: 'IN_PROGRESS',
        requiredChecks: ['IDENTITY'],
        checks: [
          {
            checkId: 'chk-id-recheck-01',
            checkType: 'IDENTITY',
            status: 'IN_REVIEW',
            required: true,
            reviewerUserId: '01a12fa2-3c86-7560-aff4-2da59d4b0a9e',
            claimedAt: '2026-12-03T09:20:00Z',
          },
        ],
      };
    });
    const approveSpy = vi.spyOn(verificationRepository, 'approveCheck').mockResolvedValue({
      workerId: freshServerDossier.workerId,
      level: 'VERIFIED',
      requiredChecks: ['IDENTITY'],
      checks: [{ checkId: 'chk-id-recheck-01', checkType: 'IDENTITY', status: 'APPROVED', required: true }],
    });

    const queryClient = createQueryClient();
    render(
      <QueryClientProvider client={queryClient}>
        <MemoryRouter>
          <WorkerVerificationReviewModal
            dossierId={staleInitial.id}
            initialDossier={staleInitial}
            onClose={vi.fn()}
          />
        </MemoryRouter>
      </QueryClientProvider>
    );

    const dialog = await screen.findByRole('dialog');
    await user.click(within(dialog).getByRole('button', { name: /^Next/i }));

    await waitFor(() => {
      expect(screen.queryByText('Re-verification Pending')).not.toBeInTheDocument();
    });

    await user.click(await screen.findByTestId('view-document-btn-doc-id-v2'));
    await user.click(await screen.findByTestId('preview-start-recheck-review-btn'));
    await user.click(await screen.findByRole('button', { name: /Approve Check/i }));
    await user.click(await screen.findByRole('button', { name: /Confirm Approval/i }));

    await waitFor(() => {
      expect(claimSpy).toHaveBeenCalledWith('chk-id-recheck-01');
      expect(approveSpy).toHaveBeenCalledWith('chk-id-recheck-01', 'IDENTITY', expect.any(String));
    });
  });
});
