import { VerificationCheck, VerificationCheckType } from './types';

export type CheckRequirementClassification = 'REQUIRED' | 'OPTIONAL' | 'NOT_APPLICABLE';

export const CORE_MANDATORY_CHECK_TYPES: VerificationCheckType[] = [
  'IDENTITY',
  'ADDRESS',
  'EMERGENCY_CONTACT',
  'REFERENCE',
  'POLICE_CLEARANCE',
];

const CORE_MANDATORY_SET = new Set<string>(CORE_MANDATORY_CHECK_TYPES);

export function normalizePolicyCheckType(rawType?: string | null): VerificationCheckType {
  const upper = String(rawType || '').trim().toUpperCase().replace(/[\s-]+/g, '_');
  if (upper === 'PREVIOUS_EMPLOYMENT' || upper === 'EMPLOYER_REFERENCE') return 'REFERENCE';
  if (upper === 'POLICE_VERIFICATION' || upper === 'POLICE') return 'POLICE_CLEARANCE';
  if (upper === 'DRIVING_LICENSE' || upper === 'DRIVER_LICENSE' || upper === 'COMMERCIAL_LICENSE' || upper === 'DRIVING_LICENCE') {
    return 'LICENSE';
  }
  if (upper === 'SKILL' || upper === 'SKILLS' || upper === 'SKILL_CERT' || upper === 'TRAINING_CERTIFICATE') {
    return 'SKILL_CERTIFICATE';
  }
  return upper as VerificationCheckType;
}

export function isDriverWorkerCategory(
  category?: string | null,
  categories?: string[] | null
): boolean {
  const checkDriverText = (val?: string | null): boolean => {
    if (!val) return false;
    const norm = val.trim().toLowerCase();
    return norm.includes('driver') || norm.includes('chauffeur');
  };

  if (checkDriverText(category)) return true;
  if (Array.isArray(categories) && categories.some((c) => checkDriverText(c))) {
    return true;
  }
  return false;
}

export function hasSubmittedOrReviewedCheckEvidence(check?: VerificationCheck | null): boolean {
  if (!check) return false;
  if (check.status === 'NOT_SUBMITTED') return false;
  if (
    check.status === 'SUBMITTED' ||
    check.status === 'IN_REVIEW' ||
    check.status === 'APPROVED' ||
    check.status === 'REJECTED' ||
    check.status === 'RECHECK_DUE'
  ) {
    return true;
  }
  return Boolean(
    check.id ||
    check.checkId ||
    check.documentMetadata?.documentId ||
    (Array.isArray(check.documents) && check.documents.length > 0)
  );
}

export interface CheckRequirementContext {
  check?: VerificationCheck | null;
  backendRequiredChecks?: string[] | null;
  category?: string | null;
  categories?: string[] | null;
  trustExplicitRequiredChecksOnly?: boolean;
}

/**
 * Classifies a verification check as REQUIRED, OPTIONAL, or NOT_APPLICABLE under
 * SevaNest's approved verification policy:
 * - Core 5 checks (IDENTITY, ADDRESS, EMERGENCY_CONTACT, REFERENCE, POLICE_CLEARANCE) are always REQUIRED
 *   during active verification, unless evaluating a signed-off historical dossier with explicit backend requiredChecks.
 * - LICENSE is REQUIRED for Driver category or when explicitly required by backend; OPTIONAL if uploaded by non-driver; NOT_APPLICABLE otherwise.
 * - SKILL_CERTIFICATE is REQUIRED when explicitly required by backend policy; OPTIONAL if uploaded; NOT_APPLICABLE otherwise.
 */
export function classifyCheckRequirement(
  checkType: string,
  context: CheckRequirementContext = {}
): CheckRequirementClassification {
  const rawUpper = String(checkType || '').trim().toUpperCase();
  const normalized = normalizePolicyCheckType(rawUpper);

  if (!context.trustExplicitRequiredChecksOnly && CORE_MANDATORY_SET.has(normalized)) {
    return 'REQUIRED';
  }

  const normalizedBackendSet = new Set(
    (context.backendRequiredChecks || []).map((k) => normalizePolicyCheckType(k))
  );
  const rawBackendSet = new Set(
    (context.backendRequiredChecks || []).map((k) => String(k || '').trim().toUpperCase())
  );

  const isExplicitlyRequired =
    context.check?.required === true ||
    normalizedBackendSet.has(normalized) ||
    rawBackendSet.has(rawUpper);

  if (normalized === 'LICENSE') {
    if ((!context.trustExplicitRequiredChecksOnly && isDriverWorkerCategory(context.category, context.categories)) || isExplicitlyRequired) {
      return 'REQUIRED';
    }
    // Driving License checks are strictly role-specific to Driver workers.
    return 'NOT_APPLICABLE';
  }

  if (normalized === 'SKILL_CERTIFICATE') {
    if (isExplicitlyRequired) {
      return 'REQUIRED';
    }
    return hasSubmittedOrReviewedCheckEvidence(context.check) ? 'OPTIONAL' : 'NOT_APPLICABLE';
  }

  if (isExplicitlyRequired) {
    return 'REQUIRED';
  }
  return hasSubmittedOrReviewedCheckEvidence(context.check) ? 'OPTIONAL' : 'NOT_APPLICABLE';
}

export function getCheckRequirementLabel(classification: CheckRequirementClassification): string {
  switch (classification) {
    case 'REQUIRED':
      return '(Required)';
    case 'OPTIONAL':
      return '(Optional)';
    case 'NOT_APPLICABLE':
      return '(Not Applicable)';
  }
}

export function resolveEffectiveRequiredCheckKeys(context: {
  checks?: Record<string, VerificationCheck> | null;
  backendRequiredChecks?: string[] | null;
  category?: string | null;
  categories?: string[] | null;
}): VerificationCheckType[] {
  const required = new Set<VerificationCheckType>(CORE_MANDATORY_CHECK_TYPES);

  if (isDriverWorkerCategory(context.category, context.categories)) {
    required.add('LICENSE');
  }

  (context.backendRequiredChecks || []).forEach((rawKey) => {
    if (rawKey && String(rawKey).trim() !== '') {
      required.add(normalizePolicyCheckType(rawKey));
    }
  });

  if (context.checks) {
    Object.entries(context.checks).forEach(([key, chk]) => {
      if (chk?.required === true) {
        required.add(normalizePolicyCheckType(chk.type || key));
      }
    });
  }

  return Array.from(required);
}

export function deriveEffectiveKycLevel(params: {
  backendLevel?: string | null;
  allMandatoryPassed: boolean;
  hasRejectedCheck: boolean;
  isApplicationRejected: boolean;
  allSubmittedChecksRejected?: boolean;
  approvedChecksCount: number;
  hasInReviewOrSubmitted: boolean;
  isPostApprovalActiveLifecycle?: boolean;
}): 'VERIFIED' | 'IN_PROGRESS' | 'NOT_STARTED' | 'REJECTED' {
  const upperBackend = String(params.backendLevel || '').trim().toUpperCase();

  if (params.isApplicationRejected || upperBackend === 'REJECTED') {
    return 'REJECTED';
  }
  if (params.isPostApprovalActiveLifecycle) {
    return 'VERIFIED';
  }

  if (params.hasRejectedCheck) {
    if (params.allSubmittedChecksRejected && !params.hasInReviewOrSubmitted) {
      return 'REJECTED';
    }
    return upperBackend === 'NOT_STARTED' ? 'NOT_STARTED' : 'IN_PROGRESS';
  }

  if (params.allMandatoryPassed) {
    return 'VERIFIED';
  }

  if (
    params.approvedChecksCount > 0 ||
    params.hasInReviewOrSubmitted ||
    upperBackend === 'IN_PROGRESS' ||
    upperBackend === 'IN_REVIEW' ||
    upperBackend === 'VERIFIED'
  ) {
    return 'IN_PROGRESS';
  }

  return 'NOT_STARTED';
}
