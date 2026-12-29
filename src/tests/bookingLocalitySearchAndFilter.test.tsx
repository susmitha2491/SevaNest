import { describe, it, expect, vi, beforeEach } from 'vitest';
import { render, screen, waitFor } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { MemoryRouter } from 'react-router-dom';
import { BookingsListPage } from '../features/bookings/presentation/BookingsListPage';
import {
  RealBookingRepository,
  clearBookingDetailCache,
  clearBookingRegistryCaches,
} from '../features/bookings/data/bookingRepository';
import {
  deduplicateLocalityOptions,
  matchesBookingSearch,
  normalizeLocalityKey,
} from '../features/bookings/domain/localitySearch';
import { workerRepository } from '../features/workers/data/workerRepository';
import { formatBookingReference } from '../features/payments/data/paymentRepository';
import { httpClient } from '../core/api/httpClient';
import { useAuthStore } from '../core/auth/authStore';

const HITEC_BOOKING_ID = '01a21645-ba29-73ec-b516-3f0f79632e57';
const MADHAPUR_BOOKING_ID = '01a1e7a3-f471-72a4-9bf4-49ca5eb0073e';

function renderBookingsPage(initialRoute = '/bookings') {
  const testQueryClient = new QueryClient({
    defaultOptions: {
      queries: { retry: false, gcTime: 0 },
    },
  });

  return render(
    <QueryClientProvider client={testQueryClient}>
      <MemoryRouter initialEntries={[initialRoute]}>
        <BookingsListPage />
      </MemoryRouter>
    </QueryClientProvider>
  );
}

function makeBackendBooking(overrides: Record<string, unknown>) {
  return {
    id: 'bk-default',
    status: 'CONFIRMED',
    category: { code: 'HOUSE_MAID', name: 'House Maid' },
    area: { id: 'area-1', name: 'Kondapur', city: 'Hyderabad' },
    engagement: 'PART_TIME',
    customerUserId: 'cust-u1',
    customerName: 'Default Customer',
    workerId: 'wrk-1',
    workerName: 'Default Worker',
    createdAt: '2026-11-26T05:13:18.121Z',
    ...overrides,
  };
}

describe('Booking Management — Locality Search & Dropdown Deduplication', () => {
  beforeEach(() => {
    vi.restoreAllMocks();
    clearBookingDetailCache();
    clearBookingRegistryCaches();
    useAuthStore.setState({
      user: {
        id: '01a11eec-ff90-73c8-972a-b88e3151ada0',
        name: 'Super Administrator',
        email: 'sevanest@admin.in',
        role: 'SUPER_ADMIN',
        permissions: ['*'],
      },
      isAuthenticated: true,
      isLoading: false,
    });
  });

  it('matches Madhapur, HITEC City, hitech city, and ignores leading/trailing whitespace in RealBookingRepository across multi-page datasets', async () => {
    const hitecBooking = makeBackendBooking({
      id: HITEC_BOOKING_ID,
      status: 'CANCELLED',
      category: { code: 'BABYSITTER', name: 'Babysitter' },
      area: { id: '01a12ead-add8-75cf-b344-9a1e4e2c44cb', name: 'HITEC City', city: 'Hyderabad' },
      customerUserId: 'cust-hitec',
      customerName: 'Kavya Nair',
      workerId: null,
      workerName: undefined,
      cancelReason: 'ddffd',
    });

    const madhapurBooking = makeBackendBooking({
      id: MADHAPUR_BOOKING_ID,
      status: 'COMPLETED',
      category: { code: 'COOK', name: 'Cook' },
      area: { id: '01a11ef1-2a77-71e7-91a3-0522f8b9cfca', name: 'Madhapur', city: 'Hyderabad' },
      customerUserId: 'cust-madhapur',
      customerName: 'Rohan Deshmukh',
      workerId: 'wrk-madhapur',
      workerName: 'Sunita Devi',
    });

    const unrelatedBooking = makeBackendBooking({
      id: 'bk-jubilee-unrelated',
      status: 'CONFIRMED',
      category: { code: 'DRIVER', name: 'Driver' },
      area: { id: 'area-jubilee', name: 'Jubilee Hills', city: 'Hyderabad' },
      customerUserId: 'cust-jubilee',
      customerName: 'Vikram Rao',
      workerId: 'wrk-jubilee',
      workerName: 'Ramesh Yadav',
      requirementNote: 'Near Madhapur / HITEC City border road',
      internalNotes: ['Customer works in Hitech City'],
      cancelReason: 'Relocated from Madhapur',
    });

    // Pad page 1 to 100 items and put Madhapur booking on page 2 to verify search covers full dataset
    const page1Items = [
      hitecBooking,
      unrelatedBooking,
      ...Array.from({ length: 98 }, (_, i) =>
        makeBackendBooking({
          id: `bk-pad-${i}`,
          area: { id: 'area-kon', name: 'Kondapur', city: 'Hyderabad' },
          customerUserId: `cu-pad-${i}`,
          customerName: `Kondapur User ${i}`,
        })
      ),
    ];

    vi.spyOn(httpClient, 'get').mockImplementation((async (url: string, config?: { params?: unknown }) => {
      if (url === '/admin/customers') return { data: { data: [] } };
      if (url === '/admin/workers') return { data: { data: [] } };
      if (url === '/admin/service-areas') {
        return {
          data: {
            data: [
              { id: '01a12ead-add8-75cf-b344-9a1e4e2c44cb', name: 'HITEC City' },
              { id: '01a11ef1-2a77-71e7-91a3-0522f8b9cfca', name: 'Madhapur' },
            ],
          },
        };
      }
      if (url === '/admin/replacement-requests') return { data: { data: [] } };
      if (url === '/admin/bookings') {
        const params = config?.params as Record<string, unknown> | undefined;
        const page = Number(params?.page || 1);
        return {
          data: {
            data: page === 1 ? page1Items : [madhapurBooking],
            meta: { page, limit: 100, total: 101, totalPages: 2 },
          },
        };
      }
      return { data: { data: {} } };
    }) as never);

    const repo = new RealBookingRepository();

    // 1. Searching Madhapur returns the Madhapur booking (even from page 2) without unrelated false positive
    const madhapurRes = await repo.getBookings({ status: 'ALL', searchTerm: 'Madhapur', page: 1, pageSize: 10 });
    expect(madhapurRes.items.map((b) => b.id)).toEqual([MADHAPUR_BOOKING_ID]);

    // 2. Searching HITEC City returns the HITEC City booking without unrelated false positive
    const hitecRes = await repo.getBookings({ status: 'ALL', searchTerm: 'HITEC City', page: 1, pageSize: 10 });
    expect(hitecRes.items.map((b) => b.id)).toEqual([HITEC_BOOKING_ID]);

    // 3. Searching hitech city also matches HITEC City booking
    const hitechRes = await repo.getBookings({ status: 'ALL', searchTerm: 'hitech city', page: 1, pageSize: 10 });
    expect(hitechRes.items.map((b) => b.id)).toEqual([HITEC_BOOKING_ID]);

    // 4. Leading/trailing whitespace is ignored
    const trimmedMadhapur = await repo.getBookings({ status: 'ALL', searchTerm: '   Madhapur   ', page: 1, pageSize: 10 });
    expect(trimmedMadhapur.items.map((b) => b.id)).toEqual([MADHAPUR_BOOKING_ID]);

    const trimmedHitech = await repo.getBookings({ status: 'ALL', searchTerm: '  hitech city  ', page: 1, pageSize: 10 });
    expect(trimmedHitech.items.map((b) => b.id)).toEqual([HITEC_BOOKING_ID]);

    // 5. Customer, worker, and booking ID searches still work
    const customerRes = await repo.getBookings({ status: 'ALL', searchTerm: 'Kavya Nair', page: 1, pageSize: 10 });
    expect(customerRes.items.map((b) => b.id)).toEqual([HITEC_BOOKING_ID]);

    const workerRes = await repo.getBookings({ status: 'ALL', searchTerm: 'Sunita Devi', page: 1, pageSize: 10 });
    expect(workerRes.items.map((b) => b.id)).toEqual([MADHAPUR_BOOKING_ID]);

    const idRes = await repo.getBookings({ status: 'ALL', searchTerm: HITEC_BOOKING_ID, page: 1, pageSize: 10 });
    expect(idRes.items.map((b) => b.id)).toEqual([HITEC_BOOKING_ID]);

    // 6. Combines correctly with locality and category filters
    const combinedRes = await repo.getBookings({
      status: 'ALL',
      locality: 'Hitech City',
      category: 'Babysitter',
      searchTerm: 'hitec',
      page: 1,
      pageSize: 10,
    });
    expect(combinedRes.items.map((b) => b.id)).toEqual([HITEC_BOOKING_ID]);
  });

  it('prevents false positives from unrelated booking fields in matchesBookingSearch', () => {
    const booking = {
      id: 'bk-999',
      customerName: 'Anand Sharma',
      serviceCategory: 'House Maid',
      customerLocality: 'Banjara Hills',
      assignedWorkerName: 'Meena Bai',
    };

    expect(matchesBookingSearch(booking, 'Madhapur')).toBe(false);
    expect(matchesBookingSearch(booking, 'HITEC City')).toBe(false);
    expect(matchesBookingSearch(booking, '  Banjara Hills  ')).toBe(true);
    expect(normalizeLocalityKey('  HiTech   City ')).toBe('hitec city');
    expect(normalizeLocalityKey('HITEC City')).toBe('hitec city');
  });

  it('deduplicates locality dropdown options differing only by casing, whitespace, or HITEC/Hitech while keeping distinct localities', () => {
    const options = deduplicateLocalityOptions(
      [
        { name: 'Hitech City', isEnabled: false },
        { name: 'HITEC City', isEnabled: true },
        { name: '  hitec   city ', isEnabled: false },
        { name: 'Madhapur', isEnabled: true },
        { name: ' madhapur ', isEnabled: true },
        { name: 'Kondapur', isEnabled: true },
        { name: 'konda', isEnabled: true },
      ],
      [{ customerLocality: 'Hitec City' }, { customerLocality: 'Gachibowli' }]
    );

    expect(options.map((o) => o.label)).toEqual([
      'HITEC City',
      'Madhapur',
      'Kondapur',
      'konda',
      'Gachibowli',
    ]);
  });

  it('filters BookingsListPage by locality search, avoids duplicate locality dropdown options, and restores pagination when cleared', async () => {
    const user = userEvent.setup();

    vi.spyOn(workerRepository as Required<typeof workerRepository>, 'getServiceAreasCatalog').mockResolvedValue([
      { id: 'area-hitech-legacy', code: 'HITECH', name: 'Hitech City', isEnabled: false },
      { id: 'area-hitec', code: 'HITEC', name: 'HITEC City', isEnabled: true },
      { id: 'area-mad', code: 'MAD', name: 'Madhapur', isEnabled: true },
      { id: 'area-mad-dup', code: 'MAD2', name: '  madhapur ', isEnabled: true },
    ]);

    const { bookingRepository } = await import('../features/bookings/data/bookingRepository');
    const hitecBooking = {
      id: HITEC_BOOKING_ID,
      customerId: 'C-HITEC',
      customerName: 'Kavya Nair',
      customerPhoneMasked: '+91 90000 00101',
      customerLocality: 'HITEC City',
      serviceCategory: 'Babysitter',
      engagementType: 'FULL_TIME_LIVE_OUT' as const,
      timingShift: '08:00 - 16:00',
      salaryBudgetMax: 15000,
      status: 'CANCELLED' as const,
      createdAt: '2026-11-26T05:13:18.121Z',
      platformFeePaid: true,
      platformFeeAmount: 499,
      internalNotes: [],
    };
    const madhapurBooking = {
      id: MADHAPUR_BOOKING_ID,
      customerId: 'C-MAD',
      customerName: 'Rohan Deshmukh',
      customerPhoneMasked: '+91 90000 00102',
      customerLocality: 'Madhapur',
      serviceCategory: 'Cook',
      engagementType: 'PART_TIME' as const,
      timingShift: '08:00 - 12:00',
      salaryBudgetMax: 12000,
      assignedWorkerId: 'W-MAD',
      assignedWorkerName: 'Sunita Devi',
      status: 'COMPLETED' as const,
      createdAt: '2026-11-17T03:54:04.273Z',
      platformFeePaid: true,
      platformFeeAmount: 499,
      internalNotes: [],
    };
    const extraBookings = Array.from({ length: 10 }, (_, idx) => ({
      id: `BK-KON-${idx + 1}`,
      customerId: `C-KON-${idx + 1}`,
      customerName: `Kondapur Customer ${idx + 1}`,
      customerPhoneMasked: '+91 90000 00200',
      customerLocality: 'Kondapur',
      serviceCategory: 'House Maid',
      engagementType: 'PART_TIME' as const,
      timingShift: '09:00 - 11:00',
      salaryBudgetMax: 8000,
      status: 'CONFIRMED' as const,
      createdAt: '2026-11-10T05:00:00.000Z',
      platformFeePaid: true,
      platformFeeAmount: 499,
      internalNotes: [],
    }));
    const allItems = [hitecBooking, madhapurBooking, ...extraBookings];

    vi.spyOn(bookingRepository, 'getBookings').mockImplementation(async (filter) => {
      let filtered = [...allItems];
      if (filter?.status && filter.status !== 'ALL') {
        filtered = filtered.filter((b) => b.status === filter.status);
      }
      if (filter?.locality && filter.locality !== 'ALL') {
        filtered = filtered.filter(
          (b) => normalizeLocalityKey(b.customerLocality) === normalizeLocalityKey(filter.locality)
        );
      }
      if (filter?.searchTerm?.trim()) {
        filtered = filtered.filter((b) => matchesBookingSearch(b, filter.searchTerm));
      }
      const page = filter?.page || 1;
      const pageSize = filter?.pageSize || 10;
      const totalCount = filtered.length;
      const totalPages = Math.ceil(totalCount / pageSize) || 1;
      return {
        items: filtered.slice((page - 1) * pageSize, page * pageSize),
        totalCount,
        page,
        pageSize,
        totalPages,
      };
    });

    renderBookingsPage('/bookings');

    await waitFor(() => {
      expect(screen.getByText(/Page 1 of 2 \(12 total bookings\)/)).toBeInTheDocument();
    });

    // Verify Locality dropdown has no duplicate HITEC/Hitech or Madhapur/madhapur options
    const localitySelect = screen.getByLabelText('Filter by locality cluster', { selector: 'select' });
    const localityLabels = Array.from(localitySelect.querySelectorAll('option')).map((o) => o.textContent);
    expect(localityLabels.filter((l) => /hitec/i.test(l || ''))).toEqual(['HITEC City']);
    expect(localityLabels.filter((l) => /madhapur/i.test(l || ''))).toEqual(['Madhapur']);

    // Search by "  hitech city  "
    const hitecDisplayRef = formatBookingReference(HITEC_BOOKING_ID);
    const madhapurDisplayRef = formatBookingReference(MADHAPUR_BOOKING_ID);
    const searchInput = screen.getByLabelText('Search bookings');
    await user.type(searchInput, '  hitech city  ');

    await waitFor(() => {
      const hitecMatches = screen.getAllByText(hitecDisplayRef);
      expect(hitecMatches.length).toBeGreaterThan(0);
      expect(hitecMatches.some((el) => el.getAttribute('title') === HITEC_BOOKING_ID)).toBe(true);
      expect(screen.queryByText(madhapurDisplayRef)).not.toBeInTheDocument();
    });

    // Clear search -> restores 12 total bookings across 2 pages
    const clearBtn = screen.getByRole('button', { name: /Clear search/i });
    await user.click(clearBtn);

    await waitFor(() => {
      expect(screen.getByText(/Page 1 of 2 \(12 total bookings\)/)).toBeInTheDocument();
    });

    // Combine status filter (COMPLETED) + search ("Madhapur")
    await user.selectOptions(screen.getByTestId('bookings-status-filter'), 'COMPLETED');
    await user.type(searchInput, 'Madhapur');

    await waitFor(() => {
      const madhapurMatches = screen.getAllByText(madhapurDisplayRef);
      expect(madhapurMatches.length).toBeGreaterThan(0);
      expect(madhapurMatches.some((el) => el.getAttribute('title') === MADHAPUR_BOOKING_ID)).toBe(true);
      expect(screen.queryByText(hitecDisplayRef)).not.toBeInTheDocument();
    });
  });
});
