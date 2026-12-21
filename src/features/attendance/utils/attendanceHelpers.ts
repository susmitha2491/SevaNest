import {
  BackendAttendanceStatus,
  BookingAttendanceEntry,
  BookingAttendanceHistoryItem,
  BookingDetail,
} from '../../bookings/domain/types';

export const ATTENDANCE_STATUS_OPTIONS: Array<{ value: BackendAttendanceStatus; label: string }> = [
  { value: 'PRESENT', label: 'Present' },
  { value: 'ABSENT', label: 'Absent' },
  { value: 'LATE', label: 'Late' },
  { value: 'LEAVE', label: 'Leave' },
  { value: 'EXCEPTION', label: 'Exception' },
];

export interface BookingAttendanceEligibility {
  recordEligible: boolean;
  isHistoricalStatus: boolean;
  reason?: string;
}

const UUID_REGEX = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

/** Formats long booking UUIDs into a readable unique reference without discarding short IDs. */
export function formatBookingReference(bookingId: string): string {
  if (!bookingId) return '—';
  if (UUID_REGEX.test(bookingId)) {
    return `BK-${bookingId.slice(-8).toUpperCase()}`;
  }
  return bookingId;
}

/** Formats long worker UUIDs into a readable worker reference (`WRK-...`) instead of a booking prefix. */
export function formatWorkerReference(workerId?: string | null): string {
  if (!workerId) return '—';
  const trimmed = workerId.trim();
  if (!trimmed) return '—';
  if (UUID_REGEX.test(trimmed)) {
    return `WRK-${trimmed.slice(-8).toUpperCase()}`;
  }
  return trimmed;
}

/**
 * Formats the Worker App short reference (`BK-<first 8 UUID chars>`) when a booking ID is a UUID
 * whose prefix reference differs from the Admin Portal's suffix reference (`BK-<last 8 UUID chars>`).
 */
export function formatWorkerAppBookingReference(bookingId: string): string | null {
  if (!bookingId || !UUID_REGEX.test(bookingId)) return null;
  const prefixRef = `BK-${bookingId.slice(0, 8).toUpperCase()}`;
  const suffixRef = formatBookingReference(bookingId);
  return prefixRef === suffixRef ? null : prefixRef;
}

/**
 * Matches a booking ID query across the raw booking ID, Admin Portal `BK-<last8>`,
 * and Worker App `BK-<first8>` short reference formats.
 */
export function matchesBookingSearchQuery(bookingId: string, normalizedQuery: string): boolean {
  if (!normalizedQuery) return true;
  if (!bookingId) return false;
  if (bookingId.toLowerCase().includes(normalizedQuery)) return true;
  if (formatBookingReference(bookingId).toLowerCase().includes(normalizedQuery)) return true;
  const workerAppRef = formatWorkerAppBookingReference(bookingId);
  return Boolean(workerAppRef && workerAppRef.toLowerCase().includes(normalizedQuery));
}

/** Returns current calendar date (YYYY-MM-DD) in Asia/Kolkata matching backend validation. */
export function getTodayISTDate(): string {
  try {
    return new Intl.DateTimeFormat('en-CA', {
      timeZone: 'Asia/Kolkata',
      year: 'numeric',
      month: '2-digit',
      day: '2-digit',
    }).format(new Date());
  } catch {
    return new Date().toISOString().split('T')[0];
  }
}

/** Returns current calendar month (YYYY-MM) in Asia/Kolkata. */
export function getCurrentISTMonth(): string {
  return getTodayISTDate().slice(0, 7);
}

/**
 * Identifies bookings that have started or had a confirmed start date / attendance lifecycle
 * without needlessly fanning out over pre-service CANCELLED/MATCHED requests that only carry requestedStartDate.
 */
export function isAttendanceCandidateBooking(
  booking?: Pick<
    BookingDetail,
    'assignedWorkerId' | 'status' | 'actualStartDate' | 'serviceStartDate' | 'requestedStartDate'
  > | null
): boolean {
  if (!booking?.assignedWorkerId) return false;
  const confirmedStart =
    booking.actualStartDate ??
    (booking.serviceStartDate && booking.serviceStartDate !== booking.requestedStartDate
      ? booking.serviceStartDate
      : undefined);
  return (
    Boolean(confirmedStart) ||
    [
      'SERVICE_ACTIVE',
      'ACTIVE',
      'COMPLETED',
      'REPLACED',
      'REPLACEMENT_REQUESTED',
      'CONFIRMED',
    ].includes(String(booking.status || '').toUpperCase())
  );
}

/**
 * Evaluates whether a booking supports recording new daily attendance (POST) vs view/correction only.
 * Backend OpenAPI rejects non-active bookings with 409 BOOKING_NOT_ACTIVE on POST.
 */
export function evaluateBookingAttendanceEligibility(
  booking?: Pick<BookingDetail, 'status' | 'assignedWorkerId' | 'serviceStartDate' | 'actualStartDate'> | null
): BookingAttendanceEligibility {
  if (!booking) {
    return {
      recordEligible: false,
      isHistoricalStatus: false,
      reason: 'Select a booking first to record or inspect attendance.',
    };
  }

  const status = String(booking.status || '').toUpperCase();
  if (status === 'SERVICE_ACTIVE' || status === 'ACTIVE') {
    if (!booking.assignedWorkerId) {
      return {
        recordEligible: false,
        isHistoricalStatus: true,
        reason: 'No worker is assigned to this booking yet.',
      };
    }
    return { recordEligible: true, isHistoricalStatus: false };
  }

  if (status === 'COMPLETED' || status === 'REPLACED') {
    return {
      recordEligible: false,
      isHistoricalStatus: true,
      reason: `Booking is ${status.toLowerCase()}. New attendance entries cannot be added, though historical logs can be inspected or corrected.`,
    };
  }

  if (status === 'CANCELLED') {
    return {
      recordEligible: false,
      isHistoricalStatus: false,
      reason: 'Cancelled bookings are not eligible for attendance tracking.',
    };
  }

  return {
    recordEligible: false,
    isHistoricalStatus: false,
    reason: 'Attendance recording is unavailable because the service has not started.',
  };
}

export function validateRecordAttendanceInput(params: {
  booking?: Pick<
    BookingDetail,
    'status' | 'assignedWorkerId' | 'serviceStartDate' | 'actualStartDate' | 'requestedStartDate'
  > | null;
  date: string;
  status: BackendAttendanceStatus;
  note: string;
}): string | null {
  const eligibility = evaluateBookingAttendanceEligibility(params.booking);
  if (!eligibility.recordEligible) {
    return eligibility.reason || 'Selected booking is not eligible for attendance recording.';
  }

  if (!params.date) {
    return 'Service date is required.';
  }

  if (!/^\d{4}-\d{2}-\d{2}$/.test(params.date) || !toISTCalendarDate(params.date)) {
    return 'Enter a valid service date in YYYY-MM-DD format.';
  }

  const todayIST = getTodayISTDate();
  if (params.date > todayIST) {
    return `Future attendance cannot be recorded (latest allowed date: ${todayIST}).`;
  }

  const startCandidate =
    params.booking?.actualStartDate ??
    (params.booking?.serviceStartDate &&
    params.booking.serviceStartDate !== params.booking.requestedStartDate
      ? params.booking.serviceStartDate
      : params.booking?.serviceStartDate);
  const minDate = startCandidate?.slice(0, 10);
  if (minDate && /^\d{4}-\d{2}-\d{2}$/.test(minDate) && params.date < minDate) {
    return `Attendance date cannot be earlier than the service start date (${minDate}).`;
  }

  const trimmedNote = params.note.trim();
  if (params.status === 'EXCEPTION' && trimmedNote.length < 2) {
    return 'An operational note is required when recording an EXCEPTION attendance status.';
  }
  if (trimmedNote.length > 500) {
    return 'Operational note must be 500 characters or fewer.';
  }

  return null;
}

export function generateIdempotencyKey(): string {
  if (typeof crypto !== 'undefined' && typeof crypto.randomUUID === 'function') {
    return crypto.randomUUID();
  }
  return `idem_att_${Date.now()}_${Math.random().toString(36).slice(2, 10)}`;
}

/**
 * Formats check-in and check-out timestamps into Indian Standard Time (IST) in `hh:mm A` format.
 * Handles ISO timestamps, milliseconds, time-only strings ('09:00:00', '09:00', '18:30'),
 * and already formatted strings ('09:00 AM'). Returns 'Not captured' for missing values.
 */
export function formatAttendanceTimestamp(
  val: string | number | Date | null | undefined
): string {
  if (val === undefined || val === null) return 'Not captured';

  if (typeof val === 'string') {
    const trimmed = val.trim();
    if (!trimmed || trimmed === '—' || trimmed === '--' || trimmed === 'null' || trimmed === 'undefined') {
      return 'Not captured';
    }

    // Already 12-hour formatted time (e.g. "09:30 AM", "9:30 AM", "09:30:00 PM")
    if (/^\d{1,2}:\d{2}(?::\d{2})?\s*(?:AM|PM)$/i.test(trimmed)) {
      return trimmed.toUpperCase();
    }

    // Time-only string (e.g. "09:30", "09:30:00", "09:30:00.000", "9:30")
    const timeMatch = /^(\d{1,2}):(\d{2})(?::(\d{2}))?(?:\.\d+)?$/.exec(trimmed);
    if (timeMatch) {
      let hours = parseInt(timeMatch[1], 10);
      const minutes = timeMatch[2];
      const ampm = hours >= 12 ? 'PM' : 'AM';
      hours = hours % 12;
      hours = hours ? hours : 12;
      const formattedHours = hours < 10 ? `0${hours}` : `${hours}`;
      return `${formattedHours}:${minutes} ${ampm}`;
    }

    // Numeric epoch timestamp passed as string (seconds or milliseconds)
    if (/^\d{10,13}$/.test(trimmed)) {
      const numericEpoch = Number(trimmed);
      const parsedEpoch = new Date(numericEpoch < 10000000000 ? numericEpoch * 1000 : numericEpoch);
      if (!isNaN(parsedEpoch.getTime())) {
        return new Intl.DateTimeFormat('en-US', {
          timeZone: 'Asia/Kolkata',
          hour: '2-digit',
          minute: '2-digit',
          hour12: true,
        })
          .format(parsedEpoch)
          .replace(/\b(am|pm)\b/gi, (m) => m.toUpperCase());
      }
    }

    // ISO timestamp or standard date-time string: format in hh:mm A in Asia/Kolkata
    const parsed = new Date(trimmed);
    if (!isNaN(parsed.getTime())) {
      return new Intl.DateTimeFormat('en-US', {
        timeZone: 'Asia/Kolkata',
        hour: '2-digit',
        minute: '2-digit',
        hour12: true,
      })
        .format(parsed)
        .replace(/\b(am|pm)\b/gi, (m) => m.toUpperCase());
    }

    return 'Not captured';
  }

  if (val instanceof Date || typeof val === 'number') {
    const parsed = new Date(typeof val === 'number' && val < 10000000000 ? val * 1000 : val);
    if (!isNaN(parsed.getTime())) {
      return new Intl.DateTimeFormat('en-US', {
        timeZone: 'Asia/Kolkata',
        hour: '2-digit',
        minute: '2-digit',
        hour12: true,
      })
        .format(parsed)
        .replace(/\b(am|pm)\b/gi, (m) => m.toUpperCase());
    }
  }

  return 'Not captured';
}

/**
 * Determines whether a single attendance history entry represents a genuine correction
 * rather than a normal worker check-in/check-out lifecycle event or initial creation.
 * - Initial creation (`previousStatus == null`) without a reason is not a correction.
 * - Normal Worker App check-out (`actorKind: 'WORKER'`, same status e.g. `PRESENT -> PRESENT`, `reason: null`)
 *   is a shift lifecycle transition, not an audited correction.
 * - Any explicit correction `reason`, genuine status change (`from !== to`), or non-initial `ADMIN` update
 *   is classified as an audited correction.
 */
export function isCorrectionHistoryItem(h: BookingAttendanceHistoryItem): boolean {
  const prevRaw =
    h.previousStatus !== null &&
    h.previousStatus !== undefined &&
    String(h.previousStatus).trim() !== '' &&
    String(h.previousStatus).trim().toLowerCase() !== 'null'
      ? String(h.previousStatus).trim().toUpperCase()
      : null;
  const nextRaw = String(h.newStatus || '').trim().toUpperCase();
  const hasReason = Boolean(h.reason && h.reason.trim());
  if (hasReason) return true;
  if (!prevRaw) return false;
  if (nextRaw && prevRaw !== nextRaw) return true;
  const actor = String(h.actorKind || '').trim().toUpperCase();
  return actor === 'ADMIN';
}

/**
 * Checks whether an attendance entry represents an audited historical correction.
 * Normal Worker App check-in/check-out events (e.g. `PRESENT -> PRESENT` with `note: 'Checked out'`
 * and `reason: null`) are preserved in history without falsely flagging the record as an Audited Correction.
 */
export function hasAuditedCorrection(
  entry?: Pick<BookingAttendanceEntry, 'history'> | null
): boolean {
  if (!entry || !Array.isArray(entry.history)) return false;
  return entry.history.some(isCorrectionHistoryItem);
}

/**
 * Backward-compatible alias for hasAuditedCorrection.
 * Note: Arbitrary time-window cutoffs (e.g. 7 days) are not imposed without product authorization.
 */
export function isDelayedCorrection(
  entry?: Pick<BookingAttendanceEntry, 'date' | 'createdAt' | 'updatedAt' | 'history'> | null
): boolean {
  return hasAuditedCorrection(entry);
}

/**
 * Converts a date or timestamp input into an IST (Asia/Kolkata) calendar date string (YYYY-MM-DD).
 * Preserves bare YYYY-MM-DD service dates without shifting across timezones.
 */
function toISTCalendarDate(input: string | number | Date | null | undefined): string | null {
  if (input === undefined || input === null) return null;
  if (typeof input === 'string') {
    const trimmed = input.trim();
    if (!trimmed) return null;
    if (/^\d{4}-\d{2}-\d{2}$/.test(trimmed)) {
      const [y, m, d] = trimmed.split('-').map(Number);
      const check = new Date(Date.UTC(y, m - 1, d));
      if (
        check.getUTCFullYear() !== y ||
        check.getUTCMonth() !== m - 1 ||
        check.getUTCDate() !== d
      ) {
        return null;
      }
      return trimmed;
    }
  }
  const parsed =
    typeof input === 'number'
      ? new Date(input < 10000000000 ? input * 1000 : input)
      : new Date(input);
  if (isNaN(parsed.getTime())) return null;
  return new Intl.DateTimeFormat('en-CA', {
    timeZone: 'Asia/Kolkata',
    year: 'numeric',
    month: '2-digit',
    day: '2-digit',
  }).format(parsed);
}

/**
 * Returns the number of IST calendar days between Service Date (`entry.date`) and
 * Last Updated (`entry.updatedAt`) when `updatedAt` is on a later calendar day (>= 1 day).
 * Returns `null` for same-day updates, missing/invalid timestamps, or inconsistent (`updatedAt < date`) values.
 */
export function getAttendanceUpdateDelayDays(
  entry?: Pick<BookingAttendanceEntry, 'date' | 'updatedAt'> | null
): number | null {
  if (!entry?.date || !entry?.updatedAt) return null;
  const serviceYmd = toISTCalendarDate(entry.date);
  const updatedYmd = toISTCalendarDate(entry.updatedAt);
  if (!serviceYmd || !updatedYmd) return null;

  const [sy, sm, sd] = serviceYmd.split('-').map(Number);
  const [uy, um, ud] = updatedYmd.split('-').map(Number);
  const diffDays = Math.round(
    (Date.UTC(uy, um - 1, ud) - Date.UTC(sy, sm - 1, sd)) / 86400000
  );
  return diffDays >= 1 ? diffDays : null;
}

/**
 * Maps an explicit backend RBAC admin role string to its human-readable portal label.
 * Returns null if the string is not a recognized specific admin role.
 */
export function formatAdminRoleLabel(rawRole?: string | null): string | null {
  const normalized = String(rawRole || '')
    .trim()
    .toUpperCase()
    .replace(/[\s-]+/g, '_');

  if (normalized === 'SUPER_ADMIN') return 'Super Admin';
  if (normalized === 'OPERATIONS_ADMIN') return 'Operations Admin';
  if (normalized === 'VERIFICATION_EXECUTIVE') return 'Verification Executive';
  if (normalized === 'SUPPORT_EXECUTIVE') return 'Support Executive';
  return null;
}

function resolveAdminActorLabel(
  entry?: Pick<BookingAttendanceEntry, 'recordedByAdminRole' | 'history'> | null
): string {
  const direct = formatAdminRoleLabel(entry?.recordedByAdminRole);
  if (direct) return direct;

  if (Array.isArray(entry?.history)) {
    for (const hist of entry.history) {
      if (hist?.actorKind?.trim().toUpperCase() === 'ADMIN' || !hist?.actorKind) {
        const histRole = formatAdminRoleLabel(hist?.actorRole);
        if (histRole) return histRole;
      }
    }
  }

  // Never guess 'Operations Admin' when specific backend admin attribution is unavailable.
  return 'Admin';
}

/**
 * Maps the recordedBy role/actor and resolved admin role from the backend into
 * an accurate human-readable label:
 * - WORKER -> 'Worker App'
 * - SUPER_ADMIN / ADMIN + SUPER_ADMIN -> 'Super Admin'
 * - OPERATIONS_ADMIN / ADMIN + OPERATIONS_ADMIN -> 'Operations Admin'
 * - ADMIN (without resolvable specific admin role) -> 'Admin'
 * - CUSTOMER -> 'Customer'
 * - SYSTEM -> 'System'
 * If omitted/null, falls back to audit history actorKind or 'Not captured'.
 */
export function formatRecordedBy(
  entry?: Pick<BookingAttendanceEntry, 'markedByRole' | 'recordedByAdminRole' | 'history'> | null
): string {
  if (!entry) return 'Not captured';

  const explicitAdminRole = formatAdminRoleLabel(entry.markedByRole);
  if (explicitAdminRole) return explicitAdminRole;

  const role = String(entry.markedByRole || '').trim().toUpperCase();
  if (role === 'WORKER') return 'Worker App';
  if (role === 'ADMIN') return resolveAdminActorLabel(entry);
  if (role === 'CUSTOMER') return 'Customer';
  if (role === 'SYSTEM') return 'System';

  if (Array.isArray(entry.history) && entry.history.length > 0) {
    const firstHistory = entry.history[0];
    const firstHistoryRole = formatAdminRoleLabel(firstHistory?.actorKind) || formatAdminRoleLabel(firstHistory?.actorRole);
    if (firstHistoryRole && firstHistory?.actorKind?.trim().toUpperCase() === 'ADMIN') {
      return firstHistoryRole;
    }
    const firstActor = firstHistory?.actorKind?.trim().toUpperCase();
    if (firstActor === 'WORKER') return 'Worker App';
    if (firstActor === 'ADMIN') return resolveAdminActorLabel(entry);
    if (firstActor === 'CUSTOMER') return 'Customer';
    if (firstActor === 'SYSTEM') return 'System';
  }

  return 'Not captured';
}

/**
 * Deduplicates attendance entries by unique record ID, or by bookingId + service date occurrence.
 * Correctly distinguishes recurring booking occurrences across different service dates
 * while eliminating genuine duplicate responses.
 */
export function deduplicateAttendanceEntries(
  entries: BookingAttendanceEntry[]
): BookingAttendanceEntry[] {
  const seenIds = new Set<string>();
  const seenBookingDates = new Set<string>();
  const deduplicated: BookingAttendanceEntry[] = [];

  for (const entry of entries) {
    if (entry.id && seenIds.has(entry.id)) {
      continue;
    }
    const occurrenceKey = `${entry.bookingId}_${entry.date}`;
    if (seenBookingDates.has(occurrenceKey)) {
      continue;
    }
    if (entry.id) seenIds.add(entry.id);
    seenBookingDates.add(occurrenceKey);
    deduplicated.push(entry);
  }

  return deduplicated;
}

export interface AttendanceSummaryMetrics {
  totalRecorded: number;
  present: number;
  late: number;
  absent: number;
  leave: number;
}

function scopeAttendanceEntriesByDate(
  entries: BookingAttendanceEntry[],
  serviceDateOrRange?: string | { from?: string; to?: string }
): BookingAttendanceEntry[] {
  const deduped = deduplicateAttendanceEntries(entries);
  if (typeof serviceDateOrRange === 'string') {
    const targetDate = serviceDateOrRange.trim();
    return targetDate ? deduped.filter((e) => e.date === targetDate) : deduped;
  }
  if (serviceDateOrRange && (serviceDateOrRange.from || serviceDateOrRange.to)) {
    const from = serviceDateOrRange.from?.trim() || '';
    const to = serviceDateOrRange.to?.trim() || '';
    if (from && to && from > to) return [];
    return deduped.filter((e) => {
      if (from && e.date < from) return false;
      if (to && e.date > to) return false;
      return true;
    });
  }
  return deduped;
}

/**
 * Calculates the five standard attendance summary metrics for the selected date or date range.
 * Guarantees that all 5 categories use the exact same deduplicated dataset and filter scope.
 */
export function calculateAttendanceSummary(
  entries: BookingAttendanceEntry[],
  serviceDateOrRange?: string | { from?: string; to?: string }
): AttendanceSummaryMetrics {
  const scoped = scopeAttendanceEntriesByDate(entries, serviceDateOrRange);

  return {
    totalRecorded: scoped.length,
    present: scoped.filter((e) => String(e.status).toUpperCase() === 'PRESENT').length,
    late: scoped.filter((e) => String(e.status).toUpperCase() === 'LATE').length,
    absent: scoped.filter((e) => String(e.status).toUpperCase() === 'ABSENT').length,
    leave: scoped.filter((e) => String(e.status).toUpperCase() === 'LEAVE').length,
  };
}

/** Counts EXCEPTION attendance records in the exact same deduplicated date scope for Total Recorded reconciliation. */
export function countExceptionAttendanceEntries(
  entries: BookingAttendanceEntry[],
  serviceDateOrRange?: string | { from?: string; to?: string }
): number {
  const scoped = scopeAttendanceEntriesByDate(entries, serviceDateOrRange);
  return scoped.filter((e) => String(e.status).toUpperCase() === 'EXCEPTION').length;
}


