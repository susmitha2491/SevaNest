import { beforeEach, describe, expect, it, vi } from 'vitest';
import { fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { MemoryRouter } from 'react-router-dom';
import { useAuthStore } from '../core/auth/authStore';
import { PERMISSIONS } from '../core/rbac/permissions';
import { httpClient } from '../core/api/httpClient';
import {
  bookingRepository,
  RealBookingRepository,
} from '../features/bookings/data/bookingRepository';
import { BookingAttendanceEntry, BookingDetail } from '../features/bookings/domain/types';
import { AttendanceLogsPage } from '../features/attendance/presentation/AttendanceLogsPage';
import { formatAttendanceTimestamp, hasAuditedCorrection } from '../features/attendance/utils/attendanceHelpers';

const BOOKING_JYOTHI = '01a1b051-a194-77eb-b7ed-69c1f3a7134d'; // -> BK-F3A7134D / Worker Ref BK-01A1B051
const BOOKING_ROHAN = '01a1b052-0000-7000-8000-000000000002';
const BOOKING_ANANYA = '01a1b051-0000-7000-8000-000000000003';
const BOOKING_MEERA = '01a1b051-0000-7000-8000-000000000004';

const TEST_BOOKINGS: BookingDetail[] = [
  {
    id: BOOKING_JYOTHI,
    customerId: 'CUST-1',
    customerName: 'Shah',
    customerPhoneMasked: '+91 98*** **101',
    customerLocality: 'HITEC City',
    serviceCategory: 'House Maid',
    engagementType: 'FULL_TIME_LIVE_OUT',
    timingShift: '09:00 - 17:00',
    salaryBudgetMax: 12000,
    status: 'SERVICE_ACTIVE',
    assignedWorkerId: 'WRK-E757E242',
    assignedWorkerName: 'Jyothi Mandava',
    createdAt: '2026-10-01T09:00:00.000Z',
    serviceStartDate: '2026-12-01',
    platformFeePaid: true,
    platformFeeAmount: 499,
    internalNotes: [],
  },
  {
    id: BOOKING_ROHAN,
    customerId: 'CUST-2',
    customerName: 'Rohan Mehta',
    customerPhoneMasked: '+91 98*** **202',
    customerLocality: 'Kondapur',
    serviceCategory: 'Cook',
    engagementType: 'PART_TIME',
    timingShift: '08:00 - 12:00',
    salaryBudgetMax: 10000,
    status: 'SERVICE_ACTIVE',
    assignedWorkerId: 'WRK-202',
    assignedWorkerName: 'Kamala Devi',
    createdAt: '2026-10-02T09:00:00.000Z',
    serviceStartDate: '2026-12-01',
    platformFeePaid: true,
    platformFeeAmount: 499,
    internalNotes: [],
  },
  {
    id: BOOKING_ANANYA,
    customerId: 'CUST-3',
    customerName: 'Ananya Rao',
    customerPhoneMasked: '+91 98*** **303',
    customerLocality: 'Madhapur',
    serviceCategory: 'Elderly Care',
    engagementType: 'FULL_TIME_LIVE_OUT',
    timingShift: '09:00 - 18:00',
    salaryBudgetMax: 15000,
    status: 'COMPLETED',
    assignedWorkerId: 'WRK-303',
    assignedWorkerName: 'Sita Kumari',
    createdAt: '2026-10-03T09:00:00.000Z',
    serviceStartDate: '2026-12-01',
    platformFeePaid: true,
    platformFeeAmount: 499,
    internalNotes: [],
  },
  {
    id: BOOKING_MEERA,
    customerId: 'CUST-4',
    customerName: 'Meera Nair',
    customerPhoneMasked: '+91 98*** **404',
    customerLocality: 'Jubilee Hills',
    serviceCategory: 'Babysitter',
    engagementType: 'PART_TIME',
    timingShift: '10:00 - 14:00',
    salaryBudgetMax: 11000,
    status: 'COMPLETED',
    assignedWorkerId: 'WRK-404',
    assignedWorkerName: 'Radha Bai',
    createdAt: '2026-10-04T09:00:00.000Z',
    serviceStartDate: '2026-12-01',
    platformFeePaid: true,
    platformFeeAmount: 499,
    internalNotes: [],
  },
];

const TEST_ENTRIES: BookingAttendanceEntry[] = [
  {
    id: 'ATT-1',
    bookingId: BOOKING_JYOTHI,
    workerId: 'WRK-E757E242',
    date: '2026-12-10',
    status: 'PRESENT',
    checkInTime: '2026-12-10T03:30:00.000Z', // 09:00 AM IST
    checkOutTime: '2026-12-10T11:45:00.000Z', // 05:15 PM IST
    note: 'Checked in via Worker App',
    markedByRole: 'WORKER',
    updatedAt: '2026-12-10T11:45:00.000Z',
    history: [],
  },
  {
    id: 'ATT-2',
    bookingId: BOOKING_JYOTHI,
    workerId: 'WRK-E757E242',
    date: '2026-12-08',
    status: 'PRESENT',
    checkInTime: null,
    checkOutTime: null,
    note: null,
    markedByRole: 'ADMIN',
    updatedAt: '2026-12-10T08:31:59.000Z',
    history: [
      {
        id: 'H-2',
        previousStatus: null,
        newStatus: 'PRESENT',
        note: null,
        reason: null,
        actorKind: 'ADMIN',
        changedAt: '2026-12-10T08:31:59.000Z',
      },
    ],
  },
  {
    id: 'ATT-3',
    bookingId: BOOKING_ROHAN,
    workerId: 'WRK-202',
    date: '2026-12-10',
    status: 'LATE',
    checkInTime: '2026-12-10T04:10:00.000Z', // 09:40 AM IST
    checkOutTime: null,
    note: 'Arrived 40 mins late',
    markedByRole: 'WORKER',
    updatedAt: '2026-12-10T04:10:00.000Z',
    history: [],
  },
  {
    id: 'ATT-4',
    bookingId: BOOKING_ANANYA,
    workerId: 'WRK-303',
    date: '2026-12-09',
    status: 'ABSENT',
    checkInTime: null,
    checkOutTime: null,
    note: 'No show reported',
    markedByRole: 'ADMIN',
    updatedAt: '2026-12-09T10:00:00.000Z',
    history: [],
  },
  {
    id: 'ATT-5',
    bookingId: BOOKING_MEERA,
    workerId: 'WRK-404',
    date: '2026-12-09',
    status: 'LEAVE',
    checkInTime: null,
    checkOutTime: null,
    note: 'Approved casual leave',
    markedByRole: 'ADMIN',
    updatedAt: '2026-12-09T09:00:00.000Z',
    history: [],
  },
];

function renderAttendancePage() {
  const client = new QueryClient({
    defaultOptions: {
      queries: { retry: false, gcTime: 0 },
    },
  });
  return render(
    <QueryClientProvider client={client}>
      <MemoryRouter initialEntries={['/attendance']}>
        <AttendanceLogsPage />
      </MemoryRouter>
    </QueryClientProvider>
  );
}

describe('Attendance KPI Interactions & Check-In/Check-Out Mapping', () => {
  beforeEach(() => {
    vi.restoreAllMocks();
    useAuthStore.getState().setSession(
      {
        id: 'super-admin-1',
        name: 'Super Admin',
        email: 'sevanest@admin.in',
        role: 'SUPER_ADMIN',
        permissions: Object.values(PERMISSIONS),
      },
      'tok-super'
    );
  });

  describe('Issue 1 — Interactive Attendance KPI Summary Cards', () => {
    it('renders all 5 KPI cards as accessible interactive buttons with selected states and switches table filters cleanly', async () => {
      const user = userEvent.setup();
      vi.spyOn(bookingRepository as Required<typeof bookingRepository>, 'getAllAttendanceOverview').mockResolvedValue({
        entries: TEST_ENTRIES,
        bookings: TEST_BOOKINGS,
        isComplete: true,
        failedBookingsCount: 0,
      });

      renderAttendancePage();

      const summarySection = await screen.findByRole('region', { name: /Attendance summary/i });
      const table = screen.getByRole('table');
      expect(await within(table).findByText('Sita Kumari')).toBeInTheDocument();

      const totalBtn = within(summarySection).getByRole('button', { name: /Total Recorded/i });
      const presentBtn = within(summarySection).getByRole('button', { name: /Present:/i });
      const lateBtn = within(summarySection).getByRole('button', { name: /Late:/i });
      const absentBtn = within(summarySection).getByRole('button', { name: /Absent:/i });
      const leaveBtn = within(summarySection).getByRole('button', { name: /Leave:/i });

      expect(totalBtn).toHaveAttribute('aria-pressed', 'true');
      expect(totalBtn).toHaveAttribute('data-selected', 'true');
      expect(presentBtn).toHaveAttribute('aria-pressed', 'false');

      const statusSelect = screen.getByLabelText(/Filter by attendance status/i, { selector: 'select' });
      expect(within(totalBtn).getByText('5')).toBeInTheDocument();
      expect(within(presentBtn).getByText('2')).toBeInTheDocument();
      expect(statusSelect).toHaveValue('ALL');

      // Click Present -> shows only PRESENT entries (Jyothi Mandava), syncs dropdown, keeps KPI totals stable
      await user.click(presentBtn);
      expect(presentBtn).toHaveAttribute('aria-pressed', 'true');
      expect(totalBtn).toHaveAttribute('aria-pressed', 'false');
      expect(statusSelect).toHaveValue('PRESENT');
      expect(within(totalBtn).getByText('5')).toBeInTheDocument();
      await waitFor(() => {
        expect(within(table).getAllByText('Jyothi Mandava').length).toBeGreaterThan(0);
        expect(within(table).queryByText('Kamala Devi')).not.toBeInTheDocument();
        expect(within(table).queryByText('Sita Kumari')).not.toBeInTheDocument();
        expect(within(table).queryByText('Radha Bai')).not.toBeInTheDocument();
      });

      // Click Late -> shows only LATE entries (Kamala Devi)
      await user.click(lateBtn);
      expect(lateBtn).toHaveAttribute('aria-pressed', 'true');
      expect(presentBtn).toHaveAttribute('aria-pressed', 'false');
      await waitFor(() => {
        expect(within(table).getByText('Kamala Devi')).toBeInTheDocument();
        expect(within(table).queryByText('Jyothi Mandava')).not.toBeInTheDocument();
      });

      // Click Absent -> shows only ABSENT entries (Sita Kumari)
      await user.click(absentBtn);
      expect(absentBtn).toHaveAttribute('aria-pressed', 'true');
      await waitFor(() => {
        expect(within(table).getByText('Sita Kumari')).toBeInTheDocument();
        expect(within(table).queryByText('Kamala Devi')).not.toBeInTheDocument();
      });

      // Click Leave -> shows only LEAVE entries (Radha Bai)
      await user.click(leaveBtn);
      expect(leaveBtn).toHaveAttribute('aria-pressed', 'true');
      await waitFor(() => {
        expect(within(table).getByText('Radha Bai')).toBeInTheDocument();
        expect(within(table).queryByText('Sita Kumari')).not.toBeInTheDocument();
      });

      // Click Total Recorded -> clears status filter to show all statuses
      await user.click(totalBtn);
      expect(totalBtn).toHaveAttribute('aria-pressed', 'true');
      expect(leaveBtn).toHaveAttribute('aria-pressed', 'false');
      await waitFor(() => {
        expect(within(table).getAllByText('Jyothi Mandava').length).toBeGreaterThan(0);
        expect(within(table).getAllByText('Kamala Devi').length).toBeGreaterThan(0);
        expect(within(table).getByText('Sita Kumari')).toBeInTheDocument();
        expect(within(table).getByText('Radha Bai')).toBeInTheDocument();
      });
    });

    it('preserves active search and date filters when clicking KPI cards, including Total Recorded', async () => {
      const user = userEvent.setup();
      vi.spyOn(bookingRepository as Required<typeof bookingRepository>, 'getAllAttendanceOverview').mockResolvedValue({
        entries: TEST_ENTRIES,
        bookings: TEST_BOOKINGS,
        isComplete: true,
        failedBookingsCount: 0,
      });

      renderAttendancePage();
      const table = screen.getByRole('table');
      await within(table).findByText('Sita Kumari');

      const searchInput = screen.getByPlaceholderText(/Search ref, customer, worker, note/i);
      const serviceDateInput = screen.getByLabelText(/Filter logs by service date/i);

      await user.type(searchInput, 'Kamala');
      fireEvent.change(serviceDateInput, { target: { value: '2026-12-10' } });

      const summarySection = screen.getByRole('region', { name: /Attendance summary/i });
      const presentBtn = within(summarySection).getByRole('button', { name: /Present:/i });
      const totalBtn = within(summarySection).getByRole('button', { name: /Total Recorded/i });

      // Filtering to Present while search='Kamala' matches zero rows
      await user.click(presentBtn);
      await waitFor(() => {
        expect(within(screen.getByRole('table')).getByText(/No attendance records/i)).toBeInTheDocument();
      });

      // Clicking Total Recorded resets ONLY statusFilter; search and date remain applied
      await user.click(totalBtn);
      await waitFor(() => {
        expect(searchInput).toHaveValue('Kamala');
        expect(serviceDateInput).toHaveValue('2026-12-10');
        expect(within(screen.getByRole('table')).getAllByText('Kamala Devi').length).toBeGreaterThan(0);
        expect(within(screen.getByRole('table')).queryByText('Jyothi Mandava')).not.toBeInTheDocument();
      });
    });

    it('resets pagination to page 1 when switching KPI status filter from a later page and supports keyboard activation', async () => {
      const user = userEvent.setup();
      const pagedEntries: BookingAttendanceEntry[] = [
        ...Array.from({ length: 16 }, (_, idx) => ({
          id: `ATT-PAGE-${idx + 1}`,
          bookingId: BOOKING_JYOTHI,
          workerId: 'WRK-E757E242',
          date: `2026-11-${String((idx % 28) + 1).padStart(2, '0')}`,
          status: 'PRESENT' as const,
          checkInTime: null,
          checkOutTime: null,
          note: `Entry ${idx + 1}`,
          markedByRole: 'ADMIN',
          updatedAt: '2026-11-28T09:00:00.000Z',
          history: [],
        })),
        {
          id: 'ATT-PAGE-LATE',
          bookingId: BOOKING_ROHAN,
          workerId: 'WRK-202',
          date: '2026-12-10',
          status: 'LATE',
          checkInTime: '2026-12-10T04:10:00.000Z',
          checkOutTime: null,
          note: 'Late entry',
          markedByRole: 'WORKER',
          updatedAt: '2026-12-10T04:10:00.000Z',
          history: [],
        },
      ];

      vi.spyOn(bookingRepository as Required<typeof bookingRepository>, 'getAllAttendanceOverview').mockResolvedValue({
        entries: pagedEntries,
        bookings: TEST_BOOKINGS,
        isComplete: true,
        failedBookingsCount: 0,
      });

      renderAttendancePage();
      expect(await screen.findByText(/Page 1 of 2/i)).toBeInTheDocument();

      // Advance to Page 2
      await user.click(screen.getByRole('button', { name: /Next page/i }));
      expect(await screen.findByText(/Page 2 of 2/i)).toBeInTheDocument();

      // Activate Late KPI via keyboard focus + Enter/Space -> resets cleanly to Page 1 of 1
      const summarySection = screen.getByRole('region', { name: /Attendance summary/i });
      const lateBtn = within(summarySection).getByRole('button', { name: /Late:/i });
      lateBtn.focus();
      await user.keyboard('{Enter}');

      expect(await screen.findByText(/Page 1 of 1/i)).toBeInTheDocument();
      expect(lateBtn).toHaveAttribute('aria-pressed', 'true');
      expect(within(screen.getByRole('table')).getByText('Kamala Devi')).toBeInTheDocument();

      // Spacebar activation back to Total Recorded
      const totalBtn = within(summarySection).getByRole('button', { name: /Total Recorded/i });
      totalBtn.focus();
      await user.keyboard(' ');
      expect(await screen.findByText(/Page 1 of 2/i)).toBeInTheDocument();
      expect(totalBtn).toHaveAttribute('aria-pressed', 'true');
    });
  });

  describe('Issue 2 — Check-In / Check-Out Backend Mapping, IST Formatting & Fallback', () => {
    it('maps backend checkInAt, checkOutAt, numeric epoch strings, and nested timestamps in RealBookingRepository without fabricating nulls', async () => {
      const repo = new RealBookingRepository();
      vi.spyOn(httpClient, 'get').mockResolvedValue({
        data: {
          data: [
            {
              id: 'real-with-timestamps',
              bookingId: BOOKING_JYOTHI,
              workerId: 'WRK-E757E242',
              date: '2026-12-10',
              status: 'PRESENT',
              checkInAt: '2026-12-10T03:30:00.000Z',
              checkOutAt: '2026-12-10T11:45:00.000Z',
              recordedBy: 'WORKER',
              updatedAt: '2026-12-10T11:45:00.000Z',
              history: [],
            },
            {
              id: 'real-nested-object-timestamps',
              bookingId: BOOKING_JYOTHI,
              workerId: 'WRK-E757E242',
              date: '2026-12-09',
              status: 'LATE',
              timestamps: {
                checkInAt: { at: '2026-12-09T04:05:00.000Z' },
                checkOutAt: '1765283400000', // 2025/2026 epoch ms formatted as string
              },
              recordedBy: 'WORKER',
              updatedAt: '2026-12-09T12:30:00.000Z',
              history: [],
            },
            {
              id: 'real-admin-null-timestamps',
              bookingId: BOOKING_JYOTHI,
              workerId: 'WRK-E757E242',
              date: '2026-12-08',
              status: 'PRESENT',
              checkInAt: null,
              checkOutAt: null,
              recordedBy: 'ADMIN',
              updatedAt: '2026-12-10T08:31:59.000Z',
              history: [
                {
                  from: null,
                  to: 'PRESENT',
                  note: null,
                  reason: null,
                  actorUserId: 'ADMIN-1',
                  actorKind: 'ADMIN',
                  at: '2026-12-10T08:31:59.000Z',
                },
              ],
            },
          ],
          meta: { page: 1, limit: 20, total: 3, totalPages: 1 },
        },
        headers: {},
      } as never);

      const page = await repo.getBookingAttendancePage(BOOKING_JYOTHI, { page: 1, limit: 20 });
      expect(page.items).toHaveLength(3);

      expect(page.items[0].checkInTime).toBe('2026-12-10T03:30:00.000Z');
      expect(page.items[0].checkOutTime).toBe('2026-12-10T11:45:00.000Z');
      expect(formatAttendanceTimestamp(page.items[0].checkInTime)).toBe('09:00 AM');
      expect(formatAttendanceTimestamp(page.items[0].checkOutTime)).toBe('05:15 PM');

      expect(page.items[1].checkInTime).toBe('2026-12-09T04:05:00.000Z');
      expect(page.items[1].checkOutTime).toBe('1765283400000');
      expect(formatAttendanceTimestamp(page.items[1].checkInTime)).toBe('09:35 AM');
      expect(formatAttendanceTimestamp(page.items[1].checkOutTime)).toMatch(/^\d{2}:\d{2} (AM|PM)$/);

      // Null timestamps stay strictly null and format as 'Not captured' (never substituted from updatedAt or history[].at)
      expect(page.items[2].checkInTime).toBeNull();
      expect(page.items[2].checkOutTime).toBeNull();
      expect(formatAttendanceTimestamp(page.items[2].checkInTime)).toBe('Not captured');
      expect(formatAttendanceTimestamp(page.items[2].checkOutTime)).toBe('Not captured');
    });

    it('renders actual IST timestamps in the Attendance table & Detail modal while preserving Not captured when null', async () => {
      const user = userEvent.setup();
      vi.spyOn(bookingRepository as Required<typeof bookingRepository>, 'getAllAttendanceOverview').mockResolvedValue({
        entries: TEST_ENTRIES,
        bookings: TEST_BOOKINGS,
        isComplete: true,
        failedBookingsCount: 0,
      });

      renderAttendancePage();

      const table = screen.getByRole('table');
      expect(await within(table).findByText('09:00 AM')).toBeInTheDocument();
      expect(within(table).getByText('05:15 PM')).toBeInTheDocument();
      expect(within(table).getByText('09:40 AM')).toBeInTheDocument();
      expect(within(table).getAllByText('Not captured').length).toBeGreaterThanOrEqual(4);

      // Open Details modal on ATT-1 (Jyothi Mandava, 10 Dec 2026 with checkIn+checkOut)
      const jyothiRow = within(table).getByText('09:00 AM').closest('tr');
      if (!jyothiRow) {
        throw new Error('Expected Attendance row for 09:00 AM check-in');
      }
      await user.click(within(jyothiRow).getByRole('button', { name: /^Details$/i }));

      const dialog = await screen.findByRole('dialog');
      expect(within(dialog).getByText('09:00 AM')).toBeInTheDocument();
      expect(within(dialog).getByText('05:15 PM')).toBeInTheDocument();
      expect(within(dialog).getByText(/Worker Ref: BK-01A1B051/i)).toBeInTheDocument();
    });

    it('retrieves Worker App check-in and check-out timestamps end-to-end via RealBookingRepository.getAllAttendanceOverview for BK-01A1B051 / BK-F3A7134D', async () => {
      const repo = new RealBookingRepository();
      vi.spyOn(httpClient, 'get').mockImplementation(async (url: string) => {
        if (url === '/admin/customers') {
          return {
            data: { data: [{ userId: '01a1b04b-b163-7396-9366-48d370c8602e', fullName: 'Shah' }], meta: { total: 1 } },
          } as never;
        }
        if (url === '/admin/workers') {
          return {
            data: { data: [{ id: '01a11ef1-96ff-7719-94eb-ac2ee757e242', fullName: 'Jyothi Mandava' }], meta: { total: 1 } },
          } as never;
        }
        if (url === '/admin/bookings') {
          return {
            data: {
              data: [
                {
                  id: BOOKING_JYOTHI,
                  status: 'ACTIVE',
                  workerId: '01a11ef1-96ff-7719-94eb-ac2ee757e242',
                  customerUserId: '01a1b04b-b163-7396-9366-48d370c8602e',
                  startDate: '2026-11-06',
                  area: { name: 'HITEC City' },
                  category: { name: 'Cook' },
                },
              ],
              meta: { page: 1, limit: 100, total: 1 },
            },
          } as never;
        }
        if (url === `/admin/attendance/bookings/${BOOKING_JYOTHI}`) {
          return {
            data: {
              data: [
                {
                  id: 'att-checkout-complete',
                  bookingId: BOOKING_JYOTHI,
                  date: '2026-12-15',
                  status: 'PRESENT',
                  note: null,
                  checkInAt: '2026-12-15T04:17:04.020Z', // 09:47 AM IST
                  checkOutAt: '2026-12-15T10:30:00.000Z', // 04:00 PM IST
                  recordedBy: 'WORKER',
                  updatedAt: '2026-12-15T10:30:00.000Z',
                  workerId: '01a11ef1-96ff-7719-94eb-ac2ee757e242',
                  history: [],
                },
                {
                  id: '01a272c4-b615-72e8-9f6e-756a90af39cf',
                  bookingId: BOOKING_JYOTHI,
                  date: '2026-12-14',
                  status: 'PRESENT',
                  note: null,
                  checkInAt: '2026-12-14T04:17:04.020Z', // 09:47 AM IST
                  checkOutAt: null, // Shift in progress — no checkout yet
                  recordedBy: 'WORKER',
                  updatedAt: '2026-12-14T04:17:04.021Z',
                  workerId: '01a11ef1-96ff-7719-94eb-ac2ee757e242',
                  history: [
                    {
                      from: null,
                      to: 'PRESENT',
                      note: 'Checked in',
                      reason: null,
                      actorKind: 'WORKER',
                      at: '2026-12-14T04:17:04.120Z',
                    },
                  ],
                },
                {
                  id: 'att-admin-no-timestamps',
                  bookingId: BOOKING_JYOTHI,
                  date: '2026-12-10',
                  status: 'PRESENT',
                  note: null,
                  checkInAt: null,
                  checkOutAt: null,
                  recordedBy: 'ADMIN',
                  updatedAt: '2026-12-10T09:43:02.807Z',
                  workerId: '01a11ef1-96ff-7719-94eb-ac2ee757e242',
                  history: [],
                },
              ],
              meta: { page: 1, limit: 100, total: 3 },
            },
            headers: {},
          } as never;
        }
        return { data: { data: [] } } as never;
      });

      const overview = await repo.getAllAttendanceOverview();
      expect(overview.isComplete).toBe(true);
      expect(overview.entries).toHaveLength(3);

      // Completed shift with both Worker App check-in and check-out
      expect(formatAttendanceTimestamp(overview.entries[0].checkInTime)).toBe('09:47 AM');
      expect(formatAttendanceTimestamp(overview.entries[0].checkOutTime)).toBe('04:00 PM');

      // Shift in progress: check-in captured (09:47 AM), check-out still null -> Not captured
      expect(formatAttendanceTimestamp(overview.entries[1].checkInTime)).toBe('09:47 AM');
      expect(overview.entries[1].checkOutTime).toBeNull();
      expect(formatAttendanceTimestamp(overview.entries[1].checkOutTime)).toBe('Not captured');

      // Admin-recorded entry without check-in/check-out keeps Not captured cleanly
      expect(overview.entries[2].checkInTime).toBeNull();
      expect(overview.entries[2].checkOutTime).toBeNull();
      expect(formatAttendanceTimestamp(overview.entries[2].checkInTime)).toBe('Not captured');
      expect(formatAttendanceTimestamp(overview.entries[2].checkOutTime)).toBe('Not captured');
    });

    it('matches Worker App booking reference BK-01A1B051 alongside Admin Portal BK-F3A7134D in attendance search', async () => {
      const user = userEvent.setup();
      vi.spyOn(bookingRepository as Required<typeof bookingRepository>, 'getAllAttendanceOverview').mockResolvedValue({
        entries: [
          {
            id: '01a272c4-b615-72e8-9f6e-756a90af39cf',
            bookingId: BOOKING_JYOTHI,
            workerId: 'WRK-E757E242',
            date: '2026-12-14',
            status: 'PRESENT',
            checkInTime: '2026-12-14T04:17:04.020Z',
            checkOutTime: null,
            note: null,
            markedByRole: 'WORKER',
            updatedAt: '2026-12-14T04:17:04.021Z',
            history: [],
          },
          TEST_ENTRIES[2], // Kamala Devi (BOOKING_ROHAN)
        ],
        bookings: TEST_BOOKINGS,
        isComplete: true,
        failedBookingsCount: 0,
      });

      renderAttendancePage();
      const table = screen.getByRole('table');
      expect(await within(table).findByText('09:47 AM')).toBeInTheDocument();

      const searchInput = screen.getByPlaceholderText(/Search ref, customer, worker, note/i);
      await user.type(searchInput, 'BK-01A1B051');

      await waitFor(() => {
        expect(within(table).getByText('09:47 AM')).toBeInTheDocument();
        expect(within(table).getByText('Not captured')).toBeInTheDocument();
        expect(within(table).queryByText('Kamala Devi')).not.toBeInTheDocument();
      });
    });
  });

  describe('Issue 3 — Worker App Check-In/Check-Out vs Audited Correction Classification', () => {
    it('does not classify normal Worker App check-in or check-out (PRESENT -> PRESENT with Checked out note) as Audited Correction while preserving check-out event in Details', async () => {
      const user = userEvent.setup();
      const workerCheckInOutEntry: BookingAttendanceEntry = {
        id: '01a272c4-b615-72e8-9f6e-756a90af39cf',
        bookingId: BOOKING_JYOTHI,
        workerId: '01a11ef1-96ff-7719-94eb-ac2ee757e242',
        date: '2026-12-14',
        status: 'PRESENT',
        checkInTime: '2026-12-14T04:17:04.020Z', // 09:47 AM IST
        checkOutTime: '2026-12-14T04:28:26.414Z', // 09:58 AM IST
        note: null,
        markedByRole: 'WORKER',
        updatedAt: '2026-12-14T04:28:26.415Z',
        history: [
          {
            id: 'h-checkin',
            previousStatus: null,
            newStatus: 'PRESENT',
            note: 'Checked in',
            reason: null,
            actorKind: 'WORKER',
            changedAt: '2026-12-14T04:17:04.120Z',
          },
          {
            id: 'h-checkout',
            previousStatus: 'PRESENT',
            newStatus: 'PRESENT',
            note: 'Checked out',
            reason: null,
            actorKind: 'WORKER',
            changedAt: '2026-12-14T04:28:26.422Z',
          },
        ],
      };

      expect(hasAuditedCorrection(workerCheckInOutEntry)).toBe(false);

      vi.spyOn(bookingRepository as Required<typeof bookingRepository>, 'getAllAttendanceOverview').mockResolvedValue({
        entries: [workerCheckInOutEntry],
        bookings: [TEST_BOOKINGS[0]],
        isComplete: true,
        failedBookingsCount: 0,
      });

      renderAttendancePage();

      const table = screen.getByRole('table');
      expect(await within(table).findByText('09:47 AM')).toBeInTheDocument();
      expect(within(table).getByText('09:58 AM')).toBeInTheDocument();
      expect(within(table).getByText('Worker App')).toBeInTheDocument();

      // Table must NOT display Audited Correction badge for normal Worker check-out
      expect(within(table).queryByText('Audited Correction')).not.toBeInTheDocument();

      // Open Details modal: warning banner must NOT show, while Checked out audit event IS preserved
      await user.click(within(table).getByRole('button', { name: /^Details$/i }));
      const dialog = await screen.findByRole('dialog');
      expect(within(dialog).queryByText(/Audited Correction:/i)).not.toBeInTheDocument();
      expect(within(dialog).getByText(/Worker App/i)).toBeInTheDocument();
      expect(within(dialog).getByText(/Note: Checked out/i)).toBeInTheDocument();
      expect(within(dialog).getByText(/· By WORKER/i)).toBeInTheDocument();
    });

    it('continues classifying genuine admin corrections (including same-status verified corrections with reason) as Audited Correction across table and Details modal', async () => {
      const user = userEvent.setup();
      const adminCorrectedEntry: BookingAttendanceEntry = {
        id: 'att-admin-corr-1',
        bookingId: BOOKING_ROHAN,
        workerId: 'WRK-202',
        date: '2026-12-13',
        status: 'PRESENT',
        checkInTime: '2026-12-13T04:17:00.000Z',
        checkOutTime: '2026-12-13T04:28:00.000Z',
        note: 'Verified regular arrival',
        markedByRole: 'WORKER',
        updatedAt: '2026-12-14T05:00:00.000Z',
        history: [
          {
            id: 'h-w-in',
            previousStatus: null,
            newStatus: 'PRESENT',
            note: 'Checked in',
            reason: null,
            actorKind: 'WORKER',
            changedAt: '2026-12-13T04:17:00.000Z',
          },
          {
            id: 'h-w-out',
            previousStatus: 'PRESENT',
            newStatus: 'PRESENT',
            note: 'Checked out',
            reason: null,
            actorKind: 'WORKER',
            changedAt: '2026-12-13T04:28:00.000Z',
          },
          {
            id: 'h-a-corr',
            previousStatus: 'PRESENT',
            newStatus: 'PRESENT',
            note: 'Verified regular arrival',
            reason: 'Routine admin verification',
            actorKind: 'ADMIN',
            changedAt: '2026-12-14T05:00:00.000Z',
          },
        ],
      };

      expect(hasAuditedCorrection(adminCorrectedEntry)).toBe(true);

      vi.spyOn(bookingRepository as Required<typeof bookingRepository>, 'getAllAttendanceOverview').mockResolvedValue({
        entries: [adminCorrectedEntry],
        bookings: [TEST_BOOKINGS[1]],
        isComplete: true,
        failedBookingsCount: 0,
      });

      renderAttendancePage();

      const table = screen.getByRole('table');
      expect(await within(table).findByText('Audited Correction')).toBeInTheDocument();

      await user.click(within(table).getByRole('button', { name: /^Details$/i }));
      const dialog = await screen.findByRole('dialog');
      expect(within(dialog).getByText(/Audited Correction:/i)).toBeInTheDocument();
      expect(within(dialog).getByText(/Reason: Routine admin verification/i)).toBeInTheDocument();
      expect(within(dialog).getByText(/Note: Checked out/i)).toBeInTheDocument();
    });

    it('handles normal check-in only without Audited Correction and keeps hypothetical WORKER status transitions flagged', () => {
      const checkInOnly: BookingAttendanceEntry = {
        id: 'att-in-only',
        bookingId: BOOKING_JYOTHI,
        workerId: 'WRK-1',
        date: '2026-12-14',
        status: 'PRESENT',
        history: [
          {
            id: 'h1',
            previousStatus: null,
            newStatus: 'PRESENT',
            note: 'Checked in',
            reason: null,
            actorKind: 'WORKER',
            changedAt: '2026-12-14T04:17:04.120Z',
          },
        ],
      };
      expect(hasAuditedCorrection(checkInOnly)).toBe(false);

      const workerStatusTransition: BookingAttendanceEntry = {
        id: 'att-w-change',
        bookingId: BOOKING_JYOTHI,
        workerId: 'WRK-1',
        date: '2026-12-14',
        status: 'LATE',
        history: [
          {
            id: 'h2',
            previousStatus: 'ABSENT',
            newStatus: 'LATE',
            note: null,
            reason: null,
            actorKind: 'WORKER',
            changedAt: '2026-12-14T05:00:00.000Z',
          },
        ],
      };
      expect(hasAuditedCorrection(workerStatusTransition)).toBe(true);
    });
  });
});
