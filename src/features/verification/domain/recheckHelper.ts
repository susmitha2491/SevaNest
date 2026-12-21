import { ConcurrencyConflictError, ValidationError } from '../../../core/errors/DomainError';
import {
  AdminCheckView,
  AdminWorkerVerificationResponse,
  VerificationCheck,
  VerificationCheckType,
  VerificationDocumentMetadata,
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

function toTimestampMs(value?: string | null): number | null {
  if (!value) return null;
  const ms = new Date(value).getTime();
  return Number.isFinite(ms) ? ms : null;
}

function isNonActiveDocumentStatus(status?: string | null): boolean {
  const s = (status || '').toUpperCase();
  return (
    s === 'SUPERSEDED' ||
    s === 'REPLACED' ||
    s === 'ARCHIVED' ||
    s === 'HISTORICAL' ||
    s === 'PREVIOUS' ||
    s === 'INACTIVE' ||
    s === 'DELETED' ||
    s === 'REMOVED'
  );
}

function getLatestReviewableDocTimestampMs(
  check?: Pick<VerificationCheck, 'documentMetadata' | 'documents'> | null,
  extraDocs?: Array<VerificationDocumentMetadata | null | undefined>
): number | null {
  if (!check && (!extraDocs || extraDocs.length === 0)) return null;
  const candidates = [
    ...(Array.isArray(check?.documents) ? check.documents : []),
    ...(check?.documentMetadata ? [check.documentMetadata] : []),
    ...(extraDocs || []),
  ];
  let latest: number | null = null;
  for (const doc of candidates) {
    if (!doc || doc.reviewable === false || isNonActiveDocumentStatus(doc.status)) {
      continue;
    }
    const ts =
      toTimestampMs(doc.submittedAt) ??
      toTimestampMs(doc.createdAt) ??
      toTimestampMs((doc as { uploadedAt?: string }).uploadedAt) ??
      toTimestampMs((doc as { updatedAt?: string }).updatedAt);
    if (ts !== null && (latest === null || ts > latest)) {
      latest = ts;
    }
  }
  return latest;
}

function isHistoryEventAfter(
  ev: NonNullable<VerificationCheck['history']>[number],
  evIndex: number,
  refEvent: NonNullable<VerificationCheck['history']>[number],
  refIndex: number
): boolean {
  const evMs = toTimestampMs(ev.createdAt);
  const refMs = toTimestampMs(refEvent.createdAt);
  if (evMs !== null && refMs !== null && evMs !== refMs) {
    return evMs > refMs;
  }
  return refIndex >= 0 && evIndex > refIndex;
}

export function hasPostRecheckSubmission(
  check?: VerificationCheck | null,
  extraDocs?: Array<VerificationDocumentMetadata | null | undefined>
): boolean {
  const recheckEvent = getLatestReVerificationEvent(check);
  const latestDocMs = getLatestReviewableDocTimestampMs(check, extraDocs);
  if (!recheckEvent) {
    // Handle backend payloads that mark status RECHECK_DUE after a worker re-uploads without returning full check history.
    if (check?.status === 'RECHECK_DUE' && latestDocMs !== null) {
      const priorReviewBoundaryMs =
        toTimestampMs(check.claimedAt) ??
        toTimestampMs(check.decidedAt) ??
        toTimestampMs(check.verifiedAt);
      if (priorReviewBoundaryMs !== null && latestDocMs > priorReviewBoundaryMs) {
        return true;
      }
    }
    return false;
  }
  const recheckMs = toTimestampMs(recheckEvent.createdAt);
  if (recheckMs !== null && latestDocMs !== null && latestDocMs > recheckMs) {
    return true;
  }
  const history = check?.history || [];
  const recheckIdx = history.lastIndexOf(recheckEvent);
  return history.some((ev, idx) => {
    if (!isHistoryEventAfter(ev, idx, recheckEvent, recheckIdx)) {
      return false;
    }
    if (ev.toStatus === 'SUBMITTED') return true;
    const action = (ev.action || '').toUpperCase();
    return action.includes('UPLOAD') || action.includes('RESUBMIT') || action.includes('SUBMIT');
  });
}

function getLatestPostRecheckResetTimestampMs(
  check?: Pick<VerificationCheck, 'history' | 'documents' | 'documentMetadata'> | null
): number | null {
  let latest: number | null = null;
  const recheckEvent = getLatestReVerificationEvent(check as VerificationCheck | undefined);
  const recheckMs = toTimestampMs(recheckEvent?.createdAt);
  if (recheckMs !== null) {
    latest = recheckMs;
  }
  if (Array.isArray(check?.history)) {
    for (const ev of check.history) {
      if (ev.toStatus === 'SUBMITTED' || ev.toStatus === 'RECHECK_DUE') {
        const ms = toTimestampMs(ev.createdAt);
        if (ms !== null && (latest === null || ms > latest)) {
          latest = ms;
        }
      }
    }
  }
  const docMs = getLatestReviewableDocTimestampMs(check);
  if (docMs !== null && recheckMs !== null && docMs > recheckMs && (latest === null || docMs > latest)) {
    latest = docMs;
  }
  return latest;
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
 * Determines from backend check status, document timestamps, active claim, and event history
 * whether re-verification is still awaiting worker upload / executive claim.
 */
export function hasPendingReVerification(
  check?: VerificationCheck | null,
  extraDocs?: Array<VerificationDocumentMetadata | null | undefined>
): boolean {
  if (!check) return false;
  if (check.status !== 'RECHECK_DUE' && check.status !== 'IN_REVIEW') {
    return false;
  }

  if (hasPostRecheckSubmission(check, extraDocs)) {
    return false;
  }

  if (check.status === 'RECHECK_DUE') return true;

  // Authoritative backend signal when re-verification flag was explicitly cleared
  if (check.status === 'IN_REVIEW' && check.isRecheckRequested === false) {
    return false;
  }

  const recheckEvent = getLatestReVerificationEvent(check);
  if (recheckEvent) {
    const recheckMs = toTimestampMs(recheckEvent.createdAt);
    const history = check.history || [];
    const recheckIdx = history.lastIndexOf(recheckEvent);
    const hasPostRecheckClaimOrDecision = history.some((ev, idx) => {
      if (!isHistoryEventAfter(ev, idx, recheckEvent, recheckIdx)) {
        return false;
      }
      if (
        ev.toStatus === 'APPROVED' ||
        ev.toStatus === 'REJECTED' ||
        (ev.fromStatus === 'IN_REVIEW' && ev.toStatus === 'IN_REVIEW')
      ) {
        return true;
      }
      const action = (ev.action || '').toUpperCase();
      return action.includes('START') || action.includes('CLAIM');
    });
    if (hasPostRecheckClaimOrDecision) {
      return false;
    }

    const claimMs = toTimestampMs(check.claimedAt);
    const hasPostRecheckActiveClaim =
      Boolean(check.claimedAt) &&
      (recheckMs === null || (claimMs !== null && claimMs >= recheckMs));
    if (hasPostRecheckActiveClaim) {
      return false;
    }

    return true;
  }

  if (check.status === 'IN_REVIEW' && check.isRecheckRequested === true && !check.claimedAt) {
    return true;
  }

  return false;
}

/**
 * Returns true when the check must be claimed via POST /admin/verification/checks/{checkId}/start-review
 * before updateDocumentDetails / approve / reject can execute.
 * Does NOT return true when the check is already IN_REVIEW with an active non-stale claim.
 */
export function doesCheckRequireStartReview(
  check?: Pick<
    VerificationCheck,
    'status' | 'claimedAt' | 'reviewerUserId' | 'history' | 'documents' | 'documentMetadata'
  > | null,
  currentUserId?: string
): boolean {
  const status = check?.status;
  if (!status || status === 'PENDING' || status === 'SUBMITTED' || status === 'RECHECK_DUE') {
    return true;
  }
  if (status === 'IN_REVIEW') {
    if (!check?.claimedAt) {
      return true;
    }
    if (check.reviewerUserId && currentUserId && check.reviewerUserId !== currentUserId) {
      return true;
    }
    const claimMs = toTimestampMs(check.claimedAt);
    const resetMs = getLatestPostRecheckResetTimestampMs(check);
    if (claimMs !== null && resetMs !== null && claimMs < resetMs) {
      return true;
    }
    return false;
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
  const upper = String(type).trim().toUpperCase().replace(/[\s-]+/g, '_');
  if (upper === 'REFERENCE' || upper === 'PREVIOUS_EMPLOYMENT' || upper === 'EMPLOYER_REFERENCE') {
    return ['REFERENCE', 'PREVIOUS_EMPLOYMENT'];
  }
  if (upper === 'POLICE_CLEARANCE' || upper === 'POLICE_VERIFICATION' || upper === 'POLICE') {
    return ['POLICE_CLEARANCE', 'POLICE_VERIFICATION'];
  }
  if (upper === 'DRIVING_LICENSE' || upper === 'DRIVER_LICENSE' || upper === 'COMMERCIAL_LICENSE' || upper === 'DRIVING_LICENCE') {
    return ['LICENSE'];
  }
  if (upper === 'SKILL' || upper === 'SKILLS' || upper === 'SKILL_CERT' || upper === 'TRAINING_CERTIFICATE') {
    return ['SKILL_CERTIFICATE'];
  }
  return [upper as VerificationCheckType];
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
  const rawRecord = response as unknown as Record<string, unknown>;
  const backendChecks = Array.isArray(response.checks) && response.checks.length > 0
    ? response.checks
    : typeof rawRecord.checkId === 'string' || typeof rawRecord.status === 'string'
      ? [
        {
          checkId: (rawRecord.checkId as string | undefined) || targetCheckId || '',
          checkType: (rawRecord.checkType as string | undefined) || (targetCheckType || ''),
          status: (rawRecord.status as AdminCheckView['status'] | undefined) || 'IN_REVIEW',
          claimedAt: rawRecord.claimedAt as string | undefined,
          reviewerUserId: rawRecord.reviewerUserId as string | null | undefined,
          remarks: rawRecord.remarks as string | undefined,
          history: rawRecord.history as AdminCheckView['history'] | undefined,
          required: rawRecord.required as boolean | undefined,
        } as AdminCheckView,
      ]
      : [];

  backendChecks.forEach((bc: AdminCheckView) => {
    const rawType = bc.checkType as VerificationCheckType;
    const candidateKeys = getAliasCheckTypes(rawType);
    const matchingKey =
      candidateKeys.find((k) => updatedChecks[k]) ||
      (targetCheckType && (bc.checkId === targetCheckId || rawType === targetCheckType)
        ? targetCheckType
        : candidateKeys[0] || rawType);

    if (!matchingKey) return;
    const existing: VerificationCheck = updatedChecks[matchingKey] || {
      id: bc.checkId || undefined,
      checkId: bc.checkId || undefined,
      type: matchingKey,
      title: getDocumentTypeDisplayName(matchingKey),
      status: mapReturnedCheckStatus(bc.status),
      required: typeof bc.required === 'boolean' ? bc.required : undefined,
      evaluationMethod:
        matchingKey === 'EMERGENCY_CONTACT' || matchingKey === 'REFERENCE' || matchingKey === 'PREVIOUS_EMPLOYMENT'
          ? 'TELEPHONIC_VETTING'
          : matchingKey === 'POLICE_CLEARANCE' || matchingKey === 'POLICE_VERIFICATION'
            ? 'CERTIFICATE_TRACKING'
            : 'DOCUMENT_INSPECTION',
    };

    const mappedStatus = mapReturnedCheckStatus(bc.status);
    const nextHistory =
      Array.isArray(bc.history) && bc.history.length > 0
        ? (bc.history as unknown as VerificationCheck['history'])
        : existing.history;
    const isUnclaimedReset = mappedStatus === 'SUBMITTED' || mappedStatus === 'RECHECK_DUE';
    const lastHistoryEv =
      Array.isArray(nextHistory) && nextHistory.length > 0 ? nextHistory[nextHistory.length - 1] : undefined;
    const justRecheckedUnclaimed =
      mappedStatus === 'IN_REVIEW' &&
      bc.claimedAt === undefined &&
      lastHistoryEv?.fromStatus === 'APPROVED' &&
      lastHistoryEv?.toStatus === 'IN_REVIEW';

    const patched: VerificationCheck = {
      ...existing,
      status: mappedStatus,
      required: typeof bc.required === 'boolean' ? bc.required : existing.required,
      ...(bc.checkId ? { id: bc.checkId, checkId: bc.checkId } : {}),
      reviewerUserId:
        isUnclaimedReset || justRecheckedUnclaimed
          ? (bc.reviewerUserId ? String(bc.reviewerUserId) : undefined)
          : bc.reviewerUserId !== undefined
            ? (bc.reviewerUserId || undefined)
            : existing.reviewerUserId,
      claimedAt:
        isUnclaimedReset || justRecheckedUnclaimed
          ? (bc.claimedAt ? String(bc.claimedAt) : undefined)
          : bc.claimedAt !== undefined
            ? (bc.claimedAt || undefined)
            : existing.claimedAt,
      verifiedAt: bc.reviewedAt ? String(bc.reviewedAt) : existing.verifiedAt,
      decidedAt: bc.reviewedAt ? String(bc.reviewedAt) : existing.decidedAt,
      recheckDueDate: bc.recheckAt !== undefined ? (bc.recheckAt || undefined) : existing.recheckDueDate,
      ...(bc.remarks !== undefined ? { rejectionRemarks: bc.remarks || undefined } : {}),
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

  const nextRequiredChecks =
    Array.isArray(response.requiredChecks) && response.requiredChecks.length > 0
      ? Array.from(new Set([...(dossier.requiredChecks || []), ...response.requiredChecks]))
      : dossier.requiredChecks;

  const nextLevel = response.level ? String(response.level) : dossier.level;
  const nextAppStatus = response.applicationStatus
    ? (String(response.applicationStatus) as VerificationDossier['applicationStatus'])
    : dossier.applicationStatus;

  const checkValues = Object.values(updatedChecks).filter(Boolean) as VerificationCheck[];
  const upperNextApp = String(nextAppStatus || '').toUpperCase();
  const hasTerminalRejected = checkValues.some((c) => c.status === 'REJECTED' && c.terminal === true);
  const isAlreadyActiveApproved =
    !hasTerminalRejected &&
    upperNextApp !== 'REJECTED' &&
    upperNextApp !== 'UNDER_REVIEW' &&
    upperNextApp !== 'SUBMITTED' &&
    upperNextApp !== 'DRAFT' &&
    Boolean(dossier.activatedAt) &&
    (Boolean(dossier.signedOffAt) || upperNextApp === 'ACTIVE' || upperNextApp === 'VERIFIED' || dossier.status === 'APPROVED');

  let nextStatus: VerificationDossier['status'] = dossier.status;
  if (isAlreadyActiveApproved) {
    nextStatus = 'APPROVED';
  } else if (checkValues.some((c) => c.status === 'IN_REVIEW')) {
    nextStatus = 'IN_REVIEW';
  } else if (checkValues.some((c) => c.status === 'RECHECK_DUE')) {
    nextStatus = 'RECHECK_DUE';
  } else if (checkValues.some((c) => c.status === 'REJECTED')) {
    nextStatus = 'ACTION_REQUIRED';
  } else if (checkValues.some((c) => c.status === 'SUBMITTED' || c.status === 'PENDING')) {
    nextStatus = 'PENDING_REVIEW';
  } else if (upperNextApp === 'APPROVED' || upperNextApp === 'ACTIVE' || upperNextApp === 'VERIFIED') {
    nextStatus = 'APPROVED';
  }

  return {
    ...dossier,
    status: nextStatus,
    level: nextLevel,
    applicationStatus: nextAppStatus,
    checks: updatedChecks,
    ...(nextRequiredChecks ? { requiredChecks: nextRequiredChecks } : {}),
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
  currentUserId,
  forceClaim = false,
  claimCheck,
  onClaimResponse,
}: {
  checkId: string;
  checkType?: VerificationCheckType;
  currentCheck?: VerificationCheck | null;
  currentUserId?: string;
  forceClaim?: boolean;
  claimCheck: (id: string) => Promise<AdminWorkerVerificationResponse | void>;
  onClaimResponse?: (response: AdminWorkerVerificationResponse | undefined) => void;
}): Promise<AdminWorkerVerificationResponse | undefined> {
  const cleanId = typeof checkId === 'string' ? checkId.trim() : '';
  if (!cleanId) {
    throw new ValidationError('A valid verification checkId is required before acting on this check.');
  }

  if (!forceClaim && !doesCheckRequireStartReview(currentCheck, currentUserId)) {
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
 * Validates human-readable operational remarks / justification input.
 * Rejects blank, symbol-only, numeric-only, and obvious repeated-number / numeric-spam text
 * while accepting normal explanations containing letters, spaces, punctuation, and contextual numbers.
 */
export function validateDescriptiveRemarks(rawReason: string, fieldLabel = 'Operational remarks'): string | null {
  const trimmed = rawReason.trim();
  if (!trimmed) {
    return `${fieldLabel} is required.`;
  }

  const letterMatches = trimmed.match(/\p{L}/gu) ?? [];
  if (letterMatches.length === 0) {
    if (/\d/.test(trimmed)) {
      return `${fieldLabel} cannot be numeric-only. Please enter a clear explanation using words.`;
    }
    return `Please enter valid ${fieldLabel.toLowerCase()} using words.`;
  }

  if (letterMatches.length < 3) {
    return `Please enter descriptive ${fieldLabel.toLowerCase()} with at least 3 letters.`;
  }

  const digitCount = (trimmed.match(/\d/g) ?? []).length;
  const hasRepeatedDigitSpam =
    /([1-9])\1{4,}/.test(trimmed) ||
    /0{7,}/.test(trimmed) ||
    /(\d{2,3})\1{2,}/.test(trimmed) ||
    /(\b\d+\b)(?:[\s,;-]+\1){2,}/.test(trimmed);

  if (hasRepeatedDigitSpam) {
    return `${fieldLabel} appears to contain repeated numbers or numeric spam. Please describe the actual issue.`;
  }

  if (digitCount >= 8 && digitCount >= letterMatches.length * 2) {
    return `${fieldLabel} contains excessive numbers. Please provide a clear human-readable explanation.`;
  }

  return null;
}

/**
 * Validates human-readable Re-verification Reason input.
 */
export function validateReVerificationReason(rawReason: string): string | null {
  return validateDescriptiveRemarks(rawReason, 'Re-verification reason');
}

export const EMPLOYER_REFERENCE_CALL_NOTES_MIN_LENGTH = 10;
export const EMPLOYER_REFERENCE_CALL_NOTES_MAX_LENGTH = 500;

/**
 * Normalizes Employer Reference Call Notes by trimming leading/trailing whitespace
 * and collapsing excessive internal horizontal whitespace while preserving line breaks.
 */
export function normalizeEmployerReferenceCallNotes(rawNotes: string): string {
  return rawNotes
    .trim()
    .replace(/[^\S\r\n]{2,}/g, ' ')
    .replace(/\r?\n/g, '\n')
    .replace(/\n{3,}/g, '\n\n')
    .replace(/[ \t]+\n|\n[ \t]+/g, '\n')
    .trim();
}

/**
 * Validates Employer Reference Call Outcome / Call Notes:
 * rejects empty, whitespace-only, numeric-only, punctuation-only, short (<10 meaningful chars),
 * repetitive meaningless input (`aaaaaaaaaaaa`, `testtesttest`, `ok ok ok`), or >500 chars,
 * while accepting genuine telephone verification notes containing dates, names, and numbers.
 */
export function validateEmployerReferenceCallNotes(rawNotes: string): string | null {
  const normalized = normalizeEmployerReferenceCallNotes(rawNotes);
  if (!normalized) {
    return 'Employer Reference Call Notes are required — please enter meaningful employer reference verification notes.';
  }

  if (normalized.length > EMPLOYER_REFERENCE_CALL_NOTES_MAX_LENGTH) {
    return `Employer Reference Call Notes cannot exceed ${EMPLOYER_REFERENCE_CALL_NOTES_MAX_LENGTH} characters.`;
  }

  const singleLine = normalized.replace(/\s+/g, ' ');
  const letters = singleLine.match(/\p{L}/gu) ?? [];

  if (letters.length === 0) {
    return 'Please enter meaningful employer reference verification notes. Numeric-only or repetitive content is not allowed.';
  }

  const collapsedNoSpace = singleLine.replace(/\s+/g, '');
  const uniqueChars = new Set(collapsedNoSpace.toLowerCase());
  const alphaWords = singleLine.toLowerCase().match(/\p{L}+/gu) ?? [];
  const uniqueAlphaWords = new Set(alphaWords);

  const hasRepeatedCharSpam =
    /(\p{L})\1{3,}/u.test(singleLine) ||
    /([^\p{L}\p{N}\s])\1{3,}/u.test(singleLine) ||
    /(\d)\1{4,}/.test(singleLine);

  const hasSingleWordRepeat =
    alphaWords.length === 1 && /^(\p{L}{2,12})\1{1,}$/u.test(alphaWords[0]);

  const hasRepeatedSubsequenceSpam =
    /(\p{L}{2,12})\1{2,}/iu.test(singleLine) ||
    (alphaWords.length >= 2 && uniqueAlphaWords.size === 1) ||
    (alphaWords.length >= 4 && uniqueAlphaWords.size <= 2);

  if (
    hasRepeatedCharSpam ||
    hasSingleWordRepeat ||
    hasRepeatedSubsequenceSpam ||
    (collapsedNoSpace.length >= 5 && uniqueChars.size <= 2)
  ) {
    return 'Please enter meaningful employer reference verification notes. Numeric-only or repetitive content is not allowed.';
  }

  const hasMultiLetterWord = alphaWords.some((w) => w.length >= 2);
  const meaningfulAlnum = singleLine.replace(/[^\p{L}\p{N}]/gu, '');
  if (
    singleLine.length < EMPLOYER_REFERENCE_CALL_NOTES_MIN_LENGTH ||
    meaningfulAlnum.length < EMPLOYER_REFERENCE_CALL_NOTES_MIN_LENGTH ||
    letters.length < 4 ||
    !hasMultiLetterWord
  ) {
    return `Please enter meaningful employer reference verification notes with at least ${EMPLOYER_REFERENCE_CALL_NOTES_MIN_LENGTH} meaningful characters.`;
  }

  const digitCount = (singleLine.match(/\d/g) ?? []).length;
  if (digitCount >= 8 && digitCount >= letters.length * 2) {
    return 'Please enter meaningful employer reference verification notes. Numeric-only or repetitive content is not allowed.';
  }

  return null;
}

export const POLICE_CERTIFICATE_REF_MIN_LENGTH = 4;
export const POLICE_CERTIFICATE_REF_MAX_LENGTH = 40;

/**
 * Normalizes a Police Clearance Certificate reference number by trimming
 * leading/trailing whitespace and collapsing internal whitespace to single spaces.
 */
export function normalizePoliceClearanceReferenceNumber(rawRef: string): string {
  return rawRef.trim().replace(/\s+/g, ' ');
}

/**
 * Validates Police Clearance / Criminal Declaration Certificate Reference Number:
 * - Required, 4–40 characters (bounded to accommodate standard station/PCC IDs while
 *   blocking gibberish; backend `DocumentDetailsDto` defines `documentNumber` as string
 *   without explicit maxLength or regex).
 * - Rejects empty/whitespace, >40 chars, masked placeholders (`XXXX`, `*`), consecutive
 *   separators or >2 space-separated tokens, punctuation-only, repeated character spam
 *   (`1111`, `aaaa`), and repetitive sequence spam (`657657657`, `abcabcabc`).
 * - Allows legitimate alphanumeric and numeric certificate references with `-` or `/`.
 */
export function validatePoliceClearanceReferenceNumber(rawRef: string): string | null {
  const normalized = normalizePoliceClearanceReferenceNumber(rawRef);
  if (!normalized) {
    return 'Police Clearance / Certificate Reference Number is required.';
  }

  if (normalized.length > POLICE_CERTIFICATE_REF_MAX_LENGTH) {
    return `Certificate Reference Number cannot exceed ${POLICE_CERTIFICATE_REF_MAX_LENGTH} characters.`;
  }

  if (normalized.length < POLICE_CERTIFICATE_REF_MIN_LENGTH) {
    return `Certificate Reference Number must be at least ${POLICE_CERTIFICATE_REF_MIN_LENGTH} characters.`;
  }

  if (normalized.toUpperCase().includes('XXXX') || normalized.includes('*')) {
    return 'Please enter the actual certificate reference number rather than a masked placeholder.';
  }

  if (
    !/^[A-Za-z0-9]+(?:[-/\s][A-Za-z0-9]+)*$/.test(normalized) ||
    normalized.split(/\s+/).length > 3
  ) {
    return 'Please enter a valid alphanumeric certificate reference number (letters, numbers, hyphens, or slashes only).';
  }

  const collapsedAlnum = normalized.replace(/[^A-Za-z0-9]/g, '');
  if (collapsedAlnum.length < POLICE_CERTIFICATE_REF_MIN_LENGTH) {
    return `Certificate Reference Number must contain at least ${POLICE_CERTIFICATE_REF_MIN_LENGTH} letters or digits.`;
  }

  const uniqueAlnum = new Set(collapsedAlnum.toLowerCase());
  const hasRepeatedCharSpam = /([A-Za-z1-9])\1{3,}|0{5,}/.test(collapsedAlnum);
  const hasRepeatedPatternSpam =
    /([A-Za-z0-9]{2,6})\1{2,}/i.test(collapsedAlnum) ||
    /([A-Za-z0-9]{3,6}).*\1.*\1/i.test(collapsedAlnum);

  if (
    uniqueAlnum.size <= 1 ||
    (collapsedAlnum.length >= 6 && uniqueAlnum.size <= 2) ||
    hasRepeatedCharSpam ||
    hasRepeatedPatternSpam
  ) {
    return 'Please enter a valid certificate reference number without repeated characters or repetitive patterns.';
  }

  return null;
}

