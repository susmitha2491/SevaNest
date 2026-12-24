import { describe, it, expect, vi, beforeEach } from 'vitest';
import { render, screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import React from 'react';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { MemoryRouter } from 'react-router-dom';
import { BookingDetailModal } from '../features/bookings/presentation/BookingDetailModal';
import { BookingsListPage } from '../features/bookings/presentation/BookingsListPage';
import {
  RealBookingRepository,
  bookingRepository,
  clearBookingDetailCache,
  clearBookingRegistryCaches,
} from '../features/bookings/data/bookingRepository';
import { customerRepository } from '../features/customers/data/customerRepository';
import { workerRepository } from '../features/workers/data/workerRepository';
import { matchesBookingSearch } from '../features/bookings/domain/localitySearch';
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

describe('Booking Management — Complete Audit & Data Integrity Regressions', () => {
  beforeEach(() => {
    vi.restoreAllMocks();
    clearBookingDetailCache();
    clearBookingRegistryCaches();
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
          PERMISSIONS.ATTENDANCE_VIEW,
          PERMISSIONS.ATTENDANCE_MANAGE,
          PERMISSIONS.PAYMENTS_VIEW,
        ],
      },
      isAuthenticated: true,
      isLoading: false,
    });
  });

  it('hides zero-count tab badges, omits fabricated defaults, and renders authentic unavailable labels when backend omits fields', async () => {
    const minimalBooking: BookingDetail = {
      id: 'bk-audit-empty-1',
      customerId: 'cust-audit-1',
      customerName: 'Prakash Rao',
      customerPhoneMasked: '+91 98480 11223',
      customerLocality: 'Madhapur',
      serviceCategory: 'Driver',
      engagement: 'SHIFT',
      engagementType: 'SHIFT',
      availableFrom: '06:00',
      availableTo: '14:00',
      timingShift: '06:00 - 14:00',
      salaryBudgetMax: 0,
      status: 'REQUESTED',
      createdAt: '2026-12-01T04:30:00.000Z',
      platformFeePaid: false,
      platformFeeAmount: 0,
      internalNotes: [],
    };

    vi.spyOn(bookingRepository, 'getBookingHistory').mockResolvedValue({
      timeline: [],
      interviews: [],
      replacementChain: [
        {
          bookingId: 'bk-audit-empty-1',
          position: 1,
          status: 'NEW_REQUEST',
          replacesBookingId: null,
          current: true,
        },
      ],
      payments: [],
      auditLogs: [],
      communications: [],
    });
    vi.spyOn(customerRepository, 'getCustomerById').mockResolvedValue(null);
    vi.spyOn(workerRepository, 'getWorkerById').mockResolvedValue(null);

    const { container } = renderWithProviders(
      <BookingDetailModal booking={minimalBooking} isOpen={true} onClose={vi.fn()} />
    );

    await waitFor(() => {
      expect(screen.getByText('Not Available')).toBeInTheDocument();
    });

    // Zero-count tab badges must be hidden (only non-zero counts shown)
    const tablist = screen.getByRole('tablist', { name: /Booking Workspace Section Tabs/i });
    expect(within(tablist).queryByText('0')).not.toBeInTheDocument();

    // Fabricated strings must never appear
    expect(screen.queryByText(/12-Month Agreement/i)).not.toBeInTheDocument();
    expect(screen.queryByText(/Standard Rate Band/i)).not.toBeInTheDocument();
    expect(screen.queryByText(/Immediate Placement/i)).not.toBeInTheDocument();
    expect(screen.getByText(/Contract Period/i).closest('div')).toBeInTheDocument();
    expect(screen.getAllByText('Not Provided').length).toBeGreaterThan(0);

    // Timeline has 0 backend events -> shows empty state and never invents USR-CUST-INLINE / STAFF-OPS-AUTO
    await userEvent.click(screen.getByRole('tab', { name: /Booking Timeline/i }));
    expect(await screen.findByText(/No timeline events recorded for this booking\./i)).toBeInTheDocument();
    expect(container.textContent).not.toContain('USR-CUST-INLINE');
    expect(container.textContent).not.toContain('STAFF-OPS-AUTO');

    // Customer dossier must not fabricate KYC VERIFIED or Hyderabad suffix or totalBookings=1 when unavailable
    await userEvent.click(screen.getByRole('tab', { name: /Customer Details/i }));
    expect(await screen.findByText(/Verification Status Unavailable/i)).toBeInTheDocument();
    expect(screen.getByText(/Account Status Unavailable/i)).toBeInTheDocument();
    expect(screen.queryByText(/KYC VERIFIED/i)).not.toBeInTheDocument();
    expect(screen.queryByText(/Total Service Placements/i)).not.toBeInTheDocument();
  });

  it('excludes FAILED payments from collected platform charges, shows IST timestamps, and distinguishes interview types', async () => {
    const activeBooking: BookingDetail = {
      id: 'bk-audit-fin-2',
      customerId: 'cust-audit-2',
      customerName: 'Lakshmi Devi',
      customerPhoneMasked: '+91 90000 12345',
      customerLocality: 'Kondapur',
      serviceCategory: 'Elderly Care Helper',
      engagement: 'LIVE_IN',
      engagementType: 'LIVE_IN',
      availableFrom: '00:00',
      availableTo: '23:59',
      timingShift: '00:00 - 23:59',
      salaryBudgetMax: 24000,
      budgetPeriod: 'MONTH',
      assignedWorkerId: 'wrk-audit-2',
      assignedWorkerName: 'Sarala Kumari',
      workerVerified: false,
      status: 'INTERVIEW_SCHEDULED',
      createdAt: '2026-12-05T05:00:00.000Z',
      workerRespondedAt: '2026-12-05T06:30:00.000Z',
      respondBy: '2026-12-05T09:00:00.000Z',
      platformFeePaid: false,
      platformFeeAmount: 0,
      internalNotes: [],
    };

    vi.spyOn(bookingRepository, 'getBookingHistory').mockResolvedValue({
      timeline: [
        {
          from: null,
          to: 'NEW_REQUEST',
          by: 'CUSTOMER',
          note: null,
          at: '2026-12-05T05:00:00.000Z',
          actorUserId: 'cust-audit-2',
        },
        {
          from: 'NEW_REQUEST',
          to: 'INTERVIEW_TRIAL_SCHEDULED',
          by: 'ADMIN',
          note: 'Scheduled live-in interview',
          at: '2026-12-05T05:30:00.000Z',
          actorUserId: 'STAFF-SUPER-01',
        },
      ],
      interviews: [
        {
          id: 'intv-1',
          type: 'INTERVIEW',
          status: 'REQUESTED',
          preferredAt: '2026-12-06T04:30:00.000Z',
          scheduledAt: '2026-12-06T05:30:00.000Z',
          requestedBy: 'CUSTOMER',
        },
      ],
      replacementChain: [],
      payments: [
        {
          id: 'pay-failed-only',
          bookingId: 'bk-audit-fin-2',
          status: 'FAILED',
          amountMinor: 4900,
          amountINR: 49,
          currency: 'INR',
          receiptNumber: null,
          paidAt: null,
          paymentMethod: 'netbanking',
          gatewayReference: 'pay_failed_ref',
          failureReason: 'Declined by issuer',
          feeCode: 'BOOKING_FEE',
          createdAt: '2026-12-05T05:05:00.000Z',
        },
      ],
      auditLogs: [],
      communications: [],
    });

    vi.spyOn(workerRepository, 'getWorkerById').mockResolvedValue({
      id: 'wrk-audit-2',
      name: 'Sarala Kumari',
      category: 'Elderly Care Helper',
      categories: ['Elderly Care Helper', 'Patient Care'],
      skills: ['Mobility Support', 'Meal Prep'],
      experienceYears: 4,
      experienceMonths: 48,
      ratingAverage: 4.8,
      totalReviews: 12,
      locality: 'Kondapur',
      isFullyVerified: false,
      verificationStatus: 'PENDING',
      status: 'ACTIVE',
      serviceRadiusKm: 10,
      languages: ['Telugu', 'Hindi'],
      bio: 'Caregiver',
      verification: {
        phoneOtpVerified: true,
        identityProofStatus: 'VERIFIED',
        addressProofStatus: 'PENDING',
        criminalRecordStatus: 'REJECTED',
        skillProofStatus: 'NOT_APPLICABLE',
        referenceCheckStatus: 'VERIFIED',
      },
      activeEngagementsCount: 0,
      completedBookingsCount: 2,
      replacementsIncurred: 0,
      recentEngagements: [],
      internalNotes: [],
    });

    renderWithProviders(
      <BookingDetailModal booking={activeBooking} isOpen={true} onClose={vi.fn()} />
    );

    // Failed payment must NOT be counted as collected revenue (must stay ₹0.00 & Payment Failed)
    await waitFor(() => {
      expect(screen.getAllByText(/Payment Failed/i).length).toBeGreaterThan(0);
    });
    expect(screen.getAllByText('₹0.00').length).toBeGreaterThan(0);
    expect(screen.queryByText('₹49.00')).not.toBeInTheDocument();
    expect(screen.getByRole('tab', { name: /Booking Timeline/i })).toHaveTextContent('2');
    expect(screen.getByRole('tab', { name: /Interviews & Trials/i })).toHaveTextContent('1');
    expect(screen.getByRole('tab', { name: /Payments & Fees/i })).toHaveTextContent('1');

    // Assigned Worker tab reflects REAL verification check statuses (NOT hardcoded green ticks)
    await userEvent.click(screen.getByRole('tab', { name: /Assigned Worker/i }));
    expect(await screen.findByText('✓ Aadhaar')).toBeInTheDocument();
    expect(screen.getByText('Police Verification: REJECTED')).toBeInTheDocument();
    expect(screen.getByText('Address Check: PENDING')).toBeInTheDocument();
    expect(screen.getByText(/Skills: Mobility Support, Meal Prep/i)).toBeInTheDocument();
    // Worker timestamps formatted in IST instead of raw Z strings
    expect(screen.getByText(/Responded: 05 Dec 2026, 12:00 PM IST/i)).toBeInTheDocument();

    // Interviews & Trials shows authentic type INTERVIEW (not fallback TRIAL) + IST times
    await userEvent.click(screen.getByRole('tab', { name: /Interviews & Trials/i }));
    const formatEl = await screen.findByText(/Format:/i);
    expect(formatEl.closest('div')).toHaveTextContent('INTERVIEW');
    expect(screen.getByText(/06 Dec 2026, 11:00 AM IST/i)).toBeInTheDocument();

    // Payments & Fees ledger renders Fee Type and Failure Diagnostics accurately
    await userEvent.click(screen.getByRole('tab', { name: /Payments & Fees/i }));
    expect(await screen.findByText('BOOKING FEE')).toBeInTheDocument();
    expect(screen.getByText('Declined by issuer')).toBeInTheDocument();
  });

  it('resolves RealBookingRepository amountPaidMinor, null timeline entries, and BookingsListPage workerId/mobile search & refresh', async () => {
    const repo = new RealBookingRepository();
    vi.spyOn(httpClient, 'get').mockImplementation(async (url) => {
      if (url === '/admin/bookings/bk-real-hist-1') {
        return {
          data: {
            id: 'bk-real-hist-1',
            status: 'CONFIRMED',
            category: { id: 'c1', code: 'COOK', name: 'Cook' },
            area: { id: 'a1', code: 'MADHAPUR', name: 'Madhapur' },
            engagement: 'PART_TIME',
            availableFrom: '07:00',
            availableTo: '10:00',
            amountPaidMinor: 4900,
            timeline: [
              { from: null, to: 'NEW_REQUEST', by: 'CUSTOMER', note: null, at: '2026-12-10T04:00:00.000Z', actorUserId: null },
            ],
          },
        } as unknown as Awaited<ReturnType<typeof httpClient.get>>;
      }
      if (url === '/admin/payments') {
        return {
          data: {
            data: [
              {
                id: 'pay-1',
                bookingId: 'bk-real-hist-1',
                amountMinor: 4900,
                currency: 'INR',
                createdAt: '2026-12-10T04:05:00.000Z',
              },
            ],
          },
        } as unknown as Awaited<ReturnType<typeof httpClient.get>>;
      }
      return { data: { data: [] } } as unknown as Awaited<ReturnType<typeof httpClient.get>>;
    });

    const booking = await repo.getBookingById('bk-real-hist-1');
    expect(booking?.platformFeeAmount).toBe(49);
    expect(booking?.platformFeePaid).toBe(true);

    const history = await repo.getBookingHistory('bk-real-hist-1');
    expect(history.timeline[0].note).toBeNull();
    expect(history.timeline[0].actorUserId).toBeNull();
    expect(history.payments?.[0].status).toBe('UNKNOWN');
    expect(history.payments?.[0].paidAt).toBeNull();

    // Search supports customer mobile & worker ID without unrelated false positives
    const row: BookingDetail = {
      id: 'bk-search-1',
      customerId: 'cust-xyz-77',
      customerName: 'Arjun Reddy',
      customerPhoneMasked: '+91 98765 43210',
      customerPhone: '+91 98765 43210',
      customerLocality: 'Madhapur',
      serviceCategory: 'Cook',
      engagement: 'PART_TIME',
      engagementType: 'PART_TIME',
      timingShift: '07:00 - 10:00',
      salaryBudgetMax: 10000,
      assignedWorkerId: 'wrk-uuid-9911',
      status: 'CANCELLED',
      cancelReason: 'Customer relocated out of city',
      createdAt: '2026-12-10T04:00:00.000Z',
      platformFeePaid: true,
      platformFeeAmount: 49,
      internalNotes: [],
    };
    expect(matchesBookingSearch(row, 'wrk-uuid-9911')).toBe(true);
    expect(matchesBookingSearch(row, '9876543210')).toBe(true);
    expect(matchesBookingSearch(row, 'cust-xyz-77')).toBe(true);
    expect(matchesBookingSearch(row, '00000')).toBe(false);

    // BookingsListPage shows Assigned Worker + ID (not Unassigned / Needs Match) when workerId exists without name, plus cancellation reason
    vi.spyOn(bookingRepository, 'getBookings').mockResolvedValue({
      items: [row],
      totalCount: 1,
      page: 1,
      pageSize: 10,
      totalPages: 1,
    });

    renderWithProviders(<BookingsListPage />);
    expect(await screen.findByText('bk-search-1')).toBeInTheDocument();
    expect(screen.getByText('wrk-uuid-9911')).toBeInTheDocument();
    expect(screen.queryByText(/Unassigned \/ Needs Match/i)).not.toBeInTheDocument();
    expect(screen.getByText(/Reason: Customer relocated out of city/i)).toBeInTheDocument();
  });
});
