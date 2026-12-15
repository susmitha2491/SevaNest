import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { render, screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { WorkerVerificationReviewModal } from '../features/verification/presentation/WorkerVerificationReviewModal';
import { verificationRepository } from '../features/verification/data/verificationRepository';
import { extractCheckRejectionDetails } from '../features/verification/domain/rejectionDetails';
import { useAuthStore } from '../core/auth/authStore';
import { getDefaultPermissionsForRole } from '../features/auth/data/authRepository';
import { VerificationCheck, VerificationDossier } from '../features/verification/domain/types';

function setVerifExecSession() {
  useAuthStore.getState().setSession(
    {
      id: '01a12fa2-3c86-7560-aff4-2da59d4b0a9e',
      name: 'Verification Executive',
      email: 'verification.executive@sevanest.example.com',
      role: 'VERIFICATION_EXECUTIVE',
      permissions: getDefaultPermissionsForRole('VERIFICATION_EXECUTIVE'),
    },
    've-access-token',
    've-refresh-token'
  );
}

function renderDossierModal(props: {
  dossierId: string;
  initialDossier?: VerificationDossier;
  onClose?: () => void;
  readOnly?: boolean;
}) {
  const client = new QueryClient({
    defaultOptions: {
      queries: { retry: false, gcTime: 0 },
      mutations: { retry: false },
    },
  });

  return render(
    <QueryClientProvider client={client}>
      <WorkerVerificationReviewModal
        dossierId={props.dossierId}
        initialDossier={props.initialDossier}
        onClose={props.onClose || vi.fn()}
        readOnly={props.readOnly}
      />
    </QueryClientProvider>
  );
}

function makeRepeatedBlurryIdentityDossier(
  identityOverrides?: Partial<VerificationCheck>
): VerificationDossier {
  const identityCheck: VerificationCheck = {
    id: '01a26337-280b-72dc-8424-b7537bf2ddf4',
    checkId: '01a26337-280b-72dc-8424-b7537bf2ddf4',
    type: 'IDENTITY',
    title: 'Identity Proof',
    status: 'REJECTED',
    required: true,
    evaluationMethod: 'DOCUMENT_INSPECTION',
    rejectionCategory: 'BLURRY_IMAGE',
    rejectionCode: 'BLURRY_IMAGE',
    rejectionMessage: 'Document image is blurry or unreadable. Please upload a clear, well-lit photo.',
    rejectionRemarks: 'unclear',
    terminal: false,
    decidedAt: '2026-12-14T04:22:31.206Z',
    verifiedBy: '01a12fa2-3c86-7560-aff4-2da59d4b0a9e',
    documentMetadata: {
      id: '01a26339-022e-75be-8cac-c4e00467e822',
      documentId: '01a26339-022e-75be-8cac-c4e00467e822',
      documentTypeName: 'Government Identity Proof',
      checkType: 'IDENTITY',
      checkTitle: 'Identity Proof',
      checkId: '01a26337-280b-72dc-8424-b7537bf2ddf4',
      status: 'UPLOADED',
      availability: 'AVAILABLE',
      available: true,
      reviewable: true,
      submitted: true,
      submittedAt: '2026-12-11T03:50:10.222Z',
    },
    documents: [
      {
        id: '01a26337-draft-discarded',
        documentId: '01a26337-draft-discarded',
        documentTypeName: 'Government Identity Proof',
        checkType: 'IDENTITY',
        checkTitle: 'Identity Proof',
        checkId: '01a26337-280b-72dc-8424-b7537bf2ddf4',
        status: 'PENDING_UPLOAD',
        availability: 'DISCARDED',
        available: false,
        reviewable: false,
        submitted: false,
        submittedAt: '2026-12-11T03:47:00.000Z',
      },
      {
        id: '01a26337-286c-75bd-aee2-4feda90892c6',
        documentId: '01a26337-286c-75bd-aee2-4feda90892c6',
        documentTypeName: 'Government Identity Proof',
        checkType: 'IDENTITY',
        checkTitle: 'Identity Proof',
        checkId: '01a26337-280b-72dc-8424-b7537bf2ddf4',
        status: 'UPLOADED',
        availability: 'AVAILABLE',
        available: true,
        reviewable: true,
        submitted: true,
        submittedAt: '2026-12-11T03:48:08.940Z',
      },
      {
        id: '01a26339-022e-75be-8cac-c4e00467e822',
        documentId: '01a26339-022e-75be-8cac-c4e00467e822',
        documentTypeName: 'Government Identity Proof',
        checkType: 'IDENTITY',
        checkTitle: 'Identity Proof',
        checkId: '01a26337-280b-72dc-8424-b7537bf2ddf4',
        status: 'UPLOADED',
        availability: 'AVAILABLE',
        available: true,
        reviewable: true,
        submitted: true,
        submittedAt: '2026-12-11T03:50:10.222Z',
      },
    ],
    previousDocuments: [
      {
        id: '01a26337-286c-75bd-aee2-4feda90892c6',
        documentId: '01a26337-286c-75bd-aee2-4feda90892c6',
        documentTypeName: 'Government Identity Proof',
        checkType: 'IDENTITY',
        checkTitle: 'Identity Proof',
        checkId: '01a26337-280b-72dc-8424-b7537bf2ddf4',
        status: 'UPLOADED',
        availability: 'AVAILABLE',
        available: true,
        reviewable: true,
        submitted: true,
        submittedAt: '2026-12-11T03:48:08.940Z',
      },
    ],
    history: [
      {
        fromStatus: 'NOT_SUBMITTED',
        toStatus: 'SUBMITTED',
        actorUserId: '01a26331-7904-722b-931d-be0c458f7f3d',
        remarks: null,
        createdAt: '2026-12-11T03:48:11.031Z',
      },
      {
        fromStatus: 'SUBMITTED',
        toStatus: 'IN_REVIEW',
        actorUserId: '01a12fa2-3c86-7560-aff4-2da59d4b0a9e',
        remarks: null,
        createdAt: '2026-12-11T03:48:56.420Z',
      },
      {
        fromStatus: 'IN_REVIEW',
        toStatus: 'REJECTED',
        actorUserId: '01a12fa2-3c86-7560-aff4-2da59d4b0a9e',
        rejectionCode: 'BLURRY_IMAGE',
        remarks: 'unclear',
        createdAt: '2026-12-11T03:49:08.158Z',
      },
      {
        fromStatus: 'REJECTED',
        toStatus: 'SUBMITTED',
        actorUserId: '01a26331-7904-722b-931d-be0c458f7f3d',
        remarks: null,
        createdAt: '2026-12-11T03:50:12.229Z',
      },
      {
        fromStatus: 'SUBMITTED',
        toStatus: 'IN_REVIEW',
        actorUserId: '01a12fa2-3c86-7560-aff4-2da59d4b0a9e',
        remarks: null,
        createdAt: '2026-12-14T04:22:15.317Z',
      },
      {
        fromStatus: 'IN_REVIEW',
        toStatus: 'REJECTED',
        actorUserId: '01a12fa2-3c86-7560-aff4-2da59d4b0a9e',
        rejectionCode: 'BLURRY_IMAGE',
        remarks: 'unclear',
        createdAt: '2026-12-14T04:22:31.223Z',
      },
    ],
    ...identityOverrides,
  };

  return {
    id: '01a26331-7d15-77f6-be61-201801269dcd',
    workerId: '01a26331-7d15-77f6-be61-201801269dcd',
    applicationId: 'SEVA00000096',
    workerName: 'Kunar',
    category: 'Cook',
    locality: 'Madhapur, Hyderabad',
    phoneMasked: '+91 90000 *****',
    submissionTime: '2026-12-11T03:48:11.031Z',
    status: 'ACTION_REQUIRED',
    applicationStatus: 'ACTION_REQUIRED',
    level: 'IN_PROGRESS',
    preCheckOtpVerified: true,
    requiredChecks: ['IDENTITY'],
    submittedDocuments: [identityCheck.documentMetadata!],
    checks: {
      IDENTITY: identityCheck,
      ADDRESS: {
        id: 'chk-addr-96',
        checkId: 'chk-addr-96',
        type: 'ADDRESS',
        title: 'Address Proof',
        status: 'APPROVED',
        required: false,
        evaluationMethod: 'DOCUMENT_INSPECTION',
      },
    },
  };
}

function makeEligibleDossierWithOptionalSubmittedLicense(
  overrides?: Partial<VerificationDossier>
): VerificationDossier {
  return {
    id: '01a272a9-58da-721c-bbf0-85f063792caf',
    workerId: '01a272a9-58da-721c-bbf0-85f063792caf',
    applicationId: 'SEVA00000099',
    workerName: 'QA Worker',
    category: 'Cleaning Helper',
    categories: ['Cleaning Helper'],
    locality: 'HITEC City, Hyderabad',
    phoneMasked: '+91 98765 *****',
    submissionTime: '2026-12-14T03:50:56.186Z',
    status: 'IN_REVIEW',
    applicationStatus: 'UNDER_REVIEW',
    level: 'VERIFIED',
    preCheckOtpVerified: true,
    requiredChecks: ['IDENTITY'],
    submittedDocuments: [
      {
        id: 'doc-id-99',
        documentId: 'doc-id-99',
        documentTypeName: 'Government Identity Proof',
        checkType: 'IDENTITY',
        checkTitle: 'Identity Proof',
        checkId: 'chk-id-99',
        status: 'UPLOADED',
        availability: 'AVAILABLE',
        available: true,
        reviewable: true,
      },
      {
        id: 'doc-lic-99',
        documentId: 'doc-lic-99',
        documentTypeName: 'Driving License',
        checkType: 'LICENSE',
        checkTitle: 'Commercial / Driving License Verification',
        checkId: 'chk-lic-99',
        status: 'UPLOADED',
        availability: 'AVAILABLE',
        available: true,
        reviewable: true,
      },
    ],
    checks: {
      IDENTITY: {
        id: 'chk-id-99',
        checkId: 'chk-id-99',
        type: 'IDENTITY',
        title: 'Identity Proof',
        status: 'APPROVED',
        required: true,
        evaluationMethod: 'DOCUMENT_INSPECTION',
      },
      ADDRESS: {
        id: 'chk-addr-99',
        checkId: 'chk-addr-99',
        type: 'ADDRESS',
        title: 'Address Proof',
        status: 'APPROVED',
        required: false,
        evaluationMethod: 'DOCUMENT_INSPECTION',
      },
      EMERGENCY_CONTACT: {
        id: 'chk-ec-99',
        checkId: 'chk-ec-99',
        type: 'EMERGENCY_CONTACT',
        title: 'Emergency Contact',
        status: 'APPROVED',
        required: false,
        evaluationMethod: 'TELEPHONIC_VETTING',
      },
      REFERENCE: {
        id: 'chk-ref-99',
        checkId: 'chk-ref-99',
        type: 'REFERENCE',
        title: 'Employer Reference',
        status: 'APPROVED',
        required: false,
        evaluationMethod: 'TELEPHONIC_VETTING',
      },
      POLICE_CLEARANCE: {
        id: 'chk-pcc-99',
        checkId: 'chk-pcc-99',
        type: 'POLICE_CLEARANCE',
        title: 'Police Certificate',
        status: 'APPROVED',
        required: false,
        evaluationMethod: 'CERTIFICATE_TRACKING',
      },
      LICENSE: {
        id: 'chk-lic-99',
        checkId: 'chk-lic-99',
        type: 'LICENSE',
        title: 'Commercial / Driving License Verification',
        status: 'SUBMITTED',
        required: false,
        evaluationMethod: 'DOCUMENT_INSPECTION',
      },
    },
    ...overrides,
  };
}

describe('Worker Verification — Identity Proof Attempt Policy & Step 4 Immediate Close Dossier', () => {
  beforeEach(() => {
    vi.restoreAllMocks();
    setVerifExecSession();
    vi.spyOn(verificationRepository, 'getSignedDocumentUrl').mockResolvedValue({
      signedUrl: 'https://vault.sevanest.example/signed/doc.pdf',
      url: 'https://vault.sevanest.example/signed/doc.pdf',
      mimeType: 'application/pdf',
      expiresAt: '2026-12-16T10:00:00.000Z',
    });
  });

  afterEach(() => {
    vi.restoreAllMocks();
  });

  it('Issue 1a: displays accurate repeated BLURRY_IMAGE rejection & submission counts without inventing a retry cap', async () => {
    const user = userEvent.setup();
    const dossier = makeRepeatedBlurryIdentityDossier();
    vi.spyOn(verificationRepository, 'getDossierById').mockResolvedValue(dossier);

    renderDossierModal({ dossierId: dossier.workerId, initialDossier: dossier });
    const dialog = await screen.findByRole('dialog');

    await user.click(within(dialog).getByRole('button', { name: /^Next/i }));
    await user.click(await screen.findByTestId('doc-view-rejection-details-btn-01a26339-022e-75be-8cac-c4e00467e822'));

    const panel = await screen.findByTestId('rejection-details-panel');
    expect(within(panel).getByTestId('rejection-details-attempt-policy')).toBeInTheDocument();
    expect(within(panel).getByTestId('rejection-details-policy-badge')).toHaveTextContent(
      'No Retry Limit Configured'
    );
    // Counts only genuine confirmed submissions (2), ignoring the DISCARDED/PENDING_UPLOAD draft
    expect(within(panel).getByTestId('rejection-details-submission-count')).toHaveTextContent(
      'Recorded Submissions: 2'
    );
    expect(within(panel).getByTestId('rejection-details-rejection-count')).toHaveTextContent(
      'Recorded Rejections: 2'
    );
    expect(within(panel).queryByText(/3 attempts/i)).not.toBeInTheDocument();
    expect(within(panel).getByTestId('rejection-details-current-doc')).toBeInTheDocument();
    expect(
      within(panel).getByTestId('rejection-details-previous-doc-01a26337-286c-75bd-aee2-4feda90892c6')
    ).toBeInTheDocument();
    expect(
      within(panel).queryByTestId('rejection-details-previous-doc-01a26337-draft-discarded')
    ).not.toBeInTheDocument();
    expect(within(panel).queryByText(/Terminal Disqualification/i)).not.toBeInTheDocument();
  });

  it('Issue 1b: reflects authoritative server retry limits & escalation metadata when supplied by backend', async () => {
    const details = extractCheckRejectionDetails({
      ...makeRepeatedBlurryIdentityDossier().checks.IDENTITY,
      maxAttempts: 3,
      remainingAttempts: 1,
    });
    expect(details.attemptPolicy.status).toBe('SERVER_TRACKED');
    expect(details.attemptPolicy.hasAuthoritativeLimit).toBe(true);
    expect(details.attemptPolicy.maxAttempts).toBe(3);
    expect(details.attemptPolicy.remainingAttempts).toBe(1);

    const user = userEvent.setup();
    const escalatedDossier = makeRepeatedBlurryIdentityDossier({
      maxAttempts: 3,
      escalationThreshold: 2,
      isEscalated: true,
      remainingAttempts: 1,
    });
    vi.spyOn(verificationRepository, 'getDossierById').mockResolvedValue(escalatedDossier);

    renderDossierModal({ dossierId: escalatedDossier.workerId, initialDossier: escalatedDossier });
    const dialog = await screen.findByRole('dialog');
    await user.click(within(dialog).getByRole('button', { name: /^Next/i }));
    await user.click(await screen.findByTestId('doc-view-rejection-details-btn-01a26339-022e-75be-8cac-c4e00467e822'));

    const panel = await screen.findByTestId('rejection-details-panel');
    expect(within(panel).getByTestId('rejection-details-policy-badge')).toHaveTextContent(
      'Escalated Review Threshold Reached'
    );
    expect(within(panel).getByTestId('rejection-details-max-attempts')).toHaveTextContent(
      'Configured Retry Limit: 2 / 3 (1 remaining)'
    );
    expect(within(panel).getByTestId('rejection-details-escalation-threshold')).toHaveTextContent(
      'Escalation Threshold: 2 rejections'
    );
  });

  it('Issue 1c: exposes View Rejection Details on resubmitted Identity Proof card preserving prior BLURRY_IMAGE history', async () => {
    const user = userEvent.setup();
    const resubmitted = makeRepeatedBlurryIdentityDossier({
      status: 'SUBMITTED',
      rejectionCode: undefined,
      rejectionCategory: undefined,
      rejectionRemarks: undefined,
    });
    vi.spyOn(verificationRepository, 'getDossierById').mockResolvedValue(resubmitted);

    renderDossierModal({ dossierId: resubmitted.workerId, initialDossier: resubmitted });
    const dialog = await screen.findByRole('dialog');
    await user.click(within(dialog).getByRole('button', { name: /^Next/i }));

    await user.click(await screen.findByTestId('doc-view-rejection-details-btn-01a26339-022e-75be-8cac-c4e00467e822'));
    const panel = await screen.findByTestId('rejection-details-panel');
    expect(within(panel).getByTestId('rejection-details-rejection-count')).toHaveTextContent('Recorded Rejections: 2');
    expect(within(panel).getByText(/BLURRY_IMAGE/i)).toBeInTheDocument();
  });

  it('Issue 2a: Verification Executive final approval immediately enters read-only Step 4 and replaces Reject/Approve with Close Dossier', async () => {
    const user = userEvent.setup();
    const handleClose = vi.fn();
    let backendSignedOff = false;

    const initial = makeEligibleDossierWithOptionalSubmittedLicense();
    const approved = makeEligibleDossierWithOptionalSubmittedLicense({
      status: 'APPROVED',
      applicationStatus: 'VERIFIED',
      level: 'VERIFIED',
      signedOffAt: '2026-12-14T03:55:58.749Z',
    });

    vi.spyOn(verificationRepository, 'getDossierById').mockImplementation(async () =>
      backendSignedOff ? approved : initial
    );
    const approveSpy = vi
      .spyOn(verificationRepository, 'approveApplicationAndOnboardWorker')
      .mockImplementation(async () => {
        backendSignedOff = true;
        return {
          success: true,
          workerId: initial.workerId,
          status: 'VERIFIED',
          applicationStatus: 'VERIFIED',
          level: 'VERIFIED',
          signedOffAt: '2026-12-14T03:55:58.749Z',
          activated: false,
          signedOff: true,
          acceptedAt: '2026-12-14T03:55:58.749Z',
        };
      });

    renderDossierModal({
      dossierId: initial.workerId,
      initialDossier: initial,
      onClose: handleClose,
    });

    const dialog = await screen.findByRole('dialog');
    await user.click(within(dialog).getByTestId('step-bubble-4'));
    expect(await screen.findByTestId('step4-final-review-page')).toBeInTheDocument();

    const approveBtn = screen.getByTestId('approve-verification-worker-btn');
    expect(approveBtn).toBeEnabled();
    expect(screen.getByTestId('reject-application-btn')).toBeInTheDocument();

    await user.click(approveBtn);
    await user.click(await screen.findByRole('button', { name: /Confirm Final Approval/i }));

    await waitFor(() => {
      expect(approveSpy).toHaveBeenCalledTimes(1);
    });

    // Immediately transitions header, banner, Step 4 read-only summary, and footer Close Dossier without closing modal
    expect(
      await within(dialog).findByText(/Verification Approved & Complete — Dossier is in Read-Only Mode/i)
    ).toBeInTheDocument();
    expect(within(dialog).getByTestId('step4-final-review-page')).toBeInTheDocument();
    expect(within(dialog).getByTestId('step4-application-eligibility-card')).toHaveTextContent('Approved & signed off');
    expect(within(dialog).queryByTestId('reject-application-btn')).not.toBeInTheDocument();
    expect(within(dialog).queryByTestId('approve-verification-worker-btn')).not.toBeInTheDocument();
    expect(within(dialog).queryByTestId('step4-executive-remarks-input')).not.toBeInTheDocument();

    const closeDossierBtn = await within(dialog).findByTestId('close-approved-dossier-btn');
    expect(closeDossierBtn).toHaveTextContent('Close Dossier');
    await user.click(closeDossierBtn);
    expect(handleClose).toHaveBeenCalledTimes(1);
  });

  it('Issue 2b: retains immediate Close Dossier read-only state even if getDossierById refetch returns stale pre-approval snapshot', async () => {
    const user = userEvent.setup();
    const staleInitial = makeEligibleDossierWithOptionalSubmittedLicense();
    vi.spyOn(verificationRepository, 'getDossierById').mockResolvedValue(staleInitial);
    vi.spyOn(verificationRepository, 'approveApplicationAndOnboardWorker').mockResolvedValue({
      success: true,
      workerId: staleInitial.workerId,
      status: 'VERIFIED',
      applicationStatus: 'VERIFIED',
      level: 'VERIFIED',
      signedOffAt: '2026-12-14T03:55:58.749Z',
      activated: false,
      signedOff: true,
    });

    renderDossierModal({ dossierId: staleInitial.workerId, initialDossier: staleInitial });
    const dialog = await screen.findByRole('dialog');
    await user.click(within(dialog).getByTestId('step-bubble-4'));
    await user.click(await screen.findByTestId('approve-verification-worker-btn'));
    await user.click(await screen.findByRole('button', { name: /Confirm Final Approval/i }));

    expect(await within(dialog).findByTestId('close-approved-dossier-btn')).toBeInTheDocument();
    expect(within(dialog).queryByTestId('approve-verification-worker-btn')).not.toBeInTheDocument();
    expect(within(dialog).queryByTestId('reject-application-btn')).not.toBeInTheDocument();
  });

  it('Issue 2c: reopened VERIFIED dossier (with optional SUBMITTED check like SEVA00000099) renders read-only & Close Dossier', async () => {
    const user = userEvent.setup();
    const handleClose = vi.fn();
    const verifiedDossier = makeEligibleDossierWithOptionalSubmittedLicense({
      status: 'APPROVED',
      applicationStatus: 'VERIFIED',
      level: 'VERIFIED',
      signedOffAt: '2026-12-14T03:55:58.749Z',
    });
    vi.spyOn(verificationRepository, 'getDossierById').mockResolvedValue(verifiedDossier);

    renderDossierModal({
      dossierId: verifiedDossier.workerId,
      initialDossier: verifiedDossier,
      onClose: handleClose,
    });

    const dialog = await screen.findByRole('dialog');
    expect(
      await within(dialog).findByText(/Verification Approved & Complete — Dossier is in Read-Only Mode/i)
    ).toBeInTheDocument();

    await user.click(within(dialog).getByTestId('step-bubble-4'));
    const closeBtn = await within(dialog).findByTestId('close-approved-dossier-btn');
    expect(closeBtn).toHaveTextContent('Close Dossier');
    expect(within(dialog).queryByTestId('reject-application-btn')).not.toBeInTheDocument();
    expect(within(dialog).queryByTestId('approve-verification-worker-btn')).not.toBeInTheDocument();

    await user.click(closeBtn);
    expect(handleClose).toHaveBeenCalledTimes(1);
  });

  it('Issue 2d: failed backend approval never transitions to read-only approved state or Close Dossier', async () => {
    const user = userEvent.setup();
    const initial = makeEligibleDossierWithOptionalSubmittedLicense();
    vi.spyOn(verificationRepository, 'getDossierById').mockResolvedValue(initial);
    vi.spyOn(verificationRepository, 'approveApplicationAndOnboardWorker').mockRejectedValue(
      new Error('Sign-off conflict: backend persistence failed')
    );

    renderDossierModal({ dossierId: initial.workerId, initialDossier: initial });
    const dialog = await screen.findByRole('dialog');
    await user.click(within(dialog).getByTestId('step-bubble-4'));
    await user.click(await screen.findByTestId('approve-verification-worker-btn'));
    await user.click(await screen.findByRole('button', { name: /Confirm Final Approval/i }));

    expect(await screen.findByText(/Final approval failed: Sign-off conflict/i)).toBeInTheDocument();
    expect(screen.queryByTestId('close-approved-dossier-btn')).not.toBeInTheDocument();
    expect(
      screen.queryByText(/Verification Approved & Complete — Dossier is in Read-Only Mode/i)
    ).not.toBeInTheDocument();
    expect(screen.getByTestId('approve-verification-worker-btn')).toBeInTheDocument();
    expect(screen.getByTestId('reject-application-btn')).toBeInTheDocument();
  });
});
