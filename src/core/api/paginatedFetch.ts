import { httpClient } from './httpClient';

export interface ParallelPagesOptions {
  /** Inclusive upper bound on page number to fetch (default: 25). */
  maxPages?: number;
  /** Maximum concurrent requests per batch (default: 6). */
  concurrency?: number;
}

/**
 * Fetch pages `2..min(totalPages, maxPages)` in ordered concurrency-bounded parallel batches.
 * Preserves ascending page order so deduplication and sort semantics match sequential pagination.
 */
export async function fetchRemainingPagesParallel<T>(
  totalPages: number,
  fetchPage: (page: number) => Promise<T>,
  options: ParallelPagesOptions = {}
): Promise<T[]> {
  const maxPages = options.maxPages ?? 25;
  const concurrency = Math.max(1, options.concurrency ?? 6);
  const lastPage = Math.min(Math.floor(totalPages), maxPages);
  if (!Number.isFinite(lastPage) || lastPage < 2) {
    return [];
  }

  const pageNumbers: number[] = [];
  for (let p = 2; p <= lastPage; p++) {
    pageNumbers.push(p);
  }

  const results: T[] = [];
  for (let i = 0; i < pageNumbers.length; i += concurrency) {
    const batch = pageNumbers.slice(i, i + concurrency);
    const batchResults = await Promise.all(batch.map((p) => fetchPage(p)));
    results.push(...batchResults);
  }
  return results;
}

/**
 * Run async tasks in concurrency-bounded parallel waves and preserve input order.
 */
export async function mapWithConcurrency<T, R>(
  items: readonly T[],
  concurrency: number,
  worker: (item: T, index: number) => Promise<R>
): Promise<R[]> {
  if (items.length === 0) return [];
  const step = Math.max(1, concurrency);
  const out: R[] = [];
  for (let i = 0; i < items.length; i += step) {
    const chunk = items.slice(i, i + step);
    const chunkResults = await Promise.all(chunk.map((item, idx) => worker(item, i + idx)));
    out.push(...chunkResults);
  }
  return out;
}

interface CacheEntry<T> {
  value: T;
  fetchedAt: number;
}

const DEFAULT_REGISTRY_TTL_MS = 60_000;
const registryValueCache = new Map<string, CacheEntry<unknown>>();
const registryInFlight = new Map<string, Promise<unknown>>();
let cacheEpoch = 0;

/**
 * Current invalidation epoch for shared cross-module caches.
 * Module-local caches can track this value to reset automatically on sign-out.
 */
export function getSharedCacheEpoch(): number {
  return cacheEpoch;
}

/**
 * Clear all cross-module shared entity caches and abort reuse of pre-clear in-flight entries.
 * Called on sign-out / session invalidation and from test cache-reset helpers.
 */
export function clearSharedEntityRegistries(): void {
  cacheEpoch += 1;
  registryValueCache.clear();
  registryInFlight.clear();
}

export function clearSharedEntityKey(key: string): void {
  cacheEpoch += 1;
  registryValueCache.delete(key);
  registryInFlight.delete(key);
}

/**
 * Coalesce concurrent requests by key and (outside Vitest) reuse fresh values across modules.
 */
export async function loadWithSharedCache<T>(
  key: string,
  loader: () => Promise<T>,
  ttlMs: number = DEFAULT_REGISTRY_TTL_MS
): Promise<T> {
  const isTestEnv = import.meta.env.MODE === 'test';
  const now = Date.now();
  const epochAtStart = cacheEpoch;

  if (!isTestEnv && ttlMs > 0) {
    const cached = registryValueCache.get(key) as CacheEntry<T> | undefined;
    if (cached && now - cached.fetchedAt < ttlMs) {
      return cached.value;
    }
  }

  const existing = registryInFlight.get(key) as Promise<T> | undefined;
  if (existing) {
    return existing;
  }

  const promise = (async () => {
    try {
      const value = await loader();
      if (!isTestEnv && ttlMs > 0 && epochAtStart === cacheEpoch) {
        registryValueCache.set(key, { value, fetchedAt: Date.now() });
      }
      return value;
    } finally {
      if (epochAtStart === cacheEpoch) {
        registryInFlight.delete(key);
      }
    }
  })();

  registryInFlight.set(key, promise);
  return promise;
}

function extractRecordsFromPayload(
  payload: unknown,
  altArrayKey?: string
): {
  list: Record<string, unknown>[];
  metaTotal?: number;
  metaTotalPages?: number;
  metaLimit?: number;
} {
  if (Array.isArray(payload)) {
    return { list: payload as Record<string, unknown>[] };
  }
  if (!payload || typeof payload !== 'object') {
    return { list: [] };
  }
  const obj = payload as Record<string, unknown>;
  const nestedData =
    obj.data && typeof obj.data === 'object' && !Array.isArray(obj.data)
      ? (obj.data as Record<string, unknown>)
      : undefined;

  let list: Record<string, unknown>[] = [];
  if (Array.isArray(obj.data)) {
    list = obj.data as Record<string, unknown>[];
  } else if (altArrayKey && Array.isArray(obj[altArrayKey])) {
    list = obj[altArrayKey] as Record<string, unknown>[];
  } else if (Array.isArray(obj.items)) {
    list = obj.items as Record<string, unknown>[];
  } else if (nestedData) {
    if (Array.isArray(nestedData.data)) {
      list = nestedData.data as Record<string, unknown>[];
    } else if (altArrayKey && Array.isArray(nestedData[altArrayKey])) {
      list = nestedData[altArrayKey] as Record<string, unknown>[];
    } else if (Array.isArray(nestedData.items)) {
      list = nestedData.items as Record<string, unknown>[];
    }
  }

  const meta = (nestedData?.meta || obj.meta) as Record<string, unknown> | undefined;
  const rawTotal = meta?.total ?? meta?.totalItems ?? obj.totalCount;
  const rawTotalPages = meta?.totalPages;
  const rawLimit = meta?.limit ?? meta?.itemsPerPage;

  return {
    list,
    metaTotal: typeof rawTotal === 'number' && Number.isFinite(rawTotal) ? rawTotal : undefined,
    metaTotalPages: typeof rawTotalPages === 'number' && Number.isFinite(rawTotalPages) ? rawTotalPages : undefined,
    metaLimit: typeof rawLimit === 'number' && Number.isFinite(rawLimit) && rawLimit > 0 ? rawLimit : undefined,
  };
}

/**
 * Fetch all pages of a `/admin/*` collection endpoint using `limit=100` and parallel remaining pages,
 * shared across Admin Portal modules via `loadWithSharedCache`.
 */
export async function fetchAllRegistryRecords(
  endpoint: string,
  options: {
    altArrayKey?: string;
    cacheKey?: string;
    ttlMs?: number;
    maxPages?: number;
    params?: Record<string, unknown>;
  } = {}
): Promise<Record<string, unknown>[]> {
  const key = options.cacheKey || `registry:${endpoint}:${JSON.stringify(options.params || {})}`;
  return loadWithSharedCache(
    key,
    async () => {
      const limit = 100;
      const firstRes = await httpClient.get<unknown>(endpoint, {
        params: { ...(options.params || {}), page: 1, limit },
      });
      const first = extractRecordsFromPayload(firstRes?.data, options.altArrayKey);
      const items = [...first.list];

      const effectiveLimit = first.metaLimit || limit;
      const computedTotalPages =
        first.metaTotalPages !== undefined
          ? first.metaTotalPages
          : first.metaTotal !== undefined
            ? Math.ceil(first.metaTotal / effectiveLimit)
            : first.list.length >= effectiveLimit
              ? 2
              : 1;

      if (computedTotalPages > 1) {
        const restPages = await fetchRemainingPagesParallel(
          computedTotalPages,
          async (pageNum) => {
            try {
              const res = await httpClient.get<unknown>(endpoint, {
                params: { ...(options.params || {}), page: pageNum, limit },
              });
              return extractRecordsFromPayload(res?.data, options.altArrayKey).list;
            } catch {
              return [] as Record<string, unknown>[];
            }
          },
          { maxPages: options.maxPages ?? 25, concurrency: 6 }
        );
        for (const pageItems of restPages) {
          items.push(...pageItems);
        }
      }

      return items;
    },
    options.ttlMs ?? DEFAULT_REGISTRY_TTL_MS
  );
}
