import { AdminUser } from '../../../core/auth/authTypes';
import { PERMISSIONS, hasPermission, isSuperAdminOnlyPermission } from '../../../core/rbac/permissions';
import {
  REJECTION_CATEGORIES,
  VerificationCheck,
  VerificationCheckEvent,
  VerificationCheckType,
  VerificationDocumentMetadata,
  isTerminalRejectionCode,
} from './types';
import {
  hasPendingReVerification,
  hasPostRecheckSubmission,
  hasPriorReVerification,
} from './recheckHelper';
import { normalizePolicyCheckType, resolveDocumentPolicyCheckType } from './kycPolicy';

export type AttemptPolicyStatus =
  | 'TERMINAL_BLOCKED'
  | 'ESCALATED'
  | 'LIMIT_REACHED'
  | 'SERVER_TRACKED'
  | 'UNBOUNDED_NO_SERVER_POLICY';

export interface AttemptPolicySummary {
  status: AttemptPolicyStatus;
  rejectionCount: number;
  submissionCount: number;
  maxAttempts?: number;
  remainingAttempts?: number;
  escalationThreshold?: number;
  hasAuthoritativeLimit: boolean;
  isEscalated: boolean;
  isResubmissionBlocked: boolean;
}

export interface CheckRejectionDetails {
  hasRejection: boolean;
  isCurrentlyRejected: boolean;
  hasPriorRejection: boolean;
  isTerminal: boolean;
  reasonCode?: string;
  reasonLabel?: string;
  reasonText?: string;
  rejectedAt?: string;
  rejectedBy?: string;
  decisionHistory: VerificationCheckEvent[];
  rejectionCount: number;
  submissionCount: number;
  attemptPolicy: AttemptPolicySummary;
}

function cleanText(val?: string | null): string | undefined {
  if (typeof val !== 'string') return undefined;
  const trimmed = val.trim();
  return trimmed ? trimmed : undefined;
}

export function isRejectionHistoryEvent(ev?: VerificationCheckEvent | null): boolean {
  if (!ev || typeof ev !== 'object') return false;
  const toStatus = String(ev.toStatus || '').toUpperCase();
  const action = String(ev.action || '').toUpperCase();
  const eventCode = String(ev.eventCode || '').toUpperCase();
  return (
    toStatus === 'REJECTED' ||
    action.includes('REJECT') ||
    eventCode.includes('REJECT') ||
    Boolean(cleanText(ev.rejectionCode))
  );
}

function readPositiveInteger(value: unknown): number | undefined {
  if (typeof value !== 'number' || !Number.isFinite(value)) return undefined;
  const floored = Math.floor(value);
  return floored > 0 ? floored : undefined;
}

function readNonNegativeInteger(value: unknown): number | undefined {
  if (typeof value !== 'number' || !Number.isFinite(value)) return undefined;
  const floored = Math.floor(value);
  return floored >= 0 ? floored : undefined;
}

function isConfirmedSubmissionDocument(doc?: VerificationDocumentMetadata | null): boolean {
  if (!doc) return false;
  if (doc.available === false) return false;
  if (doc.availability === 'DISCARDED' || doc.availability === 'NOT_UPLOADED') return false;
  if (doc.status === 'PENDING_UPLOAD') return false;
  if (doc.submitted === false) return false;
  return Boolean((doc.documentId || doc.id || '').trim());
}

function countSubmissionTransitions(history: VerificationCheckEvent[]): number {
  return history.filter((ev) => {
    const toStatus = String(ev?.toStatus || '').toUpperCase();
    return toStatus === 'SUBMITTED' && String(ev?.remarks || '') !== 'AUTO_RELEASED_INACTIVITY';
  }).length;
}

export function extractAttemptPolicySummary(
  check?: VerificationCheck | null,
  decisionHistoryArg?: VerificationCheckEvent[]
): AttemptPolicySummary {
  const decisionHistory: VerificationCheckEvent[] = Array.isArray(decisionHistoryArg)
    ? decisionHistoryArg
    : Array.isArray(check?.history)
      ? [...check.history]
      : [];
  const rejectionEvents = decisionHistory.filter(isRejectionHistoryEvent);
  const rawRecord = (check || {}) as unknown as Record<string, unknown>;

  const serverRejectionCount = readNonNegativeInteger(
    rawRecord.attemptCount ?? rawRecord.attemptsUsed ?? rawRecord.retryCount
  );
  const rejectionCount =
    serverRejectionCount !== undefined
      ? serverRejectionCount
      : rejectionEvents.length > 0
        ? rejectionEvents.length
        : check?.status === 'REJECTED'
          ? 1
          : 0;

  const { currentDoc, previousDocs } = getCheckSubmissionDocuments(check);
  const docIds = new Set<string>();
  if (isConfirmedSubmissionDocument(currentDoc)) {
    const cid = (currentDoc!.documentId || currentDoc!.id || '').trim();
    if (cid) docIds.add(cid);
  }
  for (const prevDoc of previousDocs) {
    if (isConfirmedSubmissionDocument(prevDoc)) {
      const pid = (prevDoc.documentId || prevDoc.id || '').trim();
      if (pid) docIds.add(pid);
    }
  }
  const submissionCount =
    docIds.size > 0 ? docIds.size : countSubmissionTransitions(decisionHistory);

  const maxAttempts = readPositiveInteger(
    rawRecord.maxAttempts ??
      rawRecord.retryLimit ??
      rawRecord.maxRetries ??
      rawRecord.attemptLimit
  );
  const escalationThreshold = readPositiveInteger(
    rawRecord.escalationThreshold ?? rawRecord.manualReviewThreshold
  );
  const rawRemaining = readNonNegativeInteger(
    rawRecord.remainingAttempts ?? rawRecord.attemptsRemaining
  );
  const remainingAttempts =
    rawRemaining !== undefined
      ? rawRemaining
      : maxAttempts !== undefined
        ? Math.max(0, maxAttempts - rejectionCount)
        : undefined;

  const reasonCode = cleanText(check?.rejectionCode) || cleanText(check?.rejectionCategory);
  const isApproved = check?.status === 'APPROVED';
  const isTerminal =
    !isApproved &&
    (Boolean(check?.terminal) ||
      Boolean(rawRecord.resubmissionBlocked) ||
      isTerminalRejectionCode(reasonCode));
  const isEscalated =
    Boolean(rawRecord.isEscalated || rawRecord.escalated) ||
    (escalationThreshold !== undefined && rejectionCount >= escalationThreshold);
  const retryLimitReached =
    Boolean(rawRecord.retryLimitReached || rawRecord.retriesExhausted) ||
    (maxAttempts !== undefined && (remainingAttempts === 0 || rejectionCount >= maxAttempts));

  const hasAuthoritativeLimit = maxAttempts !== undefined || escalationThreshold !== undefined;

  let status: AttemptPolicyStatus = 'UNBOUNDED_NO_SERVER_POLICY';
  if (isTerminal) {
    status = 'TERMINAL_BLOCKED';
  } else if (isEscalated) {
    status = 'ESCALATED';
  } else if (retryLimitReached) {
    status = 'LIMIT_REACHED';
  } else if (hasAuthoritativeLimit) {
    status = 'SERVER_TRACKED';
  }

  return {
    status,
    rejectionCount,
    submissionCount,
    maxAttempts,
    remainingAttempts,
    escalationThreshold,
    hasAuthoritativeLimit,
    isEscalated,
    isResubmissionBlocked: isTerminal || retryLimitReached,
  };
}

/**
 * Extracts genuine backend rejection reason, metadata, and chronological history
 * for a verification check. Returns undefined for reasonText when the backend did
 * not supply a reason instead of synthesizing fallback copy.
 */
export function extractCheckRejectionDetails(check?: VerificationCheck | null): CheckRejectionDetails {
  const decisionHistory: VerificationCheckEvent[] = Array.isArray(check?.history)
    ? [...check.history].sort((a, b) => {
        const ta = a?.createdAt ? new Date(a.createdAt).getTime() : 0;
        const tb = b?.createdAt ? new Date(b.createdAt).getTime() : 0;
        return (Number.isNaN(ta) ? 0 : ta) - (Number.isNaN(tb) ? 0 : tb);
      })
    : [];

  const rejectionEvents = decisionHistory.filter(isRejectionHistoryEvent);
  const latestRejectionEvent =
    rejectionEvents.length > 0 ? rejectionEvents[rejectionEvents.length - 1] : undefined;

  const isApproved = check?.status === 'APPROVED';
  const isCurrentlyRejected = check?.status === 'REJECTED';
  const reasonCode = isApproved
    ? undefined
    : cleanText(check?.rejectionCode) ||
      cleanText(check?.rejectionCategory) ||
      cleanText(latestRejectionEvent?.rejectionCode);

  const reasonLabel = reasonCode
    ? REJECTION_CATEGORIES.find((c) => c.key === reasonCode)?.label
    : undefined;

  const explicitRejectionMessage = isApproved ? undefined : cleanText(check?.rejectionMessage);
  const hasGenuineRejectionEvidence =
    isCurrentlyRejected ||
    rejectionEvents.length > 0 ||
    Boolean(reasonCode || explicitRejectionMessage);

  const reasonText = isApproved
    ? undefined
    : (isCurrentlyRejected || hasGenuineRejectionEvidence
        ? cleanText(check?.rejectionRemarks) ||
          cleanText(latestRejectionEvent?.remarks) ||
          explicitRejectionMessage
        : undefined);

  const hasPriorRejection =
    !isCurrentlyRejected &&
    !isApproved &&
    hasGenuineRejectionEvidence;

  const hasRejection =
    isCurrentlyRejected ||
    hasPriorRejection;

  const isTerminal =
    !isApproved && (Boolean(check?.terminal) || isTerminalRejectionCode(reasonCode));

  const rejectedAt = isApproved
    ? undefined
    : cleanText(latestRejectionEvent?.createdAt) ||
      (isCurrentlyRejected
        ? cleanText(check?.decidedAt) || cleanText(check?.verifiedAt)
        : hasPriorRejection
          ? cleanText(check?.decidedAt)
          : undefined);

  const rejectedBy = isApproved
    ? undefined
    : cleanText(latestRejectionEvent?.actorName) ||
      cleanText(latestRejectionEvent?.actorUserId) ||
      (isCurrentlyRejected
        ? cleanText(check?.verifiedBy) || cleanText(check?.reviewerUserId)
        : undefined);

  const attemptPolicy = extractAttemptPolicySummary(check, decisionHistory);

  return {
    hasRejection,
    isCurrentlyRejected,
    hasPriorRejection,
    isTerminal,
    reasonCode,
    reasonLabel,
    reasonText,
    rejectedAt,
    rejectedBy,
    decisionHistory,
    rejectionCount: attemptPolicy.rejectionCount,
    submissionCount: attemptPolicy.submissionCount,
    attemptPolicy,
  };
}

/**
 * Resolves the verification check belonging strictly to a specific document record.
 * Prefers exact `checkId` match so a card never inherits status or rejection actions
 * from another check, falling back to `docItem.checkType` only when IDs match or are absent.
 */
export function resolveCheckForDocument(
  docItem: Pick<VerificationDocumentMetadata, 'checkId' | 'checkType' | 'documentTypeName' | 'checkTitle'> & {
    documentType?: string | null;
  },
  checks?: Partial<Record<VerificationCheckType, VerificationCheck>> | Record<string, VerificationCheck | undefined>
): VerificationCheck | undefined {
  if (!checks) return undefined;
  const targetCheckId = cleanText(docItem.checkId);
  const allChecks = Object.values(checks).filter((c): c is VerificationCheck => Boolean(c));

  if (targetCheckId) {
    const exactIdMatch = allChecks.find(
      (chk) => cleanText(chk.checkId) === targetCheckId || cleanText(chk.id) === targetCheckId
    );
    if (exactIdMatch) return exactIdMatch;
  }

  const candidateType = docItem.checkType || resolveDocumentPolicyCheckType(docItem);
  if (candidateType) {
    const normType = normalizePolicyCheckType(candidateType);
    const typedCheck =
      (checks as Record<string, VerificationCheck | undefined>)[candidateType] ||
      (checks as Record<string, VerificationCheck | undefined>)[normType] ||
      allChecks.find((chk) => normalizePolicyCheckType(chk.type) === normType);
    if (typedCheck) {
      const typedId = cleanText(typedCheck.checkId) || cleanText(typedCheck.id);
      if (!targetCheckId || !typedId || targetCheckId === typedId) {
        return typedCheck;
      }
    }
  }

  return undefined;
}

/**
 * Returns true only when backend state confirms a previously rejected check has been
 * resubmitted (SUBMITTED or IN_REVIEW) with a reviewable document (for document checks).
 */
export function isDocumentMetadataReviewable(doc?: VerificationDocumentMetadata | null): boolean {
  if (!doc) return false;
  return (
    doc.reviewable !== false &&
    doc.available !== false &&
    doc.availability !== 'DISCARDED' &&
    doc.availability !== 'NOT_UPLOADED' &&
    doc.status !== 'PENDING_UPLOAD' &&
    doc.status !== 'REJECTED'
  );
}

export function isResubmittedCheck(
  check?: VerificationCheck | null,
  activeDoc?: VerificationDocumentMetadata | null
): boolean {
  if (!check) return false;
  if (check.status !== 'SUBMITTED' && check.status !== 'IN_REVIEW') return false;
  const details = extractCheckRejectionDetails(check);
  if (details.isTerminal) return false;
  const isPriorReCheckResubmission =
    hasPriorReVerification(check) &&
    !hasPendingReVerification(check) &&
    (check.status === 'SUBMITTED' ||
      hasPostRecheckSubmission(check, activeDoc ? [activeDoc] : undefined) ||
      (Array.isArray(check.previousDocuments) && check.previousDocuments.length > 0) ||
      (Array.isArray(check.documents) && check.documents.filter(isDocumentMetadataReviewable).length > 1));
  if (!details.hasPriorRejection && !isPriorReCheckResubmission) return false;
  if (check.evaluationMethod === 'DOCUMENT_INSPECTION') {
    const candidateDoc = activeDoc || check.documentMetadata;
    if (candidateDoc) {
      return isDocumentMetadataReviewable(candidateDoc);
    }
    return Array.isArray(check.documents) && check.documents.some(isDocumentMetadataReviewable);
  }
  return true;
}

export interface DocumentCardBadgeDescriptor {
  kind: 'reverification_pending' | 'resubmitted' | 'recheck_in_review' | 'status';
  label: string;
  status: string;
}

/**
 * Resolves the single authoritative badge for a check/document so a confirmed
 * resubmission replaces the generic `SUBMITTED` / `IN_REVIEW` status badge.
 */
export function resolveDocumentCardBadge(
  check?: VerificationCheck | null,
  docItem?: VerificationDocumentMetadata | null,
  isRecheckPending = false
): DocumentCardBadgeDescriptor {
  if (isRecheckPending) {
    return {
      kind: 'reverification_pending',
      label: 'Re-verification Pending',
      status: check?.status || docItem?.status || 'IN_REVIEW',
    };
  }
  if (isResubmittedCheck(check, docItem)) {
    if (check?.status === 'IN_REVIEW') {
      return {
        kind: 'recheck_in_review',
        label: 'Recheck In Review',
        status: 'IN_REVIEW',
      };
    }
    return {
      kind: 'resubmitted',
      label: 'Re-submitted',
      status: 'SUBMITTED',
    };
  }
  const effectiveStatus = check?.status || docItem?.status || 'SUBMITTED';
  return {
    kind: 'status',
    label: effectiveStatus,
    status: effectiveStatus,
  };
}

/**
 * Splits a check's document records into the current active submission and earlier
 * superseded submissions so reviewers can clearly distinguish them.
 */
export function getCheckSubmissionDocuments(
  check?: VerificationCheck | null,
  activeDoc?: VerificationDocumentMetadata | null
): {
  currentDoc?: VerificationDocumentMetadata;
  previousDocs: VerificationDocumentMetadata[];
} {
  const currentDoc = activeDoc || check?.documentMetadata;
  const currentId = (currentDoc?.documentId || currentDoc?.id || '').trim();
  const prevMap = new Map<string, VerificationDocumentMetadata>();

  for (const doc of check?.previousDocuments || []) {
    if (!isConfirmedSubmissionDocument(doc)) continue;
    const docId = (doc.documentId || doc.id || '').trim();
    if (!docId || docId === currentId) continue;
    prevMap.set(docId, doc);
  }

  for (const doc of check?.documents || []) {
    if (!isConfirmedSubmissionDocument(doc)) continue;
    const docId = (doc.documentId || doc.id || '').trim();
    if (!docId || docId === currentId || prevMap.has(docId)) continue;
    prevMap.set(docId, doc);
  }

  return {
    currentDoc,
    previousDocs: Array.from(prevMap.values()),
  };
}

/**
 * Strictly authorizes Super Admin visibility for "Reopen Rejected Check" using
 * both the authenticated role and server-issued Super Admin RBAC permissions.
 * Verification Executive, Operations Admin, and Support Executive must never see it.
 */
export function canUserSeeReopenRejectedCheck(
  user?: Pick<AdminUser, 'role' | 'permissions'> | null,
  isReadOnly?: boolean
): boolean {
  if (isReadOnly || !user || user.role !== 'SUPER_ADMIN') {
    return false;
  }
  const perms = user.permissions;
  if (!Array.isArray(perms) || perms.length === 0) {
    return false;
  }
  return (
    perms.includes('*') ||
    hasPermission(perms, PERMISSIONS.VERIFICATION_DECIDE) ||
    hasPermission(perms, PERMISSIONS.VERIFICATION_SIGNOFF) ||
    hasPermission(perms, PERMISSIONS.VERIFICATION_REVIEW) ||
    perms.some((code) => isSuperAdminOnlyPermission(code)) ||
    perms.includes('verification.reopen')
  );
}

/**
 * Determines whether the authenticated user is authorized to execute the
 * application-level Reopen Application workflow (Super Admin only, holding
 * server-issued worker.reconsider or wildcard '*' permission).
 */
export function canUserReopenRejectedApplication(
  user?: Pick<AdminUser, 'role' | 'permissions'> | null,
  isReadOnly?: boolean
): boolean {
  if (isReadOnly || !user || user.role !== 'SUPER_ADMIN') {
    return false;
  }
  const perms = user.permissions;
  if (!Array.isArray(perms) || perms.length === 0) {
    return false;
  }
  return (
    perms.includes('*') ||
    hasPermission(perms, PERMISSIONS.WORKER_RECONSIDER)
  );
}

/**
 * Evaluates domain eligibility for reopening a rejected check.
 * Checks that are terminal, already approved/submitted/in-review, or missing a checkId
 * are ineligible. Note: live backend support is tracked separately via repository capability.
 */
export function evaluateCheckReopenEligibility(
  check?: VerificationCheck | null,
  options?: { isReadOnly?: boolean }
): {
  eligible: boolean;
  ineligibilityReason?: string;
} {
  if (options?.isReadOnly) {
    return { eligible: false, ineligibilityReason: 'Read-only historical records cannot be reopened.' };
  }
  if (!check) {
    return { eligible: false, ineligibilityReason: 'Verification check details are unavailable.' };
  }
  const details = extractCheckRejectionDetails(check);
  if (details.isTerminal) {
    return {
      eligible: false,
      ineligibilityReason: 'Terminally disqualified checks cannot be reopened.',
    };
  }
  if (check.status !== 'REJECTED') {
    return {
      eligible: false,
      ineligibilityReason:
        check.status === 'APPROVED'
          ? 'Approved checks are ineligible for rejected-check reopening.'
          : 'Only checks currently in REJECTED status without a resubmission can be reopened.',
    };
  }
  const checkId = (check.id || check.checkId || '').trim();
  if (!checkId) {
    return { eligible: false, ineligibilityReason: 'Backend check identifier is unavailable.' };
  }
  return { eligible: true };
}

