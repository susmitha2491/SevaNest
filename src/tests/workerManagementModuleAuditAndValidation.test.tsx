import { describe, it, expect, beforeEach, vi } from 'vitest';
import { render, screen, fireEvent } from '@testing-library/react';
import { RouterProvider, createMemoryRouter } from 'react-router-dom';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { routes } from '../app/router/routes';
import { useAuthStore } from '../core/auth/authStore';
import { PERMISSIONS } from '../core/rbac/permissions';
import { ForbiddenError } from '../core/errors/DomainError';
import { formatPhoneNumber } from '../core/utils/phoneDirectory';
import { workerRepository, mapBackendWorkerDetailToWorkerDetail } from '../features/workers/data/workerRepository';
import type { IWorkerRepository, WorkerDetail } from '../features/workers/domain/types';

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
  };
}

describe('Worker Management Module Audit & Validation (PRD Section 7 & Section 3 Compliance)', () => {
  beforeEach(() => {
    useAuthStore.getState().clearSession();
  });

  describe('1. PRD Section 7: Six Core Worker Management Capabilities', () => {
    beforeEach(() => {
      useAuthStore.getState().setSession(
        {
          id: 'ops-01',
          name: 'Operations Admin',
          email: 'operations.admin@sevanest.internal',
          role: 'OPERATIONS_ADMIN',
          permissions: [
            PERMISSIONS.DASHBOARD_VIEW,
            PERMISSIONS.WORKER_VIEW,
            PERMISSIONS.WORKERS_MANAGE,
            PERMISSIONS.WORKERS_MANAGE_STATUS,
            PERMISSIONS.VERIFICATION_REVIEW,
            PERMISSIONS.VERIFICATION_DOCUMENT_VIEW,
          ],
        },
        'ops-token'
      );
    });

    it('renders the roster displaying Profiles, Skills, Ratings, Availability, and Account Statuses', async () => {
      renderApp('/workers');

      expect(
        await screen.findByText('Domestic Worker Roster & Profiles', {}, { timeout: 5000 })
      ).toBeInTheDocument();
      expect(await screen.findByText('Sunita Devi')).toBeInTheDocument();
      expect(await screen.findByText('Ramesh Yadav')).toBeInTheDocument();

      // Contacts displayed masked by default beneath worker name (Worker ID column omitted from main table)
      expect(screen.getAllByText(/\+91 \*{6}3210/i).length).toBeGreaterThan(0);
      expect(screen.queryByText(/\+91 98765 43210/i)).not.toBeInTheDocument();
      expect(screen.queryByText('W-10482')).not.toBeInTheDocument();

      // Primary skills & compact experience
      expect(screen.getAllByText('House Maid').length).toBeGreaterThan(0);
      expect(screen.getAllByText('Driver').length).toBeGreaterThan(0);
      expect(screen.getAllByText(/\d+ yrs/i).length).toBeGreaterThan(0);

      // Account status badges
      expect(screen.getAllByText('Active').length).toBeGreaterThan(0);
    });

    it('removes independent KYC Approve and Reject actions from Worker Management and displays verification status as read-only', async () => {
      renderApp('/workers');

      expect(await screen.findByText('Ramesh Yadav')).toBeInTheDocument();

      // Independent KYC Approve and Reject buttons are NOT present in Worker Management
      expect(screen.queryByRole('button', { name: /Approve verification for Ramesh Yadav/i })).not.toBeInTheDocument();
      expect(screen.queryByRole('button', { name: /Reject verification for Ramesh Yadav/i })).not.toBeInTheDocument();

      // Worker roster renders clean View Profile action
      const viewBtn = screen.getByRole('button', { name: 'View profile for Ramesh Yadav' });
      expect(viewBtn).toBeInTheDocument();

      // Verification status is displayed as read-only information
      expect(screen.getAllByText('Pending').length).toBeGreaterThan(0);
    });

    it('opens WorkerDetailModal and renders the simplified 2-step workflow without route deviation', async () => {
      renderApp('/workers');

      expect(await screen.findByText('Sunita Devi')).toBeInTheDocument();
      const viewButtons = screen.getAllByRole('button', { name: /View profile for Sunita Devi/i });
      const actionBtn = viewButtons.find((el) => el.tagName === 'BUTTON');
      expect(actionBtn).toBeDefined();
      fireEvent.click(actionBtn!);

      // Modal opens in Step 1: Worker Information
      expect(await screen.findByText('Sunita Devi', { selector: 'h2' })).toBeInTheDocument();
      expect(screen.getByText('1. Worker Information')).toBeInTheDocument();
      expect(screen.getByText('2. KYC Verification')).toBeInTheDocument();

      // Step 1: Basic Information and profile details
      expect(screen.getByText('Primary Skill & Experience')).toBeInTheDocument();
      expect(screen.getByText('Address & Locality')).toBeInTheDocument();
      expect(screen.getByText('5 Years Experience')).toBeInTheDocument();
      expect(screen.getByText('Hindi, Telugu')).toBeInTheDocument();
      expect(screen.getByText('Available for Immediate Allocation')).toBeInTheDocument();
      expect(screen.getByText('₹18,000 / month')).toBeInTheDocument();
      expect(screen.getByText('Deep Cleaning')).toBeInTheDocument();

      // Navigate to Step 2: KYC Verification
      const nextBtn = screen.getByRole('button', { name: /Next: Verify KYC/i });
      fireEvent.click(nextBtn);

      expect(await screen.findByText(/KYC Verification & Compliance/i)).toBeInTheDocument();
      expect(screen.getAllByText(/Aadhaar (Card \(Front & Back\)|Identity Card)/i).length).toBeGreaterThan(0);
      expect(screen.getAllByText('XXXX-XXXX-8921').length).toBeGreaterThan(0);
      expect(screen.getAllByRole('button', { name: /Back to Worker Information/i }).length).toBeGreaterThan(0);
    });
  });

  describe('2. Data Integrity & Non-Fabrication of Production Fields', () => {
    it('mapBackendWorkerDetailToWorkerDetail does NOT fabricate documents, compensation, or languages when omitted by backend', () => {
      const rawBackendWorker = {
        id: 'W-99999',
        fullName: 'Anita Sharma',
        category: 'Cook',
        locality: 'Kondapur',
        status: 'ACTIVE',
        // Optional fields explicitly omitted by backend:
        // documents: omitted
        // languages: omitted
        // expectedSalary: omitted
        // bio: omitted
      };

      const mapped = mapBackendWorkerDetailToWorkerDetail(rawBackendWorker);

      // Verify no fake documents were fabricated
      expect(mapped.documents).toEqual([]);

      // Verify no fake salary expectation was fabricated
      expect(mapped.expectedCompensation).toBeUndefined();

      // Verify no fake languages were fabricated
      expect(mapped.languages).toEqual([]);

      // Verify no fake biography text was fabricated
      expect(mapped.bio).toBe('');
    });

    it('renders honest fallback messages ("Not specified", "No KYC documents") when optional fields are empty', async () => {
      // Mock worker repository returning a worker with no documents and no salary expectation
      vi.spyOn(workerRepository, 'getWorkerById').mockResolvedValueOnce({
        id: 'W-99999',
        name: 'Anita Sharma',
        category: 'Cook',
        categories: ['Cook'],
        experienceYears: 2,
        ratingAverage: 0,
        totalReviews: 0,
        locality: 'Kondapur',
        serviceRadiusKm: 5,
        languages: [],
        bio: '',
        isFullyVerified: false,
        status: 'ACTIVE',
        phoneMasked: '+91 91234 *****',
        documents: [],
        verification: {
          phoneOtpVerified: true,
          identityProofStatus: 'PENDING',
          addressProofStatus: 'PENDING',
          criminalRecordStatus: 'PENDING',
          skillProofStatus: 'NOT_APPLICABLE',
          referenceCheckStatus: 'PENDING',
        },
        activeEngagementsCount: 0,
        completedBookingsCount: 0,
        replacementsIncurred: 0,
        recentEngagements: [],
        internalNotes: [],
      });

      useAuthStore.getState().setSession(
        {
          id: 'ops-01',
          name: 'Operations Admin',
          email: 'operations.admin@sevanest.internal',
          role: 'OPERATIONS_ADMIN',
          permissions: [
            PERMISSIONS.WORKER_VIEW,
            PERMISSIONS.WORKERS_MANAGE_STATUS,
            PERMISSIONS.VERIFICATION_DOCUMENT_VIEW,
          ],
        },
        'ops-token'
      );

      renderApp('/workers?workerId=W-99999');

      expect(await screen.findByText('Anita Sharma', { selector: 'h2' })).toBeInTheDocument();

      // Check Step 1: Professional Profile details
      const notSpecifiedElements = await screen.findAllByText(/Not specified/);
      expect(notSpecifiedElements.length).toBeGreaterThan(0);
      expect(screen.getByText('No biography provided by applicant.')).toBeInTheDocument();

      // Check Step 2: Documents Vault via Next: Verify KYC
      fireEvent.click(screen.getByRole('button', { name: /Next: Verify KYC/i }));
      expect(await screen.findByText('No verification documents submitted yet')).toBeInTheDocument();
    });

    it('never reconstructs masked phone numbers with fake digits when revealing contact', async () => {
      // Worker with only masked phone and no unmasked raw phone in backend response
      vi.spyOn(workerRepository, 'getWorkerById').mockResolvedValueOnce({
        id: 'W-88888',
        name: 'Meena Bai',
        category: 'House Maid',
        experienceYears: 3,
        ratingAverage: 4.2,
        totalReviews: 10,
        locality: 'Madhapur',
        serviceRadiusKm: 5,
        languages: ['Telugu'],
        bio: '',
        isFullyVerified: true,
        status: 'ACTIVE',
        phoneMasked: '+91 99887 *****',
        phone: undefined, // Backend has not supplied unmasked phone
        mobile: undefined,
        documents: [],
        verification: {
          phoneOtpVerified: true,
          identityProofStatus: 'VERIFIED',
          addressProofStatus: 'VERIFIED',
          criminalRecordStatus: 'VERIFIED',
          skillProofStatus: 'NOT_APPLICABLE',
          referenceCheckStatus: 'VERIFIED',
        },
        activeEngagementsCount: 0,
        completedBookingsCount: 5,
        replacementsIncurred: 0,
        recentEngagements: [],
        internalNotes: [],
      });

      useAuthStore.getState().setSession(
        {
          id: 'ops-01',
          name: 'Operations Admin',
          email: 'operations.admin@sevanest.internal',
          role: 'OPERATIONS_ADMIN',
          permissions: [PERMISSIONS.WORKER_VIEW],
        },
        'ops-token'
      );

      renderApp('/workers?workerId=W-88888');

      expect(await screen.findByText('Meena Bai', { selector: 'h2' })).toBeInTheDocument();

      // Contact details are rendered directly in Step 1 without toggle buttons
      expect(await screen.findByText('+91 99887 *****')).toBeInTheDocument();
      expect(screen.queryByRole('button', { name: /reveal contact/i })).not.toBeInTheDocument();
    });
  });

  describe('3. Role-Based Access Control on Worker Management', () => {
    it('Verification Executive can view workers and inspect KYC documents, but cannot perform disciplinary status changes', async () => {
      useAuthStore.getState().setSession(
        {
          id: 'verif-01',
          name: 'Verification Executive',
          email: 'verification.executive@sevanest.internal',
          role: 'VERIFICATION_EXECUTIVE',
          permissions: [
            PERMISSIONS.WORKER_VIEW,
            PERMISSIONS.VERIFICATION_REVIEW,
            PERMISSIONS.VERIFICATION_DECIDE,
            PERMISSIONS.VERIFICATION_DOCUMENT_VIEW,
            // Notice: Lacks WORKERS_MANAGE_STATUS and WORKERS_MANAGE
          ],
        },
        'verif-token'
      );

      renderApp('/workers');

      expect(await screen.findByText('Sunita Devi')).toBeInTheDocument();

      // Independent Approve and Reject are removed from Worker Management; View Profile is rendered
      expect(screen.queryByRole('button', { name: /Approve verification for Meena Bai/i })).not.toBeInTheDocument();
      expect(screen.queryByRole('button', { name: /Reject verification for Meena Bai/i })).not.toBeInTheDocument();
      expect(screen.getByRole('button', { name: 'View profile for Meena Bai' })).toBeInTheDocument();

      // Disciplinary buttons (Suspend / Blacklist / Reinstate) are blocked by PermissionGate
      expect(screen.queryByRole('button', { name: /Discipline worker Sunita Devi/i })).not.toBeInTheDocument();
      expect(screen.queryByRole('button', { name: /Blacklist worker Sunita Devi/i })).not.toBeInTheDocument();
    });

    it('User without WORKER_VIEW permission is blocked from accessing /workers route', async () => {
      useAuthStore.getState().setSession(
        {
          id: 'supp-01',
          name: 'Support Executive',
          email: 'support.executive@sevanest.internal',
          role: 'SUPPORT_EXECUTIVE',
          permissions: [
            PERMISSIONS.SUPPORT_VIEW,
            PERMISSIONS.SUPPORT_MANAGE,
            // Lacks WORKER_VIEW
          ],
        },
        'supp-token'
      );

      renderApp('/workers');

      // Route guard displays Access Restricted
      expect(await screen.findByRole('heading', { name: /Access Restricted/i })).toBeInTheDocument();
      expect(screen.getByText(/Required permission: worker\.view/i)).toBeInTheDocument();
      expect(screen.queryByText('Domestic Worker Roster & Profiles')).not.toBeInTheDocument();
    });
  });

  describe('4. Error and Loading States', () => {
    it('displays error state with functional Retry button when worker list query fails', async () => {
      const getWorkersSpy = vi.spyOn(workerRepository, 'getWorkers').mockRejectedValueOnce(
        new Error('Unable to connect to SevaNest Backend API')
      );

      useAuthStore.getState().setSession(
        {
          id: 'ops-01',
          name: 'Operations Admin',
          email: 'operations.admin@sevanest.internal',
          role: 'OPERATIONS_ADMIN',
          permissions: [PERMISSIONS.WORKER_VIEW],
        },
        'ops-token'
      );

      renderApp('/workers');

      expect(await screen.findByText('Failed to load domestic worker roster.')).toBeInTheDocument();
      const retryBtn = screen.getByRole('button', { name: 'Retry' });
      expect(retryBtn).toBeInTheDocument();

      // Clicking retry triggers a new fetch
      fireEvent.click(retryBtn);
      expect(getWorkersSpy).toHaveBeenCalledTimes(2);
    });
  });

  describe('5. Emergency Contact Display, Backend Reveal & RBAC', () => {
    const baseDetail: WorkerDetail = {
      id: 'W-DOLL-01',
      name: 'Doll',
      mobile: '+91 90000 00001',
      phoneMasked: '+91 90000 *****',
      category: 'Cook',
      locality: 'Hyderabad',
      experienceYears: 3,
      experienceMonths: 36,
      ratingAverage: 4.5,
      totalReviews: 0,
      status: 'ACTIVE',
      verificationStatus: 'VERIFIED',
      isFullyVerified: true,
      matchingEligible: true,
      availability: 'AVAILABLE',
      createdAt: '2026-12-03T14:54:23.693Z',
      serviceRadiusKm: 10,
      languages: ['Hindi'],
      bio: '',
      documents: [],
      verification: {
        phoneOtpVerified: true,
        identityProofStatus: 'VERIFIED',
        addressProofStatus: 'VERIFIED',
        criminalRecordStatus: 'VERIFIED',
        skillProofStatus: 'NOT_APPLICABLE',
        referenceCheckStatus: 'VERIFIED',
      },
      activeEngagementsCount: 0,
      completedBookingsCount: 0,
      replacementsIncurred: 0,
      recentEngagements: [],
      internalNotes: [],
    };

    it('displays real emergency contact details directly via audited reveal API for authorized users without Reveal Contact or DEC-09 chrome', async () => {
      vi.spyOn(workerRepository, 'getWorkerById').mockResolvedValue({
        ...baseDetail,
        hasEmergencyContact: true,
        emergencyContact: null,
      });
      const revealSpy = vi
        .spyOn(workerRepository as Required<IWorkerRepository>, 'revealEmergencyContact')
        .mockResolvedValue({
          name: 'Dolly',
          mobile: '+919494884848',
        });

      useAuthStore.getState().setSession(
        {
          id: 'super-01',
          name: 'Super Admin',
          email: 'sevanest@admin.in',
          role: 'SUPER_ADMIN',
          permissions: [PERMISSIONS.WORKER_VIEW, PERMISSIONS.WORKER_REVEAL_EMERGENCY_CONTACT],
        },
        'super-token'
      );

      renderApp('/workers?workerId=W-DOLL-01');

      expect(await screen.findByText('Dolly')).toBeInTheDocument();
      expect(screen.getByText(formatPhoneNumber('+919494884848'))).toBeInTheDocument();
      expect(revealSpy).toHaveBeenCalledWith('W-DOLL-01', expect.any(String));

      // Unnecessary legacy UI elements & fabricated relationship fallback must be absent
      expect(screen.queryByRole('button', { name: /Reveal Contact/i })).not.toBeInTheDocument();
      expect(screen.queryByText(/Registered on file/i)).not.toBeInTheDocument();
      expect(screen.queryByText(/DEC-09/i)).not.toBeInTheDocument();
      expect(screen.queryByText(/Immediate Family/i)).not.toBeInTheDocument();
      expect(screen.queryByText(/Relationship with Worker/i)).not.toBeInTheDocument();
    });

    it('renders Relationship with Worker when backend provides it', async () => {
      vi.spyOn(workerRepository, 'getWorkerById').mockResolvedValue({
        ...baseDetail,
        hasEmergencyContact: true,
        emergencyContact: null,
      });
      vi.spyOn(workerRepository as Required<IWorkerRepository>, 'revealEmergencyContact').mockResolvedValue({
        name: 'Dolly',
        mobile: '+919494884848',
        relationship: 'Sister',
      });

      useAuthStore.getState().setSession(
        {
          id: 'super-01',
          name: 'Super Admin',
          email: 'sevanest@admin.in',
          role: 'SUPER_ADMIN',
          permissions: [PERMISSIONS.WORKER_VIEW, PERMISSIONS.WORKER_REVEAL_EMERGENCY_CONTACT],
        },
        'super-token'
      );

      renderApp('/workers?workerId=W-DOLL-01');

      const section = await screen.findByTestId('emergency-contact-details');
      expect(await screen.findByText('Sister')).toBeInTheDocument();
      expect(section).toHaveTextContent(/Relationship with Worker:\s*Sister/i);
    });

    it('shows "Not provided" when emergency contact is missing', async () => {
      vi.spyOn(workerRepository, 'getWorkerById').mockResolvedValue({
        ...baseDetail,
        id: 'W-MISSING-EC',
        hasEmergencyContact: false,
        emergencyContact: null,
      });
      const revealSpy = vi.spyOn(workerRepository as Required<IWorkerRepository>, 'revealEmergencyContact');

      useAuthStore.getState().setSession(
        {
          id: 'super-01',
          name: 'Super Admin',
          email: 'sevanest@admin.in',
          role: 'SUPER_ADMIN',
          permissions: [PERMISSIONS.WORKER_VIEW, PERMISSIONS.WORKER_REVEAL_EMERGENCY_CONTACT],
        },
        'super-token'
      );

      renderApp('/workers?workerId=W-MISSING-EC');

      const section = await screen.findByTestId('emergency-contact-details');
      expect(section).toHaveTextContent(/Emergency Contact Name:\s*Not provided/i);
      expect(section).toHaveTextContent(/Emergency Contact Mobile Number:\s*Not provided/i);
      expect(section).not.toHaveTextContent(/Relationship with Worker/i);
      expect(revealSpy).not.toHaveBeenCalled();
    });

    it('does not expose emergency contact PII or invoke reveal API when user lacks worker.reveal_emergency_contact permission', async () => {
      vi.spyOn(workerRepository, 'getWorkerById').mockResolvedValue({
        ...baseDetail,
        hasEmergencyContact: true,
        emergencyContact: {
          name: 'Dolly Secret',
          mobile: '+919494884848',
          relationship: 'Sister',
        },
      });
      const revealSpy = vi
        .spyOn(workerRepository as Required<IWorkerRepository>, 'revealEmergencyContact')
        .mockRejectedValue(new ForbiddenError('You do not have permission to perform this action'));

      useAuthStore.getState().setSession(
        {
          id: 'verif-01',
          name: 'Verification Executive',
          email: 'verification.executive@sevanest.example.com',
          role: 'VERIFICATION_EXECUTIVE',
          permissions: [PERMISSIONS.WORKER_VIEW, PERMISSIONS.VERIFICATION_REVIEW],
        },
        'verif-token'
      );

      renderApp('/workers?workerId=W-DOLL-01');

      expect(await screen.findByTestId('emergency-contact-restricted')).toBeInTheDocument();
      expect(screen.queryByText('Dolly Secret')).not.toBeInTheDocument();
      expect(screen.queryByText('+91 94948 84848')).not.toBeInTheDocument();
      expect(screen.queryByText('Sister')).not.toBeInTheDocument();
      expect(revealSpy).not.toHaveBeenCalled();
    });
  });
});
