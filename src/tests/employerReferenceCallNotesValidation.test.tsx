import { describe, it, expect, vi, beforeEach } from 'vitest';
import { render, screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { MemoryRouter } from 'react-router-dom';
import { WorkerVerificationReviewModal } from '../features/verification/presentation/WorkerVerificationReviewModal';
import { verificationRepository } from '../features/verification/data/verificationRepository';
import {
  normalizeEmployerReferenceCallNotes,
  validateEmployerReferenceCallNotes,
} from '../features/verification/domain/recheckHelper';
import { VerificationCheck, VerificationCheckType, VerificationDossier } from '../features/verification/domain/types';
import { useAuthStore } from '../core/auth/authStore';
import { PERMISSIONS } from '../core/rbac/permissions';

function renderModal(dossier: VerificationDossier) {
  const queryClient = new QueryClient({
    defaultOptions: {
      queries: { retry: false, gcTime: 0 },
      mutations: { retry: false },
    },
  });

  return render(
    <QueryClientProvider client={queryClient}>
      <MemoryRouter>
        <WorkerVerificationReviewModal
          dossierId={dossier.workerId}
          initialDossier={dossier}
          onClose={vi.fn()}
        />
      </MemoryRouter>
    </QueryClientProvider>
  );
}

function createDossier(refCheckType: VerificationCheckType = 'REFERENCE'): VerificationDossier {
  const checks: Record<string, VerificationCheck> = {
    IDENTITY: {
      id: 'chk-id-emp',
      checkId: 'chk-id-emp',
      type: 'IDENTITY',
      title: 'Identity Proof',
      status: 'APPROVED',
      required: true,
      evaluationMethod: 'DOCUMENT_INSPECTION',
      documentMetadata: {
        documentId: 'doc-id-emp',
        documentTypeName: 'Aadhaar Card',
        mimeType: 'image/png',
        reviewable: true,
        available: true,
      },
    },
    ADDRESS: {
      id: 'chk-addr-emp',
      checkId: 'chk-addr-emp',
      type: 'ADDRESS',
      title: 'Address Proof',
      status: 'APPROVED',
      required: true,
      evaluationMethod: 'DOCUMENT_INSPECTION',
      documentMetadata: {
        documentId: 'doc-addr-emp',
        documentTypeName: 'Utility Bill',
        mimeType: 'application/pdf',
        reviewable: true,
        available: true,
      },
    },
    EMERGENCY_CONTACT: {
      id: 'chk-ec-emp',
      checkId: 'chk-ec-emp',
      type: 'EMERGENCY_CONTACT',
      title: 'Emergency Contact',
      status: 'APPROVED',
      required: true,
      evaluationMethod: 'TELEPHONIC_VETTING',
      contactDetails: {
        contactName: 'Ramesh Rao',
        relationshipOrRole: 'Brother',
        phoneMasked: '+91 98111 22233',
      },
    },
    REFERENCE: {
      id: 'chk-ref-emp',
      checkId: 'chk-ref-emp',
      type: refCheckType,
      title: 'Employer Reference',
      status: 'IN_REVIEW',
      required: true,
      reviewerUserId: 've-emp-01',
      claimedAt: '2026-12-01T10:00:00Z',
      evaluationMethod: 'TELEPHONIC_VETTING',
      contactDetails: {
        contactName: 'Mrs. Kapoor',
        relationshipOrRole: 'Previous Employer',
        phoneMasked: '+91 98111 *****',
      },
    },
    POLICE_CLEARANCE: {
      id: 'chk-pcc-emp',
      checkId: 'chk-pcc-emp',
      type: 'POLICE_CLEARANCE',
      title: 'Police Certificate',
      status: 'IN_REVIEW',
      required: true,
      reviewerUserId: 've-emp-01',
      claimedAt: '2026-12-01T10:00:00Z',
      evaluationMethod: 'CERTIFICATE_TRACKING',
    },
  };

  return {
    id: 'W-EMP-01',
    workerId: 'W-EMP-01',
    applicationId: 'APP-EMP-01',
    workerName: 'Meena Kumari',
    category: 'House Cook',
    locality: 'Madhapur, Hyderabad',
    experienceYears: 5,
    phone: '+91 98765 43210',
    phoneMasked: '+91 98765 *****',
    submissionTime: '2026-12-01T09:00:00Z',
    status: 'IN_REVIEW',
    applicationStatus: 'UNDER_REVIEW',
    preCheckOtpVerified: true,
    requiredChecks: ['IDENTITY', 'ADDRESS', 'EMERGENCY_CONTACT', 'REFERENCE', 'POLICE_CLEARANCE'],
    submittedDocuments: [],
    checks: checks as VerificationDossier['checks'],
    rejectionHistory: [],
    reconsiderationHistory: [],
    approvalHistory: [],
  };
}

describe('Employer Reference Call Outcome / Call Notes Validation', () => {
  beforeEach(() => {
    vi.restoreAllMocks();
    useAuthStore.setState({
      user: {
        id: 've-emp-01',
        name: 'Verification Executive',
        email: 'verifier@sevanest.internal',
        role: 'VERIFICATION_EXECUTIVE',
        permissions: [
          PERMISSIONS.WORKER_VIEW,
          PERMISSIONS.VERIFICATION_REVIEW,
          PERMISSIONS.VERIFICATION_DECIDE,
          PERMISSIONS.VERIFICATION_DOCUMENT_VIEW,
        ],
      },
      isAuthenticated: true,
      accessToken: 'test-token',
    });
  });

  describe('validateEmployerReferenceCallNotes & normalizeEmployerReferenceCallNotes', () => {
    it('rejects empty, whitespace-only, numeric-only, punctuation-only, short, repetitive, and >1000-char inputs', () => {
      expect(validateEmployerReferenceCallNotes('')).toMatch(/call notes are required/i);
      expect(validateEmployerReferenceCallNotes('    \t \n   ')).toMatch(/call notes are required/i);

      expect(validateEmployerReferenceCallNotes('1111111111')).toMatch(/not only numbers|numeric-only/i);
      expect(validateEmployerReferenceCallNotes('12345')).toMatch(/not only numbers|numeric-only/i);

      expect(validateEmployerReferenceCallNotes('.....')).toMatch(/meaningful/i);
      expect(validateEmployerReferenceCallNotes('!@#$%^&*')).toMatch(/meaningful/i);
      expect(validateEmployerReferenceCallNotes('1234 !@#')).toMatch(/not only numbers|meaningful/i);

      expect(validateEmployerReferenceCallNotes('aaaaaaaaaa')).toMatch(/repetitive|repeated characters/i);
      expect(validateEmployerReferenceCallNotes('xxxxxxxxxx')).toMatch(/repetitive|repeated characters/i);
      expect(validateEmployerReferenceCallNotes('testtesttest')).toMatch(/repetitive|repeated characters/i);
      expect(validateEmployerReferenceCallNotes('ok ok ok')).toMatch(/repetitive|repeated characters/i);

      expect(validateEmployerReferenceCallNotes('abcd')).toMatch(/at least 5 characters/i);
      expect(validateEmployerReferenceCallNotes('a   b   c')).toMatch(/at least 5 characters/i);

      const overLimit = `${'Spoke with previous employer regarding verified service record. '.repeat(20)}`;
      expect(overLimit.trim().length).toBeGreaterThan(1000);
      expect(validateEmployerReferenceCallNotes(overLimit)).toMatch(/cannot exceed 1000 characters/i);
    });

    it('accepts genuine descriptive verification notes including dates, names, and numbers', () => {
      expect(
        validateEmployerReferenceCallNotes('Spoke with employer regarding employment from 2022 to 2025.')
      ).toBeNull();
      expect(
        validateEmployerReferenceCallNotes("Employer confirmed the worker's previous employment.")
      ).toBeNull();
      expect(
        validateEmployerReferenceCallNotes(
          'Called the employer twice; identity and employment details confirmed.'
        )
      ).toBeNull();
      expect(
        validateEmployerReferenceCallNotes('Called Mrs. Kapoor on 9811122334; 3 years cook experience confirmed.')
      ).toBeNull();
    });

    it('trims leading/trailing whitespace and collapses excessive internal spaces while keeping single newlines', () => {
      expect(
        normalizeEmployerReferenceCallNotes('   Spoke   with    employer   on   2025-05-01.\n\n\nConfirmed   conduct.   ')
      ).toBe('Spoke with employer on 2025-05-01.\n\nConfirmed conduct.');
    });
  });

  describe('WorkerVerificationReviewModal Employer Reference approval workflow', () => {
    it.each([
      { label: 'empty input', value: '' },
      { label: 'whitespace-only input', value: '     ' },
      { label: 'numeric-only input', value: '12345' },
      { label: 'repeated letter spam', value: 'aaaaaaaaaa' },
      { label: 'repeated word spam', value: 'testtesttest' },
      { label: 'ok ok ok spam', value: 'ok ok ok' },
      { label: 'punctuation-only input', value: '.....' },
      { label: 'under 5 meaningful characters', value: 'abcd' },
    ])('blocks approval and shows inline validation error below field for $label', async ({ value }) => {
      const user = userEvent.setup();
      const dossier = createDossier('REFERENCE');
      vi.spyOn(verificationRepository, 'getDossierById').mockResolvedValue(dossier);
      const claimSpy = vi.spyOn(verificationRepository, 'claimCheck').mockResolvedValue(undefined);
      const addNoteSpy = vi.spyOn(verificationRepository, 'addCheckNote').mockResolvedValue(undefined);
      const approveSpy = vi.spyOn(verificationRepository, 'approveCheck').mockResolvedValue(undefined);

      renderModal(dossier);
      const dialog = await screen.findByRole('dialog');
      await user.click(within(dialog).getByTestId('step-bubble-3'));

      const refCard = await screen.findByTestId('check-card-REFERENCE');
      await user.click(within(refCard).getByRole('button', { name: /Approve Check/i }));

      const input = await screen.findByTestId('verification-call-notes-input');
      if (value) {
        await user.type(input, value);
      }

      await user.click(screen.getByRole('button', { name: /Confirm Approval/i }));

      const inlineError = await screen.findByTestId('call-notes-validation-error');
      expect(inlineError).toBeInTheDocument();
      expect(inlineError.textContent?.trim().length).toBeGreaterThan(0);
      expect(input).toHaveAttribute('aria-invalid', 'true');
      expect(input).toHaveValue(value);
      expect(claimSpy).not.toHaveBeenCalled();
      expect(addNoteSpy).not.toHaveBeenCalled();
      expect(approveSpy).not.toHaveBeenCalled();
      expect(screen.queryByText(/Check marked as verified & approved/i)).not.toBeInTheDocument();
    });

    it('rejects notes exceeding 1000 characters via inline validation without silent truncation', async () => {
      const user = userEvent.setup();
      const dossier = createDossier('REFERENCE');
      vi.spyOn(verificationRepository, 'getDossierById').mockResolvedValue(dossier);
      const addNoteSpy = vi.spyOn(verificationRepository, 'addCheckNote').mockResolvedValue(undefined);
      const approveSpy = vi.spyOn(verificationRepository, 'approveCheck').mockResolvedValue(undefined);

      renderModal(dossier);
      const dialog = await screen.findByRole('dialog');
      await user.click(within(dialog).getByTestId('step-bubble-3'));

      const refCard = await screen.findByTestId('check-card-REFERENCE');
      await user.click(within(refCard).getByRole('button', { name: /Approve Check/i }));

      const input = await screen.findByTestId('verification-call-notes-input');
      const longNotes = 'Employer verified candidate reliability, punctuality, and household cooking skills over three years. '.repeat(11);
      await user.click(input);
      await user.paste(longNotes);
      expect(input).toHaveValue(longNotes);

      await user.click(screen.getByRole('button', { name: /Confirm Approval/i }));

      expect(await screen.findByTestId('call-notes-validation-error')).toHaveTextContent(/cannot exceed 1000 characters/i);
      expect(addNoteSpy).not.toHaveBeenCalled();
      expect(approveSpy).not.toHaveBeenCalled();
    });

    it('clears inline error when user corrects notes, trims/normalizes whitespace, and approves PREVIOUS_EMPLOYMENT cleanly once', async () => {
      const user = userEvent.setup();
      const dossier = createDossier('PREVIOUS_EMPLOYMENT' as VerificationCheckType);
      vi.spyOn(verificationRepository, 'getDossierById').mockResolvedValue(dossier);
      const addNoteSpy = vi.spyOn(verificationRepository, 'addCheckNote').mockResolvedValue(undefined);
      const approveSpy = vi.spyOn(verificationRepository, 'approveCheck').mockResolvedValue(undefined);

      renderModal(dossier);
      const dialog = await screen.findByRole('dialog');
      await user.click(within(dialog).getByTestId('step-bubble-3'));

      const refCard = await screen.findByTestId('check-card-PREVIOUS_EMPLOYMENT');
      await user.click(within(refCard).getByRole('button', { name: /Approve Check/i }));

      const input = await screen.findByTestId('verification-call-notes-input');
      await user.type(input, '11111');
      await user.click(screen.getByRole('button', { name: /Confirm Approval/i }));
      expect(await screen.findByTestId('call-notes-validation-error')).toBeInTheDocument();
      expect(approveSpy).not.toHaveBeenCalled();

      await user.clear(input);
      await user.type(input, '  Spoke   with   employer   regarding   employment   from   2022   to   2025.  ');
      expect(screen.queryByTestId('call-notes-validation-error')).not.toBeInTheDocument();

      await user.click(screen.getByRole('button', { name: /Confirm Approval/i }));

      await waitFor(() => {
        expect(addNoteSpy).toHaveBeenCalledTimes(1);
        expect(addNoteSpy).toHaveBeenCalledWith(
          'chk-ref-emp',
          'Spoke with employer regarding employment from 2022 to 2025.',
          'CALL'
        );
        expect(approveSpy).toHaveBeenCalledTimes(1);
        expect(approveSpy).toHaveBeenCalledWith(
          'chk-ref-emp',
          'PREVIOUS_EMPLOYMENT',
          'Spoke with employer regarding employment from 2022 to 2025.'
        );
      });
    });

    it('keeps Police Certificate manual approval independent without requiring call notes', async () => {
      const user = userEvent.setup();
      const dossier = createDossier('REFERENCE');
      vi.spyOn(verificationRepository, 'getDossierById').mockResolvedValue(dossier);
      const updateDocSpy = vi.spyOn(verificationRepository, 'updateDocumentDetails').mockResolvedValue(undefined);
      const approveSpy = vi.spyOn(verificationRepository, 'approveCheck').mockResolvedValue(undefined);

      renderModal(dossier);
      const dialog = await screen.findByRole('dialog');
      await user.click(within(dialog).getByTestId('step-bubble-3'));

      const pccCard = await screen.findByTestId('check-card-POLICE_CLEARANCE');
      await user.click(within(pccCard).getByRole('button', { name: /Approve Check/i }));

      expect(screen.queryByTestId('verification-call-notes-input')).not.toBeInTheDocument();
      await user.type(screen.getByTestId('police-ref-number-input'), 'PCC-HYD-2026-009');
      await user.type(screen.getByTestId('police-expiry-date-input'), '2029-12-31');
      await user.click(screen.getByRole('button', { name: /Confirm Approval/i }));

      await waitFor(() => {
        expect(updateDocSpy).toHaveBeenCalledWith('chk-pcc-emp', {
          documentNumber: 'PCC-HYD-2026-009',
          expiresOn: '2029-12-31',
        });
        expect(approveSpy).toHaveBeenCalledWith(
          'chk-pcc-emp',
          'POLICE_CLEARANCE',
          'Verified authentic by Verification Executive',
          {
            referenceNumber: 'PCC-HYD-2026-009',
            documentNumber: 'PCC-HYD-2026-009',
            expiresOn: '2029-12-31',
            recheckAt: '2029-12-31',
          }
        );
      });
    });
  });
});
