import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';
import type { AxiosRequestConfig } from 'axios';
import {
  clearSharedEntityRegistries,
  fetchRemainingPagesParallel,
  loadWithSharedCache,
  mapWithConcurrency,
} from '../core/api/paginatedFetch';
import { httpClient } from '../core/api/httpClient';
import { useAuthStore } from '../core/auth/authStore';
import {
  clearVerificationQueueCache,
  fetchAllVerificationQueueChecks,
} from '../features/verification/data/verificationQueueClient';
import {
  RealWorkerRepository,
  clearWorkerSummaryCache,
} from '../features/workers/data/workerRepository';
import { RealConfigurationRepository } from '../features/configuration/data/configurationRepository';

describe('SevaNest Admin Portal — Data Loading Performance Optimizations', () => {
  beforeEach(() => {
    vi.restoreAllMocks();
    clearSharedEntityRegistries();
    clearVerificationQueueCache();
    clearWorkerSummaryCache();
  });

  afterEach(() => {
    clearSharedEntityRegistries();
    clearVerificationQueueCache();
    clearWorkerSummaryCache();
  });

  describe('1. Parallel Pagination & Bounded Concurrency Helpers', () => {
    it('fetches remaining pages 2..N in parallel while preserving ascending page order', async () => {
      const startedPages: number[] = [];
      const pages = await fetchRemainingPagesParallel(
        4,
        async (p) => {
          startedPages.push(p);
          return `page-${p}`;
        },
        { maxPages: 10, concurrency: 3 }
      );

      expect(startedPages).toEqual([2, 3, 4]);
      expect(pages).toEqual(['page-2', 'page-3', 'page-4']);
    });

    it('returns empty array without invoking fetcher when totalPages <= 1', async () => {
      const fetcher = vi.fn(async (p: number) => p);
      const pages = await fetchRemainingPagesParallel(1, fetcher);
      expect(pages).toEqual([]);
      expect(fetcher).not.toHaveBeenCalled();
    });

    it('runs mapWithConcurrency in ordered waves and preserves output ordering', async () => {
      const results = await mapWithConcurrency([10, 20, 30, 40, 50], 2, async (item) => item * 2);
      expect(results).toEqual([20, 40, 60, 80, 100]);
    });
  });

  describe('2. In-Flight Request Deduplication & Session Cache Reset', () => {
    it('coalesces concurrent callers on the same key into a single network loader execution', async () => {
      let resolveLoader!: (val: string[]) => void;
      const loader = vi.fn(
        () =>
          new Promise<string[]>((resolve) => {
            resolveLoader = resolve;
          })
      );

      const firstPromise = loadWithSharedCache('workers:all', loader);
      const secondPromise = loadWithSharedCache('workers:all', loader);

      expect(loader).toHaveBeenCalledTimes(1);
      resolveLoader(['w1', 'w2']);

      const [firstResult, secondResult] = await Promise.all([firstPromise, secondPromise]);
      expect(firstResult).toEqual(['w1', 'w2']);
      expect(secondResult).toEqual(['w1', 'w2']);
    });

    it('resets shared registry cache and prevents stale in-flight write-back on sign-out', async () => {
      let resolvePreClear!: (val: string[]) => void;
      const loader1 = vi.fn(
        () =>
          new Promise<string[]>((resolve) => {
            resolvePreClear = resolve;
          })
      );

      const stalePromise = loadWithSharedCache('customers:all', loader1);
      useAuthStore.getState().clearSession(false);

      const loader2 = vi.fn(async () => ['fresh-customer']);
      const freshResult = await loadWithSharedCache('customers:all', loader2);

      resolvePreClear(['stale-customer']);
      expect(await stalePromise).toEqual(['stale-customer']);
      expect(freshResult).toEqual(['fresh-customer']);
      expect(loader2).toHaveBeenCalledTimes(1);
    });
  });

  describe('3. Verification Queue Deduplication & Parallel Pages', () => {
    it('coalesces concurrent fetchAllVerificationQueueChecks calls into one bucket scan and fetches multi-page buckets in parallel', async () => {
      const requestedUrls: Array<{ url: string; status?: unknown; page?: unknown }> = [];

      vi.spyOn(httpClient, 'get').mockImplementation(async (url: string, config?: AxiosRequestConfig) => {
        const params = (config?.params as Record<string, unknown> | undefined) || {};
        requestedUrls.push({ url, status: params.status, page: params.page });

        if (url === '/admin/verification/queue') {
          if (params.status === 'APPROVED') {
            const p = Number(params.page || 1);
            return {
              data: {
                data: [
                  {
                    checkId: `chk-app-${p}`,
                    workerId: `w-app-${p}`,
                    status: 'APPROVED',
                    checkType: 'IDENTITY_DOCUMENT',
                  },
                ],
                meta: { total: 201, limit: 100, page: p, totalPages: 3 },
              },
            } as never;
          }
          return {
            data: {
              data: [],
              meta: { total: 0, limit: 100, page: 1, totalPages: 1 },
            },
          } as never;
        }
        return { data: {} } as never;
      });

      const [snapA, snapB] = await Promise.all([
        fetchAllVerificationQueueChecks(),
        fetchAllVerificationQueueChecks(),
      ]);

      expect(snapA).toBe(snapB);
      expect(snapA.rawChecks).toHaveLength(3);
      const approvedCalls = requestedUrls.filter(
        (r) => r.url === '/admin/verification/queue' && r.status === 'APPROVED'
      );
      expect(approvedCalls).toHaveLength(3);
    });
  });

  describe('4. Worker Count Query & Configuration Area N+1 Elimination', () => {
    it('skips per-worker /admin/workers/{id} detail fetches on limit=1 count queries while returning canonical total', async () => {
      const detailCalls: string[] = [];
      const workerPagesRequested: Array<unknown> = [];

      vi.spyOn(httpClient, 'get').mockImplementation(async (url: string, config?: AxiosRequestConfig) => {
        const params = (config?.params as Record<string, unknown> | undefined) || {};
        if (url === '/admin/workers') {
          const p = Number(params.page || 1);
          workerPagesRequested.push(p);
          const rows = Array.from({ length: p === 1 ? 100 : 20 }, (_, i) => ({
            id: `w-${p}-${i}`,
            fullName: `Worker ${p}-${i}`,
            mobile: '+91 **** 1234',
            status: 'ACTIVE',
            accountStatus: 'ACTIVE',
            isFullyVerified: true,
            matchingEligible: true,
            verificationLevel: 'VERIFIED',
            applicationStatus: 'ACTIVE',
            signedOffAt: '2026-10-01T10:00:00Z',
            activatedAt: '2026-10-01T10:30:00Z',
          }));
          return {
            data: {
              items: rows,
              meta: { total: 120, page: p, limit: 100 },
            },
          } as never;
        }
        if (url.startsWith('/admin/workers/')) {
          detailCalls.push(url);
          return { data: {} } as never;
        }
        if (url === '/admin/verification/queue') {
          return { data: { data: [], meta: { total: 0, limit: 100 } } } as never;
        }
        return { data: {} } as never;
      });

      const repo = new RealWorkerRepository();
      const countRes = await repo.getWorkersPage({ verificationStatus: 'VERIFIED', verified: true }, 1, 1);

      expect(workerPagesRequested).toEqual([1, 2]);
      expect(countRes.total).toBe(120);
      expect(detailCalls).toHaveLength(0);
    });

    it('uses activeWorkersCount when provided on /admin/service-areas without firing N+1 /admin/workers calls', async () => {
      const workerCountQueries: string[] = [];
      vi.spyOn(httpClient, 'get').mockImplementation(async (url: string) => {
        if (url === '/admin/service-areas') {
          return {
            data: {
              data: [
                {
                  id: 'area-1',
                  name: 'Madhapur',
                  city: 'Hyderabad',
                  isEnabled: true,
                  activeWorkersCount: 19,
                },
              ],
            },
          } as never;
        }
        if (url === '/admin/workers') {
          workerCountQueries.push(url);
        }
        return { data: {} } as never;
      });

      const configRepo = new RealConfigurationRepository();
      const areas = await configRepo.getOperationalAreas();

      expect(areas).toHaveLength(1);
      expect(areas[0].activeWorkersCount).toBe(19);
      expect(workerCountQueries).toHaveLength(0);
    });
  });
});
