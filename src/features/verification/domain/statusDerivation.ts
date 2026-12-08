import { isTerminalRejectionCode, VerificationCheck } from './types';
import {
  hasPendingReVerification,
  hasPostRecheckSubmission,
  hasPriorReVerification,
} from './recheckHelper';

export type CanonicalVerificationStatus =
  | 'PENDING_REVIEW'
  | 'IN_REVIEW'
  | 'RECHECK_DUE'
  | 'REJECTED'
  | 'APPROVED'
  | 'ACTION_REQUIRED';

export type WorkerApplicationLifecycleStatus = CanonicalVerificationStatus | 'UNSUBMITTED';

export type DocumentReverificationLifecycleStatus =
  | 'NONE'
  | 'REQUESTED'
  | 'UPLOADED'
  | 'UNDER_REVIEW'
  | 'APPROVED'
  | 'REJECTED';

export interface DocumentReverificationSummary {
  status: DocumentReverificationLifecycleStatus;
  checkTypes: string[];
  hasActiveReverification: boolean;
}

/**
 * True only when the worker has already completed verification sign-off AND commercial activation,
 * without any application-level rejection, suspension, blacklist, or explicit worker-level recheck override.
 */
export function hasConfirmedActiveApprovalLifecycle(params: {
  activatedAt?: string | null;
  signedOffAt?: string | null;
  applicationStatus?: string | null;
  workerStatus?: string | null;
  onboardingStatus?: string | null;
  level?: string | null;
  workerVerificationStatus?: string | null;
  hasTerminalRejection?: boolean;
  isSuspendedOrBlacklisted?: boolean;
}): boolean {
  if (params.hasTerminalRejection || params.isSuspendedOrBlacklisted) return false;
  const appStatus = String(params.applicationStatus || '').trim().toUpperCase();
  const workerStatus = String(params.workerStatus || '').trim().toUpperCase();
  const onboardingStatus = String(params.onboardingStatus || '').trim().toUpperCase();
  const level = String(params.level || '').trim().toUpperCase();
  const verifStatus = String(params.workerVerificationStatus || '').trim().toUpperCase();

  if (
    appStatus === 'REJECTED' ||
    workerStatus === 'REJECTED' ||
    onboardingStatus === 'REJECTED' ||
    level === 'REJECTED' ||
    verifStatus === 'REJECTED' ||
    onboardingStatus === 'DRAFT' ||
    appStatus === 'DRAFT' ||
    appStatus === 'UNDER_REVIEW' ||
    appStatus === 'SUBMITTED' ||
    appStatus === 'ACTION_REQUIRED' ||
    appStatus === 'CORRECTIONS_REQUIRED' ||
    appStatus === 'RECHECK_DUE' ||
    level === 'RECHECK_DUE' ||
    verifStatus === 'RECHECK_DUE'
  ) {
    return false;
  }

  return Boolean(
    params.activatedAt &&
    (appStatus === 'ACTIVE' || workerStatus === 'ACTIVE') &&
    (Boolean(params.signedOffAt) ||
      appStatus === 'ACTIVE' ||
      workerStatus === 'ACTIVE')
  );
}

/** Derives individual check/document re-verification status separately from worker lifecycle. */
export function deriveDocumentReverificationSummary(
  checks: ReadonlyArray<VerificationCheck | Record<string, unknown>>
): DocumentReverificationSummary {
  const affectedTypes = new Set<string>();
  let resolved: DocumentReverificationLifecycleStatus = 'NONE';
  const priority: Record<DocumentReverificationLifecycleStatus, number> = {
    NONE: 0,
    APPROVED: 1,
    REQUESTED: 2,
    UPLOADED: 3,
    UNDER_REVIEW: 4,
    REJECTED: 5,
  };

  for (const item of checks) {
    if (!item || typeof item !== 'object') continue;
    const raw = item as Record<string, unknown>;
    const status = String(raw.status || '').toUpperCase();
    const typed = item as VerificationCheck;
    const rawType = raw.checkType || raw.type;
    const priorRecheck = hasPriorReVerification(typed);
    const pendingRecheck = isRecheckCheck(raw) || hasPendingReVerification(typed);
    const postRecheckSub = priorRecheck && hasPostRecheckSubmission(typed);

    let next: DocumentReverificationLifecycleStatus = 'NONE';
    if (status === 'REJECTED' && !isTerminalRejectedCheck(raw) && priorRecheck) {
      next = 'REJECTED';
    } else if (status === 'IN_REVIEW' && postRecheckSub) {
      next = 'UNDER_REVIEW';
    } else if (status === 'SUBMITTED' && priorRecheck) {
      next = 'UPLOADED';
    } else if (pendingRecheck) {
      next = 'REQUESTED';
    } else if (status === 'APPROVED' && priorRecheck) {
      next = 'APPROVED';
    }

    if (next !== 'NONE') {
      const isOpen = next !== 'APPROVED';
      if (isOpen && rawType) {
        affectedTypes.add(String(rawType).trim().toUpperCase());
      }
      if (priority[next] > priority[resolved]) {
        resolved = next;
      }
    }
  }

  return {
    status: resolved,
    checkTypes: Array.from(affectedTypes),
    hasActiveReverification:
      resolved === 'REQUESTED' ||
      resolved === 'UPLOADED' ||
      resolved === 'UNDER_REVIEW' ||
      resolved === 'REJECTED',
  };
}

export function dedupeChecksById<T extends Record<string, unknown>>(items: T[]): T[] {
  const seenIds = new Set<string>();
  return items.filter((item) => {
    const nestedCheck = item.check as Record<string, unknown> | undefined;
    const rawId = item.checkId ?? nestedCheck?.id;
    const cid = rawId ? String(rawId) : '';
    if (!cid) return true;
    if (seenIds.has(cid)) return false;
    seenIds.add(cid);
    return true;
  });
}

export function groupChecksByWorkerId<T extends Record<string, unknown>>(items: T[]): Map<string, T[]> {
  const map = new Map<string, T[]>();
  for (const item of dedupeChecksById(items)) {
    const worker = (item.worker || item.workerProfile || item.applicant) as Record<string, unknown> | undefined;
    const rawWorkerId = item.workerId || worker?.id || item.userId || item.id;
    const workerId = rawWorkerId ? String(rawWorkerId) : '';
    if (!workerId) continue;
    const existing = map.get(workerId);
    if (existing) {
      existing.push(item);
    } else {
      map.set(workerId, [item]);
    }
  }
  return map;
}

export interface ApplicationStatusContext {
  rawChecks?: Array<Record<string, unknown>>;
  checksMap?: Record<
    string,
    {
      status?: string;
      isRecheck?: boolean;
      recheck?: boolean;
      pendingRecheck?: boolean;
      rejectionCode?: string;
      rejectionCategory?: string;
      terminal?: boolean;
      type?: string;
      checkType?: string;
      required?: boolean;
      documents?: Array<{ reviewable?: boolean; availability?: string; status?: string }>;
    }
  >;
  worker?: {
    verificationLevel?: string | null;
    applicationStatus?: string | null;
    signedOffAt?: string | null;
    activatedAt?: string | null;
    isFullyVerified?: boolean | null;
  } | null;
  level?: string | null;
  signedOffAt?: string | null;
  activatedAt?: string | null;
  applicationStatus?: string | null;
  isFullyVerified?: boolean | null;
}

function isTerminalRejectedCheck(c: Record<string, unknown>): boolean {
  const s = String(c.status || '').toUpperCase();
  return (
    s === 'REJECTED' &&
    (c.terminal === true || isTerminalRejectionCode((c.rejectionCode || c.rejectionCategory) as string | undefined))
  );
}

function isNonTerminalActionCheck(c: Record<string, unknown>): boolean {
  const s = String(c.status || '').toUpperCase();
  return (
    (s === 'REJECTED' &&
      c.terminal !== true &&
      !isTerminalRejectionCode((c.rejectionCode || c.rejectionCategory) as string | undefined)) ||
    s === 'CORRECTIONS_REQUIRED' ||
    s === 'ACTION_REQUIRED' ||
    s === 'CHANGES_REQUESTED'
  );
}

function isIncompleteRequiredCheck(c: Record<string, unknown>): boolean {
  const applicability = String(c.applicability || '').toUpperCase();
  if (c.required === false || applicability === 'NOT_APPLICABLE' || applicability === 'OPTIONAL') {
    return false;
  }
  const s = String(c.status || '').toUpperCase();
  return s !== '' && s !== 'APPROVED' && s !== 'PASSED' && s !== 'NOT_APPLICABLE';
}

export function isRecheckCheck(c: Record<string, unknown>): boolean {
  const s = String(c.status || '').toUpperCase();
  if (
    s === 'APPROVED' ||
    s === 'REJECTED' ||
    s === 'NOT_APPLICABLE' ||
    s === 'ACTION_REQUIRED' ||
    s === 'CORRECTIONS_REQUIRED'
  ) {
    return false;
  }
  if (s === 'RECHECK_DUE') {
    return !hasPostRecheckSubmission(c as unknown as VerificationCheck);
  }
  if (c.isRecheck === true || c.recheck === true || c.pendingRecheck === true) return true;
  if (String(c.checkType || c.type || '').toUpperCase().includes('RECHECK')) return true;
  if (Array.isArray(c.history)) {
    return hasPendingReVerification(c as unknown as VerificationCheck);
  }
  return false;
}

/**
 * Single Canonical Application-Level Status Derivation Function.
 *
 * Rules:
 * 1. REJECTED: Any terminal rejection (terminal flag true, or terminal code like CRIMINAL_RECORD_DISQUALIFIED,
 *    or applicationStatus === 'REJECTED').
 * 2. APPROVED: Authoritative sign-off confirmed by signedOffAt, activatedAt, or applicationStatus === 'ACTIVE'
 *    (or verificationLevel === 'APPROVED' / 'LEVEL_3' when not UNDER_REVIEW).
 *    Note: verificationLevel === 'VERIFIED' or isFullyVerified === true alone ONLY indicates KYC checks passed;
 *    it does NOT indicate final supervisor sign-off!
 * 3. RECHECK_DUE: Explicit recheck flag, expired check due, or RECHECK_DUE check status.
 * 4. ACTION_REQUIRED: Non-terminal rejection (corrections required, blurry image, re-upload needed).
 * 5. IN_REVIEW:
 *    - Any check in IN_REVIEW or IN_PROGRESS.
 *    - OR applicationStatus === 'UNDER_REVIEW'.
 *    - OR KYC checks verified / fully verified (isFullyVerified === true, verificationLevel === 'VERIFIED')
 *      awaiting final supervisor sign-off (e.g. Kabir).
 *    - OR all retrieved checks (>= 4 checks) are APPROVED but awaiting final sign-off.
 *    - OR level === 'IN_REVIEW'.
 * 6. PENDING_REVIEW:
 *    - Any check in SUBMITTED, PENDING, PENDING_REVIEW, NOT_SUBMITTED.
 *    - Default fallback when application is awaiting initial review.
 */
export function deriveCanonicalApplicationStatus(ctx: ApplicationStatusContext): CanonicalVerificationStatus {
  const rawChecks = ctx.rawChecks || [];
  const checksMap = ctx.checksMap || {};
  const worker = ctx.worker;

  const rawSignedOffAt = ctx.signedOffAt || worker?.signedOffAt || rawChecks.find((c) => c.signedOffAt)?.signedOffAt;
  const rawActivatedAt = ctx.activatedAt || worker?.activatedAt || rawChecks.find((c) => c.activatedAt)?.activatedAt;
  const rawAppStatus = ctx.applicationStatus || worker?.applicationStatus || rawChecks.find((c) => c.applicationStatus)?.applicationStatus;
  const derivedAppStatus = rawAppStatus ? String(rawAppStatus).toUpperCase() : undefined;
  const derivedSignedOffAt = rawSignedOffAt ? String(rawSignedOffAt).trim() : undefined;
  const derivedActivatedAt = rawActivatedAt ? String(rawActivatedAt).trim() : undefined;

  const upperLevel = ctx.level
    ? ctx.level.toUpperCase()
    : (worker?.verificationLevel ? worker.verificationLevel.toUpperCase() : '');

  const isFullyVerified = ctx.isFullyVerified ?? worker?.isFullyVerified;

  const allChecks: Array<Record<string, unknown>> = [
    ...rawChecks,
    ...(Object.values(checksMap) as Array<Record<string, unknown>>),
  ];

  // 1. Terminal Rejection
  const hasTerminalRejection =
    allChecks.some(isTerminalRejectedCheck) ||
    upperLevel === 'REJECTED' ||
    derivedAppStatus === 'REJECTED';

  if (hasTerminalRejection) {
    return 'REJECTED';
  }

  // Already-approved & commercially activated workers keep their ACTIVE / APPROVED lifecycle
  // while individual document re-verification requests advance independently.
  const isPostApprovalActive = hasConfirmedActiveApprovalLifecycle({
    activatedAt: derivedActivatedAt,
    signedOffAt: derivedSignedOffAt,
    applicationStatus: derivedAppStatus,
    level: upperLevel,
    hasTerminalRejection,
  });

  // 2. Non-Terminal Rejection / Corrections Required (takes precedence over stale sign-off and pending rechecks)
  const hasNonTerminalRejection =
    allChecks.some(isNonTerminalActionCheck) ||
    derivedAppStatus === 'ACTION_REQUIRED' ||
    derivedAppStatus === 'CORRECTIONS_REQUIRED';

  if (hasNonTerminalRejection && !isPostApprovalActive) {
    return 'ACTION_REQUIRED';
  }

  // 3. Re-Check Due (takes precedence over stale sign-off/VERIFIED/ACTIVE markers)
  const hasRecheck =
    allChecks.some(isRecheckCheck) ||
    upperLevel === 'RECHECK_DUE' ||
    derivedAppStatus === 'RECHECK_DUE';

  if (hasRecheck && !isPostApprovalActive) {
    return 'RECHECK_DUE';
  }

  // 4. Authoritative Final Sign-Off / Approval
  // Only treat worker as APPROVED when backend confirms final sign-off / activation
  // and no current rejection or recheck state overrides it.
  // Note: applicationStatus === 'UNDER_REVIEW', 'SUBMITTED', 'ACTION_REQUIRED' prevents premature approval.
  const isUnderReviewOrSubmitted =
    derivedAppStatus === 'UNDER_REVIEW' ||
    derivedAppStatus === 'SUBMITTED' ||
    derivedAppStatus === 'ACTION_REQUIRED' ||
    derivedAppStatus === 'DRAFT';

  const hasExplicitFinalSignOff =
    isPostApprovalActive ||
    Boolean(derivedSignedOffAt) ||
    Boolean(derivedActivatedAt) ||
    derivedAppStatus === 'ACTIVE' ||
    derivedAppStatus === 'VERIFIED';

  if (hasExplicitFinalSignOff && (!isUnderReviewOrSubmitted || Boolean(derivedSignedOffAt) || Boolean(derivedActivatedAt))) {
    return 'APPROVED';
  }
  if (!isUnderReviewOrSubmitted && (upperLevel === 'APPROVED' || upperLevel === 'LEVEL_3')) {
    return 'APPROVED';
  }

  // 5. In Review (including applications awaiting supervisor sign-off like Kabir)
  const hasInReviewCheck =
    rawChecks.some((c) => {
      const s = String(c.status || '').toUpperCase();
      return s === 'IN_REVIEW' || s === 'IN_PROGRESS';
    }) ||
    Object.values(checksMap).some((c) => c.status === 'IN_REVIEW');

  const applicableRawChecks = rawChecks.filter((c) => {
    const applicability = String(c.applicability || '').toUpperCase();
    const s = String(c.status || '').toUpperCase();
    return applicability !== 'NOT_APPLICABLE' && s !== 'NOT_APPLICABLE';
  });
  const allRetrievedChecksApproved =
    applicableRawChecks.length > 0 &&
    applicableRawChecks.every((c) => String(c.status || '').toUpperCase() === 'APPROVED');

  const hasApprovedCheck =
    rawChecks.some((c) => String(c.status || '').toUpperCase() === 'APPROVED') ||
    Object.values(checksMap).some((c) => c.status === 'APPROVED');

  const hasAnyChecks = allChecks.length > 0;
  const isAwaitingFinalSignOff =
    upperLevel === 'VERIFIED' ||
    isFullyVerified === true ||
    (allRetrievedChecksApproved && rawChecks.length >= 4) ||
    (derivedAppStatus === 'UNDER_REVIEW' && (allRetrievedChecksApproved || hasApprovedCheck));

  // Do not mark a newly submitted worker as IN_REVIEW solely because the backend assigns
  // level = 'IN_PROGRESS' / applicationStatus = 'UNDER_REVIEW' before any check review starts.
  const hasStartedReview =
    hasInReviewCheck ||
    upperLevel === 'IN_REVIEW' ||
    isAwaitingFinalSignOff ||
    (!hasAnyChecks && (upperLevel === 'IN_PROGRESS' || derivedAppStatus === 'UNDER_REVIEW'));

  if (hasStartedReview) {
    return 'IN_REVIEW';
  }

  // 6. Pending Review
  const hasSubmitted =
    rawChecks.some((c) => {
      const s = String(c.status || '').toUpperCase();
      return s === 'SUBMITTED' || s === 'PENDING' || s === 'PENDING_REVIEW' || s === 'NOT_SUBMITTED';
    }) ||
    Object.values(checksMap).some((c) => c.status === 'SUBMITTED' || c.status === 'PENDING');

  if (hasSubmitted || derivedAppStatus === 'SUBMITTED' || derivedAppStatus === 'PENDING') {
    return 'PENDING_REVIEW';
  }

  return 'PENDING_REVIEW';
}

/**
 * Canonical worker lifecycle derivation shared across Dashboard, Verification Queue,
 * and Workers Management. When the verification queue ledger is available
 * (`queueHasData === true`), profiles with zero queue checks and no sign-off or
 * review progression (e.g., incomplete/unsubmitted registrations) return
 * 'UNSUBMITTED' instead of 'PENDING_REVIEW'.
 */
export function deriveWorkerLifecycleStatus(
  ctx: ApplicationStatusContext & { queueHasData?: boolean }
): WorkerApplicationLifecycleStatus {
  const rawChecks = ctx.rawChecks || [];
  const checksMap = ctx.checksMap || {};
  const rawAppStatus = ctx.applicationStatus ?? ctx.worker?.applicationStatus ?? rawChecks.find((c) => c.applicationStatus)?.applicationStatus;
  const appStatusUpper = rawAppStatus ? String(rawAppStatus).toUpperCase() : '';
  const levelUpper = (ctx.level || ctx.worker?.verificationLevel || '').toUpperCase();
  const hasSignOff = Boolean(
    ctx.signedOffAt ||
    ctx.worker?.signedOffAt ||
    ctx.activatedAt ||
    ctx.worker?.activatedAt ||
    rawChecks.find((c) => c.signedOffAt || c.activatedAt)
  );

  if (
    ctx.queueHasData &&
    rawChecks.length === 0 &&
    Object.keys(checksMap).length === 0 &&
    !hasSignOff &&
    (appStatusUpper === 'SUBMITTED' || appStatusUpper === 'DRAFT' || appStatusUpper === '') &&
    levelUpper !== 'VERIFIED' &&
    levelUpper !== 'APPROVED' &&
    levelUpper !== 'LEVEL_3' &&
    levelUpper !== 'IN_REVIEW' &&
    levelUpper !== 'IN_PROGRESS' &&
    levelUpper !== 'REJECTED' &&
    levelUpper !== 'RECHECK_DUE'
  ) {
    return 'UNSUBMITTED';
  }

  return deriveCanonicalApplicationStatus(ctx);
}

export interface WorkerDisplayInput {
  status?: string | null;
  accountStatus?: string | null;
  verificationStatus?: string | null;
  onboardingStatus?: string | null;
  applicationStatus?: string | null;
  verificationLevel?: string | null;
  level?: string | null;
  isFullyVerified?: boolean | null;
  signedOffAt?: string | null;
  activatedAt?: string | null;
  matchingEligible?: boolean | null;
  canonicalStatus?: WorkerApplicationLifecycleStatus;
  blacklistInfo?: { at?: string; reason?: string; byUserId?: string | null } | null;
  blacklist?: unknown;
}

export interface DossierDisplayInput {
  status?: string | null;
  applicationStatus?: string | null;
  accountStatus?: string | null;
  level?: string | null;
  signedOffAt?: string | null;
  activatedAt?: string | null;
  checks?: ApplicationStatusContext['checksMap'];
}

export interface WorkerDisplayState {
  canonicalStatus: WorkerApplicationLifecycleStatus;
  isRejected: boolean;
  hasActionRequired: boolean;
  isRecheckDue: boolean;
  isSuspendedOrBlacklisted: boolean;
  hasIncompleteMandatoryChecks: boolean;
  isSignedOff: boolean;
  isOnboarded: boolean;
  isAccountActive: boolean;
  isMatchingEligible: boolean;
  currentAppStatus: string;
  headerStatus: string;
  verificationBadgeStatus: 'VERIFIED' | 'IN_REVIEW' | 'RECHECK_DUE' | 'REJECTED' | 'PENDING';
  isVerificationVerified: boolean;
  effectiveSignedOffAt: string | null;
  effectiveActivatedAt: string | null;
  documentReverificationStatus: DocumentReverificationLifecycleStatus;
  documentReverificationCheckTypes: string[];
  hasActiveDocumentReverification: boolean;
}

/**
 * Single source of truth for displaying worker verification, final sign-off,
 * activation, account status, and matching eligibility across the Roster,
 * Worker Profile header, and Final Worker Approval tab.
 */
export function deriveWorkerDisplayState(input: {
  worker: WorkerDisplayInput;
  dossier?: DossierDisplayInput | null;
  checksMap?: ApplicationStatusContext['checksMap'];
  rawChecks?: Array<Record<string, unknown>>;
}): WorkerDisplayState {
  const { worker, dossier, checksMap, rawChecks } = input;
  const effectiveChecksMap = checksMap ?? dossier?.checks;
  const allChecks: Array<Record<string, unknown>> = [
    ...(rawChecks || []),
    ...(Object.values(effectiveChecksMap || {}) as Array<Record<string, unknown>>),
  ];

  const workerVerifStatus = (worker.verificationStatus || '').toUpperCase();
  const workerAppStatus = (worker.applicationStatus || '').toUpperCase();
  const dossierAppStatus = (dossier?.applicationStatus || '').toUpperCase();
  const workerOnboardingStatus = (worker.onboardingStatus || '').toUpperCase();
  const workerStatus = (worker.status || '').toUpperCase();
  const accountStatus = (worker.accountStatus || '').toUpperCase();
  const dossierAccountStatus = (dossier?.accountStatus || '').toUpperCase();
  const dossierLevelUpper = (dossier?.level || '').toUpperCase();
  const workerLevelUpper = (worker.verificationLevel || worker.level || '').toUpperCase();
  const dossierStatusUpper = (dossier?.status || '').toUpperCase();

  const terminalCheck = allChecks.some(isTerminalRejectedCheck);
  const nonTerminalCheck = allChecks.some(isNonTerminalActionCheck);
  const recheckCheck = allChecks.some(isRecheckCheck);
  const hasIncompleteMandatoryChecks = allChecks.some(isIncompleteRequiredCheck);

  const isTerminalRejected = Boolean(
    workerAppStatus === 'REJECTED' ||
    dossierAppStatus === 'REJECTED' ||
    workerVerifStatus === 'REJECTED' ||
    workerOnboardingStatus === 'REJECTED' ||
    workerStatus === 'REJECTED' ||
    dossierStatusUpper === 'REJECTED' ||
    dossierLevelUpper === 'REJECTED' ||
    workerLevelUpper === 'REJECTED' ||
    terminalCheck
  );

  // Authoritative timestamps are cleared for rejected workers; retained as historical
  // audit timestamps for restricted (SUSPENDED / BLACKLISTED) accounts without conferring active status.
  const effectiveSignedOffAt = isTerminalRejected
    ? null
    : (dossier?.signedOffAt || worker.signedOffAt || null);
  const effectiveActivatedAt = isTerminalRejected
    ? null
    : (dossier?.activatedAt || worker.activatedAt || null);

  const hasVerifiedOrActiveTimestamp = Boolean(effectiveSignedOffAt) || Boolean(effectiveActivatedAt);
  const effectiveAppStatus =
    dossierAppStatus === 'ACTIVE' || workerAppStatus === 'ACTIVE'
      ? 'ACTIVE'
      : dossierAppStatus === 'VERIFIED' || workerAppStatus === 'VERIFIED'
        ? 'VERIFIED'
        : dossierAppStatus || workerAppStatus;

  const isBlacklisted = Boolean(
    workerStatus === 'BLACKLISTED' ||
    accountStatus === 'BLACKLISTED' ||
    dossierAccountStatus === 'BLACKLISTED' ||
    worker.blacklistInfo ||
    worker.blacklist
  );
  const isSuspended =
    !isBlacklisted &&
    (workerStatus === 'SUSPENDED' || accountStatus === 'SUSPENDED' || dossierAccountStatus === 'SUSPENDED');
  const isSuspendedOrBlacklisted = isBlacklisted || isSuspended;

  // Preserve distinction: checks passing / VERIFIED verificationLevel alone (without sign-off
  // or ACTIVE + matchingEligible) stays IN_REVIEW, never APPROVED or ACTIVE.
  const isLegacyActiveVerified =
    !isTerminalRejected &&
    !isSuspendedOrBlacklisted &&
    !effectiveAppStatus &&
    workerStatus === 'ACTIVE' &&
    worker.isFullyVerified === true &&
    workerVerifStatus === 'VERIFIED' &&
    worker.matchingEligible === true;

  const resolvedLevel =
    dossier?.level ||
    worker.verificationLevel ||
    worker.level ||
    (workerVerifStatus === 'IN_REVIEW' ||
      workerVerifStatus === 'RECHECK_DUE' ||
      workerVerifStatus === 'REJECTED'
      ? workerVerifStatus
      : undefined);

  const hasPreEnrichedNonApprovedStatus =
    !dossier &&
    allChecks.length === 0 &&
    (worker.canonicalStatus === 'RECHECK_DUE' ||
      worker.canonicalStatus === 'REJECTED' ||
      worker.canonicalStatus === 'ACTION_REQUIRED');

  const derivedCanonical =
    worker.canonicalStatus && (hasPreEnrichedNonApprovedStatus || (!hasVerifiedOrActiveTimestamp && !dossier && allChecks.length === 0))
      ? worker.canonicalStatus
      : deriveWorkerLifecycleStatus({
        rawChecks,
        checksMap: effectiveChecksMap,
        worker: {
          verificationLevel: worker.verificationLevel || worker.level,
          applicationStatus:
            hasVerifiedOrActiveTimestamp && effectiveAppStatus === 'UNDER_REVIEW'
              ? undefined
              : effectiveAppStatus || undefined,
          signedOffAt: effectiveSignedOffAt,
          activatedAt: effectiveActivatedAt,
          isFullyVerified: worker.isFullyVerified,
        },
        level: resolvedLevel,
        signedOffAt: effectiveSignedOffAt,
        activatedAt: effectiveActivatedAt,
        applicationStatus:
          hasVerifiedOrActiveTimestamp && effectiveAppStatus === 'UNDER_REVIEW'
            ? undefined
            : effectiveAppStatus || undefined,
        isFullyVerified: worker.isFullyVerified,
      });

  const canonicalStatus: WorkerApplicationLifecycleStatus =
    isTerminalRejected
      ? 'REJECTED'
      : isLegacyActiveVerified
        ? 'APPROVED'
        : derivedCanonical;

  const hasConfirmedActiveLifecycle = hasConfirmedActiveApprovalLifecycle({
    activatedAt: effectiveActivatedAt,
    signedOffAt: effectiveSignedOffAt,
    applicationStatus: effectiveAppStatus,
    workerStatus,
    onboardingStatus: workerOnboardingStatus,
    level: dossierLevelUpper || workerLevelUpper,
    workerVerificationStatus: workerVerifStatus,
    hasTerminalRejection: isTerminalRejected,
    isSuspendedOrBlacklisted,
  });

  const docReverification = deriveDocumentReverificationSummary(allChecks);

  const isRejected = canonicalStatus === 'REJECTED';
  const hasActionRequired =
    !isRejected &&
    !hasConfirmedActiveLifecycle &&
    (canonicalStatus === 'ACTION_REQUIRED' ||
      effectiveAppStatus === 'ACTION_REQUIRED' ||
      effectiveAppStatus === 'CORRECTIONS_REQUIRED' ||
      nonTerminalCheck);
  const isRecheckDue =
    !isRejected &&
    !hasActionRequired &&
    !hasConfirmedActiveLifecycle &&
    (canonicalStatus === 'RECHECK_DUE' ||
      effectiveAppStatus === 'RECHECK_DUE' ||
      dossierLevelUpper === 'RECHECK_DUE' ||
      workerLevelUpper === 'RECHECK_DUE' ||
      workerVerifStatus === 'RECHECK_DUE' ||
      recheckCheck);

  const hasSignedOffEvidence =
    hasConfirmedActiveLifecycle ||
    Boolean(effectiveSignedOffAt) ||
    Boolean(effectiveActivatedAt) ||
    effectiveAppStatus === 'VERIFIED' ||
    effectiveAppStatus === 'ACTIVE' ||
    isLegacyActiveVerified;

  // Stale sign-off / VERIFIED / ACTIVE markers never confer active sign-off or onboarding
  // when the worker is rejected, requires corrections, has re-check due, or is restricted.
  const isSignedOff =
    !isRejected &&
    !hasActionRequired &&
    !isRecheckDue &&
    !isSuspendedOrBlacklisted &&
    hasSignedOffEvidence;

  // Activation requires valid sign-off, no restriction/recheck/rejection, plus confirmed activation.
  const isOnboarded =
    !isRejected &&
    !hasActionRequired &&
    !isRecheckDue &&
    !isSuspendedOrBlacklisted &&
    isSignedOff &&
    (
      hasConfirmedActiveLifecycle ||
      ((effectiveAppStatus === 'ACTIVE' || workerStatus === 'ACTIVE') && Boolean(effectiveActivatedAt)) ||
      isLegacyActiveVerified
    );

  const isAccountActive = !isRejected && !isSuspendedOrBlacklisted && isOnboarded;

  const isMatchingEligible =
    !isRejected &&
    !hasActionRequired &&
    !isRecheckDue &&
    !isSuspendedOrBlacklisted &&
    (isOnboarded || (worker.matchingEligible === true && isSignedOff && workerStatus === 'ACTIVE'));

  const currentAppStatus = isBlacklisted
    ? 'BLACKLISTED'
    : isSuspended
      ? 'SUSPENDED'
      : isRejected
        ? 'REJECTED'
        : hasActionRequired
          ? 'ACTION_REQUIRED'
          : isRecheckDue
            ? 'RECHECK_DUE'
            : isOnboarded
              ? 'ACTIVE'
              : isSignedOff
                ? 'VERIFIED'
                : effectiveAppStatus ||
                (canonicalStatus === 'IN_REVIEW'
                  ? 'UNDER_REVIEW'
                  : workerStatus === 'DRAFT'
                    ? 'DRAFT'
                    : 'SUBMITTED');

  const headerStatus = isBlacklisted
    ? 'BLACKLISTED'
    : isSuspended
      ? 'SUSPENDED'
      : isRejected
        ? 'REJECTED'
        : isOnboarded
          ? 'ACTIVE'
          : isSignedOff
            ? 'VERIFIED'
            : isRecheckDue
              ? 'RECHECK_DUE'
              : hasActionRequired
                ? 'ACTION_REQUIRED'
                : canonicalStatus === 'IN_REVIEW'
                  ? 'UNDER_REVIEW'
                  : effectiveAppStatus === 'DRAFT'
                    ? 'DRAFT'
                    : 'SUBMITTED';

  const isVerificationVerified =
    !isRejected &&
    !hasActionRequired &&
    !isRecheckDue &&
    (isSignedOff || isOnboarded || canonicalStatus === 'APPROVED');

  const verificationBadgeStatus: WorkerDisplayState['verificationBadgeStatus'] = isRejected
    ? 'REJECTED'
    : isRecheckDue
      ? 'RECHECK_DUE'
      : isVerificationVerified
        ? 'VERIFIED'
        : canonicalStatus === 'IN_REVIEW' || hasActionRequired
          ? 'IN_REVIEW'
          : 'PENDING';

  return {
    canonicalStatus,
    isRejected,
    hasActionRequired,
    isRecheckDue,
    isSuspendedOrBlacklisted,
    hasIncompleteMandatoryChecks,
    isSignedOff,
    isOnboarded,
    isAccountActive,
    isMatchingEligible,
    currentAppStatus,
    headerStatus,
    verificationBadgeStatus,
    isVerificationVerified,
    effectiveSignedOffAt,
    effectiveActivatedAt,
    documentReverificationStatus: docReverification.status,
    documentReverificationCheckTypes: docReverification.checkTypes,
    hasActiveDocumentReverification: docReverification.hasActiveReverification,
  };
}
