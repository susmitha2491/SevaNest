import { formatAuditTimestampIST } from '../../audit/data/auditRepository';

export interface VerificationHistoryEntry {
  id: string;
  workerId: string;
  workerName: string;
  applicationReference?: string;
  actionKey: string;
  actionLabel: string;
  performedByName: string;
  performedByRole: string;
  previousStatus?: string;
  resultStatus: string;
  timestamp: string;
  formattedTimestamp: string;
  checkId?: string;
  checkType?: string;
}

export type VerificationHistoryOutcomeFilter = 'ALL' | 'APPROVED' | 'REJECTED';

export interface VerificationHistoryFilter {
  searchTerm?: string;
  outcome?: VerificationHistoryOutcomeFilter;
  fromDate?: string;
  toDate?: string;
  page?: number;
  pageSize?: number;
}

export interface PaginatedVerificationHistory {
  entries: VerificationHistoryEntry[];
  totalCount: number;
  page: number;
  pageSize: number;
  totalPages: number;
  backendDependencyNotice?: string;
}

const CHECK_TYPE_LABELS: Record<string, string> = {
  IDENTITY: 'Identity Proof',
  ADDRESS: 'Address Proof',
  EMERGENCY_CONTACT: 'Emergency Contact',
  REFERENCE: 'Employer Reference',
  PREVIOUS_EMPLOYMENT: 'Employer Reference',
  POLICE_CLEARANCE: 'Police Clearance',
  POLICE_VERIFICATION: 'Police Verification',
  SKILL_CERTIFICATE: 'Skill Certificate',
  LICENSE: 'Commercial / Driving License',
};

export function formatCheckTypeLabel(checkType?: string | null): string {
  if (!checkType) return 'Verification Check';
  const upper = String(checkType).trim().toUpperCase();
  return (
    CHECK_TYPE_LABELS[upper] ||
    upper
      .split('_')
      .map((part) => part.charAt(0) + part.slice(1).toLowerCase())
      .join(' ')
  );
}

const ACTION_CONFIG: Record<string, { verb: string; defaultOutcome: string; includeCheckPrefix?: boolean }> = {
  'verification.check_submit': { verb: 'Document Submitted', defaultOutcome: 'SUBMITTED', includeCheckPrefix: true },
  'verification.document_request': { verb: 'Document Upload Requested', defaultOutcome: 'PENDING_UPLOAD' },
  'verification.document_confirm': { verb: 'Document Uploaded', defaultOutcome: 'UPLOADED' },
  'verification.document_resubmit': { verb: 'Document Re-uploaded', defaultOutcome: 'SUBMITTED' },
  'verification.correction_submit': { verb: 'Correction Submitted', defaultOutcome: 'SUBMITTED' },
  'verification.correction_request': { verb: 'Correction Requested', defaultOutcome: 'ACTION_REQUIRED' },
  'verification.request_correction': { verb: 'Correction Requested', defaultOutcome: 'ACTION_REQUIRED' },
  'verification.document_view': { verb: 'Document Reviewed', defaultOutcome: 'INSPECTED' },
  'verification.document_details': { verb: 'Document Details Updated', defaultOutcome: 'UPDATED' },
  'verification.note_add': { verb: 'Reviewer Note Added', defaultOutcome: 'RECORDED' },
  'verification.start_review': { verb: 'Verification Started', defaultOutcome: 'IN_REVIEW' },
  'verification.release_review': { verb: 'Review Released', defaultOutcome: 'SUBMITTED' },
  'verification.reassign_review': { verb: 'Review Reassigned', defaultOutcome: 'IN_REVIEW' },
  'verification.approve': { verb: 'Approved', defaultOutcome: 'APPROVED', includeCheckPrefix: true },
  'verification.reject': { verb: 'Rejected', defaultOutcome: 'REJECTED', includeCheckPrefix: true },
  'verification.recheck': { verb: 'Re-verification Requested', defaultOutcome: 'IN_REVIEW' },
  'verification.reopen': { verb: 'Verification Reopened', defaultOutcome: 'IN_REVIEW' },
  'verification.worker_signoff': { verb: 'Final Verification Sign-Off', defaultOutcome: 'VERIFIED' },
  'verification.signoff': { verb: 'Final Verification Sign-Off', defaultOutcome: 'VERIFIED' },
  'worker.activate': { verb: 'Worker Activated', defaultOutcome: 'ACTIVE' },
  'worker.submit': { verb: 'Application Submitted', defaultOutcome: 'SUBMITTED' },
  'worker.blacklist': { verb: 'Worker Blacklisted', defaultOutcome: 'BLACKLISTED' },
  'worker.blacklist.lift': { verb: 'Worker Blacklist Lifted', defaultOutcome: 'ACTIVE' },
  'worker.unblacklist': { verb: 'Worker Blacklist Lifted', defaultOutcome: 'ACTIVE' },
};

const ACTOR_ROLE_LABELS: Record<string, string> = {
  SUPER_ADMIN: 'Super Admin',
  VERIFICATION_EXECUTIVE: 'Verification Executive',
  VERIFICATION_SUPERVISOR: 'Verification Supervisor',
  OPERATIONS_ADMIN: 'Operations Admin',
  SUPPORT_EXECUTIVE: 'Support Executive',
};

/**
 * Formats backend actorRole identifiers (e.g. SUPER_ADMIN -> Super Admin) cleanly
 * without hardcoding assumptions or inferring roles from actions.
 */
export function formatActorRoleLabel(role?: string | null): string {
  if (!role || !String(role).trim()) return 'Role unavailable';
  const trimmed = String(role).trim();
  const normalized = trimmed.toUpperCase();
  if (ACTOR_ROLE_LABELS[normalized]) {
    return ACTOR_ROLE_LABELS[normalized];
  }
  return trimmed
    .split(/[_\s-]+/)
    .filter(Boolean)
    .map((part) => part.charAt(0).toUpperCase() + part.slice(1).toLowerCase())
    .join(' ');
}

export function sortHistoryEntriesNewestFirst(entries: VerificationHistoryEntry[]): VerificationHistoryEntry[] {
  return [...entries].sort((a, b) => {
    const timeA = a.timestamp ? new Date(a.timestamp).getTime() : NaN;
    const timeB = b.timestamp ? new Date(b.timestamp).getTime() : NaN;
    const validA = !Number.isNaN(timeA);
    const validB = !Number.isNaN(timeB);
    if (validA && validB) {
      if (timeB !== timeA) return timeB - timeA;
      return b.id.localeCompare(a.id);
    }
    if (validB) return 1;
    if (validA) return -1;
    return 0;
  });
}

function formatActionLabel(actionKey: string, checkType?: string): string {
  const checkLabel = checkType ? formatCheckTypeLabel(checkType) : undefined;
  const cfg = ACTION_CONFIG[actionKey];
  if (cfg) {
    if (cfg.includeCheckPrefix && checkLabel) {
      return actionKey === 'verification.check_submit'
        ? `${checkLabel} Submitted`
        : `${checkLabel} ${cfg.verb}`;
    }
    return checkLabel ? `${cfg.verb} (${checkLabel})` : cfg.verb;
  }

  if (!actionKey.includes('.') && !actionKey.includes('_')) {
    return checkLabel ? `${actionKey} (${checkLabel})` : actionKey;
  }
  const humanized = actionKey
    .split('.')
    .map((part) => part.replace(/_/g, ' ').replace(/\b\w/g, (c) => c.toUpperCase()))
    .join(' — ');
  return checkLabel ? `${humanized} (${checkLabel})` : humanized;
}

/**
 * Maps a VerificationHistoryItem from GET /api/v1/admin/verification/history
 * into a VerificationHistoryEntry without fabricating missing values.
 */
export function mapBackendVerificationHistoryRow(raw: Record<string, unknown>): VerificationHistoryEntry {
  const id = String(raw.id || '');
  const actionKey = String(raw.action || raw.actionType || 'verification.event');
  const workerId = typeof raw.workerId === 'string' && raw.workerId.trim() ? raw.workerId.trim() : '';
  const rawWorkerName = typeof raw.workerName === 'string' && raw.workerName.trim() ? raw.workerName.trim() : undefined;
  const workerName = rawWorkerName || 'Worker name unavailable';

  const applicationReference =
    typeof raw.applicationReference === 'string' && raw.applicationReference.trim()
      ? raw.applicationReference.trim()
      : undefined;

  const checkType =
    typeof raw.checkType === 'string' && raw.checkType.trim() ? raw.checkType.trim() : undefined;
  const checkId =
    typeof raw.checkId === 'string' && raw.checkId.trim() ? raw.checkId.trim() : undefined;

  const actionLabel =
    (typeof raw.actionLabel === 'string' && raw.actionLabel.trim()) ||
    formatActionLabel(actionKey, checkType);

  const rawActorRole = typeof raw.actorRole === 'string' && raw.actorRole.trim() ? raw.actorRole.trim() : null;
  const rawActorName = typeof raw.actorName === 'string' && raw.actorName.trim() ? raw.actorName.trim() : null;

  const performedByName = rawActorName || 'Actor identity unavailable';
  const performedByRole = formatActorRoleLabel(rawActorRole);

  const previousStatus =
    typeof raw.previousStatus === 'string' && raw.previousStatus.trim()
      ? raw.previousStatus.trim()
      : undefined;

  const cfg = ACTION_CONFIG[actionKey];
  const resultStatus =
    (typeof raw.newStatus === 'string' && raw.newStatus.trim()) ||
    cfg?.defaultOutcome ||
    'RECORDED';

  const timestamp =
    typeof raw.timestamp === 'string' && raw.timestamp.trim()
      ? raw.timestamp.trim()
      : typeof raw.createdAt === 'string' && raw.createdAt.trim()
        ? raw.createdAt.trim()
        : '';
  const formattedTimestamp = formatAuditTimestampIST(timestamp);

  return {
    id: id || `${actionKey}:${workerId}:${timestamp}`,
    workerId: workerId || 'Unavailable',
    workerName,
    applicationReference,
    actionKey,
    actionLabel,
    performedByName,
    performedByRole,
    previousStatus,
    resultStatus,
    timestamp,
    formattedTimestamp,
    checkId,
    checkType,
  };
}
