import { httpClient } from '../../../core/api/httpClient';
import {
  fetchRemainingPagesParallel,
  getSharedCacheEpoch,
  mapWithConcurrency,
} from '../../../core/api/paginatedFetch';
import { dedupeChecksById, groupChecksByWorkerId } from '../domain/statusDerivation';

export interface VerificationQueueSnapshot {
  rawChecks: Record<string, unknown>[];
  checksByWorkerId: Map<string, Record<string, unknown>[]>;
  queueHasData: boolean;
}

const QUEUE_CACHE_TTL_MS = 15000;
const PROD_QUEUE_CACHE_TTL_MS = 30000;
const DOSSIER_CACHE_TTL_MS = 30000;
const DOSSIER_CONCURRENCY = 4;
let cachedQueueSnapshot: VerificationQueueSnapshot | null = null;
let lastQueueFetchAt = 0;
let inFlightQueueSnapshot: Promise<VerificationQueueSnapshot> | null = null;
let queueCacheEpoch = getSharedCacheEpoch();

interface DossierCacheEntry {
  verif: Record<string, unknown>;
  fetchedAt: number;
}
const dossierEnrichmentCache = new Map<string, DossierCacheEntry>();
const inFlightDossierFetches = new Map<string, Promise<Record<string, unknown> | null>>();
let dossierCacheEpoch = getSharedCacheEpoch();

function syncQueueCacheEpoch(): void {
  const current = getSharedCacheEpoch();
  if (current !== queueCacheEpoch) {
    queueCacheEpoch = current;
    cachedQueueSnapshot = null;
    lastQueueFetchAt = 0;
    inFlightQueueSnapshot = null;
  }
  if (current !== dossierCacheEpoch) {
    dossierCacheEpoch = current;
    dossierEnrichmentCache.clear();
    inFlightDossierFetches.clear();
  }
}

export function clearDossierEnrichmentCache(): void {
  dossierCacheEpoch = getSharedCacheEpoch();
  dossierEnrichmentCache.clear();
  inFlightDossierFetches.clear();
}

export function clearVerificationQueueCache(): void {
  queueCacheEpoch = getSharedCacheEpoch();
  cachedQueueSnapshot = null;
  lastQueueFetchAt = 0;
  inFlightQueueSnapshot = null;
  clearDossierEnrichmentCache();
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
  extraParams: Record<string, unknown> = {},
  options?: { throwOnError?: boolean }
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
      const pageLists = await fetchRemainingPagesParallel(
        totalPages,
        async (p) => {
          const nextRes = await httpClient
            .get<Record<string, unknown> | Record<string, unknown>[]>('/admin/verification/queue', {
              params: { ...statusParams, page: p },
            })
            .catch(() => null);
          if (!nextRes?.data) return [];
          return extractQueuePagination(nextRes.data, items.length).items;
        },
        { maxPages: 25, concurrency: 6 }
      );
      for (const nextItems of pageLists) {
        if (nextItems.length === 0) break;
        items.push(...nextItems);
      }
    }
    return items;
  } catch (err) {
    if (options?.throwOnError) {
      throw err;
    }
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
  syncQueueCacheEpoch();
  const hasExtraParams = Boolean(extraParams && Object.keys(extraParams).length > 0);
  const now = Date.now();
  const ttlMs = import.meta.env.MODE === 'test' ? QUEUE_CACHE_TTL_MS : PROD_QUEUE_CACHE_TTL_MS;
  if (!hasExtraParams && !bypassCache && cachedQueueSnapshot && now - lastQueueFetchAt < ttlMs) {
    return cachedQueueSnapshot;
  }

  if (!hasExtraParams && !bypassCache && inFlightQueueSnapshot) {
    return inFlightQueueSnapshot;
  }

  const loadSnapshot = async (): Promise<VerificationQueueSnapshot> => {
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
    await enrichInReviewChecksWithDossierHistory(rawChecks);
    const checksByWorkerId = groupChecksByWorkerId(rawChecks);
    const snapshot: VerificationQueueSnapshot = {
      rawChecks,
      checksByWorkerId,
      queueHasData: rawChecks.length > 0,
    };

    if (!hasExtraParams && rawChecks.length > 0) {
      cachedQueueSnapshot = snapshot;
      lastQueueFetchAt = Date.now();
    }

    return snapshot;
  };

  if (hasExtraParams || bypassCache) {
    return loadSnapshot();
  }

  inFlightQueueSnapshot = loadSnapshot().finally(() => {
    inFlightQueueSnapshot = null;
  });
  return inFlightQueueSnapshot;
}

/**
 * `/admin/verification/queue` rows omit check `history` and `recheckAt`.
 * When `IN_REVIEW` rows lack recheck/history fields, fetch those workers'
 * `/admin/workers/{workerId}/verification` dossiers so pending re-verification
 * requests are accurately separated from ordinary `IN_REVIEW` checks.
 */
export async function enrichInReviewChecksWithDossierHistory(
  rawChecks: Record<string, unknown>[]
): Promise<void> {
  if (!Array.isArray(rawChecks) || rawChecks.length === 0) return;
  syncQueueCacheEpoch();

  const candidateWorkerIds = new Set<string>();
  for (const c of rawChecks) {
    const status = String(c.status || '').toUpperCase();
    const worker = (c.worker || c.workerProfile || c.applicant) as Record<string, unknown> | undefined;
    const rawWorkerId = c.workerId || worker?.id || c.userId;
    const workerId = rawWorkerId ? String(rawWorkerId) : '';
    if (!workerId) continue;
    if (
      status === 'IN_REVIEW' &&
      c.isRecheck === undefined &&
      c.recheck === undefined &&
      c.pendingRecheck === undefined &&
      !Array.isArray(c.history)
    ) {
      candidateWorkerIds.add(workerId);
    }
  }

  if (candidateWorkerIds.size === 0) return;

  const isTestEnv = import.meta.env.MODE === 'test';
  const epochAtStart = dossierCacheEpoch;

  const loadWorkerDossier = async (workerId: string): Promise<Record<string, unknown> | null> => {
    if (!isTestEnv) {
      const cached = dossierEnrichmentCache.get(workerId);
      if (cached && Date.now() - cached.fetchedAt < DOSSIER_CACHE_TTL_MS) {
        return cached.verif;
      }
    }

    const existing = inFlightDossierFetches.get(workerId);
    if (existing) {
      return existing;
    }

    const promise = (async () => {
      try {
        const res = await httpClient.get<Record<string, unknown>>(
          `/admin/workers/${encodeURIComponent(workerId)}/verification`
        );
        const payload = res?.data as Record<string, unknown> | undefined;
        const verif = (
          payload?.data && typeof payload.data === 'object' ? payload.data : payload
        ) as Record<string, unknown> | undefined;
        if (!verif || typeof verif !== 'object' || !Array.isArray(verif.checks)) {
          return null;
        }
        if (!isTestEnv && epochAtStart === getSharedCacheEpoch()) {
          dossierEnrichmentCache.set(workerId, { verif, fetchedAt: Date.now() });
        }
        return verif;
      } catch {
        // Gracefully ignore when worker verification endpoint is unavailable in mocked unit tests
        return null;
      } finally {
        if (epochAtStart === getSharedCacheEpoch()) {
          inFlightDossierFetches.delete(workerId);
        }
      }
    })();

    inFlightDossierFetches.set(workerId, promise);
    return promise;
  };

  await mapWithConcurrency(
    Array.from(candidateWorkerIds),
    DOSSIER_CONCURRENCY,
    async (workerId) => {
      const verif = await loadWorkerDossier(workerId);
      if (!verif || !Array.isArray(verif.checks)) return;

      const byId = new Map<string, Record<string, unknown>>();
      const byType = new Map<string, Record<string, unknown>>();
      for (const vc of verif.checks as Array<Record<string, unknown>>) {
        if (vc?.checkId) byId.set(String(vc.checkId), vc);
        if (vc?.checkType) byType.set(String(vc.checkType).toUpperCase(), vc);
      }

      for (const row of rawChecks) {
        const worker = (row.worker || row.workerProfile || row.applicant) as Record<string, unknown> | undefined;
        const rwId = row.workerId || worker?.id || row.userId;
        if (!rwId || String(rwId) !== workerId) continue;

        const rowCheckId = row.checkId || (row.check as Record<string, unknown> | undefined)?.id;
        const match =
          (rowCheckId ? byId.get(String(rowCheckId)) : undefined) ||
          (row.checkType ? byType.get(String(row.checkType).toUpperCase()) : undefined);
        if (!match) continue;

        if (Array.isArray(match.history) && !Array.isArray(row.history)) {
          row.history = match.history;
        }
        if (match.recheckAt !== undefined && row.recheckAt === undefined) {
          row.recheckAt = match.recheckAt;
        }
        if (Array.isArray(match.documents) && !Array.isArray(row.documents)) {
          row.documents = match.documents;
        }
        if (match.claimedAt !== undefined && row.claimedAt === undefined) {
          row.claimedAt = match.claimedAt;
        }
        if (match.reviewerUserId !== undefined && row.reviewerUserId === undefined) {
          row.reviewerUserId = match.reviewerUserId;
        }
        if (verif.applicationStatus && !row.applicationStatus) {
          row.applicationStatus = verif.applicationStatus;
        }
        if (verif.level && !row.level) {
          row.level = verif.level;
        }
      }
    }
  );
}
