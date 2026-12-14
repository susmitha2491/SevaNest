import { BookingDetail } from './types';

export const DEFAULT_LOCALITY_FALLBACKS = [
  'Kondapur',
  'Gachibowli',
  'Madhapur',
  'HITEC City',
  'Jubilee Hills',
  'Banjara Hills',
] as const;

/**
 * Normalizes a locality name for case-insensitive, whitespace-insensitive comparison
 * and treats "HITEC City" / "Hitech City" / "Hi-Tech City" consistently.
 */
export function normalizeLocalityKey(value?: string | null): string {
  if (!value) return '';
  return String(value)
    .trim()
    .toLowerCase()
    .replace(/\s+/g, ' ')
    .replace(/\bhi[\s-]?tech\b/g, 'hitec');
}

/**
 * Matches a booking against a user search query across booking ID, customer name,
 * assigned worker name, service category, and locality without matching unrelated fields.
 */
export function matchesBookingSearch(
  booking: Pick<
    BookingDetail,
    'id' | 'customerName' | 'serviceCategory' | 'customerLocality' | 'assignedWorkerName'
  > & {
    customerId?: string;
    assignedWorkerId?: string;
    customerPhone?: string;
    customerPhoneMasked?: string;
  },
  rawSearchTerm?: string | null
): boolean {
  const trimmed = rawSearchTerm ? String(rawSearchTerm).trim() : '';
  if (!trimmed) return true;

  const term = trimmed.toLowerCase();
  const normLocalityTerm = normalizeLocalityKey(trimmed);

  const locality = booking.customerLocality || '';
  const normLocality = normalizeLocalityKey(locality);

  const digitsTerm = trimmed.replace(/\D/g, '');
  const looksLikePhone = digitsTerm.length >= 4 && /^[+\d\s()-]+$/.test(trimmed);
  const phoneDigits = `${booking.customerPhone || ''} ${booking.customerPhoneMasked || ''}`.replace(/\D/g, '');

  return (
    booking.id.toLowerCase().includes(term) ||
    booking.customerName.toLowerCase().includes(term) ||
    booking.serviceCategory.toLowerCase().includes(term) ||
    locality.toLowerCase().includes(term) ||
    (Boolean(normLocalityTerm) && normLocality.includes(normLocalityTerm)) ||
    Boolean(booking.assignedWorkerName && booking.assignedWorkerName.toLowerCase().includes(term)) ||
    Boolean(booking.assignedWorkerId && booking.assignedWorkerId.toLowerCase().includes(term)) ||
    Boolean(booking.customerId && booking.customerId.toLowerCase().includes(term)) ||
    (looksLikePhone && Boolean(phoneDigits) && phoneDigits.includes(digitsTerm))
  );
}

export interface LocalityCatalogEntry {
  name: string;
  isEnabled?: boolean;
}

/**
 * Deduplicates locality filter options that differ only by casing, whitespace,
 * or HITEC/Hitech spelling while preferring enabled catalog labels.
 */
export function deduplicateLocalityOptions(
  areasCatalog: LocalityCatalogEntry[] = [],
  bookings: Array<Pick<BookingDetail, 'customerLocality'>> = []
): Array<{ value: string; label: string }> {
  const deduped = new Map<string, string>();

  const enabledCatalogAreas = areasCatalog.filter((a) => a.isEnabled !== false).map((a) => a.name);
  const disabledCatalogAreas = areasCatalog.filter((a) => a.isEnabled === false).map((a) => a.name);

  const candidates = [
    ...(areasCatalog.length > 0
      ? [...enabledCatalogAreas, ...disabledCatalogAreas]
      : [...DEFAULT_LOCALITY_FALLBACKS]),
    ...bookings.map((b) => b.customerLocality).filter(Boolean),
  ];

  for (const rawLoc of candidates) {
    const trimmed = String(rawLoc).trim().replace(/\s+/g, ' ');
    if (!trimmed) continue;
    const key = normalizeLocalityKey(trimmed);
    if (!key) continue;
    if (!deduped.has(key)) {
      deduped.set(key, trimmed);
    }
  }

  return Array.from(deduped.values()).map((loc) => ({ value: loc, label: loc }));
}
