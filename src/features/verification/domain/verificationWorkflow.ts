import {
  VerificationCheckType,
  VerificationCheckStatus,
  VerificationCheck,
  VerificationDocumentMetadata,
} from './types';
import {
  classifyCheckRequirement,
  normalizePolicyCheckType,
  resolveDocumentPolicyCheckType,
  resolveEffectiveRequiredCheckKeys,
} from './kycPolicy';
import { hasPendingReVerification } from './recheckHelper';

export interface VerificationStepDefinition {
  type: VerificationCheckType;
  stepNumber: number;
  title: string;
  shortTitle: string;
  evaluationMethod: 'DOCUMENT_INSPECTION' | 'TELEPHONIC_VETTING' | 'CERTIFICATE_TRACKING';
  isDocumentRequired: boolean;
}

/**
 * Authoritative 5 Operations Checks Review Order according to:
 * - SevaNest PRD Section 9 (Trust, Verification & Safety Framework)
 * - SevaNest Verification Executive Operational Specification Section 4.1 & 4.3
 */
export const VERIFICATION_CHECK_ORDER: VerificationStepDefinition[] = [
  {
    type: 'IDENTITY',
    stepNumber: 1,
    title: 'Identity Proof',
    shortTitle: '1. Identity Proof',
    evaluationMethod: 'DOCUMENT_INSPECTION',
    isDocumentRequired: true,
  },
  {
    type: 'ADDRESS',
    stepNumber: 2,
    title: 'Address Proof',
    shortTitle: '2. Address Proof',
    evaluationMethod: 'DOCUMENT_INSPECTION',
    isDocumentRequired: true,
  },
  {
    type: 'EMERGENCY_CONTACT',
    stepNumber: 3,
    title: 'Emergency Contact',
    shortTitle: '3. Emergency Contact',
    evaluationMethod: 'TELEPHONIC_VETTING',
    isDocumentRequired: false,
  },
  {
    type: 'REFERENCE',
    stepNumber: 4,
    title: 'Employer Reference',
    shortTitle: '4. Employer Reference',
    evaluationMethod: 'TELEPHONIC_VETTING',
    isDocumentRequired: false,
  },
  {
    type: 'POLICE_CLEARANCE',
    stepNumber: 5,
    title: 'Police Certificate',
    shortTitle: '5. Police Certificate',
    evaluationMethod: 'CERTIFICATE_TRACKING',
    isDocumentRequired: false,
  },
];

export interface OrderedCheckState {
  type: VerificationCheckType;
  stepNumber: number;
  order: number;
  title: string;
  shortTitle: string;
  evaluationMethod: 'DOCUMENT_INSPECTION' | 'TELEPHONIC_VETTING' | 'CERTIFICATE_TRACKING';
  isDocumentRequired: boolean;
  check?: VerificationCheck;
  status: VerificationCheckStatus;
  isCompleted: boolean;
  isCurrentActionable: boolean;
  isLocked: boolean;
  prerequisiteStepNumber?: number;
  prerequisiteTitle?: string;
  prerequisiteBlockers: string[];
}

export interface VerificationWorkflowEvaluation {
  orderedSteps: OrderedCheckState[];
  steps: OrderedCheckState[];
  currentActionableType: VerificationCheckType | null;
  currentActionableStepNumber: number | null;
  allMandatoryChecksApproved: boolean;
  allApproved: boolean;
  hasRejectedCheck: boolean;
  hasRecheckDue: boolean;
  approvedCount: number;
  totalChecksCount: number;
  otpPreCheckPassed: boolean;
  isFullyEligibleForVerification: boolean;
  canAcceptApplication: boolean;
}

/**
 * Evaluates the review state across all checks for a given worker dossier.
 *
 * Rules:
 * 1. All reviewable documents and checks are independently accessible in any order (no frontend locking).
 * 2. An individual check is actionable when not yet approved.
 * 3. Full verification eligibility strictly requires all 5 operations checks to be APPROVED and OTP pre-check passed.
 * 4. Final verification sign-off is gated on all mandatory checks being approved.
 */
export function evaluateVerificationWorkflow(
  checks?: Record<VerificationCheckType, VerificationCheck> | null,
  otpPreCheckPassed: boolean = true,
  backendRequiredChecks?: string[] | null
): VerificationWorkflowEvaluation {
  const safeChecks = checks || ({} as Record<VerificationCheckType, VerificationCheck>);

  let firstUnapprovedFound = false;
  let currentActionableType: VerificationCheckType | null = null;
  let currentActionableStepNumber: number | null = null;

  let approvedCount = 0;
  let mandatoryTotalCount = 0;
  let hasRejectedCheck = false;
  let hasRecheckDue = false;

  const orderedSteps: OrderedCheckState[] = [];

  for (let i = 0; i < VERIFICATION_CHECK_ORDER.length; i++) {
    const stepDef = VERIFICATION_CHECK_ORDER[i];
    const check = getCheckForStep(safeChecks, stepDef.type);
    const status: VerificationCheckStatus = check?.status || 'PENDING';
    const reqClass = classifyCheckRequirement(stepDef.type, {
      check,
      backendRequiredChecks,
    });
    const isRequiredStep = reqClass === 'REQUIRED';
    const isCompleted = status === 'APPROVED';

    if (isRequiredStep) {
      mandatoryTotalCount++;
      if (isCompleted) {
        approvedCount++;
      }
    }
    if (status === 'REJECTED') {
      hasRejectedCheck = true;
    }
    if (status === 'RECHECK_DUE') {
      hasRecheckDue = true;
    }

    // Frontend sequential locking is removed. All reviewable documents and checks
    // remain independently accessible and reviewable in any order.
    const isLocked = false;
    let prerequisiteStepNumber: number | undefined = undefined;
    let prerequisiteTitle: string | undefined = undefined;
    const prerequisiteBlockers: string[] = [];

    if (stepDef.type === 'ADDRESS') {
      const idStatus = safeChecks['IDENTITY']?.status;
      if (idStatus !== 'APPROVED') {
        prerequisiteStepNumber = 1;
        prerequisiteTitle = 'Identity Proof';
        prerequisiteBlockers.push('Step 1 (Identity Proof) must be approved first');
      }
    } else if (stepDef.type === 'EMERGENCY_CONTACT') {
      const addrStatus = safeChecks['ADDRESS']?.status;
      if (addrStatus !== 'APPROVED') {
        prerequisiteStepNumber = 2;
        prerequisiteTitle = 'Address Proof';
        prerequisiteBlockers.push('Step 2 (Address Proof) must be approved first');
      }
    } else if (stepDef.type === 'REFERENCE' || (stepDef.type as string) === 'PREVIOUS_EMPLOYMENT') {
      const emergStatus = safeChecks['EMERGENCY_CONTACT']?.status;
      if (emergStatus !== 'APPROVED') {
        prerequisiteStepNumber = 3;
        prerequisiteTitle = 'Emergency Contact';
        prerequisiteBlockers.push('Step 3 (Emergency Contact) must be approved first');
      }
    } else if (stepDef.type === 'POLICE_CLEARANCE' || (stepDef.type as string) === 'POLICE_VERIFICATION') {
      const idStatus = safeChecks['IDENTITY']?.status;
      const addrStatus = safeChecks['ADDRESS']?.status;
      if (idStatus !== 'APPROVED') {
        prerequisiteStepNumber = 1;
        prerequisiteTitle = 'Identity Proof';
        prerequisiteBlockers.push('Step 1 (Identity Proof) must be approved first');
      }
      if (addrStatus !== 'APPROVED') {
        if (!prerequisiteStepNumber) {
          prerequisiteStepNumber = 2;
          prerequisiteTitle = 'Address Proof';
        }
        prerequisiteBlockers.push('Step 2 (Address Proof) must be approved first');
      }
    }

    const isCurrentActionable = isRequiredStep ? !isCompleted : status !== 'APPROVED' && status !== 'NOT_SUBMITTED';
    if (isCurrentActionable && isRequiredStep && !firstUnapprovedFound) {
      firstUnapprovedFound = true;
      currentActionableType = stepDef.type;
      currentActionableStepNumber = stepDef.stepNumber;
    }

    orderedSteps.push({
      type: stepDef.type,
      stepNumber: stepDef.stepNumber,
      order: stepDef.stepNumber,
      title: stepDef.title,
      shortTitle: stepDef.shortTitle,
      evaluationMethod: stepDef.evaluationMethod,
      isDocumentRequired: stepDef.isDocumentRequired,
      check,
      status,
      isCompleted,
      isCurrentActionable,
      isLocked,
      prerequisiteStepNumber,
      prerequisiteTitle,
      prerequisiteBlockers,
    });
  }

  const allMandatoryChecksApproved = mandatoryTotalCount > 0 && approvedCount === mandatoryTotalCount;
  const isFullyEligibleForVerification = allMandatoryChecksApproved && otpPreCheckPassed;

  return {
    orderedSteps,
    steps: orderedSteps,
    currentActionableType,
    currentActionableStepNumber,
    allMandatoryChecksApproved,
    allApproved: allMandatoryChecksApproved,
    hasRejectedCheck,
    hasRecheckDue,
    approvedCount,
    totalChecksCount: mandatoryTotalCount,
    otpPreCheckPassed,
    isFullyEligibleForVerification,
    canAcceptApplication: isFullyEligibleForVerification,
  };
}

/**
 * Returns the next check type in the sequence, or null if this is the last step.
 */
export function getNextStepType(currentType: VerificationCheckType): VerificationCheckType | null {
  const currentIndex = VERIFICATION_CHECK_ORDER.findIndex((s) => s.type === currentType);
  if (currentIndex >= 0 && currentIndex < VERIFICATION_CHECK_ORDER.length - 1) {
    return VERIFICATION_CHECK_ORDER[currentIndex + 1].type;
  }
  return null;
}

export interface VerificationProgressStage {
  stage: string;
  stageNumber: number;
  totalStages: number;
  approvedCount: number;
  percent: number;
  label: string;
}

type QueueDossierSummary = {
  checks?: Record<string, VerificationCheck>;
  status?: string;
  applicationStatus?: string;
  signedOffAt?: string;
  activatedAt?: string;
  level?: string;
  requiredChecks?: string[];
  category?: string;
};

function getCheckForStep(checks: Record<string, VerificationCheck>, stepType: VerificationCheckType): VerificationCheck | undefined {
  return (
    checks[stepType] ||
    (stepType === 'REFERENCE' ? checks['PREVIOUS_EMPLOYMENT'] : undefined) ||
    (stepType === 'POLICE_CLEARANCE' ? checks['POLICE_VERIFICATION'] : undefined)
  );
}

function isStepSatisfiedForFinalApproval(
  chk: VerificationCheck | undefined,
  effectiveRequiredKeys: VerificationCheckType[],
  stepType: VerificationCheckType
): boolean {
  if (chk?.status === 'APPROVED') return true;
  const normStep = normalizePolicyCheckType(stepType);
  const isReq = effectiveRequiredKeys.includes(normStep);
  if (!isReq && (!chk || chk.status === 'NOT_SUBMITTED')) {
    return true;
  }
  return false;
}

function isFinalSignOffConfirmed(dossier: QueueDossierSummary): boolean {
  const appStatus = dossier.applicationStatus?.toUpperCase();
  if (dossier.signedOffAt || dossier.activatedAt) return true;
  if (appStatus === 'ACTIVE' || appStatus === 'VERIFIED') return true;
  // When signedOffAt/applicationStatus indicates UNDER_REVIEW, SUBMITTED, ACTION_REQUIRED, or DRAFT,
  // never treat dossier.status === 'APPROVED' alone as signed off.
  if (appStatus === 'UNDER_REVIEW' || appStatus === 'SUBMITTED' || appStatus === 'ACTION_REQUIRED' || appStatus === 'DRAFT') {
    return false;
  }
  return dossier.status === 'APPROVED';
}

function hasMandatoryChecksCompletedWithoutSignOff(dossier: QueueDossierSummary): boolean {
  if (isFinalSignOffConfirmed(dossier)) return false;
  const checks = dossier.checks || {};
  const hasAnyCheck = Object.keys(checks).length > 0;
  const upperLevel = dossier.level?.toUpperCase();
  const hasPendingOps = Object.values(checks).some(
    (c) => c.status === 'SUBMITTED' || c.status === 'IN_REVIEW' || c.status === 'RECHECK_DUE' || c.status === 'REJECTED'
  );
  if (!hasAnyCheck) {
    return upperLevel === 'VERIFIED' && !hasPendingOps;
  }

  const effectiveRequired = resolveEffectiveRequiredCheckKeys({
    checks,
    backendRequiredChecks: dossier.requiredChecks,
    category: dossier.category,
  });

  const hasRealIncompleteCheck = Object.values(checks).some(
    (c) => Boolean(c.id || c.checkId) && c.status !== 'APPROVED'
  );
  if (upperLevel === 'VERIFIED' && !hasPendingOps && !hasRealIncompleteCheck) {
    return true;
  }

  const allReqApproved = effectiveRequired.every((reqType) => {
    const chk = getCheckForStep(checks, reqType);
    return chk?.status === 'APPROVED';
  });

  return allReqApproved && !hasPendingOps;
}

/**
 * Calculates current verification stage, completed check count, and progress summary for a worker dossier.
 */
export function getVerificationProgressStage(dossier?: QueueDossierSummary | null): VerificationProgressStage {
  if (!dossier) {
    return { stage: 'Not Started', stageNumber: 0, totalStages: 5, approvedCount: 0, percent: 0, label: '0/5 Checks' };
  }

  const checks = dossier.checks || {};
  const appStatus = dossier.applicationStatus?.toUpperCase();
  const effectiveRequired = resolveEffectiveRequiredCheckKeys({
    checks,
    backendRequiredChecks: dossier.requiredChecks,
    category: dossier.category,
  });
  const requiredOrder = VERIFICATION_CHECK_ORDER.filter(
    (step) =>
      effectiveRequired.includes(normalizePolicyCheckType(step.type)) ||
      getCheckForStep(checks, step.type)?.required === true
  );
  const totalStages = requiredOrder.length || 4;
  let approvedCount = 0;
  for (const step of requiredOrder) {
    const chk = getCheckForStep(checks, step.type);
    if (chk?.status === 'APPROVED') {
      approvedCount++;
    }
  }

  if (appStatus === 'REJECTED' || (dossier.status === 'REJECTED' && appStatus !== 'ACTION_REQUIRED')) {
    return { stage: 'Rejected', stageNumber: approvedCount, totalStages, approvedCount, percent: Math.round((approvedCount / totalStages) * 100), label: 'Application Rejected' };
  }
  if (dossier.status === 'ACTION_REQUIRED' || appStatus === 'ACTION_REQUIRED') {
    return { stage: 'Corrections Required', stageNumber: approvedCount, totalStages, approvedCount, percent: Math.round((approvedCount / totalStages) * 100), label: 'Corrections Needed' };
  }
  if (dossier.status === 'RECHECK_DUE') {
    return { stage: 'Re-Check Due', stageNumber: approvedCount, totalStages, approvedCount, percent: Math.round((approvedCount / totalStages) * 100), label: 'Recheck Due' };
  }
  if (isFinalSignOffConfirmed(dossier)) {
    return { stage: 'Approved & Signed Off', stageNumber: totalStages, totalStages, approvedCount: totalStages, percent: 100, label: `${totalStages}/${totalStages} Approved` };
  }
  if (hasMandatoryChecksCompletedWithoutSignOff(dossier)) {
    return {
      stage: 'Awaiting Final Approval',
      stageNumber: totalStages,
      totalStages,
      approvedCount,
      percent: 100,
      label: 'KYC Verified • Pending Final Approval',
    };
  }

  // Find first unapproved required check
  for (const step of VERIFICATION_CHECK_ORDER) {
    const chk = getCheckForStep(checks, step.type);
    if (!isStepSatisfiedForFinalApproval(chk, effectiveRequired, step.type)) {
      return {
        stage: step.title,
        stageNumber: step.stepNumber,
        totalStages,
        approvedCount,
        percent: Math.round((approvedCount / totalStages) * 100),
        label: `${approvedCount}/${totalStages} • ${step.title}`,
      };
    }
  }

  return {
    stage: 'Awaiting Final Approval',
    stageNumber: totalStages,
    totalStages,
    approvedCount,
    percent: 100,
    label: 'KYC Verified • Pending Final Approval',
  };
}

/**
 * Calculates the next required operational action description for a worker dossier.
 */
export function getNextActionDescription(dossier?: QueueDossierSummary | null): string {
  if (!dossier) return 'Open Dossier';
  const appStatus = dossier.applicationStatus?.toUpperCase();
  if (appStatus === 'REJECTED' || (dossier.status === 'REJECTED' && appStatus !== 'ACTION_REQUIRED')) {
    return 'Application Rejected';
  }
  if (dossier.status === 'ACTION_REQUIRED' || appStatus === 'ACTION_REQUIRED') {
    return 'Review Corrections';
  }
  if (dossier.status === 'RECHECK_DUE') return 'Review Expired Credentials';
  if (isFinalSignOffConfirmed(dossier)) return 'Verification Completed';
  if (hasMandatoryChecksCompletedWithoutSignOff(dossier)) return 'Pending Final Approval';
  if (dossier.status === 'PENDING_REVIEW') return 'Start Review / Claim';

  const checks = dossier.checks || {};
  const effectiveRequired = resolveEffectiveRequiredCheckKeys({
    checks,
    backendRequiredChecks: dossier.requiredChecks,
    category: dossier.category,
  });
  for (const step of VERIFICATION_CHECK_ORDER) {
    const chk = getCheckForStep(checks, step.type);
    if (!isStepSatisfiedForFinalApproval(chk, effectiveRequired, step.type)) {
      switch (step.type) {
        case 'IDENTITY':
          return 'Inspect Identity Proof';
        case 'ADDRESS':
          return 'Inspect Address Proof';
        case 'EMERGENCY_CONTACT':
          return 'Vet Emergency Contact';
        case 'REFERENCE':
          return 'Call Employer Reference';
        case 'POLICE_CLEARANCE':
          return 'Record Police Certificate';
        default:
          return `Verify ${step.title}`;
      }
    }
  }

  return 'Pending Final Approval';
}

export type WorkerRejectionAvailabilityStatus =
  | 'READY'
  | 'LOADING'
  | 'LOAD_ERROR'
  | 'NO_RECORD'
  | 'NO_CHECKS'
  | 'NO_ACTIONABLE_CHECKS';

export interface WorkerRejectionAvailability {
  status: WorkerRejectionAvailabilityStatus;
  message: string | null;
}

export const WORKER_REJECTION_NO_CHECKS_MESSAGE =
  'Worker rejection could not be completed because no actionable verification checks are available. Please contact the verification team or system administrator.';

/**
 * Evaluates whether a worker's verification dossier has actionable checks for check-level rejection
 * fallback, distinguishing loading, retrieval failure, missing record, empty checks, and non-actionable checks.
 * Does not block submission because an authoritative worker-level endpoint may not require checks.
 */
export function evaluateWorkerRejectionAvailability(params: {
  canFetchDossier?: boolean;
  isLoading?: boolean;
  isError?: boolean;
  dossier?: { checks?: Record<string, VerificationCheck> } | null;
}): WorkerRejectionAvailability {
  const { canFetchDossier = true, isLoading = false, isError = false, dossier } = params;
  if (!canFetchDossier) {
    return { status: 'READY', message: null };
  }
  if (isLoading) {
    return {
      status: 'LOADING',
      message: 'Checking worker verification status. If no actionable checks exist, rejection may require backend support.',
    };
  }
  if (isError) {
    return {
      status: 'LOAD_ERROR',
      message: 'Could not verify existing verification checks due to a retrieval error. Submitting will still attempt authoritative backend rejection.',
    };
  }
  if (!dossier) {
    return {
      status: 'NO_RECORD',
      message: 'No verification record was found for this worker. Rejection may not be completed until a verification record exists or worker-level rejection is supported.',
    };
  }

  const checksList = Object.values(dossier.checks || {});
  if (checksList.length === 0) {
    return {
      status: 'NO_CHECKS',
      message: 'No verification checks exist for this worker yet. Rejection may not be completed until verification checks are initialized or worker-level rejection is supported.',
    };
  }

  const hasActionableCheck = checksList.some((c) => {
    const checkId =
      typeof c?.id === 'string' && c.id.trim() !== ''
        ? c.id.trim()
        : typeof c?.checkId === 'string'
          ? c.checkId.trim()
          : '';
    const status = String(c?.status || '').toUpperCase();
    return Boolean(checkId) && status !== 'REJECTED' && status !== 'NOT_SUBMITTED';
  });

  if (!hasActionableCheck) {
    return {
      status: 'NO_ACTIONABLE_CHECKS',
      message: 'No actionable verification checks are available for this worker (checks are unsubmitted, missing IDs, or already rejected). Rejection may not be completed without worker-level backend support.',
    };
  }

  return { status: 'READY', message: null };
}

/**
 * Formats worker rejection errors into clear user-facing guidance while preserving specific backend messages.
 */
export function formatWorkerRejectionError(err: unknown): string {
  const code = String((err as { errorCode?: string; code?: string })?.errorCode || (err as { code?: string })?.code || '').toUpperCase();
  const rawMessage = err instanceof Error ? err.message : '';
  if (
    code === 'NO_ACTIONABLE_CHECKS' ||
    rawMessage.includes('NO_ACTIONABLE_CHECKS') ||
    /No verification record or actionable checks exist/i.test(rawMessage)
  ) {
    return WORKER_REJECTION_NO_CHECKS_MESSAGE;
  }
  switch (code) {
    case 'APPLICATION_NOT_PENDING':
      return 'This worker application cannot be rejected because it has already been signed off or activated.';
    case 'APPLICATION_ALREADY_REJECTED':
      return 'This worker application has already been rejected.';
    case 'PROFILE_NOT_SUBMITTED':
      return 'This worker has not submitted their profile for verification yet.';
    case 'WORKER_NOT_FOUND':
      return 'The worker record could not be found. It may have been removed.';
    default:
      return rawMessage || 'Failed to reject worker.';
  }
}

export interface DocumentStepReadiness {
  isComplete: boolean;
  requiredDocumentTypes: VerificationCheckType[];
  pendingDocumentTypes: VerificationCheckType[];
  rejectedDocumentTypes: VerificationCheckType[];
  recheckPendingDocumentTypes: VerificationCheckType[];
  missingDocumentTypes: VerificationCheckType[];
  blockerReason: string | null;
}

const DOC_BACKED_REQUIRED_DEFAULTS = new Set<string>(['IDENTITY', 'ADDRESS']);

function formatDocTypeName(type: VerificationCheckType): string {
  const norm = normalizePolicyCheckType(type);
  if (norm === 'IDENTITY') return 'Identity Proof';
  if (norm === 'ADDRESS') return 'Address Proof';
  if (norm === 'LICENSE') return 'Commercial / Driving License';
  if (norm === 'POLICE_CLEARANCE') return 'Police Clearance';
  if (norm === 'SKILL_CERTIFICATE') return 'Skill Certificate';
  return String(type).replace(/_/g, ' ');
}

function resolveCheckByType(
  checks: Record<string, VerificationCheck>,
  normType: VerificationCheckType
): VerificationCheck | undefined {
  if (checks[normType]) return checks[normType];
  if (normType === 'POLICE_CLEARANCE') {
    return checks['POLICE_VERIFICATION'] || checks['POLICE'];
  }
  if (normType === 'REFERENCE') {
    return checks['PREVIOUS_EMPLOYMENT'] || checks['EMPLOYER_REFERENCE'];
  }
  if (normType === 'LICENSE') {
    return (
      checks['DRIVING_LICENSE'] ||
      checks['DRIVER_LICENSE'] ||
      checks['COMMERCIAL_LICENSE'] ||
      checks['DRIVING_LICENCE']
    );
  }
  if (normType === 'SKILL_CERTIFICATE') {
    return checks['SKILL'] || checks['SKILLS'] || checks['SKILL_CERT'] || checks['TRAINING_CERTIFICATE'];
  }
  return Object.values(checks).find(
    (c) => c && normalizePolicyCheckType(c.type) === normType
  );
}

function resolveDocAssociatedCheck(
  doc: VerificationDocumentMetadata,
  checks?: Record<string, VerificationCheck> | null
): VerificationCheck | undefined {
  if (!checks) return undefined;
  const rawType = doc.checkType ? normalizePolicyCheckType(doc.checkType) : undefined;
  if (rawType) {
    const matchedByType = resolveCheckByType(checks, rawType);
    if (matchedByType) return matchedByType;
  }
  if (doc.checkType && checks[doc.checkType]) return checks[doc.checkType];
  if (doc.checkId) {
    return Object.values(checks).find((c) => c?.id === doc.checkId || c?.checkId === doc.checkId);
  }
  return undefined;
}

/**
 * Evaluates whether Step 2 (Documents Review) satisfies PRD & backend requirements
 * to unlock Step 3 (KYC & Background Verification).
 *
 * Rules:
 * - Required document-backed checks (`IDENTITY`, `ADDRESS`, Driver/backend-required `LICENSE`,
 *   backend/category-required `SKILL_CERTIFICATE`, or other required `DOCUMENT_INSPECTION` checks)
 *   must reach `APPROVED` status.
 * - Optional or non-applicable uploaded documents never block progression unless rejected or
 *   pending re-verification.
 * - `POLICE_CLEARANCE` supports manual certificate tracking without an uploaded file in Step 3,
 *   unless its `evaluationMethod === 'DOCUMENT_INSPECTION'` or a submitted police document is
 *   currently `REJECTED` or pending re-verification.
 * - Any rejected, non-approved required check, or re-verification-pending document blocks forward progression.
 */
export function evaluateDocumentStepReadiness(params: {
  checks?: Record<string, VerificationCheck> | null;
  submittedDocs?: VerificationDocumentMetadata[];
  backendRequiredChecks?: string[] | null;
  category?: string | null;
  categories?: string[] | null;
  trustExplicitRequiredChecksOnly?: boolean;
  isPostApprovalActiveLifecycle?: boolean;
}): DocumentStepReadiness {
  const checks = params.checks || {};
  const submittedDocs = params.submittedDocs || [];

  const requiredSet = new Set<VerificationCheckType>();
  const candidateTypes = new Set<VerificationCheckType>(['IDENTITY', 'ADDRESS', 'LICENSE', 'SKILL_CERTIFICATE']);
  Object.keys(checks).forEach((k) => {
    candidateTypes.add(normalizePolicyCheckType(k));
  });
  (params.backendRequiredChecks || []).forEach((k) => {
    if (k && String(k).trim() !== '') {
      candidateTypes.add(normalizePolicyCheckType(k));
    }
  });
  submittedDocs.forEach((d) => {
    const resolvedDocType = resolveDocumentPolicyCheckType(d);
    if (resolvedDocType) {
      candidateTypes.add(resolvedDocType);
    }
  });

  candidateTypes.forEach((normType) => {
    const chk = resolveCheckByType(checks, normType);

    const classification = classifyCheckRequirement(normType, {
      check: chk,
      backendRequiredChecks: params.backendRequiredChecks,
      category: params.category,
      categories: params.categories,
      trustExplicitRequiredChecksOnly: params.trustExplicitRequiredChecksOnly,
    });
    if (classification !== 'REQUIRED') return;

    const hasUploadedDocForCheck =
      submittedDocs.some((d) => resolveDocumentPolicyCheckType(d) === normType) ||
      Boolean(chk?.documentMetadata?.documentId) ||
      Boolean(Array.isArray(chk?.documents) && chk.documents.some((d) => Boolean(d?.documentId || d?.id)));

    const isConditionalDocType = normType === 'LICENSE' || normType === 'SKILL_CERTIFICATE';
    const isDocInspection =
      DOC_BACKED_REQUIRED_DEFAULTS.has(normType) ||
      (isConditionalDocType
        ? hasUploadedDocForCheck ||
        (chk?.evaluationMethod !== 'CERTIFICATE_TRACKING' && chk?.evaluationMethod !== 'TELEPHONIC_VETTING')
        : chk?.evaluationMethod === 'DOCUMENT_INSPECTION');
    if (isDocInspection) {
      requiredSet.add(normType);
    }
  });

  const requiredDocumentTypes = Array.from(requiredSet);
  const pendingDocumentTypes: VerificationCheckType[] = [];
  const rejectedDocumentTypes: VerificationCheckType[] = [];
  const recheckPendingDocumentTypes: VerificationCheckType[] = [];
  const missingDocumentTypes: VerificationCheckType[] = [];

  requiredDocumentTypes.forEach((normType) => {
    const chk = resolveCheckByType(checks, normType);
    const matchingSubmittedDocs = submittedDocs.filter(
      (d) => resolveDocumentPolicyCheckType(d, chk) === normType
    );
    const hasUploadedDoc =
      matchingSubmittedDocs.length > 0 ||
      Boolean(chk?.documentMetadata?.documentId) ||
      Boolean(Array.isArray(chk?.documents) && chk.documents.some((d) => Boolean(d?.documentId || d?.id)));

    const docStatuses = matchingSubmittedDocs.map((d) => String(d.status || '').toUpperCase());
    const hasRejectedDocStatus = docStatuses.includes('REJECTED');
    const hasRecheckDocStatus =
      docStatuses.includes('RECHECK_DUE') ||
      docStatuses.includes('RECHECK_REQUESTED') ||
      docStatuses.includes('NEEDS_RECHECK');
    const hasNonApprovedDocStatus = docStatuses.some(
      (s) => s === 'PENDING_UPLOAD'
    );

    if (chk?.status === 'REJECTED' || hasRejectedDocStatus) {
      rejectedDocumentTypes.push(normType);
      return;
    }

    if (chk?.status === 'RECHECK_DUE' || hasPendingReVerification(chk) || hasRecheckDocStatus) {
      recheckPendingDocumentTypes.push(normType);
      return;
    }

    if (!chk || chk.status === 'NOT_SUBMITTED') {
      if (!hasUploadedDoc) {
        missingDocumentTypes.push(normType);
      }
      pendingDocumentTypes.push(normType);
      return;
    }

    if (chk.status !== 'APPROVED' || hasNonApprovedDocStatus) {
      pendingDocumentTypes.push(normType);
    }
  });

  // Also block if any uploaded required certificate-tracked / document-backed check is currently REJECTED
  // or awaiting re-verification. Never block for OPTIONAL or NOT_APPLICABLE uploads (BUG-042).
  submittedDocs.forEach((doc) => {
    const chk = resolveDocAssociatedCheck(doc, checks);
    const normType = resolveDocumentPolicyCheckType(doc, chk);
    if (!normType || requiredSet.has(normType)) return;
    const docReq = classifyCheckRequirement(normType, {
      check: chk,
      backendRequiredChecks: params.backendRequiredChecks,
      category: params.category,
      categories: params.categories,
      trustExplicitRequiredChecksOnly: params.trustExplicitRequiredChecksOnly,
    });
    if (docReq !== 'REQUIRED') return;
    const upperDocStatus = String(doc.status || '').toUpperCase();
    if ((chk?.status === 'REJECTED' || upperDocStatus === 'REJECTED') && !rejectedDocumentTypes.includes(normType)) {
      rejectedDocumentTypes.push(normType);
    } else if (
      (chk?.status === 'RECHECK_DUE' ||
        hasPendingReVerification(chk) ||
        upperDocStatus === 'RECHECK_DUE' ||
        upperDocStatus === 'RECHECK_REQUESTED') &&
      !recheckPendingDocumentTypes.includes(normType)
    ) {
      recheckPendingDocumentTypes.push(normType);
    }
  });

  // Already approved & active workers keep onboarding Steps 1–4 unlocked & completed
  // while individual document re-verification progresses at the document level.
  const isComplete =
    Boolean(params.isPostApprovalActiveLifecycle) ||
    (pendingDocumentTypes.length === 0 &&
      rejectedDocumentTypes.length === 0 &&
      recheckPendingDocumentTypes.length === 0);

  const blockerParts: string[] = [];
  if (!params.isPostApprovalActiveLifecycle) {
    if (rejectedDocumentTypes.length > 0) {
      blockerParts.push(
        `${rejectedDocumentTypes.map(formatDocTypeName).join(', ')} rejected — candidate correction & re-verification required`
      );
    }
    if (recheckPendingDocumentTypes.length > 0) {
      blockerParts.push(
        `${recheckPendingDocumentTypes.map(formatDocTypeName).join(', ')} pending re-verification`
      );
    }
    if (pendingDocumentTypes.length > 0) {
      blockerParts.push(
        `required documents must be approved in Step 2: ${pendingDocumentTypes.map(formatDocTypeName).join(', ')}`
      );
    }
  }
  const blockerReason = blockerParts.length > 0 ? `Step 3 is locked: ${blockerParts.join('; ')}.` : null;

  return {
    isComplete,
    requiredDocumentTypes,
    pendingDocumentTypes,
    rejectedDocumentTypes,
    recheckPendingDocumentTypes,
    missingDocumentTypes,
    blockerReason,
  };
}
