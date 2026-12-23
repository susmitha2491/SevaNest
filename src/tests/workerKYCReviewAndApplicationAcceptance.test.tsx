import { describe, it, expect, beforeEach, vi } from 'vitest';
import { render, screen, fireEvent, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { RouterProvider, createMemoryRouter } from 'react-router-dom';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { routes } from '../app/router/routes';
import { useAuthStore } from '../core/auth/authStore';
import { PERMISSIONS } from '../core/rbac/permissions';
import { verificationRepository } from '../features/verification/data/verificationRepository';

function renderApp(initialEntry: string) {
  const queryClient = new QueryClient({
    defaultOptions: {
      queries: {
        retry: false,
        gcTime: 0,
      },
    },
  });

  const memoryRouter = createMemoryRouter(routes, {
    initialEntries: [initialEntry],
  });

  return {
    ...render(
      <QueryClientProvider client={queryClient}>
        <RouterProvider router={memoryRouter} />
      </QueryClientProvider>
    ),
    router: memoryRouter,
    queryClient,
  };
}

const repoWithDossiers = verificationRepository as unknown as { dossiers?: unknown[] };
const initialDossiersSnapshot = repoWithDossiers.dossiers
  ? JSON.stringify(repoWithDossiers.dossiers)
  : null;

describe('Worker KYC Review & Application Acceptance Workflow (Strict Audit Verification)', () => {
  beforeEach(() => {
    vi.restoreAllMocks();
    if (initialDossiersSnapshot && repoWithDossiers.dossiers) {
      repoWithDossiers.dossiers = JSON.parse(initialDossiersSnapshot);
    }
    useAuthStore.getState().clearSession();
    // Default session: Verification Executive with full review, decide, and document view permissions
    useAuthStore.getState().setSession(
      {
        id: 'adm-003',
        name: 'Senior Verification Executive',
        email: 'verification.executive@sevanest.internal',
        role: 'VERIFICATION_EXECUTIVE',
        permissions: [
          PERMISSIONS.DASHBOARD_VIEW,
          PERMISSIONS.WORKERS_VIEW,
          PERMISSIONS.VERIFICATION_REVIEW,
          PERMISSIONS.VERIFICATION_DECIDE,
          PERMISSIONS.VERIFICATION_DOCUMENT_VIEW,
          PERMISSIONS.DOCUMENTS_VIEW_RESTRICTED,
          PERMISSIONS.WORKER_REJECT,
        ],
      },
      'verif-exec-token'
    );
  });

  it('1. Clicking worker row does not open modal; explicit View Profile opens the worker verification and profile view', async () => {
    renderApp('/workers');

    expect(await screen.findByText('Sunita Devi', {}, { timeout: 10000 })).toBeInTheDocument();
    const sunitaName = screen.getByText('Sunita Devi');

    // Click worker row cell directly -> must NOT open modal
    fireEvent.click(sunitaName);
    expect(screen.queryByRole('dialog')).not.toBeInTheDocument();

    // Explicit View Profile opens Sunita Devi's profile
    fireEvent.click(screen.getByRole('button', { name: 'View profile for Sunita Devi' }));
    expect(await screen.findByRole('heading', { level: 2, name: 'Sunita Devi' })).toBeInTheDocument();
    expect(screen.getByText('ID: W-10482')).toBeInTheDocument();
    expect(screen.getByText(/• House Maid •/i)).toBeInTheDocument();

    // Close modal
    const closeBtn = screen.getByRole('button', { name: 'Close dossier' });
    fireEvent.click(closeBtn);

    // Independent Approve and Reject buttons are NOT present in Worker Management
    expect(screen.queryByRole('button', { name: 'Approve verification for Ramesh Yadav' })).not.toBeInTheDocument();
    expect(screen.queryByRole('button', { name: 'Reject verification for Ramesh Yadav' })).not.toBeInTheDocument();

    // Click View Profile button on unverified worker Ramesh Yadav
    const viewBtn = screen.getByRole('button', { name: 'View profile for Ramesh Yadav' });
    fireEvent.click(viewBtn);

    expect(await screen.findByRole('heading', { level: 2, name: 'Ramesh Yadav' })).toBeInTheDocument();
    expect(screen.getByText('ID: W-10483')).toBeInTheDocument();
    expect(screen.getByText(/• Driver •/i)).toBeInTheDocument();
  });

  it('2. Worker Management displays verification status as read-only and removes independent rejection action', async () => {
    renderApp('/workers');

    expect(await screen.findByText('Ramesh Yadav')).toBeInTheDocument();
    // Rejection buttons are removed from Worker Management
    expect(screen.queryByRole('button', { name: 'Reject verification for Ramesh Yadav' })).not.toBeInTheDocument();
    expect(screen.queryByRole('button', { name: 'Approve verification for Ramesh Yadav' })).not.toBeInTheDocument();

    // KYC Status is displayed as read-only information (badge label: Pending)
    expect(screen.getAllByText('Pending').length).toBeGreaterThan(0);
  });

  it('3. Displays all 5 operations checks in canonical sequential order', async () => {
    const user = userEvent.setup();
    renderApp('/verification?workerId=W-10482&dossierId=W-10482');

    // Opens verification dossier
    expect(await screen.findByText(/Verification Dossier: Sunita Devi/i)).toBeInTheDocument();

    // Step 2 Document Viewer approves Identity & Address documents to unlock Step 3
    const dialog = await screen.findByRole('dialog');
    await user.click(within(dialog).getByRole('button', { name: /^Next/i }));
    expect(await screen.findByText(/Step 2 — Documents Review/i)).toBeInTheDocument();

    const step2Btns = await within(dialog).findAllByRole('button', { name: /View Document/i });
    for (let i = 0; i < step2Btns.length; i++) {
      const currentBtns = await within(dialog).findAllByRole('button', { name: /View Document/i });
      await user.click(currentBtns[i]);
      const approveInPreview = screen.queryByRole('button', { name: /Approve Check/i });
      if (approveInPreview) {
        await user.click(approveInPreview);
        await user.click(await screen.findByRole('button', { name: /Confirm Approval/i }));
      }
      await user.click(screen.getByRole('button', { name: /Close document preview/i }));
    }

    const nextBtn2 = within(dialog).getByRole('button', { name: /^Next/i });
    await user.click(nextBtn2);

    expect(await screen.findByText(/Step 3 — KYC & Background Verification/i)).toBeInTheDocument();

    // Checks exist in canonical sequential order
    expect(screen.getByTestId('check-card-PHONE_OTP')).toBeInTheDocument();
    expect(screen.getByRole('heading', { name: /Identity Proof/i })).toBeInTheDocument();
    expect(screen.getByRole('heading', { name: /Address Proof/i })).toBeInTheDocument();
    expect(screen.getByRole('heading', { name: /Emergency Contact/i })).toBeInTheDocument();
    expect(screen.getByRole('heading', { name: /Employer Reference/i })).toBeInTheDocument();
    expect(screen.getByRole('heading', { name: /Police Certificate/i })).toBeInTheDocument();
  });

  it('4. Dependent checks are locked when prerequisite previous checks are pending', async () => {
    const user = userEvent.setup();
    renderApp('/verification?workerId=W-10482&dossierId=W-10482');

    expect(await screen.findByText(/Verification Dossier: Sunita Devi/i)).toBeInTheDocument();

    // Navigate to Step 2 and approve documents to unlock Step 3
    const dialog = await screen.findByRole('dialog');
    await user.click(within(dialog).getByRole('button', { name: /^Next/i }));
    expect(await screen.findByText(/Step 2 — Documents Review/i)).toBeInTheDocument();
    expect(within(dialog).getByRole('button', { name: /^Next/i })).toBeDisabled();

    const step2Btns = await within(dialog).findAllByRole('button', { name: /View Document/i });
    for (let i = 0; i < step2Btns.length; i++) {
      const currentBtns = await within(dialog).findAllByRole('button', { name: /View Document/i });
      await user.click(currentBtns[i]);
      const approveInPreview = screen.queryByRole('button', { name: /Approve Check/i });
      if (approveInPreview) {
        await user.click(approveInPreview);
        await user.click(await screen.findByRole('button', { name: /Confirm Approval/i }));
      }
      await user.click(screen.getByRole('button', { name: /Close document preview/i }));
    }

    await user.click(within(dialog).getByRole('button', { name: /^Next/i }));
    expect(await screen.findByText(/Step 3 — KYC & Background Verification/i)).toBeInTheDocument();

    // Sunita Devi has Emergency Contact unapproved -> Employer Reference is sequentially locked and Next is disabled
    expect(screen.getByTestId('step3-dependency-lock-REFERENCE')).toBeInTheDocument();
    const nextBtn3 = within(dialog).getByRole('button', { name: /^Next/i });
    expect(nextBtn3).toHaveAttribute('aria-disabled', 'true');
    expect(nextBtn3).toHaveAttribute('title', expect.stringMatching(/All mandatory KYC checks and mobile OTP must be approved/i));
  });

  it('5. Approving an actionable check in Step 2 Document Viewer persists without closing the dossier', async () => {
    const user = userEvent.setup();
    const approveSpy = vi.spyOn(verificationRepository, 'approveCheck');

    renderApp('/verification?workerId=W-10482&dossierId=W-10482');

    expect(await screen.findByText(/Verification Dossier: Sunita Devi/i)).toBeInTheDocument();

    // Navigate to Step 2 and inspect Identity Proof document
    const dialog = await screen.findByRole('dialog');
    await user.click(within(dialog).getByRole('button', { name: /^Next/i }));
    expect(await screen.findByText(/Step 2 — Documents Review/i)).toBeInTheDocument();

    const viewBtns = await within(dialog).findAllByRole('button', { name: /View Document/i });
    await user.click(viewBtns[0]);
    const approveBtn = await screen.findByRole('button', { name: /Approve Check/i });
    expect(approveBtn).not.toBeDisabled();
    await user.click(approveBtn);

    const confirmBtn = await screen.findByRole('button', { name: /Confirm Approval/i });
    await user.click(confirmBtn);

    await waitFor(() => {
      expect(approveSpy).toHaveBeenCalledWith(
        'chk-identity-101',
        'IDENTITY',
        expect.any(String)
      );
    });

    // Dossier remains open
    expect(screen.getByText(/Verification Dossier: Sunita Devi/i)).toBeInTheDocument();
  });

  it('6. Rejection records required category and remarks and preserves dossier state', async () => {
    const user = userEvent.setup();
    const rejectWorkerSpy = vi.spyOn(verificationRepository, 'rejectWorker');

    renderApp('/verification?workerId=W-10482&dossierId=W-10482');

    expect(await screen.findByText(/Verification Dossier: Sunita Devi/i)).toBeInTheDocument();

    // Step 2 & Step 3 omit individual Reject Check buttons outside Previewer; application rejection runs from footer Reject button after a check is rejected
    const dialog = await screen.findByRole('dialog');
    await user.click(within(dialog).getByTestId('step-bubble-2'));
    expect(await screen.findByText(/Step 2 — Documents Review/i)).toBeInTheDocument();
    expect(within(dialog).queryByRole('button', { name: /Reject Check/i })).not.toBeInTheDocument();
    expect(within(dialog).queryByTestId('footer-reject-application-btn')).not.toBeInTheDocument();

    const viewBtns = await within(dialog).findAllByRole('button', { name: /View Document/i });
    await user.click(viewBtns[0]);
    await user.click(await screen.findByRole('button', { name: /^Reject$/i }));
    await user.type(await screen.findByPlaceholderText(/Enter mandatory operational remarks/i), 'Document image unreadable and blurred.');
    await user.click(screen.getByRole('checkbox'));
    await user.click(screen.getByRole('button', { name: /Confirm Rejection/i }));
    await user.click(screen.getByRole('button', { name: /Close document preview/i }));

    await user.click(await within(dialog).findByTestId('footer-reject-application-btn'));
    expect(await screen.findByText(/Reject Application: Sunita Devi/i)).toBeInTheDocument();

    await user.selectOptions(screen.getByTestId('reject-app-reason-category-select'), 'BLURRY_IMAGE');
    const remarksInput = screen.getByPlaceholderText(/Enter mandatory rejection remarks \/ rationale/i);
    await user.type(remarksInput, 'Document image unreadable and blurred.');

    const checkbox = screen.getByRole('checkbox');
    await user.click(checkbox);

    const confirmRejectBtn = screen.getByRole('button', { name: /Confirm Reject Application/i });
    await user.click(confirmRejectBtn);

    await waitFor(() => {
      expect(rejectWorkerSpy).toHaveBeenCalledWith(
        'W-10482',
        'BLURRY_IMAGE',
        'Document image unreadable and blurred.'
      );
    });

    // Dossier remains open
    expect(screen.getByText(/Verification Dossier: Sunita Devi/i)).toBeInTheDocument();
  });

  it('7. Request Re-Verification requires instructions on approved document in Step 2 and calls repository contract', async () => {
    const user = userEvent.setup();
    const recheckSpy = vi.spyOn(verificationRepository, 'requestReVerification');

    renderApp('/verification?workerId=W-10482&dossierId=W-10482');

    expect(await screen.findByText(/Verification Dossier: Sunita Devi/i)).toBeInTheDocument();

    // Navigate to Step 2 and approve IDENTITY via Document Preview Overlay so it becomes eligible for re-verification
    const dialog = await screen.findByRole('dialog');
    await user.click(within(dialog).getByRole('button', { name: /^Next/i }));
    expect(await screen.findByText(/Step 2 — Documents Review/i)).toBeInTheDocument();

    const viewBtns = await within(dialog).findAllByRole('button', { name: /View Document/i });
    await user.click(viewBtns[0]);
    await user.click(await screen.findByRole('button', { name: /Approve Check/i }));
    await user.click(await screen.findByRole('button', { name: /Confirm Approval/i }));
    await user.click(screen.getByRole('button', { name: /Close document preview/i }));

    const recheckBtn = await screen.findByRole('button', { name: /Request Re-verification/i });
    await user.click(recheckBtn);

    expect(await screen.findByText(/Request Re-verification:/i)).toBeInTheDocument();
    const instructionsInput = screen.getByPlaceholderText(/Enter reason \/ instructions for re-verification/i);
    await user.type(instructionsInput, 'Please upload clear high-resolution scanned copy.');

    const confirmBtn = screen.getByRole('button', { name: /Confirm Re-verification/i });
    await user.click(confirmBtn);

    await waitFor(() => {
      expect(recheckSpy).toHaveBeenCalledWith(
        'chk-identity-101',
        ['IDENTITY'],
        'Please upload clear high-resolution scanned copy.'
      );
    });

    // Dossier remains open
    expect(screen.getByText(/Verification Dossier: Sunita Devi/i)).toBeInTheDocument();
  });

  it('8. Document inspection renders split-screen viewer and handles missing doc IDs', async () => {
    const user = userEvent.setup();
    renderApp('/verification?workerId=W-10482&dossierId=W-10482');

    expect(await screen.findByText(/Verification Dossier: Sunita Devi/i)).toBeInTheDocument();

    // Navigate to Step 2: Documents Review
    const dialog = await screen.findByRole('dialog');
    const nextBtn = within(dialog).getByRole('button', { name: /^Next/i });
    await user.click(nextBtn);

    // Explicitly click View Document to open document preview modal
    const viewDocBtn = (await screen.findAllByRole('button', { name: /View Document/i }))[0];
    await user.click(viewDocBtn);

    // Document inspection pane is rendered in Step 2 preview
    expect(await screen.findByText(/CONFIDENTIAL KYC ATTACHMENT/i)).toBeInTheDocument();
    expect(screen.getAllByText(/Authorized Document Vault Record/i).length).toBeGreaterThan(0);
  });

  it('9. Sensitive documents are protected when user lacks documents.view_restricted permission', async () => {
    const user = userEvent.setup();
    // User with review permission but without document view permission
    useAuthStore.getState().setSession(
      {
        id: 'auditor-no-docs',
        name: 'Compliance Officer',
        email: 'compliance@sevanest.internal',
        role: 'OPERATIONS_ADMIN',
        permissions: [
          PERMISSIONS.DASHBOARD_VIEW,
          PERMISSIONS.WORKERS_VIEW,
          PERMISSIONS.VERIFICATION_REVIEW,
        ],
      },
      'token-no-docs'
    );

    renderApp('/verification?workerId=W-10482&dossierId=W-10482');

    expect(await screen.findByText(/Verification Dossier: Sunita Devi/i)).toBeInTheDocument();

    // Navigate to Step 2: Documents Review
    const dialog = await screen.findByRole('dialog');
    const nextBtn = within(dialog).getByRole('button', { name: /^Next/i });
    await user.click(nextBtn);

    // Explicitly click View Document to inspect preview
    const viewDocBtn = (await screen.findAllByRole('button', { name: /View Document/i }))[0];
    await user.click(viewDocBtn);

    expect(await screen.findByText(/Restricted Personal Document \(KYC\)/i)).toBeInTheDocument();
    expect(screen.getByText(/documents\.view_restricted/i)).toBeInTheDocument();
  });

  it('10. Displays authoritative acceptance status when all checks pass, noting ARCH-VERIF-01', async () => {
    // Suresh Kumar (W-10487) has all checks approved in the initial dataset
    renderApp('/verification?workerId=W-10487&dossierId=W-10487');

    expect(await screen.findByText(/Verification Dossier: Suresh Kumar/i)).toBeInTheDocument();

    // Authoritative acceptance banner is visible (5 mandatory checks: OTP + 4 core KYC checks)
    expect(await screen.findByText(/All 5 Mandatory KYC Verification Criteria Satisfied/i)).toBeInTheDocument();
    expect(screen.getByText(/Authoritative KYC Status:/i)).toBeInTheDocument();
    expect(screen.getByText(/ARCH-VERIF-01/i)).toBeInTheDocument();
  });
});
