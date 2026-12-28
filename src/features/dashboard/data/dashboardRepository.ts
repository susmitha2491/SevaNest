import {
  IDashboardRepository,
  SuperAdminQueueItem,
  SuperAdminDashboardData,
  SuperAdminDashboardSections,
  OperationsAdminDashboardData,
  OperationsActivityLogItem,
  OperationsDashboardOverviewExtension,
  OperationalAlertItem,
  OperationalAlertFilter,
  PaginatedOperationalAlerts,
  OperationsQueueItem,
  OperationsQueueTab,
  VerificationDashboardQueueItem,
  VerificationExecutiveDashboardData,
  VerificationAttentionApplication,
  VerificationSLAOverview,
  VerificationStatusDistributionItem,
  SupportDashboardQueueItem,
  SupportDashboardQueues,
  SupportExecutiveDashboardData,
  SupportExecutiveAnalyticsData,
  SupportStatusDistributionItem,
  SupportRecentActivityItem,
  SupportActivityType,
  SuperAdminAnalyticsData,
  BookingFunnelData,
  CategoryDemandData,
  AreaDemandItem,
  WorkerRegistrationsData,
  WorkerUtilizationData,
  InterviewConversionData,
  CancellationRateData,
  ReplacementRateData,
  PaymentCollectionsData,
  SupportTicketsAnalyticsData,
  TopRatedWorkerItem,
  RepeatCustomerItem,
} from '../domain/types';
import { httpClient } from '../../../core/api/httpClient';
import {
  fetchAllRegistryRecords,
  fetchRemainingPagesParallel,
  getSharedCacheEpoch,
} from '../../../core/api/paginatedFetch';
import { getWorkerName, getCustomerName } from '../../../core/utils/phoneDirectory';
import { deriveCanonicalApplicationStatus, isRecheckCheck } from '../../verification/domain/statusDerivation';
import { enrichInReviewChecksWithDossierHistory } from '../../verification/data/verificationQueueClient';
import { fetchVerifiedActiveWorkerCount } from '../../workers/data/workerRepository';
import { env } from '../../../core/config/env';
import { useAuthStore } from '../../../core/auth/authStore';
import { PERMISSIONS, hasPermission, hasExactPermission } from '../../../core/rbac/permissions';
import { mapHttpErrorToDomainError } from '../../../core/errors/errorMapper';
import { ServerFailureError } from '../../../core/errors/DomainError';
import { formatCurrencyINR } from '../../../shared/formatters/currency';

function asRecord(value: unknown): Record<string, unknown> | undefined {
  return value && typeof value === 'object' && !Array.isArray(value)
    ? (value as Record<string, unknown>)
    : undefined;
}

export const VERIFICATION_RECENT_APPLICATIONS_LIMIT = 10;

const ACTIONABLE_VERIFICATION_STATUSES = new Set([
  'PENDING_REVIEW',
  'IN_REVIEW',
  'RECHECK_DUE',
  'SUBMITTED',
  'UNDER_REVIEW',
]);

export function isActionableVerificationStatus(status: string | undefined | null): boolean {
  if (!status) return false;
  return ACTIONABLE_VERIFICATION_STATUSES.has(String(status).toUpperCase().trim());
}

function parseSubmissionTimestampMs(value?: string | null): number | null {
  if (!value) return null;
  const trimmed = String(value).trim();
  if (!trimmed) return null;
  const parsed = Date.parse(trimmed);
  return Number.isFinite(parsed) ? parsed : null;
}

/**
 * Filters to actionable verification applications and orders newest submission first.
 * Missing or unparseable submission timestamps sort deterministically after valid timestamps.
 */
export function sortRecentAttentionBySubmissionDesc(
  apps: VerificationAttentionApplication[]
): VerificationAttentionApplication[] {
  return apps
    .filter((app) => isActionableVerificationStatus(app.status))
    .sort((a, b) => {
      const aMs = parseSubmissionTimestampMs(a.submissionDate);
      const bMs = parseSubmissionTimestampMs(b.submissionDate);
      if (aMs !== null && bMs !== null) {
        if (bMs !== aMs) return bMs - aMs;
      } else if (aMs !== null) {
        return -1;
      } else if (bMs !== null) {
        return 1;
      }
      return String(a.applicationId || a.workerId).localeCompare(String(b.applicationId || b.workerId));
    });
}

async function fetchAllPaginatedEndpoint(
  endpoint: string,
  baseParams: Record<string, unknown>
): Promise<{ items: Record<string, unknown>[]; metaTotal: number | undefined }> {
  interface PaginatedPayload {
    data?: Record<string, unknown>[];
    items?: Record<string, unknown>[];
    meta?: { total?: number; totalItems?: number; totalPages?: number; limit?: number };
    totalCount?: number;
    totalPages?: number;
  }

  const extractRows = (payload: PaginatedPayload | Record<string, unknown>[] | undefined): Record<string, unknown>[] =>
    Array.isArray(payload)
      ? payload
      : Array.isArray(payload?.data)
        ? payload.data
        : Array.isArray(payload?.items)
          ? payload.items
          : [];

  const firstRes = await httpClient.get<PaginatedPayload | Record<string, unknown>[]>(endpoint, {
    params: { ...baseParams, limit: 100, page: 1 },
  });

  const payload = firstRes?.data;
  const seenRowKeys = new Set<string>();
  const getRowKey = (row: Record<string, unknown>): string | null => {
    const rawKey = row.checkId ?? row.id ?? row.workerId;
    return rawKey !== undefined && rawKey !== null && String(rawKey).trim() !== ''
      ? String(rawKey).trim()
      : null;
  };
  const items: Record<string, unknown>[] = [];
  for (const row of extractRows(payload)) {
    const key = getRowKey(row);
    if (key) {
      if (seenRowKeys.has(key)) continue;
      seenRowKeys.add(key);
    }
    items.push(row);
  }
  const metaTotal = !Array.isArray(payload)
    ? (payload?.meta?.total ?? payload?.meta?.totalItems ?? payload?.totalCount)
    : undefined;
  const metaTotalPages = !Array.isArray(payload)
    ? (payload?.meta?.totalPages ?? payload?.totalPages)
    : undefined;
  const explicitLimit = !Array.isArray(payload) ? payload?.meta?.limit : undefined;
  const pageLimit = explicitLimit ?? (items.length > 0 ? items.length : 100);

  const totalPages =
    typeof metaTotalPages === 'number' && metaTotalPages > 1
      ? metaTotalPages
      : typeof metaTotal === 'number' && pageLimit > 0 && metaTotal > items.length
        ? Math.ceil(metaTotal / pageLimit)
        : 1;

  if (totalPages > 1) {
    const pageRows = await fetchRemainingPagesParallel(
      totalPages,
      async (p) => {
        const nextRes = await httpClient
          .get<PaginatedPayload | Record<string, unknown>[]>(endpoint, {
            params: { ...baseParams, limit: 100, page: p },
          })
          .catch(() => null);
        return extractRows(nextRes?.data);
      },
      { maxPages: 25, concurrency: 6 }
    );
    for (const more of pageRows) {
      if (more.length === 0) break;
      let addedCount = 0;
      for (const row of more) {
        const key = getRowKey(row);
        if (key) {
          if (seenRowKeys.has(key)) continue;
          seenRowKeys.add(key);
        }
        items.push(row);
        addedCount++;
      }
      if (addedCount === 0 && explicitLimit === undefined && metaTotalPages === undefined) {
        break;
      }
    }
  }

  return { items, metaTotal };
}

export function resolveReconciledVerifiedWorkforceCount(
  backendVerifiedAndActive: number | null | undefined,
  reconciledCanonicalCount: number | null | undefined
): number | null {
  if (typeof reconciledCanonicalCount === 'number' && Number.isFinite(reconciledCanonicalCount)) {
    return reconciledCanonicalCount;
  }
  return backendVerifiedAndActive ?? null;
}

const SUBMITTED_WORKER_COUNT_TTL_MS = 60_000;
let cachedSubmittedWorkerCount: { value: number; fetchedAt: number; epoch: number } | null = null;
let inFlightSubmittedWorkerCount: { promise: Promise<number | null>; epoch: number } | null = null;

const DASHBOARD_QUEUE_BUCKET_TTL_MS = 30_000;
interface DashboardQueueBucketPayload {
  data: {
    data: Record<string, unknown>[];
    meta: { total: number; totalItems: number };
  };
}
const dashboardQueueBucketCache = new Map<string, { value: DashboardQueueBucketPayload; fetchedAt: number; epoch: number }>();
const inFlightDashboardQueueBuckets = new Map<string, { promise: Promise<DashboardQueueBucketPayload | null>; epoch: number }>();

export function clearDashboardWorkerCountCache(): void {
  cachedSubmittedWorkerCount = null;
  inFlightSubmittedWorkerCount = null;
}

export function clearDashboardQueueCache(): void {
  dashboardQueueBucketCache.clear();
  inFlightDashboardQueueBuckets.clear();
}

/**
 * Fetches the authoritative count of submitted (non-DRAFT) registered workers from /admin/workers.
 * Returns null if the endpoint is unavailable or permission-gated so callers keep backend summary defaults.
 */
async function fetchSubmittedWorkerCountSafe(): Promise<number | null> {
  const user = useAuthStore.getState().user;
  if (user && !hasPermission(user.permissions, PERMISSIONS.WORKER_VIEW)) {
    return null;
  }
  const isTestEnv = import.meta.env.MODE === 'test';
  const currentEpoch = getSharedCacheEpoch();
  if (
    !isTestEnv &&
    cachedSubmittedWorkerCount &&
    cachedSubmittedWorkerCount.epoch === currentEpoch &&
    Date.now() - cachedSubmittedWorkerCount.fetchedAt < SUBMITTED_WORKER_COUNT_TTL_MS
  ) {
    return cachedSubmittedWorkerCount.value;
  }
  if (inFlightSubmittedWorkerCount && inFlightSubmittedWorkerCount.epoch === currentEpoch) {
    return inFlightSubmittedWorkerCount.promise;
  }

  const promise = (async (): Promise<number | null> => {
    try {
      const res = await httpClient.get<Record<string, unknown> | Record<string, unknown>[]>(
        '/admin/workers',
        { params: { page: 1, limit: 1, onboardingStatus: 'SUBMITTED' } }
      );
      const payload = res?.data;
      if (!payload || Array.isArray(payload) || typeof payload !== 'object') {
        return null;
      }
      const rec = payload as Record<string, unknown>;
      const inner = rec.data && typeof rec.data === 'object' && !Array.isArray(rec.data)
        ? (rec.data as Record<string, unknown>)
        : undefined;
      const meta = (rec.meta && typeof rec.meta === 'object'
        ? rec.meta
        : inner?.meta && typeof inner.meta === 'object'
          ? inner.meta
          : undefined) as Record<string, unknown> | undefined;
      const rawTotal = meta?.total ?? meta?.totalItems ?? meta?.count ?? rec.totalCount;
      const parsed = Number(rawTotal);
      const result = rawTotal !== undefined && rawTotal !== null && Number.isFinite(parsed) && parsed >= 0 ? parsed : null;
      if (result !== null && !isTestEnv && currentEpoch === getSharedCacheEpoch()) {
        cachedSubmittedWorkerCount = { value: result, fetchedAt: Date.now(), epoch: currentEpoch };
      }
      return result;
    } catch {
      return null;
    } finally {
      if (inFlightSubmittedWorkerCount?.epoch === currentEpoch) {
        inFlightSubmittedWorkerCount = null;
      }
    }
  })();

  inFlightSubmittedWorkerCount = { promise, epoch: currentEpoch };
  return promise;
}

function parseOperationsDashboardSections(sections: Record<string, unknown>): SuperAdminDashboardSections {
  const workers = asRecord(sections.workers);
  const bookings = asRecord(sections.bookings);
  const customers = asRecord(sections.customers);
  const pendingKyc = asRecord(sections.pendingKyc);
  const complaints = asRecord(sections.complaints);
  const replacements = asRecord(sections.replacements);
  const alerts = asRecord(sections.alerts);
  const collections = Array.isArray(sections.collections) ? (sections.collections as Record<string, unknown>[]) : undefined;
  const grossBookingsRaw = bookings?.grossBookings ?? bookings?.total;

  return {
    bookings: bookings ? {
      byStatus: Array.isArray(bookings.byStatus)
        ? bookings.byStatus.map((item) => {
          const b = asRecord(item) ?? {};
          return {
            status: String(b.status || ''),
            count: Number(b.count || 0),
          };
        })
        : [],
      grossBookings: grossBookingsRaw !== undefined && grossBookingsRaw !== null ? Number(grossBookingsRaw) : undefined,
    } : undefined,
    workers: workers ? {
      registered: Number(workers.registered || 0),
      verifiedAndActive: Number(workers.verifiedAndActive || 0),
    } : undefined,
    customers: customers ? {
      registered: Number(customers.registered ?? customers.total ?? 0),
      active: customers.active !== undefined ? Number(customers.active) : undefined,
    } : undefined,
    pendingKyc: pendingKyc ? {
      submitted: Number(pendingKyc.submitted || 0),
      inReview: Number(pendingKyc.inReview || 0),
    } : undefined,
    complaints: complaints ? {
      open: Number(complaints.open || 0),
      inProgress: Number(complaints.inProgress || 0),
      escalated: Number(complaints.escalated || 0),
      unassigned: Number(complaints.unassigned || 0),
    } : undefined,
    replacements: replacements ? {
      requested: Number(replacements.requested || 0),
      approved: Number(replacements.approved || 0),
    } : undefined,
    alerts: alerts ? {
      open: Number(alerts.open || 0),
      critical: Number(alerts.critical || 0),
      warning: Number(alerts.warning || 0),
    } : undefined,
    collections: collections ? collections.map((col) => {
      const curr = String(col.currency || 'INR');
      const todayMinor = Number(col.todayMinor || 0);
      const monthToDateMinor = Number(col.monthToDateMinor || 0);
      return {
        currency: curr,
        todayMinor,
        monthToDateMinor,
        todayINR: todayMinor / 100,
        monthToDateINR: monthToDateMinor / 100,
        todayFormatted: curr === 'INR' ? formatCurrencyINR(todayMinor / 100) : `${curr} ${(todayMinor / 100).toFixed(2)}`,
        monthToDateFormatted: curr === 'INR' ? formatCurrencyINR(monthToDateMinor / 100) : `${curr} ${(monthToDateMinor / 100).toFixed(2)}`,
      };
    }) : undefined,
  };
}

function buildSupportStatusDistribution(
  open: number,
  inInvestigation: number,
  escalated: number,
  resolved: number
): SupportStatusDistributionItem[] {
  return [
    { status: 'OPEN', label: 'Open', count: open, color: '#3B82F6' },
    { status: 'IN_INVESTIGATION', label: 'In Investigation', count: inInvestigation, color: '#D97706' },
    { status: 'ESCALATED', label: 'Escalated', count: escalated, color: '#DC2626' },
    { status: 'RESOLVED', label: 'Resolved', count: resolved, color: '#16A34A' },
  ];
}

function classifyTicketSLA(t: Record<string, unknown>, nowMs: number): 'NORMAL' | 'AT_RISK' | 'BREACHED' {
  const status = String(t.status || '').toUpperCase();
  const isClosed = status === 'CLOSED' || status === 'RESOLVED';
  if (Boolean(t.slaBreachedAt) || t.slaStatus === 'BREACHED') {
    return 'BREACHED';
  }
  if (isClosed) {
    return 'NORMAL';
  }
  if (t.slaStatus === 'AT_RISK') {
    return 'AT_RISK';
  }
  if (t.dueAt) {
    const dueMs = new Date(String(t.dueAt)).getTime();
    if (!isNaN(dueMs)) {
      if (dueMs <= nowMs) return 'BREACHED';
      if (dueMs - nowMs <= 24 * 3600 * 1000) return 'AT_RISK';
    }
  }
  return 'NORMAL';
}

function buildRecentActivityFromQueueItems(items: SupportDashboardQueueItem[]): SupportRecentActivityItem[] {
  return items.slice(0, 8).map((item) => {
    const status = item.status.toUpperCase();
    let activityType: SupportActivityType = 'UPDATED';
    let activityLabel = 'Ticket Updated';
    if (status === 'RESOLVED' || status === 'CLOSED') {
      activityType = 'RESOLVED';
      activityLabel = 'Ticket Resolved';
    } else if (status === 'ESCALATED' || status === 'REPLACEMENT_INITIATED') {
      activityType = 'ESCALATED';
      activityLabel = 'Ticket Escalated';
    } else if (status === 'OPEN' || status === 'CREATED') {
      activityType = 'CREATED';
      activityLabel = 'Ticket Created';
    }
    return {
      id: item.id,
      ticketId: item.ticketId,
      activityType,
      activityLabel,
      timestamp: '',
      status: item.status,
      complainantName: item.complainantName,
      roleType: item.roleType,
      category: item.category,
      disputeCategory: item.disputeCategory,
      slaIndicator: item.slaIndicator,
    };
  });
}

export class MockDashboardRepository implements IDashboardRepository {
  async getSuperAdminDashboard(): Promise<SuperAdminDashboardData> {
    return {
      generatedAt: '2026-10-15T06:31:28.064Z',
      kpis: {
        grossBookings: 1420,
        activeWorkforce: 385,
        verificationQueue: 42,
        activeGrievances: 7,
        replacementVolume: 14,
        platformRevenueINR: 485200,
        scheduledTrials: 18,
        policeVerifDue: 9,
        registeredCustomers: 128,
      },
      queues: [
        {
          id: 'VQ-1048',
          type: 'VERIFICATION',
          title: 'Worker Verification Backlog (42 pending)',
          source: 'Trust & Safety Queue',
          timing: 'Recent Backlog',
          status: 'PENDING_REVIEW',
          targetRoute: '/verification',
          actionLabel: 'Review Workstation',
        },
        {
          id: 'TKT-4921',
          type: 'GRIEVANCE',
          title: 'High-Priority Grievance Escalation: Breach Risk',
          source: 'Customer Support Escalation',
          timing: 'Recent Escalation',
          status: 'ESCALATED',
          targetRoute: '/support',
          actionLabel: 'Inspect Dispute',
        },
        {
          id: 'REP-84912',
          type: 'REPLACEMENT',
          title: 'Marketplace Rematch Handoff (Cook - Gachibowli)',
          source: 'Operations Fulfillment',
          timing: 'Recent Handoff',
          status: 'REPLACEMENT_REQUESTED',
          targetRoute: '/bookings',
          actionLabel: 'Rematch Pool',
        },
        {
          id: 'AUD-902',
          type: 'CONFIG',
          title: 'Recent Pricing & Fee Structure Update Published',
          source: 'Platform Governance',
          timing: 'Recent Change',
          status: 'ACTIVE',
          targetRoute: '/audit',
          actionLabel: 'Audit Delta',
        },
      ],
      sections: {
        bookings: {
          byStatus: [
            { status: 'ACTIVE', count: 2 },
            { status: 'CANCELLED', count: 1 },
            { status: 'COMPLETED', count: 3 },
            { status: 'CONFIRMED', count: 1 },
            { status: 'INTERVIEW_TRIAL_COMPLETED', count: 1 },
            { status: 'INTERVIEW_TRIAL_SCHEDULED', count: 1 },
            { status: 'MATCHED', count: 2 },
            { status: 'PENDING_PAYMENT', count: 2 },
            { status: 'REPLACEMENT_REQUESTED', count: 1 },
          ],
          grossBookings: 1420,
        },
        workers: {
          registered: 13,
          verifiedAndActive: 9,
        },
        customers: {
          registered: 128,
          active: 112,
        },
        pendingKyc: {
          submitted: 1,
          inReview: 1,
        },
        complaints: {
          open: 1,
          inProgress: 1,
          escalated: 0,
          unassigned: 1,
        },
        replacements: {
          requested: 0,
          approved: 1,
        },
        alerts: {
          open: 0,
          critical: 0,
          warning: 0,
        },
        collections: [
          {
            currency: 'INR',
            todayMinor: 0,
            monthToDateMinor: 48520000,
            todayINR: 0,
            monthToDateINR: 485200,
            todayFormatted: '₹0.00',
            monthToDateFormatted: '₹4,85,200.00',
          },
        ],
      },
    };
  }

  async getSuperAdminAnalytics(): Promise<SuperAdminAnalyticsData> {
    return {
      bookingFunnel: {
        interval: 'month',
        requests: 1420,
        confirmed: 890,
        confirmationRate: 0.6268,
        series: [
          { period: '2026-05', requests: 220, confirmed: 135, confirmationRate: 0.6136 },
          { period: '2026-06', requests: 280, confirmed: 172, confirmationRate: 0.6143 },
          { period: '2026-07', requests: 310, confirmed: 195, confirmationRate: 0.6290 },
          { period: '2026-08', requests: 340, confirmed: 215, confirmationRate: 0.6324 },
          { period: '2026-09', requests: 270, confirmed: 173, confirmationRate: 0.6407 },
        ],
      },
      categoryDemand: {
        total: 1420,
        categories: [
          { categoryId: 'cat-maid', code: 'HOUSE_MAID', name: 'House Maid', requests: 520 },
          { categoryId: 'cat-cook', code: 'COOK', name: 'Cook', requests: 340 },
          { categoryId: 'cat-babysitter', code: 'BABYSITTER', name: 'Babysitter / Nanny', requests: 210 },
          { categoryId: 'cat-elderly', code: 'ELDERLY_CARE', name: 'Elderly Care', requests: 160 },
          { categoryId: 'cat-driver', code: 'DRIVER', name: 'Driver', requests: 130 },
          { categoryId: 'cat-allrounder', code: 'ALL_ROUNDER', name: 'All-Rounder', requests: 60 },
        ],
      },
      areaDemand: [
        { areaId: 'area-gachibowli', name: 'Gachibowli', city: 'Hyderabad', requests: 380 },
        { areaId: 'area-hiteccity', name: 'HITEC City', city: 'Hyderabad', requests: 340 },
        { areaId: 'area-madhapur', name: 'Madhapur', city: 'Hyderabad', requests: 290 },
        { areaId: 'area-kondapur', name: 'Kondapur', city: 'Hyderabad', requests: 240 },
        { areaId: 'area-jubileehills', name: 'Jubilee Hills', city: 'Hyderabad', requests: 170 },
      ],
      workerRegistrations: {
        interval: 'month',
        registered: 385,
        verified: 320,
        verificationConversion: 0.8312,
        series: [
          { period: '2026-05', registered: 60, verified: 48, verificationConversion: 0.8 },
          { period: '2026-06', registered: 75, verified: 62, verificationConversion: 0.8267 },
          { period: '2026-07', registered: 85, verified: 71, verificationConversion: 0.8353 },
          { period: '2026-08', registered: 90, verified: 76, verificationConversion: 0.8444 },
          { period: '2026-09', registered: 75, verified: 63, verificationConversion: 0.84 },
        ],
      },
      workerUtilization: {
        verifiedWorkers: 320,
        workersWithActiveBooking: 245,
        utilization: 0.7656,
      },
      interviewConversion: {
        interviewsHeld: 410,
        confirmed: 295,
        conversion: 0.7195,
      },
      cancellationRate: {
        totalBookings: 1420,
        cancelled: 85,
        cancellationRate: 0.0599,
      },
      replacementRate: {
        activeBookings: 348,
        replacementRequests: 14,
        replacementRate: 0.0402,
      },
      paymentCollections: {
        interval: 'month',
        totalsByFeeType: [
          { feeCode: 'PLATFORM_FEE', currency: 'INR', payments: 890, grossMinor: 38500000, refundedMinor: 0 },
          { feeCode: 'REGISTRATION_FEE', currency: 'INR', payments: 385, grossMinor: 19250000, refundedMinor: 0 },
        ],
        series: [
          { period: '2026-05', feeCode: 'PLATFORM_FEE', currency: 'INR', payments: 135, grossMinor: 7425000, refundedMinor: 0 },
          { period: '2026-06', feeCode: 'PLATFORM_FEE', currency: 'INR', payments: 172, grossMinor: 9460000, refundedMinor: 0 },
          { period: '2026-07', feeCode: 'PLATFORM_FEE', currency: 'INR', payments: 195, grossMinor: 10725000, refundedMinor: 0 },
          { period: '2026-08', feeCode: 'PLATFORM_FEE', currency: 'INR', payments: 215, grossMinor: 11825000, refundedMinor: 0 },
          { period: '2026-09', feeCode: 'PLATFORM_FEE', currency: 'INR', payments: 173, grossMinor: 9515000, refundedMinor: 0 },
        ],
      },
      supportTickets: {
        interval: 'month',
        created: 148,
        closed: 135,
        averageResolutionSeconds: 7200,
        byStatus: [
          { status: 'OPEN', count: 7 },
          { status: 'IN_PROGRESS', count: 4 },
          { status: 'RESOLVED', count: 120 },
          { status: 'CLOSED', count: 15 },
          { status: 'ESCALATED', count: 3 },
        ],
        series: [
          { period: '2026-05', count: 24 },
          { period: '2026-06', count: 32 },
          { period: '2026-07', count: 38 },
          { period: '2026-08', count: 30 },
          { period: '2026-09', count: 24 },
        ],
      },
      topRatedWorkers: [
        { workerId: 'W-10482', name: 'Sunita Devi', ratingCount: 48, averageRating: 4.9 },
        { workerId: 'W-10484', name: 'Meena Bai', ratingCount: 39, averageRating: 4.85 },
        { workerId: 'W-10483', name: 'Ramesh Yadav', ratingCount: 42, averageRating: 4.8 },
        { workerId: 'W-10488', name: 'Anil Rao', ratingCount: 31, averageRating: 4.75 },
        { workerId: 'W-10490', name: 'Lakshmi K', ratingCount: 27, averageRating: 4.7 },
      ],
      repeatCustomers: [
        { customerUserId: 'C-901', name: 'Anand Sharma', bookings: 6 },
        { customerUserId: 'C-902', name: 'Priya Reddy', bookings: 5 },
        { customerUserId: 'C-903', name: 'Rajesh Kumar', bookings: 4 },
        { customerUserId: 'C-904', name: 'Sneha Patel', bookings: 4 },
        { customerUserId: 'C-905', name: 'Vikram Verma', bookings: 3 },
      ],
    };
  }

  async getOperationsAdminDashboard(): Promise<OperationsAdminDashboardData> {
    return {
      kpis: {
        totalBookings: 684,
        totalCustomers: 128,
        totalWorkers: 164,
        verifiedAndActiveWorkers: 142,
        newBookingRequests: 28,
        bookingsAwaitingMatching: 19,
        scheduledTrialsToday: 12,
        bookingsAwaitingConfirmation: 6,
        activeLiveEngagements: 348,
        replacementRequests: 14,
        pendingVerificationCases: 18,
        openDisputes: 5,
        pendingRefunds: null,
        expiringVerifications: null,
      },
      sections: {
        bookings: {
          grossBookings: 684,
          byStatus: [
            { status: 'NEW_REQUEST', count: 28 },
            { status: 'MATCHED', count: 19 },
            { status: 'INTERVIEW_TRIAL_SCHEDULED', count: 12 },
            { status: 'CONFIRMED', count: 6 },
            { status: 'ACTIVE', count: 348 },
            { status: 'COMPLETED', count: 215 },
            { status: 'CANCELLED', count: 42 },
            { status: 'REPLACEMENT_REQUESTED', count: 14 },
          ],
        },
        workers: {
          registered: 164,
          verifiedAndActive: 142,
        },
        customers: {
          registered: 128,
          active: 96,
        },
        pendingKyc: {
          submitted: 12,
          inReview: 6,
        },
        complaints: {
          open: 2,
          inProgress: 2,
          escalated: 1,
          unassigned: 2,
        },
        replacements: {
          requested: 14,
          approved: 12,
        },
        alerts: {
          open: 6,
          critical: 1,
          warning: 3,
        },
        collections: [
          {
            currency: 'INR',
            todayMinor: 1480000,
            monthToDateMinor: 48900000,
            todayINR: 14800,
            monthToDateINR: 489000,
            todayFormatted: '₹14,800',
            monthToDateFormatted: '₹4,89,000',
          },
        ],
      },
      queues: {
        NEW_REQUESTS: [
          { id: 'B-84920', customerName: 'Anand Sharma', category: 'House Maid', locality: 'Kondapur', status: 'REQUESTED', submissionTime: 'Recent Request', dominantAction: 'Match Workers', targetRoute: '/bookings' },
          { id: 'B-84922', customerName: 'Venkatesh Iyer', category: 'Driver', locality: 'Hitec City', status: 'REQUESTED', submissionTime: 'Recent Request', dominantAction: 'Match Workers', targetRoute: '/bookings' },
          { id: 'B-84925', customerName: 'Neha Gupta', category: 'Babysitter', locality: 'Gachibowli', status: 'REQUESTED', submissionTime: 'Recent Request', dominantAction: 'Match Workers', targetRoute: '/bookings' },
        ],
        MATCHING: [
          { id: 'B-84920', customerName: 'Anand Sharma', category: 'House Maid', locality: 'Kondapur', status: 'MATCHING_IN_PROGRESS', submissionTime: 'Candidate Shortlist Active', dominantAction: 'Launch Match Wizard', targetRoute: '/bookings' },
          { id: 'B-84922', customerName: 'Venkatesh Iyer', category: 'Driver', locality: 'Hitec City', status: 'MATCHING_IN_PROGRESS', submissionTime: 'Shortlisting', dominantAction: 'Launch Match Wizard', targetRoute: '/bookings' },
        ],
        TRIALS: [
          { id: 'B-84890', customerName: 'Rajesh Kumar', category: 'Driver', locality: 'Madhapur', status: 'INTERVIEW_SCHEDULED', submissionTime: 'Today, 10:00 AM', dominantAction: 'Record Outcome', targetRoute: '/bookings' },
          { id: 'B-84895', customerName: 'Sanjay Verma', category: 'Cook', locality: 'Kondapur', status: 'INTERVIEW_SCHEDULED', submissionTime: 'Today, 04:00 PM', dominantAction: 'Record Outcome', targetRoute: '/bookings' },
        ],
        CONFIRMATIONS: [
          { id: 'B-84880', customerName: 'Ananya Sen', category: 'Elderly Care', locality: 'Banjara Hills', status: 'CONFIRMED', submissionTime: 'Trial Passed', dominantAction: 'Activate Service', targetRoute: '/bookings' },
          { id: 'B-84882', customerName: 'Karthik Raja', category: 'Driver', locality: 'Jubilee Hills', status: 'CONFIRMED', submissionTime: 'Trial Passed', dominantAction: 'Activate Service', targetRoute: '/bookings' },
        ],
        ACTIVE_SERVICES: [
          { id: 'B-84870', customerName: 'Sneha Patel', category: 'Babysitter', locality: 'Hitec City', status: 'SERVICE_ACTIVE', submissionTime: 'Month 3 of 12', dominantAction: 'View Engagement', targetRoute: '/bookings' },
          { id: 'B-84850', customerName: 'Deepak Rao', category: 'House Maid', locality: 'Gachibowli', status: 'SERVICE_ACTIVE', submissionTime: 'Month 1 of 12', dominantAction: 'View Engagement', targetRoute: '/bookings' },
        ],
        REPLACEMENTS: [
          { id: 'B-84912', customerName: 'Priya Reddy', category: 'Cook', locality: 'Gachibowli', status: 'REPLACEMENT_REQUESTED', submissionTime: 'Urgent Rematch', dominantAction: 'Process Rematch', targetRoute: '/bookings' },
          { id: 'B-84888', customerName: 'Sneha Patel', category: 'House Maid', locality: 'Madhapur', status: 'REPLACEMENT_REQUESTED', submissionTime: 'Urgent Rematch', dominantAction: 'Process Rematch', targetRoute: '/bookings' },
        ],
        REFUNDS: [
          { id: 'TXN-892050', customerName: 'Rajesh Kumar', category: 'Booking Fee (₹499)', locality: 'Madhapur', status: 'REFUND_PENDING', submissionTime: 'Awaiting Authorization', dominantAction: 'Authorize Refund', targetRoute: '/payments' },
          { id: 'TXN-892011', customerName: 'Deepak Rao', category: 'Placement Fee (₹1,999)', locality: 'Jubilee Hills', status: 'REFUND_PENDING', submissionTime: 'Awaiting Authorization', dominantAction: 'Authorize Refund', targetRoute: '/payments' },
        ],
        FOLLOW_UPS: [
          { id: 'W-10482', customerName: 'Sunita Devi (Worker)', category: 'House Maid', locality: 'Kondapur', status: 'ACTIVE', submissionTime: 'Post-Placement Check', dominantAction: 'Inspect Worker', targetRoute: '/workers' },
          { id: 'C-1092', customerName: 'Anand Sharma (Customer)', category: 'House Maid', locality: 'Kondapur', status: 'ACTIVE', submissionTime: '7-Day Quality Follow-up', dominantAction: 'Inspect Customer', targetRoute: '/customers' },
        ],
        SUPPORT_HANDOFFS: [
          { id: 'TKT-8901', customerName: 'Priya Reddy (Dispute)', category: 'Cook Replacement Escalation', locality: 'Gachibowli', status: 'ESCALATED', submissionTime: 'Handoff from Support', dominantAction: 'Inspect Ticket', targetRoute: '/support' },
        ],
      },
      operationsOverview: {
        reportingDateIST: new Date().toLocaleDateString('en-CA', { timeZone: 'Asia/Kolkata' }),
        newCustomersToday: 4,
        newWorkersToday: 2,
        customersTotal: 128,
        customersVerified: 96,
        customersPendingVerification: 32,
        availableWorkers: 86,
        workersVerifiedCount: 142,
        workersWithActiveBooking: 56,
        openAlertsList: [
          {
            id: 'ALT-101',
            type: 'SUPPORT_SLA_BREACH',
            severity: 'CRITICAL',
            status: 'OPEN',
            title: 'Support ticket passed its resolution target',
            entityType: 'support_ticket',
            entityId: 'TKT-4921',
            occurrences: 2,
            createdAt: new Date().toISOString(),
          },
        ],
        recentActivity: null,
        activityAvailable: false,
        activityUnavailableReason: 'Recent operational activity feed is restricted for this role.',
      },
    };
  }

  async getVerificationExecutiveDashboard(): Promise<VerificationExecutiveDashboardData> {
    return {
      overview: {
        pendingApplications: 3,
        inReview: 1,
        correctionsRequired: 1,
        recheckDue: 1,
      },
      statusDistribution: [
        { status: 'PENDING_REVIEW', label: 'Pending Review', count: 3, color: '#F59E0B' },
        { status: 'IN_REVIEW', label: 'In Review', count: 1, color: '#3B82F6' },
        { status: 'ACTION_REQUIRED', label: 'Corrections Required', count: 1, color: '#F97316' },
        { status: 'REJECTED', label: 'Rejected', count: 0, color: '#EF4444' },
        { status: 'RECHECK_DUE', label: 'Re-check Due', count: 1, color: '#8B5CF6' },
        { status: 'APPROVED', label: 'Approved', count: 22, color: '#10B981' },
      ],
      recentAttentionApplications: [
        {
          id: 'VQ-103',
          workerId: 'W-10484',
          applicationId: 'APP-10484',
          applicantName: 'Meena Bai',
          serviceCategory: 'Cook',
          submissionDate: '2026-11-02T10:15:00.000Z',
          status: 'PENDING_REVIEW',
          isOverdue: false,
          slaFlags: [],
        },
        {
          id: 'VQ-101',
          workerId: 'W-10482',
          applicationId: 'APP-10482',
          applicantName: 'Sunita Devi',
          serviceCategory: 'House Maid',
          submissionDate: '2026-11-01T08:30:00.000Z',
          status: 'PENDING_REVIEW',
          isOverdue: false,
          slaFlags: [],
        },
        {
          id: 'VQ-105',
          workerId: 'W-10488',
          applicationId: 'APP-10488',
          applicantName: 'Anil Rao',
          serviceCategory: 'Elderly Care',
          submissionDate: '2026-10-20T12:00:00.000Z',
          status: 'PENDING_REVIEW',
          isOverdue: true,
          slaFlags: ['OVERDUE'],
        },
      ],
      totalActionableApplications: 3,
      slaOverview: {
        withinSla: 2,
        approachingSla: 0,
        slaExceeded: 1,
        notes: 'Duration telemetry pending backend contract',
      },
      kpis: {
        registeredWorkers: 29,
        verifiedAndActiveWorkers: 22,
        pendingKycSubmitted: 6,
        inReview: 1,
        openAlerts: 0,
        criticalAlerts: 0,
        warningAlerts: 0,
        pendingReview: 6,
        inProgressReview: 1,
        reCheckDue: 1,
        decisionsToday: 0,
        completedReviews: null,
        correctionsRequired: 1,
        overdueReviews: 1,
        avgProcessingTimeMinutes: null,
      },
      queues: {
        PENDING_REVIEW: [
          { id: 'VQ-101', workerId: 'W-10482', workerName: 'Sunita Devi', category: 'House Maid', submissionTime: 'Recent Onboarding', pendingCheckTypes: ['Identity Proof (Aadhaar)', 'Address Proof', 'Criminal Self-Decl'], status: 'PENDING_REVIEW', actionLabel: 'Review KYC' },
          { id: 'VQ-103', workerId: 'W-10484', workerName: 'Meena Bai', category: 'Cook', submissionTime: 'Recent Onboarding', pendingCheckTypes: ['Identity Proof (Aadhaar)', 'Reference Check'], status: 'PENDING_REVIEW', actionLabel: 'Review KYC' },
          { id: 'VQ-105', workerId: 'W-10488', workerName: 'Anil Rao', category: 'Elderly Care', submissionTime: 'Recent Onboarding', pendingCheckTypes: ['Address Proof', 'Prior Employer Reference'], status: 'PENDING_REVIEW', actionLabel: 'Review KYC' },
        ],
        IN_REVIEW: [
          { id: 'VQ-102', workerId: 'W-10483', workerName: 'Ramesh Yadav', category: 'Driver', submissionTime: 'Under Review', pendingCheckTypes: ['Driving License', 'Reference Call'], status: 'IN_REVIEW', actionLabel: 'Resume Review' },
        ],
        RECHECK_DUE: [
          { id: 'VQ-098', workerId: 'W-10120', workerName: 'Devendra Singh', category: 'Driver', submissionTime: 'Annual Expiry', pendingCheckTypes: ['Police Clearance Renewal', 'License Revalidation'], status: 'RECHECK_DUE', actionLabel: 'Inspect Expiry' },
        ],
        REJECTED: [
          { id: 'VQ-105', workerId: 'W-10486', workerName: 'Anil Rao', category: 'Elderly Care Helper', submissionTime: 'Recent Onboarding', pendingCheckTypes: ['Identity Proof (Aadhaar)'], status: 'REJECTED', actionLabel: 'Inspect Dossier' },
        ],
      },
    };
  }

  async getSupportExecutiveDashboard(): Promise<SupportExecutiveDashboardData> {
    const allQueues: SupportDashboardQueueItem[] = [
      { id: 'Q-01', ticketId: 'TKT-4921', complainantName: 'Anand Sharma', roleType: 'CUSTOMER', category: 'House Maid', disputeCategory: 'Unannounced Absence', slaIndicator: 'AT_RISK', status: 'INVESTIGATION_PENDING', actionLabel: 'Mediate Dispute', ticketOwner: 'Pooja (Support Exec)' },
      { id: 'Q-02', ticketId: 'TKT-4902', complainantName: 'Priya Reddy', roleType: 'CUSTOMER', category: 'Cook', disputeCategory: 'Replacement Delay', slaIndicator: 'BREACHED', status: 'ESCALATED', actionLabel: 'High Priority Intake' },
      { id: 'Q-03', ticketId: 'TKT-4919', complainantName: 'Sunita Devi', roleType: 'WORKER', category: 'House Maid', disputeCategory: 'Payout Clarification', slaIndicator: 'NORMAL', status: 'OPEN', actionLabel: 'Mediate Dispute' },
      { id: 'Q-04', ticketId: 'TKT-4915', complainantName: 'Kavita Kumari', roleType: 'WORKER', category: 'Babysitter', disputeCategory: 'Overtime Dispute', slaIndicator: 'NORMAL', status: 'OPEN', actionLabel: 'Mediate Dispute' },
      { id: 'Q-05', ticketId: 'TKT-4890', complainantName: 'Rajesh Kumar', roleType: 'CUSTOMER', category: 'Driver', disputeCategory: 'Service Quality Dispute', slaIndicator: 'NORMAL', status: 'INVESTIGATION_PENDING', actionLabel: 'Open Call Logs', ticketOwner: 'Pooja (Support Exec)' },
      { id: 'Q-06', ticketId: 'TKT-4877', complainantName: 'Manish V', roleType: 'CUSTOMER', category: 'Cook', disputeCategory: 'Contract Termination', slaIndicator: 'NORMAL', status: 'ESCALATED', actionLabel: 'View Ops Status' },
      { id: 'Q-07', ticketId: 'TKT-4850', complainantName: 'Rohit Verma', roleType: 'CUSTOMER', category: 'Cook', disputeCategory: 'Resolution Complete', slaIndicator: 'NORMAL', status: 'RESOLVED', actionLabel: 'Inspect Record', ticketOwner: 'Pooja (Support Exec)' },
    ];

    const openCount = allQueues.filter((t) => t.status === 'OPEN' || t.status === 'CREATED').length;
    const inInvestigationCount = allQueues.filter((t) => t.status === 'IN_PROGRESS' || t.status === 'INVESTIGATION_PENDING' || t.status === 'ASSIGNED').length;
    const escalatedCount = allQueues.filter((t) => t.status === 'ESCALATED' || t.status === 'REPLACEMENT_INITIATED').length;
    const resolvedCount = allQueues.filter((t) => t.status === 'RESOLVED' || t.status === 'CLOSED').length;
    const normalSla = allQueues.filter((t) => t.slaIndicator === 'NORMAL').length;
    const atRiskSla = allQueues.filter((t) => t.slaIndicator === 'AT_RISK').length;
    const breachedSla = allQueues.filter((t) => t.slaIndicator === 'BREACHED').length;

    return {
      kpis: {
        totalTickets: allQueues.length,
        unassignedTickets: 2,
        myAssignedTickets: 1,
        inProgressTickets: inInvestigationCount,
        slaImminentBreach: atRiskSla,
        escalatedTickets: escalatedCount,
        resolvedTickets: resolvedCount,
        openUnassignedGrievances: 2,
        myActiveCases: 1,
        slaAtRiskCount: atRiskSla,
        slaBreachedCount: breachedSla,
        resolvedTodayCount: resolvedCount,
      },
      queues: {
        ALL: allQueues,
        AT_RISK: [allQueues[0], allQueues[1]],
        UNASSIGNED: [allQueues[2], allQueues[3]],
        MY_CASES: [allQueues[4]],
        IN_PROGRESS: [allQueues[0], allQueues[4]],
        ESCALATED: [allQueues[5]],
        RESOLVED: [allQueues[6]],
      },
      analytics: {
        openTickets: openCount,
        inInvestigationTickets: inInvestigationCount,
        escalatedTickets: escalatedCount,
        resolvedTickets: resolvedCount,
        slaAtRiskOrBreached: atRiskSla + breachedSla,
        statusDistribution: buildSupportStatusDistribution(openCount, inInvestigationCount, escalatedCount, resolvedCount),
        slaMonitoring: {
          normal: normalSla,
          atRisk: atRiskSla,
          breached: breachedSla,
        },
        recentActivity: buildRecentActivityFromQueueItems(allQueues),
      },
    };
  }

  async getOperationalAlerts(filter?: OperationalAlertFilter): Promise<PaginatedOperationalAlerts> {
    const sample: OperationalAlertItem[] = [
      {
        id: 'ALT-101',
        type: 'SUPPORT_SLA_BREACH',
        severity: 'CRITICAL',
        status: 'OPEN',
        title: 'Support ticket passed its resolution target',
        entityType: 'support_ticket',
        entityId: 'TKT-4921',
        occurrences: 2,
        createdAt: new Date().toISOString(),
      },
      {
        id: 'ALT-102',
        type: 'UNMATCHED_BOOKING_DELAY',
        severity: 'WARNING',
        status: 'OPEN',
        title: 'New booking request awaiting worker matching',
        entityType: 'booking',
        entityId: 'B-84920',
        occurrences: 1,
        createdAt: new Date().toISOString(),
      },
    ];
    const filtered = sample.filter((item) => {
      if (filter?.status && filter.status !== 'ALL' && item.status !== filter.status) return false;
      if (filter?.severity && filter.severity !== 'ALL' && item.severity !== filter.severity) return false;
      return true;
    });
    return { items: filtered, total: filtered.length, page: 1, limit: 20, totalPages: 1 };
  }

  async acknowledgeAlert(_alertId: string): Promise<void> {
    return;
  }

  async resolveAlert(_alertId: string, _note: string): Promise<void> {
    return;
  }
}

function parseRequiredMetric(val: unknown, fieldName: string): number {
  if (val === undefined || val === null || val === '') {
    throw new ServerFailureError(`Dashboard contract violation: missing required metric "${fieldName}".`);
  }
  const num = typeof val === 'number' ? val : Number(val);
  if (isNaN(num) || !isFinite(num) || num < 0) {
    throw new ServerFailureError(`Dashboard contract violation: invalid metric value for "${fieldName}".`);
  }
  return num;
}

function parseOptionalMetric(val: unknown, fieldName: string): number | null {
  if (val === undefined || val === null || val === '') {
    return null;
  }
  const num = typeof val === 'number' ? val : Number(val);
  if (isNaN(num) || !isFinite(num) || num < 0) {
    throw new ServerFailureError(`Dashboard contract violation: invalid metric value for "${fieldName}".`);
  }
  return num;
}

function unwrapReportData<T>(rawPayload: unknown): T | null {
  if (rawPayload === undefined || rawPayload === null) {
    return null;
  }
  if (typeof rawPayload === 'object' && !Array.isArray(rawPayload) && 'data' in (rawPayload as Record<string, unknown>)) {
    return ((rawPayload as { data: T }).data ?? null) as T | null;
  }
  return rawPayload as T;
}

export class RealDashboardRepository implements IDashboardRepository {
  async getSuperAdminDashboard(): Promise<SuperAdminDashboardData> {
    try {
      const res = await httpClient.get<Record<string, unknown>>('/admin/dashboard');
      const root = res.data;
      if (!root || typeof root !== 'object') {
        throw new ServerFailureError('Invalid response received from dashboard API.');
      }

      const raw = (root.data && typeof root.data === 'object' && !Array.isArray(root.data))
        ? (root.data as Record<string, unknown>)
        : root;

      // Handle the observed backend sections payload
      if (raw.sections && typeof raw.sections === 'object' && !Array.isArray(raw.sections)) {
        const sections = raw.sections as Record<string, unknown>;

        // 1. Bookings section
        const bookings = (sections.bookings && typeof sections.bookings === 'object' && !Array.isArray(sections.bookings))
          ? (sections.bookings as Record<string, unknown>)
          : undefined;

        // grossBookings: Only mapped if an explicit total/grossBookings property is provided.
        // Per contract requirements, we do NOT assume grossBookings is the sum of every booking status.
        const explicitGrossBookings = bookings?.grossBookings ?? bookings?.total ?? bookings?.totalBookings;
        const grossBookings = explicitGrossBookings !== undefined
          ? parseOptionalMetric(explicitGrossBookings, 'grossBookings')
          : null;

        // 2. Workers section: Map verifiedAndActive to activeWorkforce (per documented requirements)
        const workers = (sections.workers && typeof sections.workers === 'object' && !Array.isArray(sections.workers))
          ? (sections.workers as Record<string, unknown>)
          : undefined;
        const activeWorkforce = parseOptionalMetric(
          workers?.verifiedAndActive ?? workers?.activeWorkforce ?? workers?.activeWorkers,
          'activeWorkforce'
        );

        // 2b. Customers section: Map registered to registeredCustomers
        const customers = (sections.customers && typeof sections.customers === 'object' && !Array.isArray(sections.customers))
          ? (sections.customers as Record<string, unknown>)
          : undefined;
        const registeredCustomers = parseOptionalMetric(
          customers?.registered ?? customers?.total ?? customers?.totalCustomers ?? raw.registeredCustomers ?? raw.totalCustomers,
          'registeredCustomers'
        );

        // 3. Pending KYC section: Map submitted + inReview to verificationQueue
        const pendingKyc = (sections.pendingKyc && typeof sections.pendingKyc === 'object' && !Array.isArray(sections.pendingKyc))
          ? (sections.pendingKyc as Record<string, unknown>)
          : undefined;
        let verificationQueue: number | null = null;
        if (pendingKyc?.total !== undefined) {
          verificationQueue = parseOptionalMetric(pendingKyc.total, 'verificationQueue');
        } else if (pendingKyc?.submitted !== undefined || pendingKyc?.inReview !== undefined) {
          const submitted = parseOptionalMetric(pendingKyc?.submitted ?? 0, 'pendingKyc.submitted') ?? 0;
          const inReview = parseOptionalMetric(pendingKyc?.inReview ?? 0, 'pendingKyc.inReview') ?? 0;
          verificationQueue = submitted + inReview;
        }

        // 4. Complaints section: Map open + inProgress + escalated to activeGrievances
        const complaints = (sections.complaints && typeof sections.complaints === 'object' && !Array.isArray(sections.complaints))
          ? (sections.complaints as Record<string, unknown>)
          : undefined;
        let activeGrievances: number | null = null;
        if (complaints?.total !== undefined) {
          activeGrievances = parseOptionalMetric(complaints.total, 'activeGrievances');
        } else if (complaints?.open !== undefined || complaints?.inProgress !== undefined || complaints?.escalated !== undefined) {
          const open = parseOptionalMetric(complaints?.open ?? 0, 'complaints.open') ?? 0;
          const inProgress = parseOptionalMetric(complaints?.inProgress ?? 0, 'complaints.inProgress') ?? 0;
          const escalated = parseOptionalMetric(complaints?.escalated ?? 0, 'complaints.escalated') ?? 0;
          activeGrievances = open + inProgress + escalated;
        }

        // 5. Replacements section: Map requested to replacementVolume
        const replacements = (sections.replacements && typeof sections.replacements === 'object' && !Array.isArray(sections.replacements))
          ? (sections.replacements as Record<string, unknown>)
          : undefined;
        let replacementVolume: number | null = null;
        if (replacements?.total !== undefined) {
          replacementVolume = parseOptionalMetric(replacements.total, 'replacementVolume');
        } else if (replacements?.requested !== undefined) {
          replacementVolume = parseOptionalMetric(replacements.requested, 'replacementVolume');
        }

        // 6. Collections section: Map INR monthToDateMinor / 100 to platformRevenueINR
        const collections = Array.isArray(sections.collections) ? sections.collections : undefined;
        let platformRevenueINR: number | null = null;
        if (collections && collections.length > 0) {
          const inrCollection = (collections.find(
            (c) => c && typeof c === 'object' && (c as Record<string, unknown>).currency === 'INR'
          ) || collections[0]) as Record<string, unknown>;

          const minorAmount = inrCollection.monthToDateMinor ?? inrCollection.todayMinor ?? inrCollection.amountMinor;
          if (minorAmount !== undefined) {
            const parsedMinor = parseOptionalMetric(minorAmount, 'collections.amountMinor');
            if (parsedMinor !== null) {
              platformRevenueINR = Math.round(parsedMinor / 100);
            }
          }
        }

        // 7. Scheduled trials from bookings.byStatus (INTERVIEW_TRIAL_SCHEDULED)
        let scheduledTrials: number | null = null;
        if (bookings && Array.isArray(bookings.byStatus)) {
          const trialItem = bookings.byStatus.find(
            (item) => item && typeof item === 'object' && (
              (item as Record<string, unknown>).status === 'INTERVIEW_TRIAL_SCHEDULED' ||
              (item as Record<string, unknown>).status === 'INTERVIEW_SCHEDULED'
            )
          ) as Record<string, unknown> | undefined;
          if (trialItem) {
            scheduledTrials = parseOptionalMetric(trialItem.count, 'scheduledTrials');
          } else {
            scheduledTrials = 0;
          }
        } else if (bookings?.scheduledTrials !== undefined) {
          scheduledTrials = parseOptionalMetric(bookings.scheduledTrials, 'scheduledTrials');
        }

        // 8. Police Verif Due: Unprovided in sections payload
        const policeVerifDue: number | null = null;

        // Queues: Handled if present, or genuine empty array when omitted in sections envelope
        let queues: SuperAdminQueueItem[] = [];
        if ('queues' in raw && Array.isArray(raw.queues)) {
          queues = raw.queues.map((item, index) => {
            if (!item || typeof item !== 'object') {
              throw new ServerFailureError(`Dashboard contract violation: malformed queue item at index ${index}.`);
            }
            const q = item as Record<string, unknown>;
            if (!q.id || !q.title || !q.targetRoute) {
              throw new ServerFailureError(`Dashboard contract violation: queue item at index ${index} missing required fields.`);
            }
            return {
              id: String(q.id),
              type: (q.type as SuperAdminQueueItem['type']) || 'VERIFICATION',
              title: String(q.title),
              source: String(q.source || 'Operational Queue'),
              timing: String(q.timing || 'Recent'),
              status: String(q.status || 'ACTIVE'),
              targetRoute: String(q.targetRoute),
              actionLabel: String(q.actionLabel || 'Inspect'),
            };
          });
        }

        const submittedWorkerCount = workers ? await fetchSubmittedWorkerCountSafe() : null;
        // Active Workforce must use the same authoritative rule as Worker Management → Active:
        // unique workers, canonical backend verification status, active account, backend total.
        const canonicalVerifiedActiveCount = workers ? await fetchVerifiedActiveWorkerCount() : null;

        const sectionBreakdowns: SuperAdminDashboardSections = {
          bookings: bookings ? {
            byStatus: Array.isArray(bookings.byStatus)
              ? bookings.byStatus.map((item) => {
                const b = item as Record<string, unknown>;
                return {
                  status: String(b.status || ''),
                  count: Number(b.count || 0),
                };
              })
              : [],
            grossBookings,
          } : undefined,
          workers: workers ? {
            registered: Number(workers.registered || 0),
            ...(submittedWorkerCount !== null ? { submitted: submittedWorkerCount } : {}),
            verifiedAndActive: resolveReconciledVerifiedWorkforceCount(
              Number(workers.verifiedAndActive || 0),
              canonicalVerifiedActiveCount
            ) ?? 0,
          } : undefined,
          customers: customers ? {
            registered: Number(customers.registered ?? customers.total ?? 0),
            active: customers.active !== undefined ? Number(customers.active) : undefined,
          } : undefined,
          pendingKyc: pendingKyc ? {
            submitted: Number(pendingKyc.submitted || 0),
            inReview: Number(pendingKyc.inReview || 0),
          } : undefined,
          complaints: complaints ? {
            open: Number(complaints.open || 0),
            inProgress: Number(complaints.inProgress || 0),
            escalated: Number(complaints.escalated || 0),
            unassigned: Number(complaints.unassigned || 0),
          } : undefined,
          replacements: replacements ? {
            requested: Number(replacements.requested || 0),
            approved: Number(replacements.approved || 0),
          } : undefined,
          alerts: (sections.alerts && typeof sections.alerts === 'object') ? {
            open: Number((sections.alerts as Record<string, unknown>).open || 0),
            critical: Number((sections.alerts as Record<string, unknown>).critical || 0),
            warning: Number((sections.alerts as Record<string, unknown>).warning || 0),
          } : undefined,
          collections: collections ? collections.map((c) => {
            const col = c as Record<string, unknown>;
            const curr = String(col.currency || 'INR');
            const todayMinor = Number(col.todayMinor || 0);
            const monthToDateMinor = Number(col.monthToDateMinor || 0);
            return {
              currency: curr,
              todayMinor,
              monthToDateMinor,
              todayINR: todayMinor / 100,
              monthToDateINR: monthToDateMinor / 100,
              todayFormatted: curr === 'INR' ? formatCurrencyINR(todayMinor / 100) : `${curr} ${(todayMinor / 100).toFixed(2)}`,
              monthToDateFormatted: curr === 'INR' ? formatCurrencyINR(monthToDateMinor / 100) : `${curr} ${(monthToDateMinor / 100).toFixed(2)}`,
            };
          }) : undefined,
        };

        return {
          generatedAt: raw.generatedAt ? String(raw.generatedAt) : undefined,
          kpis: {
            grossBookings,
            activeWorkforce: resolveReconciledVerifiedWorkforceCount(
              activeWorkforce,
              canonicalVerifiedActiveCount
            ),
            verificationQueue,
            activeGrievances,
            replacementVolume,
            platformRevenueINR,
            scheduledTrials,
            policeVerifDue,
            registeredCustomers,
          },
          queues,
          sections: sectionBreakdowns,
        };
      }

      const kpisRecord = (raw.kpis && typeof raw.kpis === 'object' && !Array.isArray(raw.kpis))
        ? (raw.kpis as Record<string, unknown>)
        : raw;

      const grossBookings = parseRequiredMetric(
        kpisRecord.grossBookings ?? kpisRecord.totalBookings ?? raw.grossBookings ?? raw.totalBookings,
        'grossBookings'
      );
      const activeWorkforce = parseRequiredMetric(
        kpisRecord.activeWorkforce ?? kpisRecord.totalWorkers ?? kpisRecord.activeWorkers ?? raw.activeWorkforce ?? raw.totalWorkers ?? raw.activeWorkers,
        'activeWorkforce'
      );
      const verificationQueue = parseRequiredMetric(
        kpisRecord.verificationQueue ?? kpisRecord.pendingVerifications ?? kpisRecord.verificationPending ?? raw.verificationQueue ?? raw.pendingVerifications ?? raw.verificationPending,
        'verificationQueue'
      );
      const activeGrievances = parseRequiredMetric(
        kpisRecord.activeGrievances ?? kpisRecord.openTickets ?? kpisRecord.activeTickets ?? kpisRecord.openGrievances ?? raw.activeGrievances ?? raw.openTickets ?? raw.activeTickets ?? raw.openGrievances,
        'activeGrievances'
      );
      const replacementVolume = parseRequiredMetric(
        kpisRecord.replacementVolume ?? kpisRecord.replacementsPending ?? kpisRecord.replacementRequests ?? raw.replacementVolume ?? raw.replacementsPending ?? raw.replacementRequests,
        'replacementVolume'
      );
      const platformRevenueINR = parseRequiredMetric(
        kpisRecord.platformRevenueINR ?? kpisRecord.totalRevenueINR ?? kpisRecord.grossCollections ?? kpisRecord.platformRevenue ?? raw.platformRevenueINR ?? raw.totalRevenueINR ?? raw.grossCollections ?? raw.platformRevenue,
        'platformRevenueINR'
      );
      const scheduledTrials = parseRequiredMetric(
        kpisRecord.scheduledTrials ?? kpisRecord.activeTrials ?? kpisRecord.trialsCount ?? raw.scheduledTrials ?? raw.activeTrials ?? raw.trialsCount,
        'scheduledTrials'
      );
      const policeVerifDue = parseRequiredMetric(
        kpisRecord.policeVerifDue ?? kpisRecord.expiringClearances ?? kpisRecord.expiringVerifications ?? raw.policeVerifDue ?? raw.expiringClearances ?? raw.expiringVerifications,
        'policeVerifDue'
      );
      const registeredCustomers = parseOptionalMetric(
        kpisRecord.registeredCustomers ?? kpisRecord.totalCustomers ?? raw.registeredCustomers ?? raw.totalCustomers,
        'registeredCustomers'
      );

      if (!('queues' in raw) || !Array.isArray(raw.queues)) {
        throw new ServerFailureError('Dashboard contract violation: missing or malformed operational queues.');
      }

      const queues: SuperAdminQueueItem[] = raw.queues.map((item, index) => {
        if (!item || typeof item !== 'object') {
          throw new ServerFailureError(`Dashboard contract violation: malformed queue item at index ${index}.`);
        }
        const q = item as Record<string, unknown>;
        if (!q.id || !q.title || !q.targetRoute) {
          throw new ServerFailureError(`Dashboard contract violation: queue item at index ${index} missing required fields.`);
        }
        return {
          id: String(q.id),
          type: (q.type as SuperAdminQueueItem['type']) || 'VERIFICATION',
          title: String(q.title),
          source: String(q.source || 'Operational Queue'),
          timing: String(q.timing || 'Recent'),
          status: String(q.status || 'ACTIVE'),
          targetRoute: String(q.targetRoute),
          actionLabel: String(q.actionLabel || 'Inspect'),
        };
      });

      return {
        kpis: {
          grossBookings,
          activeWorkforce,
          verificationQueue,
          activeGrievances,
          replacementVolume,
          platformRevenueINR,
          scheduledTrials,
          policeVerifDue,
          registeredCustomers,
        },
        queues,
      };
    } catch (err) {
      throw mapHttpErrorToDomainError(err);
    }
  }

  async getSuperAdminAnalytics(from = '2026-01-01', to = '2026-12-31'): Promise<SuperAdminAnalyticsData> {
    try {
      const params = { from, to };
      const [
        bookingFunnelRes,
        categoryDemandRes,
        areaDemandRes,
        workerRegRes,
        workerUtilRes,
        interviewConvRes,
        cancellationRateRes,
        replacementRateRes,
        paymentColRes,
        supportTicketsRes,
        topWorkersRes,
        repeatCustRes,
      ] = await Promise.allSettled([
        httpClient.get<unknown>('/admin/reports/booking-funnel', { params: { ...params, interval: 'month' } }),
        httpClient.get<unknown>('/admin/reports/demand-by-category', { params }),
        httpClient.get<unknown>('/admin/reports/demand-by-area', { params }),
        httpClient.get<unknown>('/admin/reports/worker-registrations', { params: { ...params, interval: 'month' } }),
        httpClient.get<unknown>('/admin/reports/worker-utilization', { params }),
        httpClient.get<unknown>('/admin/reports/interview-conversion', { params }),
        httpClient.get<unknown>('/admin/reports/cancellation-rate', { params }),
        httpClient.get<unknown>('/admin/reports/replacement-rate', { params }),
        httpClient.get<unknown>('/admin/reports/payment-collections', { params: { ...params, interval: 'month' } }),
        httpClient.get<unknown>('/admin/reports/support-tickets', { params: { ...params, interval: 'month' } }),
        httpClient.get<unknown>('/admin/reports/top-rated-workers', { params: { limit: 10 } }),
        httpClient.get<unknown>('/admin/reports/repeat-customers', { params: { ...params, minBookings: 2 } }),
      ]);

      let bookingFunnel: BookingFunnelData | null = null;
      if (bookingFunnelRes.status === 'fulfilled') {
        const raw = unwrapReportData<Record<string, unknown>>(bookingFunnelRes.value.data);
        if (raw && typeof raw === 'object') {
          const rawSeries = Array.isArray(raw.series) ? raw.series : [];
          bookingFunnel = {
            interval: String(raw.interval || 'month'),
            requests: Number(raw.requests ?? 0),
            confirmed: Number(raw.confirmed ?? 0),
            confirmationRate: Number(raw.confirmationRate ?? 0),
            series: rawSeries.map((s: Record<string, unknown>) => ({
              period: String(s.period || ''),
              requests: Number(s.requests ?? 0),
              confirmed: Number(s.confirmed ?? 0),
              confirmationRate: Number(s.confirmationRate ?? 0),
            })),
          };
        }
      }

      let categoryDemand: CategoryDemandData | null = null;
      if (categoryDemandRes.status === 'fulfilled') {
        const raw = unwrapReportData<Record<string, unknown>>(categoryDemandRes.value.data);
        if (raw && typeof raw === 'object') {
          const rawCats = Array.isArray(raw.categories) ? raw.categories : [];
          categoryDemand = {
            total: Number(raw.total ?? 0),
            categories: rawCats.map((c: Record<string, unknown>) => ({
              categoryId: String(c.categoryId || c.code || ''),
              code: String(c.code || ''),
              name: String(c.name || c.code || ''),
              requests: Number(c.requests ?? 0),
            })),
          };
        }
      }

      let areaDemand: AreaDemandItem[] | null = null;
      if (areaDemandRes.status === 'fulfilled') {
        const raw = unwrapReportData<unknown>(areaDemandRes.value.data);
        if (Array.isArray(raw)) {
          areaDemand = raw.map((a: Record<string, unknown>) => ({
            areaId: String(a.areaId || a.id || ''),
            name: String(a.name || ''),
            city: String(a.city || ''),
            requests: Number(a.requests ?? 0),
          }));
        }
      }

      let workerRegistrations: WorkerRegistrationsData | null = null;
      if (workerRegRes.status === 'fulfilled') {
        const raw = unwrapReportData<Record<string, unknown>>(workerRegRes.value.data);
        if (raw && typeof raw === 'object') {
          const rawSeries = Array.isArray(raw.series) ? raw.series : [];
          workerRegistrations = {
            interval: String(raw.interval || 'month'),
            registered: Number(raw.registered ?? 0),
            verified: Number(raw.verified ?? 0),
            verificationConversion: Number(raw.verificationConversion ?? 0),
            series: rawSeries.map((s: Record<string, unknown>) => ({
              period: String(s.period || ''),
              registered: Number(s.registered ?? 0),
              verified: Number(s.verified ?? 0),
              verificationConversion: Number(s.verificationConversion ?? 0),
            })),
          };
        }
      }

      let workerUtilization: WorkerUtilizationData | null = null;
      if (workerUtilRes.status === 'fulfilled') {
        const raw = unwrapReportData<Record<string, unknown>>(workerUtilRes.value.data);
        if (raw && typeof raw === 'object') {
          workerUtilization = {
            verifiedWorkers: Number(raw.verifiedWorkers ?? 0),
            workersWithActiveBooking: Number(raw.workersWithActiveBooking ?? 0),
            utilization: Number(raw.utilization ?? 0),
          };
        }
      }

      let interviewConversion: InterviewConversionData | null = null;
      if (interviewConvRes.status === 'fulfilled') {
        const raw = unwrapReportData<Record<string, unknown>>(interviewConvRes.value.data);
        if (raw && typeof raw === 'object') {
          interviewConversion = {
            interviewsHeld: Number(raw.interviewsHeld ?? 0),
            confirmed: Number(raw.confirmed ?? 0),
            conversion: Number(raw.conversion ?? 0),
          };
        }
      }

      let cancellationRate: CancellationRateData | null = null;
      if (cancellationRateRes.status === 'fulfilled') {
        const raw = unwrapReportData<Record<string, unknown>>(cancellationRateRes.value.data);
        if (raw && typeof raw === 'object') {
          cancellationRate = {
            totalBookings: Number(raw.totalBookings ?? 0),
            cancelled: Number(raw.cancelled ?? 0),
            cancellationRate: Number(raw.cancellationRate ?? 0),
          };
        }
      }

      let replacementRate: ReplacementRateData | null = null;
      if (replacementRateRes.status === 'fulfilled') {
        const raw = unwrapReportData<Record<string, unknown>>(replacementRateRes.value.data);
        if (raw && typeof raw === 'object') {
          replacementRate = {
            activeBookings: Number(raw.activeBookings ?? 0),
            replacementRequests: Number(raw.replacementRequests ?? 0),
            replacementRate: Number(raw.replacementRate ?? 0),
          };
        }
      }

      let paymentCollections: PaymentCollectionsData | null = null;
      if (paymentColRes.status === 'fulfilled') {
        const raw = unwrapReportData<Record<string, unknown>>(paymentColRes.value.data);
        if (raw && typeof raw === 'object') {
          const rawTotals = Array.isArray(raw.totalsByFeeType) ? raw.totalsByFeeType : [];
          const rawSeries = Array.isArray(raw.series) ? raw.series : [];
          paymentCollections = {
            interval: String(raw.interval || 'month'),
            totalsByFeeType: rawTotals.map((t: Record<string, unknown>) => ({
              feeCode: String(t.feeCode || ''),
              currency: String(t.currency || 'INR'),
              payments: Number(t.payments ?? 0),
              grossMinor: Number(t.grossMinor ?? 0),
              refundedMinor: Number(t.refundedMinor ?? 0),
            })),
            series: rawSeries.map((s: Record<string, unknown>) => ({
              period: String(s.period || ''),
              feeCode: String(s.feeCode || ''),
              currency: String(s.currency || 'INR'),
              payments: Number(s.payments ?? 0),
              grossMinor: Number(s.grossMinor ?? 0),
              refundedMinor: Number(s.refundedMinor ?? 0),
            })),
          };
        }
      }

      let supportTickets: SupportTicketsAnalyticsData | null = null;
      if (supportTicketsRes.status === 'fulfilled') {
        const raw = unwrapReportData<Record<string, unknown>>(supportTicketsRes.value.data);
        if (raw && typeof raw === 'object') {
          const rawByStatus = Array.isArray(raw.byStatus) ? raw.byStatus : [];
          const rawSeries = Array.isArray(raw.series) ? raw.series : [];
          supportTickets = {
            interval: String(raw.interval || 'month'),
            created: Number(raw.created ?? 0),
            closed: Number(raw.closed ?? 0),
            averageResolutionSeconds: raw.averageResolutionSeconds !== null && raw.averageResolutionSeconds !== undefined
              ? Number(raw.averageResolutionSeconds)
              : null,
            byStatus: rawByStatus.map((b: Record<string, unknown>) => ({
              status: String(b.status || ''),
              count: Number(b.count ?? 0),
            })),
            series: rawSeries.map((s: Record<string, unknown>) => ({
              period: String(s.period || ''),
              count: Number(s.count ?? 0),
            })),
          };
        }
      }

      let topRatedWorkers: TopRatedWorkerItem[] | null = null;
      if (topWorkersRes.status === 'fulfilled') {
        const raw = unwrapReportData<unknown>(topWorkersRes.value.data);
        if (Array.isArray(raw)) {
          topRatedWorkers = raw.map((w: Record<string, unknown>) => ({
            workerId: String(w.workerId || ''),
            name: String(w.name || ''),
            ratingCount: Number(w.ratingCount ?? 0),
            averageRating: Number(w.averageRating ?? 0),
          }));
        }
      }

      let repeatCustomers: RepeatCustomerItem[] | null = null;
      if (repeatCustRes.status === 'fulfilled') {
        const raw = unwrapReportData<unknown>(repeatCustRes.value.data);
        if (Array.isArray(raw)) {
          repeatCustomers = raw.map((c: Record<string, unknown>) => ({
            customerUserId: String(c.customerUserId || ''),
            name: String(c.name || ''),
            bookings: Number(c.bookings ?? 0),
          }));
        }
      }

      return {
        bookingFunnel,
        categoryDemand,
        areaDemand,
        workerRegistrations,
        workerUtilization,
        interviewConversion,
        cancellationRate,
        replacementRate,
        paymentCollections,
        supportTickets,
        topRatedWorkers,
        repeatCustomers,
      };
    } catch (err) {
      throw mapHttpErrorToDomainError(err);
    }
  }

  private async fetchOperationsOverview(): Promise<OperationsDashboardOverviewExtension> {
    const reportingDateIST = new Date().toLocaleDateString('en-CA', { timeZone: 'Asia/Kolkata' });
    const perms = useAuthStore.getState().user?.permissions;
    const canReports = hasPermission(perms, PERMISSIONS.REPORTS_VIEW);
    const canCustomers = hasPermission(perms, PERMISSIONS.CUSTOMER_VIEW);
    const canAlerts = hasExactPermission(perms, PERMISSIONS.ALERT_VIEW);
    const canAudit = hasPermission(perms, PERMISSIONS.AUDIT_VIEW);

    const [
      newCustRes,
      workerRegRes,
      workerUtilRes,
      custAllRes,
      custVerifiedRes,
      custPendingRes,
      alertsRes,
      auditRes,
    ] = await Promise.all([
      canReports
        ? httpClient
          .get<Record<string, unknown>>('/admin/reports/new-customers', {
            params: { interval: 'day', from: reportingDateIST, to: reportingDateIST },
          })
          .catch(() => null)
        : Promise.resolve(null),
      canReports
        ? httpClient
          .get<Record<string, unknown>>('/admin/reports/worker-registrations', {
            params: { interval: 'day', from: reportingDateIST, to: reportingDateIST },
          })
          .catch(() => null)
        : Promise.resolve(null),
      canReports
        ? httpClient.get<Record<string, unknown>>('/admin/reports/worker-utilization').catch(() => null)
        : Promise.resolve(null),
      canCustomers
        ? httpClient.get<{ meta?: { total?: number } }>('/admin/customers', { params: { limit: 1 } }).catch(() => null)
        : Promise.resolve(null),
      canCustomers
        ? httpClient
          .get<{ meta?: { total?: number } }>('/admin/customers', {
            params: { limit: 1, verificationStatus: 'VERIFIED' },
          })
          .catch(() => null)
        : Promise.resolve(null),
      canCustomers
        ? httpClient
          .get<{ meta?: { total?: number } }>('/admin/customers', {
            params: { limit: 1, verificationStatus: 'PENDING' },
          })
          .catch(() => null)
        : Promise.resolve(null),
      canAlerts
        ? httpClient
          .get<{ data?: Array<Record<string, unknown>> }>('/admin/alerts', {
            params: { status: 'OPEN', limit: 5 },
          })
          .catch(() => null)
        : Promise.resolve(null),
      canAudit
        ? httpClient
          .get<{ data?: Array<Record<string, unknown>> }>('/admin/audit-logs', {
            params: { limit: 5 },
          })
          .catch(() => null)
        : Promise.resolve(null),
    ]);

    const newCustData = asRecord(asRecord(newCustRes?.data)?.data);
    const workerRegData = asRecord(asRecord(workerRegRes?.data)?.data);
    const workerUtilData = asRecord(asRecord(workerUtilRes?.data)?.data);

    const verifiedWorkers =
      workerUtilData?.verifiedWorkers !== undefined ? Number(workerUtilData.verifiedWorkers) : null;
    const activeBookingWorkers =
      workerUtilData?.workersWithActiveBooking !== undefined
        ? Number(workerUtilData.workersWithActiveBooking)
        : null;
    const availableWorkers =
      verifiedWorkers !== null && activeBookingWorkers !== null
        ? Math.max(0, verifiedWorkers - activeBookingWorkers)
        : null;

    const rawAlerts = Array.isArray(alertsRes?.data?.data) ? alertsRes.data.data : null;
    const openAlertsList: OperationalAlertItem[] | null = rawAlerts
      ? rawAlerts.map((item) => ({
        id: String(item.id || ''),
        type: String(item.type || ''),
        severity: String(item.severity || 'INFO'),
        status: String(item.status || 'OPEN'),
        title: String(item.title || 'Operational Alert'),
        entityType: item.entityType ? String(item.entityType) : undefined,
        entityId: item.entityId ? String(item.entityId) : undefined,
        detail:
          item.detail && typeof item.detail === 'object'
            ? (item.detail as Record<string, unknown>)
            : undefined,
        occurrences: Number(item.occurrences ?? 1),
        createdAt: String(item.createdAt || ''),
        lastSeenAt: item.lastSeenAt ? String(item.lastSeenAt) : undefined,
        acknowledgedAt: item.acknowledgedAt ? String(item.acknowledgedAt) : null,
        resolvedAt: item.resolvedAt ? String(item.resolvedAt) : null,
        resolutionNote: item.resolutionNote ? String(item.resolutionNote) : null,
      }))
      : null;

    const rawAudits = Array.isArray(auditRes?.data?.data) ? auditRes.data.data : null;
    const recentActivity: OperationsActivityLogItem[] | null = rawAudits
      ? rawAudits.map((a) => ({
        id: String(a.id || ''),
        action: String(a.action || a.summary || 'ADMIN_ACTION'),
        entityType: a.entityType ? String(a.entityType) : undefined,
        entityId: a.entityId ? String(a.entityId) : undefined,
        actorName: a.actorEmail ? String(a.actorEmail) : a.actorName ? String(a.actorName) : undefined,
        createdAt: String(a.createdAt || ''),
      }))
      : null;

    return {
      reportingDateIST,
      newCustomersToday: newCustData?.total !== undefined ? Number(newCustData.total) : null,
      newWorkersToday: workerRegData?.registered !== undefined ? Number(workerRegData.registered) : null,
      customersTotal:
        custAllRes?.data?.meta?.total !== undefined ? Number(custAllRes.data.meta.total) : null,
      customersVerified:
        custVerifiedRes?.data?.meta?.total !== undefined
          ? Number(custVerifiedRes.data.meta.total)
          : null,
      customersPendingVerification:
        custPendingRes?.data?.meta?.total !== undefined
          ? Number(custPendingRes.data.meta.total)
          : null,
      availableWorkers,
      workersVerifiedCount: verifiedWorkers,
      workersWithActiveBooking: activeBookingWorkers,
      openAlertsList,
      recentActivity,
      activityAvailable: canAudit && Boolean(recentActivity),
      activityUnavailableReason: !canAudit
        ? 'Recent operational activity feed is restricted for this role.'
        : undefined,
    };
  }

  async getOperationsAdminDashboard(): Promise<OperationsAdminDashboardData> {
    try {
      const [res, operationsOverview] = await Promise.all([
        httpClient.get<Record<string, unknown>>('/admin/dashboard'),
        this.fetchOperationsOverview(),
      ]);
      const root = res.data;
      if (!root || typeof root !== 'object') {
        throw new ServerFailureError('Invalid response received from dashboard API.');
      }

      const raw = (root.data && typeof root.data === 'object' && !Array.isArray(root.data))
        ? (root.data as Record<string, unknown>)
        : root;

      // Handle the observed backend sections payload
      if (raw.sections && typeof raw.sections === 'object' && !Array.isArray(raw.sections) && !raw.kpis) {
        const sections = raw.sections as Record<string, unknown>;
        const sectionBreakdowns = parseOperationsDashboardSections(sections);
        const byStatus = sectionBreakdowns.bookings?.byStatus ?? [];
        const getStatusCount = (...statusNames: string[]) =>
          byStatus
            .filter((s) => statusNames.includes(s.status))
            .reduce((sum, s) => sum + s.count, 0);

        const hasBookings = Boolean(sectionBreakdowns.bookings);
        const totalBookings = hasBookings
          ? (sectionBreakdowns.bookings?.grossBookings ?? byStatus.reduce((sum, s) => sum + s.count, 0))
          : null;
        const newBookingRequests = hasBookings
          ? getStatusCount('PENDING_PAYMENT', 'REQUESTED', 'NEW_REQUEST')
          : null;
        const bookingsAwaitingMatching = hasBookings
          ? getStatusCount('MATCHED', 'MATCHING_IN_PROGRESS')
          : null;
        const scheduledTrialsToday = hasBookings
          ? getStatusCount('INTERVIEW_TRIAL_SCHEDULED', 'INTERVIEW_SCHEDULED', 'TRIAL_ACTIVE')
          : null;
        const bookingsAwaitingConfirmation = hasBookings
          ? getStatusCount('INTERVIEW_TRIAL_COMPLETED', 'CONFIRMED', 'CUSTOMER_CONFIRMATION_PENDING')
          : null;
        const activeLiveEngagements = hasBookings
          ? getStatusCount('ACTIVE', 'SERVICE_ACTIVE')
          : null;

        const submittedWorkerCount = sectionBreakdowns.workers ? await fetchSubmittedWorkerCountSafe() : null;
        if (sectionBreakdowns.workers && submittedWorkerCount !== null) {
          sectionBreakdowns.workers = {
            ...sectionBreakdowns.workers,
            submitted: submittedWorkerCount,
          };
        }

        const totalCustomers = sectionBreakdowns.customers
          ? sectionBreakdowns.customers.registered
          : (raw.totalCustomers !== undefined && raw.totalCustomers !== null ? Number(raw.totalCustomers) : null);
        const totalWorkers = sectionBreakdowns.workers
          ? (sectionBreakdowns.workers.registered || sectionBreakdowns.workers.verifiedAndActive)
          : null;
        const verifiedAndActiveWorkers = sectionBreakdowns.workers
          ? sectionBreakdowns.workers.verifiedAndActive
          : null;
        const replacementRequests = sectionBreakdowns.replacements
          ? sectionBreakdowns.replacements.requested
          : null;
        const pendingVerificationCases = sectionBreakdowns.pendingKyc
          ? sectionBreakdowns.pendingKyc.submitted + sectionBreakdowns.pendingKyc.inReview
          : null;
        const openDisputes = sectionBreakdowns.complaints
          ? sectionBreakdowns.complaints.open + sectionBreakdowns.complaints.inProgress + sectionBreakdowns.complaints.escalated
          : null;

        const emptyQueues: Record<OperationsQueueTab, OperationsQueueItem[]> = {
          NEW_REQUESTS: [],
          MATCHING: [],
          TRIALS: [],
          CONFIRMATIONS: [],
          ACTIVE_SERVICES: [],
          REPLACEMENTS: [],
          REFUNDS: [],
          FOLLOW_UPS: [],
          SUPPORT_HANDOFFS: [],
        };

        return {
          generatedAt: raw.generatedAt ? String(raw.generatedAt) : undefined,
          kpis: {
            totalBookings,
            totalCustomers,
            totalWorkers,
            verifiedAndActiveWorkers,
            newBookingRequests,
            bookingsAwaitingMatching,
            scheduledTrialsToday,
            bookingsAwaitingConfirmation,
            activeLiveEngagements,
            replacementRequests,
            pendingVerificationCases,
            openDisputes,
            pendingRefunds: null,
            expiringVerifications: null,
          },
          queues: (raw.queues && typeof raw.queues === 'object') ? (raw.queues as Record<OperationsQueueTab, OperationsQueueItem[]>) : emptyQueues,
          sections: sectionBreakdowns,
          operationsOverview,
        };
      }

      const kpisRecord = (raw.kpis && typeof raw.kpis === 'object' && !Array.isArray(raw.kpis))
        ? (raw.kpis as Record<string, unknown>)
        : raw;

      const totalCustomers = parseRequiredMetric(
        kpisRecord.totalCustomers ?? kpisRecord.customersCount ?? raw.totalCustomers ?? raw.customersCount,
        'totalCustomers'
      );
      const totalWorkers = parseRequiredMetric(
        kpisRecord.totalWorkers ?? kpisRecord.workersCount ?? kpisRecord.activeWorkforce ?? raw.totalWorkers ?? raw.workersCount ?? raw.activeWorkforce,
        'totalWorkers'
      );
      const newBookingRequests = parseRequiredMetric(
        kpisRecord.newBookingRequests ?? kpisRecord.newBookings ?? raw.newBookingRequests ?? raw.newBookings,
        'newBookingRequests'
      );
      const bookingsAwaitingMatching = parseRequiredMetric(
        kpisRecord.bookingsAwaitingMatching ?? kpisRecord.matchingPending ?? raw.bookingsAwaitingMatching ?? raw.matchingPending,
        'bookingsAwaitingMatching'
      );
      const scheduledTrialsToday = parseRequiredMetric(
        kpisRecord.scheduledTrialsToday ?? kpisRecord.trialsToday ?? raw.scheduledTrialsToday ?? raw.trialsToday,
        'scheduledTrialsToday'
      );
      const bookingsAwaitingConfirmation = parseRequiredMetric(
        kpisRecord.bookingsAwaitingConfirmation ?? kpisRecord.confirmationsPending ?? raw.bookingsAwaitingConfirmation ?? raw.confirmationsPending,
        'bookingsAwaitingConfirmation'
      );
      const activeLiveEngagements = parseRequiredMetric(
        kpisRecord.activeLiveEngagements ?? kpisRecord.activeBookings ?? raw.activeLiveEngagements ?? raw.activeBookings,
        'activeLiveEngagements'
      );
      const replacementRequests = parseRequiredMetric(
        kpisRecord.replacementRequests ?? kpisRecord.replacementsPending ?? kpisRecord.replacementVolume ?? raw.replacementRequests ?? raw.replacementsPending ?? raw.replacementVolume,
        'replacementRequests'
      );
      const pendingVerificationCases = parseRequiredMetric(
        kpisRecord.pendingVerificationCases ?? kpisRecord.pendingVerifications ?? kpisRecord.verificationQueue ?? raw.pendingVerificationCases ?? raw.pendingVerifications ?? raw.verificationQueue,
        'pendingVerificationCases'
      );
      const openDisputes = parseRequiredMetric(
        kpisRecord.openDisputes ?? kpisRecord.openTickets ?? kpisRecord.activeGrievances ?? raw.openDisputes ?? raw.openTickets ?? raw.activeGrievances,
        'openDisputes'
      );
      const pendingRefunds = parseRequiredMetric(
        kpisRecord.pendingRefunds ?? kpisRecord.refundsPending ?? raw.pendingRefunds ?? raw.refundsPending,
        'pendingRefunds'
      );
      const expiringVerifications = parseRequiredMetric(
        kpisRecord.expiringVerifications ?? kpisRecord.expiringClearances ?? kpisRecord.policeVerifDue ?? raw.expiringVerifications ?? raw.expiringClearances ?? raw.policeVerifDue,
        'expiringVerifications'
      );

      if (!('queues' in raw) || !raw.queues || typeof raw.queues !== 'object') {
        throw new ServerFailureError('Dashboard contract violation: missing or malformed operational queues.');
      }

      const rawQueues = raw.queues as Record<string, unknown>;

      const parseQueueList = (list: unknown, tabName: string): OperationsQueueItem[] => {
        if (!list) return [];
        if (!Array.isArray(list)) {
          throw new ServerFailureError(`Dashboard contract violation: queue tab "${tabName}" must be an array.`);
        }
        return list.map((item, index) => {
          if (!item || typeof item !== 'object') {
            throw new ServerFailureError(`Dashboard contract violation: malformed queue item in "${tabName}" at index ${index}.`);
          }
          const q = item as Record<string, unknown>;
          if (!q.id || !q.customerName || !q.category || !q.locality || !q.status || !q.dominantAction || !q.targetRoute) {
            throw new ServerFailureError(`Dashboard contract violation: item in queue "${tabName}" at index ${index} missing required fields.`);
          }
          return {
            id: String(q.id),
            customerName: String(q.customerName),
            category: String(q.category),
            locality: String(q.locality),
            status: String(q.status),
            submissionTime: String(q.submissionTime || 'Recent'),
            dominantAction: String(q.dominantAction),
            targetRoute: String(q.targetRoute),
          };
        });
      };

      const queues: Record<OperationsQueueTab, OperationsQueueItem[]> = {
        NEW_REQUESTS: parseQueueList(rawQueues.NEW_REQUESTS, 'NEW_REQUESTS'),
        MATCHING: parseQueueList(rawQueues.MATCHING, 'MATCHING'),
        TRIALS: parseQueueList(rawQueues.TRIALS, 'TRIALS'),
        CONFIRMATIONS: parseQueueList(rawQueues.CONFIRMATIONS, 'CONFIRMATIONS'),
        ACTIVE_SERVICES: parseQueueList(rawQueues.ACTIVE_SERVICES, 'ACTIVE_SERVICES'),
        REPLACEMENTS: parseQueueList(rawQueues.REPLACEMENTS, 'REPLACEMENTS'),
        REFUNDS: parseQueueList(rawQueues.REFUNDS, 'REFUNDS'),
        FOLLOW_UPS: parseQueueList(rawQueues.FOLLOW_UPS, 'FOLLOW_UPS'),
        SUPPORT_HANDOFFS: parseQueueList(rawQueues.SUPPORT_HANDOFFS, 'SUPPORT_HANDOFFS'),
      };

      const sectionBreakdowns =
        raw.sections && typeof raw.sections === 'object' && !Array.isArray(raw.sections)
          ? parseOperationsDashboardSections(raw.sections as Record<string, unknown>)
          : undefined;

      return {
        generatedAt: raw.generatedAt ? String(raw.generatedAt) : undefined,
        kpis: {
          totalCustomers,
          totalWorkers,
          newBookingRequests,
          bookingsAwaitingMatching,
          scheduledTrialsToday,
          bookingsAwaitingConfirmation,
          activeLiveEngagements,
          replacementRequests,
          pendingVerificationCases,
          openDisputes,
          pendingRefunds,
          expiringVerifications,
        },
        queues,
        sections: sectionBreakdowns,
      };
    } catch (err) {
      throw mapHttpErrorToDomainError(err);
    }
  }

  async getVerificationExecutiveDashboard(): Promise<VerificationExecutiveDashboardData> {
    const parseVerifQueueList = (list: unknown, tabName: string): VerificationDashboardQueueItem[] => {
      if (!list) return [];
      if (!Array.isArray(list)) {
        throw new ServerFailureError(`Dashboard contract violation: verification queue "${tabName}" must be an array.`);
      }
      return list.map((item, index) => {
        if (!item || typeof item !== 'object') {
          throw new ServerFailureError(`Dashboard contract violation: malformed verification item in "${tabName}" at index ${index}.`);
        }
        const q = item as Record<string, unknown>;
        if (!q.id || !q.workerId || !q.workerName || !q.category || !q.status || !q.actionLabel) {
          throw new ServerFailureError(`Dashboard contract violation: verification item in "${tabName}" at index ${index} missing required fields.`);
        }
        return {
          id: String(q.id),
          workerId: String(q.workerId),
          workerName: String(q.workerName),
          category: String(q.category),
          submissionTime: String(q.submissionTime || 'Recent'),
          pendingCheckTypes: Array.isArray(q.pendingCheckTypes) ? q.pendingCheckTypes.map(String) : [],
          status: String(q.status) as VerificationDashboardQueueItem['status'],
          actionLabel: String(q.actionLabel),
        };
      });
    };

    try {
      // Run /admin/dashboard concurrently with verification queue & worker directory requests
      const fetchQueueSafe = async (primaryStatus: string, fallbackStatus?: string): Promise<DashboardQueueBucketPayload | null> => {
        const isTestEnv = import.meta.env.MODE === 'test';
        const currentEpoch = getSharedCacheEpoch();
        const cacheKey = `${primaryStatus}:${fallbackStatus ?? ''}`;

        if (!isTestEnv) {
          const cached = dashboardQueueBucketCache.get(cacheKey);
          if (cached && cached.epoch === currentEpoch && Date.now() - cached.fetchedAt < DASHBOARD_QUEUE_BUCKET_TTL_MS) {
            return cached.value;
          }
        }
        const existingInFlight = inFlightDashboardQueueBuckets.get(cacheKey);
        if (existingInFlight && existingInFlight.epoch === currentEpoch) {
          return existingInFlight.promise;
        }

        const fetchStatusPages = async (st: string): Promise<DashboardQueueBucketPayload> => {
          const { items, metaTotal } = await fetchAllPaginatedEndpoint('/admin/verification/queue', { status: st });
          return {
            data: {
              data: items,
              meta: { total: metaTotal ?? items.length, totalItems: metaTotal ?? items.length },
            },
          };
        };

        const promise = (async (): Promise<DashboardQueueBucketPayload | null> => {
          try {
            const payload = await fetchStatusPages(primaryStatus);
            if (!isTestEnv && currentEpoch === getSharedCacheEpoch()) {
              dashboardQueueBucketCache.set(cacheKey, { value: payload, fetchedAt: Date.now(), epoch: currentEpoch });
            }
            return payload;
          } catch (err: unknown) {
            const status = (err as { response?: { status?: number } })?.response?.status;
            const shouldTryFallback = Boolean(fallbackStatus) && (status === 400 || status === 404 || status === 422);
            if (shouldTryFallback && fallbackStatus) {
              try {
                const payload = await fetchStatusPages(fallbackStatus);
                if (!isTestEnv && currentEpoch === getSharedCacheEpoch()) {
                  dashboardQueueBucketCache.set(cacheKey, { value: payload, fetchedAt: Date.now(), epoch: currentEpoch });
                }
                return payload;
              } catch {
                return null;
              }
            }
            return null;
          } finally {
            if (inFlightDashboardQueueBuckets.get(cacheKey)?.epoch === currentEpoch) {
              inFlightDashboardQueueBuckets.delete(cacheKey);
            }
          }
        })();

        inFlightDashboardQueueBuckets.set(cacheKey, { promise, epoch: currentEpoch });
        return promise;
      };

      const fetchWorkersSafe = async () => {
        try {
          const items = await fetchAllRegistryRecords('/admin/workers', {
            altArrayKey: 'workers',
            cacheKey: 'workers:all',
          });
          return { data: items };
        } catch {
          return null;
        }
      };

      const [dashboardRes, pendingRes, inReviewRes, rejectedRes, approvedRes, notSubmittedRes, workersRes, canonicalVerifiedActiveCount] = await Promise.all([
        httpClient
          .get<Record<string, unknown>>('/admin/dashboard')
          .then((value) => ({ ok: true as const, value }))
          .catch((error: unknown) => ({ ok: false as const, error })),
        fetchQueueSafe('SUBMITTED', 'PENDING_REVIEW'),
        fetchQueueSafe('IN_REVIEW'),
        fetchQueueSafe('REJECTED'),
        fetchQueueSafe('APPROVED'),
        fetchQueueSafe('NOT_SUBMITTED'),
        fetchWorkersSafe(),
        fetchVerifiedActiveWorkerCount(),
      ]);

      let dashboardPendingKyc: { submitted?: number; inReview?: number } | undefined;
      let dashboardWorkers: { registered?: number; verifiedAndActive?: number } | undefined;
      let dashboardAlerts: { open?: number; critical?: number; warning?: number } | undefined;

      if (dashboardRes.ok) {
        const root = dashboardRes.value.data;
        if (root && typeof root === 'object') {
          const raw = (root.data && typeof root.data === 'object' && !Array.isArray(root.data))
            ? (root.data as Record<string, unknown>)
            : root;

          const kpisRecord = (raw.kpis && typeof raw.kpis === 'object' && !Array.isArray(raw.kpis))
            ? (raw.kpis as Record<string, unknown>)
            : undefined;

          // If payload explicitly contains dedicated verification KPI structure
          if (kpisRecord || ('pendingReview' in raw) || ('pendingQueue' in raw)) {
            const metricsSource = kpisRecord || raw;
            const pendingReview = parseRequiredMetric(
              metricsSource.pendingReview ?? raw.pendingQueue ?? raw.pendingVerifications,
              'pendingReview'
            );
            const inProgressReview = parseRequiredMetric(
              metricsSource.inProgressReview ?? raw.inReview,
              'inProgressReview'
            );
            const reCheckDue = parseRequiredMetric(
              metricsSource.reCheckDue ?? raw.expiringClearances,
              'reCheckDue'
            );
            const decisionsToday = parseRequiredMetric(
              metricsSource.decisionsToday ?? raw.decisionsToday,
              'decisionsToday'
            );
            const correctionsRequired = metricsSource.correctionsRequired !== undefined
              ? parseOptionalMetric(metricsSource.correctionsRequired, 'correctionsRequired') ?? 0
              : 0;

            if (!('queues' in raw) || !raw.queues || typeof raw.queues !== 'object') {
              throw new ServerFailureError('Dashboard contract violation: missing or malformed verification queues.');
            }

            const rawQueues = raw.queues as Record<string, unknown>;
            const pendingQueueList = rawQueues.PENDING_REVIEW ? parseVerifQueueList(rawQueues.PENDING_REVIEW, 'PENDING_REVIEW') : [];
            const inReviewQueueList = rawQueues.IN_REVIEW ? parseVerifQueueList(rawQueues.IN_REVIEW, 'IN_REVIEW') : [];
            const recheckQueueList = rawQueues.RECHECK_DUE ? parseVerifQueueList(rawQueues.RECHECK_DUE, 'RECHECK_DUE') : [];
            const rejectedQueueList = rawQueues.REJECTED ? parseVerifQueueList(rawQueues.REJECTED, 'REJECTED') : [];

            const sortedDedicatedRecent = sortRecentAttentionBySubmissionDesc(
              [...pendingQueueList, ...inReviewQueueList, ...recheckQueueList].map((q) => ({
                id: q.id,
                workerId: q.workerId,
                applicationId: q.id,
                applicantName: q.workerName,
                serviceCategory: q.category,
                submissionDate: q.submissionTime,
                status: q.status,
              }))
            );

            return {
              overview: {
                pendingApplications: pendingReview,
                inReview: inProgressReview,
                correctionsRequired,
                recheckDue: reCheckDue,
              },
              statusDistribution: [
                { status: 'PENDING_REVIEW', label: 'Pending Review', count: pendingReview, color: '#F59E0B' },
                { status: 'IN_REVIEW', label: 'In Review', count: inProgressReview, color: '#3B82F6' },
                { status: 'REJECTED', label: 'Corrections Required / Rejected', count: correctionsRequired, color: '#EF4444' },
                { status: 'RECHECK_DUE', label: 'Re-check Due', count: reCheckDue, color: '#8B5CF6' },
                { status: 'APPROVED', label: 'Approved', count: Number(metricsSource.verifiedAndActiveWorkers ?? 0), color: '#10B981' },
              ],
              recentAttentionApplications: sortedDedicatedRecent.slice(0, VERIFICATION_RECENT_APPLICATIONS_LIMIT),
              totalActionableApplications: sortedDedicatedRecent.length,
              slaOverview: {
                withinSla: pendingReview,
                approachingSla: 0,
                slaExceeded: 0,
                notes: 'Authoritative SLA performance tracked from server-side check deadlines. Duration telemetry pending backend contract.',
              },
              kpis: {
                registeredWorkers: metricsSource.registeredWorkers ? Number(metricsSource.registeredWorkers) : null,
                verifiedAndActiveWorkers: metricsSource.verifiedAndActiveWorkers ? Number(metricsSource.verifiedAndActiveWorkers) : null,
                pendingKycSubmitted: pendingReview,
                inReview: inProgressReview,
                openAlerts: metricsSource.openAlerts !== undefined ? Number(metricsSource.openAlerts) : 0,
                criticalAlerts: metricsSource.criticalAlerts !== undefined ? Number(metricsSource.criticalAlerts) : 0,
                warningAlerts: metricsSource.warningAlerts !== undefined ? Number(metricsSource.warningAlerts) : 0,
                pendingReview,
                inProgressReview,
                reCheckDue,
                decisionsToday,
                correctionsRequired,
                completedReviews: null,
                overdueReviews: null,
                avgProcessingTimeMinutes: null,
              },
              queues: {
                PENDING_REVIEW: pendingQueueList,
                IN_REVIEW: inReviewQueueList,
                RECHECK_DUE: recheckQueueList,
                REJECTED: rejectedQueueList,
              },
            };
          }

          // Inspect observed backend sections payload
          if (raw.sections && typeof raw.sections === 'object' && !Array.isArray(raw.sections)) {
            const sections = raw.sections as Record<string, unknown>;
            if (sections.pendingKyc && typeof sections.pendingKyc === 'object') {
              dashboardPendingKyc = sections.pendingKyc as { submitted?: number; inReview?: number };
            }
            if (sections.workers && typeof sections.workers === 'object') {
              dashboardWorkers = sections.workers as { registered?: number; verifiedAndActive?: number };
            }
            if (sections.alerts && typeof sections.alerts === 'object') {
              dashboardAlerts = sections.alerts as { open?: number; critical?: number; warning?: number };
            }
          }
        }
      } else if (dashboardRes.error instanceof ServerFailureError) {
        // Strict contract validation failures must propagate
        throw dashboardRes.error;
      }

      // If every upstream dashboard data source failed, surface the error rather than fabricating zeros
      if (
        !dashboardRes.ok &&
        !pendingRes &&
        !inReviewRes &&
        !rejectedRes &&
        !approvedRes &&
        !notSubmittedRes &&
        !workersRes
      ) {
        throw dashboardRes.error;
      }

      const rawWorkersList = Array.isArray(workersRes?.data)
        ? (workersRes.data as Array<Record<string, unknown>>)
        : [];

      const workerDirectoryMap = new Map<string, {
        id: string;
        fullName?: string;
        category?: string;
        applicationStatus?: string;
        verificationLevel?: string;
        isFullyVerified?: boolean;
        signedOffAt?: string | null;
        activatedAt?: string | null;
        submittedAt?: string;
      }>();

      for (const w of rawWorkersList) {
        if (w && typeof w === 'object' && w.id) {
          const wId = String(w.id);
          const categories = Array.isArray(w.categories) ? (w.categories as Array<{ name?: string }>) : [];
          workerDirectoryMap.set(wId, {
            id: wId,
            fullName: String(w.fullName || w.name || '').trim() || undefined,
            category: categories[0]?.name || (typeof w.category === 'string' ? w.category : undefined),
            applicationStatus: w.applicationStatus ? String(w.applicationStatus).toUpperCase() : undefined,
            verificationLevel: w.verificationLevel ? String(w.verificationLevel).toUpperCase() : undefined,
            isFullyVerified: Boolean(w.isFullyVerified),
            signedOffAt: w.signedOffAt ? String(w.signedOffAt) : null,
            activatedAt: w.activatedAt ? String(w.activatedAt) : null,
            submittedAt: w.submittedAt
              ? String(w.submittedAt)
              : (w.applicationSubmittedAt ? String(w.applicationSubmittedAt) : undefined),
          });
        }
      }

      const parseQueueItems = (items: Record<string, unknown>[] | undefined, fallbackStatus: string, defaultAction: string): VerificationDashboardQueueItem[] => {
        if (!Array.isArray(items)) return [];
        return items
          .filter((raw) => {
            const worker = (raw.worker && typeof raw.worker === 'object') ? (raw.worker as Record<string, unknown>) : undefined;
            const wId = String(raw.workerId || worker?.id || raw.id || '');
            if (!wId) return true;
            const entry = workerDirectoryMap.get(wId);
            if (!entry) return true;
            const isApproved =
              Boolean(entry.signedOffAt) ||
              Boolean(entry.activatedAt) ||
              entry.applicationStatus === 'ACTIVE' ||
              (entry.applicationStatus !== 'UNDER_REVIEW' && (entry.verificationLevel === 'APPROVED' || entry.verificationLevel === 'LEVEL_3'));
            if (isApproved && (fallbackStatus === 'PENDING_REVIEW' || fallbackStatus === 'IN_REVIEW')) {
              return false;
            }
            return true;
          })
          .map((raw) => {
            const worker = (raw.worker && typeof raw.worker === 'object') ? (raw.worker as Record<string, unknown>) : undefined;
            let pendingCheckTypes: string[] = [];
            if (Array.isArray(raw.pendingCheckTypes)) {
              pendingCheckTypes = raw.pendingCheckTypes.map(String);
            } else if (raw.checkType) {
              pendingCheckTypes = [String(raw.checkType)];
            } else if (Array.isArray(raw.checks)) {
              pendingCheckTypes = raw.checks
                .filter((c: unknown) => c && typeof c === 'object' && (c as Record<string, unknown>).status === 'PENDING')
                .map((c: unknown) => String((c as Record<string, unknown>).title || (c as Record<string, unknown>).type || 'Check'));
            } else if (raw.checks && typeof raw.checks === 'object') {
              pendingCheckTypes = Object.entries(raw.checks as Record<string, Record<string, unknown>>)
                .filter(([, v]) => v && v.status === 'PENDING')
                .map(([k, v]) => String(v.title || k));
            }

            return {
              id: String(raw.checkId || raw.id || raw.dossierId || ''),
              workerId: String(raw.workerId || worker?.id || raw.id || ''),
              workerName: String(raw.workerName || worker?.fullName || 'Worker'),
              category: String(raw.category || worker?.category || raw.checkType || 'General Service'),
              submissionTime: String(raw.applicationSubmittedAt || raw.submittedAt || raw.submissionTime || ''),
              pendingCheckTypes,
              status: String(raw.status || fallbackStatus) as VerificationDashboardQueueItem['status'],
              actionLabel: String(raw.actionLabel || defaultAction),
            };
          });
      };

      const pendingItems = Array.isArray(pendingRes?.data?.data) ? pendingRes.data.data : [];
      const inReviewItems = Array.isArray(inReviewRes?.data?.data) ? inReviewRes.data.data : [];
      const rejectedItems = Array.isArray(rejectedRes?.data?.data) ? rejectedRes.data.data : [];
      const approvedItems = Array.isArray(approvedRes?.data?.data) ? approvedRes.data.data : [];
      const notSubmittedItems = Array.isArray(notSubmittedRes?.data?.data) ? notSubmittedRes.data.data : [];

      await enrichInReviewChecksWithDossierHistory(inReviewItems);

      const isRecheckItem = (i: Record<string, unknown>) => {
        if (isRecheckCheck(i)) return true;
        if (Array.isArray(i.pendingCheckTypes) && i.pendingCheckTypes.some((t: unknown) => String(t).toLowerCase().includes('renewal') || String(t).toLowerCase().includes('recheck') || String(t).toLowerCase().includes('expiry') || String(t).toLowerCase().includes('revalidation'))) return true;
        return false;
      };

      const recheckItems = inReviewItems.filter(isRecheckItem);
      const activeInReviewItems = inReviewItems.filter((i) => !isRecheckItem(i));

      // Build unique application aggregates from queue checks to prevent double-counting
      interface WorkerAppAggregate {
        workerId: string;
        applicantName: string;
        applicationId: string;
        serviceCategory: string;
        submissionDate: string;
        isOverdue: boolean;
        slaFlags: string[];
        dueAt?: string;
        checkStatuses: string[];
        rawChecks: Record<string, unknown>[];
      }

      const workerMap = new Map<string, WorkerAppAggregate>();

      const registerCheck = (raw: Record<string, unknown>, fallbackStatus: string) => {
        const worker = (raw.worker && typeof raw.worker === 'object') ? (raw.worker as Record<string, unknown>) : undefined;
        const wId = String(raw.workerId || worker?.id || raw.id || '');
        if (!wId) return;

        const directoryEntry = workerDirectoryMap.get(wId);
        const wName = String(raw.workerName || worker?.fullName || worker?.name || directoryEntry?.fullName || 'Worker');
        const appRef = String(raw.applicationReference || raw.id || wId);
        const category = String(raw.category || worker?.category || directoryEntry?.category || raw.checkType || 'General Service');
        // Authoritative backend submission timestamp only; never fall back to registration createdAt or updatedAt
        const subDate = String(
          raw.applicationSubmittedAt || raw.submittedAt || raw.submissionTime || directoryEntry?.submittedAt || ''
        );
        const hasAuthoritativeAppSubmittedAt = Boolean(raw.applicationSubmittedAt);
        const checkStatus = String(raw.status || fallbackStatus).toUpperCase();
        const isOverdue = Boolean(raw.isOverdue || (Array.isArray(raw.slaFlags) && raw.slaFlags.includes('OVERDUE')));
        const slaFlags = Array.isArray(raw.slaFlags) ? raw.slaFlags.map(String) : [];
        const dueAt = raw.dueAt ? String(raw.dueAt) : undefined;

        let existing = workerMap.get(wId);
        if (!existing) {
          existing = {
            workerId: wId,
            applicantName: wName,
            applicationId: appRef,
            serviceCategory: category,
            submissionDate: subDate,
            isOverdue,
            slaFlags: [...slaFlags],
            dueAt,
            checkStatuses: [checkStatus],
            rawChecks: [raw],
          };
          workerMap.set(wId, existing);
        } else {
          const cid = raw.checkId ? String(raw.checkId) : '';
          const alreadyHasCheck = cid && existing.rawChecks.some((c) => String(c.checkId || '') === cid);
          if (!alreadyHasCheck) {
            existing.rawChecks.push(raw);
            existing.checkStatuses.push(checkStatus);
          }
          if (subDate) {
            const existingMs = parseSubmissionTimestampMs(existing.submissionDate);
            const nextMs = parseSubmissionTimestampMs(subDate);
            if (!existing.submissionDate || (existingMs === null && nextMs !== null) || (hasAuthoritativeAppSubmittedAt && nextMs !== null)) {
              existing.submissionDate = subDate;
            }
          }
          if (isOverdue) existing.isOverdue = true;
          for (const f of slaFlags) {
            if (!existing.slaFlags.includes(f)) existing.slaFlags.push(f);
          }
          if (dueAt && (!existing.dueAt || dueAt < existing.dueAt)) {
            existing.dueAt = dueAt;
          }
        }
      };

      pendingItems.forEach((c) => registerCheck(c, 'SUBMITTED'));
      activeInReviewItems.forEach((c) => registerCheck(c, 'IN_REVIEW'));
      recheckItems.forEach((c) => registerCheck(c, 'RECHECK_DUE'));
      rejectedItems.forEach((c) => registerCheck(c, 'REJECTED'));
      approvedItems.forEach((c) => registerCheck(c, 'APPROVED'));
      notSubmittedItems.forEach((c) => registerCheck(c, 'NOT_SUBMITTED'));

      const nonDraftWorkersCount = rawWorkersList.filter((w) => {
        const onb = String(w.onboardingStatus || '').toUpperCase();
        const app = String(w.applicationStatus || '').toUpperCase();
        return onb !== 'DRAFT' && app !== 'DRAFT';
      }).length;
      const hasDraftsInDirectory = rawWorkersList.length > 0 && nonDraftWorkersCount < rawWorkersList.length;

      // Authoritative count of registered workers excludes incomplete DRAFT signups (matches Workers Management).
      const registeredWorkers = hasDraftsInDirectory
        ? nonDraftWorkersCount
        : dashboardWorkers?.registered !== undefined
          ? Number(dashboardWorkers.registered)
          : (rawWorkersList.length > 0 ? nonDraftWorkersCount : null);

      // Reconcile Verified & Active Workers with the canonical active workforce metric used by Workers Management (BUG-021).
      const verifiedAndActiveWorkers = resolveReconciledVerifiedWorkforceCount(
        dashboardWorkers?.verifiedAndActive !== undefined ? Number(dashboardWorkers.verifiedAndActive) : null,
        canonicalVerifiedActiveCount
      );

      // Resolve application-level status using centralized canonical status derivation
      const getAppLevelStatus = (app: WorkerAppAggregate): 'PENDING_REVIEW' | 'IN_REVIEW' | 'RECHECK_DUE' | 'REJECTED' | 'APPROVED' | 'ACTION_REQUIRED' => {
        const directoryEntry = workerDirectoryMap.get(app.workerId);
        return deriveCanonicalApplicationStatus({
          rawChecks: app.rawChecks,
          worker: directoryEntry,
          level: directoryEntry?.verificationLevel,
          signedOffAt: directoryEntry?.signedOffAt,
          activatedAt: directoryEntry?.activatedAt,
          applicationStatus: directoryEntry?.applicationStatus,
          isFullyVerified: directoryEntry?.isFullyVerified,
        });
      };

      let pendingAppCount = 0;
      let inReviewAppCount = 0;
      let recheckAppCount = 0;
      let correctionsAppCount = 0;
      let rejectedAppCount = 0;
      let approvedAppCount = 0;

      for (const app of workerMap.values()) {
        const appStatus = getAppLevelStatus(app);
        if (appStatus === 'PENDING_REVIEW') pendingAppCount++;
        else if (appStatus === 'IN_REVIEW') inReviewAppCount++;
        else if (appStatus === 'RECHECK_DUE') recheckAppCount++;
        else if (appStatus === 'ACTION_REQUIRED') correctionsAppCount++;
        else if (appStatus === 'REJECTED') rejectedAppCount++;
        else if (appStatus === 'APPROVED') approvedAppCount++;
      }

      // If workerMap has records, use application counts; otherwise fall back to meta counts
      const pendingApplications: number | null = workerMap.size > 0
        ? pendingAppCount
        : (dashboardPendingKyc?.submitted !== undefined ? Number(dashboardPendingKyc.submitted) : (pendingRes?.data?.meta?.totalItems ?? pendingRes?.data?.meta?.total ?? (pendingRes?.data ? pendingItems.length : null)));

      const inReview: number | null = workerMap.size > 0
        ? inReviewAppCount
        : (dashboardPendingKyc?.inReview !== undefined ? Number(dashboardPendingKyc.inReview) : (inReviewRes?.data?.meta?.totalItems ?? inReviewRes?.data?.meta?.total ?? (inReviewRes?.data ? activeInReviewItems.length : null)));

      const recheckDue: number | null = workerMap.size > 0 ? recheckAppCount : (inReviewRes?.data ? recheckItems.length : null);
      const correctionsRequired: number | null = workerMap.size > 0 ? correctionsAppCount : (rejectedRes?.data ? 0 : null);
      const rejectedTotal: number | null = workerMap.size > 0
        ? rejectedAppCount
        : (rejectedRes?.data?.meta?.totalItems ?? rejectedRes?.data?.meta?.total ?? (rejectedRes?.data ? rejectedItems.length : null));
      const approvedTotal: number | null = workerMap.size > 0 ? approvedAppCount : (approvedRes?.data?.meta?.totalItems ?? approvedRes?.data?.meta?.total ?? (approvedRes?.data ? approvedItems.length : null));

      const allActionableAttentionApplications: VerificationAttentionApplication[] = sortRecentAttentionBySubmissionDesc(
        Array.from(workerMap.values())
          .map((app) => ({
            id: app.applicationId || app.workerId,
            workerId: app.workerId,
            applicationId: app.applicationId,
            applicantName: app.applicantName,
            serviceCategory: app.serviceCategory,
            submissionDate: app.submissionDate || '',
            status: getAppLevelStatus(app),
            isOverdue: app.isOverdue,
            slaFlags: app.slaFlags,
            dueAt: app.dueAt,
          }))
      );
      const recentAttentionApplications = allActionableAttentionApplications.slice(0, VERIFICATION_RECENT_APPLICATIONS_LIMIT);

      let withinSla = 0;
      let approachingSla = 0;
      let slaExceeded = 0;

      for (const app of allActionableAttentionApplications) {
        if (app.isOverdue || (app.slaFlags && app.slaFlags.includes('OVERDUE'))) {
          slaExceeded++;
        } else if (app.slaFlags && app.slaFlags.includes('APPROACHING')) {
          approachingSla++;
        } else {
          withinSla++;
        }
      }

      const hasSlaData = allActionableAttentionApplications.length > 0 || pendingApplications != null;
      const slaOverview: VerificationSLAOverview | undefined = hasSlaData
        ? {
          withinSla: allActionableAttentionApplications.length > 0 ? withinSla : pendingApplications,
          approachingSla: allActionableAttentionApplications.length > 0 ? approachingSla : (pendingApplications != null ? 0 : null),
          slaExceeded: allActionableAttentionApplications.length > 0 ? slaExceeded : (pendingApplications != null ? 0 : null),
          notes: 'Authoritative SLA performance tracked from server-side check deadlines (dueAt, isOverdue). Duration telemetry pending backend contract.',
        }
        : undefined;

      const notSubmittedAppCount = rawWorkersList.filter((w) => {
        const wId = w?.id ? String(w.id) : '';
        if (!wId || workerMap.has(wId)) return false;
        const onb = String(w.onboardingStatus || '').toUpperCase();
        const app = String(w.applicationStatus || '').toUpperCase();
        return onb !== 'DRAFT' && app !== 'DRAFT';
      }).length;

      const statusDistribution: VerificationStatusDistributionItem[] = [
        { status: 'PENDING_REVIEW', label: 'Pending Review', count: pendingApplications ?? 0, color: '#F59E0B' },
        { status: 'IN_REVIEW', label: 'In Review', count: inReview ?? 0, color: '#3B82F6' },
        { status: 'ACTION_REQUIRED', label: 'Corrections Required', count: correctionsRequired ?? 0, color: '#F97316' },
        { status: 'REJECTED', label: 'Rejected', count: rejectedTotal ?? 0, color: '#EF4444' },
        { status: 'RECHECK_DUE', label: 'Re-check Due', count: recheckDue ?? 0, color: '#8B5CF6' },
        { status: 'APPROVED', label: 'Approved', count: approvedTotal ?? (verifiedAndActiveWorkers ?? 0), color: '#10B981' },
        ...(notSubmittedAppCount > 0
          ? [{ status: 'UNSUBMITTED', label: 'Not Submitted', count: notSubmittedAppCount, color: '#64748B' }]
          : []),
      ];

      const openAlerts = dashboardAlerts?.open !== undefined
        ? Number(dashboardAlerts.open)
        : 0;

      const criticalAlerts = dashboardAlerts?.critical !== undefined
        ? Number(dashboardAlerts.critical)
        : 0;

      const warningAlerts = dashboardAlerts?.warning !== undefined
        ? Number(dashboardAlerts.warning)
        : 0;

      const pendingQueueList = parseQueueItems(pendingItems, 'PENDING_REVIEW', 'Start Review').filter((item) => {
        const app = workerMap.get(item.workerId);
        return !app || getAppLevelStatus(app) === 'PENDING_REVIEW';
      });
      const pendingWorkerIds = new Set(pendingQueueList.map((item) => item.workerId));
      for (const app of workerMap.values()) {
        if (getAppLevelStatus(app) === 'PENDING_REVIEW' && !pendingWorkerIds.has(app.workerId)) {
          pendingWorkerIds.add(app.workerId);
          pendingQueueList.push({
            id: app.applicationId || app.workerId,
            workerId: app.workerId,
            workerName: app.applicantName,
            category: app.serviceCategory,
            submissionTime: app.submissionDate || 'Recent',
            pendingCheckTypes: app.rawChecks.map((c) => String(c.checkType || 'KYC Check')),
            status: 'PENDING_REVIEW',
            actionLabel: 'Start Review',
          });
        }
      }

      const rawInReviewQueue = parseQueueItems(activeInReviewItems, 'IN_REVIEW', 'Resume Review').filter((item) => {
        const app = workerMap.get(item.workerId);
        return !app || getAppLevelStatus(app) === 'IN_REVIEW';
      });
      const inReviewWorkerIds = new Set<string>();
      const inReviewQueueList = rawInReviewQueue.filter((item) => {
        if (!item.workerId) return true;
        if (inReviewWorkerIds.has(item.workerId)) return false;
        inReviewWorkerIds.add(item.workerId);
        return true;
      });
      for (const app of workerMap.values()) {
        if (getAppLevelStatus(app) === 'IN_REVIEW' && !inReviewWorkerIds.has(app.workerId)) {
          inReviewWorkerIds.add(app.workerId);
          inReviewQueueList.push({
            id: app.applicationId || app.workerId,
            workerId: app.workerId,
            workerName: app.applicantName,
            category: app.serviceCategory,
            submissionTime: app.submissionDate || 'Recent',
            pendingCheckTypes: ['Final Supervisor Sign-Off'],
            status: 'IN_REVIEW',
            actionLabel: 'Sign-Off / Approve',
          });
        }
      }

      const rawRecheckQueue = parseQueueItems(recheckItems, 'RECHECK_DUE', 'Inspect Expiry').filter((item) => {
        const app = workerMap.get(item.workerId);
        if (!app) return true;
        const appStatus = getAppLevelStatus(app);
        return appStatus === 'RECHECK_DUE' || (appStatus === 'APPROVED' && app.rawChecks.some(isRecheckCheck));
      });
      const seenRecheckWorkers = new Set<string>();
      const recheckQueueList = rawRecheckQueue.filter((item) => {
        if (!item.workerId) return true;
        if (seenRecheckWorkers.has(item.workerId)) return false;
        seenRecheckWorkers.add(item.workerId);
        return true;
      });

      return {
        overview: {
          pendingApplications,
          inReview,
          correctionsRequired,
          recheckDue,
        },
        statusDistribution,
        recentAttentionApplications,
        totalActionableApplications: allActionableAttentionApplications.length,
        slaOverview,
        kpis: {
          registeredWorkers,
          verifiedAndActiveWorkers,
          pendingKycSubmitted: pendingRes?.data?.meta?.totalItems ?? pendingRes?.data?.meta?.total ?? pendingApplications,
          inReview: inReviewRes?.data?.meta?.totalItems ?? inReviewRes?.data?.meta?.total ?? inReview,
          openAlerts,
          criticalAlerts,
          warningAlerts,
          pendingReview: pendingRes?.data?.meta?.totalItems ?? pendingRes?.data?.meta?.total ?? (pendingApplications ?? 0),
          inProgressReview: inReviewRes?.data?.meta?.totalItems ?? inReviewRes?.data?.meta?.total ?? (inReview ?? 0),
          reCheckDue: recheckDue,
          decisionsToday: 0,
          completedReviews: null,
          correctionsRequired,
          overdueReviews: slaExceeded > 0 ? slaExceeded : null,
          avgProcessingTimeMinutes: null,
        },
        queues: {
          PENDING_REVIEW: pendingQueueList,
          IN_REVIEW: inReviewQueueList,
          RECHECK_DUE: recheckQueueList,
          REJECTED: parseQueueItems(rejectedItems, 'REJECTED', 'Inspect Rejection'),
        },
      };
    } catch (err) {
      throw mapHttpErrorToDomainError(err);
    }
  }

  async getSupportExecutiveDashboard(): Promise<SupportExecutiveDashboardData> {
    const parseSupportQueueList = (list: unknown, tabName: string): SupportDashboardQueueItem[] => {
      if (!list) return [];
      if (!Array.isArray(list)) {
        throw new ServerFailureError(`Dashboard contract violation: support queue "${tabName}" must be an array.`);
      }
      return list.map((item, index) => {
        if (!item || typeof item !== 'object') {
          throw new ServerFailureError(`Dashboard contract violation: malformed support item in "${tabName}" at index ${index}.`);
        }
        const q = item as Record<string, unknown>;
        if (!q.id || !q.ticketId || !q.complainantName || !q.roleType || !q.category || !q.disputeCategory || !q.slaIndicator || !q.status || !q.actionLabel) {
          throw new ServerFailureError(`Dashboard contract violation: support item in "${tabName}" at index ${index} missing required fields.`);
        }
        return {
          id: String(q.id),
          ticketId: String(q.ticketId),
          complainantName: String(q.complainantName),
          roleType: (q.roleType as 'CUSTOMER' | 'WORKER') || 'CUSTOMER',
          category: String(q.category),
          disputeCategory: String(q.disputeCategory),
          slaIndicator: (q.slaIndicator as 'NORMAL' | 'AT_RISK' | 'BREACHED') || 'NORMAL',
          status: String(q.status),
          actionLabel: String(q.actionLabel),
          ticketOwner: q.ticketOwner ? String(q.ticketOwner) : (q.assignedToStaffName ? String(q.assignedToStaffName) : undefined),
        };
      });
    };

    const mapTicketToQueueItem = (raw: Record<string, unknown>, defaultAction: string): SupportDashboardQueueItem => {
      const creator = raw.creator as Record<string, unknown> | undefined;
      const roleType = (raw.creatorKind as 'CUSTOMER' | 'WORKER') || (raw.complainantType as 'CUSTOMER' | 'WORKER') || 'CUSTOMER';
      const creatorProfile = creator?.profile as Record<string, unknown> | undefined;
      const workerObj = raw.worker as Record<string, unknown> | undefined;
      const customerObj = raw.customer as Record<string, unknown> | undefined;
      const compUserId = String(raw.creatorUserId || raw.workerId || raw.customerId || raw.complainantId || '');

      const dirName = roleType === 'WORKER'
        ? (getWorkerName(compUserId) || (raw.workerId ? getWorkerName(String(raw.workerId)) : undefined))
        : (getCustomerName(compUserId) || (raw.customerId ? getCustomerName(String(raw.customerId)) : undefined));

      const complainantName = String(
        (typeof raw.complainantName === 'string' && raw.complainantName.trim() && raw.complainantName !== 'Worker' && raw.complainantName !== 'Customer' ? raw.complainantName.trim() : undefined) ||
        (typeof raw.creatorName === 'string' && raw.creatorName.trim() ? raw.creatorName.trim() : undefined) ||
        (typeof creator?.fullName === 'string' && creator.fullName.trim() ? creator.fullName.trim() : undefined) ||
        (typeof creator?.name === 'string' && creator.name.trim() ? creator.name.trim() : undefined) ||
        (typeof creatorProfile?.fullName === 'string' ? (creatorProfile.fullName as string).trim() : undefined) ||
        (typeof creatorProfile?.name === 'string' ? (creatorProfile.name as string).trim() : undefined) ||
        (creator?.firstName ? `${creator.firstName} ${creator.lastName || ''}`.trim() : undefined) ||
        (roleType === 'WORKER' && typeof workerObj?.fullName === 'string' ? (workerObj.fullName as string).trim() : undefined) ||
        (roleType === 'WORKER' && typeof workerObj?.name === 'string' ? (workerObj.name as string).trim() : undefined) ||
        (roleType === 'WORKER' && typeof raw.workerName === 'string' && raw.workerName.trim() ? raw.workerName.trim() : undefined) ||
        (roleType === 'CUSTOMER' && typeof customerObj?.fullName === 'string' ? (customerObj.fullName as string).trim() : undefined) ||
        (roleType === 'CUSTOMER' && typeof customerObj?.name === 'string' ? (customerObj.name as string).trim() : undefined) ||
        (roleType === 'CUSTOMER' && typeof raw.customerName === 'string' && raw.customerName.trim() ? raw.customerName.trim() : undefined) ||
        (roleType === 'WORKER' && typeof raw.subjectWorkerName === 'string' && raw.subjectWorkerName.trim() ? raw.subjectWorkerName.trim() : undefined) ||
        dirName ||
        (roleType === 'CUSTOMER' ? 'Customer' : 'Worker')
      );
      const slaIndicator = classifyTicketSLA(raw, Date.now());

      const assignee = raw.assignee as Record<string, unknown> | undefined;
      const ticketOwner = String(
        raw.assignedToStaffName ||
        assignee?.name ||
        raw.assigneeName ||
        ''
      );

      return {
        id: String(raw.id || raw.ticketId || ''),
        ticketId: String(raw.ticketId || raw.id || ''),
        complainantName,
        roleType: (raw.creatorKind as 'CUSTOMER' | 'WORKER') || (raw.complainantType as 'CUSTOMER' | 'WORKER') || 'CUSTOMER',
        category: (raw.category && typeof raw.category === 'object')
          ? String((raw.category as Record<string, unknown>).name || (raw.category as Record<string, unknown>).code || 'Support')
          : String(raw.category || 'Support'),
        disputeCategory: String(raw.subject || raw.disputeCategory || 'Support Ticket'),
        slaIndicator,
        status: String(raw.status || 'OPEN'),
        actionLabel: defaultAction,
        ticketOwner: ticketOwner || undefined,
      };
    };

    const fetchAllSupportTickets = async (): Promise<{
      rawTickets: Record<string, unknown>[];
      metaTotal?: number;
    }> => {
      const firstRes = await httpClient.get<{
        success: boolean;
        data: Record<string, unknown>[];
        meta?: { total?: number; totalItems?: number };
      }>('/admin/support/tickets', { params: { limit: 100 } });

      const firstItems = Array.isArray(firstRes.data?.data) ? firstRes.data.data : [];
      const metaObj = firstRes.data?.meta;
      const metaTotal = typeof metaObj?.total === 'number'
        ? metaObj.total
        : (typeof metaObj?.totalItems === 'number' ? metaObj.totalItems : undefined);

      if (typeof metaTotal === 'number' && metaTotal > firstItems.length && firstItems.length > 0) {
        const totalPages = Math.min(Math.ceil(metaTotal / 100), 10);
        const extraResponses = await Promise.all(
          Array.from({ length: totalPages - 1 }, (_, i) =>
            httpClient.get<{ data?: Record<string, unknown>[] }>('/admin/support/tickets', {
              params: { page: i + 2, limit: 100 },
            })
          )
        );
        const seen = new Set(firstItems.map((t) => String(t.id || t.ticketId || '')));
        const combined = [...firstItems];
        for (const pRes of extraResponses) {
          const items = Array.isArray(pRes.data?.data) ? pRes.data.data : [];
          for (const item of items) {
            const key = String(item.id || item.ticketId || '');
            if (!key || !seen.has(key)) {
              if (key) seen.add(key);
              combined.push(item);
            }
          }
        }
        return { rawTickets: combined, metaTotal };
      }

      return { rawTickets: firstItems, metaTotal };
    };

    const deriveRecentActivity = (rawTickets: Record<string, unknown>[]): SupportRecentActivityItem[] => {
      const events = rawTickets
        .map((t) => {
          const item = mapTicketToQueueItem(t, 'View Ticket');
          if (!item.ticketId) return null;

          const status = String(t.status || 'OPEN').toUpperCase();
          const createdAt = t.createdAt ? String(t.createdAt) : '';
          const updatedAt = t.updatedAt ? String(t.updatedAt) : '';
          const assignedAt = t.assignedAt ? String(t.assignedAt) : '';
          const escalatedAt = t.escalatedAt ? String(t.escalatedAt) : '';
          const closedAt = t.closedAt ? String(t.closedAt) : '';

          let activityType: SupportActivityType = 'CREATED';
          let activityLabel = 'Ticket Created';
          let timestamp = createdAt || updatedAt;

          if (status === 'CLOSED' || status === 'RESOLVED' || Boolean(closedAt)) {
            activityType = 'RESOLVED';
            activityLabel = 'Ticket Resolved';
            timestamp = closedAt || updatedAt || createdAt;
          } else if (status === 'ESCALATED' || status === 'REPLACEMENT_INITIATED' || Boolean(escalatedAt)) {
            activityType = 'ESCALATED';
            activityLabel = 'Ticket Escalated';
            timestamp = escalatedAt || updatedAt || createdAt;
          } else {
            const createdMs = createdAt ? Date.parse(createdAt) : NaN;
            const updatedMs = updatedAt ? Date.parse(updatedAt) : NaN;
            const wasUpdatedAfterCreation =
              (!isNaN(createdMs) && !isNaN(updatedMs) && Math.abs(updatedMs - createdMs) > 1000) ||
              Boolean(assignedAt) ||
              status === 'IN_PROGRESS' ||
              status === 'INVESTIGATION_PENDING' ||
              status === 'ASSIGNED';
            if (wasUpdatedAfterCreation) {
              activityType = 'UPDATED';
              activityLabel = 'Ticket Updated';
              timestamp = updatedAt || assignedAt || createdAt;
            }
          }

          const updatedAtMs = t.updatedAt ? Date.parse(String(t.updatedAt)) : NaN;
          const etag = !isNaN(updatedAtMs) ? `"${updatedAtMs}"` : undefined;
          const sortMs = timestamp ? Date.parse(timestamp) : NaN;
          return {
            sortMs: isNaN(sortMs) ? 0 : sortMs,
            entry: {
              id: item.id,
              ticketId: item.ticketId,
              etag,
              activityType,
              activityLabel,
              timestamp,
              status: item.status,
              complainantName: item.complainantName,
              roleType: item.roleType,
              category: item.category,
              disputeCategory: item.disputeCategory,
              slaIndicator: item.slaIndicator,
            } satisfies SupportRecentActivityItem,
          };
        })
        .filter((x): x is NonNullable<typeof x> => x !== null);

      events.sort((a, b) => b.sortMs - a.sortMs);
      return events.slice(0, 8).map((e) => e.entry);
    };

    const buildSupportFromTickets = (
      rawTickets: Record<string, unknown>[],
      metaTotal: number | undefined,
      complaintsSection?: Record<string, unknown>,
      rawQueues?: Record<string, unknown>
    ): SupportExecutiveDashboardData => {
      const currentUser = useAuthStore.getState().user;
      const currentUserId = currentUser?.id;
      const currentUserName = currentUser?.name;
      const now = Date.now();

      const openTicketsList = rawTickets.filter((t) => !t.status || t.status === 'OPEN' || t.status === 'CREATED');
      const unassignedTickets = rawTickets.filter((t) => {
        const s = String(t.status || '').toUpperCase();
        if (
          s === 'CLOSED' ||
          s === 'RESOLVED' ||
          s === 'ESCALATED' ||
          s === 'IN_PROGRESS' ||
          s === 'ASSIGNED' ||
          s === 'INVESTIGATION_PENDING'
        ) {
          return false;
        }
        return !t.assignedToUserId && !t.assignedToStaffId && !t.assigneeUserId && !t.assignedAt;
      });
      const myCasesTickets = rawTickets.filter((t) => {
        if (t.status === 'CLOSED' || t.status === 'RESOLVED') return false;
        if (currentUserId && (t.assignedToUserId === currentUserId || t.assignedToStaffId === currentUserId || t.assigneeUserId === currentUserId)) return true;
        if (currentUserName && typeof t.assignedToStaffName === 'string' && t.assignedToStaffName.toLowerCase().includes(currentUserName.toLowerCase())) return true;
        return false;
      });
      const inProgressTickets = rawTickets.filter(
        (t) => t.status === 'IN_PROGRESS' || t.status === 'INVESTIGATION_PENDING' || t.status === 'ASSIGNED'
      );
      const escalatedTicketsList = rawTickets.filter(
        (t) =>
          t.status === 'ESCALATED' ||
          t.status === 'REPLACEMENT_INITIATED' ||
          (Boolean(t.escalatedAt) && t.status !== 'CLOSED' && t.status !== 'RESOLVED')
      );
      const resolvedTicketsList = rawTickets.filter(
        (t) => t.status === 'CLOSED' || t.status === 'RESOLVED' || Boolean(t.closedAt)
      );

      let slaNormalCount = 0;
      let slaAtRiskClassified = 0;
      let slaBreachedClassified = 0;
      for (const t of rawTickets) {
        const tier = classifyTicketSLA(t, now);
        if (tier === 'BREACHED') slaBreachedClassified++;
        else if (tier === 'AT_RISK') slaAtRiskClassified++;
        else slaNormalCount++;
      }

      const slaImminentBreach = rawTickets.filter((t) => {
        if (t.status === 'CLOSED' || t.status === 'RESOLVED') return false;
        if (Boolean(t.slaBreachedAt) || t.slaStatus === 'BREACHED') return false;
        if (t.slaStatus === 'AT_RISK') return true;
        if (t.dueAt) {
          const dueMs = new Date(String(t.dueAt)).getTime();
          return !isNaN(dueMs) && (dueMs - now <= 24 * 3600 * 1000);
        }
        return false;
      }).length;

      const atRiskQueueTickets = rawTickets.filter(
        (t) =>
          Boolean(t.slaBreachedAt) ||
          t.slaStatus === 'AT_RISK' ||
          t.slaStatus === 'BREACHED' ||
          (t.dueAt && t.status !== 'CLOSED' && t.status !== 'RESOLVED' && (new Date(String(t.dueAt)).getTime() - now <= 24 * 3600 * 1000))
      );

      const openCount = complaintsSection?.open !== undefined ? Number(complaintsSection.open) : openTicketsList.length;
      const inInvestigationCount = complaintsSection?.inProgress !== undefined ? Number(complaintsSection.inProgress) : inProgressTickets.length;
      const escalatedCount = complaintsSection?.escalated !== undefined ? Number(complaintsSection.escalated) : escalatedTicketsList.length;
      const resolvedCount = resolvedTicketsList.length;
      const totalTickets = typeof metaTotal === 'number'
        ? metaTotal
        : rawTickets.length > 0
          ? rawTickets.length
          : openCount + inInvestigationCount + escalatedCount + resolvedCount;

      const queues: SupportDashboardQueues =
        rawQueues && ('AT_RISK' in rawQueues || 'UNASSIGNED' in rawQueues)
          ? {
            ALL: 'ALL' in rawQueues ? parseSupportQueueList(rawQueues.ALL, 'ALL') : undefined,
            AT_RISK: parseSupportQueueList(rawQueues.AT_RISK, 'AT_RISK'),
            UNASSIGNED: parseSupportQueueList(rawQueues.UNASSIGNED, 'UNASSIGNED'),
            MY_CASES: parseSupportQueueList(rawQueues.MY_CASES, 'MY_CASES'),
            IN_PROGRESS: 'IN_PROGRESS' in rawQueues ? parseSupportQueueList(rawQueues.IN_PROGRESS, 'IN_PROGRESS') : undefined,
            ESCALATED: parseSupportQueueList(rawQueues.ESCALATED, 'ESCALATED'),
            RESOLVED: 'RESOLVED' in rawQueues ? parseSupportQueueList(rawQueues.RESOLVED, 'RESOLVED') : undefined,
          }
          : {
            ALL: rawTickets.map((t) => mapTicketToQueueItem(t, 'View Ticket')),
            AT_RISK: atRiskQueueTickets.map((t) => mapTicketToQueueItem(t, 'Mediate Dispute')),
            UNASSIGNED: unassignedTickets.map((t) => mapTicketToQueueItem(t, 'Claim Ticket')),
            MY_CASES: myCasesTickets.map((t) => mapTicketToQueueItem(t, 'Open Call Logs')),
            IN_PROGRESS: inProgressTickets.map((t) => mapTicketToQueueItem(t, 'Investigate')),
            ESCALATED: escalatedTicketsList.map((t) => mapTicketToQueueItem(t, 'View Ops Status')),
            RESOLVED: resolvedTicketsList.map((t) => mapTicketToQueueItem(t, 'Inspect Record')),
          };

      const analytics: SupportExecutiveAnalyticsData = {
        openTickets: openCount,
        inInvestigationTickets: inInvestigationCount,
        escalatedTickets: escalatedCount,
        resolvedTickets: resolvedCount,
        slaAtRiskOrBreached: rawTickets.length > 0 || totalTickets === 0 ? slaAtRiskClassified + slaBreachedClassified : null,
        statusDistribution: buildSupportStatusDistribution(openCount, inInvestigationCount, escalatedCount, resolvedCount),
        slaMonitoring:
          rawTickets.length > 0 || totalTickets === 0
            ? {
              normal: slaNormalCount,
              atRisk: slaAtRiskClassified,
              breached: slaBreachedClassified,
              notes: 'Classified from backend slaBreachedAt, active dueAt deadlines (<=24h at risk), and ticket status.',
            }
            : null,
        recentActivity: deriveRecentActivity(rawTickets),
      };

      if (complaintsSection) {
        const openUnassignedGrievances = parseOptionalMetric(
          complaintsSection.unassigned ?? complaintsSection.open,
          'complaints.open'
        );
        const myActiveCases = parseOptionalMetric(
          complaintsSection.inProgress ?? complaintsSection.investigationPending,
          'complaints.inProgress'
        );
        const slaAtRiskCount: number | null = null;
        const slaBreachedCount = complaintsSection.escalated !== undefined
          ? parseOptionalMetric(complaintsSection.escalated, 'complaints.escalated')
          : null;
        const resolvedTodayCount: number | null = null;

        return {
          kpis: {
            totalTickets,
            unassignedTickets: complaintsSection.unassigned !== undefined ? Number(complaintsSection.unassigned) : unassignedTickets.length,
            myAssignedTickets: myCasesTickets.length,
            inProgressTickets: inInvestigationCount,
            slaImminentBreach,
            escalatedTickets: escalatedCount,
            resolvedTickets: resolvedCount,
            openUnassignedGrievances,
            myActiveCases,
            slaAtRiskCount,
            slaBreachedCount,
            resolvedTodayCount,
          },
          queues,
          analytics,
        };
      }

      const hasExplicitAtRisk = rawTickets.some((t) => t.slaStatus === 'AT_RISK');
      const slaAtRiskCount: number | null = hasExplicitAtRisk
        ? rawTickets.filter((t) => t.slaStatus === 'AT_RISK').length
        : null;
      const slaBreachedCount = rawTickets.filter((t) => Boolean(t.slaBreachedAt) || t.slaStatus === 'BREACHED').length;
      const todayIso = new Date().toISOString().split('T')[0];
      const resolvedToday = rawTickets.filter(
        (t) => (t.status === 'CLOSED' || t.status === 'RESOLVED') && t.closedAt && String(t.closedAt).startsWith(todayIso)
      ).length;
      const hasClosedTickets = rawTickets.some((t) => t.status === 'CLOSED' || t.status === 'RESOLVED');

      return {
        kpis: {
          totalTickets,
          unassignedTickets: unassignedTickets.length,
          myAssignedTickets: myCasesTickets.length,
          inProgressTickets: inProgressTickets.length,
          slaImminentBreach,
          escalatedTickets: escalatedTicketsList.length,
          resolvedTickets: resolvedTicketsList.length,
          openUnassignedGrievances: unassignedTickets.length,
          myActiveCases: myCasesTickets.length,
          slaAtRiskCount,
          slaBreachedCount,
          resolvedTodayCount: hasClosedTickets ? resolvedToday : null,
        },
        queues,
        analytics,
      };
    };

    try {
      let complaintsSection: Record<string, unknown> | undefined;
      let rawQueues: Record<string, unknown> | undefined;

      // Fetch /admin/dashboard and /admin/support/tickets concurrently instead of sequentially
      const [dashboardResult, ticketsResult] = await Promise.all([
        httpClient
          .get<Record<string, unknown>>('/admin/dashboard')
          .then((value) => ({ ok: true as const, value }))
          .catch((error: unknown) => ({ ok: false as const, error })),
        fetchAllSupportTickets()
          .then((value) => ({ ok: true as const, value }))
          .catch((error: unknown) => ({ ok: false as const, error })),
      ]);

      if (!dashboardResult.ok) {
        if (dashboardResult.error instanceof ServerFailureError) {
          throw dashboardResult.error;
        }
      } else {
        const root = dashboardResult.value.data;
        if (root && typeof root === 'object') {
          const raw = (root.data && typeof root.data === 'object' && !Array.isArray(root.data))
            ? (root.data as Record<string, unknown>)
            : root;

          const kpisRecord = (raw.kpis && typeof raw.kpis === 'object' && !Array.isArray(raw.kpis))
            ? (raw.kpis as Record<string, unknown>)
            : undefined;

          if (
            kpisRecord ||
            ('openUnassignedGrievances' in raw) ||
            ('unassignedTickets' in raw) ||
            ('openTickets' in raw)
          ) {
            const metricsSource = kpisRecord || raw;
            const openUnassignedGrievances = parseRequiredMetric(
              metricsSource.openUnassignedGrievances ?? metricsSource.unassignedTickets ?? metricsSource.openTickets,
              'openUnassignedGrievances'
            );
            const myActiveCases = parseRequiredMetric(
              metricsSource.myActiveCases ?? metricsSource.assignedTickets,
              'myActiveCases'
            );
            const slaAtRiskCount = metricsSource.slaAtRiskCount !== undefined
              ? parseOptionalMetric(metricsSource.slaAtRiskCount, 'slaAtRiskCount')
              : null;
            const slaBreachedCount = parseRequiredMetric(
              metricsSource.slaBreachedCount ?? metricsSource.breachedTickets,
              'slaBreachedCount'
            );
            const resolvedTodayCount = parseRequiredMetric(
              metricsSource.resolvedTodayCount ?? metricsSource.resolvedTickets,
              'resolvedTodayCount'
            );

            if (!('queues' in raw) || !raw.queues || typeof raw.queues !== 'object') {
              throw new ServerFailureError('Dashboard contract violation: missing or malformed support queues.');
            }

            const rawLegacyQueues = raw.queues as Record<string, unknown>;
            const parsedQueues: SupportDashboardQueues = {
              AT_RISK: parseSupportQueueList(rawLegacyQueues.AT_RISK, 'AT_RISK'),
              UNASSIGNED: parseSupportQueueList(rawLegacyQueues.UNASSIGNED, 'UNASSIGNED'),
              MY_CASES: parseSupportQueueList(rawLegacyQueues.MY_CASES, 'MY_CASES'),
              ESCALATED: parseSupportQueueList(rawLegacyQueues.ESCALATED, 'ESCALATED'),
            };

            const totalTickets = typeof metricsSource.totalTickets === 'number'
              ? metricsSource.totalTickets
              : (openUnassignedGrievances ?? 0) + (myActiveCases ?? 0) + (slaBreachedCount ?? 0) + (resolvedTodayCount ?? 0);
            const unassignedTickets = typeof metricsSource.unassignedTickets === 'number'
              ? metricsSource.unassignedTickets
              : openUnassignedGrievances;
            const myAssignedTickets = typeof metricsSource.myAssignedTickets === 'number'
              ? metricsSource.myAssignedTickets
              : myActiveCases;
            const inProgressTickets = typeof metricsSource.inProgressTickets === 'number'
              ? metricsSource.inProgressTickets
              : myActiveCases;
            const slaImminentBreach = typeof metricsSource.slaImminentBreach === 'number'
              ? metricsSource.slaImminentBreach
              : (slaAtRiskCount ?? 0);
            const escalatedTickets = typeof metricsSource.escalatedTickets === 'number'
              ? metricsSource.escalatedTickets
              : slaBreachedCount;
            const resolvedTickets = typeof metricsSource.resolvedTickets === 'number'
              ? metricsSource.resolvedTickets
              : resolvedTodayCount;

            const combinedLegacyItems = [
              ...parsedQueues.AT_RISK,
              ...parsedQueues.UNASSIGNED,
              ...parsedQueues.MY_CASES,
              ...parsedQueues.ESCALATED,
            ];

            return {
              kpis: {
                totalTickets,
                unassignedTickets,
                myAssignedTickets,
                inProgressTickets,
                slaImminentBreach,
                escalatedTickets,
                resolvedTickets,
                openUnassignedGrievances,
                myActiveCases,
                slaAtRiskCount,
                slaBreachedCount,
                resolvedTodayCount,
              },
              queues: parsedQueues,
              analytics: {
                openTickets: unassignedTickets,
                inInvestigationTickets: inProgressTickets,
                escalatedTickets,
                resolvedTickets,
                slaAtRiskOrBreached:
                  slaAtRiskCount !== null && slaBreachedCount !== null
                    ? slaAtRiskCount + slaBreachedCount
                    : null,
                statusDistribution: buildSupportStatusDistribution(
                  unassignedTickets ?? 0,
                  inProgressTickets ?? 0,
                  escalatedTickets ?? 0,
                  resolvedTickets ?? 0
                ),
                slaMonitoring:
                  totalTickets === 0
                    ? { normal: 0, atRisk: 0, breached: 0 }
                    : slaAtRiskCount !== null && slaBreachedCount !== null
                      ? {
                        normal: Math.max(0, totalTickets - slaAtRiskCount - slaBreachedCount),
                        atRisk: slaAtRiskCount,
                        breached: slaBreachedCount,
                      }
                      : null,
                recentActivity: buildRecentActivityFromQueueItems(combinedLegacyItems),
              },
            };
          }

          if (raw.sections && typeof raw.sections === 'object' && !Array.isArray(raw.sections)) {
            const sections = raw.sections as Record<string, unknown>;
            if (sections.complaints && typeof sections.complaints === 'object') {
              complaintsSection = sections.complaints as Record<string, unknown>;
            }
          }

          if (raw.queues && typeof raw.queues === 'object') {
            rawQueues = raw.queues as Record<string, unknown>;
          }
        }
      }

      if (!ticketsResult.ok) {
        throw ticketsResult.error;
      }
      const { rawTickets, metaTotal } = ticketsResult.value;

      return buildSupportFromTickets(rawTickets, metaTotal, complaintsSection, rawQueues);
    } catch (err) {
      throw mapHttpErrorToDomainError(err);
    }
  }

  async getOperationalAlerts(filter?: OperationalAlertFilter): Promise<PaginatedOperationalAlerts> {
    try {
      const page = filter?.page || 1;
      const limit = filter?.limit || 20;
      const params: Record<string, string | number> = { page, limit };
      if (filter?.status && filter.status !== 'ALL') params.status = filter.status;
      if (filter?.severity && filter.severity !== 'ALL') params.severity = filter.severity;

      const res = await httpClient.get<{
        data?: Array<Record<string, unknown>>;
        meta?: { page?: number; limit?: number; total?: number; totalPages?: number };
      }>('/admin/alerts', { params });

      const rawList = Array.isArray(res.data?.data)
        ? res.data.data
        : Array.isArray(res.data)
          ? (res.data as unknown as Array<Record<string, unknown>>)
          : [];
      const meta = res.data?.meta;

      const items: OperationalAlertItem[] = rawList.map((a) => ({
        id: String(a.id || ''),
        type: String(a.type || 'OPERATIONAL_ALERT'),
        severity: String(a.severity || 'INFO'),
        status: String(a.status || 'OPEN'),
        title: String(a.title || a.type || 'Operational Alert'),
        entityType: a.entityType ? String(a.entityType) : undefined,
        entityId: a.entityId ? String(a.entityId) : undefined,
        detail: a.detail && typeof a.detail === 'object' ? (a.detail as Record<string, unknown>) : undefined,
        occurrences: Number(a.occurrences ?? 1),
        createdAt: String(a.createdAt || ''),
        lastSeenAt: a.lastSeenAt ? String(a.lastSeenAt) : undefined,
        acknowledgedAt: a.acknowledgedAt ? String(a.acknowledgedAt) : null,
        resolvedAt: a.resolvedAt ? String(a.resolvedAt) : null,
        resolutionNote: a.resolutionNote ? String(a.resolutionNote) : null,
      }));

      const total = Number(meta?.total ?? items.length);
      return {
        items,
        total,
        page: Number(meta?.page ?? page),
        limit: Number(meta?.limit ?? limit),
        totalPages: Number(meta?.totalPages ?? Math.max(1, Math.ceil(total / limit))),
      };
    } catch (err) {
      throw mapHttpErrorToDomainError(err);
    }
  }

  async acknowledgeAlert(alertId: string): Promise<void> {
    try {
      await httpClient.post(`/admin/alerts/${encodeURIComponent(alertId)}/acknowledge`);
    } catch (err) {
      throw mapHttpErrorToDomainError(err);
    }
  }

  async resolveAlert(alertId: string, note: string): Promise<void> {
    try {
      await httpClient.post(`/admin/alerts/${encodeURIComponent(alertId)}/resolve`, {
        note: note.trim(),
      });
    } catch (err) {
      throw mapHttpErrorToDomainError(err);
    }
  }
}

export { RealDashboardRepository as DashboardRepositoryImpl };

export const createDashboardRepository = (
  useMock: boolean = env.VITE_USE_MOCK_AUTH
): IDashboardRepository => {
  return useMock ? new MockDashboardRepository() : new RealDashboardRepository();
};

export const dashboardRepository = createDashboardRepository();
