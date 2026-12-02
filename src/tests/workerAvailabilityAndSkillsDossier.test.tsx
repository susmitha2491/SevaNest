import { describe, it, expect, vi, beforeEach } from 'vitest';
import { render, screen, within } from '@testing-library/react';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { MemoryRouter } from 'react-router-dom';
import { WorkerVerificationReviewModal } from '../features/verification/presentation/WorkerVerificationReviewModal';
import { WorkerDetailModal } from '../features/workers/presentation/WorkerDetailModal';
import {
  verificationRepository,
  RealVerificationRepository,
} from '../features/verification/data/verificationRepository';
import {
  workerRepository,
  RealWorkerRepository,
} from '../features/workers/data/workerRepository';
import { useAuthStore } from '../core/auth/authStore';
import { PERMISSIONS } from '../core/rbac/permissions';
import { httpClient } from '../core/api/httpClient';

const SHRUTI_WORKER_ID = '01a22bae-41f2-7381-a1c6-f719cfac2e96';

describe('Worker Availability & Skills — Verification Dossier Step 1 & Cross-Screen Consistency', () => {
  let queryClient: QueryClient;

  beforeEach(() => {
    vi.restoreAllMocks();
    queryClient = new QueryClient({
      defaultOptions: {
        queries: { retry: false, gcTime: 0 },
        mutations: { retry: false },
      },
    });

    useAuthStore.setState({
      user: {
        id: 'adm-sa-01',
        name: 'Super Admin',
        email: 'admin@sevanest.internal',
        role: 'SUPER_ADMIN',
        permissions: Object.values(PERMISSIONS),
      },
      isAuthenticated: true,
    });
  });

  const renderDossierModal = (workerId: string) =>
    render(
      <QueryClientProvider client={queryClient}>
        <MemoryRouter>
          <WorkerVerificationReviewModal dossierId={workerId} onClose={vi.fn()} />
        </MemoryRouter>
      </QueryClientProvider>
    );

  it('fetches /availability and maps backend categories/skills & time windows for Shruti (01a22bae-41f2-7381-a1c6-f719cfac2e96)', async () => {
    const httpSpy = vi.spyOn(httpClient, 'get').mockImplementation(async (url: string) => {
      if (url.includes(`/admin/workers/${SHRUTI_WORKER_ID}/verification`)) {
        return {
          data: {
            workerId: SHRUTI_WORKER_ID,
            applicationReference: 'SEVA00000071',
            applicationStatus: 'UNDER_REVIEW',
            level: 'IN_PROGRESS',
            requiredChecks: ['IDENTITY'],
            checks: [
              { checkId: 'chk-s-id', checkType: 'IDENTITY', status: 'SUBMITTED', required: true },
            ],
            signedOffAt: null,
            activatedAt: null,
          },
        } as never;
      }
      if (url.includes(`/admin/workers/${SHRUTI_WORKER_ID}/availability`)) {
        return {
          data: {
            engagementPreference: 'PART_TIME',
            areas: [
              { id: 'area-1', name: 'Madhapur', city: 'Hyderabad', isEnabled: true },
            ],
            timeWindows: [
              { start: '08:00', end: '12:00' },
              { start: '17:00', end: '20:00' },
            ],
          },
        } as never;
      }
      if (url.includes(`/admin/workers/${SHRUTI_WORKER_ID}`)) {
        return {
          data: {
            id: SHRUTI_WORKER_ID,
            name: 'Shruti',
            mobile: '+91 97679 78736',
            onboardingStatus: 'SUBMITTED',
            applicationReference: 'SEVA00000071',
            experienceMonths: 36,
            expectedSalary: 14000,
            languages: ['hi', 'te'],
            categories: [
              { id: 'cat-cook', code: 'COOK', name: 'Cook', isEnabled: true },
              { id: 'cat-maid', code: 'HOUSE_MAID', name: 'House Maid', isEnabled: true },
            ],
            address: { line: 'Road 4', area: 'Madhapur', city: 'Hyderabad', pincode: '500081' },
          },
        } as never;
      }
      throw new Error(`Unexpected GET ${url}`);
    });

    const repo = new RealVerificationRepository();
    const dossier = await repo.getDossierById(SHRUTI_WORKER_ID);

    expect(httpSpy).toHaveBeenCalledWith(`/admin/workers/${SHRUTI_WORKER_ID}/availability`);
    expect(dossier).not.toBeNull();
    expect(dossier!.workerName).toBe('Shruti');
    expect(dossier!.category).toBe('Cook, House Maid');
    expect(dossier!.skills).toEqual(['Cook', 'House Maid']);
    expect(dossier!.availabilitySchedule).toEqual({
      engagementPreference: 'PART_TIME',
      areas: [{ id: 'area-1', name: 'Madhapur', city: 'Hyderabad', isEnabled: true }],
      timeWindows: [
        { start: '08:00', end: '12:00' },
        { start: '17:00', end: '20:00' },
      ],
    });
    expect(dossier!.availability).toContain('Part Time');
    expect(dossier!.availability).toContain('08:00 - 12:00');

    vi.spyOn(verificationRepository, 'getDossierById').mockResolvedValue(dossier);
    renderDossierModal(SHRUTI_WORKER_ID);

    const skillsCard = await screen.findByTestId('dossier-skills-card');
    expect(within(skillsCard).getByText('Cook')).toBeInTheDocument();
    expect(within(skillsCard).getByText('House Maid')).toBeInTheDocument();
    expect(within(skillsCard).queryByText('No specific skills listed')).not.toBeInTheDocument();

    const availCard = screen.getByTestId('dossier-availability-card');
    expect(within(availCard).getByText(/Part Time/i)).toBeInTheDocument();
    expect(within(availCard).getByText(/Daily \(Every day\)/i)).toBeInTheDocument();
    expect(within(availCard).getByText('08:00 - 12:00')).toBeInTheDocument();
    expect(within(availCard).getByText('17:00 - 20:00')).toBeInTheDocument();
    expect(within(availCard).getByText('Madhapur (Hyderabad)')).toBeInTheDocument();
    expect(within(availCard).queryByText('Unavailable')).not.toBeInTheDocument();
  });

  it('displays explicit skills and available days when returned alongside categories', async () => {
    vi.spyOn(httpClient, 'get').mockImplementation(async (url: string) => {
      if (url.includes(`/admin/workers/${SHRUTI_WORKER_ID}/verification`)) {
        return {
          data: {
            workerId: SHRUTI_WORKER_ID,
            applicationStatus: 'UNDER_REVIEW',
            level: 'IN_PROGRESS',
            requiredChecks: ['IDENTITY'],
            checks: [],
            signedOffAt: null,
            activatedAt: null,
          },
        } as never;
      }
      if (url.includes(`/admin/workers/${SHRUTI_WORKER_ID}/availability`)) {
        return {
          data: {
            engagementPreference: 'FULL_TIME',
            days: ['Mon', 'Tue', 'Wed', 'Thu', 'Fri'],
            areas: [{ id: 'a2', name: 'Kondapur', city: 'Hyderabad', isEnabled: true }],
            timeWindows: [{ start: '09:00', end: '18:00' }],
          },
        } as never;
      }
      if (url.includes(`/admin/workers/${SHRUTI_WORKER_ID}`)) {
        return {
          data: {
            id: SHRUTI_WORKER_ID,
            name: 'Shruti',
            mobile: '+91 97679 78736',
            categories: [{ id: 'c1', code: 'COOK', name: 'Cook', isEnabled: true }],
            skills: ['North Indian Cooking', 'Tiffin Prep'],
          },
        } as never;
      }
      return { data: undefined } as never;
    });

    const repo = new RealVerificationRepository();
    const dossier = await repo.getDossierById(SHRUTI_WORKER_ID);
    vi.spyOn(verificationRepository, 'getDossierById').mockResolvedValue(dossier);

    renderDossierModal(SHRUTI_WORKER_ID);

    const skillsCard = await screen.findByTestId('dossier-skills-card');
    expect(within(skillsCard).getByText('North Indian Cooking')).toBeInTheDocument();
    expect(within(skillsCard).getByText('Tiffin Prep')).toBeInTheDocument();

    const availCard = screen.getByTestId('dossier-availability-card');
    expect(within(availCard).getByText(/Full Time \(Monthly\)/i)).toBeInTheDocument();
    expect(within(availCard).getByText(/Mon, Tue, Wed, Thu, Fri/i)).toBeInTheDocument();
    expect(within(availCard).getByText('09:00 - 18:00')).toBeInTheDocument();
  });

  it('gracefully shows empty states without inventing data when skills and availability are empty arrays/null', async () => {
    vi.spyOn(httpClient, 'get').mockImplementation(async (url: string) => {
      if (url.includes('/verification')) {
        return {
          data: {
            workerId: SHRUTI_WORKER_ID,
            applicationStatus: 'UNDER_REVIEW',
            level: 'NOT_STARTED',
            requiredChecks: ['IDENTITY'],
            checks: [],
            signedOffAt: null,
            activatedAt: null,
          },
        } as never;
      }
      if (url.includes('/availability')) {
        return {
          data: {
            engagementPreference: null,
            areas: [],
            timeWindows: [],
          },
        } as never;
      }
      if (url.includes(`/admin/workers/${SHRUTI_WORKER_ID}`)) {
        return {
          data: {
            id: SHRUTI_WORKER_ID,
            name: 'Shruti',
            mobile: '+91 97679 78736',
            categories: [],
            skills: [],
          },
        } as never;
      }
      return { data: undefined } as never;
    });

    const repo = new RealVerificationRepository();
    const dossier = await repo.getDossierById(SHRUTI_WORKER_ID);
    expect(dossier!.skills).toEqual([]);
    expect(dossier!.availabilitySchedule).toBeNull();
    expect(dossier!.availability).toBeUndefined();

    vi.spyOn(verificationRepository, 'getDossierById').mockResolvedValue(dossier);
    renderDossierModal(SHRUTI_WORKER_ID);

    const skillsCard = await screen.findByTestId('dossier-skills-card');
    expect(within(skillsCard).getByText('No specific skills listed')).toBeInTheDocument();

    const availCard = screen.getByTestId('dossier-availability-card');
    expect(within(availCard).getByText('Unavailable')).toBeInTheDocument();
  });

  it('gracefully handles missing /availability and omitted skills without failing or fabricating values', async () => {
    vi.spyOn(httpClient, 'get').mockImplementation(async (url: string) => {
      if (url.includes('/verification')) {
        return {
          data: {
            workerId: SHRUTI_WORKER_ID,
            workerName: 'Shruti',
            applicationStatus: 'SUBMITTED',
            level: 'NOT_STARTED',
            requiredChecks: ['IDENTITY'],
            checks: [],
            signedOffAt: null,
            activatedAt: null,
          },
        } as never;
      }
      if (url.includes('/availability')) {
        throw new Error('404 Not Found');
      }
      if (url.includes(`/admin/workers/${SHRUTI_WORKER_ID}`)) {
        return {
          data: {
            id: SHRUTI_WORKER_ID,
            name: 'Shruti',
            mobile: '+91 97679 78736',
          },
        } as never;
      }
      return { data: undefined } as never;
    });

    const repo = new RealVerificationRepository();
    const dossier = await repo.getDossierById(SHRUTI_WORKER_ID);
    expect(dossier).not.toBeNull();
    expect(dossier!.skills).toBeUndefined();
    expect(dossier!.availabilitySchedule).toBeNull();

    vi.spyOn(verificationRepository, 'getDossierById').mockResolvedValue(dossier);
    renderDossierModal(SHRUTI_WORKER_ID);

    const skillsCard = await screen.findByTestId('dossier-skills-card');
    expect(within(skillsCard).getByText('No specific skills listed')).toBeInTheDocument();

    const availCard = screen.getByTestId('dossier-availability-card');
    expect(within(availCard).getByText('Unavailable')).toBeInTheDocument();
  });

  it('displays consistent availability and skills in Workers Management WorkerDetailModal', async () => {
    vi.spyOn(httpClient, 'get').mockImplementation(async (url: string) => {
      if (url.includes(`/admin/workers/${SHRUTI_WORKER_ID}/availability`)) {
        return {
          data: {
            engagementPreference: 'PART_TIME',
            areas: [{ id: 'area-1', name: 'Madhapur', city: 'Hyderabad', isEnabled: true }],
            timeWindows: [{ start: '08:00', end: '12:00' }],
          },
        } as never;
      }
      if (url.includes(`/admin/workers/${SHRUTI_WORKER_ID}/verification`)) {
        return {
          data: {
            workerId: SHRUTI_WORKER_ID,
            applicationStatus: 'UNDER_REVIEW',
            level: 'IN_PROGRESS',
            requiredChecks: ['IDENTITY'],
            checks: [],
          },
        } as never;
      }
      if (url.includes(`/admin/workers/${SHRUTI_WORKER_ID}/references`)) {
        return { data: [] } as never;
      }
      if (url.includes(`/admin/workers/${SHRUTI_WORKER_ID}`)) {
        return {
          data: {
            id: SHRUTI_WORKER_ID,
            name: 'Shruti',
            mobile: '+91 97679 78736',
            onboardingStatus: 'SUBMITTED',
            applicationStatus: 'UNDER_REVIEW',
            experienceMonths: 24,
            languages: ['hi'],
            categories: [{ id: 'cat-cook', code: 'COOK', name: 'Cook', isEnabled: true }],
          },
        } as never;
      }
      return { data: undefined } as never;
    });

    const realWorkerRepo = new RealWorkerRepository();
    const workerDetail = await realWorkerRepo.getWorkerById(SHRUTI_WORKER_ID);
    expect(workerDetail).not.toBeNull();
    expect(workerDetail!.skills).toEqual(['Cook']);
    expect(workerDetail!.availabilitySchedule?.timeWindows).toEqual([{ start: '08:00', end: '12:00' }]);

    vi.spyOn(workerRepository, 'getWorkerById').mockResolvedValue(workerDetail);
    vi.spyOn(verificationRepository, 'getDossierById').mockResolvedValue(null);

    render(
      <QueryClientProvider client={queryClient}>
        <MemoryRouter>
          <WorkerDetailModal workerId={SHRUTI_WORKER_ID} onClose={vi.fn()} />
        </MemoryRouter>
      </QueryClientProvider>
    );

    expect(await screen.findByRole('heading', { name: 'Shruti' })).toBeInTheDocument();
    expect(screen.getAllByText(/Part Time/i).length).toBeGreaterThanOrEqual(1);
    expect(screen.getAllByText(/Daily \(Every day\)/i).length).toBeGreaterThanOrEqual(1);
    expect(screen.getAllByText('08:00 - 12:00').length).toBeGreaterThanOrEqual(1);
    expect(screen.getAllByText('Madhapur (Hyderabad)').length).toBeGreaterThanOrEqual(1);
  });
});
