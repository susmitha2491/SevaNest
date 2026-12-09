import { describe, it, expect, vi, beforeEach } from 'vitest';
import { render, screen, waitFor } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import React from 'react';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { MemoryRouter } from 'react-router-dom';
import { BookingsListPage } from '../features/bookings/presentation/BookingsListPage';
import { BookingDetailModal } from '../features/bookings/presentation/BookingDetailModal';
import { ReplacementFulfillmentModal } from '../features/bookings/presentation/ReplacementFulfillmentModal';
import {
  bookingRepository,
  RealBookingRepository,
  bookingDetailCache,
} from '../features/bookings/data/bookingRepository';
import { BookingDetail, IBookingRepository, ReplacementStatus } from '../features/bookings/domain/types';
import {
  canProcessReplacement,
  isReplacementCancelled,
  normalizeReplacementStatus,
} from '../features/bookings/domain/replacementStatus';
import { useAuthStore } from '../core/auth/authStore';
import { httpClient } from '../core/api/httpClient';
import { ConflictError } from '../core/errors/DomainError';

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

function makeBooking(overrides: Partial<BookingDetail> = {}): BookingDetail {
  return {
    id: '01a11ef9-23f7-721c-9469-11b11aac0abb',
    customerId: 'C-100',
    customerName: 'Aarav Sharma',
    customerPhoneMasked: '+91 98765 43210',
    customerLocality: 'HITEC City',
    serviceCategory: 'House Maid',
    engagementType: 'PART_TIME',
    timingShift: '09:00 - 12:00',
    salaryBudgetMax: 9000,
    assignedWorkerId: 'W-100',
    assignedWorkerName: 'Lakshmi Devi',
    status: 'REPLACEMENT_REQUESTED',
    createdAt: '2026-10-09T04:43:26.583Z',
    platformFeePaid: true,
    platformFeeAmount: 499,
    internalNotes: [],
    replacement: {
      id: '01a11ef9-494c-734d-baa1-2b5d0942385d',
      bookingId: '01a11ef9-23f7-721c-9469-11b11aac0abb',
      status: 'CANCELLED',
      reasonCode: 'OTHER',
      reason: 'Worker often late',
      notes: null,
      requestedAt: '2026-10-09T04:43:36.140Z',
      priorWorkerId: 'W-100',
      priorWorkerName: 'Lakshmi Devi',
      currentWorkerId: 'W-100',
    },
    ...overrides,
  };
}

describe('Cancelled Replacement Request Guard & Regression Suite', () => {
  beforeEach(() => {
    vi.restoreAllMocks();
    bookingDetailCache.clear();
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

  it('normalizes Cancelled and CANCELLED consistently in status helpers', () => {
    expect(normalizeReplacementStatus('Cancelled')).toBe('CANCELLED');
    expect(normalizeReplacementStatus(' cancelled ')).toBe('CANCELLED');
    expect(normalizeReplacementStatus('CANCELLED')).toBe('CANCELLED');

    const mixedCaseCancelled = makeBooking({
      status: 'REPLACEMENT_REQUESTED',
      replacement: {
        id: 'REP-MIXED',
        bookingId: 'BK-MIXED',
        status: 'Cancelled' as ReplacementStatus,
      },
    });
    expect(isReplacementCancelled(mixedCaseCancelled)).toBe(true);
    expect(canProcessReplacement(mixedCaseCancelled)).toBe(false);
  });

  it('does not show active Process Replacement action for cancelled requests in BookingsListPage or BookingDetailModal', async () => {
    const cancelledRow = makeBooking({
      id: '01a11ef9-23f7-721c-9469-11b11aac0abb',
      customerName: 'Cancelled Customer',
      status: 'CANCELLED',
      replacement: {
        id: 'REP-CANC-1',
        bookingId: '01a11ef9-23f7-721c-9469-11b11aac0abb',
        status: 'CANCELLED',
        reasonCode: 'OTHER',
        reason: 'Worker often late',
      },
    });
    const staleBookingWithCancelledRepl = makeBooking({
      id: 'BK-MIXED-CANC',
      customerName: 'Mixed Case Cancelled Customer',
      status: 'REPLACEMENT_REQUESTED',
      replacement: {
        id: 'REP-CANC-2',
        bookingId: 'BK-MIXED-CANC',
        status: 'Cancelled' as ReplacementStatus,
        reasonCode: 'OTHER',
        reason: 'Customer withdrew request',
      },
    });
    const activePendingRow = makeBooking({
      id: 'BK-PENDING-1',
      customerName: 'Pending Customer',
      status: 'REPLACEMENT_REQUESTED',
      replacement: {
        id: 'REP-PEND-1',
        bookingId: 'BK-PENDING-1',
        status: 'REQUESTED',
        reasonCode: 'ATTENDANCE',
        reason: 'Frequent absences',
      },
    });

    vi.spyOn(bookingRepository, 'getBookings').mockResolvedValue({
      items: [cancelledRow, staleBookingWithCancelledRepl, activePendingRow],
      totalCount: 3,
      page: 1,
      pageSize: 10,
      totalPages: 1,
    });

    renderWithProviders(<BookingsListPage />, '/bookings?status=REPLACEMENT_REQUESTED');

    await waitFor(() => {
      expect(screen.getAllByText('Cancelled Customer').length).toBeGreaterThan(0);
      expect(screen.getAllByText('Mixed Case Cancelled Customer').length).toBeGreaterThan(0);
      expect(screen.getAllByText('Pending Customer').length).toBeGreaterThan(0);
    });

    // Only the single pending row renders Process Replacement (1 in desktop table, 1 in mobile cards if present; desktop shows 1)
    const processButtons = screen.getAllByRole('button', { name: /Process Replacement/i });
    expect(processButtons).toHaveLength(1);

    // BookingDetailModal also hides Process Replacement when replacement status is Cancelled
    renderWithProviders(
      <BookingDetailModal
        booking={staleBookingWithCancelledRepl}
        isOpen={true}
        onClose={vi.fn()}
        onOpenReplacement={vi.fn()}
      />
    );
    expect(screen.queryByTestId('quick-action-replacement')).not.toBeInTheDocument();

    // BookingDetailModal still shows Process Replacement for valid pending request
    renderWithProviders(
      <BookingDetailModal
        booking={activePendingRow}
        isOpen={true}
        onClose={vi.fn()}
        onOpenReplacement={vi.fn()}
      />
    );
    expect(screen.getByTestId('quick-action-replacement')).toBeInTheDocument();
  });

  it('displays Cancelled status in read-only mode and hides Reject/Accept buttons even when replacement status is mixed-case Cancelled', async () => {
    const mixedCaseBooking = makeBooking({
      status: 'REPLACEMENT_REQUESTED',
      replacement: {
        id: '01a11ef9-494c-734d-baa1-2b5d0942385d',
        bookingId: '01a11ef9-23f7-721c-9469-11b11aac0abb',
        status: 'Cancelled' as ReplacementStatus,
        reasonCode: 'OTHER',
        reason: 'Worker often late',
        requestedAt: '2026-10-09T04:43:36.140Z',
        priorWorkerId: 'W-100',
        priorWorkerName: 'Lakshmi Devi',
      },
    });

    const candidatesSpy = vi.spyOn(bookingRepository, 'getReplacementCandidates').mockResolvedValue([]);

    renderWithProviders(
      <ReplacementFulfillmentModal
        booking={mixedCaseBooking}
        isOpen={true}
        onClose={vi.fn()}
      />
    );

    expect(screen.getByText('Cancelled')).toBeInTheDocument();
    expect(screen.getByText(/Replacement Request Cancelled/i)).toBeInTheDocument();
    expect(screen.queryByText('Replacement Review')).not.toBeInTheDocument();
    expect(screen.queryByRole('button', { name: /Reject Request/i })).not.toBeInTheDocument();
    expect(screen.queryByRole('button', { name: /Accept & Proceed to Rematch/i })).not.toBeInTheDocument();
    expect(candidatesSpy).not.toHaveBeenCalled();
  });

  it('switches to Cancelled read-only mode when stale UI prop says REQUESTED but backend returns CANCELLED', async () => {
    const stalePendingBooking = makeBooking({
      status: 'REPLACEMENT_REQUESTED',
      replacement: {
        id: '01a11ef9-494c-734d-baa1-2b5d0942385d',
        bookingId: '01a11ef9-23f7-721c-9469-11b11aac0abb',
        status: 'REQUESTED',
        reasonCode: 'OTHER',
        reason: 'Worker often late',
        requestedAt: '2026-10-09T04:43:36.140Z',
      },
    });

    vi.spyOn(bookingRepository as Required<IBookingRepository>, 'getReplacementRequest').mockResolvedValue({
      id: '01a11ef9-494c-734d-baa1-2b5d0942385d',
      bookingId: '01a11ef9-23f7-721c-9469-11b11aac0abb',
      status: 'CANCELLED',
      reasonCode: 'OTHER',
      reason: 'Worker often late',
    });

    renderWithProviders(
      <ReplacementFulfillmentModal
        booking={stalePendingBooking}
        isOpen={true}
        onClose={vi.fn()}
      />
    );

    await waitFor(() => {
      expect(screen.getByText('Cancelled')).toBeInTheDocument();
      expect(screen.getByText(/Replacement Request Cancelled/i)).toBeInTheDocument();
    });

    expect(screen.queryByText('Replacement Review')).not.toBeInTheDocument();
    expect(screen.queryByRole('button', { name: /Reject Request/i })).not.toBeInTheDocument();
    expect(screen.queryByRole('button', { name: /Accept & Proceed to Rematch/i })).not.toBeInTheDocument();
  });

  it('prevents decision handlers from triggering approve or reject mutations when backend state is Cancelled', async () => {
    const user = userEvent.setup();
    const stalePendingBooking = makeBooking({
      status: 'REPLACEMENT_REQUESTED',
      replacement: {
        id: '01a11ef9-494c-734d-baa1-2b5d0942385d',
        bookingId: '01a11ef9-23f7-721c-9469-11b11aac0abb',
        status: 'REQUESTED',
        reasonCode: 'OTHER',
        reason: 'Worker often late',
      },
    });

    // Simulate race/stale state: initial fetch returns REQUESTED, then request is cancelled before user clicks
    const getReqSpy = vi
      .spyOn(bookingRepository as Required<IBookingRepository>, 'getReplacementRequest')
      .mockResolvedValueOnce({
        id: '01a11ef9-494c-734d-baa1-2b5d0942385d',
        bookingId: '01a11ef9-23f7-721c-9469-11b11aac0abb',
        status: 'REQUESTED',
      })
      .mockResolvedValue({
        id: '01a11ef9-494c-734d-baa1-2b5d0942385d',
        bookingId: '01a11ef9-23f7-721c-9469-11b11aac0abb',
        status: 'CANCELLED',
      });

    const approveSpy = vi.spyOn(bookingRepository, 'approveReplacement').mockResolvedValue();
    const rejectSpy = vi.spyOn(bookingRepository, 'rejectReplacement').mockResolvedValue();
    vi.spyOn(bookingRepository, 'getReplacementCandidates').mockResolvedValue([]);

    renderWithProviders(
      <ReplacementFulfillmentModal
        booking={stalePendingBooking}
        isOpen={true}
        onClose={vi.fn()}
      />
    );

    const acceptBtn = await screen.findByRole('button', { name: /Accept & Proceed to Rematch/i });
    await user.click(acceptBtn);

    await waitFor(() => {
      expect(getReqSpy.mock.calls.length).toBeGreaterThanOrEqual(2);
      expect(screen.getByText('Cancelled')).toBeInTheDocument();
      expect(screen.getByRole('alert')).toHaveTextContent(/cancelled/i);
    });

    expect(approveSpy).not.toHaveBeenCalled();
    expect(rejectSpy).not.toHaveBeenCalled();
    expect(screen.queryByRole('button', { name: /Reject Request/i })).not.toBeInTheDocument();
    expect(screen.queryByRole('button', { name: /Accept & Proceed to Rematch/i })).not.toBeInTheDocument();
  });

  it('blocks RealBookingRepository mutation APIs for cancelled replacement requests and preserves pending processing', async () => {
    const repo = new RealBookingRepository();
    const postSpy = vi.spyOn(httpClient, 'post').mockResolvedValue({ data: {} } as never);

    vi.spyOn(httpClient, 'get').mockImplementation(async (url: string) => {
      if (url.includes('/admin/replacement-requests/REP-CANCELLED')) {
        return {
          data: {
            id: 'REP-CANCELLED',
            bookingId: '01a11ef9-23f7-721c-9469-11b11aac0abb',
            status: 'Cancelled',
          },
        } as never;
      }
      if (url === '/admin/replacement-requests') {
        return {
          data: {
            data: [
              {
                id: 'REP-CANCELLED',
                bookingId: '01a11ef9-23f7-721c-9469-11b11aac0abb',
                status: 'CANCELLED',
              },
            ],
          },
        } as never;
      }
      return { data: {} } as never;
    });

    await expect(repo.approveReplacement('REP-CANCELLED', 'Try approve')).rejects.toThrow(ConflictError);
    await expect(repo.rejectReplacement('REP-CANCELLED', 'Try reject')).rejects.toThrow(ConflictError);
    await expect(repo.selectReplacementWorker('REP-CANCELLED', 'W-999')).rejects.toThrow(ConflictError);
    await expect(repo.processReplacement('01a11ef9-23f7-721c-9469-11b11aac0abb', 'W-999', 'Try process')).rejects.toThrow(ConflictError);

    expect(postSpy).not.toHaveBeenCalled();
  });

  it('retains full processing for valid pending replacement requests', async () => {
    const user = userEvent.setup();
    const pendingBooking = makeBooking({
      id: 'BK-VALID-PENDING',
      status: 'REPLACEMENT_REQUESTED',
      replacement: {
        id: 'REP-VALID-PENDING',
        bookingId: 'BK-VALID-PENDING',
        status: 'REQUESTED',
        reasonCode: 'WORK_QUALITY',
        reason: 'Quality mismatch',
        requestedAt: '2026-10-09T04:43:36.140Z',
        priorWorkerId: 'W-100',
        priorWorkerName: 'Lakshmi Devi',
      },
    });

    vi.spyOn(bookingRepository as Required<IBookingRepository>, 'getReplacementRequest').mockResolvedValue({
      id: 'REP-VALID-PENDING',
      bookingId: 'BK-VALID-PENDING',
      status: 'REQUESTED',
      reasonCode: 'WORK_QUALITY',
      reason: 'Quality mismatch',
    });
    vi.spyOn(bookingRepository, 'getReplacementCandidates').mockResolvedValue([
      {
        workerId: 'W-200',
        workerName: 'Sunita Devi',
        category: 'House Maid',
        experienceYears: 5,
        experienceMonths: 60,
        locality: 'HITEC City',
        isFullyVerified: true,
        languages: ['Hindi', 'Telugu'],
      },
    ]);
    const approveSpy = vi.spyOn(bookingRepository, 'approveReplacement').mockResolvedValue();

    renderWithProviders(
      <ReplacementFulfillmentModal
        booking={pendingBooking}
        isOpen={true}
        onClose={vi.fn()}
      />
    );

    expect(await screen.findByText('Replacement Review')).toBeInTheDocument();
    expect(screen.getByRole('button', { name: /Reject Request/i })).toBeEnabled();
    const acceptBtn = screen.getByRole('button', { name: /Accept & Proceed to Rematch/i });
    expect(acceptBtn).toBeEnabled();

    await user.click(acceptBtn);

    await waitFor(() => {
      expect(approveSpy).toHaveBeenCalledWith(
        'REP-VALID-PENDING',
        expect.stringContaining('verified and approved')
      );
      expect(screen.getByText(/Eligibility Approved/i)).toBeInTheDocument();
    });
  });
});
