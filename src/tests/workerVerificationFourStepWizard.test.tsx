import { describe, it, expect, beforeEach, vi } from 'vitest';
import { render, screen, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { MemoryRouter } from 'react-router-dom';
import { WorkerVerificationReviewModal } from '../features/verification/presentation/WorkerVerificationReviewModal';
import { verificationRepository } from '../features/verification/data/verificationRepository';
import { evaluateDocumentStepReadiness } from '../features/verification/domain/verificationWorkflow';
import { VerificationDossier, VerificationCheck } from '../features/verification/domain/types';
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

function buildDossier(overrides: Partial<VerificationDossier> = {}): VerificationDossier {
  return {
    id: 'W-4STEP-01',
    workerId: 'W-4STEP-01',
    applicationId: 'APP-4STEP-01',
    workerName: 'Asha Devi',
    category: 'Cook',
    categories: ['Cook', 'Kitchen Helper'],
    locality: 'Madhapur',
    availabilitySchedule: {
      areas: [{ id: 'a-1', name: 'Jubilee Hills', city: 'Hyderabad' }],
      timeWindows: [],
    },
    experienceYears: 4,
    experienceMonths: 48,
    phone: '+91 98765 43210',
    phoneMasked: '+91 98765 *****',
    languages: ['Hindi', 'Telugu'],
    skills: ['South Indian Cooking', 'North Indian Cooking'],
    availability: 'Full Time (Mon-Sat)',
    expectedSalary: '₹20,000 / month',
    submissionTime: '2026-11-15T09:30:00Z',
    status: 'IN_REVIEW',
    applicationStatus: 'UNDER_REVIEW',
    preCheckOtpVerified: true,
    requiredChecks: ['IDENTITY', 'ADDRESS', 'EMERGENCY_CONTACT', 'REFERENCE', 'POLICE_CLEARANCE'],
    submittedDocuments: [
      {
        id: 'doc-id-4s',
        documentId: 'doc-id-4s',
        documentTypeName: 'Aadhaar Card',
        checkType: 'IDENTITY',
        checkTitle: 'Identity Proof',
        checkId: 'chk-id-4s',
        docNumberMasked: 'XXXX-XXXX-4422',
        mimeType: 'image/png',
        contentType: 'image/png',
        sizeBytes: 120400,
        status: 'UPLOADED',
        available: true,
        reviewable: true,
        submittedAt: '2026-11-15T09:15:00Z',
      },
      {
        id: 'doc-addr-4s',
        documentId: 'doc-addr-4s',
        documentTypeName: 'Electricity Bill',
        checkType: 'ADDRESS',
        checkTitle: 'Address Proof',
        checkId: 'chk-addr-4s',
        docNumberMasked: 'EB-9001',
        mimeType: 'application/pdf',
        contentType: 'application/pdf',
        sizeBytes: 88200,
        status: 'UPLOADED',
        available: true,
        reviewable: true,
        submittedAt: '2026-11-15T09:20:00Z',
      },
    ],
    checks: {
      IDENTITY: {
        id: 'chk-id-4s',
        checkId: 'chk-id-4s',
        type: 'IDENTITY',
        title: 'Identity Proof',
        status: 'APPROVED',
        required: true,
        evaluationMethod: 'DOCUMENT_INSPECTION',
        documentMetadata: {
          documentId: 'doc-id-4s',
          documentTypeName: 'Aadhaar Card',
          docNumberMasked: 'XXXX-XXXX-4422',
          mimeType: 'image/png',
          reviewable: true,
          available: true,
        },
      },
      ADDRESS: {
        id: 'chk-addr-4s',
        checkId: 'chk-addr-4s',
        type: 'ADDRESS',
        title: 'Address Proof',
        status: 'APPROVED',
        required: true,
        evaluationMethod: 'DOCUMENT_INSPECTION',
        documentMetadata: {
          documentId: 'doc-addr-4s',
          documentTypeName: 'Electricity Bill',
          docNumberMasked: 'EB-9001',
          mimeType: 'application/pdf',
          reviewable: true,
          available: true,
        },
      },
      EMERGENCY_CONTACT: {
        id: 'chk-ec-4s',
        checkId: 'chk-ec-4s',
        type: 'EMERGENCY_CONTACT',
        title: 'Emergency Contact',
        status: 'IN_REVIEW',
        required: true,
        evaluationMethod: 'TELEPHONIC_VETTING',
        reviewerUserId: 've-01',
        claimedAt: '2026-11-16T08:00:00Z',
        contactDetails: {
          contactName: 'Raju Kumar',
          relationshipOrRole: 'Spouse',
          phoneMasked: '+91 91234 56789',
        },
      },
      REFERENCE: {
        id: 'chk-ref-4s',
        checkId: 'chk-ref-4s',
        type: 'REFERENCE',
        title: 'Employer Reference',
        status: 'IN_REVIEW',
        required: true,
        evaluationMethod: 'TELEPHONIC_VETTING',
        reviewerUserId: 've-01',
        claimedAt: '2026-11-16T08:00:00Z',
        contactDetails: {
          contactName: 'Mrs. Kapoor',
          relationshipOrRole: 'Former Employer',
          phoneMasked: '+91 98111 *****',
        },
      },
      POLICE_CLEARANCE: {
        id: 'chk-pcc-4s',
        checkId: 'chk-pcc-4s',
        type: 'POLICE_CLEARANCE',
        title: 'Police Certificate',
        status: 'IN_REVIEW',
        required: true,
        evaluationMethod: 'CERTIFICATE_TRACKING',
        reviewerUserId: 've-01',
        claimedAt: '2026-11-16T08:00:00Z',
      },
    } as Record<string, VerificationCheck>,
    rejectionHistory: [],
    reconsiderationHistory: [],
    approvalHistory: [],
    ...overrides,
  };
}

describe('4-Step Worker Verification Review Wizard', () => {
  beforeEach(() => {
    vi.restoreAllMocks();
    useAuthStore.setState({
      user: {
        id: 've-01',
        name: 'Verification Executive',
        email: 've@sevanest.internal',
        role: 'VERIFICATION_EXECUTIVE',
        permissions: [
          PERMISSIONS.VERIFICATION_REVIEW,
          PERMISSIONS.VERIFICATION_DECIDE,
          PERMISSIONS.VERIFICATION_SIGNOFF,
          PERMISSIONS.VERIFICATION_DOCUMENT_VIEW,
          PERMISSIONS.DOCUMENTS_VIEW_RESTRICTED,
          PERMISSIONS.WORKER_REVEAL_EMERGENCY_CONTACT,
          PERMISSIONS.WORKER_REJECT,
          PERMISSIONS.WORKER_ACTIVATE,
        ],
      },
      isAuthenticated: true,
    });

    vi.spyOn(verificationRepository, 'getSignedDocumentUrl').mockResolvedValue({
      signedUrl: 'https://vault.sevanest.test/docs/aadhaar.png',
      mimeType: 'image/png',
      expiresAt: '2026-12-31T23:59:59Z',
    });
  });

  it('1. renders exactly 4 wizard steps and rich Step 1 Application Details with Mobile OTP distinction', async () => {
    const dossier = buildDossier();
    vi.spyOn(verificationRepository, 'getDossierById').mockResolvedValue(dossier);

    renderModal(dossier);

    const dialog = await screen.findByRole('dialog');
    expect(within(dialog).getByTestId('step-bubble-1')).toBeInTheDocument();
    expect(within(dialog).getByTestId('step-bubble-2')).toBeInTheDocument();
    expect(within(dialog).getByTestId('step-bubble-3')).toBeInTheDocument();
    expect(within(dialog).getByTestId('step-bubble-4')).toBeInTheDocument();
    expect(within(dialog).queryByTestId('step-bubble-5')).not.toBeInTheDocument();

    expect(within(dialog).getByText('Application Details')).toBeInTheDocument();
    expect(within(dialog).getByText('Documents Review')).toBeInTheDocument();
    expect(within(dialog).getByText('KYC & Background Verification')).toBeInTheDocument();
    expect(within(dialog).getByText('Final Review & Approval')).toBeInTheDocument();

    expect(within(dialog).getByTestId('step1-application-id')).toHaveTextContent('APP-4STEP-01');
    expect(within(dialog).getByTestId('step1-mobile-otp-status')).toHaveTextContent(/Mobile OTP: Verified/i);
    expect(within(dialog).getByTestId('dossier-languages-value')).toHaveTextContent('Hindi, Telugu');
    expect(within(dialog).getByText(/Jubilee Hills/i)).toBeInTheDocument();
    expect(within(dialog).getByText('₹20,000 / month')).toBeInTheDocument();
  });

  it('2. Step 2 blocks Step 3 until required docs are approved, while absent optional docs never block', async () => {
    const user = userEvent.setup();
    const pendingAddr = buildDossier({
      checks: {
        ...buildDossier().checks,
        ADDRESS: {
          ...buildDossier().checks.ADDRESS,
          status: 'SUBMITTED',
        },
        SKILL_CERTIFICATE: {
          id: 'chk-skill-opt',
          type: 'SKILL_CERTIFICATE',
          title: 'Skill Certificate',
          status: 'NOT_SUBMITTED',
          required: false,
          evaluationMethod: 'CERTIFICATE_TRACKING',
        },
      } as Record<string, VerificationCheck>,
    });
    vi.spyOn(verificationRepository, 'getDossierById').mockResolvedValue(pendingAddr);

    renderModal(pendingAddr);
    const dialog = await screen.findByRole('dialog');

    await user.click(within(dialog).getByRole('button', { name: /^Next$/i }));
    expect(await screen.findByText(/Step 2 — Documents Review/i)).toBeInTheDocument();

    expect(within(dialog).getByTestId('step2-progression-banner')).toHaveTextContent(/Address Proof/i);
    expect(within(dialog).getByRole('button', { name: /^Next$/i })).toBeDisabled();
    expect(within(dialog).getByTestId('step-bubble-3')).toHaveAttribute('aria-disabled', 'true');

    // Absent optional Skill Certificate does NOT cause Step 2 blocking when IDENTITY & ADDRESS are APPROVED
    const readyReadiness = evaluateDocumentStepReadiness({
      checks: buildDossier().checks,
      submittedDocs: buildDossier().submittedDocuments,
      backendRequiredChecks: ['IDENTITY', 'ADDRESS'],
      category: 'Cook',
    });
    expect(readyReadiness.isComplete).toBe(true);
  });

  it('3. Step 2 Document Preview supports zoom, rotate, reset, and authorized download', async () => {
    const user = userEvent.setup();
    const dossier = buildDossier();
    vi.spyOn(verificationRepository, 'getDossierById').mockResolvedValue(dossier);

    renderModal(dossier);
    const dialog = await screen.findByRole('dialog');

    await user.click(within(dialog).getByRole('button', { name: /^Next$/i }));
    await user.click(await screen.findByTestId('view-document-btn-doc-id-4s'));

    const img = await screen.findByTestId('kyc-document-image');
    expect(img.style.transform).toContain('scale(1)');
    expect(img.style.transform).toContain('rotate(0deg)');

    await user.click(screen.getByTestId('doc-zoom-in-btn'));
    await user.click(screen.getByTestId('doc-rotate-btn'));

    expect(img.style.transform).toContain('scale(1.25)');
    expect(img.style.transform).toContain('rotate(90deg)');

    const downloadLink = screen.getByTestId('doc-download-btn');
    expect(downloadLink).toHaveAttribute('href', 'https://vault.sevanest.test/docs/aadhaar.png');
    expect(downloadLink).toHaveAttribute('download');

    await user.click(screen.getByTestId('doc-reset-view-btn'));
    expect(img.style.transform).toContain('scale(1)');
    expect(img.style.transform).toContain('rotate(0deg)');
  });

  it('4. Step 3 avoids duplicate Step 2 document buttons, removes Reject, enforces Emergency Contact -> Reference dependency and RBAC', async () => {
    const user = userEvent.setup();
    const dossier = buildDossier();
    vi.spyOn(verificationRepository, 'getDossierById').mockResolvedValue(dossier);

    renderModal(dossier);
    const dialog = await screen.findByRole('dialog');

    await user.click(within(dialog).getByTestId('step-bubble-3'));
    const step3 = await screen.findByTestId('simplified-kyc-verification-page');

    // Mobile OTP is read-only verified
    expect(within(step3).getByTestId('check-card-PHONE_OTP')).toHaveTextContent(/Verified/i);

    // Identity & Address show Approved cleanly without duplicate Approve/Reject buttons
    const idCard = within(step3).getByTestId('check-card-IDENTITY');
    expect(within(idCard).queryByRole('button', { name: /Approve Check|Reject Check/i })).not.toBeInTheDocument();

    // Zero Reject Check buttons anywhere in Step 3
    expect(within(step3).queryByRole('button', { name: /Reject/i })).not.toBeInTheDocument();

    // Emergency Contact PII visible via View with WORKER_REVEAL_EMERGENCY_CONTACT permission
    const ecCard = within(step3).getByTestId('check-card-EMERGENCY_CONTACT');
    await user.click(within(ecCard).getByTestId('step3-view-btn-EMERGENCY_CONTACT'));
    expect(within(ecCard).getByText(/Raju Kumar/i)).toBeInTheDocument();

    // Employer Reference is locked until Emergency Contact is APPROVED
    const refCard = within(step3).getByTestId('check-card-REFERENCE');
    expect(within(refCard).getByTestId('step3-dependency-lock-REFERENCE')).toBeInTheDocument();
    expect(within(refCard).getByRole('button', { name: /Approve Check/i })).toBeDisabled();

    // Police Certificate manual tracking supported without file upload
    const polCard = within(step3).getByTestId('check-card-POLICE_CLEARANCE');
    await user.click(within(polCard).getByTestId('step3-view-btn-POLICE_CLEARANCE'));
    expect(
      within(polCard).getByText(/No police certificate document or reference details have been submitted yet/i)
    ).toBeInTheDocument();
    expect(within(polCard).getByRole('button', { name: /Approve Check/i })).toBeEnabled();
  });

  it('5. Step 3 hides Emergency Contact PII when WORKER_REVEAL_EMERGENCY_CONTACT is absent and propagates addCheckNote errors', async () => {
    const user = userEvent.setup();
    useAuthStore.setState({
      user: {
        id: 've-no-ec',
        name: 'Restricted VE',
        email: 'restricted@sevanest.internal',
        role: 'VERIFICATION_EXECUTIVE',
        permissions: [
          PERMISSIONS.VERIFICATION_REVIEW,
          PERMISSIONS.VERIFICATION_DECIDE,
          PERMISSIONS.VERIFICATION_DOCUMENT_VIEW,
        ],
      },
      isAuthenticated: true,
    });

    const dossier = buildDossier({
      checks: {
        ...buildDossier().checks,
        EMERGENCY_CONTACT: { ...buildDossier().checks.EMERGENCY_CONTACT, status: 'APPROVED' },
      } as Record<string, VerificationCheck>,
    });
    vi.spyOn(verificationRepository, 'getDossierById').mockResolvedValue(dossier);
    vi.spyOn(verificationRepository, 'claimCheck').mockResolvedValue(undefined);
    vi.spyOn(verificationRepository, 'addCheckNote').mockRejectedValue(new Error('Call note persistence failed on server'));
    const approveSpy = vi.spyOn(verificationRepository, 'approveCheck');

    renderModal(dossier);
    const dialog = await screen.findByRole('dialog');

    await user.click(within(dialog).getByTestId('step-bubble-3'));
    const ecCard = await screen.findByTestId('check-card-EMERGENCY_CONTACT');
    expect(within(ecCard).queryByText('Raju Kumar')).not.toBeInTheDocument();
    await user.click(within(ecCard).getByTestId('step3-view-btn-EMERGENCY_CONTACT'));
    expect(within(ecCard).queryByText('Raju Kumar')).not.toBeInTheDocument();
    expect(within(ecCard).getByText(/requires contact access permission/i)).toBeInTheDocument();

    // Approve REFERENCE (unlocked because EMERGENCY_CONTACT is APPROVED) with CALL note -> note error aborts approval cleanly
    const refCard = screen.getByTestId('check-card-REFERENCE');
    await user.click(within(refCard).getByRole('button', { name: /Approve Check/i }));
    await user.type(screen.getByTestId('verification-call-notes-input'), 'Verified employment duration by phone');
    await user.click(screen.getByRole('button', { name: /Confirm Approval/i }));

    expect(
      (await screen.findAllByText(/Call note persistence failed on server/i)).length
    ).toBeGreaterThan(0);
    expect(approveSpy).not.toHaveBeenCalled();
  });

  it('6. Step 4 Final Review & Approval distinguishes sign-off without activation (ACTIVATION_PENDING) from ACTIVE onboarding', async () => {
    const user = userEvent.setup();
    const allApproved = buildDossier({
      checks: {
        ...buildDossier().checks,
        EMERGENCY_CONTACT: { ...buildDossier().checks.EMERGENCY_CONTACT, status: 'APPROVED' },
        REFERENCE: { ...buildDossier().checks.REFERENCE, status: 'APPROVED' },
        POLICE_CLEARANCE: {
          ...buildDossier().checks.POLICE_CLEARANCE,
          status: 'APPROVED',
          referenceNumber: 'PCC-HYD-902',
          expiresOn: '2029-05-01',
        },
      } as Record<string, VerificationCheck>,
    });
    vi.spyOn(verificationRepository, 'getDossierById').mockResolvedValue(allApproved);
    vi.spyOn(verificationRepository, 'approveApplicationAndOnboardWorker').mockResolvedValue({
      success: true,
      workerId: allApproved.workerId,
      status: 'VERIFIED',
      signedOff: true,
      activated: false,
      message: 'Signed off; awaiting platform activation.',
    });

    renderModal(allApproved);
    const dialog = await screen.findByRole('dialog');

    await user.click(within(dialog).getByTestId('step-bubble-4'));
    const step4 = await screen.findByTestId('step4-final-review-page');
    expect(within(step4).getByText(/Step 4 — Final Review & Approval/i)).toBeInTheDocument();
    expect(within(step4).getByTestId('step4-verification-result-card')).toHaveTextContent(/All mandatory checks passed/i);
    expect(within(step4).getByTestId('step4-application-eligibility-card')).toHaveTextContent(/Eligible for approval/i);
    expect(within(step4).queryByText(/Ref: PCC-HYD-902/i)).not.toBeInTheDocument();

    await user.click(screen.getByTestId('approve-verification-worker-btn'));
    await user.click(await screen.findByRole('button', { name: /Confirm Final Approval/i }));

    expect(await screen.findByText(/Verification Sign-Off Recorded/i)).toBeInTheDocument();
    expect(screen.queryByText(/Worker Successfully Onboarded/i)).not.toBeInTheDocument();
    expect(screen.getByTestId('confirmed-activation-status')).toHaveTextContent('ACTIVATION_PENDING');
  });
});
