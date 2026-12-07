const KNOWN_CANCELLATION_CATEGORIES: Record<string, string> = {
  OTHER: 'Other',
  CUSTOMER_REQUEST: 'Customer Request',
  WORKER_UNAVAILABLE: 'Worker Unavailable',
  CUSTOMER_RELOCATION: 'Customer Relocation',
  TRIAL_REJECTED_NO_REMATCH: 'Trial Rejected No Rematch',
  OTHER_OPERATIONAL_POLICY: 'Other Operational Policy',
};

function formatCancellationCategoryLabel(rawCategory: string): string {
  const cleaned = rawCategory.trim().replace(/\s+/g, ' ');
  if (!cleaned) return '';
  const upperKey = cleaned.toUpperCase().replace(/[\s-]+/g, '_');
  if (KNOWN_CANCELLATION_CATEGORIES[upperKey]) {
    return KNOWN_CANCELLATION_CATEGORIES[upperKey];
  }
  if (/^[A-Z0-9_]+$/.test(cleaned)) {
    return cleaned
      .toLowerCase()
      .split('_')
      .filter(Boolean)
      .map((part) => part.charAt(0).toUpperCase() + part.slice(1))
      .join(' ');
  }
  return cleaned;
}

/**
 * Normalizes backend cancellation reasons for display in Booking Overview telemetry
 * without mutating original backend records (e.g. `Other: QA functional test` -> `Other - QA functional test`).
 */
export function formatCancellationReason(rawReason?: string | null): string | null {
  if (!rawReason || typeof rawReason !== 'string') return null;
  let normalized = rawReason.trim().replace(/\s+/g, ' ');
  if (!normalized) return null;

  normalized = normalized.replace(/^(?:cancellation\s*reason|cancel\s*reason|reason)\s*:\s*/i, '').trim();
  if (!normalized) return null;

  const sepMatch = normalized.match(/^([^:|\u2013\u2014-]+?)\s*(?::|\||[\u2013\u2014-])\s*(.*)$/);
  if (sepMatch) {
    const category = formatCancellationCategoryLabel(sepMatch[1]);
    const remarks = sepMatch[2].replace(/^[:\u2013\u2014\s-]+/, '').trim();
    if (category && remarks) {
      return `${category} - ${remarks}`;
    }
    if (category) {
      return category;
    }
    return remarks || null;
  }

  return formatCancellationCategoryLabel(normalized);
}
