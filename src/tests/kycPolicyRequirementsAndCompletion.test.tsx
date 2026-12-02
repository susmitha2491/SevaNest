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
      { checkType: 'IDENTITY', checkId: 'chk-id', status: 'IN_REVIEW', required: true },
      { checkType: 'ADDRESS', checkId: 'chk-addr', status: 'SUBMITTED', required: false },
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

    // Only Phone OTP (preCheckOtpVerified = true) counts as 1 of 6 approved
    expect(within(simplifiedPage).getByText(/1 of 6 Checks Approved/i)).toBeInTheDocument();

    // All 5 core operational checks must show (Required), never (Optional)
    expect(within(simplifiedPage).getByTestId('check-requirement-IDENTITY')).toHaveTextContent('(Required)');
    expect(within(simplifiedPage).getByTestId('check-requirement-ADDRESS')).toHaveTextContent('(Required)');
    expect(within(simplifiedPage).getByTestId('check-requirement-EMERGENCY_CONTACT')).toHaveTextContent('(Required)');
    expect(within(simplifiedPage).getByTestId('check-requirement-REFERENCE')).toHaveTextContent('(Required)');
    expect(within(simplifiedPage).getByTestId('check-requirement-POLICE_CLEARANCE')).toHaveTextContent('(Required)');

    // Non-driver with no uploaded Skill Certificate or License shows (Not Applicable)
    expect(within(simplifiedPage).getByTestId('check-requirement-SKILL_CERTIFICATE')).toHaveTextContent('(Not Applicable)');
    expect(within(simplifiedPage).getByTestId('check-requirement-LICENSE')).toHaveTextContent('(Not Applicable)');

    // Header KYC Level must be In progress (not Verified)
    expect(screen.getByText(/KYC Level:/i).parentElement).toHaveTextContent('In progress');
    expect(screen.queryByText(/Mandatory KYC Verification Criteria Satisfied/i)).not.toBeInTheDocument();

    // Step 3 Next & Step 5 bubble remain blocked until mandatory checks are approved
    expect(screen.getByRole('button', { name: /^Next$/i })).toBeDisabled();
    const step5Bubble = await screen.findByTestId('step-bubble-5');
    expect(step5Bubble).toHaveAttribute('title', expect.stringMatching(/Blocked: All KYC checks must be approved before advancing/i));
    await user.click(step5Bubble);
    expect(screen.queryByText(/Step 5 — Final Approval/i)).not.toBeInTheDocument();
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

    expect(within(simplifiedPage).getByText(/6 of 6 Checks Approved/i)).toBeInTheDocument();
    expect(within(simplifiedPage).getByTestId('check-requirement-SKILL_CERTIFICATE')).toHaveTextContent('(Optional)');
    expect(screen.getByText(/All 6 Mandatory KYC Verification Criteria Satisfied/i)).toBeInTheDocument();

    // Decoupling check: KYC Level is Verified, App Status remains In review (not auto-activated)
    expect(screen.getByText(/KYC Level:/i).parentElement).toHaveTextContent('Verified');
    expect(screen.getByText(/App Status:/i).parentElement).toHaveTextContent('In review');

    // Step 4 Readiness Banner also reflects all 6 criteria satisfied
    await user.click(await screen.findByTestId('step-bubble-4'));
    expect(await screen.findByText(/All 6 Verification Criteria Satisfied/i)).toBeInTheDocument();

    // Final Sign-Off is unlocked for authorized executive
    await user.click(await screen.findByTestId('step-bubble-5'));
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

    expect(within(simplifiedPage).getByText(/5 of 6 Checks Approved/i)).toBeInTheDocument();
    expect(screen.getByText(/KYC Level:/i).parentElement).not.toHaveTextContent('Verified');
    expect(screen.queryByText(/All 6 Verification Criteria Satisfied/i)).not.toBeInTheDocument();

    await user.click(await screen.findByTestId('step-bubble-5'));
    expect(await screen.findByTestId('approve-verification-worker-btn')).toBeDisabled();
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

    expect(within(simplifiedPage).getByTestId('check-requirement-LICENSE')).toHaveTextContent('(Required)');
    expect(within(simplifiedPage).getByText(/6 of 7 Checks Approved/i)).toBeInTheDocument();
    expect(screen.getByText(/KYC Level:/i).parentElement).toHaveTextContent('In progress');

    expect(screen.getByRole('button', { name: /^Next$/i })).toBeDisabled();
    const step5Bubble = await screen.findByTestId('step-bubble-5');
    expect(step5Bubble).toHaveAttribute('title', expect.stringMatching(/Blocked: All KYC checks must be approved before advancing/i));
    await user.click(step5Bubble);
    expect(screen.queryByText(/Step 5 — Final Approval/i)).not.toBeInTheDocument();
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

    // Repository enforces all 5 core operational checks + keeps App Status UNDER_REVIEW -> IN_REVIEW
    expect(resolvedDossier!.requiredChecks).toEqual(
      expect.arrayContaining(['IDENTITY', 'ADDRESS', 'EMERGENCY_CONTACT', 'REFERENCE', 'POLICE_CLEARANCE'])
    );
    expect(resolvedDossier!.level).toBe('IN_PROGRESS');

    renderModal(resolvedDossier!);
    await user.click(await screen.findByTestId('step-bubble-3'));
    const simplifiedPage = await screen.findByTestId('simplified-kyc-verification-page');

    // Header must show App Status: In review and KYC Level: In progress (never Verified)
    expect(screen.getByText(/App Status:/i).parentElement).toHaveTextContent('In review');
    expect(screen.getByText(/KYC Level:/i).parentElement).toHaveTextContent('In progress');

    // Step 3 must NOT claim all mandatory criteria satisfied
    expect(within(simplifiedPage).getByText(/2 of 6 Checks Approved/i)).toBeInTheDocument();
    expect(screen.queryByText(/Mandatory KYC Verification Criteria Satisfied/i)).not.toBeInTheDocument();

    // All 5 core checks marked (Required)
    expect(within(simplifiedPage).getByTestId('check-requirement-IDENTITY')).toHaveTextContent('(Required)');
    expect(within(simplifiedPage).getByTestId('check-requirement-ADDRESS')).toHaveTextContent('(Required)');
    expect(within(simplifiedPage).getByTestId('check-requirement-EMERGENCY_CONTACT')).toHaveTextContent('(Required)');
    expect(within(simplifiedPage).getByTestId('check-requirement-REFERENCE')).toHaveTextContent('(Required)');
    expect(within(simplifiedPage).getByTestId('check-requirement-POLICE_CLEARANCE')).toHaveTextContent('(Required)');

    // Step 3 Next & Step 5 bubble remain blocked
    expect(screen.getByRole('button', { name: /^Next$/i })).toBeDisabled();
    const step5Bubble = await screen.findByTestId('step-bubble-5');
    expect(step5Bubble).toHaveAttribute('title', expect.stringMatching(/Blocked: All KYC checks must be approved before advancing/i));
    await user.click(step5Bubble);
    expect(screen.queryByText(/Step 5 — Final Approval/i)).not.toBeInTheDocument();
  });
});
