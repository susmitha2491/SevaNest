import { describe, it, expect, beforeEach, vi } from 'vitest';
import { render, screen, within, fireEvent } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { MemoryRouter } from 'react-router-dom';
import { WorkerVerificationReviewModal } from '../features/verification/presentation/WorkerVerificationReviewModal';
import {
  verificationRepository,
  mapChecks,
} from '../features/verification/data/verificationRepository';
import { useAuthStore } from '../core/auth/authStore';
import { getDefaultPermissionsForRole } from '../features/auth/data/authRepository';
import { VerificationDossier } from '../features/verification/domain/types';

function renderDossierModal(dossier: VerificationDossier, readOnly = false) {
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

/**
 * Mirrors live backend verification state for Worker Pigeon (01a21c4a-56e1-74fc-9cd7-a92c3c2451df / SEVA00000058).
 */
function buildPigeonDossier(overrides: Partial<VerificationDossier> = {}): VerificationDossier {
  const mappedChecks = mapChecks([
    {
      checkId: 'chk-pigeon-id',
      checkType: 'IDENTITY',
      status: 'REJECTED',
      required: true,
      applicability: 'REQUIRED',
      terminal: false,
      rejectionCode: 'DOCUMENT_EXPIRED',
      rejectionRemarks: 'Identity document has expired.',
    },
    {
      checkId: 'chk-pigeon-addr',
      checkType: 'ADDRESS',
      status: 'REJECTED',
      required: false,
      applicability: 'OPTIONAL',
      terminal: false,
      rejectionRemarks: 'Address document blurry.',
    },
    {
      checkId: 'chk-pigeon-ec',
      checkType: 'EMERGENCY_CONTACT',
      status: 'NOT_SUBMITTED',
      required: false,
      applicability: 'OPTIONAL',
    },
    {
      checkId: 'chk-pigeon-ref',
      checkType: 'PREVIOUS_EMPLOYMENT',
      status: 'NOT_SUBMITTED',
      required: false,
      applicability: 'OPTIONAL',
    },
    {
      checkId: 'chk-pigeon-pcc',
      checkType: 'POLICE_VERIFICATION',
      status: 'REJECTED',
      required: false,
      applicability: 'OPTIONAL',
      terminal: false,
      rejectionRemarks: 'Police certificate outdated.',
    },
    {
      checkId: 'chk-pigeon-skill',
      checkType: 'SKILL_CERTIFICATE',
      status: 'REJECTED',
      required: false,
      applicability: 'OPTIONAL',
      terminal: false,
      rejectionRemarks: 'Optional training certificate invalid.',
    },
    {
      checkId: 'chk-pigeon-lic',
      checkType: 'LICENSE',
      status: 'NOT_SUBMITTED',
      required: true,
      applicability: 'REQUIRED',
    },
  ]);

  return {
    id: '01a21c4a-56e1-74fc-9cd7-a92c3c2451df',
    workerId: '01a21c4a-56e1-74fc-9cd7-a92c3c2451df',
    applicationId: 'SEVA00000058',
    workerName: 'Pigeon',
    category: 'DRIVER',
    categories: ['DRIVER'],
    locality: 'Hyderabad',
    experienceYears: 3,
    phone: '+91 90000 11111',
    phoneMasked: '+91 90000 *****',
    skills: ['Driving'],
    languages: ['Hindi', 'English'],
    availability: 'Full Time',
    submissionTime: '2026-11-28T09:00:00.000Z',
    status: 'ACTION_REQUIRED',
    applicationStatus: 'ACTION_REQUIRED',
    level: 'IN_PROGRESS',
    preCheckOtpVerified: true,
    requiredChecks: ['IDENTITY', 'LICENSE'],
    submittedDocuments: [
      {
        id: 'doc-pigeon-id',
        documentId: 'doc-pigeon-id',
        documentTypeName: 'Aadhaar Identity Card',
        checkType: 'IDENTITY',
        checkTitle: 'Identity Proof',
        checkId: 'chk-pigeon-id',
        status: 'REJECTED',
        available: true,
        reviewable: true,
      },
      {
        id: 'doc-pigeon-addr',
        documentId: 'doc-pigeon-addr',
        documentTypeName: 'Address Proof',
        checkType: 'ADDRESS',
        checkTitle: 'Address Proof',
        checkId: 'chk-pigeon-addr',
        status: 'REJECTED',
        available: true,
        reviewable: true,
      },
      {
        id: 'doc-pigeon-skill',
        documentId: 'doc-pigeon-skill',
        documentTypeName: 'Skill Certificate',
        checkType: 'SKILL_CERTIFICATE',
        checkTitle: 'Skill Certificate Verification',
        checkId: 'chk-pigeon-skill',
        status: 'REJECTED',
        available: true,
        reviewable: true,
      },
    ],
    checks: mappedChecks,
    signedOffAt: undefined,
    activatedAt: undefined,
    ...overrides,
  };
}

function buildStep3BlockedDossier(overrides: Partial<VerificationDossier> = {}): VerificationDossier {
  const mappedChecks = mapChecks([
    { checkId: 'chk-id', checkType: 'IDENTITY', status: 'APPROVED', required: true },
    { checkId: 'chk-addr', checkType: 'ADDRESS', status: 'APPROVED', required: false },
    { checkId: 'chk-lic', checkType: 'LICENSE', status: 'APPROVED', required: true },
    { checkId: 'chk-ec', checkType: 'EMERGENCY_CONTACT', status: 'APPROVED', required: false },
    {
      checkId: 'chk-pcc',
      checkType: 'POLICE_VERIFICATION',
      status: 'REJECTED',
      required: false,
      terminal: false,
      rejectionRemarks: 'Police clearance mismatch requires correction.',
    },
    { checkId: 'chk-ref', checkType: 'PREVIOUS_EMPLOYMENT', status: 'NOT_SUBMITTED', required: false },
  ]);

  return {
    ...buildPigeonDossier(),
    checks: mappedChecks,
    submittedDocuments: [
      {
        id: 'doc-id',
        documentId: 'doc-id',
        documentTypeName: 'Aadhaar Identity Card',
        checkType: 'IDENTITY',
        checkTitle: 'Identity Proof',
        checkId: 'chk-id',
        status: 'APPROVED',
        available: true,
        reviewable: true,
      },
      {
        id: 'doc-addr',
        documentId: 'doc-addr',
        documentTypeName: 'Address Proof',
        checkType: 'ADDRESS',
        checkTitle: 'Address Proof',
        checkId: 'chk-addr',
        status: 'APPROVED',
        available: true,
        reviewable: true,
      },
      {
        id: 'doc-lic',
        documentId: 'doc-lic',
        documentTypeName: 'Driving License',
        checkType: 'LICENSE',
        checkTitle: 'Commercial / Driving License Verification',
        checkId: 'chk-lic',
        status: 'APPROVED',
        available: true,
        reviewable: true,
      },
    ],
    ...overrides,
  };
}

describe('Final Approval Navigation Guard on Rejected / Blocked Dossiers', () => {
  beforeEach(() => {
    vi.restoreAllMocks();
    useAuthStore.setState({
      user: {
        id: 'admin-super-01',
        name: 'Super Admin',
        email: 'sevanest@admin.in',
        role: 'SUPER_ADMIN',
        permissions: getDefaultPermissionsForRole('SUPER_ADMIN'),
      },
      isAuthenticated: true,
      accessToken: 'test-token',
    });
  });

  it('1. Pigeon ACTION_REQUIRED dossier with rejected mandatory checks blocks navigation to Final Approval and keeps blocking notice visible', async () => {
    const user = userEvent.setup();
    const pigeon = buildPigeonDossier();
    vi.spyOn(verificationRepository, 'getDossierById').mockResolvedValue(pigeon);
    const approveSpy = vi.spyOn(verificationRepository, 'approveApplicationAndOnboardWorker');

    renderDossierModal(pigeon);
    const dialog = await screen.findByRole('dialog');

    // Action required banner remains clearly visible
    expect(within(dialog).getByTestId('application-action-required-header-banner')).toHaveTextContent(
      /Authoritative Application Status:\s*ACTION_REQUIRED/i
    );

    // Step 3 and Step 4 bubbles remain blocked/disabled
    const step3Bubble = within(dialog).getByTestId('step-bubble-3');
    const step4Bubble = within(dialog).getByTestId('step-bubble-4');
    expect(step3Bubble).toHaveAttribute('aria-disabled', 'true');
    expect(step4Bubble).toHaveAttribute('aria-disabled', 'true');

    // Step 1 -> Step 2 is allowed to inspect documents, where progression is locked
    await user.click(within(dialog).getByRole('button', { name: /^Next$/i }));
    expect(await within(dialog).findByText(/Step 2 — Documents Review/i)).toBeInTheDocument();
    expect(within(dialog).getByTestId('step2-progression-banner')).toHaveTextContent(/Step 3 is locked/i);
    expect(within(dialog).getByRole('button', { name: /^Next$/i })).toBeDisabled();

    // Clicking disabled Step 4 bubble does not enter Final Approval
    await user.click(step4Bubble);
    expect(within(dialog).queryByTestId('step4-final-review-page')).not.toBeInTheDocument();
    expect(approveSpy).not.toHaveBeenCalled();
  });

  it('2 & 3. Step 3 blocks navigation to Step 4 Final Approval when mandatory KYC check is rejected or status is ACTION_REQUIRED/CORRECTIONS_REQUIRED, even under direct click triggers', async () => {
    const user = userEvent.setup();
    const blockedStep3Dossier = buildStep3BlockedDossier();
    vi.spyOn(verificationRepository, 'getDossierById').mockResolvedValue(blockedStep3Dossier);
    const approveSpy = vi.spyOn(verificationRepository, 'approveApplicationAndOnboardWorker');

    renderDossierModal(blockedStep3Dossier);
    const dialog = await screen.findByRole('dialog');

    // Step 1 -> Step 2 -> Step 3 allowed because docs are approved
    await user.click(within(dialog).getByRole('button', { name: /^Next$/i }));
    await user.click(await within(dialog).findByRole('button', { name: /^Next$/i }));
    expect(await within(dialog).findByTestId('simplified-kyc-verification-page')).toBeInTheDocument();

    // Next button to Step 4 (Final Review & Approval) must indicate disabled state and show validation feedback on click
    const nextBtn = within(dialog).getByRole('button', { name: /^Next$/i });
    expect(nextBtn).toHaveAttribute('aria-disabled', 'true');

    // Attempt click on blocked Step 3 Next and Step 4 bubble -> shows validation alert and stays blocked
    fireEvent.click(nextBtn);
    expect(await within(dialog).findByTestId('step3-validation-alert')).toHaveTextContent(
      /Cannot proceed: One or more required KYC checks have been rejected/i
    );
    const step4Bubble = within(dialog).getByTestId('step-bubble-4');
    expect(step4Bubble).toHaveAttribute('aria-disabled', 'true');
    fireEvent.click(step4Bubble);

    expect(within(dialog).queryByTestId('step4-final-review-page')).not.toBeInTheDocument();
    expect(approveSpy).not.toHaveBeenCalled();

    // Also test CORRECTIONS_REQUIRED blocking even when checks map shows APPROVED temporarily
    const staleCorrectionsDossier = buildStep3BlockedDossier({
      status: 'IN_REVIEW',
      applicationStatus: 'CORRECTIONS_REQUIRED',
      checks: mapChecks([
        { checkId: 'chk-id', checkType: 'IDENTITY', status: 'APPROVED', required: true },
        { checkId: 'chk-addr', checkType: 'ADDRESS', status: 'APPROVED', required: false },
        { checkId: 'chk-lic', checkType: 'LICENSE', status: 'APPROVED', required: true },
        { checkId: 'chk-ec', checkType: 'EMERGENCY_CONTACT', status: 'APPROVED', required: false },
        { checkId: 'chk-pcc', checkType: 'POLICE_VERIFICATION', status: 'APPROVED', required: false },
      ]),
    });
    vi.spyOn(verificationRepository, 'getDossierById').mockResolvedValue(staleCorrectionsDossier);
    renderDossierModal(staleCorrectionsDossier);
    const dialogs = screen.getAllByRole('dialog');
    const correctionsDialog = dialogs[dialogs.length - 1];
    expect(within(correctionsDialog).getByTestId('step-bubble-4')).toHaveAttribute('aria-disabled', 'true');
    fireEvent.click(within(correctionsDialog).getByTestId('step-bubble-4'));
    expect(within(correctionsDialog).queryByTestId('step4-final-review-page')).not.toBeInTheDocument();
  });

  it('4. Enables Final Approval navigation and decision action once all mandatory checks reach APPROVED state', async () => {
    const user = userEvent.setup();
    const eligibleDossier = buildStep3BlockedDossier({
      status: 'IN_REVIEW',
      applicationStatus: 'UNDER_REVIEW',
      level: 'VERIFIED',
      checks: mapChecks([
        { checkId: 'chk-id', checkType: 'IDENTITY', status: 'APPROVED', required: true },
        { checkId: 'chk-addr', checkType: 'ADDRESS', status: 'APPROVED', required: false },
        { checkId: 'chk-lic', checkType: 'LICENSE', status: 'APPROVED', required: true },
        { checkId: 'chk-ec', checkType: 'EMERGENCY_CONTACT', status: 'APPROVED', required: false },
        { checkId: 'chk-pcc', checkType: 'POLICE_VERIFICATION', status: 'APPROVED', required: false },
        { checkId: 'chk-ref', checkType: 'PREVIOUS_EMPLOYMENT', status: 'NOT_SUBMITTED', required: false },
      ]),
    });
    vi.spyOn(verificationRepository, 'getDossierById').mockResolvedValue(eligibleDossier);

    renderDossierModal(eligibleDossier);
    const dialog = await screen.findByRole('dialog');

    await user.click(within(dialog).getByRole('button', { name: /^Next$/i }));
    await user.click(await within(dialog).findByRole('button', { name: /^Next$/i }));

    const nextToStep4 = within(dialog).getByRole('button', { name: /^Next$/i });
    expect(nextToStep4).toBeEnabled();
    await user.click(nextToStep4);

    const step4 = await within(dialog).findByTestId('step4-final-review-page');
    expect(within(step4).getByTestId('step4-verification-result-card')).toHaveTextContent(
      /All mandatory checks passed/i
    );
    expect(within(dialog).getByTestId('approve-verification-worker-btn')).toBeEnabled();
  });

  it('5. Submitting corrections keeps Final Approval disabled until mandatory checks are actually approved', async () => {
    const user = userEvent.setup();
    const correctionsSubmitted = buildStep3BlockedDossier({
      status: 'PENDING_REVIEW',
      applicationStatus: 'UNDER_REVIEW',
      level: 'IN_PROGRESS',
      checks: mapChecks([
        { checkId: 'chk-id', checkType: 'IDENTITY', status: 'APPROVED', required: true },
        { checkId: 'chk-addr', checkType: 'ADDRESS', status: 'APPROVED', required: false },
        { checkId: 'chk-lic', checkType: 'LICENSE', status: 'APPROVED', required: true },
        { checkId: 'chk-ec', checkType: 'EMERGENCY_CONTACT', status: 'APPROVED', required: false },
        { checkId: 'chk-pcc', checkType: 'POLICE_VERIFICATION', status: 'SUBMITTED', required: false },
      ]),
    });
    vi.spyOn(verificationRepository, 'getDossierById').mockResolvedValue(correctionsSubmitted);

    renderDossierModal(correctionsSubmitted);
    const dialog = await screen.findByRole('dialog');

    expect(within(dialog).getByTestId('step-bubble-4')).toHaveAttribute('aria-disabled', 'true');
    await user.click(within(dialog).getByRole('button', { name: /^Next$/i }));
    await user.click(await within(dialog).findByRole('button', { name: /^Next$/i }));

    const step3NextBtn = within(dialog).getByRole('button', { name: /^Next$/i });
    expect(step3NextBtn).toHaveAttribute('aria-disabled', 'true');
    await user.click(step3NextBtn);
    expect(await within(dialog).findByTestId('step3-validation-alert')).toHaveTextContent(
      /Cannot proceed:/i
    );
    await user.click(within(dialog).getByTestId('step-bubble-4'));
    expect(within(dialog).queryByTestId('step4-final-review-page')).not.toBeInTheDocument();
  });

  it('6. Rejected optional checks (Skill Certificate / non-required Reference) do not block Final Approval when backend does not require them', async () => {
    const user = userEvent.setup();
    const optionalRejectedDossier: VerificationDossier = {
      ...buildStep3BlockedDossier(),
      category: 'House Maid',
      categories: ['House Maid'],
      status: 'IN_REVIEW',
      applicationStatus: 'UNDER_REVIEW',
      level: 'VERIFIED',
      requiredChecks: ['IDENTITY', 'ADDRESS', 'EMERGENCY_CONTACT', 'POLICE_VERIFICATION'],
      submittedDocuments: [
        {
          id: 'doc-id',
          documentId: 'doc-id',
          documentTypeName: 'Aadhaar Identity Card',
          checkType: 'IDENTITY',
          checkTitle: 'Identity Proof',
          checkId: 'chk-id',
          status: 'APPROVED',
          available: true,
          reviewable: true,
        },
        {
          id: 'doc-addr',
          documentId: 'doc-addr',
          documentTypeName: 'Address Proof',
          checkType: 'ADDRESS',
          checkTitle: 'Address Proof',
          checkId: 'chk-addr',
          status: 'APPROVED',
          available: true,
          reviewable: true,
        },
        {
          id: 'doc-opt-skill',
          documentId: 'doc-opt-skill',
          documentTypeName: 'Optional Skill Certificate',
          checkType: 'SKILL_CERTIFICATE',
          checkTitle: 'Skill Certificate Verification',
          checkId: 'chk-opt-skill',
          status: 'REJECTED',
          available: true,
          reviewable: true,
        },
      ],
      checks: mapChecks([
        { checkId: 'chk-id', checkType: 'IDENTITY', status: 'APPROVED', required: true },
        { checkId: 'chk-addr', checkType: 'ADDRESS', status: 'APPROVED', required: false },
        { checkId: 'chk-ec', checkType: 'EMERGENCY_CONTACT', status: 'APPROVED', required: false },
        { checkId: 'chk-pcc', checkType: 'POLICE_VERIFICATION', status: 'APPROVED', required: false },
        {
          checkId: 'chk-opt-skill',
          checkType: 'SKILL_CERTIFICATE',
          status: 'REJECTED',
          required: false,
          applicability: 'OPTIONAL',
          terminal: false,
          rejectionRemarks: 'Unaccredited optional certificate.',
        },
        {
          checkId: 'chk-opt-ref',
          checkType: 'PREVIOUS_EMPLOYMENT',
          status: 'REJECTED',
          required: false,
          applicability: 'OPTIONAL',
          terminal: false,
          rejectionRemarks: 'Former employer did not answer.',
        },
      ]),
    };

    vi.spyOn(verificationRepository, 'getDossierById').mockResolvedValue(optionalRejectedDossier);

    renderDossierModal(optionalRejectedDossier);
    const dialog = await screen.findByRole('dialog');

    // KYC Level should reflect Verified because only optional checks are rejected
    expect(within(dialog).getByText(/KYC Level:/i).parentElement).toHaveTextContent('Verified');

    // Step 1 -> Step 2 -> Step 3 -> Step 4 must NOT be blocked by optional rejections
    await user.click(within(dialog).getByRole('button', { name: /^Next$/i }));
    expect(await within(dialog).findByTestId('step2-progression-banner')).toHaveTextContent(
      /All required documents are approved/i
    );
    await user.click(within(dialog).getByRole('button', { name: /^Next$/i }));

    expect(await within(dialog).findByTestId('simplified-kyc-verification-page')).toBeInTheDocument();
    const nextToFinal = within(dialog).getByRole('button', { name: /^Next$/i });
    expect(nextToFinal).toBeEnabled();
    await user.click(nextToFinal);

    const step4 = await within(dialog).findByTestId('step4-final-review-page');
    expect(within(step4).getByTestId('step4-verification-result-card')).toHaveTextContent(
      /All mandatory checks passed/i
    );
    expect(within(dialog).getByTestId('approve-verification-worker-btn')).toBeEnabled();
  });

  it('7. Terminally REJECTED dossiers keep Final Approval mutation absent and render rejected Step 4 summary', async () => {
    const user = userEvent.setup();
    const terminalRejectedDossier = buildPigeonDossier({
      status: 'REJECTED',
      applicationStatus: 'REJECTED',
      level: 'REJECTED',
      checks: mapChecks([
        {
          checkId: 'chk-pigeon-pcc',
          checkType: 'POLICE_VERIFICATION',
          status: 'REJECTED',
          required: true,
          terminal: true,
          rejectionCode: 'CRIMINAL_RECORD_DISQUALIFIED',
          rejectionRemarks: 'Terminal disqualification',
        },
      ]),
    });
    vi.spyOn(verificationRepository, 'getDossierById').mockResolvedValue(terminalRejectedDossier);

    renderDossierModal(terminalRejectedDossier);
    const dialog = await screen.findByRole('dialog');

    await user.click(within(dialog).getByTestId('step-bubble-4'));
    const step4 = await within(dialog).findByTestId('step4-final-review-page');
    expect(within(step4).getByTestId('step4-verification-result-card')).toHaveTextContent(/Verification rejected/i);
    expect(within(step4).getByTestId('step4-application-eligibility-card')).toHaveTextContent(/Approval blocked/i);
    expect(within(dialog).queryByTestId('approve-verification-worker-btn')).not.toBeInTheDocument();
  });
});
