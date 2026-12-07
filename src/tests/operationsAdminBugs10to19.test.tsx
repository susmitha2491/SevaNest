import { beforeEach, describe, expect, it, vi } from 'vitest';
import { fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import React from 'react';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { MemoryRouter } from 'react-router-dom';
import { useAuthStore } from '../core/auth/authStore';
import { PERMISSIONS } from '../core/rbac/permissions';
import { httpClient } from '../core/api/httpClient';
import { formatDateIST } from '../shared/formatters/dateTime';
import {
  formatAttendanceTimestamp,
  getAttendanceUpdateDelayDays,
  hasAuditedCorrection,
  isDelayedCorrection,
} from '../features/attendance/utils/attendanceHelpers';
import { AttendanceLogsPage } from '../features/attendance/presentation/AttendanceLogsPage';
import {
  bookingRepository,
  RealBookingRepository,
} from '../features/bookings/data/bookingRepository';
import { BookingAttendanceEntry, BookingDetail } from '../features/bookings/domain/types';
import {
  configurationRepository,
  RealConfigurationRepository,
} from '../features/configuration/data/configurationRepository';
import { ConfigurationMastersPage } from '../features/configuration/presentation/ConfigurationMastersPage';
import {
  verificationRepository,
  VerificationRepositoryImpl,
} from '../features/verification/data/verificationRepository';
import {
  evaluateWorkerRejectionAvailability,
  formatWorkerRejectionError,
  WORKER_REJECTION_NO_CHECKS_MESSAGE,
} from '../features/verification/domain/verificationWorkflow';
import { WorkerDetailModal } from '../features/workers/presentation/WorkerDetailModal';
import { workerRepository } from '../features/workers/data/workerRepository';
import { OperationalAlertsPage } from '../features/dashboard/presentation/OperationalAlertsPage';
import {
  canResolveOperationalAlert,
  isSupportAlert,
} from '../features/dashboard/utils/alertPermissions';
import { dashboardRepository } from '../features/dashboard/data/dashboardRepository';
import { SupportTicketsPage } from '../features/support/presentation/SupportTicketsPage';
import { TicketDetailModal } from '../features/support/presentation/TicketDetailModal';
import { SupportTicketDetail } from '../features/support/domain/types';
import { BookingsListPage } from '../features/bookings/presentation/BookingsListPage';
import { CandidateMatchingModal } from '../features/bookings/presentation/CandidateMatchingModal';
import { CustomersListPage } from '../features/customers/presentation/CustomersListPage';
import { CustomerDetailModal } from '../features/customers/presentation/CustomerDetailModal';
import { customerRepository } from '../features/customers/data/customerRepository';

function renderWithProviders(ui: React.ReactElement, initialRoute: string = '/') {
  const queryClient = new QueryClient({
    defaultOptions: {
      queries: { retry: false, gcTime: 0 },
      mutations: { retry: false },
    },
  });

  return render(
    <QueryClientProvider client={queryClient}>
      <MemoryRouter initialEntries={[initialRoute]}>{ui}</MemoryRouter>
    </QueryClientProvider>
  );
}

describe('Operations Admin Sheet Bugs (BUG-10 to BUG-19)', () => {
  beforeEach(() => {
    vi.restoreAllMocks();
    useAuthStore.getState().setSession(
      {
        id: 'ops-admin-1',
        name: 'Operations Admin',
        email: 'ops@sevanest.example.com',
        role: 'OPERATIONS_ADMIN',
        permissions: [
          PERMISSIONS.DASHBOARD_VIEW,
          PERMISSIONS.BOOKINGS_VIEW,
          PERMISSIONS.BOOKINGS_MANAGE,
          PERMISSIONS.WORKER_VIEW,
          PERMISSIONS.WORKERS_VIEW,
          PERMISSIONS.WORKERS_MANAGE,
          PERMISSIONS.WORKER_MANAGE,
          PERMISSIONS.CUSTOMER_VIEW,
          PERMISSIONS.CUSTOMERS_VIEW,
          PERMISSIONS.ATTENDANCE_VIEW,
          PERMISSIONS.ATTENDANCE_MANAGE,
          PERMISSIONS.ALERT_VIEW,
          PERMISSIONS.ALERT_MANAGE,
          PERMISSIONS.NOTIFICATION_MANAGE,
          PERMISSIONS.SUPPORT_VIEW,
        ],
      },
      'token-ops'
    );
  });

  // BUG-10: Check-In / Check-Out Timestamps
  describe('BUG-10: Attendance Check-In / Check-Out Timestamps', () => {
    it('formatAttendanceTimestamp parses ISO strings, 24-hr time, and already formatted time', () => {
      expect(formatAttendanceTimestamp(null)).toBe('Not captured');
      expect(formatAttendanceTimestamp(undefined)).toBe('Not captured');
      expect(formatAttendanceTimestamp('')).toBe('Not captured');
      expect(formatAttendanceTimestamp('—')).toBe('Not captured');

      // Time strings
      expect(formatAttendanceTimestamp('09:00:00')).toBe('09:00 AM');
      expect(formatAttendanceTimestamp('09:30')).toBe('09:30 AM');
      expect(formatAttendanceTimestamp('18:00:00')).toBe('06:00 PM');
      expect(formatAttendanceTimestamp('13:45')).toBe('01:45 PM');
      expect(formatAttendanceTimestamp('09:00 AM')).toBe('09:00 AM');

      // ISO string (converted to IST)
      const isoFormatted = formatAttendanceTimestamp('2026-10-10T09:30:00.000Z');
      expect(isoFormatted).not.toBe('—');
      expect(isoFormatted).not.toBe('Not captured');
      expect(isoFormatted).toMatch(/(AM|PM)/i);
    });

    it('renders captured timestamps in table for PRESENT and LATE attendance records', async () => {
      const mockEntries: BookingAttendanceEntry[] = [
        {
          id: 'att-1',
          bookingId: '01a11ef8-6593-7737-a1f2-95764ebbf14d',
          workerId: 'W-101',
          date: '2026-11-20',
          status: 'PRESENT',
          checkInTime: '09:00:00',
          checkOutTime: '17:00:00',
          note: null,
          markedByRole: 'WORKER',
          updatedAt: '2026-11-20T17:05:00.000Z',
        },
        {
          id: 'att-2',
          bookingId: '01a11ef8-6593-7737-a1f2-95764ebbf14d',
          workerId: 'W-101',
          date: '2026-11-21',
          status: 'LATE',
          checkInTime: '09:45:00',
          checkOutTime: '17:30:00',
          note: 'Delayed transit',
          markedByRole: 'WORKER',
          updatedAt: '2026-11-21T17:35:00.000Z',
        },
      ];

      vi.spyOn(bookingRepository as Required<typeof bookingRepository>, 'getAllAttendanceOverview').mockResolvedValue({
        entries: mockEntries,
        bookings: [
          {
            id: '01a11ef8-6593-7737-a1f2-95764ebbf14d',
            customerId: 'CUST-1',
            customerName: 'Ananya Rao',
            customerPhoneMasked: '+91 98*** **111',
            customerLocality: 'Madhapur',
            serviceCategory: 'House Maid',
            engagementType: 'FULL_TIME_LIVE_OUT',
            timingShift: '09:00 - 17:00',
            salaryBudgetMax: 12000,
            status: 'SERVICE_ACTIVE',
            assignedWorkerId: 'W-101',
            assignedWorkerName: 'Lakshmi Devi',
            createdAt: '2026-10-01T09:00:00.000Z',
            serviceStartDate: '2026-10-10',
            platformFeePaid: true,
            platformFeeAmount: 499,
            internalNotes: [],
          },
        ],
        isComplete: true,
        failedBookingsCount: 0,
      });

      renderWithProviders(<AttendanceLogsPage />, '/attendance');

      expect(await screen.findByText('09:00 AM')).toBeInTheDocument();
      expect(screen.getByText('05:00 PM')).toBeInTheDocument();
      expect(screen.getByText('09:45 AM')).toBeInTheDocument();
      expect(screen.getByText('05:30 PM')).toBeInTheDocument();
    });
  });

  // BUG-11: Attendance Summary Cards
  describe('BUG-11: Attendance Summary Cards account for all statuses', () => {
    it('displays 5 summary cards, omits Exceptions card, includes EXCEPTION in Total Recorded, and supports EXCEPTION filtering', async () => {
      const mockEntries: BookingAttendanceEntry[] = [
        { id: '1', bookingId: 'b-1', workerId: 'w-1', date: '2026-11-01', status: 'PRESENT' },
        { id: '2', bookingId: 'b-1', workerId: 'w-1', date: '2026-11-02', status: 'LATE' },
        { id: '3', bookingId: 'b-1', workerId: 'w-1', date: '2026-11-03', status: 'ABSENT' },
        { id: '4', bookingId: 'b-1', workerId: 'w-1', date: '2026-11-04', status: 'LEAVE' },
        { id: '5', bookingId: 'b-1', workerId: 'w-1', date: '2026-11-05', status: 'EXCEPTION' },
      ];

      vi.spyOn(bookingRepository as Required<typeof bookingRepository>, 'getAllAttendanceOverview').mockResolvedValue({
        entries: mockEntries,
        bookings: [],
        isComplete: true,
        failedBookingsCount: 0,
      });

      renderWithProviders(<AttendanceLogsPage />, '/attendance');

      const summarySection = await screen.findByLabelText('Attendance summary');
      expect(await within(summarySection).findByText('5')).toBeInTheDocument();
      expect(within(summarySection).getByText('Total Recorded')).toBeInTheDocument();
      expect(within(summarySection).getByText('Present')).toBeInTheDocument();
      expect(within(summarySection).getByText('Late')).toBeInTheDocument();
      expect(within(summarySection).getByText('Absent')).toBeInTheDocument();
      expect(within(summarySection).getByText('Leave')).toBeInTheDocument();
      expect(within(summarySection).queryByText('Exceptions')).not.toBeInTheDocument();

      // Verify EXCEPTION records remain supported in status filtering and table rows
      const statusSelect = screen.getByRole('combobox', { name: 'Filter by attendance status' });
      fireEvent.change(statusSelect, { target: { value: 'EXCEPTION' } });

      await waitFor(() => {
        expect(screen.getByText(formatDateIST('2026-11-05'))).toBeInTheDocument();
        expect(screen.queryByText(formatDateIST('2026-11-01'))).not.toBeInTheDocument();
      });
    });
  });

  // BUG-12: Delayed Attendance Record
  describe('BUG-12: Delayed Attendance Record Updated Over a Month Later', () => {
    it('detects delayed correction and flags with Audited Correction badge', async () => {
      const delayedEntry: BookingAttendanceEntry = {
        id: 'att-delayed-1',
        bookingId: '01a11ef8-6593-7737-a1f2-95764ebbf14d',
        workerId: 'W-101',
        date: '2026-10-10',
        status: 'PRESENT',
        markedByRole: 'ADMIN',
        updatedAt: '2026-11-22T10:00:00.000Z',
        history: [
          {
            id: 'h-1',
            previousStatus: 'ABSENT',
            newStatus: 'PRESENT',
            reason: 'Delayed timesheet submission approved by Admin',
            actorKind: 'ADMIN',
            changedAt: '2026-11-22T10:00:00.000Z',
          },
        ],
      };

      expect(isDelayedCorrection(delayedEntry)).toBe(true);

      vi.spyOn(bookingRepository as Required<typeof bookingRepository>, 'getAllAttendanceOverview').mockResolvedValue({
        entries: [delayedEntry],
        bookings: [
          {
            id: '01a11ef8-6593-7737-a1f2-95764ebbf14d',
            customerId: 'CUST-1',
            customerName: 'Ananya Rao',
            customerPhoneMasked: '+91 98*** **111',
            customerLocality: 'Madhapur',
            serviceCategory: 'House Maid',
            engagementType: 'FULL_TIME_LIVE_OUT',
            timingShift: '09:00 - 17:00',
            salaryBudgetMax: 12000,
            status: 'SERVICE_ACTIVE',
            assignedWorkerId: 'W-101',
            assignedWorkerName: 'Lakshmi Devi',
            createdAt: '2026-10-01T09:00:00.000Z',
            serviceStartDate: '2026-10-10',
            platformFeePaid: true,
            platformFeeAmount: 499,
            internalNotes: [],
          },
        ],
        isComplete: true,
        failedBookingsCount: 0,
      });

      renderWithProviders(<AttendanceLogsPage />, '/attendance');

      expect(await screen.findByText('Audited Correction')).toBeInTheDocument();
      expect(await screen.findByText('Updated +43 days after service')).toBeInTheDocument();
    });

    it('calculates 43 days for 2026-10-10 service date and 2026-11-22 updatedAt', () => {
      expect(
        getAttendanceUpdateDelayDays({
          date: '2026-10-10',
          updatedAt: '2026-11-22T10:00:00.000Z',
        })
      ).toBe(43);
    });

    it('shows factual delay indicator when updated after service date even with empty history, without classifying as Audited Correction', async () => {
      const delayedNoHistory: BookingAttendanceEntry = {
        id: 'att-delayed-no-hist',
        bookingId: '01a11ef8-6593-7737-a1f2-95764ebbf14d',
        workerId: 'W-101',
        date: '2026-10-10',
        status: 'PRESENT',
        markedByRole: 'ADMIN',
        updatedAt: '2026-11-22T10:00:00.000Z',
        history: [],
      };

      expect(hasAuditedCorrection(delayedNoHistory)).toBe(false);
      expect(getAttendanceUpdateDelayDays(delayedNoHistory)).toBe(43);

      vi.spyOn(bookingRepository as Required<typeof bookingRepository>, 'getAllAttendanceOverview').mockResolvedValue({
        entries: [delayedNoHistory],
        bookings: [
          {
            id: '01a11ef8-6593-7737-a1f2-95764ebbf14d',
            customerId: 'CUST-1',
            customerName: 'Ananya Rao',
            customerPhoneMasked: '+91 98*** **111',
            customerLocality: 'Madhapur',
            serviceCategory: 'House Maid',
            engagementType: 'FULL_TIME_LIVE_OUT',
            timingShift: '09:00 - 17:00',
            salaryBudgetMax: 12000,
            status: 'SERVICE_ACTIVE',
            assignedWorkerId: 'W-101',
            assignedWorkerName: 'Lakshmi Devi',
            createdAt: '2026-10-01T09:00:00.000Z',
            serviceStartDate: '2026-10-10',
            platformFeePaid: true,
            platformFeeAmount: 499,
            internalNotes: [],
          },
        ],
        isComplete: true,
        failedBookingsCount: 0,
      });

      renderWithProviders(<AttendanceLogsPage />, '/attendance');

      expect(await screen.findByText('Updated +43 days after service')).toBeInTheDocument();
      expect(screen.queryByText('Audited Correction')).not.toBeInTheDocument();
    });

    it('returns null and renders no delayed-update indicator for same-day, missing, invalid, or inconsistent timestamps', async () => {
      expect(getAttendanceUpdateDelayDays({ date: '2026-10-10', updatedAt: '2026-10-10T18:00:00.000Z' })).toBeNull();
      expect(getAttendanceUpdateDelayDays({ date: '2026-10-10', updatedAt: undefined })).toBeNull();
      expect(getAttendanceUpdateDelayDays({ date: '2026-10-10', updatedAt: 'invalid-date' })).toBeNull();
      expect(getAttendanceUpdateDelayDays({ date: '2026-10-10', updatedAt: '2026-10-09T10:00:00.000Z' })).toBeNull();

      const sameDayEntry: BookingAttendanceEntry = {
        id: 'att-same-day',
        bookingId: '01a11ef8-6593-7737-a1f2-95764ebbf14d',
        workerId: 'W-101',
        date: '2026-10-10',
        status: 'PRESENT',
        markedByRole: 'ADMIN',
        updatedAt: '2026-10-10T17:00:00.000Z',
        history: [],
      };

      vi.spyOn(bookingRepository as Required<typeof bookingRepository>, 'getAllAttendanceOverview').mockResolvedValue({
        entries: [sameDayEntry],
        bookings: [
          {
            id: '01a11ef8-6593-7737-a1f2-95764ebbf14d',
            customerId: 'CUST-1',
            customerName: 'Ananya Rao',
            customerPhoneMasked: '+91 98*** **111',
            customerLocality: 'Madhapur',
            serviceCategory: 'House Maid',
            engagementType: 'FULL_TIME_LIVE_OUT',
            timingShift: '09:00 - 17:00',
            salaryBudgetMax: 12000,
            status: 'SERVICE_ACTIVE',
            assignedWorkerId: 'W-101',
            assignedWorkerName: 'Lakshmi Devi',
            createdAt: '2026-10-01T09:00:00.000Z',
            serviceStartDate: '2026-10-10',
            platformFeePaid: true,
            platformFeeAmount: 499,
            internalNotes: [],
          },
        ],
        isComplete: true,
        failedBookingsCount: 0,
      });

      renderWithProviders(<AttendanceLogsPage />, '/attendance');
      await screen.findAllByText('Ananya Rao');
      expect(screen.queryByText(/after service/i)).not.toBeInTheDocument();
    });

    it('respects UTC/IST calendar-day boundary (18:29:59Z is same IST day, 18:30:00Z is +1 IST day)', () => {
      // 2026-10-10T18:29:59Z == 2026-10-10 23:59:59 IST -> same day (null)
      expect(
        getAttendanceUpdateDelayDays({
          date: '2026-10-10',
          updatedAt: '2026-10-10T18:29:59.000Z',
        })
      ).toBeNull();
      // 2026-10-10T18:30:00Z == 2026-10-11 00:00:00 IST -> +1 day
      expect(
        getAttendanceUpdateDelayDays({
          date: '2026-10-10',
          updatedAt: '2026-10-10T18:30:00.000Z',
        })
      ).toBe(1);
    });
  });

  // BUG-13: Notification Templates Channel Filtering
  describe('BUG-13: Notification Templates Filtered by Selected Channel', () => {
    it('filters notification templates across ALL, FCM_PUSH (including PUSH alias), SMS, and WHATSAPP when switching channels', async () => {
      const mockTemplates = [
        {
          id: 'TMPL-1',
          channel: 'FCM_PUSH' as const,
          eventTrigger: 'BOOKING_CONFIRMED',
          titleTemplate: 'Booking Confirmed Push',
          bodyTemplate: 'Your booking has been confirmed.',
          allowedPlaceholders: ['customer_name'],
          status: 'ACTIVE' as const,
        },
        {
          id: 'TMPL-1B',
          channel: 'PUSH' as const,
          eventTrigger: 'TRIAL_SCHEDULED',
          titleTemplate: 'Trial Scheduled Alias Push',
          bodyTemplate: 'Your trial is scheduled.',
          allowedPlaceholders: ['customer_name'],
          status: 'ACTIVE' as const,
        },
        {
          id: 'TMPL-2',
          channel: 'SMS' as const,
          eventTrigger: 'BOOKING_CONFIRMED',
          titleTemplate: 'Booking Confirmed SMS',
          bodyTemplate: 'Your booking OTP is {otp}.',
          allowedPlaceholders: ['otp'],
          status: 'ACTIVE' as const,
        },
        {
          id: 'TMPL-3',
          channel: 'WHATSAPP' as const,
          eventTrigger: 'WORKER_ARRIVED',
          titleTemplate: 'Worker Arrived WhatsApp',
          bodyTemplate: 'Worker has arrived at your address.',
          allowedPlaceholders: ['worker_name'],
          status: 'ACTIVE' as const,
        },
      ];

      // Return unfiltered list to mirror a backend that ignores channel param, verifying UI filtering too
      vi.spyOn(configurationRepository, 'getNotificationTemplates').mockResolvedValue(mockTemplates);

      const user = userEvent.setup();
      renderWithProviders(<ConfigurationMastersPage />, '/configuration?tab=templates');

      expect(await screen.findByText('System Notification Templates Registry')).toBeInTheDocument();

      // Default ALL displays templates from every channel
      expect(await screen.findByText('Booking Confirmed Push')).toBeInTheDocument();
      expect(screen.getByText('Trial Scheduled Alias Push')).toBeInTheDocument();
      expect(screen.getByText('Booking Confirmed SMS')).toBeInTheDocument();
      expect(screen.getByText('Worker Arrived WhatsApp')).toBeInTheDocument();

      // Click FCM_PUSH: includes FCM_PUSH and PUSH alias only
      await user.click(screen.getByRole('button', { name: /^FCM_PUSH$/i }));
      await waitFor(() => {
        expect(screen.getByText('Booking Confirmed Push')).toBeInTheDocument();
        expect(screen.getByText('Trial Scheduled Alias Push')).toBeInTheDocument();
        expect(screen.queryByText('Booking Confirmed SMS')).not.toBeInTheDocument();
        expect(screen.queryByText('Worker Arrived WhatsApp')).not.toBeInTheDocument();
      });

      // Click SMS: only SMS
      await user.click(screen.getByRole('button', { name: /^SMS$/i }));
      await waitFor(() => {
        expect(screen.getByText('Booking Confirmed SMS')).toBeInTheDocument();
        expect(screen.queryByText('Booking Confirmed Push')).not.toBeInTheDocument();
        expect(screen.queryByText('Worker Arrived WhatsApp')).not.toBeInTheDocument();
      });

      // Click WHATSAPP: only WHATSAPP
      await user.click(screen.getByRole('button', { name: /^WHATSAPP$/i }));
      await waitFor(() => {
        expect(screen.getByText('Worker Arrived WhatsApp')).toBeInTheDocument();
        expect(screen.queryByText('Booking Confirmed SMS')).not.toBeInTheDocument();
        expect(screen.queryByText('Booking Confirmed Push')).not.toBeInTheDocument();
      });

      // Switch back to ALL: all channels restored
      await user.click(screen.getByRole('button', { name: /^ALL$/i }));
      await waitFor(() => {
        expect(screen.getByText('Booking Confirmed Push')).toBeInTheDocument();
        expect(screen.getByText('Booking Confirmed SMS')).toBeInTheDocument();
        expect(screen.getByText('Worker Arrived WhatsApp')).toBeInTheDocument();
      });
    });

    it('renders empty channel state when a selected channel has no templates', async () => {
      vi.spyOn(configurationRepository, 'getNotificationTemplates').mockImplementation(async (ch?: string) => {
        if (ch === 'WHATSAPP') return [];
        return [
          {
            id: 'TMPL-2',
            channel: 'SMS' as const,
            eventTrigger: 'BOOKING_CONFIRMED',
            titleTemplate: 'Booking Confirmed SMS',
            bodyTemplate: 'Your booking OTP is {otp}.',
            allowedPlaceholders: ['otp'],
            status: 'ACTIVE' as const,
          },
        ];
      });

      const user = userEvent.setup();
      renderWithProviders(<ConfigurationMastersPage />, '/configuration?tab=templates');

      expect(await screen.findByText('Booking Confirmed SMS')).toBeInTheDocument();
      await user.click(screen.getByRole('button', { name: /^WHATSAPP$/i }));

      expect(
        await screen.findByText('No notification templates found for WHATSAPP channel.')
      ).toBeInTheDocument();
    });

    it('passes expected channel query params in RealConfigurationRepository and handles PUSH alias', async () => {
      const apiItems = [
        { id: '1', channel: 'FCM_PUSH', eventTrigger: 'E1', titleTemplate: 'T1', bodyTemplate: 'B1', allowedPlaceholders: [] },
        { id: '2', channel: 'PUSH', eventTrigger: 'E2', titleTemplate: 'T2', bodyTemplate: 'B2', allowedPlaceholders: [] },
        { id: '3', channel: 'SMS', eventTrigger: 'E3', titleTemplate: 'T3', bodyTemplate: 'B3', allowedPlaceholders: [] },
        { id: '4', channel: 'WHATSAPP', eventTrigger: 'E4', titleTemplate: 'T4', bodyTemplate: 'B4', allowedPlaceholders: [] },
      ];
      const getSpy = vi.spyOn(httpClient, 'get').mockResolvedValue({
        data: { data: apiItems },
      } as Awaited<ReturnType<typeof httpClient.get>>);
      const repo = new RealConfigurationRepository();

      const allRes = await repo.getNotificationTemplates('ALL');
      expect(getSpy).toHaveBeenLastCalledWith('/admin/notification-templates', { params: undefined });
      expect(allRes).toHaveLength(4);

      const fcmRes = await repo.getNotificationTemplates('FCM_PUSH');
      expect(getSpy).toHaveBeenLastCalledWith('/admin/notification-templates', { params: { channel: 'FCM_PUSH' } });
      expect(fcmRes.map((t) => t.id)).toEqual(['1', '2']);

      const smsRes = await repo.getNotificationTemplates('SMS');
      expect(getSpy).toHaveBeenLastCalledWith('/admin/notification-templates', { params: { channel: 'SMS' } });
      expect(smsRes.map((t) => t.id)).toEqual(['3']);

      const waRes = await repo.getNotificationTemplates('WHATSAPP');
      expect(getSpy).toHaveBeenLastCalledWith('/admin/notification-templates', { params: { channel: 'WHATSAPP' } });
      expect(waRes.map((t) => t.id)).toEqual(['4']);
    });
  });

  // BUG-14: Worker Rejection for Nissy
  describe('BUG-14: Worker Rejection for Applicant Nissy', () => {
    it('accurately enforces backend verification state-machine without creating synthetic records when checks are uninitialized', async () => {
      const workerId = '01a1c9c5-8e0d-72ee-b415-7ce4432d70a1';
      const realRepo = new VerificationRepositoryImpl();

      // Mock 404 for worker-level rejection endpoint, empty checks for verification endpoint
      vi.spyOn(httpClient, 'post').mockImplementation(async (url: string) => {
        if (url.includes(`/admin/workers/${workerId}/reject`)) {
          const err = new Error('Not found') as Error & { response?: { status: number } };
          err.response = { status: 404 };
          throw err;
        }
        return { data: { success: true } };
      });

      vi.spyOn(httpClient, 'get').mockImplementation(async (url: string) => {
        if (url.includes(`/admin/workers/${workerId}/verification`)) {
          return { data: { workerId, checks: [] } };
        }
        return { data: {} };
      });

      // Must not fabricate a synthetic rejection; must report NO_ACTIONABLE_CHECKS
      await expect(
        realRepo.rejectWorker(
          workerId,
          'BLURRY_IMAGE',
          'Document image is unreadable, please re-upload'
        )
      ).rejects.toThrow(/No verification record or actionable checks exist/i);
    });

    it('successfully confirms rejection via check-level endpoint when actionable checks exist', async () => {
      const workerId = 'W-10482';
      const realRepo = new VerificationRepositoryImpl();

      vi.spyOn(httpClient, 'post').mockImplementation(async (url: string) => {
        if (url.includes('/admin/workers/W-10482/reject')) {
          const err = new Error('Not found') as Error & { response?: { status: number } };
          err.response = { status: 404 };
          throw err;
        }
        if (url.includes('/admin/verification/checks/chk-identity/reject')) {
          return {
            data: {
              data: {
                workerId: 'W-10482',
                status: 'REJECTED',
                applicationStatus: 'REJECTED',
                level: 'NOT_STARTED',
                checks: [{ checkId: 'chk-identity', checkType: 'IDENTITY', status: 'REJECTED' }],
              },
            },
          };
        }
        return { data: { success: true } };
      });

      vi.spyOn(httpClient, 'get').mockImplementation(async (url: string) => {
        if (url.includes('/admin/workers/W-10482/verification')) {
          return {
            data: {
              workerId: 'W-10482',
              checks: [{ checkId: 'chk-identity', status: 'IN_REVIEW', required: true }],
            },
          };
        }
        return { data: {} };
      });

      const res = await realRepo.rejectWorker(
        workerId,
        'NAME_MISMATCH',
        'Identity name does not match worker registration'
      );

      expect(res).toBeDefined();
      expect(res?.status).toBe('REJECTED');
      expect(res?.applicationStatus).toBe('REJECTED');
    });

    it('supports authoritative worker-level rejection when backend endpoint returns 200 OK', async () => {
      const workerId = '01a1c9c5-8e0d-72ee-b415-7ce4432d70a1';
      const realRepo = new VerificationRepositoryImpl();

      const postSpy = vi.spyOn(httpClient, 'post').mockResolvedValueOnce({
        data: {
          data: {
            workerId,
            status: 'REJECTED',
            applicationStatus: 'REJECTED',
            level: 'NOT_STARTED',
            checks: [],
          },
        },
      } as Awaited<ReturnType<typeof httpClient.post>>);

      const res = await realRepo.rejectWorker(
        workerId,
        'BLURRY_IMAGE',
        'Blurry / Unreadable Document Image'
      );

      expect(postSpy).toHaveBeenCalledWith(
        `/admin/workers/${workerId}/reject`,
        expect.objectContaining({
          category: 'BLURRY_IMAGE',
          remarks: 'Blurry / Unreadable Document Image',
        })
      );
      expect(res?.applicationStatus).toBe('REJECTED');
    });

    it('surfaces a structured 404 backend error instead of collapsing it into the misleading NO_ACTIONABLE_CHECKS message', async () => {
      const workerId = 'missing-or-scoped-worker';
      const realRepo = new VerificationRepositoryImpl();

      const getSpy = vi.spyOn(httpClient, 'get').mockResolvedValue({ data: { checks: [] } });
      vi.spyOn(httpClient, 'post').mockImplementation(async () => {
        const err = Object.assign(new Error('Worker not found'), {
          isAxiosError: true,
          response: { status: 404, data: { code: 'NOT_FOUND', message: 'Worker not found' } },
        });
        throw err;
      });

      await expect(
        realRepo.rejectWorker(workerId, 'OTHER', 'Worker record could not be located')
      ).rejects.toThrow(/Worker not found/i);

      // A structured 404 is authoritative and must NOT be swallowed by the check-level fallback.
      expect(getSpy).not.toHaveBeenCalled();
    });

    it('maps backend rejection decision codes to clear, actionable guidance', () => {
      expect(formatWorkerRejectionError({ errorCode: 'APPLICATION_NOT_PENDING' })).toMatch(
        /already been signed off or activated/i
      );
      expect(formatWorkerRejectionError({ errorCode: 'APPLICATION_ALREADY_REJECTED' })).toMatch(
        /already been rejected/i
      );
      expect(formatWorkerRejectionError({ errorCode: 'PROFILE_NOT_SUBMITTED' })).toMatch(
        /has not submitted/i
      );
      expect(formatWorkerRejectionError({ errorCode: 'WORKER_NOT_FOUND' })).toMatch(
        /could not be found/i
      );
    });

    it('distinguishes loading, retrieval failure, missing record, empty checks, and non-actionable checks in availability precheck', () => {
      expect(evaluateWorkerRejectionAvailability({ isLoading: true }).status).toBe('LOADING');
      expect(evaluateWorkerRejectionAvailability({ isError: true }).status).toBe('LOAD_ERROR');
      expect(evaluateWorkerRejectionAvailability({ dossier: null }).status).toBe('NO_RECORD');
      expect(
        evaluateWorkerRejectionAvailability({ dossier: { checks: {} } }).status
      ).toBe('NO_CHECKS');
      expect(
        evaluateWorkerRejectionAvailability({
          dossier: {
            checks: {
              IDENTITY: {
                id: '',
                type: 'IDENTITY',
                title: 'Identity',
                status: 'NOT_SUBMITTED',
                required: true,
                evaluationMethod: 'DOCUMENT_INSPECTION',
              },
              ADDRESS: {
                id: 'chk-2',
                type: 'ADDRESS',
                title: 'Address',
                status: 'REJECTED',
                required: true,
                evaluationMethod: 'DOCUMENT_INSPECTION',
              },
            },
          },
        }).status
      ).toBe('NO_ACTIONABLE_CHECKS');
      expect(
        evaluateWorkerRejectionAvailability({
          dossier: {
            checks: {
              IDENTITY: {
                id: 'chk-1',
                type: 'IDENTITY',
                title: 'Identity',
                status: 'IN_REVIEW',
                required: true,
                evaluationMethod: 'DOCUMENT_INSPECTION',
              },
            },
          },
        })
      ).toEqual({ status: 'READY', message: null });
    });

    it('formats NO_ACTIONABLE_CHECKS with user-friendly message and surfaces it in WorkerDetailModal without fabricating REJECTED status', async () => {
      const workerId = '01a1c9c5-8e0d-72ee-b415-7ce4432d70a1';
      useAuthStore.getState().setSession(
        {
          id: 'ops-1',
          name: 'Ops Admin',
          email: 'ops@sevanest.in',
          role: 'OPERATIONS_ADMIN',
          permissions: [
            PERMISSIONS.WORKERS_VIEW,
            PERMISSIONS.VERIFICATION_REVIEW,
            PERMISSIONS.VERIFICATION_DECIDE,
          ],
        },
        'mock-token'
      );

      vi.spyOn(workerRepository, 'getWorkerById').mockResolvedValue({
        id: workerId,
        name: 'Nissy',
        phoneMasked: '+91 98*** **000',
        category: 'House Maid',
        locality: 'Madhapur',
        status: 'INACTIVE',
        verificationStatus: 'NOT_STARTED',
        applicationStatus: 'PENDING_REVIEW',
        isFullyVerified: false,
        matchingEligible: false,
        createdAt: '2026-10-10T09:00:00.000Z',
        totalJobsCompleted: 0,
        ratingAverage: 0,
        activeBookingsCount: 0,
      } as unknown as Awaited<ReturnType<typeof workerRepository.getWorkerById>>);

      vi.spyOn(verificationRepository, 'getDossierById').mockResolvedValue({
        id: workerId,
        workerId,
        workerName: 'Nissy',
        category: 'House Maid',
        locality: 'Madhapur',
        experienceYears: 2,
        phoneMasked: '+91 98*** **000',
        submissionTime: '2026-10-10T09:00:00.000Z',
        status: 'PENDING_REVIEW',
        preCheckOtpVerified: false,
        checks: {},
      });

      const rejectErr = Object.assign(
        new Error('Worker rejection cannot be completed: No verification record or actionable checks exist'),
        { errorCode: 'NO_ACTIONABLE_CHECKS' }
      );
      expect(formatWorkerRejectionError(rejectErr)).toBe(WORKER_REJECTION_NO_CHECKS_MESSAGE);
      vi.spyOn(verificationRepository, 'rejectWorker').mockRejectedValue(rejectErr);

      const user = userEvent.setup();
      renderWithProviders(
        <WorkerDetailModal workerId={workerId} initialStep="final-approval" onClose={vi.fn()} />,
        `/workers/${workerId}`
      );

      const rejectBtn = await screen.findByTestId('stage4-card-reject-btn');
      await user.click(rejectBtn);

      // Non-blocking precheck notice shown before filling form
      expect(await screen.findByTestId('worker-rejection-availability-notice')).toHaveTextContent(
        /No verification checks exist for this worker yet/i
      );

      // Fill mandatory remarks, check confirmation checkbox & submit; backend NO_ACTIONABLE_CHECKS surfaces user-friendly message
      const dialogs = await screen.findAllByRole('dialog');
      const confirmDialog = dialogs[dialogs.length - 1];
      const remarksInput = within(confirmDialog).getByRole('textbox');
      await user.type(remarksInput, 'Blurry / Unreadable Document Image');
      await user.click(within(confirmDialog).getByRole('checkbox'));
      await user.click(within(confirmDialog).getByRole('button', { name: /Confirm Rejection/i }));

      await waitFor(() => {
        expect(within(confirmDialog).getByText(WORKER_REJECTION_NO_CHECKS_MESSAGE)).toBeInTheDocument();
      });
      // Must NOT fabricate REJECTED status
      expect(screen.queryByText(/Status updated to REJECTED/i)).not.toBeInTheDocument();
    });
  });

  // BUG-15 & BUG-16: Support Alert Inspection & Resolution Restriction
  describe('BUG-15 & BUG-16: Support Alert RBAC Restrictions', () => {
    it('BUG-16: Operations Admin cannot resolve support ticket alerts on /alerts', async () => {
      const mockAlerts = [
        {
          id: 'alert-support-1',
          type: 'SUPPORT_SLA_BREACH',
          title: 'Support SLA Breach for Ticket #991',
          severity: 'CRITICAL' as const,
          status: 'OPEN' as const,
          occurrences: 1,
          createdAt: '2026-11-25T10:00:00.000Z',
          entityType: 'ticket',
          entityId: 'TKT-991',
        },
        {
          id: 'alert-ops-1',
          type: 'WORKER_ABSENTEEISM',
          title: 'Worker Absenteeism Spike',
          severity: 'WARNING' as const,
          status: 'OPEN' as const,
          occurrences: 1,
          createdAt: '2026-11-25T10:00:00.000Z',
          entityType: 'worker',
          entityId: 'W-101',
        },
      ];

      vi.spyOn(dashboardRepository as Required<typeof dashboardRepository>, 'getOperationalAlerts').mockResolvedValue({
        items: mockAlerts,
        total: 2,
        page: 1,
        limit: 15,
        totalPages: 1,
      });

      renderWithProviders(<OperationalAlertsPage />, '/alerts');

      expect(await screen.findByText('Support SLA Breach for Ticket #991')).toBeInTheDocument();
      expect(screen.getByText('Worker Absenteeism Spike')).toBeInTheDocument();

      // For Worker Absenteeism Spike, Resolve button is rendered
      // For Support SLA Breach, Resolve button is NOT rendered for Operations Admin
      const resolveButtons = screen.getAllByRole('button', { name: /^Resolve$/i });
      expect(resolveButtons).toHaveLength(1);
    });

    it('BUG-15: Inspecting support alert provides polite read-only guidance without confusing permission error', async () => {
      // In TicketDetailModal, when canManage is false (user lacks SUPPORT_MANAGE), Read-Only Inspection badge & guidance are rendered
      useAuthStore.getState().setSession(
        {
          id: 'ops-1',
          name: 'Operations Admin',
          email: 'ops@sevanest.example.com',
          role: 'OPERATIONS_ADMIN',
          permissions: [PERMISSIONS.SUPPORT_VIEW],
        },
        'token-ops'
      );

      const mockTicket: SupportTicketDetail = {
        id: 'TKT-991',
        complainantId: 'CUST-1',
        complainantType: 'CUSTOMER',
        complainantName: 'Ananya Rao',
        complainantPhoneMasked: '+91 98*** **111',
        description: 'Trial maid arrived 45 minutes late',
        serviceCategory: 'House Maid',
        disputeCategory: 'SERVICE_QUALITY',
        status: 'IN_PROGRESS',
        priority: 'HIGH',
        slaStatus: 'BREACHED',
        caseNotes: [],
        createdAt: '2026-11-20T10:00:00.000Z',
        messages: [],
      };

      renderWithProviders(
        <TicketDetailModal
          isOpen={true}
          onClose={vi.fn()}
          ticket={mockTicket}
        />
      );

      expect(screen.getByText('Read-Only Inspection')).toBeInTheDocument();
      expect(screen.getByText(/Read-Only Inspection Mode/i)).toBeInTheDocument();
      expect(screen.getByText(/Interactive replies, note additions, and ticket resolutions are restricted to Support Executives/i)).toBeInTheDocument();
    });

    it('BUG-16: enforces category-specific permissions and denies unknown or missing alert categories', () => {
      const opsPerms = [PERMISSIONS.ALERT_VIEW, PERMISSIONS.ALERT_MANAGE];
      const supportPerms = [PERMISSIONS.ALERT_VIEW, PERMISSIONS.SUPPORT_MANAGE];
      const combinedPerms = [PERMISSIONS.ALERT_VIEW, PERMISSIONS.ALERT_MANAGE, PERMISSIONS.SUPPORT_MANAGE];

      const supportAlert = { type: 'support_sla_breach', entityType: 'ticket', status: 'OPEN' };
      const ticketTypeAlert = { type: 'TICKET_ESCALATED', entityType: undefined, status: 'OPEN' };
      const opsAlert = { type: 'WORKER_ABSENTEEISM', entityType: 'worker', status: 'OPEN' };
      const unknownAlert = { type: 'UNKNOWN', entityType: undefined, status: 'OPEN' };
      const missingTypeAlert = { type: '', entityType: undefined, status: 'OPEN' };

      expect(isSupportAlert(supportAlert)).toBe(true);
      expect(isSupportAlert(ticketTypeAlert)).toBe(true);
      expect(isSupportAlert(opsAlert)).toBe(false);

      // Operations Admin: denied on support/ticket/unknown/missing, allowed on operational
      expect(canResolveOperationalAlert(opsPerms, supportAlert)).toBe(false);
      expect(canResolveOperationalAlert(opsPerms, ticketTypeAlert)).toBe(false);
      expect(canResolveOperationalAlert(opsPerms, unknownAlert)).toBe(false);
      expect(canResolveOperationalAlert(opsPerms, missingTypeAlert)).toBe(false);
      expect(canResolveOperationalAlert(opsPerms, opsAlert)).toBe(true);

      // Support Executive (support.manage only): allowed on support/ticket, denied on operational/unknown
      expect(canResolveOperationalAlert(supportPerms, supportAlert)).toBe(true);
      expect(canResolveOperationalAlert(supportPerms, ticketTypeAlert)).toBe(true);
      expect(canResolveOperationalAlert(supportPerms, opsAlert)).toBe(false);
      expect(canResolveOperationalAlert(supportPerms, unknownAlert)).toBe(false);

      // Explicit dual permissions retain access to both categories
      expect(canResolveOperationalAlert(combinedPerms, supportAlert)).toBe(true);
      expect(canResolveOperationalAlert(combinedPerms, opsAlert)).toBe(true);
    });

    it('BUG-16: Support Executive with support.manage can resolve support alerts with mandatory note, while Operations Admin can acknowledge and resolve operational alerts', async () => {
      const mockAlerts = [
        {
          id: 'alert-support-1',
          type: 'SUPPORT_SLA_BREACH',
          title: 'Support SLA Breach for Ticket #991',
          severity: 'CRITICAL' as const,
          status: 'OPEN' as const,
          occurrences: 1,
          createdAt: '2026-11-25T10:00:00.000Z',
          entityType: 'ticket',
          entityId: 'TKT-991',
        },
        {
          id: 'alert-ops-1',
          type: 'WORKER_ABSENTEEISM',
          title: 'Worker Absenteeism Spike',
          severity: 'WARNING' as const,
          status: 'OPEN' as const,
          occurrences: 1,
          createdAt: '2026-11-25T10:00:00.000Z',
          entityType: 'worker',
          entityId: 'W-101',
        },
      ];

      vi.spyOn(dashboardRepository as Required<typeof dashboardRepository>, 'getOperationalAlerts').mockResolvedValue({
        items: mockAlerts,
        total: 2,
        page: 1,
        limit: 15,
        totalPages: 1,
      });
      const resolveSpy = vi
        .spyOn(dashboardRepository as Required<typeof dashboardRepository>, 'resolveAlert')
        .mockResolvedValue(undefined);
      const ackSpy = vi
        .spyOn(dashboardRepository as Required<typeof dashboardRepository>, 'acknowledgeAlert')
        .mockResolvedValue(undefined);

      // 1. Support Executive resolves support alert
      useAuthStore.getState().setSession(
        {
          id: 'sup-1',
          name: 'Support Exec',
          email: 'support@sevanest.example.com',
          role: 'SUPPORT_EXECUTIVE',
          permissions: [PERMISSIONS.ALERT_VIEW, PERMISSIONS.SUPPORT_VIEW, PERMISSIONS.SUPPORT_MANAGE],
        },
        'token-sup'
      );

      const user = userEvent.setup();
      const { unmount } = renderWithProviders(<OperationalAlertsPage />, '/alerts');

      expect(await screen.findByText('Support SLA Breach for Ticket #991')).toBeInTheDocument();
      const supResolveBtns = screen.getAllByRole('button', { name: /^Resolve$/i });
      expect(supResolveBtns).toHaveLength(1);
      await user.click(supResolveBtns[0]);

      const dialog = await screen.findByRole('dialog');
      const markResolvedBtn = within(dialog).getByRole('button', { name: /Mark Resolved/i });
      expect(markResolvedBtn).toBeDisabled();
      await user.type(within(dialog).getByRole('textbox'), 'Resolved SLA breach after customer callback');
      expect(markResolvedBtn).toBeEnabled();
      await user.click(markResolvedBtn);

      await waitFor(() => {
        expect(resolveSpy).toHaveBeenCalledWith('alert-support-1', 'Resolved SLA breach after customer callback');
      });
      unmount();

      // 2. Operations Admin acknowledges & resolves operational alert, never support alert
      useAuthStore.getState().setSession(
        {
          id: 'ops-1',
          name: 'Operations Admin',
          email: 'ops@sevanest.example.com',
          role: 'OPERATIONS_ADMIN',
          permissions: [PERMISSIONS.ALERT_VIEW, PERMISSIONS.ALERT_MANAGE, PERMISSIONS.SUPPORT_VIEW],
        },
        'token-ops'
      );

      renderWithProviders(<OperationalAlertsPage />, '/alerts');
      expect(await screen.findByText('Worker Absenteeism Spike')).toBeInTheDocument();

      const ackButtons = screen.getAllByRole('button', { name: /^Acknowledge$/i });
      await user.click(ackButtons[0]);
      await waitFor(() => {
        expect(ackSpy).toHaveBeenCalled();
      });

      const opsResolveBtns = screen.getAllByRole('button', { name: /^Resolve$/i });
      expect(opsResolveBtns).toHaveLength(1);
      await user.click(opsResolveBtns[0]);

      const opsDialog = await screen.findByRole('dialog');
      await user.type(within(opsDialog).getByRole('textbox'), 'Backup worker assigned for shift');
      await user.click(within(opsDialog).getByRole('button', { name: /Mark Resolved/i }));

      await waitFor(() => {
        expect(resolveSpy).toHaveBeenCalledWith('alert-ops-1', 'Backup worker assigned for shift');
      });
    });
  });

  // BUG-17: Back to Dashboard Navigation
  describe('BUG-17: Back to Dashboard Navigation from Destination Pages', () => {
    it('Support page displays Back to Dashboard when opened from dashboard', async () => {
      renderWithProviders(<SupportTicketsPage />, '/support?from=dashboard');

      expect(await screen.findByRole('button', { name: /Back to Dashboard/i })).toBeInTheDocument();
    });

    it('Bookings page displays Back to Dashboard when status is REPLACEMENT_REQUESTED', async () => {
      renderWithProviders(<BookingsListPage />, '/bookings?status=REPLACEMENT_REQUESTED');

      expect(await screen.findByRole('button', { name: /Back to Dashboard/i })).toBeInTheDocument();
    });
  });

  // BUG-18: Candidate Worker Matching Wizard
  describe('BUG-18: Candidate Worker Matching Wizard loads verified candidates with filters', () => {
    it('loads verified candidate matches when language and experience filters are applied', async () => {
      const mockBooking: BookingDetail = {
        id: '01a1a608-6b22-731c-a1fb-f04f1877969b',
        customerId: 'CUST-1',
        customerName: 'Ananya Rao',
        customerPhoneMasked: '+91 98*** **111',
        customerLocality: 'Gachibowli',
        serviceCategory: 'House Maid',
        engagementType: 'FULL_TIME_LIVE_OUT',
        timingShift: '09:00 - 17:00',
        salaryBudgetMax: 15000,
        status: 'NEW_REQUEST',
        createdAt: '2026-11-20T09:00:00.000Z',
        platformFeePaid: true,
        platformFeeAmount: 499,
        internalNotes: [],
      };

      vi.spyOn(bookingRepository as Required<typeof bookingRepository>, 'matchCandidates').mockResolvedValue([
        {
          workerId: 'W-TELUGU-1',
          workerName: 'Sita Devi',
          category: 'House Maid',
          locality: 'Gachibowli',
          experienceYears: 2,
          experienceMonths: 24,
          isFullyVerified: true,
          languages: ['Telugu', 'Hindi'],
        },
      ]);

      const user = userEvent.setup();
      renderWithProviders(
        <CandidateMatchingModal
          booking={mockBooking}
          isOpen={true}
          onClose={vi.fn()}
        />
      );

      // Enter Telugu in Language filter
      const langInput = screen.getByPlaceholderText(/e\.g\. Hindi, Telugu/i);
      await user.type(langInput, 'Telugu');

      // Enter 1 in Minimum Experience
      const expInput = screen.getByPlaceholderText(/e\.g\. 12/i);
      await user.type(expInput, '1');

      expect(await screen.findByText('Sita Devi')).toBeInTheDocument();
      expect(screen.getByText(/Available Verified Candidate Matches \(1\)/i)).toBeInTheDocument();
      expect(screen.queryByText(/Unable to load matching candidates right now/i)).not.toBeInTheDocument();
    });

    it('surfaces API error with Retry button instead of fake empty state, and recovers on retry', async () => {
      const mockBooking: BookingDetail = {
        id: '01a1a608-6b22-731c-a1fb-f04f1877969b',
        customerId: 'CUST-1',
        customerName: 'Ananya Rao',
        customerPhoneMasked: '+91 98*** **111',
        customerLocality: 'Gachibowli',
        areaId: 'area-gachibowli-1',
        serviceCategory: 'House Maid',
        engagementType: 'FULL_TIME_LIVE_OUT',
        timingShift: '09:00 - 17:00',
        salaryBudgetMax: 15000,
        status: 'NEW_REQUEST',
        createdAt: '2026-11-20T09:00:00.000Z',
        platformFeePaid: true,
        platformFeeAmount: 499,
        internalNotes: [],
      };

      const sugSpy = vi
        .spyOn(bookingRepository as Required<typeof bookingRepository>, 'getCandidateSuggestions')
        .mockRejectedValueOnce(new Error('Matching service temporarily unavailable'))
        .mockResolvedValueOnce([
          {
            workerId: 'W-VERIFIED-1',
            workerName: 'Radha Kumari',
            category: 'House Maid',
            locality: 'Gachibowli',
            experienceYears: 3,
            experienceMonths: 36,
            isFullyVerified: true,
            languages: ['Hindi'],
          },
        ]);

      const user = userEvent.setup();
      renderWithProviders(
        <CandidateMatchingModal booking={mockBooking} isOpen={true} onClose={vi.fn()} />
      );

      const alertBox = await screen.findByRole('alert');
      expect(alertBox).toHaveTextContent(/Matching service temporarily unavailable/i);
      expect(screen.queryByText(/No Available Verified Candidates Found/i)).not.toBeInTheDocument();

      await user.click(within(alertBox).getByRole('button', { name: /Retry/i }));

      expect(await screen.findByText('Radha Kumari')).toBeInTheDocument();
      expect(sugSpy).toHaveBeenCalledTimes(2);
      expect(sugSpy).toHaveBeenCalledWith(mockBooking.id);
    });

    it('renders legitimate empty state when backend returns zero eligible verified candidates', async () => {
      const mockBooking: BookingDetail = {
        id: '01a1a608-6b22-731c-a1fb-f04f1877969c',
        customerId: 'CUST-2',
        customerName: 'Kavya Nair',
        customerPhoneMasked: '+91 98*** **222',
        customerLocality: 'Kondapur',
        serviceCategory: 'Cook',
        engagementType: 'PART_TIME',
        timingShift: '08:00 - 11:00',
        salaryBudgetMax: 10000,
        status: 'REQUESTED',
        createdAt: '2026-11-20T09:00:00.000Z',
        platformFeePaid: true,
        platformFeeAmount: 499,
        internalNotes: [],
      };

      vi.spyOn(bookingRepository as Required<typeof bookingRepository>, 'getCandidateSuggestions').mockResolvedValueOnce([]);

      renderWithProviders(
        <CandidateMatchingModal booking={mockBooking} isOpen={true} onClose={vi.fn()} />
      );

      expect(await screen.findByText(/No Available Verified Candidates Found/i)).toBeInTheDocument();
      expect(screen.queryByRole('alert')).not.toBeInTheDocument();
    });

    it('resolves areaId UUID from locality before calling RealBookingRepository.matchCandidates and propagates API errors', async () => {
      const realRepo = new RealBookingRepository();
      vi.spyOn(httpClient, 'get').mockResolvedValueOnce({
        data: { data: [{ id: '01a11ef1-332a-772b-abde-71e625e89c0f', name: 'Madhapur' }] },
      } as never);
      const postSpy = vi
        .spyOn(httpClient, 'post')
        .mockResolvedValueOnce({
          data: {
            data: [
              {
                workerId: 'W-101',
                name: 'Meena Bai',
                experienceMonths: 30,
                languages: ['Hindi', 'Telugu'],
                categories: [{ id: 'cat-1', name: 'House Maid' }],
                serviceAreas: [{ id: 'area-1', name: 'Madhapur' }],
              },
            ],
          },
        } as Awaited<ReturnType<typeof httpClient.post>>)
        .mockRejectedValueOnce(new Error('503 Service Unavailable'));

      const matches = await realRepo.matchCandidates({
        category: 'HOUSE_MAID',
        areaId: 'area-default',
        locality: 'Madhapur',
        engagement: 'FULL_TIME',
        availableFrom: '09:00',
        availableTo: '17:00',
      });

      const [, sentPayload] = postSpy.mock.calls[0];
      expect(sentPayload).toHaveProperty('areaId', '01a11ef1-332a-772b-abde-71e625e89c0f');
      expect(matches).toHaveLength(1);
      expect(matches[0]).toMatchObject({
        workerId: 'W-101',
        workerName: 'Meena Bai',
        experienceYears: 2,
        experienceMonths: 30,
        isFullyVerified: true,
      });

      await expect(
        realRepo.matchCandidates({
          category: 'HOUSE_MAID',
          areaId: 'area-1',
          engagement: 'FULL_TIME',
          availableFrom: '09:00',
          availableTo: '17:00',
        })
      ).rejects.toThrow();
    });
  });

  // BUG-18 (Duplicate ID) & BUG-19: Customer IDs & Actions column
  describe('BUG-18 (Duplicate ID) & BUG-19: Customers List Page', () => {
    it('Customer IDs display cleanly without leading ellipsis, and View Profile is in Actions column', async () => {
      const mockCustomers = [
        {
          id: '01a1e0bf-f8d8-742e-af03-177a50c7',
          name: 'zombie',
          phone: '+91 98765 43210',
          unmaskedPhone: '+91 98765 43210',
          maskedPhone: '+91 98*** **210',
          maskedEmail: 'z****@example.com',
          locality: 'Madhapur',
          status: 'ACTIVE' as const,
          verificationStatus: 'VERIFIED' as const,
          totalBookings: 2,
          registeredDate: '2026-10-01T09:00:00Z',
        },
        {
          id: '01a1e0bf-f8d8-742e-af03-bda81e5a',
          name: 'Ananya Rao',
          phone: '+91 98765 43211',
          unmaskedPhone: '+91 98765 43211',
          maskedPhone: '+91 98*** **211',
          maskedEmail: 'a****@example.com',
          locality: 'Gachibowli',
          status: 'ACTIVE' as const,
          verificationStatus: 'VERIFIED' as const,
          totalBookings: 1,
          registeredDate: '2026-10-02T09:00:00Z',
        },
      ];

      vi.spyOn(customerRepository, 'getCustomersPage').mockResolvedValue({
        items: mockCustomers,
        total: 2,
        page: 1,
        limit: 20,
        hasMore: false,
      });

      renderWithProviders(<CustomersListPage />, '/customers');

      expect(await screen.findByText('zombie')).toBeInTheDocument();
      expect(screen.getByText('Ananya Rao')).toBeInTheDocument();

      // Customer IDs start cleanly with alphanumeric chars
      const shortIdSpans = screen.getAllByTestId('customer-short-id');
      expect(shortIdSpans[0].textContent).not.toMatch(/^[.…]/);
      expect(shortIdSpans[1].textContent).not.toMatch(/^[.…]/);

      // View Profile buttons in ACTIONS column are rendered
      const viewProfileButtons = screen.getAllByTestId('customer-view-profile-btn');
      expect(viewProfileButtons.length).toBeGreaterThanOrEqual(2);
      expect(viewProfileButtons[0]).toHaveTextContent('View Profile');
    });
  });

  // BUG-20: Customer View Profile Action & Profile Modal Resilience
  describe('BUG-20: Customer View Profile Workflow & RBAC', () => {
    it('allows Operations Admin with customer.view to open the selected customer profile by exact ID while hiding edit actions without manage permissions', async () => {
      useAuthStore.getState().setSession(
        {
          id: 'ops-read-1',
          name: 'Operations Admin',
          email: 'ops@sevanest.example.com',
          role: 'OPERATIONS_ADMIN',
          permissions: [PERMISSIONS.CUSTOMER_VIEW],
        },
        'token-ops'
      );

      const mockCustomers = [
        {
          id: '01a1e0bf-f8d8-742e-af03-177a50c7',
          name: 'zombie',
          phone: '+91 98765 43210',
          unmaskedPhone: '+91 98765 43210',
          maskedPhone: '+91 98*** **210',
          maskedEmail: 'z****@example.com',
          locality: 'Madhapur',
          status: 'ACTIVE' as const,
          verificationStatus: 'VERIFIED' as const,
          totalBookings: 2,
          registeredDate: '2026-10-01T09:00:00Z',
        },
      ];

      vi.spyOn(customerRepository, 'getCustomersPage').mockResolvedValue({
        items: mockCustomers,
        total: 1,
        page: 1,
        limit: 20,
        hasMore: false,
      });

      const getByIdSpy = vi.spyOn(customerRepository, 'getCustomerById').mockResolvedValue({
        id: '01a1e0bf-f8d8-742e-af03-177a50c7',
        name: 'zombie',
        maskedPhone: '+91 98*** **210',
        maskedEmail: 'z****@example.com',
        locality: 'Madhapur',
        status: 'ACTIVE',
        verificationStatus: 'VERIFIED',
        registeredDate: '2026-10-01T09:00:00Z',
        totalBookings: 2,
        totalSpentINR: 2500,
        bookings: [],
        complaints: [],
        notes: [],
        languages: ['Telugu'],
        savedAddresses: [],
      } as unknown as Awaited<ReturnType<typeof customerRepository.getCustomerById>>);

      const user = userEvent.setup();
      renderWithProviders(<CustomersListPage />, '/customers');

      const viewProfileBtn = await screen.findByTestId('customer-view-profile-btn');
      await user.click(viewProfileBtn);

      expect(getByIdSpy).toHaveBeenCalledWith('01a1e0bf-f8d8-742e-af03-177a50c7');
      const modal = await screen.findByRole('dialog');
      expect(within(modal).getByRole('heading', { name: 'zombie' })).toBeInTheDocument();

      // Read-only viewer (customer.view only) cannot see Reveal Contact, Suspend, or Add Note
      expect(within(modal).queryByRole('button', { name: /Reveal Contact/i })).not.toBeInTheDocument();
      expect(within(modal).queryByRole('button', { name: /Suspend/i })).not.toBeInTheDocument();
      await user.click(within(modal).getByRole('button', { name: /Notes/i }));
      expect(within(modal).queryByText(/Record New Operational Note/i)).not.toBeInTheDocument();
    });

    it('blocks unauthorized users without customer.view from viewing customer profiles', () => {
      useAuthStore.getState().setSession(
        {
          id: 'unauth-1',
          name: 'Restricted User',
          email: 'restricted@sevanest.example.com',
          role: 'VERIFICATION_EXECUTIVE',
          permissions: [PERMISSIONS.ALERT_VIEW],
        },
        'token-unauth'
      );

      renderWithProviders(<CustomersListPage />, '/customers');

      expect(screen.queryByTestId('customer-view-profile-btn')).not.toBeInTheDocument();
      expect(screen.getByText(/Customer Accounts & Households/i)).toBeInTheDocument();
    });

    it('renders explicit error state with Retry button when CustomerDetailModal fails to load profile', async () => {
      const getByIdSpy = vi
        .spyOn(customerRepository, 'getCustomerById')
        .mockRejectedValueOnce(new Error('Customer profile service unavailable'))
        .mockResolvedValueOnce({
          id: 'CUST-RETRY-1',
          name: 'Ananya Rao',
          maskedPhone: '+91 98*** **111',
          maskedEmail: 'a****@example.com',
          locality: 'Gachibowli',
          status: 'ACTIVE',
          verificationStatus: 'VERIFIED',
          registeredDate: '2026-10-02T09:00:00Z',
          totalBookings: 1,
          totalSpentINR: 1200,
          bookings: [],
          complaints: [],
          notes: [],
          languages: [],
          savedAddresses: [],
        } as unknown as Awaited<ReturnType<typeof customerRepository.getCustomerById>>);

      const user = userEvent.setup();
      renderWithProviders(<CustomerDetailModal customerId="CUST-RETRY-1" onClose={vi.fn()} />, '/customers');

      const alertBox = await screen.findByRole('alert');
      expect(alertBox).toHaveTextContent(/Customer profile service unavailable/i);

      await user.click(within(alertBox).getByRole('button', { name: /Retry/i }));

      expect(await screen.findByRole('heading', { name: 'Ananya Rao' })).toBeInTheDocument();
      expect(getByIdSpy).toHaveBeenCalledTimes(2);
    });
  });
});
