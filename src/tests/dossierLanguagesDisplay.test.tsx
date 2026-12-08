import { describe, it, expect, vi, beforeEach } from 'vitest';
import { render, screen, within } from '@testing-library/react';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { MemoryRouter } from 'react-router-dom';
import { formatLanguageList, formatLanguageName } from '../shared/formatters/languages';
import { useAuthStore } from '../core/auth/authStore';
import { PERMISSIONS } from '../core/rbac/permissions';
import { verificationRepository } from '../features/verification/data/verificationRepository';
import { VerificationDossier } from '../features/verification/domain/types';
import { WorkerVerificationReviewModal } from '../features/verification/presentation/WorkerVerificationReviewModal';

function buildDossierWithLanguages(languages: VerificationDossier['languages']): VerificationDossier {
  return {
    id: 'w-lang-1',
    workerId: 'w-lang-1',
    workerName: 'Anitha Kumari',
    applicationId: 'SEVA00000101',
    category: 'House Maid',
    categories: ['House Maid'],
    locality: 'Kondapur',
    experienceYears: 3,
    phoneMasked: '+91 98765 43210',
    languages,
    submissionTime: '2026-12-08T05:00:00Z',
    status: 'IN_REVIEW',
    applicationStatus: 'UNDER_REVIEW',
    level: 'IN_PROGRESS',
    preCheckOtpVerified: true,
    requiredChecks: ['IDENTITY', 'ADDRESS', 'EMERGENCY_CONTACT', 'POLICE_CLEARANCE'],
    checks: {
      IDENTITY: {
        id: 'chk-id-lang',
        checkId: 'chk-id-lang',
        type: 'IDENTITY',
        title: 'Identity Proof',
        status: 'APPROVED',
        required: true,
        evaluationMethod: 'DOCUMENT_INSPECTION',
      },
    },
    submittedDocuments: [],
  };
}

function renderModal(dossier: VerificationDossier) {
  vi.spyOn(verificationRepository, 'getDossierById').mockResolvedValue(dossier);
  const queryClient = new QueryClient({
    defaultOptions: { queries: { retry: false, gcTime: 0 }, mutations: { retry: false } },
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

describe('Worker Verification Dossier — Readable Language Names', () => {
  beforeEach(() => {
    vi.restoreAllMocks();
    useAuthStore.getState().setSession(
      {
        id: 'verif-exec-lang',
        name: 'Verification Executive',
        email: 'verif@sevanest.example.com',
        role: 'VERIFICATION_EXECUTIVE',
        permissions: [
          PERMISSIONS.WORKER_VIEW,
          PERMISSIONS.VERIFICATION_REVIEW,
          PERMISSIONS.VERIFICATION_DECIDE,
          PERMISSIONS.VERIFICATION_DOCUMENT_VIEW,
        ],
      },
      'jwt-token'
    );
  });

  describe('formatLanguageName & formatLanguageList helpers', () => {
    it('maps all five core language codes case-insensitively to readable names', () => {
      expect(formatLanguageName('en')).toBe('English');
      expect(formatLanguageName('hi')).toBe('Hindi');
      expect(formatLanguageName('kn')).toBe('Kannada');
      expect(formatLanguageName('ml')).toBe('Malayalam');
      expect(formatLanguageName('te')).toBe('Telugu');

      expect(formatLanguageName('EN')).toBe('English');
      expect(formatLanguageName(' Hi ')).toBe('Hindi');
      expect(formatLanguageName('Kn')).toBe('Kannada');
      expect(formatLanguageName('mL')).toBe('Malayalam');
      expect(formatLanguageName('TE')).toBe('Telugu');
    });

    it('preserves original order, deduplicates mixed codes/names, and handles empty or unknown values safely', () => {
      expect(formatLanguageList(['en', 'hi', 'kn', 'ml', 'te'])).toBe(
        'English, Hindi, Kannada, Malayalam, Telugu'
      );
      expect(formatLanguageList(['TE', 'en', 'te', 'Hindi', 'hi', 'ML', 'ml'])).toBe(
        'Telugu, English, Hindi, Malayalam'
      );
      expect(formatLanguageList([null, '', '   ', undefined, 'kn', 'xyz', 'XYZ', 'ml'])).toBe(
        'Kannada, xyz, Malayalam'
      );
      expect(formatLanguageList([])).toBe('');
      expect(formatLanguageList(null)).toBe('');
      expect(formatLanguageList(undefined)).toBe('');
      expect(formatLanguageName(null)).toBe('');
      expect(formatLanguageName(undefined)).toBe('');
      expect(formatLanguageName({} as unknown as string)).toBe('');
    });
  });

  describe('Step 1 Languages Spoken display', () => {
    it('displays readable comma-separated names for supported codes while keeping original codes unmutated', async () => {
      const originalCodes = ['en', 'hi', 'kn', 'ml', 'te'];
      const dossier = buildDossierWithLanguages([...originalCodes]);

      renderModal(dossier);

      const dialog = await screen.findByRole('dialog');
      const langValue = within(dialog).getByTestId('dossier-languages-value');
      expect(langValue).toHaveTextContent('English, Hindi, Kannada, Malayalam, Telugu');
      expect(dossier.languages).toEqual(originalCodes);
    });

    it('handles mixed case, duplicates, empty entries, and unknown codes cleanly in Step 1', async () => {
      const dossier = buildDossierWithLanguages([
        'EN',
        'hi',
        '',
        'Hindi',
        null as unknown as string,
        'fr_local',
        'kn',
        'KN',
      ]);

      renderModal(dossier);

      const dialog = await screen.findByRole('dialog');
      expect(within(dialog).getByTestId('dossier-languages-value')).toHaveTextContent(
        'English, Hindi, fr_local, Kannada'
      );
    });

    it('renders Unavailable when languages are empty or contain only blank values', async () => {
      const dossier = buildDossierWithLanguages(['', '   ']);

      renderModal(dossier);

      const dialog = await screen.findByRole('dialog');
      expect(within(dialog).getByTestId('dossier-languages-value')).toHaveTextContent('Unavailable');
    });
  });
});
