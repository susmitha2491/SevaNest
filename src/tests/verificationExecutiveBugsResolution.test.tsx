import type React from 'react';
import { describe, it, expect, beforeEach, vi } from 'vitest';
import { render, screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { MemoryRouter } from 'react-router-dom';
import { httpClient } from '../core/api/httpClient';
import { useAuthStore } from '../core/auth/authStore';
import { PERMISSIONS } from '../core/rbac/permissions';
import {
  RealVerificationRepository,
  clearWorkerEnrichmentCache,
  verificationRepository,
} from '../features/verification/data/verificationRepository';
import { clearVerificationQueueCache } from '../features/verification/data/verificationQueueClient';
import { WorkerVerificationReviewModal } from '../features/verification/presentation/WorkerVerificationReviewModal';
import { VerificationQueuePage } from '../features/verification/presentation/VerificationQueuePage';
import { WorkersListPage } from '../features/workers/presentation/WorkersListPage';
import { workerRepository } from '../features/workers/data/workerRepository';
import { VerificationDossier } from '../features/verification/domain/types';

function setExecutiveSession() {
  useAuthStore.setState({
    user: {
      id: 'exec-verif-01',
      name: 'Verification Executive',
      email: 'verif@sevanest.internal',
      role: 'VERIFICATION_EXECUTIVE',
      permissions: [
        PERMISSIONS.WORKER_VIEW,
        PERMISSIONS.VERIFICATION_REVIEW,
        PERMISSIONS.VERIFICATION_DECIDE,
        PERMISSIONS.VERIFICATION_DOCUMENT_VIEW,
        PERMISSIONS.VERIFICATION_SIGNOFF,
        PERMISSIONS.WORKER_REJECT,
      ],
    },
    accessToken: 'test-token',
    isAuthenticated: true,
  });
}

function renderWithQuery(ui: React.ReactElement, initialEntry = '/') {
  const queryClient = new QueryClient({
    defaultOptions: {
      queries: { retry: false, gcTime: 0 },
      mutations: { retry: false },
    },
  });
  return render(
    <QueryClientProvider client={queryClient}>
      <MemoryRouter initialEntries={[initialEntry]}>{ui}</MemoryRouter>
    </QueryClientProvider>
  );
}

describe('Verification Executive Open & Reopen Bugs Resolution', () => {
  beforeEach(() => {
    vi.restoreAllMocks();
    clearWorkerEnrichmentCache();
    clearVerificationQueueCache();
    setExecutiveSession();
  });

  it('BUG-015: rejects numeric-only Operational Remarks in Reject Application dialog', async () => {
    const user = userEvent.setup();
    const rejectSpy = vi.spyOn(verificationRepository, 'rejectWorker');

    const dossier: VerificationDossier = {
      id: 'w-shruti',
      workerId: 'w-shruti',
      applicationId: 'SEVA00000015',
      workerName: 'Shruti',
      category: 'Cook',
      locality: 'Hyderabad',
      experienceYears: 3,
      phoneMasked: '+91 98765 *****',
      submissionTime: '2026-12-01T10:00:00Z',
      status: 'IN_REVIEW',
      applicationStatus: 'UNDER_REVIEW',
      level: 'IN_PROGRESS',
      preCheckOtpVerified: true,
      checks: {
        IDENTITY: { id: 'chk-1', checkId: 'chk-1', type: 'IDENTITY', title: 'Identity Proof', status: 'APPROVED', evaluationMethod: 'DOCUMENT_INSPECTION' },
        ADDRESS: { id: 'chk-2', checkId: 'chk-2', type: 'ADDRESS', title: 'Address Proof', status: 'APPROVED', evaluationMethod: 'DOCUMENT_INSPECTION' },
        EMERGENCY_CONTACT: { id: 'chk-ec', checkId: 'chk-ec', type: 'EMERGENCY_CONTACT', title: 'Emergency Contact', status: 'APPROVED', evaluationMethod: 'TELEPHONIC_VETTING' },
        REFERENCE: { id: 'chk-ref', checkId: 'chk-ref', type: 'REFERENCE', title: 'Employer Reference', status: 'APPROVED', evaluationMethod: 'TELEPHONIC_VETTING' },
        POLICE_CLEARANCE: { id: 'chk-pcc', checkId: 'chk-pcc', type: 'POLICE_CLEARANCE', title: 'Police Certificate', status: 'APPROVED', evaluationMethod: 'CERTIFICATE_TRACKING' },
      },
      submittedDocuments: [],
    };
    vi.spyOn(verificationRepository, 'getDossierById').mockResolvedValue(dossier);

    renderWithQuery(<WorkerVerificationReviewModal dossierId="w-shruti" initialDossier={dossier} onClose={vi.fn()} />);

    await user.click(await screen.findByTestId('step-bubble-4'));
    await user.click(await screen.findByTestId('reject-application-btn'));

    const remarksInput = await screen.findByPlaceholderText(/Enter mandatory rejection remarks \/ rationale/i);
    await user.type(remarksInput, '2345555555555555555555554666666666666666666424');

    expect(
      await screen.findByText(/Operational remarks cannot be numeric-only/i)
    ).toBeInTheDocument();
    expect(screen.getByRole('button', { name: /Confirm Reject Application/i })).toBeDisabled();
    expect(rejectSpy).not.toHaveBeenCalled();
  });

  it('BUG-016: highlights matching category first and notes primary skill for multi-skill workers in WorkersListPage', async () => {
    vi.spyOn(workerRepository, 'getWorkersPage').mockResolvedValue({
      items: [
        {
          id: 'w-nanda',
          name: 'Nanda',
          category: 'Babysitter',
          categories: ['Babysitter', 'House Maid', 'Cook'],
          locality: 'Hyderabad',
          experienceYears: 4,
          ratingAverage: 4.8,
          totalReviews: 12,
          status: 'ACTIVE',
          accountStatus: 'ACTIVE',
          verificationStatus: 'VERIFIED',
          isFullyVerified: true,
        },
        {
          id: 'w-charan',
          name: 'Charan',
          category: 'House Maid',
          categories: ['House Maid'],
          locality: 'Hyderabad',
          experienceYears: 2,
          ratingAverage: 4.5,
          totalReviews: 4,
          status: 'ACTIVE',
          accountStatus: 'ACTIVE',
          verificationStatus: 'VERIFIED',
          isFullyVerified: true,
        },
        {
          id: 'w-driver',
          name: 'Ravi Driver',
          category: 'Driver',
          categories: ['Driver'],
          locality: 'Hyderabad',
          experienceYears: 5,
          ratingAverage: 4.7,
          totalReviews: 8,
          status: 'ACTIVE',
          accountStatus: 'ACTIVE',
          verificationStatus: 'VERIFIED',
          isFullyVerified: true,
        },
      ],
      total: 3,
      page: 1,
      limit: 10,
      hasMore: false,
    });

    renderWithQuery(<WorkersListPage />, '/workers?category=House%20Maid');

    expect(await screen.findByText('Charan')).toBeInTheDocument();
    expect(screen.getByText('Nanda')).toBeInTheDocument();
    expect(screen.queryByText('Ravi Driver')).not.toBeInTheDocument();
    expect(screen.getByTestId('matched-secondary-skill-note')).toHaveTextContent('(Primary: Babysitter)');
  });

  it('BUG-030: shows KYC Level Rejected and hides Reject Application button when all reviewed checks are rejected and no actionable checks remain (Shiv)', async () => {
    const user = userEvent.setup();
    const repo = new RealVerificationRepository();

    vi.spyOn(httpClient, 'get').mockImplementation(async (url: string) => {
      if (url.endsWith('/verification')) {
        return {
          data: {
            workerId: '01a23524-a8c9-771d-86ef-3c080a711a8e',
            applicationStatus: 'ACTION_REQUIRED',
            level: 'IN_PROGRESS',
            requiredChecks: ['IDENTITY'],
            checks: [
              { checkId: 'c1', checkType: 'IDENTITY', status: 'REJECTED', terminal: false, rejectionCode: 'BLURRY_IMAGE' },
              { checkId: 'c2', checkType: 'ADDRESS', status: 'REJECTED', terminal: false, rejectionCode: 'BLURRY_IMAGE' },
              { checkId: 'c3', checkType: 'EMERGENCY_CONTACT', status: 'REJECTED', terminal: false, rejectionCode: 'UNREACHABLE' },
              { checkId: 'c4', checkType: 'PREVIOUS_EMPLOYMENT', status: 'NOT_SUBMITTED' },
              { checkId: 'c5', checkType: 'POLICE_VERIFICATION', status: 'NOT_SUBMITTED' },
            ],
          },
        } as never;
      }
      return { data: { id: '01a23524-a8c9-771d-86ef-3c080a711a8e', fullName: 'Shiv', category: 'DEMO' } } as never;
    });

    const shivDossier = await repo.getDossierById('01a23524-a8c9-771d-86ef-3c080a711a8e');
    expect(shivDossier?.level).toBe('REJECTED');

    renderWithQuery(
      <WorkerVerificationReviewModal
        dossierId="01a23524-a8c9-771d-86ef-3c080a711a8e"
        initialDossier={shivDossier!}
        onClose={vi.fn()}
      />
    );

    const dialog = await screen.findByRole('dialog');
    expect(within(dialog).getByText(/KYC Level:/i).parentElement).toHaveTextContent('Rejected');

    // Rejected KYC level still permits viewing Step 4 Final Review & Approval, while hiding Reject Application when no actionable checks remain
    await user.click(within(dialog).getByTestId('step-bubble-4'));
    expect(await screen.findByText(/Step 4 — Final Review & Approval/i)).toBeInTheDocument();
    expect(screen.queryByTestId('reject-application-btn')).not.toBeInTheDocument();
  });

  it('BUG-031: distinguishes Skill Certificate from Driving License in Step 2 Documents Review (New)', async () => {
    const user = userEvent.setup();
    const repo = new RealVerificationRepository();

    vi.spyOn(httpClient, 'get').mockImplementation(async (url: string) => {
      if (url.endsWith('/verification')) {
        return {
          data: {
            workerId: '01a235ee-7899-77e4-b462-eab3434fe7c2',
            applicationStatus: 'VERIFIED',
            level: 'VERIFIED',
            signedOffAt: '2026-12-02T11:06:23.743Z',
            requiredChecks: ['IDENTITY'],
            checks: [
              {
                checkId: 'chk-skill',
                checkType: 'SKILL_CERTIFICATE',
                status: 'APPROVED',
                documents: [{ documentId: '01a235f0-7c5f-77f9-8b28-f35a8760cafb', documentType: 'SKILL_CERTIFICATE', status: 'UPLOADED', reviewable: true, available: true }],
              },
              {
                checkId: 'chk-lic',
                checkType: 'LICENSE',
                status: 'APPROVED',
                documents: [{ documentId: '01a235f0-822f-74f2-8e65-14d6db9513cd', documentType: 'LICENSE', status: 'UPLOADED', reviewable: true, available: true }],
              },
            ],
          },
        } as never;
      }
      return { data: { id: '01a235ee-7899-77e4-b462-eab3434fe7c2', fullName: 'New', category: 'Cook' } } as never;
    });

    const newDossier = await repo.getDossierById('01a235ee-7899-77e4-b462-eab3434fe7c2');
    renderWithQuery(<WorkerVerificationReviewModal dossierId={newDossier!.workerId} initialDossier={newDossier!} onClose={vi.fn()} />);

    await user.click(await screen.findByTestId('step-bubble-2'));
    expect(await screen.findByTestId('document-box-01a235f0-7c5f-77f9-8b28-f35a8760cafb')).toHaveTextContent('Skill Certificate');
    expect(screen.getByTestId('document-box-01a235f0-822f-74f2-8e65-14d6db9513cd')).toHaveTextContent('Driving License');
    expect(screen.queryByText('Skill Certificate / License')).not.toBeInTheDocument();
  });

  it('BUG-032: disables verification actions and marks LICENSE Not Applicable for non-driver role (Demo / John)', async () => {
    const user = userEvent.setup();
    const dossier: VerificationDossier = {
      id: '01a234f5-8876-766d-a967-7751ca132b27',
      workerId: '01a234f5-8876-766d-a967-7751ca132b27',
      applicationId: 'SEVA00000065',
      workerName: 'John',
      category: 'DEMO',
      categories: ['DEMO'],
      locality: 'Hyderabad',
      experienceYears: 2,
      phoneMasked: '+91 90000 *****',
      submissionTime: '2026-12-02T04:16:00Z',
      status: 'IN_REVIEW',
      applicationStatus: 'UNDER_REVIEW',
      level: 'IN_PROGRESS',
      preCheckOtpVerified: true,
      requiredChecks: ['IDENTITY'],
      checks: {
        IDENTITY: { id: 'c-id', checkId: 'c-id', type: 'IDENTITY', title: 'Identity Proof', status: 'APPROVED', evaluationMethod: 'DOCUMENT_INSPECTION' },
        ADDRESS: { id: 'c-addr', checkId: 'c-addr', type: 'ADDRESS', title: 'Address Proof', status: 'APPROVED', evaluationMethod: 'DOCUMENT_INSPECTION' },
        LICENSE: { id: 'c-lic', checkId: 'c-lic', type: 'LICENSE', title: 'Commercial / Driving License Verification', status: 'IN_REVIEW', required: false, evaluationMethod: 'DOCUMENT_INSPECTION' },
      },
      submittedDocuments: [],
    };

    vi.spyOn(verificationRepository, 'getDossierById').mockResolvedValue(dossier);
    renderWithQuery(<WorkerVerificationReviewModal dossierId={dossier.workerId} initialDossier={dossier} onClose={vi.fn()} />);

    await user.click(await screen.findByTestId('step-bubble-3'));
    const licenseCard = await screen.findByTestId('check-card-LICENSE');
    expect(within(licenseCard).getByTestId('check-requirement-LICENSE')).toHaveTextContent('(Not Applicable)');
    expect(within(licenseCard).queryByRole('button', { name: /Approve/i })).not.toBeInTheDocument();
    expect(within(licenseCard).queryByRole('button', { name: /Reject/i })).not.toBeInTheDocument();
  });

  it('BUG-034: Re-Check Due query aggregates IN_REVIEW + all sibling check buckets without invalid status=RECHECK_DUE and Refresh clears stale cache', async () => {
    const user = userEvent.setup();
    const repo = new RealVerificationRepository();

    const requestedUrls: Array<{ url: string; status?: string }> = [];
    vi.spyOn(httpClient, 'get').mockImplementation(async (url: string, config?: unknown) => {
      const params = (config as { params?: Record<string, unknown> } | undefined)?.params;
      requestedUrls.push({ url, status: params?.status as string | undefined });
      if (url.includes('/admin/verification/queue') && params?.status === 'IN_REVIEW') {
        return {
          data: {
            data: [
              {
                checkId: 'chk-rec-1',
                workerId: 'w-rec-1',
                workerName: 'Recheck Worker',
                checkType: 'POLICE_VERIFICATION',
                status: 'IN_REVIEW',
                isRecheck: true,
              },
            ],
            meta: { total: 1, totalPages: 1 },
          },
        } as never;
      }
      if (url.includes('/admin/workers')) {
        return { data: { data: [], meta: { total: 0 } } } as never;
      }
      return { data: { data: [], meta: { total: 0, totalPages: 1 } } } as never;
    });

    const res = await repo.getVerificationQueue({ status: 'RECHECK_DUE', page: 1, pageSize: 10 });
    expect(requestedUrls.some((r) => r.status === 'RECHECK_DUE')).toBe(false);
    expect(requestedUrls.some((r) => r.status === 'IN_REVIEW')).toBe(true);
    expect(requestedUrls.some((r) => r.status === 'APPROVED')).toBe(true);
    expect(res.items.map((i) => i.workerName)).toContain('Recheck Worker');

    // UI Refresh triggers fresh queue load after clearing cache
    const queueSpy = vi.spyOn(verificationRepository, 'getVerificationQueue').mockResolvedValue({
      items: [],
      totalCount: 0,
      page: 1,
      pageSize: 10,
      totalPages: 1,
    });
    renderWithQuery(<VerificationQueuePage />, '/verification?status=PENDING_REVIEW');
    await waitFor(() => expect(queueSpy).toHaveBeenCalledTimes(1));
    await user.click(await screen.findByRole('button', { name: /Refresh/i }));
    await waitFor(() => expect(queueSpy).toHaveBeenCalledTimes(2));
  });

  it('BUG-035: suppresses premature Contract Inconsistency banner when UNDER_REVIEW dossier has level VERIFIED without sign-off (Sandy)', async () => {
    const repo = new RealVerificationRepository();

    vi.spyOn(httpClient, 'get').mockImplementation(async (url: string) => {
      if (url.endsWith('/verification')) {
        return {
          data: {
            workerId: '01a23a37-f225-70eb-82fb-be65eb9d9b38',
            applicationReference: 'SEVA00000072',
            applicationStatus: 'UNDER_REVIEW',
            level: 'VERIFIED',
            signedOffAt: null,
            activatedAt: null,
            requiredChecks: ['IDENTITY'],
            checks: [
              { checkId: 'c1', checkType: 'IDENTITY', status: 'APPROVED', required: true },
              { checkId: 'c2', checkType: 'ADDRESS', status: 'APPROVED', required: false },
              { checkId: 'c3', checkType: 'EMERGENCY_CONTACT', status: 'SUBMITTED', required: false },
              { checkId: 'c4', checkType: 'PREVIOUS_EMPLOYMENT', status: 'NOT_SUBMITTED', required: false },
              { checkId: 'c5', checkType: 'POLICE_VERIFICATION', status: 'SUBMITTED', required: false },
            ],
          },
        } as never;
      }
      return {
        data: {
          id: '01a23a37-f225-70eb-82fb-be65eb9d9b38',
          fullName: 'Sandy',
          categories: ['Babysitter', 'Cook'],
        },
      } as never;
    });

    const sandyDossier = await repo.getDossierById('01a23a37-f225-70eb-82fb-be65eb9d9b38');
    expect(sandyDossier?.hasContractInconsistency).toBe(false);
    expect(sandyDossier?.contractInconsistency).toBeUndefined();
    expect(sandyDossier?.level).toBe('IN_PROGRESS');

    renderWithQuery(
      <WorkerVerificationReviewModal
        dossierId={sandyDossier!.workerId}
        initialDossier={sandyDossier!}
        onClose={vi.fn()}
      />
    );

    await screen.findByRole('dialog');
    expect(screen.queryByTestId('kyc-contract-inconsistency-banner')).not.toBeInTheDocument();
  });
});
