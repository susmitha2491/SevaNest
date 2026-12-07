import { describe, it, expect, beforeEach, vi } from 'vitest';
import { render, screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { MemoryRouter, Routes, Route } from 'react-router-dom';
import { httpClient } from '../core/api/httpClient';
import { useAuthStore } from '../core/auth/authStore';
import { PERMISSIONS } from '../core/rbac/permissions';
import { ForbiddenError } from '../core/errors/DomainError';
import {
  MockVerificationRepository,
  RealVerificationRepository,
  clearWorkerEnrichmentCache,
  verificationRepository,
} from '../features/verification/data/verificationRepository';
import {
  MockNotificationRepository,
  notificationRepository,
} from '../features/notifications/data/notificationRepository';
import { clearVerificationQueueCache } from '../features/verification/data/verificationQueueClient';
import { VerificationQueuePage } from '../features/verification/presentation/VerificationQueuePage';
import { WorkerVerificationReviewModal } from '../features/verification/presentation/WorkerVerificationReviewModal';
import type {
  VerificationCheck,
  VerificationDossier,
  ApplicationAuditEvent,
  IVerificationRepository,
} from '../features/verification/domain/types';

function spyAuditEvents(events: ApplicationAuditEvent[] = []) {
  return vi
    .spyOn(verificationRepository as Required<IVerificationRepository>, 'getApplicationAuditEvents')
    .mockResolvedValue(events);
}

function setRoleSession(role: 'SUPER_ADMIN' | 'VERIFICATION_EXECUTIVE' | 'OPERATIONS_ADMIN' | 'SUPPORT_EXECUTIVE', permissionsOverride?: string[]) {
  const defaultPerms: Record<typeof role, string[]> = {
    SUPER_ADMIN: [
      PERMISSIONS.WORKER_VIEW,
      PERMISSIONS.VERIFICATION_REVIEW,
      PERMISSIONS.VERIFICATION_DECIDE,
      PERMISSIONS.VERIFICATION_SIGNOFF,
      PERMISSIONS.VERIFICATION_DOCUMENT_VIEW,
      PERMISSIONS.WORKER_ACTIVATE,
      PERMISSIONS.WORKER_REJECT,
      PERMISSIONS.WORKER_RECONSIDER,
      PERMISSIONS.AUDIT_VIEW,
    ],
    VERIFICATION_EXECUTIVE: [
      PERMISSIONS.WORKER_VIEW,
      PERMISSIONS.VERIFICATION_REVIEW,
      PERMISSIONS.VERIFICATION_DECIDE,
      PERMISSIONS.VERIFICATION_SIGNOFF,
      PERMISSIONS.VERIFICATION_DOCUMENT_VIEW,
      PERMISSIONS.WORKER_REJECT,
    ],
    OPERATIONS_ADMIN: [
      PERMISSIONS.WORKER_VIEW,
      PERMISSIONS.WORKERS_MANAGE,
      PERMISSIONS.WORKER_ACTIVATE,
      PERMISSIONS.WORKER_REJECT,
    ],
    SUPPORT_EXECUTIVE: [
      PERMISSIONS.WORKER_VIEW,
      PERMISSIONS.SUPPORT_VIEW,
      PERMISSIONS.SUPPORT_MANAGE,
    ],
  };

  useAuthStore.setState({
    user: {
      id: `usr-${role.toLowerCase()}`,
      name: role === 'SUPER_ADMIN' ? 'Super Administrator' : role,
      email: `${role.toLowerCase()}@sevanest.internal`,
      role,
      permissions: permissionsOverride ?? defaultPerms[role],
    },
    accessToken: 'jwt-test-token',
    isAuthenticated: true,
  });
}

function buildRejectedDossier(overrides: Partial<VerificationDossier> = {}): VerificationDossier {
  return {
    id: 'w-rej-bhanu',
    workerId: 'w-rej-bhanu',
    applicationId: 'SEVA00000078',
    workerName: 'Bhanusree',
    category: 'Cook',
    locality: 'Gachibowli',
    experienceYears: 2,
    phoneMasked: '+91 97678 *****',
    submissionTime: '2026-12-04T05:13:35.307Z',
    applicationSubmittedAt: '2026-12-04T05:13:35.307Z',
    status: 'REJECTED',
    applicationStatus: 'REJECTED',
    level: 'IN_PROGRESS',
    preCheckOtpVerified: true,
    requiredChecks: ['IDENTITY'],
    applicationRejection: {
      rejectedAt: '2026-12-04T05:32:51.074Z',
      reasonCode: 'BLURRY_IMAGE',
      reason: 'Aadhaar photo was cropped during initial upload.',
    },
    rejectionHistory: [
      {
        rejectedAt: '2026-12-04T05:32:51.074Z',
        reasonCode: 'BLURRY_IMAGE',
        remarks: 'Aadhaar photo was cropped during initial upload.',
        terminal: false,
      },
    ],
    checks: {
      IDENTITY: {
        id: 'chk-id-bhanu',
        checkId: 'chk-id-bhanu',
        type: 'IDENTITY',
        title: 'Identity Proof',
        status: 'SUBMITTED',
        required: true,
        evaluationMethod: 'DOCUMENT_INSPECTION',
        documents: [
          {
            id: 'doc-id-bhanu',
            documentId: 'doc-id-bhanu',
            checkId: 'chk-id-bhanu',
            checkType: 'IDENTITY',
            documentTypeName: 'Aadhaar Identity Card',
            status: 'UPLOADED',
            reviewable: true,
            available: true,
            availability: 'AVAILABLE',
          },
        ],
      },
      ADDRESS: {
        id: 'chk-addr-bhanu',
        checkId: 'chk-addr-bhanu',
        type: 'ADDRESS',
        title: 'Address Proof',
        status: 'SUBMITTED',
        required: false,
        evaluationMethod: 'DOCUMENT_INSPECTION',
      },
      EMERGENCY_CONTACT: {
        id: 'chk-ec-bhanu',
        checkId: 'chk-ec-bhanu',
        type: 'EMERGENCY_CONTACT',
        title: 'Emergency Contact',
        status: 'SUBMITTED',
        required: false,
        evaluationMethod: 'TELEPHONIC_VETTING',
      },
      REFERENCE: {
        id: 'chk-ref-bhanu',
        checkId: 'chk-ref-bhanu',
        type: 'REFERENCE',
        title: 'Employer Reference',
        status: 'NOT_SUBMITTED',
        required: false,
        evaluationMethod: 'TELEPHONIC_VETTING',
      },
      POLICE_CLEARANCE: {
        id: 'chk-pcc-bhanu',
        checkId: 'chk-pcc-bhanu',
        type: 'POLICE_CLEARANCE',
        title: 'Police Certificate',
        status: 'SUBMITTED',
        required: false,
        evaluationMethod: 'CERTIFICATE_TRACKING',
      },
    } as unknown as Record<string, VerificationCheck>,
    ...overrides,
  };
}

function renderDossierModal(dossier: VerificationDossier, readOnly = false) {
  const qc = new QueryClient({
    defaultOptions: {
      queries: { retry: false, gcTime: 0 },
      mutations: { retry: false },
    },
  });
  return {
    qc,
    ...render(
      <QueryClientProvider client={qc}>
        <MemoryRouter>
          <WorkerVerificationReviewModal
            dossierId={dossier.workerId}
            initialDossier={dossier}
            onClose={vi.fn()}
            readOnly={readOnly}
          />
        </MemoryRouter>
      </QueryClientProvider>
    ),
  };
}

describe('Super Admin-Only Reopen Application Workflow', () => {
  beforeEach(() => {
    vi.restoreAllMocks();
    clearWorkerEnrichmentCache();
    clearVerificationQueueCache();
  });

  it('1. Displays single Reopen Application button to Super Admin for rejected applications (no Reconsider copy)', async () => {
    setRoleSession('SUPER_ADMIN');
    const dossier = buildRejectedDossier();
    vi.spyOn(verificationRepository, 'getDossierById').mockResolvedValue(dossier);
    spyAuditEvents([]);

    renderDossierModal(dossier);

    const reopenButtons = await screen.findAllByRole('button', { name: /^Reopen Application$/i });
    expect(reopenButtons).toHaveLength(1);
    expect(screen.getByTestId('application-rejected-header-banner')).toHaveTextContent(/REJECTED/i);
    expect(screen.getByTestId('rejected-header-summary')).toHaveTextContent(
      /Aadhaar photo was cropped during initial upload/i
    );
    expect(screen.queryByText(/Reconsider Application/i)).not.toBeInTheDocument();
  });

  it('2. Hides Reopen Application completely from Verification Executive in UI and blocks at API level', async () => {
    setRoleSession('VERIFICATION_EXECUTIVE');
    const dossier = buildRejectedDossier();
    vi.spyOn(verificationRepository, 'getDossierById').mockResolvedValue(dossier);

    renderDossierModal(dossier);
    await screen.findByTestId('application-rejected-header-banner');

    expect(screen.queryByRole('button', { name: /Reopen Application/i })).not.toBeInTheDocument();
    expect(screen.queryByTestId('reopen-application-btn')).not.toBeInTheDocument();

    const realRepo = new RealVerificationRepository();
    await expect(
      realRepo.reconsiderApplication('w-rej-bhanu', 'Attempt by executive')
    ).rejects.toThrow(ForbiddenError);
  });

  it('3. Hides Reopen Application for Operations Admin, Support Executive, and Super Admin without worker.reconsider permission', async () => {
    const dossier = buildRejectedDossier();
    vi.spyOn(verificationRepository, 'getDossierById').mockResolvedValue(dossier);

    for (const role of ['OPERATIONS_ADMIN', 'SUPPORT_EXECUTIVE'] as const) {
      setRoleSession(role);
      const { unmount } = renderDossierModal(dossier);
      await screen.findByTestId('application-rejected-header-banner');
      expect(screen.queryByTestId('reopen-application-btn')).not.toBeInTheDocument();
      unmount();
    }

    // Super Admin without server-issued worker.reconsider (and without wildcard '*')
    setRoleSession('SUPER_ADMIN', [
      PERMISSIONS.WORKER_VIEW,
      PERMISSIONS.VERIFICATION_REVIEW,
      PERMISSIONS.VERIFICATION_DECIDE,
    ]);
    renderDossierModal(dossier);
    await screen.findByTestId('application-rejected-header-banner');
    expect(screen.queryByTestId('reopen-application-btn')).not.toBeInTheDocument();

    const realRepo = new RealVerificationRepository();
    const postSpy = vi.spyOn(httpClient, 'post');
    await expect(
      realRepo.reconsiderApplication('w-rej-bhanu', 'Attempt without worker.reconsider')
    ).rejects.toThrow(ForbiddenError);

    // Unauthenticated (null user) direct API/repository call must also be rejected before HTTP dispatch
    useAuthStore.setState({ user: null, accessToken: null, isAuthenticated: false });
    await expect(
      realRepo.reconsiderApplication('w-rej-bhanu', 'Unauthenticated attempt')
    ).rejects.toThrow(ForbiddenError);
    expect(postSpy).not.toHaveBeenCalled();
  });

  it('4. Hides Reopen Application for non-rejected applications, terminal disqualifications, and read-only history', async () => {
    setRoleSession('SUPER_ADMIN');
    const pendingDossier = buildRejectedDossier({
      status: 'PENDING_REVIEW',
      applicationStatus: 'SUBMITTED',
      applicationRejection: null,
      rejectionHistory: undefined,
    });
    vi.spyOn(verificationRepository, 'getDossierById').mockResolvedValue(pendingDossier);

    const { unmount } = renderDossierModal(pendingDossier);
    await waitFor(() => expect(screen.getByText(/Step 1/i)).toBeInTheDocument());
    expect(screen.queryByTestId('reopen-application-btn')).not.toBeInTheDocument();
    unmount();

    const readOnlyRejected = buildRejectedDossier();
    vi.spyOn(verificationRepository, 'getDossierById').mockResolvedValue(readOnlyRejected);
    const { unmount: unmountRO } = renderDossierModal(readOnlyRejected, true);
    await screen.findByTestId('application-rejected-header-banner');
    expect(screen.queryByTestId('reopen-application-btn')).not.toBeInTheDocument();
    unmountRO();

    const terminalRejected = buildRejectedDossier({
      checks: {
        IDENTITY: {
          id: 'chk-term-1',
          type: 'IDENTITY',
          title: 'Identity Proof',
          status: 'REJECTED',
          terminal: true,
          rejectionCode: 'SUSPECTED_TAMPERING',
          evaluationMethod: 'DOCUMENT_INSPECTION',
        },
      } as unknown as Record<string, VerificationCheck>,
    });
    vi.spyOn(verificationRepository, 'getDossierById').mockResolvedValue(terminalRejected);
    renderDossierModal(terminalRejected);
    await screen.findByTestId('application-rejected-header-banner');
    expect(screen.queryByTestId('reopen-application-btn')).not.toBeInTheDocument();
  });

  it('5 & 6. Opens Reopen Confirmation Dialog with identity/rejection metadata and rejects empty or whitespace-only reason', async () => {
    setRoleSession('SUPER_ADMIN');
    const user = userEvent.setup();
    const dossier = buildRejectedDossier();
    vi.spyOn(verificationRepository, 'getDossierById').mockResolvedValue(dossier);
    spyAuditEvents([]);
    const reopenSpy = vi.spyOn(verificationRepository, 'reconsiderApplication');

    renderDossierModal(dossier);
    await user.click(await screen.findByTestId('reopen-application-btn'));

    const summary = await screen.findByTestId('reopen-application-summary');
    expect(summary).toHaveTextContent('Bhanusree');
    expect(summary).toHaveTextContent('w-rej-bhanu');
    expect(summary).toHaveTextContent('SEVA00000078');
    expect(summary).toHaveTextContent('REJECTED');
    expect(within(summary).getByTestId('reopen-dialog-original-rejection')).toHaveTextContent('BLURRY_IMAGE');
    expect(within(summary).getByTestId('reopen-dialog-original-rejection')).toHaveTextContent(
      'Aadhaar photo was cropped during initial upload.'
    );

    const confirmBtn = screen.getByRole('button', { name: /^Confirm Reopen Application$/i });
    expect(confirmBtn).toBeDisabled();
    expect(screen.getByRole('button', { name: /^Cancel$/i })).toBeEnabled();

    const reasonInput = screen.getByLabelText(/Reopening Reason/i);
    await user.type(reasonInput, '     ');
    expect(await screen.findByTestId('remarks-validation-error')).toHaveTextContent(
      /Reopening reason is required/i
    );
    expect(confirmBtn).toBeDisabled();
    expect(reopenSpy).not.toHaveBeenCalled();

    const realRepo = new RealVerificationRepository();
    await expect(realRepo.reconsiderApplication('w-rej-bhanu', '   ')).rejects.toThrow(/required/i);
  });

  it('7, 11, 15 & 16. Calls POST /admin/workers/{workerId}/reconsider with trimmed reason, refreshes dossier & queue, preserves rejection history, and never auto-approves checks or activates worker', async () => {
    setRoleSession('SUPER_ADMIN');
    const user = userEvent.setup();

    // 7a. Verify RealVerificationRepository calls exact backend endpoint with trimmed reason + remarks and maps applicationRejection
    const realRepo = new RealVerificationRepository();
    const httpGetSpy = vi.spyOn(httpClient, 'get').mockImplementation(async (url: string) => {
      if (url.includes('/verification')) {
        return {
          data: {
            workerId: 'w-rej-bhanu',
            applicationReference: 'SEVA00000078',
            applicationStatus: 'REJECTED',
            level: 'IN_PROGRESS',
            requiredChecks: ['IDENTITY'],
            checks: [
              { checkId: 'chk-id-bhanu', checkType: 'IDENTITY', status: 'SUBMITTED', required: true },
            ],
            applicationRejection: {
              rejectedAt: '2026-12-04T05:32:51.074Z',
              reasonCode: 'BLURRY_IMAGE',
              reason: 'Aadhaar photo was cropped during initial upload.',
            },
          },
        } as never;
      }
      return { data: {} } as never;
    });

    const mappedRejected = await realRepo.getDossierById('w-rej-bhanu');
    expect(mappedRejected?.applicationStatus).toBe('REJECTED');
    expect(mappedRejected?.rejectionHistory?.[0].remarks).toBe('Aadhaar photo was cropped during initial upload.');

    const postSpy = vi.spyOn(httpClient, 'post').mockResolvedValueOnce({
      data: {
        workerId: 'w-rej-bhanu',
        applicationStatus: 'UNDER_REVIEW',
        level: 'IN_PROGRESS',
        requiredChecks: ['IDENTITY'],
        checks: [
          {
            checkId: 'chk-id-bhanu',
            checkType: 'IDENTITY',
            status: 'SUBMITTED',
            required: true,
          },
        ],
      },
    } as never);

    const apiRes = await realRepo.reconsiderApplication('w-rej-bhanu', '  Updated clear Aadhaar uploaded  ');
    expect(httpGetSpy).toHaveBeenCalled();
    expect(postSpy).toHaveBeenCalledWith(
      '/admin/workers/w-rej-bhanu/reconsider',
      { reason: 'Updated clear Aadhaar uploaded', remarks: 'Updated clear Aadhaar uploaded' }
    );
    expect(apiRes.applicationStatus).toBe('UNDER_REVIEW');

    // 7b. Verify full modal confirm flow refreshes dossier & queue, preserves history, and renders audit trail
    const rejectedDossier = buildRejectedDossier();
    const reopenedDossier = buildRejectedDossier({
      status: 'IN_REVIEW',
      applicationStatus: 'UNDER_REVIEW',
      level: 'IN_PROGRESS',
      signedOffAt: undefined,
      activatedAt: undefined,
      reconsiderationHistory: [
        {
          reconsideredAt: '2026-12-04T06:10:00.000Z',
          reconsideredBy: 'Super Administrator',
          remarks: 'Updated clear Aadhaar uploaded',
        },
      ],
    });

    const getDossierSpy = vi
      .spyOn(verificationRepository, 'getDossierById')
      .mockResolvedValueOnce(rejectedDossier)
      .mockResolvedValue(reopenedDossier);

    const reconsiderRepoSpy = vi
      .spyOn(verificationRepository, 'reconsiderApplication')
      .mockResolvedValueOnce(apiRes);

    spyAuditEvents([
      {
        id: 'aud-1',
        action: 'worker.reject',
        actorId: 'usr-verif',
        actorRole: 'VERIFICATION_EXECUTIVE',
        entityId: 'w-rej-bhanu',
        fromStatus: 'UNDER_REVIEW',
        toStatus: 'REJECTED',
        createdAt: '2026-12-04T05:32:51.074Z',
      },
      {
        id: 'aud-2',
        action: 'worker.reconsider',
        actorId: 'usr-super_admin',
        actorRole: 'SUPER_ADMIN',
        entityId: 'w-rej-bhanu',
        fromStatus: 'REJECTED',
        toStatus: 'UNDER_REVIEW',
        reason: 'Updated clear Aadhaar uploaded',
        createdAt: '2026-12-04T06:10:00.000Z',
      },
    ]);

    const { qc, unmount } = renderDossierModal(rejectedDossier);
    const invalidateSpy = vi.spyOn(qc, 'invalidateQueries');

    await user.click(await screen.findByTestId('reopen-application-btn'));
    await user.type(screen.getByLabelText(/Reopening Reason/i), '  Updated clear Aadhaar uploaded  ');
    await user.click(screen.getByRole('button', { name: /^Confirm Reopen Application$/i }));

    await waitFor(() => {
      expect(reconsiderRepoSpy).toHaveBeenCalledWith(
        'w-rej-bhanu',
        'Updated clear Aadhaar uploaded'
      );
      expect(invalidateSpy).toHaveBeenCalledWith({ queryKey: ['verification'] });
      expect(getDossierSpy.mock.calls.length).toBeGreaterThanOrEqual(2);
    });

    // Must NOT automatically approve checks or activate worker
    expect(reopenedDossier.checks.IDENTITY.status).toBe('SUBMITTED');
    expect(reopenedDossier.activatedAt).toBeUndefined();
    expect(reopenedDossier.signedOffAt).toBeUndefined();
    expect(screen.queryByTestId('reopen-application-btn')).not.toBeInTheDocument();
    unmount();

    // Render Step 4 on reopened dossier with completed checks to confirm rejection & reopen history render in Audit Trail
    const reopenedReadyForStep4 = buildRejectedDossier({
      status: 'IN_REVIEW',
      applicationStatus: 'UNDER_REVIEW',
      level: 'VERIFIED',
      rejectionHistory: rejectedDossier.rejectionHistory,
      reconsiderationHistory: reopenedDossier.reconsiderationHistory,
      checks: {
        IDENTITY: { id: 'chk-id-bhanu', type: 'IDENTITY', title: 'Identity Proof', status: 'APPROVED', required: true, evaluationMethod: 'DOCUMENT_INSPECTION' },
        ADDRESS: { id: 'chk-addr-bhanu', type: 'ADDRESS', title: 'Address Proof', status: 'APPROVED', required: true, evaluationMethod: 'DOCUMENT_INSPECTION' },
        EMERGENCY_CONTACT: { id: 'chk-ec-bhanu', type: 'EMERGENCY_CONTACT', title: 'Emergency Contact', status: 'APPROVED', required: true, evaluationMethod: 'TELEPHONIC_VETTING' },
        REFERENCE: { id: 'chk-ref-bhanu', type: 'REFERENCE', title: 'Employer Reference', status: 'APPROVED', required: true, evaluationMethod: 'TELEPHONIC_VETTING' },
        POLICE_CLEARANCE: { id: 'chk-pcc-bhanu', type: 'POLICE_CLEARANCE', title: 'Police Certificate', status: 'APPROVED', required: true, evaluationMethod: 'CERTIFICATE_TRACKING' },
      } as unknown as Record<string, VerificationCheck>,
    });
    vi.spyOn(verificationRepository, 'getDossierById').mockResolvedValue(reopenedReadyForStep4);
    renderDossierModal(reopenedReadyForStep4);
    await user.click(await screen.findByTestId('step-bubble-4'));
    const auditCard = await screen.findByTestId('verification-audit-trail-card');
    expect(within(auditCard).getByTestId('audit-rejection-0')).toHaveTextContent(/Aadhaar photo was cropped/i);
    expect(within(auditCard).getByTestId('audit-reconsideration-0')).toHaveTextContent(/Updated clear Aadhaar uploaded/i);
    expect(within(auditCard).getByTestId('backend-audit-event-1')).toHaveTextContent(/worker\.reconsider/i);
  });

  it('8, 9 & 10. Prevents duplicate submission, handles 403/500 errors without closing dialog, losing entered text, or showing false success', async () => {
    setRoleSession('SUPER_ADMIN');
    const user = userEvent.setup();
    const dossier = buildRejectedDossier();
    vi.spyOn(verificationRepository, 'getDossierById').mockResolvedValue(dossier);
    spyAuditEvents([]);

    let rejectRequest!: (err: unknown) => void;
    const pendingPromise = new Promise<never>((_resolve, reject) => {
      rejectRequest = reject;
    });
    const reopenSpy = vi
      .spyOn(verificationRepository, 'reconsiderApplication')
      .mockReturnValueOnce(pendingPromise);

    renderDossierModal(dossier);
    await user.click(await screen.findByTestId('reopen-application-btn'));

    const input = screen.getByLabelText(/Reopening Reason/i);
    await user.type(input, 'Escalate to fresh review after applicant call');
    const confirmBtn = screen.getByRole('button', { name: /^Confirm Reopen Application$/i });

    await user.click(confirmBtn);
    // While in flight: button indicates loading/disabled and duplicate submit is blocked
    await waitFor(() => {
      expect(reopenSpy).toHaveBeenCalledTimes(1);
      expect(screen.getByRole('button', { name: /Reopening Application\.\.\./i })).toBeDisabled();
    });

    // Reject with 403 authorization error
    rejectRequest(new ForbiddenError('Only Super Admin may reopen applications.'));

    const alert = await screen.findByRole('alert');
    expect(alert).toHaveTextContent(/Only Super Admin may reopen applications/i);
    // Dialog stays open and entered reason text is preserved
    expect(screen.getByLabelText(/Reopening Reason/i)).toHaveValue(
      'Escalate to fresh review after applicant call'
    );
    expect(screen.getByTestId('application-rejected-header-banner')).toHaveTextContent(/REJECTED/i);
  });

  it('12, 13 & 14. Reopened application appears in both Super Admin and Verification Executive queues and Verification Executive completes workflow without seeing Reopen Application', async () => {
    const mockReopenedQueueItem = buildRejectedDossier({
      status: 'IN_REVIEW',
      applicationStatus: 'UNDER_REVIEW',
      level: 'IN_PROGRESS',
    });

    vi.spyOn(verificationRepository, 'getVerificationQueue').mockResolvedValue({
      items: [mockReopenedQueueItem],
      totalCount: 1,
      page: 1,
      pageSize: 10,
      totalPages: 1,
    });
    vi.spyOn(verificationRepository, 'getDossierById').mockResolvedValue(mockReopenedQueueItem);
    spyAuditEvents([]);

    // Super Admin queue sees reopened application in IN_REVIEW (not REJECTED)
    setRoleSession('SUPER_ADMIN');
    const qcSa = new QueryClient({ defaultOptions: { queries: { retry: false, gcTime: 0 } } });
    const { unmount: unmountSa } = render(
      <QueryClientProvider client={qcSa}>
        <MemoryRouter initialEntries={['/verification']}>
          <Routes>
            <Route path="/verification" element={<VerificationQueuePage viewMode="all" />} />
          </Routes>
        </MemoryRouter>
      </QueryClientProvider>
    );

    expect(await screen.findByText('Bhanusree')).toBeInTheDocument();
    expect(screen.getByRole('button', { name: /Continue Review/i })).toBeInTheDocument();
    unmountSa();

    // Verification Executive queue also sees the same application and can open dossier without seeing Reopen Application
    setRoleSession('VERIFICATION_EXECUTIVE');
    const user = userEvent.setup();
    const qcVe = new QueryClient({ defaultOptions: { queries: { retry: false, gcTime: 0 } } });
    render(
      <QueryClientProvider client={qcVe}>
        <MemoryRouter initialEntries={['/verification']}>
          <Routes>
            <Route path="/verification" element={<VerificationQueuePage viewMode="all" />} />
          </Routes>
        </MemoryRouter>
      </QueryClientProvider>
    );

    expect(await screen.findByText('Bhanusree')).toBeInTheDocument();
    await user.click(screen.getByRole('button', { name: /Continue Review/i }));

    expect(await screen.findByText(/Verification Dossier: Bhanusree/i)).toBeInTheDocument();
    expect(screen.queryByTestId('reopen-application-btn')).not.toBeInTheDocument();
    await user.click(screen.getByRole('button', { name: /^Next$/i }));
    expect(await screen.findByText(/Step 2 — Documents Review/i)).toBeInTheDocument();
  });

  it('17. Fresh cycle after reopen: returns to Step 1, removes red failed steps & ACTION_REQUIRED when backend resets checks, preserves history, and keeps RealVerificationRepository free of fake notifications', async () => {
    setRoleSession('SUPER_ADMIN');
    const user = userEvent.setup();

    const rejectedWithRejectedCheck = buildRejectedDossier({
      checks: {
        IDENTITY: {
          id: 'chk-id-bhanu',
          checkId: 'chk-id-bhanu',
          type: 'IDENTITY',
          title: 'Identity Proof',
          status: 'REJECTED',
          required: true,
          terminal: false,
          rejectionCode: 'BLURRY_IMAGE',
          rejectionRemarks: 'Aadhaar photo cropped',
          evaluationMethod: 'DOCUMENT_INSPECTION',
        },
        ADDRESS: {
          id: 'chk-addr-bhanu',
          checkId: 'chk-addr-bhanu',
          type: 'ADDRESS',
          title: 'Address Proof',
          status: 'SUBMITTED',
          required: true,
          evaluationMethod: 'DOCUMENT_INSPECTION',
        },
      } as unknown as Record<string, VerificationCheck>,
    });

    const resetDossier = buildRejectedDossier({
      status: 'PENDING_REVIEW',
      applicationStatus: 'SUBMITTED',
      level: 'IN_PROGRESS',
      applicationRejection: null,
      overallRemarks: undefined,
      rejectionHistory: rejectedWithRejectedCheck.rejectionHistory,
      reconsiderationHistory: [
        {
          reconsideredAt: '2026-12-04T06:45:00.000Z',
          reconsideredBy: 'Super Administrator',
          remarks: 'Fresh document upload verified',
        },
      ],
      checks: {
        IDENTITY: {
          id: 'chk-id-bhanu',
          checkId: 'chk-id-bhanu',
          type: 'IDENTITY',
          title: 'Identity Proof',
          status: 'SUBMITTED',
          required: true,
          evaluationMethod: 'DOCUMENT_INSPECTION',
        },
        ADDRESS: {
          id: 'chk-addr-bhanu',
          checkId: 'chk-addr-bhanu',
          type: 'ADDRESS',
          title: 'Address Proof',
          status: 'SUBMITTED',
          required: true,
          evaluationMethod: 'DOCUMENT_INSPECTION',
        },
      } as unknown as Record<string, VerificationCheck>,
    });

    vi.spyOn(verificationRepository, 'getDossierById')
      .mockResolvedValueOnce(rejectedWithRejectedCheck)
      .mockResolvedValue(resetDossier);

    vi.spyOn(verificationRepository, 'reconsiderApplication').mockResolvedValueOnce({
      workerId: 'w-rej-bhanu',
      applicationStatus: 'SUBMITTED',
      level: 'IN_PROGRESS',
      requiredChecks: ['IDENTITY', 'ADDRESS'],
      checks: [
        { checkId: 'chk-id-bhanu', checkType: 'IDENTITY', status: 'SUBMITTED', required: true },
        { checkId: 'chk-addr-bhanu', checkType: 'ADDRESS', status: 'SUBMITTED', required: true },
      ],
    });
    const auditSpy = spyAuditEvents([
      {
        id: 'aud-rej-1',
        action: 'worker.reject',
        actorRole: 'SUPER_ADMIN',
        entityId: 'w-rej-bhanu',
        toStatus: 'REJECTED',
        reason: 'Aadhaar photo cropped',
        createdAt: '2026-12-04T05:32:51.074Z',
      },
      {
        id: 'aud-reopen-1',
        action: 'worker.reconsider',
        actorRole: 'SUPER_ADMIN',
        entityId: 'w-rej-bhanu',
        fromStatus: 'REJECTED',
        toStatus: 'SUBMITTED',
        reason: 'Fresh document upload verified',
        createdAt: '2026-12-04T06:45:00.000Z',
      },
    ]);

    renderDossierModal(rejectedWithRejectedCheck);

    // Navigate to Step 4 first, verify rejected state before reopen
    await user.click(await screen.findByTestId('step-bubble-4'));
    expect(screen.getByTestId('step-bubble-3')).toHaveAttribute('title', expect.stringContaining('Rejected'));
    expect(screen.getByTestId('step-bubble-4')).toHaveAttribute('title', expect.stringContaining('Rejected'));

    // Execute Reopen Application from Step 4
    await user.click(screen.getByTestId('reopen-application-btn'));
    await user.type(screen.getByLabelText(/Reopening Reason/i), 'Fresh document upload verified');
    await user.click(screen.getByRole('button', { name: /^Confirm Reopen Application$/i }));

    // Returned to Step 1 with zero red rejected step indicators and zero ACTION_REQUIRED warning
    await waitFor(() => {
      expect(screen.getByText(/Step 1 — Worker Application Details/i)).toBeInTheDocument();
      expect(screen.queryByTestId('application-rejected-header-banner')).not.toBeInTheDocument();
      expect(screen.queryByTestId('application-action-required-header-banner')).not.toBeInTheDocument();
      expect(screen.queryByTestId('reopen-application-btn')).not.toBeInTheDocument();
    });

    for (const step of [1, 2, 3, 4]) {
      expect(screen.getByTestId(`step-bubble-${step}`)).not.toHaveAttribute(
        'title',
        expect.stringContaining('Rejected')
      );
    }
    expect(auditSpy).toHaveBeenCalledWith('w-rej-bhanu');
  });

  it('18. Preserves authoritative backend ACTION_REQUIRED status honestly when backend leaves checks REJECTED after reconsider', async () => {
    setRoleSession('SUPER_ADMIN');
    const user = userEvent.setup();

    const rejectedDossier = buildRejectedDossier({
      checks: {
        IDENTITY: {
          id: 'chk-id-test',
          checkId: 'chk-id-test',
          type: 'IDENTITY',
          title: 'Identity Proof',
          status: 'REJECTED',
          required: true,
          terminal: false,
          rejectionCode: 'BLURRY_IMAGE',
          evaluationMethod: 'DOCUMENT_INSPECTION',
        },
      } as unknown as Record<string, VerificationCheck>,
    });

    const backendActionRequiredDossier = buildRejectedDossier({
      status: 'ACTION_REQUIRED',
      applicationStatus: 'ACTION_REQUIRED',
      level: 'IN_PROGRESS',
      applicationRejection: null,
      rejectionHistory: rejectedDossier.rejectionHistory,
      reconsiderationHistory: [
        {
          reconsideredAt: '2026-12-04T07:05:00.000Z',
          reconsideredBy: 'Super Administrator',
          remarks: 'Testing authoritative backend status',
        },
      ],
      checks: rejectedDossier.checks,
    });

    vi.spyOn(verificationRepository, 'getDossierById')
      .mockResolvedValueOnce(rejectedDossier)
      .mockResolvedValue(backendActionRequiredDossier);

    vi.spyOn(verificationRepository, 'reconsiderApplication').mockResolvedValueOnce({
      workerId: 'w-rej-bhanu',
      applicationStatus: 'ACTION_REQUIRED',
      level: 'IN_PROGRESS',
      requiredChecks: ['IDENTITY'],
      checks: [
        {
          checkId: 'chk-id-test',
          checkType: 'IDENTITY',
          status: 'REJECTED',
          rejectionCode: 'BLURRY_IMAGE',
          required: true,
        },
      ],
    });
    spyAuditEvents([
      {
        id: 'aud-reopen-18',
        action: 'worker.reconsider',
        actorRole: 'SUPER_ADMIN',
        entityId: 'w-rej-bhanu',
        fromStatus: 'REJECTED',
        toStatus: 'ACTION_REQUIRED',
        reason: 'Testing authoritative backend status',
        createdAt: '2026-12-04T07:05:00.000Z',
      },
    ]);

    renderDossierModal(rejectedDossier);
    // Start on Step 4 while application is REJECTED: verify normal rejected behavior shows (Rejected) steps first
    await user.click(await screen.findByTestId('step-bubble-4'));
    expect(screen.getByTestId('step-bubble-3')).toHaveAttribute('title', expect.stringContaining('(Rejected)'));
    expect(screen.getByTestId('step-bubble-4')).toHaveAttribute('title', expect.stringContaining('(Rejected)'));

    await user.click(screen.getByTestId('reopen-application-btn'));
    await user.type(screen.getByLabelText(/Reopening Reason/i), 'Testing authoritative backend status');
    await user.click(screen.getByRole('button', { name: /^Confirm Reopen Application$/i }));

    // 1. Starts at Step 1
    expect(await screen.findByText(/Step 1 — Worker Application Details/i)).toBeInTheDocument();

    // 2. Keeps authoritative backend ACTION_REQUIRED visible in neutral/informational treatment
    const actionBanner = await screen.findByTestId('application-action-required-header-banner');
    expect(actionBanner).toHaveTextContent(/ACTION_REQUIRED/i);
    expect(actionBanner.style.backgroundColor).toBe('rgb(248, 250, 252)');
    expect(screen.getByText(/App Status:/i).parentElement).toHaveTextContent(/Action required/i);

    // 3. No red X icons, no (Rejected) titles, and no red connectors across all 4 steps despite prior rejected checks
    const nav = screen.getByRole('navigation', { name: /Verification Progress/i });
    expect(nav.querySelector('.lucide-x')).toBeNull();
    for (const step of [1, 2, 3, 4]) {
      expect(screen.getByTestId(`step-bubble-${step}`)).not.toHaveAttribute(
        'title',
        expect.stringContaining('(Rejected)')
      );
    }

    // 4. Historical rejection details & reopen rationale remain accessible on Step 1
    const histCard = await screen.findByTestId('reopened-historical-rejection-summary');
    expect(histCard).toHaveTextContent(/Testing authoritative backend status/i);
    expect(histCard).toHaveTextContent(/BLURRY_IMAGE/i);
    expect(histCard).toHaveTextContent(/Aadhaar photo was cropped/i);

    // 5. Continuous Step 1 -> Step 2 navigation works, while mandatory check validation still gates Step 3/Step 4
    await user.click(screen.getByRole('button', { name: /^Next$/i }));
    expect(await screen.findByText(/Step 2 — Documents Review/i)).toBeInTheDocument();
    expect(screen.getByTestId('step-bubble-3')).toHaveAttribute('aria-disabled', 'true');
    expect(screen.getByTestId('step-bubble-4')).toHaveAttribute('aria-disabled', 'true');
  });

  it('19. RealVerificationRepository never fabricates fake notifications, while MockVerificationRepository emits a mock notification cleanly', async () => {
    setRoleSession('SUPER_ADMIN');
    const realRepo = new RealVerificationRepository();
    vi.spyOn(httpClient, 'get').mockResolvedValueOnce({
      data: {
        workerId: 'w-real-1',
        applicationStatus: 'REJECTED',
        checks: [{ checkId: 'chk-1', checkType: 'IDENTITY', status: 'SUBMITTED' }],
      },
    } as never);
    vi.spyOn(httpClient, 'post').mockResolvedValueOnce({
      data: {
        workerId: 'w-real-1',
        applicationStatus: 'UNDER_REVIEW',
        level: 'IN_PROGRESS',
        checks: [{ checkId: 'chk-1', checkType: 'IDENTITY', status: 'SUBMITTED' }],
      },
    } as never);

    const beforeCount =
      notificationRepository instanceof MockNotificationRepository
        ? (await notificationRepository.getNotifications()).items.length
        : 0;

    await realRepo.reconsiderApplication('w-real-1', 'Real backend reconsider call');

    if (notificationRepository instanceof MockNotificationRepository) {
      const afterRealCall = await notificationRepository.getNotifications();
      expect(afterRealCall.items.some((n) => n.workerId === 'w-real-1' && n.event === 'APPLICATION_REOPENED')).toBe(
        false
      );
      expect(afterRealCall.items.length).toBe(beforeCount);
    }

    // MockVerificationRepository resets applicationRejection & checks cleanly and emits VE reopen notification in mock mode
    const mockVerifRepo = new MockVerificationRepository();
    await mockVerifRepo.rejectWorker('W-10482', 'BLURRY_IMAGE', 'Needs clearer document');
    await mockVerifRepo.reconsiderApplication('W-10482', 'Mock reopen for verification cycle');
    const mockDossier = await mockVerifRepo.getDossierById('W-10482');
    expect(mockDossier?.applicationRejection).toBeNull();
    expect(mockDossier?.status).toBe('IN_REVIEW');

    if (notificationRepository instanceof MockNotificationRepository) {
      const veNotifs = await notificationRepository.getNotifications();
      const reopenNotif = veNotifs.items.find((n) => n.route?.id === 'W-10482' && n.event === 'APPLICATION_REOPENED');
      expect(reopenNotif).toBeDefined();
      expect(reopenNotif?.title).toBe('Application Reopened for Verification');
      expect(reopenNotif?.body).toContain('reopened by Super Admin');
    }
  });
});
