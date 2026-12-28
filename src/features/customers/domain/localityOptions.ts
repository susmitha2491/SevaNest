import { normalizeLocalityKey } from '../../bookings/domain/localitySearch';

export { normalizeLocalityKey };

function upperScore(value: string): number {
  return (value.match(/[A-Z]/g) || []).length;
}

/**
 * Adds a normalized, deduplicated locality display label into target map,
 * preferring labels with clearer capitalization (e.g. "HITEC City" over "hitech City").
 * Returns true if the map was added to or updated.
 */
export function addCanonicalLocality(
  target: Map<string, string>,
  rawLabel?: string | null
): boolean {
  const cleaned = String(rawLabel || '')
    .trim()
    .replace(/\s+/g, ' ');
  if (!cleaned || cleaned.toUpperCase() === 'ALL') return false;

  const key = normalizeLocalityKey(cleaned);
  if (!key) return false;

  const existing = target.get(key);
  if (!existing) {
    target.set(key, cleaned);
    return true;
  }

  if (upperScore(cleaned) > upperScore(existing)) {
    target.set(key, cleaned);
    return true;
  }

  return false;
}

/**
 * Merges candidate locality strings into an existing map immutably,
 * returning the same map reference when no new keys or better labels are found.
 */
export function mergeKnownLocalities(
  prev: Map<string, string>,
  candidates: Array<string | null | undefined>
): Map<string, string> {
  if (candidates.length === 0) return prev;
  const next = new Map<string, string>(prev);
  let changed = false;
  for (const candidate of candidates) {
    if (addCanonicalLocality(next, candidate)) {
      changed = true;
    }
  }
  return changed ? next : prev;
}

/**
 * Resolves the active filter value against the canonical map so dropdown selection
 * stays highlighted even when a deep-linked query parameter differs in casing/spacing.
 */
export function resolveLocalityFilterValue(
  selectedLocality: string,
  knownMap: Map<string, string>
): string {
  if (!selectedLocality || selectedLocality.toUpperCase() === 'ALL') {
    return 'ALL';
  }
  const key = normalizeLocalityKey(selectedLocality);
  return (key && knownMap.get(key)) || selectedLocality.trim().replace(/\s+/g, ' ');
}

/**
 * Checks whether a customer's locality or full address matches the selected locality cluster
 * using case-insensitive, whitespace-normalized, and HITEC/Hitech-consistent comparison.
 */
export function matchesLocalityFilterValue(
  locality: string | undefined,
  fullAddress: string | undefined,
  selectedLocality: string
): boolean {
  if (!selectedLocality || selectedLocality.toUpperCase() === 'ALL') {
    return true;
  }
  const targetRaw = selectedLocality.toLowerCase().trim();
  const normTarget = normalizeLocalityKey(selectedLocality);
  const locTrimmed = (locality || '').trim();
  if (locTrimmed) {
    const locLower = locTrimmed.toLowerCase();
    const normLoc = normalizeLocalityKey(locTrimmed);
    if (locLower.includes(targetRaw)) {
      return true;
    }
    if (normTarget && normLoc.includes(normTarget)) {
      return true;
    }
    return false;
  }

  const addrLower = (fullAddress || '').toLowerCase();
  const normAddr = normalizeLocalityKey(fullAddress);
  if (addrLower.includes(targetRaw)) {
    return true;
  }
  if (normTarget && normAddr.includes(normTarget)) {
    return true;
  }
  return false;
}
