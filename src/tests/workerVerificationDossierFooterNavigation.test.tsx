import { describe, it, expect, vi, beforeEach } from 'vitest';
import { render, screen, waitFor } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { WorkerVerificationReviewModal } from '../features/verification/presentation/WorkerVerificationReviewModal';
import { verificationRepository } from '../features/verification/data/verificationRepository';
import { useAuthStore } from '../core/auth/authStore';
import { PERMISSIONS } from '../core/rbac/permissions';
import { VerificationDossier } from '../features/verification/domain/types';

const mockApprovedDossier: VerificationDossier = {
  id: 'DOSSIER-APP-001',
  checkId: 'chk-identity-001',
  applicationId: 'APP-APP-001',
  workerId: 'W-APP-001',
  workerName: 'Lakshmi Narayan',
  category: 'Home Cook',
  skills: ['North Indian', 'South Indian'],
  locality: 'Banjara Hills, Hyderabad',
  experienceYears: 8,
  phoneMasked: '+91 91234 *****',
  phone: '+91 91234 56789',
  submissionTime: '2026-09-10T10:00:00Z',
  status: 'APPROVED',
  preCheckOtpVerified: true,
  checks: {
    IDENTITY: {
      id: 'chk-id-001',
      type: 'IDENTITY',
      title: 'Identity Proof',
      status: 'APPROVED',
      evaluationMethod: 'DOCUMENT_INSPECTION',
    },
    ADDRESS: {
      id: 'chk-addr-001',
      type: 'ADDRESS',
      title: 'Address Proof',
      status: 'APPROVED',
      evaluationMethod: 'DOCUMENT_INSPECTION',
    },
    EMERGENCY_CONTACT: {
      id: 'chk-emg-001',
      type: 'EMERGENCY_CONTACT',
      title: 'Emergency Contact',
      status: 'APPROVED',
      evaluationMethod: 'TELEPHONIC_VETTING',
    },
    REFERENCE: {
      id: 'chk-ref-001',
      type: 'REFERENCE',
      title: 'Employer Reference',
      status: 'APPROVED',
      evaluationMethod: 'TELEPHONIC_VETTING',
    },
    POLICE_CLEARANCE: {
      id: 'chk-pol-001',
      type: 'POLICE_CLEARANCE',
      title: 'Police Clearance',
      status: 'APPROVED',
      evaluationMethod: 'CERTIFICATE_TRACKING',
    },
  },
  approvalHistory: [
    {
      approvedBy: 'Admin Supervisor',
      approvedAt: '2026-09-12T14:00:00Z',
      remarks: 'All 5 checks verified satisfactorily.',
    },
  ],
};

const mockPendingDossier: VerificationDossier = {
  ...mockApprovedDossier,
  id: 'DOSSIER-PEND-002',
  workerId: 'W-PEND-002',
  status: 'IN_REVIEW',
  checks: {
    ...mockApprovedDossier.checks,
  },
};

const mockRejectedDossier: VerificationDossier = {
  ...mockApprovedDossier,
  id: 'DOSSIER-REJ-003',
  workerId: 'W-REJ-003',
  status: 'REJECTED',
  applicationStatus: 'REJECTED',
  checks: {
    ...mockApprovedDossier.checks,
    POLICE_CLEARANCE: {
      id: 'chk-pol-003',
      type: 'POLICE_CLEARANCE',
      title: 'Police Clearance',
      status: 'REJECTED',
      evaluationMethod: 'CERTIFICATE_TRACKING',
      rejectionRemarks: 'Failed police verification.',
    },
  },
  rejectionHistory: [
    {
      reasonCode: 'POLICE_RECORD',
      remarks: 'Failed police verification.',
      rejectedBy: 'Verification Officer',
      rejectedAt: '2026-09-12T16:00:00Z',
    },
  ],
};

function renderModal(props: {
  dossierId: string;
  initialDossier?: VerificationDossier;
  onClose?: () => void;
  readOnly?: boolean;
}) {
  const queryClient = new QueryClient({
    defaultOptions: {
      queries: { retry: false, gcTime: 0 },
      mutations: { retry: false },
    },
  });

  return render(
    <QueryClientProvider client={queryClient}>
      <WorkerVerificationReviewModal
        dossierId={props.dossierId}
        initialDossier={props.initialDossier}
        onClose={props.onClose || vi.fn()}
        readOnly={props.readOnly}
      />
    </QueryClientProvider>
  );
}

describe('Worker Verification Dossier Modal Footer Navigation', () => {
  beforeEach(() => {
    vi.clearAllMocks();
    useAuthStore.setState({
      user: {
        id: 'user-ve-01',
        name: 'Verification Executive',
        email: 've@sevanest.internal',
        role: 'VERIFICATION_EXECUTIVE',
        permissions: [
          PERMISSIONS.VERIFICATION_REVIEW,
          PERMISSIONS.VERIFICATION_DECIDE,
          PERMISSIONS.VERIFICATION_SIGNOFF,
          PERMISSIONS.VERIFICATION_DOCUMENT_VIEW,
          PERMISSIONS.WORKER_REJECT,
        ],
      },
      isAuthenticated: true,
    });
  });

  it('1. Approved dossier, Step 4 → displays "Close Dossier" and all 4 bubbles marked completed', async () => {
    const user = userEvent.setup();
    renderModal({
      dossierId: 'DOSSIER-APP-001',
      initialDossier: mockApprovedDossier,
      readOnly: true,
    });

    await screen.findByRole('dialog');

    for (const s of [1, 2, 3, 4]) {
      expect(screen.getByTestId(`step-bubble-${s}`)).toHaveAttribute('title', expect.stringMatching(/\(Completed\)$/));
    }
    expect(screen.queryByTestId('step-bubble-5')).not.toBeInTheDocument();

    const step4Bubble = screen.getByTestId('step-bubble-4');
    await user.click(step4Bubble);

    await waitFor(() => {
      expect(screen.getByText(/Step 4 — Final Review & Approval/i)).toBeInTheDocument();
    });

    expect(screen.getByRole('button', { name: /^Previous$/i })).toBeInTheDocument();
  });

  it('2. Step 3 → Next navigates to Step 4 Final Review & Approval without calling approval API', async () => {
    const user = userEvent.setup();
    const finalApproveSpy = vi.spyOn(verificationRepository, 'approveApplicationAndOnboardWorker');
    const approveCheckSpy = vi.spyOn(verificationRepository, 'approveCheck');

    renderModal({
      dossierId: 'DOSSIER-APP-001',
      initialDossier: mockApprovedDossier,
      readOnly: true,
    });

    await screen.findByRole('dialog');

    await user.click(screen.getByTestId('step-bubble-3'));
    await waitFor(() => {
      expect(screen.getByText(/Step 3 — KYC & Background Verification/i)).toBeInTheDocument();
    });

    await user.click(screen.getByRole('button', { name: /^Next$/i }));

    await waitFor(() => {
      expect(screen.getByText(/Step 4 — Final Review & Approval/i)).toBeInTheDocument();
    });

    expect(finalApproveSpy).not.toHaveBeenCalled();
    expect(approveCheckSpy).not.toHaveBeenCalled();
  });

  it('3. Approved dossier, Step 4 → displays "Close Dossier" as primary action and no approval dialog', async () => {
    const handleClose = vi.fn();
    const user = userEvent.setup();

    renderModal({
      dossierId: 'DOSSIER-APP-001',
      initialDossier: mockApprovedDossier,
      onClose: handleClose,
      readOnly: true,
    });

    await screen.findByRole('dialog');

    await user.click(screen.getByTestId('step-bubble-4'));
    await waitFor(() => {
      expect(screen.getByText(/Step 4 — Final Review & Approval/i)).toBeInTheDocument();
    });

    const closeBtn = screen.getByRole('button', { name: /^Close Dossier$/i });
    expect(closeBtn).toBeInTheDocument();

    expect(screen.queryByRole('button', { name: /Approve Verification Worker/i })).not.toBeInTheDocument();
    expect(screen.queryByRole('button', { name: /Confirm Final Approval/i })).not.toBeInTheDocument();
    expect(screen.queryByTestId('reject-application-btn')).not.toBeInTheDocument();

    await user.click(closeBtn);
    expect(handleClose).toHaveBeenCalledTimes(1);
    expect(screen.queryByText(/Confirm Worker Approval/i)).not.toBeInTheDocument();
  });

  it('4. Approved dossier without readOnly prop (e.g. opened from active list) also shows "Close Dossier"', async () => {
    const handleClose = vi.fn();
    const user = userEvent.setup();

    renderModal({
      dossierId: 'DOSSIER-APP-001',
      initialDossier: mockApprovedDossier,
      onClose: handleClose,
      readOnly: false,
    });

    await screen.findByRole('dialog');

    await user.click(screen.getByTestId('step-bubble-4'));
    await waitFor(() => {
      expect(screen.getByText(/Step 4 — Final Review & Approval/i)).toBeInTheDocument();
    });

    const closeBtn = screen.getByRole('button', { name: /^Close Dossier$/i });
    expect(closeBtn).toBeInTheDocument();
    expect(screen.queryByRole('button', { name: /Approve Verification Worker/i })).not.toBeInTheDocument();

    await user.click(closeBtn);
    expect(handleClose).toHaveBeenCalledTimes(1);
  });

  it('5. Pending dossier retains legitimate approval workflow ("Approve Verification Worker" & "Reject Application" on Step 4)', async () => {
    const user = userEvent.setup();

    renderModal({
      dossierId: 'DOSSIER-PEND-002',
      initialDossier: mockPendingDossier,
      readOnly: false,
    });

    await screen.findByRole('dialog');

    await user.click(screen.getByTestId('step-bubble-4'));
    await waitFor(() => {
      expect(screen.getByText(/Step 4 — Final Review & Approval/i)).toBeInTheDocument();
    });

    expect(screen.getByRole('button', { name: /Approve Verification Worker/i })).toBeInTheDocument();
    expect(screen.getByTestId('reject-application-btn')).toBeInTheDocument();
  });

  it('6. Rejected dossier on Step 4 does not show approval action and shows Close Dossier', async () => {
    const user = userEvent.setup();

    renderModal({
      dossierId: 'DOSSIER-REJ-003',
      initialDossier: mockRejectedDossier,
      readOnly: false,
    });

    await screen.findByRole('dialog');

    await user.click(screen.getByTestId('step-bubble-4'));
    await waitFor(() => {
      expect(screen.getByText(/Step 4 — Final Review & Approval/i)).toBeInTheDocument();
    });

    expect(screen.queryByRole('button', { name: /Approve Verification Worker/i })).not.toBeInTheDocument();
    expect(screen.queryByRole('button', { name: /Confirm Final Approval/i })).not.toBeInTheDocument();
    expect(screen.getByRole('button', { name: /Worker Application Rejected — Close Dossier/i })).toBeInTheDocument();
  });

  it('7. Previous button allows backward navigation from Step 4 to Step 3 and Step 3 to Step 2', async () => {
    const user = userEvent.setup();

    renderModal({
      dossierId: 'DOSSIER-APP-001',
      initialDossier: mockApprovedDossier,
      readOnly: true,
    });

    await screen.findByRole('dialog');

    await user.click(screen.getByTestId('step-bubble-4'));
    expect(await screen.findByText(/Step 4 — Final Review & Approval/i)).toBeInTheDocument();

    await user.click(screen.getByRole('button', { name: /^Previous$/i }));
    expect(await screen.findByText(/Step 3 — KYC & Background Verification/i)).toBeInTheDocument();

    await user.click(screen.getByRole('button', { name: /^Previous$/i }));
    expect(await screen.findByText(/Step 2 — Documents Review/i)).toBeInTheDocument();
  });

  it('8. Steps 1-2 hide premature Reject button while Step 3 displays red Reject beside Next and Step 4 keeps Reject Application', async () => {
    const user = userEvent.setup();
    renderModal({
      dossierId: 'DOSSIER-PEND-002',
      initialDossier: mockPendingDossier,
      readOnly: false,
    });

    await screen.findByRole('dialog');

    const assertFooterRejectAndPrimary = (primaryRegex: RegExp) => {
      const footerRejectBtn = screen.getByTestId('footer-reject-application-btn');
      const primaryBtn = screen.getByRole('button', { name: primaryRegex });
      expect(footerRejectBtn).toHaveTextContent(/^Reject$/);
      expect(footerRejectBtn.querySelector('svg')).toBeNull();
      expect(footerRejectBtn).toHaveStyle({ backgroundColor: '#dc2626', color: '#ffffff' });
      expect(footerRejectBtn.parentElement).toBe(primaryBtn.parentElement);
    };

    // Step 1 & Step 2 hide premature full-application Reject (BUG-047)
    expect(screen.queryByTestId('footer-reject-application-btn')).not.toBeInTheDocument();
    await user.click(screen.getByRole('button', { name: /^Next$/i }));

    // Step 2
    expect(await screen.findByText(/Step 2 — Documents Review/i)).toBeInTheDocument();
    expect(screen.queryByTestId('footer-reject-application-btn')).not.toBeInTheDocument();
    await user.click(screen.getByRole('button', { name: /^Next$/i }));

    // Step 3 (post document review)
    expect(await screen.findByText(/Step 3 — KYC & Background Verification/i)).toBeInTheDocument();
    assertFooterRejectAndPrimary(/^Next$/i);
    await user.click(screen.getByRole('button', { name: /^Next$/i }));

    // Step 4
    expect(await screen.findByText(/Step 4 — Final Review & Approval/i)).toBeInTheDocument();
    expect(screen.getByTestId('reject-application-btn')).toBeInTheDocument();
    expect(screen.getByRole('button', { name: /Approve Verification Worker/i })).toBeInTheDocument();
  });

  it('9. Clicking footer Reject opens existing Reject Application confirmation dialog with mandatory category & remarks validation', async () => {
    const user = userEvent.setup();
    const rejectWorkerSpy = vi.spyOn(verificationRepository, 'rejectWorker').mockResolvedValue({
      workerId: 'W-PEND-002',
      status: 'REJECTED',
      applicationStatus: 'REJECTED',
      level: 'REJECTED',
      requiredChecks: [],
      checks: [],
    });
    const rejectCheckSpy = vi.spyOn(verificationRepository, 'rejectCheck');

    renderModal({
      dossierId: 'DOSSIER-PEND-002',
      initialDossier: mockPendingDossier,
      readOnly: false,
    });

    await screen.findByRole('dialog');

    // Step 1 hides premature Reject; advance to Step 3 after completed document review
    expect(screen.queryByTestId('footer-reject-application-btn')).not.toBeInTheDocument();
    await user.click(screen.getByTestId('step-bubble-3'));
    expect(await screen.findByText(/Step 3 — KYC & Background Verification/i)).toBeInTheDocument();

    await user.click(screen.getByTestId('footer-reject-application-btn'));

    // Existing overall application rejection dialog opens
    expect(await screen.findByText(/Reject Application: Lakshmi Narayan/i)).toBeInTheDocument();
    expect(screen.getByTestId('reject-app-reason-category-select')).toBeInTheDocument();

    // Short remarks fail validation and do not call rejectWorker
    await user.selectOptions(screen.getByTestId('reject-app-reason-category-select'), 'NAME_MISMATCH');
    const remarksInput = screen.getByPlaceholderText(/Enter mandatory rejection remarks \/ rationale/i);
    await user.type(remarksInput, 'bad');
    await user.click(screen.getByRole('checkbox'));
    await user.click(screen.getByRole('button', { name: /Confirm Reject Application/i }));
    expect(await screen.findByText(/Mandatory remarks must be at least 5 characters/i)).toBeInTheDocument();
    expect(rejectWorkerSpy).not.toHaveBeenCalled();

    // Valid category + remarks invoke rejectWorker without calling per-check rejectCheck
    await user.clear(remarksInput);
    await user.type(remarksInput, 'Failed mandatory compliance verification audit.');
    await user.click(screen.getByRole('button', { name: /Confirm Reject Application/i }));

    await waitFor(() => {
      expect(rejectWorkerSpy).toHaveBeenCalledWith(
        'W-PEND-002',
        'NAME_MISMATCH',
        'Failed mandatory compliance verification audit.'
      );
    });
    expect(rejectCheckSpy).not.toHaveBeenCalled();
  });

  it('10. Hides footer Reject when unauthorized, read-only, no actionable checks exist, rejected, or already approved/activated', async () => {
    const user = userEvent.setup();

    // (a) Unauthorized role (no VERIFICATION_DECIDE / VERIFICATION_SIGNOFF)
    useAuthStore.setState({
      user: {
        id: 'user-ro-01',
        name: 'Reviewer Only',
        email: 'reviewer@sevanest.internal',
        role: 'VERIFICATION_EXECUTIVE',
        permissions: [PERMISSIONS.VERIFICATION_REVIEW, PERMISSIONS.VERIFICATION_DOCUMENT_VIEW],
      },
      isAuthenticated: true,
    });
    const unauthView = renderModal({
      dossierId: 'DOSSIER-PEND-002',
      initialDossier: mockPendingDossier,
      readOnly: false,
    });
    await screen.findByRole('dialog');
    expect(screen.queryByTestId('footer-reject-application-btn')).not.toBeInTheDocument();
    unauthView.unmount();

    // Restore authorized permissions
    useAuthStore.setState({
      user: {
        id: 'user-ve-01',
        name: 'Verification Executive',
        email: 've@sevanest.internal',
        role: 'VERIFICATION_EXECUTIVE',
        permissions: [
          PERMISSIONS.VERIFICATION_REVIEW,
          PERMISSIONS.VERIFICATION_DECIDE,
          PERMISSIONS.VERIFICATION_SIGNOFF,
          PERMISSIONS.VERIFICATION_DOCUMENT_VIEW,
          PERMISSIONS.WORKER_REJECT,
        ],
      },
      isAuthenticated: true,
    });

    // (b) Unsubmitted DRAFT application hides Reject button
    const draftView = renderModal({
      dossierId: 'DOSSIER-DRAFT-004',
      initialDossier: {
        ...mockPendingDossier,
        id: 'DOSSIER-DRAFT-004',
        workerId: 'W-DRAFT-004',
        status: 'PENDING_REVIEW',
        applicationStatus: 'DRAFT',
        checks: {},
      },
      readOnly: false,
    });
    await screen.findByRole('dialog');
    expect(screen.queryByTestId('footer-reject-application-btn')).not.toBeInTheDocument();
    draftView.unmount();

    // (b2) Exhausted ACTION_REQUIRED (already rejected + only NOT_SUBMITTED remaining) hides Reject button
    const exhaustedView = renderModal({
      dossierId: 'DOSSIER-EXHAUSTED-004B',
      initialDossier: {
        ...mockPendingDossier,
        id: 'DOSSIER-EXHAUSTED-004B',
        workerId: 'W-EXHAUSTED-004B',
        status: 'ACTION_REQUIRED',
        applicationStatus: 'ACTION_REQUIRED',
        checks: {
          IDENTITY: {
            id: 'chk-exh-1',
            type: 'IDENTITY',
            title: 'Identity Proof',
            status: 'REJECTED',
            terminal: false,
            evaluationMethod: 'DOCUMENT_INSPECTION',
          },
          ADDRESS: {
            id: 'chk-exh-2',
            type: 'ADDRESS',
            title: 'Address Proof',
            status: 'NOT_SUBMITTED',
            evaluationMethod: 'DOCUMENT_INSPECTION',
          },
        },
      },
      readOnly: false,
    });
    await screen.findByRole('dialog');
    expect(screen.queryByTestId('footer-reject-application-btn')).not.toBeInTheDocument();
    exhaustedView.unmount();

    // (c) Already rejected dossier
    const rejView = renderModal({
      dossierId: 'DOSSIER-REJ-003',
      initialDossier: mockRejectedDossier,
      readOnly: false,
    });
    await screen.findByRole('dialog');
    expect(screen.queryByTestId('footer-reject-application-btn')).not.toBeInTheDocument();
    rejView.unmount();

    // (d) Already activated worker across Steps 1-4 and Step 5
    const activatedDossier: VerificationDossier = {
      ...mockPendingDossier,
      id: 'DOSSIER-ACT-005',
      workerId: 'W-ACT-005',
      status: 'IN_REVIEW',
      applicationStatus: 'ACTIVE',
      activatedAt: '2026-12-01T10:00:00Z',
    };
    renderModal({
      dossierId: 'DOSSIER-ACT-005',
      initialDossier: activatedDossier,
      readOnly: false,
    });
    await screen.findByRole('dialog');
    expect(screen.queryByTestId('footer-reject-application-btn')).not.toBeInTheDocument();

    await user.click(screen.getByTestId('step-bubble-4'));
    expect(await screen.findByText(/Step 4 — Final Review & Approval/i)).toBeInTheDocument();
    expect(screen.queryByTestId('footer-reject-application-btn')).not.toBeInTheDocument();
    expect(screen.queryByTestId('reject-application-btn')).not.toBeInTheDocument();
    expect(screen.getByRole('button', { name: /^Close Dossier$/i })).toBeInTheDocument();
  });

  it('11. Pending Review applications before document review completes keep full application Reject hidden on Step 1 & Step 2 (BUG-047)', async () => {
    const user = userEvent.setup();
    // 11a. SUBMITTED check with checkId only
    const submittedCheckIdOnly: VerificationDossier = {
      ...mockPendingDossier,
      id: 'W-PEND-SUB-006',
      workerId: 'W-PEND-SUB-006',
      workerName: 'QA Smoke Api',
      status: 'PENDING_REVIEW',
      applicationStatus: 'SUBMITTED',
      level: 'IN_PROGRESS',
      activatedAt: undefined,
      signedOffAt: undefined,
      checks: {
        IDENTITY: {
          checkId: 'chk-id-submitted-only',
          type: 'IDENTITY',
          title: 'Identity Proof',
          status: 'SUBMITTED',
          evaluationMethod: 'DOCUMENT_INSPECTION',
        },
      },
    };
    const subView = renderModal({
      dossierId: 'W-PEND-SUB-006',
      initialDossier: submittedCheckIdOnly,
      readOnly: false,
    });
    await screen.findByRole('dialog');
    expect(screen.queryByTestId('footer-reject-application-btn')).not.toBeInTheDocument();
    await user.click(screen.getByRole('button', { name: /^Next$/i }));
    expect(await screen.findByText(/Step 2 — Documents Review/i)).toBeInTheDocument();
    expect(screen.queryByTestId('footer-reject-application-btn')).not.toBeInTheDocument();
    subView.unmount();

    // 11b. Live Pending Review worker with NOT_SUBMITTED checks (vaish shape) hides Reject on Step 1 & Step 2
    const pendingNotSubmittedWithCheckId: VerificationDossier = {
      ...mockPendingDossier,
      id: 'W-PEND-NS-007',
      workerId: 'W-PEND-NS-007',
      workerName: 'vaish',
      status: 'PENDING_REVIEW',
      applicationStatus: 'SUBMITTED',
      level: 'NOT_STARTED',
      activatedAt: undefined,
      signedOffAt: undefined,
      checks: {
        IDENTITY: {
          id: '01a12f01-uuid',
          checkId: '01a12f01-uuid',
          type: 'IDENTITY',
          title: 'Identity Proof',
          status: 'NOT_SUBMITTED',
          evaluationMethod: 'DOCUMENT_INSPECTION',
        },
        ADDRESS: {
          id: '01a12f02-uuid',
          checkId: '01a12f02-uuid',
          type: 'ADDRESS',
          title: 'Address Proof',
          status: 'NOT_SUBMITTED',
          evaluationMethod: 'DOCUMENT_INSPECTION',
        },
      },
    };
    const nsView = renderModal({
      dossierId: 'W-PEND-NS-007',
      initialDossier: pendingNotSubmittedWithCheckId,
      readOnly: false,
    });
    await screen.findByRole('dialog');
    expect(screen.queryByTestId('footer-reject-application-btn')).not.toBeInTheDocument();
    await user.click(screen.getByRole('button', { name: /^Next$/i }));
    expect(await screen.findByText(/Step 2 — Documents Review/i)).toBeInTheDocument();
    expect(screen.queryByTestId('footer-reject-application-btn')).not.toBeInTheDocument();
    nsView.unmount();

    // 11c. Step 3 shows footer Reject once document checks are reviewed (approved or rejected)
    renderModal({
      dossierId: 'DOSSIER-PEND-002',
      initialDossier: mockPendingDossier,
      readOnly: false,
    });
    await screen.findByRole('dialog');
    expect(screen.queryByTestId('footer-reject-application-btn')).not.toBeInTheDocument();
    await user.click(screen.getByTestId('step-bubble-3'));
    expect(await screen.findByText(/Step 3 — KYC & Background Verification/i)).toBeInTheDocument();
    expect(screen.getByTestId('footer-reject-application-btn')).toHaveTextContent(/^Reject$/);
    expect(screen.getByTestId('footer-reject-application-btn').parentElement).toBe(
      screen.getByRole('button', { name: /^Next$/i }).parentElement
    );
  });
});
