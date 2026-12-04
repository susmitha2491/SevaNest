import { describe, it, expect, beforeEach, vi } from 'vitest';
import { render, screen, within, waitFor } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { MemoryRouter } from 'react-router-dom';
import { WorkerVerificationReviewModal } from '../features/verification/presentation/WorkerVerificationReviewModal';
import {
  verificationRepository,
  RealVerificationRepository,
  mapChecks,
} from '../features/verification/data/verificationRepository';
import { evaluateDocumentStepReadiness } from '../features/verification/domain/verificationWorkflow';
import {
  AdminWorkerVerificationResponse,
  VerificationCheck,
  VerificationDossier,
} from '../features/verification/domain/types';
import { httpClient } from '../core/api/httpClient';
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
    id: 'w-step2-gate',
    workerId: 'w-step2-gate',
    applicationId: 'APP-S2-001',
    workerName: 'Doll',
    category: 'House Maid',
    categories: ['House Maid'],
    locality: 'Madhapur',
    experienceYears: 4,
    phone: '+91 98765 43210',
    phoneMasked: '+91 98765 *****',
    languages: ['Hindi', 'Telugu'],
    skills: ['Cleaning'],
    availability: 'Full Time',
    submissionTime: '2026-12-03T15:00:00Z',
    status: 'IN_REVIEW',
    applicationStatus: 'UNDER_REVIEW',
    preCheckOtpVerified: true,
    requiredChecks: ['IDENTITY', 'ADDRESS', 'EMERGENCY_CONTACT', 'REFERENCE', 'POLICE_CLEARANCE'],
    submittedDocuments: [
      {
        id: 'doc-id',
        documentId: 'doc-id',
        documentTypeName: 'Aadhaar Identity Card',
        checkType: 'IDENTITY',
        checkTitle: 'Identity Proof',
        checkId: 'chk-id',
        docNumberMasked: 'XXXX-XXXX-1234',
        mimeType: 'image/jpeg',
        status: 'UPLOADED',
        available: true,
        reviewable: true,
        submittedAt: '2026-12-03T14:58:00Z',
      },
      {
        id: 'doc-addr',
        documentId: 'doc-addr',
        documentTypeName: 'Residential Address Proof',
        checkType: 'ADDRESS',
        checkTitle: 'Address Proof',
        checkId: 'chk-addr',
        mimeType: 'image/jpeg',
        status: 'UPLOADED',
        available: true,
        reviewable: true,
        submittedAt: '2026-12-03T14:58:10Z',
      },
    ],
    checks: {
      IDENTITY: {
        id: 'chk-id',
        checkId: 'chk-id',
        type: 'IDENTITY',
        title: 'Identity Proof',
        status: 'APPROVED',
        required: true,
        evaluationMethod: 'DOCUMENT_INSPECTION',
        documentMetadata: {
          documentId: 'doc-id',
          documentTypeName: 'Aadhaar Identity Card',
          reviewable: true,
          available: true,
        },
      },
      ADDRESS: {
        id: 'chk-addr',
        checkId: 'chk-addr',
        type: 'ADDRESS',
        title: 'Address Proof',
        status: 'APPROVED',
        required: true,
        evaluationMethod: 'DOCUMENT_INSPECTION',
        documentMetadata: {
          documentId: 'doc-addr',
          documentTypeName: 'Residential Address Proof',
          reviewable: true,
          available: true,
        },
      },
      EMERGENCY_CONTACT: {
        id: 'chk-ec',
        checkId: 'chk-ec',
        type: 'EMERGENCY_CONTACT',
        title: 'Emergency Contact',
        status: 'IN_REVIEW',
        required: true,
        evaluationMethod: 'TELEPHONIC_VETTING',
      },
      REFERENCE: {
        id: 'chk-ref',
        checkId: 'chk-ref',
        type: 'REFERENCE',
        title: 'Employer Reference',
        status: 'SUBMITTED',
        required: true,
        evaluationMethod: 'TELEPHONIC_VETTING',
      },
      POLICE_CLEARANCE: {
        id: 'chk-pcc',
        checkId: 'chk-pcc',
        type: 'POLICE_CLEARANCE',
        title: 'Police Certificate',
        status: 'APPROVED',
        required: true,
        evaluationMethod: 'CERTIFICATE_TRACKING',
      },
    } as Record<string, VerificationCheck>,
    ...overrides,
  };
}

describe('Step 2 Document Approval and Progression Gate', () => {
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
        ],
      },
      isAuthenticated: true,
    });
    vi.spyOn(verificationRepository, 'getSignedDocumentUrl').mockResolvedValue({
      signedUrl: 'https://vault.sevanest.test/docs/sample.jpg',
      mimeType: 'image/jpeg',
      expiresAt: '2026-12-31T23:59:59Z',
    });
  });

  it('1 & 10. keeps Step 3 locked when one required doc is approved and another required doc is pending, and blocks Step 3 bubble click', async () => {
    const user = userEvent.setup();
    const base = buildDossier();
    const dossier = buildDossier({
      checks: {
        ...base.checks,
        ADDRESS: { ...base.checks.ADDRESS, status: 'SUBMITTED' },
      },
    });
    vi.spyOn(verificationRepository, 'getDossierById').mockResolvedValue(dossier);

    renderModal(dossier);
    const dialog = await screen.findByRole('dialog');
    await user.click(within(dialog).getByRole('button', { name: /^Next$/i }));

    const banner = await within(dialog).findByTestId('step2-progression-banner');
    expect(banner).toHaveTextContent(/Step 3 is locked/i);
    expect(banner).toHaveTextContent(/Address Proof/i);
    expect(banner).not.toHaveTextContent(/Step 3 — KYC & Background Verification is unlocked/i);

    expect(within(dialog).getByRole('button', { name: /^Next$/i })).toBeDisabled();

    const step3Bubble = within(dialog).getByTestId('step-bubble-3');
    expect(step3Bubble).toHaveAttribute('aria-disabled', 'true');
    await user.click(step3Bubble);
    expect(within(dialog).queryByTestId('simplified-kyc-verification-page')).not.toBeInTheDocument();
  });

  it('2. unlocks Step 3 and enables Next only when all mandatory documents are approved', async () => {
    const user = userEvent.setup();
    const dossier = buildDossier();
    vi.spyOn(verificationRepository, 'getDossierById').mockResolvedValue(dossier);

    renderModal(dossier);
    const dialog = await screen.findByRole('dialog');
    await user.click(within(dialog).getByRole('button', { name: /^Next$/i }));

    const banner = await within(dialog).findByTestId('step2-progression-banner');
    expect(banner).toHaveTextContent('All required documents are approved. Step 3 — KYC & Background Verification is unlocked.');
    const nextBtn = within(dialog).getByRole('button', { name: /^Next$/i });
    expect(nextBtn).toBeEnabled();

    await user.click(nextBtn);
    expect(await within(dialog).findByTestId('simplified-kyc-verification-page')).toBeInTheDocument();
  });

  it('3 & 5 & 7. optional/non-required uploaded Skill Certificate and Driving License for non-driver do not block Step 3', async () => {
    const user = userEvent.setup();
    const base = buildDossier();
    const dossier = buildDossier({
      category: 'House Maid',
      categories: ['House Maid'],
      submittedDocuments: [
        ...(base.submittedDocuments || []),
        {
          id: 'doc-skill',
          documentId: 'doc-skill',
          documentTypeName: 'Skill Certificate',
          checkType: 'SKILL_CERTIFICATE',
          checkTitle: 'Skill Certificate',
          checkId: 'chk-skill',
          mimeType: 'image/jpeg',
          status: 'UPLOADED',
          available: true,
          reviewable: true,
        },
        {
          id: 'doc-lic',
          documentId: 'doc-lic',
          documentTypeName: 'Driving License',
          checkType: 'LICENSE',
          checkTitle: 'Driving License',
          checkId: 'chk-lic',
          mimeType: 'image/jpeg',
          status: 'UPLOADED',
          available: true,
          reviewable: true,
        },
      ],
      checks: {
        ...base.checks,
        SKILL_CERTIFICATE: {
          id: 'chk-skill',
          checkId: 'chk-skill',
          type: 'SKILL_CERTIFICATE',
          title: 'Skill Certificate Verification',
          status: 'SUBMITTED',
          required: false,
          evaluationMethod: 'DOCUMENT_INSPECTION',
        },
        LICENSE: {
          id: 'chk-lic',
          checkId: 'chk-lic',
          type: 'LICENSE',
          title: 'Commercial / Driving License Verification',
          status: 'SUBMITTED',
          required: false,
          evaluationMethod: 'DOCUMENT_INSPECTION',
        },
      } as Record<string, VerificationCheck>,
    });
    vi.spyOn(verificationRepository, 'getDossierById').mockResolvedValue(dossier);

    renderModal(dossier);
    const dialog = await screen.findByRole('dialog');
    await user.click(within(dialog).getByRole('button', { name: /^Next$/i }));

    expect(await within(dialog).findByTestId('step2-progression-banner')).toHaveTextContent(
      /All required documents are approved/i
    );
    expect(within(dialog).getByRole('button', { name: /^Next$/i })).toBeEnabled();
  });

  it('4. conditional Driving License required for Driver role blocks Step 2 -> Step 3 while SUBMITTED/PENDING even if backend check.required is false', async () => {
    const user = userEvent.setup();
    const base = buildDossier();
    const driverDossier = buildDossier({
      category: 'Cook, Driver',
      categories: ['Cook', 'Driver'],
      submittedDocuments: [
        ...(base.submittedDocuments || []),
        {
          id: 'doc-lic-drv',
          documentId: 'doc-lic-drv',
          documentTypeName: 'Driving License',
          checkType: 'LICENSE',
          checkTitle: 'Driving License',
          checkId: 'chk-lic-drv',
          mimeType: 'image/jpeg',
          status: 'UPLOADED',
          available: true,
          reviewable: true,
        },
      ],
      checks: {
        ...base.checks,
        LICENSE: {
          id: 'chk-lic-drv',
          checkId: 'chk-lic-drv',
          type: 'LICENSE',
          title: 'Commercial / Driving License Verification',
          status: 'SUBMITTED',
          required: false,
          evaluationMethod: 'CERTIFICATE_TRACKING',
          documentMetadata: {
            documentId: 'doc-lic-drv',
            documentTypeName: 'Driving License',
            reviewable: true,
            available: true,
          },
        },
      } as Record<string, VerificationCheck>,
    });
    vi.spyOn(verificationRepository, 'getDossierById').mockResolvedValue(driverDossier);

    renderModal(driverDossier);
    const dialog = await screen.findByRole('dialog');
    await user.click(within(dialog).getByRole('button', { name: /^Next$/i }));

    const banner = await within(dialog).findByTestId('step2-progression-banner');
    expect(banner).toHaveTextContent(/Step 3 is locked/i);
    expect(banner).toHaveTextContent(/Commercial \/ Driving License/i);
    expect(within(dialog).getByRole('button', { name: /^Next$/i })).toBeDisabled();
    expect(within(dialog).getByTestId('step-bubble-3')).toHaveAttribute('aria-disabled', 'true');
  });

  it('6. conditional Skill Certificate required by backend configuration blocks Step 3 while SUBMITTED even if evaluationMethod is CERTIFICATE_TRACKING', async () => {
    const user = userEvent.setup();
    const base = buildDossier();
    const dossier = buildDossier({
      category: 'Babysitter',
      categories: ['Babysitter'],
      requiredChecks: ['IDENTITY', 'ADDRESS', 'EMERGENCY_CONTACT', 'REFERENCE', 'POLICE_CLEARANCE', 'SKILL_CERTIFICATE'],
      submittedDocuments: [
        ...(base.submittedDocuments || []),
        {
          id: 'doc-skill-req',
          documentId: 'doc-skill-req',
          documentTypeName: 'Skill Certificate',
          checkType: 'SKILL_CERTIFICATE',
          checkTitle: 'Skill Certificate',
          checkId: 'chk-skill-req',
          mimeType: 'image/jpeg',
          status: 'UPLOADED',
          available: true,
          reviewable: true,
        },
      ],
      checks: {
        ...base.checks,
        SKILL_CERTIFICATE: {
          id: 'chk-skill-req',
          checkId: 'chk-skill-req',
          type: 'SKILL_CERTIFICATE',
          title: 'Skill Certificate Verification',
          status: 'SUBMITTED',
          required: true,
          evaluationMethod: 'CERTIFICATE_TRACKING',
          documentMetadata: {
            documentId: 'doc-skill-req',
            documentTypeName: 'Skill Certificate',
            reviewable: true,
            available: true,
          },
        },
      } as Record<string, VerificationCheck>,
    });
    vi.spyOn(verificationRepository, 'getDossierById').mockResolvedValue(dossier);

    renderModal(dossier);
    const dialog = await screen.findByRole('dialog');
    await user.click(within(dialog).getByRole('button', { name: /^Next$/i }));

    const banner = await within(dialog).findByTestId('step2-progression-banner');
    expect(banner).toHaveTextContent(/Step 3 is locked/i);
    expect(banner).toHaveTextContent(/Skill Certificate/i);
    expect(within(dialog).getByRole('button', { name: /^Next$/i })).toBeDisabled();
  });

  it('8 & 9. rejected document and re-verification pending document keep Step 3 locked', () => {
    const base = buildDossier();
    const rejectedReadiness = evaluateDocumentStepReadiness({
      checks: {
        ...base.checks,
        ADDRESS: { ...base.checks.ADDRESS, status: 'REJECTED' },
      },
      submittedDocs: base.submittedDocuments,
      backendRequiredChecks: base.requiredChecks,
      category: base.category,
      categories: base.categories,
    });
    expect(rejectedReadiness.isComplete).toBe(false);
    expect(rejectedReadiness.rejectedDocumentTypes).toContain('ADDRESS');

    const recheckReadiness = evaluateDocumentStepReadiness({
      checks: {
        ...base.checks,
        IDENTITY: {
          ...base.checks.IDENTITY,
          status: 'IN_REVIEW',
          history: [
            {
              fromStatus: 'APPROVED',
              toStatus: 'IN_REVIEW',
              remarks: 'Blurry corner re-check requested',
              createdAt: '2026-12-03T16:00:00Z',
            },
          ],
        },
      },
      submittedDocs: base.submittedDocuments,
      backendRequiredChecks: base.requiredChecks,
      category: base.category,
      categories: base.categories,
    });
    expect(recheckReadiness.isComplete).toBe(false);
    expect(recheckReadiness.recheckPendingDocumentTypes).toContain('IDENTITY');
  });

  it('11. prevents premature status=APPROVED / level=VERIFIED without sign-off from bypassing Step 2 lock via stepper bubbles', async () => {
    const user = userEvent.setup();
    const base = buildDossier();
    const prematureDossier = buildDossier({
      status: 'APPROVED',
      level: 'VERIFIED',
      applicationStatus: 'VERIFIED',
      signedOffAt: undefined,
      activatedAt: undefined,
      checks: {
        ...base.checks,
        ADDRESS: { ...base.checks.ADDRESS, status: 'PENDING' },
      },
    });
    vi.spyOn(verificationRepository, 'getDossierById').mockResolvedValue(prematureDossier);

    renderModal(prematureDossier);
    const dialog = await screen.findByRole('dialog');

    const step3Bubble = within(dialog).getByTestId('step-bubble-3');
    const step4Bubble = within(dialog).getByTestId('step-bubble-4');
    expect(step3Bubble).toHaveAttribute('aria-disabled', 'true');
    expect(step4Bubble).toHaveAttribute('aria-disabled', 'true');

    await user.click(step3Bubble);
    expect(within(dialog).queryByTestId('simplified-kyc-verification-page')).not.toBeInTheDocument();
    await user.click(step4Bubble);
    expect(within(dialog).queryByText(/Step 4 — Final Review & Approval/i)).not.toBeInTheDocument();
  });

  it('12 & 13. refreshes lock state from backend after approval and never unlocks on API failure; extracts Driver category from /admin/workers/:id', async () => {
    const user = userEvent.setup();
    const base = buildDossier();
    const initialPending = buildDossier({
      category: 'Driver',
      categories: ['Driver'],
      submittedDocuments: [
        ...(base.submittedDocuments || []),
        {
          id: 'doc-lic-drv2',
          documentId: 'doc-lic-drv2',
          documentTypeName: 'Driving License',
          checkType: 'LICENSE',
          checkTitle: 'Driving License',
          checkId: 'chk-lic-drv2',
          mimeType: 'image/jpeg',
          status: 'UPLOADED',
          available: true,
          reviewable: true,
        },
      ],
      checks: {
        ...base.checks,
        LICENSE: {
          id: 'chk-lic-drv2',
          checkId: 'chk-lic-drv2',
          type: 'LICENSE',
          title: 'Commercial / Driving License Verification',
          status: 'IN_REVIEW',
          reviewerUserId: 've-01',
          claimedAt: '2026-12-03T15:10:00Z',
          required: true,
          evaluationMethod: 'DOCUMENT_INSPECTION',
          documentMetadata: {
            documentId: 'doc-lic-drv2',
            documentTypeName: 'Driving License',
            reviewable: true,
            available: true,
          },
        },
      } as Record<string, VerificationCheck>,
    });

    const refreshedApproved = buildDossier({
      ...initialPending,
      checks: {
        ...initialPending.checks,
        LICENSE: {
          ...initialPending.checks.LICENSE,
          status: 'APPROVED',
        },
      },
    });

    const getSpy = vi
      .spyOn(verificationRepository, 'getDossierById')
      .mockResolvedValueOnce(initialPending)
      .mockResolvedValue(refreshedApproved);
    const updateDocSpy = vi.spyOn(verificationRepository, 'updateDocumentDetails').mockResolvedValue();
    const approveSpy = vi
      .spyOn(verificationRepository, 'approveCheck')
      .mockRejectedValueOnce(new Error('Network timeout saving decision'))
      .mockResolvedValueOnce();

    renderModal(initialPending);
    const dialog = await screen.findByRole('dialog');
    await user.click(within(dialog).getByRole('button', { name: /^Next$/i }));
    expect(within(dialog).getByRole('button', { name: /^Next$/i })).toBeDisabled();

    // Attempt approval -> API failure keeps Step 3 locked and surfaces error
    await user.click(within(dialog).getByTestId('view-document-btn-doc-lic-drv2'));
    await user.click(await within(dialog).findByRole('button', { name: /Approve Check/i }));
    await user.type(await screen.findByTestId('license-expiry-date-input'), '2030-12-31');
    await user.click(screen.getByRole('button', { name: /Confirm Approval/i }));

    expect((await screen.findAllByText(/Approval failed: Network timeout saving decision/i)).length).toBeGreaterThan(0);
    expect(within(dialog).getByTestId('step2-progression-banner')).toHaveTextContent(/Step 3 is locked/i);
    expect(within(dialog).getByTestId('step-bubble-3')).toHaveAttribute('aria-disabled', 'true');

    // Retry approval -> succeeds, refetches backend dossier, unlocks Step 3
    await user.click(screen.getByRole('button', { name: /Confirm Approval/i }));
    await waitFor(() => {
      expect(updateDocSpy).toHaveBeenCalledWith('chk-lic-drv2', { expiresOn: '2030-12-31' });
      expect(approveSpy).toHaveBeenCalledTimes(2);
      expect(getSpy.mock.calls.length).toBeGreaterThanOrEqual(2);
    });
    expect(await within(dialog).findByTestId('step2-progression-banner')).toHaveTextContent(
      /All required documents are approved/i
    );
    await user.click(within(dialog).getByTestId('close-document-preview-overlay'));
    expect(within(dialog).getByRole('button', { name: /^Next$/i })).toBeEnabled();

    // Also verify RealVerificationRepository extracts Driver from /admin/workers/:id categories object array & LICENSE check
    const repo = new RealVerificationRepository();
    const backendVerif: AdminWorkerVerificationResponse & Record<string, unknown> = {
      workerId: 'w-repo-drv',
      applicationStatus: 'UNDER_REVIEW',
      level: 'IN_PROGRESS',
      requiredChecks: ['IDENTITY'],
      checks: [
        { checkId: 'c1', checkType: 'IDENTITY', status: 'APPROVED', required: true },
        { checkId: 'c2', checkType: 'ADDRESS', status: 'APPROVED', required: false },
        { checkId: 'c3', checkType: 'LICENSE', status: 'SUBMITTED', required: false },
      ],
    };
    vi.spyOn(httpClient, 'get').mockImplementation(async (url: string) => {
      if (url.includes('/admin/workers/w-repo-drv/verification')) return { data: backendVerif } as never;
      if (url.includes('/admin/workers/w-repo-drv/availability')) return { data: {} } as never;
      if (url.includes('/admin/workers/w-repo-drv')) {
        return {
          data: {
            id: 'w-repo-drv',
            fullName: 'Driver Doll',
            categories: [{ id: 'cat-drv', code: 'DRIVER', name: 'Driver' }],
          },
        } as never;
      }
      throw new Error(`Unexpected GET ${url}`);
    });
    const resolved = await repo.getDossierById('w-repo-drv');
    expect(resolved?.categories).toContain('Driver');
    expect(resolved?.requiredChecks).toContain('LICENSE');
    expect(resolved?.checks.LICENSE?.status).toBe('SUBMITTED');
    const readiness = evaluateDocumentStepReadiness({
      checks: resolved?.checks,
      submittedDocs: resolved?.submittedDocuments,
      backendRequiredChecks: resolved?.requiredChecks,
      category: resolved?.category,
      categories: resolved?.categories,
    });
    expect(readiness.isComplete).toBe(false);
    expect(readiness.pendingDocumentTypes).toContain('LICENSE');

    // Quick sanity reference so mapChecks stays exercised cleanly
    expect(mapChecks([{ checkType: 'LICENSE', checkId: 'chk-dl', status: 'SUBMITTED', required: true }]).LICENSE.status).toBe('SUBMITTED');
  });
});
