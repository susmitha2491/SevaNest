import { BookingDetail, EngagementType, MatchRequirement } from './types';

const SUPPORTED_MATCH_ENGAGEMENTS = new Set<MatchRequirement['engagement']>([
  'FULL_TIME',
  'PART_TIME',
  'LIVE_IN',
  'DAILY',
  'HOURLY',
  'SHIFT',
  'ONE_TIME',
]);

/**
 * Normalizes backend booking engagement (`engagement` in BookingView / AdminBookingView)
 * or explicit legacy `engagementType`, never fabricating `FULL_TIME_LIVE_OUT` when missing.
 */
export function normalizeBookingEngagement(
  rawEngagement?: unknown,
  rawEngagementType?: unknown
): EngagementType {
  const primary = String(rawEngagement ?? '').trim().toUpperCase();
  const fallback = String(rawEngagementType ?? '').trim().toUpperCase();
  const candidate = primary || fallback;

  if (!candidate || candidate === 'UNSPECIFIED') {
    return 'UNSPECIFIED';
  }

  return candidate as EngagementType;
}

/**
 * Resolves the authoritative backend matching engagement enum from a booking domain object.
 */
export function resolveMatchEngagement(
  booking: Pick<BookingDetail, 'engagement' | 'engagementType'>
): MatchRequirement['engagement'] {
  const rawEng = String(booking.engagement || '').trim().toUpperCase();
  if (SUPPORTED_MATCH_ENGAGEMENTS.has(rawEng as MatchRequirement['engagement'])) {
    return rawEng as MatchRequirement['engagement'];
  }

  const rawType = String(booking.engagementType || '').trim().toUpperCase();
  if (SUPPORTED_MATCH_ENGAGEMENTS.has(rawType as MatchRequirement['engagement'])) {
    return rawType as MatchRequirement['engagement'];
  }
  if (rawType === 'FULL_TIME_LIVE_IN') return 'LIVE_IN';
  return 'FULL_TIME';
}

/**
 * Formats the booking engagement arrangement for display in tables and modals.
 */
export function formatBookingEngagementLabel(
  booking: Pick<BookingDetail, 'engagement' | 'engagementType'>,
  unavailableLabel: string = 'Arrangement Unavailable'
): string {
  const raw = String(booking.engagement || booking.engagementType || '').trim().toUpperCase();
  if (!raw || raw === 'UNSPECIFIED') {
    return unavailableLabel;
  }
  return raw.replace(/_/g, ' ');
}

/**
 * Derives shift timing from explicit shift strings or backend `availableFrom` / `availableTo`
 * time windows, avoiding fabricated defaults when the backend supplies neither.
 */
export function deriveBookingTimingShift(raw: {
  timingShift?: unknown;
  shift?: unknown;
  availableFrom?: unknown;
  availableTo?: unknown;
}): string {
  const explicitShift = String(raw.timingShift || raw.shift || '').trim();
  if (explicitShift && explicitShift.toUpperCase() !== 'GENERAL') {
    return explicitShift;
  }

  const from = raw.availableFrom !== undefined && raw.availableFrom !== null ? String(raw.availableFrom).trim() : '';
  const to = raw.availableTo !== undefined && raw.availableTo !== null ? String(raw.availableTo).trim() : '';
  if (from && to) return `${from} - ${to}`;
  if (from) return `From ${from}`;
  if (to) return `Until ${to}`;

  return '';
}

/**
 * Formats a booking's schedule window / shift timing for UI display.
 */
export function formatBookingShiftLabel(
  booking: Pick<BookingDetail, 'timingShift' | 'availableFrom' | 'availableTo'>,
  fallback: string = 'Schedule Unavailable'
): string {
  const explicit = String(booking.timingShift || '').trim();
  if (explicit === '24x7 Assistance') {
    return '24x7 Assistance';
  }
  if (explicit && explicit.toUpperCase() !== 'GENERAL' && explicit.toUpperCase() !== 'SCHEDULE UNAVAILABLE') {
    return explicit;
  }

  const from = booking.availableFrom ? String(booking.availableFrom).trim() : '';
  const to = booking.availableTo ? String(booking.availableTo).trim() : '';
  if (from && to) return `${from} - ${to}`;
  if (from) return `From ${from}`;
  if (to) return `Until ${to}`;

  return fallback;
}

/**
 * Formats the secondary line under Service Details in Booking Management tables and mobile cards
 * using the booking's authoritative engagement and (when present) schedule window.
 */
export function formatBookingSecondaryServiceDetails(
  booking: Pick<BookingDetail, 'engagement' | 'engagementType' | 'availableFrom' | 'availableTo' | 'timingShift'>
): string {
  const engagementLabel = formatBookingEngagementLabel(booking);
  const from = booking.availableFrom ? String(booking.availableFrom).trim() : '';
  const to = booking.availableTo ? String(booking.availableTo).trim() : '';
  const schedule = from && to ? `${from} - ${to}` : from ? `From ${from}` : '';

  if (engagementLabel === 'Arrangement Unavailable') {
    return schedule || engagementLabel;
  }

  return schedule ? `${engagementLabel} • ${schedule}` : engagementLabel;
}

/**
 * Formats backend `budgetPeriod` (`HOUR` | `DAY` | `MONTH` | `ONE_TIME`) suffix.
 */
export function formatBudgetPeriodSuffix(budgetPeriod?: string | null): string {
  const period = String(budgetPeriod || '').trim().toUpperCase();
  switch (period) {
    case 'HOUR':
      return ' / hr';
    case 'DAY':
      return ' / day';
    case 'MONTH':
      return ' / mo';
    case 'ONE_TIME':
      return ' (one-time)';
    default:
      return ' / mo';
  }
}
