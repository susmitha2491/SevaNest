import { isTerminalRejectionCode } from './types';

export type CanonicalVerificationStatus =
  | 'PENDING_REVIEW'
  | 'IN_REVIEW'
  | 'RECHECK_DUE'
  | 'REJECTED'
  | 'APPROVED'
  | 'ACTION_REQUIRED';

export type WorkerApplicationLifecycleStatus = CanonicalVerificationStatus | 'UNSUBMITTED';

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

export function isRecheckCheck(c: Record<string, unknown>): boolean {
  const s = String(c.status || '').toUpperCase();
  if (s === 'RECHECK_DUE') return true;
  if (c.isRecheck === true || c.recheck === true || c.pendingRecheck === true) return true;
  if (String(c.checkType || c.type || '').toUpperCase().includes('RECHECK')) return true;
  if (Array.isArray(c.history)) {
    const hasRecheckHistory = (c.history as Array<Record<string, unknown>>).some(
      (ev) => ev && ev.fromStatus === 'APPROVED' && ev.toStatus === 'IN_REVIEW'
    );
    if (hasRecheckHistory) return true;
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

  // 1. Terminal Rejection
  const hasTerminalRejection =
    rawChecks.some(
      (c) =>
        String(c.status || '').toUpperCase() === 'REJECTED' &&
        (c.terminal === true || isTerminalRejectionCode((c.rejectionCode || c.rejectionCategory) as string))
    ) ||
    Object.values(checksMap).some(
      (c) =>
        c.status === 'REJECTED' &&
        (c.terminal === true || isTerminalRejectionCode(c.rejectionCode || c.rejectionCategory))
    ) ||
    upperLevel === 'REJECTED' ||
    derivedAppStatus === 'REJECTED';

  if (hasTerminalRejection) {
    return 'REJECTED';
  }

  // 2. Authoritative Final Sign-Off / Approval
  // Only treat worker as APPROVED when backend confirms final sign-off / activation.
  // Note: applicationStatus === 'UNDER_REVIEW', 'SUBMITTED', 'ACTION_REQUIRED' prevents premature approval.
  const isUnderReviewOrSubmitted =
    derivedAppStatus === 'UNDER_REVIEW' ||
    derivedAppStatus === 'SUBMITTED' ||
    derivedAppStatus === 'ACTION_REQUIRED' ||
    derivedAppStatus === 'DRAFT';

  const hasExplicitFinalSignOff =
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

  // 3. Re-Check Due
  const hasRecheck =
    rawChecks.some(isRecheckCheck) ||
    Object.values(checksMap).some((c) => c.status === 'RECHECK_DUE' || c.isRecheck === true || c.recheck === true || c.pendingRecheck === true) ||
    upperLevel === 'RECHECK_DUE';

  if (hasRecheck) {
    return 'RECHECK_DUE';
  }

  // 4. Non-Terminal Rejection / Corrections Required
  const hasNonTerminalRejection =
    rawChecks.some((c) => {
      const s = String(c.status || '').toUpperCase();
      return (
        (s === 'REJECTED' && c.terminal !== true && !isTerminalRejectionCode((c.rejectionCode || c.rejectionCategory) as string)) ||
        s === 'CORRECTIONS_REQUIRED' ||
        s === 'ACTION_REQUIRED' ||
        s === 'CHANGES_REQUESTED'
      );
    }) ||
    Object.values(checksMap).some(
      (c) =>
        c.status === 'REJECTED' &&
        !c.terminal &&
        !isTerminalRejectionCode(c.rejectionCode || c.rejectionCategory)
    ) ||
    derivedAppStatus === 'ACTION_REQUIRED' ||
    derivedAppStatus === 'CORRECTIONS_REQUIRED';

  if (hasNonTerminalRejection) {
    return 'ACTION_REQUIRED';
  }

  // 5. In Review (including applications awaiting supervisor sign-off like Kabir)
  const hasInReviewCheck =
    rawChecks.some((c) => {
      const s = String(c.status || '').toUpperCase();
      return s === 'IN_REVIEW' || s === 'IN_PROGRESS';
    }) ||
    Object.values(checksMap).some((c) => c.status === 'IN_REVIEW');

  const allRetrievedChecksApproved =
    rawChecks.length > 0 &&
    rawChecks.every((c) => String(c.status || '').toUpperCase() === 'APPROVED');

  const hasApprovedCheck =
    rawChecks.some((c) => String(c.status || '').toUpperCase() === 'APPROVED') ||
    Object.values(checksMap).some((c) => c.status === 'APPROVED');

  const isAwaitingFinalSignOff =
    upperLevel === 'VERIFIED' ||
    isFullyVerified === true ||
    (allRetrievedChecksApproved && rawChecks.length >= 4) ||
    (derivedAppStatus === 'UNDER_REVIEW' && (allRetrievedChecksApproved || hasApprovedCheck));

  if (hasInReviewCheck || upperLevel === 'IN_REVIEW' || isAwaitingFinalSignOff) {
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
