import { describe, it, expect, vi, beforeEach } from 'vitest';
import { render, screen, waitFor } from '@testing-library/react';
import { MemoryRouter } from 'react-router-dom';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import {
  RealVerificationRepository,
  MockVerificationRepository,
  verificationRepository,
} from '../features/verification/data/verificationRepository';
import { VerificationQueuePage } from '../features/verification/presentation/VerificationQueuePage';
import { httpClient } from '../core/api/httpClient';
import { AxiosResponse, InternalAxiosRequestConfig, AxiosRequestConfig } from 'axios';
import { useAuthStore } from '../core/auth/authStore';
import { PERMISSIONS } from '../core/rbac/permissions';

describe('Pending Count Mismatch Regression: Dashboard vs Verification Page', () => {
  let queryClient: QueryClient;

  beforeEach(() => {
    vi.restoreAllMocks();
    useAuthStore.setState({
      user: {
        id: '01a12fa2-3c86-7560-aff4-2da59d4b0a9e',
        name: 'Verification Executive',
        email: 'verification.executive@sevanest.example.com',
        role: 'VERIFICATION_EXECUTIVE',
        permissions: [
          PERMISSIONS.WORKER_VIEW,
          PERMISSIONS.VERIFICATION_REVIEW,
          PERMISSIONS.VERIFICATION_DOCUMENT_VIEW,
          PERMISSIONS.VERIFICATION_DECIDE,
        ],
      },
      accessToken: 'test-token',
      isAuthenticated: true,
    });
    queryClient = new QueryClient({
      defaultOptions: {
        queries: { retry: false, gcTime: 0 },
      },
    });
  });

  const mockWorkersResponse = {
    data: {
      success: true,
      data: [
        {
          id: '01a21c4a-56e1-74fc-9cd7-a92c3c2451df',
          fullName: 'Pigeon',
          category: 'Driver',
          locality: 'Kondapur',
          applicationStatus: 'UNDER_REVIEW',
          verificationLevel: 'IN_PROGRESS',
          isFullyVerified: false,
          phone: '+91 64846 70568',
        },
        {
          id: '01a21c43-9991-750f-9032-22327447410e',
          fullName: 'Naruto',
          category: 'House Maid',
          locality: 'Madhapur',
          applicationStatus: 'UNDER_REVIEW',
          verificationLevel: 'IN_PROGRESS',
          isFullyVerified: false,
          phone: '+91 98450 12345',
        },
        {
          id: '01a13eff-73b5-7447-aa0d-13bc25757935',
          fullName: 'Verification Test Worker',
          category: 'Cook',
          locality: 'Gachibowli',
          applicationStatus: 'ACTIVE',
          verificationLevel: 'VERIFIED',
          isFullyVerified: true,
          phone: '+91 98765 43210',
        },
      ],
    },
    status: 200,
    statusText: 'OK',
    headers: {},
    config: {} as InternalAxiosRequestConfig,
  } as AxiosResponse;

  const mockSubmittedChecks = [
    {
      checkId: '01a21c66-e0fb-70fb-b7dc-e4905aaf2a96',
      workerId: '01a21c4a-56e1-74fc-9cd7-a92c3c2451df',
      workerName: 'Pigeon',
      applicationReference: 'SEVA00000058',
      checkType: 'IDENTITY',
      status: 'SUBMITTED',
      submittedAt: '2026-11-27T09:50:28.442Z',
      applicationSubmittedAt: '2026-11-27T09:47:13.694Z',
      reviewerUserId: null,
      claimedAt: null,
    },
    {
      checkId: '01a21c66-e491-70a2-a303-2336cc9f0be0',
      workerId: '01a21c4a-56e1-74fc-9cd7-a92c3c2451df',
      workerName: 'Pigeon',
      applicationReference: 'SEVA00000058',
      checkType: 'ADDRESS',
      status: 'SUBMITTED',
      submittedAt: '2026-11-27T09:52:05.799Z',
      applicationSubmittedAt: '2026-11-27T09:47:13.694Z',
      reviewerUserId: null,
      claimedAt: null,
    },
    {
      checkId: '01a13f04-20f8-7704-94b4-5a292d717fcd',
      workerId: '01a13eff-73b5-7447-aa0d-13bc25757935',
      workerName: 'Verification Test Worker',
      applicationReference: 'SEVA00000014',
      checkType: 'EMERGENCY_CONTACT',
      status: 'SUBMITTED',
      submittedAt: '2026-10-15T10:03:17.639Z',
      applicationSubmittedAt: '2026-10-15T10:01:40.383Z',
      reviewerUserId: null,
      claimedAt: null,
    },
  ];

  it('correctly maps application with SUBMITTED checks to PENDING_REVIEW instead of IN_REVIEW in RealVerificationRepository', async () => {
    vi.spyOn(httpClient, 'get').mockImplementation(async (url: string, config?: AxiosRequestConfig) => {
      if (url === '/admin/workers') {
        return mockWorkersResponse;
      }
      if (url === '/admin/verification/queue') {
        const status = config?.params?.status;
        if (status === 'SUBMITTED') {
          return {
            data: {
              success: true,
              data: mockSubmittedChecks,
              meta: { total: mockSubmittedChecks.length, page: 1, limit: 10 },
            },
            status: 200,
            statusText: 'OK',
            headers: {},
            config: {} as InternalAxiosRequestConfig,
          } as AxiosResponse;
        }
        return {
          data: { success: true, data: [], meta: { total: 0 } },
          status: 200,
          statusText: 'OK',
          headers: {},
          config: {} as InternalAxiosRequestConfig,
        } as AxiosResponse;
      }
      return { data: {}, status: 200, statusText: 'OK', headers: {}, config: {} as InternalAxiosRequestConfig } as AxiosResponse;
    });

    const repo = new RealVerificationRepository();

    // Query for PENDING_REVIEW
    const pendingResult = await repo.getVerificationQueue({
      status: 'PENDING_REVIEW',
      page: 1,
      pageSize: 10,
    });

    // Verification Test Worker is ACTIVE/VERIFIED -> classified as APPROVED
    // Pigeon has SUBMITTED checks, UNDER_REVIEW applicationStatus, not yet claimed -> classified as PENDING_REVIEW
    expect(pendingResult.totalCount).toBe(1);
    expect(pendingResult.items).toHaveLength(1);
    expect(pendingResult.items[0].workerId).toBe('01a21c4a-56e1-74fc-9cd7-a92c3c2451df');
    expect(pendingResult.items[0].workerName).toBe('Pigeon');
    expect(pendingResult.items[0].status).toBe('PENDING_REVIEW');
    expect(pendingResult.items[0].applicationId).toBe('SEVA00000058');

    // Query with status: 'SUBMITTED' should yield identical result
    const submittedResult = await repo.getVerificationQueue({
      status: 'SUBMITTED' as unknown as 'PENDING_REVIEW',
      page: 1,
      pageSize: 10,
    });
    expect(submittedResult.totalCount).toBe(1);
    expect(submittedResult.items[0].workerId).toBe('01a21c4a-56e1-74fc-9cd7-a92c3c2451df');
  });

  it('renders Pigeon in Pending tab when visiting /verification?status=PENDING_REVIEW&page=1', async () => {
    vi.spyOn(verificationRepository, 'getVerificationQueue').mockResolvedValue({
      items: [
        {
          id: '01a21c4a-56e1-74fc-9cd7-a92c3c2451df',
          workerId: '01a21c4a-56e1-74fc-9cd7-a92c3c2451df',
          workerName: 'Pigeon',
          applicationId: 'SEVA00000058',
          category: 'Driver',
          locality: 'Kondapur',
          experienceYears: 2,
          phoneMasked: '+91 64846 70568',
          submissionTime: '2026-11-27T09:47:13.694Z',
          preCheckOtpVerified: true,
          status: 'PENDING_REVIEW',
          checks: {},
          submittedDocuments: [],
        },
      ],
      totalCount: 1,
      page: 1,
      pageSize: 10,
      totalPages: 1,
    });

    render(
      <QueryClientProvider client={queryClient}>
        <MemoryRouter initialEntries={['/verification?status=PENDING_REVIEW&page=1']}>
          <VerificationQueuePage />
        </MemoryRouter>
      </QueryClientProvider>
    );

    // Queue count header should reflect 1 pending application
    await waitFor(() => {
      expect(screen.getByText(/Worker Verification Queue \(1\)/i)).toBeInTheDocument();
    });

    // Worker row should show Pigeon and their details
    expect(screen.getByText('Pigeon')).toBeInTheDocument();
    expect(screen.getByText('01a21c4a-56e1-74fc-9cd7-a92c3c2451df')).toBeInTheDocument();
    expect(screen.getByText(/SEVA00000058/)).toBeInTheDocument();
  });

  it('supports MockVerificationRepository filtering for both SUBMITTED and PENDING_REVIEW', async () => {
    const mockRepo = new MockVerificationRepository();
    const resultByPendingReview = await mockRepo.getVerificationQueue({ status: 'PENDING_REVIEW' });
    const resultBySubmitted = await mockRepo.getVerificationQueue({ status: 'SUBMITTED' as unknown as 'PENDING_REVIEW' });

    expect(resultByPendingReview.items.length).toBeGreaterThan(0);
    expect(resultBySubmitted.items.length).toBe(resultByPendingReview.items.length);
    expect(resultByPendingReview.items.every((d) => d.status === 'PENDING_REVIEW')).toBe(true);
  });
});
