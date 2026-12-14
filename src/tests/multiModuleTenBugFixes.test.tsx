import React from 'react';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { MemoryRouter, Route, Routes } from 'react-router-dom';
import { useAuthStore } from '../core/auth/authStore';
import { PERMISSIONS } from '../core/rbac/permissions';
import { httpClient } from '../core/api/httpClient';
import { AppShell } from '../app/layouts/AppShell';
import { BookingDetailModal } from '../features/bookings/presentation/BookingDetailModal';
import { BookingDetail } from '../features/bookings/domain/types';
import { bookingRepository } from '../features/bookings/data/bookingRepository';
import { WorkersListPage } from '../features/workers/presentation/WorkersListPage';
import { RealWorkerRepository, workerRepository } from '../features/workers/data/workerRepository';
import { clearVerificationQueueCache } from '../features/verification/data/verificationQueueClient';
import { RatingsReviewsPage } from '../features/ratings/presentation/RatingsReviewsPage';
import { RealRatingRepository, ratingRepository } from '../features/ratings/data/ratingRepository';
import { PaymentsListPage } from '../features/payments/presentation/PaymentsListPage';
import { paymentRepository } from '../features/payments/data/paymentRepository';
import { AttendanceLogsPage } from '../features/attendance/presentation/AttendanceLogsPage';
import { CorrectAttendanceModal } from '../features/attendance/presentation/AttendanceModals';
import {
  formatBookingReference,
  formatWorkerReference,
} from '../features/attendance/utils/attendanceHelpers';
import { ReportsDashboardPage } from '../features/reports/presentation/ReportsDashboardPage';
import {
  clearReportEnrichmentCache,
  enrichReportWithBackendRecords,
} from '../features/reports/data/reportDetailEnricher';
import { reportRepository } from '../features/reports/data/reportRepository';
import { ReportItem } from '../features/reports/domain/types';

function renderWithProviders(ui: React.ReactElement, initialEntry = '/') {
  const queryClient = new QueryClient({
    defaultOptions: {
      queries: { retry: false, gcTime: 0 },
      mutations: { retry: false },
    },
  });

  return render(
    <QueryClientProvider client={queryClient}>
      <MemoryRouter initialEntries={[initialEntry]}>{ui}</MemoryRouter>
    </QueryClientProvider>
  );
}

function setSuperAdminSession() {
  useAuthStore.setState({
    user: {
      id: 'ADMIN-SUPER-01',
      name: 'Super Admin',
      email: 'sevanest@admin.in',
      role: 'SUPER_ADMIN',
      permissions: Object.values(PERMISSIONS),
    },
    accessToken: 'test-access-token',
    refreshToken: 'test-refresh-token',
    isAuthenticated: true,
    isInitialized: true,
    isRestoring: false,
  });
}

describe('Multi-Module Ten Bug Fixes Regression Suite', () => {
  beforeEach(() => {
    vi.restoreAllMocks();
    clearVerificationQueueCache();
    clearReportEnrichmentCache();
    setSuperAdminSession();
  });

  describe('Issue 2 — Booking Details Attendance Dialog & Context Retention', () => {
    const sampleBooking: BookingDetail = {
      id: '01a1b051-a194-77eb-b7ed-69c1f3a7134d',
      customerId: 'CUST-1',
      customerUserId: 'USR-CUST-1',
      customerName: 'Kavitha Ramachandran',
      customerPhoneMasked: '+91 98*** **345',
      customerPhone: '+91 98480 12345',
      customerEmail: 'kavitha@example.com',
      customerLocality: 'Banjara Hills',
      serviceCategory: 'Elderly Care Helper',
      engagementType: 'FULL_TIME_LIVE_IN',
      timingShift: '24x7 Assistance',
      salaryBudgetMax: 24000,
      assignedWorkerId: '01a11ef1-8007-7060-b86a-cf7685323be7',
      assignedWorkerName: 'Shabana Begum',
      assignedWorkerPhoneMasked: '+91 99*** **321',
      status: 'SERVICE_ACTIVE',
      createdAt: '2026-10-15T09:30:00.000Z',
      serviceStartDate: '2026-10-18',
      platformFeePaid: true,
      platformFeeAmount: 1999,
      internalNotes: [],
    };

    it('keeps BookingDetailModal open, retains booking/customer/worker context, and handles cancel/save cleanly', async () => {
      const user = userEvent.setup();
      const onCloseSpy = vi.fn();

      vi.spyOn(bookingRepository, 'getBookingHistory').mockResolvedValue({
        interviews: [],
        replacementChain: [],
        payments: [],
        timeline: [],
        communications: [],
      });
      vi.spyOn(
        bookingRepository as Required<typeof bookingRepository>,
        'getBookingAttendance'
      ).mockResolvedValue([]);
      vi.spyOn(
        bookingRepository as Required<typeof bookingRepository>,
        'getBookingAttendanceSummary'
      ).mockResolvedValue(null);
      const recordSpy = vi
        .spyOn(bookingRepository as Required<typeof bookingRepository>, 'recordBookingAttendance')
        .mockResolvedValueOnce();

      renderWithProviders(
        <BookingDetailModal booking={sampleBooking} isOpen={true} onClose={onCloseSpy} />
      );

      await user.click(screen.getByTestId('workspace-tab-attendance'));
      const recordBtn = await screen.findByTestId('booking-record-attendance-btn');
      await user.click(recordBtn);

      // Parent popup remains open and does NOT call onClose
      expect(onCloseSpy).not.toHaveBeenCalled();
      expect(screen.getByTestId('booking-detail-modal')).toBeInTheDocument();

      // Context strip displays parent booking, customer, and worker
      const contextBar = screen.getByTestId('booking-attendance-context');
      expect(within(contextBar).getByText(formatBookingReference(sampleBooking.id))).toBeInTheDocument();
      expect(within(contextBar).getByText('Kavitha Ramachandran')).toBeInTheDocument();
      expect(within(contextBar).getByText('Shabana Begum')).toBeInTheDocument();

      // Cannot open duplicate form while open
      expect(screen.queryByTestId('booking-record-attendance-btn')).not.toBeInTheDocument();

      // Cancel closes only the entry form and keeps parent dialog open
      await user.click(screen.getByRole('button', { name: /^Cancel$/i }));
      expect(onCloseSpy).not.toHaveBeenCalled();
      expect(screen.getByTestId('booking-detail-modal')).toBeInTheDocument();
      expect(screen.queryByTestId('booking-attendance-form')).not.toBeInTheDocument();

      // Reopen, save attendance, and verify parent dialog stays open
      await user.click(screen.getByTestId('booking-record-attendance-btn'));
      await user.click(screen.getByRole('button', { name: /Save Attendance/i }));

      await waitFor(() => {
        expect(recordSpy).toHaveBeenCalledTimes(1);
      });
      expect(onCloseSpy).not.toHaveBeenCalled();
      expect(screen.getByTestId('booking-detail-modal')).toBeInTheDocument();
    });
  });

  describe('Issue 3 — Worker Management Active Tab Pagination & Consistency', () => {
    it('loads full verified active workers across pages, shows 10 items on page 1, and keeps Next enabled', async () => {
      const user = userEvent.setup();
      const repo = new RealWorkerRepository();

      const verifiedWorkers = Array.from({ length: 12 }, (_, idx) => ({
        id: `WRK-ACTIVE-${idx + 1}`,
        name: `Active Worker ${String(idx + 1).padStart(2, '0')}`,
        mobile: `+91980000${String(idx + 10).padStart(4, '0')}`,
        onboardingStatus: 'SUBMITTED',
        applicationStatus: 'ACTIVE',
        verificationLevel: 'VERIFIED',
        isFullyVerified: true,
        accountStatus: 'ACTIVE',
        signedOffAt: '2026-10-01T00:00:00.000Z',
        activatedAt: '2026-10-02T00:00:00.000Z',
        categories: ['House Maid'],
        areas: ['HITEC City'],
        createdAt: `2026-10-${String(20 - idx).padStart(2, '0')}T10:00:00.000Z`,
      }));

      // Include non-active rows returned by backend verified=true endpoint so repo filters cleanly
      const backendRows = [
        ...verifiedWorkers.slice(0, 6),
        {
          id: 'WRK-UNDER-REV',
          name: 'Still Under Review',
          mobile: '+919800009901',
          onboardingStatus: 'SUBMITTED',
          applicationStatus: 'UNDER_REVIEW',
          verificationLevel: 'IN_PROGRESS',
          isFullyVerified: false,
          accountStatus: 'ACTIVE',
        },
        ...verifiedWorkers.slice(6),
      ];

      vi.spyOn(httpClient, 'get').mockImplementation(async (url, config) => {
        if (url === '/admin/verification/queue') {
          return { data: { data: [], meta: { total: 0 } } } as never;
        }
        if (url === '/admin/workers') {
          const verifiedFlag = (config?.params as Record<string, unknown> | undefined)?.verified;
          if (verifiedFlag === true) {
            return {
              data: {
                data: backendRows,
                meta: { page: 1, limit: 100, total: backendRows.length },
              },
            } as never;
          }
          return {
            data: {
              data: backendRows.slice(0, 10),
              meta: { page: 1, limit: 10, total: backendRows.length },
            },
          } as never;
        }
        return { data: { data: [] } } as never;
      });

      vi.spyOn(workerRepository, 'getWorkersPage').mockImplementation((filter, p, lim) =>
        repo.getWorkersPage(filter, p, lim)
      );

      renderWithProviders(<WorkersListPage />);

      const activeTab = await screen.findByRole('button', { name: /^Active$/i });
      await user.click(activeTab);

      await waitFor(() => {
        expect(screen.getByText(/Showing 1–10 of 12 workers \| Page 1 of 2/i)).toBeInTheDocument();
      });

      const nextBtn = screen.getByRole('button', { name: /Next page/i });
      expect(nextBtn).not.toBeDisabled();

      await user.click(nextBtn);
      await waitFor(() => {
        expect(screen.getByText(/Showing 11–12 of 12 workers \| Page 2 of 2/i)).toBeInTheDocument();
      });
    });
  });

  describe('Issues 4 & 8 — Ratings Worker Name Pagination, Rating Tags & Formatted Booking Ref', () => {
    it('resolves Shabana Begum across worker page 2, formats rating tags, and formats booking UUID cleanly', async () => {
      const user = userEvent.setup();
      const WORKER_SHABANA = '01a11ef1-8007-7060-b86a-cf7685323be7';
      const BOOKING_UUID = '01a23a2d-43fd-77bc-bac5-26abe1580595';
      const RATING_ID = '01a23a30-0000-7000-8000-000000000001';

      const repo = new RealRatingRepository();
      vi.spyOn(httpClient, 'get').mockImplementation(async (url, config) => {
        if (url === '/admin/workers') {
          const p = Number((config?.params as Record<string, unknown> | undefined)?.page || 1);
          if (p === 1) {
            return {
              data: {
                data: [{ id: 'WRK-OTHER-1', name: 'Asha Kumari' }],
                meta: { page: 1, limit: 100, total: 170 },
              },
            } as never;
          }
          if (p === 2) {
            return {
              data: {
                data: [{ id: WORKER_SHABANA, name: 'Shabana Begum' }],
                meta: { page: 2, limit: 100, total: 170 },
              },
            } as never;
          }
          return { data: { data: [] } } as never;
        }
        if (url === '/admin/customers') {
          return {
            data: {
              data: [{ id: 'CUST-9', userId: 'USR-CUST-9', name: 'Meera Nair' }],
              meta: { page: 1, limit: 100, total: 1 },
            },
          } as never;
        }
        if (url === '/admin/rating-tags') {
          return {
            data: [
              { code: 'PUNCTUAL', label: 'Punctual' },
              { code: 'POLITE', label: 'Polite' },
              { code: 'SKILLED', label: 'Skilled' },
              { code: 'CLEAN_WORK', label: 'Clean work' },
              { code: 'TRUSTWORTHY', label: 'Trustworthy' },
            ],
          } as never;
        }
        const ratingRow = {
          id: RATING_ID,
          bookingId: BOOKING_UUID,
          workerId: WORKER_SHABANA,
          customerUserId: 'USR-CUST-9',
          score: 5,
          review: 'Excellent punctual service.',
          tags: ['CLEAN_WORK', 'PUNCTUAL', 'POLITE', 'SKILLED', 'TRUSTWORTHY'],
          status: 'VISIBLE',
          createdAt: '2026-12-08T10:00:00.000Z',
        };
        if (url === '/admin/ratings') {
          return { data: { data: [ratingRow], meta: { page: 1, limit: 100, total: 1 } } } as never;
        }
        if (url === `/admin/ratings/${RATING_ID}`) {
          return { data: { data: ratingRow } } as never;
        }
        if (url === `/admin/ratings/workers/${WORKER_SHABANA}/summary`) {
          return { data: { data: { count: 1, average: 5, scaleMax: 5 } } } as never;
        }
        return { data: {} } as never;
      });

      vi.spyOn(ratingRepository, 'getRatings').mockImplementation((f) => repo.getRatings(f));
      vi.spyOn(ratingRepository, 'getRatingById').mockImplementation((id) => repo.getRatingById(id));
      vi.spyOn(ratingRepository, 'getWorkerRatingSummary').mockImplementation((w) =>
        repo.getWorkerRatingSummary(w)
      );
      vi.spyOn(
        ratingRepository as Required<typeof ratingRepository>,
        'getRatingTags'
      ).mockImplementation(() => repo.getRatingTags());

      renderWithProviders(<RatingsReviewsPage />);

      // Primary Worker column shows Shabana Begum, not raw UUID
      expect(await screen.findByText('Shabana Begum')).toBeInTheDocument();
      expect(screen.queryByText(WORKER_SHABANA)).not.toBeInTheDocument();

      // Table Booking Ref shows formatted BK- ref, not raw UUID prefix
      const formattedRef = formatBookingReference(BOOKING_UUID);
      expect(screen.getByText(formattedRef)).toBeInTheDocument();
      expect(screen.queryByText('01a23a2d-43f')).not.toBeInTheDocument();

      // Open Details modal and verify readable tags + formatted booking ref
      await user.click(screen.getByRole('button', { name: /^View$/i }));
      const dialog = await screen.findByRole('dialog');
      expect(await within(dialog).findByText('Clean work')).toBeInTheDocument();
      expect(within(dialog).getByText('Punctual')).toBeInTheDocument();
      expect(within(dialog).getByText('Polite')).toBeInTheDocument();
      expect(within(dialog).getByText('Skilled')).toBeInTheDocument();
      expect(within(dialog).getByText('Trustworthy')).toBeInTheDocument();
      expect(within(dialog).queryByText('CLEAN_WORK')).not.toBeInTheDocument();
      expect(within(dialog).getByText(formattedRef)).toBeInTheDocument();
      expect(within(dialog).queryByText(BOOKING_UUID)).not.toBeInTheDocument();
    });
  });

  describe('Issue 5 — Accessible Horizontal Table Containers Without Action Clipping', () => {
    it('renders keyboard-scrollable table-responsive-container wrappers across Attendance, Ratings, Payments, and Reports', async () => {
      const user = userEvent.setup();

      vi.spyOn(
        bookingRepository as Required<typeof bookingRepository>,
        'getAllAttendanceOverview'
      ).mockResolvedValue({
        entries: [],
        bookings: [],
        isComplete: true,
        failedBookingsCount: 0,
      });
      vi.spyOn(ratingRepository, 'getRatings').mockResolvedValue({
        items: [],
        total: 0,
        page: 1,
        limit: 15,
        totalPages: 1,
        overview: {
          total: 0,
          visible: 0,
          hidden: 0,
          averageScore: null,
          isCompleteDataset: true,
          distribution: [5, 4, 3, 2, 1].map((s) => ({ score: s, count: 0 })),
        },
      });
      vi.spyOn(paymentRepository, 'getTransactions').mockResolvedValue({
        items: [
          {
            id: 'TXN-1',
            bookingId: '01a1b051-a194-77eb-b7ed-69c1f3a7134d',
            bookingRef: 'BK-F3A7134D',
            customerId: 'CUST-1',
            customerName: 'Rohan Rao',
            customerPhoneMasked: '+91 98*** **101',
            serviceCategory: 'House Maid',
            feeType: 'BOOKING_FEE',
            feeDescription: 'Booking fee',
            gatewayRef: 'GW-REF-1',
            amountINR: 499,
            paymentMethod: 'UPI',
            status: 'SUCCEEDED',
            timestamp: '2026-12-01T10:00:00.000Z',
            createdAt: '2026-12-01T10:00:00.000Z',
            breakdown: {
              baseAmount: 423,
              gstAmount: 76,
              platformCommission: 423,
            },
          },
        ],
        totalCount: 1,
        page: 1,
        pageSize: 15,
        totalPages: 1,
        totalGrossCollectionsINR: 499,
      });
      vi.spyOn(paymentRepository, 'getFeeRecords').mockResolvedValue([
        {
          code: 'BOOKING_FEE',
          kind: 'BOOKING',
          amountMinor: 49900,
          currency: 'INR',
          amountINR: 499,
          isActive: true,
          updatedAt: '2026-12-01T10:00:00.000Z',
        },
      ]);
      vi.spyOn(reportRepository, 'getReports').mockResolvedValue([
        {
          id: 'new-customers',
          requirement: 'FR-RPT-001',
          name: 'New Customer Acquisition by Period & Locality',
          category: 'Growth',
          description: 'Customer accounts created per day/week/month.',
          cadence: 'Periodic',
          metricsSummary: [],
          previewColumns: [],
          previewRows: [],
        },
      ]);

      const { unmount: unmountAtt } = renderWithProviders(<AttendanceLogsPage />);
      const attRegion = await screen.findByRole('region', {
        name: /Attendance records scrollable table/i,
      });
      expect(attRegion).toHaveClass('table-responsive-container');
      expect(attRegion).toHaveAttribute('tabindex', '0');
      unmountAtt();

      const { unmount: unmountRat } = renderWithProviders(<RatingsReviewsPage />);
      const ratRegion = await screen.findByRole('region', {
        name: /Ratings and reviews scrollable table/i,
      });
      expect(ratRegion).toHaveClass('table-responsive-container');
      expect(ratRegion).toHaveAttribute('tabindex', '0');
      unmountRat();

      const { unmount: unmountPay } = renderWithProviders(<PaymentsListPage />);
      const payRegion = await screen.findByRole('region', {
        name: /Payment transactions scrollable table/i,
      });
      expect(payRegion).toHaveClass('table-responsive-container');
      expect(payRegion).toHaveAttribute('tabindex', '0');
      await user.click(screen.getByRole('button', { name: /Fee Records & Revenue Streams/i }));
      const feeRegion = await screen.findByRole('region', {
        name: /Fee records scrollable table/i,
      });
      expect(feeRegion).toHaveClass('table-responsive-container');
      unmountPay();

      renderWithProviders(<ReportsDashboardPage />);
      const repRegion = await screen.findByRole('region', {
        name: /Reports catalog scrollable table/i,
      });
      expect(repRegion).toHaveClass('table-responsive-container');
      expect(repRegion).toHaveAttribute('tabindex', '0');
    });
  });

  describe('Issues 6 & 7 — Attendance Worker Reference Prefix & No-Op PRESENT → PRESENT Guard', () => {
    it('formats Worker IDs with WRK- instead of BK- while preserving BK- for bookings', async () => {
      const WORKER_UUID = '01a11ef1-8007-7060-b86a-cf7685323be7';
      const BOOKING_UUID = '01a1b051-a194-77eb-b7ed-69c1f3a7134d';

      expect(formatWorkerReference(WORKER_UUID)).toBe('WRK-85323BE7');
      expect(formatWorkerReference('WRK-101')).toBe('WRK-101');
      expect(formatBookingReference(BOOKING_UUID)).toBe('BK-F3A7134D');

      vi.spyOn(
        bookingRepository as Required<typeof bookingRepository>,
        'getAllAttendanceOverview'
      ).mockResolvedValue({
        entries: [
          {
            id: 'ATT-1',
            bookingId: BOOKING_UUID,
            workerId: WORKER_UUID,
            date: '2026-12-10',
            status: 'PRESENT',
            markedByRole: 'ADMIN',
          },
        ],
        bookings: [
          {
            id: BOOKING_UUID,
            customerId: 'CUST-1',
            customerName: 'Shah',
            customerPhoneMasked: '+91 98*** **101',
            customerLocality: 'HITEC City',
            serviceCategory: 'House Maid',
            engagementType: 'FULL_TIME_LIVE_OUT',
            timingShift: '09:00 - 17:00',
            salaryBudgetMax: 12000,
            status: 'SERVICE_ACTIVE',
            assignedWorkerId: WORKER_UUID,
            assignedWorkerName: 'Shabana Begum',
            createdAt: '2026-10-01T09:00:00.000Z',
            platformFeePaid: true,
            platformFeeAmount: 499,
            internalNotes: [],
          },
        ],
        isComplete: true,
        failedBookingsCount: 0,
      });

      renderWithProviders(<AttendanceLogsPage />);
      expect((await screen.findAllByText('ID: WRK-85323BE7')).length).toBeGreaterThan(0);
      expect(screen.queryByText('ID: BK-85323BE7')).not.toBeInTheDocument();
      expect(screen.getAllByText('BK-F3A7134D').length).toBeGreaterThan(0);
    });

    it('prevents CorrectAttendanceModal from defaulting to PRESENT or allowing PRESENT → PRESENT submission', async () => {
      const user = userEvent.setup();
      const onSubmitSpy = vi.fn();

      render(
        <CorrectAttendanceModal
          entry={{
            id: 'ATT-1',
            bookingId: '01a1b051-a194-77eb-b7ed-69c1f3a7134d',
            workerId: '01a11ef1-8007-7060-b86a-cf7685323be7',
            date: '2026-12-10',
            status: 'PRESENT',
            markedByRole: 'ADMIN',
          }}
          isSubmitting={false}
          serverError={null}
          onSubmit={onSubmitSpy}
          onClose={vi.fn()}
        />
      );

      const selectEl = screen.getByLabelText(/Proposed Attendance Status/i) as React.ElementRef<'select'>;
      expect(selectEl.value).toBe('');
      expect(screen.getByText(/Select new status/i)).toBeInTheDocument();

      const presentOpt = within(selectEl).getByRole('option', {
        name: /Present \(Current\)/i,
      }) as React.ElementRef<'option'>;
      expect(presentOpt.disabled).toBe(true);

      // Even if reason + note + checkbox are filled, submitting without selecting a different status blocks
      fireEvent.change(screen.getByLabelText(/Operational Note/i), {
        target: { value: 'Updated note only' },
      });
      fireEvent.change(screen.getByLabelText(/Correction Reason/i), {
        target: { value: 'Checking status validation' },
      });
      await user.click(screen.getByRole('checkbox'));
      await user.click(screen.getByRole('button', { name: /Save Correction/i }));

      expect(await screen.findByRole('alert')).toHaveTextContent(
        /Update the attendance status or note before saving a correction/i
      );
      expect(onSubmitSpy).not.toHaveBeenCalled();

      // Selecting LATE allows valid submission
      fireEvent.change(selectEl, { target: { value: 'LATE' } });
      await user.click(screen.getByRole('button', { name: /Save Correction/i }));

      await waitFor(() => {
        expect(onSubmitSpy).toHaveBeenCalledWith({
          status: 'LATE',
          note: 'Updated note only',
          reason: 'Checking status validation',
        });
      });
    });
  });

  describe('Issues 9, 10 & 11 — Reports Reconciliation & Super Admin Role Isolation', () => {
    it('reconciles FR-RPT-001 summary OTP count vs Customer Directory profile count without exposing endpoints', async () => {
      vi.spyOn(httpClient, 'get').mockImplementation(async (url) => {
        if (url === '/admin/customers') {
          const rows = Array.from({ length: 68 }, (_, i) => ({
            id: `CUST-${i + 1}`,
            name: `Customer ${i + 1}`,
            mobile: `+9198000${String(10000 + i)}`,
            accountStatus: 'ACTIVE',
            verificationStatus: 'VERIFIED',
            createdAt: '2026-10-15T10:00:00.000Z',
          }));
          return { data: { data: rows, meta: { page: 1, limit: 100, total: 68 } } } as never;
        }
        return { data: { data: {} } } as never;
      });

      const baseReport: ReportItem = {
        id: 'new-customers',
        requirement: 'FR-RPT-001',
        name: 'New Customer Acquisition by Period & Locality',
        category: 'Growth',
        description: 'Customer accounts created per day/week/month (first OTP verification).',
        cadence: 'Periodic',
        metricsSummary: [{ label: 'Total New Customers', value: 73 }],
        previewColumns: ['Period', 'New Customers'],
        previewRows: [
          { Period: '2026-09', 'New Customers': 20 },
          { Period: '2026-10', 'New Customers': 41 },
          { Period: '2026-11', 'New Customers': 12 },
        ],
      };

      const enriched = await enrichReportWithBackendRecords(
        'new-customers',
        baseReport,
        '2026-09-01',
        '2026-12-14'
      );

      expect(enriched.detailDataset?.title).toBe('Customer Registrations');
      expect(enriched.detailDataset?.rows).toHaveLength(68);
      expect(enriched.detailDataset?.subtitle).toContain('68 directory profiles for 73 OTP accounts');
      expect(enriched.detailDataset?.subtitle).toContain('5 OTP-verified accounts without completed customer profile');
      expect(enriched.detailDataset?.subtitle).not.toContain('/admin/');
    });

    it('excludes FAILED/unpaid payment attempts from FR-RPT-010 Detailed Records so count matches Tabular Dataset (19)', async () => {
      vi.spyOn(httpClient, 'get').mockImplementation(async (url) => {
        if (url === '/admin/payments') {
          const paid = Array.from({ length: 19 }, (_, i) => ({
            id: `PAY-OK-${i + 1}`,
            bookingId: `BK-${i + 1}`,
            feeCode: 'BOOKING_FEE',
            amountMinor: 49900,
            status: i < 10 ? 'SUCCEEDED' : i < 13 ? 'REFUNDED' : 'REFUND_PENDING',
            paidAt: '2026-10-15T10:00:00.000Z',
            createdAt: '2026-10-15T09:59:00.000Z',
          }));
          const failed = Array.from({ length: 5 }, (_, i) => ({
            id: `PAY-FAIL-${i + 1}`,
            bookingId: `BK-F-${i + 1}`,
            feeCode: 'BOOKING_FEE',
            amountMinor: 49900,
            status: 'FAILED',
            paidAt: null,
            createdAt: '2026-10-15T10:00:00.000Z',
          }));
          return { data: { data: [...paid, ...failed], meta: { page: 1, limit: 100, total: 24 } } } as never;
        }
        if (url === '/admin/customers' || url === '/admin/bookings') {
          return { data: { data: [], meta: { page: 1, limit: 100, total: 0 } } } as never;
        }
        return { data: { data: {} } } as never;
      });

      const basePaymentReport: ReportItem = {
        id: 'payment-collections',
        requirement: 'FR-RPT-010',
        name: 'Payment Collections & Fee Realization',
        category: 'Finance',
        description: 'Payments that were paid in the period.',
        cadence: 'Periodic',
        metricsSummary: [{ label: 'Payments Collected', value: 19 }],
        previewColumns: ['Period', 'Fee Classification', 'Payments Count'],
        previewRows: [
          { Period: '2026-09', 'Fee Classification': 'BOOKING_FEE', 'Payments Count': 7 },
          { Period: '2026-10', 'Fee Classification': 'BOOKING_FEE', 'Payments Count': 9 },
          { Period: '2026-11', 'Fee Classification': 'BOOKING_FEE', 'Payments Count': 3 },
        ],
      };

      const enriched = await enrichReportWithBackendRecords(
        'payment-collections',
        basePaymentReport,
        '2026-09-01',
        '2026-12-14'
      );

      expect(enriched.detailDataset?.title).toBe('Payment Transactions');
      expect(enriched.detailDataset?.rows).toHaveLength(19);
      expect(enriched.detailDataset?.rows.every((r) => r['Payment Status'] !== 'FAILED')).toBe(true);
      expect(enriched.detailDataset?.subtitle).toContain('19 paid/settled transactions');
      expect(enriched.detailDataset?.subtitle).toContain('5 failed or unpaid attempts excluded');
    });

    it('preserves Super Admin role & Verification/Audit Trail navigation across FR-RPT-001 -> Back to Reports', async () => {
      const user = userEvent.setup();
      const reportCatalogItem: ReportItem = {
        id: 'new-customers',
        requirement: 'FR-RPT-001',
        name: 'New Customer Acquisition by Period & Locality',
        category: 'Growth',
        description: 'Customer accounts created per day/week/month.',
        cadence: 'Periodic',
        metricsSummary: [{ label: 'Total New Customers', value: 73 }],
        previewColumns: ['Period', 'Count'],
        previewRows: [{ Period: '2026-10', Count: 41 }],
        supportedFilters: { dateRange: true, interval: true, minRatings: false },
      };

      vi.spyOn(reportRepository, 'getReports').mockResolvedValue([reportCatalogItem]);
      vi.spyOn(reportRepository, 'getReportById').mockResolvedValue({
        ...reportCatalogItem,
        detailDataset: {
          title: 'Customer Registrations',
          subtitle: '68 directory profiles for 73 OTP accounts',
          columns: ['Customer ID', 'Customer Name'],
          rows: [{ 'Customer ID': 'CUST-1', 'Customer Name': 'Priya' }],
        },
      });

      render(
        <QueryClientProvider
          client={
            new QueryClient({
              defaultOptions: { queries: { retry: false, gcTime: 0 } },
            })
          }
        >
          <MemoryRouter initialEntries={['/reports']}>
            <Routes>
              <Route path="/" element={<AppShell />}>
                <Route path="reports" element={<ReportsDashboardPage />} />
              </Route>
            </Routes>
          </MemoryRouter>
        </QueryClientProvider>
      );

      expect(screen.getByTestId('header-user-role')).toHaveTextContent('Super Admin');
      expect(screen.getByRole('link', { name: /Verification/i })).toBeInTheDocument();
      expect(screen.getByRole('link', { name: /Audit Trail/i })).toBeInTheDocument();

      await user.click(await screen.findByTestId('view-report-new-customers'));
      expect(await screen.findByText(/68 directory profiles for 73 OTP accounts/i)).toBeInTheDocument();

      await user.click(screen.getByRole('button', { name: /Back to Reports/i }));
      expect(await screen.findByTestId('view-report-new-customers')).toBeInTheDocument();

      expect(screen.getByTestId('header-user-role')).toHaveTextContent('Super Admin');
      expect(screen.getByTestId('sidebar-user-role')).toHaveTextContent('Super Admin');
      expect(screen.getByRole('link', { name: /Verification/i })).toBeInTheDocument();
      expect(screen.getByRole('link', { name: /Audit Trail/i })).toBeInTheDocument();
    });

    it('isolates BroadcastChannel session updates so an Operations Admin tab cannot overwrite an active Super Admin session', async () => {
      const posted: Array<(event: { data?: unknown }) => void> = [];
      class MockBroadcastChannel {
        onmessage?: (event: { data?: unknown }) => void;
        constructor() {
          posted.push((evt) => this.onmessage?.(evt));
        }
        postMessage() {}
      }
      vi.stubGlobal('BroadcastChannel', MockBroadcastChannel);
      vi.resetModules();

      const { useAuthStore: freshStore } = await import('../core/auth/authStore');
      await import('../core/auth/tokenRefreshCoordinator');

      freshStore.getState().setSession(
        {
          id: 'ADMIN-SUPER-01',
          name: 'Super Admin',
          email: 'sevanest@admin.in',
          role: 'SUPER_ADMIN',
          permissions: Object.values(PERMISSIONS),
        },
        'super-token',
        'super-refresh'
      );

      // Simulate BroadcastChannel REFRESH_SUCCESS from another browser tab logged in as Operations Admin
      for (const listener of posted) {
        listener({
          data: {
            type: 'REFRESH_SUCCESS',
            accessToken: 'ops-token',
            refreshToken: 'ops-refresh',
            user: {
              id: 'ADMIN-OPS-02',
              name: 'Operations Admin',
              email: 'operations.manager@sevanest.example.com',
              role: 'OPERATIONS_ADMIN',
              permissions: [PERMISSIONS.REPORTS_VIEW],
            },
          },
        });
      }

      const state = freshStore.getState();
      expect(state.user?.role).toBe('SUPER_ADMIN');
      expect(state.user?.id).toBe('ADMIN-SUPER-01');
      expect(state.accessToken).toBe('super-token');

      vi.unstubAllGlobals();
    });
  });
});
