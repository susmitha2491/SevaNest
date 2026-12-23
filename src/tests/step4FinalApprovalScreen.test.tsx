import { describe, it, expect, vi, beforeEach } from 'vitest';
import { render, screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { MemoryRouter } from 'react-router-dom';
import { WorkerVerificationReviewModal } from '../features/verification/presentation/WorkerVerificationReviewModal';
import { verificationRepository } from '../features/verification/data/verificationRepository';
import { VerificationCheck, VerificationDossier } from '../features/verification/domain/types';
import { useAuthStore } from '../core/auth/authStore';
import { PERMISSIONS } from '../core/rbac/permissions';

function renderModal(dossier: VerificationDossier, readOnly = false) {
  const queryClient = new QueryClient({
    defaultOptions: {
      queries: { retry: false, gcTime: 0 },
      mutations: { retry: false },
    },
  });

  return render(
    <QueryClientProvider client={queryClient}>
      <MemoryRouter>
        <WorkerVerificationReviewModal
          dossierId={dossier.workerId}
          initialDossier={dossier}
          onClose={vi.fn()}
          readOnly={readOnly}
        />
      </MemoryRouter>
    </QueryClientProvider>
  );
}

function buildStep4Dossier(overrides: Partial<VerificationDossier> = {}): VerificationDossier {
  const defaultChecks: Record<string, VerificationCheck> = {
    IDENTITY: {
      id: 'chk-s4-id',
      checkId: 'chk-s4-id',
      type: 'IDENTITY',
      title: 'Identity Proof',
      status: 'APPROVED',
      required: true,
      evaluationMethod: 'DOCUMENT_INSPECTION',
      documentMetadata: {
        documentId: 'doc-s4-id',
        documentTypeName: 'Aadhaar Card',
        docNumberMasked: 'XXXX-XXXX-8899',
        mimeType: 'image/png',
        reviewable: true,
        available: true,
      },
    },
    ADDRESS: {
      id: 'chk-s4-addr',
      checkId: 'chk-s4-addr',
      type: 'ADDRESS',
      title: 'Address Proof',
      status: 'APPROVED',
      required: true,
      evaluationMethod: 'DOCUMENT_INSPECTION',
      documentMetadata: {
        documentId: 'doc-s4-addr',
        documentTypeName: 'Utility Bill',
        docNumberMasked: 'UB-4455',
        mimeType: 'application/pdf',
        reviewable: true,
        available: true,
      },
    },
    EMERGENCY_CONTACT: {
      id: 'chk-s4-ec',
      checkId: 'chk-s4-ec',
      type: 'EMERGENCY_CONTACT',
      title: 'Emergency Contact',
      status: 'APPROVED',
      required: true,
      evaluationMethod: 'TELEPHONIC_VETTING',
      contactDetails: {
        contactName: 'Suresh Verma',
        relationshipOrRole: 'Spouse',
        phoneMasked: '+91 98111 22334',
      },
    },
    REFERENCE: {
      id: 'chk-s4-ref',
      checkId: 'chk-s4-ref',
      type: 'REFERENCE',
      title: 'Employer Reference',
      status: 'APPROVED',
      required: true,
      evaluationMethod: 'TELEPHONIC_VETTING',
      notes: ['Verified 2022-2025 employment record by phone.'],
    },
    POLICE_CLEARANCE: {
      id: 'chk-s4-pcc',
      checkId: 'chk-s4-pcc',
      type: 'POLICE_CLEARANCE',
      title: 'Police Certificate',
      status: 'APPROVED',
      required: true,
      evaluationMethod: 'CERTIFICATE_TRACKING',
      referenceNumber: 'PCC-BLR-7741',
      expiresOn: '2029-08-15',
    },
  };

  return {
    id: 'W-STEP4-100',
    workerId: 'W-STEP4-100',
    applicationId: 'APP-STEP4-100',
    workerName: 'Lakshmi Devi',
    category: 'House Maid',
    categories: ['House Maid', 'Cleaning Helper'],
    locality: 'Indiranagar, Bengaluru',
    experienceYears: 6,
    phone: '+91 98450 11223',
    phoneMasked: '+91 98450 *****',
    submissionTime: '2026-12-01T08:00:00Z',
    status: 'IN_REVIEW',
    applicationStatus: 'UNDER_REVIEW',
    level: 'IN_PROGRESS',
    preCheckOtpVerified: true,
    requiredChecks: ['IDENTITY', 'ADDRESS', 'EMERGENCY_CONTACT', 'REFERENCE', 'POLICE_CLEARANCE'],
    submittedDocuments: [
      {
        id: 'doc-s4-id',
        documentId: 'doc-s4-id',
        documentTypeName: 'Aadhaar Card',
        checkType: 'IDENTITY',
        checkTitle: 'Identity Proof',
        checkId: 'chk-s4-id',
        docNumberMasked: 'XXXX-XXXX-8899',
        mimeType: 'image/png',
        sizeBytes: 96000,
        status: 'APPROVED',
        available: true,
        reviewable: true,
      },
    ],
    checks: defaultChecks as VerificationDossier['checks'],
    rejectionHistory: [],
    reconsiderationHistory: [],
    approvalHistory: [],
    ...overrides,
  };
}

describe('Step 4 — Final Review & Approval Professional Screen', () => {
  beforeEach(() => {
    vi.restoreAllMocks();
    useAuthStore.setState({
      user: {
        id: 've-step4-01',
        name: 'Verification Executive',
        email: 've@sevanest.internal',
        role: 'VERIFICATION_EXECUTIVE',
        permissions: [
          PERMISSIONS.WORKER_VIEW,
          PERMISSIONS.VERIFICATION_REVIEW,
          PERMISSIONS.VERIFICATION_DECIDE,
          PERMISSIONS.VERIFICATION_SIGNOFF,
          PERMISSIONS.VERIFICATION_DOCUMENT_VIEW,
          PERMISSIONS.WORKER_REJECT,
        ],
      },
      isAuthenticated: true,
      accessToken: 'test-token',
    });
  });

  it('1 & 2. Displays professional Worker Profile Summary, Applicant Information, and does not repeat Step 3 checklist or documents', async () => {
    const user = userEvent.setup();
    const dossier = buildStep4Dossier();
    vi.spyOn(verificationRepository, 'getDossierById').mockResolvedValue(dossier);

    renderModal(dossier);
    const dialog = await screen.findByRole('dialog');

    // Step 3 keeps full checklist cards
    await user.click(within(dialog).getByTestId('step-bubble-3'));
    expect(await within(dialog).findByTestId('check-card-POLICE_CLEARANCE')).toBeInTheDocument();

    // Step 4 displays professional Final Review & Approval screen without Step 3 checklist duplication
    await user.click(within(dialog).getByTestId('step-bubble-4'));
    const step4 = await screen.findByTestId('step4-final-review-page');

    expect(within(step4).getByText('Step 4 — Final Review & Approval')).toBeInTheDocument();
    expect(
      within(step4).getByText('Review the worker application and verification outcome before making the final decision.')
    ).toBeInTheDocument();

    const profileSummary = within(step4).getByTestId('step4-worker-profile-summary');
    expect(within(profileSummary).getByText('Lakshmi Devi')).toBeInTheDocument();
    expect(within(profileSummary).getByText(/W-STEP4-100/)).toBeInTheDocument();
    expect(within(profileSummary).getByText(/House Maid, Cleaning Helper/)).toBeInTheDocument();
    expect(within(profileSummary).getByText('+91 ******1223')).toBeInTheDocument();
    expect(within(profileSummary).queryByText('+91 98450 11223')).not.toBeInTheDocument();

    const applicantInfo = within(step4).getByTestId('step4-applicant-information');
    expect(within(applicantInfo).getByText('Applicant Information')).toBeInTheDocument();
    expect(within(applicantInfo).getByText('Lakshmi Devi')).toBeInTheDocument();
    expect(within(applicantInfo).getByText('House Maid, Cleaning Helper')).toBeInTheDocument();
    expect(within(applicantInfo).getByText('+91 ******1223')).toBeInTheDocument();
    expect(within(applicantInfo).queryByText('+91 98450 11223')).not.toBeInTheDocument();

    // Must NOT repeat Step 3 checklist table, check cards, document IDs, or reference numbers
    expect(within(step4).queryByText(/Consolidated Verification Summary/i)).not.toBeInTheDocument();
    expect(within(step4).queryByRole('table')).not.toBeInTheDocument();
    expect(within(step4).queryByTestId('check-card-IDENTITY')).not.toBeInTheDocument();
    expect(within(step4).queryByTestId('check-card-POLICE_CLEARANCE')).not.toBeInTheDocument();
    expect(within(step4).queryByText(/XXXX-XXXX-8899/)).not.toBeInTheDocument();
    expect(within(step4).queryByText(/PCC-BLR-7741/)).not.toBeInTheDocument();
  });

  it('3 & 5. Calculates eligibility accurately and ensures Not Applicable checks do not block approval', async () => {
    const user = userEvent.setup();
    const base = buildStep4Dossier();
    const dossierWithNA = buildStep4Dossier({
      checks: {
        ...base.checks,
        LICENSE: {
          id: 'chk-s4-lic',
          checkId: 'chk-s4-lic',
          type: 'LICENSE',
          title: 'Commercial / Driving License Verification',
          status: 'NOT_SUBMITTED',
          required: false,
          requirement: 'NOT_APPLICABLE',
          applicable: false,
          evaluationMethod: 'DOCUMENT_INSPECTION',
        },
      } as VerificationDossier['checks'],
    });
    vi.spyOn(verificationRepository, 'getDossierById').mockResolvedValue(dossierWithNA);

    renderModal(dossierWithNA);
    const dialog = await screen.findByRole('dialog');
    await user.click(within(dialog).getByTestId('step-bubble-4'));

    const step4 = await screen.findByTestId('step4-final-review-page');
    expect(within(step4).getByTestId('step4-verification-result-card')).toHaveTextContent('All mandatory checks passed');
    expect(within(step4).getByTestId('step4-application-eligibility-card')).toHaveTextContent('Eligible for approval');
    expect(screen.getByTestId('approve-verification-worker-btn')).toBeEnabled();
  });

  it('4. Blocks approval when mandatory checks are incomplete/rejected, when application is rejected, or when permission is restricted', async () => {
    const user = userEvent.setup();
    const base = buildStep4Dossier();

    // Case A: Mandatory check incomplete/rejected -> Step 4 remains locked
    const incompleteDossier = buildStep4Dossier({
      checks: {
        ...base.checks,
        POLICE_CLEARANCE: {
          ...base.checks.POLICE_CLEARANCE,
          status: 'SUBMITTED',
        },
      } as VerificationDossier['checks'],
    });
    vi.spyOn(verificationRepository, 'getDossierById').mockResolvedValue(incompleteDossier);

    const { unmount } = renderModal(incompleteDossier);
    const dialogA = await screen.findByRole('dialog');
    expect(within(dialogA).getByTestId('step-bubble-4')).toHaveAttribute('aria-disabled', 'true');
    await user.click(within(dialogA).getByTestId('step-bubble-4'));
    expect(within(dialogA).queryByTestId('step4-final-review-page')).not.toBeInTheDocument();
    unmount();

    // Case B: Rejected application -> Step 4 accessible showing Verification rejected & Approval blocked
    const rejectedAppDossier = buildStep4Dossier({
      status: 'REJECTED',
      applicationStatus: 'REJECTED',
      level: 'REJECTED',
      checks: {
        ...base.checks,
        REFERENCE: {
          ...base.checks.REFERENCE,
          status: 'REJECTED',
          rejectionCategory: 'BLURRY_IMAGE',
          rejectionRemarks: 'Employer number unreachable.',
        },
      } as VerificationDossier['checks'],
    });
    vi.spyOn(verificationRepository, 'getDossierById').mockResolvedValue(rejectedAppDossier);

    const viewB = renderModal(rejectedAppDossier);
    const dialogB = await screen.findByRole('dialog');
    await user.click(within(dialogB).getByTestId('step-bubble-4'));
    const step4Rejected = await screen.findByTestId('step4-final-review-page');
    expect(within(step4Rejected).getByTestId('step4-verification-result-card')).toHaveTextContent('Verification rejected');
    expect(within(step4Rejected).getByTestId('step4-application-eligibility-card')).toHaveTextContent('Approval blocked');
    expect(within(dialogB).queryByTestId('approve-verification-worker-btn')).not.toBeInTheDocument();
    viewB.unmount();

    // Case C: Mandatory checks passed but user lacks verification.signoff -> Approval blocked & button disabled
    useAuthStore.setState({
      user: {
        id: 've-no-signoff',
        name: 'Reviewer Without Signoff',
        email: 'reviewer@sevanest.internal',
        role: 'VERIFICATION_EXECUTIVE',
        permissions: [
          PERMISSIONS.WORKER_VIEW,
          PERMISSIONS.VERIFICATION_REVIEW,
          PERMISSIONS.VERIFICATION_DECIDE,
        ],
      },
      isAuthenticated: true,
      accessToken: 'test-token',
    });
    const readyDossier = buildStep4Dossier();
    vi.spyOn(verificationRepository, 'getDossierById').mockResolvedValue(readyDossier);

    renderModal(readyDossier);
    const dialogC = await screen.findByRole('dialog');
    await user.click(within(dialogC).getByTestId('step-bubble-4'));
    const step4Blocked = await screen.findByTestId('step4-final-review-page');
    expect(within(step4Blocked).getByTestId('step4-verification-result-card')).toHaveTextContent('All mandatory checks passed');
    expect(within(step4Blocked).getByTestId('step4-application-eligibility-card')).toHaveTextContent('Approval blocked');
    expect(screen.getByTestId('approve-verification-worker-btn')).toBeDisabled();
  });

  it('6 & 8. Preserves Executive Review remarks across steps/cancel, enforces 1000-char limit, and submits remarks via existing approval & rejection flows', async () => {
    const user = userEvent.setup();
    const dossier = buildStep4Dossier();
    vi.spyOn(verificationRepository, 'getDossierById').mockResolvedValue(dossier);
    const approveSpy = vi.spyOn(verificationRepository, 'approveApplicationAndOnboardWorker').mockResolvedValue({
      success: true,
      workerId: dossier.workerId,
      status: 'ACTIVE',
      activated: true,
      signedOff: true,
    });

    renderModal(dossier);
    const dialog = await screen.findByRole('dialog');
    await user.click(within(dialog).getByTestId('step-bubble-4'));

    const remarksBox = await screen.findByTestId('step4-executive-remarks-input');
    expect(remarksBox).toHaveAttribute('placeholder', 'Enter your final assessment or additional observations...');

    // Exceeding 1000 chars displays inline validation and blocks approval button
    const overLimit = 'Verified worker documents and employment record thoroughly. '.repeat(20);
    await user.click(remarksBox);
    await user.paste(overLimit);
    expect(await screen.findByTestId('step4-remarks-validation-error')).toHaveTextContent(/cannot exceed 1000 characters/i);
    expect(screen.getByTestId('approve-verification-worker-btn')).toBeDisabled();

    // Valid remark stays preserved across Step 1 -> Step 4 navigation and Cancel on ConfirmDialog
    await user.clear(remarksBox);
    await user.type(remarksBox, '  Final administrative assessment: all mandatory checks confirmed.  ');

    await user.click(within(dialog).getByTestId('step-bubble-1'));
    await user.click(within(dialog).getByTestId('step-bubble-4'));
    expect(await screen.findByTestId('step4-executive-remarks-input')).toHaveValue(
      '  Final administrative assessment: all mandatory checks confirmed.  '
    );

    await user.click(screen.getByTestId('approve-verification-worker-btn'));
    await user.click(await screen.findByRole('button', { name: /Cancel/i }));
    expect(await screen.findByTestId('step4-executive-remarks-input')).toHaveValue(
      '  Final administrative assessment: all mandatory checks confirmed.  '
    );

    // Confirm final approval submits trimmed remarks via existing API contract
    await user.click(screen.getByTestId('approve-verification-worker-btn'));
    await user.click(await screen.findByRole('button', { name: /Confirm Final Approval/i }));

    await waitFor(() => {
      expect(approveSpy).toHaveBeenCalledWith(
        'W-STEP4-100',
        'Final administrative assessment: all mandatory checks confirmed.'
      );
    });
  });

  it('6b. Reject Application workflow remains functional from Step 4', async () => {
    const user = userEvent.setup();
    const dossier = buildStep4Dossier();
    vi.spyOn(verificationRepository, 'getDossierById').mockResolvedValue(dossier);
    const rejectSpy = vi.spyOn(verificationRepository, 'rejectWorker').mockResolvedValue(undefined);

    renderModal(dossier);
    const dialog = await screen.findByRole('dialog');
    await user.click(within(dialog).getByTestId('step-bubble-4'));

    await user.click(screen.getByTestId('reject-application-btn'));
    await user.selectOptions(await screen.findByTestId('reject-app-reason-category-select'), 'BLURRY_IMAGE');
    await user.type(
      await screen.findByPlaceholderText(/Enter mandatory rejection remarks \/ rationale/i),
      'Document inconsistencies found during final administrative audit.'
    );
    await user.click(screen.getByRole('checkbox'));
    await user.click(screen.getByRole('button', { name: /Confirm Reject Application/i }));

    await waitFor(() => {
      expect(rejectSpy).toHaveBeenCalledWith(
        'W-STEP4-100',
        'BLURRY_IMAGE',
        'Document inconsistencies found during final administrative audit.'
      );
    });
  });

  it('7. Active workers undergoing document-only re-verification retain Verified/Active representation on Step 4 without reopening verification', async () => {
    const user = userEvent.setup();
    const activeWorkerRecheckDossier = buildStep4Dossier({
      status: 'APPROVED',
      applicationStatus: 'ACTIVE',
      accountStatus: 'ACTIVE',
      level: 'VERIFIED',
      signedOffAt: '2026-10-10T10:00:00Z',
      activatedAt: '2026-10-10T10:01:00Z',
      checks: {
        ...buildStep4Dossier().checks,
        ADDRESS: {
          ...buildStep4Dossier().checks.ADDRESS,
          status: 'RECHECK_DUE',
          recheckRequestedAt: '2026-12-03T10:00:00Z',
          recheckReason: 'Upload recent utility bill.',
        },
      } as VerificationDossier['checks'],
    });
    vi.spyOn(verificationRepository, 'getDossierById').mockResolvedValue(activeWorkerRecheckDossier);

    renderModal(activeWorkerRecheckDossier);
    const dialog = await screen.findByRole('dialog');
    await user.click(within(dialog).getByTestId('step-bubble-4'));

    const step4 = await screen.findByTestId('step4-final-review-page');
    expect(within(step4).getByTestId('step4-worker-profile-summary')).toHaveTextContent('Active');
    expect(within(step4).getByTestId('step4-worker-profile-summary')).toHaveTextContent('Verified');
    expect(within(step4).getByTestId('step4-verification-result-card')).toHaveTextContent('All mandatory checks passed');
    expect(within(step4).getByTestId('step4-application-eligibility-card')).toHaveTextContent('Approved & signed off');
    expect(within(step4).getByTestId('step4-active-reverification-notice')).toHaveTextContent(/Address Proof/i);
    expect(within(step4).getByText(/Worker Verification Completed & Signed Off/i)).toBeInTheDocument();
  });
});
