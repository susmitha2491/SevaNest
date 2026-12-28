import { describe, it, expect, beforeEach } from 'vitest';
import { render, screen, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import React from 'react';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { MemoryRouter } from 'react-router-dom';
import { VerificationQueuePage } from '../features/verification/presentation/VerificationQueuePage';
import { verificationRepository } from '../features/verification/data/verificationRepository';
import { useAuthStore } from '../core/auth/authStore';
import { PERMISSIONS } from '../core/rbac/permissions';

const repoWithDossiers = verificationRepository as unknown as { dossiers?: unknown[] };
const initialDossiersSnapshot = repoWithDossiers.dossiers
  ? JSON.stringify(repoWithDossiers.dossiers)
  : null;

function renderWithProviders(ui: React.ReactElement) {
  const testQueryClient = new QueryClient({
    defaultOptions: {
      queries: { retry: false, gcTime: 0 },
    },
  });

  return render(
    <QueryClientProvider client={testQueryClient}>
      <MemoryRouter>{ui}</MemoryRouter>
    </QueryClientProvider>
  );
}

describe('Worker Verification & Trust Workstation', () => {
  beforeEach(() => {
    if (initialDossiersSnapshot && repoWithDossiers.dossiers) {
      repoWithDossiers.dossiers = JSON.parse(initialDossiersSnapshot);
    }
    useAuthStore.setState({
      user: {
        id: 'STAFF-VE-01',
        name: 'Verification Officer',
        email: 've@sevanest.local',
        role: 'VERIFICATION_EXECUTIVE',
        permissions: [
          PERMISSIONS.DASHBOARD_VIEW,
          PERMISSIONS.VERIFICATION_REVIEW,
          PERMISSIONS.VERIFICATION_DECIDE,
          PERMISSIONS.DOCUMENTS_VIEW_RESTRICTED,
          PERMISSIONS.WORKERS_VIEW,
          PERMISSIONS.WORKER_REJECT,
        ],
      },
      isAuthenticated: true,
    });
  });

  it('renders the verification queue with filter controls and ordered dossiers', async () => {
    renderWithProviders(<VerificationQueuePage />);

    expect(
      await screen.findByRole('heading', { name: /Worker Verification & Trust Operations/i })
    ).toBeInTheDocument();

    expect(screen.getByPlaceholderText(/Search by worker name, ID, locality/i)).toBeInTheDocument();
    const statusSelect = screen.getByTestId('verification-status-filter');
    expect(statusSelect).toHaveValue('ALL');
    expect(screen.getByLabelText(/Filter by category/i, { selector: 'select' })).toBeInTheDocument();

    // Verify worker items in queue table
    expect(await screen.findByText('Sunita Devi')).toBeInTheDocument();
    expect(screen.getByText(/W-10482/i)).toBeInTheDocument();
  });

  it('opens redesigned verification review modal when dossier row is clicked', async () => {
    const user = userEvent.setup();
    renderWithProviders(<VerificationQueuePage />);

    const inspectButtons = await screen.findAllByRole('button', { name: /Start Review|Continue Review|Review Corrections|View Dossier/i });
    expect(inspectButtons.length).toBeGreaterThan(0);
    await user.click(inspectButtons[0]);

    // Check dossier header
    expect(await screen.findByText(/Verification Dossier: Sunita Devi/i)).toBeInTheDocument();

    // Check Step 1: Worker Application Details
    expect(screen.getByRole('heading', { name: /Step 1 — Worker Application Details/i })).toBeInTheDocument();
    expect(screen.getAllByText('Sunita Devi').length).toBeGreaterThan(0);
    expect(screen.getAllByText('W-10482').length).toBeGreaterThan(0);

    const dialog = screen.getByRole('dialog');

    // Navigate to Step 2: Documents Review
    const nextBtn1 = within(dialog).getByRole('button', { name: /^Next/i });
    await user.click(nextBtn1);
    expect(await screen.findByText(/Step 2 — Documents Review/i)).toBeInTheDocument();

    // Check document viewer authorized container on explicit View Document click
    const viewDocBtn = (await screen.findAllByRole('button', { name: /View Document/i }))[0];
    await user.click(viewDocBtn);
    expect(await screen.findByText(/CONFIDENTIAL KYC ATTACHMENT/i)).toBeInTheDocument();
    expect(screen.getByText(/Authorized Document Vault Record • Watermarked for Confidential Inspection/i)).toBeInTheDocument();

    // Close preview overlay and verify Step 2 progression banner blocks Next while docs unapproved
    const closePreviewBtn = screen.getByRole('button', { name: /Close document preview/i });
    await user.click(closePreviewBtn);

    expect(await screen.findByTestId('step2-progression-banner')).toBeInTheDocument();
    expect(within(dialog).getByRole('button', { name: /^Next/i })).toBeDisabled();
  });

  it('allows reviewing emergency contact check with Approve action in Step 3 without individual Reject buttons when Step 2 docs approved', async () => {
    const user = userEvent.setup();
    renderWithProviders(<VerificationQueuePage />);

    const inspectButtons = await screen.findAllByRole('button', { name: /Start Review|Continue Review|Review Corrections|View Dossier/i });
    await user.click(inspectButtons[0]);

    const dialog = await screen.findByRole('dialog');

    // Approve each submitted document in Step 2 (Identity & Address) so Step 3 unlocks
    await user.click(within(dialog).getByRole('button', { name: /^Next/i }));
    expect(await screen.findByText(/Step 2 — Documents Review/i)).toBeInTheDocument();
    const step2DocButtons = await within(dialog).findAllByRole('button', { name: /View Document/i });
    for (let i = 0; i < step2DocButtons.length; i++) {
      const currentButtons = await within(dialog).findAllByRole('button', { name: /View Document/i });
      await user.click(currentButtons[i]);
      const approveInPreview = screen.queryByRole('button', { name: /Approve Check/i });
      if (approveInPreview) {
        await user.click(approveInPreview);
        await user.click(await screen.findByRole('button', { name: /Confirm Approval/i }));
      }
      await user.click(screen.getByRole('button', { name: /Close document preview/i }));
    }

    // Advance to Step 3 (KYC & Background Verification)
    await user.click(within(dialog).getByRole('button', { name: /^Next/i }));
    expect(await screen.findByText(/Step 3 — KYC & Background Verification/i)).toBeInTheDocument();

    // Mobile OTP + all operational checks visible cleanly without individual Reject buttons
    expect(screen.getByTestId('check-card-PHONE_OTP')).toBeInTheDocument();
    const ecCard = screen.getByTestId('check-card-EMERGENCY_CONTACT');
    expect(within(ecCard).getByText('Emergency Contact')).toBeInTheDocument();
    expect(within(ecCard).getByRole('button', { name: /Approve Check/i })).toBeInTheDocument();
    expect(within(ecCard).queryByRole('button', { name: /Reject Check/i })).not.toBeInTheDocument();
    expect(screen.queryByText(/Rajesh Devi/i)).not.toBeInTheDocument();
  });

  it('approves an individual verification check in Step 2 or Step 3', async () => {
    const user = userEvent.setup();
    renderWithProviders(<VerificationQueuePage />);

    const inspectButtons = await screen.findAllByRole('button', { name: /Start Review|Continue Review|Review Corrections|View Dossier/i });
    await user.click(inspectButtons[0]);

    const dialog = await screen.findByRole('dialog');

    // Step 2 documents review: inspect a document and advance to Step 3 when docs approved
    await user.click(within(dialog).getByRole('button', { name: /^Next/i }));
    expect(await screen.findByText(/Step 2 — Documents Review/i)).toBeInTheDocument();

    const step2DocButtons = await within(dialog).findAllByRole('button', { name: /View Document/i });
    for (let i = 0; i < step2DocButtons.length; i++) {
      const currentButtons = await within(dialog).findAllByRole('button', { name: /View Document/i });
      await user.click(currentButtons[i]);
      const approveInPreview = screen.queryByRole('button', { name: /Approve Check/i });
      if (approveInPreview) {
        await user.click(approveInPreview);
        await user.click(await screen.findByRole('button', { name: /Confirm Approval/i }));
      }
      await user.click(screen.getByRole('button', { name: /Close document preview/i }));
    }

    await user.click(within(dialog).getByRole('button', { name: /^Next/i }));
    expect(await screen.findByText(/Step 3 — KYC & Background Verification/i)).toBeInTheDocument();

    const approveButtons = await within(dialog).findAllByRole('button', { name: /Approve Check/i });
    expect(approveButtons.length).toBeGreaterThan(0);
    await user.click(approveButtons[0]);
    const confirmButton = await screen.findByRole('button', { name: /Confirm Approval/i });
    await user.click(confirmButton);
  });

  it('opens reject application dialog from dossier footer requiring category selection and mandatory operational remarks', async () => {
    const user = userEvent.setup();
    renderWithProviders(<VerificationQueuePage />);

    const inspectButtons = await screen.findAllByRole('button', { name: /Start Review|Continue Review|Review Corrections|View Dossier/i });
    await user.click(inspectButtons[0]);

    const dialog = await screen.findByRole('dialog');

    // Navigate to Step 2 and verify no individual check Reject buttons outside Document Previewer
    await user.click(within(dialog).getByTestId('step-bubble-2'));
    expect(await screen.findByText(/Step 2 — Documents Review/i)).toBeInTheDocument();
    expect(within(dialog).queryByRole('button', { name: /Reject Check/i })).not.toBeInTheDocument();
    // Footer Reject button appears on Step 2 only after a check has been rejected
    expect(within(dialog).queryByTestId('footer-reject-application-btn')).not.toBeInTheDocument();

    const viewBtns = await within(dialog).findAllByRole('button', { name: /View Document/i });
    await user.click(viewBtns[0]);
    await user.click(await screen.findByRole('button', { name: /^Reject$/i }));
    await user.type(await screen.findByPlaceholderText(/Enter mandatory operational remarks/i), 'Document image unreadable and blurred.');
    await user.click(screen.getByRole('checkbox'));
    await user.click(screen.getByRole('button', { name: /Confirm Rejection/i }));
    await user.click(screen.getByRole('button', { name: /Close document preview/i }));

    // Footer Reject button opens application-level rejection dialog
    const footerRejectBtn = await within(dialog).findByTestId('footer-reject-application-btn');
    await user.click(footerRejectBtn);

    // Verify ConfirmDialog opens with category selection
    expect(await screen.findByText(/Reject Application:/i)).toBeInTheDocument();
    expect(screen.getByText(/Rejection Reason Code \/ Category/i)).toBeInTheDocument();
    expect(screen.getByPlaceholderText(/Enter mandatory rejection remarks \/ rationale/i)).toBeInTheDocument();

    // Confirm button is disabled until category + remarks + checkbox are completed
    const confirmBtn = screen.getByRole('button', { name: /Confirm Reject Application/i });
    expect(confirmBtn).toBeDisabled();

    await user.selectOptions(screen.getByTestId('reject-app-reason-category-select'), 'BLURRY_IMAGE');

    // Enter remarks
    const remarksInput = screen.getByPlaceholderText(/Enter mandatory rejection remarks \/ rationale/i);
    await user.type(remarksInput, 'Document image is blurred and unreadable.');

    // Confirm checkbox for destructive action
    const checkbox = screen.getByRole('checkbox');
    await user.click(checkbox);

    expect(confirmBtn).toBeEnabled();
  });

  it('displays NoAccessView when user lacks verification.review permission', async () => {
    useAuthStore.setState({
      user: {
        id: 'STAFF-SUPPORT',
        name: 'Support Exec',
        email: 'support@sevanest.local',
        role: 'SUPPORT_EXECUTIVE',
        permissions: [PERMISSIONS.DASHBOARD_VIEW, PERMISSIONS.SUPPORT_VIEW],
      },
      isAuthenticated: true,
    });

    renderWithProviders(<VerificationQueuePage />);

    expect(await screen.findByText(/Access Restricted/i)).toBeInTheDocument();
    expect(screen.getByText(/verification\.review/i)).toBeInTheDocument();
  });
});
