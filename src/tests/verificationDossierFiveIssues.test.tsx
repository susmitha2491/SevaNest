import { describe, it, expect, beforeEach, vi } from 'vitest';
import { render, screen, within, waitFor } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { MemoryRouter } from 'react-router-dom';
import { WorkerVerificationReviewModal } from '../features/verification/presentation/WorkerVerificationReviewModal';
import {
  verificationRepository,
  RealVerificationRepository,
  mapChecks,
} from '../features/verification/data/verificationRepository';
import { httpClient } from '../core/api/httpClient';
import { useAuthStore } from '../core/auth/authStore';
import { getDefaultPermissionsForRole } from '../features/auth/data/authRepository';
import { VerificationDossier } from '../features/verification/domain/types';
import { formatLanguageList, formatLanguageName, languagesMatchFilter } from '../shared/formatters/languages';

function renderDossierModal(dossier: VerificationDossier) {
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

describe('Verification Dossier Regression Fixes — Issues 3, 4, and 5', () => {
  beforeEach(() => {
    vi.restoreAllMocks();
    useAuthStore.setState({
      user: {
        id: 'admin-super-01',
        name: 'Super Admin',
        email: 'sevanest@admin.in',
        role: 'SUPER_ADMIN',
        permissions: getDefaultPermissionsForRole('SUPER_ADMIN'),
      },
      isAuthenticated: true,
      accessToken: 'test-token',
    });
  });

  describe('Issue 3: Step 1 Application & Verification Status card reflects VERIFIED accurately', () => {
    it('SEVA00000088 with VERIFIED status and NOT_APPLICABLE LICENSE=SUBMITTED resolves APPROVED and shows Verified (never Pending review)', async () => {
      const repo = new RealVerificationRepository();

      vi.spyOn(httpClient, 'get').mockImplementation(async (url: string) => {
        if (url.endsWith('/verification')) {
          return {
            data: {
              workerId: '01a2590a-e622-721f-9f1c-07642446ea4b',
              applicationReference: 'SEVA00000088',
              applicationStatus: 'VERIFIED',
              signedOffAt: '2026-12-09T04:45:32.705Z',
              activatedAt: null,
              level: 'VERIFIED',
              requiredChecks: ['IDENTITY'],
              checks: [
                { checkId: 'c-id', checkType: 'IDENTITY', status: 'APPROVED', required: true, applicability: 'REQUIRED' },
                { checkId: 'c-addr', checkType: 'ADDRESS', status: 'APPROVED', required: false },
                { checkId: 'c-ec', checkType: 'EMERGENCY_CONTACT', status: 'APPROVED', required: false },
                { checkId: 'c-ref', checkType: 'PREVIOUS_EMPLOYMENT', status: 'APPROVED', required: false },
                { checkId: 'c-pcc', checkType: 'POLICE_VERIFICATION', status: 'RECHECK_DUE', required: false },
                { checkId: 'c-skill', checkType: 'SKILL_CERTIFICATE', status: 'APPROVED', required: false },
                { checkId: 'c-lic', checkType: 'LICENSE', status: 'SUBMITTED', required: false, applicability: 'NOT_APPLICABLE' },
              ],
            },
          } as never;
        }
        if (url.endsWith('/references')) return { data: [] } as never;
        if (url.endsWith('/availability')) return { data: {} } as never;
        if (url.endsWith('/01a2590a-e622-721f-9f1c-07642446ea4b')) {
          return {
            data: {
              id: '01a2590a-e622-721f-9f1c-07642446ea4b',
              name: 'Verify',
              onboardingStatus: 'SUBMITTED',
              applicationReference: 'SEVA00000088',
              categories: [{ id: 'cat-cook', code: 'COOK', name: 'Cook' }],
            },
          } as never;
        }
        throw new Error(`Unexpected GET ${url}`);
      });

      const dossier = await repo.getDossierById('01a2590a-e622-721f-9f1c-07642446ea4b');
      expect(dossier?.status).toBe('APPROVED');
      expect(dossier?.applicationStatus).toBe('VERIFIED');

      vi.spyOn(verificationRepository, 'getDossierById').mockResolvedValue(dossier);
      renderDossierModal(dossier!);

      const dialog = await screen.findByRole('dialog');
      expect(within(dialog).getAllByText('Verified').length).toBeGreaterThanOrEqual(2);
      expect(within(dialog).queryByText('Pending review')).not.toBeInTheDocument();
    });

    it('preserves Pending review, In review, and Action required badges on intermediate applications', async () => {
      const states: Array<{
        status: VerificationDossier['status'];
        applicationStatus: string;
        expectedLabel: string;
      }> = [
        { status: 'PENDING_REVIEW', applicationStatus: 'SUBMITTED', expectedLabel: 'Pending review' },
        { status: 'IN_REVIEW', applicationStatus: 'UNDER_REVIEW', expectedLabel: 'In review' },
        { status: 'ACTION_REQUIRED', applicationStatus: 'CORRECTIONS_REQUIRED', expectedLabel: 'Action required' },
      ];

      for (const s of states) {
        const dossier: VerificationDossier = {
          id: `w-${s.status}`,
          workerId: `w-${s.status}`,
          workerName: `Worker ${s.status}`,
          category: 'Cook',
          locality: 'Hyderabad',
          phoneMasked: '+91 90000 *****',
          submissionTime: '2026-12-09T04:25:42.822Z',
          status: s.status,
          applicationStatus: s.applicationStatus,
          preCheckOtpVerified: true,
          checks: mapChecks([
            { checkId: 'c1', checkType: 'IDENTITY', status: s.status === 'ACTION_REQUIRED' ? 'REJECTED' : 'SUBMITTED', required: true },
          ]),
        };
        vi.spyOn(verificationRepository, 'getDossierById').mockResolvedValue(dossier);
        const view = renderDossierModal(dossier);
        const dialog = await screen.findByRole('dialog');
        expect(within(dialog).getAllByText(s.expectedLabel).length).toBeGreaterThan(0);
        view.unmount();
      }
    });
  });

  describe('Issue 4: Language formatter resolves ko to Korean and displays custom languages safely', () => {
    it('formats ko as Korean alongside Indian languages and renders SEVA00000090 languages in Step 1', async () => {
      expect(formatLanguageName('ko')).toBe('Korean');
      expect(formatLanguageName('KO')).toBe('Korean');
      expect(formatLanguageName('Korean')).toBe('Korean');
      expect(formatLanguageName('Tulu')).toBe('Tulu');
      expect(formatLanguageName('xyz')).toBe('xyz');
      expect(formatLanguageName('')).toBe('');
      expect(formatLanguageName(null)).toBe('');

      expect(formatLanguageList(['en', 'hi', 'kn', 'ko', 'ml', 'ta', 'te'])).toBe(
        'English, Hindi, Kannada, Korean, Malayalam, Tamil, Telugu'
      );
      expect(languagesMatchFilter(['en', 'ko'], 'Korean')).toBe(true);
      expect(languagesMatchFilter(['en', 'Korean'], 'ko')).toBe(true);

      const dossierSEVA90: VerificationDossier = {
        id: '01a25954-d903-700e-b2a3-ef67e5e3aa7c',
        workerId: '01a25954-d903-700e-b2a3-ef67e5e3aa7c',
        applicationId: 'SEVA00000090',
        workerName: 'Correction',
        category: 'Babysitter',
        locality: 'Hyderabad',
        phoneMasked: '+91 98000 *****',
        languages: ['en', 'hi', 'kn', 'ko', 'ml', 'ta', 'te'],
        submissionTime: '2026-12-09T04:25:42.822Z',
        status: 'ACTION_REQUIRED',
        applicationStatus: 'ACTION_REQUIRED',
        preCheckOtpVerified: true,
        checks: mapChecks([{ checkId: 'c1', checkType: 'IDENTITY', status: 'REJECTED', required: true }]),
      };
      vi.spyOn(verificationRepository, 'getDossierById').mockResolvedValue(dossierSEVA90);

      renderDossierModal(dossierSEVA90);
      expect(await screen.findByTestId('dossier-languages-value')).toHaveTextContent(
        'English, Hindi, Kannada, Korean, Malayalam, Tamil, Telugu'
      );
    });
  });

  describe('Issue 5: Single consolidated remarks input during Final Approval & Confirmation', () => {
    it('shows only Step 4 Executive Review remarks input and renders a read-only summary inside Confirmation dialog', async () => {
      const user = userEvent.setup();
      const approveSpy = vi.spyOn(verificationRepository, 'approveApplicationAndOnboardWorker').mockResolvedValue({
        success: true,
        workerId: '01a25a66-c7b9-707d-a0e6-78ba5a14d9b0',
        status: 'VERIFIED',
        activated: false,
        signedOff: true,
      });

      const workerCheckDossier: VerificationDossier = {
        id: '01a25a66-c7b9-707d-a0e6-78ba5a14d9b0',
        workerId: '01a25a66-c7b9-707d-a0e6-78ba5a14d9b0',
        applicationId: 'SEVA00000092',
        workerName: 'Check',
        category: 'Elderly Care Helper',
        categories: ['Elderly Care Helper'],
        locality: 'Hyderabad',
        phoneMasked: '+91 98000 *****',
        submissionTime: '2026-12-09T04:25:42.822Z',
        status: 'IN_REVIEW',
        applicationStatus: 'UNDER_REVIEW',
        level: 'VERIFIED',
        preCheckOtpVerified: true,
        requiredChecks: ['IDENTITY', 'ADDRESS', 'EMERGENCY_CONTACT', 'POLICE_VERIFICATION'],
        submittedDocuments: [
          {
            id: 'd1',
            documentId: 'd1',
            documentTypeName: 'Aadhaar',
            checkType: 'IDENTITY',
            checkId: 'c1',
            status: 'APPROVED',
            available: true,
            reviewable: true,
          },
          {
            id: 'd2',
            documentId: 'd2',
            documentTypeName: 'Address Proof',
            checkType: 'ADDRESS',
            checkId: 'c2',
            status: 'APPROVED',
            available: true,
            reviewable: true,
          },
        ],
        checks: mapChecks([
          { checkId: 'c1', checkType: 'IDENTITY', status: 'APPROVED', required: true },
          { checkId: 'c2', checkType: 'ADDRESS', status: 'APPROVED', required: false },
          { checkId: 'c3', checkType: 'EMERGENCY_CONTACT', status: 'APPROVED', required: false },
          { checkId: 'c4', checkType: 'POLICE_VERIFICATION', status: 'APPROVED', required: false },
        ]),
      };

      vi.spyOn(verificationRepository, 'getDossierById').mockResolvedValue(workerCheckDossier);
      renderDossierModal(workerCheckDossier);

      const dialog = await screen.findByRole('dialog');
      await user.click(within(dialog).getByTestId('step-bubble-4'));

      const remarksBox = await within(dialog).findByTestId('step4-executive-remarks-input');
      await user.type(remarksBox, 'Verified elderly care references and background checks.');

      await user.click(within(dialog).getByTestId('approve-verification-worker-btn'));

      // Confirmation modal renders read-only summary instead of a second duplicate remarks textarea
      expect(await screen.findByText(/Confirm Worker Approval & Platform Onboarding/i)).toBeInTheDocument();
      expect(screen.queryByText(/Supervisor Sign-Off Remarks \(Optional\)/i)).not.toBeInTheDocument();
      expect(screen.queryByPlaceholderText(/Enter formal sign-off remarks/i)).not.toBeInTheDocument();

      const summary = screen.getByTestId('confirm-approval-remarks-summary');
      expect(summary).toHaveTextContent('Verified elderly care references and background checks.');

      await user.click(screen.getByRole('button', { name: /Confirm Final Approval/i }));
      await waitFor(() => {
        expect(approveSpy).toHaveBeenCalledWith(
          '01a25a66-c7b9-707d-a0e6-78ba5a14d9b0',
          'Verified elderly care references and background checks.'
        );
      });
    });
  });
});
