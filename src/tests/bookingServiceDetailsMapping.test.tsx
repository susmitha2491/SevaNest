import { describe, it, expect, vi, beforeEach } from 'vitest';
import { render, screen, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import React from 'react';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { MemoryRouter } from 'react-router-dom';
import { RealBookingRepository, bookingRepository } from '../features/bookings/data/bookingRepository';
import { BookingsListPage } from '../features/bookings/presentation/BookingsListPage';
import { BookingDetailModal } from '../features/bookings/presentation/BookingDetailModal';
import {
  formatBookingEngagementLabel,
  formatBookingSecondaryServiceDetails,
  formatBookingShiftLabel,
  normalizeBookingEngagement,
} from '../features/bookings/domain/serviceDetails';
import { httpClient } from '../core/api/httpClient';
import { useAuthStore } from '../core/auth/authStore';
import { PERMISSIONS } from '../core/rbac/permissions';
import { BookingDetail } from '../features/bookings/domain/types';

function renderWithProviders(ui: React.ReactElement) {
  const testQueryClient = new QueryClient({
    defaultOptions: {
      queries: { retry: false, gcTime: 0 },
    },
  });

  return render(
    <QueryClientProvider client={testQueryClient}>
      <MemoryRouter>{ui}</MemoryRouter>
    </QueryClientProvider>
  );
}

describe('Booking Management — Service Details Mapping & Display Accuracy', () => {
  beforeEach(() => {
    vi.restoreAllMocks();
    useAuthStore.setState({
      user: {
        id: 'STAFF-SUPER-01',
        name: 'Super Admin',
        email: 'sevanest@admin.in',
        role: 'SUPER_ADMIN',
        permissions: [
          PERMISSIONS.BOOKINGS_VIEW,
          PERMISSIONS.BOOKINGS_MANAGE,
          PERMISSIONS.REPLACEMENT_MANAGE,
        ],
      },
      isAuthenticated: true,
      isLoading: false,
    });
  });

  it('maps backend OpenAPI engagement, availableFrom/To, and missing arrangements without fabricating FULL_TIME_LIVE_OUT', async () => {
    const repo = new RealBookingRepository();
    vi.spyOn(httpClient, 'get').mockImplementation(async (url) => {
      if (url === '/admin/bookings') {
        return {
          data: {
            data: [
              {
                id: 'bk-baby-1',
                status: 'NEW_REQUEST',
                category: { id: 'cat-1', code: 'BABYSITTER', name: 'Babysitter' },
                area: { id: 'area-1', code: 'HITEC', name: 'HITEC City' },
                engagement: 'FULL_TIME',
                availableFrom: '09:00',
                availableTo: '18:00',
                budgetMaxMinor: 2200000,
                budgetPeriod: 'MONTH',
                createdAt: '2026-12-10T09:00:00.000Z',
              },
              {
                id: 'bk-elder-2',
                status: 'CONFIRMED',
                category: { id: 'cat-2', code: 'ELDERLY_CARE', name: 'Elderly Care Helper' },
                area: { id: 'area-2', code: 'MADHAPUR', name: 'Madhapur' },
                engagement: 'LIVE_IN',
                availableFrom: '00:00',
                availableTo: '23:59',
                budgetMaxMinor: 2600000,
                budgetPeriod: 'MONTH',
                createdAt: '2026-12-11T09:00:00.000Z',
              },
              {
                id: 'bk-maid-3',
                status: 'ACTIVE',
                category: { id: 'cat-3', code: 'HOUSE_MAID', name: 'House Maid' },
                area: { id: 'area-3', code: 'KONDAPUR', name: 'Kondapur' },
                engagement: 'PART_TIME',
                availableFrom: '08:00',
                availableTo: '11:00',
                budgetMaxMinor: 750000,
                budgetPeriod: 'MONTH',
                createdAt: '2026-12-12T09:00:00.000Z',
              },
              {
                id: 'bk-cook-4',
                status: 'NEW_REQUEST',
                category: { id: 'cat-4', code: 'COOK', name: 'Cook' },
                area: { id: 'area-1', code: 'HITEC', name: 'HITEC City' },
                engagement: 'DAILY',
                availableFrom: '07:00',
                availableTo: '10:00',
                budgetMaxMinor: 80000,
                budgetPeriod: 'DAY',
                createdAt: '2026-12-13T09:00:00.000Z',
              },
              {
                id: 'bk-missing-5',
                status: 'NEW_REQUEST',
                category: { id: 'cat-3', code: 'HOUSE_MAID', name: 'House Maid' },
                area: { id: 'area-3', code: 'KONDAPUR', name: 'Kondapur' },
                createdAt: '2026-12-14T09:00:00.000Z',
              },
            ],
            meta: { page: 1, limit: 100, total: 5, totalPages: 1 },
          },
        } as unknown as Awaited<ReturnType<typeof httpClient.get>>;
      }
      return { data: { data: [] } } as unknown as Awaited<ReturnType<typeof httpClient.get>>;
    });

    const result = await repo.getBookings({ page: 1, pageSize: 10 });
    expect(result.items).toHaveLength(5);

    expect(result.items[0].serviceCategory).toBe('Babysitter');
    expect(result.items[0].engagement).toBe('FULL_TIME');
    expect(result.items[0].engagementType).toBe('FULL_TIME');
    expect(result.items[0].timingShift).toBe('09:00 - 18:00');

    expect(result.items[1].serviceCategory).toBe('Elderly Care Helper');
    expect(result.items[1].engagementType).toBe('LIVE_IN');
    expect(result.items[1].timingShift).toBe('00:00 - 23:59');

    expect(result.items[2].serviceCategory).toBe('House Maid');
    expect(result.items[2].engagementType).toBe('PART_TIME');
    expect(result.items[2].timingShift).toBe('08:00 - 11:00');

    expect(result.items[3].serviceCategory).toBe('Cook');
    expect(result.items[3].engagementType).toBe('DAILY');
    expect(result.items[3].budgetPeriod).toBe('DAY');

    expect(result.items[4].engagementType).toBe('UNSPECIFIED');
    expect(result.items[4].timingShift).toBe('');
    expect(formatBookingEngagementLabel(result.items[4])).toBe('Arrangement Unavailable');
    expect(formatBookingShiftLabel(result.items[4])).toBe('Schedule Unavailable');
    expect(normalizeBookingEngagement(undefined, undefined)).toBe('UNSPECIFIED');
  });

  it('displays each booking’s distinct Service Details in BookingsListPage and BookingDetailModal without repeating FULL TIME LIVE OUT', async () => {
    const bookings: BookingDetail[] = [
      {
        id: 'bk-baby-10',
        customerId: 'c-1',
        customerName: 'Ananya Rao',
        customerPhoneMasked: '+91 98765 00001',
        customerLocality: 'HITEC City',
        serviceCategory: 'Babysitter',
        engagement: 'FULL_TIME',
        engagementType: 'FULL_TIME',
        availableFrom: '09:00',
        availableTo: '18:00',
        timingShift: '09:00 - 18:00',
        salaryBudgetMax: 22000,
        budgetPeriod: 'MONTH',
        status: 'REQUESTED',
        createdAt: '2026-12-10T09:00:00.000Z',
        platformFeePaid: true,
        platformFeeAmount: 49,
        internalNotes: [],
      },
      {
        id: 'bk-elder-11',
        customerId: 'c-2',
        customerName: 'Ramesh Nair',
        customerPhoneMasked: '+91 98765 00002',
        customerLocality: 'Madhapur',
        serviceCategory: 'Elderly Care Helper',
        engagement: 'LIVE_IN',
        engagementType: 'LIVE_IN',
        availableFrom: '00:00',
        availableTo: '23:59',
        timingShift: '00:00 - 23:59',
        salaryBudgetMax: 26000,
        budgetPeriod: 'MONTH',
        status: 'CONFIRMED',
        createdAt: '2026-12-11T09:00:00.000Z',
        platformFeePaid: true,
        platformFeeAmount: 49,
        internalNotes: [],
      },
      {
        id: 'bk-maid-12',
        customerId: 'c-3',
        customerName: 'Sita Devi',
        customerPhoneMasked: '+91 98765 00003',
        customerLocality: 'Kondapur',
        serviceCategory: 'House Maid',
        engagement: 'HOURLY',
        engagementType: 'HOURLY',
        availableFrom: '14:00',
        availableTo: '16:00',
        timingShift: '14:00 - 16:00',
        salaryBudgetMax: 350,
        budgetPeriod: 'HOUR',
        status: 'SERVICE_ACTIVE',
        createdAt: '2026-12-12T09:00:00.000Z',
        platformFeePaid: true,
        platformFeeAmount: 49,
        internalNotes: [],
      },
      {
        id: 'bk-missing-13',
        customerId: 'c-4',
        customerName: 'Mohan Krishna',
        customerPhoneMasked: '+91 98765 00004',
        customerLocality: 'Banjara Hills',
        serviceCategory: 'Cook',
        engagementType: 'UNSPECIFIED',
        timingShift: '',
        salaryBudgetMax: 0,
        status: 'REQUESTED',
        createdAt: '2026-12-13T09:00:00.000Z',
        platformFeePaid: false,
        platformFeeAmount: 0,
        internalNotes: [],
      },
    ];

    vi.spyOn(bookingRepository, 'getBookings').mockImplementation(async (filter) => {
      const search = filter?.searchTerm?.trim().toLowerCase() || '';
      const filtered = search
        ? bookings.filter((b) => b.serviceCategory.toLowerCase().includes(search) || b.customerName.toLowerCase().includes(search))
        : bookings;
      return {
        items: filtered,
        totalCount: filtered.length,
        page: 1,
        pageSize: 10,
        totalPages: 1,
      };
    });
    vi.spyOn(httpClient, 'get').mockResolvedValue({ data: { data: [] } } as never);

    renderWithProviders(<BookingsListPage />);

    expect(await screen.findByText('bk-baby-10')).toBeInTheDocument();
    expect(screen.getByText('FULL TIME • 09:00 - 18:00')).toBeInTheDocument();
    expect(screen.getByText('LIVE IN • 00:00 - 23:59')).toBeInTheDocument();
    expect(screen.getByText('HOURLY • 14:00 - 16:00')).toBeInTheDocument();
    expect(screen.getByText('Arrangement Unavailable')).toBeInTheDocument();
    expect(screen.queryByText(/FULL TIME LIVE OUT/i)).not.toBeInTheDocument();

    // Verify search continues working with the fixed records
    const user = userEvent.setup();
    const searchInput = screen.getByPlaceholderText(/Search by customer, worker, booking ID, locality/i);
    await user.type(searchInput, 'House Maid');
    expect(await screen.findByText('bk-maid-12')).toBeInTheDocument();
    expect(formatBookingSecondaryServiceDetails(bookings[2])).toBe('HOURLY • 14:00 - 16:00');

    // Verify BookingDetailModal renders distinct engagement, shift timing, and budgetPeriod
    const { container } = renderWithProviders(
      <BookingDetailModal booking={bookings[2]} isOpen={true} onClose={vi.fn()} />
    );
    expect(within(container).getAllByText('HOURLY').length).toBeGreaterThan(0);
    expect(within(container).getAllByText('14:00 - 16:00').length).toBeGreaterThan(0);
    expect(within(container).getByText(/Budget: ₹350(?:\.00)? \/ hr/i)).toBeInTheDocument();
    expect(within(container).queryByText(/FULL TIME LIVE OUT/i)).not.toBeInTheDocument();
  });
});
