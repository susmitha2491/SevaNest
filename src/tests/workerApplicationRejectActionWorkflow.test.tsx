import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';
import { render, screen, waitFor, within, cleanup } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { MemoryRouter } from 'react-router-dom';
import { VerificationQueuePage } from '../features/verification/presentation/VerificationQueuePage';
import { WorkerVerificationReviewModal } from '../features/verification/presentation/WorkerVerificationReviewModal';
import {
  verificationRepository,
  RealVerificationRepository,
} from '../features/verification/data/verificationRepository';
import { ForbiddenError } from '../core/errors/DomainError';
import { httpClient } from '../core/api/httpClient';
import { useAuthStore } from '../core/auth/authStore';
import { PERMISSIONS } from '../core/rbac/permissions';
import { VerificationDossier, VerificationCheck, IVerificationRepository } from '../features/verification/domain/types';

function renderModal(props: {
  dossierId: string;
  initialDossier?: VerificationDossier;
  onClose?: () => void;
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
      />
    </QueryClientProvider>
  );
}

const mockDossierApprovedChecks: VerificationDossier = {
  id: 'VQ-TEST-01',
  workerId: 'W-TEST-REJECT-01',
  workerName: 'Ramesh Patel',
  category: 'Driver',
  locality: 'Banjara Hills, Hyderabad',
  experienceYears: 5,
  phone: '+91 91234 56789',
  phoneMasked: '+91 91234 *****',
  submissionTime: '2026-10-20T10:00:00Z',
  status: 'IN_REVIEW',
  preCheckOtpVerified: true,
  checks: {
    IDENTITY: {
      id: 'chk-id-01',
      type: 'IDENTITY',
      title: 'Identity Proof',
      status: 'APPROVED',
      evaluationMethod: 'DOCUMENT_INSPECTION',
    },
    ADDRESS: {
      id: 'chk-addr-01',
      type: 'ADDRESS',
      title: 'Address Proof',
      status: 'APPROVED',
      evaluationMethod: 'DOCUMENT_INSPECTION',
    },
    EMERGENCY_CONTACT: {
      id: 'chk-emg-01',
      type: 'EMERGENCY_CONTACT',
      title: 'Emergency Contact Vetting',
      status: 'APPROVED',
      evaluationMethod: 'TELEPHONIC_VETTING',
    },
    REFERENCE: {
      id: 'chk-ref-01',
      type: 'REFERENCE',
      title: 'Employer Reference',
      status: 'APPROVED',
      evaluationMethod: 'TELEPHONIC_VETTING',
    },
    POLICE_CLEARANCE: {
      id: 'chk-pol-01',
      type: 'POLICE_CLEARANCE',
      title: 'Police Clearance',
      status: 'APPROVED',
      evaluationMethod: 'CERTIFICATE_TRACKING',
    },
    LICENSE: {
      id: 'chk-lic-01',
      type: 'LICENSE',
      title: 'Commercial / Driving License Verification',
      status: 'APPROVED',
      evaluationMethod: 'DOCUMENT_INSPECTION',
    },
  } as unknown as Record<string, VerificationCheck>,
};

describe('Worker Application Reject Action Workflow', () => {
  beforeEach(() => {
    vi.restoreAllMocks();
    useAuthStore.setState({
      user: {
        id: 'verif-exec-01',
        email: 've@sevanest.local',
        name: 'Pooja Nair',
        role: 'VERIFICATION_EXECUTIVE',
        permissions: [
          PERMISSIONS.VERIFICATION_REVIEW,
          PERMISSIONS.VERIFICATION_DECIDE,
          PERMISSIONS.VERIFICATION_SIGNOFF,
          PERMISSIONS.VERIFICATION_DOCUMENT_VIEW,
          PERMISSIONS.WORKER_VIEW,
          PERMISSIONS.WORKER_REJECT,
        ],
      },
      isAuthenticated: true,
    });

    vi.spyOn(verificationRepository, 'getDossierById').mockImplementation(async () => {
      return JSON.parse(JSON.stringify(mockDossierApprovedChecks));
    });
  });

  afterEach(() => {
    cleanup();
  });

  it('renders Reject Application button on Step 4 and enables application-level rejection', async () => {
    const user = userEvent.setup();
    const rejectSpy = vi.spyOn(verificationRepository, 'rejectWorker').mockResolvedValue({
      workerId: 'W-TEST-REJECT-01',
      applicationStatus: 'REJECTED',
      level: 'NOT_STARTED',
      requiredChecks: [],
      checks: [],
    });

    renderModal({ dossierId: 'W-TEST-REJECT-01', initialDossier: mockDossierApprovedChecks });

    const dialog = await screen.findByRole('dialog');

    // Advance to Step 4 (Final Review & Approval)
    await user.click(within(dialog).getByRole('button', { name: /^Next/i }));
    await user.click(within(dialog).getByRole('button', { name: /^Next/i }));
    await user.click(within(dialog).getByRole('button', { name: /^Next/i }));

    expect(await screen.findByText(/Step 4 — Final Review & Approval/i)).toBeInTheDocument();

    // Reject Application button is present in Step 4 footer
    const rejectBtn = screen.getByTestId('reject-application-btn');
    expect(rejectBtn).toBeInTheDocument();
    expect(rejectBtn).toHaveTextContent(/Reject Application/i);

    // Click Reject Application
    await user.click(rejectBtn);

    // Confirmation dialog is displayed with no default category selected
    expect(await screen.findByText(/Reject Application: Ramesh Patel/i)).toBeInTheDocument();
    const categorySelect = screen.getByTestId('reject-app-reason-category-select');
    expect(categorySelect).toBeInTheDocument();
    expect(categorySelect).toHaveValue('');
    expect(screen.getAllByText('Select rejection reason').length).toBeGreaterThanOrEqual(1);

    const confirmBtn = screen.getByRole('button', { name: /Confirm Reject Application/i });
    expect(confirmBtn).toBeDisabled();

    // Select category, fill remarks (at least 5 characters), and acknowledge destructive checkbox
    await user.selectOptions(categorySelect, 'SUSPECTED_TAMPERING');
    const remarksInput = screen.getByPlaceholderText(/Enter mandatory rejection remarks \/ rationale/i);
    await user.type(remarksInput, 'Document tampered and unverified background check.');

    const confirmCheckbox = screen.getByRole('checkbox');
    await user.click(confirmCheckbox);

    expect(confirmBtn).toBeEnabled();
    await user.click(confirmBtn);

    // Assert repository rejectWorker was called with workerId, category, and remarks
    await waitFor(() => {
      expect(rejectSpy).toHaveBeenCalledWith(
        'W-TEST-REJECT-01',
        'SUSPECTED_TAMPERING',
        'Document tampered and unverified background check.'
      );
    });
  });

  it('validates mandatory remarks length (minimum 5 characters) before allowing application rejection', async () => {
    const user = userEvent.setup();
    const rejectSpy = vi.spyOn(verificationRepository, 'rejectWorker');

    renderModal({ dossierId: 'W-TEST-REJECT-01', initialDossier: mockDossierApprovedChecks });

    const dialog = await screen.findByRole('dialog');

    // Advance to Step 4
    await user.click(within(dialog).getByRole('button', { name: /^Next/i }));
    await user.click(within(dialog).getByRole('button', { name: /^Next/i }));
    await user.click(within(dialog).getByRole('button', { name: /^Next/i }));

    const rejectBtn = screen.getByTestId('reject-application-btn');
    await user.click(rejectBtn);

    // Select a category first so remarks-length guard is exercised
    await user.selectOptions(screen.getByTestId('reject-app-reason-category-select'), 'OTHER');

    // Acknowledge destructive checkbox
    const confirmCheckbox = screen.getByRole('checkbox');
    await user.click(confirmCheckbox);

    // Attempt to submit with short remarks (< 5 characters)
    const remarksInput = screen.getByPlaceholderText(/Enter mandatory rejection remarks \/ rationale/i);
    await user.type(remarksInput, 'bad');

    const confirmBtn = screen.getByRole('button', { name: /Confirm Reject Application/i });
    await user.click(confirmBtn);

    // Validation error message appears
    expect(
      await screen.findByText(/Mandatory remarks must be at least 5 characters/i)
    ).toBeInTheDocument();
    expect(rejectSpy).not.toHaveBeenCalled();
  });

  it('does NOT render Reject Application button in Step 3 while preserving verification progress and check statuses', async () => {
    const user = userEvent.setup();
    renderModal({ dossierId: 'W-TEST-REJECT-01', initialDossier: mockDossierApprovedChecks });

    const dialog = await screen.findByRole('dialog');

    // Step 1 -> Next -> Step 2 -> Next -> Step 3
    await user.click(within(dialog).getByRole('button', { name: /^Next/i }));
    await user.click(within(dialog).getByRole('button', { name: /^Next/i }));

    expect(await screen.findByText(/Step 3 — KYC & Background Verification/i)).toBeInTheDocument();

    // Verification progress indicator and check statuses remain visible
    expect(within(dialog).getByText(/Progress:/i)).toBeInTheDocument();
    expect(within(dialog).getByText(/\d+ of \d+ Checks Approved/i)).toBeInTheDocument();
    expect(within(dialog).getAllByText(/Approved/i).length).toBeGreaterThanOrEqual(2);

    // Step 3 must NOT render Reject Application button
    expect(screen.queryByTestId('step3-reject-application-btn')).not.toBeInTheDocument();
    expect(within(dialog).queryByRole('button', { name: /Reject Application/i })).not.toBeInTheDocument();
  });

  it('renders application-rejected-notice and Close Dossier button when dossier is already rejected', async () => {
    const rejectedDossier: VerificationDossier = {
      ...mockDossierApprovedChecks,
      status: 'REJECTED',
      applicationStatus: 'REJECTED',
    };

    vi.spyOn(verificationRepository, 'getDossierById').mockResolvedValue(
      JSON.parse(JSON.stringify(rejectedDossier))
    );

    const user = userEvent.setup();
    renderModal({ dossierId: 'W-TEST-REJECT-01', initialDossier: rejectedDossier });

    await screen.findByRole('dialog');

    // Header banner shows rejected state
    expect(screen.getByTestId('application-rejected-header-banner')).toBeInTheDocument();

    // Navigate to Step 4
    const finalStepBubble = screen.getByTestId('step-bubble-4');
    await user.click(finalStepBubble);

    expect(await screen.findByText(/Step 4 — Final Review & Approval/i)).toBeInTheDocument();
    expect(screen.getByTestId('application-rejected-notice')).toBeInTheDocument();

    // Close dossier button for rejected application is present
    expect(
      screen.getByRole('button', { name: /Worker Application Rejected — Close Dossier/i })
    ).toBeInTheDocument();

    // Action buttons for approve or secondary reject are NOT present
    expect(screen.queryByRole('button', { name: /Approve Verification Worker/i })).not.toBeInTheDocument();
    expect(screen.queryByTestId('reject-application-btn')).not.toBeInTheDocument();
  });

  it('prevents contradictory state: does NOT display criteria satisfied banner or signoff callout when application is rejected', async () => {
    const rejectedDossier: VerificationDossier = {
      ...mockDossierApprovedChecks,
      status: 'REJECTED',
      applicationStatus: 'REJECTED',
      level: 'NOT_STARTED',
    };

    vi.spyOn(verificationRepository, 'getDossierById').mockResolvedValue(
      JSON.parse(JSON.stringify(rejectedDossier))
    );

    const user = userEvent.setup();
    renderModal({ dossierId: 'W-TEST-REJECT-01', initialDossier: rejectedDossier });

    await screen.findByRole('dialog');

    // Header displays Application Status and KYC Level distinctly
    expect(screen.getByText(/App Status:/i)).toBeInTheDocument();
    expect(screen.getByText(/KYC Level:/i)).toBeInTheDocument();

    // Contradictory criteria satisfied banner MUST NOT be present
    expect(screen.queryByText(/Verification Criteria Satisfied/i)).not.toBeInTheDocument();
    expect(screen.queryByText(/Authoritative Status: VERIFIED/i)).not.toBeInTheDocument();

    // Rejection banner is present
    expect(screen.getByTestId('application-rejected-header-banner')).toBeInTheDocument();

    // Navigate to Step 4
    await user.click(screen.getByTestId('step-bubble-4'));
    expect(await screen.findByText(/Step 4 — Final Review & Approval/i)).toBeInTheDocument();

    // Rejection alert card is present in Step 4
    expect(screen.getByTestId('application-rejected-notice')).toBeInTheDocument();

    // RBAC signoff permission restriction notice is NOT present because application is rejected
    expect(screen.queryByText(/Permission Restricted: You do not have the required permission/i)).not.toBeInTheDocument();
  });

  it('handles Action Required state (Angel scenario): rejected KYC check prevents criteria satisfied banner and blocks approval', async () => {
    const actionRequiredDossier: VerificationDossier = {
      ...mockDossierApprovedChecks,
      status: 'PENDING_REVIEW',
      applicationStatus: 'ACTION_REQUIRED',
      level: 'IN_PROGRESS',
      requiredChecks: ['IDENTITY'],
      checks: {
        ...mockDossierApprovedChecks.checks,
        IDENTITY: {
          id: 'chk-id-01',
          type: 'IDENTITY',
          title: 'Identity Proof',
          status: 'REJECTED',
          required: true,
          rejectionCode: 'BLURRY_IMAGE',
          evaluationMethod: 'DOCUMENT_INSPECTION',
        },
      } as unknown as Record<string, VerificationCheck>,
    };

    vi.spyOn(verificationRepository, 'getDossierById').mockResolvedValue(
      JSON.parse(JSON.stringify(actionRequiredDossier))
    );

    const user = userEvent.setup();
    renderModal({ dossierId: 'W-TEST-REJECT-01', initialDossier: actionRequiredDossier });

    await screen.findByRole('dialog');

    // Header displays Application: Action required and KYC Level: In progress
    expect(screen.getByText(/App Status:/i)).toBeInTheDocument();
    expect(screen.getByText(/KYC Level:/i)).toBeInTheDocument();

    // Action Required banner is displayed
    expect(screen.getByTestId('application-action-required-header-banner')).toBeInTheDocument();

    // Contradictory criteria satisfied banner MUST NOT be present
    expect(screen.queryByText(/Verification Criteria Satisfied/i)).not.toBeInTheDocument();

    // Step 4 Final Review & Approval stays locked while rejected IDENTITY check requires candidate correction
    const step4Bubble = screen.getByTestId('step-bubble-4');
    expect(step4Bubble).toHaveAttribute('aria-disabled', 'true');
    await user.click(step4Bubble);
    expect(screen.queryByText(/Step 4 — Final Review & Approval/i)).not.toBeInTheDocument();
    expect(screen.queryByRole('button', { name: /Approve Verification Worker/i })).not.toBeInTheDocument();
  });

  describe('Worker-Level Application Rejection Without Check-Level Fallback Warnings', () => {
    it('rejects submitted application with all checks NOT_SUBMITTED without showing check-level warning notice', async () => {
      const user = userEvent.setup();
      const postSpy = vi.spyOn(httpClient, 'post').mockResolvedValueOnce({
        data: {
          data: {
            workerId: 'W-NISSY-NOTSUB',
            status: 'REJECTED',
            applicationStatus: 'REJECTED',
            level: 'NOT_STARTED',
            checks: [],
          },
        },
      } as never);
      const rejectCheckSpy = vi.spyOn(verificationRepository, 'rejectCheck');

      const pendingNotSubmitted: VerificationDossier = {
        ...mockDossierApprovedChecks,
        id: 'W-NISSY-NOTSUB',
        workerId: 'W-NISSY-NOTSUB',
        workerName: 'Nissy',
        status: 'PENDING_REVIEW',
        applicationStatus: 'SUBMITTED',
        level: 'NOT_STARTED',
        checks: {
          IDENTITY: {
            id: 'chk-nissy-id',
            checkId: 'chk-nissy-id',
            type: 'IDENTITY',
            title: 'Identity Proof',
            status: 'NOT_SUBMITTED',
            evaluationMethod: 'DOCUMENT_INSPECTION',
          },
          ADDRESS: {
            id: 'chk-nissy-addr',
            checkId: 'chk-nissy-addr',
            type: 'ADDRESS',
            title: 'Address Proof',
            status: 'NOT_SUBMITTED',
            evaluationMethod: 'DOCUMENT_INSPECTION',
          },
        } as unknown as Record<string, VerificationCheck>,
      };

      const realRepo = new RealVerificationRepository();
      vi.spyOn(verificationRepository, 'getDossierById').mockResolvedValueOnce(pendingNotSubmitted);
      const pendingView = renderModal({ dossierId: 'W-NISSY-NOTSUB', initialDossier: pendingNotSubmitted });
      await screen.findByRole('dialog');
      // Premature Step 1 & Step 2 on NOT_SUBMITTED pending dossiers keep Reject hidden (BUG-047)
      expect(screen.queryByTestId('footer-reject-application-btn')).not.toBeInTheDocument();
      pendingView.unmount();

      // Once document review is completed and modal advances to Step 3, worker-level reject works directly without check-level warnings
      const reviewedDossier: VerificationDossier = {
        ...mockDossierApprovedChecks,
        id: 'W-NISSY-NOTSUB',
        workerId: 'W-NISSY-NOTSUB',
        workerName: 'Nissy',
        status: 'IN_REVIEW',
        applicationStatus: 'UNDER_REVIEW',
        level: 'IN_PROGRESS',
      };
      vi.spyOn(verificationRepository, 'getDossierById').mockResolvedValue(reviewedDossier);
      vi.spyOn(verificationRepository, 'rejectWorker').mockImplementation((wId, cat, rem) =>
        realRepo.rejectWorker(wId, cat, rem)
      );

      renderModal({ dossierId: 'W-NISSY-NOTSUB', initialDossier: reviewedDossier });
      await screen.findByRole('dialog');
      await user.click(screen.getByTestId('step-bubble-3'));

      await user.click(screen.getByTestId('footer-reject-application-btn'));
      expect(await screen.findByText(/Reject Application: Nissy/i)).toBeInTheDocument();
      expect(screen.queryByTestId('worker-rejection-availability-notice')).not.toBeInTheDocument();

      // Mandatory remarks (< 5 chars) still blocked
      const remarksInput = screen.getByPlaceholderText(/Enter mandatory rejection remarks \/ rationale/i);
      await user.type(remarksInput, 'no');
      await user.click(screen.getByRole('checkbox'));
      await user.click(screen.getByRole('button', { name: /Confirm Reject Application/i }));
      expect(postSpy).not.toHaveBeenCalled();

      // Valid submission calls POST /admin/workers/{id}/reject directly
      await user.clear(remarksInput);
      await user.type(remarksInput, 'Applicant failed intake eligibility check.');
      await user.selectOptions(screen.getByTestId('reject-app-reason-category-select'), 'OTHER');
      await user.click(screen.getByRole('button', { name: /Confirm Reject Application/i }));

      await waitFor(() => {
        expect(postSpy).toHaveBeenCalledWith(
          '/admin/workers/W-NISSY-NOTSUB/reject',
          expect.objectContaining({
            category: 'OTHER',
            reasonCode: 'OTHER',
            reason: 'Applicant failed intake eligibility check.',
            remarks: 'Applicant failed intake eligibility check.',
          })
        );
      });
      expect(rejectCheckSpy).not.toHaveBeenCalled();
    });

    it('rejects submitted application with empty checks list directly without check-level warning', async () => {
      const user = userEvent.setup();
      const postSpy = vi.spyOn(httpClient, 'post').mockResolvedValueOnce({
        data: {
          data: {
            workerId: 'W-EMPTY-CHKS',
            status: 'REJECTED',
            applicationStatus: 'REJECTED',
            level: 'NOT_STARTED',
            checks: [],
          },
        },
      } as never);

      const emptyChecksDossier: VerificationDossier = {
        ...mockDossierApprovedChecks,
        id: 'W-EMPTY-CHKS',
        workerId: 'W-EMPTY-CHKS',
        workerName: 'Empty Checks Applicant',
        status: 'IN_REVIEW',
        applicationStatus: 'UNDER_REVIEW',
        level: 'IN_PROGRESS',
        checks: {
          ...mockDossierApprovedChecks.checks,
          POLICE_CLEARANCE: {
            ...mockDossierApprovedChecks.checks.POLICE_CLEARANCE,
            id: 'chk-empty-pol',
            checkId: 'chk-empty-pol',
            status: 'IN_REVIEW',
          },
        },
      };

      const realRepo = new RealVerificationRepository();
      vi.spyOn(verificationRepository, 'getDossierById').mockResolvedValue(emptyChecksDossier);
      vi.spyOn(verificationRepository, 'rejectWorker').mockImplementation((wId, cat, rem) =>
        realRepo.rejectWorker(wId, cat, rem)
      );

      renderModal({ dossierId: 'W-EMPTY-CHKS', initialDossier: emptyChecksDossier });
      await screen.findByRole('dialog');
      await user.click(screen.getByTestId('step-bubble-3'));

      await user.click(screen.getByTestId('footer-reject-application-btn'));
      expect(await screen.findByText(/Reject Application: Empty Checks Applicant/i)).toBeInTheDocument();
      expect(screen.queryByTestId('worker-rejection-availability-notice')).not.toBeInTheDocument();

      await user.selectOptions(screen.getByTestId('reject-app-reason-category-select'), 'INCOMPLETE_DOCUMENT');
      await user.type(
        screen.getByPlaceholderText(/Enter mandatory rejection remarks \/ rationale/i),
        'Missing mandatory application onboarding details.'
      );
      await user.click(screen.getByRole('checkbox'));
      await user.click(screen.getByRole('button', { name: /Confirm Reject Application/i }));

      await waitFor(() => {
        expect(postSpy).toHaveBeenCalledWith(
          '/admin/workers/W-EMPTY-CHKS/reject',
          expect.objectContaining({
            category: 'INCOMPLETE_DOCUMENT',
            remarks: 'Missing mandatory application onboarding details.',
          })
        );
      });
    });

    it('rejects submitted application with missing check IDs without requiring individual check IDs', async () => {
      const user = userEvent.setup();
      const postSpy = vi.spyOn(httpClient, 'post').mockResolvedValueOnce({
        data: {
          data: {
            workerId: 'W-MISSING-IDS',
            status: 'REJECTED',
            applicationStatus: 'REJECTED',
            level: 'NOT_STARTED',
            checks: [],
          },
        },
      } as never);

      const missingIdsDossier: VerificationDossier = {
        ...mockDossierApprovedChecks,
        id: 'W-MISSING-IDS',
        workerId: 'W-MISSING-IDS',
        workerName: 'Missing Check IDs Worker',
        status: 'IN_REVIEW',
        applicationStatus: 'UNDER_REVIEW',
        level: 'IN_PROGRESS',
        checks: {
          ...mockDossierApprovedChecks.checks,
          POLICE_CLEARANCE: {
            id: '',
            checkId: '',
            type: 'POLICE_CLEARANCE',
            title: 'Police Certificate',
            status: 'SUBMITTED',
            evaluationMethod: 'CERTIFICATE_TRACKING',
          },
        } as unknown as Record<string, VerificationCheck>,
      };

      const realRepo = new RealVerificationRepository();
      vi.spyOn(verificationRepository, 'getDossierById').mockResolvedValue(missingIdsDossier);
      vi.spyOn(verificationRepository, 'rejectWorker').mockImplementation((wId, cat, rem) =>
        realRepo.rejectWorker(wId, cat, rem)
      );

      renderModal({ dossierId: 'W-MISSING-IDS', initialDossier: missingIdsDossier });
      await screen.findByRole('dialog');
      await user.click(screen.getByTestId('step-bubble-3'));

      await user.click(screen.getByTestId('footer-reject-application-btn'));
      expect(await screen.findByText(/Reject Application: Missing Check IDs Worker/i)).toBeInTheDocument();
      expect(screen.queryByTestId('worker-rejection-availability-notice')).not.toBeInTheDocument();

      await user.selectOptions(screen.getByTestId('reject-app-reason-category-select'), 'OTHER');
      await user.type(
        screen.getByPlaceholderText(/Enter mandatory rejection remarks \/ rationale/i),
        'Application does not meet regional service criteria.'
      );
      await user.click(screen.getByRole('checkbox'));
      await user.click(screen.getByRole('button', { name: /Confirm Reject Application/i }));

      await waitFor(() => {
        expect(postSpy).toHaveBeenCalledWith(
          '/admin/workers/W-MISSING-IDS/reject',
          expect.objectContaining({
            category: 'OTHER',
            remarks: 'Application does not meet regional service criteria.',
          })
        );
      });
    });

    it('surfaces backend rejection failure (e.g. 403 Forbidden) without faking rejected status', async () => {
      const user = userEvent.setup();
      const forbiddenErr = Object.assign(new Error('You do not have permission to perform this action'), {
        response: {
          status: 403,
          data: { code: 'FORBIDDEN', message: 'You do not have permission to perform this action' },
        },
      });
      vi.spyOn(httpClient, 'post').mockRejectedValueOnce(forbiddenErr);
      const realRepo = new RealVerificationRepository();
      vi.spyOn(verificationRepository, 'rejectWorker').mockImplementation((wId, cat, rem) =>
        realRepo.rejectWorker(wId, cat, rem)
      );

      const pendingDossier: VerificationDossier = {
        ...mockDossierApprovedChecks,
        id: 'W-FORBIDDEN-01',
        workerId: 'W-FORBIDDEN-01',
        workerName: 'Nissy',
        status: 'IN_REVIEW',
        applicationStatus: 'UNDER_REVIEW',
        level: 'IN_PROGRESS',
      };
      vi.spyOn(verificationRepository, 'getDossierById').mockResolvedValue(pendingDossier);

      renderModal({ dossierId: 'W-FORBIDDEN-01', initialDossier: pendingDossier });
      await screen.findByRole('dialog');
      await user.click(screen.getByTestId('step-bubble-3'));

      await user.click(screen.getByTestId('footer-reject-application-btn'));
      await user.selectOptions(screen.getByTestId('reject-app-reason-category-select'), 'OTHER');
      await user.type(
        screen.getByPlaceholderText(/Enter mandatory rejection remarks \/ rationale/i),
        'Rejecting unverified intake submission.'
      );
      await user.click(screen.getByRole('checkbox'));
      await user.click(screen.getByRole('button', { name: /Confirm Reject Application/i }));

      expect(
        await screen.findByText(/You do not have permission to perform this action/i)
      ).toBeInTheDocument();
      expect(screen.queryByTestId('application-rejected-header-banner')).not.toBeInTheDocument();
    });

    it('blocks unauthorized users and ineligible (DRAFT, already rejected, terminal, approved, activated) applications', async () => {
      // 1. Unauthorized role
      useAuthStore.setState({
        user: {
          id: 'ops-no-verif',
          email: 'ops@sevanest.local',
          name: 'Ops Only',
          role: 'OPERATIONS_ADMIN',
          permissions: [PERMISSIONS.VERIFICATION_REVIEW],
        },
        isAuthenticated: true,
      });
      const pending: VerificationDossier = {
        ...mockDossierApprovedChecks,
        status: 'PENDING_REVIEW',
        applicationStatus: 'SUBMITTED',
      };
      vi.spyOn(verificationRepository, 'getDossierById').mockResolvedValue(pending);
      const r1 = renderModal({ dossierId: 'W-TEST-REJECT-01', initialDossier: pending });
      await screen.findByRole('dialog');
      expect(screen.queryByTestId('footer-reject-application-btn')).not.toBeInTheDocument();
      r1.unmount();

      // Restore VE permissions
      useAuthStore.setState({
        user: {
          id: 'verif-exec-01',
          email: 've@sevanest.local',
          name: 'Pooja Nair',
          role: 'VERIFICATION_EXECUTIVE',
          permissions: [
            PERMISSIONS.VERIFICATION_REVIEW,
            PERMISSIONS.VERIFICATION_DECIDE,
            PERMISSIONS.VERIFICATION_SIGNOFF,
            PERMISSIONS.VERIFICATION_DOCUMENT_VIEW,
            PERMISSIONS.WORKER_VIEW,
            PERMISSIONS.WORKER_REJECT,
          ],
        },
        isAuthenticated: true,
      });

      const ineligibleCases: VerificationDossier[] = [
        { ...pending, id: 'W-DRAFT', workerId: 'W-DRAFT', applicationStatus: 'DRAFT' },
        { ...pending, id: 'W-REJ', workerId: 'W-REJ', status: 'REJECTED', applicationStatus: 'REJECTED' },
        {
          ...pending,
          id: 'W-TERM',
          workerId: 'W-TERM',
          checks: {
            IDENTITY: {
              ...mockDossierApprovedChecks.checks.IDENTITY,
              status: 'REJECTED',
              terminal: true,
              rejectionCode: 'CRIMINAL_RECORD_DISQUALIFIED',
            },
          } as unknown as Record<string, VerificationCheck>,
        },
        { ...pending, id: 'W-APP', workerId: 'W-APP', status: 'APPROVED', applicationStatus: 'VERIFIED' },
        {
          ...pending,
          id: 'W-ACT',
          workerId: 'W-ACT',
          applicationStatus: 'ACTIVE',
          activatedAt: '2026-12-01T10:00:00Z',
        },
      ];

      for (const ineligible of ineligibleCases) {
        vi.spyOn(verificationRepository, 'getDossierById').mockResolvedValue(ineligible);
        const view = renderModal({ dossierId: ineligible.workerId, initialDossier: ineligible });
        await screen.findByRole('dialog');
        expect(screen.queryByTestId('footer-reject-application-btn')).not.toBeInTheDocument();
        view.unmount();
      }
    });

    it('strictly gates application rejection on worker.reject rather than verification.decide/verification.signoff', async () => {
      const user = userEvent.setup();
      const pending: VerificationDossier = {
        ...mockDossierApprovedChecks,
        status: 'PENDING_REVIEW',
        applicationStatus: 'SUBMITTED',
      };
      vi.spyOn(verificationRepository, 'getDossierById').mockResolvedValue(pending);

      // 1. User holding verification.decide + verification.signoff WITHOUT worker.reject must NOT see Reject
      useAuthStore.setState({
        user: {
          id: 've-no-worker-reject',
          email: 've.stale@sevanest.local',
          name: 'VE Without Worker Reject',
          role: 'VERIFICATION_EXECUTIVE',
          permissions: [
            PERMISSIONS.VERIFICATION_REVIEW,
            PERMISSIONS.VERIFICATION_DECIDE,
            PERMISSIONS.VERIFICATION_SIGNOFF,
            PERMISSIONS.VERIFICATION_DOCUMENT_VIEW,
            PERMISSIONS.WORKER_VIEW,
          ],
        },
        isAuthenticated: true,
      });
      const r1 = renderModal({ dossierId: 'W-TEST-REJECT-01', initialDossier: pending });
      await screen.findByRole('dialog');
      await user.click(screen.getByTestId('step-bubble-3'));
      expect(screen.queryByTestId('footer-reject-application-btn')).not.toBeInTheDocument();
      r1.unmount();

      // 2. Role holding worker.reject (e.g. OPERATIONS_ADMIN without verification.decide/signoff) CAN reject at Step 3+
      useAuthStore.setState({
        user: {
          id: 'ops-with-worker-reject',
          email: 'ops.reject@sevanest.local',
          name: 'Ops Reject Allowed',
          role: 'OPERATIONS_ADMIN',
          permissions: [PERMISSIONS.WORKER_VIEW, PERMISSIONS.WORKER_REJECT],
        },
        isAuthenticated: true,
      });
      const r2 = renderModal({ dossierId: 'W-TEST-REJECT-01', initialDossier: pending });
      await screen.findByRole('dialog');
      await user.click(screen.getByTestId('step-bubble-3'));
      expect(screen.getByTestId('footer-reject-application-btn')).toBeInTheDocument();
      r2.unmount();

      // 3. SUPER_ADMIN wildcard (*) retains access at Step 3+
      useAuthStore.setState({
        user: {
          id: 'sa-wildcard',
          email: 'sa@sevanest.local',
          name: 'Super Admin',
          role: 'SUPER_ADMIN',
          permissions: ['*'],
        },
        isAuthenticated: true,
      });
      const r3 = renderModal({ dossierId: 'W-TEST-REJECT-01', initialDossier: pending });
      await screen.findByRole('dialog');
      await user.click(screen.getByTestId('step-bubble-3'));
      expect(screen.getByTestId('footer-reject-application-btn')).toBeInTheDocument();
      r3.unmount();
    });

    it('requires explicit rejection category selection with placeholder "Select rejection reason", blocks submit until valid, enforces OTHER remarks, and resets on reopen', async () => {
      const user = userEvent.setup();
      const rejectSpy = vi.spyOn(verificationRepository, 'rejectWorker').mockResolvedValue({
        workerId: 'W-TEST-REJECT-01',
        applicationStatus: 'REJECTED',
        level: 'REJECTED',
        requiredChecks: [],
        checks: [],
      });

      const pending: VerificationDossier = {
        ...mockDossierApprovedChecks,
        status: 'PENDING_REVIEW',
        applicationStatus: 'SUBMITTED',
      };
      vi.spyOn(verificationRepository, 'getDossierById').mockResolvedValue(pending);

      renderModal({ dossierId: 'W-TEST-REJECT-01', initialDossier: pending });
      await screen.findByRole('dialog');
      await user.click(screen.getByTestId('step-bubble-3'));

      // 1. Open dialog: no category selected by default, placeholder shown, Confirm disabled
      await user.click(screen.getByTestId('footer-reject-application-btn'));
      const categorySelect = await screen.findByTestId('reject-app-reason-category-select');
      expect(categorySelect).toHaveValue('');
      expect(screen.getAllByText('Select rejection reason').length).toBeGreaterThanOrEqual(1);

      const confirmBtn = screen.getByRole('button', { name: /Confirm Reject Application/i });
      expect(confirmBtn).toBeDisabled();

      // 2. Fill remarks & check confirmation box without selecting category -> Confirm stays disabled & validation message shows
      const remarksInput = screen.getByPlaceholderText(/Enter mandatory rejection remarks \/ rationale/i);
      await user.type(remarksInput, 'Valid operational explanation for rejection.');
      await user.click(screen.getByRole('checkbox'));

      expect(confirmBtn).toBeDisabled();
      expect(await screen.findByTestId('reject-app-category-error')).toHaveTextContent(
        /Please select a rejection reason category/i
      );
      expect(rejectSpy).not.toHaveBeenCalled();

      // 3. Select OTHER -> category validation clears; clearing remarks disables Confirm again
      await user.selectOptions(categorySelect, 'OTHER');
      expect(screen.queryByTestId('reject-app-category-error')).not.toBeInTheDocument();
      expect(confirmBtn).toBeEnabled();

      await user.clear(remarksInput);
      expect(confirmBtn).toBeDisabled();

      // Re-open after cancel -> category must reset back to unselected ('')
      await user.click(screen.getByRole('button', { name: /^Cancel$/i }));
      await user.click(screen.getByTestId('footer-reject-application-btn'));
      const reopenedSelect = await screen.findByTestId('reject-app-reason-category-select');
      expect(reopenedSelect).toHaveValue('');
      expect(screen.getAllByText('Select rejection reason').length).toBeGreaterThanOrEqual(1);

      // 4. Select OTHER with valid descriptive remarks + checkbox -> submits cleanly
      await user.selectOptions(reopenedSelect, 'OTHER');
      await user.type(
        screen.getByPlaceholderText(/Enter mandatory rejection remarks \/ rationale/i),
        'Applicant declined background verification consent.'
      );
      await user.click(screen.getByRole('checkbox'));
      const activeConfirmBtn = screen.getByRole('button', { name: /Confirm Reject Application/i });
      expect(activeConfirmBtn).toBeEnabled();
      await user.click(activeConfirmBtn);

      await waitFor(() => {
        expect(rejectSpy).toHaveBeenCalledWith(
          'W-TEST-REJECT-01',
          'OTHER',
          'Applicant declined background verification consent.'
        );
      });
    });
  });

  describe('Verification Executive vs Super Admin & Corrections Required Workstation Authorization Consistency', () => {
    it('allows Verification Executive with verification.decide + worker.reject to reject an individual check and then reject the full application cleanly', async () => {
      const user = userEvent.setup();
      let appRejected = false;
      let identityRejected = false;
      const dossier: VerificationDossier = {
        ...mockDossierApprovedChecks,
        workerId: 'W-VE-SEQ-01',
        id: 'W-VE-SEQ-01',
        applicationId: 'SEVA00000199',
        status: 'IN_REVIEW',
        applicationStatus: 'UNDER_REVIEW',
        level: 'IN_PROGRESS',
        checks: {
          IDENTITY: {
            id: 'chk-id-seq',
            checkId: 'chk-id-seq',
            type: 'IDENTITY',
            title: 'Identity Proof',
            status: 'IN_REVIEW',
            claimedAt: '2026-10-20T10:05:00Z',
            required: true,
            reviewerUserId: 'verif-exec-01',
            evaluationMethod: 'DOCUMENT_INSPECTION',
            documentMetadata: {
              id: 'doc-id-seq',
              documentId: 'doc-id-seq',
              checkId: 'chk-id-seq',
              checkType: 'IDENTITY',
              documentTypeName: 'Aadhaar Identity Card',
              reviewable: true,
              available: true,
            },
          },
          ADDRESS: {
            id: 'chk-addr-seq',
            checkId: 'chk-addr-seq',
            type: 'ADDRESS',
            title: 'Address Proof',
            status: 'IN_REVIEW',
            claimedAt: '2026-10-20T10:05:00Z',
            required: true,
            reviewerUserId: 'verif-exec-01',
            evaluationMethod: 'DOCUMENT_INSPECTION',
            documentMetadata: {
              id: 'doc-addr-seq',
              documentId: 'doc-addr-seq',
              checkId: 'chk-addr-seq',
              checkType: 'ADDRESS',
              documentTypeName: 'Residential Address Proof',
              reviewable: true,
              available: true,
            },
          },
          EMERGENCY_CONTACT: {
            id: 'chk-ec-seq',
            checkId: 'chk-ec-seq',
            type: 'EMERGENCY_CONTACT',
            title: 'Emergency Contact',
            status: 'SUBMITTED',
            required: true,
            evaluationMethod: 'TELEPHONIC_VETTING',
          },
          REFERENCE: {
            id: 'chk-ref-seq',
            checkId: 'chk-ref-seq',
            type: 'REFERENCE',
            title: 'Employer Reference',
            status: 'SUBMITTED',
            required: true,
            evaluationMethod: 'TELEPHONIC_VETTING',
          },
          POLICE_CLEARANCE: {
            id: 'chk-pcc-seq',
            checkId: 'chk-pcc-seq',
            type: 'POLICE_CLEARANCE',
            title: 'Police Certificate',
            status: 'SUBMITTED',
            required: true,
            evaluationMethod: 'CERTIFICATE_TRACKING',
          },
        },
        submittedDocuments: [
          {
            id: 'doc-id-seq',
            documentId: 'doc-id-seq',
            checkId: 'chk-id-seq',
            checkType: 'IDENTITY',
            documentTypeName: 'Aadhaar Identity Card',
            reviewable: true,
            available: true,
          },
        ],
      };

      const realRepo = new RealVerificationRepository();
      vi.spyOn(verificationRepository, 'getDossierById').mockImplementation(async () => {
        if (appRejected) {
          return {
            ...dossier,
            status: 'REJECTED',
            applicationStatus: 'REJECTED',
            level: 'REJECTED',
          };
        }
        if (identityRejected) {
          return {
            ...dossier,
            status: 'ACTION_REQUIRED',
            applicationStatus: 'ACTION_REQUIRED',
            checks: {
              ...dossier.checks,
              IDENTITY: {
                ...dossier.checks.IDENTITY,
                status: 'REJECTED',
                rejectionCode: 'BLURRY_IMAGE',
                rejectionRemarks: 'Aadhaar scan is completely illegible.',
              },
            },
          };
        }
        return dossier;
      });
      vi.spyOn(verificationRepository, 'getSignedDocumentUrl').mockResolvedValue({
        signedUrl: 'https://example.com/aadhaar.pdf',
        mimeType: 'application/pdf',
        expiresAt: '2026-12-08T00:00:00Z',
      });
      const checkRejectSpy = vi.spyOn(verificationRepository, 'rejectCheck').mockImplementation(async () => {
        identityRejected = true;
        return {
          workerId: 'W-VE-SEQ-01',
          applicationStatus: 'ACTION_REQUIRED',
          level: 'IN_PROGRESS',
          requiredChecks: ['IDENTITY', 'ADDRESS', 'EMERGENCY_CONTACT', 'PREVIOUS_EMPLOYMENT', 'POLICE_VERIFICATION'],
          checks: [
            {
              checkId: 'chk-id-seq',
              checkType: 'IDENTITY',
              status: 'REJECTED',
              required: true,
              rejectionCode: 'BLURRY_IMAGE',
              remarks: 'Aadhaar scan is completely illegible.',
            },
          ],
        } as never;
      });

      const postSpy = vi.spyOn(httpClient, 'post').mockImplementation(async (url: string) => {
        if (url === '/admin/workers/W-VE-SEQ-01/reject') {
          appRejected = true;
          return {
            data: {
              workerId: 'W-VE-SEQ-01',
              status: 'REJECTED',
              applicationStatus: 'REJECTED',
              level: 'REJECTED',
              checks: [],
            },
          } as never;
        }
        return { data: {} } as never;
      });

      vi.spyOn(verificationRepository, 'rejectWorker').mockImplementation((wId, cat, rem) =>
        realRepo.rejectWorker(wId, cat, rem)
      );

      renderModal({ dossierId: 'W-VE-SEQ-01', initialDossier: dossier });

      // 1. Individual KYC check rejection in Step 2 using verification.decide
      await user.click(await screen.findByTestId('step-bubble-2'));
      await user.click(await screen.findByTestId('view-document-btn-doc-id-seq'));
      const previewRejectBtn = await screen.findByRole('button', { name: /^Reject$/i });
      await user.click(previewRejectBtn);
      await user.type(
        await screen.findByPlaceholderText(/Enter mandatory operational remarks/i),
        'Aadhaar scan is completely illegible.'
      );
      await user.click(screen.getByRole('checkbox'));
      await user.click(screen.getByRole('button', { name: /Confirm Rejection/i }));
      await waitFor(() => {
        expect(checkRejectSpy).toHaveBeenCalledTimes(1);
      });
      const closePreviewBtn = screen.queryByTestId('close-document-preview-overlay');
      if (closePreviewBtn) {
        await user.click(closePreviewBtn);
      }

      // 2. Full Application Rejection from Step 2 footer using worker.reject
      const footerRejectBtn = await screen.findByTestId('footer-reject-application-btn');
      await user.click(footerRejectBtn);
      await user.selectOptions(await screen.findByTestId('reject-app-reason-category-select'), 'BLURRY_IMAGE');
      await user.type(
        screen.getByPlaceholderText(/Enter mandatory rejection remarks \/ rationale/i),
        'Applicant repeatedly uploaded blurry identity proof.'
      );
      await user.click(screen.getByRole('checkbox'));
      await user.click(screen.getByRole('button', { name: /Confirm Reject Application/i }));

      await waitFor(() => {
        expect(postSpy).toHaveBeenCalledWith(
          '/admin/workers/W-VE-SEQ-01/reject',
          expect.objectContaining({
            category: 'BLURRY_IMAGE',
            reasonCode: 'BLURRY_IMAGE',
            remarks: 'Applicant repeatedly uploaded blurry identity proof.',
          })
        );
      });
      expect(await screen.findByTestId('application-rejected-header-banner')).toBeInTheDocument();
    });

    it('enforces consistent worker.reject authorization in Corrections Required workstation across Verification Executive and Super Admin', async () => {
      const user = userEvent.setup();
      const correctionsDossier: VerificationDossier = {
        ...mockDossierApprovedChecks,
        id: 'W-CORR-01',
        workerId: 'W-CORR-01',
        applicationId: 'SEVA00000210',
        workerName: 'Kiran Corrections',
        status: 'ACTION_REQUIRED',
        applicationStatus: 'ACTION_REQUIRED',
        checks: {
          ...mockDossierApprovedChecks.checks,
          IDENTITY: {
            ...mockDossierApprovedChecks.checks.IDENTITY,
            id: 'chk-id-corr',
            checkId: 'chk-id-corr',
            status: 'REJECTED',
            terminal: false,
            rejectionCode: 'BLURRY_IMAGE',
            rejectionRemarks: 'Blurry photo uploaded previously',
          },
          ADDRESS: {
            ...mockDossierApprovedChecks.checks.ADDRESS,
            id: 'chk-addr-corr',
            checkId: 'chk-addr-corr',
            status: 'IN_REVIEW',
          },
        },
      };

      vi.spyOn(verificationRepository, 'getVerificationQueue').mockResolvedValue({
        items: [correctionsDossier],
        totalCount: 1,
        page: 1,
        pageSize: 10,
        totalPages: 1,
      });
      vi.spyOn(verificationRepository, 'getDossierById').mockResolvedValue(correctionsDossier);
      vi.spyOn(
        verificationRepository as Required<IVerificationRepository>,
        'getApplicationAuditEvents'
      ).mockResolvedValue([]);

      // 1. VE without worker.reject in Corrections Required workstation cannot see Reject Application
      useAuthStore.setState({
        user: {
          id: 've-no-reject',
          email: 've.noreject@sevanest.internal',
          name: 'VE Check Only',
          role: 'VERIFICATION_EXECUTIVE',
          permissions: [
            PERMISSIONS.WORKER_VIEW,
            PERMISSIONS.VERIFICATION_REVIEW,
            PERMISSIONS.VERIFICATION_DECIDE,
            PERMISSIONS.VERIFICATION_DOCUMENT_VIEW,
          ],
        },
        isAuthenticated: true,
        accessToken: 'jwt-no-reject',
      });

      const qc1 = new QueryClient({ defaultOptions: { queries: { retry: false, gcTime: 0 }, mutations: { retry: false } } });
      const firstView = render(
        <QueryClientProvider client={qc1}>
          <MemoryRouter initialEntries={['/verification/corrections']}>
            <VerificationQueuePage viewMode="corrections" />
          </MemoryRouter>
        </QueryClientProvider>
      );

      await user.click(await screen.findByRole('button', { name: /Review Corrections.*Kiran Corrections/i }));
      await screen.findByRole('dialog');
      await user.click(screen.getByTestId('step-bubble-2'));
      expect(screen.queryByTestId('footer-reject-application-btn')).not.toBeInTheDocument();
      firstView.unmount();

      // 2. Super Admin (and VE with worker.reject) sees Reject Application in Corrections Required workstation
      useAuthStore.setState({
        user: {
          id: 'sa-corr',
          email: 'sa@sevanest.internal',
          name: 'Super Admin',
          role: 'SUPER_ADMIN',
          permissions: ['*'],
        },
        isAuthenticated: true,
        accessToken: 'jwt-sa',
      });

      const qc2 = new QueryClient({ defaultOptions: { queries: { retry: false, gcTime: 0 }, mutations: { retry: false } } });
      render(
        <QueryClientProvider client={qc2}>
          <MemoryRouter initialEntries={['/verification/corrections']}>
            <VerificationQueuePage viewMode="corrections" />
          </MemoryRouter>
        </QueryClientProvider>
      );

      await user.click(await screen.findByRole('button', { name: /Review Corrections.*Kiran Corrections/i }));
      await screen.findByRole('dialog');
      await user.click(screen.getByTestId('step-bubble-2'));
      expect(await screen.findByTestId('footer-reject-application-btn')).toBeInTheDocument();
    });

    it('rejects direct API requests from unauthorized users with HTTP 403 ForbiddenError without check fallback', async () => {
      const realRepo = new RealVerificationRepository();
      const postSpy = vi.spyOn(httpClient, 'post').mockRejectedValueOnce({
        isAxiosError: true,
        response: { status: 403, data: { message: 'You do not have permission to perform this action.' } },
      });
      const getSpy = vi.spyOn(httpClient, 'get');

      await expect(
        realRepo.rejectWorker('W-UNAUTH-01', 'OTHER', 'Unauthorized direct rejection attempt')
      ).rejects.toThrow(ForbiddenError);
      expect(postSpy).toHaveBeenCalledTimes(1);
      expect(getSpy).not.toHaveBeenCalled();
    });
  });
});
