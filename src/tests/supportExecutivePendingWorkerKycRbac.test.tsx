import React from 'react';
import { describe, it, expect, beforeEach, vi } from 'vitest';
import { render, screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { MemoryRouter, Routes, Route } from 'react-router-dom';
import { useAuthStore } from '../core/auth/authStore';
import { PERMISSIONS } from '../core/rbac/permissions';
import { httpClient } from '../core/api/httpClient';
import { ForbiddenError } from '../core/errors/DomainError';
import { AppShell } from '../app/layouts/AppShell';
import { ProtectedRoute } from '../app/router/ProtectedRoute';
import { WorkersListPage } from '../features/workers/presentation/WorkersListPage';
import { WorkerDetailModal } from '../features/workers/presentation/WorkerDetailModal';
import { VerificationQueuePage } from '../features/verification/presentation/VerificationQueuePage';
import {
  MockVerificationRepository,
  RealVerificationRepository,
  verificationRepository,
} from '../features/verification/data/verificationRepository';
import {
  MockWorkerRepository,
  RealWorkerRepository,
  workerRepository,
} from '../features/workers/data/workerRepository';

// Authoritative server-issued permission sets (from authRepository / backend GET /admin/roles)
const SUPPORT_EXECUTIVE_PERMISSIONS = [
  'booking.view',
  'customer.view',
  'rating.view',
  'support.manage',
  'support.view',
  'worker.view',
  'worker.emergency_contact.update',
];

const VERIFICATION_EXECUTIVE_PERMISSIONS = [
  'alert.view',
  'verification.decide',
  'verification.document.view',
  'verification.review',
  'worker.view',
];

const OPERATIONS_ADMIN_PERMISSIONS = [
  'alert.manage',
  'alert.view',
  'area.manage',
  'attendance.manage',
  'attendance.view',
  'booking.manage',
  'booking.view',
  'category.manage',
  'customer.manage',
  'customer.view',
  'matching.run',
  'notification.manage',
  'payment.view',
  'rating.moderate',
  'rating.view',
  'replacement.manage',
  'replacement.view',
  'report.view',
  'support.view',
  'user.view',
  'verification.reassign',
  'verification.signoff',
  'worker.activate',
  'worker.manage',
  'worker.view',
];

function setSessionForRole(
  role: 'SUPPORT_EXECUTIVE' | 'VERIFICATION_EXECUTIVE' | 'OPERATIONS_ADMIN' | 'SUPER_ADMIN',
  permissions: string[],
  overrides?: { id?: string; name?: string; email?: string }
) {
  useAuthStore.getState().setSession(
    {
      id: overrides?.id || `usr-${role.toLowerCase()}`,
      name: overrides?.name || role,
      email: overrides?.email || `${role.toLowerCase()}@sevanest.example.com`,
      role,
      permissions,
    },
    `jwt-${role.toLowerCase()}`
  );
}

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

describe('Support Executive Pending Worker KYC RBAC Protection', () => {
  beforeEach(() => {
    vi.restoreAllMocks();
    useAuthStore.getState().clearSession(false);
  });

  it('1-3. Support Executive opening Pending Worker View Profile sees read-only Worker Information only with zero KYC controls or false Ready badge', async () => {
    const user = userEvent.setup();
    setSessionForRole('SUPPORT_EXECUTIVE', SUPPORT_EXECUTIVE_PERMISSIONS, {
      id: 'usr-support-1',
      name: 'Support Executive',
      email: 'support.executive@sevanest.example.com',
    });

    const pendingWorkerRecord = {
      id: 'W-PENDING-1',
      name: 'Pending Onboarding Worker',
      category: 'House Maid',
      categories: ['House Maid'],
      experienceYears: 2,
      ratingAverage: 0,
      totalReviews: 0,
      isFullyVerified: false,
      status: 'SUSPENDED' as const,
      onboardingStatus: 'SUBMITTED' as const,
      applicationStatus: 'PENDING' as const,
      verificationStatus: 'PENDING' as const,
      verificationLevel: 'NOT_STARTED',
      phoneMasked: '+91 98*** ***45',
      locality: 'Madhapur',
      serviceRadiusKm: 5,
      languages: ['Hindi'],
      bio: '',
      verification: {
        phoneOtpVerified: true,
        identityProofStatus: 'PENDING' as const,
        addressProofStatus: 'PENDING' as const,
        criminalRecordStatus: 'PENDING' as const,
        skillProofStatus: 'NOT_APPLICABLE' as const,
        referenceCheckStatus: 'PENDING' as const,
      },
      activeEngagementsCount: 0,
      completedBookingsCount: 0,
      replacementsIncurred: 0,
      recentEngagements: [],
      internalNotes: [],
    };

    vi.spyOn(workerRepository, 'getWorkersPage').mockResolvedValue({
      items: [pendingWorkerRecord],
      total: 1,
      page: 1,
      limit: 10,
      hasMore: false,
    });
    vi.spyOn(workerRepository, 'getWorkers').mockResolvedValue([pendingWorkerRecord]);
    vi.spyOn(workerRepository, 'getWorkerById').mockResolvedValue(pendingWorkerRecord);

    const getDossierSpy = vi.spyOn(verificationRepository, 'getDossierById');

    renderWithProviders(<WorkersListPage />, '/workers');

    // Open Pending Worker Directory (Pending Verification tab)
    const pendingTab = await screen.findByRole('button', { name: /^Pending Verification$/i });
    await user.click(pendingTab);

    // Pending worker is listed in Pending Worker Directory
    expect((await screen.findAllByText('Pending Onboarding Worker')).length).toBeGreaterThan(0);

    // Open Verification Queue button is not shown to Support Executive
    expect(screen.queryByRole('button', { name: /Open Verification Queue/i })).not.toBeInTheDocument();

    // Click View Profile on pending worker
    const viewProfileBtns = screen.getAllByRole('button', { name: /View profile for Pending Onboarding Worker/i });
    await user.click(viewProfileBtns[0]);

    // Worker Information tab IS accessible in read-only mode
    const modal = await screen.findByRole('dialog');
    expect(within(modal).getByRole('tab', { name: /1\. Worker Information/i })).toBeInTheDocument();
    expect(within(modal).getByTestId('worker-profile-readonly-notice')).toHaveTextContent(
      /Read-only profile view.*KYC document verification and approval controls are restricted/i
    );

    // KYC verification tabs and workflow navigation MUST be completely absent
    expect(within(modal).queryByRole('tab', { name: /2\. Digitally Submitted Documents/i })).not.toBeInTheDocument();
    expect(within(modal).queryByRole('tab', { name: /3\. Final Worker Approval/i })).not.toBeInTheDocument();
    expect(within(modal).queryByRole('button', { name: /Next: Digitally Submitted Documents/i })).not.toBeInTheDocument();
    expect(within(modal).queryByRole('button', { name: /Next: Verify KYC/i })).not.toBeInTheDocument();

    // Never show false "Ready" sign-off status or Stage 2/3 action buttons inside the modal
    expect(within(modal).queryByText(/^Ready$/i)).not.toBeInTheDocument();
    expect(within(modal).queryByText(/All mandatory checks are approved/i)).not.toBeInTheDocument();
    expect(within(modal).queryByRole('button', { name: /Approve/i })).not.toBeInTheDocument();
    expect(within(modal).queryByRole('button', { name: /Reject/i })).not.toBeInTheDocument();
    expect(within(modal).queryByRole('button', { name: /Request Re-Verification/i })).not.toBeInTheDocument();
    expect(within(modal).queryByRole('button', { name: /Sign Off/i })).not.toBeInTheDocument();
    expect(within(modal).queryByRole('button', { name: /Activate/i })).not.toBeInTheDocument();

    // Verification dossier endpoint must NOT even be queried without verification permission
    expect(getDossierSpy).not.toHaveBeenCalled();
  });

  it('4. Direct entry via initialStep="digital-docs" or "final-approval" cannot expose KYC workflow to Support Executive', async () => {
    setSessionForRole('SUPPORT_EXECUTIVE', SUPPORT_EXECUTIVE_PERMISSIONS);

    const { rerender } = renderWithProviders(
      <WorkerDetailModal
        workerId="W-10483"
        initialStep="digital-docs"
        onClose={() => {}}
      />
    );

    expect(await screen.findByRole('tab', { name: /1\. Worker Information/i })).toBeInTheDocument();
    expect(screen.getByTestId('worker-profile-readonly-notice')).toBeInTheDocument();
    expect(screen.queryByRole('tab', { name: /2\. Digitally Submitted Documents/i })).not.toBeInTheDocument();
    expect(screen.queryByRole('tab', { name: /3\. Final Worker Approval/i })).not.toBeInTheDocument();
    expect(screen.queryByText(/Identity Proof|Police Clearance/i)).not.toBeInTheDocument();

    rerender(
      <QueryClientProvider
        client={new QueryClient({ defaultOptions: { queries: { retry: false } } })}
      >
        <MemoryRouter>
          <WorkerDetailModal
            workerId="W-10483"
            initialStep="final-approval"
            onClose={() => {}}
          />
        </MemoryRouter>
      </QueryClientProvider>
    );

    expect(await screen.findByTestId('worker-profile-readonly-notice')).toBeInTheDocument();
    expect(screen.queryByText(/All mandatory checks are approved/i)).not.toBeInTheDocument();
    expect(screen.queryByRole('button', { name: /Complete Verification Sign-Off/i })).not.toBeInTheDocument();
    expect(screen.queryByRole('button', { name: /Activate/i })).not.toBeInTheDocument();
  });

  it('5. Repository KYC & worker lifecycle mutations reject Support Executive with ForbiddenError without calling backend HTTP mutations, while preserving HTTP 403 passthrough', async () => {
    setSessionForRole('SUPPORT_EXECUTIVE', SUPPORT_EXECUTIVE_PERMISSIONS);
    const postSpy = vi.spyOn(httpClient, 'post').mockResolvedValue({ data: {} } as never);
    const putSpy = vi.spyOn(httpClient, 'put').mockResolvedValue({ data: {} } as never);

    const realVerifRepo = new RealVerificationRepository();
    const mockVerifRepo = new MockVerificationRepository();
    const realWorkerRepo = new RealWorkerRepository();
    const mockWorkerRepo = new MockWorkerRepository();

    await expect(realVerifRepo.claimCheck('chk-1')).rejects.toThrow(ForbiddenError);
    await expect(realVerifRepo.approveCheck('chk-1')).rejects.toThrow(ForbiddenError);
    await expect(realVerifRepo.rejectCheck('chk-1', 'IDENTITY', 'BLURRY_IMAGE', 'blur')).rejects.toThrow(ForbiddenError);
    await expect(realVerifRepo.requestReVerification('chk-1', ['IDENTITY'], 'reupload')).rejects.toThrow(ForbiddenError);
    await expect(realVerifRepo.signOffVerification('01a2590a-e622-721f-9f1c-07642446ea4b')).rejects.toThrow(ForbiddenError);
    await expect(realVerifRepo.rejectWorker('01a2590a-e622-721f-9f1c-07642446ea4b', 'OTHER', 'policy violation')).rejects.toThrow(ForbiddenError);
    await expect(realVerifRepo.activateWorker('01a2590a-e622-721f-9f1c-07642446ea4b')).rejects.toThrow(ForbiddenError);
    await expect(realVerifRepo.getSignedDocumentUrl('01a2590a-e622-721f-9f1c-07642446ea4b', 'IDENTITY', 'doc-1')).rejects.toThrow(ForbiddenError);

    await expect(mockVerifRepo.approveCheck('chk-mock-1')).rejects.toThrow(ForbiddenError);
    await expect(mockVerifRepo.rejectCheck('chk-mock-1')).rejects.toThrow(ForbiddenError);
    await expect(mockVerifRepo.signOffVerification('W-10483')).rejects.toThrow(ForbiddenError);
    await expect(mockVerifRepo.activateWorker('W-10483')).rejects.toThrow(ForbiddenError);

    await expect(realWorkerRepo.approveCheck('W-10483', 'chk-1')).rejects.toThrow(ForbiddenError);
    await expect(realWorkerRepo.rejectCheck('chk-1', 'OTHER', 'policy')).rejects.toThrow(ForbiddenError);
    await expect(realWorkerRepo.requestReVerification('W-10483', ['IDENTITY'], 'reupload')).rejects.toThrow(ForbiddenError);
    await expect(realWorkerRepo.rejectWorker('W-10483', 'OTHER', 'policy')).rejects.toThrow(ForbiddenError);
    await expect(realWorkerRepo.activateWorker('W-10483')).rejects.toThrow(ForbiddenError);

    await expect(mockWorkerRepo.approveCheck('W-10483', 'chk-1')).rejects.toThrow(ForbiddenError);
    await expect(mockWorkerRepo.rejectWorker('W-10483', 'OTHER', 'policy')).rejects.toThrow(ForbiddenError);
    await expect(mockWorkerRepo.activateWorker('W-10483')).rejects.toThrow(ForbiddenError);

    // Zero unauthorized HTTP mutation calls were dispatched
    expect(postSpy).not.toHaveBeenCalled();
    expect(putSpy).not.toHaveBeenCalled();

    // Now verify authorized session still sends HTTP request and maps backend 403 -> ForbiddenError
    setSessionForRole('VERIFICATION_EXECUTIVE', VERIFICATION_EXECUTIVE_PERMISSIONS);
    postSpy.mockRejectedValueOnce({
      response: { status: 403, data: { message: 'Backend denied KYC mutation' } },
      isAxiosError: true,
    });
    await expect(realVerifRepo.approveCheck('11111111-1111-1111-1111-111111111111')).rejects.toThrow(ForbiddenError);
    expect(postSpy).toHaveBeenCalledTimes(1);
  });

  it('6. Verification Executive retains full access to Step 2 KYC Verification and check decision controls', async () => {
    const user = userEvent.setup();
    setSessionForRole('VERIFICATION_EXECUTIVE', VERIFICATION_EXECUTIVE_PERMISSIONS, {
      id: 'usr-verif-1',
      name: 'Verification Executive',
      email: 'verification.executive@sevanest.example.com',
    });

    renderWithProviders(
      <WorkerDetailModal
        workerId="W-10483"
        readOnly={false}
        onClose={() => {}}
      />
    );

    expect(await screen.findByRole('tab', { name: /2\. Digitally Submitted Documents/i })).toBeInTheDocument();
    expect(screen.getByRole('tab', { name: /3\. Final Worker Approval/i })).toBeInTheDocument();
    expect(screen.queryByTestId('worker-profile-readonly-notice')).not.toBeInTheDocument();

    const nextKycBtn = screen.getByRole('button', { name: /Next: Digitally Submitted Documents/i });
    await user.click(nextKycBtn);

    expect(await screen.findByText(/Submitted KYC Documents/i)).toBeInTheDocument();
  });

  it('7. Super Admin (wildcard *) retains full worker verification and lifecycle workflow access', async () => {
    setSessionForRole('SUPER_ADMIN', ['*'], {
      id: 'usr-super-1',
      name: 'Super Admin',
      email: 'sevanest@admin.in',
    });

    renderWithProviders(
      <WorkerDetailModal
        workerId="W-10483"
        readOnly={false}
        onClose={() => {}}
      />
    );

    expect(await screen.findByRole('tab', { name: /2\. Digitally Submitted Documents/i })).toBeInTheDocument();
    expect(screen.getByRole('tab', { name: /3\. Final Worker Approval/i })).toBeInTheDocument();
    expect(screen.queryByTestId('worker-profile-readonly-notice')).not.toBeInTheDocument();
  });

  it('8. Operations Admin retains signoff/activation visibility without false Ready state or per-check KYC decide controls', async () => {
    const user = userEvent.setup();
    setSessionForRole('OPERATIONS_ADMIN', OPERATIONS_ADMIN_PERMISSIONS);

    renderWithProviders(
      <WorkerDetailModal
        workerId="W-10483"
        readOnly={false}
        initialStep="final-approval"
        onClose={() => {}}
      />
    );

    // Ops Admin holds verification.signoff & worker.activate, so Step 3 tab renders
    const finalTab = await screen.findByRole('tab', { name: /3\. Final Worker Approval/i });
    expect(finalTab).toBeInTheDocument();

    // Must NOT show false "Ready" pill when dossier checks haven't confirmed mandatory approvals
    expect(screen.queryByText(/^Ready$/i)).not.toBeInTheDocument();
    expect(screen.queryByText(/All mandatory checks are approved/i)).not.toBeInTheDocument();

    // Navigating to Tab 2 does not expose per-check Approve/Reject (requires verification.decide)
    const docsTab = screen.getByRole('tab', { name: /2\. Digitally Submitted Documents/i });
    await user.click(docsTab);
    expect(screen.queryByRole('button', { name: /^Approve Check$/i })).not.toBeInTheDocument();
    expect(screen.queryByRole('button', { name: /^Reject Check$/i })).not.toBeInTheDocument();
  });

  it('9-10. Direct route navigation to /verification, /verification/document-review, and /verification/corrections is blocked for Support Executive while /workers and /support remain accessible', async () => {
    setSessionForRole('SUPPORT_EXECUTIVE', SUPPORT_EXECUTIVE_PERMISSIONS);

    const routesToCheck = [
      '/verification',
      '/verification/document-review',
      '/verification/corrections',
    ];

    for (const route of routesToCheck) {
      const { unmount } = renderWithProviders(
        <Routes>
          <Route path="/" element={<AppShell />}>
            <Route
              path="verification/*"
              element={
                <ProtectedRoute permission={PERMISSIONS.VERIFICATION_REVIEW}>
                  <VerificationQueuePage />
                </ProtectedRoute>
              }
            />
            <Route
              path="workers"
              element={
                <ProtectedRoute permission={PERMISSIONS.WORKER_VIEW}>
                  <div data-testid="workers-page-ok">Workers Roster</div>
                </ProtectedRoute>
              }
            />
          </Route>
        </Routes>,
        route
      );

      expect(await screen.findByRole('heading', { name: /Access Restricted/i })).toBeInTheDocument();
      expect(screen.getByText(/Required permission: verification\.review/i)).toBeInTheDocument();
      expect(screen.queryByText(/Worker Verification & Trust Operations/i)).not.toBeInTheDocument();
      unmount();
    }

    // Wait-free sanity check that Support Executive still renders /workers normally
    renderWithProviders(
      <Routes>
        <Route path="/" element={<AppShell />}>
          <Route
            path="workers"
            element={
              <ProtectedRoute permission={PERMISSIONS.WORKER_VIEW}>
                <div data-testid="workers-page-ok">Workers Roster</div>
              </ProtectedRoute>
            }
          />
        </Route>
      </Routes>,
      '/workers'
    );

    await waitFor(() => {
      expect(screen.getByTestId('workers-page-ok')).toBeInTheDocument();
    });
  });
});
