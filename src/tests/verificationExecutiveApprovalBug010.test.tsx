import { describe, it, expect, vi, beforeEach } from 'vitest';
import { render, screen, waitFor } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { WorkerVerificationReviewModal } from '../features/verification/presentation/WorkerVerificationReviewModal';
import {
  verificationRepository,
  VerificationRepositoryImpl,
} from '../features/verification/data/verificationRepository';
import { httpClient } from '../core/api/httpClient';
import { useAuthStore } from '../core/auth/authStore';
import { PERMISSIONS, hasPermission } from '../core/rbac/permissions';
import { getDefaultPermissionsForRole, mapBackendUserToAdminUser } from '../features/auth/data/authRepository';
import { VerificationDossier } from '../features/verification/domain/types';

function renderModal(props: {
  dossierId: string;
  initialDossier?: VerificationDossier;
  onClose?: () => void;
}) {
  const queryClient = new QueryClient({
    defaultOptions: {
      queries: { retry: false, gcTime: 0 },
    },
  });

  return render(
    <QueryClientProvider client={queryClient}>
      <WorkerVerificationReviewModal
        dossierId={props.dossierId}
        initialDossier={props.initialDossier}
        onClose={props.onClose || vi.fn()}
      />
    </QueryClientProvider>
  );
}

const createMockFullyApprovedDossier = (): VerificationDossier => ({
  id: '01a21b42-50f5-774d-b945-b2d2d7362a6c',
  workerId: '01a21b42-50f5-774d-b945-b2d2d7362a6c',
  applicationId: 'SEVA00000054',
  workerName: 'Vishnu',
  category: 'Driver',
  locality: 'HITEC City, Hyderabad',
  experienceYears: 2,
  phoneMasked: '+91 86882 *****',
  phone: '+918688211613',
  submissionTime: '2026-11-27T04:36:53.505Z',
  status: 'IN_REVIEW',
  preCheckOtpVerified: true,
  requiredChecks: ['IDENTITY'],
  submittedDocuments: [
    {
      id: 'doc-identity-01',
      documentId: 'doc-identity-01',
      documentTypeName: 'Aadhaar Identity Card',
      checkType: 'IDENTITY',
      reviewable: true,
      available: true,
      status: 'VERIFIED',
    },
  ],
  checks: {
    IDENTITY: {
      id: 'chk-01',
      checkId: 'chk-01',
      type: 'IDENTITY',
      title: 'Identity Proof',
      status: 'APPROVED',
      required: true,
      evaluationMethod: 'DOCUMENT_INSPECTION',
    },
    ADDRESS: {
      id: 'chk-02',
      checkId: 'chk-02',
      type: 'ADDRESS',
      title: 'Address Proof',
      status: 'APPROVED',
      required: false,
      evaluationMethod: 'DOCUMENT_INSPECTION',
    },
    EMERGENCY_CONTACT: {
      id: 'chk-03',
      checkId: 'chk-03',
      type: 'EMERGENCY_CONTACT',
      title: 'Emergency Contact',
      status: 'APPROVED',
      required: false,
      evaluationMethod: 'TELEPHONIC_VETTING',
    },
    REFERENCE: {
      id: 'chk-04',
      checkId: 'chk-04',
      type: 'REFERENCE',
      title: 'Employer Reference',
      status: 'NOT_SUBMITTED',
      required: false,
      evaluationMethod: 'TELEPHONIC_VETTING',
    },
    POLICE_CLEARANCE: {
      id: 'chk-05',
      checkId: 'chk-05',
      type: 'POLICE_CLEARANCE',
      title: 'Police Clearance',
      status: 'APPROVED',
      required: false,
      evaluationMethod: 'CERTIFICATE_TRACKING',
    },
  },
});

describe('BUG 010 — Verification Executive Final Approval Authorization & RBAC', () => {
  beforeEach(() => {
    vi.clearAllMocks();
  });

  it('1. Blocks final approval and renders permission callout when user lacks verification.signoff (Operations Admin)', async () => {
    useAuthStore.setState({
      user: {
        id: 'ops-admin-01',
        name: 'Operations Manager',
        email: 'operations.manager@sevanest.example.com',
        role: 'OPERATIONS_ADMIN',
        // Authoritative backend-issued permissions for Operations Admin (no verification.signoff)
        permissions: [
          'alert.view',
          PERMISSIONS.WORKER_VIEW,
          PERMISSIONS.WORKER_MANAGE,
          PERMISSIONS.WORKER_ACTIVATE,
        ],
      },
      isAuthenticated: true,
      accessToken: 'ops-token',
    });

    const dossier = createMockFullyApprovedDossier();
    vi.spyOn(verificationRepository, 'getDossierById').mockResolvedValue(dossier);

    const user = userEvent.setup();
    renderModal({ dossierId: dossier.workerId, initialDossier: dossier });

    const step5Bubble = await screen.findByTestId('step-bubble-5');
    await user.click(step5Bubble);

    expect(await screen.findByText(/Step 5 — Final Approval/i)).toBeInTheDocument();

    // Verify permission restriction callout is rendered citing verification.signoff and authorized roles
    expect(
      screen.getByText(/Permission Restricted: You do not have the required permission/i)
    ).toBeInTheDocument();
    expect(screen.getByText(/Only Verification Executive and Super Admin accounts/i)).toBeInTheDocument();
    expect(screen.getAllByText(/verification\.signoff/i).length).toBeGreaterThanOrEqual(1);

    // Verify Approve Verification Worker button is disabled
    const approveBtn = screen.getByRole('button', { name: /Approve Verification Worker/i });
    expect(approveBtn).toBeDisabled();
    expect(approveBtn).toHaveAttribute('title', 'Missing permission to approve worker');
  });

  it('2. Authorizes final approval when Verification Executive has server-issued verification.signoff permission', async () => {
    useAuthStore.setState({
      user: {
        id: 'exec-01',
        name: 'Verification Executive',
        email: 'verification.executive@sevanest.example.com',
        role: 'VERIFICATION_EXECUTIVE',
        permissions: [
          'alert.view',
          PERMISSIONS.WORKER_VIEW,
          PERMISSIONS.VERIFICATION_REVIEW,
          PERMISSIONS.VERIFICATION_DECIDE,
          PERMISSIONS.VERIFICATION_DOCUMENT_VIEW,
          PERMISSIONS.VERIFICATION_SIGNOFF,
        ],
      },
      isAuthenticated: true,
      accessToken: 'exec-token',
    });

    const dossier = createMockFullyApprovedDossier();
    vi.spyOn(verificationRepository, 'getDossierById').mockResolvedValue(dossier);
    const approveSpy = vi.spyOn(verificationRepository, 'approveApplicationAndOnboardWorker').mockResolvedValue({
      success: true,
      workerId: dossier.workerId,
      status: 'ACTIVE',
      message: 'Worker verification signed off and worker activated on platform roster.',
    });

    const toastListener = vi.fn();
    window.addEventListener('sevanest:toast', toastListener);

    const user = userEvent.setup();
    renderModal({ dossierId: dossier.workerId, initialDossier: dossier });

    const step5Bubble = await screen.findByTestId('step-bubble-5');
    await user.click(step5Bubble);

    expect(await screen.findByText(/Step 5 — Final Approval/i)).toBeInTheDocument();

    // No permission restriction callout
    expect(
      screen.queryByText(/Permission Restricted: You do not have the required permission/i)
    ).not.toBeInTheDocument();

    // Approve button is enabled
    const approveBtn = screen.getByRole('button', { name: /Approve Verification Worker/i });
    expect(approveBtn).toBeEnabled();

    // Click Approve button
    await user.click(approveBtn);

    // Confirm dialog opens
    expect(await screen.findByText(/Confirm Worker Approval & Platform Onboarding/i)).toBeInTheDocument();

    const confirmFinalBtn = screen.getByRole('button', { name: /Confirm Final Approval/i });
    await user.click(confirmFinalBtn);

    await waitFor(() => {
      expect(approveSpy).toHaveBeenCalledWith(
        dossier.workerId,
        expect.stringContaining('All 6 KYC verification checks approved')
      );
    });

    // Success screen displayed
    expect(await screen.findByText(/Worker Successfully Onboarded/i)).toBeInTheDocument();
    expect(toastListener).toHaveBeenCalled();

    window.removeEventListener('sevanest:toast', toastListener);
  });

  it('3. Blocks unauthorized roles (e.g. Support Executive) from final approval', async () => {
    useAuthStore.setState({
      user: {
        id: 'supp-01',
        name: 'Support Executive',
        email: 'support.executive@sevanest.example.com',
        role: 'SUPPORT_EXECUTIVE',
        permissions: [PERMISSIONS.BOOKINGS_VIEW, PERMISSIONS.CUSTOMER_VIEW, PERMISSIONS.SUPPORT_VIEW],
      },
      isAuthenticated: true,
      accessToken: 'supp-token',
    });

    const dossier = createMockFullyApprovedDossier();
    vi.spyOn(verificationRepository, 'getDossierById').mockResolvedValue(dossier);

    const user = userEvent.setup();
    renderModal({ dossierId: dossier.workerId, initialDossier: dossier });

    const step5Bubble = await screen.findByTestId('step-bubble-5');
    await user.click(step5Bubble);

    expect(await screen.findByText(/Permission Restricted: You do not have the required permission/i)).toBeInTheDocument();
    const approveBtn = screen.getByRole('button', { name: /Approve Verification Worker/i });
    expect(approveBtn).toBeDisabled();
  });

  it('4. Prevents advancing to final approval when mandatory checks are incomplete', async () => {
    useAuthStore.setState({
      user: {
        id: 'ops-admin-01',
        name: 'Operations Manager',
        email: 'operations.manager@sevanest.example.com',
        role: 'OPERATIONS_ADMIN',
        permissions: [PERMISSIONS.VERIFICATION_SIGNOFF],
      },
      isAuthenticated: true,
      accessToken: 'ops-token',
    });

    // Mandatory IDENTITY check is PENDING
    const dossier = createMockFullyApprovedDossier();
    dossier.checks.IDENTITY.status = 'PENDING';
    vi.spyOn(verificationRepository, 'getDossierById').mockResolvedValue(dossier);

    const user = userEvent.setup();
    renderModal({ dossierId: dossier.workerId, initialDossier: dossier });

    const step5Bubble = await screen.findByTestId('step-bubble-5');
    expect(step5Bubble).toHaveAttribute('title', 'Blocked: All KYC checks must be approved before advancing');

    // Clicking blocked step 5 does not advance
    await user.click(step5Bubble);

    // Modal stays on current step and does not show Step 5
    expect(screen.queryByText(/Step 5 — Final Approval/i)).not.toBeInTheDocument();
    expect(screen.queryByRole('button', { name: /Approve Verification Worker/i })).not.toBeInTheDocument();
  });

  it('5. Prevents final approval when any check is rejected', async () => {
    useAuthStore.setState({
      user: {
        id: 'ops-admin-01',
        name: 'Operations Manager',
        email: 'operations.manager@sevanest.example.com',
        role: 'OPERATIONS_ADMIN',
        permissions: [PERMISSIONS.VERIFICATION_SIGNOFF],
      },
      isAuthenticated: true,
      accessToken: 'ops-token',
    });

    const dossier = createMockFullyApprovedDossier();
    dossier.checks.ADDRESS.status = 'REJECTED';
    dossier.checks.ADDRESS.rejectionRemarks = 'Address document blurred';
    vi.spyOn(verificationRepository, 'getDossierById').mockResolvedValue(dossier);

    const user = userEvent.setup();
    renderModal({ dossierId: dossier.workerId, initialDossier: dossier });

    const step5Bubble = await screen.findByTestId('step-bubble-5');
    await user.click(step5Bubble);

    // Warning callout indicating prerequisite rejection
    expect(
      screen.getByText(/Prerequisites Incomplete — Candidate Correction Required/i)
    ).toBeInTheDocument();

    const approveBtn = screen.getByRole('button', { name: /Approve Verification Worker/i });
    expect(approveBtn).toBeDisabled();
    expect(approveBtn).toHaveAttribute(
      'title',
      'One or more verification checks are rejected. Corrections are required before approval.'
    );
  });

  it('6. Handles backend 403 Forbidden failure: keeps confirm dialog open and displays authoritative server error', async () => {
    useAuthStore.setState({
      user: {
        id: 'ops-admin-01',
        name: 'Operations Manager',
        email: 'operations.manager@sevanest.example.com',
        role: 'OPERATIONS_ADMIN',
        permissions: [PERMISSIONS.VERIFICATION_SIGNOFF],
      },
      isAuthenticated: true,
      accessToken: 'ops-token',
    });

    const dossier = createMockFullyApprovedDossier();
    vi.spyOn(verificationRepository, 'getDossierById').mockResolvedValue(dossier);
    vi.spyOn(verificationRepository, 'approveApplicationAndOnboardWorker').mockRejectedValue(
      new Error('HTTP 403 Forbidden: You do not have permission to perform this action')
    );

    const toastListener = vi.fn();
    window.addEventListener('sevanest:toast', toastListener);

    const user = userEvent.setup();
    renderModal({ dossierId: dossier.workerId, initialDossier: dossier });

    const step5Bubble = await screen.findByTestId('step-bubble-5');
    await user.click(step5Bubble);

    const approveBtn = screen.getByRole('button', { name: /Approve Verification Worker/i });
    await user.click(approveBtn);

    const confirmFinalBtn = screen.getByRole('button', { name: /Confirm Final Approval/i });
    await user.click(confirmFinalBtn);

    // Dialog MUST remain open on failure
    expect(await screen.findByText(/Confirm Worker Approval & Platform Onboarding/i)).toBeInTheDocument();

    // Alert error banner rendered with exact server error
    const alertEl = await screen.findByRole('alert', {}, { timeout: 3000 });
    expect(alertEl).toHaveTextContent(/HTTP 403 Forbidden: You do not have permission to perform this action/i);

    // Success toast not fired
    expect(toastListener).not.toHaveBeenCalled();

    window.removeEventListener('sevanest:toast', toastListener);
  });

  it('7. Session permission restoration derives baseline permissions restricting verification.signoff to VERIFICATION_EXECUTIVE and SUPER_ADMIN', () => {
    // Verification Executive defaults grant verification.signoff WITHOUT worker.activate
    const vePermissions = getDefaultPermissionsForRole('VERIFICATION_EXECUTIVE');
    expect(vePermissions).toContain(PERMISSIONS.VERIFICATION_DECIDE);
    expect(vePermissions).toContain(PERMISSIONS.VERIFICATION_REVIEW);
    expect(vePermissions).toContain(PERMISSIONS.VERIFICATION_SIGNOFF);
    expect(vePermissions).not.toContain(PERMISSIONS.WORKER_ACTIVATE);

    // Operations Admin retains worker.activate but NOT verification.signoff
    const opsPermissions = getDefaultPermissionsForRole('OPERATIONS_ADMIN');
    expect(opsPermissions).not.toContain(PERMISSIONS.VERIFICATION_SIGNOFF);
    expect(opsPermissions).toContain(PERMISSIONS.WORKER_ACTIVATE);

    // Support Executive has neither verification.signoff nor worker.activate
    const supPermissions = getDefaultPermissionsForRole('SUPPORT_EXECUTIVE');
    expect(supPermissions).not.toContain(PERMISSIONS.VERIFICATION_SIGNOFF);
    expect(supPermissions).not.toContain(PERMISSIONS.WORKER_ACTIVATE);

    // Super Admin wildcard grants full access
    expect(getDefaultPermissionsForRole('SUPER_ADMIN')).toContain('*');
  });

  it('8. RBAC helper hasPermission does NOT conflate verification.decide with verification.signoff', () => {
    // Only verification.decide
    const vePermissions = ['worker.view', 'verification.review', 'verification.decide', 'verification.document.view'];
    expect(hasPermission(vePermissions, PERMISSIONS.VERIFICATION_DECIDE)).toBe(true);
    expect(hasPermission(vePermissions, PERMISSIONS.VERIFICATION_REVIEW)).toBe(true);
    expect(hasPermission(vePermissions, PERMISSIONS.VERIFICATION_SIGNOFF)).toBe(false);

    // With verification.signoff
    const opsPermissions = [...vePermissions, 'verification.signoff'];
    expect(hasPermission(opsPermissions, PERMISSIONS.VERIFICATION_SIGNOFF)).toBe(true);
  });

  it('9. Preserves server-issued verification.signoff for VERIFICATION_EXECUTIVE without fabricating activation when backend signs off without activating', async () => {
    const mappedExec = mapBackendUserToAdminUser({
      id: 'exec-signoff-01',
      name: 'Verification Executive',
      email: 'verification.executive@sevanest.example.com',
      roles: ['VERIFICATION_EXECUTIVE'],
      permissions: [
        'alert.view',
        PERMISSIONS.WORKER_VIEW,
        PERMISSIONS.VERIFICATION_REVIEW,
        PERMISSIONS.VERIFICATION_DECIDE,
        PERMISSIONS.VERIFICATION_DOCUMENT_VIEW,
        PERMISSIONS.VERIFICATION_SIGNOFF,
      ],
    });
    expect(mappedExec.role).toBe('VERIFICATION_EXECUTIVE');
    expect(mappedExec.permissions).toContain(PERMISSIONS.VERIFICATION_SIGNOFF);

    useAuthStore.setState({
      user: mappedExec,
      isAuthenticated: true,
      accessToken: 'exec-signoff-token',
    });

    const dossier = createMockFullyApprovedDossier();
    vi.spyOn(verificationRepository, 'getDossierById').mockResolvedValue(dossier);
    const approveSpy = vi.spyOn(verificationRepository, 'approveApplicationAndOnboardWorker').mockResolvedValue({
      success: true,
      workerId: dossier.workerId,
      status: 'VERIFIED',
      activated: false,
      signedOff: true,
      message: 'Verification signed off successfully, but worker activation could not be completed.',
      activationError: 'HTTP 403 Forbidden: Missing worker.activate permission',
    });

    const user = userEvent.setup();
    renderModal({ dossierId: dossier.workerId, initialDossier: dossier });

    await user.click(await screen.findByTestId('step-bubble-5'));
    expect(await screen.findByText(/Step 5 — Final Approval/i)).toBeInTheDocument();
    expect(
      screen.queryByText(/Permission Restricted: You do not have the required permission/i)
    ).not.toBeInTheDocument();

    const approveBtn = screen.getByRole('button', { name: /Approve Verification Worker/i });
    expect(approveBtn).toBeEnabled();
    await user.click(approveBtn);

    await user.click(await screen.findByRole('button', { name: /Confirm Final Approval/i }));
    await waitFor(() => {
      expect(approveSpy).toHaveBeenCalledWith(dossier.workerId, expect.any(String));
    });

    // Activation must NOT be fabricated when data.activated === false
    expect(await screen.findByText('ACTIVATION_PENDING')).toBeInTheDocument();
    expect(screen.queryByText(/^ACTIVE$/)).not.toBeInTheDocument();
  });

  it('10. Blocks VERIFICATION_EXECUTIVE with verification.signoff when KYC checks are incomplete or rejected', async () => {
    useAuthStore.setState({
      user: mapBackendUserToAdminUser({
        id: 'exec-signoff-02',
        email: 'verification.executive@sevanest.example.com',
        roles: ['VERIFICATION_EXECUTIVE'],
        permissions: [
          'alert.view',
          PERMISSIONS.WORKER_VIEW,
          PERMISSIONS.VERIFICATION_REVIEW,
          PERMISSIONS.VERIFICATION_DECIDE,
          PERMISSIONS.VERIFICATION_DOCUMENT_VIEW,
          PERMISSIONS.VERIFICATION_SIGNOFF,
        ],
      }),
      isAuthenticated: true,
      accessToken: 'exec-signoff-token',
    });

    const incompleteDossier = createMockFullyApprovedDossier();
    incompleteDossier.checks.IDENTITY.status = 'SUBMITTED';
    vi.spyOn(verificationRepository, 'getDossierById').mockResolvedValue(incompleteDossier);

    const user = userEvent.setup();
    const { unmount } = renderModal({ dossierId: incompleteDossier.workerId, initialDossier: incompleteDossier });

    await user.click(await screen.findByTestId('step-bubble-3'));
    expect(screen.getByText(/Step 3 — KYC Verification/i)).toBeInTheDocument();

    // Step 3 Next is blocked when mandatory checks are incomplete
    const nextBtn = screen.getByRole('button', { name: /^Next$/i });
    expect(nextBtn).toBeDisabled();

    // Step 5 cannot be reached while KYC checks are incomplete
    await user.click(screen.getByTestId('step-bubble-5'));
    expect(screen.queryByText(/Step 5 — Final Approval/i)).not.toBeInTheDocument();
    expect(screen.queryByRole('button', { name: /Approve Verification Worker/i })).not.toBeInTheDocument();
    unmount();

    // Also verify rejected check blocks final approval even with verification.signoff
    const rejectedDossier = createMockFullyApprovedDossier();
    rejectedDossier.checks.IDENTITY.status = 'REJECTED';
    rejectedDossier.checks.IDENTITY.rejectionCode = 'BLURRY_IMAGE';
    vi.spyOn(verificationRepository, 'getDossierById').mockResolvedValue(rejectedDossier);

    renderModal({ dossierId: rejectedDossier.workerId, initialDossier: rejectedDossier });
    await user.click(await screen.findByTestId('step-bubble-5'));
    expect(await screen.findByText(/Prerequisites Incomplete — Candidate Correction Required/i)).toBeInTheDocument();
    expect(screen.getByRole('button', { name: /Approve Verification Worker/i })).toBeDisabled();
  });

  it('11. Blocks SUPPORT_EXECUTIVE from executing final sign-off', async () => {
    useAuthStore.setState({
      user: {
        id: 'sup-exec-01',
        name: 'Support Executive',
        email: 'support.executive@sevanest.example.com',
        role: 'SUPPORT_EXECUTIVE',
        permissions: getDefaultPermissionsForRole('SUPPORT_EXECUTIVE'),
      },
      isAuthenticated: true,
      accessToken: 'sup-token',
    });

    const dossier = createMockFullyApprovedDossier();
    vi.spyOn(verificationRepository, 'getDossierById').mockResolvedValue(dossier);

    const user = userEvent.setup();
    renderModal({ dossierId: dossier.workerId, initialDossier: dossier });

    await user.click(await screen.findByTestId('step-bubble-5'));
    expect(await screen.findByText(/Step 5 — Final Approval/i)).toBeInTheDocument();
    expect(
      screen.getByText(/Permission Restricted: You do not have the required permission/i)
    ).toBeInTheDocument();
    expect(screen.getByRole('button', { name: /Approve Verification Worker/i })).toBeDisabled();
  });

  it('12. Authorizes SUPER_ADMIN for final approval and ensures RealVerificationRepository calls sign-off without /activate when caller lacks worker.activate', async () => {
    // Part A: SUPER_ADMIN can open Step 5 and execute full approval + activation
    useAuthStore.setState({
      user: mapBackendUserToAdminUser({
        id: 'super-01',
        name: 'Super Admin',
        email: 'sevanest@admin.in',
        roles: ['SUPER_ADMIN'],
        permissions: ['verification.review', 'verification.decide', 'verification.signoff', 'worker.activate'],
      }),
      isAuthenticated: true,
      accessToken: 'super-token',
    });

    const dossier = createMockFullyApprovedDossier();
    vi.spyOn(verificationRepository, 'getDossierById').mockResolvedValue(dossier);

    const postSpy = vi.spyOn(httpClient, 'post').mockImplementation(async (url: string) => {
      if (url.endsWith('/verification/sign-off')) {
        return { data: { workerId: dossier.workerId, level: 'VERIFIED', signedOffAt: '2026-12-01T16:00:00Z' } };
      }
      if (url.endsWith('/activate')) {
        return { data: { workerId: dossier.workerId, status: 'ACTIVE', activatedAt: '2026-12-01T16:00:01Z' } };
      }
      return { data: {} };
    });

    const realRepo = new VerificationRepositoryImpl();
    const superResult = await realRepo.approveApplicationAndOnboardWorker(dossier.workerId, 'Super Admin sign-off');
    expect(superResult.signedOff).toBe(true);
    expect(superResult.activated).toBe(true);
    expect(superResult.status).toBe('ACTIVE');
    expect(postSpy).toHaveBeenCalledWith(`/admin/workers/${dossier.workerId}/verification/sign-off`, {
      remarks: 'Super Admin sign-off',
    });
    expect(postSpy).toHaveBeenCalledWith(`/admin/workers/${dossier.workerId}/activate`, {});

    postSpy.mockClear();

    // Part B: VERIFICATION_EXECUTIVE with verification.signoff and NO worker.activate calls /sign-off ONLY (never /activate)
    useAuthStore.setState({
      user: mapBackendUserToAdminUser({
        id: 'exec-01',
        email: 'verification.executive@sevanest.example.com',
        roles: ['VERIFICATION_EXECUTIVE'],
        permissions: ['worker.view', 'verification.review', 'verification.decide', 'verification.document.view', 'verification.signoff'],
      }),
      isAuthenticated: true,
      accessToken: 'exec-token',
    });

    const execResult = await realRepo.approveApplicationAndOnboardWorker(dossier.workerId, 'VE sign-off');
    expect(execResult.signedOff).toBe(true);
    expect(execResult.activated).toBe(false);
    expect(execResult.status).toBe('VERIFIED');
    expect(postSpy).toHaveBeenCalledTimes(1);
    expect(postSpy).toHaveBeenCalledWith(`/admin/workers/${dossier.workerId}/verification/sign-off`, {
      remarks: 'VE sign-off',
    });
    expect(postSpy).not.toHaveBeenCalledWith(`/admin/workers/${dossier.workerId}/activate`, {});

    // Verify SUPER_ADMIN Step 5 button is enabled in modal
    const user = userEvent.setup();
    useAuthStore.setState({
      user: mapBackendUserToAdminUser({
        id: 'super-01',
        name: 'Super Admin',
        email: 'sevanest@admin.in',
        roles: ['SUPER_ADMIN'],
        permissions: ['*'],
      }),
      isAuthenticated: true,
      accessToken: 'super-token',
    });
    renderModal({ dossierId: dossier.workerId, initialDossier: dossier });
    await user.click(await screen.findByTestId('step-bubble-5'));
    expect(await screen.findByRole('button', { name: /Approve Verification Worker/i })).toBeEnabled();
  });
});
