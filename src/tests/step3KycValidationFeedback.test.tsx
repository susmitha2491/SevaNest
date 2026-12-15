import { describe, it, expect, beforeEach, vi } from 'vitest';
import { render, screen, within, waitFor } from '@testing-library/react';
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

function renderDossierModal(dossier: VerificationDossier) {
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
        />
      </MemoryRouter>
    </QueryClientProvider>
  );
}

function buildDossier(overrides: Partial<VerificationDossier> = {}): VerificationDossier {
  const mappedChecks = mapChecks([
    { checkId: 'chk-id', checkType: 'IDENTITY', status: 'APPROVED', required: true },
    { checkId: 'chk-addr', checkType: 'ADDRESS', status: 'APPROVED', required: true },
    { checkId: 'chk-ec', checkType: 'EMERGENCY_CONTACT', status: 'APPROVED', required: true },
    { checkId: 'chk-pcc', checkType: 'POLICE_VERIFICATION', status: 'APPROVED', required: true },
    { checkId: 'chk-ref', checkType: 'PREVIOUS_EMPLOYMENT', status: 'NOT_SUBMITTED', required: false },
  ]);

  return {
    id: 'w-step3-val-1',
    workerId: 'w-step3-val-1',
    applicationId: 'SEVA00009001',
    workerName: 'Kiran Rao',
    category: 'House Maid',
    categories: ['House Maid'],
    locality: 'Madhapur, Hyderabad',
    experienceYears: 4,
    phone: '+91 98765 43210',
    phoneMasked: '+91 98765 *****',
    skills: ['Cleaning', 'Cooking'],
    languages: ['Telugu', 'Hindi'],
    availability: 'Full Time',
    submissionTime: '2026-12-01T09:30:00.000Z',
    status: 'IN_REVIEW',
    applicationStatus: 'UNDER_REVIEW',
    level: 'IN_PROGRESS',
    preCheckOtpVerified: true,
    preCheckOtpVerifiedAt: '2026-12-01T09:00:00.000Z',
    requiredChecks: ['IDENTITY', 'ADDRESS', 'EMERGENCY_CONTACT', 'POLICE_CLEARANCE'],
    submittedDocuments: [
      {
        id: 'doc-id',
        documentId: 'doc-id',
        documentTypeName: 'Aadhaar Card',
        checkType: 'IDENTITY',
        checkTitle: 'Identity Proof',
        checkId: 'chk-id',
        status: 'VERIFIED',
        available: true,
        reviewable: true,
      },
      {
        id: 'doc-addr',
        documentId: 'doc-addr',
        documentTypeName: 'Utility Bill',
        checkType: 'ADDRESS',
        checkTitle: 'Address Proof',
        checkId: 'chk-addr',
        status: 'VERIFIED',
        available: true,
        reviewable: true,
      },
    ],
    checks: mappedChecks,
    ...overrides,
  };
}

async function advanceToStep3(user: ReturnType<typeof userEvent.setup>, dialog: Awaited<ReturnType<typeof screen.findByRole>>) {
  await user.click(within(dialog).getByRole('button', { name: /^Next$/i }));
  await user.click(await within(dialog).findByRole('button', { name: /^Next$/i }));
  expect(await within(dialog).findByTestId('simplified-kyc-verification-page')).toBeInTheDocument();
}

describe('Step 3 KYC Validation Feedback Regression Tests', () => {
  beforeEach(() => {
    vi.restoreAllMocks();
    useAuthStore.setState({
      user: {
        id: 'super-admin-1',
        name: 'Super Admin',
        email: 'sevanest@admin.in',
        role: 'SUPER_ADMIN',
        permissions: getDefaultPermissionsForRole('SUPER_ADMIN'),
      },
      isAuthenticated: true,
      accessToken: 'test-super-admin-token',
    });
  });

  it('1. Displays clear alert and blocks Step 4 when clicking Next > with a rejected required KYC check (ACTION_REQUIRED)', async () => {
    const user = userEvent.setup();
    const dossier = buildDossier({
      status: 'ACTION_REQUIRED',
      applicationStatus: 'ACTION_REQUIRED',
      checks: mapChecks([
        { checkId: 'chk-id', checkType: 'IDENTITY', status: 'APPROVED', required: true },
        { checkId: 'chk-addr', checkType: 'ADDRESS', status: 'APPROVED', required: true },
        { checkId: 'chk-ec', checkType: 'EMERGENCY_CONTACT', status: 'APPROVED', required: true },
        {
          checkId: 'chk-pcc',
          checkType: 'POLICE_VERIFICATION',
          status: 'REJECTED',
          required: true,
          rejectionCode: 'DOCUMENT_EXPIRED',
          rejectionRemarks: 'Police certificate expired.',
        },
        { checkId: 'chk-ref', checkType: 'PREVIOUS_EMPLOYMENT', status: 'NOT_SUBMITTED', required: false },
      ]),
    });
    vi.spyOn(verificationRepository, 'getDossierById').mockResolvedValue(dossier);

    renderDossierModal(dossier);
    const dialog = await screen.findByRole('dialog');
    await advanceToStep3(user, dialog);

    const nextBtn = within(dialog).getByTestId('step3-next-btn');
    expect(nextBtn).toHaveAttribute('aria-disabled', 'true');

    await user.click(nextBtn);

    const alert = await within(dialog).findByTestId('step3-validation-alert');
    expect(alert).toHaveAttribute('role', 'alert');
    expect(alert).toHaveTextContent(
      /Cannot proceed: One or more required KYC checks have been rejected \(Police Clearance Certificate\)\. Please review the rejected checks and complete the required corrections\./i
    );
    expect(within(dialog).queryByTestId('step4-final-review-page')).not.toBeInTheDocument();
    expect(within(dialog).getByTestId('simplified-kyc-verification-page')).toBeInTheDocument();

    // Clicking Step 4 progress bubble also displays validation alert and blocks progression
    await user.click(within(dialog).getByTestId('step-bubble-4'));
    expect(within(dialog).getByTestId('step3-validation-alert')).toBeInTheDocument();
    expect(within(dialog).queryByTestId('step4-final-review-page')).not.toBeInTheDocument();
  });

  it('2. Lists all rejected required KYC checks when multiple required checks are rejected', async () => {
    const user = userEvent.setup();
    const dossier = buildDossier({
      status: 'ACTION_REQUIRED',
      applicationStatus: 'ACTION_REQUIRED',
      checks: mapChecks([
        { checkId: 'chk-id', checkType: 'IDENTITY', status: 'APPROVED', required: true },
        { checkId: 'chk-addr', checkType: 'ADDRESS', status: 'APPROVED', required: true },
        {
          checkId: 'chk-ec',
          checkType: 'EMERGENCY_CONTACT',
          status: 'REJECTED',
          required: true,
          rejectionRemarks: 'Contact unreachable.',
        },
        {
          checkId: 'chk-pcc',
          checkType: 'POLICE_VERIFICATION',
          status: 'REJECTED',
          required: true,
          rejectionRemarks: 'PCC invalid.',
        },
      ]),
    });
    vi.spyOn(verificationRepository, 'getDossierById').mockResolvedValue(dossier);

    renderDossierModal(dossier);
    const dialog = await screen.findByRole('dialog');
    await advanceToStep3(user, dialog);

    await user.click(within(dialog).getByTestId('step3-next-btn'));

    const alert = await within(dialog).findByTestId('step3-validation-alert');
    expect(alert).toHaveTextContent(/Emergency Contact Vetting/i);
    expect(alert).toHaveTextContent(/Police Clearance Certificate/i);
    expect(within(dialog).queryByTestId('step4-final-review-page')).not.toBeInTheDocument();
  });

  it('3. Displays pending/incomplete validation alert when required checks are not yet completed', async () => {
    const user = userEvent.setup();
    const dossier = buildDossier({
      status: 'IN_REVIEW',
      applicationStatus: 'UNDER_REVIEW',
      preCheckOtpVerified: false,
      checks: mapChecks([
        { checkId: 'chk-id', checkType: 'IDENTITY', status: 'APPROVED', required: true },
        { checkId: 'chk-addr', checkType: 'ADDRESS', status: 'APPROVED', required: true },
        { checkId: 'chk-ec', checkType: 'EMERGENCY_CONTACT', status: 'APPROVED', required: true },
        { checkId: 'chk-pcc', checkType: 'POLICE_VERIFICATION', status: 'IN_REVIEW', required: true },
      ]),
    });
    vi.spyOn(verificationRepository, 'getDossierById').mockResolvedValue(dossier);

    renderDossierModal(dossier);
    const dialog = await screen.findByRole('dialog');
    await advanceToStep3(user, dialog);

    await user.click(within(dialog).getByTestId('step3-next-btn'));

    const alert = await within(dialog).findByTestId('step3-validation-alert');
    expect(alert).toHaveTextContent(
      /Cannot proceed: Some required KYC checks are still pending or incomplete \(Phone OTP Pre-Check, Police Clearance Certificate\)\. Please complete the required verification checks before continuing\./i
    );
    expect(within(dialog).queryByTestId('step4-final-review-page')).not.toBeInTheDocument();
  });

  it('4. Allows progression to Step 4 when only an optional check is rejected and all mandatory checks are approved', async () => {
    const user = userEvent.setup();
    const dossier = buildDossier({
      status: 'IN_REVIEW',
      applicationStatus: 'UNDER_REVIEW',
      level: 'VERIFIED',
      requiredChecks: ['IDENTITY', 'ADDRESS', 'EMERGENCY_CONTACT', 'POLICE_CLEARANCE'],
      checks: mapChecks([
        { checkId: 'chk-id', checkType: 'IDENTITY', status: 'APPROVED', required: true },
        { checkId: 'chk-addr', checkType: 'ADDRESS', status: 'APPROVED', required: true },
        { checkId: 'chk-ec', checkType: 'EMERGENCY_CONTACT', status: 'APPROVED', required: true },
        { checkId: 'chk-pcc', checkType: 'POLICE_VERIFICATION', status: 'APPROVED', required: true },
        {
          checkId: 'chk-ref',
          checkType: 'PREVIOUS_EMPLOYMENT',
          status: 'REJECTED',
          required: false,
          applicability: 'OPTIONAL',
          rejectionRemarks: 'Former employer unreachable',
        },
        {
          checkId: 'chk-skill',
          checkType: 'SKILL_CERTIFICATE',
          status: 'REJECTED',
          required: false,
          applicability: 'OPTIONAL',
          rejectionRemarks: 'Certificate unreadable',
        },
      ]),
    });
    vi.spyOn(verificationRepository, 'getDossierById').mockResolvedValue(dossier);

    renderDossierModal(dossier);
    const dialog = await screen.findByRole('dialog');
    await advanceToStep3(user, dialog);

    const nextBtn = within(dialog).getByTestId('step3-next-btn');
    expect(nextBtn).toHaveAttribute('aria-disabled', 'false');

    await user.click(nextBtn);
    expect(await within(dialog).findByTestId('step4-final-review-page')).toBeInTheDocument();
    expect(within(dialog).queryByTestId('step3-validation-alert')).not.toBeInTheDocument();
  });

  it('5. Proceeds smoothly to Step 4 when all mandatory KYC checks are approved', async () => {
    const user = userEvent.setup();
    const dossier = buildDossier({
      level: 'VERIFIED',
    });
    vi.spyOn(verificationRepository, 'getDossierById').mockResolvedValue(dossier);

    renderDossierModal(dossier);
    const dialog = await screen.findByRole('dialog');
    await advanceToStep3(user, dialog);

    const nextBtn = within(dialog).getByTestId('step3-next-btn');
    expect(nextBtn).toHaveAttribute('aria-disabled', 'false');
    await user.click(nextBtn);

    expect(await within(dialog).findByTestId('step4-final-review-page')).toBeInTheDocument();
  });

  it('6. Clears validation alert automatically once blocked required check is approved and allows Step 4 progression', async () => {
    const user = userEvent.setup();
    useAuthStore.setState({
      user: {
        id: 'verif-exec-1',
        name: 'Verification Executive',
        email: 'verification.executive@sevanest.example.com',
        role: 'VERIFICATION_EXECUTIVE',
        permissions: getDefaultPermissionsForRole('VERIFICATION_EXECUTIVE'),
      },
      isAuthenticated: true,
      accessToken: 'test-exec-token',
    });

    const pendingDossier = buildDossier({
      status: 'IN_REVIEW',
      applicationStatus: 'UNDER_REVIEW',
      checks: mapChecks([
        { checkId: 'chk-id', checkType: 'IDENTITY', status: 'APPROVED', required: true },
        { checkId: 'chk-addr', checkType: 'ADDRESS', status: 'APPROVED', required: true },
        {
          checkId: 'chk-ec',
          checkType: 'EMERGENCY_CONTACT',
          status: 'SUBMITTED',
          required: true,
        },
        { checkId: 'chk-pcc', checkType: 'POLICE_VERIFICATION', status: 'APPROVED', required: true },
      ]),
    });

    const resolvedDossier = buildDossier({
      status: 'IN_REVIEW',
      applicationStatus: 'UNDER_REVIEW',
      level: 'VERIFIED',
    });

    let currentDossier = pendingDossier;
    vi.spyOn(verificationRepository, 'getDossierById').mockImplementation(async () => currentDossier);
    vi.spyOn(verificationRepository, 'claimCheck').mockResolvedValue();
    vi.spyOn(verificationRepository, 'approveCheck').mockImplementation(async () => {
      currentDossier = resolvedDossier;
    });

    renderDossierModal(pendingDossier);
    const dialog = await screen.findByRole('dialog');
    await advanceToStep3(user, dialog);

    // Click Next > while Emergency Contact Vetting is still SUBMITTED -> shows validation alert
    await user.click(within(dialog).getByTestId('step3-next-btn'));
    expect(await within(dialog).findByTestId('step3-validation-alert')).toHaveTextContent(
      /Emergency Contact Vetting/i
    );

    // Approve Emergency Contact Vetting
    const ecCard = within(dialog).getByTestId('check-card-EMERGENCY_CONTACT');
    await user.click(within(ecCard).getByRole('button', { name: /Approve Check/i }));
    await user.click(await screen.findByRole('button', { name: /Confirm Approval/i }));

    // Validation alert clears once approve mutation and dossier refetch complete
    await waitFor(() => {
      expect(within(dialog).queryByTestId('step3-validation-alert')).not.toBeInTheDocument();
    });

    const nextBtn = within(dialog).getByTestId('step3-next-btn');
    expect(nextBtn).toHaveAttribute('aria-disabled', 'false');
    await user.click(nextBtn);
    expect(await within(dialog).findByTestId('step4-final-review-page')).toBeInTheDocument();
  });

  it('7. Keyboard activation (Enter and Space) on Step 3 Next > triggers validation alert when blocked and advances when valid', async () => {
    const user = userEvent.setup();
    const blockedDossier = buildDossier({
      status: 'ACTION_REQUIRED',
      applicationStatus: 'ACTION_REQUIRED',
      checks: mapChecks([
        { checkId: 'chk-id', checkType: 'IDENTITY', status: 'APPROVED', required: true },
        { checkId: 'chk-addr', checkType: 'ADDRESS', status: 'APPROVED', required: true },
        { checkId: 'chk-ec', checkType: 'EMERGENCY_CONTACT', status: 'REJECTED', required: true },
        { checkId: 'chk-pcc', checkType: 'POLICE_VERIFICATION', status: 'APPROVED', required: true },
      ]),
    });
    vi.spyOn(verificationRepository, 'getDossierById').mockResolvedValue(blockedDossier);

    const { unmount } = renderDossierModal(blockedDossier);
    const blockedDialog = await screen.findByRole('dialog');
    await advanceToStep3(user, blockedDialog);

    const blockedNextBtn = within(blockedDialog).getByTestId('step3-next-btn');
    blockedNextBtn.focus();
    await user.keyboard('{Enter}');

    expect(await within(blockedDialog).findByTestId('step3-validation-alert')).toHaveTextContent(
      /Cannot proceed: One or more required KYC checks have been rejected \(Emergency Contact Vetting\)/i
    );
    expect(within(blockedDialog).queryByTestId('step4-final-review-page')).not.toBeInTheDocument();

    await user.keyboard(' ');
    expect(within(blockedDialog).getByTestId('step3-validation-alert')).toBeInTheDocument();
    expect(within(blockedDialog).queryByTestId('step4-final-review-page')).not.toBeInTheDocument();
    unmount();

    // Valid dossier advances via Enter
    const validDossier = buildDossier({ level: 'VERIFIED' });
    vi.spyOn(verificationRepository, 'getDossierById').mockResolvedValue(validDossier);
    renderDossierModal(validDossier);
    const validDialog = await screen.findByRole('dialog');
    await advanceToStep3(user, validDialog);

    const validNextBtn = within(validDialog).getByTestId('step3-next-btn');
    validNextBtn.focus();
    await user.keyboard('{Enter}');
    expect(await within(validDialog).findByTestId('step4-final-review-page')).toBeInTheDocument();
  });

  it('8. Preserves Verification Executive permissions and existing Rejection Details UI while blocking progression', async () => {
    const user = userEvent.setup();
    useAuthStore.setState({
      user: {
        id: 'verif-exec-2',
        name: 'Verification Executive',
        email: 'verification.executive@sevanest.example.com',
        role: 'VERIFICATION_EXECUTIVE',
        permissions: getDefaultPermissionsForRole('VERIFICATION_EXECUTIVE'),
      },
      isAuthenticated: true,
      accessToken: 'test-exec-token-2',
    });

    const dossier = buildDossier({
      status: 'ACTION_REQUIRED',
      applicationStatus: 'ACTION_REQUIRED',
      checks: mapChecks([
        { checkId: 'chk-id', checkType: 'IDENTITY', status: 'APPROVED', required: true },
        { checkId: 'chk-addr', checkType: 'ADDRESS', status: 'APPROVED', required: true },
        { checkId: 'chk-ec', checkType: 'EMERGENCY_CONTACT', status: 'APPROVED', required: true },
        {
          checkId: 'chk-pcc',
          checkType: 'POLICE_VERIFICATION',
          status: 'REJECTED',
          required: true,
          rejectionCode: 'DOCUMENT_EXPIRED',
          rejectionRemarks: 'PCC expired',
        },
      ]),
    });
    vi.spyOn(verificationRepository, 'getDossierById').mockResolvedValue(dossier);

    renderDossierModal(dossier);
    const dialog = await screen.findByRole('dialog');
    await advanceToStep3(user, dialog);

    // Rejection Details button remains available and Next > still blocks with alert
    const pccCard = within(dialog).getByTestId('check-card-POLICE_CLEARANCE');
    expect(within(pccCard).getByRole('button', { name: /Rejection Details/i })).toBeInTheDocument();

    await user.click(within(dialog).getByTestId('step3-next-btn'));
    expect(await within(dialog).findByTestId('step3-validation-alert')).toHaveTextContent(
      /Police Clearance Certificate/i
    );
  });
});
