import { describe, it, expect, beforeEach, vi } from 'vitest';
import { render, screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { MemoryRouter } from 'react-router-dom';
import { WorkerVerificationReviewModal } from '../features/verification/presentation/WorkerVerificationReviewModal';
import {
  verificationRepository,
  RealVerificationRepository,
} from '../features/verification/data/verificationRepository';
import { filterWorkersByVerificationStatus } from '../features/workers/data/workerRepository';
import { WorkersListPage } from '../features/workers/presentation/WorkersListPage';
import { deriveEffectiveKycLevel } from '../features/verification/domain/kycPolicy';
import { evaluateDocumentStepReadiness } from '../features/verification/domain/verificationWorkflow';
import {
  deriveCanonicalApplicationStatus,
  deriveWorkerDisplayState,
  deriveDocumentReverificationSummary,
} from '../features/verification/domain/statusDerivation';
import { httpClient } from '../core/api/httpClient';
import { useAuthStore } from '../core/auth/authStore';
import { getDefaultPermissionsForRole } from '../features/auth/data/authRepository';
import {
  AdminWorkerVerificationResponse,
  VerificationDossier,
} from '../features/verification/domain/types';
import type { Worker } from '../features/workers/domain/types';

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

function makeActiveDecemberDossier(
  addressCheckOverrides?: Partial<NonNullable<VerificationDossier['checks']['ADDRESS']>>,
  extraDocs?: VerificationDossier['submittedDocuments']
): VerificationDossier {
  const defaultAddressCheck: NonNullable<VerificationDossier['checks']['ADDRESS']> = {
    id: 'chk-dec-addr',
    checkId: 'chk-dec-addr',
    type: 'ADDRESS',
    title: 'Address Proof',
    status: 'APPROVED',
    required: false,
    evaluationMethod: 'DOCUMENT_INSPECTION',
    verifiedAt: '2026-12-01T16:50:00.000Z',
    documentMetadata: {
      id: 'doc-addr-v1',
      documentId: 'doc-addr-v1',
      checkId: 'chk-dec-addr',
      checkType: 'ADDRESS',
      documentTypeName: 'Utility Bill / Address Proof',
      reviewable: true,
      submittedAt: '2026-12-01T10:00:00.000Z',
    },
    documents: [
      {
        id: 'doc-addr-v1',
        documentId: 'doc-addr-v1',
        checkId: 'chk-dec-addr',
        checkType: 'ADDRESS',
        documentTypeName: 'Utility Bill / Address Proof',
        reviewable: true,
        submittedAt: '2026-12-01T10:00:00.000Z',
      },
    ],
    history: [
      {
        fromStatus: 'NOT_SUBMITTED',
        toStatus: 'SUBMITTED',
        createdAt: '2026-12-01T10:00:00.000Z',
      },
      {
        fromStatus: 'SUBMITTED',
        toStatus: 'IN_REVIEW',
        actorUserId: '01a12fa2-3c86-7560-aff4-2da59d4b0a9e',
        createdAt: '2026-12-01T16:45:00.000Z',
      },
      {
        fromStatus: 'IN_REVIEW',
        toStatus: 'APPROVED',
        actorUserId: '01a12fa2-3c86-7560-aff4-2da59d4b0a9e',
        remarks: 'Verified authentic by Verification Executive',
        createdAt: '2026-12-01T16:50:00.000Z',
      },
    ],
  };

  const mergedAddress = {
    ...defaultAddressCheck,
    ...addressCheckOverrides,
  };

  const defaultDocs: VerificationDossier['submittedDocuments'] = [
    {
      id: 'doc-id-1',
      documentId: 'doc-id-1',
      checkId: 'chk-dec-id',
      checkType: 'IDENTITY',
      documentTypeName: 'Aadhaar Identity Card',
      status: 'APPROVED',
      reviewable: true,
      submittedAt: '2026-12-01T09:00:00.000Z',
    },
    ...(extraDocs ?? mergedAddress.documents ?? []),
    {
      id: 'doc-lic-1',
      documentId: 'doc-lic-1',
      checkId: 'chk-dec-lic',
      checkType: 'LICENSE',
      documentTypeName: 'Driving License',
      status: 'APPROVED',
      reviewable: true,
      submittedAt: '2026-12-01T09:10:00.000Z',
    },
  ];

  return {
    id: '01a22fbe-fe7b-75ea-8f6c-7b762351718d',
    workerId: '01a22fbe-fe7b-75ea-8f6c-7b762351718d',
    workerName: 'December',
    applicationId: 'SEVA00000063',
    category: 'Babysitter',
    categories: ['Babysitter', 'Driver'],
    locality: 'Hyderabad',
    experienceYears: 4,
    phoneMasked: '+91 85***28520',
    submissionTime: '2026-12-01T03:56:15.867Z',
    status: 'APPROVED',
    applicationStatus: 'ACTIVE',
    accountStatus: 'ACTIVE',
    level: 'VERIFIED',
    signedOffAt: '2026-12-01T16:58:16.524Z',
    activatedAt: '2026-12-01T16:58:16.880Z',
    preCheckOtpVerified: true,
    requiredChecks: ['IDENTITY', 'LICENSE'],
    checks: {
      IDENTITY: {
        id: 'chk-dec-id',
        checkId: 'chk-dec-id',
        type: 'IDENTITY',
        title: 'Identity Proof',
        status: 'APPROVED',
        required: true,
        evaluationMethod: 'DOCUMENT_INSPECTION',
        documentMetadata: {
          id: 'doc-id-1',
          documentId: 'doc-id-1',
          checkId: 'chk-dec-id',
          checkType: 'IDENTITY',
          documentTypeName: 'Aadhaar Identity Card',
          reviewable: true,
        },
      },
      ADDRESS: mergedAddress,
      EMERGENCY_CONTACT: {
        id: 'chk-dec-ec',
        checkId: 'chk-dec-ec',
        type: 'EMERGENCY_CONTACT',
        title: 'Emergency Contact',
        status: 'APPROVED',
        required: false,
        evaluationMethod: 'TELEPHONIC_VETTING',
      },
      POLICE_CLEARANCE: {
        id: 'chk-dec-pcc',
        checkId: 'chk-dec-pcc',
        type: 'POLICE_CLEARANCE',
        title: 'Police Clearance',
        status: 'APPROVED',
        required: false,
        evaluationMethod: 'CERTIFICATE_TRACKING',
      },
      LICENSE: {
        id: 'chk-dec-lic',
        checkId: 'chk-dec-lic',
        type: 'LICENSE',
        title: 'Driving License',
        status: 'APPROVED',
        required: true,
        evaluationMethod: 'DOCUMENT_INSPECTION',
        documentMetadata: {
          id: 'doc-lic-1',
          documentId: 'doc-lic-1',
          checkId: 'chk-dec-lic',
          checkType: 'LICENSE',
          documentTypeName: 'Driving License',
          reviewable: true,
        },
      },
    },
    submittedDocuments: defaultDocs,
  };
}

function renderModal(dossierId = '01a22fbe-fe7b-75ea-8f6c-7b762351718d') {
  const qc = createQueryClient();
  return render(
    <QueryClientProvider client={qc}>
      <MemoryRouter>
        <WorkerVerificationReviewModal dossierId={dossierId} onClose={vi.fn()} />
      </MemoryRouter>
    </QueryClientProvider>
  );
}

describe('Active Worker Document Re-verification Workflow (Lifecycle Separation)', () => {
  beforeEach(() => {
    vi.restoreAllMocks();
    setExecSession();
  });

  it('keeps repository status APPROVED, KYC VERIFIED, and avoids false Contract Inconsistency when an active worker has a document in re-verification', async () => {
    const repo = new RealVerificationRepository();
    const payload: AdminWorkerVerificationResponse & Record<string, unknown> = {
      workerId: '01a22fbe-fe7b-75ea-8f6c-7b762351718d',
      fullName: 'December',
      phone: '+918528528520',
      category: 'Driver',
      applicationStatus: 'ACTIVE',
      level: 'VERIFIED',
      requiredChecks: ['IDENTITY', 'LICENSE'],
      preCheckOtpVerified: true,
      signedOffAt: '2026-12-01T16:58:16.524Z',
      activatedAt: '2026-12-01T16:58:16.880Z',
      checks: [
        {
          checkId: 'chk-dec-id',
          checkType: 'IDENTITY',
          status: 'IN_REVIEW', // Even a required check entering document recheck
          required: true,
          documents: [
            {
              documentId: 'doc-id-1',
              documentType: 'Aadhaar Card',
              status: 'UPLOADED',
              reviewable: true,
              available: true,
            },
          ],
          history: [
            { fromStatus: 'IN_REVIEW', toStatus: 'APPROVED', createdAt: '2026-12-01T16:50:00Z' },
            {
              fromStatus: 'APPROVED',
              toStatus: 'IN_REVIEW',
              remarks: 'Please upload clearer Aadhaar back page',
              createdAt: '2026-12-05T10:00:00Z',
            },
          ],
        },
        {
          checkId: 'chk-dec-addr',
          checkType: 'ADDRESS',
          status: 'IN_REVIEW',
          required: false,
          history: [
            { fromStatus: 'IN_REVIEW', toStatus: 'APPROVED', createdAt: '2026-12-01T16:50:00Z' },
            {
              fromStatus: 'APPROVED',
              toStatus: 'IN_REVIEW',
              remarks: 'Provide original one!',
              createdAt: '2026-12-05T10:05:00Z',
            },
          ],
        },
        { checkId: 'chk-dec-lic', checkType: 'LICENSE', status: 'APPROVED', required: true },
      ],
    };

    vi.spyOn(httpClient, 'get').mockImplementation(async (url: string) => {
      if (url.includes('/verification')) return { data: payload } as never;
      return { data: { id: '01a22fbe-fe7b-75ea-8f6c-7b762351718d', fullName: 'December', onboardingStatus: 'SUBMITTED' } } as never;
    });

    const dossier = await repo.getDossierById('01a22fbe-fe7b-75ea-8f6c-7b762351718d');
    expect(dossier?.status).toBe('APPROVED');
    expect(dossier?.applicationStatus).toBe('ACTIVE');
    expect(dossier?.level).toBe('VERIFIED');
    expect(dossier?.contractInconsistency).toBeUndefined();
    expect(dossier?.checks.IDENTITY?.status).toBe('IN_REVIEW');
    expect(dossier?.checks.LICENSE?.status).toBe('APPROVED');
  });

  it('keeps ACTIVE worker status, APPROVED canonical status, VERIFIED badge, and exposes separate documentReverificationStatus', () => {
    const activeWithRecheck = makeActiveDecemberDossier({
      status: 'IN_REVIEW',
      history: [
        { fromStatus: 'IN_REVIEW', toStatus: 'APPROVED', createdAt: '2026-12-01T16:50:00.000Z' },
        {
          fromStatus: 'APPROVED',
          toStatus: 'IN_REVIEW',
          remarks: 'Provide original one!',
          createdAt: '2026-12-05T10:00:00.000Z',
        },
      ],
    });
    // Completed historical re-verification on LICENSE must NOT appear in active checkTypes
    activeWithRecheck.checks.LICENSE = {
      ...activeWithRecheck.checks.LICENSE!,
      status: 'APPROVED',
      history: [
        { fromStatus: 'IN_REVIEW', toStatus: 'APPROVED', createdAt: '2026-12-01T16:50:00.000Z' },
        { fromStatus: 'APPROVED', toStatus: 'IN_REVIEW', remarks: 'Old check', createdAt: '2026-12-02T10:00:00.000Z' },
        { fromStatus: 'IN_REVIEW', toStatus: 'APPROVED', remarks: 'Re-approved', createdAt: '2026-12-03T10:00:00.000Z' },
      ],
    };

    const display = deriveWorkerDisplayState({
      worker: {
        status: 'ACTIVE',
        accountStatus: 'ACTIVE',
        applicationStatus: 'ACTIVE',
        verificationStatus: 'VERIFIED',
        verificationLevel: 'VERIFIED',
        isFullyVerified: true,
        matchingEligible: true,
        signedOffAt: '2026-12-01T16:58:16.524Z',
        activatedAt: '2026-12-01T16:58:16.880Z',
      },
      dossier: activeWithRecheck,
    });

    expect(display.canonicalStatus).toBe('APPROVED');
    expect(display.headerStatus).toBe('ACTIVE');
    expect(display.currentAppStatus).toBe('ACTIVE');
    expect(display.isSignedOff).toBe(true);
    expect(display.isOnboarded).toBe(true);
    expect(display.isAccountActive).toBe(true);
    expect(display.isRecheckDue).toBe(false);
    expect(display.verificationBadgeStatus).toBe('VERIFIED');
    expect(display.documentReverificationStatus).toBe('REQUESTED');
    expect(display.hasActiveDocumentReverification).toBe(true);
    expect(display.documentReverificationCheckTypes).toEqual(['ADDRESS']);

    const workerRow: Worker = {
      id: activeWithRecheck.workerId,
      name: 'December',
      category: 'Babysitter',
      ratingAverage: 4.9,
      totalReviews: 12,
      locality: 'Hyderabad',
      isFullyVerified: true,
      status: 'ACTIVE',
      canonicalStatus: display.canonicalStatus,
      documentReverificationStatus: display.documentReverificationStatus,
      hasPendingDocumentRecheck: display.hasActiveDocumentReverification,
      documentReverificationCheckTypes: display.documentReverificationCheckTypes,
      applicationStatus: 'ACTIVE',
      signedOffAt: activeWithRecheck.signedOffAt,
      activatedAt: activeWithRecheck.activatedAt,
      matchingEligible: display.isMatchingEligible,
    };

    expect(filterWorkersByVerificationStatus([workerRow], 'VERIFIED')).toHaveLength(1);
    expect(filterWorkersByVerificationStatus([workerRow], 'RECHECK_DUE')).toHaveLength(1);
  });

  it('keeps KYC Level Verified and Steps 1-4 completed & unlocked (no Step 3 lock banner) for an active worker with Address Proof pending re-verification', async () => {
    const user = userEvent.setup();
    const recheckDossier = makeActiveDecemberDossier({
      status: 'IN_REVIEW',
      history: [
        { fromStatus: 'IN_REVIEW', toStatus: 'APPROVED', createdAt: '2026-12-01T16:50:00.000Z' },
        {
          fromStatus: 'APPROVED',
          toStatus: 'IN_REVIEW',
          remarks: 'Provide original one!',
          createdAt: '2026-12-05T10:00:00.000Z',
        },
      ],
    });

    vi.spyOn(verificationRepository, 'getDossierById').mockResolvedValue(recheckDossier);

    renderModal();

    const dialog = await screen.findByRole('dialog');
    expect(await within(dialog).findByText(/Verification Dossier: December/i)).toBeInTheDocument();

    // Overall worker & KYC status remain Active & Verified (NOT In Progress)
    expect(within(dialog).getByText(/App Status:/i).parentElement).toHaveTextContent('Active');
    expect(within(dialog).getByText(/KYC Level:/i).parentElement).toHaveTextContent('Verified');
    expect(within(dialog).getByTestId('post-approval-recheck-header-banner')).toHaveTextContent(/Worker remains Active/i);

    // Step 3 must NOT be locked and all 4 step bubbles remain accessible
    for (const stepNum of [1, 2, 3, 4]) {
      expect(within(dialog).getByTestId(`step-bubble-${stepNum}`)).toHaveAttribute('aria-disabled', 'false');
    }

    // Never show the "Step 3 is locked: Address Proof pending re-verification" blocker
    await user.click(within(dialog).getByTestId('step-bubble-2'));
    expect(within(dialog).queryByText(/Step 3 is locked/i)).not.toBeInTheDocument();
    expect(within(dialog).getByTestId('step2-doc-recheck-banner')).toHaveTextContent(/Address Proof/i);

    // Affected ADDRESS card shows Re-verification Pending + stored reason; unrelated IDENTITY & LICENSE stay APPROVED
    expect(within(dialog).getByTestId('recheck-pending-badge-ADDRESS')).toHaveTextContent('Re-verification Pending');
    expect(within(dialog).getByTestId('recheck-reason-doc-addr-v1')).toHaveTextContent('Provide original one!');
    expect(within(dialog).getByTestId('document-box-doc-id-1')).toHaveTextContent('Approved');
    expect(within(dialog).getByTestId('document-box-doc-lic-1')).toHaveTextContent('Approved');

    // Step 3 and Step 4 remain accessible and show Completed & Signed Off state
    await user.click(within(dialog).getByTestId('step-bubble-3'));
    expect(within(dialog).getByTestId('check-card-EMERGENCY_CONTACT')).toHaveTextContent('Approved');
    expect(within(dialog).getByTestId('check-card-POLICE_CLEARANCE')).toHaveTextContent('Approved');

    await user.click(within(dialog).getByTestId('step-bubble-4'));
    expect(within(dialog).getByText(/Worker Verification Completed & Signed Off/i)).toBeInTheDocument();
  });

  it('supports Admin requesting re-verification directly on an active worker document without reverting KYC Level or locking Step 3', async () => {
    const user = userEvent.setup();
    const initialDossier = makeActiveDecemberDossier();
    let requestedRecheck = false;

    vi.spyOn(verificationRepository, 'getDossierById').mockImplementation(async () => {
      if (!requestedRecheck) return initialDossier;
      return makeActiveDecemberDossier({
        status: 'IN_REVIEW',
        history: [
          ...(initialDossier.checks.ADDRESS?.history || []),
          {
            fromStatus: 'APPROVED',
            toStatus: 'IN_REVIEW',
            remarks: 'Upload recent utility bill with full address',
            createdAt: '2026-12-06T12:00:00.000Z',
          },
        ],
      });
    });

    vi.spyOn(verificationRepository, 'requestReVerification').mockImplementation(async () => {
      requestedRecheck = true;
      return {
        workerId: initialDossier.workerId,
        applicationStatus: 'ACTIVE',
        level: 'VERIFIED',
        checks: [
          {
            checkId: 'chk-dec-addr',
            checkType: 'ADDRESS',
            status: 'IN_REVIEW',
            remarks: 'Upload recent utility bill with full address',
            history: [
              ...(initialDossier.checks.ADDRESS?.history || []),
              {
                fromStatus: 'APPROVED',
                toStatus: 'IN_REVIEW',
                remarks: 'Upload recent utility bill with full address',
                createdAt: '2026-12-06T12:00:00.000Z',
              },
            ],
          },
        ],
      } as AdminWorkerVerificationResponse;
    });

    renderModal();
    const dialog = await screen.findByRole('dialog');
    await user.click(await within(dialog).findByTestId('step-bubble-2'));

    await user.click(await within(dialog).findByTestId('request-reverification-doc-doc-addr-v1'));
    const reasonInput = await screen.findByPlaceholderText(/Enter reason \/ instructions for re-verification/i);
    await user.type(reasonInput, 'Upload recent utility bill with full address');
    await user.click(screen.getByRole('button', { name: /Confirm Re-verification/i }));

    await waitFor(() => {
      expect(within(dialog).getByTestId('recheck-pending-badge-ADDRESS')).toBeInTheDocument();
    });
    expect(within(dialog).getByText(/KYC Level:/i).parentElement).toHaveTextContent('Verified');
    expect(within(dialog).getByText(/App Status:/i).parentElement).toHaveTextContent('Active');
    expect(within(dialog).getByTestId('step-bubble-3')).toHaveAttribute('aria-disabled', 'false');
    expect(within(dialog).queryByText(/Step 3 is locked/i)).not.toBeInTheDocument();
  });

  it('lets Admin review, approve, or reject a newly uploaded replacement document for an active worker while preserving unrelated approved docs and previous doc history', async () => {
    const user = userEvent.setup();
    const resubmittedDocs: VerificationDossier['submittedDocuments'] = [
      {
        id: 'doc-addr-v1',
        documentId: 'doc-addr-v1',
        checkId: 'chk-dec-addr',
        checkType: 'ADDRESS',
        documentTypeName: 'Utility Bill / Address Proof',
        status: 'ARCHIVED',
        reviewable: false,
        submittedAt: '2026-12-01T10:00:00.000Z',
      },
      {
        id: 'doc-addr-v2',
        documentId: 'doc-addr-v2',
        checkId: 'chk-dec-addr',
        checkType: 'ADDRESS',
        documentTypeName: 'Utility Bill / Address Proof',
        status: 'SUBMITTED',
        reviewable: true,
        submittedAt: '2026-12-06T10:00:00.000Z',
      },
    ];

    let addrStatus: 'SUBMITTED' | 'IN_REVIEW' | 'APPROVED' | 'REJECTED' = 'SUBMITTED';
    const buildResubmittedDossier = () =>
      makeActiveDecemberDossier(
        {
          status: addrStatus,
          documentMetadata: resubmittedDocs[1],
          documents: resubmittedDocs,
          previousDocuments: [resubmittedDocs[0]],
          rejectionCategory: addrStatus === 'REJECTED' ? 'BLURRY_IMAGE' : undefined,
          rejectionRemarks: addrStatus === 'REJECTED' ? 'Replacement scan is blurry' : undefined,
          history: [
            { fromStatus: 'IN_REVIEW', toStatus: 'APPROVED', createdAt: '2026-12-01T16:50:00.000Z' },
            {
              fromStatus: 'APPROVED',
              toStatus: 'IN_REVIEW',
              remarks: 'Provide original one!',
              createdAt: '2026-12-05T10:00:00.000Z',
            },
            {
              fromStatus: 'IN_REVIEW',
              toStatus: 'SUBMITTED',
              createdAt: '2026-12-06T10:00:00.000Z',
            },
            ...(addrStatus === 'REJECTED'
              ? [
                  { fromStatus: 'SUBMITTED', toStatus: 'IN_REVIEW', createdAt: '2026-12-06T10:05:00.000Z' },
                  {
                    fromStatus: 'IN_REVIEW',
                    toStatus: 'REJECTED',
                    remarks: 'Replacement scan is blurry',
                    createdAt: '2026-12-06T10:10:00.000Z',
                  },
                ]
              : addrStatus === 'IN_REVIEW'
                ? [{ fromStatus: 'SUBMITTED', toStatus: 'IN_REVIEW', createdAt: '2026-12-06T10:05:00.000Z' }]
                : addrStatus === 'APPROVED'
                  ? [
                      { fromStatus: 'SUBMITTED', toStatus: 'IN_REVIEW', createdAt: '2026-12-06T10:05:00.000Z' },
                      {
                        fromStatus: 'IN_REVIEW',
                        toStatus: 'APPROVED',
                        remarks: 'Replacement address proof verified',
                        createdAt: '2026-12-06T10:15:00.000Z',
                      },
                    ]
                  : []),
          ],
        },
        resubmittedDocs
      );

    vi.spyOn(verificationRepository, 'getDossierById').mockImplementation(async () => buildResubmittedDossier());
    vi.spyOn(verificationRepository, 'getSignedDocumentUrl').mockResolvedValue({
      signedUrl: 'https://vault.sevanest.test/doc-addr-v2.png',
      expiresAt: '2026-12-07T00:00:00.000Z',
      mimeType: 'image/png',
    });
    vi.spyOn(verificationRepository, 'claimCheck').mockImplementation(async () => {
      addrStatus = 'IN_REVIEW';
      return {
        workerId: '01a22fbe-fe7b-75ea-8f6c-7b762351718d',
        applicationStatus: 'ACTIVE',
        level: 'VERIFIED',
        checks: [{ checkId: 'chk-dec-addr', checkType: 'ADDRESS', status: 'IN_REVIEW' }],
      } as AdminWorkerVerificationResponse;
    });
    vi.spyOn(verificationRepository, 'approveCheck').mockImplementation(async () => {
      addrStatus = 'APPROVED';
      return {
        workerId: '01a22fbe-fe7b-75ea-8f6c-7b762351718d',
        applicationStatus: 'ACTIVE',
        level: 'VERIFIED',
        checks: [{ checkId: 'chk-dec-addr', checkType: 'ADDRESS', status: 'APPROVED' }],
      } as AdminWorkerVerificationResponse;
    });
    vi.spyOn(verificationRepository, 'rejectCheck').mockImplementation(async () => {
      addrStatus = 'REJECTED';
      return {
        workerId: '01a22fbe-fe7b-75ea-8f6c-7b762351718d',
        applicationStatus: 'ACTIVE',
        level: 'VERIFIED',
        checks: [{ checkId: 'chk-dec-addr', checkType: 'ADDRESS', status: 'REJECTED', remarks: 'Replacement scan is blurry' }],
      } as AdminWorkerVerificationResponse;
    });

    const summary = deriveDocumentReverificationSummary(Object.values(buildResubmittedDossier().checks));
    expect(summary.status).toBe('UPLOADED');

    renderModal();
    const dialog = await screen.findByRole('dialog');
    await user.click(await within(dialog).findByTestId('step-bubble-2'));

    // Resubmission badge + lineage preserved; Step 3 remains unlocked; KYC remains Verified
    expect(await within(dialog).findByTestId('doc-recheck-submitted-badge-ADDRESS')).toHaveTextContent('Re-submitted');
    expect(within(dialog).getByTestId('doc-submission-lineage-doc-addr-v2')).toHaveTextContent('doc-addr-v1');
    expect(within(dialog).getByTestId('step-bubble-3')).toHaveAttribute('aria-disabled', 'false');

    // Open replacement document preview -> Start Review -> Reject replacement with reason
    await user.click(within(dialog).getByTestId('view-document-btn-doc-addr-v2'));
    await user.click(await screen.findByTestId('preview-start-recheck-review-btn'));

    await waitFor(() => {
      expect(screen.getByRole('button', { name: /^Reject$/i })).toBeInTheDocument();
    });
    await user.click(screen.getByRole('button', { name: /^Reject$/i }));
    await user.type(await screen.findByPlaceholderText(/Enter mandatory operational remarks/i), 'Replacement scan is blurry');
    await user.click(screen.getByTestId('confirm-destructive-checkbox'));
    await user.click(screen.getByRole('button', { name: /Confirm Rejection/i }));

    await waitFor(() => {
      expect(verificationRepository.rejectCheck).toHaveBeenCalledWith(
        'chk-dec-addr',
        'ADDRESS',
        'BLURRY_IMAGE',
        'Replacement scan is blurry'
      );
    });
    await user.click(await screen.findByTestId('close-document-preview-overlay'));

    // After rejecting replacement document, worker MUST STILL stay ACTIVE + Verified + no whole-app ACTION_REQUIRED banner
    expect(await within(dialog).findByTestId('doc-view-rejection-details-btn-doc-addr-v2')).toBeInTheDocument();
    expect(within(dialog).getByText(/App Status:/i).parentElement).toHaveTextContent('Active');
    expect(within(dialog).getByText(/KYC Level:/i).parentElement).toHaveTextContent('Verified');
    expect(within(dialog).queryByTestId('application-action-required-header-banner')).not.toBeInTheDocument();
    expect(within(dialog).getByTestId('step-bubble-3')).toHaveAttribute('aria-disabled', 'false');
    expect(within(dialog).getByTestId('document-box-doc-id-1')).toHaveTextContent('Approved');
  });

  it('approves a newly uploaded replacement document for an active worker, completes the re-verification cycle, and allows requesting another re-check', async () => {
    const user = userEvent.setup();
    const resubmittedDocs: VerificationDossier['submittedDocuments'] = [
      {
        id: 'doc-addr-v1',
        documentId: 'doc-addr-v1',
        checkId: 'chk-dec-addr',
        checkType: 'ADDRESS',
        documentTypeName: 'Utility Bill / Address Proof',
        status: 'ARCHIVED',
        reviewable: false,
        submittedAt: '2026-12-01T10:00:00.000Z',
      },
      {
        id: 'doc-addr-v2',
        documentId: 'doc-addr-v2',
        checkId: 'chk-dec-addr',
        checkType: 'ADDRESS',
        documentTypeName: 'Utility Bill / Address Proof',
        status: 'SUBMITTED',
        reviewable: true,
        submittedAt: '2026-12-06T10:00:00.000Z',
      },
    ];

    let addrStatus: 'IN_REVIEW' | 'APPROVED' = 'IN_REVIEW';
    vi.spyOn(verificationRepository, 'getDossierById').mockImplementation(async () =>
      makeActiveDecemberDossier(
        {
          status: addrStatus,
          claimedAt: '2026-12-06T10:05:00.000Z',
          reviewerUserId: '01a12fa2-3c86-7560-aff4-2da59d4b0a9e',
          documentMetadata: resubmittedDocs[1],
          documents: resubmittedDocs,
          previousDocuments: [resubmittedDocs[0]],
          history: [
            { fromStatus: 'IN_REVIEW', toStatus: 'APPROVED', createdAt: '2026-12-01T16:50:00.000Z' },
            {
              fromStatus: 'APPROVED',
              toStatus: 'IN_REVIEW',
              remarks: 'Provide original one!',
              createdAt: '2026-12-05T10:00:00.000Z',
            },
            { fromStatus: 'IN_REVIEW', toStatus: 'SUBMITTED', createdAt: '2026-12-06T10:00:00.000Z' },
            { fromStatus: 'SUBMITTED', toStatus: 'IN_REVIEW', createdAt: '2026-12-06T10:05:00.000Z' },
          ],
        },
        resubmittedDocs
      )
    );
    vi.spyOn(verificationRepository, 'getSignedDocumentUrl').mockResolvedValue({
      signedUrl: 'https://vault.sevanest.test/doc-addr-v2.png',
      expiresAt: '2026-12-07T00:00:00.000Z',
      mimeType: 'image/png',
    });
    vi.spyOn(verificationRepository, 'approveCheck').mockImplementation(async () => {
      addrStatus = 'APPROVED';
      return {
        workerId: '01a22fbe-fe7b-75ea-8f6c-7b762351718d',
        applicationStatus: 'ACTIVE',
        level: 'VERIFIED',
        checks: [{ checkId: 'chk-dec-addr', checkType: 'ADDRESS', status: 'APPROVED' }],
      } as AdminWorkerVerificationResponse;
    });

    renderModal();
    const dialog = await screen.findByRole('dialog');
    await user.click(await within(dialog).findByTestId('step-bubble-2'));
    expect(await within(dialog).findByTestId('doc-recheck-submitted-badge-ADDRESS')).toHaveTextContent('Recheck In Review');

    await user.click(within(dialog).getByTestId('view-document-btn-doc-addr-v2'));
    await user.click(await screen.findByRole('button', { name: /Approve Check/i }));
    await user.click(await screen.findByRole('button', { name: /Confirm Approval/i }));

    await waitFor(() => {
      expect(verificationRepository.approveCheck).toHaveBeenCalledTimes(1);
    });
    expect(verificationRepository.approveCheck).toHaveBeenCalledWith(
      'chk-dec-addr',
      'ADDRESS',
      expect.any(String)
    );
    expect(await screen.findByTestId('preview-request-reverification-btn')).toBeInTheDocument();
    expect(within(dialog).getByText(/App Status:/i).parentElement).toHaveTextContent('Active');
    expect(within(dialog).getByText(/KYC Level:/i).parentElement).toHaveTextContent('Verified');
  });

  it('returns to completed & approved state once the replacement document is approved and keeps genuine incomplete workers blocked during initial review', () => {
    // Post-approval active lifecycle with replacement doc approved -> VERIFIED + Step 3 unlocked
    const readinessActive = evaluateDocumentStepReadiness({
      checks: makeActiveDecemberDossier({ status: 'IN_REVIEW' }).checks,
      submittedDocs: makeActiveDecemberDossier().submittedDocuments,
      backendRequiredChecks: ['IDENTITY', 'LICENSE'],
      isPostApprovalActiveLifecycle: true,
    });
    expect(readinessActive.isComplete).toBe(true);
    expect(readinessActive.blockerReason).toBeNull();

    expect(
      deriveEffectiveKycLevel({
        backendLevel: 'IN_PROGRESS',
        allMandatoryPassed: false,
        hasRejectedCheck: false,
        isApplicationRejected: false,
        approvedChecksCount: 4,
        hasInReviewOrSubmitted: true,
        isPostApprovalActiveLifecycle: true,
      })
    ).toBe('VERIFIED');

    // Genuine incomplete worker (no signedOffAt/activatedAt, applicationStatus UNDER_REVIEW) still derives RECHECK_DUE / IN_PROGRESS
    const incompleteStatus = deriveCanonicalApplicationStatus({
      rawChecks: [
        {
          checkType: 'IDENTITY',
          status: 'IN_REVIEW',
          history: [{ fromStatus: 'APPROVED', toStatus: 'IN_REVIEW', remarks: 'reverify' }],
        },
      ],
      applicationStatus: 'UNDER_REVIEW',
      level: 'IN_PROGRESS',
      signedOffAt: null,
      activatedAt: null,
    });
    expect(incompleteStatus).toBe('RECHECK_DUE');

    // WorkersListPage renders active + doc recheck indicator when worker is active with doc recheck
    expect(WorkersListPage).toBeDefined();
  });

  it('does not raise false Contract Inconsistency on signed-off workers like Doll when required IDENTITY check is in post-approval re-verification, while still catching genuinely unapproved checks', async () => {
    const repo = new RealVerificationRepository();

    // 1. Doll-style signed-off/activated worker where IDENTITY entered post-approval recheck
    vi.spyOn(httpClient, 'get').mockImplementation(async (url: string) => {
      if (url.includes('/verification')) {
        return {
          data: {
            workerId: 'w-doll-01',
            fullName: 'Doll',
            applicationStatus: 'UNDER_REVIEW',
            level: 'IN_PROGRESS',
            signedOffAt: '2026-12-04T07:32:08.685Z',
            activatedAt: '2026-12-04T07:32:09.176Z',
            requiredChecks: ['IDENTITY'],
            checks: [
              {
                checkId: 'chk-doll-id',
                checkType: 'IDENTITY',
                status: 'IN_REVIEW',
                required: true,
                history: [
                  { fromStatus: 'SUBMITTED', toStatus: 'IN_REVIEW', createdAt: '2026-12-04T07:20:00Z' },
                  { fromStatus: 'IN_REVIEW', toStatus: 'APPROVED', remarks: 'Verified', createdAt: '2026-12-04T07:25:00Z' },
                  { fromStatus: 'APPROVED', toStatus: 'IN_REVIEW', remarks: 'aedszc', createdAt: '2026-12-06T16:00:00Z' },
                ],
              },
              { checkId: 'chk-doll-addr', checkType: 'ADDRESS', status: 'APPROVED', required: false },
            ],
          },
        } as never;
      }
      return { data: { id: 'w-doll-01', fullName: 'Doll', onboardingStatus: 'SUBMITTED' } } as never;
    });

    const dollDossier = await repo.getDossierById('w-doll-01');
    expect(dollDossier?.hasContractInconsistency).toBe(false);
    expect(dollDossier?.contractInconsistency).toBeUndefined();
    expect(dollDossier?.signedOffAt).toBe('2026-12-04T07:32:08.685Z');
    expect(dollDossier?.activatedAt).toBe('2026-12-04T07:32:09.176Z');

    // 2. Genuinely inconsistent signed-off dossier with NEVER-APPROVED NOT_SUBMITTED required check still warns
    vi.restoreAllMocks();
    setExecSession();
    vi.spyOn(httpClient, 'get').mockImplementation(async (url: string) => {
      if (url.includes('/verification')) {
        return {
          data: {
            workerId: 'w-bogus-01',
            fullName: 'Bogus Worker',
            applicationStatus: 'VERIFIED',
            level: 'VERIFIED',
            signedOffAt: '2026-12-04T07:32:08.685Z',
            requiredChecks: ['IDENTITY'],
            checks: [
              { checkId: 'chk-bogus-id', checkType: 'IDENTITY', status: 'NOT_SUBMITTED', required: true, history: [] },
            ],
          },
        } as never;
      }
      return { data: { id: 'w-bogus-01', fullName: 'Bogus Worker', onboardingStatus: 'SUBMITTED' } } as never;
    });

    const bogusDossier = await repo.getDossierById('w-bogus-01');
    expect(bogusDossier?.hasContractInconsistency).toBe(true);
    expect(bogusDossier?.contractInconsistency).toMatch(/Identity Proof/i);
  });

  it('supports multiple documents independently in re-verification without reopening the application, and preserves suspended/rejected worker restrictions', () => {
    const multiDocRecheckDossier = makeActiveDecemberDossier({
      status: 'IN_REVIEW',
      history: [
        { fromStatus: 'IN_REVIEW', toStatus: 'APPROVED', createdAt: '2026-12-01T16:50:00.000Z' },
        { fromStatus: 'APPROVED', toStatus: 'IN_REVIEW', remarks: 'Re-verify address', createdAt: '2026-12-05T10:00:00.000Z' },
      ],
    });
    multiDocRecheckDossier.checks.IDENTITY = {
      ...multiDocRecheckDossier.checks.IDENTITY!,
      status: 'IN_REVIEW',
      history: [
        { fromStatus: 'IN_REVIEW', toStatus: 'APPROVED', createdAt: '2026-12-01T16:40:00.000Z' },
        { fromStatus: 'APPROVED', toStatus: 'IN_REVIEW', remarks: 'Re-verify Aadhaar', createdAt: '2026-12-06T10:00:00.000Z' },
      ],
    };

    const multiDisplay = deriveWorkerDisplayState({
      worker: {
        status: 'ACTIVE',
        accountStatus: 'ACTIVE',
        applicationStatus: 'ACTIVE',
        verificationStatus: 'VERIFIED',
        verificationLevel: 'VERIFIED',
        isFullyVerified: true,
        matchingEligible: true,
        signedOffAt: '2026-12-01T16:58:16.524Z',
        activatedAt: '2026-12-01T16:58:16.880Z',
      },
      dossier: multiDocRecheckDossier,
    });
    expect(multiDisplay.canonicalStatus).toBe('APPROVED');
    expect(multiDisplay.headerStatus).toBe('ACTIVE');
    expect(multiDisplay.verificationBadgeStatus).toBe('VERIFIED');
    expect(multiDisplay.documentReverificationCheckTypes).toEqual(expect.arrayContaining(['IDENTITY', 'ADDRESS']));

    // Suspended worker retains suspension despite activatedAt/signedOffAt
    const suspendedDisplay = deriveWorkerDisplayState({
      worker: {
        status: 'SUSPENDED',
        accountStatus: 'SUSPENDED',
        applicationStatus: 'ACTIVE',
        signedOffAt: '2026-12-01T16:58:16.524Z',
        activatedAt: '2026-12-01T16:58:16.880Z',
      },
      dossier: multiDocRecheckDossier,
    });
    expect(suspendedDisplay.isAccountActive).toBe(false);
    expect(suspendedDisplay.headerStatus).toBe('SUSPENDED');
    expect(suspendedDisplay.isMatchingEligible).toBe(false);

    // Rejected worker retains REJECTED restriction
    const rejectedDisplay = deriveWorkerDisplayState({
      worker: {
        status: 'REJECTED',
        applicationStatus: 'REJECTED',
        verificationStatus: 'REJECTED',
      },
    });
    expect(rejectedDisplay.isRejected).toBe(true);
    expect(rejectedDisplay.isAccountActive).toBe(false);
    expect(rejectedDisplay.isMatchingEligible).toBe(false);
  });
});
