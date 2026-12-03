import { ConcurrencyConflictError, ValidationError } from '../../../core/errors/DomainError';
import {
  AdminCheckView,
  AdminWorkerVerificationResponse,
  VerificationCheck,
  VerificationCheckType,
  VerificationDossier,
} from './types';
import { getDocumentTypeDisplayName } from './documentUtils';

export function getLatestReVerificationEvent(check?: VerificationCheck | null) {
  if (!check?.history || check.history.length === 0) return undefined;
  const recheckEvents = check.history.filter(
    (ev) =>
      ev.fromStatus === 'APPROVED' &&
      (ev.toStatus === 'IN_REVIEW' || ev.toStatus === 'RECHECK_DUE')
  );
  if (recheckEvents.length === 0) return undefined;
  if (recheckEvents.length === 1) return recheckEvents[0];
  return [...recheckEvents].sort((a, b) => {
    if (a.createdAt && b.createdAt) {
      return new Date(b.createdAt).getTime() - new Date(a.createdAt).getTime();
    }
    return 0;
  })[0];
}

/**
 * Returns true when backend status or check history indicates a re-verification
 * cycle was initiated (APPROVED -> IN_REVIEW/RECHECK_DUE or RECHECK_DUE transition).
 */
export function hasPriorReVerification(check?: VerificationCheck | null): boolean {
  if (!check) return false;
  if (check.status === 'RECHECK_DUE') return true;
  if (getLatestReVerificationEvent(check)) return true;
  if (
    Array.isArray(check.history) &&
    check.history.some(
      (ev) => ev.toStatus === 'RECHECK_DUE' || ev.fromStatus === 'RECHECK_DUE'
    )
  ) {
    return true;
  }
  return false;
}

/**
 * Determines from backend check status and event history whether re-verification is already pending.
 */
export function hasPendingReVerification(check?: VerificationCheck | null): boolean {
  if (!check) return false;
  if (check.status === 'RECHECK_DUE') return true;
  if (check.status === 'IN_REVIEW' && Boolean(getLatestReVerificationEvent(check))) {
    return true;
  }
  return false;
}

/**
 * Returns true when the check must be claimed via POST /admin/verification/checks/{checkId}/start-review
 * before updateDocumentDetails / approve / reject can execute.
 * Does NOT return true when the check is already IN_REVIEW and actively claimed.
 */
export function doesCheckRequireStartReview(
  check?: Pick<VerificationCheck, 'status' | 'claimedAt' | 'reviewerUserId'> | null
): boolean {
  const status = check?.status;
  if (!status || status === 'PENDING' || status === 'SUBMITTED' || status === 'RECHECK_DUE') {
    return true;
  }
  if (status === 'IN_REVIEW') {
    const isActivelyClaimed = Boolean(check?.claimedAt || check?.reviewerUserId);
    return !isActivelyClaimed;
  }
  return false;
}

export function isClaimConflictError(err: unknown): boolean {
  const code = (err as { errorCode?: string })?.errorCode;
  const status =
    (err as { statusCode?: number; status?: number })?.statusCode ??
    (err as { status?: number })?.status;
  const msg = ((err as Error)?.message || '').toLowerCase();
  return (
    status === 409 ||
    code === 'INVALID_TRANSITION' ||
    code === 'CHECK_NOT_ASSIGNED_TO_YOU' ||
    msg.includes('start-review') ||
    msg.includes('claim this check') ||
    msg.includes('claim it first') ||
    msg.includes('claim') ||
    (msg.includes('submitted') &&
      (msg.includes('cannot move') || msg.includes('approved') || msg.includes('rejected')))
  );
}

function mapReturnedCheckStatus(status?: string): VerificationCheck['status'] {
  const upper = String(status || '').toUpperCase();
  switch (upper) {
    case 'APPROVED':
    case 'VERIFIED':
    case 'PASSED':
      return 'APPROVED';
    case 'REJECTED':
    case 'FAILED':
      return 'REJECTED';
    case 'IN_REVIEW':
    case 'IN_PROGRESS':
    case 'UNDER_REVIEW':
      return 'IN_REVIEW';
    case 'RECHECK_DUE':
    case 'RECHECK_REQUESTED':
    case 'NEEDS_RECHECK':
      return 'RECHECK_DUE';
    case 'SUBMITTED':
      return 'SUBMITTED';
    case 'NOT_SUBMITTED':
      return 'NOT_SUBMITTED';
    default:
      return 'PENDING';
  }
}

function getAliasCheckTypes(type?: VerificationCheckType): VerificationCheckType[] {
  if (!type) return [];
  if (type === 'REFERENCE' || type === 'PREVIOUS_EMPLOYMENT') {
    return ['REFERENCE', 'PREVIOUS_EMPLOYMENT'];
  }
  if (type === 'POLICE_CLEARANCE' || type === 'POLICE_VERIFICATION') {
    return ['POLICE_CLEARANCE', 'POLICE_VERIFICATION'];
  }
  return [type];
}

/**
 * Patches a cached VerificationDossier with the authoritative AdminWorkerVerificationResponse
 * returned by backend check mutations (start-review, approve, reject, recheck) while preserving
 * existing document arrays, history, and verification details.
 */
export function applyCheckResponseToDossier(
  dossier: VerificationDossier | null | undefined,
  response: AdminWorkerVerificationResponse | undefined,
  targetCheckId?: string,
  targetCheckType?: VerificationCheckType
): VerificationDossier | undefined {
  if (!dossier || !response || typeof response !== 'object') return dossier ?? undefined;

  const updatedChecks = { ...dossier.checks };
  const backendChecks = Array.isArray(response.checks) ? response.checks : [];

  backendChecks.forEach((bc: AdminCheckView) => {
    const rawType = bc.checkType as VerificationCheckType;
    const candidateKeys = getAliasCheckTypes(rawType);
    const matchingKey =
      candidateKeys.find((k) => updatedChecks[k]) ||
      (targetCheckType && (bc.checkId === targetCheckId || rawType === targetCheckType)
        ? targetCheckType
        : rawType);

    if (!matchingKey) return;
    const existing = updatedChecks[matchingKey];
    if (!existing) return;

    const mappedStatus = mapReturnedCheckStatus(bc.status);
    const patched: VerificationCheck = {
      ...existing,
      status: mappedStatus,
      ...(bc.checkId ? { id: bc.checkId, checkId: bc.checkId } : {}),
      reviewerUserId: bc.reviewerUserId !== undefined ? (bc.reviewerUserId || undefined) : existing.reviewerUserId,
      claimedAt: bc.claimedAt !== undefined ? (bc.claimedAt || undefined) : existing.claimedAt,
      verifiedAt: bc.reviewedAt ? String(bc.reviewedAt) : existing.verifiedAt,
      decidedAt: bc.reviewedAt ? String(bc.reviewedAt) : existing.decidedAt,
      recheckDueDate: bc.recheckAt !== undefined ? (bc.recheckAt || undefined) : existing.recheckDueDate,
      ...(Array.isArray(bc.history) && bc.history.length > 0
        ? { history: bc.history as unknown as VerificationCheck['history'] }
        : {}),
    };

    getAliasCheckTypes(matchingKey).forEach((alias) => {
      if (updatedChecks[alias] || alias === matchingKey) {
        updatedChecks[alias] = patched;
      }
    });
  });

  const nextLevel = response.level ? String(response.level) : dossier.level;
  const nextAppStatus = response.applicationStatus
    ? (String(response.applicationStatus) as VerificationDossier['applicationStatus'])
    : dossier.applicationStatus;

  return {
    ...dossier,
    level: nextLevel,
    applicationStatus: nextAppStatus,
    checks: updatedChecks,
  };
}

/**
 * Transitions a check into IN_REVIEW via backend start-review and verifies the backend response
 * before any approve/reject/document-details call runs. Never swallows claim errors.
 */
export async function ensureCheckClaimedForDecision({
  checkId,
  checkType,
  currentCheck,
  forceClaim = false,
  claimCheck,
  onClaimResponse,
}: {
  checkId: string;
  checkType?: VerificationCheckType;
  currentCheck?: VerificationCheck | null;
  forceClaim?: boolean;
  claimCheck: (id: string) => Promise<AdminWorkerVerificationResponse | void>;
  onClaimResponse?: (response: AdminWorkerVerificationResponse | undefined) => void;
}): Promise<AdminWorkerVerificationResponse | undefined> {
  const cleanId = typeof checkId === 'string' ? checkId.trim() : '';
  if (!cleanId) {
    throw new ValidationError('A valid verification checkId is required before acting on this check.');
  }

  if (!forceClaim && !doesCheckRequireStartReview(currentCheck)) {
    return undefined;
  }

  const response = (await claimCheck(cleanId)) || undefined;

  if (response && Array.isArray(response.checks) && response.checks.length > 0) {
    const aliasTypes = getAliasCheckTypes(checkType);
    const returnedCheck = response.checks.find(
      (c) =>
        c.checkId === cleanId ||
        (checkType && (c.checkType === checkType || aliasTypes.includes(c.checkType as VerificationCheckType)))
    );
    if (returnedCheck) {
      const nextStatus = mapReturnedCheckStatus(returnedCheck.status);
      if (nextStatus !== 'IN_REVIEW') {
        throw new ConcurrencyConflictError(
          `Check did not transition to IN_REVIEW after start-review (current backend status: ${returnedCheck.status}).`,
          { statusCode: 409, errorCode: 'INVALID_TRANSITION' }
        );
      }
    }
  }

  if (response) {
    onClaimResponse?.(response);
  }
  return response;
}

/**
 * Extracts the backend-recorded re-verification reason when pending.
 */
export function getPendingReVerificationReason(check?: VerificationCheck): string | undefined {
  const ev = getLatestReVerificationEvent(check);
  if (ev?.remarks && ev.remarks.trim() !== '') {
    return ev.remarks.trim();
  }
  if (check?.rejectionRemarks && check.rejectionRemarks.trim() !== '') {
    return check.rejectionRemarks.trim();
  }
  if (check?.notes && check.notes.length > 0) {
    const lastNote = check.notes[check.notes.length - 1];
    if (lastNote && lastNote.trim()) return lastNote.trim();
  }
  return undefined;
}

/**
 * Backend POST /admin/verification/checks/{checkId}/recheck strictly transitions APPROVED -> IN_REVIEW.
 */
export function canRequestReVerification(check?: VerificationCheck, fallbackCheckId?: string): boolean {
  if (!check) return false;
  const checkId = (check.id || check.checkId || fallbackCheckId || '').trim();
  if (!checkId) return false;
  return check.status === 'APPROVED' && !hasPendingReVerification(check);
}

export function formatCheckTypeLabel(checkType?: VerificationCheckType | string): string {
  return getDocumentTypeDisplayName(checkType);
}

/**
 * Validates human-readable Re-verification Reason input.
 * Rejects blank, symbol-only, numeric-only, and obvious repeated-number / numeric-spam text
 * while accepting normal explanations containing letters, spaces, punctuation, and contextual numbers.
 */
export function validateReVerificationReason(rawReason: string): string | null {
  const trimmed = rawReason.trim();
  if (!trimmed) {
    return 'Re-verification reason is required.';
  }

  const letterMatches = trimmed.match(/\p{L}/gu) ?? [];
  if (letterMatches.length === 0) {
    if (/\d/.test(trimmed)) {
      return 'Re-verification reason cannot be numeric-only. Please enter a clear explanation using words.';
    }
    return 'Please enter a valid re-verification reason using words.';
  }

  if (letterMatches.length < 3) {
    return 'Please enter a descriptive re-verification reason with at least 3 letters.';
  }

  const digitCount = (trimmed.match(/\d/g) ?? []).length;
  const hasRepeatedDigitSpam =
    /([1-9])\1{4,}/.test(trimmed) ||
    /0{7,}/.test(trimmed) ||
    /(\d{2,3})\1{2,}/.test(trimmed) ||
    /(\b\d+\b)(?:[\s,;-]+\1){2,}/.test(trimmed);

  if (hasRepeatedDigitSpam) {
    return 'Re-verification reason appears to contain repeated numbers or numeric spam. Please describe the actual issue.';
  }

  if (digitCount >= 8 && digitCount >= letterMatches.length * 2) {
    return 'Re-verification reason contains excessive numbers. Please provide a clear human-readable explanation.';
  }

  return null;
}

