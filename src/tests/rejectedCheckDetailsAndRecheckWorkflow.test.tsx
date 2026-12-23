import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';
import { render, screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { WorkerVerificationReviewModal } from '../features/verification/presentation/WorkerVerificationReviewModal';
import {
  verificationRepository,
  VerificationRepositoryImpl,
} from '../features/verification/data/verificationRepository';
import { VerificationDossier } from '../features/verification/domain/types';
import { evaluateVerificationWorkflow } from '../features/verification/domain/verificationWorkflow';
import {
  canUserSeeReopenRejectedCheck,
  evaluateCheckReopenEligibility,
} from '../features/verification/domain/rejectionDetails';
import { httpClient } from '../core/api/httpClient';
import { useAuthStore } from '../core/auth/authStore';
import { PERMISSIONS } from '../core/rbac/permissions';
import { getDefaultPermissionsForRole } from '../features/auth/data/authRepository';

function renderDossierModal(initialDossier: VerificationDossier) {
  const queryClient = new QueryClient({
    defaultOptions: {
      queries: { retry: false, gcTime: 0 },
      mutations: { retry: false },
    },
  });

  return render(
    <QueryClientProvider client={queryClient}>
      <WorkerVerificationReviewModal
        dossierId={initialDossier.workerId}
        initialDossier={initialDossier}
        onClose={vi.fn()}
      />
    </QueryClientProvider>
  );
}

function createRejectedIdentityDossier(overrides: Partial<VerificationDossier> = {}): VerificationDossier {
  return {
    id: 'wrk-rej-01',
    workerId: 'wrk-rej-01',
    applicationId: 'SEVA00000123',
    workerName: 'Sita Devi',
    category: 'Cook',
    locality: 'Gachibowli, Hyderabad',
    experienceYears: 5,
    phoneMasked: '+91 98765 *****',
    submissionTime: '2026-11-28T09:30:00.000Z',
    status: 'ACTION_REQUIRED',
    applicationStatus: 'ACTION_REQUIRED',
    preCheckOtpVerified: true,
    requiredChecks: ['IDENTITY', 'ADDRESS'],
    submittedDocuments: [
      {
        id: 'doc-id-old-01',
        documentId: 'doc-id-old-01',
        documentTypeName: 'Aadhaar Identity Card',
        checkType: 'IDENTITY',
        checkTitle: 'Identity Proof',
        checkId: 'chk-id-01',
        status: 'UPLOADED',
        availability: 'AVAILABLE',
        available: true,
        reviewable: true,
        submittedAt: '2026-11-28T09:30:00.000Z',
      },
    ],
    checks: {
      IDENTITY: {
        id: 'chk-id-01',
        checkId: 'chk-id-01',
        type: 'IDENTITY',
        title: 'Identity Proof',
        status: 'REJECTED',
        required: true,
        evaluationMethod: 'DOCUMENT_INSPECTION',
        rejectionCode: 'BLURRY_IMAGE',
        rejectionCategory: 'BLURRY_IMAGE',
        rejectionRemarks: 'Aadhaar photo and number are cropped and too blurry to verify.',
        decidedAt: '2026-11-29T14:20:00.000Z',
        verifiedBy: 'exec-ravi-01',
        reviewerUserId: 'exec-ravi-01',
        documentMetadata: {
          id: 'doc-id-old-01',
          documentId: 'doc-id-old-01',
          documentTypeName: 'Aadhaar Identity Card',
          checkType: 'IDENTITY',
          checkTitle: 'Identity Proof',
          checkId: 'chk-id-01',
          available: true,
          reviewable: true,
          submittedAt: '2026-11-28T09:30:00.000Z',
        },
        documents: [
          {
            id: 'doc-id-old-01',
            documentId: 'doc-id-old-01',
            documentTypeName: 'Aadhaar Identity Card',
            checkType: 'IDENTITY',
            checkTitle: 'Identity Proof',
            checkId: 'chk-id-01',
            status: 'UPLOADED',
            available: true,
            reviewable: true,
            submittedAt: '2026-11-28T09:30:00.000Z',
          },
        ],
        history: [
          {
            fromStatus: 'IN_REVIEW',
            toStatus: 'REJECTED',
            rejectionCode: 'BLURRY_IMAGE',
            remarks: 'Aadhaar photo and number are cropped and too blurry to verify.',
            actorUserId: 'exec-ravi-01',
            actorName: 'Ravi Verma',
            createdAt: '2026-11-29T14:20:00.000Z',
          },
        ],
      },
      ADDRESS: {
        id: 'chk-addr-01',
        checkId: 'chk-addr-01',
        type: 'ADDRESS',
        title: 'Address Proof',
        status: 'APPROVED',
        required: true,
        evaluationMethod: 'DOCUMENT_INSPECTION',
      },
    },
    ...overrides,
  };
}

describe('Rejected Verification Check Details & Recheck Approval Workflow', () => {
  beforeEach(() => {
    vi.restoreAllMocks();
    useAuthStore.getState().setSession(
      {
        id: 'exec-verif-1',
        name: 'Verification Executive',
        email: 'verif@sevanest.example.com',
        role: 'VERIFICATION_EXECUTIVE',
        permissions: getDefaultPermissionsForRole('VERIFICATION_EXECUTIVE'),
      },
      'test-access-token',
      'test-refresh-token'
    );
    vi.spyOn(verificationRepository, 'getSignedDocumentUrl').mockResolvedValue({
      signedUrl: 'https://vault.sevanest.example/signed/doc.pdf',
      url: 'https://vault.sevanest.example/signed/doc.pdf',
      mimeType: 'application/pdf',
      expiresAt: '2026-12-02T10:00:00.000Z',
    });
  });

  afterEach(() => {
    vi.restoreAllMocks();
  });

  it('1 & 2 & 6. Replaces passive Check Rejected with clickable View Rejection Details, opens actual backend reason panel, and blocks direct approval of old REJECTED checks', async () => {
    const user = userEvent.setup();
    const dossier = createRejectedIdentityDossier();
    vi.spyOn(verificationRepository, 'getDossierById').mockResolvedValue(dossier);
    const approveSpy = vi.spyOn(verificationRepository, 'approveCheck');

    renderDossierModal(dossier);
    const dialog = await screen.findByRole('dialog');

    // Navigate to Step 2 Documents and open Document Preview
    await user.click(within(dialog).getByRole('button', { name: /^Next/i }));
    await user.click(await screen.findByTestId('view-document-btn-doc-id-old-01'));

    // Passive "Check Rejected" indicator is replaced by clickable "View Rejection Details"
    expect(screen.queryByTestId('preview-check-rejected-badge')).not.toBeInTheDocument();
    const viewRejBtn = await screen.findByTestId('preview-view-rejection-details-btn');
    expect(viewRejBtn).toHaveTextContent('View Rejection Details');

    // Old REJECTED check CANNOT be directly approved or rejected in Preview
    expect(screen.queryByRole('button', { name: /Approve Check/i })).not.toBeInTheDocument();
    expect(screen.queryByRole('button', { name: /^Reject$/i })).not.toBeInTheDocument();

    await user.click(viewRejBtn);

    const rejPanel = await screen.findByTestId('rejection-details-panel');
    expect(within(rejPanel).getByTestId('rejection-details-reason-text')).toHaveTextContent(
      'Aadhaar photo and number are cropped and too blurry to verify.'
    );
    expect(rejPanel).toHaveTextContent('Ravi Verma');
    expect(rejPanel).toHaveTextContent('BLURRY_IMAGE');
    expect(within(rejPanel).getByTestId('rejection-details-history-list')).toHaveTextContent(
      'IN_REVIEW -> REJECTED'
    );
    expect(approveSpy).not.toHaveBeenCalled();
  });

  it('3. Displays safe "Rejection reason unavailable" fallback when backend omits rejection remarks/message', async () => {
    const user = userEvent.setup();
    const dossier = createRejectedIdentityDossier({
      checks: {
        IDENTITY: {
          id: 'chk-id-01',
          checkId: 'chk-id-01',
          type: 'IDENTITY',
          title: 'Identity Proof',
          status: 'REJECTED',
          required: true,
          evaluationMethod: 'DOCUMENT_INSPECTION',
          rejectionCode: undefined,
          rejectionCategory: undefined,
          rejectionRemarks: undefined,
          rejectionMessage: undefined,
          documents: [
            {
              id: 'doc-id-old-01',
              documentId: 'doc-id-old-01',
              documentTypeName: 'Aadhaar Identity Card',
              checkType: 'IDENTITY',
              checkId: 'chk-id-01',
              available: true,
              reviewable: true,
            },
          ],
          history: [],
        },
        ADDRESS: {
          id: 'chk-addr-01',
          checkId: 'chk-addr-01',
          type: 'ADDRESS',
          title: 'Address Proof',
          status: 'APPROVED',
          required: true,
          evaluationMethod: 'DOCUMENT_INSPECTION',
        },
      },
    });
    vi.spyOn(verificationRepository, 'getDossierById').mockResolvedValue(dossier);

    renderDossierModal(dossier);
    const dialog = await screen.findByRole('dialog');
    await user.click(within(dialog).getByRole('button', { name: /^Next/i }));
    await user.click(await screen.findByTestId('doc-view-rejection-details-btn-doc-id-old-01'));

    const rejPanel = await screen.findByTestId('rejection-details-panel');
    expect(within(rejPanel).getByTestId('rejection-details-reason-text')).toHaveTextContent(
      'Rejection reason unavailable'
    );
  });

  it('4 & 5. RealVerificationRepository.getDossierById preserves prior rejection history after resubmission and distinguishes newly uploaded doc from old rejected doc', async () => {
    const realRepo = new VerificationRepositoryImpl();
    vi.spyOn(httpClient, 'get').mockImplementation(async (url: string) => {
      if (url.endsWith('/verification')) {
        return {
          data: {
            workerId: 'wrk-resub-01',
            applicationStatus: 'SUBMITTED',
            level: 'IN_PROGRESS',
            requiredChecks: ['IDENTITY'],
            checks: [
              {
                checkId: 'chk-id-resub-01',
                checkType: 'IDENTITY',
                status: 'SUBMITTED',
                required: true,
                rejectionCode: null,
                remarks: null,
                documents: [
                  {
                    documentId: 'doc-old-blurry-01',
                    documentType: 'IDENTITY',
                    status: 'UPLOADED',
                    availability: 'AVAILABLE',
                    available: true,
                    reviewable: true,
                    createdAt: '2026-11-28T09:00:00.000Z',
                  },
                  {
                    documentId: 'doc-new-clear-02',
                    documentType: 'IDENTITY',
                    status: 'UPLOADED',
                    availability: 'AVAILABLE',
                    available: true,
                    reviewable: true,
                    createdAt: '2026-12-01T11:00:00.000Z',
                  },
                ],
                history: [
                  {
                    fromStatus: 'IN_REVIEW',
                    toStatus: 'REJECTED',
                    rejectionCode: 'BLURRY_IMAGE',
                    remarks: 'Uploaded scan was unreadable.',
                    actorUserId: 'exec-01',
                    actorName: 'Anita Rao',
                    createdAt: '2026-11-29T10:00:00.000Z',
                  },
                  {
                    fromStatus: 'REJECTED',
                    toStatus: 'SUBMITTED',
                    actorUserId: 'wrk-resub-01',
                    createdAt: '2026-12-01T11:01:00.000Z',
                  },
                ],
              },
            ],
          },
        };
      }
      return {
        data: {
          id: 'wrk-resub-01',
          name: 'Lakshmi Nair',
          onboardingStatus: 'SUBMITTED',
        },
      };
    });

    const dossier = await realRepo.getDossierById('wrk-resub-01');
    expect(dossier?.checks.IDENTITY.status).toBe('SUBMITTED');
    // Latest document is selected as primary
    expect(dossier?.checks.IDENTITY.documentMetadata?.documentId).toBe('doc-new-clear-02');
    // Earlier document is preserved in previousDocuments
    expect(dossier?.checks.IDENTITY.previousDocuments?.map((d) => d.documentId)).toEqual([
      'doc-old-blurry-01',
    ]);
    // Prior rejection remarks are preserved from history even when top-level remarks is null
    expect(dossier?.checks.IDENTITY.rejectionRemarks).toBe('Uploaded scan was unreadable.');
  });

  it('7 & 8 & 10. Resubmitted check shows Recheck Submitted, enforces Start Review (SUBMITTED -> IN_REVIEW) before Approve Check, and keeps final sign-off blocked until approved', async () => {
    const user = userEvent.setup();
    const submittedRecheckDossier = createRejectedIdentityDossier({
      status: 'PENDING_REVIEW',
      applicationStatus: 'SUBMITTED',
      submittedDocuments: [
        {
          id: 'doc-id-new-02',
          documentId: 'doc-id-new-02',
          documentTypeName: 'Aadhaar Identity Card',
          checkType: 'IDENTITY',
          checkTitle: 'Identity Proof',
          checkId: 'chk-id-01',
          status: 'UPLOADED',
          availability: 'AVAILABLE',
          available: true,
          reviewable: true,
          submittedAt: '2026-12-01T10:00:00.000Z',
        },
      ],
      checks: {
        IDENTITY: {
          id: 'chk-id-01',
          checkId: 'chk-id-01',
          type: 'IDENTITY',
          title: 'Identity Proof',
          status: 'SUBMITTED',
          required: true,
          evaluationMethod: 'DOCUMENT_INSPECTION',
          rejectionCode: 'BLURRY_IMAGE',
          rejectionRemarks: 'Aadhaar photo was cropped.',
          documentMetadata: {
            id: 'doc-id-new-02',
            documentId: 'doc-id-new-02',
            documentTypeName: 'Aadhaar Identity Card',
            checkType: 'IDENTITY',
            checkId: 'chk-id-01',
            available: true,
            reviewable: true,
            submittedAt: '2026-12-01T10:00:00.000Z',
          },
          documents: [
            {
              id: 'doc-id-new-02',
              documentId: 'doc-id-new-02',
              documentTypeName: 'Aadhaar Identity Card',
              checkType: 'IDENTITY',
              checkId: 'chk-id-01',
              status: 'UPLOADED',
              available: true,
              reviewable: true,
              submittedAt: '2026-12-01T10:00:00.000Z',
            },
          ],
          previousDocuments: [
            {
              id: 'doc-id-old-01',
              documentId: 'doc-id-old-01',
              documentTypeName: 'Aadhaar Identity Card',
              checkType: 'IDENTITY',
              checkId: 'chk-id-01',
              status: 'UPLOADED',
              available: true,
              reviewable: false,
              submittedAt: '2026-11-28T09:30:00.000Z',
            },
          ],
          history: [
            {
              fromStatus: 'IN_REVIEW',
              toStatus: 'REJECTED',
              rejectionCode: 'BLURRY_IMAGE',
              remarks: 'Aadhaar photo was cropped.',
              actorUserId: 'exec-ravi-01',
              actorName: 'Ravi Verma',
              createdAt: '2026-11-29T14:20:00.000Z',
            },
            {
              fromStatus: 'REJECTED',
              toStatus: 'SUBMITTED',
              actorUserId: 'wrk-rej-01',
              createdAt: '2026-12-01T10:00:00.000Z',
            },
          ],
        },
        ADDRESS: {
          id: 'chk-addr-01',
          checkId: 'chk-addr-01',
          type: 'ADDRESS',
          title: 'Address Proof',
          status: 'APPROVED',
          required: true,
          evaluationMethod: 'DOCUMENT_INSPECTION',
        },
      },
    });

    // Final sign-off rule remains blocked while resubmitted check is only SUBMITTED
    const workflowBeforeApproval = evaluateVerificationWorkflow(submittedRecheckDossier.checks);
    expect(workflowBeforeApproval.allMandatoryChecksApproved).toBe(false);
    expect(workflowBeforeApproval.canAcceptApplication).toBe(false);

    const inReviewRecheckDossier: VerificationDossier = {
      ...submittedRecheckDossier,
      status: 'IN_REVIEW',
      applicationStatus: 'UNDER_REVIEW',
      checks: {
        ...submittedRecheckDossier.checks,
        IDENTITY: {
          ...submittedRecheckDossier.checks.IDENTITY,
          status: 'IN_REVIEW',
          reviewerUserId: 'exec-verif-1',
        },
      },
    };

    let claimedOnBackend = false;
    const getDossierSpy = vi
      .spyOn(verificationRepository, 'getDossierById')
      .mockImplementation(async () =>
        claimedOnBackend ? inReviewRecheckDossier : submittedRecheckDossier
      );

    const claimSpy = vi.spyOn(verificationRepository, 'claimCheck').mockImplementation(async () => {
      claimedOnBackend = true;
      return {
        workerId: 'wrk-rej-01',
        level: 'IN_PROGRESS',
        requiredChecks: ['IDENTITY', 'ADDRESS'],
        checks: [],
      };
    });
    const approveSpy = vi.spyOn(verificationRepository, 'approveCheck').mockResolvedValue({
      workerId: 'wrk-rej-01',
      level: 'VERIFIED',
      requiredChecks: ['IDENTITY', 'ADDRESS'],
      checks: [],
    });
    const signOffSpy = vi.spyOn(verificationRepository, 'approveApplicationAndOnboardWorker');

    renderDossierModal(submittedRecheckDossier);
    const dialog = await screen.findByRole('dialog');
    await user.click(within(dialog).getByRole('button', { name: /^Next/i }));

    // Step 2 card shows only Re-submitted (no duplicate Submitted badge) + Previous Doc replacement indicator
    const idDocCard = await screen.findByTestId('document-box-doc-id-new-02');
    expect(within(idDocCard).getByTestId('doc-recheck-submitted-badge-IDENTITY')).toHaveTextContent('Re-submitted');
    expect(within(idDocCard).getAllByRole('status')).toHaveLength(1);
    expect(within(idDocCard).queryByText(/^Submitted$/i)).not.toBeInTheDocument();
    expect(screen.getByTestId('doc-submission-lineage-doc-id-new-02')).toHaveTextContent('doc-id-old-01');

    // Open newly uploaded document
    await user.click(screen.getByTestId('view-document-btn-doc-id-new-02'));
    expect(await screen.findByTestId('preview-recheck-submitted-badge')).toHaveTextContent('Re-submitted');

    // Lineage bar distinguishes new submission from previous rejected submission, and prior reason remains accessible
    expect(screen.getByTestId('preview-submission-lineage-bar')).toHaveTextContent('Current Resubmitted Document');
    expect(screen.getByTestId('preview-view-rejection-details-btn')).toBeInTheDocument();

    // While SUBMITTED, Approve & Reject are NOT directly exposed; Start Review must run first
    expect(screen.queryByRole('button', { name: /Approve Check/i })).not.toBeInTheDocument();
    expect(screen.queryByRole('button', { name: /^Reject$/i })).not.toBeInTheDocument();
    const startReviewBtn = screen.getByTestId('preview-start-recheck-review-btn');
    await user.click(startReviewBtn);

    await waitFor(() => {
      expect(claimSpy).toHaveBeenCalledWith('chk-id-01');
      expect(getDossierSpy.mock.calls.length).toBeGreaterThanOrEqual(2);
    });

    // Once backend returns IN_REVIEW, Approve Check & Reject become available
    const approveBtn = await screen.findByRole('button', { name: /Approve Check/i });
    expect(screen.getByTestId('preview-recheck-submitted-badge')).toHaveTextContent('Recheck In Review');
    await user.click(approveBtn);

    await user.click(await screen.findByRole('button', { name: /Confirm Approval/i }));
    await waitFor(() => {
      expect(approveSpy).toHaveBeenCalledWith('chk-id-01', 'IDENTITY', expect.any(String));
    });
    // Approving an individual check does NOT trigger final sign-off or activation
    expect(signOffSpy).not.toHaveBeenCalled();
  });

  it('8 & 9. Disallows Approve when resubmitted doc is not reviewable and requires rejection remarks in Reject dialog', async () => {
    const user = userEvent.setup();
    const unreviewableDocDossier = createRejectedIdentityDossier({
      status: 'IN_REVIEW',
      checks: {
        IDENTITY: {
          id: 'chk-id-01',
          checkId: 'chk-id-01',
          type: 'IDENTITY',
          title: 'Identity Proof',
          status: 'IN_REVIEW',
          required: true,
          evaluationMethod: 'DOCUMENT_INSPECTION',
          rejectionRemarks: 'Old rejection',
          documentMetadata: {
            id: 'doc-draft-02',
            documentId: 'doc-draft-02',
            documentTypeName: 'Aadhaar Identity Card',
            checkType: 'IDENTITY',
            checkId: 'chk-id-01',
            status: 'PENDING_UPLOAD',
            availability: 'NOT_UPLOADED',
            available: false,
            reviewable: false,
          },
          history: [
            {
              fromStatus: 'IN_REVIEW',
              toStatus: 'REJECTED',
              rejectionCode: 'BLURRY_IMAGE',
              remarks: 'Old rejection',
              actorUserId: 'exec-01',
              createdAt: '2026-11-29T10:00:00.000Z',
            },
          ],
        },
        ADDRESS: {
          id: 'chk-addr-01',
          checkId: 'chk-addr-01',
          type: 'ADDRESS',
          title: 'Address Proof',
          status: 'APPROVED',
          required: true,
          evaluationMethod: 'DOCUMENT_INSPECTION',
        },
      },
    });
    vi.spyOn(verificationRepository, 'getDossierById').mockResolvedValue(unreviewableDocDossier);

    renderDossierModal(unreviewableDocDossier);
    const dialog = await screen.findByRole('dialog');

    // Document-backed IDENTITY stays in Step 2 (omits Approve/Reject in Step 3); Step 3 stays locked until Step 2 doc is approved
    expect(within(dialog).getByTestId('step-bubble-3')).toHaveAttribute('aria-disabled', 'true');
    await user.click(within(dialog).getByTestId('step-bubble-2'));
    expect(await screen.findByTestId('step2-progression-banner')).toBeInTheDocument();

    // Footer Reject button on Step 2 appears only when a check is currently REJECTED (not IN_REVIEW)
    expect(within(dialog).queryByTestId('footer-reject-application-btn')).not.toBeInTheDocument();

    // When a check is currently REJECTED, footer Reject button opens the application-level Reject dialog requiring category + remarks
    const rejectedDossier = createRejectedIdentityDossier();
    vi.spyOn(verificationRepository, 'getDossierById').mockResolvedValue(rejectedDossier);
    renderDossierModal(rejectedDossier);
    const dialogs = await screen.findAllByRole('dialog');
    const rejectedDialog = dialogs[dialogs.length - 1];
    await user.click(within(rejectedDialog).getByTestId('step-bubble-2'));
    await user.click(await within(rejectedDialog).findByTestId('footer-reject-application-btn'));
    const confirmAppRejBtn = await screen.findByRole('button', { name: /Confirm Reject Application/i });
    expect(confirmAppRejBtn).toBeDisabled();
  });

  it('11. Unauthorized roles cannot access Start Review, Approve, or Reject actions on resubmitted or active checks', async () => {
    useAuthStore.getState().setSession(
      {
        id: 'support-01',
        name: 'Support Executive',
        email: 'support@sevanest.example.com',
        role: 'SUPPORT_EXECUTIVE',
        permissions: [PERMISSIONS.WORKER_VIEW, PERMISSIONS.VERIFICATION_DOCUMENT_VIEW],
      },
      'support-token',
      'support-refresh'
    );

    const user = userEvent.setup();
    const resubmittedDossier = createRejectedIdentityDossier({
      status: 'IN_REVIEW',
      checks: {
        IDENTITY: {
          id: 'chk-id-01',
          checkId: 'chk-id-01',
          type: 'IDENTITY',
          title: 'Identity Proof',
          status: 'IN_REVIEW',
          required: true,
          evaluationMethod: 'DOCUMENT_INSPECTION',
          rejectionRemarks: 'Prior blurry upload',
          documents: [
            {
              id: 'doc-id-new-02',
              documentId: 'doc-id-new-02',
              documentTypeName: 'Aadhaar Identity Card',
              checkType: 'IDENTITY',
              checkId: 'chk-id-01',
              status: 'UPLOADED',
              available: true,
              reviewable: true,
            },
          ],
          history: [
            {
              fromStatus: 'IN_REVIEW',
              toStatus: 'REJECTED',
              rejectionCode: 'BLURRY_IMAGE',
              remarks: 'Prior blurry upload',
              actorUserId: 'exec-ravi-01',
              createdAt: '2026-11-29T14:20:00.000Z',
            },
          ],
        },
        ADDRESS: {
          id: 'chk-addr-01',
          checkId: 'chk-addr-01',
          type: 'ADDRESS',
          title: 'Address Proof',
          status: 'APPROVED',
          required: true,
          evaluationMethod: 'DOCUMENT_INSPECTION',
        },
      },
    });
    resubmittedDossier.submittedDocuments = resubmittedDossier.checks.IDENTITY.documents;
    vi.spyOn(verificationRepository, 'getDossierById').mockResolvedValue(resubmittedDossier);

    renderDossierModal(resubmittedDossier);
    const dialog = await screen.findByRole('dialog');
    await user.click(within(dialog).getByRole('button', { name: /^Next/i }));
    await user.click(await screen.findByTestId('view-document-btn-doc-id-new-02'));

    // Read-only / support role can inspect rejection history, but NEVER sees mutation buttons
    expect(await screen.findByTestId('preview-view-rejection-details-btn')).toBeInTheDocument();
    expect(screen.queryByTestId('preview-start-recheck-review-btn')).not.toBeInTheDocument();
    expect(screen.queryByRole('button', { name: /Approve Check/i })).not.toBeInTheDocument();
    expect(screen.queryByRole('button', { name: /^Reject$/i })).not.toBeInTheDocument();
  });

  describe('Redesigned Rejection Details Popup & Super Admin-Only Reopen Rejected Check Footer', () => {
    it('renders visually enabled Reopen Rejected Check button for SUPER_ADMIN, opens informative limitation dialog on click, and never simulates reopen', async () => {
      // Realistic Super Admin permissions without wildcard '*' and without assuming admin.manage_users/role.manage
      useAuthStore.getState().setSession(
        {
          id: 'super-admin-01',
          name: 'Super Administrator',
          email: 'sevanest@admin.in',
          role: 'SUPER_ADMIN',
          permissions: [
            PERMISSIONS.WORKER_VIEW,
            PERMISSIONS.VERIFICATION_REVIEW,
            PERMISSIONS.VERIFICATION_DECIDE,
            PERMISSIONS.VERIFICATION_SIGNOFF,
            PERMISSIONS.VERIFICATION_DOCUMENT_VIEW,
          ],
        },
        'super-token',
        'super-refresh'
      );

      const user = userEvent.setup();
      const dossier = createRejectedIdentityDossier();
      vi.spyOn(verificationRepository, 'getDossierById').mockResolvedValue(dossier);
      const recheckSpy = vi.spyOn(verificationRepository, 'requestReVerification');
      const claimSpy = vi.spyOn(verificationRepository, 'claimCheck');
      const reconsiderSpy = vi.spyOn(verificationRepository, 'reconsiderApplication');
      const approveSpy = vi.spyOn(verificationRepository, 'approveCheck');

      renderDossierModal(dossier);
      const dialog = await screen.findByRole('dialog');
      await user.click(within(dialog).getByRole('button', { name: /^Next/i }));
      await user.click(await screen.findByTestId('doc-view-rejection-details-btn-doc-id-old-01'));

      const rejPanel = await screen.findByTestId('rejection-details-panel');

      // Horizontal & compact layout structure checks
      const dialogStyle = rejPanel.firstElementChild?.getAttribute('style') || '';
      expect(dialogStyle).toContain('max-width: 880px');
      expect(dialogStyle).toContain('width: min(94vw, 880px)');
      expect(within(rejPanel).getByTestId('rejection-details-summary-grid')).toBeInTheDocument();
      expect(within(rejPanel).getByTestId('rejection-details-documents-comparison')).toBeInTheDocument();
      expect(within(rejPanel).getByTestId('rejection-details-history-list')).toBeInTheDocument();

      // Rejection details remain intact
      expect(within(rejPanel).getByTestId('rejection-details-reason-text')).toHaveTextContent(
        'Aadhaar photo and number are cropped and too blurry to verify.'
      );
      expect(rejPanel).toHaveTextContent('Ravi Verma');
      expect(rejPanel).toHaveTextContent('BLURRY_IMAGE');

      // Sticky footer exposes visually enabled Reopen Rejected Check button for eligible Super Admin check
      const footer = within(rejPanel).getByTestId('rejection-details-footer');
      expect(footer.style.position).toBe('sticky');
      const reopenBtn = within(footer).getByTestId('reopen-rejected-check-btn');
      expect(reopenBtn).toBeVisible();
      expect(reopenBtn).toBeEnabled();
      expect(reopenBtn).toHaveTextContent('Reopen Rejected Check');
      expect(within(footer).queryByTestId('reopen-rejected-check-notice')).not.toBeInTheDocument();

      // Clicking opens the informative dialog explaining backend unavailability & keeping mandatory reason ready
      await user.click(reopenBtn);
      const unavailableNotice = await screen.findByTestId('reopen-backend-unavailable-notice');
      expect(unavailableNotice).toHaveTextContent(/Backend Reopen Operation Not Yet Available/i);

      const confirmReopenBtn = screen.getByRole('button', { name: /Confirm Reopen/i });
      expect(confirmReopenBtn).toBeDisabled();

      const remarksInput = screen.getByPlaceholderText(
        /Enter mandatory administrative reason for reopening this rejected check/i
      );
      await user.type(remarksInput, 'Administrative review requested by compliance lead.');
      expect(confirmReopenBtn).toBeEnabled();
      await user.click(confirmReopenBtn);

      expect(
        await screen.findByText(/The backend reopen operation is not yet available/i)
      ).toBeInTheDocument();

      // Cancel informative dialog and verify zero substitute/fake API calls and unchanged status/history
      await user.click(screen.getByRole('button', { name: /^Cancel$/i }));
      expect(recheckSpy).not.toHaveBeenCalled();
      expect(claimSpy).not.toHaveBeenCalled();
      expect(reconsiderSpy).not.toHaveBeenCalled();
      expect(approveSpy).not.toHaveBeenCalled();
      expect(dossier.checks.IDENTITY.status).toBe('REJECTED');
      expect(dossier.checks.IDENTITY.history).toHaveLength(1);

      // Accessible close button in sticky footer works
      await user.click(within(footer).getByTestId('footer-close-rejection-details-panel'));
      expect(screen.queryByTestId('rejection-details-panel')).not.toBeInTheDocument();
    });

    it.each([
      ['VERIFICATION_EXECUTIVE', getDefaultPermissionsForRole('VERIFICATION_EXECUTIVE')],
      ['VERIFICATION_SUPERVISOR', getDefaultPermissionsForRole('VERIFICATION_SUPERVISOR')],
      ['OPERATIONS_ADMIN', getDefaultPermissionsForRole('OPERATIONS_ADMIN')],
      ['SUPPORT_EXECUTIVE', getDefaultPermissionsForRole('SUPPORT_EXECUTIVE')],
    ] as const)(
      'hides Reopen Rejected Check completely from %s while preserving rejection details visibility',
      async (role, permissions) => {
        useAuthStore.getState().setSession(
          {
            id: `user-${role.toLowerCase()}`,
            name: role,
            email: `${role.toLowerCase()}@sevanest.example.com`,
            role,
            permissions,
          },
          'role-token',
          'role-refresh'
        );

        const user = userEvent.setup();
        const dossier = createRejectedIdentityDossier();
        vi.spyOn(verificationRepository, 'getDossierById').mockResolvedValue(dossier);

        renderDossierModal(dossier);
        const dialog = await screen.findByRole('dialog');
        await user.click(within(dialog).getByRole('button', { name: /^Next/i }));
        await user.click(await screen.findByTestId('doc-view-rejection-details-btn-doc-id-old-01'));

        const rejPanel = await screen.findByTestId('rejection-details-panel');
        expect(within(rejPanel).getByTestId('rejection-details-reason-text')).toHaveTextContent(
          'Aadhaar photo and number are cropped and too blurry to verify.'
        );
        expect(within(rejPanel).queryByTestId('reopen-rejected-check-btn')).not.toBeInTheDocument();
        expect(within(rejPanel).queryByTestId('reopen-rejected-check-notice')).not.toBeInTheDocument();
      }
    );

    it('requires both SUPER_ADMIN role and server-issued permissions and keeps terminal/non-rejected checks disabled', async () => {
      expect(canUserSeeReopenRejectedCheck({ role: 'SUPER_ADMIN', permissions: [] })).toBe(false);
      expect(
        canUserSeeReopenRejectedCheck({ role: 'OPERATIONS_ADMIN', permissions: ['verification.decide'] })
      ).toBe(false);
      expect(
        canUserSeeReopenRejectedCheck({ role: 'SUPER_ADMIN', permissions: ['verification.review'] })
      ).toBe(true);

      const dossier = createRejectedIdentityDossier();
      const terminalCheck = {
        ...dossier.checks.IDENTITY,
        terminal: true,
        rejectionCode: 'CRIMINAL_RECORD_DISQUALIFIED',
      };
      expect(evaluateCheckReopenEligibility(terminalCheck)).toEqual({
        eligible: false,
        ineligibilityReason: 'Terminally disqualified checks cannot be reopened.',
      });
      expect(evaluateCheckReopenEligibility(dossier.checks.ADDRESS)).toEqual({
        eligible: false,
        ineligibilityReason: 'Approved checks are ineligible for rejected-check reopening.',
      });

      useAuthStore.getState().setSession(
        {
          id: 'super-admin-01',
          name: 'Super Admin',
          email: 'superadmin@sevanest.example.com',
          role: 'SUPER_ADMIN',
          permissions: getDefaultPermissionsForRole('SUPER_ADMIN'),
        },
        'super-token',
        'super-refresh'
      );

      const terminalDossier = createRejectedIdentityDossier({
        checks: {
          ...dossier.checks,
          IDENTITY: terminalCheck,
        },
      });
      vi.spyOn(verificationRepository, 'getDossierById').mockResolvedValue(terminalDossier);

      const user = userEvent.setup();
      renderDossierModal(terminalDossier);
      const dialog = await screen.findByRole('dialog');
      await user.click(within(dialog).getByRole('button', { name: /^Next/i }));
      await user.click(await screen.findByTestId('doc-view-rejection-details-btn-doc-id-old-01'));

      const rejPanel = await screen.findByTestId('rejection-details-panel');
      expect(within(rejPanel).getByTestId('reopen-rejected-check-btn')).toBeDisabled();
      expect(within(rejPanel).getByTestId('reopen-rejected-check-notice')).toHaveTextContent(
        'Terminally disqualified checks cannot be reopened.'
      );
    });
  });

  describe('Per-check action isolation across mixed check statuses', () => {
    it('never leaks View Rejection Details onto APPROVED checks with approval remarks in an ACTION_REQUIRED dossier and keeps SUBMITTED normal actions intact', async () => {
      const user = userEvent.setup();
      const realRepo = new VerificationRepositoryImpl();
      vi.spyOn(httpClient, 'get').mockImplementation(async (url: string) => {
        if (url.endsWith('/verification')) {
          return {
            data: {
              workerId: 'wrk-mixed-01',
              applicationStatus: 'ACTION_REQUIRED',
              level: 'IN_PROGRESS',
              requiredChecks: ['IDENTITY', 'ADDRESS', 'POLICE_CLEARANCE'],
              checks: [
                {
                  checkId: 'chk-id-rej',
                  checkType: 'IDENTITY',
                  title: 'Identity Proof',
                  status: 'REJECTED',
                  required: true,
                  evaluationMethod: 'DOCUMENT_INSPECTION',
                  rejectionCode: 'BLURRY_IMAGE',
                  remarks: 'Aadhaar photo and number are cropped and too blurry to verify.',
                  reviewedAt: '2026-12-01T08:00:00.000Z',
                  reviewerUserId: 'exec-verif-1',
                  documents: [
                    {
                      documentId: 'doc-aadhaar-rej',
                      documentType: 'IDENTITY',
                      documentTypeName: 'Aadhaar Identity Card',
                      status: 'UPLOADED',
                      availability: 'AVAILABLE',
                      available: true,
                      reviewable: true,
                      createdAt: '2026-12-01T07:00:00.000Z',
                    },
                  ],
                },
                {
                  checkId: 'chk-addr-app',
                  checkType: 'ADDRESS',
                  title: 'Address Proof',
                  status: 'APPROVED',
                  required: true,
                  evaluationMethod: 'DOCUMENT_INSPECTION',
                  rejectionCode: null,
                  remarks: 'Verified and approved by Verification Executive',
                  reviewedAt: '2026-12-01T08:05:00.000Z',
                  reviewerUserId: 'exec-verif-1',
                  documents: [
                    {
                      documentId: 'doc-addr-app',
                      documentType: 'ADDRESS',
                      documentTypeName: 'Residential Address Proof',
                      status: 'UPLOADED',
                      availability: 'AVAILABLE',
                      available: true,
                      reviewable: true,
                      createdAt: '2026-12-01T07:00:00.000Z',
                    },
                  ],
                },
                {
                  checkId: 'chk-pcc-sub',
                  checkType: 'POLICE_CLEARANCE',
                  title: 'Police Clearance Certificate',
                  status: 'SUBMITTED',
                  required: true,
                  evaluationMethod: 'CERTIFICATE_TRACKING',
                  rejectionCode: null,
                  remarks: null,
                  documents: [
                    {
                      documentId: 'doc-pcc-sub',
                      documentType: 'POLICE_CLEARANCE',
                      documentTypeName: 'Police Clearance Certificate',
                      status: 'UPLOADED',
                      availability: 'AVAILABLE',
                      available: true,
                      reviewable: true,
                      createdAt: '2026-12-01T07:10:00.000Z',
                    },
                  ],
                },
              ],
            },
          };
        }
        return {
          data: {
            id: 'wrk-mixed-01',
            name: 'Meena Kumari',
            onboardingStatus: 'ACTION_REQUIRED',
          },
        };
      });

      const mappedDossier = await realRepo.getDossierById('wrk-mixed-01');
      expect(mappedDossier).not.toBeNull();
      expect(mappedDossier!.checks.ADDRESS.status).toBe('APPROVED');
      expect(mappedDossier!.checks.ADDRESS.rejectionRemarks).toBeUndefined();
      expect(mappedDossier!.checks.IDENTITY.status).toBe('REJECTED');
      expect(mappedDossier!.checks.IDENTITY.rejectionRemarks).toBe(
        'Aadhaar photo and number are cropped and too blurry to verify.'
      );
      expect(mappedDossier!.checks.POLICE_CLEARANCE.status).toBe('SUBMITTED');
      expect(mappedDossier!.checks.POLICE_CLEARANCE.rejectionRemarks).toBeUndefined();

      vi.spyOn(verificationRepository, 'getDossierById').mockResolvedValue(mappedDossier!);

      renderDossierModal(mappedDossier!);
      const dialog = await screen.findByRole('dialog');
      await user.click(within(dialog).getByRole('button', { name: /^Next/i }));

      // 1. REJECTED card (Aadhaar): shows View Rejection Details, does NOT show Request Re-verification
      const idCard = await screen.findByTestId('document-box-doc-aadhaar-rej');
      expect(within(idCard).getByTestId('doc-view-rejection-details-btn-doc-aadhaar-rej')).toBeInTheDocument();
      expect(within(idCard).queryByTestId('request-reverification-doc-doc-aadhaar-rej')).not.toBeInTheDocument();

      // 2. APPROVED card (Residential Address Proof): shows Request Re-verification, NEVER View Rejection Details
      const addrCard = screen.getByTestId('document-box-doc-addr-app');
      expect(within(addrCard).getByTestId('request-reverification-doc-doc-addr-app')).toBeInTheDocument();
      expect(within(addrCard).queryByTestId('doc-view-rejection-details-btn-doc-addr-app')).not.toBeInTheDocument();

      // Opening APPROVED document preview must also NOT expose View Rejection Details
      await user.click(within(addrCard).getByTestId('view-document-btn-doc-addr-app'));
      expect(screen.queryByTestId('preview-view-rejection-details-btn')).not.toBeInTheDocument();
      await user.click(screen.getByRole('button', { name: /Close Preview/i }));

      // 3. SUBMITTED card (Police Clearance): retains normal View Document + Approve/Reject in preview, shows neither rejection nor re-verification
      const pccCard = screen.getByTestId('document-box-doc-pcc-sub');
      expect(within(pccCard).getByTestId('view-document-btn-doc-pcc-sub')).toBeInTheDocument();
      expect(within(pccCard).queryByTestId('doc-view-rejection-details-btn-doc-pcc-sub')).not.toBeInTheDocument();
      expect(within(pccCard).queryByTestId('request-reverification-doc-doc-pcc-sub')).not.toBeInTheDocument();

      await user.click(within(pccCard).getByTestId('view-document-btn-doc-pcc-sub'));
      expect(screen.queryByTestId('preview-view-rejection-details-btn')).not.toBeInTheDocument();
      expect(await screen.findByRole('button', { name: /Approve Check/i })).toBeInTheDocument();
      expect(screen.getByRole('button', { name: /^Reject$/i })).toBeInTheDocument();
      await user.click(screen.getByRole('button', { name: /Close Preview/i }));

      // 4. Verification Executive sees NO Reopen button in IDENTITY Rejection Details
      await user.click(within(idCard).getByTestId('doc-view-rejection-details-btn-doc-aadhaar-rej'));
      const execRejPanel = await screen.findByTestId('rejection-details-panel');
      expect(within(execRejPanel).queryByTestId('reopen-rejected-check-btn')).not.toBeInTheDocument();
    });

    it('renders distinct rejection details for each rejected check when multiple checks are rejected in the same dossier', async () => {
      const user = userEvent.setup();
      const base = createRejectedIdentityDossier();
      const multiRejectedDossier = createRejectedIdentityDossier({
        submittedDocuments: [
          ...base.submittedDocuments!,
          {
            id: 'doc-addr-old-02',
            documentId: 'doc-addr-old-02',
            documentTypeName: 'Residential Address Proof',
            checkType: 'ADDRESS',
            checkTitle: 'Address Proof',
            checkId: 'chk-addr-rej-02',
            status: 'UPLOADED',
            availability: 'AVAILABLE',
            available: true,
            reviewable: true,
            submittedAt: '2026-11-28T09:35:00.000Z',
          },
        ],
        checks: {
          IDENTITY: base.checks.IDENTITY,
          ADDRESS: {
            id: 'chk-addr-rej-02',
            checkId: 'chk-addr-rej-02',
            type: 'ADDRESS',
            title: 'Address Proof',
            status: 'REJECTED',
            required: true,
            evaluationMethod: 'DOCUMENT_INSPECTION',
            rejectionCode: 'DOCUMENT_EXPIRED',
            rejectionCategory: 'DOCUMENT_EXPIRED',
            rejectionRemarks: 'Electricity bill is from 2024; upload a bill from the last 3 months.',
            decidedAt: '2026-11-29T15:10:00.000Z',
            verifiedBy: 'exec-anita-02',
            documentMetadata: {
              id: 'doc-addr-old-02',
              documentId: 'doc-addr-old-02',
              documentTypeName: 'Residential Address Proof',
              checkType: 'ADDRESS',
              checkId: 'chk-addr-rej-02',
              available: true,
              reviewable: true,
            },
          },
        },
      });

      useAuthStore.getState().setSession(
        {
          id: 'super-admin-01',
          name: 'Super Admin',
          email: 'superadmin@sevanest.example.com',
          role: 'SUPER_ADMIN',
          permissions: getDefaultPermissionsForRole('SUPER_ADMIN'),
        },
        'super-token',
        'super-refresh'
      );
      vi.spyOn(verificationRepository, 'getDossierById').mockResolvedValue(multiRejectedDossier);

      renderDossierModal(multiRejectedDossier);
      const dialog = await screen.findByRole('dialog');
      await user.click(within(dialog).getByRole('button', { name: /^Next/i }));

      // Check IDENTITY rejection details
      const idCard = await screen.findByTestId('document-box-doc-id-old-01');
      await user.click(within(idCard).getByTestId('doc-view-rejection-details-btn-doc-id-old-01'));
      const idPanel = await screen.findByTestId('rejection-details-panel');
      expect(within(idPanel).getByTestId('rejection-details-reason-text')).toHaveTextContent(
        'Aadhaar photo and number are cropped and too blurry to verify.'
      );
      expect(within(idPanel).getByTestId('reopen-rejected-check-btn')).toBeEnabled();
      await user.click(within(idPanel).getByTestId('close-rejection-details-panel'));

      // Check ADDRESS rejection details show its own reason, not IDENTITY's
      const addrCard = screen.getByTestId('document-box-doc-addr-old-02');
      await user.click(within(addrCard).getByTestId('doc-view-rejection-details-btn-doc-addr-old-02'));
      const addrPanel = await screen.findByTestId('rejection-details-panel');
      expect(within(addrPanel).getByTestId('rejection-details-reason-text')).toHaveTextContent(
        'Electricity bill is from 2024; upload a bill from the last 3 months.'
      );
      expect(within(addrPanel).getByTestId('rejection-details-reason-text')).not.toHaveTextContent(
        'Aadhaar photo'
      );
      expect(within(addrPanel).getByTestId('reopen-rejected-check-btn')).toBeEnabled();
    });
  });

  describe('Resubmitted document single-badge precedence', () => {
    it('shows only Submitted for first-time submissions, only Re-submitted for resubmitted replacements, only Recheck In Review while in review, and only Approved for approved checks', async () => {
      const user = userEvent.setup();
      const realRepo = new VerificationRepositoryImpl();

      vi.spyOn(httpClient, 'get').mockImplementation(async (url: string) => {
        if (url.endsWith('/verification')) {
          return {
            data: {
              workerId: 'wrk-badges-01',
              applicationStatus: 'SUBMITTED',
              level: 'IN_PROGRESS',
              requiredChecks: ['IDENTITY', 'ADDRESS', 'POLICE_CLEARANCE', 'LICENSE'],
              checks: [
                {
                  // 1. Rejected previously, replacement uploaded -> only Re-submitted
                  checkId: 'chk-id-resub',
                  checkType: 'IDENTITY',
                  title: 'Identity Proof',
                  status: 'SUBMITTED',
                  required: true,
                  evaluationMethod: 'DOCUMENT_INSPECTION',
                  documents: [
                    {
                      documentId: 'doc-id-old',
                      documentType: 'IDENTITY',
                      documentTypeName: 'Aadhaar Identity Card',
                      status: 'UPLOADED',
                      availability: 'AVAILABLE',
                      available: true,
                      reviewable: true,
                      createdAt: '2026-11-28T09:00:00.000Z',
                    },
                    {
                      documentId: 'doc-id-new',
                      documentType: 'IDENTITY',
                      documentTypeName: 'Aadhaar Identity Card',
                      status: 'UPLOADED',
                      availability: 'AVAILABLE',
                      available: true,
                      reviewable: true,
                      createdAt: '2026-12-01T09:00:00.000Z',
                    },
                  ],
                  history: [
                    {
                      fromStatus: 'IN_REVIEW',
                      toStatus: 'REJECTED',
                      rejectionCode: 'BLURRY_IMAGE',
                      remarks: 'Blurry Aadhaar scan.',
                      actorUserId: 'exec-01',
                      createdAt: '2026-11-29T10:00:00.000Z',
                    },
                    {
                      fromStatus: 'REJECTED',
                      toStatus: 'SUBMITTED',
                      actorUserId: 'wrk-badges-01',
                      createdAt: '2026-12-01T09:01:00.000Z',
                    },
                  ],
                },
                {
                  // 2. First-time submission (even with recent timestamp & no rejection history) -> only Submitted
                  checkId: 'chk-addr-first',
                  checkType: 'ADDRESS',
                  title: 'Address Proof',
                  status: 'SUBMITTED',
                  required: true,
                  evaluationMethod: 'DOCUMENT_INSPECTION',
                  documents: [
                    {
                      documentId: 'doc-addr-first',
                      documentType: 'ADDRESS',
                      documentTypeName: 'Residential Address Proof',
                      status: 'UPLOADED',
                      availability: 'AVAILABLE',
                      available: true,
                      reviewable: true,
                      createdAt: '2026-12-01T09:05:00.000Z',
                    },
                  ],
                  history: [
                    {
                      fromStatus: null,
                      toStatus: 'SUBMITTED',
                      actorUserId: 'wrk-badges-01',
                      createdAt: '2026-12-01T09:05:00.000Z',
                    },
                  ],
                },
                {
                  // 3. Resubmitted check currently IN_REVIEW -> only Recheck In Review
                  checkId: 'chk-pcc-inrev',
                  checkType: 'POLICE_CLEARANCE',
                  title: 'Police Clearance Certificate',
                  status: 'IN_REVIEW',
                  required: true,
                  evaluationMethod: 'CERTIFICATE_TRACKING',
                  documents: [
                    {
                      documentId: 'doc-pcc-new',
                      documentType: 'POLICE_CLEARANCE',
                      documentTypeName: 'Police Clearance Certificate',
                      status: 'UPLOADED',
                      availability: 'AVAILABLE',
                      available: true,
                      reviewable: true,
                      createdAt: '2026-12-01T09:10:00.000Z',
                    },
                  ],
                  history: [
                    {
                      fromStatus: 'IN_REVIEW',
                      toStatus: 'REJECTED',
                      rejectionCode: 'DOCUMENT_EXPIRED',
                      remarks: 'Expired PCC.',
                      actorUserId: 'exec-01',
                      createdAt: '2026-11-29T11:00:00.000Z',
                    },
                    {
                      fromStatus: 'REJECTED',
                      toStatus: 'SUBMITTED',
                      actorUserId: 'wrk-badges-01',
                      createdAt: '2026-12-01T09:10:00.000Z',
                    },
                    {
                      fromStatus: 'SUBMITTED',
                      toStatus: 'IN_REVIEW',
                      actorUserId: 'exec-verif-1',
                      createdAt: '2026-12-01T09:15:00.000Z',
                    },
                  ],
                },
                {
                  // 4. Approved check -> only Approved
                  checkId: 'chk-lic-app',
                  checkType: 'LICENSE',
                  title: 'Trade / Driving License',
                  status: 'APPROVED',
                  required: false,
                  evaluationMethod: 'DOCUMENT_INSPECTION',
                  remarks: 'Verified and approved by Verification Executive',
                  documents: [
                    {
                      documentId: 'doc-lic-app',
                      documentType: 'LICENSE',
                      documentTypeName: 'Driving / Trade License',
                      status: 'UPLOADED',
                      availability: 'AVAILABLE',
                      available: true,
                      reviewable: true,
                      createdAt: '2026-11-28T09:20:00.000Z',
                    },
                  ],
                },
              ],
            },
          };
        }
        return {
          data: {
            id: 'wrk-badges-01',
            name: 'Asha Devi',
            onboardingStatus: 'SUBMITTED',
          },
        };
      });

      const mappedDossier = await realRepo.getDossierById('wrk-badges-01');
      expect(mappedDossier).not.toBeNull();
      vi.spyOn(verificationRepository, 'getDossierById').mockResolvedValue(mappedDossier!);

      renderDossierModal(mappedDossier!);
      const dialog = await screen.findByRole('dialog');
      await user.click(within(dialog).getByRole('button', { name: /^Next/i }));

      // 1. Resubmitted check -> ONLY Re-submitted (never Submitted)
      const idCard = await screen.findByTestId('document-box-doc-id-new');
      const idStatuses = within(idCard).getAllByRole('status');
      expect(idStatuses).toHaveLength(1);
      expect(idStatuses[0]).toHaveTextContent(/^Re-submitted$/);
      expect(within(idCard).queryByText(/^Submitted$/i)).not.toBeInTheDocument();

      // 2. First-time submission -> ONLY Submitted (never Re-submitted)
      const addrCard = screen.getByTestId('document-box-doc-addr-first');
      const addrStatuses = within(addrCard).getAllByRole('status');
      expect(addrStatuses).toHaveLength(1);
      expect(addrStatuses[0]).toHaveTextContent(/^Submitted$/);
      expect(within(addrCard).queryByText(/Re-submitted/i)).not.toBeInTheDocument();

      // 3. Resubmitted check in review -> ONLY Recheck In Review (never In review or Submitted)
      const pccCard = screen.getByTestId('document-box-doc-pcc-new');
      const pccStatuses = within(pccCard).getAllByRole('status');
      expect(pccStatuses).toHaveLength(1);
      expect(pccStatuses[0]).toHaveTextContent(/^Recheck In Review$/);
      expect(within(pccCard).queryByText(/^In review$/i)).not.toBeInTheDocument();
      expect(within(pccCard).queryByText(/^Submitted$/i)).not.toBeInTheDocument();

      // 4. Approved check -> ONLY Approved
      const licCard = screen.getByTestId('document-box-doc-lic-app');
      const licStatuses = within(licCard).getAllByRole('status');
      expect(licStatuses).toHaveLength(1);
      expect(licStatuses[0]).toHaveTextContent(/^Approved$/);
      expect(within(licCard).queryByText(/Re-submitted|Submitted|Recheck/i)).not.toBeInTheDocument();

      // Also verify Document Preview header renders a single Re-submitted badge for resubmitted doc
      await user.click(within(idCard).getByTestId('view-document-btn-doc-id-new'));
      const previewBadge = await screen.findByTestId('preview-recheck-submitted-badge');
      expect(previewBadge).toHaveTextContent(/^Re-submitted$/);
      // Preview overlay must not show a duplicate generic Submitted badge next to preview-recheck-submitted-badge
      expect(within(previewBadge.parentElement!).getAllByRole('status')).toHaveLength(1);
    });

    it('keeps rejected check with no replacement as Rejected without showing Re-submitted', async () => {
      const user = userEvent.setup();
      const dossier = createRejectedIdentityDossier();
      vi.spyOn(verificationRepository, 'getDossierById').mockResolvedValue(dossier);

      renderDossierModal(dossier);
      const dialog = await screen.findByRole('dialog');
      await user.click(within(dialog).getByRole('button', { name: /^Next/i }));

      const idCard = await screen.findByTestId('document-box-doc-id-old-01');
      const idStatuses = within(idCard).getAllByRole('status');
      expect(idStatuses).toHaveLength(1);
      expect(idStatuses[0]).toHaveTextContent(/^Rejected$/);
      expect(within(idCard).queryByText(/Re-submitted|Submitted/i)).not.toBeInTheDocument();
    });
  });
});
