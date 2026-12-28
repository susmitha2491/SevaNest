import { describe, it, expect, vi, beforeEach } from 'vitest';
import { render, screen, fireEvent, waitFor } from '@testing-library/react';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { MemoryRouter } from 'react-router-dom';
import { WorkersListPage } from '../features/workers/presentation/WorkersListPage';
import { workerRepository, RealWorkerRepository } from '../features/workers/data/workerRepository';
import { RealDashboardRepository } from '../features/dashboard/data/dashboardRepository';
import { httpClient } from '../core/api/httpClient';
import { WorkerPageResult, Worker } from '../features/workers/domain/types';
import { useAuthStore } from '../core/auth/authStore';
import { PERMISSIONS } from '../core/rbac/permissions';

describe('Worker Management — Continuous Scrollable Table & Infinite Loading', () => {
  let queryClient: QueryClient;

  beforeEach(() => {
    vi.restoreAllMocks();
    useAuthStore.getState().setSession(
      {
        id: 'ops-01',
        name: 'Operations Admin',
        email: 'ops@sevanest.internal',
        role: 'OPERATIONS_ADMIN',
        permissions: [
          PERMISSIONS.WORKER_VIEW,
          PERMISSIONS.WORKERS_MANAGE,
          PERMISSIONS.VERIFICATION_REVIEW,
        ],
      },
      'ops-token'
    );

    queryClient = new QueryClient({
      defaultOptions: {
        queries: {
          retry: false,
          gcTime: 0,
        },
      },
    });
  });

  const renderComponent = () => {
    return render(
      <QueryClientProvider client={queryClient}>
        <MemoryRouter>
          <WorkersListPage />
        </MemoryRouter>
      </QueryClientProvider>
    );
  };

  const sampleWorker1: Worker = {
    id: 'W-001',
    applicationId: 'APP-001',
    name: 'Sunita Devi',
    phoneMasked: '+91 98**** **11',
    category: 'House Maid',
    categories: ['House Maid'],
    experienceYears: 5,
    ratingAverage: 4.8,
    totalReviews: 24,
    status: 'ACTIVE',
    locality: 'Gachibowli',
    isFullyVerified: false,
    verificationStatus: 'IN_REVIEW',
    createdAt: '2026-01-10T10:00:00Z',
  };

  const sampleWorker2: Worker = {
    id: 'W-002',
    applicationId: 'APP-002',
    name: 'Ramesh Kumar',
    phoneMasked: '+91 97**** **22',
    category: 'Driver',
    categories: ['Driver'],
    experienceYears: 8,
    ratingAverage: 4.6,
    totalReviews: 18,
    status: 'ACTIVE',
    locality: 'HITEC City',
    isFullyVerified: false,
    verificationStatus: 'IN_REVIEW',
    createdAt: '2026-01-15T11:30:00Z',
  };

  const page1: WorkerPageResult = {
    items: [sampleWorker1, sampleWorker2],
    total: 4,
    page: 1,
    limit: 2,
    hasMore: true,
  };

  it('renders sticky column headers and page-based pagination footer without continuous scroll controls', async () => {
    vi.spyOn(workerRepository, 'getWorkersPage').mockResolvedValueOnce(page1);

    renderComponent();

    expect(await screen.findByText('Domestic Worker Roster & Profiles')).toBeInTheDocument();
    expect(await screen.findByText('Sunita Devi')).toBeInTheDocument();
    expect(await screen.findByText('Ramesh Kumar')).toBeInTheDocument();

    const scrollContainer = screen.getByTestId('worker-table-scroll-container');
    expect(scrollContainer).toBeInTheDocument();

    const headers = screen.getAllByRole('columnheader');
    expect(headers.length).toBe(6);
    for (const th of headers) {
      expect(th).toHaveStyle({ position: 'sticky', top: '0px' });
    }

    // Verify page-based pagination controls & format
    expect(screen.queryByTestId('continuous-scroll-footer')).not.toBeInTheDocument();
    expect(screen.getByTestId('workers-pagination')).toBeInTheDocument();
    expect(screen.getByRole('button', { name: /Previous/i })).toBeDisabled();
    expect(screen.getByRole('button', { name: /Next page/i })).not.toBeDisabled();
    expect(screen.getByText('Showing 1–2 of 4 workers | Page 1 of 2')).toBeInTheDocument();
  });

  it('requests 10 records per page, navigates via Previous and Next, and disables buttons at boundaries', async () => {
    const workers65: Worker[] = Array.from({ length: 65 }, (_, idx) => ({
      id: `W-065-${String(idx + 1).padStart(3, '0')}`,
      applicationId: `APP-${String(idx + 1).padStart(3, '0')}`,
      name: `Worker Record ${String(idx + 1).padStart(3, '0')}`,
      phone: `+9198000${String(10000 + idx).slice(-5)}`,
      category: idx % 2 === 0 ? 'House Maid' : 'Cook',
      categories: [idx % 2 === 0 ? 'House Maid' : 'Cook'],
      experienceYears: 2,
      ratingAverage: 4.5,
      totalReviews: 5,
      status: 'ACTIVE',
      locality: 'Gachibowli',
      isFullyVerified: false,
      verificationStatus: 'IN_REVIEW',
      onboardingStatus: 'SUBMITTED',
      createdAt: new Date(Date.UTC(2026, 0, 1, 0, 0, 100 - idx)).toISOString(),
    }));

    const getPageSpy = vi
      .spyOn(workerRepository, 'getWorkersPage')
      .mockImplementation(async (_filter, page = 1, limit = 10) => {
        const start = (page - 1) * limit;
        const slice = workers65.slice(start, start + limit);
        return {
          items: slice,
          total: 65,
          page,
          limit,
          hasMore: start + slice.length < 65,
        };
      });

    renderComponent();

    // Page 1 shows 1–10 of 65 | Page 1 of 7
    expect(await screen.findByText('Worker Record 001')).toBeInTheDocument();
    expect(screen.getByText('Worker Record 010')).toBeInTheDocument();
    expect(screen.queryByText('Worker Record 011')).not.toBeInTheDocument();
    expect(screen.getByText('Showing 1–10 of 65 workers | Page 1 of 7')).toBeInTheDocument();
    expect(getPageSpy).toHaveBeenCalledWith(expect.anything(), 1, 10);
    expect(screen.getByRole('button', { name: /Previous/i })).toBeDisabled();
    expect(screen.getByRole('button', { name: /Next page/i })).not.toBeDisabled();

    // Scrolling container does NOT trigger automatic infinite-scroll fetches
    const scrollContainer = screen.getByTestId('worker-table-scroll-container');
    Object.defineProperty(scrollContainer, 'scrollHeight', { value: 2000, configurable: true });
    Object.defineProperty(scrollContainer, 'scrollTop', { value: 1920, configurable: true, writable: true });
    Object.defineProperty(scrollContainer, 'clientHeight', { value: 50, configurable: true });
    fireEvent.scroll(scrollContainer);
    expect(getPageSpy).toHaveBeenCalledTimes(1);

    // Click Next -> Page 2 (11–20 of 65)
    fireEvent.click(screen.getByRole('button', { name: /Next page/i }));
    expect(await screen.findByText('Worker Record 011')).toBeInTheDocument();
    expect(screen.getByText('Worker Record 020')).toBeInTheDocument();
    expect(screen.queryByText('Worker Record 001')).not.toBeInTheDocument();
    expect(screen.getByText('Showing 11–20 of 65 workers | Page 2 of 7')).toBeInTheDocument();
    expect(screen.getByRole('button', { name: /Previous/i })).not.toBeDisabled();

    // Advance to final page (Page 7 -> 61–65 of 65) and check Next is disabled
    for (let step = 2; step < 7; step++) {
      const nextBtn = screen.getByRole('button', { name: /Next page/i });
      await waitFor(() => {
        expect(nextBtn).not.toBeDisabled();
      });
      fireEvent.click(nextBtn);
      const nextPage = step + 1;
      const startRow = (nextPage - 1) * 10 + 1;
      const endRow = Math.min(nextPage * 10, 65);
      expect(await screen.findByText(`Worker Record ${String(startRow).padStart(3, '0')}`)).toBeInTheDocument();
      expect(screen.getByText(`Showing ${startRow}–${endRow} of 65 workers | Page ${nextPage} of 7`)).toBeInTheDocument();
    }
    expect(await screen.findByText('Worker Record 061')).toBeInTheDocument();
    expect(screen.getByText('Worker Record 065')).toBeInTheDocument();
    expect(screen.getByText('Showing 61–65 of 65 workers | Page 7 of 7')).toBeInTheDocument();
    expect(screen.getByRole('button', { name: /Next page/i })).toBeDisabled();
    expect(screen.getByRole('button', { name: /Previous/i })).not.toBeDisabled();

    // Clicking Previous returns to Page 6
    fireEvent.click(screen.getByRole('button', { name: /Previous/i }));
    expect(await screen.findByText('Showing 51–60 of 65 workers | Page 6 of 7')).toBeInTheDocument();
  });

  it('resets pagination to page 1 when search, category filter, verification tab, or sorting changes', async () => {
    const getPageSpy = vi
      .spyOn(workerRepository, 'getWorkersPage')
      .mockImplementation(async (_filter, page = 1, limit = 10) => ({
        items: [
          {
            ...sampleWorker1,
            id: `W-PAGE-${page}-1`,
            name: `Page ${page} Worker A`,
          },
          {
            ...sampleWorker2,
            id: `W-PAGE-${page}-2`,
            name: `Page ${page} Worker B`,
          },
        ],
        total: 25,
        page,
        limit,
        hasMore: page < 3,
      }));

    renderComponent();

    expect(await screen.findByText('Showing 1–2 of 25 workers | Page 1 of 3')).toBeInTheDocument();

    // Go to Page 2
    fireEvent.click(screen.getByRole('button', { name: /Next page/i }));
    expect(await screen.findByText('Showing 11–12 of 25 workers | Page 2 of 3')).toBeInTheDocument();

    // Changing sorting resets to Page 1
    fireEvent.click(screen.getByRole('button', { name: /Sort worker roster/i }));
    fireEvent.click(screen.getByRole('menuitemradio', { name: /Name A–Z/i }));
    await waitFor(() => {
      expect(screen.getByText('Showing 1–2 of 25 workers | Page 1 of 3')).toBeInTheDocument();
    });

    // Go to Page 2 again, then change verification tab -> resets to Page 1
    fireEvent.click(screen.getByRole('button', { name: /Next page/i }));
    expect(await screen.findByText('Showing 11–12 of 25 workers | Page 2 of 3')).toBeInTheDocument();
    fireEvent.click(screen.getByRole('tab', { name: /^Pending Verification$/i }));
    await waitFor(() => {
      expect(getPageSpy).toHaveBeenLastCalledWith(
        expect.objectContaining({ verificationStatus: 'PENDING' }),
        1,
        10
      );
    });
  });

  it('reconciles Dashboard Registered Workers (excluding DRAFTs) with Workers Management 65-worker total across 7 pages of 10', async () => {
    const realWorkerRepo = new RealWorkerRepository();
    const realDashRepo = new RealDashboardRepository();

    // Simulate backend DB containing 124 raw rows: 65 SUBMITTED + 59 DRAFT (matches live backend discrepancy)
    const rawDataset = Array.from({ length: 124 }, (_, idx) => {
      const isSubmitted = idx < 65;
      return {
        id: `worker-uuid-${String(idx + 1).padStart(3, '0')}`,
        name: isSubmitted ? `Submitted Worker ${idx + 1}` : `Draft Worker ${idx + 1}`,
        phone: `+9199000${String(10000 + idx).slice(-5)}`,
        onboardingStatus: isSubmitted ? 'SUBMITTED' : 'DRAFT',
        applicationStatus: isSubmitted ? 'UNDER_REVIEW' : 'DRAFT',
        verificationLevel: isSubmitted ? 'IN_PROGRESS' : 'NOT_STARTED',
        isFullyVerified: false,
        experienceMonths: 24,
        categories: [{ name: 'Cook' }],
      };
    });

    vi.spyOn(httpClient, 'get').mockImplementation(async (url, config) => {
      const params = (config as { params?: Record<string, unknown> })?.params || {};
      if (url === '/admin/dashboard') {
        return {
          data: {
            sections: {
              workers: { registered: 124, verifiedAndActive: 31 },
              pendingKyc: { submitted: 3, inReview: 17 },
              bookings: { grossBookings: 50, byStatus: [] },
              alerts: { open: 0, critical: 0, warning: 0 },
              complaints: { open: 0, inProgress: 0, escalated: 0, unassigned: 0 },
              replacements: { requested: 0, approved: 0 },
            },
          },
        } as never;
      }
      if (url === '/admin/workers') {
        if (params.verified === true) {
          return { data: { data: [], meta: { total: 0, page: 1, limit: 100 } } } as never;
        }
        const filtered = params.onboardingStatus
          ? rawDataset.filter((w) => w.onboardingStatus === params.onboardingStatus)
          : rawDataset;
        const page = Number(params.page || 1);
        const limit = Number(params.limit || 10);
        const start = (page - 1) * limit;
        const slice = filtered.slice(start, start + limit);
        return {
          data: {
            data: slice,
            meta: {
              total: filtered.length,
              page,
              limit,
              totalPages: Math.ceil(filtered.length / limit),
            },
          },
        } as never;
      }
      if (url === '/admin/verification/queue') {
        return { data: { data: [], meta: { total: 0 } } } as never;
      }
      return { data: {} } as never;
    });

    // 1. Collect all 7 pages of 10 from Workers Management repository
    const collected: Worker[] = [];
    let currentPage = 1;
    let hasMore = true;
    let wmTotal = 0;
    while (hasMore && currentPage <= 15) {
      const res = await realWorkerRepo.getWorkersPage({ verificationStatus: 'ALL' }, currentPage, 10);
      wmTotal = res.total;
      collected.push(...res.items);
      if (currentPage < 7) {
        expect(res.items).toHaveLength(10);
      } else {
        expect(res.items).toHaveLength(5);
      }
      hasMore = res.hasMore;
      currentPage = res.page + 1;
    }

    const uniqueIds = new Set(collected.map((w) => w.id));
    expect(wmTotal).toBe(65);
    expect(collected).toHaveLength(65);
    expect(uniqueIds.size).toBe(65);
    expect(uniqueIds.has('worker-uuid-065')).toBe(true);
    expect(uniqueIds.has('worker-uuid-066')).toBe(false);

    // 2. Super Admin and Operations dashboards preserve total registered (124, matching GET /admin/dashboard)
    //    while exposing submitted applications (65, matching Workers Management) separately.
    const [verifDash, opsDash, superDash] = await Promise.all([
      realDashRepo.getVerificationExecutiveDashboard(),
      realDashRepo.getOperationsAdminDashboard(),
      realDashRepo.getSuperAdminDashboard(),
    ]);

    expect(verifDash.kpis.registeredWorkers).toBe(65);
    expect(opsDash.kpis.totalWorkers).toBe(124);
    expect(opsDash.sections?.workers?.submitted).toBe(65);
    expect(superDash.sections?.workers?.registered).toBe(124);
    expect(superDash.sections?.workers?.submitted).toBe(65);
  });

  it('renders empty state when no worker records match filters', async () => {
    vi.spyOn(workerRepository, 'getWorkersPage').mockResolvedValueOnce({
      items: [],
      total: 0,
      page: 1,
      limit: 20,
      hasMore: false,
    });

    renderComponent();

    expect(
      await screen.findByText('No domestic workers match your search and filter criteria.')
    ).toBeInTheDocument();
  });

  it('handles API error with functional Retry button', async () => {
    const getPageSpy = vi
      .spyOn(workerRepository, 'getWorkersPage')
      .mockRejectedValueOnce(new Error('Network connection failed'))
      .mockResolvedValueOnce(page1);

    renderComponent();

    expect(await screen.findByText('Failed to load domestic worker roster.')).toBeInTheDocument();
    const retryBtn = screen.getByRole('button', { name: /retry/i });
    expect(retryBtn).toBeInTheDocument();

    fireEvent.click(retryBtn);

    await waitFor(() => {
      expect(getPageSpy).toHaveBeenCalledTimes(2);
    });
    expect(await screen.findByText('Sunita Devi')).toBeInTheDocument();
  });

  it('preserves all 6 operational scope tabs and triggers backend filtering', async () => {
    const getPageSpy = vi.spyOn(workerRepository, 'getWorkersPage').mockResolvedValue(page1);

    renderComponent();

    expect(await screen.findByText('Sunita Devi')).toBeInTheDocument();

    // Verify all 6 tabs exist
    const tabAll = screen.getByRole('tab', { name: /^All Workers$/i });
    const tabActive = screen.getByRole('tab', { name: /^Active$/i });
    const tabPending = screen.getByRole('tab', { name: /^Pending Verification$/i });
    const tabInReview = screen.getByRole('tab', { name: /^In Review$/i });
    const tabRejected = screen.getByRole('tab', { name: /^Rejected \/ Corrections$/i });
    const tabRecheck = screen.getByRole('tab', { name: /^Re-check Due$/i });

    expect(tabAll).toBeInTheDocument();
    expect(tabActive).toBeInTheDocument();
    expect(tabPending).toBeInTheDocument();
    expect(tabInReview).toBeInTheDocument();
    expect(tabRejected).toBeInTheDocument();
    expect(tabRecheck).toBeInTheDocument();

    // Click Pending Verification tab
    fireEvent.click(tabPending);

    await waitFor(() => {
      expect(getPageSpy).toHaveBeenCalledWith(
        expect.objectContaining({ verified: false }),
        1,
        10
      );
    });
  });

  it('preserves search, category, status, and locality filtering', async () => {
    const getPageSpy = vi.spyOn(workerRepository, 'getWorkersPage').mockResolvedValue(page1);

    renderComponent();

    expect(await screen.findByText('Sunita Devi')).toBeInTheDocument();

    // Test search filter
    const searchInput = screen.getByPlaceholderText(/Search by worker name/i);
    fireEvent.change(searchInput, { target: { value: 'Sunita' } });

    await waitFor(() => {
      expect(getPageSpy).toHaveBeenCalledWith(
        expect.objectContaining({ searchTerm: 'Sunita' }),
        1,
        10
      );
    });

    // Test category filter
    const categorySelect = await screen.findByLabelText(/Filter by skill category/i, { selector: 'select' });
    fireEvent.change(categorySelect, { target: { value: 'House Maid' } });

    await waitFor(() => {
      expect(getPageSpy).toHaveBeenCalledWith(
        expect.objectContaining({ category: 'House Maid' }),
        1,
        10
      );
    });
  });

  it('preserves row actions and allows opening detail modal while maintaining verification separation of concerns', async () => {
    vi.spyOn(workerRepository, 'getWorkersPage').mockResolvedValue(page1);

    renderComponent();

    expect(await screen.findByText('Sunita Devi')).toBeInTheDocument();

    // Row action buttons exist for View Profile
    const rowButtons = screen.getAllByRole('button', { name: /View profile for/i });
    expect(rowButtons.length).toBeGreaterThan(0);

    // Independent Approve and Reject buttons are removed from Worker Management per PRD
    expect(screen.queryByRole('button', { name: /Approve verification for/i })).not.toBeInTheDocument();
    expect(screen.queryByRole('button', { name: /Reject verification for/i })).not.toBeInTheDocument();

    // Clicking View Profile opens the WorkerDetailModal
    fireEvent.click(rowButtons[0]);
    expect(await screen.findByRole('dialog')).toBeInTheDocument();
  });
});
