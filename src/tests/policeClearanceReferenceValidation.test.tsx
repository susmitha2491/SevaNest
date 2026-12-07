import { describe, it, expect, vi, beforeEach } from 'vitest';
import { render, screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { MemoryRouter } from 'react-router-dom';
import { WorkerVerificationReviewModal } from '../features/verification/presentation/WorkerVerificationReviewModal';
import { RealVerificationRepository, verificationRepository } from '../features/verification/data/verificationRepository';
import {
  POLICE_CERTIFICATE_REF_MAX_LENGTH,
  POLICE_CERTIFICATE_REF_MIN_LENGTH,
  normalizePoliceClearanceReferenceNumber,
  validateEmployerReferenceCallNotes,
  validatePoliceClearanceReferenceNumber,
} from '../features/verification/domain/recheckHelper';
import { VerificationCheck, VerificationCheckType, VerificationDossier } from '../features/verification/domain/types';
import { useAuthStore } from '../core/auth/authStore';
import { PERMISSIONS } from '../core/rbac/permissions';
import { httpClient } from '../core/api/httpClient';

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

function createDossier(policeCheckType: VerificationCheckType = 'POLICE_CLEARANCE'): VerificationDossier {
  const checks: Record<string, VerificationCheck> = {
    IDENTITY: {
      id: 'chk-id-pcc',
      checkId: 'chk-id-pcc',
      type: 'IDENTITY',
      title: 'Identity Proof',
      status: 'APPROVED',
      required: true,
      evaluationMethod: 'DOCUMENT_INSPECTION',
      documentMetadata: {
        documentId: 'doc-id-pcc',
        documentTypeName: 'Aadhaar Card',
        mimeType: 'image/png',
        reviewable: true,
        available: true,
      },
    },
    ADDRESS: {
      id: 'chk-addr-pcc',
      checkId: 'chk-addr-pcc',
      type: 'ADDRESS',
      title: 'Address Proof',
      status: 'APPROVED',
      required: true,
      evaluationMethod: 'DOCUMENT_INSPECTION',
      documentMetadata: {
        documentId: 'doc-addr-pcc',
        documentTypeName: 'Utility Bill',
        mimeType: 'application/pdf',
        reviewable: true,
        available: true,
      },
    },
    EMERGENCY_CONTACT: {
      id: 'chk-ec-pcc',
      checkId: 'chk-ec-pcc',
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
      id: 'chk-ref-pcc',
      checkId: 'chk-ref-pcc',
      type: 'REFERENCE',
      title: 'Employer Reference',
      status: 'IN_REVIEW',
      required: true,
      reviewerUserId: 've-pcc-01',
      claimedAt: '2026-12-01T10:00:00Z',
      evaluationMethod: 'TELEPHONIC_VETTING',
      contactDetails: {
        contactName: 'Mrs. Kapoor',
        relationshipOrRole: 'Previous Employer',
        phoneMasked: '+91 98111 *****',
      },
    },
    POLICE_CLEARANCE: {
      id: 'chk-pcc-01',
      checkId: 'chk-pcc-01',
      type: policeCheckType,
      title: 'Police Certificate',
      status: 'IN_REVIEW',
      required: true,
      reviewerUserId: 've-pcc-01',
      claimedAt: '2026-12-01T10:00:00Z',
      evaluationMethod: 'CERTIFICATE_TRACKING',
    },
  };

  return {
    id: 'W-PCC-01',
    workerId: 'W-PCC-01',
    applicationId: 'APP-PCC-01',
    workerName: 'Suresh Reddy',
    category: 'Home Guard',
    locality: 'Gachibowli, Hyderabad',
    experienceYears: 6,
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

describe('Police Clearance / Criminal Declaration Certificate Reference Number Validation', () => {
  beforeEach(() => {
    vi.restoreAllMocks();
    useAuthStore.setState({
      user: {
        id: 've-pcc-01',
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

  describe('validatePoliceClearanceReferenceNumber & normalizePoliceClearanceReferenceNumber', () => {
    it('accepts valid alphanumeric, numeric station numbers, hyphen/slash refs, and 4-40 char boundaries', () => {
      expect(POLICE_CERTIFICATE_REF_MIN_LENGTH).toBe(4);
      expect(POLICE_CERTIFICATE_REF_MAX_LENGTH).toBe(40);

      expect(validatePoliceClearanceReferenceNumber('PCC-HYD-2026-4455')).toBeNull();
      expect(validatePoliceClearanceReferenceNumber('PCC/HYD/2026/0098')).toBeNull();
      expect(validatePoliceClearanceReferenceNumber('HYD2026987')).toBeNull();
      expect(validatePoliceClearanceReferenceNumber('2026045189')).toBeNull();
      expect(validatePoliceClearanceReferenceNumber('PC01')).toBeNull();

      const exact40 = 'PCC-HYD-CYBERABAD-2026-00987654321098765';
      expect(exact40.length).toBe(40);
      expect(validatePoliceClearanceReferenceNumber(exact40)).toBeNull();
    });

    it('rejects empty, whitespace-only, <4 chars, >40 chars, repeated digits/chars, repetitive patterns, punctuation-only, and masked placeholders', () => {
      expect(validatePoliceClearanceReferenceNumber('')).toMatch(/required/i);
      expect(validatePoliceClearanceReferenceNumber('    \t  ')).toMatch(/required/i);

      expect(validatePoliceClearanceReferenceNumber('A12')).toMatch(/at least 4 characters/i);
      expect(validatePoliceClearanceReferenceNumber('bhjg-7686 hkjbhjhg657 65v765v7656576576576575756867vb')).toMatch(/exceed 40 characters/i);

      expect(validatePoliceClearanceReferenceNumber('1111111111')).toMatch(/repeated characters|repetitive/i);
      expect(validatePoliceClearanceReferenceNumber('aaaaaaaaaa')).toMatch(/repeated characters|repetitive/i);
      expect(validatePoliceClearanceReferenceNumber('657657657657')).toMatch(/repeated characters|repetitive/i);
      expect(validatePoliceClearanceReferenceNumber('abcabcabc')).toMatch(/repeated characters|repetitive/i);

      expect(validatePoliceClearanceReferenceNumber('----------')).toMatch(/alphanumeric|letters, numbers/i);
      expect(validatePoliceClearanceReferenceNumber('!!!!!!!!!!')).toMatch(/alphanumeric|letters, numbers/i);
      expect(validatePoliceClearanceReferenceNumber('PCC-XXXX-1234')).toMatch(/masked placeholder/i);
      expect(validatePoliceClearanceReferenceNumber('****-1234')).toMatch(/masked placeholder/i);
    });

    it('keeps Police Clearance validation rules independent from Employer Reference Call Notes validation', () => {
      // Valid station numeric ID and <10 char ref are valid for Police Certificate, invalid for Employer Reference notes
      expect(validatePoliceClearanceReferenceNumber('2026045189')).toBeNull();
      expect(validateEmployerReferenceCallNotes('2026045189')).toMatch(/numeric-only/i);

      expect(validatePoliceClearanceReferenceNumber('PC01')).toBeNull();
      expect(validateEmployerReferenceCallNotes('PC01')).toMatch(/at least 10 meaningful characters/i);

      // Multi-sentence prose > 40 chars is valid for Employer Reference notes, invalid for Police Certificate reference
      const longNotes = 'Called Mrs. Kapoor on 9811122334; 3 years reliable work experience confirmed.';
      expect(validateEmployerReferenceCallNotes(longNotes)).toBeNull();
      expect(validatePoliceClearanceReferenceNumber(longNotes)).toMatch(/exceed 40 characters/i);
    });

    it('trims leading/trailing whitespace and collapses internal spaces', () => {
      expect(normalizePoliceClearanceReferenceNumber('  PCC   HYD-2026-01  ')).toBe('PCC HYD-2026-01');
    });
  });

  describe('WorkerVerificationReviewModal Police Certificate approval workflow', () => {
    it.each([
      { label: 'short <4 chars', value: 'PC1' },
      { label: 'repeated digits', value: '1111111111' },
      { label: 'repeated letters', value: 'aaaaaaaaaa' },
      { label: 'repetitive pattern', value: '657657657657' },
      { label: 'punctuation-only', value: '----------' },
      { label: 'masked placeholder', value: 'PCC-XXXX-1234' },
    ])('shows inline validation, updates char counter, and disables Confirm Approval for $label', async ({ value }) => {
      const user = userEvent.setup();
      const dossier = createDossier('POLICE_CLEARANCE');
      vi.spyOn(verificationRepository, 'getDossierById').mockResolvedValue(dossier);
      const approveSpy = vi.spyOn(verificationRepository, 'approveCheck').mockResolvedValue(undefined);
      const updateDocSpy = vi.spyOn(verificationRepository, 'updateDocumentDetails').mockResolvedValue(undefined);

      renderModal(dossier);
      const dialog = await screen.findByRole('dialog');
      await user.click(within(dialog).getByTestId('step-bubble-3'));

      const pccCard = await screen.findByTestId('check-card-POLICE_CLEARANCE');
      await user.click(within(pccCard).getByRole('button', { name: /Approve Check/i }));

      const refInput = await screen.findByTestId('police-ref-number-input');
      const expiryInput = screen.getByTestId('police-expiry-date-input');
      const counter = screen.getByTestId('police-ref-char-counter');
      const confirmBtn = screen.getByRole('button', { name: /Confirm Approval/i });

      expect(counter).toHaveTextContent('0/40');
      expect(counter).toHaveStyle({ color: 'var(--color-text-muted)' });
      expect(confirmBtn).toBeDisabled();

      await user.type(refInput, value);
      await user.type(expiryInput, '2029-12-31');

      const inlineError = await screen.findByTestId('police-ref-validation-error');
      expect(inlineError).toBeInTheDocument();
      expect(refInput.nextElementSibling).toBe(inlineError);
      expect(refInput).toHaveAttribute('aria-invalid', 'true');
      expect(refInput).toHaveStyle({
        border: '1px solid #dc2626',
        backgroundColor: '#fef2f2',
      });
      expect(inlineError).toHaveStyle({ color: '#dc2626' });
      expect(counter).toHaveTextContent(`${value.trim().length}/40`);
      expect(counter).toHaveStyle({ color: '#dc2626' });
      expect(confirmBtn).toBeDisabled();
      expect(updateDocSpy).not.toHaveBeenCalled();
      expect(approveSpy).not.toHaveBeenCalled();
    });

    it('enforces 40-char maxLength when typing or pasting excessive text and highlights counter in red at 40/40', async () => {
      const user = userEvent.setup();
      const dossier = createDossier('POLICE_CLEARANCE');
      vi.spyOn(verificationRepository, 'getDossierById').mockResolvedValue(dossier);

      renderModal(dossier);
      const dialog = await screen.findByRole('dialog');
      await user.click(within(dialog).getByTestId('step-bubble-3'));

      const pccCard = await screen.findByTestId('check-card-POLICE_CLEARANCE');
      await user.click(within(pccCard).getByRole('button', { name: /Approve Check/i }));

      const refInput = await screen.findByTestId('police-ref-number-input');
      const counter = screen.getByTestId('police-ref-char-counter');
      expect(refInput).toHaveAttribute('maxlength', '40');

      // Pasting invalid spam triggers immediate red visual error feedback
      const spamOver50 = 'bhjg-7686 hkjbhjhg657 65v765v7656576576576575756867vb';
      await user.click(refInput);
      await user.paste(spamOver50);

      const currentVal = (refInput as unknown as { value: string }).value;
      expect(currentVal.length).toBeLessThanOrEqual(40);
      expect(currentVal).toBe(spamOver50.slice(0, 40));
      expect(await screen.findByTestId('police-ref-validation-error')).toHaveStyle({ color: '#dc2626' });
      expect(refInput).toHaveStyle({
        border: '1px solid #dc2626',
        backgroundColor: '#fef2f2',
      });
      expect(counter).toHaveStyle({ color: '#dc2626' });

      // Pasting exact 40-char valid ref clears error & border, keeps counter red at 40/40 limit
      const exact40 = 'PCC-HYD-CYBERABAD-2026-00987654321098765';
      await user.clear(refInput);
      await user.paste(`${exact40}-EXTRA`);
      expect((refInput as unknown as { value: string }).value).toBe(exact40);
      expect(screen.queryByTestId('police-ref-validation-error')).not.toBeInTheDocument();
      expect(refInput).not.toHaveStyle({
        border: '1px solid #dc2626',
        backgroundColor: '#fef2f2',
      });
      expect(counter).toHaveTextContent('40/40');
      expect(counter).toHaveStyle({ color: '#dc2626' });
    });

    it('clears inline error and restores normal styles once valid ref is entered, trims whitespace, and submits once', async () => {
      const user = userEvent.setup();
      const dossier = createDossier('POLICE_CLEARANCE');
      vi.spyOn(verificationRepository, 'getDossierById').mockResolvedValue(dossier);
      const updateDocSpy = vi.spyOn(verificationRepository, 'updateDocumentDetails').mockResolvedValue(undefined);
      const approveSpy = vi.spyOn(verificationRepository, 'approveCheck').mockResolvedValue(undefined);

      renderModal(dossier);
      const dialog = await screen.findByRole('dialog');
      await user.click(within(dialog).getByTestId('step-bubble-3'));

      const pccCard = await screen.findByTestId('check-card-POLICE_CLEARANCE');
      await user.click(within(pccCard).getByRole('button', { name: /Approve Check/i }));

      const refInput = await screen.findByTestId('police-ref-number-input');
      const expiryInput = screen.getByTestId('police-expiry-date-input');
      const counter = screen.getByTestId('police-ref-char-counter');
      const confirmBtn = screen.getByRole('button', { name: /Confirm Approval/i });

      await user.type(refInput, '1111111111');
      const errorMsg = await screen.findByTestId('police-ref-validation-error');
      expect(errorMsg).toHaveStyle({ color: '#dc2626' });
      expect(refInput).toHaveAttribute('aria-invalid', 'true');
      expect(refInput).toHaveStyle({
        border: '1px solid #dc2626',
        backgroundColor: '#fef2f2',
      });
      expect(counter).toHaveStyle({ color: '#dc2626' });
      expect(confirmBtn).toBeDisabled();

      await user.clear(refInput);
      await user.type(refInput, '  PCC-HYD-2026-4455  ');
      await user.type(expiryInput, '2029-12-31');

      expect(screen.queryByTestId('police-ref-validation-error')).not.toBeInTheDocument();
      expect(refInput).toHaveAttribute('aria-invalid', 'false');
      expect(refInput).not.toHaveStyle({
        border: '1px solid #dc2626',
        backgroundColor: '#fef2f2',
      });
      expect(counter).toHaveTextContent('17/40');
      expect(counter).toHaveStyle({ color: 'var(--color-text-muted)' });
      expect(confirmBtn).toBeEnabled();

      await user.click(confirmBtn);

      await waitFor(() => {
        expect(updateDocSpy).toHaveBeenCalledTimes(1);
        expect(updateDocSpy).toHaveBeenCalledWith('chk-pcc-01', {
          documentNumber: 'PCC-HYD-2026-4455',
          expiresOn: '2029-12-31',
        });
        expect(approveSpy).toHaveBeenCalledTimes(1);
        expect(approveSpy).toHaveBeenCalledWith(
          'chk-pcc-01',
          'POLICE_CLEARANCE',
          'Verified authentic by Verification Executive',
          {
            referenceNumber: 'PCC-HYD-2026-4455',
            documentNumber: 'PCC-HYD-2026-4455',
            expiresOn: '2029-12-31',
            recheckAt: '2029-12-31',
          }
        );
      });
    });

    it('blocks invalid reference numbers at RealVerificationRepository before any HTTP request', async () => {
      const putSpy = vi.spyOn(httpClient, 'put');
      const postSpy = vi.spyOn(httpClient, 'post');
      const repo = new RealVerificationRepository();

      await expect(
        repo.updateDocumentDetails('chk-pcc-01', { documentNumber: '1111111111', expiresOn: '2029-12-31' })
      ).rejects.toThrow(/repeated characters|repetitive/i);

      await expect(
        repo.approveCheck('chk-pcc-01', 'POLICE_CLEARANCE', 'Verified certificate', {
          referenceNumber: '657657657657',
          expiresOn: '2029-12-31',
        })
      ).rejects.toThrow(/repeated characters|repetitive/i);

      expect(putSpy).not.toHaveBeenCalled();
      expect(postSpy).not.toHaveBeenCalled();
    });
  });
});
