import { httpClient } from '../../../core/api/httpClient';
import { dedupeChecksById, groupChecksByWorkerId } from '../domain/statusDerivation';

export interface VerificationQueueSnapshot {
  rawChecks: Record<string, unknown>[];
  checksByWorkerId: Map<string, Record<string, unknown>[]>;
  queueHasData: boolean;
}

const QUEUE_CACHE_TTL_MS = 15000;
let cachedQueueSnapshot: VerificationQueueSnapshot | null = null;
let lastQueueFetchAt = 0;

export function clearVerificationQueueCache(): void {
  cachedQueueSnapshot = null;
  lastQueueFetchAt = 0;
}

function extractQueuePagination(payload: unknown, firstPageCount: number): {
  items: Record<string, unknown>[];
  total: number | undefined;
  pageSize: number;
  totalPages: number | undefined;
} {
  if (Array.isArray(payload)) {
    return { items: payload as Record<string, unknown>[], total: undefined, pageSize: 100, totalPages: undefined };
  }
  if (!payload || typeof payload !== 'object') {
    return { items: [], total: undefined, pageSize: 100, totalPages: undefined };
  }
  const rec = payload as Record<string, unknown>;
  const items: Record<string, unknown>[] = Array.isArray(rec.data)
    ? (rec.data as Record<string, unknown>[])
    : Array.isArray(rec.items)
      ? (rec.items as Record<string, unknown>[])
      : [];
  const meta = (rec.meta && typeof rec.meta === 'object' ? rec.meta : undefined) as Record<string, unknown> | undefined;
  const rawTotal = meta?.total ?? meta?.totalItems ?? rec.totalCount;
  const rawTotalPages = meta?.totalPages ?? rec.totalPages;
  const rawLimit = meta?.limit ?? meta?.pageSize;
  const total = typeof rawTotal === 'number' ? rawTotal : undefined;
  const totalPages = typeof rawTotalPages === 'number' ? rawTotalPages : undefined;
  const pageSize = typeof rawLimit === 'number' && rawLimit > 0 ? rawLimit : (firstPageCount > 0 ? firstPageCount : 100);
  return { items, total, pageSize, totalPages };
}

/**
 * Fetches all pages of `/admin/verification/queue` for a given backend check status.
 */
export async function fetchStatusQueueChecks(
  status?: string,
  extraParams: Record<string, unknown> = {}
): Promise<Record<string, unknown>[]> {
  const statusParams: Record<string, unknown> = {
    ...extraParams,
    limit: 100,
    page: 1,
  };
  if (status) {
    statusParams.status = status;
  }

  try {
    const res = await httpClient.get<Record<string, unknown> | Record<string, unknown>[]>(
      '/admin/verification/queue',
      { params: statusParams }
    );
    const { items, total, pageSize, totalPages: metaTotalPages } = extractQueuePagination(res?.data, 0);
    const effectiveLimit = pageSize > 0 ? pageSize : 100;
    const totalPages =
      typeof metaTotalPages === 'number' && metaTotalPages > 1
        ? metaTotalPages
        : typeof total === 'number' && total > items.length
          ? Math.ceil(total / effectiveLimit)
          : 1;

    if (totalPages > 1) {
      for (let p = 2; p <= totalPages; p++) {
        const nextRes = await httpClient
          .get<Record<string, unknown> | Record<string, unknown>[]>('/admin/verification/queue', {
            params: { ...statusParams, page: p },
          })
          .catch(() => null);
        if (nextRes?.data) {
          const nextParsed = extractQueuePagination(nextRes.data, items.length);
          if (nextParsed.items.length === 0) break;
          items.push(...nextParsed.items);
        }
      }
    }
    return items;
  } catch {
    return [];
  }
}

/**
 * Fetches and deduplicates all verification queue checks across active, approved,
 * rejected, and unsubmitted check buckets so every screen shares the same ledger.
 */
export async function fetchAllVerificationQueueChecks(
  extraParams?: Record<string, unknown>,
  bypassCache = false
): Promise<VerificationQueueSnapshot> {
  const hasExtraParams = Boolean(extraParams && Object.keys(extraParams).length > 0);
  const now = Date.now();
  if (!hasExtraParams && !bypassCache && cachedQueueSnapshot && now - lastQueueFetchAt < QUEUE_CACHE_TTL_MS) {
    return cachedQueueSnapshot;
  }

  const [activeChecks, approvedChecks, rejectedChecks, notSubmittedChecks] = await Promise.all([
    fetchStatusQueueChecks(undefined, extraParams),
    fetchStatusQueueChecks('APPROVED', extraParams),
    fetchStatusQueueChecks('REJECTED', extraParams),
    fetchStatusQueueChecks('NOT_SUBMITTED', extraParams),
  ]);

  const rawChecks = dedupeChecksById([
    ...activeChecks,
    ...approvedChecks,
    ...rejectedChecks,
    ...notSubmittedChecks,
  ]);
  const checksByWorkerId = groupChecksByWorkerId(rawChecks);
  const snapshot: VerificationQueueSnapshot = {
    rawChecks,
    checksByWorkerId,
    queueHasData: rawChecks.length > 0,
  };

  if (!hasExtraParams && rawChecks.length > 0) {
    cachedQueueSnapshot = snapshot;
    lastQueueFetchAt = now;
  }

  return snapshot;
}
