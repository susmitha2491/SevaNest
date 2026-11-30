import { describe, it, expect, vi, beforeEach } from 'vitest';
import { render, screen, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { MemoryRouter } from 'react-router-dom';
import { WorkerVerificationReviewModal } from '../features/verification/presentation/WorkerVerificationReviewModal';
import { verificationRepository } from '../features/verification/data/verificationRepository';
import {
  getDocumentTypeDisplayName,
  deduplicateSubmittedDocuments,
} from '../features/verification/domain/documentUtils';
import { formatCheckTypeLabel } from '../features/verification/domain/recheckHelper';
import { useAuthStore } from '../core/auth/authStore';
import { PERMISSIONS } from '../core/rbac/permissions';
import { VerificationDossier, VerificationDocumentMetadata } from '../features/verification/domain/types';

function renderReviewModal(dossier: VerificationDossier) {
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

describe('BUG 009 — Document Naming and Deduplication', () => {
  beforeEach(() => {
    vi.restoreAllMocks();
    useAuthStore.setState({
      user: {
        id: 'usr-exec-1',
        name: 'Verification Executive',
        email: 'verification.executive@sevanest.example.com',
        role: 'VERIFICATION_EXECUTIVE',
        permissions: [
          PERMISSIONS.WORKER_VIEW,
          PERMISSIONS.WORKERS_MANAGE,
          PERMISSIONS.VERIFICATION_DOCUMENT_VIEW,
          PERMISSIONS.VERIFICATION_DECIDE,
          PERMISSIONS.VERIFICATION_REVIEW,
        ],
      },
      isAuthenticated: true,
      accessToken: 'mock-token',
    });
  });

  describe('1. Canonical Document Type Display Names', () => {
    it('maps all four PRD/backend document types to their expected display names', () => {
      expect(getDocumentTypeDisplayName('IDENTITY')).toBe('Aadhaar Identity Card');
      expect(getDocumentTypeDisplayName('ADDRESS')).toBe('Residential Address Proof');
      expect(getDocumentTypeDisplayName('POLICE_VERIFICATION')).toBe('Police Clearance / Criminal Declaration');
      expect(getDocumentTypeDisplayName('SKILL_CERTIFICATE')).toBe('Skill Certificate / License');
    });

    it('maps common aliases and check types consistently', () => {
      expect(getDocumentTypeDisplayName('AADHAAR')).toBe('Aadhaar Identity Card');
      expect(getDocumentTypeDisplayName('GOVERNMENT_ID')).toBe('Aadhaar Identity Card');
      expect(getDocumentTypeDisplayName('RESIDENTIAL_ADDRESS')).toBe('Residential Address Proof');
      expect(getDocumentTypeDisplayName('POLICE_CLEARANCE')).toBe('Police Clearance / Criminal Declaration');
      expect(getDocumentTypeDisplayName('POLICE')).toBe('Police Clearance / Criminal Declaration');
      expect(getDocumentTypeDisplayName('LICENSE')).toBe('Skill Certificate / License');
      expect(getDocumentTypeDisplayName('DRIVING_LICENSE')).toBe('Skill Certificate / License');
      expect(getDocumentTypeDisplayName('PREVIOUS_EMPLOYMENT')).toBe('Prior Employee Reference');
      expect(getDocumentTypeDisplayName('EMERGENCY_CONTACT')).toBe('Emergency Contact Declaration');
    });

    it('formatCheckTypeLabel returns the canonical display name', () => {
      expect(formatCheckTypeLabel('IDENTITY')).toBe('Aadhaar Identity Card');
      expect(formatCheckTypeLabel('ADDRESS')).toBe('Residential Address Proof');
      expect(formatCheckTypeLabel('POLICE_VERIFICATION')).toBe('Police Clearance / Criminal Declaration');
      expect(formatCheckTypeLabel('SKILL_CERTIFICATE')).toBe('Skill Certificate / License');
    });
  });

  describe('2. Deduplication Logic Unit Rules', () => {
    it('collapses duplicate representations of the same document ID', () => {
      const docs: VerificationDocumentMetadata[] = [
        {
          id: 'doc-id-1',
          documentId: 'doc-id-1',
          checkType: 'IDENTITY',
          documentTypeName: 'IDENTITY',
          reviewable: true,
          available: true,
        },
        {
          id: 'doc-id-1',
          documentId: 'doc-id-1',
          checkType: 'IDENTITY',
          documentTypeName: 'IDENTITY',
          reviewable: true,
          available: true,
        },
      ];

      const result = deduplicateSubmittedDocuments(docs);
      expect(result).toHaveLength(1);
      expect(result[0].documentTypeName).toBe('Aadhaar Identity Card');
    });

    it('replaces older uploads with the latest valid upload for the same check category', () => {
      const docs: VerificationDocumentMetadata[] = [
        {
          id: 'doc-old',
          documentId: 'doc-old',
          checkId: 'chk-addr-1',
          checkType: 'ADDRESS',
          documentTypeName: 'ADDRESS',
          reviewable: true,
          available: true,
          status: 'UPLOADED',
          submittedAt: '2026-11-27T04:36:56.212Z',
        },
        {
          id: 'doc-new',
          documentId: 'doc-new',
          checkId: 'chk-addr-1',
          checkType: 'ADDRESS',
          documentTypeName: 'ADDRESS',
          reviewable: true,
          available: true,
          status: 'UPLOADED',
          submittedAt: '2026-11-27T04:59:35.999Z',
        },
      ];

      const result = deduplicateSubmittedDocuments(docs);
      expect(result).toHaveLength(1);
      expect(result[0].documentId).toBe('doc-new');
      expect(result[0].documentTypeName).toBe('Residential Address Proof');
    });

    it('filters out pending or discarded upload attempts', () => {
      const docs: VerificationDocumentMetadata[] = [
        {
          id: 'doc-valid',
          documentId: 'doc-valid',
          checkType: 'ADDRESS',
          documentTypeName: 'Residential Address Proof',
          reviewable: true,
          available: true,
          status: 'UPLOADED',
        },
        {
          id: 'doc-discarded',
          documentId: 'doc-discarded',
          checkType: 'ADDRESS',
          documentTypeName: 'Residential Address Proof',
          reviewable: true,
          available: false,
          availability: 'DISCARDED',
        },
        {
          id: 'doc-pending',
          documentId: 'doc-pending',
          checkType: 'ADDRESS',
          documentTypeName: 'Residential Address Proof',
          reviewable: true,
          available: true,
          status: 'PENDING_UPLOAD',
        },
      ];

      const result = deduplicateSubmittedDocuments(docs);
      expect(result).toHaveLength(1);
      expect(result[0].documentId).toBe('doc-valid');
    });

    it('preserves distinct legitimate documents with different non-empty document numbers', () => {
      const docs: VerificationDocumentMetadata[] = [
        {
          id: 'doc-aadhaar',
          documentId: 'doc-aadhaar',
          checkType: 'IDENTITY',
          documentTypeName: 'Aadhaar Card',
          docNumberMasked: 'XXXX-XXXX-1234',
          reviewable: true,
          available: true,
          status: 'UPLOADED',
        },
        {
          id: 'doc-voter',
          documentId: 'doc-voter',
          checkType: 'IDENTITY',
          documentTypeName: 'Voter ID',
          docNumberMasked: 'VOT-98765432',
          reviewable: true,
          available: true,
          status: 'UPLOADED',
        },
      ];

      const result = deduplicateSubmittedDocuments(docs);
      expect(result).toHaveLength(2);
      expect(result[0].docNumberMasked).toBe('XXXX-XXXX-1234');
      expect(result[1].docNumberMasked).toBe('VOT-98765432');
    });

    it('keeps documents belonging to different check types separate', () => {
      const docs: VerificationDocumentMetadata[] = [
        {
          id: 'doc-1',
          documentId: 'doc-1',
          checkType: 'IDENTITY',
          documentTypeName: 'IDENTITY',
          reviewable: true,
          available: true,
        },
        {
          id: 'doc-2',
          documentId: 'doc-2',
          checkType: 'ADDRESS',
          documentTypeName: 'ADDRESS',
          reviewable: true,
          available: true,
        },
        {
          id: 'doc-3',
          documentId: 'doc-3',
          checkType: 'POLICE_VERIFICATION',
          documentTypeName: 'POLICE_VERIFICATION',
          reviewable: true,
          available: true,
        },
        {
          id: 'doc-4',
          documentId: 'doc-4',
          checkType: 'SKILL_CERTIFICATE',
          documentTypeName: 'SKILL_CERTIFICATE',
          reviewable: true,
          available: true,
        },
      ];

      const result = deduplicateSubmittedDocuments(docs);
      expect(result).toHaveLength(4);
      expect(result.map((d) => d.documentTypeName)).toEqual([
        'Aadhaar Identity Card',
        'Residential Address Proof',
        'Police Clearance / Criminal Declaration',
        'Skill Certificate / License',
      ]);
    });
  });

  describe('3. Vishnu Real Backend Dossier Simulation in Step 2', () => {
    // Exact representation of Vishnu's backend data structure:
    // IDENTITY: 2 uploaded replacement documents
    // ADDRESS: 2 uploaded replacement documents + 2 PENDING_UPLOAD stubs
    // POLICE_VERIFICATION: 1 uploaded document
    // SKILL_CERTIFICATE: 1 uploaded document
    const vishnuDossier: VerificationDossier = {
      id: '01a21b42-50f5-774d-b945-b2d2d7362a6c',
      workerId: '01a21b42-50f5-774d-b945-b2d2d7362a6c',
      workerName: 'Vishnu',
      applicationId: 'SEVA00000054',
      category: 'House Maid',
      locality: 'Hyderabad',
      experienceYears: 4,
      phoneMasked: '+91 98765 *****',
      preCheckOtpVerified: true,
      status: 'APPROVED',
      level: 'VERIFIED',
      submissionTime: '2026-11-27T04:39:04.756Z',
      requiredChecks: ['IDENTITY'],
      checks: {
        IDENTITY: {
          id: '01a21b4a-c2a8-7418-98c6-16e331badbb9',
          type: 'IDENTITY',
          title: 'Identity Proof',
          status: 'APPROVED',
          evaluationMethod: 'DOCUMENT_INSPECTION',
          documents: [
            {
              id: '01a21b4a-c2ee-769c-b1de-1a444a023b96',
              documentId: '01a21b4a-c2ee-769c-b1de-1a444a023b96',
              checkId: '01a21b4a-c2a8-7418-98c6-16e331badbb9',
              checkType: 'IDENTITY',
              documentTypeName: 'IDENTITY',
              status: 'UPLOADED',
              reviewable: true,
              available: true,
              submittedAt: '2026-11-27T04:36:54.126Z',
            },
            {
              id: '01a21b4c-b2b4-703a-9783-a8992a4f52e3',
              documentId: '01a21b4c-b2b4-703a-9783-a8992a4f52e3',
              checkId: '01a21b4a-c2a8-7418-98c6-16e331badbb9',
              checkType: 'IDENTITY',
              documentTypeName: 'IDENTITY',
              status: 'UPLOADED',
              reviewable: true,
              available: true,
              submittedAt: '2026-11-27T04:39:01.044Z',
            },
          ],
        },
        ADDRESS: {
          id: '01a21b4a-caff-745c-8b76-7ffc4d660947',
          type: 'ADDRESS',
          title: 'Address Proof',
          status: 'APPROVED',
          evaluationMethod: 'DOCUMENT_INSPECTION',
          documents: [
            {
              id: '01a21b4a-cb14-742c-b773-4f6a87fb438b',
              documentId: '01a21b4a-cb14-742c-b773-4f6a87fb438b',
              checkId: '01a21b4a-caff-745c-8b76-7ffc4d660947',
              checkType: 'ADDRESS',
              documentTypeName: 'ADDRESS',
              status: 'UPLOADED',
              reviewable: true,
              available: true,
              submittedAt: '2026-11-27T04:36:56.212Z',
            },
            {
              id: '01a21b4c-bcde-73d8-92eb-43360fabfd3e',
              documentId: '01a21b4c-bcde-73d8-92eb-43360fabfd3e',
              checkId: '01a21b4a-caff-745c-8b76-7ffc4d660947',
              checkType: 'ADDRESS',
              documentTypeName: 'ADDRESS',
              status: 'PENDING_UPLOAD',
              reviewable: false,
              available: false,
            },
            {
              id: '01a21b5f-8abf-7469-9a8e-31504f89ef17',
              documentId: '01a21b5f-8abf-7469-9a8e-31504f89ef17',
              checkId: '01a21b4a-caff-745c-8b76-7ffc4d660947',
              checkType: 'ADDRESS',
              documentTypeName: 'ADDRESS',
              status: 'UPLOADED',
              reviewable: true,
              available: true,
              submittedAt: '2026-11-27T04:59:35.999Z',
            },
          ],
        },
        POLICE_VERIFICATION: {
          id: '01a21b4a-ce3a-7459-8c6a-bd5dc179feec',
          type: 'POLICE_VERIFICATION',
          title: 'Police Certificate',
          status: 'APPROVED',
          evaluationMethod: 'CERTIFICATE_TRACKING',
          documents: [
            {
              id: '01a21b4a-ce4a-7534-82e8-edc607c4c5e2',
              documentId: '01a21b4a-ce4a-7534-82e8-edc607c4c5e2',
              checkId: '01a21b4a-ce3a-7459-8c6a-bd5dc179feec',
              checkType: 'POLICE_VERIFICATION',
              documentTypeName: 'POLICE_VERIFICATION',
              status: 'UPLOADED',
              reviewable: true,
              available: true,
              submittedAt: '2026-11-27T04:36:57.034Z',
            },
          ],
        },
        SKILL_CERTIFICATE: {
          id: '01a21b4a-d4e0-747f-b7a2-0a7db64b8095',
          type: 'SKILL_CERTIFICATE',
          title: 'Skill Certificate Verification',
          status: 'APPROVED',
          evaluationMethod: 'DOCUMENT_INSPECTION',
          documents: [
            {
              id: '01a21b4a-d5a6-7799-af28-a56124d84b4c',
              documentId: '01a21b4a-d5a6-7799-af28-a56124d84b4c',
              checkId: '01a21b4a-d4e0-747f-b7a2-0a7db64b8095',
              checkType: 'SKILL_CERTIFICATE',
              documentTypeName: 'SKILL_CERTIFICATE',
              status: 'UPLOADED',
              reviewable: true,
              available: true,
              submittedAt: '2026-11-27T04:36:58.918Z',
            },
          ],
        },
      },
      submittedDocuments: [
        {
          id: '01a21b4a-c2ee-769c-b1de-1a444a023b96',
          documentId: '01a21b4a-c2ee-769c-b1de-1a444a023b96',
          checkId: '01a21b4a-c2a8-7418-98c6-16e331badbb9',
          checkType: 'IDENTITY',
          documentTypeName: 'IDENTITY',
          status: 'UPLOADED',
          reviewable: true,
          available: true,
          submittedAt: '2026-11-27T04:36:54.126Z',
        },
        {
          id: '01a21b4c-b2b4-703a-9783-a8992a4f52e3',
          documentId: '01a21b4c-b2b4-703a-9783-a8992a4f52e3',
          checkId: '01a21b4a-c2a8-7418-98c6-16e331badbb9',
          checkType: 'IDENTITY',
          documentTypeName: 'IDENTITY',
          status: 'UPLOADED',
          reviewable: true,
          available: true,
          submittedAt: '2026-11-27T04:39:01.044Z',
        },
        {
          id: '01a21b4a-cb14-742c-b773-4f6a87fb438b',
          documentId: '01a21b4a-cb14-742c-b773-4f6a87fb438b',
          checkId: '01a21b4a-caff-745c-8b76-7ffc4d660947',
          checkType: 'ADDRESS',
          documentTypeName: 'ADDRESS',
          status: 'UPLOADED',
          reviewable: true,
          available: true,
          submittedAt: '2026-11-27T04:36:56.212Z',
        },
        {
          id: '01a21b5f-8abf-7469-9a8e-31504f89ef17',
          documentId: '01a21b5f-8abf-7469-9a8e-31504f89ef17',
          checkId: '01a21b4a-caff-745c-8b76-7ffc4d660947',
          checkType: 'ADDRESS',
          documentTypeName: 'ADDRESS',
          status: 'UPLOADED',
          reviewable: true,
          available: true,
          submittedAt: '2026-11-27T04:59:35.999Z',
        },
        {
          id: '01a21b4a-ce4a-7534-82e8-edc607c4c5e2',
          documentId: '01a21b4a-ce4a-7534-82e8-edc607c4c5e2',
          checkId: '01a21b4a-ce3a-7459-8c6a-bd5dc179feec',
          checkType: 'POLICE_VERIFICATION',
          documentTypeName: 'POLICE_VERIFICATION',
          status: 'UPLOADED',
          reviewable: true,
          available: true,
          submittedAt: '2026-11-27T04:36:57.034Z',
        },
        {
          id: '01a21b4a-d5a6-7799-af28-a56124d84b4c',
          documentId: '01a21b4a-d5a6-7799-af28-a56124d84b4c',
          checkId: '01a21b4a-d4e0-747f-b7a2-0a7db64b8095',
          checkType: 'SKILL_CERTIFICATE',
          documentTypeName: 'SKILL_CERTIFICATE',
          status: 'UPLOADED',
          reviewable: true,
          available: true,
          submittedAt: '2026-11-27T04:36:58.918Z',
        },
      ],
    };

    it('renders exactly four unique document cards for Vishnu with canonical display names and no duplicates', async () => {
      const user = userEvent.setup();
      vi.spyOn(verificationRepository, 'getDossierById').mockResolvedValue(vishnuDossier);

      renderReviewModal(vishnuDossier);

      // Navigate to Step 2 — Documents Review
      await user.click(await screen.findByTestId('step-bubble-2'));

      // Verify Step 2 heading
      expect(await screen.findByText('Step 2 — Documents Review')).toBeInTheDocument();

      // Exactly four document cards must exist (not 6)
      const documentBoxes = screen.getAllByTestId(/^document-box-/);
      expect(documentBoxes).toHaveLength(4);

      // Check the latest documents were kept:
      // IDENTITY: 01a21b4c-b2b4 (04:39:01), NOT the replaced 01a21b4a-c2ee (04:36:54)
      expect(screen.getByTestId('document-box-01a21b4c-b2b4-703a-9783-a8992a4f52e3')).toBeInTheDocument();
      expect(screen.queryByTestId('document-box-01a21b4a-c2ee-769c-b1de-1a444a023b96')).not.toBeInTheDocument();

      // ADDRESS: 01a21b5f-8abf (04:59:35), NOT the replaced 01a21b4a-cb14 (04:36:56)
      expect(screen.getByTestId('document-box-01a21b5f-8abf-7469-9a8e-31504f89ef17')).toBeInTheDocument();
      expect(screen.queryByTestId('document-box-01a21b4a-cb14-742c-b773-4f6a87fb438b')).not.toBeInTheDocument();

      // POLICE_VERIFICATION and SKILL_CERTIFICATE are present
      expect(screen.getByTestId('document-box-01a21b4a-ce4a-7534-82e8-edc607c4c5e2')).toBeInTheDocument();
      expect(screen.getByTestId('document-box-01a21b4a-d5a6-7799-af28-a56124d84b4c')).toBeInTheDocument();

      // Verify expected human-readable display names are rendered in the card titles
      expect(screen.getAllByText('Aadhaar Identity Card').length).toBeGreaterThan(0);
      expect(screen.getAllByText('Residential Address Proof').length).toBeGreaterThan(0);
      expect(screen.getAllByText('Police Clearance / Criminal Declaration').length).toBeGreaterThan(0);
      expect(screen.getAllByText('Skill Certificate / License').length).toBeGreaterThan(0);

      // Verify raw uppercase codes are NOT displayed as card titles
      expect(screen.queryByTitle('IDENTITY')).not.toBeInTheDocument();
      expect(screen.queryByTitle('ADDRESS')).not.toBeInTheDocument();
      expect(screen.queryByTitle('POLICE_VERIFICATION')).not.toBeInTheDocument();
      expect(screen.queryByTitle('SKILL_CERTIFICATE')).not.toBeInTheDocument();
    });

    it('opens document preview overlay with canonical title when View Document is clicked', async () => {
      const user = userEvent.setup();
      vi.spyOn(verificationRepository, 'getDossierById').mockResolvedValue(vishnuDossier);
      vi.spyOn(verificationRepository, 'getSignedDocumentUrl').mockResolvedValue({
        signedUrl: 'https://vault.sevanest.internal/documents/01a21b4c-b2b4?sig=mock',
        expiresAt: '2026-11-29T22:00:00Z',
      });

      renderReviewModal(vishnuDossier);

      // Navigate to Step 2
      await user.click(await screen.findByTestId('step-bubble-2'));

      // Click View Document on the Aadhaar card
      const viewAadhaarBtn = screen.getByTestId('view-document-btn-01a21b4c-b2b4-703a-9783-a8992a4f52e3');
      await user.click(viewAadhaarBtn);

      // The preview overlay opens with the canonical title in the header
      const previewOverlay = await screen.findByRole('dialog', { name: /Document Preview Overlay/i });
      expect(previewOverlay).toBeInTheDocument();
      expect(within(previewOverlay).getByRole('heading', { name: 'Aadhaar Identity Card' })).toBeInTheDocument();
    });
  });
});
