import React from 'react';
import { describe, it, expect, vi, beforeEach } from 'vitest';
import { render, screen, fireEvent, waitFor } from '@testing-library/react';
import { MemoryRouter } from 'react-router-dom';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { useAuthStore } from '../core/auth/authStore';
import { DirectoryPage } from '../features/directory/presentation/DirectoryPage';
import { WorkersDirectoryPage } from '../features/workers/presentation/WorkersDirectoryPage';
import { workerRepository, RealWorkerRepository } from '../features/workers/data/workerRepository';
import { customerRepository } from '../features/customers/data/customerRepository';
import { httpClient } from '../core/api/httpClient';
import { Worker } from '../features/workers/domain/types';

const generateMockWorkers = (count: number, prefix: string): Worker[] => {
  return Array.from({ length: count }, (_, i) => ({
    id: `W-${prefix}-${String(i + 1).padStart(3, '0')}`,
    name: `Worker ${prefix} ${i + 1}`,
    phone: `+91 98480 ${String(10000 + i).padStart(5, '0')}`,
    category: 'Cook',
    categories: ['Cook'],
    experienceYears: 3,
    ratingAverage: 4.8,
    totalReviews: 12,
    locality: 'Madhapur',
    status: 'ACTIVE',
    accountStatus: 'ACTIVE',
    isFullyVerified: true,
    verificationLevel: 'VERIFIED',
    verificationStatus: 'VERIFIED',
  }));
};

function renderWithProviders(ui: React.ReactElement, initialRoute = '/directory?tab=workers') {
  const queryClient = new QueryClient({
    defaultOptions: {
      queries: {
        retry: false,
      },
    },
  });
  return render(
    <QueryClientProvider client={queryClient}>
      <MemoryRouter initialEntries={[initialRoute]}>{ui}</MemoryRouter>
    </QueryClientProvider>
  );
}

describe('BUG 006 — Directory Workers Pagination Specification (10 records per page)', () => {
  beforeEach(() => {
    vi.clearAllMocks();
    useAuthStore.setState({
      user: {
        id: 'verification-exec-01',
        name: 'Verification Executive',
        email: 'verification.executive@sevanest.example.com',
        role: 'VERIFICATION_EXECUTIVE',
        permissions: ['worker.view', 'verification.review', 'verification.decide', 'verification.document.view'],
      },
      isAuthenticated: true,
      isInitialized: true,
    });

    vi.spyOn(customerRepository, 'getCustomersPage').mockResolvedValue({
      items: [],
      total: 0,
      page: 1,
      limit: 20,
      hasMore: false,
    });
  });

  describe('1. DirectoryPage Pagination Flow (10 records per page)', () => {
    it('displays exactly 10 records on Page 1 of 4 with total 36 eligible workers', async () => {
      // 36 eligible verified workers: Page 1 has 10 workers
      const page1Workers = generateMockWorkers(10, 'P1');
      const getWorkersPageSpy = vi.spyOn(workerRepository, 'getWorkersPage').mockResolvedValueOnce({
        items: page1Workers,
        total: 36,
        page: 1,
        limit: 10,
        hasMore: true,
      });

      renderWithProviders(<DirectoryPage />);

      await waitFor(() => {
        expect(screen.getByText('Showing 10 of 36 verified workers')).toBeInTheDocument();
      });

      expect(screen.getByText('Page 1 of 4')).toBeInTheDocument();

      const prevBtn = screen.getByRole('button', { name: /previous/i });
      const nextBtn = screen.getByRole('button', { name: /next/i });

      expect(prevBtn).toBeDisabled();
      expect(nextBtn).toBeEnabled();
      expect(getWorkersPageSpy).toHaveBeenCalledWith(
        expect.objectContaining({ verified: true, status: 'ACTIVE' }),
        1,
        10
      );
    });

    it('advances to Page 2 on clicking Next and displays 10 subsequent non-duplicate records', async () => {
      const page1Workers = generateMockWorkers(10, 'P1');
      const page2Workers = generateMockWorkers(10, 'P2');

      const getWorkersPageSpy = vi.spyOn(workerRepository, 'getWorkersPage')
        .mockResolvedValueOnce({
          items: page1Workers,
          total: 36,
          page: 1,
          limit: 10,
          hasMore: true,
        })
        .mockResolvedValueOnce({
          items: page2Workers,
          total: 36,
          page: 2,
          limit: 10,
          hasMore: true,
        });

      renderWithProviders(<DirectoryPage />);

      await waitFor(() => {
        expect(screen.getByText('Showing 10 of 36 verified workers')).toBeInTheDocument();
      });

      const nextBtn = screen.getByRole('button', { name: /next/i });
      fireEvent.click(nextBtn);

      await waitFor(() => {
        expect(screen.getByText('Worker P2 1')).toBeInTheDocument();
      });

      expect(screen.getByText('Showing 10 of 36 verified workers')).toBeInTheDocument();
      expect(screen.getByText('Page 2 of 4')).toBeInTheDocument();
      expect(screen.getByRole('button', { name: /previous/i })).toBeEnabled();
      expect(screen.getByRole('button', { name: /next/i })).toBeEnabled();
      expect(screen.queryByText('Worker P1 1')).not.toBeInTheDocument();

      expect(getWorkersPageSpy).toHaveBeenLastCalledWith(
        expect.objectContaining({ verified: true, status: 'ACTIVE' }),
        2,
        10
      );
    });

    it('displays final page with remaining records and disables Next', async () => {
      const page1Workers = generateMockWorkers(10, 'P1');
      const page2Workers = generateMockWorkers(6, 'P2');

      vi.spyOn(workerRepository, 'getWorkersPage')
        .mockResolvedValueOnce({
          items: page1Workers,
          total: 16,
          page: 1,
          limit: 10,
          hasMore: true,
        })
        .mockResolvedValueOnce({
          items: page2Workers,
          total: 16,
          page: 2,
          limit: 10,
          hasMore: false,
        });

      renderWithProviders(<DirectoryPage />);

      await waitFor(() => {
        expect(screen.getByText('Showing 10 of 16 verified workers')).toBeInTheDocument();
      });
      expect(screen.getByText('Page 1 of 2')).toBeInTheDocument();

      fireEvent.click(screen.getByRole('button', { name: /next/i }));

      await waitFor(() => {
        expect(screen.getByText('Showing 6 of 16 verified workers')).toBeInTheDocument();
      });

      expect(screen.getByText('Page 2 of 2')).toBeInTheDocument();
      expect(screen.getByRole('button', { name: /previous/i })).toBeEnabled();
      expect(screen.getByRole('button', { name: /next/i })).toBeDisabled();
    });

    it('navigates back to Page 1 when Previous button is clicked', async () => {
      const page1Workers = generateMockWorkers(10, 'P1');
      const page2Workers = generateMockWorkers(10, 'P2');

      vi.spyOn(workerRepository, 'getWorkersPage')
        .mockResolvedValueOnce({
          items: page1Workers,
          total: 36,
          page: 1,
          limit: 10,
          hasMore: true,
        })
        .mockResolvedValueOnce({
          items: page2Workers,
          total: 36,
          page: 2,
          limit: 10,
          hasMore: true,
        })
        .mockResolvedValueOnce({
          items: page1Workers,
          total: 36,
          page: 1,
          limit: 10,
          hasMore: true,
        });

      renderWithProviders(<DirectoryPage />);

      await waitFor(() => {
        expect(screen.getByText('Showing 10 of 36 verified workers')).toBeInTheDocument();
      });

      // Go to Page 2
      fireEvent.click(screen.getByRole('button', { name: /next/i }));
      await waitFor(() => {
        expect(screen.getByText('Worker P2 1')).toBeInTheDocument();
      });

      // Click Previous
      fireEvent.click(screen.getByRole('button', { name: /previous/i }));
      await waitFor(() => {
        expect(screen.getByText('Worker P1 1')).toBeInTheDocument();
      });

      expect(screen.getByText('Worker P1 1')).toBeInTheDocument();
      expect(screen.getByRole('button', { name: /previous/i })).toBeDisabled();
      expect(screen.getByRole('button', { name: /next/i })).toBeEnabled();
    });

    it('disables both Next and Previous on single-page results (< 10 records)', async () => {
      const singlePageWorkers = generateMockWorkers(9, 'DRIVER');
      vi.spyOn(workerRepository, 'getWorkersPage').mockResolvedValueOnce({
        items: singlePageWorkers,
        total: 9,
        page: 1,
        limit: 10,
        hasMore: false,
      });

      renderWithProviders(<DirectoryPage />);

      await waitFor(() => {
        expect(screen.getByText('Showing 9 of 9 verified workers')).toBeInTheDocument();
      });

      expect(screen.getByText('Page 1 of 1')).toBeInTheDocument();
      expect(screen.getByRole('button', { name: /previous/i })).toBeDisabled();
      expect(screen.getByRole('button', { name: /next/i })).toBeDisabled();
    });

    it('resets pagination to Page 1 with limit 10 when category filter changes', async () => {
      const page1Workers = generateMockWorkers(10, 'ALL_P1');
      const page2Workers = generateMockWorkers(10, 'ALL_P2');
      const cookWorkers = generateMockWorkers(10, 'COOK');

      const getWorkersPageSpy = vi.spyOn(workerRepository, 'getWorkersPage')
        .mockResolvedValueOnce({
          items: page1Workers,
          total: 36,
          page: 1,
          limit: 10,
          hasMore: true,
        })
        .mockResolvedValueOnce({
          items: page2Workers,
          total: 36,
          page: 2,
          limit: 10,
          hasMore: true,
        })
        .mockResolvedValueOnce({
          items: cookWorkers,
          total: 13,
          page: 1,
          limit: 10,
          hasMore: true,
        });

      renderWithProviders(<DirectoryPage />);

      await waitFor(() => {
        expect(screen.getByText('Showing 10 of 36 verified workers')).toBeInTheDocument();
      });

      // Advance to Page 2
      fireEvent.click(screen.getByRole('button', { name: /next/i }));
      await waitFor(() => {
        expect(screen.getByText('Page 2 of 4')).toBeInTheDocument();
      });

      // Change category filter to Cook
      const categorySelect = screen.getByLabelText(/filter by skill category/i, { selector: 'select' });
      fireEvent.change(categorySelect, { target: { value: 'COOK' } });

      await waitFor(() => {
        expect(getWorkersPageSpy).toHaveBeenLastCalledWith(
          expect.objectContaining({ category: 'COOK' }),
          1,
          10
        );
      });
    });
  });

  describe('2. WorkersDirectoryPage Pagination Flow (10 records per page)', () => {
    it('uses pageSize 10 and enables Next button on Page 1', async () => {
      const page1Workers = generateMockWorkers(10, 'WDIR_P1');
      const page2Workers = generateMockWorkers(10, 'WDIR_P2');

      const getWorkersPageSpy = vi.spyOn(workerRepository, 'getWorkersPage')
        .mockResolvedValueOnce({
          items: page1Workers,
          total: 36,
          page: 1,
          limit: 10,
          hasMore: true,
        })
        .mockResolvedValueOnce({
          items: page2Workers,
          total: 36,
          page: 2,
          limit: 10,
          hasMore: true,
        });

      renderWithProviders(<WorkersDirectoryPage />, '/workers/directory');

      await waitFor(() => {
        expect(screen.getByText('Showing 10 of 36 verified workers')).toBeInTheDocument();
      });

      expect(screen.getByText('Page 1 of 4')).toBeInTheDocument();
      const nextBtn = screen.getByRole('button', { name: /next/i });
      expect(nextBtn).toBeEnabled();

      fireEvent.click(nextBtn);

      await waitFor(() => {
        expect(screen.getByText('Worker WDIR_P2 1')).toBeInTheDocument();
      });

      expect(screen.getByText('Showing 10 of 36 verified workers')).toBeInTheDocument();
      expect(screen.getByText('Page 2 of 4')).toBeInTheDocument();
      expect(screen.getByRole('button', { name: /previous/i })).toBeEnabled();

      expect(getWorkersPageSpy).toHaveBeenLastCalledWith(
        expect.objectContaining({ verified: true, status: 'ACTIVE' }),
        2,
        10
      );
    });

    it('resets pagination to Page 1 when category is changed on WorkersDirectoryPage', async () => {
      const page1Workers = generateMockWorkers(10, 'WDIR_P1');
      const page2Workers = generateMockWorkers(10, 'WDIR_P2');
      const driverWorkers = generateMockWorkers(9, 'DRIVER');

      const getWorkersPageSpy = vi.spyOn(workerRepository, 'getWorkersPage')
        .mockResolvedValueOnce({
          items: page1Workers,
          total: 36,
          page: 1,
          limit: 10,
          hasMore: true,
        })
        .mockResolvedValueOnce({
          items: page2Workers,
          total: 36,
          page: 2,
          limit: 10,
          hasMore: true,
        })
        .mockResolvedValueOnce({
          items: driverWorkers,
          total: 9,
          page: 1,
          limit: 10,
          hasMore: false,
        });

      renderWithProviders(<WorkersDirectoryPage />, '/workers/directory');

      await waitFor(() => {
        expect(screen.getByText('Showing 10 of 36 verified workers')).toBeInTheDocument();
      });

      // Go to Page 2
      fireEvent.click(screen.getByRole('button', { name: /next/i }));
      await waitFor(() => {
        expect(screen.getByText('Page 2 of 4')).toBeInTheDocument();
      });

      // Filter by Driver
      const categorySelect = screen.getByLabelText(/filter by skill category/i, { selector: 'select' });
      fireEvent.change(categorySelect, { target: { value: 'DRIVER' } });

      await waitFor(() => {
        expect(getWorkersPageSpy).toHaveBeenLastCalledWith(
          expect.objectContaining({ category: 'DRIVER' }),
          1,
          10
        );
      });
    });
  });

  describe('3. RealWorkerRepository Eligible Worker Population Audit', () => {
    it('accurately excludes UNDER_REVIEW workers from total and returns exactly 10 records for Page 1 and 6 for Page 4', async () => {
      const realRepo = new RealWorkerRepository();

      // Create a mock list representing the real backend: 44 workers, 8 of which are UNDER_REVIEW
      const mockBackendList = [
        ...Array.from({ length: 34 }, (_, i) => ({
          id: `w-active-${i + 1}`,
          name: `Active Worker ${i + 1}`,
          applicationStatus: 'ACTIVE',
          accountStatus: 'ACTIVE',
          isFullyVerified: true,
          categories: [{ code: 'COOK', name: 'Cook', isEnabled: true }],
        })),
        {
          id: 'w-verified-1',
          name: 'Verified Worker 1',
          applicationStatus: 'VERIFIED',
          accountStatus: 'ACTIVE',
          isFullyVerified: true,
          categories: [{ code: 'COOK', name: 'Cook', isEnabled: true }],
        },
        {
          id: 'w-action-1',
          name: 'Action Required Worker 1',
          applicationStatus: 'ACTION_REQUIRED',
          accountStatus: 'ACTIVE',
          isFullyVerified: true,
          categories: [{ code: 'COOK', name: 'Cook', isEnabled: true }],
        },
        ...Array.from({ length: 8 }, (_, i) => ({
          id: `w-under-review-${i + 1}`,
          name: `Under Review Worker ${i + 1}`,
          applicationStatus: 'UNDER_REVIEW',
          accountStatus: 'ACTIVE',
          isFullyVerified: true,
          categories: [{ code: 'COOK', name: 'Cook', isEnabled: true }],
        })),
      ];

      vi.spyOn(httpClient, 'get').mockResolvedValue({
        data: {
          data: mockBackendList,
          meta: { page: 1, limit: 100, total: 44 },
        },
      } as unknown as Awaited<ReturnType<typeof httpClient.get>>);

      // Page 1 with limit 10
      const page1 = await realRepo.getWorkersPage(
        { verified: true, status: 'ACTIVE', accountStatus: 'ACTIVE' },
        1,
        10
      );

      // Eligible total must be exactly 36 (44 minus 8 UNDER_REVIEW workers)
      expect(page1.total).toBe(36);
      expect(page1.items).toHaveLength(10);
      expect(page1.page).toBe(1);
      expect(page1.hasMore).toBe(true);

      // Ensure no UNDER_REVIEW workers exist in items
      expect(page1.items.some((w) => w.applicationStatus === 'UNDER_REVIEW')).toBe(false);

      // Page 4 with limit 10 (final page)
      const page4 = await realRepo.getWorkersPage(
        { verified: true, status: 'ACTIVE', accountStatus: 'ACTIVE' },
        4,
        10
      );

      expect(page4.total).toBe(36);
      expect(page4.items).toHaveLength(6); // 36 - 30 = 6 remaining records
      expect(page4.page).toBe(4);
      expect(page4.hasMore).toBe(false);

      // Ensure zero duplicates between Page 1 and Page 4
      const p1Ids = new Set(page1.items.map((w) => w.id));
      const p4Ids = new Set(page4.items.map((w) => w.id));
      for (const id of p4Ids) {
        expect(p1Ids.has(id)).toBe(false);
      }
    });
  });
});
