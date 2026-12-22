export type EmergencyContactRequestStatus =
  | 'SUBMITTED'
  | 'IN_REVIEW'
  | 'APPROVED'
  | 'REJECTED'
  | 'COMPLETED';

export interface EmergencyContactSnapshot {
  hasEmergencyContact?: boolean;
  name?: string | null;
  mobile?: string | null;
  mobileMasked?: string | null;
  relationship?: string | null;
}

export interface EmergencyContactRequestRemark {
  id: string;
  body: string;
  authorUserId?: string | null;
  authorName?: string | null;
  authorRole?: string | null;
  createdAt: string;
}

export interface EmergencyContactRequestHistoryEntry {
  id: string;
  action: string;
  fromStatus?: string | null;
  toStatus?: string | null;
  actorUserId?: string | null;
  actorName?: string | null;
  actorRole?: string | null;
  remarks?: string | null;
  createdAt: string;
}

export interface EmergencyContactUpdateRequest {
  id: string;
  etag?: string;
  workerId: string;
  workerApplicationReference?: string | null;
  workerName: string;
  workerMobileMasked: string;
  workerMobile?: string | null;
  currentEmergencyContact: EmergencyContactSnapshot;
  requestedEmergencyContact: {
    name: string;
    mobile?: string | null;
    mobileMasked?: string | null;
    relationship?: string | null;
  };
  relationship?: string | null;
  reason?: string | null;
  status: EmergencyContactRequestStatus;
  escalated?: boolean;
  escalationReason?: string | null;
  escalatedAt?: string | null;
  submittedAt: string;
  updatedAt?: string | null;
  decidedAt?: string | null;
  completedAt?: string | null;
  assignedAdminId?: string | null;
  assignedAdminName?: string | null;
  assignedAdminRole?: string | null;
  claimedAt?: string | null;
  reviewedById?: string | null;
  reviewedByName?: string | null;
  reviewRemarks?: string | null;
  rejectionReason?: string | null;
  remarksList?: EmergencyContactRequestRemark[];
  history?: EmergencyContactRequestHistoryEntry[];
  previousRequests?: EmergencyContactUpdateRequest[];
}

export interface EmergencyContactRequestFilterCriteria {
  searchTerm?: string;
  status?: 'ALL' | EmergencyContactRequestStatus;
  escalatedOnly?: boolean;
  assignedToUserId?: string;
  page?: number;
  pageSize?: number;
}

export interface EmergencyContactRequestCounts {
  total: number;
  submitted: number;
  inReview: number;
  approved: number;
  rejected: number;
  completed: number;
  escalated: number;
}

export interface PaginatedEmergencyContactRequests {
  items: EmergencyContactUpdateRequest[];
  totalCount: number;
  page: number;
  pageSize: number;
  totalPages: number;
  counts: EmergencyContactRequestCounts;
}

export interface IEmergencyContactRequestRepository {
  getRequests(
    criteria?: EmergencyContactRequestFilterCriteria
  ): Promise<PaginatedEmergencyContactRequests>;
  getRequestById(requestId: string): Promise<EmergencyContactUpdateRequest | null>;
  startReview(requestId: string, etag?: string): Promise<EmergencyContactUpdateRequest>;
  addRemark(
    requestId: string,
    body: string,
    etag?: string
  ): Promise<EmergencyContactUpdateRequest>;
  approveRequest(
    requestId: string,
    remarks?: string,
    etag?: string
  ): Promise<EmergencyContactUpdateRequest>;
  rejectRequest(
    requestId: string,
    reason: string,
    remarks?: string,
    etag?: string
  ): Promise<EmergencyContactUpdateRequest>;
  overrideRequest(
    requestId: string,
    decision: 'APPROVED' | 'REJECTED',
    reason: string,
    etag?: string
  ): Promise<EmergencyContactUpdateRequest>;
}

export const EMERGENCY_CONTACT_REQUEST_STATUS_TABS: ReadonlyArray<{
  key: 'ALL' | EmergencyContactRequestStatus;
  label: string;
}> = [
  { key: 'ALL', label: 'All Requests' },
  { key: 'SUBMITTED', label: 'Pending' },
  { key: 'IN_REVIEW', label: 'Under Review' },
  { key: 'APPROVED', label: 'Approved' },
  { key: 'REJECTED', label: 'Rejected' },
  { key: 'COMPLETED', label: 'Completed' },
];

export function isTerminalRequestStatus(status?: string | null): boolean {
  const s = String(status || '').toUpperCase();
  return s === 'COMPLETED' || s === 'REJECTED' || s === 'APPROVED';
}

export function canStartReviewRequest(
  req?: Pick<EmergencyContactUpdateRequest, 'status' | 'assignedAdminId'> | null,
  currentUserId?: string | null
): boolean {
  if (!req) return false;
  if (req.status === 'SUBMITTED') return true;
  if (req.status === 'IN_REVIEW' && !req.assignedAdminId) return true;
  if (
    req.status === 'IN_REVIEW' &&
    req.assignedAdminId &&
    currentUserId &&
    req.assignedAdminId !== currentUserId
  ) {
    return false;
  }
  return false;
}

export function canDecideRequest(
  req?: Pick<EmergencyContactUpdateRequest, 'status' | 'assignedAdminId'> | null,
  currentUserId?: string | null
): boolean {
  if (!req) return false;
  if (req.status !== 'IN_REVIEW') return false;
  if (!req.assignedAdminId || !currentUserId) return true;
  return req.assignedAdminId === currentUserId;
}

export function validateRejectionReason(reason?: string | null): string | null {
  const trimmed = (reason || '').trim();
  if (!trimmed) {
    return 'A rejection reason is required before rejecting this request.';
  }
  if (trimmed.length < 5) {
    return 'Rejection reason must be at least 5 characters.';
  }
  if (trimmed.length > 500) {
    return 'Rejection reason cannot exceed 500 characters.';
  }
  return null;
}

export function validateRemarkText(body?: string | null): string | null {
  const trimmed = (body || '').trim();
  if (!trimmed) {
    return 'Please enter a review remark.';
  }
  if (trimmed.length < 3) {
    return 'Review remark must be at least 3 characters.';
  }
  if (trimmed.length > 1000) {
    return 'Review remark cannot exceed 1000 characters.';
  }
  return null;
}

export function validateOverrideReason(reason?: string | null): string | null {
  const trimmed = (reason || '').trim();
  if (!trimmed) {
    return 'An executive override rationale is required for audit compliance.';
  }
  if (trimmed.length < 5) {
    return 'Override rationale must be at least 5 characters.';
  }
  if (trimmed.length > 500) {
    return 'Override rationale cannot exceed 500 characters.';
  }
  return null;
}
