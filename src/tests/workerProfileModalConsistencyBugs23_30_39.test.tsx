import React from 'react';
import { describe, it, expect, beforeEach, vi } from 'vitest';
import { render, screen, within, waitFor } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { MemoryRouter } from 'react-router-dom';
import { useAuthStore } from '../core/auth/authStore';
import { PERMISSIONS } from '../core/rbac/permissions';
import { WorkersListPage } from '../features/workers/presentation/WorkersListPage';
import { WorkerDetailModal } from '../features/workers/presentation/WorkerDetailModal';
import {
  workerRepository,
  mapBackendWorkerDetailToWorkerDetail,
  mapBackendWorkerToWorker,
} from '../features/workers/data/workerRepository';
import {
  verificationRepository,
  MockVerificationRepository,
} from '../features/verification/data/verificationRepository';
import { deriveWorkerDisplayState } from '../features/verification/domain/statusDerivation';
import { getMockWorkerById } from '../features/workers/data/workerRepository';
import { Worker, WorkerDetail } from '../features/workers/domain/types';
import { VerificationDossier } from '../features/verification/domain/types';

function renderWithProviders(ui: React.ReactElement, initialRoute = '/workers') {
  const queryClient = new QueryClient({
    defaultOptions: {
      queries: { retry: false, gcTime: 0 },
      mutations: { retry: false },
    },
  });

  return render(
    <QueryClientProvider client={queryClient}>
      <MemoryRouter initialEntries={[initialRoute]}>{ui}</MemoryRouter>
    </QueryClientProvider>
  );
}

const APPROVED_CHECKS = {
  IDENTITY: {
    id: 'chk-id-01',
    type: 'IDENTITY' as const,
    title: 'Identity Proof',
    status: 'APPROVED' as const,
    evaluationMethod: 'DOCUMENT_INSPECTION' as const,
  },
  ADDRESS: {
    id: 'chk-addr-01',
    type: 'ADDRESS' as const,
    title: 'Address Proof',
    status: 'APPROVED' as const,
    evaluationMethod: 'DOCUMENT_INSPECTION' as const,
  },
  EMERGENCY_CONTACT: {
    id: 'chk-em-01',
    type: 'EMERGENCY_CONTACT' as const,
    title: 'Emergency Contact',
    status: 'APPROVED' as const,
    evaluationMethod: 'TELEPHONIC_VETTING' as const,
  },
  REFERENCE: {
    id: 'chk-ref-01',
    type: 'REFERENCE' as const,
    title: 'Employer Reference',
    status: 'APPROVED' as const,
    evaluationMethod: 'TELEPHONIC_VETTING' as const,
  },
  POLICE_CLEARANCE: {
    id: 'chk-pol-01',
    type: 'POLICE_CLEARANCE' as const,
    title: 'Police Clearance',
    status: 'APPROVED' as const,
    evaluationMethod: 'CERTIFICATE_TRACKING' as const,
  },
};

function makeDossier(overrides: Partial<VerificationDossier>): VerificationDossier {
  return {
    id: 'W-BASE',
    applicationId: 'SEVA00000100',
    workerId: 'W-BASE',
    workerName: 'Test Worker',
    category: 'House Maid',
    locality: 'Madhapur',
    experienceYears: 4,
    phoneMasked: '+91 98765 *****',
    submissionTime: '2026-11-01T10:00:00Z',
    status: 'IN_REVIEW',
    preCheckOtpVerified: true,
    checks: APPROVED_CHECKS,
    ...overrides,
  };
}

function makeWorkerDetail(overrides: Partial<WorkerDetail>): WorkerDetail {
  return {
    id: 'W-BASE',
    applicationId: 'W-BASE',
    name: 'Test Worker',
    category: 'House Maid',
    categories: ['House Maid'],
    experienceYears: 4,
    ratingAverage: 4.8,
    totalReviews: 6,
    locality: 'Madhapur',
    isFullyVerified: false,
    status: 'UNDER_REVIEW',
    accountStatus: 'ACTIVE',
    verificationStatus: 'IN_REVIEW',
    applicationStatus: 'UNDER_REVIEW',
    matchingEligible: false,
    serviceRadiusKm: 6,
    languages: ['Hindi'],
    bio: 'Verified household helper.',
    skills: ['House Maid'],
    activeEngagementsCount: 0,
    completedBookingsCount: 2,
    replacementsIncurred: 0,
    recentEngagements: [],
    internalNotes: [],
    verification: {
      phoneOtpVerified: true,
      identityProofStatus: 'PENDING',
      addressProofStatus: 'PENDING',
      criminalRecordStatus: 'PENDING',
      skillProofStatus: 'NOT_APPLICABLE',
      referenceCheckStatus: 'PENDING',
    },
    ...overrides,
  };
}

describe('Super Admin Batch 1: BUG-23, BUG-30, and BUG-39 Worker Status & Approval Consistency', () => {
  beforeEach(() => {
    vi.restoreAllMocks();
    useAuthStore.getState().setSession(
      {
        id: 'super-admin-01',
        name: 'Super Administrator',
        email: 'sevanest@admin.in',
        role: 'SUPER_ADMIN',
        permissions: Object.values(PERMISSIONS),
      },
      'token-super-admin'
    );
  });

  it('BUG-23: Roster and Profile Modal display consistent Verified, Active, and Matching: ELIGIBLE even when backend worker record has stale IN_REVIEW/matchingEligible: false', async () => {
    const user = userEvent.setup();

    // Backend /admin/workers/:id returns stale verificationStatus + matchingEligible: false while signedOffAt & activatedAt are set
    const hyyFromBackend = mapBackendWorkerToWorker({
      id: 'W-HYY-01',
      fullName: 'Hyy',
      category: 'Cook',
      locality: 'Kondapur',
      verificationStatus: 'IN_REVIEW',
      applicationStatus: 'ACTIVE',
      signedOffAt: '2026-11-10T10:00:00Z',
      activatedAt: '2026-11-10T10:05:00Z',
      accountStatus: 'ACTIVE',
      matchingEligible: false,
    });

    expect(hyyFromBackend.status).toBe('ACTIVE');
    expect(hyyFromBackend.verificationStatus).toBe('VERIFIED');

    const hyyRosterItem: Worker = {
      ...hyyFromBackend,
      canonicalStatus: 'APPROVED',
      matchingEligible: true,
    };

    const hyyDetail = makeWorkerDetail({
      id: 'W-HYY-01',
      name: 'Hyy',
      verificationStatus: 'IN_REVIEW',
      applicationStatus: 'ACTIVE',
      status: 'UNDER_REVIEW',
      signedOffAt: '2026-11-10T10:00:00Z',
      activatedAt: '2026-11-10T10:05:00Z',
      matchingEligible: false,
    });

    const hyyDossier = makeDossier({
      id: 'W-HYY-01',
      workerId: 'W-HYY-01',
      workerName: 'Hyy',
      status: 'APPROVED',
      applicationStatus: 'ACTIVE',
      signedOffAt: '2026-11-10T10:00:00Z',
      activatedAt: '2026-11-10T10:05:00Z',
    });

    vi.spyOn(workerRepository, 'getWorkersPage').mockResolvedValueOnce({
      items: [hyyRosterItem],
      total: 1,
      page: 1,
      limit: 20,
      hasMore: false,
    });
    vi.spyOn(workerRepository, 'getWorkerById').mockResolvedValueOnce(hyyDetail);
    vi.spyOn(verificationRepository, 'getDossierById').mockResolvedValueOnce(hyyDossier);

    renderWithProviders(<WorkersListPage />);

    const hyyRow = (await screen.findByText('Hyy')).closest('tr')!;
    expect(within(hyyRow).getByText('Verified')).toBeInTheDocument();
    expect(within(hyyRow).getByText('Active')).toBeInTheDocument();

    await user.click(within(hyyRow).getByRole('button', { name: /View profile for Hyy/i }));

    const dialog = await screen.findByRole('dialog');
    expect(within(dialog).getByText('App: ACTIVE')).toBeInTheDocument();
    expect(within(dialog).getByText('Matching: ELIGIBLE')).toBeInTheDocument();
    expect(within(dialog).getAllByText('Verified').length).toBeGreaterThanOrEqual(1);
    expect(within(dialog).getAllByText('Active').length).toBeGreaterThanOrEqual(1);
    expect(within(dialog).queryByText('In Review')).not.toBeInTheDocument();
    expect(within(dialog).queryByText('Pending KYC')).not.toBeInTheDocument();
    expect(within(dialog).queryByText('Matching: INELIGIBLE')).not.toBeInTheDocument();
  });

  it('BUG-39: Reconciles /admin/workers/:id lag with /admin/workers/:id/verification so Modal Header and Tab 3 show identical Verified, Active, and Eligible state', async () => {
    const user = userEvent.setup();

    // Simulate backend /admin/workers/:id returning stale IN_REVIEW while /verification confirms ACTIVE + timestamps
    const reconciledDetail = mapBackendWorkerDetailToWorkerDetail(
      {
        id: 'W-VISHNU-01',
        fullName: 'Vishnu',
        category: 'Driver',
        locality: 'Gachibowli',
        verificationStatus: 'IN_REVIEW',
        applicationStatus: 'UNDER_REVIEW',
        isFullyVerified: false,
        matchingEligible: false,
        accountStatus: 'ACTIVE',
      },
      {
        applicationStatus: 'ACTIVE',
        level: 'VERIFIED',
        signedOffAt: '2026-11-12T08:00:00Z',
        activatedAt: '2026-11-12T08:15:00Z',
        checks: [
          { checkType: 'IDENTITY', status: 'APPROVED' },
          { checkType: 'ADDRESS', status: 'APPROVED' },
          { checkType: 'EMERGENCY_CONTACT', status: 'APPROVED' },
          { checkType: 'REFERENCE', status: 'APPROVED' },
          { checkType: 'POLICE_CLEARANCE', status: 'APPROVED' },
        ],
      }
    );

    vi.spyOn(workerRepository, 'getWorkerById').mockResolvedValueOnce(reconciledDetail);
    vi.spyOn(verificationRepository, 'getDossierById').mockResolvedValueOnce(
      makeDossier({
        id: 'W-VISHNU-01',
        workerId: 'W-VISHNU-01',
        workerName: 'Vishnu',
        status: 'APPROVED',
        applicationStatus: 'ACTIVE',
        signedOffAt: '2026-11-12T08:00:00Z',
        activatedAt: '2026-11-12T08:15:00Z',
      })
    );

    renderWithProviders(<WorkerDetailModal workerId="W-VISHNU-01" onClose={vi.fn()} />);

    await screen.findByRole('heading', { name: 'Vishnu' });
    const dialog = screen.getByRole('dialog');
    expect(within(dialog).getByText('App: ACTIVE')).toBeInTheDocument();
    expect(within(dialog).getByText('Matching: ELIGIBLE')).toBeInTheDocument();
    expect(within(dialog).queryByText('In review')).not.toBeInTheDocument();
    expect(within(dialog).queryByText('In Review')).not.toBeInTheDocument();
    expect(within(dialog).queryByText('Pending KYC')).not.toBeInTheDocument();

    // Open Tab 3 directly and confirm synchronized badges & activation card
    await user.click(within(dialog).getByRole('tab', { name: /3\. Final Worker Approval/i }));
    expect(within(dialog).getByText('Signed Off (VERIFIED)')).toBeInTheDocument();
    expect(within(dialog).getByText('ACTIVE & ONBOARDED')).toBeInTheDocument();
    expect(within(dialog).getByText('Eligible for Customer Matching & Allocation')).toBeInTheDocument();
  });

  it('BUG-30 (Signed-off VERIFIED, not activated): Keeps worker Verified (not Active), Matching: INELIGIBLE, disables Next: Final Approval, and exposes Next: Platform Activation', async () => {
    const user = userEvent.setup();

    const signedOffWorker = makeWorkerDetail({
      id: 'W-ARSHI-01',
      name: 'Arshi',
      status: 'UNDER_REVIEW',
      verificationStatus: 'IN_REVIEW',
      applicationStatus: 'VERIFIED',
      isFullyVerified: true,
      signedOffAt: '2026-11-15T11:00:00Z',
      activatedAt: undefined,
      matchingEligible: false,
    });
    const signedOffDossier = makeDossier({
      id: 'W-ARSHI-01',
      workerId: 'W-ARSHI-01',
      workerName: 'Arshi',
      status: 'APPROVED',
      applicationStatus: 'VERIFIED',
      signedOffAt: '2026-11-15T11:00:00Z',
      activatedAt: undefined,
    });

    vi.spyOn(workerRepository, 'getWorkersPage').mockResolvedValueOnce({
      items: [signedOffWorker],
      total: 1,
      page: 1,
      limit: 20,
      hasMore: false,
    });
    vi.spyOn(workerRepository, 'getWorkerById').mockResolvedValueOnce(signedOffWorker);
    vi.spyOn(verificationRepository, 'getDossierById').mockResolvedValueOnce(signedOffDossier);

    renderWithProviders(<WorkersListPage />);

    // Roster distinguishes verified sign-off from platform activation (Verified + Inactive)
    const arshiRow = (await screen.findByText('Arshi')).closest('tr')!;
    expect(within(arshiRow).getByText('Verified')).toBeInTheDocument();
    expect(within(arshiRow).getByText('Inactive')).toBeInTheDocument();

    await user.click(within(arshiRow).getByRole('button', { name: /View profile for Arshi/i }));

    const dialog = await screen.findByRole('dialog');
    // Header must show Verified + App: VERIFIED (NOT Active, NOT In Review / Pending KYC) and Matching: INELIGIBLE
    expect(within(dialog).getByText('App: VERIFIED')).toBeInTheDocument();
    expect(within(dialog).getByText('Matching: INELIGIBLE')).toBeInTheDocument();
    expect(within(dialog).queryByText('Pending KYC')).not.toBeInTheDocument();
    expect(within(dialog).queryByText('In Review')).not.toBeInTheDocument();
    expect(within(dialog).queryByText('Status: Active')).not.toBeInTheDocument();

    // Navigate to Step 2: Next: Final Approval must be disabled (Final Approval Completed)
    await user.click(within(dialog).getByRole('button', { name: /Next: Verify KYC/i }));
    const nextFinalBtn = await within(dialog).findByTestId('next-final-approval-btn');
    expect(nextFinalBtn).toBeDisabled();
    expect(nextFinalBtn).toHaveTextContent('Final Approval Completed');

    // Separate activation navigation advances to Stage 3 where activation button lives
    const nextActivationBtn = within(dialog).getByTestId('next-platform-activation-btn');
    expect(nextActivationBtn).toBeEnabled();
    await user.click(nextActivationBtn);
    expect(within(dialog).getByText('Signed Off (VERIFIED)')).toBeInTheDocument();
    expect(within(dialog).getByRole('button', { name: /Activate Worker on Platform/i })).toBeEnabled();
  });

  it('Distinguishes verification checks approved without sign-off (IN_REVIEW) vs IN_REVIEW vs PENDING states', async () => {
    const user = userEvent.setup();

    // 1. All checks approved / isFullyVerified true WITHOUT signedOffAt -> must remain IN_REVIEW (not VERIFIED/ACTIVE) with Next: Final Approval active
    const checksPassedNoSignOffWorker = makeWorkerDetail({
      id: 'W-KABIR-CHECK',
      name: 'Kabir Checks Only',
      status: 'UNDER_REVIEW',
      verificationStatus: 'IN_REVIEW',
      applicationStatus: 'UNDER_REVIEW',
      verificationLevel: 'VERIFIED',
      isFullyVerified: true,
      signedOffAt: undefined,
      activatedAt: undefined,
      matchingEligible: false,
    });
    const checksPassedNoSignOffDossier = makeDossier({
      id: 'W-KABIR-CHECK',
      workerId: 'W-KABIR-CHECK',
      workerName: 'Kabir Checks Only',
      status: 'IN_REVIEW',
      applicationStatus: 'UNDER_REVIEW',
      level: 'VERIFIED',
      signedOffAt: undefined,
      activatedAt: undefined,
    });

    vi.spyOn(workerRepository, 'getWorkersPage').mockResolvedValueOnce({
      items: [
        checksPassedNoSignOffWorker,
        makeWorkerDetail({
          id: 'W-INREV-02',
          name: 'Ravi InReview',
          status: 'UNDER_REVIEW',
          verificationStatus: 'IN_REVIEW',
          applicationStatus: 'UNDER_REVIEW',
        }),
        makeWorkerDetail({
          id: 'W-PEND-03',
          name: 'Sita Pending',
          status: 'SUBMITTED',
          verificationStatus: 'PENDING',
          applicationStatus: 'SUBMITTED',
        }),
      ],
      total: 3,
      page: 1,
      limit: 20,
      hasMore: false,
    });
    vi.spyOn(workerRepository, 'getWorkerById').mockResolvedValueOnce(checksPassedNoSignOffWorker);
    vi.spyOn(verificationRepository, 'getDossierById').mockResolvedValueOnce(checksPassedNoSignOffDossier);

    renderWithProviders(<WorkersListPage />);

    const kabirRow = (await screen.findByText('Kabir Checks Only')).closest('tr')!;
    expect(within(kabirRow).getByText('In Review')).toBeInTheDocument();
    expect(within(kabirRow).getByText('Inactive')).toBeInTheDocument();

    const raviRow = screen.getByText('Ravi InReview').closest('tr')!;
    expect(within(raviRow).getByText('In Review')).toBeInTheDocument();
    expect(within(raviRow).getByText('Inactive')).toBeInTheDocument();

    const sitaRow = screen.getByText('Sita Pending').closest('tr')!;
    expect(within(sitaRow).getByText('Pending')).toBeInTheDocument();
    expect(within(sitaRow).getByText('Inactive')).toBeInTheDocument();

    await user.click(within(kabirRow).getByRole('button', { name: /View profile for Kabir Checks Only/i }));
    const dialog = await screen.findByRole('dialog');
    expect(within(dialog).getByText('App: UNDER_REVIEW')).toBeInTheDocument();
    expect(within(dialog).getByText('Matching: INELIGIBLE')).toBeInTheDocument();
    expect(within(dialog).queryByText('Status: Active')).not.toBeInTheDocument();

    await user.click(within(dialog).getByRole('button', { name: /Next: Verify KYC/i }));
    const nextFinalBtn = await within(dialog).findByTestId('next-final-approval-btn');
    expect(nextFinalBtn).toBeEnabled();
    expect(nextFinalBtn).toHaveTextContent('Next: Final Approval');

    await waitFor(() => {
      expect(within(dialog).queryByText('Status: Active')).not.toBeInTheDocument();
    });
  });

  it('Renders consistent PENDING state in WorkerDetailModal Header and locks Sign-Off in Tab 3', async () => {
    const user = userEvent.setup();

    const pendingWorker = makeWorkerDetail({
      id: 'W-PEND-MODAL',
      name: 'Nissy Pending',
      status: 'SUBMITTED',
      verificationStatus: 'PENDING',
      applicationStatus: 'SUBMITTED',
      isFullyVerified: false,
    });
    const pendingDossier = makeDossier({
      id: 'W-PEND-MODAL',
      workerId: 'W-PEND-MODAL',
      workerName: 'Nissy Pending',
      status: 'PENDING_REVIEW',
      applicationStatus: 'SUBMITTED',
      checks: {
        IDENTITY: { id: 'c1', type: 'IDENTITY', title: 'Identity', status: 'PENDING', evaluationMethod: 'DOCUMENT_INSPECTION' },
        ADDRESS: { id: 'c2', type: 'ADDRESS', title: 'Address', status: 'PENDING', evaluationMethod: 'DOCUMENT_INSPECTION' },
      },
    });

    vi.spyOn(workerRepository, 'getWorkerById').mockResolvedValueOnce(pendingWorker);
    vi.spyOn(verificationRepository, 'getDossierById').mockResolvedValueOnce(pendingDossier);

    renderWithProviders(<WorkerDetailModal workerId="W-PEND-MODAL" onClose={vi.fn()} />);

    await screen.findByRole('heading', { name: 'Nissy Pending' });
    const dialog = screen.getByRole('dialog');
    expect(within(dialog).getByText('Pending KYC')).toBeInTheDocument();
    expect(within(dialog).getByText('App: SUBMITTED')).toBeInTheDocument();
    expect(within(dialog).getByText('Matching: INELIGIBLE')).toBeInTheDocument();

    await user.click(within(dialog).getByRole('button', { name: /Next: Verify KYC/i }));
    const nextFinalBtn = await within(dialog).findByTestId('next-final-approval-btn');
    expect(nextFinalBtn).toBeEnabled();
    await user.click(nextFinalBtn);

    expect(within(dialog).getByRole('button', { name: /Sign Off Verification/i })).toBeDisabled();
    expect(within(dialog).getByText(/Activation is locked/i)).toBeInTheDocument();
  });

  describe('Lifecycle Safety: Prevent Activation for Restricted / Rejected / Recheck / Corrections Workers', () => {
    it('blocks activation in UI and deriveWorkerDisplayState for a signed-off SUSPENDED worker', async () => {
      const user = userEvent.setup();
      const suspendedWorker = makeWorkerDetail({
        id: 'W-SUSP-01',
        name: 'Suspended Meera',
        status: 'SUSPENDED',
        accountStatus: 'SUSPENDED',
        applicationStatus: 'VERIFIED',
        isFullyVerified: true,
        signedOffAt: '2026-11-15T11:00:00Z',
        activatedAt: undefined,
        matchingEligible: false,
      });
      const dossier = makeDossier({
        id: 'W-SUSP-01',
        workerId: 'W-SUSP-01',
        workerName: 'Suspended Meera',
        status: 'APPROVED',
        applicationStatus: 'VERIFIED',
        accountStatus: 'SUSPENDED',
        signedOffAt: '2026-11-15T11:00:00Z',
      });

      const state = deriveWorkerDisplayState({ worker: suspendedWorker, dossier });
      expect(state.isSuspendedOrBlacklisted).toBe(true);
      expect(state.isSignedOff).toBe(false);
      expect(state.isOnboarded).toBe(false);
      expect(state.isAccountActive).toBe(false);
      expect(state.isMatchingEligible).toBe(false);
      expect(state.headerStatus).toBe('SUSPENDED');
      expect(state.currentAppStatus).toBe('SUSPENDED');

      vi.spyOn(workerRepository, 'getWorkerById').mockResolvedValueOnce(suspendedWorker);
      vi.spyOn(verificationRepository, 'getDossierById').mockResolvedValueOnce(dossier);

      renderWithProviders(<WorkerDetailModal workerId="W-SUSP-01" onClose={vi.fn()} />);

      await screen.findByRole('heading', { name: 'Suspended Meera' });
      const dialog = screen.getByRole('dialog');
      expect(within(dialog).getByText('App: SUSPENDED')).toBeInTheDocument();
      expect(within(dialog).getByText('Matching: INELIGIBLE')).toBeInTheDocument();
      expect(within(dialog).queryByText('ACTIVE & ONBOARDED')).not.toBeInTheDocument();

      await user.click(within(dialog).getByRole('button', { name: /Next: Verify KYC/i }));
      expect(within(dialog).queryByTestId('next-platform-activation-btn')).not.toBeInTheDocument();

      await user.click(within(dialog).getByRole('tab', { name: /3\. Final Worker Approval/i }));
      expect(within(dialog).getByText(/ACCOUNT RESTRICTED \(SUSPENDED\)/i)).toBeInTheDocument();
      expect(within(dialog).getByRole('button', { name: /Activate Worker on Platform/i })).toBeDisabled();
    });

    it('blocks activation for a BLACKLISTED worker and never shows ACTIVE & ONBOARDED even when previously activated', async () => {
      const user = userEvent.setup();
      const blacklistedWorker = makeWorkerDetail({
        id: 'W-BLK-01',
        name: 'Blacklisted Ramesh',
        status: 'BLACKLISTED',
        accountStatus: 'ACTIVE',
        applicationStatus: 'ACTIVE',
        isFullyVerified: true,
        signedOffAt: '2026-11-10T09:00:00Z',
        activatedAt: '2026-11-10T10:00:00Z',
        matchingEligible: false,
        blacklistInfo: {
          at: '2026-11-20T12:00:00Z',
          reason: 'Verified safety incident',
          byUserId: 'adm-1',
        },
      });
      const dossier = makeDossier({
        id: 'W-BLK-01',
        workerId: 'W-BLK-01',
        workerName: 'Blacklisted Ramesh',
        status: 'APPROVED',
        applicationStatus: 'ACTIVE',
        signedOffAt: '2026-11-10T09:00:00Z',
        activatedAt: '2026-11-10T10:00:00Z',
      });

      const state = deriveWorkerDisplayState({ worker: blacklistedWorker, dossier });
      expect(state.isSuspendedOrBlacklisted).toBe(true);
      expect(state.isOnboarded).toBe(false);
      expect(state.isAccountActive).toBe(false);
      expect(state.isMatchingEligible).toBe(false);
      expect(state.effectiveActivatedAt).toBe('2026-11-10T10:00:00Z');
      expect(state.headerStatus).toBe('BLACKLISTED');
      expect(state.currentAppStatus).toBe('BLACKLISTED');

      vi.spyOn(workerRepository, 'getWorkerById').mockResolvedValueOnce(blacklistedWorker);
      vi.spyOn(verificationRepository, 'getDossierById').mockResolvedValueOnce(dossier);

      renderWithProviders(<WorkerDetailModal workerId="W-BLK-01" onClose={vi.fn()} />);
      await screen.findByRole('heading', { name: 'Blacklisted Ramesh' });
      const dialog = screen.getByRole('dialog');

      expect(within(dialog).getByText('App: BLACKLISTED')).toBeInTheDocument();
      expect(within(dialog).getByText('Matching: INELIGIBLE')).toBeInTheDocument();

      await user.click(within(dialog).getByRole('tab', { name: /3\. Final Worker Approval/i }));
      expect(within(dialog).queryByText('ACTIVE & ONBOARDED')).not.toBeInTheDocument();
      expect(within(dialog).queryByText(/Eligible for Customer Matching/i)).not.toBeInTheDocument();
      expect(within(dialog).getByText(/ACCOUNT RESTRICTED \(BLACKLISTED\)/i)).toBeInTheDocument();
      expect(within(dialog).getByText(/Historical activation recorded on/i)).toBeInTheDocument();
      expect(within(dialog).getByRole('button', { name: /Activate Worker on Platform/i })).toBeDisabled();
    });

    it('blocks activation for RECHECK_DUE even when stale signedOffAt / VERIFIED exists', async () => {
      const user = userEvent.setup();
      const recheckWorker = makeWorkerDetail({
        id: 'W-RECHECK-STALE',
        name: 'Recheck Lakshmi',
        status: 'VERIFIED',
        verificationStatus: 'RECHECK_DUE',
        applicationStatus: 'VERIFIED',
        isFullyVerified: true,
        signedOffAt: '2026-11-01T08:00:00Z',
      });
      const recheckDossier = makeDossier({
        id: 'W-RECHECK-STALE',
        workerId: 'W-RECHECK-STALE',
        workerName: 'Recheck Lakshmi',
        status: 'APPROVED',
        applicationStatus: 'VERIFIED',
        signedOffAt: '2026-11-01T08:00:00Z',
        checks: {
          ...APPROVED_CHECKS,
          POLICE_CLEARANCE: {
            ...APPROVED_CHECKS.POLICE_CLEARANCE,
            status: 'RECHECK_DUE',
          },
        },
      });

      const state = deriveWorkerDisplayState({ worker: recheckWorker, dossier: recheckDossier });
      expect(state.canonicalStatus).toBe('RECHECK_DUE');
      expect(state.isRecheckDue).toBe(true);
      expect(state.isSignedOff).toBe(false);
      expect(state.isOnboarded).toBe(false);

      vi.spyOn(workerRepository, 'getWorkerById').mockResolvedValueOnce(recheckWorker);
      vi.spyOn(verificationRepository, 'getDossierById').mockResolvedValueOnce(recheckDossier);

      renderWithProviders(<WorkerDetailModal workerId="W-RECHECK-STALE" onClose={vi.fn()} />);
      await screen.findByRole('heading', { name: 'Recheck Lakshmi' });
      const dialog = screen.getByRole('dialog');
      await user.click(within(dialog).getByRole('tab', { name: /3\. Final Worker Approval/i }));

      expect(within(dialog).getByText(/Activation is locked: Re-verification is due/i)).toBeInTheDocument();
      expect(within(dialog).getByRole('button', { name: /Activate Worker on Platform/i })).toBeDisabled();
    });

    it('accounts for rawChecks and blocks REJECTED, CORRECTIONS_REQUIRED, ACTION_REQUIRED, and CHANGES_REQUESTED checks over stale sign-off', async () => {
      const statuses = ['REJECTED', 'CORRECTIONS_REQUIRED', 'ACTION_REQUIRED', 'CHANGES_REQUESTED'] as const;

      for (const checkStatus of statuses) {
        const rawDisplay = deriveWorkerDisplayState({
          worker: {
            status: 'VERIFIED',
            applicationStatus: 'VERIFIED',
            signedOffAt: '2026-11-01T08:00:00Z',
            activatedAt: '2026-11-01T09:00:00Z',
          },
          rawChecks: [
            { checkId: 'chk-1', checkType: 'IDENTITY', status: 'APPROVED' },
            { checkId: 'chk-2', checkType: 'ADDRESS', status: checkStatus, terminal: false, rejectionCode: 'BLURRY_IMAGE' },
          ],
        });

        expect(rawDisplay.hasActionRequired).toBe(true);
        expect(rawDisplay.isSignedOff).toBe(false);
        expect(rawDisplay.isOnboarded).toBe(false);
        expect(rawDisplay.isMatchingEligible).toBe(false);
      }

      // Terminal rejection in rawChecks overrides stale ACTIVE / signedOffAt
      const terminalRawDisplay = deriveWorkerDisplayState({
        worker: {
          status: 'ACTIVE',
          applicationStatus: 'ACTIVE',
          signedOffAt: '2026-11-01T08:00:00Z',
          activatedAt: '2026-11-01T09:00:00Z',
        },
        rawChecks: [
          { checkId: 'chk-pol', checkType: 'POLICE_CLEARANCE', status: 'REJECTED', terminal: true, rejectionCode: 'CRIMINAL_RECORD_DISQUALIFIED' },
        ],
      });
      expect(terminalRawDisplay.isRejected).toBe(true);
      expect(terminalRawDisplay.isSignedOff).toBe(false);
      expect(terminalRawDisplay.isOnboarded).toBe(false);
      expect(terminalRawDisplay.effectiveSignedOffAt).toBeNull();
      expect(terminalRawDisplay.effectiveActivatedAt).toBeNull();

      // UI check: WorkerDetailModal disables activation when a check has CORRECTIONS_REQUIRED despite stale signedOffAt
      const user = userEvent.setup();
      const correctionsWorker = makeWorkerDetail({
        id: 'W-CORR-01',
        name: 'Corrections Worker',
        status: 'VERIFIED',
        applicationStatus: 'VERIFIED',
        signedOffAt: '2026-11-01T08:00:00Z',
      });
      const correctionsDossier = makeDossier({
        id: 'W-CORR-01',
        workerId: 'W-CORR-01',
        workerName: 'Corrections Worker',
        status: 'APPROVED',
        applicationStatus: 'VERIFIED',
        signedOffAt: '2026-11-01T08:00:00Z',
        checks: {
          ...APPROVED_CHECKS,
          ADDRESS: {
            ...APPROVED_CHECKS.ADDRESS,
            status: 'CORRECTIONS_REQUIRED' as never,
          },
        },
      });
      vi.spyOn(workerRepository, 'getWorkerById').mockResolvedValueOnce(correctionsWorker);
      vi.spyOn(verificationRepository, 'getDossierById').mockResolvedValueOnce(correctionsDossier);

      renderWithProviders(<WorkerDetailModal workerId="W-CORR-01" onClose={vi.fn()} />);
      await screen.findByRole('heading', { name: 'Corrections Worker' });
      const dialog = screen.getByRole('dialog');
      await user.click(within(dialog).getByRole('tab', { name: /3\. Final Worker Approval/i }));
      expect(within(dialog).getByRole('button', { name: /Activate Worker on Platform/i })).toBeDisabled();
    });

    it('never displays ACTIVE & ONBOARDED for a previously activated worker later SUSPENDED and blocks activation when mandatory checks are incomplete', async () => {
      const user = userEvent.setup();
      const prevActivatedSuspended = makeWorkerDetail({
        id: 'W-PREV-SUSP',
        name: 'Previously Active Suspended',
        status: 'SUSPENDED',
        accountStatus: 'SUSPENDED',
        applicationStatus: 'ACTIVE',
        isFullyVerified: true,
        signedOffAt: '2026-10-01T08:00:00Z',
        activatedAt: '2026-10-01T09:00:00Z',
        matchingEligible: false,
      });
      const prevActivatedDossier = makeDossier({
        id: 'W-PREV-SUSP',
        workerId: 'W-PREV-SUSP',
        workerName: 'Previously Active Suspended',
        status: 'APPROVED',
        applicationStatus: 'ACTIVE',
        accountStatus: 'SUSPENDED',
        signedOffAt: '2026-10-01T08:00:00Z',
        activatedAt: '2026-10-01T09:00:00Z',
      });

      vi.spyOn(workerRepository, 'getWorkerById').mockResolvedValueOnce(prevActivatedSuspended);
      vi.spyOn(verificationRepository, 'getDossierById').mockResolvedValueOnce(prevActivatedDossier);

      const { unmount } = renderWithProviders(<WorkerDetailModal workerId="W-PREV-SUSP" onClose={vi.fn()} />);
      await screen.findByRole('heading', { name: 'Previously Active Suspended' });
      const dialog1 = screen.getByRole('dialog');
      expect(within(dialog1).getByText('App: SUSPENDED')).toBeInTheDocument();
      await user.click(within(dialog1).getByRole('tab', { name: /3\. Final Worker Approval/i }));
      expect(within(dialog1).queryByText('ACTIVE & ONBOARDED')).not.toBeInTheDocument();
      expect(within(dialog1).getByText(/ACCOUNT RESTRICTED \(SUSPENDED\)/i)).toBeInTheDocument();
      expect(within(dialog1).getByText(/Historical activation recorded on/i)).toBeInTheDocument();
      expect(within(dialog1).getByRole('button', { name: /Activate Worker on Platform/i })).toBeDisabled();
      unmount();

      // Stale signedOffAt with incomplete mandatory check must still disable activation
      const incompleteChecksWorker = makeWorkerDetail({
        id: 'W-INCOMP-01',
        name: 'Incomplete Checks Worker',
        status: 'VERIFIED',
        applicationStatus: 'VERIFIED',
        signedOffAt: '2026-11-01T08:00:00Z',
      });
      const incompleteChecksDossier = makeDossier({
        id: 'W-INCOMP-01',
        workerId: 'W-INCOMP-01',
        workerName: 'Incomplete Checks Worker',
        status: 'APPROVED',
        applicationStatus: 'VERIFIED',
        signedOffAt: '2026-11-01T08:00:00Z',
        checks: {
          ...APPROVED_CHECKS,
          ADDRESS: {
            ...APPROVED_CHECKS.ADDRESS,
            status: 'PENDING',
          },
        },
      });
      vi.spyOn(workerRepository, 'getWorkerById').mockResolvedValueOnce(incompleteChecksWorker);
      vi.spyOn(verificationRepository, 'getDossierById').mockResolvedValueOnce(incompleteChecksDossier);

      renderWithProviders(<WorkerDetailModal workerId="W-INCOMP-01" onClose={vi.fn()} />);
      await screen.findByRole('heading', { name: 'Incomplete Checks Worker' });
      const dialog2 = screen.getByRole('dialog');
      await user.click(within(dialog2).getByRole('tab', { name: /3\. Final Worker Approval/i }));
      expect(within(dialog2).getByText(/All mandatory verification checks must be approved/i)).toBeInTheDocument();
      expect(within(dialog2).getByRole('button', { name: /Activate Worker on Platform/i })).toBeDisabled();
    });

    it('enforces the same restrictions in MockVerificationRepository.activateWorker', async () => {
      const mockRepo = new MockVerificationRepository();
      const baseDossier = mockRepo.dossiers.find((d) => d.workerId === 'W-10482')!;
      const mockWorker = getMockWorkerById('W-10482')!;
      const origWorkerSnapshot = { ...mockWorker };
      const origDossierSnapshot = {
        ...baseDossier,
        checks: { ...baseDossier.checks },
      };

      try {
        // Make checks approved and signed off first
        Object.values(baseDossier.checks).forEach((c) => {
          c.status = 'APPROVED';
        });
        baseDossier.status = 'APPROVED';
        baseDossier.level = 'VERIFIED';
        baseDossier.applicationStatus = 'VERIFIED';
        baseDossier.signedOffAt = '2026-11-01T08:00:00Z';

        // 1. Suspended worker blocked
        mockWorker.status = 'SUSPENDED';
        mockWorker.accountStatus = 'SUSPENDED';
        await expect(mockRepo.activateWorker('W-10482')).rejects.toThrow(/SUSPENDED.*cannot be activated/i);

        // 2. Blacklisted worker blocked
        mockWorker.status = 'BLACKLISTED';
        mockWorker.accountStatus = 'ACTIVE';
        await expect(mockRepo.activateWorker('W-10482')).rejects.toThrow(/BLACKLISTED.*cannot be activated/i);

        // Restore worker active account, test verification blockers
        mockWorker.status = 'ACTIVE';
        mockWorker.accountStatus = 'ACTIVE';

        // 3. Recheck due blocked
        baseDossier.checks.POLICE_CLEARANCE = {
          ...baseDossier.checks.POLICE_CLEARANCE,
          status: 'RECHECK_DUE',
        };
        await expect(mockRepo.activateWorker('W-10482')).rejects.toThrow(/pending re-verification/i);

        // 4. Non-terminal rejection / corrections required blocked
        baseDossier.checks.POLICE_CLEARANCE = {
          ...baseDossier.checks.POLICE_CLEARANCE,
          status: 'REJECTED',
          terminal: false,
        };
        await expect(mockRepo.activateWorker('W-10482')).rejects.toThrow(/rejected checks or corrections/i);

        // 5. Terminal rejection blocked
        baseDossier.checks.POLICE_CLEARANCE = {
          ...baseDossier.checks.POLICE_CLEARANCE,
          status: 'REJECTED',
          terminal: true,
        };
        await expect(mockRepo.activateWorker('W-10482')).rejects.toThrow(/rejected and cannot be activated/i);

        // 6. Incomplete mandatory check blocked
        baseDossier.checks.POLICE_CLEARANCE = {
          ...baseDossier.checks.POLICE_CLEARANCE,
          status: 'PENDING',
          terminal: false,
        };
        await expect(mockRepo.activateWorker('W-10482')).rejects.toThrow(/mandatory KYC verification checks/i);
      } finally {
        Object.assign(mockWorker, origWorkerSnapshot);
        Object.assign(baseDossier, origDossierSnapshot);
      }
    });
  });
});
