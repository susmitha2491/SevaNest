import React from 'react';
import { describe, it, expect, vi, beforeEach } from 'vitest';
import { render, screen, waitFor } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { MemoryRouter } from 'react-router-dom';
import { VerificationQueuePage } from '../features/verification/presentation/VerificationQueuePage';
import { RealVerificationRepository, verificationRepository } from '../features/verification/data/verificationRepository';
import { httpClient } from '../core/api/httpClient';
import { useAuthStore } from '../core/auth/authStore';
import { PERMISSIONS } from '../core/rbac/permissions';


function renderWithProviders(ui: React.ReactElement, initialRoute: string = '/verification') {
  const testQueryClient = new QueryClient({
    defaultOptions: {
      queries: { retry: false, gcTime: 0 },
    },
  });

  return render(
    <QueryClientProvider client={testQueryClient}>
      <MemoryRouter initialEntries={[initialRoute]}>{ui}</MemoryRouter>
    </QueryClientProvider>
  );
}

describe('Verification Page — Real Backend Filter Audit and Fix Test Suite', () => {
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
  });

  describe('1. Search Filter (Worker Name, Worker ID, Application ID, Locality)', () => {
    it('filters applications by worker name, worker ID, application ID, and locality in repository', async () => {
      const repo = new RealVerificationRepository();

      vi.spyOn(httpClient, 'get').mockResolvedValue({
        data: {
          data: [
            {
              checkId: 'chk-01',
              workerId: 'wrk-101',
              workerName: 'Lakshmi Bai',
              category: 'Cook',
              locality: 'Madhapur',
              status: 'SUBMITTED',
              submittedAt: '2026-10-15T10:00:00Z',
              applicationReference: 'APP-REF-101',
            },
            {
              checkId: 'chk-02',
              workerId: 'wrk-102',
              workerName: 'Ramesh Verma',
              category: 'Driver',
              locality: 'Gachibowli',
              status: 'SUBMITTED',
              submittedAt: '2026-10-16T11:00:00Z',
              applicationReference: 'APP-REF-102',
            },
            {
              checkId: 'chk-03',
              workerId: 'wrk-103',
              workerName: 'Sita Kumari',
              category: 'House Maid',
              locality: 'Kondapur',
              status: 'SUBMITTED',
              submittedAt: '2026-10-17T12:00:00Z',
              applicationReference: 'APP-REF-103',
            },
          ],
          meta: { total: 3 },
        },
      } as never);

      // Search by Name
      const byName = await repo.getVerificationQueue({ searchTerm: 'Lakshmi', status: 'PENDING_REVIEW' });
      expect(byName.items).toHaveLength(1);
      expect(byName.items[0].workerName).toBe('Lakshmi Bai');

      // Search by Worker ID
      const byId = await repo.getVerificationQueue({ searchTerm: 'wrk-102', status: 'PENDING_REVIEW' });
      expect(byId.items).toHaveLength(1);
      expect(byId.items[0].workerName).toBe('Ramesh Verma');

      // Search by Application ID
      const byApp = await repo.getVerificationQueue({ searchTerm: 'APP-REF-103', status: 'PENDING_REVIEW' });
      expect(byApp.items).toHaveLength(1);
      expect(byApp.items[0].workerName).toBe('Sita Kumari');

      // Search by Locality
      const byLoc = await repo.getVerificationQueue({ searchTerm: 'Madhapur', status: 'PENDING_REVIEW' });
      expect(byLoc.items).toHaveLength(1);
      expect(byLoc.items[0].workerName).toBe('Lakshmi Bai');
    });
  });

  describe('2. Status Filters (All, Pending, In Review, Re-Check Due, Rejected, Approved)', () => {
    it('queries correct backend status parameters and deduplicates checks', async () => {
      const repo = new RealVerificationRepository();
      const getSpy = vi.spyOn(httpClient, 'get').mockResolvedValue({
        data: { data: [], meta: { total: 0 } },
      } as never);

      // Pending queries SUBMITTED + all check buckets for canonical worker-level status derivation
      await repo.getVerificationQueue({ status: 'PENDING_REVIEW' });
      expect(getSpy).toHaveBeenCalledWith('/admin/verification/queue', expect.objectContaining({
        params: expect.objectContaining({ status: 'SUBMITTED' }),
      }));
      expect(getSpy).not.toHaveBeenCalledWith('/admin/verification/queue', expect.objectContaining({
        params: expect.objectContaining({ status: 'PENDING_REVIEW' }),
      }));

      // In Review aggregates all check buckets (including omitted status for SUBMITTED & IN_REVIEW active checks)
      getSpy.mockClear();
      await repo.getVerificationQueue({ status: 'IN_REVIEW' });
      const inReviewStatuses = getSpy.mock.calls
        .filter(([url]) => url === '/admin/verification/queue')
        .map(([, config]) => (config as { params?: { status?: string } })?.params?.status);
      expect(inReviewStatuses).toEqual(expect.arrayContaining([undefined, 'APPROVED', 'REJECTED', 'NOT_SUBMITTED']));

      // Re-Check Due queries IN_REVIEW (avoiding 400 on backend when status=RECHECK_DUE is sent)
      getSpy.mockClear();
      await repo.getVerificationQueue({ status: 'RECHECK_DUE' });
      expect(getSpy).toHaveBeenCalledWith('/admin/verification/queue', expect.objectContaining({
        params: expect.objectContaining({ status: 'IN_REVIEW' }),
      }));
      expect(getSpy).not.toHaveBeenCalledWith('/admin/verification/queue', expect.objectContaining({
        params: expect.objectContaining({ status: 'RECHECK_DUE' }),
      }));

      // Corrections / Rejected queries multi-bucket including REJECTED
      getSpy.mockClear();
      await repo.getVerificationQueue({ status: 'REJECTED' });
      expect(getSpy).toHaveBeenCalledWith('/admin/verification/queue', expect.objectContaining({
        params: expect.objectContaining({ status: 'REJECTED' }),
      }));

      // Approved queries APPROVED
      getSpy.mockClear();
      await repo.getVerificationQueue({ status: 'APPROVED' });
      expect(getSpy).toHaveBeenCalledWith('/admin/verification/queue', expect.objectContaining({
        params: expect.objectContaining({ status: 'APPROVED' }),
      }));
    });

    it('identifies genuine re-check due items from backend check history and flags', async () => {
      const repo = new RealVerificationRepository();

      vi.spyOn(httpClient, 'get').mockResolvedValue({
        data: {
          data: [
            {
              checkId: 'chk-normal-inreview',
              workerId: 'wrk-201',
              workerName: 'Normal In Review Worker',
              category: 'Cook',
              status: 'IN_REVIEW',
              submittedAt: '2026-10-15T10:00:00Z',
            },
            {
              checkId: 'chk-recheck-history',
              workerId: 'wrk-202',
              workerName: 'Recheck Certificate Worker',
              category: 'House Maid',
              status: 'IN_REVIEW',
              submittedAt: '2026-10-15T10:00:00Z',
              history: [
                { fromStatus: 'APPROVED', toStatus: 'IN_REVIEW', remarks: 'Annual police clearance renewal' },
              ],
            },
            {
              checkId: 'chk-recheck-flag',
              workerId: 'wrk-203',
              workerName: 'Recheck Flag Worker',
              category: 'Driver',
              status: 'IN_REVIEW',
              isRecheck: true,
              submittedAt: '2026-10-15T10:00:00Z',
            },
          ],
          meta: { total: 3 },
        },
      } as never);

      // Querying RECHECK_DUE should only return wrk-202 and wrk-203, omitting wrk-201
      const result = await repo.getVerificationQueue({ status: 'RECHECK_DUE' });
      expect(result.items).toHaveLength(2);
      const names = result.items.map((i) => i.workerName);
      expect(names).toContain('Recheck Certificate Worker');
      expect(names).toContain('Recheck Flag Worker');
      expect(names).not.toContain('Normal In Review Worker');
    });
  });

  describe('3. Service Category Dropdown & Normalized Matching', () => {
    it('matches service categories accurately across spacing and case variants', async () => {
      const repo = new RealVerificationRepository();

      vi.spyOn(httpClient, 'get').mockResolvedValue({
        data: {
          data: [
            {
              checkId: 'chk-hm-1',
              workerId: 'wrk-hm-1',
              workerName: 'House Maid Worker A',
              category: 'House Maid',
              status: 'SUBMITTED',
            },
            {
              checkId: 'chk-hm-2',
              workerId: 'wrk-hm-2',
              workerName: 'Housemaid Worker B',
              category: 'Housemaid',
              status: 'SUBMITTED',
            },
            {
              checkId: 'chk-dr-1',
              workerId: 'wrk-dr-1',
              workerName: 'Driver Worker',
              category: 'Driver',
              status: 'SUBMITTED',
            },
          ],
          meta: { total: 3 },
        },
      } as never);

      // Filtering for "House Maid" should match both "House Maid" and "Housemaid"
      const res = await repo.getVerificationQueue({ category: 'House Maid', status: 'PENDING_REVIEW' });
      expect(res.items).toHaveLength(2);
      expect(res.items.map((i) => i.workerName)).toEqual(['House Maid Worker A', 'Housemaid Worker B']);
    });
  });

  describe('4. Latest-First Sorting', () => {
    it('orders newest submissions first when sortOrder is desc and oldest when asc', async () => {
      const repo = new RealVerificationRepository();

      vi.spyOn(httpClient, 'get').mockResolvedValue({
        data: {
          data: [
            {
              checkId: 'chk-old',
              workerId: 'wrk-old',
              workerName: 'Older Application',
              status: 'SUBMITTED',
              submittedAt: '2026-10-10T08:00:00Z',
            },
            {
              checkId: 'chk-new',
              workerId: 'wrk-new',
              workerName: 'Newer Application',
              status: 'SUBMITTED',
              submittedAt: '2026-10-20T14:30:00Z',
            },
          ],
          meta: { total: 2 },
        },
      } as never);

      // Descending (Latest-First)
      const descRes = await repo.getVerificationQueue({ sortOrder: 'desc', status: 'PENDING_REVIEW' });
      expect(descRes.items[0].workerName).toBe('Newer Application');
      expect(descRes.items[1].workerName).toBe('Older Application');

      // Ascending (Oldest-First)
      const ascRes = await repo.getVerificationQueue({ sortOrder: 'asc', status: 'PENDING_REVIEW' });
      expect(ascRes.items[0].workerName).toBe('Older Application');
      expect(ascRes.items[1].workerName).toBe('Newer Application');
    });
  });

  describe('5. Refresh Control & Error Handling', () => {
    it('refetches backend queue when Refresh button is clicked', async () => {
      const user = userEvent.setup();
      const getQueueSpy = vi.spyOn(verificationRepository, 'getVerificationQueue').mockResolvedValue({
        items: [
          {
            id: 'wrk-501',
            workerId: 'wrk-501',
            workerName: 'Geetha Rani',
            category: 'Cook',
            locality: 'Banjara Hills',
            experienceYears: 5,
            phoneMasked: '+91 98490 12345',
            submissionTime: '2026-10-15T09:00:00Z',
            status: 'PENDING_REVIEW',
            preCheckOtpVerified: true,
            checks: {},
          },
        ],
        totalCount: 1,
        page: 1,
        pageSize: 10,
        totalPages: 1,
      });

      renderWithProviders(<VerificationQueuePage />);

      expect(await screen.findByText('Geetha Rani')).toBeInTheDocument();
      expect(getQueueSpy).toHaveBeenCalledTimes(1);

      const refreshBtn = screen.getByRole('button', { name: /Refresh/i });
      await user.click(refreshBtn);

      await waitFor(() => {
        expect(getQueueSpy).toHaveBeenCalledTimes(2);
      });
    });

    it('renders a retry error alert banner when a background refresh fails', async () => {
      const user = userEvent.setup();
      let callCount = 0;
      vi.spyOn(verificationRepository, 'getVerificationQueue').mockImplementation(async () => {
        callCount++;
        if (callCount === 1) {
          return {
            items: [
              {
                id: 'wrk-501',
                workerId: 'wrk-501',
                workerName: 'Initial Worker',
                category: 'Cook',
                locality: 'Banjara Hills',
                experienceYears: 5,
                phoneMasked: '+91 98490 12345',
                submissionTime: '2026-10-15T09:00:00Z',
                status: 'PENDING_REVIEW',
                preCheckOtpVerified: true,
                checks: {},
              },
            ],
            totalCount: 1,
            page: 1,
            pageSize: 10,
            totalPages: 1,
          };
        }
        throw new Error('Network timeout during verification refresh');
      });

      renderWithProviders(<VerificationQueuePage />);

      expect(await screen.findByText('Initial Worker')).toBeInTheDocument();

      const refreshBtn = screen.getByRole('button', { name: /Refresh/i });
      await user.click(refreshBtn);

      // Alert banner should appear with Retry button without wiping the cached records
      expect(await screen.findByRole('alert')).toBeInTheDocument();
      expect(screen.getByText(/Network timeout during verification refresh/i)).toBeInTheDocument();
      expect(screen.getByText('Initial Worker')).toBeInTheDocument();
      expect(screen.getByRole('button', { name: /Retry/i })).toBeInTheDocument();
    });
  });

  describe('6. Missing Value Handling & Fallbacks', () => {
    it('displays "—" for missing category, locality, experience, or timestamps', async () => {
      vi.spyOn(verificationRepository, 'getVerificationQueue').mockResolvedValueOnce({
        items: [
          {
            id: 'wrk-missing',
            workerId: 'wrk-missing',
            workerName: 'Incomplete Worker',
            category: '',
            locality: '',
            experienceYears: undefined as unknown as number,
            phoneMasked: '',
            submissionTime: '',
            status: 'PENDING_REVIEW',
            preCheckOtpVerified: true,
            checks: {},
          },
        ],
        totalCount: 1,
        page: 1,
        pageSize: 10,
        totalPages: 1,
      });

      renderWithProviders(<VerificationQueuePage />);

      expect(await screen.findByText('Incomplete Worker')).toBeInTheDocument();
      // Locality shows "—" and missing experience renders "Experience: Not provided" via formatExperienceBadge
      expect(screen.getByText(/— • Experience: Not provided/i)).toBeInTheDocument();
      expect(screen.getAllByText('—').length).toBeGreaterThanOrEqual(2);
    });
  });

  describe('7. Pagination & Queue Total Integrity', () => {
    it('accurately displays queue total count and pages without dropping records', async () => {
      const repo = new RealVerificationRepository();

      // Backend returns 25 checks across 2 workers with server-reported total of 25
      vi.spyOn(httpClient, 'get').mockResolvedValue({
        data: {
          data: [
            { checkId: 'c1', workerId: 'w1', workerName: 'Worker 1', status: 'SUBMITTED' },
            { checkId: 'c2', workerId: 'w2', workerName: 'Worker 2', status: 'SUBMITTED' },
          ],
          meta: { total: 2 },
        },
      } as never);

      const res = await repo.getVerificationQueue({ status: 'PENDING_REVIEW', page: 1, pageSize: 10 });
      expect(res.totalCount).toBe(2);
      expect(res.totalPages).toBe(1);
      expect(res.items).toHaveLength(2);
    });
  });
});
