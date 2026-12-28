import { describe, it, expect, beforeEach, afterEach, vi } from 'vitest';
import { render, screen, waitFor } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { MemoryRouter } from 'react-router-dom';
import { BookingsListPage } from '../features/bookings/presentation/BookingsListPage';
import { bookingRepository, RealBookingRepository } from '../features/bookings/data/bookingRepository';
import { workerRepository } from '../features/workers/data/workerRepository';
import { httpClient } from '../core/api/httpClient';
import { useAuthStore } from '../core/auth/authStore';
import { PERMISSIONS } from '../core/rbac/permissions';
import { BookingDetail } from '../features/bookings/domain/types';

function makeBooking(index: number): BookingDetail {
  const num = String(index).padStart(3, '0');
  const categories = ['House Maid', 'Cook', 'Driver'];
  const localities = ['Kondapur', 'Madhapur', 'Gachibowli'];
  const statuses: BookingDetail['status'][] = ['REQUESTED', 'CONFIRMED', 'SERVICE_ACTIVE'];
  return {
    id: `BK-${num}`,
    customerId: `CUST-${num}`,
    customerName: `Customer ${num}`,
    customerPhoneMasked: '+91 98***00112',
    customerLocality: localities[(index - 1) % localities.length],
    serviceCategory: categories[(index - 1) % categories.length],
    engagementType: 'FULL_TIME_LIVE_OUT',
    timingShift: '09:00 - 17:00',
    salaryBudgetMax: 12000,
    status: statuses[(index - 1) % statuses.length],
    assignedWorkerId: `W-${num}`,
    assignedWorkerName: `Worker ${num}`,
    createdAt: '2026-12-07T08:00:00.000Z',
    platformFeePaid: true,
    platformFeeAmount: 499,
    internalNotes: [],
  };
}

function renderBookingsPage() {
  const qc = new QueryClient({
    defaultOptions: {
      queries: { retry: false, gcTime: 0 },
      mutations: { retry: false },
    },
  });
  return render(
    <QueryClientProvider client={qc}>
      <MemoryRouter initialEntries={['/bookings']}>
        <BookingsListPage />
      </MemoryRouter>
    </QueryClientProvider>
  );
}

describe('Bookings Pagination — 10 Records Per Page', () => {
  const seventyNineBookings: BookingDetail[] = Array.from({ length: 79 }, (_, idx) =>
    makeBooking(idx + 1)
  );

  beforeEach(() => {
    vi.restoreAllMocks();
    useAuthStore.getState().setSession(
      {
        id: 'STAFF-SUPER-01',
        name: 'Super Administrator',
        email: 'sevanest@admin.in',
        role: 'SUPER_ADMIN',
        permissions: Object.values(PERMISSIONS),
      },
      'super-admin-token'
    );

    vi.spyOn(
      workerRepository as Required<typeof workerRepository>,
      'getServiceCategoriesCatalog'
    ).mockResolvedValue([]);
    vi.spyOn(
      workerRepository as Required<typeof workerRepository>,
      'getServiceAreasCatalog'
    ).mockResolvedValue([]);

    vi.spyOn(bookingRepository, 'getBookings').mockImplementation(async (filter) => {
      let filtered = [...seventyNineBookings];
      if (filter?.status && filter.status !== 'ALL') {
        filtered = filtered.filter((b) => b.status === filter.status);
      }
      if (filter?.category && filter.category !== 'ALL') {
        filtered = filtered.filter((b) => b.serviceCategory === filter.category);
      }
      if (filter?.locality && filter.locality !== 'ALL') {
        filtered = filtered.filter((b) => b.customerLocality === filter.locality);
      }
      if (filter?.searchTerm) {
        const q = filter.searchTerm.toLowerCase();
        filtered = filtered.filter(
          (b) =>
            b.id.toLowerCase().includes(q) ||
            b.customerName.toLowerCase().includes(q) ||
            b.customerLocality.toLowerCase().includes(q)
        );
      }

      const pageSize = filter?.pageSize || 10;
      const page = filter?.page || 1;
      const totalCount = filtered.length;
      const totalPages = Math.ceil(totalCount / pageSize) || 1;
      const items = filtered.slice((page - 1) * pageSize, page * pageSize);

      return {
        items,
        totalCount,
        page,
        pageSize,
        totalPages,
      };
    });
  });

  afterEach(() => {
    vi.restoreAllMocks();
  });

  it('requests pageSize=10, renders 10 rows on Page 1 and 2, 9 rows on final Page 8, with Prev/Next navigation and no duplicates', async () => {
    const user = userEvent.setup();
    renderBookingsPage();

    // Wait for Page 1 of 8 (79 total bookings)
    expect(await screen.findByText('Page 1 of 8 (79 total bookings)')).toBeInTheDocument();
    expect(bookingRepository.getBookings).toHaveBeenCalledWith(
      expect.objectContaining({ page: 1, pageSize: 10 })
    );

    const getVisibleRowIds = () =>
      screen.getAllByText(/^BK-\d{3}$/).map((el) => el.textContent);

    // Page 1 shows BK-001 .. BK-010 (10 records), Prev disabled, Next enabled
    const page1Ids = getVisibleRowIds();
    expect(page1Ids).toHaveLength(10);
    expect(page1Ids[0]).toBe('BK-001');
    expect(page1Ids[9]).toBe('BK-010');

    const prevBtn = screen.getByRole('button', { name: /Prev/i });
    const nextBtn = screen.getByRole('button', { name: /Next/i });
    expect(prevBtn).toBeDisabled();
    expect(nextBtn).toBeEnabled();

    // Navigate to Page 2 -> next 10 records (BK-011 .. BK-020), zero overlap with Page 1
    await user.click(nextBtn);
    expect(await screen.findByText('Page 2 of 8 (79 total bookings)')).toBeInTheDocument();
    expect(bookingRepository.getBookings).toHaveBeenCalledWith(
      expect.objectContaining({ page: 2, pageSize: 10 })
    );
    const page2Ids = getVisibleRowIds();
    expect(page2Ids).toHaveLength(10);
    expect(page2Ids[0]).toBe('BK-011');
    expect(page2Ids[9]).toBe('BK-020');
    expect(page1Ids.filter((id) => page2Ids.includes(id))).toEqual([]);
    expect(screen.getByRole('button', { name: /Prev/i })).toBeEnabled();

    // Clicking Prev returns to Page 1 cleanly
    await user.click(screen.getByRole('button', { name: /Prev/i }));
    expect(await screen.findByText('Page 1 of 8 (79 total bookings)')).toBeInTheDocument();
    expect(getVisibleRowIds()).toEqual(page1Ids);

    // Advance all the way to final Page 8 -> displays remaining 9 records (BK-071 .. BK-079)
    for (let targetPage = 2; targetPage <= 8; targetPage++) {
      await user.click(screen.getByRole('button', { name: /Next/i }));
      expect(
        await screen.findByText(`Page ${targetPage} of 8 (79 total bookings)`)
      ).toBeInTheDocument();
    }
    const finalPageIds = getVisibleRowIds();
    expect(finalPageIds).toHaveLength(9);
    expect(finalPageIds[0]).toBe('BK-071');
    expect(finalPageIds[8]).toBe('BK-079');
    expect(screen.getByRole('button', { name: /Next/i })).toBeDisabled();
    expect(screen.getByRole('button', { name: /Prev/i })).toBeEnabled();
  });

  it('preserves 10-per-page pagination and resets to Page 1 when applying status, category, locality, and search filters', async () => {
    const user = userEvent.setup();
    renderBookingsPage();

    expect(await screen.findByText('Page 1 of 8 (79 total bookings)')).toBeInTheDocument();
    await user.click(screen.getByRole('button', { name: /Next/i }));
    expect(await screen.findByText('Page 2 of 8 (79 total bookings)')).toBeInTheDocument();

    // Status filter: 79 evenly distributed across 3 statuses -> REQUESTED has 27 records (3 pages at 10/page)
    await user.selectOptions(screen.getByTestId('bookings-status-filter'), 'REQUESTED');
    expect(await screen.findByText('Page 1 of 3 (27 total bookings)')).toBeInTheDocument();
    expect(document.querySelectorAll('tbody tr')).toHaveLength(10);

    // Navigate to page 2 of filtered results, then apply category filter ('House Maid' matches REQUESTED items: 27 -> page 1 of 3)
    await user.click(screen.getByRole('button', { name: /Next/i }));
    expect(await screen.findByText('Page 2 of 3 (27 total bookings)')).toBeInTheDocument();

    // Locality filter resets back to Page 1
    await user.selectOptions(screen.getByLabelText('Filter by locality cluster', { selector: 'select' }), 'Kondapur');
    expect(await screen.findByText('Page 1 of 3 (27 total bookings)')).toBeInTheDocument();

    // Category filter keeps filtered count accurate
    await user.selectOptions(screen.getByLabelText('Filter by service category', { selector: 'select' }), 'House Maid');
    await waitFor(() => {
      expect(bookingRepository.getBookings).toHaveBeenLastCalledWith(
        expect.objectContaining({
          status: 'REQUESTED',
          category: 'House Maid',
          locality: 'Kondapur',
          page: 1,
          pageSize: 10,
        })
      );
    });

    // Search filter narrows results and keeps pageSize: 10
    await user.type(screen.getByLabelText('Search bookings'), 'BK-001');
    await waitFor(() => {
      expect(bookingRepository.getBookings).toHaveBeenLastCalledWith(
        expect.objectContaining({
          searchTerm: 'BK-001',
          page: 1,
          pageSize: 10,
        })
      );
    });
    expect(await screen.findByText('BK-001')).toBeInTheDocument();
  });

  it('RealBookingRepository slices 79 backend bookings into 8 pages of 10 without duplicates or missing records', async () => {
    const repo = new RealBookingRepository();
    const raw79 = Array.from({ length: 79 }, (_, idx) => ({
      id: `BK-REAL-${String(idx + 1).padStart(3, '0')}`,
      customerUserId: `CU-${idx + 1}`,
      customerName: `Real Customer ${idx + 1}`,
      customerLocality: 'Kondapur',
      serviceCategory: 'House Maid',
      engagementType: 'FULL_TIME_LIVE_OUT',
      timingShift: 'Daily',
      salaryBudgetMax: 12000,
      status: 'CONFIRMED',
      createdAt: '2026-12-07T08:00:00.000Z',
    }));

    vi.spyOn(httpClient, 'get').mockImplementation(async (url: string) => {
      if (url === '/admin/bookings') {
        return { data: { data: raw79 } } as never;
      }
      return { data: { data: [] } } as never;
    });

    const p1 = await repo.getBookings({ status: 'ALL', page: 1, pageSize: 10 });
    const p2 = await repo.getBookings({ status: 'ALL', page: 2, pageSize: 10 });
    const p8 = await repo.getBookings({ status: 'ALL', page: 8, pageSize: 10 });

    expect(p1.totalCount).toBe(79);
    expect(p1.totalPages).toBe(8);
    expect(p1.pageSize).toBe(10);
    expect(p1.items).toHaveLength(10);
    expect(p2.items).toHaveLength(10);
    expect(p8.items).toHaveLength(9);

    const seen = new Set([
      ...p1.items.map((b) => b.id),
      ...p2.items.map((b) => b.id),
      ...p8.items.map((b) => b.id),
    ]);
    expect(seen.size).toBe(29);
    expect(p8.items[8].id).toBe('BK-REAL-079');
  });
});
