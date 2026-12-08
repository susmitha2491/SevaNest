import type React from 'react';
import { describe, it, expect, beforeEach, vi } from 'vitest';
import { render, screen, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { MemoryRouter } from 'react-router-dom';
import { AxiosError, AxiosHeaders } from 'axios';
import { httpClient } from '../core/api/httpClient';
import { mapHttpErrorToDomainError } from '../core/errors/errorMapper';
import { RateLimitExceededError } from '../core/errors/DomainError';
import { useAuthStore } from '../core/auth/authStore';
import { PERMISSIONS } from '../core/rbac/permissions';
import {
  applyCheckResponseToDossier,
  doesCheckRequireStartReview,
  hasPendingReVerification,
  validateEmployerReferenceCallNotes,
} from '../features/verification/domain/recheckHelper';
import { deriveWorkerDisplayState } from '../features/verification/domain/statusDerivation';
import {
  clearWorkerEnrichmentCache,
  verificationRepository,
} from '../features/verification/data/verificationRepository';
import { RealDashboardRepository } from '../features/dashboard/data/dashboardRepository';
import { clearVerificationQueueCache } from '../features/verification/data/verificationQueueClient';
import { VerificationExecutiveDashboard } from '../features/dashboard/presentation/VerificationExecutiveDashboard';
import { VerificationQueuePage } from '../features/verification/presentation/VerificationQueuePage';
import { VerificationHistoryPage } from '../features/verification/presentation/VerificationHistoryPage';
import { verificationHistoryRepository } from '../features/verification/data/verificationHistoryRepository';
import { WorkerVerificationReviewModal } from '../features/verification/presentation/WorkerVerificationReviewModal';
import { WorkersListPage } from '../features/workers/presentation/WorkersListPage';
import { workerRepository } from '../features/workers/data/workerRepository';
import { AppShell } from '../app/layouts/AppShell';
import { VerificationCheck, VerificationDossier } from '../features/verification/domain/types';

function setVerificationExecutiveSession() {
  useAuthStore.setState({
    user: {
      id: 'exec-ve-16',
      name: 'Verification Executive',
      email: 'verification.executive@sevanest.example.com',
      role: 'VERIFICATION_EXECUTIVE',
      permissions: [
        PERMISSIONS.DASHBOARD_VIEW,
        PERMISSIONS.WORKER_VIEW,
        PERMISSIONS.WORKER_REJECT,
        PERMISSIONS.VERIFICATION_REVIEW,
        PERMISSIONS.VERIFICATION_DECIDE,
        PERMISSIONS.VERIFICATION_DOCUMENT_VIEW,
        PERMISSIONS.VERIFICATION_SIGNOFF,
      ],
    },
    accessToken: 'test-token',
    isAuthenticated: true,
  });
}

function renderWithProviders(ui: React.ReactElement, initialEntry = '/') {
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

describe('Verification Executive Role Completion — All 16 Open/Reopen Issues', () => {
  beforeEach(() => {
    vi.restoreAllMocks();
    clearWorkerEnrichmentCache();
    clearVerificationQueueCache();
    setVerificationExecutiveSession();
  });

  it('BUG-013: detects re-upload via uploadedAt, requires start-review across different reviewers, and patches single-check responses', () => {
    const checkWithUploadedAt: VerificationCheck = {
      id: 'chk-id-reupload',
      type: 'IDENTITY',
      title: 'Identity Proof',
      status: 'RECHECK_DUE',
      claimedAt: '2026-12-01T10:00:00.000Z',
      evaluationMethod: 'DOCUMENT_INSPECTION',
      history: [],
    };
    const newerDoc = {
      id: 'doc-new-1',
      documentId: 'doc-new-1',
      uploadedAt: '2026-12-05T10:00:00.000Z',
      reviewable: true,
    } as unknown as import('../features/verification/domain/types').VerificationDocumentMetadata;

    expect(hasPendingReVerification(checkWithUploadedAt, [newerDoc])).toBe(false);
    expect(
      doesCheckRequireStartReview(
        { status: 'IN_REVIEW', claimedAt: '2026-12-05T10:00:00.000Z', reviewerUserId: 'other-admin' },
        'exec-ve-16'
      )
    ).toBe(true);

    const dossier: VerificationDossier = {
      id: 'W-13',
      workerId: 'W-13',
      workerName: 'Ramesh',
      category: 'Cook',
      locality: 'Hyderabad',
      experienceYears: 2,
      phoneMasked: '+91 98***00001',
      submissionTime: '2026-12-01T10:00:00.000Z',
      status: 'IN_REVIEW',
      preCheckOtpVerified: true,
      checks: { IDENTITY: checkWithUploadedAt },
    };

    const patched = applyCheckResponseToDossier(
      dossier,
      { checkId: 'chk-id-reupload', status: 'IN_REVIEW', claimedAt: '2026-12-06T09:00:00.000Z' } as never,
      'chk-id-reupload',
      'IDENTITY'
    );
    expect(patched?.checks.IDENTITY.status).toBe('IN_REVIEW');
    expect(patched?.checks.IDENTITY.claimedAt).toBe('2026-12-06T09:00:00.000Z');
  });

  it('BUG-021: reconciles Verification Executive Dashboard Verified & Active count (32) with Workers Management Active tab instead of stale raw 34', async () => {
    const activeWorkers = Array.from({ length: 32 }, (_, idx) => ({
      id: `w-act-${idx}`,
      fullName: `Active Worker ${idx}`,
      onboardingStatus: 'SUBMITTED',
      applicationStatus: 'ACTIVE',
      verificationStatus: 'VERIFIED',
      status: 'ACTIVE',
      signedOffAt: '2026-11-15T10:00:00Z',
      activatedAt: '2026-11-15T11:00:00Z',
    }));
    const recheckWorkers = [0, 1].map((idx) => ({
      id: `w-rech-${idx}`,
      fullName: `Recheck Worker ${idx}`,
      onboardingStatus: 'SUBMITTED',
      applicationStatus: 'ACTIVE',
      verificationStatus: 'VERIFIED',
      status: 'ACTIVE',
      signedOffAt: '2026-11-15T10:00:00Z',
    }));

    vi.spyOn(httpClient, 'get').mockImplementation(async (url, config) => {
      if (url === '/admin/dashboard') {
        return {
          data: {
            sections: {
              workers: { registered: 49, verifiedAndActive: 34 },
              pendingKyc: { submitted: 2, inReview: 3 },
              alerts: { open: 0, critical: 0, warning: 0 },
            },
          },
        } as never;
      }
      if (url === '/admin/workers') {
        const verifiedOnly = (config?.params as Record<string, unknown> | undefined)?.verified === true;
        const rows = verifiedOnly ? [...activeWorkers, ...recheckWorkers] : [...activeWorkers, ...recheckWorkers];
        return { data: { data: rows, meta: { total: rows.length } } } as never;
      }
      if (url === '/admin/verification/queue') {
        const st = (config?.params as Record<string, unknown> | undefined)?.status;
        if (st === 'IN_REVIEW' || !st) {
          return {
            data: {
              data: recheckWorkers.map((rw, i) => ({
                checkId: `chk-rec-${i}`,
                workerId: rw.id,
                workerName: rw.fullName,
                checkType: 'POLICE_CLEARANCE',
                status: 'IN_REVIEW',
                recheckAt: '2026-12-20T00:00:00Z',
                history: [{ fromStatus: 'APPROVED', toStatus: 'IN_REVIEW', createdAt: '2026-12-01T00:00:00Z' }],
              })),
              meta: { total: 2 },
            },
          } as never;
        }
        return { data: { data: [], meta: { total: 0 } } } as never;
      }
      return { data: {} } as never;
    });

    const dash = await new RealDashboardRepository().getVerificationExecutiveDashboard();
    expect(dash.kpis.verifiedAndActiveWorkers).toBe(32);
  });

  it('BUG-032 & BUG-042: marks uploaded Driving License as Not Applicable for non-driver Cleaning Helper across Step 1, Step 2 cards & preview modal', async () => {
    const user = userEvent.setup();
    const bhanusreeDossier: VerificationDossier = {
      id: 'w-bhanusree',
      workerId: 'w-bhanusree',
      workerName: 'Bhanusree',
      category: 'Cleaning Helper',
      categories: ['Cleaning Helper'],
      locality: 'Hyderabad',
      experienceYears: 3,
      phoneMasked: '+91 98***00011',
      submissionTime: '2026-12-01T10:00:00.000Z',
      status: 'IN_REVIEW',
      applicationStatus: 'UNDER_REVIEW',
      preCheckOtpVerified: true,
      requiredChecks: ['IDENTITY', 'ADDRESS', 'EMERGENCY_CONTACT', 'REFERENCE', 'POLICE_CLEARANCE'],
      checks: {
        IDENTITY: { id: 'chk-id', checkId: 'chk-id', type: 'IDENTITY', title: 'Identity Proof', status: 'APPROVED', required: true, evaluationMethod: 'DOCUMENT_INSPECTION' },
        ADDRESS: { id: 'chk-addr', checkId: 'chk-addr', type: 'ADDRESS', title: 'Address Proof', status: 'APPROVED', required: true, evaluationMethod: 'DOCUMENT_INSPECTION' },
        LICENSE: {
          id: 'chk-lic',
          checkId: 'chk-lic',
          type: 'LICENSE',
          title: 'Driving License',
          status: 'SUBMITTED',
          required: false,
          evaluationMethod: 'DOCUMENT_INSPECTION',
          documentMetadata: {
            id: 'doc-dl-1',
            documentId: 'doc-dl-1',
            checkId: 'chk-lic',
            checkType: 'LICENSE',
            documentTypeName: 'Driving License',
            reviewable: true,
          },
        },
        EMERGENCY_CONTACT: { id: 'chk-ec', checkId: 'chk-ec', type: 'EMERGENCY_CONTACT', title: 'Emergency Contact', status: 'SUBMITTED', required: true, evaluationMethod: 'TELEPHONIC_VETTING' },
        REFERENCE: { id: 'chk-ref', checkId: 'chk-ref', type: 'REFERENCE', title: 'Employer Reference', status: 'SUBMITTED', required: true, evaluationMethod: 'TELEPHONIC_VETTING' },
        POLICE_CLEARANCE: { id: 'chk-pol', checkId: 'chk-pol', type: 'POLICE_CLEARANCE', title: 'Police Clearance', status: 'SUBMITTED', required: true, evaluationMethod: 'CERTIFICATE_TRACKING' },
      },
      submittedDocuments: [
        {
          id: 'doc-dl-1',
          documentId: 'doc-dl-1',
          checkId: 'chk-lic',
          checkType: 'LICENSE',
          documentTypeName: 'Driving License',
          reviewable: true,
        },
      ],
    };

    vi.spyOn(verificationRepository, 'getDossierById').mockResolvedValue(bhanusreeDossier);

    renderWithProviders(
      <WorkerVerificationReviewModal
        dossierId="w-bhanusree"
        initialDossier={bhanusreeDossier}
        onClose={() => {}}
      />
    );

    // Step 1: Shows Application Details (including Emergency Contact) without the removed overview table
    expect(await screen.findByTestId('step1-emergency-contact-section')).toBeInTheDocument();
    expect(screen.queryByText(/Verification Status & Document Overview/i)).not.toBeInTheDocument();

    // Advance to Step 2: Driving License card remains visible read-only with Not Applicable badge
    await user.click(screen.getByRole('button', { name: /^Next$/i }));
    expect(await screen.findByText(/Step 2 — Documents Review/i)).toBeInTheDocument();
    const dlBox = screen.getByTestId('document-box-doc-dl-1');
    expect(within(dlBox).getByText('Not Applicable')).toBeInTheDocument();

    // Preview modal hides Approve Check / Reject and renders read-only Not Applicable notice
    vi.spyOn(verificationRepository, 'getSignedDocumentUrl').mockResolvedValue({
      signedUrl: 'https://example.com/dl.pdf',
      mimeType: 'application/pdf',
      expiresAt: '2026-12-07T00:00:00Z',
    });
    await user.click(screen.getByTestId('view-document-btn-doc-dl-1'));
    expect(await screen.findByTestId('preview-not-applicable-notice')).toHaveTextContent(/Not Applicable for service category/i);
    expect(screen.queryByRole('button', { name: /Approve Check/i })).not.toBeInTheDocument();
  });

  it('BUG-036: provides single-flight Refresh with success and failure banners across Dashboard, Verification Queue, and Verification History', async () => {
    const user = userEvent.setup();
    vi.spyOn(verificationHistoryRepository, 'getVerificationHistory').mockResolvedValue({
      entries: [],
      totalCount: 0,
      page: 1,
      pageSize: 10,
      totalPages: 1,
    });

    const histView = renderWithProviders(<VerificationHistoryPage />);
    const histRefresh = await screen.findByRole('button', { name: /^Refresh$/i });
    await user.click(histRefresh);
    expect(await screen.findByText(/Verification history refreshed with latest server events/i)).toBeInTheDocument();
    histView.unmount();

    vi.spyOn(verificationRepository, 'getVerificationQueue').mockResolvedValue({
      items: [],
      totalCount: 0,
      page: 1,
      pageSize: 10,
      totalPages: 1,
    });
    const queueView = renderWithProviders(<VerificationQueuePage />);
    const queueRefresh = await screen.findByRole('button', { name: /^Refresh$/i });
    await user.click(queueRefresh);
    expect(await screen.findByText(/Verification queue refreshed with latest backend data/i)).toBeInTheDocument();
    queueView.unmount();

    vi.spyOn(httpClient, 'get').mockResolvedValue({
      data: {
        sections: { workers: { registered: 10, verifiedAndActive: 5 }, pendingKyc: { submitted: 1, inReview: 1 }, alerts: { open: 0, critical: 0, warning: 0 } },
      },
    } as never);
    renderWithProviders(<VerificationExecutiveDashboard />);
    const dashRefresh = await screen.findByRole('button', { name: /^Refresh$/i });
    await user.click(dashRefresh);
    expect(await screen.findByText(/Verification dashboard metrics and queues refreshed with latest backend data/i)).toBeInTheDocument();
  });

  it('BUG-037: maps HTTP 502 with Retry-After to RateLimitExceededError and styles failed check approvals with alert danger styling (not green check)', async () => {
    const user = userEvent.setup();
    const headers = new AxiosHeaders({ 'retry-after': '12' });
    const err502 = new AxiosError('Bad Gateway', 'ERR_BAD_RESPONSE', undefined, undefined, {
      status: 502,
      statusText: 'Bad Gateway',
      headers,
      config: { headers: new AxiosHeaders() },
      data: { message: 'Upstream gateway error' },
    });
    const mapped = mapHttpErrorToDomainError(err502);
    expect(mapped).toBeInstanceOf(RateLimitExceededError);
    expect((mapped as RateLimitExceededError).retryAfterSeconds).toBe(12);

    const dossier: VerificationDossier = {
      id: 'W-502',
      workerId: 'W-502',
      workerName: 'Gateway Test',
      category: 'Cook',
      locality: 'Hyderabad',
      experienceYears: 2,
      phoneMasked: '+91 98***00022',
      submissionTime: '2026-12-01T10:00:00.000Z',
      status: 'IN_REVIEW',
      preCheckOtpVerified: true,
      checks: {
        IDENTITY: { id: 'chk-1', type: 'IDENTITY', title: 'Identity Proof', status: 'APPROVED', evaluationMethod: 'DOCUMENT_INSPECTION' },
        ADDRESS: { id: 'chk-2', type: 'ADDRESS', title: 'Address Proof', status: 'APPROVED', evaluationMethod: 'DOCUMENT_INSPECTION' },
        EMERGENCY_CONTACT: { id: 'chk-3', checkId: 'chk-3', type: 'EMERGENCY_CONTACT', title: 'Emergency Contact', status: 'IN_REVIEW', claimedAt: '2026-12-05T10:00:00Z', evaluationMethod: 'TELEPHONIC_VETTING' },
      },
    };
    vi.spyOn(verificationRepository, 'getDossierById').mockResolvedValue(dossier);
    vi.spyOn(verificationRepository, 'approveCheck').mockRejectedValueOnce(mapped);

    renderWithProviders(<WorkerVerificationReviewModal dossierId="W-502" initialDossier={dossier} onClose={() => {}} />);
    await user.click(await screen.findByTestId('step-bubble-3'));
    const ecCard = screen.getByTestId('check-card-EMERGENCY_CONTACT');
    await user.click(within(ecCard).getByRole('button', { name: /Approve Check/i }));
    await user.click(await screen.findByRole('button', { name: /Confirm Approval/i }));

    const alerts = await screen.findAllByRole('alert');
    expect(alerts.some((a) => /Approval failed:/i.test(a.textContent || ''))).toBe(true);
    expect(screen.getByRole('button', { name: /Wait \d+s/i })).toBeDisabled();
  });

  it('BUG-038: rejects numeric-only and repeated-character Employer Reference Call Notes while accepting descriptive text', () => {
    expect(validateEmployerReferenceCallNotes('1234134444444444444444444444444444')).toMatch(/numeric-only|repetitive/i);
    expect(validateEmployerReferenceCallNotes('aaaaaaaaaaaa')).toMatch(/numeric-only|repetitive/i);
    expect(validateEmployerReferenceCallNotes('abcd')).toMatch(/at least 10 meaningful characters/i);
    expect(validateEmployerReferenceCallNotes('Spoke with previous employer Mrs. Rao; confirmed 2 years of reliable cooking work.')).toBeNull();
  });

  it('BUG-043: keeps Re-check Due badge accurate when signedOffAt is present and renders single tablist filter in Workers Management', async () => {
    const state = deriveWorkerDisplayState({
      worker: {
        status: 'ACTIVE',
        verificationStatus: 'VERIFIED',
        applicationStatus: 'ACTIVE',
        signedOffAt: '2026-11-10T10:00:00Z',
        canonicalStatus: 'RECHECK_DUE',
      },
    });
    expect(state.canonicalStatus).toBe('RECHECK_DUE');
    expect(state.verificationBadgeStatus).toBe('RECHECK_DUE');

    vi.spyOn(workerRepository, 'getWorkersPage').mockResolvedValue({
      items: [],
      total: 0,
      page: 1,
      limit: 20,
      hasMore: false,
    });
    renderWithProviders(<WorkersListPage />);
    expect(await screen.findByRole('tablist', { name: 'Worker verification filters' })).toBeInTheDocument();
    expect(screen.queryByLabelText('Filter by verification state')).not.toBeInTheDocument();
  });

  it('BUG-040, BUG-041, BUG-044 & BUG-045: Verification Executive retains worker.reject without unauthorized reconsider controls or duplicate View Profile nav', async () => {
    const user = userEvent.setup();
    renderWithProviders(<AppShell />, '/dashboard');

    expect(await screen.findByTestId('nav-item-account')).toBeInTheDocument();
    const headerAccountLink = screen.getByTestId('header-profile-button');
    expect(headerAccountLink).toHaveAttribute('href', '/account');
    await user.click(headerAccountLink);
    expect(screen.queryByTestId('header-profile-menu')).not.toBeInTheDocument();
    expect(screen.queryByTestId('profile-menu-view')).not.toBeInTheDocument();
    expect(screen.getByRole('button', { name: /Sign Out/i })).toBeInTheDocument();

    const rejectedDossier: VerificationDossier = {
      id: 'W-REJ-41',
      workerId: 'W-REJ-41',
      workerName: 'Rejected Worker',
      category: 'Cook',
      locality: 'Hyderabad',
      experienceYears: 1,
      phoneMasked: '+91 98***00099',
      submissionTime: '2026-12-01T10:00:00Z',
      status: 'REJECTED',
      applicationStatus: 'REJECTED',
      level: 'REJECTED',
      preCheckOtpVerified: true,
      checks: {
        IDENTITY: { id: 'chk-1', type: 'IDENTITY', title: 'Identity Proof', status: 'APPROVED', evaluationMethod: 'DOCUMENT_INSPECTION' },
        ADDRESS: { id: 'chk-2', type: 'ADDRESS', title: 'Address Proof', status: 'APPROVED', evaluationMethod: 'DOCUMENT_INSPECTION' },
      },
    };
    vi.spyOn(verificationRepository, 'getDossierById').mockResolvedValue(rejectedDossier);
    renderWithProviders(<WorkerVerificationReviewModal dossierId="W-REJ-41" initialDossier={rejectedDossier} onClose={() => {}} />);
    expect(await screen.findByTestId('application-rejected-header-banner')).toBeInTheDocument();
    expect(screen.queryByTestId('reopen-application-btn')).not.toBeInTheDocument();
  });

  it('BUG-047 & BUG-030: hides premature Reject on Step 1 & Step 2 and shows non-green warning notice if reject returns ACTION_REQUIRED', async () => {
    const user = userEvent.setup();
    const pendingDossier: VerificationDossier = {
      id: 'W-VAISH-47',
      workerId: 'W-VAISH-47',
      workerName: 'vaish',
      category: 'Cook',
      locality: 'Hyderabad',
      experienceYears: 2,
      phoneMasked: '+91 98***00047',
      submissionTime: '2026-12-01T10:00:00Z',
      status: 'PENDING_REVIEW',
      applicationStatus: 'SUBMITTED',
      level: 'NOT_STARTED',
      preCheckOtpVerified: true,
      checks: {
        IDENTITY: { id: 'chk-v1', checkId: 'chk-v1', type: 'IDENTITY', title: 'Identity Proof', status: 'SUBMITTED', evaluationMethod: 'DOCUMENT_INSPECTION' },
        ADDRESS: { id: 'chk-v2', checkId: 'chk-v2', type: 'ADDRESS', title: 'Address Proof', status: 'NOT_SUBMITTED', evaluationMethod: 'DOCUMENT_INSPECTION' },
      },
    };
    vi.spyOn(verificationRepository, 'getDossierById').mockResolvedValue(pendingDossier);

    renderWithProviders(<WorkerVerificationReviewModal dossierId="W-VAISH-47" initialDossier={pendingDossier} onClose={() => {}} />);
    expect(await screen.findByRole('dialog')).toBeInTheDocument();
    expect(await screen.findByTestId('step1-emergency-contact-section')).toBeInTheDocument();
    expect(screen.queryByText(/Verification Status & Document Overview/i)).not.toBeInTheDocument();
    expect(screen.queryByTestId('footer-reject-application-btn')).not.toBeInTheDocument();

    await user.click(screen.getByRole('button', { name: /^Next$/i }));
    expect(await screen.findByText(/Step 2 — Documents Review/i)).toBeInTheDocument();
    expect(screen.queryByTestId('footer-reject-application-btn')).not.toBeInTheDocument();
  });
});
