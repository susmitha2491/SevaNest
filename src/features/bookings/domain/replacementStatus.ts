import { BookingDetail, ReplacementDetail, ReplacementStatus } from './types';

function normalizeStatusToken(status?: string | null): string {
  if (!status) return '';
  const normalized = String(status)
    .trim()
    .toUpperCase()
    .replace(/[\s/-]+/g, '_');
  return normalized === 'CANCELED' ? 'CANCELLED' : normalized;
}

/**
 * Normalizes backend/UI replacement request status variants (e.g. "Cancelled", "cancelled", "CANCELLED")
 * into canonical uppercase tokens.
 */
export function normalizeReplacementStatus(status?: string | null): ReplacementStatus | string {
  return normalizeStatusToken(status);
}

/**
 * Normalizes backend/UI booking status variants into canonical uppercase tokens.
 */
export function normalizeBookingStatus(status?: string | null): string {
  return normalizeStatusToken(status);
}

/**
 * Returns true if a replacement request status is terminal and must not be processed further.
 */
export function isReplacementTerminalStatus(status?: string | null): boolean {
  const normalized = normalizeReplacementStatus(status);
  return normalized === 'CANCELLED' || normalized === 'REJECTED' || normalized === 'COMPLETED';
}

/**
 * Returns true when either the authoritative replacement request, booking replacement record,
 * or parent booking itself is in a Cancelled state.
 */
export function isReplacementCancelled(
  booking?: Pick<BookingDetail, 'status' | 'replacement'> | null,
  authoritativeReplacement?: Pick<ReplacementDetail, 'status'> | null
): boolean {
  if (normalizeReplacementStatus(authoritativeReplacement?.status) === 'CANCELLED') {
    return true;
  }
  if (normalizeReplacementStatus(booking?.replacement?.status) === 'CANCELLED') {
    return true;
  }
  if (normalizeBookingStatus(booking?.status) === 'CANCELLED') {
    return true;
  }
  return false;
}

/**
 * Determines whether a booking's replacement request is eligible for processing actions
 * (never processable when cancelled, rejected, completed, or missing an active replacement state).
 */
export function canProcessReplacement(
  booking?: Pick<BookingDetail, 'status' | 'replacement'> | null,
  authoritativeReplacement?: Pick<ReplacementDetail, 'status'> | null
): boolean {
  if (!booking) return false;
  if (isReplacementCancelled(booking, authoritativeReplacement)) {
    return false;
  }

  const effectiveReplStatus = normalizeReplacementStatus(
    authoritativeReplacement?.status ?? booking.replacement?.status
  );

  if (effectiveReplStatus) {
    return effectiveReplStatus === 'REQUESTED' || effectiveReplStatus === 'APPROVED';
  }

  return normalizeBookingStatus(booking.status) === 'REPLACEMENT_REQUESTED';
}
