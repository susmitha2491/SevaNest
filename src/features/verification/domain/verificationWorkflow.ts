import {
  VerificationCheckType,
  VerificationCheckStatus,
  VerificationCheck,
} from './types';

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
  otpPreCheckPassed: boolean = true
): VerificationWorkflowEvaluation {
  const safeChecks = checks || ({} as Record<VerificationCheckType, VerificationCheck>);

  let firstUnapprovedFound = false;
  let currentActionableType: VerificationCheckType | null = null;
  let currentActionableStepNumber: number | null = null;

  let approvedCount = 0;
  let hasRejectedCheck = false;
  let hasRecheckDue = false;

  const orderedSteps: OrderedCheckState[] = [];

  for (let i = 0; i < VERIFICATION_CHECK_ORDER.length; i++) {
    const stepDef = VERIFICATION_CHECK_ORDER[i];
    const check = safeChecks[stepDef.type];
    const status: VerificationCheckStatus = check?.status || 'PENDING';
    const isCompleted = status === 'APPROVED';

    if (isCompleted) {
      approvedCount++;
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

    const isCurrentActionable = !isCompleted;
    if (isCurrentActionable && !firstUnapprovedFound) {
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

  const allMandatoryChecksApproved = approvedCount === VERIFICATION_CHECK_ORDER.length;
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
    totalChecksCount: VERIFICATION_CHECK_ORDER.length,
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
};

function getCheckForStep(checks: Record<string, VerificationCheck>, stepType: VerificationCheckType): VerificationCheck | undefined {
  return (
    checks[stepType] ||
    (stepType === 'REFERENCE' ? checks['PREVIOUS_EMPLOYMENT'] : undefined) ||
    (stepType === 'POLICE_CLEARANCE' ? checks['POLICE_VERIFICATION'] : undefined)
  );
}

function isStepSatisfiedForFinalApproval(chk: VerificationCheck | undefined, requiredKeys?: string[], stepType?: VerificationCheckType): boolean {
  if (!chk) {
    if (requiredKeys && requiredKeys.length > 0 && stepType) {
      const isReq =
        requiredKeys.includes(stepType) ||
        (stepType === 'REFERENCE' && requiredKeys.includes('PREVIOUS_EMPLOYMENT')) ||
        (stepType === 'POLICE_CLEARANCE' && requiredKeys.includes('POLICE_VERIFICATION'));
      return !isReq;
    }
    return false;
  }
  if (chk.status === 'APPROVED') return true;
  if (chk.status === 'NOT_SUBMITTED' && chk.required === false) return true;
  if (chk.status === 'NOT_SUBMITTED' && requiredKeys && requiredKeys.length > 0 && stepType) {
    const isReq =
      requiredKeys.includes(stepType) ||
      (stepType === 'REFERENCE' && requiredKeys.includes('PREVIOUS_EMPLOYMENT')) ||
      (stepType === 'POLICE_CLEARANCE' && requiredKeys.includes('POLICE_VERIFICATION'));
    return !isReq;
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
  if (upperLevel === 'VERIFIED' && !hasPendingOps) {
    return true;
  }
  if (!hasAnyCheck) return false;
  if (dossier.requiredChecks && dossier.requiredChecks.length > 0) {
    const allReqApproved = dossier.requiredChecks.every((k) => {
      const norm = k === 'PREVIOUS_EMPLOYMENT' ? 'REFERENCE' : k === 'POLICE_VERIFICATION' ? 'POLICE_CLEARANCE' : k;
      return (checks[norm] || checks[k])?.status === 'APPROVED';
    });
    return allReqApproved && !hasPendingOps;
  }
  return VERIFICATION_CHECK_ORDER.every((step) =>
    isStepSatisfiedForFinalApproval(getCheckForStep(checks, step.type), dossier.requiredChecks, step.type)
  );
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
  let approvedCount = 0;
  for (const step of VERIFICATION_CHECK_ORDER) {
    const chk = getCheckForStep(checks, step.type);
    if (chk?.status === 'APPROVED') {
      approvedCount++;
    }
  }

  if (dossier.status === 'REJECTED' || appStatus === 'REJECTED' || appStatus === 'ACTION_REQUIRED') {
    return { stage: 'Corrections Required', stageNumber: approvedCount, totalStages: 5, approvedCount, percent: Math.round((approvedCount / 5) * 100), label: 'Corrections Needed' };
  }
  if (dossier.status === 'RECHECK_DUE') {
    return { stage: 'Re-Check Due', stageNumber: approvedCount, totalStages: 5, approvedCount, percent: Math.round((approvedCount / 5) * 100), label: 'Recheck Due' };
  }
  if (isFinalSignOffConfirmed(dossier)) {
    return { stage: 'Approved & Signed Off', stageNumber: 5, totalStages: 5, approvedCount: 5, percent: 100, label: '5/5 Approved' };
  }
  if (hasMandatoryChecksCompletedWithoutSignOff(dossier)) {
    return {
      stage: 'Awaiting Final Approval',
      stageNumber: 5,
      totalStages: 5,
      approvedCount,
      percent: 100,
      label: 'KYC Verified • Pending Final Approval',
    };
  }

  // Find first unapproved check (skipping optional NOT_SUBMITTED checks)
  for (const step of VERIFICATION_CHECK_ORDER) {
    const chk = getCheckForStep(checks, step.type);
    if (!isStepSatisfiedForFinalApproval(chk, dossier.requiredChecks, step.type)) {
      return {
        stage: step.title,
        stageNumber: step.stepNumber,
        totalStages: 5,
        approvedCount,
        percent: Math.round((approvedCount / 5) * 100),
        label: `${approvedCount}/5 • ${step.title}`,
      };
    }
  }

  return {
    stage: 'Awaiting Final Approval',
    stageNumber: 5,
    totalStages: 5,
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
  if (dossier.status === 'REJECTED' || appStatus === 'REJECTED' || appStatus === 'ACTION_REQUIRED') {
    return 'Review Corrections';
  }
  if (dossier.status === 'RECHECK_DUE') return 'Review Expired Credentials';
  if (isFinalSignOffConfirmed(dossier)) return 'Verification Completed';
  if (hasMandatoryChecksCompletedWithoutSignOff(dossier)) return 'Pending Final Approval';
  if (dossier.status === 'PENDING_REVIEW') return 'Start Review / Claim';

  const checks = dossier.checks || {};
  for (const step of VERIFICATION_CHECK_ORDER) {
    const chk = getCheckForStep(checks, step.type);
    if (!isStepSatisfiedForFinalApproval(chk, dossier.requiredChecks, step.type)) {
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
    const checkId = typeof c?.id === 'string' ? c.id.trim() : '';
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
  const code = (err as { errorCode?: string })?.errorCode;
  const rawMessage = err instanceof Error ? err.message : '';
  if (
    code === 'NO_ACTIONABLE_CHECKS' ||
    rawMessage.includes('NO_ACTIONABLE_CHECKS') ||
    /No verification record or actionable checks exist/i.test(rawMessage)
  ) {
    return WORKER_REJECTION_NO_CHECKS_MESSAGE;
  }
  return rawMessage || 'Failed to reject worker.';
}
