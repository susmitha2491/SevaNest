import { httpClient } from '../../../core/api/httpClient';
import { ValidationError } from '../../../core/errors/DomainError';
import { mapHttpErrorToDomainError } from '../../../core/errors/errorMapper';
import {
  mapBackendVerificationHistoryRow,
  PaginatedVerificationHistory,
  sortHistoryEntriesNewestFirst,
  VerificationHistoryFilter,
} from '../domain/verificationHistory';

function extractHistoryResponse(
  data: unknown,
  fallbackPage: number,
  fallbackLimit: number
): {
  rows: Array<Record<string, unknown>>;
  page: number;
  pageSize: number;
  totalCount: number;
  totalPages: number;
} {
  if (Array.isArray(data)) {
    const rows = data.filter((x): x is Record<string, unknown> => Boolean(x && typeof x === 'object'));
    return {
      rows,
      page: fallbackPage,
      pageSize: fallbackLimit,
      totalCount: rows.length,
      totalPages: Math.max(1, Math.ceil(rows.length / fallbackLimit)),
    };
  }

  if (!data || typeof data !== 'object') {
    return {
      rows: [],
      page: fallbackPage,
      pageSize: fallbackLimit,
      totalCount: 0,
      totalPages: 1,
    };
  }

  const rec = data as Record<string, unknown>;
  const rawList = Array.isArray(rec.data)
    ? rec.data
    : Array.isArray(rec.items)
      ? rec.items
      : [];
  const rows = rawList.filter((x): x is Record<string, unknown> => Boolean(x && typeof x === 'object'));
  const meta = (rec.meta && typeof rec.meta === 'object' ? rec.meta : undefined) as Record<string, unknown> | undefined;

  const page = typeof meta?.page === 'number' && meta.page >= 1 ? meta.page : fallbackPage;
  const pageSize = typeof meta?.limit === 'number' && meta.limit >= 1 ? meta.limit : fallbackLimit;
  const totalCount =
    typeof meta?.total === 'number'
      ? meta.total
      : typeof meta?.totalCount === 'number'
        ? meta.totalCount
        : typeof rec.totalCount === 'number'
          ? rec.totalCount
          : typeof rec.total === 'number'
            ? rec.total
            : rows.length;
  const totalPages =
    typeof meta?.totalPages === 'number' && meta.totalPages >= 1
      ? meta.totalPages
      : Math.max(1, Math.ceil(totalCount / pageSize));

  return { rows, page, pageSize, totalCount, totalPages };
}

function isEndpointNotDeployedError(err: unknown): boolean {
  const anyErr = err as { response?: { status?: number }; status?: number; statusCode?: number; code?: string };
  const status = anyErr?.response?.status ?? anyErr?.status ?? anyErr?.statusCode;
  return status === 404 || status === 501 || anyErr?.code === 'NOT_FOUND';
}

export class VerificationHistoryRepository {
  /**
   * Queries GET /api/v1/admin/verification/history with server-side pagination, search, outcome, and India-calendar dates.
   * Never falls back to /admin/audit-logs, per-worker loops, or current queue status reconstruction.
   */
  async getVerificationHistory(filter: VerificationHistoryFilter = {}): Promise<PaginatedVerificationHistory> {
    const requestedPage = Math.max(1, filter.page || 1);
    const requestedLimit = Math.max(1, filter.pageSize || 10);
    const outcome = filter.outcome || 'ALL';
    const trimmedSearch = filter.searchTerm?.trim() || '';
    const from = filter.fromDate?.trim() || '';
    const to = filter.toDate?.trim() || '';

    if (from && to && to < from) {
      throw new ValidationError('Invalid date range: "To" date cannot be earlier than "From" date.');
    }

    const params: Record<string, unknown> = {
      page: requestedPage,
      limit: requestedLimit,
    };
    if (trimmedSearch) params.search = trimmedSearch;
    if (outcome === 'APPROVED' || outcome === 'REJECTED') params.status = outcome;
    if (from) params.from = from;
    if (to) params.to = to;

    try {
      const res = await httpClient.get('/admin/verification/history', { params });
      const { rows, page, pageSize, totalCount, totalPages } = extractHistoryResponse(
        res.data,
        requestedPage,
        requestedLimit
      );

      return {
        entries: sortHistoryEntriesNewestFirst(rows.map(mapBackendVerificationHistoryRow)),
        totalCount,
        page,
        pageSize,
        totalPages,
      };
    } catch (err: unknown) {
      if (isEndpointNotDeployedError(err)) {
        return {
          entries: [],
          totalCount: 0,
          page: 1,
          pageSize: requestedLimit,
          totalPages: 1,
          backendDependencyNotice:
            'Verification History endpoint GET /api/v1/admin/verification/history is not currently available (HTTP 404). Please verify backend deployment.',
        };
      }
      throw mapHttpErrorToDomainError(err);
    }
  }
}

export const verificationHistoryRepository = new VerificationHistoryRepository();
