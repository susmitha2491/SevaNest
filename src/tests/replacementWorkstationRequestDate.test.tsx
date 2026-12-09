import { describe, it, expect, vi, beforeEach } from 'vitest';
import { render, screen, waitFor } from '@testing-library/react';
import React from 'react';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { MemoryRouter } from 'react-router-dom';
import { ReplacementFulfillmentModal } from '../features/bookings/presentation/ReplacementFulfillmentModal';
import { BookingsListPage } from '../features/bookings/presentation/BookingsListPage';
import { bookingRepository } from '../features/bookings/data/bookingRepository';
import { BookingDetail, IBookingRepository } from '../features/bookings/domain/types';
import { useAuthStore } from '../core/auth/authStore';

function renderWithProviders(ui: React.ReactElement, initialRoute = '/bookings?status=REPLACEMENT_REQUESTED') {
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

function makeReplacementBooking(overrides: Partial<BookingDetail> = {}): BookingDetail {
  return {
    id: '01a11ef9-23f7-721c-9469-11b11aac0abb',
    customerId: 'C-100',
    customerName: 'Meera Subramanian',
    customerPhoneMasked: '+91 90000 00203',
    customerLocality: 'HITEC City',
    serviceCategory: 'House Maid',
    engagementType: 'PART_TIME',
    timingShift: '09:00 - 12:00',
    salaryBudgetMax: 9000,
    assignedWorkerId: 'W-100',
    assignedWorkerName: 'Rukmini Pandey',
    status: 'REPLACEMENT_REQUESTED',
    createdAt: '2026-10-09T04:43:26.583Z',
    platformFeePaid: true,
    platformFeeAmount: 499,
    internalNotes: [],
    replacement: {
      id: '01a11ef9-494c-734d-baa1-2b5d0942385d',
      bookingId: '01a11ef9-23f7-721c-9469-11b11aac0abb',
      status: 'REQUESTED',
      reasonCode: 'OTHER',
      reason: 'Worker often late',
      notes: null,
      createdAt: '2026-10-09T04:43:36.140Z',
      requestedAt: '2026-10-09T04:43:36.140Z',
      priorWorkerId: 'W-100',
      priorWorkerName: 'Rukmini Pandey',
      currentWorkerId: 'W-100',
    },
    ...overrides,
  };
}

describe('Replacement Request Workstation — Request Date Formatting', () => {
  beforeEach(() => {
    vi.restoreAllMocks();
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
    vi.spyOn(bookingRepository as Required<IBookingRepository>, 'getReplacementRequest').mockResolvedValue(null);
    vi.spyOn(bookingRepository, 'getReplacementCandidates').mockResolvedValue([]);
  });

  it('formats ISO timestamp to readable IST date/time and converts UTC correctly without milliseconds', () => {
    const booking = makeReplacementBooking();
    renderWithProviders(
      <ReplacementFulfillmentModal booking={booking} isOpen={true} onClose={vi.fn()} />
    );

    const requestDateEl = screen.getByTestId('replacement-request-date');
    expect(requestDateEl).toHaveTextContent('09 Oct 2026, 10:13 AM IST');
    expect(requestDateEl.textContent).not.toContain('140');
    expect(screen.queryByText('2026-10-09T04:43:36.140Z')).not.toBeInTheDocument();
  });

  it('converts UTC late-evening timestamp across IST day boundary correctly', () => {
    const booking = makeReplacementBooking({
      replacement: {
        id: 'REP-TZ-1',
        bookingId: '01a11ef9-23f7-721c-9469-11b11aac0abb',
        status: 'REQUESTED',
        reasonCode: 'OTHER',
        reason: 'Worker often late',
        createdAt: '2026-10-09T20:15:42.987Z',
        requestedAt: '2026-10-09T20:15:42.987Z',
        priorWorkerId: 'W-100',
        priorWorkerName: 'Rukmini Pandey',
      },
    });

    renderWithProviders(
      <ReplacementFulfillmentModal booking={booking} isOpen={true} onClose={vi.fn()} />
    );

    const requestDateEl = screen.getByTestId('replacement-request-date');
    // 20:15 UTC + 05:30 = 01:45 AM IST on 10 Oct 2026
    expect(requestDateEl).toHaveTextContent('10 Oct 2026, 01:45 AM IST');
    expect(requestDateEl.textContent).not.toContain('987');
  });

  it('handles missing or invalid timestamps gracefully without displaying raw Invalid Date', () => {
    const invalidTimestampBooking = makeReplacementBooking({
      createdAt: '',
      replacement: {
        id: 'REP-BAD-DATE',
        bookingId: '01a11ef9-23f7-721c-9469-11b11aac0abb',
        status: 'CANCELLED',
        reasonCode: 'OTHER',
        reason: 'Worker often late',
        createdAt: 'not-a-valid-date',
        requestedAt: 'not-a-valid-date',
        priorWorkerId: 'W-100',
        priorWorkerName: 'Rukmini Pandey',
      },
    });

    const { unmount } = renderWithProviders(
      <ReplacementFulfillmentModal booking={invalidTimestampBooking} isOpen={true} onClose={vi.fn()} />
    );

    expect(screen.getByTestId('replacement-request-date')).toHaveTextContent('—');
    expect(screen.queryByText(/Invalid Date/i)).not.toBeInTheDocument();
    unmount();

    const missingTimestampBooking = makeReplacementBooking({
      createdAt: '',
      replacement: {
        id: 'REP-MISSING-DATE',
        bookingId: '01a11ef9-23f7-721c-9469-11b11aac0abb',
        status: 'CANCELLED',
        reasonCode: 'OTHER',
        reason: 'Worker often late',
        createdAt: undefined,
        requestedAt: undefined,
        priorWorkerId: 'W-100',
        priorWorkerName: 'Rukmini Pandey',
      },
    });

    renderWithProviders(
      <ReplacementFulfillmentModal booking={missingTimestampBooking} isOpen={true} onClose={vi.fn()} />
    );

    expect(screen.getByTestId('replacement-request-date')).toHaveTextContent('—');
    expect(screen.queryByText(/Invalid Date/i)).not.toBeInTheDocument();
  });

  it('matches Replacements table date formatting in BookingsListPage', async () => {
    const booking = makeReplacementBooking();
    vi.spyOn(bookingRepository, 'getBookings').mockResolvedValue({
      items: [booking],
      totalCount: 1,
      page: 1,
      pageSize: 10,
      totalPages: 1,
    });

    renderWithProviders(<BookingsListPage />, '/bookings?status=REPLACEMENT_REQUESTED');

    await waitFor(() => {
      expect(screen.getByText(/Requested: 09 Oct 2026, 10:13 AM IST/)).toBeInTheDocument();
    });
  });
});
