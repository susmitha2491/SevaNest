import { describe, it, expect, vi, beforeEach } from 'vitest';
import { render, screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { MemoryRouter } from 'react-router-dom';
import { WorkerVerificationReviewModal } from '../features/verification/presentation/WorkerVerificationReviewModal';
import { RealVerificationRepository, verificationRepository } from '../features/verification/data/verificationRepository';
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
    it('rejects empty, whitespace-only, numeric-only, repeated digits/chars, punctuation-only, short (<10), repetitive, and >500-char inputs', () => {
      expect(validateEmployerReferenceCallNotes('')).toMatch(/required/i);
      expect(validateEmployerReferenceCallNotes('    \t \n   ')).toMatch(/required/i);

      expect(validateEmployerReferenceCallNotes('12345678901234567890')).toMatch(/numeric-only|repetitive/i);
      expect(validateEmployerReferenceCallNotes('111111111111111')).toMatch(/numeric-only|repetitive/i);
      expect(validateEmployerReferenceCallNotes('1234 5678 9999')).toMatch(/numeric-only|repetitive/i);
      expect(validateEmployerReferenceCallNotes('1234134444444444444444444444444444')).toMatch(/numeric-only|repetitive/i);

      expect(validateEmployerReferenceCallNotes('!!!!!!!!!!!!')).toMatch(/numeric-only|repetitive/i);
      expect(validateEmployerReferenceCallNotes('.....')).toMatch(/numeric-only|repetitive/i);
      expect(validateEmployerReferenceCallNotes('!@#$%^&*')).toMatch(/numeric-only|repetitive/i);
      expect(validateEmployerReferenceCallNotes('1234 !@#')).toMatch(/numeric-only|repetitive/i);

      expect(validateEmployerReferenceCallNotes('aaaaaaaaaaaa')).toMatch(/repetitive/i);
      expect(validateEmployerReferenceCallNotes('xxxxxxxxxx')).toMatch(/repetitive/i);
      expect(validateEmployerReferenceCallNotes('testtesttest')).toMatch(/repetitive/i);
      expect(validateEmployerReferenceCallNotes('ok ok ok ok')).toMatch(/repetitive/i);

      expect(validateEmployerReferenceCallNotes('abcd')).toMatch(/at least 10 meaningful characters/i);
      expect(validateEmployerReferenceCallNotes('ok fine')).toMatch(/at least 10 meaningful characters/i);
      expect(validateEmployerReferenceCallNotes('Call done.')).toMatch(/at least 10 meaningful characters/i);

      const overLimit = `${'Spoke with previous employer regarding verified service record. '.repeat(10)}`;
      expect(overLimit.trim().length).toBeGreaterThan(500);
      expect(validateEmployerReferenceCallNotes(overLimit)).toMatch(/cannot exceed 500 characters/i);
    });

    it('accepts genuine descriptive verification notes including boundary 10–500 chars, dates, names, and numbers', () => {
      expect(
        validateEmployerReferenceCallNotes('Called the previous employer and confirmed the worker\'s employment history.')
      ).toBeNull();
      expect(
        validateEmployerReferenceCallNotes('Employer confirmed that the worker worked as a domestic helper for two years.')
      ).toBeNull();
      expect(
        validateEmployerReferenceCallNotes('The previous employer confirmed satisfactory work performance.')
      ).toBeNull();
      expect(
        validateEmployerReferenceCallNotes('Called Mrs. Kapoor on 9811122334; 3 years cook experience confirmed.')
      ).toBeNull();
      // Exact 10 meaningful characters boundary
      expect(validateEmployerReferenceCallNotes('Verified ok')).toBeNull();
      // Exact 500 characters boundary
      const exact500 = `${'Spoke with employer Mrs. Rao confirming 3 yrs reliable work experience. '.repeat(7)}Confirm.`.slice(0, 500);
      expect(exact500.length).toBe(500);
      expect(validateEmployerReferenceCallNotes(exact500)).toBeNull();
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
      { label: 'numeric-only input', value: '12345678901234567890' },
      { label: 'repeated digits spam', value: '111111111111111' },
      { label: 'repeated letter spam', value: 'aaaaaaaaaaaa' },
      { label: 'repeated word spam', value: 'testtesttest' },
      { label: 'ok ok ok spam', value: 'ok ok ok ok' },
      { label: 'punctuation-only input', value: '!!!!!!!!!!!!' },
      { label: 'under 10 meaningful characters', value: 'Verified' },
    ])('disables Confirm Approval and shows real-time inline validation for $label', async ({ value }) => {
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
      const confirmBtn = screen.getByRole('button', { name: /Confirm Approval/i });

      // Empty on open -> Confirm Approval is disabled immediately
      expect(confirmBtn).toBeDisabled();
      expect(screen.getByTestId('call-notes-char-counter')).toHaveTextContent('0/500');

      if (value) {
        await user.type(input, value);
      } else {
        await user.click(input);
        await user.tab();
      }

      const inlineError = await screen.findByTestId('call-notes-validation-error');
      const counter = screen.getByTestId('call-notes-char-counter');
      expect(inlineError).toBeInTheDocument();
      expect(input.nextElementSibling).toBe(inlineError);
      expect(input).toHaveAttribute('aria-invalid', 'true');
      expect(input).toHaveStyle({
        border: '1px solid #dc2626',
        backgroundColor: '#fef2f2',
      });
      expect(inlineError).toHaveStyle({ color: '#dc2626' });
      expect(counter).toHaveStyle({ color: '#dc2626' });
      expect(confirmBtn).toBeDisabled();
      expect(claimSpy).not.toHaveBeenCalled();
      expect(addNoteSpy).not.toHaveBeenCalled();
      expect(approveSpy).not.toHaveBeenCalled();
      expect(screen.queryByText(/Check marked as verified & approved/i)).not.toBeInTheDocument();
    });

    it('prevents entering or pasting content beyond 500 characters and highlights counter in red at 500/500', async () => {
      const user = userEvent.setup();
      const dossier = createDossier('REFERENCE');
      vi.spyOn(verificationRepository, 'getDossierById').mockResolvedValue(dossier);

      renderModal(dossier);
      const dialog = await screen.findByRole('dialog');
      await user.click(within(dialog).getByTestId('step-bubble-3'));

      const refCard = await screen.findByTestId('check-card-REFERENCE');
      await user.click(within(refCard).getByRole('button', { name: /Approve Check/i }));

      const input = await screen.findByTestId('verification-call-notes-input');
      const counter = screen.getByTestId('call-notes-char-counter');
      expect(input).toHaveAttribute('maxLength', '500');
      expect(counter).toHaveStyle({ color: 'var(--color-text-muted)' });

      // Pasting invalid repeated spam triggers immediate red error styling while Confirm Approval remains disabled
      await user.click(input);
      await user.paste('1234567890123456');
      expect(await screen.findByTestId('call-notes-validation-error')).toHaveStyle({ color: '#dc2626' });
      expect(input).toHaveStyle({
        border: '1px solid #dc2626',
        backgroundColor: '#fef2f2',
      });
      expect(counter).toHaveStyle({ color: '#dc2626' });
      expect(screen.getByRole('button', { name: /Confirm Approval/i })).toBeDisabled();

      await user.clear(input);
      const exact500Notes = `${'Spoke with employer Mrs. Rao confirming reliable domestic service. '.repeat(8)}`.slice(0, 500);
      expect(exact500Notes.length).toBe(500);
      await user.click(input);
      await user.paste(`${exact500Notes} extra tail ignored`);

      expect((input as unknown as { value: string }).value.length).toBeLessThanOrEqual(500);
      expect(counter).toHaveTextContent('500/500');
      expect(counter).toHaveStyle({ color: '#dc2626' });
      expect(screen.queryByTestId('call-notes-validation-error')).not.toBeInTheDocument();
      expect(input).not.toHaveStyle({
        border: '1px solid #dc2626',
        backgroundColor: '#fef2f2',
      });
    });

    it('enforces call notes validation at the repository layer before reaching backend API', async () => {
      const repo = new RealVerificationRepository();
      await expect(repo.addCheckNote('chk-ref-1', '1234567890123456', 'CALL')).rejects.toThrow(/numeric-only/i);
      await expect(repo.addCheckNote('chk-ref-1', 'aaaaaaaaaaaa', 'CALL')).rejects.toThrow(/repetitive/i);
    });

    it('clears inline error when user corrects notes, trims/normalizes whitespace, enables Confirm Approval, and approves PREVIOUS_EMPLOYMENT cleanly once', async () => {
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
      const confirmBtn = screen.getByRole('button', { name: /Confirm Approval/i });

      await user.type(input, '111111111111');
      const errorMsg = await screen.findByTestId('call-notes-validation-error');
      const counter = screen.getByTestId('call-notes-char-counter');
      expect(errorMsg).toHaveStyle({ color: '#dc2626' });
      expect(input).toHaveAttribute('aria-invalid', 'true');
      expect(input).toHaveStyle({
        border: '1px solid #dc2626',
        backgroundColor: '#fef2f2',
      });
      expect(counter).toHaveStyle({ color: '#dc2626' });
      expect(confirmBtn).toBeDisabled();
      expect(approveSpy).not.toHaveBeenCalled();

      await user.clear(input);
      await user.type(input, '  Spoke   with   employer   regarding   employment   from   2022   to   2025.  ');
      expect(screen.queryByTestId('call-notes-validation-error')).not.toBeInTheDocument();
      expect(input).toHaveAttribute('aria-invalid', 'false');
      expect(input).not.toHaveStyle({
        border: '1px solid #dc2626',
        backgroundColor: '#fef2f2',
      });
      expect(confirmBtn).toBeEnabled();
      expect(counter).toHaveTextContent('59/500');
      expect(counter).toHaveStyle({ color: 'var(--color-text-muted)' });

      await user.click(confirmBtn);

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
      expect(screen.getByRole('button', { name: /Confirm Approval/i })).toBeDisabled();
      await user.type(screen.getByTestId('police-ref-number-input'), 'PCC-HYD-2026-009');
      await user.type(screen.getByTestId('police-expiry-date-input'), '2029-12-31');
      expect(screen.getByRole('button', { name: /Confirm Approval/i })).toBeEnabled();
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
