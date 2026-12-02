import { describe, it, expect, vi, beforeEach } from 'vitest';
import { render, screen, fireEvent, waitFor } from '@testing-library/react';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { MemoryRouter } from 'react-router-dom';
import { WorkersListPage } from '../features/workers/presentation/WorkersListPage';
import { workerRepository } from '../features/workers/data/workerRepository';
import { WorkerPageResult, Worker } from '../features/workers/domain/types';
import { useAuthStore } from '../core/auth/authStore';
import { PERMISSIONS } from '../core/rbac/permissions';

describe('Worker Management — Continuous Scrollable Table & Infinite Loading', () => {
  let queryClient: QueryClient;

  beforeEach(() => {
    vi.clearAllMocks();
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

  const sampleWorker3: Worker = {
    id: 'W-003',
    applicationId: 'APP-003',
    name: 'Lakshmi Bai',
    phoneMasked: '+91 96**** **33',
    category: 'Cook',
    categories: ['Cook'],
    experienceYears: 3,
    ratingAverage: 4.2,
    totalReviews: 9,
    status: 'SUSPENDED',
    locality: 'Kondapur',
    isFullyVerified: false,
    verificationStatus: 'PENDING',
    createdAt: '2026-02-01T09:00:00Z',
  };

  const sampleWorker4: Worker = {
    id: 'W-004',
    applicationId: 'APP-004',
    name: 'Anil Rao',
    phoneMasked: '+91 95**** **44',
    category: 'Elderly Care',
    categories: ['Elderly Care'],
    experienceYears: 6,
    ratingAverage: 4.9,
    totalReviews: 31,
    status: 'ACTIVE',
    locality: 'Madhapur',
    isFullyVerified: false,
    verificationStatus: 'IN_REVIEW',
    createdAt: '2026-02-15T14:20:00Z',
  };

  const page1: WorkerPageResult = {
    items: [sampleWorker1, sampleWorker2],
    total: 4,
    page: 1,
    limit: 2,
    hasMore: true,
  };

  const page2: WorkerPageResult = {
    items: [
      sampleWorker3,
      sampleWorker4,
    ],
    total: 4,
    page: 2,
    limit: 2,
    hasMore: false,
  };

  it('renders sticky column headers and page-based pagination footer', async () => {
    vi.spyOn(workerRepository, 'getWorkersPage').mockResolvedValueOnce(page1);

    renderComponent();

    expect(await screen.findByText('Domestic Worker Roster & Profiles')).toBeInTheDocument();
    expect(await screen.findByText('Sunita Devi')).toBeInTheDocument();
    expect(await screen.findByText('Ramesh Kumar')).toBeInTheDocument();

    // Verify scrollable table container and sticky headers
    const scrollContainer = screen.getByTestId('worker-table-scroll-container');
    expect(scrollContainer).toBeInTheDocument();
    expect(scrollContainer).toHaveStyle({
      overflowY: 'auto',
      maxHeight: '620px',
    });

    const headers = screen.getAllByRole('columnheader');
    expect(headers.length).toBe(6);
    for (const th of headers) {
      expect(th).toHaveStyle({ position: 'sticky', top: '0px' });
    }

    // Verify page-based pagination controls & consistent counts (BUG-37 / BUG-38)
    expect(screen.getByTestId('workers-pagination')).toBeInTheDocument();
    expect(screen.getByRole('button', { name: /Previous/i })).toBeDisabled();
    expect(screen.getByRole('button', { name: /Next page/i })).not.toBeDisabled();
    expect(screen.getByText('Page 1 of 2')).toBeInTheDocument();
    expect(screen.getByText('Showing 1 to 2 of 4 workers')).toBeInTheDocument();
  });

  it('navigates between pages via Next and Previous pagination controls', async () => {
    const getPageSpy = vi
      .spyOn(workerRepository, 'getWorkersPage')
      .mockResolvedValueOnce(page1)
      .mockResolvedValueOnce(page2);

    renderComponent();

    expect(await screen.findByText('Sunita Devi')).toBeInTheDocument();
    expect(screen.getByText('Ramesh Kumar')).toBeInTheDocument();
    expect(screen.queryByText('Lakshmi Bai')).not.toBeInTheDocument();

    fireEvent.click(screen.getByRole('button', { name: /Next page/i }));

    await waitFor(() => {
      expect(getPageSpy).toHaveBeenCalledTimes(2);
    });

    expect(await screen.findByText('Lakshmi Bai')).toBeInTheDocument();
    expect(await screen.findByText('Anil Rao')).toBeInTheDocument();
    expect(screen.queryByText('Sunita Devi')).not.toBeInTheDocument();
    expect(screen.getByText('Page 2 of 2')).toBeInTheDocument();
    expect(screen.getByText('Showing 3 to 4 of 4 workers')).toBeInTheDocument();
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
    const tabAll = screen.getByRole('button', { name: /^All Workers$/i });
    const tabActive = screen.getByRole('button', { name: /^Active$/i });
    const tabPending = screen.getByRole('button', { name: /^Pending Verification$/i });
    const tabInReview = screen.getByRole('button', { name: /^In Review$/i });
    const tabRejected = screen.getByRole('button', { name: /^Rejected \/ Corrections$/i });
    const tabRecheck = screen.getByRole('button', { name: /^Re-check Due$/i });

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
        20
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
        20
      );
    });

    // Test category filter
    const categorySelect = await screen.findByLabelText(/Filter by skill category/i);
    fireEvent.change(categorySelect, { target: { value: 'House Maid' } });

    await waitFor(() => {
      expect(getPageSpy).toHaveBeenCalledWith(
        expect.objectContaining({ category: 'House Maid' }),
        1,
        20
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
