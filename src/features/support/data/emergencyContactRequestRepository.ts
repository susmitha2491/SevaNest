import { httpClient } from '../../../core/api/httpClient';
import { readHeaderValue } from '../../../core/errors/errorMapper';
import { mapHttpErrorToDomainError } from '../../../core/errors/errorMapper';
import {
  DomainError,
  ForbiddenError,
  NotFoundError,
  ValidationError,
} from '../../../core/errors/DomainError';
import { useAuthStore } from '../../../core/auth/authStore';
import { PERMISSIONS, hasAnyPermission } from '../../../core/rbac/permissions';
import {
  EmergencyContactRequestCounts,
  EmergencyContactRequestFilterCriteria,
  EmergencyContactRequestHistoryEntry,
  EmergencyContactRequestRemark,
  EmergencyContactRequestStatus,
  EmergencyContactUpdateRequest,
  IEmergencyContactRequestRepository,
  PaginatedEmergencyContactRequests,
  validateOverrideReason,
  validateRejectionReason,
  validateRemarkText,
} from '../domain/emergencyContactRequests';

export class EndpointUnavailableError extends NotFoundError {
  readonly endpoint: string;

  constructor(endpoint: string, message?: string) {
    super(
      message ||
        `Dedicated Emergency Contact Update Request API (${endpoint}) is not yet available on the backend.`
    );
    this.name = 'EndpointUnavailableError';
    this.endpoint = endpoint;
  }
}

export function isEmergencyContactRequestEndpointMissing(err: unknown): boolean {
  if (err instanceof EndpointUnavailableError) return true;
  if (err instanceof NotFoundError) return true;
  const statusCode =
    (err as { statusCode?: number; status?: number; response?: { status?: number } })?.statusCode ??
    (err as { status?: number })?.status ??
    (err as { response?: { status?: number } })?.response?.status;
  return statusCode === 404 || statusCode === 501;
}

function assertAuthorizedEmergencyRequestPermission(
  requiredAnyPermissions: readonly string[],
  actionLabel: string,
  requireSuperAdmin = false
): void {
  const activeUser = useAuthStore.getState().user;
  if (!activeUser) {
    throw new ForbiddenError(`Authentication required to ${actionLabel}.`);
  }
  const perms = activeUser.permissions ?? [];
  if (requireSuperAdmin) {
    const isSuperAdmin =
      activeUser.role === 'SUPER_ADMIN' ||
      perms.includes('*') ||
      perms.includes(PERMISSIONS.EMERGENCY_CONTACT_REQUEST_OVERRIDE);
    if (!isSuperAdmin) {
      throw new ForbiddenError(`Only Super Administrators may ${actionLabel}.`);
    }
    return;
  }

  if (perms.includes('*') || hasAnyPermission(perms, [...requiredAnyPermissions])) {
    return;
  }
  throw new ForbiddenError(`Your role does not hold permission to ${actionLabel}.`);
}

function unwrapPayload<T = Record<string, unknown>>(raw: unknown): T {
  if (raw && typeof raw === 'object' && 'data' in raw && (raw as { data?: unknown }).data !== undefined) {
    return (raw as { data: T }).data;
  }
  return raw as T;
}

function normalizeStatus(rawStatus: unknown): EmergencyContactRequestStatus {
  const upper = String(rawStatus || 'SUBMITTED')
    .trim()
    .toUpperCase()
    .replace(/[\s-]+/g, '_');
  if (upper === 'IN_REVIEW' || upper === 'UNDER_REVIEW' || upper === 'IN_PROGRESS') return 'IN_REVIEW';
  if (upper === 'APPROVED') return 'APPROVED';
  if (upper === 'REJECTED') return 'REJECTED';
  if (upper === 'COMPLETED') return 'COMPLETED';
  return 'SUBMITTED';
}

function mapRemarks(rawRemarks: unknown): EmergencyContactRequestRemark[] | undefined {
  if (!Array.isArray(rawRemarks)) return undefined;
  return rawRemarks
    .filter((item): item is Record<string, unknown> => Boolean(item && typeof item === 'object'))
    .map((item, idx) => ({
      id: String(item.id || `remark-${idx}`),
      body: String(item.body || item.note || item.remarks || ''),
      authorUserId: item.authorUserId ? String(item.authorUserId) : null,
      authorName: item.authorName ? String(item.authorName) : null,
      authorRole: item.authorRole ? String(item.authorRole) : null,
      createdAt: String(item.createdAt || ''),
    }));
}

function mapHistory(rawHistory: unknown): EmergencyContactRequestHistoryEntry[] | undefined {
  if (!Array.isArray(rawHistory)) return undefined;
  return rawHistory
    .filter((item): item is Record<string, unknown> => Boolean(item && typeof item === 'object'))
    .map((item, idx) => ({
      id: String(item.id || `hist-${idx}`),
      action: String(item.action || item.type || 'STATUS_CHANGE'),
      fromStatus: item.fromStatus ? String(item.fromStatus) : null,
      toStatus: item.toStatus ? String(item.toStatus) : null,
      actorUserId: item.actorUserId ? String(item.actorUserId) : null,
      actorName: item.actorName ? String(item.actorName) : null,
      actorRole: item.actorRole ? String(item.actorRole) : null,
      remarks: item.remarks ? String(item.remarks) : item.reason ? String(item.reason) : null,
      createdAt: String(item.createdAt || ''),
    }));
}

export function mapBackendEmergencyContactRequest(
  raw: Record<string, unknown>,
  headerEtag?: string
): EmergencyContactUpdateRequest {
  const workerObj =
    raw.worker && typeof raw.worker === 'object' ? (raw.worker as Record<string, unknown>) : undefined;
  const currentObj = (raw.currentEmergencyContact ||
    raw.existingEmergencyContact ||
    {}) as Record<string, unknown>;
  const requestedObj = (raw.requestedEmergencyContact ||
    raw.newEmergencyContact ||
    {}) as Record<string, unknown>;

  const rawRequestedRel =
    requestedObj.relationship ?? raw.relationship ?? raw.relation ?? null;

  const previousRaw = Array.isArray(raw.previousRequests) ? raw.previousRequests : undefined;

  return {
    id: String(raw.id || raw.requestId || ''),
    etag: headerEtag || (typeof raw.etag === 'string' ? raw.etag : undefined),
    workerId: String(raw.workerId || workerObj?.id || ''),
    workerApplicationReference:
      raw.workerApplicationReference
        ? String(raw.workerApplicationReference)
        : workerObj?.applicationReference
          ? String(workerObj.applicationReference)
          : null,
    workerName: String(raw.workerName || workerObj?.name || 'Worker'),
    workerMobileMasked: String(
      raw.workerMobileMasked || workerObj?.mobileMasked || raw.workerMobile || workerObj?.mobile || '—'
    ),
    workerMobile:
      raw.workerMobile
        ? String(raw.workerMobile)
        : workerObj?.mobile
          ? String(workerObj.mobile)
          : null,
    currentEmergencyContact: {
      hasEmergencyContact:
        typeof currentObj.hasEmergencyContact === 'boolean'
          ? currentObj.hasEmergencyContact
          : Boolean(currentObj.name || currentObj.mobile || currentObj.mobileMasked),
      name: currentObj.name ? String(currentObj.name) : null,
      mobile: currentObj.mobile ? String(currentObj.mobile) : null,
      mobileMasked: currentObj.mobileMasked
        ? String(currentObj.mobileMasked)
        : currentObj.mobile
          ? String(currentObj.mobile)
          : null,
      relationship: currentObj.relationship ? String(currentObj.relationship) : null,
    },
    requestedEmergencyContact: {
      name: String(requestedObj.name || raw.requestedName || ''),
      mobile: requestedObj.mobile
        ? String(requestedObj.mobile)
        : raw.requestedMobile
          ? String(raw.requestedMobile)
          : null,
      mobileMasked: requestedObj.mobileMasked
        ? String(requestedObj.mobileMasked)
        : requestedObj.mobile
          ? String(requestedObj.mobile)
          : raw.requestedMobile
            ? String(raw.requestedMobile)
            : null,
      relationship: rawRequestedRel ? String(rawRequestedRel) : null,
    },
    relationship: rawRequestedRel ? String(rawRequestedRel) : null,
    reason: raw.reason ? String(raw.reason) : null,
    status: normalizeStatus(raw.status),
    escalated: Boolean(raw.escalated ?? raw.isEscalated),
    escalationReason: raw.escalationReason ? String(raw.escalationReason) : null,
    escalatedAt: raw.escalatedAt ? String(raw.escalatedAt) : null,
    submittedAt: String(raw.submittedAt || raw.createdAt || ''),
    updatedAt: raw.updatedAt ? String(raw.updatedAt) : null,
    decidedAt: raw.decidedAt ? String(raw.decidedAt) : null,
    completedAt: raw.completedAt ? String(raw.completedAt) : null,
    assignedAdminId: raw.assignedAdminId ? String(raw.assignedAdminId) : null,
    assignedAdminName: raw.assignedAdminName ? String(raw.assignedAdminName) : null,
    assignedAdminRole: raw.assignedAdminRole ? String(raw.assignedAdminRole) : null,
    claimedAt: raw.claimedAt ? String(raw.claimedAt) : null,
    reviewedById: raw.reviewedById ? String(raw.reviewedById) : null,
    reviewedByName: raw.reviewedByName ? String(raw.reviewedByName) : null,
    reviewRemarks: raw.reviewRemarks ? String(raw.reviewRemarks) : null,
    rejectionReason: raw.rejectionReason ? String(raw.rejectionReason) : null,
    remarksList: mapRemarks(raw.remarksList || raw.remarks),
    history: mapHistory(raw.history || raw.auditHistory),
    previousRequests: previousRaw
      ? previousRaw
          .filter((item): item is Record<string, unknown> => Boolean(item && typeof item === 'object'))
          .map((item) => mapBackendEmergencyContactRequest(item))
      : undefined,
  };
}

function generateIdempotencyKey(prefix: string): string {
  if (typeof crypto !== 'undefined' && typeof crypto.randomUUID === 'function') {
    return `${prefix}_${crypto.randomUUID()}`;
  }
  return `${prefix}_${Date.now()}_${Math.random().toString(36).slice(2, 10)}`;
}

const VIEW_PERMISSIONS = [
  PERMISSIONS.SUPPORT_VIEW,
  PERMISSIONS.WORKER_EMERGENCY_CONTACT_UPDATE,
  PERMISSIONS.EMERGENCY_CONTACT_REQUEST_VIEW,
];

const REVIEW_PERMISSIONS = [
  PERMISSIONS.SUPPORT_MANAGE,
  PERMISSIONS.WORKER_EMERGENCY_CONTACT_UPDATE,
  PERMISSIONS.EMERGENCY_CONTACT_REQUEST_REVIEW,
];

const UPDATE_APPROVAL_PERMISSIONS = [
  PERMISSIONS.WORKER_EMERGENCY_CONTACT_UPDATE,
  PERMISSIONS.EMERGENCY_CONTACT_REQUEST_REVIEW,
];

export class RealEmergencyContactRequestRepository implements IEmergencyContactRequestRepository {
  async getRequests(
    criteria?: EmergencyContactRequestFilterCriteria
  ): Promise<PaginatedEmergencyContactRequests> {
    assertAuthorizedEmergencyRequestPermission(
      VIEW_PERMISSIONS,
      'view emergency contact update requests'
    );

    const page = criteria?.page ?? 1;
    const limit = criteria?.pageSize ?? 20;

    try {
      const params: Record<string, unknown> = { page, limit };
      if (criteria?.status && criteria.status !== 'ALL') {
        params.status = criteria.status;
      }
      if (criteria?.searchTerm?.trim()) {
        params.search = criteria.searchTerm.trim();
      }
      if (criteria?.escalatedOnly) {
        params.escalated = true;
      }
      if (criteria?.assignedToUserId) {
        params.assignedToUserId = criteria.assignedToUserId;
      }

      const res = await httpClient.get<Record<string, unknown>>('/admin/emergency-contact-requests', {
        params,
      });

      const body = res.data || {};
      const listRaw = Array.isArray(body)
        ? body
        : Array.isArray(body.data)
          ? body.data
          : Array.isArray((body as { items?: unknown[] }).items)
            ? (body as { items: unknown[] }).items
            : [];

      const items = listRaw
        .filter((r): r is Record<string, unknown> => Boolean(r && typeof r === 'object'))
        .map((r) => mapBackendEmergencyContactRequest(r));

      const meta = (body.meta && typeof body.meta === 'object' ? body.meta : {}) as Record<
        string,
        unknown
      >;
      const rawCounts = (meta.counts && typeof meta.counts === 'object'
        ? meta.counts
        : {}) as Record<string, unknown>;

      const totalCount =
        typeof meta.total === 'number'
          ? meta.total
          : typeof body.totalCount === 'number'
            ? body.totalCount
            : items.length;
      const totalPages =
        typeof meta.totalPages === 'number' && meta.totalPages > 0
          ? meta.totalPages
          : Math.max(1, Math.ceil(totalCount / limit));

      const counts: EmergencyContactRequestCounts = {
        total: totalCount,
        submitted:
          typeof rawCounts.submitted === 'number'
            ? rawCounts.submitted
            : items.filter((i) => i.status === 'SUBMITTED').length,
        inReview:
          typeof rawCounts.inReview === 'number'
            ? rawCounts.inReview
            : items.filter((i) => i.status === 'IN_REVIEW').length,
        approved:
          typeof rawCounts.approved === 'number'
            ? rawCounts.approved
            : items.filter((i) => i.status === 'APPROVED').length,
        rejected:
          typeof rawCounts.rejected === 'number'
            ? rawCounts.rejected
            : items.filter((i) => i.status === 'REJECTED').length,
        completed:
          typeof rawCounts.completed === 'number'
            ? rawCounts.completed
            : items.filter((i) => i.status === 'COMPLETED').length,
        escalated:
          typeof rawCounts.escalated === 'number'
            ? rawCounts.escalated
            : items.filter((i) => Boolean(i.escalated)).length,
      };

      return {
        items,
        totalCount,
        page: typeof meta.page === 'number' ? meta.page : page,
        pageSize: typeof meta.limit === 'number' ? meta.limit : limit,
        totalPages,
        counts,
      };
    } catch (err) {
      const domainErr = mapHttpErrorToDomainError(err);
      if (domainErr instanceof NotFoundError || (domainErr as { statusCode?: number }).statusCode === 501) {
        throw new EndpointUnavailableError('/api/v1/admin/emergency-contact-requests');
      }
      throw domainErr;
    }
  }

  async getRequestById(requestId: string): Promise<EmergencyContactUpdateRequest | null> {
    assertAuthorizedEmergencyRequestPermission(
      VIEW_PERMISSIONS,
      'inspect emergency contact update request details'
    );
    const cleanId = requestId.trim();
    if (!cleanId) {
      throw new ValidationError('A valid request ID is required.');
    }

    try {
      const res = await httpClient.get<Record<string, unknown>>(
        `/admin/emergency-contact-requests/${encodeURIComponent(cleanId)}`
      );
      const etag = readHeaderValue(res.headers, 'etag');
      const unwrapped = unwrapPayload<Record<string, unknown>>(res.data);
      if (!unwrapped || typeof unwrapped !== 'object') return null;
      return mapBackendEmergencyContactRequest(unwrapped, etag);
    } catch (err) {
      const domainErr = mapHttpErrorToDomainError(err);
      if (domainErr instanceof NotFoundError) {
        throw new EndpointUnavailableError(
          `/api/v1/admin/emergency-contact-requests/${cleanId}`,
          domainErr.message
        );
      }
      throw domainErr;
    }
  }

  async startReview(requestId: string, etag?: string): Promise<EmergencyContactUpdateRequest> {
    assertAuthorizedEmergencyRequestPermission(
      REVIEW_PERMISSIONS,
      'start reviewing emergency contact update requests'
    );
    const cleanId = requestId.trim();
    if (!cleanId) throw new ValidationError('Request ID is required.');

    try {
      const headers: Record<string, string> = {};
      if (etag?.trim()) headers['If-Match'] = etag.trim();

      const res = await httpClient.post<Record<string, unknown>>(
        `/admin/emergency-contact-requests/${encodeURIComponent(cleanId)}/start-review`,
        {},
        { headers }
      );
      const nextEtag = readHeaderValue(res.headers, 'etag');
      return mapBackendEmergencyContactRequest(unwrapPayload(res.data), nextEtag);
    } catch (err) {
      if (err instanceof DomainError) throw err;
      throw mapHttpErrorToDomainError(err);
    }
  }

  async addRemark(
    requestId: string,
    body: string,
    etag?: string
  ): Promise<EmergencyContactUpdateRequest> {
    assertAuthorizedEmergencyRequestPermission(
      REVIEW_PERMISSIONS,
      'add review remarks to emergency contact update requests'
    );
    const cleanId = requestId.trim();
    if (!cleanId) throw new ValidationError('Request ID is required.');
    const validationErr = validateRemarkText(body);
    if (validationErr) throw new ValidationError(validationErr);

    try {
      const headers: Record<string, string> = {};
      if (etag?.trim()) headers['If-Match'] = etag.trim();

      const res = await httpClient.post<Record<string, unknown>>(
        `/admin/emergency-contact-requests/${encodeURIComponent(cleanId)}/remarks`,
        { body: body.trim() },
        { headers }
      );
      const nextEtag = readHeaderValue(res.headers, 'etag');
      return mapBackendEmergencyContactRequest(unwrapPayload(res.data), nextEtag);
    } catch (err) {
      if (err instanceof DomainError) throw err;
      throw mapHttpErrorToDomainError(err);
    }
  }

  async approveRequest(
    requestId: string,
    remarks?: string,
    etag?: string
  ): Promise<EmergencyContactUpdateRequest> {
    assertAuthorizedEmergencyRequestPermission(
      UPDATE_APPROVAL_PERMISSIONS,
      'approve emergency contact update requests'
    );
    const cleanId = requestId.trim();
    if (!cleanId) throw new ValidationError('Request ID is required.');

    try {
      const headers: Record<string, string> = {
        'Idempotency-Key': generateIdempotencyKey('ec_req_approve'),
      };
      if (etag?.trim()) headers['If-Match'] = etag.trim();

      const payload: Record<string, unknown> = {};
      if (remarks?.trim()) {
        payload.remarks = remarks.trim().slice(0, 1000);
      }

      const res = await httpClient.post<Record<string, unknown>>(
        `/admin/emergency-contact-requests/${encodeURIComponent(cleanId)}/approve`,
        payload,
        { headers }
      );
      const nextEtag = readHeaderValue(res.headers, 'etag');
      return mapBackendEmergencyContactRequest(unwrapPayload(res.data), nextEtag);
    } catch (err) {
      if (err instanceof DomainError) throw err;
      throw mapHttpErrorToDomainError(err);
    }
  }

  async rejectRequest(
    requestId: string,
    reason: string,
    remarks?: string,
    etag?: string
  ): Promise<EmergencyContactUpdateRequest> {
    assertAuthorizedEmergencyRequestPermission(
      REVIEW_PERMISSIONS,
      'reject emergency contact update requests'
    );
    const cleanId = requestId.trim();
    if (!cleanId) throw new ValidationError('Request ID is required.');
    const reasonError = validateRejectionReason(reason);
    if (reasonError) throw new ValidationError(reasonError);

    try {
      const headers: Record<string, string> = {
        'Idempotency-Key': generateIdempotencyKey('ec_req_reject'),
      };
      if (etag?.trim()) headers['If-Match'] = etag.trim();

      const payload: Record<string, unknown> = {
        reason: reason.trim(),
      };
      if (remarks?.trim()) {
        payload.remarks = remarks.trim().slice(0, 1000);
      }

      const res = await httpClient.post<Record<string, unknown>>(
        `/admin/emergency-contact-requests/${encodeURIComponent(cleanId)}/reject`,
        payload,
        { headers }
      );
      const nextEtag = readHeaderValue(res.headers, 'etag');
      return mapBackendEmergencyContactRequest(unwrapPayload(res.data), nextEtag);
    } catch (err) {
      if (err instanceof DomainError) throw err;
      throw mapHttpErrorToDomainError(err);
    }
  }

  async overrideRequest(
    requestId: string,
    decision: 'APPROVED' | 'REJECTED',
    reason: string,
    etag?: string
  ): Promise<EmergencyContactUpdateRequest> {
    assertAuthorizedEmergencyRequestPermission(
      [PERMISSIONS.EMERGENCY_CONTACT_REQUEST_OVERRIDE],
      'override emergency contact update requests',
      true
    );
    const cleanId = requestId.trim();
    if (!cleanId) throw new ValidationError('Request ID is required.');
    const reasonError = validateOverrideReason(reason);
    if (reasonError) throw new ValidationError(reasonError);

    try {
      const headers: Record<string, string> = {
        'Idempotency-Key': generateIdempotencyKey('ec_req_override'),
      };
      if (etag?.trim()) headers['If-Match'] = etag.trim();

      const res = await httpClient.post<Record<string, unknown>>(
        `/admin/emergency-contact-requests/${encodeURIComponent(cleanId)}/override`,
        {
          decision,
          reason: reason.trim(),
        },
        { headers }
      );
      const nextEtag = readHeaderValue(res.headers, 'etag');
      return mapBackendEmergencyContactRequest(unwrapPayload(res.data), nextEtag);
    } catch (err) {
      if (err instanceof DomainError) throw err;
      throw mapHttpErrorToDomainError(err);
    }
  }
}

export const emergencyContactRequestRepository: IEmergencyContactRequestRepository =
  new RealEmergencyContactRequestRepository();
