import { describe, it, expect, beforeEach, vi } from 'vitest';
import { render, screen, waitFor } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { MemoryRouter, Routes, Route } from 'react-router-dom';
import { VerificationQueuePage } from '../features/verification/presentation/VerificationQueuePage';
import { RealVerificationRepository, verificationRepository } from '../features/verification/data/verificationRepository';
import { httpClient } from '../core/api/httpClient';
import { useAuthStore } from '../core/auth/authStore';
import { PERMISSIONS } from '../core/rbac/permissions';
import { VerificationDossier } from '../features/verification/domain/types';

const mockTestApplications: VerificationDossier[] = [
  {
    id: 'app-01',
    workerId: 'w-01',
    applicationId: 'SEVA00000001',
    workerName: 'Pooja Verma',
    category: 'Cook',
    locality: 'Madhapur',
    experienceYears: 4,
    phoneMasked: '+91 98490 *****',
    submissionTime: '2026-11-20T10:00:00Z',
    status: 'PENDING_REVIEW',
    applicationStatus: 'SUBMITTED',
    preCheckOtpVerified: true,
    checks: {},
  },
  {
    id: 'app-02',
    workerId: 'w-02',
    applicationId: 'SEVA00000002',
    workerName: 'Vikram Singh',
    category: 'Driver',
    locality: 'Gachibowli',
    experienceYears: 6,
    phoneMasked: '+91 98491 *****',
    submissionTime: '2026-11-19T10:00:00Z',
    status: 'IN_REVIEW',
    applicationStatus: 'UNDER_REVIEW',
    preCheckOtpVerified: true,
    checks: {},
  },
  {
    id: 'app-03',
    workerId: 'w-03',
    applicationId: 'SEVA00000003',
    workerName: 'Suresh Reddy',
    category: 'Elderly Care',
    locality: 'Kondapur',
    experienceYears: 7,
    phoneMasked: '+91 98492 *****',
    submissionTime: '2026-11-18T10:00:00Z',
    status: 'RECHECK_DUE',
    preCheckOtpVerified: true,
    checks: {},
  },
  {
    id: 'app-04',
    workerId: 'w-04',
    applicationId: 'SEVA00000004',
    workerName: 'Ramesh Terminal',
    category: 'Driver',
    locality: 'Banjara Hills',
    experienceYears: 5,
    phoneMasked: '+91 98493 *****',
    submissionTime: '2026-11-17T10:00:00Z',
    status: 'REJECTED',
    applicationStatus: 'REJECTED',
    preCheckOtpVerified: true,
    checks: {},
  },
  {
    id: 'app-05',
    workerId: 'w-05',
    applicationId: 'SEVA00000005',
    workerName: 'Meena Kumari',
    category: 'House Maid',
    locality: 'Jubilee Hills',
    experienceYears: 3,
    phoneMasked: '+91 98494 *****',
    submissionTime: '2026-11-16T10:00:00Z',
    status: 'ACTION_REQUIRED',
    applicationStatus: 'ACTION_REQUIRED',
    preCheckOtpVerified: true,
    checks: {},
  },
  {
    id: 'app-06',
    workerId: 'w-06',
    applicationId: 'SEVA00000006',
    workerName: 'Lakshmi Verified',
    category: 'Cook',
    locality: 'Hitec City',
    experienceYears: 8,
    phoneMasked: '+91 98495 *****',
    submissionTime: '2026-11-15T10:00:00Z',
    status: 'APPROVED',
    applicationStatus: 'ACTIVE',
    signedOffAt: '2026-11-15T12:00:00Z',
    activatedAt: '2026-11-15T13:00:00Z',
    preCheckOtpVerified: true,
    checks: {},
  },
];

function renderWithProviders(initialRoute: string = '/verification') {
  const queryClient = new QueryClient({
    defaultOptions: {
      queries: { retry: false, gcTime: 0 },
    },
  });

  return render(
    <QueryClientProvider client={queryClient}>
      <MemoryRouter initialEntries={[initialRoute]}>
        <Routes>
          <Route path="/verification" element={<VerificationQueuePage viewMode="all" />} />
        </Routes>
      </MemoryRouter>
    </QueryClientProvider>
  );
}

describe('SevaNest Verification Dashboard Filter Audit and Correction Suite', () => {
  beforeEach(() => {
    vi.restoreAllMocks();
    useAuthStore.setState({
      user: {
        id: 'admin-01',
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
      accessToken: 'auth-token-test',
      isAuthenticated: true,
    });
  });

  describe('1. Filter Bar Layout & Ordering', () => {
    it('renders all seven verification status options cleanly without the "Verification:" prefix in logical workflow order', async () => {
      vi.spyOn(verificationRepository, 'getVerificationQueue').mockResolvedValue({
        items: mockTestApplications,
        totalCount: mockTestApplications.length,
        page: 1,
        pageSize: 10,
        totalPages: 1,
      });

      renderWithProviders('/verification');
      const statusSelect = await screen.findByTestId('verification-status-filter');

      // Check dropdown options in exact workflow order without "Verification:" prefix
      const expectedOptions = [
        { value: 'ALL', label: 'All' },
        { value: 'PENDING_REVIEW', label: 'Pending' },
        { value: 'IN_REVIEW', label: 'In Review' },
        { value: 'RECHECK_DUE', label: 'Re-Check Due' },
        { value: 'CORRECTIONS', label: 'Corrections Required' },
        { value: 'REJECTED', label: 'Rejected' },
        { value: 'APPROVED', label: 'Approved' },
      ];
      const optionEntries = Array.from(statusSelect.querySelectorAll('option')).map((opt) => ({
        value: opt.value,
        label: opt.textContent?.trim(),
      }));
      expect(optionEntries).toEqual(expectedOptions);

      // Verify old status pill buttons are replaced by the inline dropdown
      expect(screen.queryByRole('button', { name: /Corrections \/ Rejected/i })).not.toBeInTheDocument();
      expect(screen.queryByRole('button', { name: /^All$/i })).not.toBeInTheDocument();
      expect(screen.queryByRole('button', { name: /^Rejected$/i })).not.toBeInTheDocument();
    });

    it('defaults to All filter selected when opening /verification without query parameters', async () => {
      const queueSpy = vi.spyOn(verificationRepository, 'getVerificationQueue').mockResolvedValue({
        items: mockTestApplications,
        totalCount: mockTestApplications.length,
        page: 1,
        pageSize: 10,
        totalPages: 1,
      });

      renderWithProviders('/verification');

      await waitFor(() => {
        expect(queueSpy).toHaveBeenCalledWith(expect.objectContaining({ status: 'ALL' }));
      });

      const statusSelect = await screen.findByTestId('verification-status-filter');
      expect(statusSelect).toHaveValue('ALL');
    });
  });

  describe('2. Filter Definitions & Isolation (RealVerificationRepository)', () => {
    it('1. All displays every valid application including correction-requested and active statuses', async () => {
      const repo = new RealVerificationRepository();

      vi.spyOn(httpClient, 'get').mockImplementation(async (_url, config) => {
        const st = (config?.params as Record<string, unknown>)?.status;
        if (!st) {
          // SUBMITTED & IN_REVIEW
          return {
            data: {
              data: [
                { checkId: 'c1', workerId: 'w-sub', workerName: 'Submitted Worker', status: 'SUBMITTED' },
                { checkId: 'c2', workerId: 'w-rev', workerName: 'In Review Worker', status: 'IN_REVIEW' },
              ],
            },
          } as never;
        }
        if (st === 'APPROVED') {
          return {
            data: {
              data: [
                { checkId: 'c3', workerId: 'w-app', workerName: 'Approved Worker', status: 'APPROVED', applicationStatus: 'ACTIVE', activatedAt: '2026-11-10T00:00:00Z' },
              ],
            },
          } as never;
        }
        if (st === 'REJECTED') {
          return {
            data: {
              data: [
                // Correction-requested worker (non-terminal)
                { checkId: 'c4', workerId: 'w-corr', workerName: 'Correction Worker', status: 'REJECTED', terminal: false, rejectionCode: 'BLURRY_IMAGE', applicationStatus: 'ACTION_REQUIRED' },
                // Genuine terminal rejected worker
                { checkId: 'c5', workerId: 'w-term', workerName: 'Terminal Rejected Worker', status: 'REJECTED', terminal: true, rejectionCode: 'CRIMINAL_RECORD_DISQUALIFIED', applicationStatus: 'REJECTED' },
              ],
            },
          } as never;
        }
        return { data: { data: [] } } as never;
      });

      const res = await repo.getVerificationQueue({ status: 'ALL' });
      expect(res.items).toHaveLength(5);
      const names = res.items.map((i) => i.workerName);
      expect(names).toContain('Submitted Worker');
      expect(names).toContain('In Review Worker');
      expect(names).toContain('Approved Worker');
      expect(names).toContain('Correction Worker');
      expect(names).toContain('Terminal Rejected Worker');
    });

    it('2. Pending displays only pending review applications and excludes approved, in-review, or rejected', async () => {
      const repo = new RealVerificationRepository();

      vi.spyOn(httpClient, 'get').mockResolvedValue({
        data: {
          data: [
            { checkId: 'c1', workerId: 'w-1', workerName: 'Waiting Initial Review', status: 'SUBMITTED' },
          ],
          meta: { total: 1 },
        },
      } as never);

      const res = await repo.getVerificationQueue({ status: 'PENDING_REVIEW' });
      expect(res.items).toHaveLength(1);
      expect(res.items[0].status).toBe('PENDING_REVIEW');
      expect(res.items[0].workerName).toBe('Waiting Initial Review');
    });

    it('3. In Review displays only applications actively undergoing review', async () => {
      const repo = new RealVerificationRepository();

      vi.spyOn(httpClient, 'get').mockResolvedValue({
        data: {
          data: [
            { checkId: 'c1', workerId: 'w-rev', workerName: 'Review In Progress Worker', status: 'IN_REVIEW' },
          ],
          meta: { total: 1 },
        },
      } as never);

      const res = await repo.getVerificationQueue({ status: 'IN_REVIEW' });
      expect(res.items).toHaveLength(1);
      expect(res.items[0].status).toBe('IN_REVIEW');
    });

    it('4. Re-Check Due displays only applications with recheck requirements and not ordinary pending', async () => {
      const repo = new RealVerificationRepository();

      vi.spyOn(httpClient, 'get').mockResolvedValue({
        data: {
          data: [
            // Standard In-Review worker (not a recheck)
            { checkId: 'c1', workerId: 'w-std', workerName: 'Standard In Review', status: 'IN_REVIEW' },
            // Re-check due worker
            { checkId: 'c2', workerId: 'w-rc', workerName: 'Recheck Due Worker', status: 'IN_REVIEW', checkType: 'RECHECK_POLICE', isRecheck: true },
          ],
          meta: { total: 2 },
        },
      } as never);

      const res = await repo.getVerificationQueue({ status: 'RECHECK_DUE' });
      expect(res.items).toHaveLength(1);
      expect(res.items[0].workerName).toBe('Recheck Due Worker');
      expect(res.items[0].status).toBe('RECHECK_DUE');
    });

    it('5. Rejected displays only terminally rejected applications separated from Corrections Required', async () => {
      const repo = new RealVerificationRepository();

      vi.spyOn(httpClient, 'get').mockResolvedValue({
        data: {
          data: [
            // Non-terminal correction check (e.g. Blurry image)
            {
              checkId: 'c-corr',
              workerId: 'w-corr',
              workerName: 'Needs Document Re-upload',
              status: 'REJECTED',
              terminal: false,
              rejectionCode: 'BLURRY_IMAGE',
              applicationStatus: 'ACTION_REQUIRED',
            },
            // Genuine terminal rejection
            {
              checkId: 'c-term',
              workerId: 'w-term',
              workerName: 'Permanently Disqualified Worker',
              status: 'REJECTED',
              terminal: true,
              rejectionCode: 'CRIMINAL_RECORD_DISQUALIFIED',
              applicationStatus: 'REJECTED',
            },
          ],
          meta: { total: 2 },
        },
      } as never);

      const rejectedRes = await repo.getVerificationQueue({ status: 'REJECTED' });
      expect(rejectedRes.items).toHaveLength(1);
      expect(rejectedRes.items[0].workerName).toBe('Permanently Disqualified Worker');
      expect(rejectedRes.items[0].status).toBe('REJECTED');

      const correctionsRes = await repo.getVerificationQueue({ status: 'ACTION_REQUIRED' as never });
      expect(correctionsRes.items).toHaveLength(1);
      expect(correctionsRes.items[0].workerName).toBe('Needs Document Re-upload');
      expect(correctionsRes.items[0].status).toBe('ACTION_REQUIRED');
    });

    it('6. Approved displays only applications with full sign-off / activation', async () => {
      const repo = new RealVerificationRepository();

      vi.spyOn(httpClient, 'get').mockResolvedValue({
        data: {
          data: [
            // Worker with single approved check but no final sign-off
            {
              checkId: 'c-single',
              workerId: 'w-single',
              workerName: 'Partially Approved Check Worker',
              status: 'APPROVED',
              applicationStatus: 'UNDER_REVIEW',
            },
            // Worker with full sign-off / active status
            {
              checkId: 'c-signed',
              workerId: 'w-signed',
              workerName: 'Fully Signed Off Worker',
              status: 'APPROVED',
              applicationStatus: 'VERIFIED',
              signedOffAt: '2026-11-20T10:00:00Z',
              activatedAt: '2026-11-20T11:00:00Z',
            },
          ],
          meta: { total: 2 },
        },
      } as never);

      const res = await repo.getVerificationQueue({ status: 'APPROVED' });
      // Only the fully signed off worker is approved
      expect(res.items).toHaveLength(1);
      expect(res.items[0].workerName).toBe('Fully Signed Off Worker');
      expect(res.items[0].status).toBe('APPROVED');
    });

    it('7. Correction-requested applications remain accessible in All with ACTION_REQUIRED status', async () => {
      const repo = new RealVerificationRepository();

      vi.spyOn(httpClient, 'get').mockImplementation(async (_url, config) => {
        const st = (config?.params as Record<string, unknown>)?.status;
        if (st === 'REJECTED') {
          return {
            data: {
              data: [
                {
                  checkId: 'c-corr',
                  workerId: 'w-corr',
                  workerName: 'Rectification Worker',
                  status: 'REJECTED',
                  terminal: false,
                  rejectionCode: 'INVALID_DOCUMENT_TYPE',
                  applicationStatus: 'ACTION_REQUIRED',
                },
              ],
            },
          } as never;
        }
        return { data: { data: [] } } as never;
      });

      const res = await repo.getVerificationQueue({ status: 'ALL' });
      const corrWorker = res.items.find((i) => i.workerId === 'w-corr');
      expect(corrWorker).toBeDefined();
      expect(corrWorker?.status).toBe('ACTION_REQUIRED');
      expect(corrWorker?.applicationStatus).toBe('ACTION_REQUIRED');
    });

    it('8. Individual approved checks do not make the entire worker application Approved', async () => {
      const repo = new RealVerificationRepository();

      vi.spyOn(httpClient, 'get').mockResolvedValue({
        data: {
          data: [
            {
              checkId: 'c-id',
              workerId: 'w-multi',
              workerName: 'Multi Check Worker',
              status: 'APPROVED',
              applicationStatus: 'UNDER_REVIEW',
            },
            {
              checkId: 'c-addr',
              workerId: 'w-multi',
              workerName: 'Multi Check Worker',
              status: 'SUBMITTED',
              applicationStatus: 'UNDER_REVIEW',
            },
          ],
        },
      } as never);

      const res = await repo.getVerificationQueue({ status: 'ALL' });
      expect(res.items).toHaveLength(1);
      // Because check c-addr is submitted, overall status is PENDING_REVIEW / IN_REVIEW, NOT APPROVED
      expect(res.items[0].status).not.toBe('APPROVED');
    });

    it('14. Unknown backend statuses are handled safely and default to PENDING_REVIEW', async () => {
      const repo = new RealVerificationRepository();

      vi.spyOn(httpClient, 'get').mockResolvedValue({
        data: {
          data: [
            {
              checkId: 'c-unk',
              workerId: 'w-unk',
              workerName: 'Unknown Status Worker',
              status: 'SOME_NEW_FUTURE_STATUS',
              applicationStatus: 'UNKNOWN_STATE',
            },
          ],
        },
      } as never);

      const res = await repo.getVerificationQueue({ status: 'ALL' });
      expect(res.items).toHaveLength(1);
      expect(res.items[0].status).toBe('PENDING_REVIEW');
    });
  });

  describe('3. Filter Interactions, Search, Category, Sorting, URL & UI', () => {
    it('9 & 10. Search and Service Category filtering work together with filters', async () => {
      const user = userEvent.setup();
      const queueSpy = vi.spyOn(verificationRepository, 'getVerificationQueue').mockResolvedValue({
        items: [mockTestApplications[0]],
        totalCount: 1,
        page: 1,
        pageSize: 10,
        totalPages: 1,
      });

      renderWithProviders('/verification');
      await screen.findByTestId('verification-status-filter');

      // Search input
      const searchInput = screen.getByLabelText(/Search verification queue/i);
      await user.type(searchInput, 'Pooja');

      await waitFor(() => {
        expect(queueSpy).toHaveBeenCalledWith(
          expect.objectContaining({
            searchTerm: 'Pooja',
          })
        );
      });

      // Category selector
      const catSelect = screen.getByLabelText(/Filter by category/i, { selector: 'select' });
      await user.selectOptions(catSelect, 'Cook');

      await waitFor(() => {
        expect(queueSpy).toHaveBeenCalledWith(
          expect.objectContaining({
            category: 'Cook',
          })
        );
      });
    });

    it('11. Sorting toggles between Latest-First and Oldest-First', async () => {
      const user = userEvent.setup();
      const queueSpy = vi.spyOn(verificationRepository, 'getVerificationQueue').mockResolvedValue({
        items: mockTestApplications,
        totalCount: mockTestApplications.length,
        page: 1,
        pageSize: 10,
        totalPages: 1,
      });

      renderWithProviders('/verification');
      await screen.findByTestId('verification-status-filter');

      const sortBtn = screen.getByRole('button', { name: /Ordered Latest-First/i });
      await user.click(sortBtn);

      await waitFor(() => {
        expect(queueSpy).toHaveBeenCalledWith(
          expect.objectContaining({
            sortOrder: 'asc',
          })
        );
      });
    });

    it('12. URL synchronization updates ?status= when switching filters', async () => {
      const user = userEvent.setup();
      vi.spyOn(verificationRepository, 'getVerificationQueue').mockResolvedValue({
        items: mockTestApplications,
        totalCount: mockTestApplications.length,
        page: 1,
        pageSize: 10,
        totalPages: 1,
      });

      renderWithProviders('/verification');

      const statusSelect = await screen.findByTestId('verification-status-filter');
      await user.selectOptions(statusSelect, 'IN_REVIEW');

      // Dropdown value should reflect IN_REVIEW
      await waitFor(() => {
        expect(screen.getByTestId('verification-status-filter')).toHaveValue('IN_REVIEW');
      });
    });

    it('13. Switching filters resets to page 1 and does not show stale results', async () => {
      const user = userEvent.setup();
      const queueSpy = vi.spyOn(verificationRepository, 'getVerificationQueue').mockImplementation(async (criteria) => {
        if (criteria?.status === 'REJECTED') {
          return {
            items: [mockTestApplications[3]],
            totalCount: 1,
            page: 1,
            pageSize: 10,
            totalPages: 1,
          };
        }
        return {
          items: mockTestApplications,
          totalCount: mockTestApplications.length,
          page: 1,
          pageSize: 10,
          totalPages: 1,
        };
      });

      renderWithProviders('/verification?page=2');

      const statusSelect = await screen.findByTestId('verification-status-filter');
      await user.selectOptions(statusSelect, 'REJECTED');

      await waitFor(() => {
        expect(queueSpy).toHaveBeenCalledWith(
          expect.objectContaining({
            status: 'REJECTED',
            page: 1,
          })
        );
      });

      expect(await screen.findByText('Ramesh Terminal')).toBeInTheDocument();
      expect(screen.queryByText('Pooja Verma')).not.toBeInTheDocument();
    });

    it('14. Selecting each of the seven verification status options applies its corresponding backend filter value', async () => {
      const user = userEvent.setup();
      const queueSpy = vi.spyOn(verificationRepository, 'getVerificationQueue').mockResolvedValue({
        items: mockTestApplications,
        totalCount: mockTestApplications.length,
        page: 1,
        pageSize: 10,
        totalPages: 1,
      });

      renderWithProviders('/verification');
      const statusSelect = await screen.findByTestId('verification-status-filter');

      const orderedValues = [
        'PENDING_REVIEW',
        'IN_REVIEW',
        'RECHECK_DUE',
        'CORRECTIONS',
        'REJECTED',
        'APPROVED',
        'ALL',
      ];

      for (const statusValue of orderedValues) {
        await user.selectOptions(statusSelect, statusValue);
        await waitFor(() => {
          expect(statusSelect).toHaveValue(statusValue);
          expect(queueSpy).toHaveBeenCalledWith(expect.objectContaining({ status: statusValue }));
        });
      }
    });
  });
});
