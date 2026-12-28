/**
 * Parses a positive 1-based page number from a URL query string value.
 * Invalid, negative, zero, decimal, or non-numeric values safely fall back to `1`.
 */
export function parsePositivePageParam(raw: string | null | undefined): number {
  if (!raw) return 1;
  const trimmed = raw.trim();
  if (!/^\d+$/.test(trimmed)) return 1;
  const parsed = Number.parseInt(trimmed, 10);
  return Number.isFinite(parsed) && parsed >= 1 ? parsed : 1;
}

/**
 * Updates only the `page` query parameter inside a URLSearchParams instance,
 * removing it when `page <= 1` and preserving all other filter/search parameters.
 */
export function setPageQueryParam(
  prev: globalThis.URLSearchParams,
  page: number
): globalThis.URLSearchParams {
  const safePage = Number.isFinite(page) && page >= 1 ? Math.floor(page) : 1;
  const next = new window.URLSearchParams(prev);
  if (safePage <= 1) {
    next.delete('page');
  } else {
    next.set('page', String(safePage));
  }
  return next;
}
