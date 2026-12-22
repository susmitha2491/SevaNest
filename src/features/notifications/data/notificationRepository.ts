import { httpClient } from '../../../core/api/httpClient';
import { findRecordInPaginatedList } from '../../../core/api/entityResolution';
import { env } from '../../../core/config/env';
import { useAuthStore } from '../../../core/auth/authStore';
import { AdminUser } from '../../../core/auth/authTypes';
import { hasPermission, PERMISSIONS } from '../../../core/rbac/permissions';
import { NotFoundError, ForbiddenError, UnauthorizedError } from '../../../core/errors/DomainError';
import { mapHttpErrorToDomainError } from '../../../core/errors/errorMapper';
import {
  getCustomerName,
  getWorkerName,
  preloadCustomerPhones,
  preloadWorkerPhones,
  setCustomerName,
  setWorkerName,
} from '../../../core/utils/phoneDirectory';
import { formatCheckTypeLabel } from '../../verification/domain/verificationHistory';
import { formatBookingReference } from '../../attendance/utils/attendanceHelpers';
import { formatDateIST } from '../../../shared/formatters/dateTime';
import {
  INotificationRepository,
  NotificationCategory,
  NotificationFilter,
  NotificationItem,
  NotificationPageResult,
  NotificationRoute,
} from '../domain/types';
import { isNotificationCategoryAuthorized } from '../domain/notificationFormatting';

interface WorkerLookupEntry {
  workerId: string;
  userId?: string;
  name: string;
  status?: string;
}

const WORKER_LOOKUP_CACHE_TTL_MS = 30_000;
let workerLookupCache: {
  expiresAt: number;
  byId: Map<string, WorkerLookupEntry>;
} | null = null;

export function clearNotificationWorkerLookupCache(): void {
  workerLookupCache = null;
}

interface CustomerLookupEntry {
  customerId: string;
  userId?: string;
  name: string;
  verificationStatus?: string;
  accountStatus?: string;
}

let customerLookupCache: {
  expiresAt: number;
  byId: Map<string, CustomerLookupEntry>;
} | null = null;

export function clearNotificationCustomerLookupCache(): void {
  customerLookupCache = null;
}

interface BookingLookupEntry {
  id: string;
  bookingRef: string;
  customerUserId?: string;
  customerName?: string;
  workerId?: string;
  workerName?: string;
  serviceCategory?: string;
  status?: string;
}

let bookingLookupCache: {
  expiresAt: number;
  byId: Map<string, BookingLookupEntry>;
} | null = null;

export function clearNotificationBookingLookupCache(): void {
  bookingLookupCache = null;
}

interface PaymentLookupEntry {
  id: string;
  bookingId?: string;
  bookingRef?: string;
  transactionRef?: string;
  amountText?: string;
  status?: string;
  customerName?: string;
  workerName?: string;
}

let paymentLookupCache: {
  expiresAt: number;
  byId: Map<string, PaymentLookupEntry>;
} | null = null;

export function clearNotificationPaymentLookupCache(): void {
  paymentLookupCache = null;
}

interface RatingLookupEntry {
  id: string;
  bookingId?: string;
  bookingRef?: string;
  workerId?: string;
  workerName?: string;
  customerUserId?: string;
  customerName?: string;
  score?: number;
  review?: string;
}

let ratingLookupCache: {
  expiresAt: number;
  byId: Map<string, RatingLookupEntry>;
} | null = null;

export function clearNotificationRatingLookupCache(): void {
  ratingLookupCache = null;
}

export function clearNotificationAllEntityCaches(): void {
  workerLookupCache = null;
  customerLookupCache = null;
  bookingLookupCache = null;
  paymentLookupCache = null;
  ratingLookupCache = null;
  supportTicketLookupCache = null;
}

interface SupportTicketLookupEntry {
  id: string;
  complainantName?: string;
  complainantType?: 'CUSTOMER' | 'WORKER';
  subject?: string;
  description?: string;
  priority?: string;
  creatorUserId?: string;
}

const SUPPORT_LOOKUP_CACHE_TTL_MS = 30_000;
let supportTicketLookupCache: {
  expiresAt: number;
  byId: Map<string, SupportTicketLookupEntry>;
} | null = null;

export function clearNotificationSupportLookupCache(): void {
  supportTicketLookupCache = null;
}

function normalizeText(value: unknown): string | undefined {
  if (typeof value !== 'string') return undefined;
  const trimmed = value.trim();
  return trimmed.length > 0 ? trimmed : undefined;
}

const GENERIC_PERSON_NAMES = new Set([
  'customer',
  'worker',
  'user',
  'unknown',
  'not provided',
  'n/a',
  'na',
  '—',
  '-',
]);

function sanitizeRealName(value: unknown): string | undefined {
  const s = normalizeText(value);
  if (!s) return undefined;
  return GENERIC_PERSON_NAMES.has(s.toLowerCase()) ? undefined : s;
}

function extractInlineWorkerName(raw: Record<string, unknown>, metadata?: Record<string, unknown>): string | undefined {
  const nestedWorker = raw.worker && typeof raw.worker === 'object' ? (raw.worker as Record<string, unknown>) : undefined;
  const nestedApplicant =
    raw.applicant && typeof raw.applicant === 'object' ? (raw.applicant as Record<string, unknown>) : undefined;
  return (
    sanitizeRealName(raw.workerName) ||
    sanitizeRealName(raw.applicantName) ||
    sanitizeRealName(raw.fullName) ||
    sanitizeRealName(nestedWorker?.name) ||
    sanitizeRealName(nestedWorker?.fullName) ||
    sanitizeRealName(nestedApplicant?.name) ||
    sanitizeRealName(metadata?.workerName) ||
    sanitizeRealName(metadata?.applicantName) ||
    sanitizeRealName(metadata?.fullName) ||
    sanitizeRealName(metadata?.name)
  );
}

function extractCheckType(
  raw: Record<string, unknown>,
  rawBody: string,
  metadata?: Record<string, unknown>
): string | undefined {
  const direct = normalizeText(raw.checkType) || normalizeText(metadata?.checkType);
  if (direct) return direct.toUpperCase();

  const patterns = [
    /\bA\s+([A-Z_]+)\s+verification\s+check\s+was\s+submitted/i,
    /\bsubmitted\s+for\s+([A-Z_]+)\s+verification/i,
    /\b(?:worker(?:'s|s)?\s+)?([A-Z][A-Z_]{2,})\s+verification\s+(?:check|documents?|is\s+due|re-?check|approved|rejected)/i,
  ];
  for (const re of patterns) {
    const match = rawBody.match(re);
    if (match?.[1]) {
      return match[1].toUpperCase();
    }
  }
  return undefined;
}

function isUpdatedOrCorrectionDocNotification(
  eventUpper: string,
  rawTitle: string,
  rawBody: string,
  metadata?: Record<string, unknown>
): boolean {
  if (
    eventUpper === 'DOCUMENTS_RESUBMITTED' ||
    eventUpper === 'DOCUMENT_REUPLOADED' ||
    eventUpper === 'CORRECTIONS_SUBMITTED' ||
    metadata?.isCorrection === true ||
    metadata?.isResubmission === true
  ) {
    return true;
  }
  if (eventUpper === 'DOCUMENTS_SUBMITTED') {
    const lowerTitle = rawTitle.toLowerCase();
    const lowerBody = rawBody.toLowerCase();
    return lowerTitle.includes('updated') || lowerBody.startsWith('updated documents');
  }
  return false;
}

function isApplicationReopenedEvent(eventUpper: string): boolean {
  return (
    eventUpper === 'APPLICATION_REOPENED' ||
    eventUpper === 'WORKER_APPLICATION_REOPENED' ||
    eventUpper === 'APPLICATION_RECONSIDERED' ||
    eventUpper === 'WORKER_RECONSIDERED' ||
    eventUpper === 'WORKER_APPLICATION_RECONSIDERED'
  );
}

function isWorkerOrVerificationEvent(eventUpper: string, routeType?: string): boolean {
  return (
    routeType === 'worker' ||
    routeType === 'verification' ||
    eventUpper === 'WORKER_REGISTERED' ||
    eventUpper === 'APPLICATION_SUBMITTED' ||
    eventUpper === 'WORKER_APPLICATION_SUBMITTED' ||
    eventUpper === 'DOCUMENTS_SUBMITTED' ||
    eventUpper === 'DOCUMENTS_RESUBMITTED' ||
    eventUpper === 'DOCUMENT_REUPLOADED' ||
    eventUpper === 'CORRECTIONS_SUBMITTED' ||
    eventUpper === 'CHECK_SUBMITTED' ||
    eventUpper === 'VERIFICATION_CHECK_SUBMITTED' ||
    eventUpper === 'VERIFICATION_APPROVED' ||
    eventUpper === 'VERIFICATION_REJECTED' ||
    eventUpper === 'WORKER_VERIFIED' ||
    eventUpper === 'WORKER_ACTIVATED' ||
    eventUpper === 'APPLICATION_REJECTED' ||
    eventUpper === 'WORKER_REJECTED' ||
    eventUpper === 'WORKER_APPLICATION_REJECTED' ||
    isApplicationReopenedEvent(eventUpper) ||
    eventUpper === 'RECHECK_DUE' ||
    eventUpper === 'WORKER_RECHECK_DUE'
  );
}

function extractWorkerRowsFromPayload(payload: unknown): Array<Record<string, unknown>> {
  const list = Array.isArray(payload)
    ? payload
    : payload && typeof payload === 'object'
      ? Array.isArray((payload as Record<string, unknown>).data)
        ? ((payload as Record<string, unknown>).data as unknown[])
        : Array.isArray((payload as Record<string, unknown>).items)
          ? ((payload as Record<string, unknown>).items as unknown[])
          : []
      : [];
  // Filter strictly to worker record shapes so mocked /notifications payloads in unit tests are ignored cleanly.
  return list.filter(
    (item): item is Record<string, unknown> =>
      Boolean(item) &&
      typeof item === 'object' &&
      typeof (item as Record<string, unknown>).id === 'string' &&
      (typeof (item as Record<string, unknown>).name === 'string' ||
        typeof (item as Record<string, unknown>).fullName === 'string') &&
      !('event' in (item as Record<string, unknown>))
  );
}

async function resolveWorkerLookupMap(targetIds: string[]): Promise<Map<string, WorkerLookupEntry>> {
  const uniqueIds = [...new Set(targetIds.map((id) => id.trim()).filter(Boolean))];
  if (uniqueIds.length === 0) return new Map();

  const now = Date.now();
  if (workerLookupCache && workerLookupCache.expiresAt > now) {
    const allHit = uniqueIds.every((id) => workerLookupCache!.byId.has(id));
    if (allHit) {
      return workerLookupCache.byId;
    }
  }

  const byId = new Map<string, WorkerLookupEntry>(workerLookupCache?.byId);
  const hasAll = () => uniqueIds.every((id) => byId.has(id));

  try {
    const limit = 100;
    const firstRes = await httpClient.get<unknown>('/admin/workers', { params: { limit, page: 1 } });
    const firstRows = extractWorkerRowsFromPayload(firstRes?.data);
    for (const row of firstRows) {
      const workerId = String(row.id);
      const userId = typeof row.userId === 'string' ? row.userId : undefined;
      const name = sanitizeRealName(row.name ?? row.fullName);
      if (!name) continue;
      const rawStatus =
        normalizeText(row.activationStatus) ||
        normalizeText(row.onboardingStatus) ||
        normalizeText(row.status);
      setWorkerName(workerId, name);
      if (userId) setWorkerName(userId, name);
      const entry: WorkerLookupEntry = { workerId, userId, name, status: rawStatus };
      byId.set(workerId, entry);
      if (userId) byId.set(userId, entry);
    }

    if (!hasAll() && firstRows.length > 0 && firstRes?.data && typeof firstRes.data === 'object') {
      const root = firstRes.data as Record<string, unknown>;
      const meta = (root.meta && typeof root.meta === 'object' ? root.meta : {}) as Record<string, unknown>;
      const totalPagesRaw = Number(meta.totalPages ?? root.totalPages);
      const totalRaw = Number(meta.total ?? meta.totalItems ?? root.total);
      const totalPages = Number.isFinite(totalPagesRaw) && totalPagesRaw >= 1
        ? Math.min(totalPagesRaw, 10)
        : Number.isFinite(totalRaw) && totalRaw > 0
          ? Math.min(Math.ceil(totalRaw / limit), 10)
          : 1;

      for (let page = 2; page <= totalPages && !hasAll(); page++) {
        const pageRes = await httpClient
          .get<unknown>('/admin/workers', { params: { limit, page } })
          .catch(() => null);
        const rows = extractWorkerRowsFromPayload(pageRes?.data);
        if (rows.length === 0) break;
        for (const row of rows) {
          const workerId = String(row.id);
          const userId = typeof row.userId === 'string' ? row.userId : undefined;
          const name = sanitizeRealName(row.name ?? row.fullName);
          if (!name) continue;
          const rawStatus =
            normalizeText(row.activationStatus) ||
            normalizeText(row.onboardingStatus) ||
            normalizeText(row.status);
          setWorkerName(workerId, name);
          if (userId) setWorkerName(userId, name);
          const entry: WorkerLookupEntry = { workerId, userId, name, status: rawStatus };
          byId.set(workerId, entry);
          if (userId) byId.set(userId, entry);
        }
      }
    }

    if (byId.size > 0) {
      workerLookupCache = { expiresAt: now + WORKER_LOOKUP_CACHE_TTL_MS, byId };
    }
  } catch {
    // Preserve raw/anonymous copy if /admin/workers is unavailable or unauthorized for this caller
  }

  return byId;
}

function sanitizeComplainantName(value: unknown): string | undefined {
  return sanitizeRealName(value);
}

function normalizeComplainantType(value: unknown): 'CUSTOMER' | 'WORKER' | undefined {
  const upper = typeof value === 'string' ? value.trim().toUpperCase() : '';
  if (upper === 'CUSTOMER' || upper === 'WORKER') return upper;
  return undefined;
}

function normalizeTicketPriority(value: unknown): string | undefined {
  const upper = typeof value === 'string' ? value.trim().toUpperCase() : '';
  if (upper === 'LOW' || upper === 'MEDIUM' || upper === 'HIGH' || upper === 'CRITICAL') {
    return upper;
  }
  return undefined;
}

function isSupportTicketEvent(eventUpper: string, routeType?: string): boolean {
  return (
    routeType === 'ticket' ||
    eventUpper.includes('TICKET') ||
    eventUpper === 'CUSTOMER_COMPLAINT' ||
    eventUpper === 'SUPPORT_SLA_BREACH' ||
    eventUpper === 'SLA_BREACH' ||
    eventUpper === 'SLA_BREACHED' ||
    eventUpper === 'TICKET_SLA_AT_RISK' ||
    eventUpper === 'SUPPORT_SLA_AT_RISK'
  );
}

function extractInlineTicketContext(
  raw: Record<string, unknown>,
  metadata?: Record<string, unknown>
): {
  ticketId?: string;
  complainantName?: string;
  complainantType?: 'CUSTOMER' | 'WORKER';
  subject?: string;
  description?: string;
  priority?: string;
} {
  const nestedTicket =
    raw.ticket && typeof raw.ticket === 'object' ? (raw.ticket as Record<string, unknown>) : undefined;
  const nestedCreator =
    raw.creator && typeof raw.creator === 'object'
      ? (raw.creator as Record<string, unknown>)
      : nestedTicket?.creator && typeof nestedTicket.creator === 'object'
        ? (nestedTicket.creator as Record<string, unknown>)
        : undefined;
  const nestedCreatorProfile =
    nestedCreator?.profile && typeof nestedCreator.profile === 'object'
      ? (nestedCreator.profile as Record<string, unknown>)
      : undefined;
  const nestedCustomer =
    raw.customer && typeof raw.customer === 'object'
      ? (raw.customer as Record<string, unknown>)
      : nestedTicket?.customer && typeof nestedTicket.customer === 'object'
        ? (nestedTicket.customer as Record<string, unknown>)
        : undefined;
  const nestedWorker =
    raw.worker && typeof raw.worker === 'object'
      ? (raw.worker as Record<string, unknown>)
      : nestedTicket?.worker && typeof nestedTicket.worker === 'object'
        ? (nestedTicket.worker as Record<string, unknown>)
        : undefined;
  const routeObj =
    raw.route && typeof raw.route === 'object' ? (raw.route as { type?: string; id?: string }) : null;

  const ticketId = normalizeText(
    (routeObj?.type === 'ticket' ? routeObj.id : undefined) ??
      raw.ticketId ??
      nestedTicket?.id ??
      metadata?.ticketId ??
      (isSupportTicketEvent(String(raw.event || '').toUpperCase(), routeObj?.type) ? raw.entityId : undefined)
  );

  const complainantType =
    normalizeComplainantType(raw.complainantType) ||
    normalizeComplainantType(raw.creatorKind) ||
    normalizeComplainantType(nestedTicket?.creatorKind) ||
    normalizeComplainantType(nestedTicket?.complainantType) ||
    normalizeComplainantType(metadata?.complainantType) ||
    normalizeComplainantType(metadata?.creatorKind) ||
    (raw.customerUserId || nestedCustomer ? 'CUSTOMER' : undefined) ||
    (raw.workerId || nestedWorker ? 'WORKER' : undefined);

  const complainantName =
    sanitizeComplainantName(raw.complainantName) ||
    sanitizeComplainantName(raw.creatorName) ||
    sanitizeComplainantName(nestedTicket?.complainantName) ||
    sanitizeComplainantName(nestedTicket?.creatorName) ||
    sanitizeComplainantName(nestedCreator?.fullName) ||
    sanitizeComplainantName(nestedCreator?.name) ||
    sanitizeComplainantName(nestedCreatorProfile?.fullName) ||
    sanitizeComplainantName(nestedCreatorProfile?.name) ||
    sanitizeComplainantName(metadata?.complainantName) ||
    sanitizeComplainantName(metadata?.creatorName) ||
    sanitizeComplainantName(metadata?.customerName) ||
    (complainantType === 'WORKER'
      ? sanitizeComplainantName(nestedWorker?.fullName) ||
        sanitizeComplainantName(nestedWorker?.name) ||
        sanitizeComplainantName(raw.workerName) ||
        sanitizeComplainantName(metadata?.workerName)
      : undefined) ||
    (complainantType === 'CUSTOMER'
      ? sanitizeComplainantName(nestedCustomer?.fullName) ||
        sanitizeComplainantName(nestedCustomer?.name) ||
        sanitizeComplainantName(raw.customerName)
      : undefined);

  const subject =
    normalizeText(raw.ticketSubject) ||
    normalizeText(raw.subject) ||
    normalizeText(nestedTicket?.subject) ||
    normalizeText(metadata?.ticketSubject) ||
    normalizeText(metadata?.subject);

  const description =
    normalizeText(raw.ticketDescription) ||
    normalizeText(raw.description) ||
    normalizeText(raw.grievance) ||
    normalizeText(nestedTicket?.description) ||
    normalizeText(metadata?.ticketDescription) ||
    normalizeText(metadata?.description) ||
    normalizeText(metadata?.grievance);

  const priority =
    normalizeTicketPriority(raw.ticketPriority) ||
    normalizeTicketPriority(raw.priority) ||
    normalizeTicketPriority(nestedTicket?.priority) ||
    normalizeTicketPriority(metadata?.ticketPriority) ||
    normalizeTicketPriority(metadata?.priority);

  return { ticketId, complainantName, complainantType, subject, description, priority };
}

function extractSupportTicketRowsFromPayload(payload: unknown): Array<Record<string, unknown>> {
  const list = Array.isArray(payload)
    ? payload
    : payload && typeof payload === 'object'
      ? Array.isArray((payload as Record<string, unknown>).data)
        ? ((payload as Record<string, unknown>).data as unknown[])
        : Array.isArray((payload as Record<string, unknown>).items)
          ? ((payload as Record<string, unknown>).items as unknown[])
          : []
      : [];

  return list.filter(
    (item): item is Record<string, unknown> =>
      Boolean(item) &&
      typeof item === 'object' &&
      typeof (item as Record<string, unknown>).id === 'string' &&
      !('event' in (item as Record<string, unknown>)) &&
      ('description' in (item as Record<string, unknown>) ||
        'subject' in (item as Record<string, unknown>) ||
        'creatorKind' in (item as Record<string, unknown>) ||
        'creatorUserId' in (item as Record<string, unknown>) ||
        'complainantName' in (item as Record<string, unknown>) ||
        'status' in (item as Record<string, unknown>))
  );
}

function mapRawRowToSupportLookupEntry(row: Record<string, unknown>): SupportTicketLookupEntry | null {
  const ticketId = normalizeText(row.id ?? row.ticketId);
  if (!ticketId) return null;

  const creator = row.creator && typeof row.creator === 'object' ? (row.creator as Record<string, unknown>) : undefined;
  const creatorProfile =
    creator?.profile && typeof creator.profile === 'object' ? (creator.profile as Record<string, unknown>) : undefined;
  const customerObj =
    row.customer && typeof row.customer === 'object' ? (row.customer as Record<string, unknown>) : undefined;
  const workerObj =
    row.worker && typeof row.worker === 'object' ? (row.worker as Record<string, unknown>) : undefined;

  const creatorUserId = normalizeText(
    row.creatorUserId ?? row.complainantId ?? row.customerUserId ?? row.workerId ?? row.creatorId ?? creator?.id
  );
  const complainantType =
    normalizeComplainantType(row.creatorKind ?? row.complainantType) ||
    (row.customerUserId || customerObj ? 'CUSTOMER' : row.workerId || workerObj ? 'WORKER' : undefined);

  const inlineName =
    sanitizeComplainantName(row.complainantName) ||
    sanitizeComplainantName(row.creatorName) ||
    sanitizeComplainantName(creator?.fullName) ||
    sanitizeComplainantName(creator?.name) ||
    sanitizeComplainantName(creatorProfile?.fullName) ||
    sanitizeComplainantName(creatorProfile?.name) ||
    (creator?.firstName ? sanitizeComplainantName(`${creator.firstName} ${creator.lastName || ''}`) : undefined) ||
    (complainantType === 'WORKER'
      ? sanitizeComplainantName(workerObj?.fullName) ||
        sanitizeComplainantName(workerObj?.name) ||
        sanitizeComplainantName(row.workerName)
      : undefined) ||
    (complainantType === 'CUSTOMER'
      ? sanitizeComplainantName(customerObj?.fullName) ||
        sanitizeComplainantName(customerObj?.name) ||
        sanitizeComplainantName(row.customerName)
      : undefined);

  let directoryName: string | undefined;
  if (!inlineName && creatorUserId) {
    directoryName = sanitizeComplainantName(
      complainantType === 'WORKER' ? getWorkerName(creatorUserId) : getCustomerName(creatorUserId)
    );
  }

  const complainantName = inlineName || directoryName;
  if (inlineName && creatorUserId) {
    if (complainantType === 'WORKER') {
      setWorkerName(creatorUserId, inlineName);
    } else if (complainantType === 'CUSTOMER') {
      setCustomerName(creatorUserId, inlineName);
    }
  }

  return {
    id: ticketId,
    complainantName,
    complainantType,
    subject: normalizeText(row.subject),
    description: normalizeText(row.description),
    priority: normalizeTicketPriority(row.priority),
    creatorUserId,
  };
}

async function resolveSupportTicketLookupMap(
  targetTicketIds: string[],
  options: { canLookupCustomers: boolean; canLookupWorkers: boolean; skipDirectoryPreloads?: boolean }
): Promise<Map<string, SupportTicketLookupEntry>> {
  const uniqueIds = [...new Set(targetTicketIds.map((id) => id.trim()).filter(Boolean))];
  if (uniqueIds.length === 0) return new Map();

  const now = Date.now();
  const byId = new Map<string, SupportTicketLookupEntry>();
  if (supportTicketLookupCache && supportTicketLookupCache.expiresAt > now) {
    for (const [k, v] of supportTicketLookupCache.byId.entries()) {
      byId.set(k, { ...v });
    }
  }

  const hasCompleteTargets = () =>
    uniqueIds.every((id) => {
      const entry = byId.get(id);
      return Boolean(entry && (entry.subject || entry.description) && (entry.complainantName || !entry.creatorUserId));
    });

  if (!hasCompleteTargets()) {
    try {
      const limit = 100;
      const firstRes = await httpClient.get<unknown>('/admin/support/tickets', { params: { limit, page: 1 } });
      const firstRows = extractSupportTicketRowsFromPayload(firstRes?.data);
      for (const row of firstRows) {
        const mapped = mapRawRowToSupportLookupEntry(row);
        if (mapped) byId.set(mapped.id, mapped);
      }

      if (!hasCompleteTargets() && firstRows.length > 0 && firstRes?.data && typeof firstRes.data === 'object') {
        const root = firstRes.data as Record<string, unknown>;
        const meta = (root.meta && typeof root.meta === 'object' ? root.meta : {}) as Record<string, unknown>;
        const totalPagesRaw = Number(meta.totalPages ?? root.totalPages);
        const totalRaw = Number(meta.total ?? meta.totalItems ?? root.total);
        const totalPages =
          Number.isFinite(totalPagesRaw) && totalPagesRaw >= 1
            ? Math.min(totalPagesRaw, 10)
            : Number.isFinite(totalRaw) && totalRaw > 0
              ? Math.min(Math.ceil(totalRaw / limit), 10)
              : 1;

        for (let page = 2; page <= totalPages && !uniqueIds.every((id) => byId.has(id)); page++) {
          const pageRes = await httpClient
            .get<unknown>('/admin/support/tickets', { params: { limit, page } })
            .catch(() => null);
          const rows = extractSupportTicketRowsFromPayload(pageRes?.data);
          if (rows.length === 0) break;
          for (const row of rows) {
            const mapped = mapRawRowToSupportLookupEntry(row);
            if (mapped) byId.set(mapped.id, mapped);
          }
        }

        // Targeted fallback only if list returned valid ticket rows and an older ticket fell past page 10
        const stillMissingIds = uniqueIds.filter((id) => !byId.has(id));
        if (stillMissingIds.length > 0 && stillMissingIds.length <= 5) {
          await Promise.all(
            stillMissingIds.map(async (ticketId) => {
              const detailRes = await httpClient
                .get<unknown>(`/admin/support/tickets/${encodeURIComponent(ticketId)}`)
                .catch(() => null);
              const payload = detailRes?.data;
              const rawObj =
                payload && typeof payload === 'object' && 'data' in (payload as Record<string, unknown>)
                  ? ((payload as Record<string, unknown>).data as Record<string, unknown>)
                  : (payload as Record<string, unknown>);
              if (rawObj && typeof rawObj === 'object' && !('event' in rawObj)) {
                const mapped = mapRawRowToSupportLookupEntry({ id: ticketId, ...rawObj });
                if (mapped) byId.set(mapped.id, mapped);
              }
            })
          );
        }
      }
    } catch {
      // Preserve notification payload cleanly if /admin/support/tickets is unavailable
    }
  }

  // Batch resolve complainant names via directory preloads if AdminTicketView omitted creator name
  let needCustomerNames = false;
  let needWorkerNames = false;
  for (const id of uniqueIds) {
    const entry = byId.get(id);
    if (!entry || entry.complainantName || !entry.creatorUserId) continue;
    const fromDir = sanitizeComplainantName(
      entry.complainantType === 'WORKER'
        ? getWorkerName(entry.creatorUserId)
        : getCustomerName(entry.creatorUserId)
    );
    if (fromDir) {
      entry.complainantName = fromDir;
    } else if (entry.complainantType === 'WORKER') {
      needWorkerNames = true;
    } else {
      needCustomerNames = true;
    }
  }

  const preloads: Promise<void>[] = [];
  if (!options.skipDirectoryPreloads && needCustomerNames && options.canLookupCustomers) {
    preloads.push(preloadCustomerPhones().catch(() => {}));
  }
  if (!options.skipDirectoryPreloads && needWorkerNames && options.canLookupWorkers) {
    preloads.push(preloadWorkerPhones().catch(() => {}));
  }
  if (preloads.length > 0) {
    await Promise.all(preloads);
    for (const id of uniqueIds) {
      const entry = byId.get(id);
      if (!entry || entry.complainantName || !entry.creatorUserId) continue;
      entry.complainantName = sanitizeComplainantName(
        entry.complainantType === 'WORKER'
          ? getWorkerName(entry.creatorUserId)
          : getCustomerName(entry.creatorUserId)
      );
    }
  }

  if (byId.size > 0) {
    supportTicketLookupCache = { expiresAt: Date.now() + SUPPORT_LOOKUP_CACHE_TTL_MS, byId };
  }

  return byId;
}

function extractRawArrayFromPayload(payload: unknown): unknown[] {
  if (Array.isArray(payload)) return payload;
  if (!payload || typeof payload !== 'object') return [];
  const root = payload as Record<string, unknown>;
  if (Array.isArray(root.data)) return root.data;
  if (Array.isArray(root.items)) return root.items;
  return [];
}

function readTotalPagesFromMeta(payload: unknown, limit: number): number {
  if (!payload || typeof payload !== 'object') return 1;
  const root = payload as Record<string, unknown>;
  const meta = (root.meta && typeof root.meta === 'object' ? root.meta : {}) as Record<string, unknown>;
  const totalPagesRaw = Number(meta.totalPages ?? root.totalPages);
  const totalRaw = Number(meta.total ?? meta.totalItems ?? root.total);
  if (Number.isFinite(totalPagesRaw) && totalPagesRaw >= 1) return Math.min(totalPagesRaw, 10);
  if (Number.isFinite(totalRaw) && totalRaw > 0) return Math.min(Math.ceil(totalRaw / limit), 10);
  return 1;
}

export function formatNotificationStatusLabel(rawStatus?: string | null): string | undefined {
  const s = normalizeText(rawStatus);
  if (!s) return undefined;
  return s
    .split(/[_\s-]+/)
    .filter(Boolean)
    .map((p) => p.charAt(0).toUpperCase() + p.slice(1).toLowerCase())
    .join(' ');
}

function formatAmountInrFromMinor(amountMinor: unknown, amountMajor?: unknown): string | undefined {
  const minorNum = typeof amountMinor === 'number' ? amountMinor : Number(amountMinor);
  if (Number.isFinite(minorNum) && minorNum > 0) {
    return `₹${(minorNum / 100).toLocaleString('en-IN', { minimumFractionDigits: 2, maximumFractionDigits: 2 })}`;
  }
  const majorNum = typeof amountMajor === 'number' ? amountMajor : Number(amountMajor);
  if (Number.isFinite(majorNum) && majorNum > 0) {
    return `₹${majorNum.toLocaleString('en-IN', { minimumFractionDigits: 2, maximumFractionDigits: 2 })}`;
  }
  return undefined;
}

async function resolveCustomerLookupMap(targetIds: string[]): Promise<Map<string, CustomerLookupEntry>> {
  const uniqueIds = [...new Set(targetIds.map((id) => id.trim()).filter(Boolean))];
  if (uniqueIds.length === 0) return new Map();

  const now = Date.now();
  if (customerLookupCache && customerLookupCache.expiresAt > now) {
    if (uniqueIds.every((id) => customerLookupCache!.byId.has(id))) {
      return customerLookupCache.byId;
    }
  }

  const byId = new Map<string, CustomerLookupEntry>(customerLookupCache?.byId);
  const parseRows = (payload: unknown): Array<Record<string, unknown>> =>
    extractRawArrayFromPayload(payload).filter(
      (item): item is Record<string, unknown> =>
        Boolean(item) &&
        typeof item === 'object' &&
        typeof (item as Record<string, unknown>).id === 'string' &&
        !('event' in (item as Record<string, unknown>)) &&
        ('name' in (item as Record<string, unknown>) || 'fullName' in (item as Record<string, unknown>))
    );

  const ingest = (rows: Array<Record<string, unknown>>) => {
    for (const row of rows) {
      const customerId = String(row.id);
      const userId = normalizeText(row.userId);
      const name = sanitizeRealName(row.name ?? row.fullName);
      if (!name) continue;
      setCustomerName(customerId, name);
      if (userId) setCustomerName(userId, name);
      const entry: CustomerLookupEntry = {
        customerId,
        userId,
        name,
        verificationStatus: formatNotificationStatusLabel(
          normalizeText(row.verificationStatus ?? row.kycStatus)
        ),
        accountStatus: formatNotificationStatusLabel(normalizeText(row.accountStatus ?? row.status)),
      };
      byId.set(customerId, entry);
      if (userId) byId.set(userId, entry);
    }
  };

  try {
    const limit = 100;
    const firstRes = await httpClient.get<unknown>('/admin/customers', { params: { limit, page: 1 } });
    const firstRows = parseRows(firstRes?.data);
    ingest(firstRows);

    if (firstRows.length > 0 && !uniqueIds.every((id) => byId.has(id))) {
      const totalPages = readTotalPagesFromMeta(firstRes?.data, limit);
      for (let page = 2; page <= totalPages && !uniqueIds.every((id) => byId.has(id)); page++) {
        const pageRes = await httpClient
          .get<unknown>('/admin/customers', { params: { limit, page } })
          .catch(() => null);
        const rows = parseRows(pageRes?.data);
        if (rows.length === 0) break;
        ingest(rows);
      }
    }

    if (byId.size > 0) {
      customerLookupCache = { expiresAt: Date.now() + WORKER_LOOKUP_CACHE_TTL_MS, byId };
    }
  } catch {
    // Graceful omission if /admin/customers is unavailable or unauthorized
  }

  return byId;
}

async function resolveBookingLookupMap(
  targetIds: string[],
  options: { canLookupCustomers: boolean; canLookupWorkers: boolean; skipDirectoryPreloads?: boolean }
): Promise<Map<string, BookingLookupEntry>> {
  const uniqueIds = [...new Set(targetIds.map((id) => id.trim()).filter(Boolean))];
  if (uniqueIds.length === 0) return new Map();

  const now = Date.now();
  const byId = new Map<string, BookingLookupEntry>();
  if (bookingLookupCache && bookingLookupCache.expiresAt > now) {
    for (const [k, v] of bookingLookupCache.byId.entries()) {
      byId.set(k, { ...v });
    }
  }

  const parseRows = (payload: unknown): Array<Record<string, unknown>> =>
    extractRawArrayFromPayload(payload).filter(
      (item): item is Record<string, unknown> =>
        Boolean(item) &&
        typeof item === 'object' &&
        typeof (item as Record<string, unknown>).id === 'string' &&
        !('event' in (item as Record<string, unknown>)) &&
        ('status' in (item as Record<string, unknown>) ||
          'category' in (item as Record<string, unknown>) ||
          'customerUserId' in (item as Record<string, unknown>) ||
          'engagement' in (item as Record<string, unknown>))
    );

  const ingest = (rows: Array<Record<string, unknown>>) => {
    for (const row of rows) {
      const id = String(row.id);
      const catObj = row.category && typeof row.category === 'object' ? (row.category as Record<string, unknown>) : undefined;
      const custObj = row.customer && typeof row.customer === 'object' ? (row.customer as Record<string, unknown>) : undefined;
      const workObj = row.worker && typeof row.worker === 'object' ? (row.worker as Record<string, unknown>) : undefined;
      const customerUserId = normalizeText(row.customerUserId ?? row.customerId ?? custObj?.id);
      const workerId = normalizeText(row.workerId ?? workObj?.id);
      const serviceCategory =
        normalizeText(catObj?.name ?? catObj?.label ?? (typeof row.category === 'string' ? row.category : undefined)) ||
        normalizeText(row.serviceCategory);
      const customerName =
        sanitizeRealName(row.customerName ?? custObj?.fullName ?? custObj?.name) ||
        (customerUserId ? sanitizeRealName(getCustomerName(customerUserId)) : undefined);
      const workerName =
        sanitizeRealName(row.workerName ?? workObj?.fullName ?? workObj?.name) ||
        (workerId ? sanitizeRealName(getWorkerName(workerId)) : undefined);

      if (customerName && customerUserId) setCustomerName(customerUserId, customerName);
      if (workerName && workerId) setWorkerName(workerId, workerName);

      byId.set(id, {
        id,
        bookingRef: normalizeText(row.bookingRef) || formatBookingReference(id),
        customerUserId,
        customerName,
        workerId,
        workerName,
        serviceCategory,
        status: formatNotificationStatusLabel(normalizeText(row.status)),
      });
    }
  };

  if (!uniqueIds.every((id) => byId.has(id))) {
    try {
      const limit = 100;
      const firstRes = await httpClient.get<unknown>('/admin/bookings', { params: { limit, page: 1 } });
      const firstRows = parseRows(firstRes?.data);
      ingest(firstRows);

      if (firstRows.length > 0 && !uniqueIds.every((id) => byId.has(id))) {
        const totalPages = readTotalPagesFromMeta(firstRes?.data, limit);
        for (let page = 2; page <= totalPages && !uniqueIds.every((id) => byId.has(id)); page++) {
          const pageRes = await httpClient
            .get<unknown>('/admin/bookings', { params: { limit, page } })
            .catch(() => null);
          const rows = parseRows(pageRes?.data);
          if (rows.length === 0) break;
          ingest(rows);
        }
      }
    } catch {
      // Graceful omission if /admin/bookings is unavailable
    }
  }

  let needCustomers = false;
  let needWorkers = false;
  for (const id of uniqueIds) {
    const entry = byId.get(id);
    if (!entry) continue;
    if (entry.customerUserId && !entry.customerName) needCustomers = true;
    if (entry.workerId && !entry.workerName) needWorkers = true;
  }

  const preloads: Promise<void>[] = [];
  if (!options.skipDirectoryPreloads && needCustomers && options.canLookupCustomers) {
    preloads.push(preloadCustomerPhones().catch(() => {}));
  }
  if (!options.skipDirectoryPreloads && needWorkers && options.canLookupWorkers) {
    preloads.push(preloadWorkerPhones().catch(() => {}));
  }
  if (preloads.length > 0) {
    await Promise.all(preloads);
    for (const entry of byId.values()) {
      if (!entry.customerName && entry.customerUserId) {
        entry.customerName = sanitizeRealName(getCustomerName(entry.customerUserId));
      }
      if (!entry.workerName && entry.workerId) {
        entry.workerName = sanitizeRealName(getWorkerName(entry.workerId));
      }
    }
  }

  if (byId.size > 0) {
    bookingLookupCache = { expiresAt: Date.now() + WORKER_LOOKUP_CACHE_TTL_MS, byId };
  }

  return byId;
}

async function resolvePaymentLookupMap(targetIds: string[]): Promise<Map<string, PaymentLookupEntry>> {
  const uniqueIds = [...new Set(targetIds.map((id) => id.trim()).filter(Boolean))];
  if (uniqueIds.length === 0) return new Map();

  const now = Date.now();
  if (paymentLookupCache && paymentLookupCache.expiresAt > now) {
    if (uniqueIds.every((id) => paymentLookupCache!.byId.has(id))) {
      return paymentLookupCache.byId;
    }
  }

  const byId = new Map<string, PaymentLookupEntry>(paymentLookupCache?.byId);
  const parseRows = (payload: unknown): Array<Record<string, unknown>> =>
    extractRawArrayFromPayload(payload).filter(
      (item): item is Record<string, unknown> =>
        Boolean(item) &&
        typeof item === 'object' &&
        typeof (item as Record<string, unknown>).id === 'string' &&
        !('event' in (item as Record<string, unknown>)) &&
        ('amountMinor' in (item as Record<string, unknown>) ||
          'amount' in (item as Record<string, unknown>) ||
          'gatewayReference' in (item as Record<string, unknown>) ||
          'bookingId' in (item as Record<string, unknown>))
    );

  const ingest = (rows: Array<Record<string, unknown>>) => {
    for (const row of rows) {
      const id = String(row.id);
      const bookingId = normalizeText(row.bookingId);
      const transactionRef = normalizeText(row.receiptNumber ?? row.gatewayReference ?? row.transactionRef);
      const amountText = formatAmountInrFromMinor(row.amountMinor, row.amount);
      const status = formatNotificationStatusLabel(normalizeText(row.refundStatus ?? row.status));
      const custObj = row.customer && typeof row.customer === 'object' ? (row.customer as Record<string, unknown>) : undefined;
      const customerId = normalizeText(row.customerUserId ?? row.customerId ?? custObj?.id);
      const customerName =
        sanitizeRealName(row.customerName ?? custObj?.fullName ?? custObj?.name) ||
        (customerId ? sanitizeRealName(getCustomerName(customerId)) : undefined);
      const workerName = sanitizeRealName(row.workerName);
      byId.set(id, {
        id,
        bookingId,
        bookingRef: bookingId ? formatBookingReference(bookingId) : undefined,
        transactionRef,
        amountText,
        status,
        customerName,
        workerName,
      });
    }
  };

  try {
    const limit = 100;
    const firstRes = await httpClient.get<unknown>('/admin/payments', { params: { limit, page: 1 } });
    const firstRows = parseRows(firstRes?.data);
    ingest(firstRows);

    if (firstRows.length > 0 && !uniqueIds.every((id) => byId.has(id))) {
      const totalPages = readTotalPagesFromMeta(firstRes?.data, limit);
      for (let page = 2; page <= totalPages && !uniqueIds.every((id) => byId.has(id)); page++) {
        const pageRes = await httpClient
          .get<unknown>('/admin/payments', { params: { limit, page } })
          .catch(() => null);
        const rows = parseRows(pageRes?.data);
        if (rows.length === 0) break;
        ingest(rows);
      }
    }

    if (byId.size > 0) {
      paymentLookupCache = { expiresAt: Date.now() + WORKER_LOOKUP_CACHE_TTL_MS, byId };
    }
  } catch {
    // Graceful omission if /admin/payments is unavailable
  }

  return byId;
}

async function resolveRatingLookupMap(targetIds: string[]): Promise<Map<string, RatingLookupEntry>> {
  const uniqueIds = [...new Set(targetIds.map((id) => id.trim()).filter(Boolean))];
  if (uniqueIds.length === 0) return new Map();

  const now = Date.now();
  if (ratingLookupCache && ratingLookupCache.expiresAt > now) {
    if (uniqueIds.every((id) => ratingLookupCache!.byId.has(id))) {
      return ratingLookupCache.byId;
    }
  }

  const byId = new Map<string, RatingLookupEntry>(ratingLookupCache?.byId);
  const parseRows = (payload: unknown): Array<Record<string, unknown>> =>
    extractRawArrayFromPayload(payload).filter(
      (item): item is Record<string, unknown> =>
        Boolean(item) &&
        typeof item === 'object' &&
        typeof (item as Record<string, unknown>).id === 'string' &&
        !('event' in (item as Record<string, unknown>)) &&
        ('score' in (item as Record<string, unknown>) || 'rating' in (item as Record<string, unknown>))
    );

  const ingest = (rows: Array<Record<string, unknown>>) => {
    for (const row of rows) {
      const id = String(row.id);
      const bookingId = normalizeText(row.bookingId);
      const workerId = normalizeText(row.workerId);
      const customerUserId = normalizeText(row.customerUserId);
      const rawScore = Number(row.score ?? row.rating);
      const entry: RatingLookupEntry = {
        id,
        bookingId,
        bookingRef: bookingId ? formatBookingReference(bookingId) : undefined,
        workerId,
        workerName:
          sanitizeRealName(row.workerName) || (workerId ? sanitizeRealName(getWorkerName(workerId)) : undefined),
        customerUserId,
        customerName:
          sanitizeRealName(row.customerName) ||
          (customerUserId ? sanitizeRealName(getCustomerName(customerUserId)) : undefined),
        score: Number.isFinite(rawScore) && rawScore > 0 ? rawScore : undefined,
        review: normalizeText(row.review ?? row.comment),
      };
      byId.set(id, entry);
      if (bookingId) byId.set(bookingId, entry);
    }
  };

  try {
    const firstRes = await httpClient.get<unknown>('/admin/ratings', { params: { limit: 100, page: 1 } });
    const firstRows = parseRows(firstRes?.data);
    ingest(firstRows);
    if (byId.size > 0) {
      ratingLookupCache = { expiresAt: Date.now() + WORKER_LOOKUP_CACHE_TTL_MS, byId };
    }
  } catch {
    // Graceful omission if /admin/ratings is unavailable
  }

  return byId;
}

/**
 * Derives a functional notification category from event code or route type.
 */
function deriveCategory(event: string, route?: NotificationRoute | null): NotificationCategory {
  const ev = (event || '').toUpperCase();
  if (isSupportTicketEvent(ev, route?.type)) return 'SUPPORT';
  if (route?.type === 'attendance' || ev.includes('ATTENDANCE')) return 'ATTENDANCE';
  if (route?.type === 'rating' || ev.includes('RATING') || ev.includes('REVIEW')) return 'RATING';
  if (route?.type === 'customer' || ev.includes('CUSTOMER')) return 'CUSTOMER';
  if (
    ev === 'WORKER_REGISTERED' ||
    ev === 'WORKER_ACTIVATED' ||
    ev === 'WORKER_VERIFIED' ||
    ev === 'WORKER_ACCEPTED' ||
    ev === 'WORKER_DECLINED' ||
    ((ev === 'APPLICATION_REJECTED' || ev === 'WORKER_REJECTED' || ev === 'WORKER_APPLICATION_REJECTED') &&
      route?.type !== 'verification')
  ) {
    return 'WORKER';
  }
  if (
    route?.type === 'verification' ||
    ev.includes('VERIF') ||
    ev.includes('RECHECK') ||
    ev.includes('DOC') ||
    ev.includes('CHECK_SUBMIT') ||
    ev.includes('CORRECTION') ||
    ev === 'APPLICATION_SUBMITTED' ||
    ev === 'WORKER_APPLICATION_SUBMITTED' ||
    ev === 'APPLICATION_REJECTED' ||
    ev === 'WORKER_REJECTED' ||
    ev === 'WORKER_APPLICATION_REJECTED' ||
    isApplicationReopenedEvent(ev)
  ) {
    return 'VERIFICATION';
  }
  if (route?.type === 'worker' || ev.includes('WORKER')) return 'WORKER';
  if (
    route?.type === 'booking' ||
    route?.type === 'replacement' ||
    ev.includes('BOOKING') ||
    ev.includes('INTERVIEW') ||
    ev.includes('JOB_OPPORTUNITY') ||
    ev.includes('REPLACEMENT') ||
    ev.includes('FIND_ANOTHER_WORKER')
  ) {
    return 'BOOKING';
  }
  if (route?.type === 'payment' || ev.includes('PAYMENT') || ev.includes('REFUND')) return 'PAYMENT';
  return 'SYSTEM';
}

/**
 * Derives user-friendly title when backend notification title is omitted.
 */
function deriveTitle(event: string, category: NotificationCategory): string {
  const ev = (event || '').toUpperCase();
  if (ev === 'CUSTOMER_REGISTERED') return 'New customer registered';
  if (ev === 'WORKER_REGISTERED') return 'New worker registered';
  if (ev === 'APPLICATION_SUBMITTED' || ev === 'WORKER_APPLICATION_SUBMITTED') {
    return 'Worker application awaiting verification';
  }
  if (ev === 'DOCUMENTS_SUBMITTED') return 'Documents submitted for verification';
  if (ev === 'DOCUMENTS_RESUBMITTED' || ev === 'DOCUMENT_REUPLOADED') {
    return 'Updated documents submitted for verification';
  }
  if (ev === 'CHECK_SUBMITTED' || ev === 'VERIFICATION_CHECK_SUBMITTED') {
    return 'Verification check submitted';
  }
  if (ev === 'RECHECK_DUE') return 'Periodic re-check due';
  if (ev === 'CORRECTIONS_SUBMITTED') return 'Corrections submitted';
  if (ev === 'APPLICATION_REJECTED' || ev === 'WORKER_REJECTED' || ev === 'WORKER_APPLICATION_REJECTED') {
    return 'Worker application rejected';
  }
  if (isApplicationReopenedEvent(ev)) {
    return 'Application Reopened for Verification';
  }
  if (ev === 'BOOKING_CONFIRMED') return 'New booking confirmed';
  if (ev === 'BOOKING_CANCELLED') return 'Booking cancellation alert';
  if (ev === 'BOOKING_STARTED') return 'Booking service started';
  if (ev === 'BOOKING_COMPLETED') return 'Booking completed';
  if (ev === 'BOOKING_MATCHED') return 'Worker matched for booking';
  if (ev === 'BOOKING_PAYMENT_DUE') return 'Booking payment due';
  if (ev === 'BOOKING_SLOT_PROPOSED') return 'New booking slot proposed';
  if (ev === 'BOOKING_SLOT_ANSWERED') return 'Booking slot answered';
  if (ev === 'INTERVIEW_TRIAL_SCHEDULED') return 'Interview / trial scheduled';
  if (ev === 'INTERVIEW_REQUESTED') return 'Interview requested';
  if (ev === 'INTERVIEW_RESPONDED') return 'Interview response received';
  if (ev === 'INTERVIEW_CANCELLED') return 'Interview cancelled';
  if (ev === 'INTERVIEW_OUTCOME') return 'Interview outcome updated';
  if (ev === 'JOB_OPPORTUNITY') return 'New job opportunity';
  if (ev === 'ATTENDANCE_EXCEPTION') return 'Attendance exception logged';
  if (ev === 'WORKER_ACTIVATED') return 'Worker activation readiness';
  if (ev === 'WORKER_VERIFIED') return 'Worker verification complete';
  if (ev === 'WORKER_ACCEPTED') return 'Worker accepted booking';
  if (ev === 'WORKER_DECLINED') return 'Worker declined booking';
  if (ev === 'VERIFICATION_APPROVED') return 'Verification check approved';
  if (ev === 'VERIFICATION_REJECTED') return 'Verification check rejected';
  if (ev === 'SUPPORT_SLA_BREACH' || ev === 'TICKET_SLA_BREACH' || ev === 'TICKET_SLA_BREACHED' || ev === 'SLA_BREACHED' || ev === 'SLA_BREACH') {
    return 'SLA target breached';
  }
  if (ev === 'TICKET_ASSIGNED' || ev === 'SUPPORT_TICKET_ASSIGNED') return 'Ticket assigned to you';
  if (ev === 'TICKET_ESCALATED' || ev === 'SUPPORT_TICKET_ESCALATED') return 'Ticket escalated';
  if (ev === 'TICKET_CREATED' || ev === 'SUPPORT_TICKET_CREATED' || ev === 'NEW_TICKET' || ev === 'TICKET_OPENED') {
    return 'New support ticket';
  }
  if (ev === 'TICKET_UPDATE' || ev === 'SUPPORT_TICKET_UPDATED') return 'Support ticket updated';
  if (ev === 'TICKET_MESSAGE' || ev === 'TICKET_REPLY') return 'New ticket message';
  if (ev === 'CUSTOMER_COMPLAINT') return 'Ticket escalated';
  if (ev === 'PAYMENT_SUCCEEDED') return 'Payment received successfully';
  if (ev === 'PAYMENT_FAILED') return 'Payment processing failed';
  if (ev === 'PAYMENT_UNDER_REVIEW') return 'Payment under review';
  if (ev === 'PAYMENT_REFUND_INITIATED') return 'Payment refund initiated';
  if (ev === 'PAYMENT_REFUNDED') return 'Payment refund completed';
  if (ev === 'PAYMENT_EXCEPTION_ALERT') return 'Payment exception alert';
  if (ev === 'REPLACEMENT_UPDATE') return 'Worker replacement update';
  if (ev === 'FIND_ANOTHER_WORKER') return 'Replacement worker search initiated';
  if (ev === 'RATING_RECEIVED') return 'New rating / review received';
  if (ev === 'SYSTEM_ALERT') return 'System platform notification';
  return `${category.charAt(0) + category.slice(1).toLowerCase()} Notification`;
}

function formatNormalizedWorkerEventCopy(params: {
  eventUpper: string;
  rawTitle: string;
  rawBody: string;
  workerName?: string;
  checkType?: string;
  isCorrection: boolean;
  category: NotificationCategory;
}): { title: string; body: string } {
  const { eventUpper, rawTitle, rawBody, workerName, checkType, isCorrection, category } = params;
  const quotedName = workerName ? `"${workerName}"` : null;
  const checkLabel = checkType ? formatCheckTypeLabel(checkType) : undefined;

  if (eventUpper === 'WORKER_REGISTERED') {
    const title = 'New worker registered';
    if (quotedName) {
      return { title, body: `A new worker ${quotedName} has registered!` };
    }
    const cleanRaw = rawBody.trim();
    const isGenericBody = !cleanRaw || /^a new worker has registered\.?$/i.test(cleanRaw);
    return { title, body: isGenericBody ? 'A new worker has registered.' : cleanRaw };
  }

  if (eventUpper === 'APPLICATION_SUBMITTED' || eventUpper === 'WORKER_APPLICATION_SUBMITTED') {
    const title = 'Worker application submitted';
    if (quotedName) {
      return {
        title,
        body: `Worker ${quotedName} submitted an application for verification.`,
      };
    }
    return {
      title: rawTitle || deriveTitle(eventUpper, category),
      body: rawBody || 'A worker profile was submitted for verification.',
    };
  }

  if (
    isCorrection ||
    eventUpper === 'DOCUMENTS_RESUBMITTED' ||
    eventUpper === 'DOCUMENT_REUPLOADED' ||
    eventUpper === 'CORRECTIONS_SUBMITTED'
  ) {
    const title =
      eventUpper === 'CORRECTIONS_SUBMITTED'
        ? 'Corrections submitted'
        : 'Updated documents submitted for verification';
    if (quotedName) {
      return {
        title,
        body: checkLabel
          ? `Worker ${quotedName} has resubmitted the requested corrections (${checkLabel}).`
          : `Worker ${quotedName} has resubmitted the requested corrections.`,
      };
    }
    return { title, body: rawBody };
  }

  if (eventUpper === 'DOCUMENTS_SUBMITTED') {
    const title = rawTitle || 'Verification documents submitted';
    if (quotedName) {
      return {
        title,
        body: checkLabel
          ? `New documents submitted by ${quotedName} (${checkLabel}).`
          : `New documents submitted by ${quotedName}.`,
      };
    }
    return { title, body: rawBody };
  }

  if (eventUpper === 'CHECK_SUBMITTED' || eventUpper === 'VERIFICATION_CHECK_SUBMITTED') {
    const title = rawTitle || 'Verification check submitted';
    if (quotedName) {
      return {
        title,
        body: checkLabel
          ? `${quotedName}'s ${checkLabel} verification check was submitted.`
          : `${quotedName}'s verification check was submitted.`,
      };
    }
    return { title, body: rawBody };
  }

  if (
    eventUpper === 'APPLICATION_REJECTED' ||
    eventUpper === 'WORKER_REJECTED' ||
    eventUpper === 'WORKER_APPLICATION_REJECTED'
  ) {
    const title = rawTitle || 'Worker application rejected';
    if (quotedName) {
      return { title, body: `Worker ${quotedName}'s application has been rejected.` };
    }
    return { title, body: rawBody || 'A worker application has been rejected.' };
  }

  if (eventUpper === 'RECHECK_DUE' || eventUpper === 'WORKER_RECHECK_DUE') {
    const title = rawTitle || 'Periodic re-check due';
    if (workerName) {
      return {
        title,
        body: checkLabel
          ? `${workerName}'s ${checkLabel} verification is due for a re-check.`
          : `${workerName}'s verification is due for a re-check.`,
      };
    }
    return {
      title,
      body: rawBody || 'A verification check is due for a re-check.',
    };
  }

  if (eventUpper === 'VERIFICATION_APPROVED' || eventUpper === 'WORKER_VERIFIED') {
    const title =
      rawTitle ||
      (eventUpper === 'WORKER_VERIFIED' ? 'Worker verification complete' : 'Verification check approved');
    if (workerName) {
      return {
        title,
        body: checkLabel
          ? `${workerName}'s ${checkLabel} check was approved.`
          : `${workerName}'s verification was approved.`,
      };
    }
    return { title, body: rawBody };
  }

  if (eventUpper === 'VERIFICATION_REJECTED') {
    const title = rawTitle || 'Verification check rejected';
    if (workerName) {
      return {
        title,
        body: checkLabel
          ? `${workerName}'s ${checkLabel} check was rejected.`
          : `${workerName}'s verification was rejected.`,
      };
    }
    return { title, body: rawBody };
  }

  if (isApplicationReopenedEvent(eventUpper)) {
    const title = 'Application Reopened for Verification';
    if (workerName) {
      return {
        title,
        body: `${workerName}'s application has been reopened by Super Admin and is ready for verification.`,
      };
    }
    return {
      title,
      body: rawBody || 'A worker application has been reopened by Super Admin and is ready for verification.',
    };
  }

  return {
    title: rawTitle || deriveTitle(eventUpper, category),
    body: rawBody,
  };
}

export interface VerificationNotificationMeta {
  eventLabel: string;
  tone: 'warning' | 'success' | 'danger' | 'info' | 'primary' | 'neutral';
  actionRequired: string | null;
}

export function formatVerificationCheckDisplayLabel(checkType?: string | null): string | undefined {
  if (!checkType || !String(checkType).trim()) return undefined;
  const upper = String(checkType).trim().toUpperCase();
  if (upper === 'AADHAAR' || upper === 'AADHAR') return 'Aadhaar';
  if (upper === 'ADDRESS_VERIFICATION') return 'Address Verification';
  return formatCheckTypeLabel(upper);
}

export function getVerificationNotificationMeta(
  item: Pick<NotificationItem, 'event'> &
    Partial<Pick<NotificationItem, 'isCorrection' | 'title' | 'body'>>
): VerificationNotificationMeta {
  const ev = (item.event || '').toUpperCase();
  const isCorr = Boolean(
    item.isCorrection ||
      ev === 'DOCUMENTS_RESUBMITTED' ||
      ev === 'DOCUMENT_REUPLOADED' ||
      ev === 'CORRECTIONS_SUBMITTED'
  );

  if (ev === 'RECHECK_DUE' || ev === 'WORKER_RECHECK_DUE') {
    return {
      eventLabel: 'Re-check Due',
      tone: 'warning',
      actionRequired: 'Re-check required',
    };
  }
  if (ev === 'VERIFICATION_APPROVED' || ev === 'WORKER_VERIFIED') {
    return {
      eventLabel: 'Verification Approved',
      tone: 'success',
      actionRequired: null,
    };
  }
  if (
    ev === 'VERIFICATION_REJECTED' ||
    ev === 'APPLICATION_REJECTED' ||
    ev === 'WORKER_REJECTED' ||
    ev === 'WORKER_APPLICATION_REJECTED'
  ) {
    return {
      eventLabel: 'Verification Rejected',
      tone: 'danger',
      actionRequired: 'Review rejection details',
    };
  }
  if (isApplicationReopenedEvent(ev)) {
    return {
      eventLabel: 'Application Reopened',
      tone: 'info',
      actionRequired: 'Reopened dossier review',
    };
  }
  if (isCorr) {
    return {
      eventLabel: 'Corrections Submitted',
      tone: 'info',
      actionRequired: 'Correction review pending',
    };
  }
  if (ev === 'DOCUMENTS_SUBMITTED' || ev === 'CHECK_SUBMITTED' || ev === 'VERIFICATION_CHECK_SUBMITTED') {
    return {
      eventLabel: 'Verification Pending',
      tone: 'primary',
      actionRequired: 'Document review pending',
    };
  }
  if (ev === 'APPLICATION_SUBMITTED' || ev === 'WORKER_APPLICATION_SUBMITTED') {
    return {
      eventLabel: 'Verification Pending',
      tone: 'primary',
      actionRequired: 'Application review pending',
    };
  }
  return {
    eventLabel: 'Verification Update',
    tone: 'neutral',
    actionRequired: null,
  };
}

export type SupportNotificationEventKind =
  | 'NEW_TICKET'
  | 'TICKET_ASSIGNED'
  | 'SLA_BREACHED'
  | 'SLA_WARNING'
  | 'TICKET_ESCALATED'
  | 'TICKET_MESSAGE'
  | 'TICKET_UPDATED';

export function classifySupportNotificationEvent(
  eventUpper: string,
  rawTitle?: string,
  rawBody?: string
): SupportNotificationEventKind {
  if (
    eventUpper === 'TICKET_CREATED' ||
    eventUpper === 'SUPPORT_TICKET_CREATED' ||
    eventUpper === 'NEW_TICKET' ||
    eventUpper === 'TICKET_OPENED'
  ) {
    return 'NEW_TICKET';
  }
  if (eventUpper === 'TICKET_ASSIGNED' || eventUpper === 'SUPPORT_TICKET_ASSIGNED') {
    return 'TICKET_ASSIGNED';
  }
  if (
    eventUpper === 'TICKET_SLA_BREACH' ||
    eventUpper === 'TICKET_SLA_BREACHED' ||
    eventUpper === 'SUPPORT_SLA_BREACH' ||
    eventUpper === 'SLA_BREACH' ||
    eventUpper === 'SLA_BREACHED'
  ) {
    return 'SLA_BREACHED';
  }
  if (eventUpper === 'TICKET_SLA_AT_RISK' || eventUpper === 'SUPPORT_SLA_AT_RISK' || eventUpper === 'SLA_AT_RISK') {
    return 'SLA_WARNING';
  }
  if (
    eventUpper === 'TICKET_ESCALATED' ||
    eventUpper === 'SUPPORT_TICKET_ESCALATED' ||
    eventUpper === 'CUSTOMER_COMPLAINT'
  ) {
    return 'TICKET_ESCALATED';
  }
  if (eventUpper === 'TICKET_MESSAGE' || evUpperIsReply(eventUpper)) {
    return 'TICKET_MESSAGE';
  }

  const combinedLower = `${rawTitle || ''} ${rawBody || ''}`.toLowerCase();
  if (combinedLower.includes('missed its resolution target') || (combinedLower.includes('sla') && combinedLower.includes('breach'))) {
    return 'SLA_BREACHED';
  }
  if (combinedLower.includes('escalated')) return 'TICKET_ESCALATED';
  if (combinedLower.includes('assigned to you') || combinedLower.includes('assigned')) return 'TICKET_ASSIGNED';
  if (combinedLower.includes('new ticket') || combinedLower.includes('raised a ticket')) return 'NEW_TICKET';
  return 'TICKET_UPDATED';
}

function evUpperIsReply(eventUpper: string): boolean {
  return eventUpper === 'TICKET_REPLY' || eventUpper === 'TICKET_NEW_MESSAGE';
}

export function getSupportNotificationEventLabel(
  event: string,
  title?: string,
  body?: string
): string {
  switch (classifySupportNotificationEvent((event || '').toUpperCase(), title, body)) {
    case 'NEW_TICKET':
      return 'New Ticket';
    case 'TICKET_ASSIGNED':
      return 'Ticket Assigned';
    case 'SLA_BREACHED':
      return 'SLA Breached';
    case 'SLA_WARNING':
      return 'SLA At Risk';
    case 'TICKET_ESCALATED':
      return 'Ticket Escalated';
    case 'TICKET_MESSAGE':
      return 'New Message';
    case 'TICKET_UPDATED':
    default:
      return 'Ticket Updated';
  }
}

function formatNormalizedSupportEventCopy(params: {
  eventUpper: string;
  rawTitle: string;
  rawBody: string;
  complainantName?: string;
  issueText?: string;
  category: NotificationCategory;
}): { title: string; body: string } {
  const { eventUpper, rawTitle, rawBody, complainantName, issueText, category } = params;
  const kind = classifySupportNotificationEvent(eventUpper, rawTitle, rawBody);

  // If neither complainantName nor issueText could be resolved, preserve existing non-empty copy cleanly.
  if (!complainantName && !issueText) {
    return {
      title: rawTitle || deriveTitle(eventUpper, category),
      body: rawBody,
    };
  }

  let title: string;
  switch (kind) {
    case 'NEW_TICKET':
      title = complainantName ? `New ticket raised by ${complainantName}` : rawTitle || 'New support ticket';
      break;
    case 'TICKET_ASSIGNED':
      title = 'Ticket assigned to you';
      break;
    case 'SLA_BREACHED':
      title = 'SLA target breached';
      break;
    case 'SLA_WARNING':
      title = 'SLA target at risk';
      break;
    case 'TICKET_ESCALATED':
      title = 'Ticket escalated';
      break;
    case 'TICKET_MESSAGE':
      title = 'New ticket message';
      break;
    case 'TICKET_UPDATED':
    default:
      title = rawTitle || 'Support ticket updated';
      break;
  }

  const bodyParts: string[] = [];
  if (kind !== 'NEW_TICKET' && complainantName) {
    bodyParts.push(`Raised by: ${complainantName}`);
  }
  if (issueText) {
    bodyParts.push(`Issue: ${issueText}`);
  }

  return {
    title,
    body: bodyParts.length > 0 ? bodyParts.join(' · ') : rawBody,
  };
}

/**
 * Returns a human-friendly action CTA label tailored to the notification event and route.
 */
export function getNotificationActionLabel(
  item: Pick<NotificationItem, 'event' | 'route'> &
    Partial<Pick<NotificationItem, 'isCorrection' | 'title' | 'body'>>
): string {
  if (!item.route) return '';
  if (item.route.type === 'ticket') return 'View Ticket';
  const ev = (item.event || '').toUpperCase();
  if (ev === 'WORKER_REGISTERED') return 'View worker profile';
  if (isApplicationReopenedEvent(ev)) {
    return 'Open verification dossier';
  }
  if (
    item.route.type === 'verification' ||
    ev === 'APPLICATION_SUBMITTED' ||
    ev === 'WORKER_APPLICATION_SUBMITTED' ||
    item.isCorrection ||
    ev === 'DOCUMENTS_RESUBMITTED' ||
    ev === 'DOCUMENT_REUPLOADED' ||
    ev === 'CORRECTIONS_SUBMITTED' ||
    ev === 'DOCUMENTS_SUBMITTED' ||
    ev === 'CHECK_SUBMITTED' ||
    ev === 'VERIFICATION_CHECK_SUBMITTED' ||
    ev === 'RECHECK_DUE' ||
    ev === 'WORKER_RECHECK_DUE' ||
    ev === 'VERIFICATION_APPROVED' ||
    ev === 'VERIFICATION_REJECTED' ||
    ev === 'APPLICATION_REJECTED' ||
    ev === 'WORKER_REJECTED' ||
    ev === 'WORKER_APPLICATION_REJECTED'
  ) {
    return 'View Verification';
  }
  switch (item.route.type) {
    case 'booking':
    case 'replacement':
      return 'View Booking';
    case 'customer':
      return 'View Customer';
    case 'worker':
      return 'View Worker';
    case 'payment':
      return 'View Payment';
    case 'attendance':
      return 'View Attendance';
    case 'rating':
      return 'View Review';
    default:
      return `View ${item.route.type}`;
  }
}

/**
 * Resolves destination deep link route path based on notification route, event context, and user role/RBAC.
 */
export function resolveNotificationUrl(
  route?: NotificationRoute | null,
  userRole?: string,
  options?: {
    event?: string;
    checkType?: string;
    isCorrection?: boolean;
    title?: string;
    body?: string;
    userPermissions?: string[];
  }
): string | null {
  if (!route || !route.id || !route.id.trim()) return null;
  const cleanId = route.id.trim();
  const upperRole = (userRole || '').toUpperCase();
  const isSuperAdmin = upperRole === 'SUPER_ADMIN' || Boolean(options?.userPermissions?.includes('*'));
  const isVerificationRole = upperRole === 'VERIFICATION_EXECUTIVE' || upperRole === 'VERIFICATION_SUPERVISOR';
  const perms = options?.userPermissions;
  const hasPermsArray = Array.isArray(perms) && perms.length > 0;

  const canViewWorkers = isSuperAdmin || (hasPermsArray ? hasPermission(perms, PERMISSIONS.WORKER_VIEW) : true);
  const canReviewVerification =
    isSuperAdmin || (hasPermsArray ? hasPermission(perms, PERMISSIONS.VERIFICATION_REVIEW) : isVerificationRole);

  const eventUpper = (options?.event || '').toUpperCase();
  const isCorrectionEvent = Boolean(
    options?.isCorrection ||
    eventUpper === 'DOCUMENTS_RESUBMITTED' ||
    eventUpper === 'DOCUMENT_REUPLOADED' ||
    eventUpper === 'CORRECTIONS_SUBMITTED' ||
    (eventUpper === 'DOCUMENTS_SUBMITTED' &&
      (String(options?.title || '').toLowerCase().includes('updated') ||
        String(options?.body || '').toLowerCase().startsWith('updated documents')))
  );

  if (eventUpper === 'WORKER_REGISTERED') {
    if (canViewWorkers) {
      return `/workers?workerId=${encodeURIComponent(cleanId)}`;
    }
    return canReviewVerification ? `/verification?workerId=${encodeURIComponent(cleanId)}` : null;
  }

  if (isCorrectionEvent) {
    if (canReviewVerification) {
      return `/verification/corrections?workerId=${encodeURIComponent(cleanId)}`;
    }
    return canViewWorkers ? `/workers?workerId=${encodeURIComponent(cleanId)}` : null;
  }

  if (
    eventUpper === 'APPLICATION_SUBMITTED' ||
    eventUpper === 'WORKER_APPLICATION_SUBMITTED' ||
    eventUpper === 'DOCUMENTS_SUBMITTED'
  ) {
    if (canReviewVerification) {
      return `/verification?workerId=${encodeURIComponent(cleanId)}`;
    }
    return canViewWorkers ? `/workers?workerId=${encodeURIComponent(cleanId)}` : null;
  }

  if (eventUpper === 'CHECK_SUBMITTED' || eventUpper === 'VERIFICATION_CHECK_SUBMITTED') {
    if (canReviewVerification) {
      const checkSuffix = options?.checkType
        ? `&checkType=${encodeURIComponent(options.checkType)}`
        : '';
      return `/verification?workerId=${encodeURIComponent(cleanId)}${checkSuffix}`;
    }
    return canViewWorkers ? `/workers?workerId=${encodeURIComponent(cleanId)}` : null;
  }

  if (
    eventUpper === 'APPLICATION_REJECTED' ||
    eventUpper === 'WORKER_REJECTED' ||
    eventUpper === 'WORKER_APPLICATION_REJECTED'
  ) {
    if (route.type === 'verification' && canReviewVerification) {
      return `/verification?workerId=${encodeURIComponent(cleanId)}`;
    }
    if (canViewWorkers) {
      return `/workers?workerId=${encodeURIComponent(cleanId)}`;
    }
    return canReviewVerification ? `/verification?workerId=${encodeURIComponent(cleanId)}` : null;
  }

  if (isApplicationReopenedEvent(eventUpper)) {
    if (canReviewVerification) {
      return `/verification?workerId=${encodeURIComponent(cleanId)}`;
    }
    return canViewWorkers ? `/workers?workerId=${encodeURIComponent(cleanId)}` : null;
  }

  switch (route.type) {
    case 'customer':
      return `/customers?customerId=${encodeURIComponent(cleanId)}`;
    case 'worker':
      return isVerificationRole
        ? `/verification?workerId=${encodeURIComponent(cleanId)}`
        : `/workers?workerId=${encodeURIComponent(cleanId)}`;
    case 'verification':
      return `/verification?workerId=${encodeURIComponent(cleanId)}`;
    case 'booking':
    case 'replacement':
      return `/bookings?bookingId=${encodeURIComponent(cleanId)}&search=${encodeURIComponent(cleanId)}`;
    case 'ticket':
      return `/support?ticketId=${encodeURIComponent(cleanId)}`;
    case 'payment':
      return `/payments?search=${encodeURIComponent(cleanId)}`;
    case 'attendance':
      return '/attendance';
    case 'rating':
      return '/ratings';
    default:
      return null;
  }
}

export interface NotificationNavigationResolution {
  url: string | null;
  reason?: 'NO_ROUTE' | 'INVALID_ID' | 'UNAUTHORIZED' | 'NOT_FOUND';
  message?: string;
}

function isUserAuthorizedForNotificationRoute(
  route: NotificationRoute,
  user: AdminUser | null | undefined
): boolean {
  if (!user) return false;
  const role = (user.role || '').toUpperCase();
  if (role === 'SUPER_ADMIN' || user.permissions?.includes('*')) return true;

  const hasPermsArray = Array.isArray(user.permissions) && user.permissions.length > 0;
  const isVerificationRole = role === 'VERIFICATION_EXECUTIVE' || role === 'VERIFICATION_SUPERVISOR';

  switch (route.type) {
    case 'customer':
      return hasPermsArray ? hasPermission(user.permissions, PERMISSIONS.CUSTOMER_VIEW) : !isVerificationRole;
    case 'worker':
      if (isVerificationRole) {
        return hasPermsArray
          ? hasPermission(user.permissions, PERMISSIONS.VERIFICATION_REVIEW) ||
          hasPermission(user.permissions, PERMISSIONS.WORKER_VIEW)
          : true;
      }
      return hasPermsArray ? hasPermission(user.permissions, PERMISSIONS.WORKER_VIEW) : true;
    case 'verification':
      return hasPermsArray ? hasPermission(user.permissions, PERMISSIONS.VERIFICATION_REVIEW) : isVerificationRole;
    case 'booking':
    case 'replacement':
      return hasPermsArray ? hasPermission(user.permissions, PERMISSIONS.BOOKINGS_VIEW) : !isVerificationRole;
    case 'attendance':
      return hasPermsArray
        ? hasPermission(user.permissions, PERMISSIONS.ATTENDANCE_VIEW)
        : !isVerificationRole;
    case 'rating':
      return hasPermsArray
        ? hasPermission(user.permissions, PERMISSIONS.RATING_VIEW)
        : !isVerificationRole;
    case 'ticket':
      return hasPermsArray ? hasPermission(user.permissions, PERMISSIONS.SUPPORT_VIEW) : !isVerificationRole;
    case 'payment':
      return hasPermsArray ? hasPermission(user.permissions, PERMISSIONS.PAYMENTS_VIEW) : role === 'OPERATIONS_ADMIN';
    default:
      return false;
  }
}

async function resolveAdminEntityId(
  endpoint: '/admin/workers' | '/admin/customers',
  rawId: string,
  preferListLookup: boolean
): Promise<{ resolvedId: string | null; notFound: boolean; forbidden: boolean }> {
  if (preferListLookup) {
    try {
      const match = await findRecordInPaginatedList(endpoint, rawId);
      if (match?.id) return { resolvedId: String(match.id), notFound: false, forbidden: false };
      return { resolvedId: null, notFound: true, forbidden: false };
    } catch (err) {
      const mapped = mapHttpErrorToDomainError(err);
      if (mapped instanceof ForbiddenError || mapped instanceof UnauthorizedError) {
        return { resolvedId: null, notFound: false, forbidden: true };
      }
      // Fall back to direct lookup if list endpoint failed transiently
    }
  }

  try {
    await httpClient.get(`${endpoint}/${encodeURIComponent(rawId)}`);
    return { resolvedId: rawId, notFound: false, forbidden: false };
  } catch (err) {
    const mapped = mapHttpErrorToDomainError(err);
    if (mapped instanceof ForbiddenError || mapped instanceof UnauthorizedError) {
      return { resolvedId: null, notFound: false, forbidden: true };
    }
    if (mapped instanceof NotFoundError) {
      try {
        const match = await findRecordInPaginatedList(endpoint, rawId);
        if (match?.id) {
          return { resolvedId: String(match.id), notFound: false, forbidden: false };
        }
        return { resolvedId: null, notFound: true, forbidden: false };
      } catch (listErr) {
        const mappedListErr = mapHttpErrorToDomainError(listErr);
        if (mappedListErr instanceof ForbiddenError || mappedListErr instanceof UnauthorizedError) {
          return { resolvedId: null, notFound: false, forbidden: true };
        }
        return { resolvedId: null, notFound: true, forbidden: false };
      }
    }
    // Transient server/network failure: let destination view load and offer Retry
    return { resolvedId: rawId, notFound: false, forbidden: false };
  }
}

/**
 * Resolves the safe, role-authorized destination URL for a notification click.
 * Maps user-scoped registration IDs (WORKER_REGISTERED / CUSTOMER_REGISTERED) to their
 * canonical workerId / customerId without issuing repeated 404 requests.
 */
export async function resolveNotificationNavigation(
  item: Pick<NotificationItem, 'event' | 'route'> &
    Partial<Pick<NotificationItem, 'checkType' | 'isCorrection' | 'title' | 'body'>>,
  user: AdminUser | null | undefined
): Promise<NotificationNavigationResolution> {
  if (!item.route) {
    return { url: null, reason: 'NO_ROUTE' };
  }

  const cleanId = typeof item.route.id === 'string' ? item.route.id.trim() : '';
  if (
    !cleanId ||
    cleanId.startsWith('chk-') ||
    cleanId.startsWith('check-') ||
    /^(null|undefined|nan)$/i.test(cleanId)
  ) {
    return {
      url: null,
      reason: 'INVALID_ID',
      message: 'This notification does not reference a valid record identifier.',
    };
  }

  if (!isUserAuthorizedForNotificationRoute(item.route, user)) {
    return {
      url: null,
      reason: 'UNAUTHORIZED',
      message: 'You do not have permission to access the referenced record.',
    };
  }

  let effectiveId = cleanId;
  const eventCode = (item.event || '').toUpperCase();

  if (!env.VITE_USE_MOCK_AUTH) {
    if (item.route.type === 'worker' || item.route.type === 'verification') {
      const preferListLookup = eventCode === 'WORKER_REGISTERED';
      const lookup = await resolveAdminEntityId('/admin/workers', cleanId, preferListLookup);
      if (lookup.forbidden) {
        return {
          url: null,
          reason: 'UNAUTHORIZED',
          message: 'You do not have permission to view this worker record.',
        };
      }
      if (lookup.notFound || !lookup.resolvedId) {
        return {
          url: null,
          reason: 'NOT_FOUND',
          message: 'The referenced worker application could not be found or registration is incomplete.',
        };
      }
      effectiveId = lookup.resolvedId;
    } else if (item.route.type === 'customer') {
      const preferListLookup = eventCode === 'CUSTOMER_REGISTERED';
      const lookup = await resolveAdminEntityId('/admin/customers', cleanId, preferListLookup);
      if (lookup.forbidden) {
        return {
          url: null,
          reason: 'UNAUTHORIZED',
          message: 'You do not have permission to view this customer record.',
        };
      }
      if (lookup.notFound || !lookup.resolvedId) {
        return {
          url: null,
          reason: 'NOT_FOUND',
          message: 'The referenced customer account could not be found.',
        };
      }
      effectiveId = lookup.resolvedId;
    }
  }

  const url = resolveNotificationUrl({ type: item.route.type, id: effectiveId }, user?.role, {
    event: item.event,
    checkType: item.checkType,
    isCorrection: item.isCorrection,
    title: item.title,
    body: item.body,
    userPermissions: user?.permissions,
  });
  return url ? { url } : { url: null, reason: 'INVALID_ID', message: 'Unable to open referenced record.' };
}

/**
 * Removes duplicate notification records with matching IDs (or identical event payloads) while preserving order.
 */
function deduplicateNotificationsById(items: NotificationItem[]): NotificationItem[] {
  const seenIds = new Set<string>();
  const seenSignatures = new Set<string>();
  const seenReopenKeys = new Set<string>();
  return items.filter((item) => {
    if (item.id) {
      if (seenIds.has(item.id)) return false;
      seenIds.add(item.id);
    }
    const evUpper = (item.event || '').toUpperCase();
    if (isApplicationReopenedEvent(evUpper)) {
      const targetId = item.workerId || item.route?.id || '';
      const secondBucket = item.createdAt ? String(item.createdAt).slice(0, 19) : '';
      if (targetId) {
        const reopenSig = `${evUpper}|${targetId}|${secondBucket}`;
        if (seenReopenKeys.has(reopenSig)) return false;
        seenReopenKeys.add(reopenSig);
      }
    }
    const sig = `${evUpper}|${item.route?.type || ''}|${item.route?.id || ''}|${item.createdAt}|${item.title}|${item.body}`;
    if (seenSignatures.has(sig)) return false;
    seenSignatures.add(sig);
    return true;
  });
}

/**
 * Authoritative initial mock notifications using real backend entities.
 */
function createInitialMockNotifications(): NotificationItem[] {
  const now = Date.now();
  return [
    {
      id: 'notif-ops-01',
      event: 'CUSTOMER_REGISTERED',
      title: 'New customer registered',
      body: 'Anand Sharma has joined SevaNest.',
      category: 'CUSTOMER',
      route: { type: 'customer', id: 'C-1092' },
      createdAt: new Date(now - 10 * 60 * 1000).toISOString(),
      readAt: null,
      targetRoles: ['OPERATIONS_ADMIN', 'SUPER_ADMIN'],
      customerId: 'C-1092',
      customerName: 'Anand Sharma',
      customerStatus: 'Verified',
    },
    {
      id: 'notif-ops-02',
      event: 'WORKER_REGISTERED',
      title: 'New worker registered',
      body: 'Ravi Kumar has joined SevaNest.',
      category: 'WORKER',
      route: { type: 'worker', id: 'W-10482' },
      createdAt: new Date(now - 25 * 60 * 1000).toISOString(),
      readAt: null,
      targetRoles: ['OPERATIONS_ADMIN', 'VERIFICATION_EXECUTIVE', 'SUPER_ADMIN'],
      workerId: 'W-10482',
      workerName: 'Ravi Kumar',
      workerStatus: 'Pending Verification',
    },
    {
      id: 'notif-ops-03',
      event: 'BOOKING_CONFIRMED',
      title: 'New booking confirmed',
      body: 'Booking B-90210 confirmed for Elderly Care Helper.',
      category: 'BOOKING',
      route: { type: 'booking', id: 'B-90210' },
      createdAt: new Date(now - 45 * 60 * 1000).toISOString(),
      readAt: null,
      targetRoles: ['OPERATIONS_ADMIN', 'SUPER_ADMIN'],
      customerName: 'Anand Sharma',
      bookingRef: 'B-90210',
      serviceCategory: 'Elderly Care Helper',
      bookingStatus: 'Confirmed',
    },
    {
      id: 'notif-ops-04',
      event: 'WORKER_ACTIVATED',
      title: 'Worker activation readiness',
      body: 'Sunita Devi has completed verification and is ready for activation.',
      category: 'WORKER',
      route: { type: 'worker', id: 'W-20491' },
      createdAt: new Date(now - 90 * 60 * 1000).toISOString(),
      readAt: null,
      targetRoles: ['OPERATIONS_ADMIN', 'SUPER_ADMIN'],
      workerId: 'W-20491',
      workerName: 'Sunita Devi',
      workerStatus: 'Verified',
    },
    {
      id: 'notif-ops-05',
      event: 'BOOKING_CANCELLED',
      title: 'Booking cancellation alert',
      body: 'Booking B-90211 was cancelled by customer Deepak Verma.',
      category: 'BOOKING',
      route: { type: 'booking', id: 'B-90211' },
      createdAt: new Date(now - 180 * 60 * 1000).toISOString(),
      readAt: null,
      targetRoles: ['OPERATIONS_ADMIN', 'SUPER_ADMIN'],
      customerName: 'Deepak Verma',
      bookingRef: 'B-90211',
      bookingStatus: 'Cancelled',
    },
    {
      id: 'notif-verif-01',
      event: 'WORKER_APPLICATION_SUBMITTED',
      title: 'Worker application awaiting verification',
      body: 'Ravi Kumar (APP-10482) submitted application for verification review.',
      category: 'VERIFICATION',
      route: { type: 'verification', id: 'W-10482' },
      createdAt: new Date(now - 20 * 60 * 1000).toISOString(),
      readAt: null,
      targetRoles: ['VERIFICATION_EXECUTIVE', 'SUPER_ADMIN'],
      workerId: 'W-10482',
      workerName: 'Ravi Kumar',
    },
    {
      id: 'notif-verif-02',
      event: 'DOCUMENTS_SUBMITTED',
      title: 'Documents submitted for verification',
      body: 'Identity proof and police certificate uploaded for Zoya Khan.',
      category: 'VERIFICATION',
      route: { type: 'verification', id: 'W-101' },
      createdAt: new Date(now - 60 * 60 * 1000).toISOString(),
      readAt: null,
      targetRoles: ['VERIFICATION_EXECUTIVE', 'SUPER_ADMIN'],
      workerId: 'W-101',
      workerName: 'Zoya Khan',
      checkType: 'IDENTITY',
    },
    {
      id: 'notif-verif-03',
      event: 'RECHECK_DUE',
      title: 'Re-check due',
      body: 'Annual background re-check due for Rekha Sharma.',
      category: 'VERIFICATION',
      route: { type: 'verification', id: 'W-104' },
      createdAt: new Date(now - 120 * 60 * 1000).toISOString(),
      readAt: null,
      targetRoles: ['VERIFICATION_EXECUTIVE', 'SUPER_ADMIN'],
      workerId: 'W-104',
      workerName: 'Rekha Sharma',
      checkType: 'POLICE_VERIFICATION',
    },
    {
      id: 'notif-supp-01',
      event: 'TICKET_CREATED',
      title: 'New customer support ticket',
      body: 'Issue: Worker did not arrive for scheduled morning cleaning shift (07:00 AM).',
      category: 'SUPPORT',
      route: { type: 'ticket', id: 'TKT-1082' },
      createdAt: new Date(now - 15 * 60 * 1000).toISOString(),
      readAt: null,
      targetRoles: ['SUPPORT_EXECUTIVE', 'SUPER_ADMIN'],
      ticketId: 'TKT-1082',
      complainantName: 'Anand Sharma',
      complainantType: 'CUSTOMER',
      ticketSubject: 'Worker did not arrive for scheduled morning cleaning shift',
      ticketPriority: 'HIGH',
    },
    {
      id: 'notif-supp-02',
      event: 'CUSTOMER_COMPLAINT',
      title: 'Customer complaint escalated',
      body: 'Issue: Urgent replacement cook requested due to ongoing dietary preparation mismatches.',
      category: 'SUPPORT',
      route: { type: 'ticket', id: 'TKT-1082' },
      createdAt: new Date(now - 50 * 60 * 1000).toISOString(),
      readAt: null,
      targetRoles: ['SUPPORT_EXECUTIVE', 'SUPER_ADMIN'],
      ticketId: 'TKT-1082',
      complainantName: 'Priya Reddy',
      complainantType: 'CUSTOMER',
      ticketSubject: 'Urgent replacement cook requested due to dietary preparation mismatches',
      ticketPriority: 'CRITICAL',
    },
    {
      id: 'notif-supp-03',
      event: 'SUPPORT_SLA_BREACH',
      title: 'Support SLA breach warning',
      body: 'Issue: High-priority response window approaching deadline for House Maid grievance.',
      category: 'SUPPORT',
      route: { type: 'ticket', id: 'TKT-1082' },
      createdAt: new Date(now - 80 * 60 * 1000).toISOString(),
      readAt: null,
      targetRoles: ['SUPPORT_EXECUTIVE', 'OPERATIONS_ADMIN', 'SUPER_ADMIN'],
      ticketId: 'TKT-1082',
      complainantName: 'Rajesh Kumar',
      complainantType: 'CUSTOMER',
      ticketSubject: 'Driver route knowledge discrepancy on airport pickup',
      ticketPriority: 'HIGH',
    },
    {
      id: 'notif-sys-01',
      event: 'SYSTEM_ALERT',
      title: 'Platform configuration synchronized',
      body: 'Updated service area cluster definitions and commission fee matrices published.',
      category: 'SYSTEM',
      route: null,
      createdAt: new Date(now - 240 * 60 * 1000).toISOString(),
      readAt: null,
      targetRoles: ['SUPER_ADMIN'],
    },
  ];
}

/**
 * Real backend Notification Repository connecting to live /api/v1/notifications endpoints.
 */
export class RealNotificationRepository implements INotificationRepository {
  private categoryScanCache: {
    userKey: string;
    categories: NotificationCategory[];
    expiresAt: number;
  } | null = null;

  private deriveProvisionalRouteAndCategory(raw: Record<string, unknown>): {
    category: NotificationCategory;
    route: NotificationRoute | null;
  } {
    const event = String(raw.event || '');
    const evUpper = event.toUpperCase();
    const routeObj =
      raw.route && typeof raw.route === 'object'
        ? (raw.route as { type?: string; id?: string })
        : null;
    const metadata =
      raw.metadata && typeof raw.metadata === 'object'
        ? (raw.metadata as Record<string, unknown>)
        : undefined;

    let route: NotificationRoute | null =
      routeObj && routeObj.type && routeObj.id
        ? { type: routeObj.type as NotificationRoute['type'], id: String(routeObj.id) }
        : null;

    const inlineTicket = extractInlineTicketContext(raw, metadata);
    if (!route && inlineTicket.ticketId && isSupportTicketEvent(evUpper, routeObj?.type)) {
      route = { type: 'ticket', id: inlineTicket.ticketId };
    }

    const fallbackWorkerId =
      raw.workerId ||
      metadata?.workerId ||
      raw.applicantId ||
      metadata?.applicantId ||
      metadata?.userId ||
      raw.userId ||
      raw.entityId;

    if (!route && fallbackWorkerId && isWorkerOrVerificationEvent(evUpper)) {
      route = {
        type:
          evUpper === 'WORKER_REGISTERED' ||
          evUpper === 'APPLICATION_REJECTED' ||
          evUpper === 'WORKER_REJECTED' ||
          evUpper === 'WORKER_APPLICATION_REJECTED'
            ? 'worker'
            : 'verification',
        id: String(fallbackWorkerId),
      };
    } else if (
      route &&
      (evUpper === 'APPLICATION_SUBMITTED' ||
        evUpper === 'WORKER_APPLICATION_SUBMITTED' ||
        isApplicationReopenedEvent(evUpper))
    ) {
      route = { type: 'verification', id: route.id };
    }

    return {
      category: deriveCategory(event, route),
      route,
    };
  }

  private matchesRawSearchQuery(raw: Record<string, unknown>, queryLower: string): boolean {
    const metadata =
      raw.metadata && typeof raw.metadata === 'object'
        ? (raw.metadata as Record<string, unknown>)
        : undefined;
    const routeObj =
      raw.route && typeof raw.route === 'object'
        ? (raw.route as { type?: string; id?: string })
        : null;
    const idCandidates = [
      routeObj?.id,
      raw.workerId,
      raw.customerId,
      raw.bookingId,
      raw.ticketId,
      metadata?.workerId,
      metadata?.customerId,
      metadata?.bookingId,
      metadata?.ticketId,
    ]
      .filter((v): v is string => typeof v === 'string' && v.trim().length > 0);

    const directoryCachedNames = idCandidates.flatMap((id) => [
      getWorkerName(id),
      getCustomerName(id),
      formatBookingReference(id),
    ]);

    const { category } = this.deriveProvisionalRouteAndCategory(raw);
    const haystack = [
      raw.title,
      raw.body,
      raw.event,
      deriveTitle(String(raw.event || ''), category),
      routeObj?.type,
      routeObj?.id,
      raw.workerName,
      raw.applicantName,
      raw.customerName,
      raw.complainantName,
      raw.bookingRef,
      raw.transactionRef,
      raw.serviceCategory,
      metadata?.workerName,
      metadata?.customerName,
      metadata?.complainantName,
      metadata?.bookingRef,
      metadata?.subject,
      ...idCandidates,
      ...directoryCachedNames,
    ]
      .filter((val): val is string => typeof val === 'string' && val.trim().length > 0)
      .join(' ')
      .toLowerCase();

    return haystack.includes(queryLower);
  }

  private async enrichAndMapNotifications(
    rawList: Array<Record<string, unknown>>,
    user: AdminUser | null | undefined
  ): Promise<NotificationItem[]> {
    const userRole = (user?.role || '').toUpperCase();
    const userPermissions = user?.permissions;
    const hasPermsArray = Array.isArray(userPermissions) && userPermissions.length > 0;
    const hasWildcard = Boolean(userPermissions?.includes('*')) || userRole === 'SUPER_ADMIN';
    const canLookupWorkers =
      hasWildcard ||
      !userRole ||
      (hasPermsArray
        ? hasPermission(userPermissions, PERMISSIONS.WORKER_VIEW) ||
          hasPermission(userPermissions, PERMISSIONS.VERIFICATION_REVIEW)
        : userRole === 'VERIFICATION_EXECUTIVE' ||
          userRole === 'VERIFICATION_SUPERVISOR' ||
          userRole === 'OPERATIONS_ADMIN');
    const canLookupCustomers =
      hasWildcard ||
      !userRole ||
      (hasPermsArray
        ? hasPermission(userPermissions, PERMISSIONS.CUSTOMER_VIEW)
        : userRole === 'SUPPORT_EXECUTIVE' || userRole === 'OPERATIONS_ADMIN');
    const canLookupSupport =
      hasWildcard ||
      !userRole ||
      (hasPermsArray
        ? hasPermission(userPermissions, PERMISSIONS.SUPPORT_VIEW)
        : userRole === 'SUPPORT_EXECUTIVE' || userRole === 'OPERATIONS_ADMIN');
    const canLookupBookings =
      hasWildcard ||
      !userRole ||
      (hasPermsArray
        ? hasPermission(userPermissions, PERMISSIONS.BOOKINGS_VIEW)
        : userRole === 'OPERATIONS_ADMIN');
    const canLookupPayments =
      hasWildcard ||
      !userRole ||
      (hasPermsArray
        ? hasPermission(userPermissions, PERMISSIONS.PAYMENTS_VIEW)
        : userRole === 'OPERATIONS_ADMIN');
    const canLookupRatings =
      hasWildcard ||
      !userRole ||
      (hasPermsArray
        ? hasPermission(userPermissions, PERMISSIONS.RATING_VIEW)
        : userRole === 'OPERATIONS_ADMIN');

    const idsNeedingWorkerResolution: string[] = [];
    const idsNeedingSupportResolution: string[] = [];
    const idsNeedingCustomerResolution: string[] = [];
    const idsNeedingBookingResolution: string[] = [];
    const idsNeedingPaymentResolution: string[] = [];
    const idsNeedingRatingResolution: string[] = [];

    for (const raw of rawList) {
      const eventUpper = String(raw.event || '').toUpperCase();
      const routeObj =
        raw.route && typeof raw.route === 'object' ? (raw.route as { type?: string; id?: string }) : null;
      const metadata =
        raw.metadata && typeof raw.metadata === 'object' ? (raw.metadata as Record<string, unknown>) : undefined;
      const provisionalCategory = deriveCategory(
        eventUpper,
        routeObj?.type && routeObj?.id
          ? { type: routeObj.type as NotificationRoute['type'], id: String(routeObj.id) }
          : null
      );

      if (isSupportTicketEvent(eventUpper, routeObj?.type)) {
        const inlineTicket = extractInlineTicketContext(raw, metadata);
        if (
          inlineTicket.ticketId &&
          (!inlineTicket.complainantName ||
            (!inlineTicket.subject && !inlineTicket.description) ||
            !inlineTicket.priority)
        ) {
          idsNeedingSupportResolution.push(inlineTicket.ticketId);
        }
      }

      if (provisionalCategory === 'CUSTOMER') {
        const cid = normalizeText(routeObj?.id ?? raw.customerId ?? metadata?.customerId ?? metadata?.userId ?? raw.userId ?? raw.entityId);
        if (cid && !sanitizeRealName(raw.customerName ?? metadata?.customerName)) {
          idsNeedingCustomerResolution.push(cid);
        }
      }

      if (provisionalCategory === 'BOOKING' || provisionalCategory === 'ATTENDANCE') {
        const bid = normalizeText(
          (routeObj?.type === 'booking' || routeObj?.type === 'replacement' ? routeObj.id : undefined) ??
            raw.bookingId ??
            metadata?.bookingId
        );
        if (bid) idsNeedingBookingResolution.push(bid);
      }

      if (provisionalCategory === 'PAYMENT') {
        const pid = normalizeText((routeObj?.type === 'payment' ? routeObj.id : undefined) ?? raw.paymentId ?? metadata?.paymentId ?? raw.entityId);
        if (pid) idsNeedingPaymentResolution.push(pid);
        const pbid = normalizeText(raw.bookingId ?? metadata?.bookingId);
        if (pbid) idsNeedingBookingResolution.push(pbid);
      }

      if (provisionalCategory === 'RATING') {
        const rid = normalizeText(routeObj?.id ?? raw.ratingId ?? metadata?.ratingId ?? raw.bookingId ?? metadata?.bookingId);
        if (rid) idsNeedingRatingResolution.push(rid);
      }

      if (!isWorkerOrVerificationEvent(eventUpper, routeObj?.type)) continue;
      const inlineName = extractInlineWorkerName(raw, metadata);
      const refId = normalizeText(
        routeObj?.id ??
        raw.workerId ??
        metadata?.workerId ??
        raw.applicantId ??
        metadata?.applicantId ??
        metadata?.userId ??
        raw.userId ??
        raw.entityId
      );
      if (refId && (!inlineName || eventUpper === 'WORKER_REGISTERED')) {
        idsNeedingWorkerResolution.push(refId);
      }
    }

    const [supportLookup, bookingLookup, paymentLookup, ratingLookup] = await Promise.all([
      canLookupSupport && idsNeedingSupportResolution.length > 0
        ? resolveSupportTicketLookupMap(idsNeedingSupportResolution, {
            canLookupCustomers,
            canLookupWorkers,
            skipDirectoryPreloads: true,
          })
        : Promise.resolve(new Map<string, SupportTicketLookupEntry>()),
      canLookupBookings && idsNeedingBookingResolution.length > 0
        ? resolveBookingLookupMap(idsNeedingBookingResolution, {
            canLookupCustomers,
            canLookupWorkers,
            skipDirectoryPreloads: true,
          })
        : Promise.resolve(new Map<string, BookingLookupEntry>()),
      canLookupPayments && idsNeedingPaymentResolution.length > 0
        ? resolvePaymentLookupMap(idsNeedingPaymentResolution)
        : Promise.resolve(new Map<string, PaymentLookupEntry>()),
      canLookupRatings && idsNeedingRatingResolution.length > 0
        ? resolveRatingLookupMap(idsNeedingRatingResolution)
        : Promise.resolve(new Map<string, RatingLookupEntry>()),
    ]);

    if (canLookupBookings) {
      const extraBookingIds: string[] = [];
      for (const p of paymentLookup.values()) {
        if (p.bookingId && !bookingLookup.has(p.bookingId)) extraBookingIds.push(p.bookingId);
      }
      for (const r of ratingLookup.values()) {
        if (r.bookingId && !bookingLookup.has(r.bookingId)) extraBookingIds.push(r.bookingId);
      }
      if (extraBookingIds.length > 0) {
        const extraBookings = await resolveBookingLookupMap(extraBookingIds, {
          canLookupCustomers,
          canLookupWorkers,
          skipDirectoryPreloads: true,
        });
        for (const [k, v] of extraBookings.entries()) {
          bookingLookup.set(k, v);
        }
      }
    }

    for (const s of supportLookup.values()) {
      if (!s.complainantName && s.creatorUserId) {
        if (s.complainantType === 'WORKER') idsNeedingWorkerResolution.push(s.creatorUserId);
        else idsNeedingCustomerResolution.push(s.creatorUserId);
      }
    }
    for (const b of bookingLookup.values()) {
      if (b.customerUserId && !b.customerName) idsNeedingCustomerResolution.push(b.customerUserId);
      if (b.workerId && !b.workerName) idsNeedingWorkerResolution.push(b.workerId);
    }
    for (const r of ratingLookup.values()) {
      if (r.customerUserId && !r.customerName) idsNeedingCustomerResolution.push(r.customerUserId);
      if (r.workerId && !r.workerName) idsNeedingWorkerResolution.push(r.workerId);
    }

    const [workerLookup, customerLookup] = await Promise.all([
      canLookupWorkers && idsNeedingWorkerResolution.length > 0
        ? resolveWorkerLookupMap(idsNeedingWorkerResolution)
        : Promise.resolve(new Map<string, WorkerLookupEntry>()),
      canLookupCustomers && idsNeedingCustomerResolution.length > 0
        ? resolveCustomerLookupMap(idsNeedingCustomerResolution)
        : Promise.resolve(new Map<string, CustomerLookupEntry>()),
    ]);

    for (const s of supportLookup.values()) {
      if (!s.complainantName && s.creatorUserId) {
        s.complainantName =
          s.complainantType === 'WORKER'
            ? sanitizeRealName(workerLookup.get(s.creatorUserId)?.name ?? getWorkerName(s.creatorUserId))
            : sanitizeRealName(customerLookup.get(s.creatorUserId)?.name ?? getCustomerName(s.creatorUserId));
      }
    }
    for (const b of bookingLookup.values()) {
      if (!b.customerName && b.customerUserId) {
        b.customerName = sanitizeRealName(customerLookup.get(b.customerUserId)?.name ?? getCustomerName(b.customerUserId));
      }
      if (!b.workerName && b.workerId) {
        b.workerName = sanitizeRealName(workerLookup.get(b.workerId)?.name ?? getWorkerName(b.workerId));
      }
    }
    for (const r of ratingLookup.values()) {
      if (!r.customerName && r.customerUserId) {
        r.customerName = sanitizeRealName(customerLookup.get(r.customerUserId)?.name ?? getCustomerName(r.customerUserId));
      }
      if (!r.workerName && r.workerId) {
        r.workerName = sanitizeRealName(workerLookup.get(r.workerId)?.name ?? getWorkerName(r.workerId));
      }
    }

    const mappedItems: NotificationItem[] = rawList.map((raw) => {
      const id = String(raw.id || '');
      const event = String(raw.event || '');
      const evUpper = event.toUpperCase();
      const routeObj = raw.route && typeof raw.route === 'object'
        ? (raw.route as { type?: string; id?: string })
        : null;
      const metadata = raw.metadata && typeof raw.metadata === 'object'
        ? (raw.metadata as Record<string, unknown>)
        : undefined;

      const rawTitle = raw.title ? String(raw.title) : '';
      const rawBody = String(raw.body || '');
      const checkType = extractCheckType(raw, rawBody, metadata);
      const isCorrection = isUpdatedOrCorrectionDocNotification(evUpper, rawTitle, rawBody, metadata);

      let route: NotificationRoute | null = routeObj && routeObj.type && routeObj.id
        ? { type: routeObj.type as NotificationRoute['type'], id: String(routeObj.id) }
        : null;

      const inlineTicket = extractInlineTicketContext(raw, metadata);
      if (!route && inlineTicket.ticketId && isSupportTicketEvent(evUpper, routeObj?.type)) {
        route = { type: 'ticket', id: inlineTicket.ticketId };
      }

      const fallbackWorkerId =
        raw.workerId ||
        metadata?.workerId ||
        raw.applicantId ||
        metadata?.applicantId ||
        metadata?.userId ||
        raw.userId ||
        raw.entityId;

      if (!route && fallbackWorkerId && isWorkerOrVerificationEvent(evUpper)) {
        route = {
          type:
            evUpper === 'WORKER_REGISTERED' ||
            evUpper === 'APPLICATION_REJECTED' ||
            evUpper === 'WORKER_REJECTED' ||
            evUpper === 'WORKER_APPLICATION_REJECTED'
              ? 'worker'
              : 'verification',
          id: String(fallbackWorkerId),
        };
      } else if (
        route &&
        (evUpper === 'APPLICATION_SUBMITTED' ||
          evUpper === 'WORKER_APPLICATION_SUBMITTED' ||
          isApplicationReopenedEvent(evUpper))
      ) {
        route = { type: 'verification', id: route.id };
      }

      const isWorkerVerif = isWorkerOrVerificationEvent(evUpper, route?.type);
      const lookupKey = isWorkerVerif
        ? route?.id || (fallbackWorkerId ? String(fallbackWorkerId) : undefined)
        : undefined;
      const matchedWorker = lookupKey ? workerLookup.get(lookupKey) : undefined;
      const resolvedWorkerId = matchedWorker?.workerId || lookupKey;
      const resolvedWorkerName = isWorkerVerif
        ? extractInlineWorkerName(raw, metadata) || sanitizeRealName(matchedWorker?.name)
        : undefined;

      if (route && (route.type === 'worker' || route.type === 'verification') && matchedWorker?.workerId) {
        route = { ...route, id: matchedWorker.workerId };
      }

      const isTicketNotif = isSupportTicketEvent(evUpper, route?.type);
      const matchedTicket = isTicketNotif && inlineTicket.ticketId ? supportLookup.get(inlineTicket.ticketId) : undefined;
      const resolvedTicketId = inlineTicket.ticketId || (route?.type === 'ticket' ? route.id : undefined);
      const resolvedComplainantName = inlineTicket.complainantName || matchedTicket?.complainantName;
      const resolvedComplainantType = inlineTicket.complainantType || matchedTicket?.complainantType;
      const resolvedTicketSubject = inlineTicket.subject || matchedTicket?.subject;
      const resolvedTicketDescription = inlineTicket.description || matchedTicket?.description;
      const resolvedTicketPriority = inlineTicket.priority || matchedTicket?.priority;
      const issueText = resolvedTicketSubject || resolvedTicketDescription;

      const category = deriveCategory(event, route);
      const formatted = isTicketNotif
        ? formatNormalizedSupportEventCopy({
          eventUpper: evUpper,
          rawTitle,
          rawBody,
          complainantName: resolvedComplainantName,
          issueText,
          category,
        })
        : isWorkerOrVerificationEvent(evUpper, route?.type)
          ? formatNormalizedWorkerEventCopy({
            eventUpper: evUpper,
            rawTitle,
            rawBody,
            workerName: resolvedWorkerName,
            checkType,
            isCorrection,
            category,
          })
          : {
            title: rawTitle || deriveTitle(event, category),
            body: rawBody,
          };

      const readAt = raw.readAt ? String(raw.readAt) : null;
      const createdAt = raw.createdAt ? String(raw.createdAt) : new Date().toISOString();

      let resolvedCustomerId: string | undefined;
      let resolvedCustomerName: string | undefined;
      let resolvedCustomerStatus: string | undefined;
      let resolvedWorkerStatus: string | undefined = matchedWorker?.status
        ? formatNotificationStatusLabel(matchedWorker.status)
        : undefined;
      let resolvedBookingRef: string | undefined;
      let resolvedServiceCategory: string | undefined;
      let resolvedBookingStatus: string | undefined;
      let resolvedPaymentAmountText: string | undefined;
      let resolvedTransactionRef: string | undefined;
      let resolvedPaymentStatus: string | undefined;
      let resolvedAttendanceDate: string | undefined;
      let resolvedAttendanceStatus: string | undefined;
      let resolvedRatingScore: number | undefined;
      let resolvedReviewText: string | undefined;
      let extraWorkerName = resolvedWorkerName;
      let extraWorkerId = resolvedWorkerId;

      if (category === 'CUSTOMER') {
        const cid =
          normalizeText(
            (route?.type === 'customer' ? route.id : undefined) ??
              raw.customerId ??
              metadata?.customerId ??
              metadata?.userId ??
              raw.userId ??
              raw.entityId
          ) || undefined;
        const matchedCust = cid ? customerLookup.get(cid) : undefined;
        resolvedCustomerId = matchedCust?.customerId || cid;
        resolvedCustomerName =
          sanitizeRealName(raw.customerName ?? metadata?.customerName) || matchedCust?.name;
        resolvedCustomerStatus =
          formatNotificationStatusLabel(
            normalizeText(raw.verificationStatus ?? raw.kycStatus ?? metadata?.verificationStatus ?? metadata?.kycStatus)
          ) ||
          matchedCust?.verificationStatus ||
          matchedCust?.accountStatus;
        if (!route && resolvedCustomerId) {
          route = { type: 'customer', id: resolvedCustomerId };
        } else if (route?.type === 'customer' && matchedCust?.customerId) {
          route = { ...route, id: matchedCust.customerId };
        }
      } else if (category === 'BOOKING') {
        const bid = normalizeText(
          (route?.type === 'booking' || route?.type === 'replacement' ? route.id : undefined) ??
            raw.bookingId ??
            metadata?.bookingId
        );
        const matchedBooking = bid ? bookingLookup.get(bid) : undefined;
        resolvedBookingRef =
          normalizeText(raw.bookingRef ?? metadata?.bookingRef) ||
          matchedBooking?.bookingRef ||
          (bid ? formatBookingReference(bid) : undefined);
        resolvedServiceCategory =
          normalizeText(raw.serviceCategory ?? metadata?.serviceCategory) || matchedBooking?.serviceCategory;
        resolvedBookingStatus =
          formatNotificationStatusLabel(normalizeText(raw.status ?? metadata?.bookingStatus)) ||
          matchedBooking?.status;
        resolvedCustomerName =
          sanitizeRealName(raw.customerName ?? metadata?.customerName) || matchedBooking?.customerName;
        extraWorkerName =
          sanitizeRealName(raw.workerName ?? metadata?.workerName) ||
          matchedBooking?.workerName ||
          extraWorkerName;
        extraWorkerId = matchedBooking?.workerId || extraWorkerId;
      } else if (category === 'PAYMENT') {
        const pid = normalizeText(
          (route?.type === 'payment' ? route.id : undefined) ?? raw.paymentId ?? metadata?.paymentId ?? raw.entityId
        );
        const matchedPay = pid ? paymentLookup.get(pid) : undefined;
        const pBookingId = normalizeText(raw.bookingId ?? metadata?.bookingId) || matchedPay?.bookingId;
        const matchedPayBooking = pBookingId ? bookingLookup.get(pBookingId) : undefined;
        resolvedBookingRef =
          normalizeText(raw.bookingRef ?? metadata?.bookingRef) ||
          matchedPay?.bookingRef ||
          matchedPayBooking?.bookingRef;
        resolvedPaymentAmountText =
          formatAmountInrFromMinor(raw.amountMinor ?? metadata?.amountMinor, raw.amount ?? metadata?.amount) ||
          matchedPay?.amountText;
        resolvedTransactionRef =
          normalizeText(
            raw.receiptNumber ?? raw.gatewayReference ?? raw.transactionRef ?? metadata?.transactionRef
          ) || matchedPay?.transactionRef;
        resolvedPaymentStatus =
          formatNotificationStatusLabel(
            normalizeText(raw.refundStatus ?? raw.paymentStatus ?? metadata?.paymentStatus)
          ) || matchedPay?.status;
        resolvedCustomerName =
          sanitizeRealName(raw.customerName ?? metadata?.customerName) ||
          matchedPay?.customerName ||
          matchedPayBooking?.customerName;
        extraWorkerName =
          sanitizeRealName(raw.workerName ?? metadata?.workerName) ||
          matchedPay?.workerName ||
          matchedPayBooking?.workerName ||
          extraWorkerName;
      } else if (category === 'ATTENDANCE') {
        const bid = normalizeText(
          (route?.type === 'booking' ? route.id : undefined) ?? raw.bookingId ?? metadata?.bookingId
        );
        const matchedBooking = bid ? bookingLookup.get(bid) : undefined;
        resolvedBookingRef =
          normalizeText(raw.bookingRef ?? metadata?.bookingRef) ||
          matchedBooking?.bookingRef ||
          (bid ? formatBookingReference(bid) : undefined);
        resolvedServiceCategory =
          normalizeText(raw.serviceCategory ?? metadata?.serviceCategory) || matchedBooking?.serviceCategory;
        extraWorkerName =
          sanitizeRealName(raw.workerName ?? metadata?.workerName) ||
          matchedBooking?.workerName ||
          extraWorkerName;
        resolvedCustomerName =
          sanitizeRealName(raw.customerName ?? metadata?.customerName) || matchedBooking?.customerName;
        const rawAttDate = normalizeText(raw.attendanceDate ?? raw.date ?? metadata?.attendanceDate ?? metadata?.date);
        if (rawAttDate) {
          const formattedAttDate = formatDateIST(rawAttDate);
          resolvedAttendanceDate = formattedAttDate !== '—' ? formattedAttDate : rawAttDate;
        }
        resolvedAttendanceStatus = formatNotificationStatusLabel(
          normalizeText(raw.attendanceStatus ?? raw.status ?? metadata?.attendanceStatus ?? metadata?.status)
        );
        if (!route) {
          route = bid ? { type: 'booking', id: bid } : { type: 'attendance', id: id || 'attendance' };
        }
      } else if (category === 'RATING') {
        const rid = normalizeText(route?.id ?? raw.ratingId ?? metadata?.ratingId ?? raw.bookingId ?? metadata?.bookingId);
        const matchedRating = rid ? ratingLookup.get(rid) : undefined;
        const rBookingId =
          normalizeText(raw.bookingId ?? metadata?.bookingId) || matchedRating?.bookingId;
        const matchedRatingBooking = rBookingId ? bookingLookup.get(rBookingId) : undefined;
        resolvedBookingRef =
          normalizeText(raw.bookingRef ?? metadata?.bookingRef) ||
          matchedRating?.bookingRef ||
          matchedRatingBooking?.bookingRef;
        resolvedServiceCategory =
          normalizeText(raw.serviceCategory ?? metadata?.serviceCategory) ||
          matchedRatingBooking?.serviceCategory;
        resolvedCustomerName =
          sanitizeRealName(raw.customerName ?? metadata?.customerName) ||
          matchedRating?.customerName ||
          matchedRatingBooking?.customerName;
        extraWorkerName =
          sanitizeRealName(raw.workerName ?? metadata?.workerName) ||
          matchedRating?.workerName ||
          matchedRatingBooking?.workerName ||
          extraWorkerName;
        const rawScore = Number(raw.score ?? raw.rating ?? metadata?.score ?? metadata?.rating);
        resolvedRatingScore =
          Number.isFinite(rawScore) && rawScore > 0 ? rawScore : matchedRating?.score;
        resolvedReviewText =
          normalizeText(raw.review ?? raw.comment ?? metadata?.review ?? metadata?.comment) ||
          matchedRating?.review;
        if (!route) {
          route = { type: 'rating', id: rid || id || 'ratings' };
        }
      } else if (category === 'WORKER') {
        if (!resolvedWorkerStatus) {
          resolvedWorkerStatus = formatNotificationStatusLabel(
            normalizeText(raw.workerStatus ?? raw.activationStatus ?? raw.onboardingStatus ?? metadata?.workerStatus)
          );
        }
      }

      return {
        id,
        event,
        title: formatted.title,
        body: formatted.body,
        route,
        readAt,
        createdAt,
        category,
        targetRoles: [],
        workerId: extraWorkerId,
        workerName: extraWorkerName,
        workerStatus: resolvedWorkerStatus,
        checkType,
        isCorrection,
        customerId: resolvedCustomerId,
        customerName: resolvedCustomerName,
        customerStatus: resolvedCustomerStatus,
        bookingRef: resolvedBookingRef,
        serviceCategory: resolvedServiceCategory,
        bookingStatus: resolvedBookingStatus,
        paymentAmountText: resolvedPaymentAmountText,
        transactionRef: resolvedTransactionRef,
        paymentStatus: resolvedPaymentStatus,
        attendanceDate: resolvedAttendanceDate,
        attendanceStatus: resolvedAttendanceStatus,
        ratingScore: resolvedRatingScore,
        reviewText: resolvedReviewText,
        ...(isTicketNotif
          ? {
              ticketId: resolvedTicketId,
              complainantName: resolvedComplainantName,
              complainantType: resolvedComplainantType,
              ticketSubject: resolvedTicketSubject,
              ticketDescription: resolvedTicketDescription,
              ticketPriority: resolvedTicketPriority,
            }
          : {}),
      };
    });

    const deduped = deduplicateNotificationsById(mappedItems);
    return deduped.filter((item) => !user?.role || isNotificationCategoryAuthorized(item.category, user));
  }

  async getAvailableCategories(): Promise<NotificationCategory[]> {
    const user = useAuthStore.getState().user;
    if (!user) return [];
    const userKey = `${user.id || ''}:${user.role || ''}`;
    if (
      this.categoryScanCache &&
      this.categoryScanCache.userKey === userKey &&
      this.categoryScanCache.expiresAt > Date.now()
    ) {
      return this.categoryScanCache.categories;
    }

    try {
      const response = await httpClient.get<{
        data?: Array<Record<string, unknown>>;
        meta?: { total?: number };
      }>('/notifications', { params: { page: 1, limit: 100 } });
      const rawList = Array.isArray(response.data?.data)
        ? response.data.data
        : Array.isArray(response.data)
          ? response.data
          : [];
      const found = new Set<NotificationCategory>();
      for (const raw of rawList) {
        const { category } = this.deriveProvisionalRouteAndCategory(raw);
        if (!user.role || isNotificationCategoryAuthorized(category, user)) {
          found.add(category);
        }
      }
      const categories = [...found];
      this.categoryScanCache = {
        userKey,
        categories,
        expiresAt: Date.now() + 30_000,
      };
      return categories;
    } catch {
      return [];
    }
  }

  async getNotifications(filter?: NotificationFilter): Promise<NotificationPageResult> {
    try {
      const user = useAuthStore.getState().user;
      const requestedCategory =
        filter?.category && filter.category !== 'ALL' ? filter.category : undefined;
      const searchLower = filter?.search?.trim().toLowerCase() || '';
      const needsClientPass = Boolean(filter?.readOnly || requestedCategory || searchLower);

      if (!needsClientPass) {
        const params: Record<string, unknown> = {};
        if (filter?.unreadOnly) params.unreadOnly = true;
        if (filter?.page) params.page = filter.page;
        if (filter?.limit) params.limit = filter.limit;

        const response = await httpClient.get<{
          data: Array<Record<string, unknown>>;
          meta?: { total?: number; totalPages?: number; page?: number; limit?: number };
        }>('/notifications', { params });

        const rawList = Array.isArray(response.data?.data)
          ? response.data.data
          : Array.isArray(response.data)
            ? response.data
            : [];

        const filtered = await this.enrichAndMapNotifications(rawList, user);
        const total =
          typeof response.data?.meta?.total === 'number'
            ? response.data.meta.total
            : filtered.length;
        const page = filter?.page ?? 1;
        const limit = filter?.limit ?? (rawList.length || 20);
        const totalPages =
          typeof response.data?.meta?.totalPages === 'number' && response.data.meta.totalPages > 0
            ? response.data.meta.totalPages
            : Math.max(1, Math.ceil(total / Math.max(1, limit)));

        return {
          items: filtered,
          total,
          unreadCount: filtered.filter((i) => !i.readAt).length,
          page,
          limit,
          totalPages,
          hasMore: page < totalPages,
          availableCategories: [...new Set(filtered.map((i) => i.category))],
        };
      }

      // Filtered mode (READ status, category filter, or search query):
      // Fetch raw pages (lightweight, no per-item enrichment until the visible slice) because OpenAPI
      // /api/v1/notifications exposes only page, limit (max 100), and unreadOnly.
      const page = Math.max(1, filter?.page ?? 1);
      const limit = Math.max(1, filter?.limit ?? 20);
      const collectedRaw: Array<Record<string, unknown>> = [];
      const seenRawIds = new Set<string>();
      const MAX_SCAN_PAGES = 10;

      for (let scanPage = 1; scanPage <= MAX_SCAN_PAGES; scanPage += 1) {
        const res = await httpClient.get<{
          data?: Array<Record<string, unknown>>;
          meta?: { total?: number; totalPages?: number };
        }>('/notifications', {
          params: {
            page: scanPage,
            limit: 100,
            ...(filter?.unreadOnly ? { unreadOnly: true } : {}),
          },
        });
        const pageRaw = Array.isArray(res.data?.data)
          ? res.data.data
          : Array.isArray(res.data)
            ? res.data
            : [];
        if (pageRaw.length === 0) break;

        for (const r of pageRaw) {
          const rid = String(r.id || '');
          if (rid && seenRawIds.has(rid)) continue;
          if (rid) seenRawIds.add(rid);
          collectedRaw.push(r);
        }

        const totalBackend = Number(res.data?.meta?.total);
        if (Number.isFinite(totalBackend) && collectedRaw.length >= totalBackend) break;
        if (pageRaw.length < 100) break;
      }

      const categoryPool = new Set<NotificationCategory>();
      const authorizedRaw = collectedRaw.filter((raw) => {
        const { category } = this.deriveProvisionalRouteAndCategory(raw);
        if (user?.role && !isNotificationCategoryAuthorized(category, user)) {
          return false;
        }
        categoryPool.add(category);
        return true;
      });

      const filteredRaw = authorizedRaw
        .filter((raw) => {
          if (filter?.unreadOnly && raw.readAt) return false;
          if (filter?.readOnly && !raw.readAt) return false;
          if (requestedCategory) {
            const { category } = this.deriveProvisionalRouteAndCategory(raw);
            if (category !== requestedCategory) return false;
          }
          if (searchLower && !this.matchesRawSearchQuery(raw, searchLower)) {
            return false;
          }
          return true;
        })
        .sort((a, b) => {
          const ta = Date.parse(String(a.createdAt || a.created_at || ''));
          const tb = Date.parse(String(b.createdAt || b.created_at || ''));
          return (Number.isFinite(tb) ? tb : 0) - (Number.isFinite(ta) ? ta : 0);
        });

      const total = filteredRaw.length;
      const totalPages = Math.max(1, Math.ceil(total / limit));
      const safePage = Math.min(page, totalPages);
      const startIdx = (safePage - 1) * limit;
      const visibleRawSlice = filteredRaw.slice(startIdx, startIdx + limit);
      const items = visibleRawSlice.length > 0
        ? await this.enrichAndMapNotifications(visibleRawSlice, user)
        : [];

      return {
        items,
        total,
        unreadCount: filteredRaw.filter((r) => !r.readAt).length,
        page: safePage,
        limit,
        totalPages,
        hasMore: safePage < totalPages,
        availableCategories: [...categoryPool],
      };
    } catch (err) {
      throw mapHttpErrorToDomainError(err);
    }
  }

  async getUnreadCount(): Promise<number> {
    try {
      const response = await httpClient.get<Record<string, unknown>>('/notifications/unread-count');
      const root = response.data as Record<string, unknown> | undefined;
      const nested =
        root?.data && typeof root.data === 'object' ? (root.data as Record<string, unknown>) : undefined;
      const rawCount =
        nested?.count ??
        nested?.unread ??
        nested?.unreadCount ??
        root?.count ??
        root?.unread ??
        root?.unreadCount ??
        0;
      const numeric = Number(rawCount);
      return Number.isFinite(numeric) && numeric > 0 ? Math.floor(numeric) : 0;
    } catch (err) {
      throw mapHttpErrorToDomainError(err);
    }
  }

  async markAsRead(notificationId: string): Promise<void> {
    try {
      await httpClient.post(`/notifications/${encodeURIComponent(notificationId)}/read`);
    } catch (err) {
      throw mapHttpErrorToDomainError(err);
    }
  }

  async markAsUnread(notificationId: string): Promise<void> {
    try {
      await httpClient.post(`/notifications/${encodeURIComponent(notificationId)}/unread`);
    } catch (err) {
      throw mapHttpErrorToDomainError(err);
    }
  }

  async markAllAsRead(): Promise<void> {
    try {
      await httpClient.post('/notifications/read-all');
    } catch (err) {
      throw mapHttpErrorToDomainError(err);
    }
  }
}

/**
 * Mock Notification Repository simulating backend in-app inbox with role-based delivery and persistence.
 */
export class MockNotificationRepository implements INotificationRepository {
  private notifications: NotificationItem[] = createInitialMockNotifications();

  public resetMockNotifications(): void {
    this.notifications = createInitialMockNotifications();
  }

  public setMockNotifications(items: NotificationItem[]): void {
    this.notifications = items;
  }

  public emitReopenNotification(params: {
    workerId: string;
    workerName?: string;
    applicationId?: string;
  }): void {
    const cleanWorkerId = params.workerId.trim();
    if (!cleanWorkerId) return;
    const nowIso = new Date().toISOString();
    const recentDup = this.notifications.some(
      (n) =>
        isApplicationReopenedEvent((n.event || '').toUpperCase()) &&
        (n.workerId === cleanWorkerId || n.route?.id === cleanWorkerId) &&
        Math.abs(new Date(nowIso).getTime() - new Date(n.createdAt).getTime()) < 5000
    );
    if (recentDup) return;

    const cleanName = params.workerName?.trim();
    const body = cleanName
      ? `${cleanName}'s application has been reopened by Super Admin and is ready for verification.`
      : 'A worker application has been reopened by Super Admin and is ready for verification.';

    this.notifications.unshift({
      id: `notif-reopen-${cleanWorkerId}-${Date.now()}`,
      event: 'APPLICATION_REOPENED',
      title: 'Application Reopened for Verification',
      body,
      category: 'VERIFICATION',
      route: { type: 'verification', id: cleanWorkerId },
      createdAt: nowIso,
      readAt: null,
      targetRoles: ['VERIFICATION_EXECUTIVE', 'VERIFICATION_SUPERVISOR', 'SUPER_ADMIN'],
      workerId: cleanWorkerId,
      workerName: cleanName,
    });
  }

  private filterByRole(items: NotificationItem[]): NotificationItem[] {
    const user = useAuthStore.getState().user;
    if (!user || !user.role) return items;
    const role = user.role.toUpperCase();
    if (role === 'SUPER_ADMIN') return items;

    return items.filter((item) => {
      if (item.targetRoles && item.targetRoles.length > 0) {
        return item.targetRoles.some((tr) => tr.toUpperCase() === role);
      }
      return true;
    });
  }

  async getAvailableCategories(): Promise<NotificationCategory[]> {
    const user = useAuthStore.getState().user;
    const list = deduplicateNotificationsById(this.filterByRole(this.notifications));
    return [...new Set(list.filter((n) => !user?.role || isNotificationCategoryAuthorized(n.category, user)).map((n) => n.category))];
  }

  async getNotifications(filter?: NotificationFilter): Promise<NotificationPageResult> {
    const user = useAuthStore.getState().user;
    const dedupedVisible = deduplicateNotificationsById(this.filterByRole(this.notifications));
    const availableCategories = [
      ...new Set(
        dedupedVisible
          .filter((n) => !user?.role || isNotificationCategoryAuthorized(n.category, user))
          .map((n) => n.category)
      ),
    ];

    let list = [...dedupedVisible];

    if (filter?.unreadOnly) {
      list = list.filter((n) => !n.readAt);
    } else if (filter?.readOnly) {
      list = list.filter((n) => Boolean(n.readAt));
    }

    if (filter?.category && filter.category !== 'ALL') {
      list = list.filter((n) => n.category === filter.category);
    }

    const searchLower = filter?.search?.trim().toLowerCase() || '';
    if (searchLower) {
      list = list.filter((n) =>
        [
          n.title,
          n.body,
          n.event,
          n.workerName,
          n.workerId,
          n.customerName,
          n.customerId,
          n.bookingRef,
          n.transactionRef,
          n.complainantName,
          n.ticketSubject,
        ]
          .filter((v): v is string => typeof v === 'string' && v.trim().length > 0)
          .join(' ')
          .toLowerCase()
          .includes(searchLower)
      );
    }

    const unreadCount = dedupedVisible.filter((n) => !n.readAt).length;

    // Sort newest first
    list.sort((a, b) => new Date(b.createdAt).getTime() - new Date(a.createdAt).getTime());

    const page = Math.max(1, filter?.page || 1);
    const limit = Math.max(1, filter?.limit || 50);
    const totalPages = Math.max(1, Math.ceil(list.length / limit));
    const safePage = Math.min(page, totalPages);
    const startIndex = (safePage - 1) * limit;
    const paged = list.slice(startIndex, startIndex + limit);

    return {
      items: JSON.parse(JSON.stringify(paged)),
      total: list.length,
      unreadCount,
      page: safePage,
      limit,
      totalPages,
      hasMore: safePage < totalPages,
      availableCategories,
    };
  }

  async getUnreadCount(): Promise<number> {
    const list = deduplicateNotificationsById(this.filterByRole(this.notifications));
    return list.filter((n) => !n.readAt).length;
  }

  async markAsRead(notificationId: string): Promise<void> {
    const item = this.notifications.find((n) => n.id === notificationId);
    if (item) {
      item.readAt = new Date().toISOString();
    }
  }

  async markAsUnread(notificationId: string): Promise<void> {
    const item = this.notifications.find((n) => n.id === notificationId);
    if (item) {
      item.readAt = null;
    }
  }

  async markAllAsRead(): Promise<void> {
    const visibleIds = new Set(this.filterByRole(this.notifications).map((n) => n.id));
    const now = new Date().toISOString();
    this.notifications.forEach((n) => {
      if (visibleIds.has(n.id)) {
        n.readAt = now;
      }
    });
  }
}

let notificationRepoInstance: INotificationRepository | null = null;

export function createNotificationRepository(): INotificationRepository {
  if (!notificationRepoInstance) {
    if (env.VITE_USE_MOCK_AUTH) {
      notificationRepoInstance = new MockNotificationRepository();
    } else {
      notificationRepoInstance = new RealNotificationRepository();
    }
  }
  return notificationRepoInstance;
}

export const notificationRepository = createNotificationRepository();

/**
 * Emits a mock reopen notification ONLY when running against MockNotificationRepository.
 * Never fabricates notifications when RealNotificationRepository is active.
 */
export function emitMockApplicationReopenedNotification(params: {
  workerId: string;
  workerName?: string;
  applicationId?: string;
}): void {
  if (notificationRepository instanceof MockNotificationRepository) {
    notificationRepository.emitReopenNotification(params);
  }
}
