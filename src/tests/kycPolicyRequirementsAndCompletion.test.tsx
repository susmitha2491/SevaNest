import { describe, it, expect, vi, beforeEach } from 'vitest';
import { render, screen, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { MemoryRouter } from 'react-router-dom';
import { WorkerVerificationReviewModal } from '../features/verification/presentation/WorkerVerificationReviewModal';
import {
  verificationRepository,
  RealVerificationRepository,
  mapChecks,
} from '../features/verification/data/verificationRepository';
import { useAuthStore } from '../core/auth/authStore';
import { PERMISSIONS } from '../core/rbac/permissions';
import { httpClient } from '../core/api/httpClient';
import { AdminWorkerVerificationResponse, VerificationDossier } from '../features/verification/domain/types';

const createTestDossier = (overrides?: Partial<VerificationDossier>): VerificationDossier => ({
  id: 'w-policy-001',
  workerId: 'w-policy-001',
  applicationId: 'APP-POLICY-001',
  checkId: 'chk-id-001',
  workerName: 'Policy Test Worker',
  category: 'House Maid',
  skills: ['Cooking', 'Cleaning'],
  locality: 'Madhapur, Hyderabad',
  experienceYears: 3,
  phoneMasked: '+91 98765 *****',
  phone: '+91 98765 43210',
  submissionTime: '2026-12-01T09:00:00Z',
  status: 'IN_REVIEW',
  applicationStatus: 'UNDER_REVIEW',
  preCheckOtpVerified: true,
  submittedDocuments: [],
  checks: {},
  requiredChecks: [],
  signedOffAt: undefined,
  activatedAt: undefined,
  ...overrides,
});

function renderModal(dossier: VerificationDossier) {
  const queryClient = new QueryClient({
    defaultOptions: { queries: { retry: false } },
  });
  vi.spyOn(verificationRepository, 'getDossierById').mockResolvedValue(dossier);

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

describe('KYC Policy Requirements, Completion & Lifecycle Decoupling', () => {
  beforeEach(() => {
    vi.restoreAllMocks();
    useAuthStore.setState({
      isAuthenticated: true,
      user: {
        id: 'exec-1',
        name: 'Verification Executive',
        email: 'verif@sevanest.com',
        role: 'VERIFICATION_EXECUTIVE',
        permissions: [
          PERMISSIONS.VERIFICATION_REVIEW,
          PERMISSIONS.VERIFICATION_DECIDE,
          PERMISSIONS.VERIFICATION_SIGNOFF,
          PERMISSIONS.VERIFICATION_DOCUMENT_VIEW,
          PERMISSIONS.WORKER_VIEW,
        ],
      },
    });
  });

  it('enforces all 5 core operations checks + Phone OTP as Required when mandatory checks are pending', async () => {
    const user = userEvent.setup();
    const mappedChecks = mapChecks([
      { checkType: 'IDENTITY', checkId: 'chk-id', status: 'APPROVED', required: true },
      { checkType: 'ADDRESS', checkId: 'chk-addr', status: 'APPROVED', required: false },
      { checkType: 'EMERGENCY_CONTACT', checkId: 'chk-ec', status: 'NOT_SUBMITTED', required: false },
      { checkType: 'PREVIOUS_EMPLOYMENT', checkId: 'chk-ref', status: 'NOT_SUBMITTED', required: false },
      { checkType: 'POLICE_VERIFICATION', checkId: 'chk-pcc', status: 'NOT_SUBMITTED', required: false },
      { checkType: 'SKILL_CERTIFICATE', checkId: '', status: 'NOT_SUBMITTED', required: false },
      { checkType: 'LICENSE', checkId: '', status: 'NOT_SUBMITTED', required: false },
    ]);

    const dossier = createTestDossier({
      level: 'IN_PROGRESS',
      requiredChecks: ['IDENTITY'],
      checks: mappedChecks,
    });

    renderModal(dossier);
    await user.click(await screen.findByTestId('step-bubble-3'));
    const simplifiedPage = await screen.findByTestId('simplified-kyc-verification-page');

    // Phone OTP + approved IDENTITY + ADDRESS count as 3 of 5 mandatory approved (Employer Reference is optional)
    expect(within(simplifiedPage).getByText(/3 of 5 Checks Approved/i)).toBeInTheDocument();

    // Employer Reference displays (Optional) while other checks omit (Required)/(Optional) tags
    expect(within(within(simplifiedPage).getByTestId('check-card-REFERENCE')).getByText('(Optional)')).toBeInTheDocument();
    expect(within(simplifiedPage).queryByText(/\(Required\)/i)).not.toBeInTheDocument();
    expect(within(within(simplifiedPage).getByTestId('check-card-SKILL_CERTIFICATE')).getByText('Not Applicable')).toBeInTheDocument();
    expect(within(within(simplifiedPage).getByTestId('check-card-LICENSE')).getByText('Not Applicable')).toBeInTheDocument();

    // Header KYC Level must be In progress (not Verified)
    expect(screen.getByText(/KYC Level:/i).parentElement).toHaveTextContent('In progress');
    expect(screen.queryByText(/Mandatory KYC Verification Criteria Satisfied/i)).not.toBeInTheDocument();

    // Step 3 Next & Step 4 bubble remain blocked until mandatory checks are approved
    expect(screen.getByRole('button', { name: /^Next$/i })).toHaveAttribute('aria-disabled', 'true');
    const step4Bubble = await screen.findByTestId('step-bubble-4');
    expect(step4Bubble).toHaveAttribute('title', expect.stringMatching(/Locked: Complete required verification checks/i));
    await user.click(step4Bubble);
    expect(screen.queryByText(/Step 4 — Final Review & Approval/i)).not.toBeInTheDocument();
  });

  it('marks KYC Verified and enables Sign-Off when all mandatory checks pass even if optional Skill Certificate is incomplete', async () => {
    const user = userEvent.setup();
    const mappedChecks = mapChecks([
      { checkType: 'IDENTITY', checkId: 'chk-id', status: 'APPROVED', required: true },
      { checkType: 'ADDRESS', checkId: 'chk-addr', status: 'APPROVED', required: false },
      { checkType: 'EMERGENCY_CONTACT', checkId: 'chk-ec', status: 'APPROVED', required: false },
      { checkType: 'PREVIOUS_EMPLOYMENT', checkId: 'chk-ref', status: 'APPROVED', required: false },
      { checkType: 'POLICE_VERIFICATION', checkId: 'chk-pcc', status: 'APPROVED', required: false },
      { checkType: 'SKILL_CERTIFICATE', checkId: 'chk-skill', status: 'SUBMITTED', required: false },
      { checkType: 'LICENSE', checkId: '', status: 'NOT_SUBMITTED', required: false },
    ]);

    const dossier = createTestDossier({
      status: 'IN_REVIEW',
      applicationStatus: 'UNDER_REVIEW',
      level: 'VERIFIED',
      requiredChecks: ['IDENTITY'],
      checks: mappedChecks,
      signedOffAt: undefined,
      activatedAt: undefined,
    });

    renderModal(dossier);
    await user.click(await screen.findByTestId('step-bubble-3'));
    const simplifiedPage = await screen.findByTestId('simplified-kyc-verification-page');

    expect(within(simplifiedPage).getByText(/5 of 5 Checks Approved/i)).toBeInTheDocument();
    expect(within(within(simplifiedPage).getByTestId('check-card-REFERENCE')).getByText('(Optional)')).toBeInTheDocument();
    expect(within(within(simplifiedPage).getByTestId('check-card-SKILL_CERTIFICATE')).queryByText(/\(Optional\)/i)).not.toBeInTheDocument();
    expect(screen.getByText(/All 5 Mandatory KYC Verification Criteria Satisfied/i)).toBeInTheDocument();

    // Decoupling check: KYC Level is Verified, App Status remains In review (not auto-activated)
    expect(screen.getByText(/KYC Level:/i).parentElement).toHaveTextContent('Verified');
    expect(screen.getByText(/App Status:/i).parentElement).toHaveTextContent('In review');

    // Step 4 Final Review & Approval reflects all mandatory criteria satisfied and Sign-Off unlocked
    await user.click(await screen.findByTestId('step-bubble-4'));
    expect(await screen.findByText(/All mandatory checks passed/i)).toBeInTheDocument();
    expect(await screen.findByTestId('approve-verification-worker-btn')).not.toBeDisabled();
  });

  it('keeps KYC Level from becoming Verified and blocks Sign-Off when any mandatory check is rejected', async () => {
    const user = userEvent.setup();
    const mappedChecks = mapChecks([
      { checkType: 'IDENTITY', checkId: 'chk-id', status: 'APPROVED', required: true },
      { checkType: 'ADDRESS', checkId: 'chk-addr', status: 'APPROVED', required: false },
      { checkType: 'EMERGENCY_CONTACT', checkId: 'chk-ec', status: 'APPROVED', required: false },
      { checkType: 'PREVIOUS_EMPLOYMENT', checkId: 'chk-ref', status: 'APPROVED', required: false },
      { checkType: 'POLICE_VERIFICATION', checkId: 'chk-pcc', status: 'REJECTED', required: false, rejectionReason: 'PCC expired' },
    ]);

    const dossier = createTestDossier({
      level: 'VERIFIED', // Stale backend flag must be overridden
      checks: mappedChecks,
    });

    renderModal(dossier);
    await user.click(await screen.findByTestId('step-bubble-3'));
    const simplifiedPage = await screen.findByTestId('simplified-kyc-verification-page');

    expect(within(simplifiedPage).getByText(/4 of 5 Checks Approved/i)).toBeInTheDocument();
    expect(screen.getByText(/KYC Level:/i).parentElement).not.toHaveTextContent('Verified');
    expect(screen.queryByText(/All 5 Verification Criteria Satisfied/i)).not.toBeInTheDocument();

    // Step 4 Final Review & Approval remains blocked while mandatory check is rejected
    const step4Bubble = await screen.findByTestId('step-bubble-4');
    await user.click(step4Bubble);
    expect(screen.queryByText(/Step 4 — Final Review & Approval/i)).not.toBeInTheDocument();
    expect(screen.getByRole('button', { name: /^Next$/i })).toHaveAttribute('aria-disabled', 'true');
  });

  it('requires Commercial / Driving License (7 mandatory criteria) for Driver category', async () => {
    const user = userEvent.setup();
    const mappedChecks = mapChecks([
      { checkType: 'IDENTITY', checkId: 'chk-id', status: 'APPROVED', required: true },
      { checkType: 'ADDRESS', checkId: 'chk-addr', status: 'APPROVED', required: false },
      { checkType: 'EMERGENCY_CONTACT', checkId: 'chk-ec', status: 'APPROVED', required: false },
      { checkType: 'PREVIOUS_EMPLOYMENT', checkId: 'chk-ref', status: 'APPROVED', required: false },
      { checkType: 'POLICE_VERIFICATION', checkId: 'chk-pcc', status: 'APPROVED', required: false },
      { checkType: 'LICENSE', checkId: 'chk-lic', status: 'SUBMITTED', required: false },
    ]);
    mappedChecks.LICENSE.evaluationMethod = 'CERTIFICATE_TRACKING';

    const driverDossier = createTestDossier({
      workerName: 'Driver Candidate',
      category: 'Driver',
      level: 'VERIFIED',
      requiredChecks: ['IDENTITY'],
      checks: mappedChecks,
    });

    renderModal(driverDossier);
    await user.click(await screen.findByTestId('step-bubble-3'));
    const simplifiedPage = await screen.findByTestId('simplified-kyc-verification-page');

    expect(within(simplifiedPage).queryByText(/\(Required\)/i)).not.toBeInTheDocument();
    expect(within(within(simplifiedPage).getByTestId('check-card-REFERENCE')).getByText('(Optional)')).toBeInTheDocument();
    expect(within(simplifiedPage).getByText(/5 of 6 Checks Approved/i)).toBeInTheDocument();
    expect(screen.getByText(/KYC Level:/i).parentElement).toHaveTextContent('In progress');

    expect(screen.getByRole('button', { name: /^Next$/i })).toHaveAttribute('aria-disabled', 'true');
    const step4Bubble = await screen.findByTestId('step-bubble-4');
    expect(step4Bubble).toHaveAttribute('title', expect.stringMatching(/Locked: Complete required verification checks/i));
    await user.click(step4Bubble);
    expect(screen.queryByText(/Step 4 — Final Review & Approval/i)).not.toBeInTheDocument();
  });

  it('reproduces Kabir (SEVA00000062) backend payload: overrides premature VERIFIED level and enforces core mandatory checks', async () => {
    const user = userEvent.setup();
    const repo = new RealVerificationRepository();

    const backendPayload: AdminWorkerVerificationResponse & Record<string, unknown> = {
      workerId: 'SEVA00000062',
      fullName: 'Kabir',
      phone: '+919876543210',
      category: 'House Maid',
      applicationStatus: 'UNDER_REVIEW',
      level: 'VERIFIED',
      requiredChecks: ['IDENTITY'],
      preCheckOtpVerified: true,
      checks: [
        {
          checkId: 'chk-kabir-id',
          checkType: 'IDENTITY',
          status: 'APPROVED',
          required: true,
          documents: [
            {
              documentId: 'doc-kabir-id',
              documentType: 'Aadhaar Card',
              status: 'VERIFIED',
              reviewable: true,
              available: true,
            },
          ],
        },
        { checkId: 'chk-kabir-addr', checkType: 'ADDRESS', status: 'NOT_SUBMITTED', required: false },
        { checkId: 'chk-kabir-ec', checkType: 'EMERGENCY_CONTACT', status: 'NOT_SUBMITTED', required: false },
        { checkId: 'chk-kabir-ref', checkType: 'PREVIOUS_EMPLOYMENT', status: 'NOT_SUBMITTED', required: false },
        { checkId: 'chk-kabir-pcc', checkType: 'POLICE_VERIFICATION', status: 'NOT_SUBMITTED', required: false },
        { checkId: 'chk-kabir-skill', checkType: 'SKILL_CERTIFICATE', status: 'NOT_SUBMITTED', required: false },
        { checkId: 'chk-kabir-lic', checkType: 'LICENSE', status: 'NOT_SUBMITTED', required: false },
      ],
      signedOffAt: undefined,
      activatedAt: undefined,
    };

    vi.spyOn(httpClient, 'get').mockImplementation(async (url: string) => {
      if (url.includes('/admin/workers/SEVA00000062/verification')) {
        return { data: backendPayload } as never;
      }
      if (url.includes('/admin/workers/SEVA00000062')) {
        return { data: undefined } as never;
      }
      throw new Error(`Unexpected GET ${url}`);
    });

    const resolvedDossier = await repo.getDossierById('SEVA00000062');
    expect(resolvedDossier).not.toBeNull();

    // Repository enforces core mandatory operational checks (excluding optional REFERENCE) + keeps UNDER_REVIEW -> IN_REVIEW
    expect(resolvedDossier!.requiredChecks).toEqual(
      expect.arrayContaining(['IDENTITY', 'ADDRESS', 'EMERGENCY_CONTACT', 'POLICE_CLEARANCE'])
    );
    expect(resolvedDossier!.requiredChecks).not.toContain('REFERENCE');
    expect(resolvedDossier!.level).toBe('IN_PROGRESS');

    // Kabir has IDENTITY approved but ADDRESS NOT_SUBMITTED, so Step 3 & Step 4 remain locked at Step 2
    renderModal(resolvedDossier!);
    expect(screen.getByText(/App Status:/i).parentElement).toHaveTextContent('In review');
    expect(screen.getByText(/KYC Level:/i).parentElement).toHaveTextContent('In progress');

    await user.click(await screen.findByTestId('step-bubble-2'));
    expect(await screen.findByTestId('step2-progression-banner')).toHaveTextContent(/Step 3 is locked/i);
    expect(screen.getByRole('button', { name: /^Next$/i })).toBeDisabled();
    const step3Bubble = await screen.findByTestId('step-bubble-3');
    const step4Bubble = await screen.findByTestId('step-bubble-4');
    await user.click(step3Bubble);
    expect(screen.queryByTestId('simplified-kyc-verification-page')).not.toBeInTheDocument();
    await user.click(step4Bubble);
    expect(screen.queryByText(/Step 4 — Final Review & Approval/i)).not.toBeInTheDocument();
  });

  it('marks all workflow step bubbles completed and KYC Level Verified for historically signed-off/active workers like December', async () => {
    const repo = new RealVerificationRepository();

    const signedOffPayload: AdminWorkerVerificationResponse & Record<string, unknown> = {
      workerId: 'w-december-01',
      fullName: 'December',
      phone: '+918528528520',
      category: 'Cook',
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
          status: 'APPROVED',
          required: true,
          documents: [{ documentId: 'doc-dec-id', documentType: 'Aadhaar Card', status: 'UPLOADED', reviewable: true, available: true }],
        },
        { checkId: 'chk-dec-addr', checkType: 'ADDRESS', status: 'APPROVED', required: false },
        { checkId: 'chk-dec-ec', checkType: 'EMERGENCY_CONTACT', status: 'APPROVED', required: false },
        { checkId: 'chk-dec-ref', checkType: 'PREVIOUS_EMPLOYMENT', status: 'NOT_SUBMITTED', required: false },
        { checkId: 'chk-dec-pcc', checkType: 'POLICE_VERIFICATION', status: 'APPROVED', required: false },
        { checkId: 'chk-dec-skill', checkType: 'SKILL_CERTIFICATE', status: 'NOT_SUBMITTED', required: false },
        { checkId: 'chk-dec-lic', checkType: 'LICENSE', status: 'APPROVED', required: true },
      ],
    };

    vi.spyOn(httpClient, 'get').mockImplementation(async (url: string) => {
      if (url.includes('/admin/workers/w-december-01/verification')) {
        return { data: signedOffPayload } as never;
      }
      if (url.includes('/admin/workers/w-december-01')) {
        return { data: { id: 'w-december-01', fullName: 'December', onboardingStatus: 'SUBMITTED' } } as never;
      }
      throw new Error(`Unexpected GET ${url}`);
    });

    const resolvedDossier = await repo.getDossierById('w-december-01');
    expect(resolvedDossier?.status).toBe('APPROVED');
    expect(resolvedDossier?.level).toBe('VERIFIED');

    renderModal(resolvedDossier!);

    expect(await screen.findByText(/Verification Approved & Complete — Dossier is in Read-Only Mode/i)).toBeInTheDocument();
    expect(screen.getByText(/KYC Level:/i).parentElement).toHaveTextContent('Verified');
    expect(screen.getByText(/App Status:/i).parentElement).toHaveTextContent('Active');

    for (const stepNum of [1, 2, 3, 4]) {
      const bubble = await screen.findByTestId(`step-bubble-${stepNum}`);
      expect(bubble).toHaveAttribute('title', expect.stringMatching(/\(Completed\)$/));
    }
    expect(screen.queryByTestId('step-bubble-5')).not.toBeInTheDocument();
    expect(within(screen.getByTestId('step-bubble-3')).queryByText('3')).not.toBeInTheDocument();
    expect(within(screen.getByTestId('step-bubble-4')).queryByText('4')).not.toBeInTheDocument();
  });
});
