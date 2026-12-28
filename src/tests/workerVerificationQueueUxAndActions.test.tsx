import React from 'react';
import { describe, it, expect, vi, beforeEach } from 'vitest';
import { render, screen, waitFor, fireEvent, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { MemoryRouter } from 'react-router-dom';
import { VerificationQueuePage } from '../features/verification/presentation/VerificationQueuePage';
import { verificationRepository } from '../features/verification/data/verificationRepository';
import { useAuthStore } from '../core/auth/authStore';
import { PERMISSIONS } from '../core/rbac/permissions';
import { ConcurrencyConflictError, ServerFailureError } from '../core/errors/DomainError';
import { VerificationDossier, VerificationCheck, VerificationCheckType } from '../features/verification/domain/types';

function renderWithProviders(ui: React.ReactElement, initialRoute: string = '/verification') {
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

const mockQueueItems: VerificationDossier[] = [
  {
    id: 'VQ-101',
    checkId: 'chk-identity-101',
    applicationId: 'APP-10482',
    workerId: 'W-10482',
    workerName: 'Sunita Devi',
    category: 'House Maid',
    locality: 'Kondapur',
    experienceYears: 6,
    phoneMasked: '+91 98765 *****',
    submissionTime: '2026-10-15T07:15:00Z',
    status: 'PENDING_REVIEW',
    preCheckOtpVerified: true,
    checks: {
      IDENTITY: {
        id: 'chk-identity-101',
        type: 'IDENTITY',
        title: 'Identity Proof (Aadhaar)',
        status: 'PENDING',
        evaluationMethod: 'DOCUMENT_INSPECTION',
        documentMetadata: {
          documentId: 'doc-id-101',
          documentTypeName: 'Aadhaar Card',
          docNumberMasked: 'XXXX-XXXX-8921',
          nameOnDoc: 'Sunita Devi',
        },
      },
      ADDRESS: {
        id: 'chk-address-101',
        type: 'ADDRESS',
        title: 'Address Proof',
        status: 'PENDING',
        evaluationMethod: 'DOCUMENT_INSPECTION',
        documentMetadata: {
          documentId: 'doc-addr-101',
          documentTypeName: 'Electricity Bill',
          docNumberMasked: 'ELEC-HYD-49201',
          nameOnDoc: 'Sunita Devi',
        },
      },
      EMERGENCY_CONTACT: {
        id: 'chk-emergency-101',
        type: 'EMERGENCY_CONTACT',
        title: 'Emergency Contact Vetting',
        status: 'PENDING',
        evaluationMethod: 'TELEPHONIC_VETTING',
        contactDetails: {
          contactName: 'Rajesh Devi',
          relationshipOrRole: 'Spouse',
          phoneMasked: '+91 98450 *****',
        },
      },
      REFERENCE: {
        id: 'chk-reference-101',
        type: 'REFERENCE',
        title: 'Employer Reference',
        status: 'PENDING',
        evaluationMethod: 'TELEPHONIC_VETTING',
        contactDetails: {
          contactName: 'Mrs. S. Sharma',
          relationshipOrRole: 'Prior Employer',
          phoneMasked: '+91 99881 *****',
        },
      },
      POLICE_CLEARANCE: {
        id: 'chk-police-101',
        type: 'POLICE_CLEARANCE',
        title: 'Police Clearance',
        status: 'PENDING',
        evaluationMethod: 'CERTIFICATE_TRACKING',
        documentMetadata: {
          documentId: 'doc-pcc-101',
          documentTypeName: 'Police Clearance Certificate',
          docNumberMasked: 'PCC-CYB-2024-8891',
          nameOnDoc: 'Sunita Devi',
        },
      },
    } as unknown as Record<VerificationCheckType, VerificationCheck>,
  },
  {
    id: 'VQ-102',
    checkId: 'chk-identity-102',
    applicationId: 'APP-10483',
    workerId: 'W-10483',
    workerName: 'Ramesh Yadav',
    category: 'Driver',
    locality: 'Madhapur',
    experienceYears: 9,
    phoneMasked: '+91 98765 *****',
    submissionTime: '2026-10-15T08:30:00Z',
    status: 'IN_REVIEW',
    reviewerUserId: 'verif-exec-01',
    claimedAt: '2026-10-15T09:00:00Z',
    preCheckOtpVerified: true,
    checks: {
      IDENTITY: {
        id: 'chk-identity-102',
        type: 'IDENTITY',
        title: 'Identity Proof',
        status: 'IN_REVIEW',
        evaluationMethod: 'DOCUMENT_INSPECTION',
      },
    } as unknown as Record<VerificationCheckType, VerificationCheck>,
  },
  {
    id: 'VQ-103',
    checkId: 'chk-identity-103',
    applicationId: 'APP-10484',
    workerId: 'W-10484',
    workerName: 'Lakshmi Bai',
    category: 'Cook',
    locality: 'Gachibowli',
    experienceYears: 4,
    phoneMasked: '+91 98765 *****',
    submissionTime: '2026-10-15T09:45:00Z',
    status: 'REJECTED',
    preCheckOtpVerified: true,
    checks: {
      IDENTITY: {
        id: 'chk-identity-103',
        type: 'IDENTITY',
        title: 'Identity Proof',
        status: 'REJECTED',
        evaluationMethod: 'DOCUMENT_INSPECTION',
        rejectionCategory: 'BLURRY_IMAGE',
        rejectionRemarks: 'Document image was unreadable.',
      },
    } as unknown as Record<VerificationCheckType, VerificationCheck>,
  },
  {
    id: 'VQ-104',
    checkId: 'chk-identity-104',
    applicationId: 'APP-10485',
    workerId: 'W-10485',
    workerName: 'Priya Sharma',
    category: 'Babysitter',
    locality: 'Banjara Hills',
    experienceYears: 3,
    phoneMasked: '+91 98765 *****',
    submissionTime: '2026-10-15T10:15:00Z',
    status: 'RECHECK_DUE',
    preCheckOtpVerified: true,
    checks: {
      IDENTITY: {
        id: 'chk-identity-104',
        type: 'IDENTITY',
        title: 'Identity Proof',
        status: 'RECHECK_DUE',
        evaluationMethod: 'DOCUMENT_INSPECTION',
      },
    } as unknown as Record<VerificationCheckType, VerificationCheck>,
  },
  {
    id: 'VQ-105',
    checkId: 'chk-identity-105',
    applicationId: 'APP-10486',
    workerId: 'W-10486',
    workerName: 'Kavita Reddy',
    category: 'Elderly Care Helper',
    locality: 'Jubilee Hills',
    experienceYears: 8,
    phoneMasked: '+91 98765 *****',
    submissionTime: '2026-10-15T11:00:00Z',
    status: 'APPROVED',
    applicationStatus: 'ACTIVE',
    signedOffAt: '2026-10-16T10:00:00Z',
    activatedAt: '2026-10-16T10:05:00Z',
    preCheckOtpVerified: true,
    checks: {
      IDENTITY: {
        id: 'chk-identity-105',
        type: 'IDENTITY',
        title: 'Identity Proof',
        status: 'APPROVED',
        evaluationMethod: 'DOCUMENT_INSPECTION',
      },
      ADDRESS: {
        id: 'chk-address-105',
        type: 'ADDRESS',
        title: 'Address Proof',
        status: 'APPROVED',
        evaluationMethod: 'DOCUMENT_INSPECTION',
      },
      EMERGENCY_CONTACT: {
        id: 'chk-ec-105',
        type: 'EMERGENCY_CONTACT',
        title: 'Emergency Contact',
        status: 'APPROVED',
        evaluationMethod: 'TELEPHONIC_VETTING',
      },
      POLICE_CLEARANCE: {
        id: 'chk-pc-105',
        type: 'POLICE_CLEARANCE',
        title: 'Police Certificate',
        status: 'APPROVED',
        evaluationMethod: 'CERTIFICATE_TRACKING',
      },
    } as unknown as Record<VerificationCheckType, VerificationCheck>,
  },
];

describe('Worker Verification Queue UX & Actions Suite', () => {
  beforeEach(() => {
    vi.restoreAllMocks();
    useAuthStore.setState({
      user: {
        id: 'verif-exec-01',
        email: 'verification.executive@sevanest.example.com',
        name: 'Pooja Nair',
        role: 'VERIFICATION_EXECUTIVE',
        permissions: [
          PERMISSIONS.VERIFICATION_REVIEW,
          PERMISSIONS.VERIFICATION_DECIDE,
          PERMISSIONS.VERIFICATION_DOCUMENT_VIEW,
          PERMISSIONS.WORKER_VIEW,
        ],
      },
      accessToken: 'mock-token',
      refreshToken: 'mock-refresh',
      isAuthenticated: true,
    });

    vi.spyOn(verificationRepository, 'getVerificationQueue').mockResolvedValue({
      items: mockQueueItems,
      totalCount: mockQueueItems.length,
      page: 1,
      pageSize: 5,
      totalPages: 1,
    });

    vi.spyOn(verificationRepository, 'getDossierById').mockImplementation(async (workerId: string) => {
      const match = mockQueueItems.find((item) => item.workerId === workerId || item.id === workerId);
      return match || null;
    });
  });

  describe('1. Queue Row Isolation & Action Column Dossier Navigation', () => {
    it('does not open dossier on row cell click and keeps explicit Start Review action isolated', async () => {
      const user = userEvent.setup();
      renderWithProviders(<VerificationQueuePage />, '/verification');

      const sunitaCell = await screen.findByText('Sunita Devi');
      const sunitaRow = sunitaCell.closest('tr')!;
      expect(sunitaRow).toHaveClass('verification-queue-row');
      expect(sunitaRow).not.toHaveAttribute('role', 'button');
      expect(sunitaRow).not.toHaveAttribute('tabIndex');

      // Clicking informational cells does NOT open dossier
      await user.click(sunitaCell);
      expect(screen.queryByRole('dialog')).not.toBeInTheDocument();

      // Explicit Start Review opens Sunita Devi's dossier
      await user.click(sunitaRow.querySelector('button[aria-label="Start Review"]')!);

      expect(await screen.findByText(/Verification Dossier: Sunita Devi/i)).toBeInTheDocument();
      expect(screen.getByText(/Worker ID:/i)).toBeInTheDocument();
      expect(screen.getAllByText('W-10482').length).toBeGreaterThanOrEqual(1);
    });

    it('does not open dossier when pressing Enter or Space on non-interactive row cells', async () => {
      renderWithProviders(<VerificationQueuePage />, '/verification');

      const rameshCell = await screen.findByText('Ramesh Yadav');
      const rameshRow = rameshCell.closest('tr')!;

      fireEvent.keyDown(rameshRow, { key: 'Enter', code: 'Enter' });
      fireEvent.keyDown(rameshRow, { key: ' ', code: 'Space' });

      expect(screen.queryByText(/Verification Dossier: Ramesh Yadav/i)).not.toBeInTheDocument();
    });

    it('clicking Continue Review inside a row opens dossier cleanly once without parent row interference', async () => {
      const user = userEvent.setup();
      renderWithProviders(<VerificationQueuePage />, '/verification');

      expect(await screen.findByText('Ramesh Yadav')).toBeInTheDocument();
      await user.click(screen.getByRole('button', { name: /Continue Review \(Inspect Dossier\) for Ramesh Yadav/i }));

      expect(await screen.findAllByRole('dialog')).toHaveLength(1);
      expect(await screen.findByText(/Verification Dossier: Ramesh Yadav/i)).toBeInTheDocument();
    });

    it('passes correct worker ID to dossier repository when explicit Review Corrections action is clicked', async () => {
      const user = userEvent.setup();
      const getDossierSpy = vi.spyOn(verificationRepository, 'getDossierById');

      renderWithProviders(<VerificationQueuePage />, '/verification');

      expect(await screen.findByText('Lakshmi Bai')).toBeInTheDocument();
      const lakshmiBtn = screen.getByRole('button', { name: /Review Corrections \(Inspect Dossier\) for Lakshmi Bai/i });

      await user.click(lakshmiBtn);

      await waitFor(() => {
        expect(getDossierSpy).toHaveBeenCalledWith('W-10484');
      });
      expect(await screen.findByText(/Verification Dossier: Lakshmi Bai/i)).toBeInTheDocument();
    });
  });

  describe('2. Status-Aware Action Column', () => {
    it('renders Start Review and does not render Inspect Dossier for PENDING_REVIEW worker', async () => {
      renderWithProviders(<VerificationQueuePage />, '/verification');

      expect(await screen.findByText('Sunita Devi')).toBeInTheDocument();

      // Start Review button is present for Pending review
      const startReviewBtn = screen.getByRole('button', { name: /Start Review/i });
      expect(startReviewBtn).toBeInTheDocument();
      expect(startReviewBtn).toBeEnabled();

      // Inspect Dossier button is removed from action column
      expect(screen.queryByRole('button', { name: /Inspect Dossier for Sunita Devi/i })).not.toBeInTheDocument();
    });

    it('executes backend claimCheck when Start Review is clicked and opens dossier non-optimistically', async () => {
      const user = userEvent.setup();
      const claimCheckSpy = vi.spyOn(verificationRepository, 'claimCheck').mockResolvedValueOnce();

      renderWithProviders(<VerificationQueuePage />, '/verification');

      expect(await screen.findByText('Sunita Devi')).toBeInTheDocument();
      const startReviewBtn = screen.getByRole('button', { name: /Start Review/i });

      await user.click(startReviewBtn);

      expect(claimCheckSpy).toHaveBeenCalledWith('chk-identity-101');
      expect(await screen.findByText(/Verification Dossier: Sunita Devi/i)).toBeInTheDocument();
    });

    it('renders Continue Review for IN_REVIEW worker and prevents duplicate review start', async () => {
      const user = userEvent.setup();
      renderWithProviders(<VerificationQueuePage />, '/verification');

      expect(await screen.findByText('Ramesh Yadav')).toBeInTheDocument();

      // Continue Review button is present
      const continueReviewBtn = screen.getByRole('button', { name: /Continue Review/i });
      expect(continueReviewBtn).toBeInTheDocument();

      // Start Review / Claim & Review button is NOT present for In Review row
      expect(screen.queryByRole('button', { name: /^Start Review for Ramesh Yadav$/i })).not.toBeInTheDocument();

      await user.click(continueReviewBtn);

      expect(await screen.findByText(/Verification Dossier: Ramesh Yadav/i)).toBeInTheDocument();
    });

    it('renders Review Corrections for REJECTED worker', async () => {
      const user = userEvent.setup();
      renderWithProviders(<VerificationQueuePage />, '/verification');

      expect(await screen.findByText('Lakshmi Bai')).toBeInTheDocument();

      const reviewCorrectionsBtn = screen.getByRole('button', { name: /Review Corrections/i });
      expect(reviewCorrectionsBtn).toBeInTheDocument();

      await user.click(reviewCorrectionsBtn);

      expect(await screen.findByText(/Verification Dossier: Lakshmi Bai/i)).toBeInTheDocument();
    });

    it('renders Review Re-Check for RECHECK_DUE worker', async () => {
      const user = userEvent.setup();
      renderWithProviders(<VerificationQueuePage />, '/verification');

      expect(await screen.findByText('Priya Sharma')).toBeInTheDocument();

      const reviewRecheckBtn = screen.getByRole('button', { name: /Review Re-Check/i });
      expect(reviewRecheckBtn).toBeInTheDocument();

      await user.click(reviewRecheckBtn);

      expect(await screen.findByText(/Verification Dossier: Priya Sharma/i)).toBeInTheDocument();
    });

    it('renders View Dossier for APPROVED worker in read-only mode', async () => {
      const user = userEvent.setup();
      renderWithProviders(<VerificationQueuePage />, '/verification');

      expect(await screen.findByText('Kavita Reddy')).toBeInTheDocument();

      const viewDossierBtn = screen.getByRole('button', { name: /View Dossier/i });
      expect(viewDossierBtn).toBeInTheDocument();

      await user.click(viewDossierBtn);

      // Dossier opens with read-only badge and read-only notice
      expect(await screen.findByText(/Verification Dossier: Kavita Reddy/i)).toBeInTheDocument();
      expect(screen.getByText(/Verification Approved & Complete — Dossier is in Read-Only Mode/i)).toBeInTheDocument();

      // Mutating decisions (Approve/Reject check buttons) are NOT rendered for approved dossier
      expect(screen.queryByRole('button', { name: /Approve Check/i })).not.toBeInTheDocument();
      expect(screen.queryByRole('button', { name: /Reject Check/i })).not.toBeInTheDocument();
    });

    it('respects RBAC permissions: hides Start Review when user lacks verification.decide permission', async () => {
      useAuthStore.setState({
        user: {
          id: 'ops-admin-01',
          email: 'operations.admin@sevanest.example.com',
          name: 'Vikram Malhotra',
          role: 'OPERATIONS_ADMIN',
          permissions: [
            PERMISSIONS.VERIFICATION_REVIEW,
            PERMISSIONS.WORKER_VIEW,
          ],
        },
        accessToken: 'token',
        refreshToken: 'ref',
        isAuthenticated: true,
      });

      renderWithProviders(<VerificationQueuePage />, '/verification');

      expect(await screen.findByText('Sunita Devi')).toBeInTheDocument();

      // Operations Admin without canDecide has NO Start Review button, and gets explicit read-only View Dossier control instead
      expect(screen.queryByRole('button', { name: /Start Review/i })).not.toBeInTheDocument();
      expect(screen.queryByRole('button', { name: /Inspect Dossier for Sunita Devi/i })).not.toBeInTheDocument();
      expect(screen.getByRole('button', { name: /View Dossier \(read-only mode\) for Sunita Devi/i })).toBeInTheDocument();
    });
  });

  describe('3. Error Handling and Stale Review Conflicts', () => {
    it('gracefully opens dossier when check is already in review (409 conflict)', async () => {
      const user = userEvent.setup();
      vi.spyOn(verificationRepository, 'claimCheck').mockRejectedValueOnce(
        new ConcurrencyConflictError('Check is already assigned to another reviewer.')
      );

      renderWithProviders(<VerificationQueuePage />, '/verification');

      expect(await screen.findByText('Sunita Devi')).toBeInTheDocument();
      const startReviewBtn = screen.getByRole('button', { name: /Start Review/i });

      await user.click(startReviewBtn);

      // Dossier opens so Verification Executive can proceed with review
      expect(await screen.findByText(/Verification Dossier: Sunita Devi/i)).toBeInTheDocument();
    });

    it('displays clear error alert when claimCheck fails with server failure', async () => {
      const user = userEvent.setup();
      vi.spyOn(verificationRepository, 'claimCheck').mockRejectedValueOnce(
        new ServerFailureError('Internal review service error.')
      );

      renderWithProviders(<VerificationQueuePage />, '/verification');

      expect(await screen.findByText('Sunita Devi')).toBeInTheDocument();
      const startReviewBtn = screen.getByRole('button', { name: /Start Review/i });

      await user.click(startReviewBtn);

      // Clear error alert displayed
      expect(await screen.findByText('Internal review service error.')).toBeInTheDocument();
      expect(screen.queryByText(/Verification Dossier: Sunita Devi/i)).not.toBeInTheDocument();
    });
  });

  describe('4. Centered Worker Verification Dossier Modal', () => {
    it('1. clicking explicit Start Review action opens the centered modal with dialog semantics', async () => {
      const user = userEvent.setup();
      renderWithProviders(<VerificationQueuePage />, '/verification');

      expect(await screen.findByText('Sunita Devi')).toBeInTheDocument();
      expect(screen.queryByRole('dialog')).not.toBeInTheDocument();

      await user.click(screen.getByRole('button', { name: /^Start Review$/i }));

      const dialog = await screen.findByRole('dialog');
      expect(dialog).toBeInTheDocument();
      expect(dialog).toHaveAttribute('aria-modal', 'true');
      expect(dialog).toHaveClass('verification-dossier-modal-backdrop');

      const modalContent = dialog.querySelector('.verification-dossier-modal-content');
      expect(modalContent).toBeInTheDocument();
    });

    it('2. clicking explicit Continue Review action opens the same centered modal', async () => {
      const user = userEvent.setup();
      renderWithProviders(<VerificationQueuePage />, '/verification');

      expect(await screen.findByText('Ramesh Yadav')).toBeInTheDocument();
      await user.click(screen.getByRole('button', { name: /Continue Review \(Inspect Dossier\) for Ramesh Yadav/i }));

      const dialog = await screen.findByRole('dialog');
      expect(dialog).toBeInTheDocument();
      expect(await screen.findByText(/Verification Dossier: Ramesh Yadav/i)).toBeInTheDocument();
    });

    it('3. displays the correct worker details inside the modal header and body', async () => {
      const user = userEvent.setup();
      renderWithProviders(<VerificationQueuePage />, '/verification');

      expect(await screen.findByText('Ramesh Yadav')).toBeInTheDocument();
      const continueBtn = screen.getByRole('button', { name: /Continue Review \(Inspect Dossier\) for Ramesh Yadav/i });
      await user.click(continueBtn);

      expect(await screen.findByRole('dialog')).toBeInTheDocument();
      expect(screen.getByText(/Verification Dossier: Ramesh Yadav/i)).toBeInTheDocument();
      expect(screen.getAllByText(/Driver/i).length).toBeGreaterThanOrEqual(1);
      expect(screen.getAllByText(/Madhapur/i).length).toBeGreaterThanOrEqual(1);
      expect(screen.getAllByText('W-10483').length).toBeGreaterThanOrEqual(1);
    });

    it('4. ensures the dossier no longer renders beside the queue table (full-width queue, no split grid)', async () => {
      renderWithProviders(<VerificationQueuePage />, '/verification');

      expect(await screen.findByText('Sunita Devi')).toBeInTheDocument();

      // Check that the empty placeholder "No Worker Dossier Selected" is completely gone
      expect(screen.queryByText(/No Worker Dossier Selected/i)).not.toBeInTheDocument();
      expect(screen.queryByText(/launch the split-screen document/i)).not.toBeInTheDocument();

      // Queue table directory wrapper exists without 2-column split-screen grid
      const queueTable = screen.getByRole('table');
      expect(queueTable).toBeInTheDocument();
    });

    it('5. clicking the close button closes the modal and removes the dialog', async () => {
      const user = userEvent.setup();
      renderWithProviders(<VerificationQueuePage />, '/verification');

      expect(await screen.findByText('Sunita Devi')).toBeInTheDocument();
      await user.click(screen.getByRole('button', { name: /^Start Review$/i }));

      expect(await screen.findByRole('dialog')).toBeInTheDocument();

      const closeBtn = screen.getByRole('button', { name: /Close dossier view/i });
      await user.click(closeBtn);

      await waitFor(() => {
        expect(screen.queryByRole('dialog')).not.toBeInTheDocument();
      });
    });

    it('6. pressing Escape key closes the modal', async () => {
      const user = userEvent.setup();
      renderWithProviders(<VerificationQueuePage />, '/verification');

      expect(await screen.findByText('Sunita Devi')).toBeInTheDocument();
      await user.click(screen.getByRole('button', { name: /^Start Review$/i }));

      expect(await screen.findByRole('dialog')).toBeInTheDocument();

      fireEvent.keyDown(window, { key: 'Escape', code: 'Escape' });

      await waitFor(() => {
        expect(screen.queryByRole('dialog')).not.toBeInTheDocument();
      });
    });

    it('7. clicking inside the modal does not close it, but clicking backdrop closes it', async () => {
      const user = userEvent.setup();
      renderWithProviders(<VerificationQueuePage />, '/verification');

      expect(await screen.findByText('Sunita Devi')).toBeInTheDocument();
      await user.click(screen.getByRole('button', { name: /^Start Review$/i }));

      const dialog = await screen.findByRole('dialog');
      const modalContent = dialog.querySelector('.verification-dossier-modal-content');
      expect(modalContent).toBeInTheDocument();

      // Click inside modal content
      await user.click(modalContent!);
      expect(screen.getByRole('dialog')).toBeInTheDocument();

      // Click backdrop directly
      fireEvent.click(dialog);
      await waitFor(() => {
        expect(screen.queryByRole('dialog')).not.toBeInTheDocument();
      });
    });

    it('8. disables background scrolling while modal is open and restores it when closed', async () => {
      const user = userEvent.setup();
      renderWithProviders(<VerificationQueuePage />, '/verification');

      expect(document.body.style.overflow).not.toBe('hidden');

      expect(await screen.findByText('Sunita Devi')).toBeInTheDocument();
      await user.click(screen.getByRole('button', { name: /^Start Review$/i }));

      expect(await screen.findByRole('dialog')).toBeInTheDocument();
      expect(document.body.style.overflow).toBe('hidden');

      const closeBtn = screen.getByRole('button', { name: /Close dossier view/i });
      await user.click(closeBtn);

      await waitFor(() => {
        expect(screen.queryByRole('dialog')).not.toBeInTheDocument();
      });
      expect(document.body.style.overflow).toBe('');
    });

    it('9. preserves queue filters and pagination when modal is closed', async () => {
      const user = userEvent.setup();
      renderWithProviders(<VerificationQueuePage />, '/verification');

      expect(await screen.findByText('Sunita Devi')).toBeInTheDocument();

      // Filter by Cook category
      const categoryCombobox = screen.getByRole('combobox', { name: /Filter by category/i });
      await user.click(categoryCombobox);
      await user.click(await screen.findByRole('option', { name: 'Cook' }));

      // Open Lakshmi Bai dossier via Review Corrections action
      const reviewCorrectionsBtn = await screen.findByRole('button', { name: /Review Corrections/i });
      await user.click(reviewCorrectionsBtn);

      expect(await screen.findByRole('dialog')).toBeInTheDocument();

      // Close modal
      const closeBtn = screen.getByRole('button', { name: /Close dossier view/i });
      await user.click(closeBtn);

      await waitFor(() => {
        expect(screen.queryByRole('dialog')).not.toBeInTheDocument();
      });

      // Assert category filter is still 'Cook'
      expect(categoryCombobox).toHaveTextContent('Cook');
    });

    it('10. status-aware actions and RBAC restrictions remain unchanged with modal presentation', async () => {
      renderWithProviders(<VerificationQueuePage />, '/verification');

      expect(await screen.findByText('Sunita Devi')).toBeInTheDocument();
      expect(screen.getByRole('button', { name: /Start Review/i })).toBeInTheDocument();
      expect(screen.getByRole('button', { name: /Continue Review/i })).toBeInTheDocument();
      expect(screen.getByRole('button', { name: /Review Corrections/i })).toBeInTheDocument();
      expect(screen.getByRole('button', { name: /View Dossier/i })).toBeInTheDocument();
    });

    it('11. Continue Review opens the dossier without automatically claiming a review, and clicking a pending row does not claim', async () => {
      const user = userEvent.setup();
      const claimCheckSpy = vi.spyOn(verificationRepository, 'claimCheck');

      renderWithProviders(<VerificationQueuePage />, '/verification');

      const sunitaCell = await screen.findByText('Sunita Devi');
      await user.click(sunitaCell);
      expect(screen.queryByRole('dialog')).not.toBeInTheDocument();
      expect(claimCheckSpy).not.toHaveBeenCalled();

      await user.click(screen.getByRole('button', { name: /Continue Review \(Inspect Dossier\) for Ramesh Yadav/i }));

      expect(await screen.findByRole('dialog')).toBeInTheDocument();
      expect(screen.getByText(/Verification Dossier: Ramesh Yadav/i)).toBeInTheDocument();

      // claimCheck must NOT be called automatically
      expect(claimCheckSpy).not.toHaveBeenCalled();
    });

    it('12. redesigned dossier displays step-by-step wizard workflow with Application Details, Documents, and KYC Checks', async () => {
      const user = userEvent.setup();
      // Provide dossier with Step 2 docs approved so Step 3 KYC & Background Verification unlocks
      const baseDossier = await verificationRepository.getDossierById('W-10482');
      vi.spyOn(verificationRepository, 'getDossierById').mockResolvedValue({
        ...baseDossier!,
        checks: {
          ...baseDossier!.checks,
          IDENTITY: { ...baseDossier!.checks.IDENTITY, status: 'APPROVED' as const },
          ADDRESS: { ...baseDossier!.checks.ADDRESS, status: 'APPROVED' as const },
        },
      });

      renderWithProviders(<VerificationQueuePage />, '/verification');

      expect(await screen.findByText('Sunita Devi')).toBeInTheDocument();
      await user.click(screen.getByRole('button', { name: /^Start Review$/i }));

      const dialog = await screen.findByRole('dialog');

      // Step 1: Worker Application Details
      expect(screen.getByText(/Step 1 — Worker Application Details/i)).toBeInTheDocument();
      expect(screen.getAllByText('W-10482').length).toBeGreaterThan(0);

      const nextBtn1 = within(dialog).getByRole('button', { name: /^Next/i });
      await user.click(nextBtn1);
      expect(await screen.findByText(/Step 2 — Documents Review/i)).toBeInTheDocument();

      // Navigate to Step 3: KYC & Background Verification
      const nextBtn2 = within(dialog).getByRole('button', { name: /^Next/i });
      await user.click(nextBtn2);
      expect(await screen.findByText(/Step 3 — KYC & Background Verification/i)).toBeInTheDocument();

      // Operational checks rendered in simplified Step 3
      expect(screen.getAllByText('Identity Proof').length).toBeGreaterThan(0);
      expect(screen.getAllByText('Address Proof').length).toBeGreaterThan(0);
      expect(screen.getAllByText('Emergency Contact').length).toBeGreaterThan(0);
      expect(screen.getAllByText('Employer Reference').length).toBeGreaterThan(0);
      expect(screen.getAllByText('Police Certificate').length).toBeGreaterThan(0);
    });
  });
});
