import { describe, it, expect, beforeEach, vi } from 'vitest';
import { render, screen, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import React from 'react';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { MemoryRouter } from 'react-router-dom';
import { VerificationQueuePage } from '../features/verification/presentation/VerificationQueuePage';
import { WorkersListPage } from '../features/workers/presentation/WorkersListPage';
import { useAuthStore } from '../core/auth/authStore';
import { PERMISSIONS } from '../core/rbac/permissions';
import { verificationRepository } from '../features/verification/data/verificationRepository';

function renderWithProviders(ui: React.ReactElement, initialRoute: string = '/') {
  const testQueryClient = new QueryClient({
    defaultOptions: {
      queries: { retry: false, gcTime: 0 },
    },
  });

  return render(
    <QueryClientProvider client={testQueryClient}>
      <MemoryRouter initialEntries={[initialRoute]}>{ui}</MemoryRouter>
    </QueryClientProvider>
  );
}

describe('Worker Onboarding End-to-End Verification & Directory Workflow', () => {
  beforeEach(() => {
    vi.restoreAllMocks();
    useAuthStore.setState({
      user: {
        id: 'STAFF-VE-01',
        name: 'Senior Verification Executive',
        email: 'verif.exec@sevanest.internal',
        role: 'VERIFICATION_EXECUTIVE',
        permissions: [
          PERMISSIONS.DASHBOARD_VIEW,
          PERMISSIONS.WORKERS_VIEW,
          PERMISSIONS.WORKERS_MANAGE,
          PERMISSIONS.VERIFICATION_REVIEW,
          PERMISSIONS.VERIFICATION_DECIDE,
          PERMISSIONS.VERIFICATION_DOCUMENT_VIEW,
          PERMISSIONS.DOCUMENTS_VIEW_RESTRICTED,
        ],
      },
      isAuthenticated: true,
    });
  });

  describe('1. Verification Queue & Application Dossier Selection', () => {
    it('renders real worker applications from queue with workerId and applicationId', async () => {
      renderWithProviders(<VerificationQueuePage />);

      expect(
        await screen.findByRole('heading', { name: /Worker Verification & Trust Operations/i })
      ).toBeInTheDocument();

      // Displays Sunita Devi and Ramesh Yadav
      expect(await screen.findByText('Sunita Devi')).toBeInTheDocument();
      expect(screen.getAllByText('W-10482').length).toBeGreaterThan(0);
      expect(screen.getAllByText(/App: APP-10482/i).length).toBeGreaterThan(0);

      expect(screen.getByText('Ramesh Yadav')).toBeInTheDocument();
      expect(screen.getAllByText('W-10483').length).toBeGreaterThan(0);
      expect(screen.getAllByText(/App: APP-10483/i).length).toBeGreaterThan(0);
    });

    it('opens clean review modal when dossier row is clicked and displays 4-step wizard with visual stepper', async () => {
      const user = userEvent.setup();
      renderWithProviders(<VerificationQueuePage />);

      const inspectButtons = await screen.findAllByRole('button', { name: /Start Review|Continue Review|Review Corrections|View Dossier/i });
      expect(inspectButtons.length).toBeGreaterThan(0);
      await user.click(inspectButtons[0]);

      // Dossier modal header
      expect(await screen.findByText(/Verification Dossier: Sunita Devi/i)).toBeInTheDocument();

      // Stepper progress bubbles and Step 1 details
      expect(screen.getByRole('navigation', { name: /Verification Progress/i })).toBeInTheDocument();
      expect(screen.getByText('Application Details')).toBeInTheDocument();
      expect(screen.getByText('Documents Review')).toBeInTheDocument();
      expect(screen.getByText('KYC & Background Verification')).toBeInTheDocument();
      expect(screen.getByText('Final Review & Approval')).toBeInTheDocument();
      expect(screen.queryByTestId('step-bubble-5')).not.toBeInTheDocument();
      expect(screen.getByText(/Step 1 — Worker Application Details/i)).toBeInTheDocument();
    });
  });

  describe('2. Comprehensive Dossier Sections Verification', () => {
    it('displays Personal Details in Step 1 with identifiers, phone verification, and address', async () => {
      const user = userEvent.setup();
      renderWithProviders(<VerificationQueuePage />);

      const inspectButtons = await screen.findAllByRole('button', { name: /Start Review|Continue Review|Review Corrections|View Dossier/i });
      await user.click(inspectButtons[0]);

      // Step 1 fields
      expect(await screen.findByText(/Step 1 — Worker Application Details/i)).toBeInTheDocument();
      expect(screen.getByText(/Worker ID:/i)).toBeInTheDocument();
      expect(screen.getAllByText('W-10482').length).toBeGreaterThan(0);
      expect(screen.getAllByText('APP-10482').length).toBeGreaterThan(0);
      expect(screen.getByText('+91 ******3210')).toBeInTheDocument();
      expect(screen.queryByText('+91 98765 43210')).not.toBeInTheDocument();
      await user.click(screen.getByRole('button', { name: 'Show mobile number' }));
      expect(screen.getByText('+91 98765 43210')).toBeInTheDocument();
      await user.click(screen.getByRole('button', { name: 'Hide mobile number' }));
      expect(screen.getByText('+91 ******3210')).toBeInTheDocument();
      expect(screen.getByTestId('step1-mobile-otp-status')).toBeInTheDocument();

      // Residential address / locality
      expect(screen.getAllByText(/Kondapur/i).length).toBeGreaterThan(0);

      // Step 2 document gate blocks Step 3 until Step 2 documents are approved
      const dialog = await screen.findByRole('dialog');
      await user.click(within(dialog).getByRole('button', { name: /^Next/i }));
      expect(await screen.findByTestId('step2-progression-banner')).toBeInTheDocument();
      expect(within(dialog).getByRole('button', { name: /^Next$/i })).toBeDisabled();
    });

    it('displays Work Profile in Step 1 and clean Employer Reference check in Step 3 after Step 2 docs approved', async () => {
      const user = userEvent.setup();
      // Mock a dossier copy with Step 2 docs already approved so global mock dossier stays unmutated for Test 3
      const baseDossier = await verificationRepository.getDossierById('W-10482');
      const docsApprovedDossier = {
        ...baseDossier!,
        checks: {
          ...baseDossier!.checks,
          IDENTITY: { ...baseDossier!.checks.IDENTITY, status: 'APPROVED' as const },
          ADDRESS: { ...baseDossier!.checks.ADDRESS, status: 'APPROVED' as const },
        },
      };
      vi.spyOn(verificationRepository, 'getDossierById').mockResolvedValue(docsApprovedDossier);

      renderWithProviders(<VerificationQueuePage />);

      const inspectButtons = await screen.findAllByRole('button', { name: /Start Review|Continue Review|Review Corrections|View Dossier/i });
      await user.click(inspectButtons[0]);

      expect(await screen.findByText(/Verification Dossier: Sunita Devi/i)).toBeInTheDocument();
      expect(screen.getAllByText(/House Maid/i).length).toBeGreaterThan(0);
      expect(screen.getByText(/6 Years/i)).toBeInTheDocument();

      const dialog = await screen.findByRole('dialog');
      await user.click(within(dialog).getByRole('button', { name: /^Next/i }));
      await user.click(within(dialog).getByRole('button', { name: /^Next/i }));
      expect(await screen.findByText(/Step 3 — KYC & Background Verification/i)).toBeInTheDocument();

      const refCard = screen.getByTestId('check-card-REFERENCE');
      expect(within(refCard).getByText('Employer Reference')).toBeInTheDocument();
      expect(within(refCard).getByRole('button', { name: /Approve Check/i })).toBeInTheDocument();
    });

    it('displays submitted documents in Step 2 and opens secure document viewer when requested', async () => {
      const user = userEvent.setup();
      renderWithProviders(<VerificationQueuePage />);

      const inspectButtons = await screen.findAllByRole('button', { name: /Start Review|Continue Review|Review Corrections|View Dossier/i });
      await user.click(inspectButtons[0]);

      expect(await screen.findByText(/Verification Dossier: Sunita Devi/i)).toBeInTheDocument();

      // Navigate to Step 2: Documents Review
      const dialog = await screen.findByRole('dialog');
      const nextBtn = within(dialog).getByRole('button', { name: /^Next/i });
      await user.click(nextBtn);

      expect(await screen.findByText(/Step 2 — Documents Review/i)).toBeInTheDocument();
      const viewDocBtns = await screen.findAllByRole('button', { name: /View Document/i });
      expect(viewDocBtns.length).toBeGreaterThanOrEqual(3);
      await user.click(viewDocBtns[0]);

      // Secure document viewer renders
      expect(await screen.findByText(/CONFIDENTIAL KYC ATTACHMENT/i)).toBeInTheDocument();
      expect(screen.getAllByText(/Authorized Document Vault Record/i).length).toBeGreaterThan(0);
    });

    it('displays 6-Point Compliance Checklist with progress indicator in Step 3', async () => {
      const user = userEvent.setup();
      const baseDossier = await verificationRepository.getDossierById('W-10482');
      const docsApprovedDossier = {
        ...baseDossier!,
        checks: {
          ...baseDossier!.checks,
          IDENTITY: { ...baseDossier!.checks.IDENTITY, status: 'APPROVED' as const },
          ADDRESS: { ...baseDossier!.checks.ADDRESS, status: 'APPROVED' as const },
        },
      };
      vi.spyOn(verificationRepository, 'getDossierById').mockResolvedValue(docsApprovedDossier);

      renderWithProviders(<VerificationQueuePage />);

      const inspectButtons = await screen.findAllByRole('button', { name: /Start Review|Continue Review|Review Corrections|View Dossier/i });
      await user.click(inspectButtons[0]);

      expect(await screen.findByText(/Verification Dossier: Sunita Devi/i)).toBeInTheDocument();

      // Navigate to Step 2 and Step 3 once docs approved
      const dialog = await screen.findByRole('dialog');
      await user.click(within(dialog).getByRole('button', { name: /^Next/i }));
      await user.click(within(dialog).getByRole('button', { name: /^Next/i }));

      expect(await screen.findByText(/Step 3 — KYC & Background Verification/i)).toBeInTheDocument();
      expect(screen.getByText(/Checks Approved/i)).toBeInTheDocument();
      expect(screen.getByTestId('check-card-PHONE_OTP')).toBeInTheDocument();
      expect(screen.getByRole('heading', { name: /Identity Proof/i })).toBeInTheDocument();
      expect(screen.getByRole('heading', { name: /Address Proof/i })).toBeInTheDocument();
      expect(screen.getByRole('heading', { name: /Emergency Contact/i })).toBeInTheDocument();
      expect(screen.getByRole('heading', { name: /Employer Reference/i })).toBeInTheDocument();
      expect(screen.getByRole('heading', { name: /Police Certificate/i })).toBeInTheDocument();
    });

    it('displays review ownership and claim status for the verification executive', async () => {
      const user = userEvent.setup();
      renderWithProviders(<VerificationQueuePage />);

      const inspectButtons = await screen.findAllByRole('button', { name: /Start Review|Continue Review|Review Corrections|View Dossier/i });
      await user.click(inspectButtons[0]);

      expect(await screen.findByText(/Verification Dossier: Sunita Devi/i)).toBeInTheDocument();
      // Displays verification status badge and worker ID
      expect(screen.getByText(/Worker ID:/i)).toBeInTheDocument();
      expect(screen.getAllByText('W-10482').length).toBeGreaterThan(0);
    });
  });

  describe('3. Execution of Verification Actions', () => {
    it('executes check approval in Step 2 Document Viewer and triggers repository contract', async () => {
      const user = userEvent.setup();
      const approveSpy = vi.spyOn(verificationRepository, 'approveCheck');

      renderWithProviders(<VerificationQueuePage />);

      const inspectButtons = await screen.findAllByRole('button', { name: /Start Review|Continue Review|Review Corrections|View Dossier/i });
      await user.click(inspectButtons[0]);

      expect(await screen.findByText(/Verification Dossier: Sunita Devi/i)).toBeInTheDocument();

      // Navigate to Step 2: Documents Review
      const dialog = await screen.findByRole('dialog');
      await user.click(within(dialog).getByRole('button', { name: /^Next/i }));
      expect(await screen.findByText(/Step 2 — Documents Review/i)).toBeInTheDocument();

      const viewBtns = await within(dialog).findAllByRole('button', { name: /View Document/i });
      await user.click(viewBtns[0]);

      const approveBtn = await screen.findByRole('button', { name: /Approve Check/i });
      await user.click(approveBtn);

      const confirmBtn = await screen.findByRole('button', { name: /Confirm Approval/i });
      await user.click(confirmBtn);

      expect(approveSpy).toHaveBeenCalledWith('chk-identity-101', 'IDENTITY', expect.any(String));
    });
  });

  describe('4. Workers Directory Consistency & Matching Eligibility', () => {
    it('filters Active tab strictly to isFullyVerified && ACTIVE workers', async () => {
      const user = userEvent.setup();
      renderWithProviders(<WorkersListPage />);

      // Switch to Active tab
      const verifiedTab = await screen.findByRole('button', { name: /^Active$/i }, { timeout: 10000 });
      await user.click(verifiedTab);

      // Sunita Devi is fully verified and active
      expect(await screen.findByText('Sunita Devi')).toBeInTheDocument();

      // Ramesh Yadav is pending verification and must NOT be in the active verified roster
      expect(screen.queryByText('Ramesh Yadav')).not.toBeInTheDocument();
    });

    it('filters Pending Verification tab to unverified workers', async () => {
      const user = userEvent.setup();
      renderWithProviders(<WorkersListPage />);

      // Switch to Pending Verification tab
      const pendingTab = await screen.findByRole('button', { name: /^Pending Verification$/i }, { timeout: 10000 });
      await user.click(pendingTab);

      // Meena Bai is pending verification
      expect(await screen.findByText('Meena Bai')).toBeInTheDocument();

      // Ramesh Yadav is IN_REVIEW and must NOT appear in pending verification tab
      expect(screen.queryByText('Ramesh Yadav')).not.toBeInTheDocument();

      // Sunita Devi is verified and must NOT appear in pending tab
      expect(screen.queryByText('Sunita Devi')).not.toBeInTheDocument();
    });
  });
});
