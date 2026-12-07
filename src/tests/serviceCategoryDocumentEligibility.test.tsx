import { describe, it, expect, vi, beforeEach } from 'vitest';
import { render, screen, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { MemoryRouter } from 'react-router-dom';
import { WorkerVerificationReviewModal } from '../features/verification/presentation/WorkerVerificationReviewModal';
import { RealVerificationRepository, verificationRepository } from '../features/verification/data/verificationRepository';
import { evaluateDocumentStepReadiness } from '../features/verification/domain/verificationWorkflow';
import { classifyCheckRequirement, resolveDocumentPolicyCheckType } from '../features/verification/domain/kycPolicy';
import { VerificationCheck, VerificationDossier } from '../features/verification/domain/types';
import { useAuthStore } from '../core/auth/authStore';
import { PERMISSIONS } from '../core/rbac/permissions';
import { httpClient } from '../core/api/httpClient';

function renderModal(dossier: VerificationDossier) {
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

function buildBaseDossier(overrides: Partial<VerificationDossier> = {}): VerificationDossier {
  const checks: Record<string, VerificationCheck> = {
    IDENTITY: {
      id: 'chk-id-elig',
      checkId: 'chk-id-elig',
      type: 'IDENTITY',
      title: 'Identity Proof',
      status: 'APPROVED',
      required: true,
      evaluationMethod: 'DOCUMENT_INSPECTION',
      documentMetadata: {
        id: 'doc-id-elig',
        documentId: 'doc-id-elig',
        checkId: 'chk-id-elig',
        checkType: 'IDENTITY',
        documentTypeName: 'Aadhaar Identity Card',
        reviewable: true,
        available: true,
      },
    },
    ADDRESS: {
      id: 'chk-addr-elig',
      checkId: 'chk-addr-elig',
      type: 'ADDRESS',
      title: 'Address Proof',
      status: 'APPROVED',
      required: true,
      evaluationMethod: 'DOCUMENT_INSPECTION',
      documentMetadata: {
        id: 'doc-addr-elig',
        documentId: 'doc-addr-elig',
        checkId: 'chk-addr-elig',
        checkType: 'ADDRESS',
        documentTypeName: 'Residential Address Proof',
        reviewable: true,
        available: true,
      },
    },
    EMERGENCY_CONTACT: {
      id: 'chk-ec-elig',
      checkId: 'chk-ec-elig',
      type: 'EMERGENCY_CONTACT',
      title: 'Emergency Contact',
      status: 'SUBMITTED',
      required: true,
      evaluationMethod: 'TELEPHONIC_VETTING',
    },
    REFERENCE: {
      id: 'chk-ref-elig',
      checkId: 'chk-ref-elig',
      type: 'REFERENCE',
      title: 'Employer Reference',
      status: 'SUBMITTED',
      required: true,
      evaluationMethod: 'TELEPHONIC_VETTING',
    },
    POLICE_CLEARANCE: {
      id: 'chk-pcc-elig',
      checkId: 'chk-pcc-elig',
      type: 'POLICE_CLEARANCE',
      title: 'Police Certificate',
      status: 'SUBMITTED',
      required: true,
      evaluationMethod: 'CERTIFICATE_TRACKING',
    },
  };

  return {
    id: 'W-ELIG-01',
    workerId: 'W-ELIG-01',
    applicationId: 'SEVA00000101',
    workerName: 'Lakshmi Devi',
    category: 'House Maid',
    categories: ['House Maid'],
    locality: 'Kondapur, Hyderabad',
    experienceYears: 4,
    phoneMasked: '+91 98765 *****',
    submissionTime: '2026-12-01T09:00:00Z',
    status: 'IN_REVIEW',
    applicationStatus: 'UNDER_REVIEW',
    preCheckOtpVerified: true,
    requiredChecks: ['IDENTITY', 'ADDRESS', 'EMERGENCY_CONTACT', 'REFERENCE', 'POLICE_CLEARANCE'],
    checks: checks as VerificationDossier['checks'],
    submittedDocuments: [
      {
        id: 'doc-id-elig',
        documentId: 'doc-id-elig',
        checkId: 'chk-id-elig',
        checkType: 'IDENTITY',
        documentTypeName: 'Aadhaar Identity Card',
        status: 'APPROVED',
        reviewable: true,
        available: true,
      },
      {
        id: 'doc-addr-elig',
        documentId: 'doc-addr-elig',
        checkId: 'chk-addr-elig',
        checkType: 'ADDRESS',
        documentTypeName: 'Residential Address Proof',
        status: 'APPROVED',
        reviewable: true,
        available: true,
      },
    ],
    ...overrides,
  };
}

describe('Service-Category-Based Document Eligibility Across Verification Steps 1, 2, and 3', () => {
  beforeEach(() => {
    vi.restoreAllMocks();
    useAuthStore.setState({
      user: {
        id: 've-elig-01',
        name: 'Verification Executive',
        email: 'verifier@sevanest.internal',
        role: 'VERIFICATION_EXECUTIVE',
        permissions: [
          PERMISSIONS.WORKER_VIEW,
          PERMISSIONS.VERIFICATION_REVIEW,
          PERMISSIONS.VERIFICATION_DECIDE,
          PERMISSIONS.VERIFICATION_DOCUMENT_VIEW,
        ],
      },
      isAuthenticated: true,
      accessToken: 'test-token',
    });
  });

  it('resolves policy check types consistently even when checkType is DRIVING_LICENSE or omitted from document metadata', () => {
    expect(
      resolveDocumentPolicyCheckType({
        checkType: 'DRIVING_LICENSE' as never,
        documentTypeName: 'Driving License',
      })
    ).toBe('LICENSE');

    expect(
      resolveDocumentPolicyCheckType({
        documentTypeName: 'Driving License',
      })
    ).toBe('LICENSE');

    expect(
      classifyCheckRequirement('LICENSE', {
        category: 'House Maid',
        categories: ['House Maid'],
        backendRequiredChecks: ['IDENTITY', 'ADDRESS'],
      })
    ).toBe('NOT_APPLICABLE');

    expect(
      classifyCheckRequirement('LICENSE', {
        category: 'Driver',
        categories: ['Driver'],
        backendRequiredChecks: ['IDENTITY', 'ADDRESS'],
      })
    ).toBe('REQUIRED');
  });

  it('keeps uploaded Driving License consistent as Not Applicable across Step 1, Step 2, Preview Header/Footer, and Step 3 for non-driver categories while distinguishing Required & Optional docs', async () => {
    const user = userEvent.setup();
    const base = buildBaseDossier();
    const nonDriverWithExtras = buildBaseDossier({
      category: 'House Maid',
      categories: ['House Maid'],
      checks: {
        ...base.checks,
        SKILL_CERTIFICATE: {
          id: 'chk-skill-elig',
          checkId: 'chk-skill-elig',
          type: 'SKILL_CERTIFICATE',
          title: 'Skill Certificate',
          status: 'SUBMITTED',
          required: false,
          evaluationMethod: 'DOCUMENT_INSPECTION',
        },
        LICENSE: {
          id: 'chk-lic-elig',
          checkId: 'chk-lic-elig',
          type: 'LICENSE',
          title: 'Commercial / Driving License Verification',
          status: 'SUBMITTED',
          required: false,
          evaluationMethod: 'DOCUMENT_INSPECTION',
        },
      },
      submittedDocuments: [
        ...(base.submittedDocuments || []),
        {
          id: 'doc-skill-elig',
          documentId: 'doc-skill-elig',
          checkId: 'chk-skill-elig',
          checkType: 'SKILL_CERTIFICATE',
          documentTypeName: 'Skill Certificate',
          status: 'SUBMITTED',
          reviewable: true,
          available: true,
        },
        {
          id: 'doc-dl-untyped',
          documentId: 'doc-dl-untyped',
          checkId: 'chk-lic-elig',
          // Simulate backend/queue payload omitting canonical LICENSE checkType while title is Driving License
          checkType: undefined,
          documentTypeName: 'Driving License',
          status: 'SUBMITTED',
          reviewable: true,
          available: true,
        },
      ],
    });

    vi.spyOn(verificationRepository, 'getDossierById').mockResolvedValue(nonDriverWithExtras);
    vi.spyOn(verificationRepository, 'getSignedDocumentUrl').mockResolvedValue({
      signedUrl: 'https://example.com/driving-license.pdf',
      mimeType: 'application/pdf',
      expiresAt: '2026-12-08T00:00:00Z',
    });

    renderModal(nonDriverWithExtras);

    // Step 1: Driving License is Not Applicable (never Submitted/Available)
    expect(await screen.findByText(/Verification Status & Document Overview/i)).toBeInTheDocument();
    const step1LicenseRow = screen.getByText(/Commercial \/ Driving License Verification/i).closest('tr')!;
    expect(within(step1LicenseRow).getByText('Not Applicable')).toBeInTheDocument();
    expect(within(step1LicenseRow).queryByText('Available')).not.toBeInTheDocument();

    // Step 2: Documents Review distinguishes Required, Optional, and Not Required uploaded docs cleanly
    await user.click(screen.getByRole('button', { name: /^Next$/i }));
    expect(await screen.findByText(/Step 2 — Documents Review/i)).toBeInTheDocument();

    const idCard = screen.getByTestId('document-box-doc-id-elig');
    expect(within(idCard).getByTestId('doc-requirement-badge-doc-id-elig')).toHaveTextContent('(Required)');

    const skillCard = screen.getByTestId('document-box-doc-skill-elig');
    expect(within(skillCard).getByTestId('doc-requirement-badge-doc-skill-elig')).toHaveTextContent('(Optional)');
    expect(within(skillCard).getByText('Submitted')).toBeInTheDocument();

    const dlCard = screen.getByTestId('document-box-doc-dl-untyped');
    expect(within(dlCard).getByTestId('doc-requirement-badge-doc-dl-untyped')).toHaveTextContent('(Not Required for Category)');
    expect(within(dlCard).getByText('Not Applicable')).toBeInTheDocument();
    expect(within(dlCard).queryByText('Submitted')).not.toBeInTheDocument();
    expect(within(dlCard).getByTestId('doc-not-applicable-note-doc-dl-untyped')).toHaveTextContent(/House Maid/i);
    // Retains View Document without rejecting or deleting it
    expect(within(dlCard).getByTestId('view-document-btn-doc-dl-untyped')).toBeEnabled();

    // Progression remains unlocked once required IDENTITY + ADDRESS are approved
    expect(screen.getByTestId('step2-progression-banner')).toHaveTextContent(/All required documents are approved/i);

    // Preview Modal Header and Footer both show Not Applicable (never Submitted) without Approve/Reject controls
    await user.click(within(dlCard).getByTestId('view-document-btn-doc-dl-untyped'));
    const previewNotice = await screen.findByTestId('preview-not-applicable-notice');
    expect(previewNotice).toHaveTextContent(/Not Applicable for service category/i);
    const previewDialog = previewNotice.closest('[role="dialog"]') as unknown as Parameters<typeof within>[0];
    expect(within(previewDialog).getByText('Not Applicable')).toBeInTheDocument();
    expect(within(previewDialog).queryByText('Submitted')).not.toBeInTheDocument();
    expect(within(previewDialog).queryByRole('button', { name: /Approve Check/i })).not.toBeInTheDocument();
    await user.click(within(previewDialog).getByRole('button', { name: /Close Preview/i }));

    // Step 3: Commercial / Driving License Verification is Not Applicable
    await user.click(screen.getByRole('button', { name: /^Next$/i }));
    const licStep3Card = await screen.findByTestId('check-card-LICENSE');
    expect(within(licStep3Card).getByTestId('check-requirement-LICENSE')).toHaveTextContent('(Not Applicable)');
    expect(within(licStep3Card).queryByRole('button', { name: /Approve/i })).not.toBeInTheDocument();
  });

  it('requires Driving License across Steps 1, 2, and 3 for Driver category and gates Step 3 progression until approved', async () => {
    const user = userEvent.setup();
    const base = buildBaseDossier();
    const driverDossier = buildBaseDossier({
      workerId: 'W-DRV-01',
      workerName: 'Ramesh Driver',
      category: 'Driver',
      categories: ['Driver'],
      requiredChecks: ['IDENTITY', 'ADDRESS', 'EMERGENCY_CONTACT', 'REFERENCE', 'POLICE_CLEARANCE', 'LICENSE'],
      checks: {
        ...base.checks,
        LICENSE: {
          id: 'chk-lic-drv',
          checkId: 'chk-lic-drv',
          type: 'LICENSE',
          title: 'Commercial / Driving License Verification',
          status: 'SUBMITTED',
          required: true,
          evaluationMethod: 'DOCUMENT_INSPECTION',
        },
      },
      submittedDocuments: [
        ...(base.submittedDocuments || []),
        {
          id: 'doc-dl-drv',
          documentId: 'doc-dl-drv',
          checkId: 'chk-lic-drv',
          checkType: 'LICENSE',
          documentTypeName: 'Driving License',
          status: 'SUBMITTED',
          reviewable: true,
          available: true,
        },
      ],
    });

    vi.spyOn(verificationRepository, 'getDossierById').mockResolvedValue(driverDossier);
    renderModal(driverDossier);

    await user.click(await screen.findByTestId('step-bubble-2'));
    const dlCard = await screen.findByTestId('document-box-doc-dl-drv');
    expect(within(dlCard).getByTestId('doc-requirement-badge-doc-dl-drv')).toHaveTextContent('(Required)');
    expect(within(dlCard).getByText('Submitted')).toBeInTheDocument();

    // Unapproved Driving License blocks Step 3 progression for Driver category
    expect(screen.getByTestId('step2-progression-banner')).toHaveTextContent(/Commercial \/ Driving License/i);
    expect(screen.getByRole('button', { name: /^Next$/i })).toBeDisabled();

    // Verify readiness unlocks once Driving License is APPROVED alongside IDENTITY and ADDRESS
    const readinessWhenApproved = evaluateDocumentStepReadiness({
      checks: {
        ...driverDossier.checks,
        LICENSE: { ...driverDossier.checks.LICENSE!, status: 'APPROVED' },
      },
      submittedDocs: driverDossier.submittedDocuments,
      backendRequiredChecks: driverDossier.requiredChecks,
      category: driverDossier.category,
      categories: driverDossier.categories,
    });
    expect(readinessWhenApproved.isComplete).toBe(true);
    expect(readinessWhenApproved.requiredDocumentTypes).toContain('LICENSE');
  });

  it('maps raw DRIVING_LICENSE backend document entries cleanly in RealVerificationRepository.getDossierById', async () => {
    const repo = new RealVerificationRepository();
    vi.spyOn(httpClient, 'get').mockImplementation(async (url: string) => {
      if (url.endsWith('/verification')) {
        return {
          data: {
            workerId: 'w-cleaning-99',
            applicationStatus: 'UNDER_REVIEW',
            level: 'IN_PROGRESS',
            requiredChecks: ['IDENTITY', 'ADDRESS', 'EMERGENCY_CONTACT', 'PREVIOUS_EMPLOYMENT', 'POLICE_VERIFICATION'],
            checks: [
              {
                checkId: 'chk-id-99',
                checkType: 'IDENTITY',
                status: 'APPROVED',
                required: true,
                documents: [{ documentId: 'doc-id-99', documentType: 'IDENTITY', reviewable: true, available: true }],
              },
              {
                checkId: 'chk-addr-99',
                checkType: 'ADDRESS',
                status: 'APPROVED',
                required: true,
                documents: [{ documentId: 'doc-addr-99', documentType: 'ADDRESS', reviewable: true, available: true }],
              },
              {
                checkId: 'chk-lic-99',
                checkType: 'DRIVING_LICENSE',
                status: 'SUBMITTED',
                required: false,
                documents: [
                  {
                    documentId: 'doc-dl-99',
                    documentType: 'DRIVING_LICENSE',
                    documentTypeName: 'Driving License',
                    reviewable: true,
                    available: true,
                  },
                ],
              },
            ],
          },
        } as never;
      }
      return {
        data: {
          id: 'w-cleaning-99',
          fullName: 'Anita Cleaning',
          categories: ['Cleaning Helper'],
        },
      } as never;
    });

    const dossier = await repo.getDossierById('w-cleaning-99');
    expect(dossier).not.toBeNull();
    const dlDoc = dossier?.submittedDocuments?.find((d) => d.documentId === 'doc-dl-99');
    expect(dlDoc).toBeDefined();
    expect(dlDoc?.checkType).toBe('LICENSE');

    const readiness = evaluateDocumentStepReadiness({
      checks: dossier!.checks,
      submittedDocs: dossier!.submittedDocuments,
      backendRequiredChecks: dossier!.requiredChecks,
      category: dossier!.category,
      categories: dossier!.categories,
    });
    expect(readiness.isComplete).toBe(true);
    expect(readiness.requiredDocumentTypes).not.toContain('LICENSE');
  });
});
