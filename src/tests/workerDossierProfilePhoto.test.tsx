import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';
import { render, screen, waitFor, fireEvent } from '@testing-library/react';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { WorkerVerificationReviewModal } from '../features/verification/presentation/WorkerVerificationReviewModal';
import {
  verificationRepository,
  VerificationRepositoryImpl,
} from '../features/verification/data/verificationRepository';
import { VerificationDossier } from '../features/verification/domain/types';
import {
  extractWorkerProfilePhoto,
  isProtectedApiPhotoUrl,
} from '../features/verification/domain/profilePhoto';
import { httpClient } from '../core/api/httpClient';
import { useAuthStore } from '../core/auth/authStore';
import { getDefaultPermissionsForRole } from '../features/auth/data/authRepository';

function createBaseDossier(overrides: Partial<VerificationDossier> = {}): VerificationDossier {
  return {
    id: 'worker-photo-01',
    workerId: 'worker-photo-01',
    applicationId: 'SEVA00000099',
    workerName: 'Ramesh Kumar',
    category: 'Driver',
    locality: 'Madhapur, Hyderabad',
    experienceYears: 4,
    phoneMasked: '+91 98765 *****',
    submissionTime: '2026-12-01T10:00:00.000Z',
    status: 'PENDING_REVIEW',
    preCheckOtpVerified: true,
    requiredChecks: ['IDENTITY'],
    submittedDocuments: [
      {
        id: 'doc-aadhaar-01',
        documentId: 'doc-aadhaar-01',
        documentTypeName: 'Aadhaar Identity Card',
        checkType: 'IDENTITY',
        reviewable: true,
        available: true,
        status: 'PENDING_REVIEW',
      },
    ],
    checks: {
      IDENTITY: {
        id: 'chk-photo-id',
        checkId: 'chk-photo-id',
        type: 'IDENTITY',
        title: 'Identity Proof',
        status: 'PENDING',
        required: true,
        evaluationMethod: 'DOCUMENT_INSPECTION',
      },
    },
    ...overrides,
  };
}

function renderDossierModal(initialDossier: VerificationDossier) {
  const queryClient = new QueryClient({
    defaultOptions: {
      queries: { retry: false, gcTime: 0 },
    },
  });

  return render(
    <QueryClientProvider client={queryClient}>
      <WorkerVerificationReviewModal
        dossierId={initialDossier.id}
        initialDossier={initialDossier}
        onClose={vi.fn()}
      />
    </QueryClientProvider>
  );
}

describe('Worker Verification Dossier Profile Photo', () => {
  beforeEach(() => {
    vi.restoreAllMocks();
    useAuthStore.getState().setSession(
      {
        id: 'verif-exec-01',
        name: 'Verification Executive',
        email: 'verifier@sevanest.example.com',
        role: 'VERIFICATION_EXECUTIVE',
        permissions: getDefaultPermissionsForRole('VERIFICATION_EXECUTIVE'),
      },
      'test-access-token',
      'test-refresh-token'
    );
  });

  afterEach(() => {
    vi.restoreAllMocks();
  });

  describe('extractWorkerProfilePhoto & URL protection detection', () => {
    it('extracts structured PhotoLink fields including largeUrl fallback without touching KYC documents', () => {
      const result = extractWorkerProfilePhoto([
        {
          hasProfilePhoto: true,
          photo: {
            largeUrl: 'https://cdn.sevanest.example/workers/w-1-large.jpg',
            expiresAt: '2026-12-01T12:00:00Z',
            cacheKey: 'photo-v1',
          },
          submittedDocuments: [
            { signedUrl: 'https://cdn.sevanest.example/kyc/aadhaar.jpg' },
          ],
        },
      ]);

      expect(result.hasProfilePhoto).toBe(true);
      expect(result.photoUrl).toBe('https://cdn.sevanest.example/workers/w-1-large.jpg');
      expect(result.photo).toEqual({
        url: 'https://cdn.sevanest.example/workers/w-1-large.jpg',
        largeUrl: 'https://cdn.sevanest.example/workers/w-1-large.jpg',
        expiresAt: '2026-12-01T12:00:00Z',
        cacheKey: 'photo-v1',
      });
    });

    it('rejects unsafe javascript URLs and invalid placeholder strings', () => {
      const result = extractWorkerProfilePhoto([
        {
          hasProfilePhoto: true,
          photoUrl: 'javascript:alert(1)',
          avatarUrl: 'null',
        },
      ]);

      expect(result.photoUrl).toBeUndefined();
      expect(result.photo).toBeUndefined();
      expect(result.hasProfilePhoto).toBe(true);
    });

    it('distinguishes protected API paths from presigned cloud storage URLs', () => {
      expect(isProtectedApiPhotoUrl('/api/v1/admin/workers/w-1/photo')).toBe(true);
      expect(isProtectedApiPhotoUrl('/admin/workers/w-1/photo')).toBe(true);
      expect(
        isProtectedApiPhotoUrl('https://api.sevanest.example/api/v1/admin/workers/w-1/photo')
      ).toBe(true);
      expect(
        isProtectedApiPhotoUrl(
          'https://s3.ap-south-1.amazonaws.com/sevanest-media/photo.jpg?X-Amz-Signature=abc'
        )
      ).toBe(false);
      expect(isProtectedApiPhotoUrl('https://cdn.sevanest.example/public/avatar.jpg')).toBe(false);
    });
  });

  describe('verificationRepository.getDossierById photo mapping', () => {
    it('maps worker profile photo from /admin/workers/{id} when exposed by backend', async () => {
      const realRepo = new VerificationRepositoryImpl();
      vi.spyOn(httpClient, 'get').mockImplementation(async (url: string) => {
        if (url.endsWith('/verification')) {
          return {
            data: {
              workerId: 'worker-photo-01',
              verificationLevel: 'PENDING_REVIEW',
              checks: [],
            },
          };
        }
        return {
          data: {
            id: 'worker-photo-01',
            fullName: 'Ramesh Kumar',
            hasProfilePhoto: true,
            photo: {
              url: 'https://cdn.sevanest.example/workers/ramesh.jpg',
              largeUrl: 'https://cdn.sevanest.example/workers/ramesh-large.jpg',
              expiresAt: '2026-12-01T15:00:00Z',
            },
          },
        };
      });

      const dossier = await realRepo.getDossierById('worker-photo-01');
      expect(dossier?.hasProfilePhoto).toBe(true);
      expect(dossier?.photoUrl).toBe('https://cdn.sevanest.example/workers/ramesh.jpg');
    });

    it('preserves hasProfilePhoto=true with undefined photoUrl when AdminWorkerDetail omits URL', async () => {
      const realRepo = new VerificationRepositoryImpl();
      vi.spyOn(httpClient, 'get').mockImplementation(async (url: string) => {
        if (url.endsWith('/verification')) {
          return {
            data: {
              workerId: 'worker-photo-02',
              verificationLevel: 'PENDING_REVIEW',
              checks: [],
            },
          };
        }
        return {
          data: {
            id: 'worker-photo-02',
            fullName: 'Suresh Verma',
            hasProfilePhoto: true,
          },
        };
      });

      const dossier = await realRepo.getDossierById('worker-photo-02');
      expect(dossier?.hasProfilePhoto).toBe(true);
      expect(dossier?.photoUrl).toBeUndefined();
    });
  });

  describe('WorkerVerificationReviewModal Applicant Identity UI', () => {
    it('displays the circular profile photo with loading state clearing after image onLoad', async () => {
      const dossier = createBaseDossier({
        hasProfilePhoto: true,
        photoUrl: 'https://cdn.sevanest.example/workers/ramesh-profile.jpg',
        photo: {
          url: 'https://cdn.sevanest.example/workers/ramesh-profile.jpg',
        },
      });
      vi.spyOn(verificationRepository, 'getDossierById').mockResolvedValueOnce(dossier);

      renderDossierModal(dossier);

      const img = await screen.findByRole('img', {
        name: 'Ramesh Kumar',
      });
      expect(img).toHaveAttribute('src', 'https://cdn.sevanest.example/workers/ramesh-profile.jpg');
      expect(img.style.borderRadius).toBe('var(--radius-full)');
      expect(img.style.objectFit).toBe('cover');
      expect(screen.getByTestId('worker-profile-photo-loading')).toBeInTheDocument();
      expect(screen.queryByText('Photo on File')).not.toBeInTheDocument();

      fireEvent.load(img);
      await waitFor(() => {
        expect(screen.queryByTestId('worker-profile-photo-loading')).not.toBeInTheDocument();
      });
    });

    it('falls back to worker initial + "Photo on File" when hasProfilePhoto=true without exposed URL (never using KYC docs)', async () => {
      const dossier = createBaseDossier({
        hasProfilePhoto: true,
        photoUrl: undefined,
        photo: undefined,
      });
      vi.spyOn(verificationRepository, 'getDossierById').mockResolvedValueOnce(dossier);

      renderDossierModal(dossier);

      const placeholder = await screen.findByLabelText('Ramesh Kumar avatar placeholder');
      expect(placeholder).toHaveTextContent('R');
      expect(screen.getByText('Photo on File')).toBeInTheDocument();
      expect(screen.queryByRole('img', { name: 'Ramesh Kumar' })).not.toBeInTheDocument();
    });

    it('falls back to worker initial without "Photo on File" badge when no photo exists', async () => {
      const dossier = createBaseDossier({
        hasProfilePhoto: false,
        photoUrl: undefined,
        photo: undefined,
      });
      vi.spyOn(verificationRepository, 'getDossierById').mockResolvedValueOnce(dossier);

      renderDossierModal(dossier);

      const placeholder = await screen.findByLabelText('Ramesh Kumar avatar placeholder');
      expect(placeholder).toHaveTextContent('R');
      expect(screen.queryByText('Photo on File')).not.toBeInTheDocument();
    });

    it('falls back to worker initial when profile image fails to load via onError', async () => {
      const dossier = createBaseDossier({
        hasProfilePhoto: true,
        photoUrl: 'https://cdn.sevanest.example/workers/broken.jpg',
      });
      vi.spyOn(verificationRepository, 'getDossierById').mockResolvedValueOnce(dossier);

      renderDossierModal(dossier);

      const img = await screen.findByRole('img', { name: 'Ramesh Kumar' });
      fireEvent.error(img);

      const placeholder = await screen.findByLabelText('Ramesh Kumar avatar placeholder');
      expect(placeholder).toHaveTextContent('R');
      expect(screen.getByText('Photo on File')).toBeInTheDocument();
    });

    it('retrieves protected API profile photo URL via authenticated httpClient blob fetch and revokes object URL on unmount', async () => {
      const dossier = createBaseDossier({
        hasProfilePhoto: true,
        photoUrl: '/api/v1/admin/workers/worker-photo-01/photo',
      });
      vi.spyOn(verificationRepository, 'getDossierById').mockResolvedValueOnce(dossier);

      const originalCreate = globalThis.URL.createObjectURL;
      const originalRevoke = globalThis.URL.revokeObjectURL;
      const createObjectUrlMock = vi.fn().mockReturnValue('blob:http://localhost/mock-worker-photo');
      const revokeObjectUrlMock = vi.fn();
      globalThis.URL.createObjectURL = createObjectUrlMock;
      globalThis.URL.revokeObjectURL = revokeObjectUrlMock;

      try {
        let resolveBlob!: (value: { data: Blob }) => void;
        const blobPromise = new Promise<{ data: Blob }>((resolve) => {
          resolveBlob = resolve;
        });
        const getSpy = vi.spyOn(httpClient, 'get').mockImplementation(async (url: string) => {
          if (url.endsWith('/photo')) {
            return blobPromise as never;
          }
          return { data: {} } as never;
        });

        const { unmount } = renderDossierModal(dossier);

        expect(await screen.findByTestId('worker-profile-photo-loading')).toBeInTheDocument();
        await waitFor(() => {
          expect(getSpy).toHaveBeenCalledWith(
            '/api/v1/admin/workers/worker-photo-01/photo',
            expect.objectContaining({
              baseURL: '',
              responseType: 'blob',
            })
          );
        });

        resolveBlob({
          data: new Blob(['fake-image-bytes'], { type: 'image/jpeg' }),
        });

        const img = await screen.findByRole('img', { name: 'Ramesh Kumar' });
        expect(img).toHaveAttribute('src', 'blob:http://localhost/mock-worker-photo');
        expect(createObjectUrlMock).toHaveBeenCalledTimes(1);

        fireEvent.load(img);
        await waitFor(() => {
          expect(screen.queryByTestId('worker-profile-photo-loading')).not.toBeInTheDocument();
        });

        unmount();
        expect(revokeObjectUrlMock).toHaveBeenCalledWith('blob:http://localhost/mock-worker-photo');
      } finally {
        globalThis.URL.createObjectURL = originalCreate;
        globalThis.URL.revokeObjectURL = originalRevoke;
      }
    });

    it('falls back to worker initial when protected API photo retrieval rejects', async () => {
      const dossier = createBaseDossier({
        hasProfilePhoto: true,
        photoUrl: '/api/v1/admin/workers/worker-photo-01/photo',
      });
      vi.spyOn(verificationRepository, 'getDossierById').mockResolvedValueOnce(dossier);
      vi.spyOn(httpClient, 'get').mockImplementation(async (url: string) => {
        if (url.endsWith('/photo')) {
          throw new Error('403 Forbidden');
        }
        return { data: {} } as never;
      });

      renderDossierModal(dossier);

      const placeholder = await screen.findByLabelText('Ramesh Kumar avatar placeholder');
      expect(placeholder).toHaveTextContent('R');
      expect(screen.getByText('Photo on File')).toBeInTheDocument();
      expect(screen.queryByTestId('worker-profile-photo-loading')).not.toBeInTheDocument();
    });
  });
});
