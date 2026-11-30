import { beforeEach, describe, expect, it, vi } from 'vitest';
import { render, screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import React from 'react';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { MemoryRouter } from 'react-router-dom';
import { useAuthStore } from '../core/auth/authStore';
import { PERMISSIONS } from '../core/rbac/permissions';
import { httpClient } from '../core/api/httpClient';
import {
  formatAttendanceTimestamp,
  isDelayedCorrection,
} from '../features/attendance/utils/attendanceHelpers';
import { AttendanceLogsPage } from '../features/attendance/presentation/AttendanceLogsPage';
import { bookingRepository } from '../features/bookings/data/bookingRepository';
import { BookingAttendanceEntry, BookingDetail } from '../features/bookings/domain/types';
import { configurationRepository } from '../features/configuration/data/configurationRepository';
import { ConfigurationMastersPage } from '../features/configuration/presentation/ConfigurationMastersPage';
import { verificationRepository, VerificationRepositoryImpl } from '../features/verification/data/verificationRepository';
import { OperationalAlertsPage } from '../features/dashboard/presentation/OperationalAlertsPage';
import { dashboardRepository } from '../features/dashboard/data/dashboardRepository';
import { SupportTicketsPage } from '../features/support/presentation/SupportTicketsPage';
import { TicketDetailModal } from '../features/support/presentation/TicketDetailModal';
import { SupportTicketDetail } from '../features/support/domain/types';
import { BookingsListPage } from '../features/bookings/presentation/BookingsListPage';
import { CandidateMatchingModal } from '../features/bookings/presentation/CandidateMatchingModal';
import { CustomersListPage } from '../features/customers/presentation/CustomersListPage';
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
    it('displays 6 summary cards including Present, Late, Absent, Leave, and Exceptions', async () => {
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
      expect(within(summarySection).getByText('Total Recorded')).toBeInTheDocument();
      expect(within(summarySection).getByText('Present')).toBeInTheDocument();
      expect(within(summarySection).getByText('Late')).toBeInTheDocument();
      expect(within(summarySection).getByText('Absent')).toBeInTheDocument();
      expect(within(summarySection).getByText('Leave')).toBeInTheDocument();
      expect(within(summarySection).getByText('Exceptions')).toBeInTheDocument();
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
    });
  });

  // BUG-13: Notification Templates Channel Filtering
  describe('BUG-13: Notification Templates Filtered by Selected Channel', () => {
    it('filters notification templates by SMS, WHATSAPP, FCM_PUSH, and ALL', async () => {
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

      vi.spyOn(configurationRepository, 'getNotificationTemplates').mockImplementation(async (ch?: string) => {
        if (ch && ch !== 'ALL') {
          return mockTemplates.filter((t) => t.channel === ch);
        }
        return mockTemplates;
      });

      const user = userEvent.setup();
      renderWithProviders(<ConfigurationMastersPage />, '/configuration?tab=templates');

      expect(await screen.findByText('System Notification Templates Registry')).toBeInTheDocument();

      // Click SMS channel filter
      const smsButton = screen.getByRole('button', { name: /^SMS$/i });
      await user.click(smsButton);

      await waitFor(() => {
        expect(screen.getByText('Booking Confirmed SMS')).toBeInTheDocument();
        expect(screen.queryByText('Worker Arrived WhatsApp')).not.toBeInTheDocument();
      });

      // Click WHATSAPP filter
      const waButton = screen.getByRole('button', { name: /^WHATSAPP$/i });
      await user.click(waButton);

      await waitFor(() => {
        expect(screen.getByText('Worker Arrived WhatsApp')).toBeInTheDocument();
        expect(screen.queryByText('Booking Confirmed SMS')).not.toBeInTheDocument();
      });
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
});
