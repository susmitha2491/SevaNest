import { httpClient } from './httpClient';

function extractRows(payload: unknown): Array<Record<string, unknown>> {
  if (Array.isArray(payload)) {
    return payload as Array<Record<string, unknown>>;
  }
  if (payload && typeof payload === 'object') {
    const obj = payload as Record<string, unknown>;
    if (Array.isArray(obj.data)) return obj.data as Array<Record<string, unknown>>;
    if (Array.isArray(obj.items)) return obj.items as Array<Record<string, unknown>>;
  }
  return [];
}

function extractTotalPages(payload: unknown, limit: number): number {
  if (!payload || typeof payload !== 'object' || Array.isArray(payload)) return 1;
  const obj = payload as Record<string, unknown>;
  const meta = (obj.meta && typeof obj.meta === 'object' ? obj.meta : {}) as Record<string, unknown>;
  const totalPages = Number(meta.totalPages ?? obj.totalPages);
  if (Number.isFinite(totalPages) && totalPages >= 1) return Math.min(totalPages, 25);
  const total = Number(meta.total ?? meta.totalItems ?? obj.total ?? obj.totalCount);
  if (Number.isFinite(total) && total > 0) return Math.min(Math.ceil(total / limit), 25);
  return 1;
}

/**
 * Scans paginated /admin/workers or /admin/customers records for an entity whose
 * primary id or linked userId matches `targetId`. Stops as soon as a match is found.
 */
export async function findRecordInPaginatedList(
  endpoint: string,
  targetId: string
): Promise<Record<string, unknown> | null> {
  const cleanId = targetId.trim();
  if (!cleanId) return null;

  const limit = 100;
  const firstRes = await httpClient.get<unknown>(endpoint, { params: { limit, page: 1 } });
  const firstRows = extractRows(firstRes?.data);
  const firstMatch = firstRows.find(
    (row) => String(row.id || '') === cleanId || String(row.userId || '') === cleanId
  );
  if (firstMatch) return firstMatch;

  const totalPages = extractTotalPages(firstRes?.data, limit);
  for (let page = 2; page <= totalPages; page++) {
    const pageRes = await httpClient
      .get<unknown>(endpoint, { params: { limit, page } })
      .catch(() => null);
    if (!pageRes?.data) continue;
    const rows = extractRows(pageRes.data);
    if (rows.length === 0) break;
    const match = rows.find(
      (row) => String(row.id || '') === cleanId || String(row.userId || '') === cleanId
    );
    if (match) return match;
  }

  return null;
}
