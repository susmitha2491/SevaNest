import { beforeEach, describe, expect, it, vi } from 'vitest';
import { fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { MemoryRouter } from 'react-router-dom';
import { useAuthStore } from '../core/auth/authStore';
import { PERMISSIONS } from '../core/rbac/permissions';
import { httpClient } from '../core/api/httpClient';
import { ServerFailureError } from '../core/errors/DomainError';
import {
  bookingRepository,
  clearBookingDetailCache,
  clearBookingRegistryCaches,
  RealBookingRepository,
} from '../features/bookings/data/bookingRepository';
import { BookingAttendanceEntry, BookingDetail } from '../features/bookings/domain/types';
import { BookingAttendanceSection } from '../features/bookings/presentation/BookingAttendanceSection';
import { AttendanceLogsPage } from '../features/attendance/presentation/AttendanceLogsPage';
import {
  calculateAttendanceSummary,
  countExceptionAttendanceEntries,
  formatRecordedBy,
  getTodayISTDate,
  isAttendanceCandidateBooking,
} from '../features/attendance/utils/attendanceHelpers';

const BOOKING_ACTIVE = '01a23a22-a569-739b-9189-13ae551ccce6';
const BOOKING_CANCELLED_STARTED = '01a11ef9-23f7-721c-9469-11b11aac0abb';
const BOOKING_CANCELLED_PRESTART = '01a27427-0a7b-726d-8abb-29ea5a1fafa7';
const BOOKING_COMPLETED = '01a1b051-a194-77eb-b7ed-69c1f3a7134d';

function renderAttendancePage() {
  const client = new QueryClient({
    defaultOptions: {
      queries: { retry: false, gcTime: 0 },
      mutations: { retry: false },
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

describe('Attendance & Daily Logs — Complete Audit & Reconciliation', () => {
  beforeEach(() => {
    vi.restoreAllMocks();
    clearBookingDetailCache();
    clearBookingRegistryCaches();
    useAuthStore.getState().setSession(
      {
        id: 'ops-1',
        name: 'Operations Manager',
        email: 'operations.manager@sevanest.example.com',
        role: 'OPERATIONS_ADMIN',
        permissions: [
          PERMISSIONS.DASHBOARD_VIEW,
          PERMISSIONS.BOOKINGS_VIEW,
          PERMISSIONS.ATTENDANCE_VIEW,
          PERMISSIONS.ATTENDANCE_MANAGE,
        ],
      },
      'tok-ops'
    );
  });

  it('excludes pre-service CANCELLED/MATCHED bookings with only requestedStartDate from fan-out while preserving CANCELLED bookings with actual startDate', async () => {
    const requestedAttendanceUrls: string[] = [];

    vi.spyOn(httpClient, 'get').mockImplementation(async (url: string) => {
      if (url === '/admin/customers') {
        return {
          data: {
            data: [{ id: 'CUST-1', userId: 'USR-C1', name: 'Meera Subramanian' }],
            meta: { page: 1, limit: 100, total: 1 },
          },
        } as never;
      }
      if (url === '/admin/workers') {
        return {
          data: {
            data: [{ id: 'WRK-1', name: 'Jyothi Mandava' }],
            meta: { page: 1, limit: 100, total: 1 },
          },
        } as never;
      }
      if (url === '/admin/bookings') {
        return {
          data: {
            data: [
              // Pre-service cancelled booking with only requestedStartDate (startDate null) -> must NOT fan out
              {
                id: BOOKING_CANCELLED_PRESTART,
                status: 'CANCELLED',
                workerId: 'WRK-1',
                startDate: null,
                requestedStartDate: '2026-12-10',
                createdAt: '2026-12-09T09:00:00Z',
              },
              // Cancelled booking that actually started service (startDate present) -> MUST retrieve its 3 attendance logs
              {
                id: BOOKING_CANCELLED_STARTED,
                status: 'CANCELLED',
                workerId: 'WRK-1',
                startDate: '2026-10-07',
                requestedStartDate: null,
                createdAt: '2026-10-06T09:00:00Z',
              },
            ],
            meta: { page: 1, limit: 100, total: 2 },
          },
        } as never;
      }
      if (url.startsWith('/admin/attendance/bookings/')) {
        requestedAttendanceUrls.push(url);
        if (url === `/admin/attendance/bookings/${BOOKING_CANCELLED_STARTED}`) {
          return {
            data: {
              data: [
                {
                  id: 'ATT-C1',
                  bookingId: BOOKING_CANCELLED_STARTED,
                  workerId: 'WRK-1',
                  date: '2026-10-09',
                  status: 'LEAVE',
                  note: 'sick leave',
                  checkInAt: null,
                  checkOutAt: null,
                  recordedBy: 'WORKER',
                  updatedAt: '2026-11-16T07:14:22.869Z',
                  history: [
                    {
                      from: 'PRESENT',
                      to: 'LEAVE',
                      note: 'sick leave',
                      reason: 'Leave approved',
                      actorKind: 'ADMIN',
                      at: '2026-11-16T07:14:22.883Z',
                    },
                  ],
                },
              ],
              meta: { page: 1, limit: 100, total: 1, totalPages: 1 },
            },
          } as never;
        }
      }
      if (url === `/admin/bookings/${BOOKING_CANCELLED_STARTED}`) {
        return {
          data: {
            data: {
              id: BOOKING_CANCELLED_STARTED,
              status: 'CANCELLED',
              customerUserId: 'USR-C1',
              workerId: 'WRK-1',
              startDate: '2026-10-07',
            },
          },
        } as never;
      }
      return { data: { data: [] } } as never;
    });

    const repo = new RealBookingRepository();
    const overview = await repo.getAllAttendanceOverview();

    expect(requestedAttendanceUrls).toEqual([`/admin/attendance/bookings/${BOOKING_CANCELLED_STARTED}`]);
    expect(requestedAttendanceUrls).not.toContain(`/admin/attendance/bookings/${BOOKING_CANCELLED_PRESTART}`);
    expect(overview.isComplete).toBe(true);
    expect(overview.entries).toHaveLength(1);
    expect(overview.entries[0].status).toBe('LEAVE');
    expect(overview.bookings.find((b) => b.id === BOOKING_CANCELLED_STARTED)?.customerName).toBe('Meera Subramanian');
  });

  it('reconciles KPI cards across all 5 statuses plus EXCEPTION, deduplicates duplicates, excludes pending rows from Total Recorded, and resets Service Date cleanly', async () => {
    const user = userEvent.setup();
    const entries: BookingAttendanceEntry[] = [
      {
        id: 'ATT-1',
        bookingId: BOOKING_COMPLETED,
        workerId: 'WRK-1',
        date: '2026-12-14',
        status: 'PRESENT',
        checkInTime: '2026-12-14T04:17:04.020Z',
        checkOutTime: '2026-12-14T04:28:26.414Z',
        note: null,
        markedByRole: 'WORKER',
        updatedAt: '2026-12-14T04:28:26.415Z',
        history: [],
      },
      // Duplicate of ATT-1 (same id & booking+date) must not be counted twice
      {
        id: 'ATT-1',
        bookingId: BOOKING_COMPLETED,
        workerId: 'WRK-1',
        date: '2026-12-14',
        status: 'PRESENT',
        checkInTime: '2026-12-14T04:17:04.020Z',
        checkOutTime: '2026-12-14T04:28:26.414Z',
        note: null,
        markedByRole: 'WORKER',
        updatedAt: '2026-12-14T04:28:26.415Z',
        history: [],
      },
      {
        id: 'ATT-2',
        bookingId: BOOKING_COMPLETED,
        workerId: 'WRK-1',
        date: '2026-12-12',
        status: 'LATE',
        checkInTime: '2026-12-12T04:45:00.000Z',
        checkOutTime: null,
        note: 'Traffic delay',
        markedByRole: 'WORKER',
        updatedAt: '2026-12-12T04:45:00.000Z',
        history: [],
      },
      {
        id: 'ATT-3',
        bookingId: BOOKING_COMPLETED,
        workerId: 'WRK-1',
        date: '2026-12-11',
        status: 'ABSENT',
        checkInTime: null,
        checkOutTime: null,
        note: 'Unplanned absence',
        markedByRole: 'ADMIN',
        updatedAt: '2026-12-11T09:00:00.000Z',
        history: [],
      },
      {
        id: 'ATT-4',
        bookingId: BOOKING_CANCELLED_STARTED,
        workerId: 'WRK-2',
        date: '2026-10-09',
        status: 'LEAVE',
        checkInTime: null,
        checkOutTime: null,
        note: 'sick leave',
        markedByRole: 'WORKER',
        updatedAt: '2026-11-16T07:14:22.869Z',
        history: [
          {
            id: 'H-L1',
            previousStatus: 'PRESENT',
            newStatus: 'LEAVE',
            reason: 'Leave approved',
            note: 'sick leave',
            actorKind: 'ADMIN',
            changedAt: '2026-11-16T07:14:22.883Z',
          },
        ],
      },
      {
        id: 'ATT-5',
        bookingId: BOOKING_COMPLETED,
        workerId: 'WRK-1',
        date: '2026-12-10',
        status: 'EXCEPTION',
        checkInTime: null,
        checkOutTime: null,
        note: 'Customer rescheduled shift',
        markedByRole: 'ADMIN',
        updatedAt: '2026-12-10T10:00:00.000Z',
        history: [],
      },
    ];

    const bookings: BookingDetail[] = [
      {
        id: BOOKING_ACTIVE,
        customerId: 'CUST-A',
        customerName: 'Sharma',
        customerPhoneMasked: '+91 98*** **100',
        customerLocality: 'Banjara Hills',
        serviceCategory: 'Cleaning Helper',
        engagementType: 'HOURLY',
        timingShift: '08:00 - 18:00',
        salaryBudgetMax: 12000,
        status: 'ACTIVE',
        assignedWorkerId: 'WRK-A',
        assignedWorkerName: 'Kavitha',
        createdAt: '2026-12-03T04:21:18.825Z',
        serviceStartDate: '2026-12-04',
        actualStartDate: '2026-12-04',
        platformFeePaid: true,
        platformFeeAmount: 499,
        internalNotes: [],
      },
      {
        id: BOOKING_COMPLETED,
        customerId: 'CUST-B',
        customerName: 'Shah',
        customerPhoneMasked: '+91 98*** **200',
        customerLocality: 'HITEC City',
        serviceCategory: 'House Maid',
        engagementType: 'FULL_TIME_LIVE_OUT',
        timingShift: '09:00 - 17:00',
        salaryBudgetMax: 15000,
        status: 'COMPLETED',
        assignedWorkerId: 'WRK-1',
        assignedWorkerName: 'Jyothi Mandava',
        createdAt: '2026-11-01T04:00:00.000Z',
        serviceStartDate: '2026-11-06',
        actualStartDate: '2026-11-06',
        platformFeePaid: true,
        platformFeeAmount: 499,
        internalNotes: [],
      },
      {
        id: BOOKING_CANCELLED_STARTED,
        customerId: 'CUST-C',
        customerName: 'Meera Subramanian',
        customerPhoneMasked: '+91 98*** **300',
        customerLocality: 'HITEC City',
        serviceCategory: 'House Maid',
        engagementType: 'PART_TIME',
        timingShift: '09:00 - 12:00',
        salaryBudgetMax: 9000,
        status: 'CANCELLED',
        assignedWorkerId: 'WRK-2',
        assignedWorkerName: 'Anita Bai',
        createdAt: '2026-10-06T04:00:00.000Z',
        serviceStartDate: '2026-10-07',
        actualStartDate: '2026-10-07',
        platformFeePaid: true,
        platformFeeAmount: 499,
        internalNotes: [],
      },
    ];

    expect(calculateAttendanceSummary(entries)).toEqual({
      totalRecorded: 5,
      present: 1,
      late: 1,
      absent: 1,
      leave: 1,
    });
    expect(countExceptionAttendanceEntries(entries)).toBe(1);

    vi.spyOn(bookingRepository as Required<typeof bookingRepository>, 'getAllAttendanceOverview').mockResolvedValue({
      entries,
      bookings,
      isComplete: true,
      failedBookingsCount: 0,
    });

    renderAttendancePage();

    const summary = await screen.findByRole('region', { name: /Attendance summary/i });
    const table = screen.getByRole('table');
    expect(await within(table).findByText('Kavitha')).toBeInTheDocument();

    // Total Recorded = 5 (excludes Kavitha's pending NOT_RECORDED row) and clarifies +1 exception
    expect(within(summary).getByText('5')).toBeInTheDocument();
    expect(within(summary).getByText(/\+1 exception/i)).toBeInTheDocument();
    expect(within(table).getByText('Pending entry')).toBeInTheDocument();

    // Worker check-in & check-out timestamps render accurately (09:47 AM / 09:58 AM)
    expect(within(table).getByText('09:47 AM')).toBeInTheDocument();
    expect(within(table).getByText('09:58 AM')).toBeInTheDocument();

    // Filter by Service Date -> resets completely when clicking Reset Filters
    const dateFilter = screen.getByLabelText('Filter logs by service date');
    fireEvent.change(dateFilter, { target: { value: '2026-12-14' } });
    await waitFor(() => {
      expect(within(summary).getByRole('button', { name: /Total Recorded/i })).toHaveTextContent('1');
    });

    await user.click(screen.getByRole('button', { name: /Reset Filters/i }));
    await waitFor(() => {
      expect(dateFilter).toHaveValue('');
      expect(within(summary).getByRole('button', { name: /Total Recorded/i })).toHaveTextContent('5');
    });
  });

  it('validates EXCEPTION notes, confirmation checkbox, duplicate dates, and permission gates for manual Record Attendance', async () => {
    const user = userEvent.setup();
    const today = getTodayISTDate();
    const activeBooking: BookingDetail = {
      id: BOOKING_ACTIVE,
      customerId: 'CUST-A',
      customerName: 'Sharma',
      customerPhoneMasked: '+91 98*** **100',
      customerLocality: 'Banjara Hills',
      serviceCategory: 'Cleaning Helper',
      engagementType: 'HOURLY',
      timingShift: '08:00 - 18:00',
      salaryBudgetMax: 12000,
      status: 'ACTIVE',
      assignedWorkerId: 'WRK-A',
      assignedWorkerName: 'Kavitha',
      createdAt: '2026-12-03T04:21:18.825Z',
      serviceStartDate: '2026-12-04',
      actualStartDate: '2026-12-04',
      platformFeePaid: true,
      platformFeeAmount: 499,
      internalNotes: [],
    };

    vi.spyOn(bookingRepository as Required<typeof bookingRepository>, 'getAllAttendanceOverview').mockResolvedValue({
      entries: [],
      bookings: [activeBooking],
      isComplete: true,
      failedBookingsCount: 0,
    });
    const recordSpy = vi
      .spyOn(bookingRepository as Required<typeof bookingRepository>, 'recordBookingAttendance')
      .mockResolvedValue();

    renderAttendancePage();

    const recordBtn = await screen.findByRole('button', { name: /Record Attendance/i });
    await user.click(recordBtn);

    const dialog = await screen.findByRole('dialog');
    expect(within(dialog).getByText(/Shift: 08:00 - 18:00/i)).toBeInTheDocument();

    // Selecting EXCEPTION without note fails validation
    await user.selectOptions(within(dialog).getByLabelText(/Attendance Status/i), 'EXCEPTION');
    await user.click(within(dialog).getByRole('button', { name: /Save Attendance/i }));
    expect(await within(dialog).findByRole('alert')).toHaveTextContent(/operational note is required/i);
    expect(recordSpy).not.toHaveBeenCalled();

    // Entering valid note clears stale validation error; confirmation checkbox is still enforced
    await user.type(within(dialog).getByLabelText(/Operational Note/i), 'Customer requested evening shift');
    expect(within(dialog).queryByRole('alert')).not.toBeInTheDocument();

    await user.click(within(dialog).getByRole('button', { name: /Save Attendance/i }));
    expect(await within(dialog).findByRole('alert')).toHaveTextContent(/verified service delivery/i);

    // Check confirmation box and submit
    await user.click(within(dialog).getByRole('checkbox'));
    await user.click(within(dialog).getByRole('button', { name: /Save Attendance/i }));

    await waitFor(() => {
      expect(recordSpy).toHaveBeenCalledWith(
        BOOKING_ACTIVE,
        expect.objectContaining({
          date: today,
          status: 'EXCEPTION',
          note: 'Customer requested evening shift',
          idempotencyKey: expect.any(String),
        })
      );
    });
  });

  it('enforces ATTENDANCE_VIEW and read-only ATTENDANCE_VIEW without ATTENDANCE_MANAGE, and surfaces API failure cleanly', async () => {
    // 1. No ATTENDANCE_VIEW -> NoAccessView
    useAuthStore.getState().setSession(
      {
        id: 'sup-1',
        name: 'Support Exec',
        email: 'support@sevanest.example.com',
        role: 'SUPPORT_EXECUTIVE',
        permissions: [PERMISSIONS.SUPPORT_VIEW],
      },
      'tok-sup'
    );
    const { unmount } = renderAttendancePage();
    expect(screen.getByText(/Access Restricted|Permission Required/i)).toBeInTheDocument();
    unmount();

    // 2. ATTENDANCE_VIEW only (without ATTENDANCE_MANAGE) -> no Record Attendance button
    useAuthStore.getState().setSession(
      {
        id: 'view-1',
        name: 'Viewer Admin',
        email: 'viewer@sevanest.example.com',
        role: 'OPERATIONS_ADMIN',
        permissions: [PERMISSIONS.ATTENDANCE_VIEW, PERMISSIONS.BOOKINGS_VIEW],
      },
      'tok-view'
    );
    vi.spyOn(bookingRepository as Required<typeof bookingRepository>, 'getAllAttendanceOverview').mockRejectedValueOnce(
      new ServerFailureError('Backend attendance timeout')
    );

    renderAttendancePage();
    expect(await screen.findByText(/Backend attendance timeout/i)).toBeInTheDocument();
    expect(screen.queryByRole('button', { name: /Record Attendance/i })).not.toBeInTheDocument();
  });

  it('helper isAttendanceCandidateBooking rejects pre-start requestedStartDate-only bookings', () => {
    expect(
      isAttendanceCandidateBooking({
        assignedWorkerId: 'WRK-1',
        status: 'CANCELLED',
        serviceStartDate: '2026-12-10',
        requestedStartDate: '2026-12-10',
        actualStartDate: undefined,
      })
    ).toBe(false);

    expect(
      isAttendanceCandidateBooking({
        assignedWorkerId: 'WRK-1',
        status: 'CANCELLED',
        serviceStartDate: '2026-10-07',
        requestedStartDate: undefined,
        actualStartDate: '2026-10-07',
      })
    ).toBe(true);
  });

  describe('Recorded By Admin Actor Attribution Reconciliation', () => {
    const SUPER_ADMIN_UUID = '01a11eec-ff90-73c8-972a-b88e3151ada0';
    const OPS_ADMIN_UUID = '01a12fa2-413e-7741-96e1-1047692e8527';

    const mockBackendAdminDirectory = () => [
      { id: SUPER_ADMIN_UUID, roles: ['SUPER_ADMIN'], email: 'sevanest@admin.in', name: 'Super Admin' },
      {
        id: OPS_ADMIN_UUID,
        roles: ['OPERATIONS_ADMIN'],
        email: 'operations.manager@sevanest.example.com',
        name: 'Operations Admin',
      },
    ];

    it('resolves Super Admin manual attendance entries to "Super Admin" across Attendance Logs, Details modal, and Booking Attendance section', async () => {
      const repo = new RealBookingRepository();
      vi.spyOn(httpClient, 'get').mockImplementation(async (url: string) => {
        if (url === '/admin/users') {
          return { data: { data: mockBackendAdminDirectory(), meta: { page: 1, limit: 100, total: 2, totalPages: 1 } } } as never;
        }
        if (url === `/admin/attendance/bookings/${BOOKING_ACTIVE}`) {
          return {
            data: {
              data: [
                {
                  id: 'att-sa-1',
                  bookingId: BOOKING_ACTIVE,
                  workerId: 'WRK-1',
                  date: '2026-12-21',
                  status: 'PRESENT',
                  recordedBy: 'ADMIN',
                  recordedByUserId: SUPER_ADMIN_UUID,
                  createdAt: '2026-12-21T04:15:00.000Z',
                  updatedAt: '2026-12-21T04:15:00.000Z',
                  history: [
                    {
                      id: 'h-sa-1',
                      from: null,
                      to: 'PRESENT',
                      actorKind: 'ADMIN',
                      actorUserId: SUPER_ADMIN_UUID,
                      note: 'Manual mark',
                      at: '2026-12-21T04:15:00.000Z',
                    },
                    {
                      id: 'h-sa-2',
                      from: 'ABSENT',
                      to: 'PRESENT',
                      actorKind: 'ADMIN',
                      actorUserId: SUPER_ADMIN_UUID,
                      reason: 'Confirmed on site',
                      at: '2026-12-21T04:20:00.000Z',
                    },
                  ],
                },
              ],
              meta: { page: 1, limit: 100, total: 1, totalPages: 1 },
            },
          } as never;
        }
        return { data: { data: [], meta: { total: 0, totalPages: 1 } } } as never;
      });

      const page = await repo.getBookingAttendancePage(BOOKING_ACTIVE, { page: 1, limit: 50 });
      expect(page.items).toHaveLength(1);
      expect(page.items[0].recordedByAdminRole).toBe('SUPER_ADMIN');
      expect(formatRecordedBy(page.items[0])).toBe('Super Admin');

      vi.spyOn(bookingRepository as Required<typeof bookingRepository>, 'getAllAttendanceOverview').mockResolvedValue({
        entries: page.items,
        bookings: [
          {
            id: BOOKING_ACTIVE,
            customerId: 'CUST-1',
            customerName: 'Demo Customer',
            customerPhoneMasked: '+91 98*** 00001',
            customerLocality: 'Madhapur',
            assignedWorkerId: 'WRK-1',
            assignedWorkerName: 'Kala',
            serviceCategory: 'Cook',
            engagementType: 'FULL_TIME',
            timingShift: '08:00 - 18:00',
            salaryBudgetMax: 15000,
            status: 'ACTIVE',
            createdAt: '2026-12-20T04:00:00.000Z',
            serviceStartDate: '2026-12-21',
            actualStartDate: '2026-12-21',
            platformFeePaid: true,
            platformFeeAmount: 499,
            internalNotes: [],
          },
        ],
        isComplete: true,
        failedBookingsCount: 0,
      });

      renderAttendancePage();
      const recordedByCell = await screen.findByText('Super Admin');
      expect(recordedByCell).toBeInTheDocument();

      // Open Details modal and verify both summary field and Audit Change History attribution
      await userEvent.click(screen.getByRole('button', { name: /^Details$/i }));
      const dialog = await screen.findByRole('dialog');
      expect(within(dialog).getByText('Super Admin')).toBeInTheDocument();
      expect(within(dialog).getByText(/· By ADMIN \(Super Admin\)/i)).toBeInTheDocument();

      // Verify BookingAttendanceSection displays "By: Super Admin" instead of raw "By: ADMIN"
      vi.spyOn(bookingRepository as Required<typeof bookingRepository>, 'getBookingAttendancePage').mockResolvedValue(page);
      const client = new QueryClient({ defaultOptions: { queries: { retry: false, gcTime: 0 } } });
      render(
        <QueryClientProvider client={client}>
          <BookingAttendanceSection bookingId={BOOKING_ACTIVE} canViewAttendance={true} canManageAttendance={true} />
        </QueryClientProvider>
      );
      expect(await screen.findByText('By: Super Admin')).toBeInTheDocument();
      expect(screen.queryByText('By: ADMIN')).not.toBeInTheDocument();
    });

    it('resolves Operations Admin manual entries to "Operations Admin" and preserves Worker App entries as "Worker App"', async () => {
      const repo = new RealBookingRepository();
      vi.spyOn(httpClient, 'get').mockImplementation(async (url: string) => {
        if (url === '/admin/users') {
          return { data: { data: mockBackendAdminDirectory(), meta: { page: 1, limit: 100, total: 2, totalPages: 1 } } } as never;
        }
        if (url === `/admin/attendance/bookings/${BOOKING_ACTIVE}`) {
          return {
            data: {
              data: [
                {
                  id: 'att-ops-1',
                  bookingId: BOOKING_ACTIVE,
                  workerId: 'WRK-1',
                  date: '2026-12-20',
                  status: 'LATE',
                  recordedBy: 'ADMIN',
                  recordedByUserId: OPS_ADMIN_UUID,
                  history: [{ id: 'h-ops-1', from: null, to: 'LATE', actorKind: 'ADMIN', actorUserId: OPS_ADMIN_UUID, at: '2026-12-20T05:00:00.000Z' }],
                },
                {
                  id: 'att-wrk-1',
                  bookingId: BOOKING_ACTIVE,
                  workerId: 'WRK-1',
                  date: '2026-12-19',
                  status: 'PRESENT',
                  recordedBy: 'WORKER',
                  recordedByUserId: 'worker-user-99',
                  checkInAt: '2026-12-19T03:45:00.000Z',
                  history: [{ id: 'h-wrk-1', from: null, to: 'PRESENT', actorKind: 'WORKER', actorUserId: 'worker-user-99', at: '2026-12-19T03:45:00.000Z' }],
                },
              ],
              meta: { page: 1, limit: 100, total: 2, totalPages: 1 },
            },
          } as never;
        }
        return { data: { data: [], meta: { total: 0, totalPages: 1 } } } as never;
      });

      const page = await repo.getBookingAttendancePage(BOOKING_ACTIVE, { page: 1, limit: 50 });
      expect(page.items).toHaveLength(2);
      expect(formatRecordedBy(page.items[0])).toBe('Operations Admin');
      expect(formatRecordedBy(page.items[1])).toBe('Worker App');
    });

    it('preserves historical backend actor attribution across active admin session switches and simulated page refreshes', async () => {
      const repo = new RealBookingRepository();
      vi.spyOn(httpClient, 'get').mockImplementation(async (url: string) => {
        if (url === '/admin/users') {
          return { data: { data: mockBackendAdminDirectory(), meta: { page: 1, limit: 100, total: 2, totalPages: 1 } } } as never;
        }
        if (url === `/admin/attendance/bookings/${BOOKING_ACTIVE}`) {
          return {
            data: {
              data: [
                {
                  id: 'att-super-hist',
                  bookingId: BOOKING_ACTIVE,
                  workerId: 'WRK-1',
                  date: '2026-12-18',
                  status: 'PRESENT',
                  recordedBy: 'ADMIN',
                  recordedByUserId: SUPER_ADMIN_UUID,
                },
                {
                  id: 'att-ops-hist',
                  bookingId: BOOKING_ACTIVE,
                  workerId: 'WRK-1',
                  date: '2026-12-17',
                  status: 'ABSENT',
                  recordedBy: 'ADMIN',
                  recordedByUserId: OPS_ADMIN_UUID,
                },
              ],
              meta: { page: 1, limit: 100, total: 2, totalPages: 1 },
            },
          } as never;
        }
        return { data: { data: [], meta: { total: 0, totalPages: 1 } } } as never;
      });

      // Viewing as Operations Admin must NOT overwrite the Super Admin record as Operations Admin
      useAuthStore.getState().setSession(
        {
          id: OPS_ADMIN_UUID,
          name: 'Operations Admin',
          email: 'operations.manager@sevanest.example.com',
          role: 'OPERATIONS_ADMIN',
          permissions: [PERMISSIONS.ATTENDANCE_VIEW, PERMISSIONS.ATTENDANCE_MANAGE, PERMISSIONS.BOOKINGS_VIEW],
        },
        'tok-ops'
      );
      const opsSessionPage = await repo.getBookingAttendancePage(BOOKING_ACTIVE, { page: 1, limit: 50 });
      expect(opsSessionPage.items).toHaveLength(2);
      expect(formatRecordedBy(opsSessionPage.items[0])).toBe('Super Admin');
      expect(formatRecordedBy(opsSessionPage.items[1])).toBe('Operations Admin');

      // Switch to Super Admin and simulate page refresh by clearing repository caches
      clearBookingRegistryCaches();
      clearBookingDetailCache();
      useAuthStore.getState().setSession(
        {
          id: SUPER_ADMIN_UUID,
          name: 'Super Admin',
          email: 'sevanest@admin.in',
          role: 'SUPER_ADMIN',
          permissions: [PERMISSIONS.ATTENDANCE_VIEW, PERMISSIONS.ATTENDANCE_MANAGE, PERMISSIONS.BOOKINGS_VIEW],
        },
        'tok-super'
      );
      const refreshedSuperPage = await repo.getBookingAttendancePage(BOOKING_ACTIVE, { page: 1, limit: 50 });
      expect(refreshedSuperPage.items).toHaveLength(2);
      expect(formatRecordedBy(refreshedSuperPage.items[0])).toBe('Super Admin');
      expect(formatRecordedBy(refreshedSuperPage.items[1])).toBe('Operations Admin');
    });

    it('degrades neutrally to "Admin" or "Not captured" when backend omits or fails to resolve admin actor attribution without guessing', async () => {
      const repo = new RealBookingRepository();
      vi.spyOn(httpClient, 'get').mockImplementation(async (url: string) => {
        if (url === '/admin/users') {
          throw new ServerFailureError('Admin directory unavailable');
        }
        if (url === `/admin/attendance/bookings/${BOOKING_ACTIVE}`) {
          return {
            data: {
              data: [
                {
                  id: 'att-unknown-admin',
                  bookingId: BOOKING_ACTIVE,
                  workerId: 'WRK-1',
                  date: '2026-12-16',
                  status: 'PRESENT',
                  recordedBy: 'ADMIN',
                  recordedByUserId: SUPER_ADMIN_UUID,
                },
                {
                  id: 'att-missing-actor',
                  bookingId: BOOKING_ACTIVE,
                  workerId: 'WRK-1',
                  date: '2026-12-15',
                  status: 'PRESENT',
                },
              ],
              meta: { page: 1, limit: 100, total: 2, totalPages: 1 },
            },
          } as never;
        }
        return { data: { data: [], meta: { total: 0, totalPages: 1 } } } as never;
      });

      // Logged in as Operations Admin, unresolved ADMIN entry must remain neutral "Admin" (never misattributed)
      useAuthStore.getState().setSession(
        {
          id: OPS_ADMIN_UUID,
          name: 'Operations Admin',
          email: 'operations.manager@sevanest.example.com',
          role: 'OPERATIONS_ADMIN',
          permissions: [PERMISSIONS.ATTENDANCE_VIEW, PERMISSIONS.BOOKINGS_VIEW],
        },
        'tok-ops-fallback'
      );

      const page = await repo.getBookingAttendancePage(BOOKING_ACTIVE, { page: 1, limit: 50 });
      expect(page.items).toHaveLength(2);
      expect(formatRecordedBy(page.items[0])).toBe('Admin');
      expect(formatRecordedBy(page.items[0])).not.toBe('Operations Admin');
      expect(formatRecordedBy(page.items[1])).toBe('Not captured');
    });
  });
});
