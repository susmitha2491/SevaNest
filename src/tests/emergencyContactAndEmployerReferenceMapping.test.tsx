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
import { workerRepository } from '../features/workers/data/workerRepository';
import { httpClient } from '../core/api/httpClient';
import { useAuthStore } from '../core/auth/authStore';
import { PERMISSIONS } from '../core/rbac/permissions';
import { getDefaultPermissionsForRole } from '../features/auth/data/authRepository';
import { VerificationDossier } from '../features/verification/domain/types';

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

function buildDossierSEVA88(overrides: Partial<VerificationDossier> = {}): VerificationDossier {
  const checks = mapChecks([
    { checkId: 'chk-id-88', checkType: 'IDENTITY', status: 'APPROVED', required: true },
    { checkId: 'chk-addr-88', checkType: 'ADDRESS', status: 'APPROVED', required: false },
    { checkId: 'chk-ec-88', checkType: 'EMERGENCY_CONTACT', status: 'APPROVED', required: false },
    {
      checkId: 'chk-ref-88',
      checkType: 'PREVIOUS_EMPLOYMENT',
      status: 'APPROVED',
      required: false,
      remarks: 'verified all',
    },
    { checkId: 'chk-pcc-88', checkType: 'POLICE_VERIFICATION', status: 'APPROVED', required: false },
  ]);

  return {
    id: '01a2590a-e622-721f-9f1c-07642446ea4b',
    workerId: '01a2590a-e622-721f-9f1c-07642446ea4b',
    applicationId: 'SEVA00000088',
    workerName: 'Verify',
    category: 'Cook',
    categories: ['Cook'],
    locality: 'HITEC City, Hyderabad',
    experienceYears: 6,
    experienceMonths: 72,
    phone: '+919767873481',
    phoneMasked: '+91 97678 *****',
    languages: ['en', 'hi', 'kn', 'ml', 'te'],
    submissionTime: '2026-12-09T04:25:42.822Z',
    status: 'APPROVED',
    applicationStatus: 'VERIFIED',
    level: 'VERIFIED',
    signedOffAt: '2026-12-09T04:45:32.705Z',
    preCheckOtpVerified: true,
    hasEmergencyContact: true,
    emergencyContact: undefined,
    previousEmployer: {
      name: 'Varied',
      mobile: '+919767345131',
      phone: '+919767345131',
    },
    requiredChecks: ['IDENTITY'],
    submittedDocuments: [
      {
        id: 'doc-id-88',
        documentId: 'doc-id-88',
        documentTypeName: 'Aadhaar Identity Card',
        checkType: 'IDENTITY',
        checkId: 'chk-id-88',
        status: 'UPLOADED',
        available: true,
        reviewable: true,
      },
      {
        id: 'doc-addr-88',
        documentId: 'doc-addr-88',
        documentTypeName: 'Address Proof',
        checkType: 'ADDRESS',
        checkId: 'chk-addr-88',
        status: 'UPLOADED',
        available: true,
        reviewable: true,
      },
    ],
    checks,
    ...overrides,
  };
}

describe('Emergency Contact Relationship & Employer Reference Details Mapping', () => {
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

  it('1. Displays emergency contact name, mobile number, and relationship in Step 1 when supplied by backend/reveal', async () => {
    const revealSpy = vi
      .spyOn(workerRepository as Required<typeof workerRepository>, 'revealEmergencyContact')
      .mockResolvedValue({
        name: 'Review',
        mobile: '+919764943191',
        relationship: 'Friend',
      });

    const dossier = buildDossierSEVA88();
    vi.spyOn(verificationRepository, 'getDossierById').mockResolvedValue(dossier);

    renderDossierModal(dossier);
    const ecSection = await screen.findByTestId('step1-emergency-contact-section');

    expect(await within(ecSection).findByText('Review')).toBeInTheDocument();
    expect(within(ecSection).getByText(/\+91 97649 43191/)).toBeInTheDocument();
    expect(within(ecSection).getByText('Friend')).toBeInTheDocument();
    expect(revealSpy).toHaveBeenCalledTimes(1);
  });

  it('2. RealVerificationRepository maps previousEmployer.mobile and audited references relationship cleanly and displays them in Step 3', async () => {
    const user = userEvent.setup();
    const realRepo = new RealVerificationRepository();

    vi.spyOn(httpClient, 'get').mockImplementation(async (url: string) => {
      if (url.endsWith('/verification')) {
        return {
          data: {
            workerId: '01a2590a-e622-721f-9f1c-07642446ea4b',
            applicationReference: 'SEVA00000088',
            applicationStatus: 'VERIFIED',
            level: 'VERIFIED',
            signedOffAt: '2026-12-09T04:45:32.705Z',
            requiredChecks: ['IDENTITY'],
            checks: [
              { checkId: 'chk-id-88', checkType: 'IDENTITY', status: 'APPROVED', required: true },
              { checkId: 'chk-ec-88', checkType: 'EMERGENCY_CONTACT', status: 'APPROVED', required: false },
              {
                checkId: 'chk-ref-88',
                checkType: 'PREVIOUS_EMPLOYMENT',
                status: 'APPROVED',
                required: false,
                remarks: 'verified all',
              },
            ],
          },
        } as never;
      }
      if (url.endsWith('/references')) {
        return {
          data: [
            {
              id: 'ref-88-1',
              name: 'Varied',
              mobile: '+919767345131',
              relationship: 'Previous Employer',
            },
          ],
        } as never;
      }
      if (url.endsWith('/availability')) {
        return { data: {} } as never;
      }
      if (url.endsWith('/01a2590a-e622-721f-9f1c-07642446ea4b')) {
        return {
          data: {
            id: '01a2590a-e622-721f-9f1c-07642446ea4b',
            name: 'Verify',
            mobile: '+919767873481',
            applicationReference: 'SEVA00000088',
            hasEmergencyContact: true,
            emergencyContact: null,
            previousEmployer: {
              name: 'Varied',
              mobile: '+919767345131',
            },
            categories: [{ id: 'c1', code: 'COOK', name: 'Cook' }],
          },
        } as never;
      }
      throw new Error(`Unexpected GET ${url}`);
    });

    const mapped = await realRepo.getDossierById('01a2590a-e622-721f-9f1c-07642446ea4b');
    expect(mapped?.previousEmployer?.name).toBe('Varied');
    expect(mapped?.previousEmployer?.mobile).toBe('+919767345131');
    expect(mapped?.previousEmployer?.phone).toBe('+919767345131');
    expect(mapped?.references).toEqual([
      {
        id: 'ref-88-1',
        name: 'Varied',
        mobile: '+919767345131',
        relationship: 'Previous Employer',
      },
    ]);

    vi.spyOn(verificationRepository, 'getDossierById').mockResolvedValue(mapped);
    vi.spyOn(workerRepository as Required<typeof workerRepository>, 'revealEmergencyContact').mockResolvedValue({
      name: 'Review',
      mobile: '+919764943191',
      relationship: 'Friend',
    });

    renderDossierModal(mapped!);
    const dialog = await screen.findByRole('dialog');

    await user.click(within(dialog).getByTestId('step-bubble-3'));
    const refCard = await within(dialog).findByTestId('check-card-REFERENCE');
    await user.click(within(refCard).getByTestId('step3-view-btn-REFERENCE'));

    const refPanel = await within(dialog).findByTestId('step3-details-panel-REFERENCE');
    expect(within(refPanel).getByText('Varied')).toBeInTheDocument();
    expect(within(refPanel).getByText(/\+91 97673 45131/)).toBeInTheDocument();
    expect(within(refPanel).getByText('Previous Employer')).toBeInTheDocument();
  });

  it('3. Keeps Emergency Contact and Employer Reference strictly independent without cross-populating fields', async () => {
    const user = userEvent.setup();
    vi.spyOn(workerRepository as Required<typeof workerRepository>, 'revealEmergencyContact').mockResolvedValue({
      name: 'Review',
      mobile: '+919764943191',
      relationship: 'Friend',
    });

    const dossier = buildDossierSEVA88({
      previousEmployer: undefined,
      references: undefined,
    });
    vi.spyOn(verificationRepository, 'getDossierById').mockResolvedValue(dossier);

    renderDossierModal(dossier);
    const ecSection = await screen.findByTestId('step1-emergency-contact-section');
    expect(await within(ecSection).findByText('Review')).toBeInTheDocument();
    expect(within(ecSection).getByText('Friend')).toBeInTheDocument();

    await user.click(screen.getByTestId('step-bubble-3'));
    const refCard = await screen.findByTestId('check-card-REFERENCE');
    await user.click(within(refCard).getByTestId('step3-view-btn-REFERENCE'));

    const refPanel = await screen.findByTestId('step3-details-panel-REFERENCE');
    expect(within(refPanel).queryByText('Review')).not.toBeInTheDocument();
    expect(within(refPanel).queryByText(/97649 43191/)).not.toBeInTheDocument();
    expect(within(refPanel).queryByText('Friend')).not.toBeInTheDocument();
  });

  it('4. Shows honest "Not provided" fallback when backend omits emergency relationship or employer role, while still showing submitted mobile', async () => {
    const user = userEvent.setup();
    vi.spyOn(workerRepository as Required<typeof workerRepository>, 'revealEmergencyContact').mockResolvedValue({
      name: 'Review',
      mobile: '+919764943191',
    });

    // Exact live SEVA00000088 backend shape: previousEmployer has { name, mobile } without role/relationship
    const dossier = buildDossierSEVA88({
      previousEmployer: {
        name: 'Varied',
        mobile: '+919767345131',
      },
      references: [],
    });
    vi.spyOn(verificationRepository, 'getDossierById').mockResolvedValue(dossier);

    renderDossierModal(dossier);
    const ecSection = await screen.findByTestId('step1-emergency-contact-section');
    expect(await within(ecSection).findByText('Review')).toBeInTheDocument();
    expect(within(ecSection).getByText(/\+91 97649 43191/)).toBeInTheDocument();
    expect(within(ecSection).getByText('Not provided')).toBeInTheDocument();

    await user.click(screen.getByTestId('step-bubble-3'));
    const refCard = await screen.findByTestId('check-card-REFERENCE');
    await user.click(within(refCard).getByTestId('step3-view-btn-REFERENCE'));

    const refPanel = await screen.findByTestId('step3-details-panel-REFERENCE');
    expect(within(refPanel).getByText('Varied')).toBeInTheDocument();
    expect(within(refPanel).getByText(/\+91 97673 45131/)).toBeInTheDocument();
    expect(within(refPanel).getByText('Not provided')).toBeInTheDocument();
  });

  it('5. Preserves WORKER_REVEAL_EMERGENCY_CONTACT RBAC restriction without blocking Step 3 Employer Reference details', async () => {
    const user = userEvent.setup();
    useAuthStore.setState({
      user: {
        id: 'verif-no-ec',
        name: 'Restricted Verification Exec',
        email: 'verif.restricted@sevanest.in',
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

    const revealSpy = vi.spyOn(
      workerRepository as Required<typeof workerRepository>,
      'revealEmergencyContact'
    );
    const dossier = buildDossierSEVA88({
      previousEmployer: {
        name: 'Varied',
        mobile: '+919767345131',
        relationship: 'Former Employer',
      },
    });
    vi.spyOn(verificationRepository, 'getDossierById').mockResolvedValue(dossier);

    renderDossierModal(dossier);
    const ecSection = await screen.findByTestId('step1-emergency-contact-section');
    expect(within(ecSection).getByTestId('step1-emergency-contact-restricted')).toBeInTheDocument();
    await waitFor(() => {
      expect(revealSpy).not.toHaveBeenCalled();
    });

    await user.click(screen.getByTestId('step-bubble-3'));
    const refCard = await screen.findByTestId('check-card-REFERENCE');
    await user.click(within(refCard).getByTestId('step3-view-btn-REFERENCE'));

    const refPanel = await screen.findByTestId('step3-details-panel-REFERENCE');
    expect(within(refPanel).getByText('Varied')).toBeInTheDocument();
    expect(within(refPanel).getByText(/\+91 97673 45131/)).toBeInTheDocument();
    expect(within(refPanel).getByText('Former Employer')).toBeInTheDocument();
  });
});
