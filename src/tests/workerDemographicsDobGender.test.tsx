import { describe, it, expect, vi, beforeEach } from 'vitest';
import { render, screen } from '@testing-library/react';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { MemoryRouter } from 'react-router-dom';
import { WorkerDetailModal } from '../features/workers/presentation/WorkerDetailModal';
import { WorkerVerificationReviewModal } from '../features/verification/presentation/WorkerVerificationReviewModal';
import {
  workerRepository,
  RealWorkerRepository,
} from '../features/workers/data/workerRepository';
import {
  verificationRepository,
  RealVerificationRepository,
} from '../features/verification/data/verificationRepository';
import { useAuthStore } from '../core/auth/authStore';
import { PERMISSIONS } from '../core/rbac/permissions';
import { httpClient } from '../core/api/httpClient';

const ANANDH_WORKER_ID = '01a21c71-2686-7168-8544-2411a351c875';

describe('Worker Profile Modal — Demographics (Date of Birth & Gender)', () => {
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
        id: 'adm-ops-01',
        name: 'Operations Admin',
        email: 'ops@sevanest.internal',
        role: 'OPERATIONS_ADMIN',
        permissions: Object.values(PERMISSIONS),
      },
      isAuthenticated: true,
    });

    vi.spyOn(verificationRepository, 'getDossierById').mockResolvedValue(null);
  });

  const mockWorkerEndpoints = (workerPayload: Record<string, unknown>) => {
    vi.spyOn(httpClient, 'get').mockImplementation(async (url: string) => {
      if (url.includes(`/admin/workers/${ANANDH_WORKER_ID}/verification`)) {
        return {
          data: {
            workerId: ANANDH_WORKER_ID,
            applicationReference: 'SEVA00000060',
            applicationStatus: 'UNDER_REVIEW',
            level: 'IN_PROGRESS',
            requiredChecks: ['IDENTITY'],
            checks: [],
          },
        } as never;
      }
      if (url.includes(`/admin/workers/${ANANDH_WORKER_ID}/availability`)) {
        return { data: { engagementPreference: null, areas: [], timeWindows: [] } } as never;
      }
      if (url.includes(`/admin/workers/${ANANDH_WORKER_ID}/references`)) {
        return { data: [] } as never;
      }
      if (url.includes(`/admin/workers/${ANANDH_WORKER_ID}`)) {
        return { data: workerPayload } as never;
      }
      return { data: undefined } as never;
    });
  };

  const renderModal = async (workerPayload: Record<string, unknown>) => {
    mockWorkerEndpoints(workerPayload);
    const realRepo = new RealWorkerRepository();
    const mapped = await realRepo.getWorkerById(ANANDH_WORKER_ID);
    vi.spyOn(workerRepository, 'getWorkerById').mockResolvedValue(mapped);

    render(
      <QueryClientProvider client={queryClient}>
        <MemoryRouter>
          <WorkerDetailModal workerId={ANANDH_WORKER_ID} onClose={vi.fn()} />
        </MemoryRouter>
      </QueryClientProvider>
    );

    await screen.findByRole('heading', { name: 'Anandh' });
    return mapped!;
  };

  it('maps and displays populated DOB and Gender for Anandh (01a21c71-2686-7168-8544-2411a351c875)', async () => {
    const mapped = await renderModal({
      id: ANANDH_WORKER_ID,
      name: 'Anandh',
      mobile: '+91 97673 78467',
      applicationReference: 'SEVA00000060',
      onboardingStatus: 'SUBMITTED',
      applicationStatus: 'UNDER_REVIEW',
      dateOfBirth: '1994-08-15',
      gender: 'MALE',
      categories: [{ id: 'c1', code: 'DRIVER', name: 'Driver', isEnabled: true }],
    });

    expect(mapped.dateOfBirth).toBe('1994-08-15');
    expect(mapped.gender).toBe('MALE');
    expect(screen.getByTestId('worker-dob-value')).toHaveTextContent('15 Aug 1994');
    expect(screen.getByTestId('worker-gender-value')).toHaveTextContent('Male');
    expect(screen.queryByText(/Not returned in backend worker profile payload/i)).not.toBeInTheDocument();
  });

  it('supports backend alias fields (dob/birthDate/sex) and nested user objects', async () => {
    const mapped = await renderModal({
      id: ANANDH_WORKER_ID,
      name: 'Anandh',
      mobile: '+91 97673 78467',
      applicationReference: 'SEVA00000060',
      onboardingStatus: 'SUBMITTED',
      user: {
        dob: '1998-02-05T00:00:00Z',
        sex: 'FEMALE',
      },
      categories: [],
    });

    expect(mapped.dateOfBirth).toBe('1998-02-05T00:00:00Z');
    expect(mapped.gender).toBe('FEMALE');
    expect(screen.getByTestId('worker-dob-value')).toHaveTextContent('05 Feb 1998');
    expect(screen.getByTestId('worker-gender-value')).toHaveTextContent('Female');
  });

  it('displays Not provided without fabricating values when DOB and Gender are omitted (current OpenAPI schema)', async () => {
    const mapped = await renderModal({
      id: ANANDH_WORKER_ID,
      name: 'Anandh',
      mobile: '+91 97673 78467',
      applicationReference: 'SEVA00000060',
      onboardingStatus: 'SUBMITTED',
      applicationStatus: 'UNDER_REVIEW',
      categories: [{ id: 'c1', code: 'DRIVER', name: 'Driver', isEnabled: true }],
    });

    expect(mapped.dateOfBirth).toBeNull();
    expect(mapped.gender).toBeNull();
    expect(screen.getByTestId('worker-dob-value')).toHaveTextContent('Not provided');
    expect(screen.getByTestId('worker-gender-value')).toHaveTextContent('Not provided');
  });

  it('displays Not provided cleanly when backend explicitly returns null or blank DOB and Gender', async () => {
    const mapped = await renderModal({
      id: ANANDH_WORKER_ID,
      name: 'Anandh',
      mobile: '+91 97673 78467',
      applicationReference: 'SEVA00000060',
      dateOfBirth: null,
      dob: '  ',
      gender: null,
      categories: [],
    });

    expect(mapped.dateOfBirth).toBeNull();
    expect(mapped.gender).toBeNull();
    expect(screen.getByTestId('worker-dob-value')).toHaveTextContent('Not provided');
    expect(screen.getByTestId('worker-gender-value')).toHaveTextContent('Not provided');
  });
});

describe('Verification Dossier Pop-up Step 1 — Demographics (Date of Birth & Gender)', () => {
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

  const renderDossierWithWorkerPayload = async (workerPayload: Record<string, unknown>) => {
    vi.spyOn(httpClient, 'get').mockImplementation(async (url: string) => {
      if (url.includes(`/admin/workers/${ANANDH_WORKER_ID}/verification`)) {
        return {
          data: {
            workerId: ANANDH_WORKER_ID,
            applicationReference: 'SEVA00000060',
            applicationStatus: 'UNDER_REVIEW',
            level: 'IN_PROGRESS',
            requiredChecks: ['IDENTITY'],
            checks: [],
            signedOffAt: null,
            activatedAt: null,
          },
        } as never;
      }
      if (url.includes(`/admin/workers/${ANANDH_WORKER_ID}/availability`)) {
        return { data: { engagementPreference: null, areas: [], timeWindows: [] } } as never;
      }
      if (url.includes(`/admin/workers/${ANANDH_WORKER_ID}`)) {
        return { data: workerPayload } as never;
      }
      return { data: undefined } as never;
    });

    const realVerifRepo = new RealVerificationRepository();
    const mappedDossier = await realVerifRepo.getDossierById(ANANDH_WORKER_ID);
    vi.spyOn(verificationRepository, 'getDossierById').mockResolvedValue(mappedDossier);

    render(
      <QueryClientProvider client={queryClient}>
        <MemoryRouter>
          <WorkerVerificationReviewModal dossierId={ANANDH_WORKER_ID} onClose={vi.fn()} />
        </MemoryRouter>
      </QueryClientProvider>
    );

    await screen.findByTestId('dossier-demographics-section');
    return mappedDossier!;
  };

  it('fetches backend DOB and Gender from worker profile data and renders them in Verification Dossier Step 1', async () => {
    const dossier = await renderDossierWithWorkerPayload({
      id: ANANDH_WORKER_ID,
      name: 'Anandh',
      mobile: '+91 97673 78467',
      applicationReference: 'SEVA00000060',
      dateOfBirth: '1994-08-15',
      gender: 'MALE',
      categories: [{ id: 'c1', code: 'DRIVER', name: 'Driver', isEnabled: true }],
    });

    expect(dossier.dateOfBirth).toBe('1994-08-15');
    expect(dossier.gender).toBe('MALE');
    expect(screen.getByTestId('dossier-dob-value')).toHaveTextContent('15 Aug 1994');
    expect(screen.getByTestId('dossier-gender-value')).toHaveTextContent('Male');
  });

  it('displays Not provided in Verification Dossier Step 1 when DOB and Gender are missing or null', async () => {
    const dossier = await renderDossierWithWorkerPayload({
      id: ANANDH_WORKER_ID,
      name: 'Anandh',
      mobile: '+91 97673 78467',
      applicationReference: 'SEVA00000060',
      dateOfBirth: null,
      gender: null,
    });

    expect(dossier.dateOfBirth).toBeNull();
    expect(dossier.gender).toBeNull();
    expect(screen.getByTestId('dossier-dob-value')).toHaveTextContent('Not provided');
    expect(screen.getByTestId('dossier-gender-value')).toHaveTextContent('Not provided');
  });
});
