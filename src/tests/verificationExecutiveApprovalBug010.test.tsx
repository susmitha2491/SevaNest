import { describe, it, expect, vi, beforeEach } from 'vitest';
import { render, screen, waitFor } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { WorkerVerificationReviewModal } from '../features/verification/presentation/WorkerVerificationReviewModal';
import { verificationRepository } from '../features/verification/data/verificationRepository';
import { useAuthStore } from '../core/auth/authStore';
import { PERMISSIONS, hasPermission } from '../core/rbac/permissions';
import { getDefaultPermissionsForRole } from '../features/auth/data/authRepository';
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

  it('1. Blocks final approval and renders permission callout when user lacks verification.signoff (Verification Executive)', async () => {
    useAuthStore.setState({
      user: {
        id: 'exec-01',
        name: 'Verification Executive',
        email: 'verification.executive@sevanest.example.com',
        role: 'VERIFICATION_EXECUTIVE',
        // Authoritative backend-issued permissions for Verification Executive
        permissions: [
          'alert.view',
          PERMISSIONS.WORKER_VIEW,
          PERMISSIONS.VERIFICATION_REVIEW,
          PERMISSIONS.VERIFICATION_DECIDE,
          PERMISSIONS.VERIFICATION_DOCUMENT_VIEW,
        ],
      },
      isAuthenticated: true,
      accessToken: 'exec-token',
    });

    const dossier = createMockFullyApprovedDossier();
    vi.spyOn(verificationRepository, 'getDossierById').mockResolvedValue(dossier);

    const user = userEvent.setup();
    renderModal({ dossierId: dossier.workerId, initialDossier: dossier });

    const step5Bubble = await screen.findByTestId('step-bubble-5');
    await user.click(step5Bubble);

    expect(await screen.findByText(/Step 5 — Final Approval/i)).toBeInTheDocument();

    // Verify permission restriction callout is rendered citing verification.signoff
    expect(
      screen.getByText(/Permission Restricted: You do not have the required permission/i)
    ).toBeInTheDocument();
    expect(screen.getByText(/verification\.signoff/i)).toBeInTheDocument();

    // Verify Approve Verification Worker button is disabled
    const approveBtn = screen.getByRole('button', { name: /Approve Verification Worker/i });
    expect(approveBtn).toBeDisabled();
    expect(approveBtn).toHaveAttribute('title', 'Missing permission to approve worker');
  });

  it('2. Authorizes final approval when user has verification.signoff permission', async () => {
    useAuthStore.setState({
      user: {
        id: 'ops-admin-01',
        name: 'Operations Manager',
        email: 'operations.manager@sevanest.example.com',
        role: 'OPERATIONS_ADMIN',
        permissions: [
          'alert.view',
          PERMISSIONS.WORKER_VIEW,
          PERMISSIONS.VERIFICATION_REVIEW,
          PERMISSIONS.VERIFICATION_DECIDE,
          PERMISSIONS.VERIFICATION_SIGNOFF,
          PERMISSIONS.WORKER_ACTIVATE,
        ],
      },
      isAuthenticated: true,
      accessToken: 'ops-token',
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

  it('7. Session permission restoration derives baseline permissions by role', () => {
    // Verification Executive defaults do NOT grant verification.signoff
    const vePermissions = getDefaultPermissionsForRole('VERIFICATION_EXECUTIVE');
    expect(vePermissions).toContain(PERMISSIONS.VERIFICATION_DECIDE);
    expect(vePermissions).toContain(PERMISSIONS.VERIFICATION_REVIEW);
    expect(vePermissions).not.toContain(PERMISSIONS.VERIFICATION_SIGNOFF);

    // Operations Admin and Verification Supervisor defaults include verification.signoff
    const opsPermissions = getDefaultPermissionsForRole('OPERATIONS_ADMIN');
    expect(opsPermissions).toContain(PERMISSIONS.VERIFICATION_SIGNOFF);
    expect(opsPermissions).toContain(PERMISSIONS.WORKER_ACTIVATE);

    const supervPermissions = getDefaultPermissionsForRole('VERIFICATION_SUPERVISOR');
    expect(supervPermissions).toContain(PERMISSIONS.VERIFICATION_SIGNOFF);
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
});
