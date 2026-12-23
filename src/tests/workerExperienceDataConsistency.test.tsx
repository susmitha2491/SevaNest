import { render, screen, within, waitFor } from '@testing-library/react';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { MemoryRouter } from 'react-router-dom';
import { describe, it, expect, beforeEach, vi } from 'vitest';
import {
  extractWorkerExperience,
  formatExperienceShort,
  formatExperienceFull,
  formatExperienceBadge,
  hasExperienceValue,
} from '../shared/formatters/experience';
import { RealWorkerRepository, workerRepository } from '../features/workers/data/workerRepository';
import { RealVerificationRepository, clearWorkerEnrichmentCache } from '../features/verification/data/verificationRepository';
import { WorkersListPage } from '../features/workers/presentation/WorkersListPage';
import { WorkerVerificationReviewModal } from '../features/verification/presentation/WorkerVerificationReviewModal';
import { WorkerDetailModal } from '../features/workers/presentation/WorkerDetailModal';
import { httpClient } from '../core/api/httpClient';
import { useAuthStore } from '../core/auth/authStore';
import { PERMISSIONS } from '../core/rbac/permissions';
import { VerificationDossier } from '../features/verification/domain/types';
import { Worker, WorkerDetail } from '../features/workers/domain/types';

describe('Worker Experience Data Mapping, Formatting & Display Consistency', () => {
  let queryClient: QueryClient;

  beforeEach(() => {
    queryClient = new QueryClient({
      defaultOptions: {
        queries: { retry: false, gcTime: 0 },
        mutations: { retry: false },
      },
    });
    vi.restoreAllMocks();
    clearWorkerEnrichmentCache();

    useAuthStore.setState({
      user: {
        id: 'admin-super-1',
        name: 'Super Admin',
        email: 'super.admin@sevanest.example.com',
        role: 'SUPER_ADMIN',
        permissions: [
          PERMISSIONS.DASHBOARD_VIEW,
          PERMISSIONS.WORKER_VIEW,
          PERMISSIONS.WORKERS_MANAGE,
          PERMISSIONS.VERIFICATION_REVIEW,
          PERMISSIONS.VERIFICATION_DECIDE,
        ],
      },
      isAuthenticated: true,
    });
  });

  it('1. parses numeric, years/months, string, object, zero, and missing experience without defaulting missing to 0', () => {
    expect(extractWorkerExperience([{ experienceMonths: 0 }])).toEqual({
      experienceMonths: 0,
      experienceYears: 0,
    });
    expect(extractWorkerExperience([{ experienceMonths: 6 }])).toEqual({
      experienceMonths: 6,
      experienceYears: 0,
    });
    expect(extractWorkerExperience([{ experienceMonths: 18 }])).toEqual({
      experienceMonths: 18,
      experienceYears: 1,
    });
    expect(extractWorkerExperience([{ experienceYears: 2.5 }])).toEqual({
      experienceMonths: 30,
      experienceYears: 2,
    });
    expect(extractWorkerExperience([{ experience: { years: 3, months: 4 } }])).toEqual({
      experienceMonths: 40,
      experienceYears: 3,
    });
    expect(extractWorkerExperience([{ experience: '2 years 6 months' }])).toEqual({
      experienceMonths: 30,
      experienceYears: 2,
    });
    expect(extractWorkerExperience([{ experienceMonths: null }])).toEqual({
      experienceMonths: null,
      experienceYears: undefined,
    });
    expect(extractWorkerExperience([{}])).toEqual({
      experienceMonths: null,
      experienceYears: undefined,
    });

    expect(formatExperienceShort({ experienceMonths: 0 })).toBe('0 yrs');
    expect(formatExperienceFull({ experienceMonths: 0 })).toBe('0 Years');
    expect(formatExperienceBadge({ experienceMonths: 0 })).toBe('0 Yrs Exp');

    expect(formatExperienceShort({ experienceMonths: 6 })).toBe('6 mos');
    expect(formatExperienceFull({ experienceMonths: 6 })).toBe('6 Months');
    expect(formatExperienceBadge({ experienceMonths: 6 })).toBe('6 Mos Exp');

    expect(formatExperienceShort({ experienceMonths: 18 })).toBe('1 yr 6 mos');
    expect(formatExperienceFull({ experienceMonths: 18 })).toBe('1 Year 6 Months');
    expect(formatExperienceBadge({ experienceMonths: 18 })).toBe('1 Yr 6 Mos Exp');

    expect(formatExperienceShort({ experienceMonths: null, experienceYears: undefined })).toBe('Not provided');
    expect(formatExperienceFull({ experienceMonths: null, experienceYears: undefined })).toBe('Not provided');
    expect(formatExperienceBadge({ experienceMonths: null, experienceYears: undefined })).toBe('Experience: Not provided');
    expect(hasExperienceValue({ experienceMonths: null, experienceYears: undefined })).toBe(false);
    expect(hasExperienceValue({ experienceMonths: 0 })).toBe(true);
  });

  it('2. RealVerificationRepository.getDossierById extracts experienceMonths from worker detail and preserves null as undefined', async () => {
    const repo = new RealVerificationRepository();

    vi.spyOn(httpClient, 'get').mockImplementation(async (url: string) => {
      if (url === '/admin/workers/w-exp-18/verification') {
        return {
          data: {
            workerId: 'w-exp-18',
            applicationStatus: 'UNDER_REVIEW',
            level: 'IN_PROGRESS',
            requiredChecks: ['IDENTITY'],
            checks: [],
          },
        };
      }
      if (url === '/admin/workers/w-exp-18') {
        return {
          data: {
            id: 'w-exp-18',
            name: 'Kavitha Rao',
            experienceMonths: 18,
            categories: [{ id: 'c1', name: 'Cook' }],
          },
        };
      }
      if (url === '/admin/workers/w-exp-null/verification') {
        return {
          data: {
            workerId: 'w-exp-null',
            applicationStatus: 'SUBMITTED',
            level: 'NOT_STARTED',
            requiredChecks: ['IDENTITY'],
            checks: [],
          },
        };
      }
      if (url === '/admin/workers/w-exp-null') {
        return {
          data: {
            id: 'w-exp-null',
            name: 'Meena Kumari',
            experienceMonths: null,
            categories: [{ id: 'c1', name: 'House Maid' }],
          },
        };
      }
      return { data: {} };
    });

    const dossierWith18Mos = await repo.getDossierById('w-exp-18');
    expect(dossierWith18Mos?.experienceMonths).toBe(18);
    expect(dossierWith18Mos?.experienceYears).toBe(1);

    const dossierMissing = await repo.getDossierById('w-exp-null');
    expect(dossierMissing?.experienceMonths).toBeNull();
    expect(dossierMissing?.experienceYears).toBeUndefined();
  });

  it('3. RealWorkerRepository.getWorkersPage enriches missing summary experienceMonths from /admin/workers/{id}', async () => {
    const repo = new RealWorkerRepository();

    vi.spyOn(httpClient, 'get').mockImplementation(async (url: string) => {
      if (url === '/admin/workers') {
        return {
          data: {
            data: [
              {
                id: 'w-summary-30',
                name: 'Anjali Verma',
                mobile: '+91 98*** **111',
                onboardingStatus: 'SUBMITTED',
                accountStatus: 'ACTIVE',
                categories: [{ id: 'c1', name: 'Cook' }],
              },
              {
                id: 'w-summary-0',
                name: 'Deepa Devi',
                mobile: '+91 98*** **222',
                onboardingStatus: 'SUBMITTED',
                accountStatus: 'ACTIVE',
                categories: [{ id: 'c1', name: 'Cleaning Helper' }],
              },
              {
                id: 'w-summary-missing',
                name: 'Rekha Nair',
                mobile: '+91 98*** **333',
                onboardingStatus: 'SUBMITTED',
                accountStatus: 'ACTIVE',
                categories: [{ id: 'c1', name: 'Driver' }],
              },
            ],
            meta: { total: 3, page: 1, limit: 20, totalPages: 1 },
          },
        };
      }
      if (url === '/admin/workers/w-summary-30') {
        return { data: { id: 'w-summary-30', name: 'Anjali Verma', mobile: '9876543111', experienceMonths: 30 } };
      }
      if (url === '/admin/workers/w-summary-0') {
        return { data: { id: 'w-summary-0', name: 'Deepa Devi', mobile: '9876543222', experienceMonths: 0 } };
      }
      if (url === '/admin/workers/w-summary-missing') {
        return { data: { id: 'w-summary-missing', name: 'Rekha Nair', mobile: '9876543333', experienceMonths: null } };
      }
      return { data: {} };
    });

    const page = await repo.getWorkersPage({}, 1, 20);
    expect(page.items).toHaveLength(3);

    const anjali = page.items.find((w) => w.id === 'w-summary-30');
    const deepa = page.items.find((w) => w.id === 'w-summary-0');
    const rekha = page.items.find((w) => w.id === 'w-summary-missing');

    expect(anjali?.experienceMonths).toBe(30);
    expect(anjali?.experienceYears).toBe(2);
    expect(deepa?.experienceMonths).toBe(0);
    expect(deepa?.experienceYears).toBe(0);
    expect(rekha?.experienceMonths).toBeNull();
    expect(rekha?.experienceYears).toBeUndefined();
  });

  it('4. Workers Management table and Verification Dossier render consistent experience values and show Not provided when missing', async () => {
    const tableWorkers: Worker[] = [
      {
        id: 'w-ui-1',
        name: 'Worker 18m',
        category: 'Cook',
        categories: ['Cook'],
        experienceMonths: 18,
        experienceYears: 1,
        ratingAverage: 4.5,
        totalReviews: 10,
        locality: 'Madhapur',
        isFullyVerified: true,
        status: 'ACTIVE',
      },
      {
        id: 'w-ui-2',
        name: 'Worker 0m',
        category: 'House Maid',
        categories: ['House Maid'],
        experienceMonths: 0,
        experienceYears: 0,
        ratingAverage: 0,
        totalReviews: 0,
        locality: 'Kondapur',
        isFullyVerified: true,
        status: 'ACTIVE',
      },
      {
        id: 'w-ui-3',
        name: 'Worker Missing',
        category: 'Driver',
        categories: ['Driver'],
        experienceMonths: null,
        experienceYears: undefined,
        ratingAverage: 0,
        totalReviews: 0,
        locality: 'Jubilee Hills',
        isFullyVerified: false,
        status: 'SUBMITTED',
      },
    ];

    vi.spyOn(workerRepository, 'getWorkersPage').mockResolvedValue({
      items: tableWorkers,
      total: 3,
      page: 1,
      limit: 20,
      hasMore: false,
    });

    const { unmount } = render(
      <QueryClientProvider client={queryClient}>
        <MemoryRouter>
          <WorkersListPage />
        </MemoryRouter>
      </QueryClientProvider>
    );

    await waitFor(() => {
      expect(screen.getByText('Worker 18m')).toBeInTheDocument();
    });

    expect(within(screen.getByText('Worker 18m').closest('tr')!).getByText('1 yr 6 mos')).toBeInTheDocument();
    expect(within(screen.getByText('Worker 0m').closest('tr')!).getByText('0 yrs')).toBeInTheDocument();
    expect(within(screen.getByText('Worker Missing').closest('tr')!).getByText('Not provided')).toBeInTheDocument();

    unmount();

    const dossier18m: VerificationDossier = {
      id: 'd-18m',
      workerId: 'w-ui-1',
      applicationId: 'SEVA00000011',
      workerName: 'Worker 18m',
      category: 'Cook',
      locality: 'Madhapur',
      experienceMonths: 18,
      experienceYears: 1,
      phoneMasked: '+91 98765 *****',
      submissionTime: '2026-11-20T09:00:00Z',
      status: 'IN_REVIEW',
      preCheckOtpVerified: true,
      checks: {},
    };

    const { rerender } = render(
      <QueryClientProvider client={queryClient}>
        <MemoryRouter>
          <WorkerVerificationReviewModal
            dossierId="w-ui-1"
            initialDossier={dossier18m}
            onClose={vi.fn()}
          />
        </MemoryRouter>
      </QueryClientProvider>
    );

    expect(await screen.findByText('1 Year 6 Months')).toBeInTheDocument();

    const dossierMissing: VerificationDossier = {
      ...dossier18m,
      id: 'd-missing',
      workerId: 'w-ui-3',
      workerName: 'Worker Missing',
      experienceMonths: null,
      experienceYears: undefined,
    };

    rerender(
      <QueryClientProvider client={queryClient}>
        <MemoryRouter>
          <WorkerVerificationReviewModal
            dossierId="w-ui-3"
            initialDossier={dossierMissing}
            onClose={vi.fn()}
          />
        </MemoryRouter>
      </QueryClientProvider>
    );

    expect((await screen.findAllByText('Not provided')).length).toBeGreaterThanOrEqual(1);
    expect(screen.getByTestId('dossier-dob-value')).toHaveTextContent('Not provided');
  });

  it('5. WorkerDetailModal displays formatted months/years experience and shows Not provided when missing', async () => {
    const detailMissing: WorkerDetail = {
      id: 'w-detail-missing',
      name: 'Neha Sharma',
      category: 'Babysitter',
      categories: ['Babysitter'],
      experienceMonths: null,
      experienceYears: undefined,
      ratingAverage: 0,
      totalReviews: 0,
      locality: 'Banjara Hills',
      isFullyVerified: false,
      status: 'SUBMITTED',
      serviceRadiusKm: 8,
      languages: ['Hindi'],
      bio: '',
      verification: {
        phoneOtpVerified: true,
        identityProofStatus: 'PENDING',
        addressProofStatus: 'PENDING',
        skillProofStatus: 'PENDING',
        criminalRecordStatus: 'PENDING',
        referenceCheckStatus: 'PENDING',
      },
      activeEngagementsCount: 0,
      completedBookingsCount: 0,
      replacementsIncurred: 0,
      recentEngagements: [],
      internalNotes: [],
    };

    vi.spyOn(workerRepository, 'getWorkerById').mockResolvedValue(detailMissing);

    render(
      <QueryClientProvider client={queryClient}>
        <MemoryRouter>
          <WorkerDetailModal workerId="w-detail-missing" onClose={vi.fn()} />
        </MemoryRouter>
      </QueryClientProvider>
    );

    expect(await screen.findByText(/Experience: Not provided/i)).toBeInTheDocument();
    const primarySkillHeading = screen.getByText(/Primary Skill & Experience/i);
    const primarySkillCard = primarySkillHeading.closest('div')?.parentElement;
    expect(primarySkillCard).not.toBeNull();
    expect(within(primarySkillCard!).getByText('Not provided')).toBeInTheDocument();
  });
});
