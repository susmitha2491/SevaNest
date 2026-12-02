import { describe, it, expect, beforeEach, afterEach, vi } from 'vitest';
import { render, screen, waitFor, fireEvent, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { MemoryRouter, Routes, Route } from 'react-router-dom';
import { httpClient } from '../core/api/httpClient';
import { env } from '../core/config/env';
import { useAuthStore } from '../core/auth/authStore';
import { PERMISSIONS } from '../core/rbac/permissions';
import { getDefaultPermissionsForRole } from '../features/auth/data/authRepository';
import { WorkersListPage } from '../features/workers/presentation/WorkersListPage';
import { WorkerDetailModal } from '../features/workers/presentation/WorkerDetailModal';
import { VerificationQueuePage } from '../features/verification/presentation/VerificationQueuePage';
import { WorkerVerificationReviewModal } from '../features/verification/presentation/WorkerVerificationReviewModal';
import { WorkerAvatar } from '../shared/components/WorkerAvatar';
import { workerRepository } from '../features/workers/data/workerRepository';
import { verificationRepository } from '../features/verification/data/verificationRepository';
import {
  computePhotoStaleTime,
  fetchWorkerPhotoLink,
} from '../shared/hooks/useWorkerProfilePhoto';
import type { Worker, WorkerDetail } from '../features/workers/domain/types';
import type { VerificationDossier } from '../features/verification/domain/types';

function setSession(
  role: 'SUPER_ADMIN' | 'VERIFICATION_EXECUTIVE' | 'SUPPORT_EXECUTIVE',
  permissionsOverride?: string[]
) {
  useAuthStore.getState().setSession(
    {
      id: `user-${role.toLowerCase()}`,
      name: role,
      email: `${role.toLowerCase()}@sevanest.internal`,
      role,
      permissions: permissionsOverride ?? getDefaultPermissionsForRole(role),
    },
    'test-jwt-token',
    'test-refresh-token'
  );
}

function makeWorkerSummary(id: string, name: string): Worker {
  return {
    id,
    name,
    category: 'House Maid',
    categories: ['House Maid'],
    ratingAverage: 4.8,
    totalReviews: 10,
    locality: 'HITEC City',
    isFullyVerified: false,
    status: 'ACTIVE',
    accountStatus: 'ACTIVE',
    onboardingStatus: 'SUBMITTED',
    verificationStatus: 'IN_REVIEW',
    applicationStatus: 'UNDER_REVIEW',
    verificationLevel: 'IN_PROGRESS',
    experienceYears: 4,
    experienceMonths: 48,
    phoneMasked: '+91 98765 *****',
    matchingEligible: false,
  };
}

function makeWorkerDetail(id: string, name: string, hasProfilePhoto?: boolean): WorkerDetail {
  return {
    ...makeWorkerSummary(id, name),
    serviceRadiusKm: 10,
    registeredAt: '2026-12-01T10:00:00Z',
    applicationReference: `SEVA-${id}`,
    submittedAt: '2026-12-01T10:00:00Z',
    hasProfilePhoto,
    hasEmergencyContact: true,
    address: { line: 'Road 1', area: 'HITEC City', city: 'Hyderabad', pincode: '500081' },
    languages: ['hi', 'en'],
    bio: '',
    skills: ['Cleaning'],
    preferredServiceArea: 'HITEC City',
    expectedCompensation: '₹15,000',
    availability: 'Full Time',
    activeEngagementsCount: 0,
    completedBookingsCount: 0,
    replacementsIncurred: 0,
    recentEngagements: [],
    internalNotes: [],
    documents: [],
    verification: {
      phoneOtpVerified: true,
      identityProofStatus: 'PENDING',
      addressProofStatus: 'PENDING',
      criminalRecordStatus: 'PENDING',
      skillProofStatus: 'NOT_APPLICABLE',
      referenceCheckStatus: 'PENDING',
    },
  };
}

function makeDossier(id: string, name: string, hasProfilePhoto?: boolean): VerificationDossier {
  return {
    id,
    workerId: id,
    applicationId: `SEVA-${id}`,
    workerName: name,
    category: 'House Maid',
    locality: 'HITEC City',
    experienceYears: 4,
    phoneMasked: '+91 98765 *****',
    submissionTime: '2026-12-01T10:00:00Z',
    status: 'IN_REVIEW',
    applicationStatus: 'UNDER_REVIEW',
    hasProfilePhoto,
    preCheckOtpVerified: true,
    checks: {},
    submittedDocuments: [],
  };
}

function createTestQueryClient() {
  return new QueryClient({
    defaultOptions: {
      queries: { retry: false, gcTime: 0 },
      mutations: { retry: false },
    },
  });
}

describe('Worker Profile Photo API Integration (GET /api/v1/admin/workers/{workerId}/photo)', () => {
  const originalMockAuth = env.VITE_USE_MOCK_AUTH;

  beforeEach(() => {
    vi.restoreAllMocks();
    env.VITE_USE_MOCK_AUTH = false;
    setSession('SUPER_ADMIN');
  });

  afterEach(() => {
    env.VITE_USE_MOCK_AUTH = originalMockAuth;
    vi.restoreAllMocks();
  });

  it('1 & 2. displays corresponding backend signed URLs across different worker IDs in Workers Management and uses largeUrl in Worker Details without cross-worker flicker', async () => {
    const workers = [
      makeWorkerSummary('w-shiv', 'Shiv Kumar'),
      makeWorkerSummary('w-arjun', 'Arjun Rao'),
      makeWorkerSummary('w-nophoto', 'No Photo Worker'),
    ];

    vi.spyOn(workerRepository, 'getWorkersPage').mockResolvedValue({
      items: workers,
      total: 3,
      page: 1,
      limit: 10,
      hasMore: false,
    });
    vi.spyOn(workerRepository, 'getWorkerById').mockImplementation(async (id: string) =>
      makeWorkerDetail(
        id,
        workers.find((w) => w.id === id)?.name || 'Unknown',
        id === 'w-nophoto' ? false : true
      )
    );
    vi.spyOn(verificationRepository, 'getDossierById').mockImplementation(async (id: string) =>
      makeDossier(id, workers.find((w) => w.id === id)?.name || 'Unknown', id !== 'w-nophoto')
    );

    const photoSpy = vi.spyOn(httpClient, 'get').mockImplementation(async (url: string) => {
      if (url === '/admin/workers/w-shiv/photo') {
        return {
          data: {
            url: 'https://storage.sevanest.example/photos/w-shiv.card.webp',
            largeUrl: 'https://storage.sevanest.example/photos/w-shiv.large.webp',
            expiresAt: '2027-12-02T10:00:00.000Z',
            cacheKey: 'ck-shiv-1',
          },
        } as never;
      }
      if (url === '/admin/workers/w-arjun/photo') {
        return {
          data: {
            url: 'https://storage.sevanest.example/photos/w-arjun.card.webp',
            largeUrl: 'https://storage.sevanest.example/photos/w-arjun.large.webp',
            expiresAt: '2027-12-02T10:00:00.000Z',
            cacheKey: 'ck-arjun-1',
          },
        } as never;
      }
      if (url === '/admin/workers/w-nophoto/photo') {
        const err = new Error('Not Found') as Error & { response?: { status: number } };
        err.response = { status: 404 };
        throw err;
      }
      return { data: {} } as never;
    });

    const queryClient = createTestQueryClient();
    render(
      <QueryClientProvider client={queryClient}>
        <MemoryRouter initialEntries={['/workers']}>
          <Routes>
            <Route path="/workers" element={<WorkersListPage />} />
          </Routes>
        </MemoryRouter>
      </QueryClientProvider>
    );

    // Table thumbnails use `url`
    const shivThumb = await screen.findByRole('img', { name: 'Shiv Kumar avatar' });
    const arjunThumb = await screen.findByRole('img', { name: 'Arjun Rao avatar' });
    expect(shivThumb).toHaveAttribute('src', 'https://storage.sevanest.example/photos/w-shiv.card.webp');
    expect(arjunThumb).toHaveAttribute('src', 'https://storage.sevanest.example/photos/w-arjun.card.webp');

    // 404 worker gracefully renders initials placeholder in table
    expect(screen.getByLabelText('No Photo Worker avatar placeholder')).toHaveTextContent('NP');

    // Open Shiv Worker Details -> reuses shared cache and picks `largeUrl`
    const photoCallsBeforeModal = photoSpy.mock.calls.filter(([u]) => u === '/admin/workers/w-shiv/photo').length;
    const shivButtons = screen.getAllByRole('button', { name: /View profile for Shiv Kumar/i });
    fireEvent.click(shivButtons[shivButtons.length - 1]);
    const dialog = await screen.findByRole('dialog');
    const shivLarge = await within(dialog).findByRole('img', { name: 'Shiv Kumar' });
    expect(shivLarge).toHaveAttribute('src', 'https://storage.sevanest.example/photos/w-shiv.large.webp');
    expect(photoSpy.mock.calls.filter(([u]) => u === '/admin/workers/w-shiv/photo')).toHaveLength(photoCallsBeforeModal);

    // Close and open Arjun -> shows Arjun's largeUrl cleanly (never Shiv's)
    fireEvent.click(within(dialog).getByRole('button', { name: 'Close dossier' }));
    const arjunButtons = screen.getAllByRole('button', { name: /View profile for Arjun Rao/i });
    fireEvent.click(arjunButtons[arjunButtons.length - 1]);
    const arjunDialog = await screen.findByRole('dialog');
    const arjunLarge = await within(arjunDialog).findByRole('img', { name: 'Arjun Rao' });
    expect(arjunLarge).toHaveAttribute('src', 'https://storage.sevanest.example/photos/w-arjun.large.webp');
  });

  it('3 & 5. handles HTTP 404 and network errors safely without breaking Worker Details', async () => {
    vi.spyOn(workerRepository, 'getWorkerById').mockImplementation(async (id: string) =>
      makeWorkerDetail(id, id === 'w-404' ? 'Missing Photo Worker' : 'Network Error Worker', undefined)
    );
    vi.spyOn(verificationRepository, 'getDossierById').mockResolvedValue(null);

    vi.spyOn(httpClient, 'get').mockImplementation(async (url: string) => {
      if (url === '/admin/workers/w-404/photo') {
        const err = new Error('Photo not found') as Error & { response?: { status: number } };
        err.response = { status: 404 };
        throw err;
      }
      if (url === '/admin/workers/w-500/photo') {
        throw new Error('Network failure');
      }
      return { data: {} } as never;
    });

    const queryClient = createTestQueryClient();
    const { rerender } = render(
      <QueryClientProvider client={queryClient}>
        <MemoryRouter>
          <WorkerDetailModal workerId="w-404" onClose={vi.fn()} />
        </MemoryRouter>
      </QueryClientProvider>
    );

    expect(await screen.findByLabelText('Missing Photo Worker avatar placeholder')).toHaveTextContent('MP');
    expect(screen.queryByRole('img', { name: 'Missing Photo Worker' })).not.toBeInTheDocument();

    rerender(
      <QueryClientProvider client={queryClient}>
        <MemoryRouter>
          <WorkerDetailModal workerId="w-500" onClose={vi.fn()} />
        </MemoryRouter>
      </QueryClientProvider>
    );

    expect(await screen.findByLabelText('Network Error Worker avatar placeholder')).toHaveTextContent('NE');
    expect(screen.queryByRole('img', { name: 'Network Error Worker' })).not.toBeInTheDocument();

    // Direct helper check for 404 vs network rejection
    await expect(fetchWorkerPhotoLink('w-404')).resolves.toBeNull();
    await expect(fetchWorkerPhotoLink('w-500')).rejects.toThrow('Network failure');
  });

  it('4. ignores expired initial signed URLs and refreshes fresh signed URLs from backend using expiresAt', async () => {
    const expiredDossier = makeDossier('w-exp', 'Expired Photo Worker', true);
    expiredDossier.photo = {
      url: 'https://storage.sevanest.example/photos/old-expired.webp',
      expiresAt: new Date(Date.now() - 60_000).toISOString(),
      cacheKey: 'old-key',
    };
    expiredDossier.photoUrl = 'https://storage.sevanest.example/photos/old-expired.webp';

    vi.spyOn(verificationRepository, 'getDossierById').mockResolvedValue(expiredDossier);
    const photoSpy = vi.spyOn(httpClient, 'get').mockImplementation(async (url: string) => {
      if (url === '/admin/workers/w-exp/photo') {
        return {
          data: {
            url: 'https://storage.sevanest.example/photos/fresh.card.webp',
            largeUrl: 'https://storage.sevanest.example/photos/fresh.large.webp',
            expiresAt: new Date(Date.now() + 30 * 60_000).toISOString(),
            cacheKey: 'fresh-key-2',
          },
        } as never;
      }
      return { data: {} } as never;
    });

    const queryClient = createTestQueryClient();
    render(
      <QueryClientProvider client={queryClient}>
        <WorkerVerificationReviewModal dossierId="w-exp" initialDossier={expiredDossier} onClose={vi.fn()} />
      </QueryClientProvider>
    );

    const img = await screen.findByRole('img', { name: 'Expired Photo Worker' });
    expect(img).toHaveAttribute('src', 'https://storage.sevanest.example/photos/fresh.large.webp');
    expect(photoSpy).toHaveBeenCalledWith('/admin/workers/w-exp/photo', expect.any(Object));

    // Verify staleTime helper marks near/already-expired links stale immediately and respects valid expiresAt
    expect(
      computePhotoStaleTime({
        url: 'https://example.com/a.webp',
        expiresAt: new Date(Date.now() + 2000).toISOString(),
      })
    ).toBe(0);
    expect(
      computePhotoStaleTime({
        url: 'https://example.com/a.webp',
        expiresAt: new Date(Date.now() + 120_000).toISOString(),
      })
    ).toBeGreaterThan(90_000);
  });

  it('4b. triggers a single refresh on signed image onError and falls back gracefully if still failing', async () => {
    const dossier = makeDossier('w-err-refresh', 'Refresh Photo Worker', true);
    vi.spyOn(verificationRepository, 'getDossierById').mockResolvedValue(dossier);

    let callNum = 0;
    const photoSpy = vi.spyOn(httpClient, 'get').mockImplementation(async (url: string) => {
      if (url === '/admin/workers/w-err-refresh/photo') {
        callNum++;
        return {
          data: {
            url: `https://storage.sevanest.example/photos/v${callNum}.card.webp`,
            largeUrl: `https://storage.sevanest.example/photos/v${callNum}.large.webp`,
            expiresAt: '2027-12-02T10:00:00.000Z',
            cacheKey: `ck-${callNum}`,
          },
        } as never;
      }
      return { data: {} } as never;
    });

    const queryClient = createTestQueryClient();
    render(
      <QueryClientProvider client={queryClient}>
        <WorkerVerificationReviewModal dossierId="w-err-refresh" initialDossier={dossier} onClose={vi.fn()} />
      </QueryClientProvider>
    );

    const v1Img = await screen.findByRole('img', { name: 'Refresh Photo Worker' });
    expect(v1Img).toHaveAttribute('src', 'https://storage.sevanest.example/photos/v1.large.webp');

    const getPhotoCallCount = () =>
      photoSpy.mock.calls.filter(([u]) => u === '/admin/workers/w-err-refresh/photo').length;

    fireEvent.error(v1Img);

    await waitFor(() => {
      expect(getPhotoCallCount()).toBe(2);
    });
    const v2Img = await screen.findByRole('img', { name: 'Refresh Photo Worker' });
    expect(v2Img).toHaveAttribute('src', 'https://storage.sevanest.example/photos/v2.large.webp');

    // Second image failure does not loop refetches and falls back cleanly to initials
    fireEvent.error(v2Img);
    expect(await screen.findByLabelText('Refresh Photo Worker avatar placeholder')).toHaveTextContent('R');
    expect(getPhotoCallCount()).toBe(2);
  });

  it('7. Verification Queue and Verification Dossier display the corresponding url thumbnail and largeUrl dossier photo', async () => {
    const user = userEvent.setup();
    setSession('VERIFICATION_EXECUTIVE');

    const queueDossier = makeDossier('w-verif-1', 'Kiran Kumar', undefined);
    vi.spyOn(verificationRepository, 'getVerificationQueue').mockResolvedValue({
      items: [queueDossier],
      totalCount: 1,
      page: 1,
      pageSize: 10,
      totalPages: 1,
    });
    vi.spyOn(verificationRepository, 'getDossierById').mockResolvedValue(
      makeDossier('w-verif-1', 'Kiran Kumar', true)
    );

    vi.spyOn(httpClient, 'get').mockImplementation(async (url: string) => {
      if (url === '/admin/workers/w-verif-1/photo') {
        return {
          data: {
            url: 'https://storage.sevanest.example/photos/kiran.card.webp',
            largeUrl: 'https://storage.sevanest.example/photos/kiran.large.webp',
            expiresAt: '2027-12-02T10:00:00.000Z',
            cacheKey: 'ck-kiran',
          },
        } as never;
      }
      return { data: {} } as never;
    });

    const queryClient = createTestQueryClient();
    render(
      <QueryClientProvider client={queryClient}>
        <MemoryRouter initialEntries={['/verification']}>
          <Routes>
            <Route path="/verification" element={<VerificationQueuePage viewMode="all" />} />
          </Routes>
        </MemoryRouter>
      </QueryClientProvider>
    );

    // Verification Queue thumbnail uses `url`
    const queueAvatar = await screen.findByRole('img', { name: 'Kiran Kumar avatar' });
    expect(queueAvatar).toHaveAttribute('src', 'https://storage.sevanest.example/photos/kiran.card.webp');

    // Open Verification Dossier modal -> uses `largeUrl`
    await user.click(screen.getByRole('button', { name: /Continue Review \(Inspect Dossier\) for Kiran Kumar/i }));
    const dialog = await screen.findByRole('dialog');
    const dossierPhoto = await within(dialog).findByRole('img', { name: 'Kiran Kumar' });
    expect(dossierPhoto).toHaveAttribute('src', 'https://storage.sevanest.example/photos/kiran.large.webp');
  });

  it('8. preserves RBAC: users without worker.view do not request GET /admin/workers/{workerId}/photo', async () => {
    setSession('SUPPORT_EXECUTIVE', [
      PERMISSIONS.BOOKINGS_VIEW,
      PERMISSIONS.CUSTOMER_VIEW,
      PERMISSIONS.SUPPORT_VIEW,
    ]);
    expect(useAuthStore.getState().user?.permissions).not.toContain(PERMISSIONS.WORKER_VIEW);

    vi.spyOn(workerRepository, 'getWorkerById').mockResolvedValue(
      makeWorkerDetail('w-rbac', 'Restricted Worker', true)
    );
    const photoSpy = vi.spyOn(httpClient, 'get').mockResolvedValue({ data: {} } as never);

    const queryClient = createTestQueryClient();
    render(
      <QueryClientProvider client={queryClient}>
        <MemoryRouter>
          <WorkerDetailModal workerId="w-rbac" onClose={vi.fn()} />
          <WorkerAvatar workerId="w-rbac" name="Restricted Worker" hasProfilePhoto={true} />
        </MemoryRouter>
      </QueryClientProvider>
    );

    expect(await screen.findByText(/Required permission: worker\.view/i)).toBeInTheDocument();
    expect(await screen.findByLabelText('Restricted Worker avatar placeholder')).toHaveTextContent('R');
    expect(photoSpy).not.toHaveBeenCalledWith(expect.stringContaining('/photo'), expect.anything());
    expect(photoSpy).not.toHaveBeenCalledWith(expect.stringContaining('/photo'));
  });
});
