/* global HTMLElement, CustomEvent */
import React, { useState, useEffect, useRef, useCallback, useMemo } from 'react';
import { useSearchParams, useLocation, useInRouterContext, useNavigate } from 'react-router-dom';
import { useQuery, useMutation, useQueryClient } from '@tanstack/react-query';
import {
  X,
  XCircle,
  Check,
  CheckCircle2,
  AlertTriangle,
  Info,
  FileText,
  Globe,
  ExternalLink,
  ShieldCheck,
  ChevronLeft,
  ChevronRight,
  RefreshCw,
  Phone,
  User,
  MapPin,
  Briefcase,
  Calendar,
  Lock,
  Clock,
  Award,
  Eye,
  RotateCcw,
  RotateCw,
  ZoomIn,
  ZoomOut,
  Download,
  History,
  ArrowLeft,
} from 'lucide-react';
import {
  ValidationError,
  NotFoundError,
  ForbiddenError,
  RateLimitExceededError,
  TimeoutError,
  NetworkError,
  OfflineError,
  ServerFailureError,
  ConcurrencyConflictError,
} from '../../../core/errors/DomainError';
import {
  evaluateVerificationWorkflow,
  evaluateDocumentStepReadiness,
  formatWorkerRejectionError,
  VerificationStepDefinition,
} from '../domain/verificationWorkflow';
import { formatDocumentVaultError } from '../domain/documentVaultErrorFormatter';
import {
  formatDocumentSize,
  isSuspiciousMinimalDocument,
  isEmptyDocument,
  getDocumentTypeDisplayName,
  deduplicateSubmittedDocuments,
} from '../domain/documentUtils';
import {
  hasPendingReVerification,
  getPendingReVerificationReason,
  canRequestReVerification,
  formatCheckTypeLabel,
  normalizeEmployerReferenceCallNotes,
  EMPLOYER_REFERENCE_CALL_NOTES_MAX_LENGTH,
  normalizePoliceClearanceReferenceNumber,
  POLICE_CERTIFICATE_REF_MAX_LENGTH,
  validateDescriptiveRemarks,
  validateEmployerReferenceCallNotes,
  validatePoliceClearanceReferenceNumber,
  validateReVerificationReason,
  doesCheckRequireStartReview,
  isClaimConflictError,
  applyCheckResponseToDossier,
  ensureCheckClaimedForDecision,
} from '../domain/recheckHelper';
import { StatusBadge } from '../../../shared/components/StatusBadge/StatusBadge';
import { ConfirmDialog } from '../../../shared/components/ConfirmDialog/ConfirmDialog';
import { MaskedPhoneText } from '../../../shared/components/MaskedPhoneText';
import {
  formatEngagementPreferenceLabel,
  formatAvailabilityDaysLabel,
  formatWorkerDateOfBirth,
  formatWorkerGender,
} from '../../../shared/formatters/workerProfile';

import { RequiredIndicator } from '../../../components/common/RequiredIndicator';
import { LoadingSpinner } from '../../../shared/components/LoadingSpinner/LoadingSpinner';
import { formatDateTimeIST, formatRegistrationDateIST } from '../../../shared/formatters/dateTime';
import { formatExperienceFull } from '../../../shared/formatters/experience';
import { formatLanguageList } from '../../../shared/formatters/languages';
import {
  classifyCheckRequirement,
  getCheckRequirementLabel,
  deriveEffectiveKycLevel,
  isDriverWorkerCategory,
  resolveEffectiveRequiredCheckKeys,
  normalizePolicyCheckType,
  resolveDocumentPolicyCheckType,
  CheckRequirementClassification,
} from '../domain/kycPolicy';
import {
  deriveDocumentReverificationSummary,
  hasConfirmedActiveApprovalLifecycle,
} from '../domain/statusDerivation';
import { formatPhoneNumber } from '../../../core/utils/phoneDirectory';
import {
  VerificationCheckType,
  VerificationCheckStatus,
  RejectionReasonCategory,
  REJECTION_CATEGORIES,
  VerificationDossier,
  VerificationCheck,
  VerificationCheckEvent,
  VerificationDocumentMetadata,
  AdminWorkerVerificationResponse,
  isTerminalRejectionCode,
} from '../domain/types';
import { verificationRepository, clearWorkerEnrichmentCache } from '../data/verificationRepository';
import { workerRepository } from '../../workers/data/workerRepository';
import { WorkerAvatar } from '../../../shared/components/WorkerAvatar';
import { useWorkerProfilePhoto } from '../../../shared/hooks/useWorkerProfilePhoto';
import {
  extractCheckRejectionDetails,
  resolveCheckForDocument,
  resolveDocumentCardBadge,
  isResubmittedCheck,
  isDocumentMetadataReviewable,
  getCheckSubmissionDocuments,
  canUserSeeReopenRejectedCheck,
  canUserReopenRejectedApplication,
  evaluateCheckReopenEligibility,
} from '../domain/rejectionDetails';
import { useAuthStore } from '../../../core/auth/authStore';
import { PERMISSIONS, hasPermission } from '../../../core/rbac/permissions';
import { CustomSelect } from '../../../components/common/CustomSelect';
import { useBodyScrollLock } from '../../../shared/hooks/useBodyScrollLock';

export interface WorkerVerificationReviewModalProps {
  dossierId: string;
  initialDossier?: VerificationDossier;
  onClose: () => void;
  triggerElement?: { focus: () => void } | null;
  readOnly?: boolean;
}

type WizardStep = 1 | 2 | 3 | 4;

const STEP_LABELS: Record<WizardStep, string> = {
  1: 'Application Details',
  2: 'Documents Review',
  3: 'KYC & Background Verification',
  4: 'Final Review & Approval',
};

const RouterProfileReturnButton: React.FC<{ onClose: () => void }> = ({ onClose }) => {
  const [searchParams] = useSearchParams();
  const location = useLocation();
  const hasProfileReturn = Boolean(
    searchParams.get('returnTo') ||
    (location.state as { fromWorkerProfile?: boolean } | null)?.fromWorkerProfile
  );
  if (!hasProfileReturn) return null;

  return (
    <button
      type="button"
      onClick={onClose}
      data-testid="dossier-back-to-profile-btn"
      aria-label="Back to Worker Profile"
      title="Back to Worker Profile"
      style={{
        display: 'inline-flex',
        alignItems: 'center',
        gap: '6px',
        padding: '4px 10px',
        borderRadius: 'var(--radius-md, 6px)',
        border: '1px solid var(--color-border)',
        backgroundColor: 'var(--color-surface)',
        fontSize: 'var(--font-size-xs, 12px)',
        fontWeight: 600,
        color: 'var(--color-text-primary)',
        cursor: 'pointer',
        transition: 'all var(--transition-fast)',
      }}
    >
      <ArrowLeft size={14} />
      <span>Back to Profile</span>
    </button>
  );
};

const viewWorkerRecordButtonStyle: React.CSSProperties = {
  display: 'inline-flex',
  alignItems: 'center',
  gap: '4px',
  padding: '2px 8px',
  borderRadius: 'var(--radius-sm)',
  border: '1px solid var(--color-border)',
  backgroundColor: 'var(--color-bg-subtle)',
  fontSize: 'var(--font-size-xs)',
  color: 'var(--color-text-secondary)',
  cursor: 'pointer',
};

const RouterViewWorkerRecordButton: React.FC<{ workerId?: string }> = ({ workerId }) => {
  const navigate = useNavigate();

  return (
    <button
      type="button"
      aria-label="Inspect Worker Profile — View Worker Record"
      title="Inspect Worker Profile"
      onClick={() => {
        if (workerId) {
          navigate(`/workers?workerId=${encodeURIComponent(workerId)}`);
        }
      }}
      style={viewWorkerRecordButtonStyle}
    >
      View Worker Record
    </button>
  );
};

const FallbackViewWorkerRecordButton: React.FC<{ workerId?: string }> = ({ workerId }) => {
  return (
    <button
      type="button"
      aria-label="Inspect Worker Profile — View Worker Record"
      title="Inspect Worker Profile"
      onClick={() => {
        if (workerId && typeof window !== 'undefined') {
          window.location.assign(`/workers?workerId=${encodeURIComponent(workerId)}`);
        }
      }}
      style={viewWorkerRecordButtonStyle}
    >
      View Worker Record
    </button>
  );
};

const ViewWorkerRecordButton: React.FC<{ workerId?: string }> = ({ workerId }) => {
  const inRouter = useInRouterContext();
  if (inRouter) {
    return <RouterViewWorkerRecordButton workerId={workerId} />;
  }
  return <FallbackViewWorkerRecordButton workerId={workerId} />;
};

export const WorkerVerificationReviewModal: React.FC<WorkerVerificationReviewModalProps> = ({
  dossierId,
  initialDossier,
  onClose,
  triggerElement,
  readOnly = false,
}) => {
  const queryClient = useQueryClient();
  const user = useAuthStore((s) => s.user);
  const inRouter = useInRouterContext();

  // Strict read-only mode for historical decision records in Review History
  const isReadOnly = Boolean(
    readOnly ||
    (typeof window !== 'undefined' && (
      window.location?.pathname?.includes('/history') ||
      window.location?.hash?.includes('/history') ||
      window.location?.search?.includes('tab=history')
    ))
  );

  // RBAC permissions strictly derived from server-issued permissions (and guarded by read-only mode)
  const canReview = !isReadOnly && hasPermission(user?.permissions, PERMISSIONS.VERIFICATION_REVIEW);

  const canDecide = !isReadOnly && hasPermission(user?.permissions, PERMISSIONS.VERIFICATION_DECIDE);

  const canApproveWorker =
    !isReadOnly &&
    hasPermission(user?.permissions, PERMISSIONS.VERIFICATION_SIGNOFF);

  const canActivateWorker =
    !isReadOnly &&
    hasPermission(user?.permissions, PERMISSIONS.WORKER_ACTIVATE);

  const canRejectApplication =
    !isReadOnly &&
    hasPermission(user?.permissions, PERMISSIONS.WORKER_REJECT);

  const canViewDocuments =
    hasPermission(user?.permissions, PERMISSIONS.VERIFICATION_DOCUMENT_VIEW) ||
    hasPermission(user?.permissions, PERMISSIONS.DOCUMENTS_VIEW_RESTRICTED);
  const canRevealEmergencyContact = hasPermission(
    user?.permissions,
    PERMISSIONS.WORKER_REVEAL_EMERGENCY_CONTACT
  );
  const canSeeReopenRejectedCheck = canUserSeeReopenRejectedCheck(user, isReadOnly);
  const canAudit = hasPermission(user?.permissions, PERMISSIONS.AUDIT_VIEW);

  // Wizard navigation state
  const [currentStep, setCurrentStep] = useState<WizardStep>(1);
  const [hasReopenedInSession, setHasReopenedInSession] = useState(false);
  const [step3NextValidationError, setStep3NextValidationError] = useState<string | null>(null);
  const step3ValidationAlertRef = useRef<React.ElementRef<'div'> | null>(null);

  // Document inspection state for Step 2
  const [activeDocType, setActiveDocType] = useState<VerificationCheckType>('IDENTITY');
  const [selectedDocId, setSelectedDocId] = useState<string | null>(null);
  const [isDocPreviewOpen, setIsDocPreviewOpen] = useState(false);
  const [rejectionDetailsCheckType, setRejectionDetailsCheckType] = useState<VerificationCheckType | null>(null);
  const [step3DetailCheckType, setStep3DetailCheckType] = useState<VerificationCheckType | null>(null);
  const [reopenCheckToConfirm, setReopenCheckToConfirm] = useState<{
    checkId: string;
    checkType: VerificationCheckType;
    title: string;
  } | null>(null);
  const [reopenError, setReopenError] = useState<string | null>(null);
  const [imageLoadError, setImageLoadError] = useState(false);
  const [docZoom, setDocZoom] = useState<number>(1);
  const [docRotation, setDocRotation] = useState<number>(0);

  // Operational check action dialogs
  const [checkToApprove, setCheckToApprove] = useState<{
    checkId: string;
    checkType: VerificationCheckType;
    title: string;
    existingReference?: string;
    existingExpiry?: string;
  } | null>(null);
  const [checkApproveNotes, setCheckApproveNotes] = useState('');
  const [callNotesInput, setCallNotesInput] = useState('');
  const [referenceNumberInput, setReferenceNumberInput] = useState('');
  const [expiryDateInput, setExpiryDateInput] = useState('');
  const [approvalValidationError, setApprovalValidationError] = useState<string | null>(null);
  const [callNotesValidationError, setCallNotesValidationError] = useState<string | null>(null);
  const [policeRefValidationError, setPoliceRefValidationError] = useState<string | null>(null);

  const [checkToReject, setCheckToReject] = useState<{
    checkId: string;
    checkType: VerificationCheckType;
    title: string;
  } | null>(null);
  const [rejectionCategory, setRejectionCategory] = useState<RejectionReasonCategory>('BLURRY_IMAGE');
  const [rejectionRemarks, setRejectionRemarks] = useState('');
  const [rejectionError, setRejectionError] = useState<string | null>(null);

  const [isRecheckDialogOpen, setIsRecheckDialogOpen] = useState(false);
  const [recheckCheckId, setRecheckCheckId] = useState<string>('');
  const [recheckCheckType, setRecheckCheckType] = useState<VerificationCheckType>('IDENTITY');
  const [recheckDocTitle, setRecheckDocTitle] = useState<string>('');
  const [recheckError, setRecheckError] = useState<string | null>(null);

  // Final approval dialog & onboarded success screen state
  const [isConfirmFinalApproveOpen, setIsConfirmFinalApproveOpen] = useState(false);
  const [finalApprovalNotes, setFinalApprovalNotes] = useState('');
  const [finalApprovalError, setFinalApprovalError] = useState<string | null>(null);

  // Reject application dialog state
  const [isConfirmRejectApplicationOpen, setIsConfirmRejectApplicationOpen] = useState(false);
  const [rejectApplicationCategory, setRejectApplicationCategory] = useState<RejectionReasonCategory | ''>('');
  const [rejectApplicationCategoryTouched, setRejectApplicationCategoryTouched] = useState(false);
  const [rejectApplicationRemarks, setRejectApplicationRemarks] = useState('');
  const [rejectApplicationError, setRejectApplicationError] = useState<string | null>(null);

  const isValidRejectApplicationCategory = REJECTION_CATEGORIES.some(
    (cat) => cat.key === rejectApplicationCategory
  );

  const resetRejectApplicationState = () => {
    setRejectApplicationCategory('');
    setRejectApplicationCategoryTouched(false);
    setRejectApplicationRemarks('');
    setRejectApplicationError(null);
  };

  // Reopen application dialog state
  const [isConfirmReopenOpen, setIsConfirmReopenOpen] = useState(false);
  const [reopenApplicationError, setReopenApplicationError] = useState<string | null>(null);

  const [isOnboardedSuccess, setIsOnboardedSuccess] = useState(false);
  const [onboardedResult, setOnboardedResult] = useState<{
    workerName: string;
    workerId: string;
    verificationStatus: string;
    activationStatus: string;
  } | null>(null);

  const [feedbackMessage, setFeedbackMessage] = useState<string | null>(null);
  const [feedbackTone, setFeedbackTone] = useState<'success' | 'warning' | 'error'>('success');
  const feedbackTimerRef = useRef<number | null>(null);
  const approveSubmitLockRef = useRef(false);
  const [approvalCooldownSec, setApprovalCooldownSec] = useState<number>(0);

  const clearFeedback = useCallback(() => {
    if (feedbackTimerRef.current !== null) {
      window.clearTimeout(feedbackTimerRef.current);
      feedbackTimerRef.current = null;
    }
    setFeedbackMessage(null);
  }, []);

  const showFeedback = useCallback(
    (tone: 'success' | 'warning' | 'error', message: string, autoDismissMs?: number) => {
      if (feedbackTimerRef.current !== null) {
        window.clearTimeout(feedbackTimerRef.current);
        feedbackTimerRef.current = null;
      }
      setFeedbackTone(tone);
      setFeedbackMessage(message);
      if (tone !== 'error' && autoDismissMs && autoDismissMs > 0) {
        feedbackTimerRef.current = window.setTimeout(() => {
          feedbackTimerRef.current = null;
          setFeedbackMessage(null);
        }, autoDismissMs);
      }
    },
    []
  );

  useEffect(() => {
    return () => {
      if (feedbackTimerRef.current !== null) {
        window.clearTimeout(feedbackTimerRef.current);
        feedbackTimerRef.current = null;
      }
    };
  }, []);

  useEffect(() => {
    if (approvalCooldownSec <= 0) return;
    const timer = window.setInterval(() => {
      setApprovalCooldownSec((prev) => (prev <= 1 ? 0 : prev - 1));
    }, 1000);
    return () => window.clearInterval(timer);
  }, [approvalCooldownSec]);

  // Modal accessibility refs
  const modalContentRef = useRef<React.ComponentRef<'div'> | null>(null);
  const closeButtonRef = useRef<React.ComponentRef<'button'> | null>(null);
  const hasFetchedFromApiRef = useRef(false);

  useEffect(() => {
    hasFetchedFromApiRef.current = false;
  }, [dossierId]);

  // Query genuine worker dossier details
  const {
    data: dossier,
    isLoading,
    isError,
    error: dossierError,
    refetch: refetchDossier,
  } = useQuery({
    queryKey: ['verification', 'dossier', dossierId],
    queryFn: async () => {
      try {
        const res = await verificationRepository.getDossierById(dossierId);
        if (res) {
          hasFetchedFromApiRef.current = true;
          return res;
        }
        return initialDossier || null;
      } catch (err) {
        if (!hasFetchedFromApiRef.current && initialDossier) return initialDossier;
        throw err;
      }
    },
    initialData: initialDossier && (initialDossier.checks || initialDossier.submittedDocuments?.length) ? initialDossier : undefined,
    placeholderData: undefined,
    staleTime: 0,
    refetchOnMount: 'always',
    retry: (failureCount, err) => {
      if (err instanceof NotFoundError || err instanceof ForbiddenError || err instanceof ValidationError) {
        return false;
      }
      return failureCount < 1;
    },
    enabled: !!dossierId,
  });

  // Authoritative Emergency Contact resolution shared between Step 1 (Application Details)
  // and Step 3 (KYC & Background Verification). Preserves DEC-09 PII RBAC: only reveals when
  // the user holds WORKER_REVEAL_EMERGENCY_CONTACT and dossier does not already carry details.
  const targetContactWorkerId = dossier?.workerId || dossier?.id || dossierId || '';
  const emergencyContactCheck = dossier?.checks?.EMERGENCY_CONTACT;
  const preloadedContactName =
    emergencyContactCheck?.contactDetails?.contactName || dossier?.emergencyContact?.name;
  const preloadedContactPhone =
    emergencyContactCheck?.contactDetails?.phoneMasked ||
    dossier?.emergencyContact?.mobile ||
    dossier?.emergencyContact?.phone ||
    dossier?.emergencyContact?.phoneMasked;
  const preloadedContactRelationship =
    emergencyContactCheck?.contactDetails?.relationshipOrRole ||
    dossier?.emergencyContact?.relationship ||
    dossier?.emergencyContact?.relationshipOrRole;
  const preloadedContactAlternatePhone =
    emergencyContactCheck?.contactDetails?.alternatePhone ||
    emergencyContactCheck?.contactDetails?.alternateMobile ||
    dossier?.emergencyContact?.alternatePhone ||
    dossier?.emergencyContact?.alternateMobile;
  const preloadedContactNotes =
    emergencyContactCheck?.contactDetails?.callNotes || dossier?.emergencyContact?.callNotes;

  const hasPreloadedEmergencyContact = Boolean(
    preloadedContactName ||
    preloadedContactPhone ||
    preloadedContactRelationship ||
    preloadedContactAlternatePhone
  );

  const shouldRevealEmergencyContact = Boolean(
    targetContactWorkerId &&
    dossier &&
    canRevealEmergencyContact &&
    dossier.hasEmergencyContact &&
    !hasPreloadedEmergencyContact
  );

  const {
    data: revealedEmergencyContact,
    isLoading: isEmergencyContactRevealLoading,
    error: emergencyContactRevealError,
  } = useQuery({
    queryKey: ['workers', 'emergency-contact', targetContactWorkerId, user?.id],
    queryFn: () =>
      workerRepository.revealEmergencyContact!(
        targetContactWorkerId,
        'KYC verification dossier emergency contact review'
      ),
    enabled: shouldRevealEmergencyContact,
    staleTime: 5 * 60 * 1000,
    retry: false,
  });

  const isEmergencyContactRestricted =
    !canRevealEmergencyContact || emergencyContactRevealError instanceof ForbiddenError;

  const emergencyContactLatestNote = useMemo(() => {
    const ec = dossier?.checks?.EMERGENCY_CONTACT;
    if (ec?.notes?.length) {
      for (let i = ec.notes.length - 1; i >= 0; i--) {
        const n = ec.notes[i];
        if (n && String(n).trim()) return String(n).trim();
      }
    }
    if (ec?.history?.length) {
      for (let i = ec.history.length - 1; i >= 0; i--) {
        const n = ec.history[i]?.remarks;
        if (n && String(n).trim()) return String(n).trim();
      }
    }
    return undefined;
  }, [dossier?.checks]);

  const resolvedEmergencyContact = useMemo(() => {
    if (isEmergencyContactRestricted) return null;
    const name = preloadedContactName || revealedEmergencyContact?.name || undefined;
    const phone = preloadedContactPhone || revealedEmergencyContact?.mobile || undefined;
    const revealedRel =
      revealedEmergencyContact?.relationship ||
      (revealedEmergencyContact as { relationshipOrRole?: string } | undefined)?.relationshipOrRole;
    const relationship =
      preloadedContactRelationship || revealedRel || undefined;
    const alternatePhone = preloadedContactAlternatePhone || undefined;
    const notes = preloadedContactNotes || emergencyContactLatestNote || undefined;
    if (!name && !phone && !relationship && !alternatePhone && !notes) {
      return null;
    }
    return {
      name,
      phone,
      relationship,
      alternatePhone,
      notes,
    };
  }, [
    isEmergencyContactRestricted,
    preloadedContactName,
    preloadedContactPhone,
    preloadedContactRelationship,
    preloadedContactAlternatePhone,
    preloadedContactNotes,
    emergencyContactLatestNote,
    revealedEmergencyContact,
  ]);

  const renderEmergencyContactFields = (options?: {
    testIdPrefix?: string;
    emptyMessage?: string;
    overrideNotes?: string;
  }) => {
    const prefix = options?.testIdPrefix || 'emergency-contact';
    if (isEmergencyContactRestricted) {
      return (
        <div
          data-testid={`${prefix}-restricted`}
          style={{ fontSize: '12.5px', color: 'var(--color-text-secondary)', fontStyle: 'italic' }}
        >
          Emergency contact details are restricted (requires contact access permission).
        </div>
      );
    }

    const displayNotes = resolvedEmergencyContact?.notes || options?.overrideNotes;

    if (isEmergencyContactRevealLoading && !resolvedEmergencyContact) {
      return (
        <div
          data-testid={`${prefix}-loading`}
          style={{ fontSize: '12.5px', color: 'var(--color-text-secondary)' }}
        >
          Loading emergency contact details...
        </div>
      );
    }

    if (!resolvedEmergencyContact && !displayNotes) {
      const unavailableMsg =
        emergencyContactRevealError && !(emergencyContactRevealError instanceof NotFoundError)
          ? 'Emergency contact details are temporarily unavailable.'
          : options?.emptyMessage || 'Emergency contact details were not provided by the worker.';
      return (
        <div
          data-testid={`${prefix}-unavailable`}
          style={{ fontSize: '12.5px', color: 'var(--color-text-secondary)' }}
        >
          {unavailableMsg}
        </div>
      );
    }

    return (
      <div
        style={{
          display: 'grid',
          gridTemplateColumns: 'repeat(auto-fit, minmax(160px, 1fr))',
          gap: 'var(--space-3)',
        }}
      >
        <div>
          <span style={{ color: 'var(--color-text-secondary)', display: 'block', fontSize: '11px' }}>
            Full Name
          </span>
          <strong style={{ color: 'var(--color-text-primary)', fontSize: '13px' }}>
            {resolvedEmergencyContact?.name || 'Not provided'}
          </strong>
        </div>
        <div>
          <span style={{ color: 'var(--color-text-secondary)', display: 'block', fontSize: '11px' }}>
            Mobile Number
          </span>
          <strong style={{ color: 'var(--color-text-primary)', fontSize: '13px' }}>
            {resolvedEmergencyContact?.phone
              ? formatPhoneNumber(resolvedEmergencyContact.phone)
              : 'Not provided'}
          </strong>
        </div>
        <div>
          <span style={{ color: 'var(--color-text-secondary)', display: 'block', fontSize: '11px' }}>
            Relationship
          </span>
          <strong style={{ color: 'var(--color-text-primary)', fontSize: '13px' }}>
            {resolvedEmergencyContact?.relationship || 'Not provided'}
          </strong>
        </div>
        {resolvedEmergencyContact?.alternatePhone && (
          <div>
            <span style={{ color: 'var(--color-text-secondary)', display: 'block', fontSize: '11px' }}>
              Alternate Contact Number
            </span>
            <strong style={{ color: 'var(--color-text-primary)', fontSize: '13px' }}>
              {formatPhoneNumber(resolvedEmergencyContact.alternatePhone)}
            </strong>
          </div>
        )}
        {displayNotes && (
          <div style={{ gridColumn: '1 / -1' }}>
            <span style={{ color: 'var(--color-text-secondary)', display: 'block', fontSize: '11px' }}>
              Verification Notes
            </span>
            <span style={{ color: 'var(--color-text-primary)', fontSize: '12.5px' }}>
              {displayNotes}
            </span>
          </div>
        )}
      </div>
    );
  };

  // Cross-entity cache invalidation helper
  const invalidateRelated = useCallback(
    (options?: { includeDossier?: boolean }) => {
      clearWorkerEnrichmentCache();
      if (options?.includeDossier === false) {
        queryClient.invalidateQueries({
          queryKey: ['verification'],
          predicate: (query) =>
            !(
              query.queryKey[0] === 'verification' &&
              query.queryKey[1] === 'dossier' &&
              query.queryKey[2] === dossierId
            ),
        });
      } else {
        queryClient.invalidateQueries({ queryKey: ['verification'] });
      }
      queryClient.invalidateQueries({ queryKey: ['workers'] });
      queryClient.invalidateQueries({ queryKey: ['dashboard'] });
      queryClient.invalidateQueries({ queryKey: ['bookings'] });
    },
    [queryClient, dossierId]
  );

  // Synchronize queue only on genuine dossier status transitions without triggering redundant dossier refetches
  const lastSyncedStatusRef = useRef<string | undefined>(initialDossier?.status);
  useEffect(() => {
    lastSyncedStatusRef.current = initialDossier?.status;
  }, [dossierId, initialDossier?.status]);

  useEffect(() => {
    if (dossier?.status && dossier.status !== lastSyncedStatusRef.current) {
      lastSyncedStatusRef.current = dossier.status;
      invalidateRelated({ includeDossier: false });
    }
  }, [dossier?.status, invalidateRelated]);

  const dossierPhoto = useWorkerProfilePhoto({
    workerId: dossier?.workerId || dossierId,
    hasProfilePhoto: dossier?.hasProfilePhoto,
    initialPhotoUrl: dossier?.photoUrl,
    initialPhoto: dossier?.photo,
    variant: 'large',
  });

  // Reset transient preview & details overlays when switching workers/dossiers
  useEffect(() => {
    setRejectionDetailsCheckType(null);
    setReopenCheckToConfirm(null);
    setReopenError(null);
    setHasReopenedInSession(false);
    setFinalApprovalNotes('');
    setFinalApprovalError(null);
    setIsOnboardedSuccess(false);
    setOnboardedResult(null);
    setStep3NextValidationError(null);
    setCurrentStep(1);
  }, [dossierId]);

  // Dynamic submitted documents list for Step 2
  const submittedDocs: VerificationDocumentMetadata[] = useMemo(() => {
    let rawDocs: VerificationDocumentMetadata[] = [];
    if (dossier?.submittedDocuments && dossier.submittedDocuments.length > 0) {
      rawDocs = dossier.submittedDocuments.filter(
        (d) =>
          d.reviewable !== false &&
          d.available !== false &&
          d.availability !== 'DISCARDED' &&
          d.status !== 'PENDING_UPLOAD'
      );
    } else if (dossier?.checks) {
      Object.values(dossier.checks).forEach((c) => {
        if (Array.isArray(c.documents) && c.documents.length > 0) {
          c.documents.forEach((d) => {
            if (
              d.documentId &&
              d.reviewable !== false &&
              d.available !== false &&
              d.availability !== 'DISCARDED' &&
              d.status !== 'PENDING_UPLOAD'
            ) {
              rawDocs.push({
                ...d,
                checkType: d.checkType || c.type,
                checkTitle: d.checkTitle || c.title,
                checkId: d.checkId || c.id,
              });
            }
          });
        } else if (
          c.documentMetadata?.documentId &&
          c.documentMetadata.reviewable !== false &&
          c.documentMetadata.available !== false &&
          c.documentMetadata.availability !== 'DISCARDED'
        ) {
          rawDocs.push({
            ...c.documentMetadata,
            checkType: c.type,
            checkTitle: c.title,
            checkId: c.id,
            reviewable: true,
          });
        }
      });
    }
    return deduplicateSubmittedDocuments(rawDocs);
  }, [dossier]);

  // Active document object
  const isPoliceCheckType = (checkType?: string) =>
    checkType === 'POLICE_CLEARANCE' || checkType === 'POLICE_VERIFICATION';
  const isReferenceCheckType = (checkType?: string) =>
    checkType === 'REFERENCE' || checkType === 'PREVIOUS_EMPLOYMENT';
  const isLicenseCheckType = (checkType?: string) =>
    checkType === 'LICENSE' || checkType === 'DRIVING_LICENSE';

  const activeDoc = useMemo(() => {
    if (selectedDocId) {
      const found = submittedDocs.find((d) => d.documentId === selectedDocId || d.id === selectedDocId);
      if (found) return found;
      if (dossier?.checks) {
        for (const chk of Object.values(dossier.checks)) {
          const checkDocFound = chk.documents?.find(
            (d) => d.documentId === selectedDocId || d.id === selectedDocId
          );
          if (checkDocFound) return { ...checkDocFound, checkType: checkDocFound.checkType || chk.type, checkId: checkDocFound.checkId || chk.id };
          if (chk.documentMetadata && (chk.documentMetadata.documentId === selectedDocId || chk.documentMetadata.id === selectedDocId)) {
            return { ...chk.documentMetadata, checkType: chk.documentMetadata.checkType || chk.type, checkId: chk.documentMetadata.checkId || chk.id };
          }
          const prevFound = chk.previousDocuments?.find(
            (d) => d.documentId === selectedDocId || d.id === selectedDocId
          );
          if (prevFound) return { ...prevFound, checkType: prevFound.checkType || chk.type, checkId: prevFound.checkId || chk.id };
        }
      }
    }
    if (submittedDocs.length > 0) {
      const matchingType = submittedDocs.find(
        (d) => d.checkType === activeDocType || (isPoliceCheckType(d.checkType) && isPoliceCheckType(activeDocType))
      );
      return matchingType || submittedDocs[0];
    }
    const fallbackMeta = dossier?.checks?.[activeDocType]?.documentMetadata;
    if (fallbackMeta) {
      return {
        ...fallbackMeta,
        checkType: activeDocType,
        checkTitle: dossier?.checks?.[activeDocType]?.title,
        checkId: dossier?.checks?.[activeDocType]?.id,
      };
    }
    return null;
  }, [selectedDocId, submittedDocs, dossier, activeDocType]);

  const activeDocMetadata = activeDoc;
  const activeDocId = activeDoc?.documentId || activeDoc?.id;
  const activeDocTypeResolved: VerificationCheckType = activeDoc?.checkType || activeDocType;
  const isViewingPreviousDocument = useMemo(() => {
    if (!activeDocId || !activeDocTypeResolved || !dossier?.checks?.[activeDocTypeResolved]) return false;
    const chk = dossier.checks[activeDocTypeResolved];
    return Boolean(chk.previousDocuments?.some((d) => (d.documentId || d.id) === activeDocId));
  }, [activeDocId, activeDocTypeResolved, dossier]);

  // Query signed document URL for Step 2
  const {
    data: signedDocUrlData,
    isLoading: isLoadingSignedDocUrl,
    isError: isErrorSignedDocUrl,
    error: signedDocUrlError,
    refetch: refetchSignedDocUrl,
  } = useQuery({
    queryKey: [
      'verification',
      'documentLink',
      dossier?.workerId || dossier?.id,
      activeDocTypeResolved,
      activeDocId,
    ],
    queryFn: () => {
      if (!activeDocId || !dossier) return null;
      return verificationRepository.getSignedDocumentUrl(
        dossier.workerId || dossier.id,
        activeDocTypeResolved,
        activeDocId
      );
    },
    enabled: !!dossier && canViewDocuments && !!activeDocId && isDocPreviewOpen,
    staleTime: 60 * 1000,
    retry: false,
  });

  // Reset image load error & transform state when document selection or preview state changes
  useEffect(() => {
    setImageLoadError(false);
    setDocZoom(1);
    setDocRotation(0);
  }, [activeDocId, isDocPreviewOpen]);

  // Ensure document preview modal and Step 3 inline details close when navigating away
  useEffect(() => {
    if (currentStep !== 2 && currentStep !== 3) {
      setIsDocPreviewOpen(false);
    }
    if (currentStep !== 3) {
      setStep3DetailCheckType(null);
    }
  }, [currentStep]);

  // Close preview popup when Escape key is pressed
  useEffect(() => {
    if (!isDocPreviewOpen) return;
    const handleKeyDown = (e: { key: string }) => {
      if (e.key === 'Escape') {
        setIsDocPreviewOpen(false);
      }
    };
    window.addEventListener('keydown', handleKeyDown);
    return () => window.removeEventListener('keydown', handleKeyDown);
  }, [isDocPreviewOpen]);

  // Check evaluations and progress
  const preCheckOtpPassed = Boolean(dossier?.preCheckOtpVerified);
  const checks = dossier?.checks;

  const workflow = evaluateVerificationWorkflow(checks, preCheckOtpPassed);

  const hasRejectedCheck = useMemo(() => {
    return Boolean(
      workflow?.hasRejectedCheck ||
      (dossier?.checks && Object.values(dossier.checks).some((c) => c.status === 'REJECTED')) ||
      dossier?.status === 'REJECTED' ||
      dossier?.applicationStatus === 'REJECTED'
    );
  }, [workflow?.hasRejectedCheck, dossier?.checks, dossier?.status, dossier?.applicationStatus]);

  // Active review checks vs historical verification state
  const hasPendingOrInReviewChecks = useMemo(() => {
    if (!dossier?.checks) return false;
    return Object.values(dossier.checks).some(
      (c) => c.status === 'SUBMITTED' || c.status === 'IN_REVIEW' || c.status === 'RECHECK_DUE'
    );
  }, [dossier?.checks]);

  const isTerminalDisqualified = useMemo(() => {
    if (!dossier?.checks) return false;
    const hasTerminalCheck = Object.values(dossier.checks).some(
      (c) => c.terminal === true || isTerminalRejectionCode(c.rejectionCode || c.rejectionCategory)
    );
    const hasTerminalInHistory = Boolean(
      dossier.rejectionHistory &&
      dossier.rejectionHistory.some((r) => r.terminal === true || isTerminalRejectionCode(r.reasonCode))
    );
    return hasTerminalCheck || hasTerminalInHistory;
  }, [dossier?.checks, dossier?.rejectionHistory]);

  const isApplicationRejected = useMemo(() => {
    return Boolean(
      dossier?.status === 'REJECTED' ||
      dossier?.applicationStatus === 'REJECTED' ||
      String(dossier?.level || '').toUpperCase() === 'REJECTED' ||
      isTerminalDisqualified
    );
  }, [dossier?.status, dossier?.applicationStatus, dossier?.level, isTerminalDisqualified]);

  const docReverificationSummary = useMemo(
    () => deriveDocumentReverificationSummary(Object.values(dossier?.checks || {})),
    [dossier?.checks]
  );

  // Worker already completed KYC sign-off & commercial activation; individual document
  // re-verification requests do NOT reopen overall verification or deactivate the worker.
  const isPostApprovalActiveLifecycle = useMemo(() => {
    if (!dossier || dossier.contractInconsistency || isApplicationRejected) return false;
    return hasConfirmedActiveApprovalLifecycle({
      activatedAt: dossier.activatedAt,
      signedOffAt: dossier.signedOffAt,
      applicationStatus: dossier.applicationStatus,
      level: dossier.level,
      hasTerminalRejection: isTerminalDisqualified,
    });
  }, [dossier, isApplicationRejected, isTerminalDisqualified]);

  const isHistoricallyVerified = useMemo(() => {
    if (
      !dossier ||
      dossier.status !== 'APPROVED' ||
      dossier.contractInconsistency ||
      isApplicationRejected ||
      (isPostApprovalActiveLifecycle && docReverificationSummary.hasActiveReverification)
    ) {
      return false;
    }
    const hasSignOff = Boolean(
      dossier.signedOffAt ||
      dossier.activatedAt ||
      dossier.applicationStatus === 'ACTIVE' ||
      dossier.applicationStatus === 'VERIFIED' ||
      isOnboardedSuccess
    );
    const keysToValidate =
      hasSignOff && (dossier.requiredChecks?.length ?? 0) > 0
        ? dossier.requiredChecks!
        : resolveEffectiveRequiredCheckKeys({
          checks: dossier.checks,
          backendRequiredChecks: dossier.requiredChecks,
          category: dossier.category,
          categories: dossier.categories,
        });
    if (keysToValidate.length === 0) return false;
    return keysToValidate.every((rawKey) => {
      const normKey = normalizePolicyCheckType(rawKey);
      const chk =
        dossier.checks?.[normKey] ||
        dossier.checks?.[rawKey] ||
        (normKey === 'REFERENCE' ? dossier.checks?.['PREVIOUS_EMPLOYMENT'] : undefined) ||
        (normKey === 'POLICE_CLEARANCE' ? dossier.checks?.['POLICE_VERIFICATION'] : undefined);
      return chk?.status === 'APPROVED';
    });
  }, [
    dossier,
    isApplicationRejected,
    isOnboardedSuccess,
    isPostApprovalActiveLifecycle,
    docReverificationSummary.hasActiveReverification,
  ]);

  const trustExplicitRequiredChecksOnly = useMemo(() => {
    const hasAuthoritativeSignOff = Boolean(
      dossier?.signedOffAt ||
      dossier?.activatedAt ||
      dossier?.applicationStatus === 'ACTIVE' ||
      dossier?.applicationStatus === 'VERIFIED'
    );
    return Boolean(
      (isHistoricallyVerified || isPostApprovalActiveLifecycle) &&
      hasAuthoritativeSignOff &&
      (dossier?.requiredChecks?.length ?? 0) > 0
    );
  }, [
    isHistoricallyVerified,
    isPostApprovalActiveLifecycle,
    dossier?.signedOffAt,
    dossier?.activatedAt,
    dossier?.applicationStatus,
    dossier?.requiredChecks,
  ]);

  const mandatoryChecks: {
    type: 'PHONE_OTP' | VerificationCheckType;
    title: string;
    isPreCheck?: boolean;
    required: boolean;
    requirementClassification: CheckRequirementClassification;
    status: VerificationCheckStatus | 'PASSED' | 'PENDING';
    check?: VerificationCheck;
  }[] = useMemo(() => {
    const list: {
      type: 'PHONE_OTP' | VerificationCheckType;
      title: string;
      isPreCheck?: boolean;
      required: boolean;
      requirementClassification: CheckRequirementClassification;
      status: VerificationCheckStatus | 'PASSED' | 'PENDING';
      check?: VerificationCheck;
    }[] = [
        {
          type: 'PHONE_OTP',
          title: 'Phone OTP Pre-Check',
          isPreCheck: true,
          required: true,
          requirementClassification: 'REQUIRED',
          status: preCheckOtpPassed ? 'PASSED' : 'PENDING',
        },
      ];

    const standardTypes: { type: VerificationCheckType; title: string }[] = [
      { type: 'IDENTITY', title: 'Identity Proof' },
      { type: 'ADDRESS', title: 'Address Proof' },
      { type: 'EMERGENCY_CONTACT', title: 'Emergency Contact' },
      { type: 'REFERENCE', title: 'Employer Reference' },
      { type: 'POLICE_CLEARANCE', title: 'Police Certificate' },
    ];

    const normalizeType = (key: string): VerificationCheckType => {
      if (key === 'PREVIOUS_EMPLOYMENT') return 'REFERENCE';
      if (key === 'POLICE_VERIFICATION') return 'POLICE_CLEARANCE';
      return key as VerificationCheckType;
    };

    const seenCheckIds = new Set<string>();
    const seenCheckObjects = new Set<VerificationCheck>();
    const seenNormalizedTypes = new Set<string>();

    // 1. Process standard canonical check types in order (policy determines REQUIRED vs OPTIONAL)
    standardTypes.forEach((st) => {
      const chk =
        checks?.[st.type] ||
        (st.type === 'REFERENCE' ? checks?.['PREVIOUS_EMPLOYMENT'] : undefined) ||
        (st.type === 'POLICE_CLEARANCE' ? checks?.['POLICE_VERIFICATION'] : undefined);

      const checkId = chk?.id || chk?.checkId;
      if (checkId) {
        if (seenCheckIds.has(checkId)) return;
        seenCheckIds.add(checkId);
      }
      if (chk) {
        if (seenCheckObjects.has(chk)) return;
        seenCheckObjects.add(chk);
      }
      seenNormalizedTypes.add(st.type);

      const title =
        chk?.title ||
        st.title ||
        st.type.replace(/_/g, ' ');

      const requirementClassification = classifyCheckRequirement(st.type, {
        check: chk,
        backendRequiredChecks: dossier?.requiredChecks,
        category: dossier?.category,
        categories: dossier?.categories,
        trustExplicitRequiredChecksOnly,
      });

      list.push({
        type: st.type,
        title,
        required: requirementClassification === 'REQUIRED',
        requirementClassification,
        status: chk?.status || 'PENDING',
        check: chk,
      });
    });

    // 2. Process any additional or custom checks from dossier.checks (SKILL_CERTIFICATE, LICENSE, etc.)
    if (dossier?.checks) {
      Object.entries(dossier.checks).forEach(([key, chk]) => {
        if (!chk) return;
        const normKey = normalizeType(chk.type || key);
        const checkId = chk.id || chk.checkId;

        if (seenCheckObjects.has(chk)) return;
        if (checkId && seenCheckIds.has(checkId)) return;
        if (seenNormalizedTypes.has(normKey) && !checkId) return;

        if (checkId) seenCheckIds.add(checkId);
        seenCheckObjects.add(chk);
        seenNormalizedTypes.add(normKey);

        const title =
          chk.title ||
          standardTypes.find((s) => s.type === normKey)?.title ||
          key.replace(/_/g, ' ');

        const requirementClassification = classifyCheckRequirement(normKey, {
          check: chk,
          backendRequiredChecks: dossier?.requiredChecks,
          category: dossier?.category,
          categories: dossier?.categories,
          trustExplicitRequiredChecksOnly,
        });

        list.push({
          type: normKey,
          title,
          required: requirementClassification === 'REQUIRED',
          requirementClassification,
          status: chk.status || 'PENDING',
          check: chk,
        });
      });
    }

    // 3. Ensure category-specific Driver License requirement is enforced even if omitted from dossier.checks
    if (!trustExplicitRequiredChecksOnly && isDriverWorkerCategory(dossier?.category, dossier?.categories) && !seenNormalizedTypes.has('LICENSE')) {
      seenNormalizedTypes.add('LICENSE');
      list.push({
        type: 'LICENSE',
        title: 'Commercial / Driving License Verification',
        required: true,
        requirementClassification: 'REQUIRED',
        status: 'NOT_SUBMITTED',
      });
    }

    return list;
  }, [preCheckOtpPassed, checks, dossier?.checks, dossier?.requiredChecks, dossier?.category, dossier?.categories, trustExplicitRequiredChecksOnly]);

  const totalMandatoryCount = useMemo(() => {
    return mandatoryChecks.filter((c) => c.required).length;
  }, [mandatoryChecks]);

  const approvedChecksCount = useMemo(() => {
    return mandatoryChecks.filter(
      (c) => c.required && (c.status === 'APPROVED' || (c.isPreCheck && c.status === 'PASSED'))
    ).length;
  }, [mandatoryChecks]);

  const approvedOperationalChecksCount = useMemo(() => {
    return mandatoryChecks.filter(
      (c) => !c.isPreCheck && c.required && c.status === 'APPROVED'
    ).length;
  }, [mandatoryChecks]);

  const allSubmittedChecksRejected = useMemo(() => {
    return Boolean(
      hasRejectedCheck &&
      !hasPendingOrInReviewChecks &&
      approvedOperationalChecksCount === 0
    );
  }, [hasRejectedCheck, hasPendingOrInReviewChecks, approvedOperationalChecksCount]);

  const hasRejectedMandatoryCheck = useMemo(() => {
    return Boolean(
      isApplicationRejected ||
      dossier?.status === 'REJECTED' ||
      dossier?.applicationStatus === 'REJECTED' ||
      mandatoryChecks.some((c) => c.required && c.status === 'REJECTED')
    );
  }, [isApplicationRejected, dossier?.status, dossier?.applicationStatus, mandatoryChecks]);

  // Final Reject Application applies across eligible non-draft, non-approved, non-rejected states (including ACTION_REQUIRED)

  const allMandatoryPassed = useMemo(() => {
    if (hasRejectedMandatoryCheck) return false;
    const upperStatus = String(dossier?.status || '').trim().toUpperCase();
    const upperAppStatus = String(dossier?.applicationStatus || '').trim().toUpperCase();
    if (
      upperStatus === 'REJECTED' ||
      upperStatus === 'ACTION_REQUIRED' ||
      upperStatus === 'CORRECTIONS_REQUIRED' ||
      upperAppStatus === 'REJECTED' ||
      upperAppStatus === 'ACTION_REQUIRED' ||
      upperAppStatus === 'CORRECTIONS_REQUIRED' ||
      dossier?.contractInconsistency
    ) {
      return false;
    }
    return totalMandatoryCount > 0 && approvedChecksCount === totalMandatoryCount;
  }, [
    hasRejectedMandatoryCheck,
    dossier?.status,
    dossier?.applicationStatus,
    dossier?.contractInconsistency,
    totalMandatoryCount,
    approvedChecksCount,
  ]);

  // Dynamic list of checks for Step 3, ensuring backend-driven checks are not restricted to a fixed 5-item list
  const allCheckItems = useMemo(() => {
    const standardKeys = new Set(workflow.steps.map((s) => s.type as string));
    const items = [...workflow.steps];

    if (dossier?.checks) {
      Object.entries(dossier.checks).forEach(([rawKey, chk]) => {
        const normKey = (
          rawKey === 'PREVIOUS_EMPLOYMENT' ? 'REFERENCE' :
            rawKey === 'POLICE_VERIFICATION' ? 'POLICE_CLEARANCE' : rawKey
        ) as VerificationCheckType;

        if (!standardKeys.has(rawKey) && !standardKeys.has(normKey)) {
          standardKeys.add(rawKey);
          standardKeys.add(normKey);
          items.push({
            type: normKey,
            stepNumber: items.length + 1,
            order: items.length + 1,
            title: chk.title || rawKey.replace(/_/g, ' '),
            shortTitle: chk.title || rawKey.replace(/_/g, ' '),
            evaluationMethod: (chk.evaluationMethod as VerificationStepDefinition['evaluationMethod']) || (chk.documentMetadata ? 'DOCUMENT_INSPECTION' : 'CERTIFICATE_TRACKING'),
            isDocumentRequired: Boolean(chk.documentMetadata),
            check: chk,
            status: chk.status || 'PENDING',
            isCompleted: chk.status === 'APPROVED',
            isCurrentActionable: chk.status !== 'APPROVED',
            isLocked: false,
            prerequisiteBlockers: [],
          });
        }
      });
    }

    if (isDriverWorkerCategory(dossier?.category, dossier?.categories) && !standardKeys.has('LICENSE')) {
      items.push({
        type: 'LICENSE',
        stepNumber: items.length + 1,
        order: items.length + 1,
        title: 'Commercial / Driving License Verification',
        shortTitle: 'Driving License',
        evaluationMethod: 'DOCUMENT_INSPECTION',
        isDocumentRequired: true,
        status: 'NOT_SUBMITTED',
        isCompleted: false,
        isCurrentActionable: true,
        isLocked: false,
        prerequisiteBlockers: [],
      });
    }

    return items;
  }, [workflow.steps, dossier?.checks, dossier?.category, dossier?.categories]);

  const hasPendingOrInReviewMandatoryChecks = useMemo(() => {
    return mandatoryChecks.some(
      (c) =>
        !c.isPreCheck &&
        c.required &&
        (c.status === 'SUBMITTED' || c.status === 'IN_REVIEW' || c.status === 'RECHECK_DUE')
    );
  }, [mandatoryChecks]);

  // Authoritative approved status strictly determined from backend response & completed checks
  const isApprovedDossier = useMemo(() => {
    if (isApplicationRejected || dossier?.contractInconsistency) return false;
    if (isPostApprovalActiveLifecycle) return true;
    if (hasRejectedMandatoryCheck || hasPendingOrInReviewMandatoryChecks || !allMandatoryPassed) return false;
    return Boolean(
      dossier?.status === 'APPROVED' ||
      dossier?.applicationStatus === 'APPROVED' ||
      dossier?.applicationStatus === 'VERIFIED' ||
      dossier?.applicationStatus === 'ACTIVE' ||
      Boolean(dossier?.activatedAt) ||
      Boolean(dossier?.signedOffAt) ||
      isHistoricallyVerified ||
      isOnboardedSuccess
    );
  }, [
    isApplicationRejected,
    dossier?.contractInconsistency,
    isPostApprovalActiveLifecycle,
    hasRejectedMandatoryCheck,
    hasPendingOrInReviewMandatoryChecks,
    allMandatoryPassed,
    dossier?.status,
    dossier?.applicationStatus,
    dossier?.activatedAt,
    dossier?.signedOffAt,
    isHistoricallyVerified,
    isOnboardedSuccess,
  ]);

  const effectiveKycLevel = useMemo(
    () =>
      deriveEffectiveKycLevel({
        backendLevel: dossier?.level,
        allMandatoryPassed: Boolean(
          allMandatoryPassed || isHistoricallyVerified || isPostApprovalActiveLifecycle || isOnboardedSuccess
        ),
        hasRejectedCheck: hasRejectedMandatoryCheck,
        isApplicationRejected,
        allSubmittedChecksRejected,
        approvedChecksCount,
        hasInReviewOrSubmitted: hasPendingOrInReviewChecks,
        isPostApprovalActiveLifecycle,
      }),
    [
      dossier?.level,
      allMandatoryPassed,
      isHistoricallyVerified,
      isPostApprovalActiveLifecycle,
      isOnboardedSuccess,
      hasRejectedMandatoryCheck,
      isApplicationRejected,
      allSubmittedChecksRejected,
      approvedChecksCount,
      hasPendingOrInReviewChecks,
    ]
  );

  const isWorkerApprovedOrActivated = Boolean(
    isApprovedDossier ||
    isPostApprovalActiveLifecycle ||
    (!dossier?.contractInconsistency &&
      !hasPendingOrInReviewChecks &&
      !hasRejectedMandatoryCheck &&
      (Boolean(dossier?.activatedAt) ||
        String(dossier?.applicationStatus || '').toUpperCase() === 'ACTIVE'))
  );

  // Show overall application rejection when RBAC permits and dossier is an active non-finalized application.
  // Do not gate solely on rejectionAvailability === 'READY' because eligible Pending Review dossiers may have
  // NOT_SUBMITTED checks with checkIds or use the authoritative worker-level reject endpoint.
  const canShowApplicationRejectAction = Boolean(
    canRejectApplication &&
    !isLoading &&
    !isError &&
    dossier &&
    String(dossier.applicationStatus || '').toUpperCase() !== 'DRAFT' &&
    !isApplicationRejected &&
    !isWorkerApprovedOrActivated
  );

  const originalRejectionSummary = useMemo(() => {
    if (!dossier) return null;
    const latestHistory =
      dossier.rejectionHistory && dossier.rejectionHistory.length > 0
        ? dossier.rejectionHistory[dossier.rejectionHistory.length - 1]
        : undefined;
    const rejectedCheck = Object.values(dossier.checks || {}).find((c) => c.status === 'REJECTED');
    const reasonCode =
      dossier.applicationRejection?.reasonCode ||
      dossier.applicationRejection?.category ||
      latestHistory?.reasonCode ||
      (rejectedCheck?.rejectionCode as string | undefined) ||
      (rejectedCheck?.rejectionCategory as string | undefined);
    const remarksText =
      dossier.applicationRejection?.reason ||
      latestHistory?.remarks ||
      dossier.overallRemarks ||
      rejectedCheck?.rejectionRemarks ||
      rejectedCheck?.rejectionMessage;
    const rejectedAt =
      dossier.applicationRejection?.rejectedAt ||
      latestHistory?.rejectedAt ||
      rejectedCheck?.decidedAt ||
      rejectedCheck?.verifiedAt;
    const rejectedBy =
      dossier.applicationRejection?.rejectedBy ||
      latestHistory?.rejectedBy ||
      rejectedCheck?.verifiedBy;
    if (!reasonCode && !remarksText && !rejectedAt) return null;
    return {
      reasonCode,
      remarksText,
      rejectedAt,
      rejectedBy,
    };
  }, [dossier]);

  const canReopenApplication = useMemo(() => {
    return (
      !isReadOnly &&
      isApplicationRejected &&
      !isTerminalDisqualified &&
      canUserReopenRejectedApplication(user, isReadOnly)
    );
  }, [isReadOnly, isApplicationRejected, isTerminalDisqualified, user]);

  // Derived wizard step completion states — strictly determined from authoritative backend records
  const isApplicationValid = useMemo(() => {
    if (!dossier) return false;
    if (dossier.applicationStatus === 'DRAFT') return false;
    return Boolean(dossier.submissionTime || dossier.applicationSubmittedAt || dossier.workerName);
  }, [dossier]);

  // Step 2: Documents readiness strictly derived from required backend document checks
  const docStepReadiness = useMemo(
    () =>
      evaluateDocumentStepReadiness({
        checks: dossier?.checks,
        submittedDocs,
        backendRequiredChecks: dossier?.requiredChecks,
        category: dossier?.category,
        categories: dossier?.categories,
        trustExplicitRequiredChecksOnly,
        isPostApprovalActiveLifecycle,
      }),
    [
      dossier?.checks,
      submittedDocs,
      dossier?.requiredChecks,
      dossier?.category,
      dossier?.categories,
      trustExplicitRequiredChecksOnly,
      isPostApprovalActiveLifecycle,
    ]
  );

  // Step 1: Completed if valid worker application details exist on backend
  const isApplicationStepCompleted = useMemo(() => {
    return isApplicationValid;
  }, [isApplicationValid]);

  // Step 2: Completed ONLY when required document-backed checks are APPROVED and none are rejected/recheck-pending
  const isDocumentsStepCompleted = useMemo(() => {
    if (isHistoricallyVerified || isPostApprovalActiveLifecycle || isOnboardedSuccess) return true;
    return Boolean(docStepReadiness.isComplete && !isApplicationRejected);
  }, [isHistoricallyVerified, isPostApprovalActiveLifecycle, isOnboardedSuccess, docStepReadiness.isComplete, isApplicationRejected]);

  // Step 3: Completed ONLY if all mandatory KYC & background checks (including OTP) have passed in authoritative records
  const isKycStepCompleted = useMemo(() => {
    return Boolean(allMandatoryPassed || isHistoricallyVerified || isPostApprovalActiveLifecycle || isOnboardedSuccess);
  }, [allMandatoryPassed, isHistoricallyVerified, isPostApprovalActiveLifecycle, isOnboardedSuccess]);

  // Step 4: Final Review & Approval is completed ONLY if worker is actually approved/signed off in backend records
  const isFinalApprovalStepCompleted = useMemo(() => {
    if (isApplicationRejected) return false;
    if (isPostApprovalActiveLifecycle || isApprovedDossier || isHistoricallyVerified || isOnboardedSuccess) return true;
    if (hasRejectedMandatoryCheck) return false;
    return Boolean(dossier?.status === 'APPROVED');
  }, [
    isApplicationRejected,
    isPostApprovalActiveLifecycle,
    isApprovedDossier,
    isHistoricallyVerified,
    isOnboardedSuccess,
    hasRejectedMandatoryCheck,
    dossier?.status,
  ]);

  type StepVerificationState = 'COMPLETED' | 'IN_REVIEW' | 'REJECTED' | 'PENDING';

  const getStepStatus = useCallback((stepNum: WizardStep): StepVerificationState => {
    if (!dossier) return 'PENDING';

    switch (stepNum) {
      case 1:
        if (dossier.applicationStatus === 'DRAFT') return 'PENDING';
        return isApplicationStepCompleted ? 'COMPLETED' : 'PENDING';

      case 2:
        if (isHistoricallyVerified || isPostApprovalActiveLifecycle || isOnboardedSuccess) return 'COMPLETED';
        if (isApplicationRejected) {
          if (docStepReadiness.rejectedDocumentTypes.length > 0) return 'REJECTED';
          const hasDocRejection = submittedDocs.some(
            (doc) => doc.checkType && dossier.checks?.[doc.checkType]?.status === 'REJECTED'
          );
          return hasDocRejection ? 'REJECTED' : (docStepReadiness.isComplete ? 'COMPLETED' : 'PENDING');
        }
        if (isDocumentsStepCompleted) return 'COMPLETED';
        if (
          docStepReadiness.recheckPendingDocumentTypes.length > 0 ||
          submittedDocs.some((d) => d.checkType && dossier.checks?.[d.checkType]?.status === 'IN_REVIEW')
        ) {
          return 'IN_REVIEW';
        }
        return 'PENDING';

      case 3:
        if (isKycStepCompleted) return 'COMPLETED';
        if (isApplicationRejected) return 'REJECTED';
        if (hasPendingOrInReviewChecks || dossier.status === 'IN_REVIEW') {
          const anyInReview = Object.values(dossier.checks || {}).some((c) => c.status === 'IN_REVIEW');
          return anyInReview ? 'IN_REVIEW' : 'PENDING';
        }
        return 'PENDING';

      case 4:
        if (isFinalApprovalStepCompleted) return 'COMPLETED';
        if (isApplicationRejected || dossier.status === 'REJECTED') return 'REJECTED';
        if (allMandatoryPassed) return 'IN_REVIEW';
        return 'PENDING';

      default:
        return 'PENDING';
    }
  }, [
    dossier,
    isApplicationStepCompleted,
    isHistoricallyVerified,
    isPostApprovalActiveLifecycle,
    isOnboardedSuccess,
    docStepReadiness.rejectedDocumentTypes.length,
    docStepReadiness.recheckPendingDocumentTypes.length,
    docStepReadiness.isComplete,
    isApplicationRejected,
    submittedDocs,
    isDocumentsStepCompleted,
    isKycStepCompleted,
    hasPendingOrInReviewChecks,
    allMandatoryPassed,
    isFinalApprovalStepCompleted,
  ]);

  // Approve single check mutation
  const openApproveCheckDialog = useCallback(
    (checkId: string, checkType: VerificationCheckType, title: string, chk?: VerificationCheck) => {
      if (approveSubmitLockRef.current) return;
      const rawRef = chk?.referenceNumber || chk?.documentMetadata?.docNumberMasked || '';
      const isGenuineRef = rawRef && !rawRef.includes('XXXX') && !rawRef.includes('*');
      const rawExp = chk?.expiresOn || chk?.documentMetadata?.expiryDate || '';
      const isIsoDate = /^\d{4}-\d{2}-\d{2}$/.test(rawExp.trim());

      setCheckToApprove({
        checkId,
        checkType,
        title,
        existingReference: isGenuineRef ? rawRef.trim() : undefined,
        existingExpiry: isIsoDate ? rawExp.trim() : undefined,
      });

      const initialCallNotes = isReferenceCheckType(checkType)
        ? chk?.contactDetails?.callNotes || dossier?.previousEmployer?.feedback || ''
        : '';
      const initialPoliceRef = isPoliceCheckType(checkType) && isGenuineRef ? rawRef.trim() : '';

      if (isReferenceCheckType(checkType)) {
        setCallNotesInput(chk?.contactDetails?.callNotes || dossier?.previousEmployer?.feedback || '');
        setCallNotesInput(initialCallNotes);
      } else if (isPoliceCheckType(checkType)) {
        setReferenceNumberInput(isGenuineRef ? rawRef.trim() : '');
        setReferenceNumberInput(initialPoliceRef);
        setExpiryDateInput(isIsoDate ? rawExp.trim() : '');
      } else if (isLicenseCheckType(checkType)) {
        setExpiryDateInput(isIsoDate ? rawExp.trim() : '');
      }
      setApprovalValidationError(null);
      setCallNotesValidationError(null);
      setPoliceRefValidationError(null);
      setCallNotesValidationError(
        initialCallNotes.trim() ? validateEmployerReferenceCallNotes(initialCallNotes) : null
      );
      setPoliceRefValidationError(
        initialPoliceRef.trim() ? validatePoliceClearanceReferenceNumber(initialPoliceRef) : null
      );
    },
    [dossier?.previousEmployer?.feedback]
  );

  const ensureCheckClaimedForReview = async (
    checkId: string,
    checkType?: VerificationCheckType,
    forceClaim = false
  ) => {
    if (!checkId || typeof checkId !== 'string' || !checkId.trim()) {
      throw new ValidationError('A valid verification checkId is required before claiming this check.');
    }
    const cleanId = checkId.trim();
    const cachedDossier = queryClient.getQueryData<VerificationDossier>(['verification', 'dossier', dossierId]) || dossier;
    const currentCheck = checkType
      ? cachedDossier?.checks?.[checkType] ||
      (checkType === 'PREVIOUS_EMPLOYMENT' ? cachedDossier?.checks?.['REFERENCE'] : undefined) ||
      (checkType === 'REFERENCE' ? cachedDossier?.checks?.['PREVIOUS_EMPLOYMENT'] : undefined) ||
      (checkType === 'POLICE_VERIFICATION' ? cachedDossier?.checks?.['POLICE_CLEARANCE'] : undefined) ||
      (checkType === 'POLICE_CLEARANCE' ? cachedDossier?.checks?.['POLICE_VERIFICATION'] : undefined)
      : undefined;

    await ensureCheckClaimedForDecision({
      checkId: cleanId,
      checkType,
      currentCheck,
      currentUserId: user?.id,
      forceClaim,
      claimCheck: (id) => verificationRepository.claimCheck(id),
      onClaimResponse: (res) => {
        if (!res) return;
        queryClient.setQueryData<VerificationDossier | undefined>(
          ['verification', 'dossier', dossierId],
          (prev) => applyCheckResponseToDossier(prev || dossier, res, cleanId, checkType)
        );
      },
    });
  };

  // Explicit review claim transition (SUBMITTED -> IN_REVIEW) for resubmitted checks
  const startCheckReviewMutation = useMutation({
    mutationFn: async (checkId: string) => {
      if (isReadOnly) {
        throw new ValidationError('Mutations are prohibited in Review History. Historical records are strictly read-only.');
      }
      if (!canReview) {
        throw new ValidationError('Missing verification review permission.');
      }
      return await verificationRepository.claimCheck(checkId.trim());
    },
    onSuccess: async (response, checkId) => {
      if (response && typeof response === 'object') {
        queryClient.setQueryData<VerificationDossier | undefined>(
          ['verification', 'dossier', dossierId],
          (prev) => applyCheckResponseToDossier(prev || dossier, response, checkId)
        );
      }
      invalidateRelated({ includeDossier: false });
      await refetchDossier();
      showFeedback('success', 'Check moved into review (IN_REVIEW). You can now inspect and approve or reject.', 4000);
    },
    onError: (err: unknown) => {
      const msg = err instanceof Error ? err.message : 'Unable to start review for this check.';
      showFeedback('error', `Start review failed: ${msg}`);
    },
  });

  const approveCheckMutation = useMutation({
    retry: false,
    onMutate: () => {
      clearFeedback();
      setApprovalValidationError(null);
    },
    mutationFn: async ({
      checkId,
      checkType,
      notes,
      metadata,
    }: {
      checkId: string;
      checkType?: VerificationCheckType;
      notes?: string;
      metadata?: { referenceNumber?: string; expiresOn?: string; callNotes?: string; recheckAt?: string };
    }) => {
      if (isReadOnly) {
        throw new ValidationError('Mutations are prohibited in Review History. Historical records are strictly read-only.');
      }
      const latestDossier = queryClient.getQueryData<VerificationDossier>(['verification', 'dossier', dossierId]) || dossier;
      const currentCheck = checkType
        ? latestDossier?.checks?.[checkType] ||
        (checkType === 'PREVIOUS_EMPLOYMENT' ? latestDossier?.checks?.['REFERENCE'] : undefined) ||
        (checkType === 'REFERENCE' ? latestDossier?.checks?.['PREVIOUS_EMPLOYMENT'] : undefined) ||
        (checkType === 'POLICE_VERIFICATION' ? latestDossier?.checks?.['POLICE_CLEARANCE'] : undefined) ||
        (checkType === 'POLICE_CLEARANCE' ? latestDossier?.checks?.['POLICE_VERIFICATION'] : undefined)
        : undefined;
      const currentStatus = currentCheck?.status;

      if (checkType) {
        const reqClassification = classifyCheckRequirement(checkType, {
          check: currentCheck,
          backendRequiredChecks: latestDossier?.requiredChecks,
          category: latestDossier?.category,
          categories: latestDossier?.categories,
          trustExplicitRequiredChecksOnly,
        });
        if (reqClassification === 'NOT_APPLICABLE') {
          throw new ValidationError(
            `${formatCheckTypeLabel(checkType)} is not applicable to ${latestDossier?.category || 'this worker role'} and cannot be approved.`
          );
        }
      }

      if (
        currentStatus === 'APPROVED' ||
        currentStatus === 'REJECTED' ||
        currentStatus === 'NOT_SUBMITTED' ||
        currentCheck?.terminal ||
        isTerminalRejectionCode(currentCheck?.rejectionCode || currentCheck?.rejectionCategory)
      ) {
        throw new ValidationError(
          currentStatus === 'APPROVED'
            ? 'This check is already approved.'
            : currentStatus === 'NOT_SUBMITTED'
              ? 'Check cannot be approved until the worker submits a reviewable document.'
              : 'Rejected checks cannot be approved directly. A new document submission must enter review first.'
        );
      }

      if (isReferenceCheckType(checkType)) {
        const callNotesError = validateEmployerReferenceCallNotes(metadata?.callNotes || '');
        if (callNotesError) {
          throw new ValidationError(callNotesError);
        }
      }
      if (isPoliceCheckType(checkType)) {
        const refError = validatePoliceClearanceReferenceNumber(metadata?.referenceNumber || '');
        if (refError) {
          throw new ValidationError(refError);
        }
      }

      // Claim check via start-review only when required (SUBMITTED, RECHECK_DUE, or unclaimed/stale IN_REVIEW).
      // Never swallow claim failures or proceed unless the check is in IN_REVIEW.
      if (doesCheckRequireStartReview(currentCheck, user?.id)) {
        await ensureCheckClaimedForReview(checkId, checkType, false);
      }

      // 1. Previous employment approval needs at least one CALL note before approve
      const normalizedCallNotes = normalizeEmployerReferenceCallNotes(metadata?.callNotes || '');
      if (isReferenceCheckType(checkType) && normalizedCallNotes !== '') {
        try {
          await verificationRepository.addCheckNote(checkId, normalizedCallNotes, 'CALL');
        } catch (err: unknown) {
          if (isClaimConflictError(err)) {
            await ensureCheckClaimedForReview(checkId, checkType, true);
            await verificationRepository.addCheckNote(checkId, normalizedCallNotes, 'CALL');
          } else {
            throw err;
          }
        }
      }

      // 2. Police clearance requires document number and future expiresOn recorded before approve
      if (isPoliceCheckType(checkType) && (metadata?.referenceNumber || metadata?.expiresOn)) {
        const docDetailsPayload = {
          documentNumber: metadata.referenceNumber?.trim(),
          expiresOn: metadata.expiresOn?.trim(),
        };
        try {
          await verificationRepository.updateDocumentDetails(checkId, docDetailsPayload);
        } catch (err: unknown) {
          if (isClaimConflictError(err)) {
            await ensureCheckClaimedForReview(checkId, checkType, true);
            await verificationRepository.updateDocumentDetails(checkId, docDetailsPayload);
          } else {
            throw err;
          }
        }
      }

      // 3. Commercial / Driving License requires future expiresOn recorded before approve
      if (isLicenseCheckType(checkType) && metadata?.expiresOn) {
        const docDetailsPayload = {
          expiresOn: metadata.expiresOn.trim(),
        };
        try {
          await verificationRepository.updateDocumentDetails(checkId, docDetailsPayload);
        } catch (err: unknown) {
          if (isClaimConflictError(err)) {
            await ensureCheckClaimedForReview(checkId, checkType, true);
            await verificationRepository.updateDocumentDetails(checkId, docDetailsPayload);
          } else {
            throw err;
          }
        }
      }

      const approveMetadata =
        metadata?.expiresOn || metadata?.recheckAt
          ? {
            referenceNumber: metadata.referenceNumber,
            documentNumber: metadata.referenceNumber,
            expiresOn: metadata.expiresOn,
            recheckAt: metadata.recheckAt || metadata.expiresOn,
          }
          : undefined;

      const callApprove = () =>
        approveMetadata
          ? verificationRepository.approveCheck(checkId, checkType, notes, approveMetadata)
          : verificationRepository.approveCheck(checkId, checkType, notes);

      try {
        return await callApprove();
      } catch (err: unknown) {
        // Recover once when claim was missing, stale, or auto-released on backend
        if (isClaimConflictError(err)) {
          await ensureCheckClaimedForReview(checkId, checkType, true);
          return await callApprove();
        }
        throw err;
      }
    },
    onSuccess: async (response, variables) => {
      if (response && typeof response === 'object') {
        queryClient.setQueryData<VerificationDossier | undefined>(
          ['verification', 'dossier', dossierId],
          (prev) => applyCheckResponseToDossier(prev || dossier, response, variables.checkId, variables.checkType)
        );
      }
      setCheckToApprove(null);
      setCheckApproveNotes('');
      setCallNotesInput('');
      setReferenceNumberInput('');
      setExpiryDateInput('');
      setApprovalValidationError(null);
      setCallNotesValidationError(null);
      setPoliceRefValidationError(null);
      invalidateRelated({ includeDossier: false });
      await refetchDossier();
      showFeedback('success', 'Check marked as verified & approved.', 4000);
    },
    onError: async (err: unknown, variables) => {
      const code = (err as { errorCode?: string })?.errorCode;
      const errMessage = (err as Error)?.message || 'Server error occurred';
      const isTransientGatewayOrTimeout =
        err instanceof TimeoutError ||
        (err instanceof NetworkError && !(err instanceof OfflineError)) ||
        err instanceof ConcurrencyConflictError ||
        err instanceof RateLimitExceededError ||
        (err instanceof ServerFailureError &&
          (!code || /^HTTP_50[234]$|^BACKEND_WAKING_UP$/.test(code)));

      // When outcome is uncertain (timeout, network drop, 502/503/504, conflict), refresh authoritative state
      // first so already-persisted approvals reconcile cleanly instead of duplicating non-idempotent POSTs.
      let refreshedPending = false;
      if (isTransientGatewayOrTimeout) {
        try {
          const refreshed = await refetchDossier();
          const refreshedChecks = refreshed.data?.checks;
          if (refreshedChecks) {
            const targetType = variables.checkType;
            const candidateCheck =
              (targetType ? refreshedChecks[targetType] : undefined) ||
              (targetType === 'PREVIOUS_EMPLOYMENT' ? refreshedChecks.REFERENCE : undefined) ||
              (targetType === 'REFERENCE' ? refreshedChecks.PREVIOUS_EMPLOYMENT : undefined) ||
              (targetType === 'POLICE_VERIFICATION' ? refreshedChecks.POLICE_CLEARANCE : undefined) ||
              (targetType === 'POLICE_CLEARANCE' ? refreshedChecks.POLICE_VERIFICATION : undefined) ||
              Object.values(refreshedChecks).find(
                (c) => c && (c.id === variables.checkId || c.checkId === variables.checkId)
              );

            if (candidateCheck?.status === 'APPROVED') {
              setCheckToApprove(null);
              setCheckApproveNotes('');
              setCallNotesInput('');
              setReferenceNumberInput('');
              setExpiryDateInput('');
              setApprovalValidationError(null);
              setCallNotesValidationError(null);
              setPoliceRefValidationError(null);
              invalidateRelated({ includeDossier: false });
              showFeedback('success', 'Check approval confirmed from the server after a temporary connection interruption.', 4000);
              return;
            }
            refreshedPending = true;
          }
        } catch {
          // Keep failure state visible; do not assume approval succeeded
        }
      }

      if (err instanceof RateLimitExceededError && err.retryAfterSeconds && err.retryAfterSeconds > 0) {
        setApprovalCooldownSec(err.retryAfterSeconds);
      }

      if (code === 'APPROVAL_REQUIREMENTS_MISSING') {
        invalidateRelated({ includeDossier: false });
        setApprovalValidationError(
          `Approval requirements missing: ${errMessage}. Enter the Certificate Reference Number and a valid future Expiration Date above before confirming.`
        );
      } else if (refreshedPending) {
        setApprovalValidationError(
          `Approval failed: ${errMessage} Latest check status has been refreshed and remains pending — you may safely retry.`
        );
      } else {
        setApprovalValidationError(`Approval failed: ${errMessage}`);
      }
      showFeedback('error', `Approval failed: ${errMessage}.`);
    },
    onSettled: () => {
      approveSubmitLockRef.current = false;
    },
  });

  // Reject single check mutation
  const rejectCheckMutation = useMutation({
    mutationFn: async ({
      checkId,
      checkType,
      category,
      remarks,
    }: {
      checkId: string;
      checkType?: VerificationCheckType;
      category: RejectionReasonCategory;
      remarks: string;
    }) => {
      if (isReadOnly) {
        throw new ValidationError('Mutations are prohibited in Review History. Historical records are strictly read-only.');
      }
      const latestDossier = queryClient.getQueryData<VerificationDossier>(['verification', 'dossier', dossierId]) || dossier;
      const currentCheck = checkType && latestDossier?.checks?.[checkType] ? latestDossier.checks[checkType] : undefined;
      if (checkType) {
        const reqClassification = classifyCheckRequirement(checkType, {
          check: currentCheck,
          backendRequiredChecks: latestDossier?.requiredChecks,
          category: latestDossier?.category,
          categories: latestDossier?.categories,
          trustExplicitRequiredChecksOnly,
        });
        if (reqClassification === 'NOT_APPLICABLE') {
          throw new ValidationError(
            `${formatCheckTypeLabel(checkType)} is not applicable to ${latestDossier?.category || 'this worker role'} and cannot be rejected.`
          );
        }
      }
      if (
        currentCheck?.status === 'REJECTED' ||
        currentCheck?.status === 'NOT_SUBMITTED' ||
        currentCheck?.terminal ||
        isTerminalRejectionCode(currentCheck?.rejectionCode || currentCheck?.rejectionCategory)
      ) {
        throw new ValidationError('Only submitted or in-review checks can be rejected.');
      }

      if (doesCheckRequireStartReview(currentCheck)) {
        await ensureCheckClaimedForReview(checkId, checkType, false);
      }

      try {
        return await verificationRepository.rejectCheck(checkId, checkType, category, remarks);
      } catch (err: unknown) {
        if (isClaimConflictError(err)) {
          await ensureCheckClaimedForReview(checkId, checkType, true);
          return await verificationRepository.rejectCheck(checkId, checkType, category, remarks);
        }
        throw err;
      }
    },
    onSuccess: async (response, variables) => {
      if (response && typeof response === 'object') {
        queryClient.setQueryData<VerificationDossier | undefined>(
          ['verification', 'dossier', dossierId],
          (prev) => applyCheckResponseToDossier(prev || dossier, response, variables.checkId, variables.checkType)
        );
      }
      setCheckToReject(null);
      setRejectionRemarks('');
      setRejectionError(null);
      invalidateRelated();
      await refetchDossier();
      showFeedback('warning', 'Check rejected and flagged for corrections.', 4000);
    },
    onError: (err: unknown) => {
      const code = (err as { errorCode?: string })?.errorCode;
      let msg = err instanceof Error ? err.message : 'Failed to reject check.';
      if (code === 'CHECK_ALREADY_ASSIGNED' || code === 'CHECK_NOT_ASSIGNED_TO_YOU') {
        msg = (err as Error).message || 'Check assignment conflict. You must claim this check before deciding.';
      } else if (code === 'INVALID_TRANSITION') {
        msg = (err as Error).message || 'Invalid transition: check must be in review before rejection.';
      } else if (code === 'CHECK_DISQUALIFIED') {
        msg = (err as Error).message || 'Check is permanently disqualified.';
      }
      setRejectionError(msg);
      showFeedback('error', `Rejection failed: ${msg}.`);
    },
  });

  // Request re-verification mutation
  const requestRecheckMutation = useMutation({
    mutationFn: async ({
      checkId,
      checkTypes,
      instructions,
    }: {
      checkId: string;
      checkTypes: VerificationCheckType[];
      instructions: string;
    }) => {
      if (isReadOnly) {
        throw new ValidationError('Mutations are prohibited in Review History. Historical records are strictly read-only.');
      }
      if (requestRecheckMutation.isPending) {
        throw new ValidationError('A re-verification request is already in progress.');
      }
      const targetType = checkTypes?.[0];
      const check = targetType ? dossier?.checks?.[targetType] : undefined;
      if (check && hasPendingReVerification(check)) {
        throw new ValidationError('Re-verification is already pending for this document.');
      }
      return await verificationRepository.requestReVerification(checkId, checkTypes, instructions);
    },
    onSuccess: async (res, vars) => {
      setIsRecheckDialogOpen(false);
      setRecheckError(null);

      // Immediately synchronize local dossier query cache with backend re-verification state
      queryClient.setQueryData(
        ['verification', 'dossier', dossierId],
        (old: VerificationDossier | null | undefined): VerificationDossier | null | undefined => {
          if (!old) return old;
          const targetType = vars.checkTypes?.[0] || recheckCheckType;
          if (res && typeof res === 'object' && 'checks' in res && Array.isArray(res.checks)) {
            return applyCheckResponseToDossier(
              old,
              res as AdminWorkerVerificationResponse,
              vars.checkId,
              targetType
            );
          }
          const existingCheck = old.checks?.[targetType];
          const newHistoryItem: VerificationCheckEvent = {
            fromStatus: 'APPROVED',
            toStatus: 'IN_REVIEW',
            actorUserId: user?.id || 'admin-reviewer',
            actorName: user?.name || 'Verification Executive',
            remarks: vars.instructions,
            createdAt: new Date().toISOString(),
          };
          const updatedChecks = { ...old.checks };
          if (existingCheck) {
            updatedChecks[targetType] = {
              ...existingCheck,
              status: 'IN_REVIEW',
              claimedAt: undefined,
              reviewerUserId: undefined,
              rejectionRemarks: vars.instructions,
              history: [...(existingCheck.history || []), newHistoryItem],
            };
          }
          const preserveApproved = hasConfirmedActiveApprovalLifecycle({
            activatedAt: old.activatedAt,
            signedOffAt: old.signedOffAt,
            applicationStatus: old.applicationStatus,
            level: old.level,
          });
          return {
            ...old,
            status: preserveApproved ? 'APPROVED' : 'IN_REVIEW',
            checks: updatedChecks,
          };
        }
      );

      invalidateRelated();
      await refetchDossier();
      const updatedCheck =
        res && typeof res === 'object' && 'checks' in res && Array.isArray(res.checks)
          ? res.checks.find((c) => c.checkId === vars.checkId)
          : undefined;
      const statusLabel = updatedCheck?.status || 'IN_REVIEW';
      const levelLabel = res && typeof res === 'object' && 'level' in res && res.level ? ` (Level: ${res.level})` : '';
      showFeedback(
        'success',
        `Re-verification requested for ${recheckDocTitle || formatCheckTypeLabel(vars.checkTypes[0])}. Backend status: ${statusLabel}${levelLabel}.`,
        6000
      );
    },
    onError: (err: Error) => {
      const msg = err.message || 'Server error occurred';
      setRecheckError(msg);
      showFeedback('error', `Re-verification request failed: ${msg}.`);
    },
  });

  // Final approval mutation (signs off verification + activates worker)
  const finalApproveMutation = useMutation({
    mutationFn: async ({ workerId, notes }: { workerId: string; notes?: string }) => {
      if (isReadOnly) {
        throw new ValidationError('Mutations are prohibited in Review History. Historical records are strictly read-only.');
      }
      if (
        isApplicationRejected ||
        hasRejectedMandatoryCheck ||
        !allMandatoryPassed ||
        Boolean(dossier?.contractInconsistency) ||
        !canApproveWorker
      ) {
        throw new ValidationError(
          'Final approval is blocked until all mandatory verification checks pass without blocking rejections.'
        );
      }
      return await verificationRepository.approveApplicationAndOnboardWorker(workerId, notes);
    },
    onSuccess: async (data, variables) => {
      setIsConfirmFinalApproveOpen(false);
      setFinalApprovalError(null);
      setFinalApprovalNotes('');
      const workerName = dossier?.workerName || 'Worker';
      const targetWorkerId = dossier?.workerId || dossierId;
      const isActivated = data.activated !== false;
      const confirmedSignedOffAt = data.signedOffAt || data.acceptedAt || new Date().toISOString();
      const confirmedActivatedAt = isActivated
        ? (data.activatedAt || new Date().toISOString())
        : undefined;
      const confirmedAppStatus =
        data.applicationStatus || data.status || (isActivated ? 'ACTIVE' : 'VERIFIED');
      const confirmedLevel = data.level || 'VERIFIED';

      const applyApprovedFields = (prev: VerificationDossier | undefined): VerificationDossier | undefined => {
        if (!prev) return prev;
        return {
          ...prev,
          status: 'APPROVED',
          level: confirmedLevel,
          applicationStatus: confirmedAppStatus as VerificationDossier['applicationStatus'],
          signedOffAt: prev.signedOffAt || confirmedSignedOffAt,
          signedOffBy: prev.signedOffBy || data.signedOffBy || user?.name,
          ...(isActivated
            ? {
                accountStatus: 'ACTIVE',
                activatedAt: prev.activatedAt || confirmedActivatedAt,
              }
            : {}),
          approvalHistory:
            prev.approvalHistory && prev.approvalHistory.length > 0
              ? prev.approvalHistory
              : [
                  {
                    approvedAt: confirmedSignedOffAt,
                    approvedBy: data.signedOffBy || user?.name,
                    remarks: variables.notes,
                  },
                ],
        };
      };

      // Update query cache immediately with authoritative approval fields
      queryClient.setQueryData(['verification', 'dossier', dossierId], applyApprovedFields);

      setOnboardedResult({
        workerName,
        workerId: targetWorkerId,
        verificationStatus: 'APPROVED',
        activationStatus: isActivated ? (data.status || 'ACTIVE') : 'ACTIVATION_PENDING',
      });
      setIsOnboardedSuccess(true);

      invalidateRelated({ includeDossier: false });
      queryClient.invalidateQueries({ queryKey: ['verification-dossier', dossierId] });
      queryClient.invalidateQueries({ queryKey: ['verification', 'queue'] });
      queryClient.invalidateQueries({ queryKey: ['workers'] });

      try {
        const refetched = await refetchDossier();
        const refetchedData = refetched.data;
        if (
          !refetchedData ||
          (refetchedData.status !== 'APPROVED' &&
            !refetchedData.signedOffAt &&
            !refetchedData.activatedAt &&
            refetchedData.applicationStatus !== 'VERIFIED' &&
            refetchedData.applicationStatus !== 'ACTIVE')
        ) {
          queryClient.setQueryData(['verification', 'dossier', dossierId], (curr: VerificationDossier | undefined) =>
            applyApprovedFields(refetchedData || curr || dossier || undefined)
          );
        }
      } catch {
        // Keep authoritative approval fields from the confirmed sign-off response
      }

      if (isActivated) {
        window.dispatchEvent(
          new CustomEvent('sevanest:toast', {
            detail: {
              type: 'success',
              message: `${workerName} has been successfully approved and activated as a SevaNest worker.`,
            },
          })
        );
      } else {
        // Sign-off completed; activation either skipped (lacks worker.activate) or failed
        window.dispatchEvent(
          new CustomEvent('sevanest:toast', {
            detail: {
              type: data.activationError ? 'warning' : 'success',
              message: data.activationError
                ? `${workerName} verification sign-off completed, but worker activation could not be completed: ${data.activationError}.`
                : `${workerName} verification sign-off completed (VERIFIED). Platform activation remains a separate lifecycle step.`,
            },
          })
        );
      }
    },
    onError: (err: Error) => {
      // Retain popup on failure, display actual error
      setIsConfirmFinalApproveOpen(true);
      setFinalApprovalError(
        `Final approval failed: ${err.message || 'The backend operation could not be completed'}. Local state preserved without simulated onboarding.`
      );
    },
  });

  // Reject application mutation
  const rejectApplicationMutation = useMutation({
    mutationFn: async ({
      workerId,
      category,
      remarks,
    }: {
      workerId: string;
      category: RejectionReasonCategory | string;
      remarks: string;
    }) => {
      if (isReadOnly) {
        throw new ValidationError('Mutations are prohibited in Review History. Historical records are strictly read-only.');
      }
      if (!canRejectApplication || !hasPermission(user?.permissions, PERMISSIONS.WORKER_REJECT)) {
        throw new ForbiddenError('You do not have permission to perform this action.');
      }
      return await verificationRepository.rejectWorker(workerId, category, remarks);
    },
    onSuccess: async (res, variables) => {
      setIsConfirmRejectApplicationOpen(false);
      resetRejectApplicationState();
      clearWorkerEnrichmentCache();

      const resRecord = res && typeof res === 'object' ? (res as unknown as Record<string, unknown>) : undefined;
      const resAppStatus = resRecord?.applicationStatus ? String(resRecord.applicationStatus).toUpperCase() : undefined;
      const resStatus = resRecord?.status ? String(resRecord.status).toUpperCase() : undefined;
      const resLevel = resRecord?.level ? String(resRecord.level).toUpperCase() : undefined;
      const hasTerminalInRes =
        Array.isArray(resRecord?.checks) &&
        (resRecord.checks as Array<Record<string, unknown>>).some(
          (c) =>
            String(c.status || '').toUpperCase() === 'REJECTED' &&
            (c.terminal === true || isTerminalRejectionCode(String(c.rejectionCode || '')))
        );

      const confirmedAppRejection =
        resAppStatus === 'REJECTED' ||
        resStatus === 'REJECTED' ||
        resLevel === 'REJECTED' ||
        hasTerminalInRes ||
        (!resRecord && isTerminalRejectionCode(variables.category));

      queryClient.setQueryData(['verification', 'dossier', dossierId], (old: VerificationDossier | undefined) => {
        if (!old) return old;
        if (confirmedAppRejection) {
          return {
            ...old,
            status: 'REJECTED',
            applicationStatus: 'REJECTED',
            level: 'REJECTED',
          };
        }
        return {
          ...old,
          status: resAppStatus === 'ACTION_REQUIRED' ? 'ACTION_REQUIRED' : old.status,
          applicationStatus: resAppStatus || old.applicationStatus,
          level: resLevel || old.level,
        };
      });

      invalidateRelated();
      queryClient.invalidateQueries({ queryKey: ['verification', 'dossier', dossierId] });
      queryClient.invalidateQueries({ queryKey: ['verification-dossier', dossierId] });
      queryClient.invalidateQueries({ queryKey: ['verification', 'queue'] });
      queryClient.invalidateQueries({ queryKey: ['verification'] });
      queryClient.invalidateQueries({ queryKey: ['workers'] });
      await refetchDossier();

      const workerName = dossier?.workerName || 'Worker';
      if (confirmedAppRejection) {
        window.dispatchEvent(
          new CustomEvent('sevanest:toast', {
            detail: {
              type: 'error',
              message: `Worker application for ${workerName} has been rejected.`,
            },
          })
        );
        clearFeedback();
      } else {
        showFeedback(
          'warning',
          'Worker application remained in ACTION_REQUIRED. Backend confirmation is required to mark the application as REJECTED.'
        );
      }
    },
    onError: (err: unknown) => {
      setRejectApplicationError(formatWorkerRejectionError(err));
    },
  });

  const targetAuditWorkerId = dossier?.workerId || dossierId;
  const shouldFetchAuditEvents = Boolean(
    canAudit &&
    targetAuditWorkerId &&
    verificationRepository.getApplicationAuditEvents &&
    (hasReopenedInSession ||
      isApplicationRejected ||
      hasRejectedCheck ||
      Boolean(dossier?.rejectionHistory?.length) ||
      Boolean(dossier?.reconsiderationHistory?.length))
  );

  const { data: applicationAuditEvents = [] } = useQuery({
    queryKey: ['verification', 'audit', targetAuditWorkerId],
    queryFn: async () => {
      if (!verificationRepository.getApplicationAuditEvents || !targetAuditWorkerId) {
        return [];
      }
      return await verificationRepository.getApplicationAuditEvents(targetAuditWorkerId);
    },
    enabled: shouldFetchAuditEvents,
    staleTime: 0,
  });

  const isReopenedApplication = useMemo(() => {
    if (isApplicationRejected || !dossier) return false;
    return Boolean(
      hasReopenedInSession ||
      (dossier.reconsiderationHistory && dossier.reconsiderationHistory.length > 0) ||
      applicationAuditEvents.some((ev) => ev.action === 'worker.reconsider')
    );
  }, [isApplicationRejected, dossier, hasReopenedInSession, applicationAuditEvents]);

  // Reopen application mutation (Super Admin only)
  const reopenApplicationMutation = useMutation({
    mutationFn: async ({
      workerId,
      remarks,
    }: {
      workerId: string;
      remarks: string;
    }) => {
      if (isReadOnly) {
        throw new ValidationError('Mutations are prohibited in Review History. Historical records are strictly read-only.');
      }
      if (!canUserReopenRejectedApplication(user, isReadOnly)) {
        throw new ForbiddenError('Only Super Admin users holding worker.reconsider permission may reopen rejected applications.');
      }
      return await verificationRepository.reconsiderApplication(workerId, remarks);
    },
    onSuccess: async (res, variables) => {
      setIsConfirmReopenOpen(false);
      setReopenApplicationError(null);
      setRejectApplicationError(null);
      setFinalApprovalError(null);
      setRecheckError(null);
      setHasReopenedInSession(true);

      // Preserve existing rejection history and apply authoritative backend response status
      const nextAppStatus = res?.applicationStatus ? String(res.applicationStatus).toUpperCase() : undefined;
      const nextLevel = res?.level ? String(res.level).toUpperCase() : undefined;
      const isResetActiveCycle =
        nextAppStatus !== 'ACTION_REQUIRED' &&
        nextAppStatus !== 'CORRECTIONS_REQUIRED' &&
        nextAppStatus !== 'REJECTED';
      const nextDerivedStatus: VerificationDossier['status'] =
        nextAppStatus === 'ACTION_REQUIRED' || nextAppStatus === 'CORRECTIONS_REQUIRED'
          ? 'ACTION_REQUIRED'
          : nextAppStatus === 'SUBMITTED' || nextAppStatus === 'PENDING_REVIEW' || nextAppStatus === 'NOT_STARTED'
            ? 'PENDING_REVIEW'
            : 'IN_REVIEW';

      queryClient.setQueryData<VerificationDossier | undefined>(
        ['verification', 'dossier', dossierId],
        (prev) => {
          if (!prev) return prev;
          const preservedRejectionHistory =
            prev.rejectionHistory && prev.rejectionHistory.length > 0
              ? prev.rejectionHistory
              : originalRejectionSummary
                ? [
                  {
                    rejectedAt: originalRejectionSummary.rejectedAt || new Date().toISOString(),
                    rejectedBy: originalRejectionSummary.rejectedBy,
                    reasonCode: originalRejectionSummary.reasonCode,
                    remarks: originalRejectionSummary.remarksText,
                    terminal: false,
                  },
                ]
                : undefined;

          // Apply authoritative check updates from backend response when present
          let nextChecks = prev.checks;
          if (Array.isArray(res?.checks) && prev.checks) {
            const updatedChecks = { ...prev.checks };
            res.checks.forEach((rawResChk) => {
              const rawType = String(rawResChk.checkType || '').toUpperCase();
              const normType =
                rawType === 'PREVIOUS_EMPLOYMENT'
                  ? 'REFERENCE'
                  : rawType === 'POLICE_VERIFICATION'
                    ? 'POLICE_CLEARANCE'
                    : rawType;
              const matchKey = (
                updatedChecks[normType as VerificationCheckType]
                  ? normType
                  : updatedChecks[rawType as VerificationCheckType]
                    ? rawType
                    : Object.keys(updatedChecks).find(
                      (k) =>
                        rawResChk.checkId &&
                        (updatedChecks[k as VerificationCheckType]?.id === rawResChk.checkId ||
                          updatedChecks[k as VerificationCheckType]?.checkId === rawResChk.checkId)
                    )
              ) as VerificationCheckType | undefined;

              if (matchKey && updatedChecks[matchKey]) {
                const existing = updatedChecks[matchKey];
                const rawStatus = String(rawResChk.status || '').toUpperCase();
                const normalizedCheckStatus: VerificationCheck['status'] =
                  rawStatus === 'REJECTED' ||
                    rawStatus === 'APPROVED' ||
                    rawStatus === 'IN_REVIEW' ||
                    rawStatus === 'RECHECK_DUE' ||
                    rawStatus === 'SUBMITTED' ||
                    rawStatus === 'NOT_SUBMITTED'
                    ? rawStatus
                    : 'PENDING';
                const clearedRejectionFields =
                  normalizedCheckStatus !== 'REJECTED'
                    ? {
                      rejectionCode: undefined,
                      rejectionCategory: undefined,
                      rejectionRemarks: undefined,
                      rejectionMessage: undefined,
                      reviewerUserId: undefined,
                      claimedAt: undefined,
                      terminal: false,
                    }
                    : {};
                updatedChecks[matchKey] = {
                  ...existing,
                  status: normalizedCheckStatus,
                  ...clearedRejectionFields,
                };
              }
            });
            nextChecks = updatedChecks;
          }

          const preservedReconsiderationHistory =
            prev.reconsiderationHistory && prev.reconsiderationHistory.length > 0
              ? prev.reconsiderationHistory
              : [
                {
                  reconsideredAt: new Date().toISOString(),
                  reconsideredBy: user?.name || 'Super Administrator',
                  remarks: variables.remarks,
                },
              ];

          return {
            ...prev,
            status: nextDerivedStatus,
            applicationStatus: (nextAppStatus || 'UNDER_REVIEW') as VerificationDossier['applicationStatus'],
            level: nextLevel || 'IN_PROGRESS',
            applicationRejection: nextAppStatus === 'REJECTED' ? prev.applicationRejection : null,
            overallRemarks:
              prev.overallRemarks && prev.overallRemarks === originalRejectionSummary?.remarksText
                ? undefined
                : prev.overallRemarks,
            ...(isResetActiveCycle
              ? {
                reviewerUserId: undefined,
                claimedAt: undefined,
                assignedReviewer: undefined,
              }
              : {}),
            signedOffAt: undefined,
            signedOffBy: undefined,
            activatedAt: undefined,
            checks: nextChecks,
            rejectionHistory: preservedRejectionHistory,
            reconsiderationHistory: preservedReconsiderationHistory,
          };
        }
      );

      invalidateRelated();
      queryClient.invalidateQueries({ queryKey: ['notifications'] });
      queryClient.invalidateQueries({ queryKey: ['verification', 'audit', targetAuditWorkerId] });
      await refetchDossier();
      setCurrentStep(1);
      const workerName = dossier?.workerName || 'Worker';
      window.dispatchEvent(
        new CustomEvent('sevanest:toast', {
          detail: {
            type: 'success',
            message: `Application for ${workerName} reopened. Ready for verification workflow.`,
          },
        })
      );
      showFeedback('success', `Application for ${workerName} reopened successfully. Ready for verification workflow.`, 4000);
    },
    onError: (err: unknown) => {
      const msg = (err as Error)?.message || 'Failed to reopen application.';
      setReopenApplicationError(msg);
    },
  });

  // Global reference-counted modal scroll lock
  useBodyScrollLock(true);

  // Modal accessibility: keyboard listener
  useEffect(() => {
    const handleKeyDown = (e: { key: string }) => {
      if (e.key === 'Escape') {
        if (reopenCheckToConfirm) {
          setReopenCheckToConfirm(null);
          return;
        }
        if (rejectionDetailsCheckType) {
          setRejectionDetailsCheckType(null);
          return;
        }
        if (isDocPreviewOpen) {
          setIsDocPreviewOpen(false);
          return;
        }
        if (isConfirmFinalApproveOpen) {
          setIsConfirmFinalApproveOpen(false);
          return;
        }
        if (isConfirmRejectApplicationOpen) {
          setIsConfirmRejectApplicationOpen(false);
          return;
        }
        if (isConfirmReopenOpen) {
          if (!reopenApplicationMutation.isPending) {
            setIsConfirmReopenOpen(false);
          }
          return;
        }
        if (checkToReject) {
          setCheckToReject(null);
          return;
        }
        if (checkToApprove) {
          setCheckToApprove(null);
          return;
        }
        if (isRecheckDialogOpen) {
          setIsRecheckDialogOpen(false);
          return;
        }
        onClose();
      }
    };

    window.addEventListener('keydown', handleKeyDown);

    return () => {
      window.removeEventListener('keydown', handleKeyDown);
      if (triggerElement && typeof triggerElement.focus === 'function') {
        triggerElement.focus();
      }
    };
  }, [
    checkToApprove,
    checkToReject,
    isConfirmFinalApproveOpen,
    isConfirmRejectApplicationOpen,
    isConfirmReopenOpen,
    reopenApplicationMutation.isPending,
    isDocPreviewOpen,
    isRecheckDialogOpen,
    onClose,
    rejectionDetailsCheckType,
    reopenCheckToConfirm,
    triggerElement,
  ]);

  // Focus close button on mount
  useEffect(() => {
    if (closeButtonRef.current) {
      closeButtonRef.current.focus();
    }
  }, []);

  // Trap keyboard focus within modal
  const handleModalKeyDown = (e: React.KeyboardEvent) => {
    if (e.key === 'Tab') {
      const modalEl = modalContentRef.current;
      if (!modalEl) return;
      const focusables = Array.from(
        modalEl.querySelectorAll<HTMLElement>(
          'button:not([disabled]), [href], input:not([disabled]), select:not([disabled]), textarea:not([disabled]), [tabindex]:not([tabindex="-1"])'
        )
      );
      if (focusables.length === 0) return;
      const firstEl = focusables[0];
      const lastEl = focusables[focusables.length - 1];

      if (e.shiftKey) {
        if (document.activeElement === firstEl) {
          e.preventDefault();
          lastEl.focus();
        }
      } else {
        if (document.activeElement === lastEl) {
          e.preventDefault();
          firstEl.focus();
        }
      }
    }
  };

  const isDocDecisionInFlight = Boolean(
    approveCheckMutation.isPending ||
    rejectCheckMutation.isPending ||
    requestRecheckMutation.isPending ||
    startCheckReviewMutation.isPending
  );

  // Prevent landing/remaining on Step 3+ if required Step 2 documents become incomplete on refresh/recheck,
  // or remaining on Step 4 when mandatory verification criteria are blocked/rejected (stale UI protection).
  useEffect(() => {
    if (
      !isLoading &&
      !isReadOnly &&
      !isHistoricallyVerified &&
      !isApplicationRejected &&
      !isApprovedDossier
    ) {
      if (currentStep >= 3 && !docStepReadiness.isComplete) {
        setCurrentStep(2);
      } else if (currentStep === 4 && (!allMandatoryPassed || hasRejectedMandatoryCheck)) {
        setCurrentStep(3);
      }
    }
  }, [
    isLoading,
    isReadOnly,
    isHistoricallyVerified,
    isApplicationRejected,
    isApprovedDossier,
    currentStep,
    docStepReadiness.isComplete,
    allMandatoryPassed,
    hasRejectedMandatoryCheck,
  ]);

  // Step 3 mandatory KYC validation summary (ignores optional checks unless explicitly required)
  const step3Validation = useMemo(() => {
    const empty = {
      isBlocked: false,
      kind: null as 'rejected' | 'incomplete' | 'in_flight' | null,
      rejectedRequiredTitles: [] as string[],
      incompleteRequiredTitles: [] as string[],
      message: null as string | null,
    };
    if (isReadOnly || isHistoricallyVerified || isApplicationRejected || isApprovedDossier) {
      return empty;
    }

    const rejectedTitles: string[] = [];
    const incompleteTitles: string[] = [];

    mandatoryChecks.forEach((item) => {
      if (!item.required) return;
      if (item.status === 'REJECTED') {
        rejectedTitles.push(item.title);
      } else if (item.isPreCheck ? item.status !== 'PASSED' : item.status !== 'APPROVED') {
        incompleteTitles.push(item.title);
      }
    });

    const upperStatus = String(dossier?.status || '').trim().toUpperCase();
    const upperAppStatus = String(dossier?.applicationStatus || '').trim().toUpperCase();
    const hasCorrectionStatus =
      upperStatus === 'ACTION_REQUIRED' ||
      upperStatus === 'CORRECTIONS_REQUIRED' ||
      upperAppStatus === 'ACTION_REQUIRED' ||
      upperAppStatus === 'CORRECTIONS_REQUIRED';

    const requiredMandatoryTypes = new Set(
      mandatoryChecks.filter((m) => m.required).map((m) => m.type)
    );
    const rejectedDocBlockers = docStepReadiness.rejectedDocumentTypes
      .filter((t) => !requiredMandatoryTypes.has(t))
      .map((t) => formatCheckTypeLabel(t));
    const combinedRejected = Array.from(new Set([...rejectedTitles, ...rejectedDocBlockers]));

    const incompleteDocBlockers = [
      ...docStepReadiness.missingDocumentTypes,
      ...docStepReadiness.pendingDocumentTypes,
      ...docStepReadiness.recheckPendingDocumentTypes,
    ]
      .filter((t) => !requiredMandatoryTypes.has(t))
      .map((t) => formatCheckTypeLabel(t));

    if (
      combinedRejected.length > 0 ||
      (hasRejectedMandatoryCheck && incompleteTitles.length === 0) ||
      (hasCorrectionStatus && incompleteTitles.length === 0 && incompleteDocBlockers.length === 0)
    ) {
      const names = combinedRejected.join(', ');
      return {
        isBlocked: true,
        kind: 'rejected' as const,
        rejectedRequiredTitles: combinedRejected,
        incompleteRequiredTitles: incompleteTitles,
        message: names
          ? `Cannot proceed: One or more required KYC checks have been rejected (${names}). Please review the rejected checks and complete the required corrections.`
          : 'Cannot proceed: One or more required KYC checks have been rejected or require corrections. Please review the rejected checks and complete the required corrections.',
      };
    }

    const combinedIncomplete = Array.from(new Set([...incompleteTitles, ...incompleteDocBlockers]));
    if (combinedIncomplete.length > 0 || !docStepReadiness.isComplete || !allMandatoryPassed || dossier?.contractInconsistency) {
      const names = combinedIncomplete.join(', ');
      return {
        isBlocked: true,
        kind: 'incomplete' as const,
        rejectedRequiredTitles: combinedRejected,
        incompleteRequiredTitles: combinedIncomplete,
        message: names
          ? `Cannot proceed: Some required KYC checks are still pending or incomplete (${names}). Please complete the required verification checks before continuing.`
          : 'Cannot proceed: Some required KYC checks are still pending or incomplete. Please complete the required verification checks before continuing.',
      };
    }

    if (isDocDecisionInFlight) {
      return {
        isBlocked: true,
        kind: 'in_flight' as const,
        rejectedRequiredTitles: [] as string[],
        incompleteRequiredTitles: [] as string[],
        message: 'Cannot proceed yet: Verification check updates are still saving. Please wait a moment before continuing.',
      };
    }

    return empty;
  }, [
    isReadOnly,
    isHistoricallyVerified,
    isApplicationRejected,
    isApprovedDossier,
    mandatoryChecks,
    dossier?.status,
    dossier?.applicationStatus,
    dossier?.contractInconsistency,
    docStepReadiness.rejectedDocumentTypes,
    docStepReadiness.missingDocumentTypes,
    docStepReadiness.pendingDocumentTypes,
    docStepReadiness.recheckPendingDocumentTypes,
    docStepReadiness.isComplete,
    hasRejectedMandatoryCheck,
    allMandatoryPassed,
    isDocDecisionInFlight,
  ]);

  // Automatically clear or refresh Step 3 validation alert when check state changes or user leaves Step 3
  useEffect(() => {
    if (currentStep !== 3 || !step3Validation.isBlocked) {
      setStep3NextValidationError(null);
      return;
    }
    setStep3NextValidationError((prev) => (prev ? step3Validation.message : prev));
  }, [currentStep, step3Validation.isBlocked, step3Validation.message]);

  const triggerStep3BlockedFeedback = () => {
    const fallbackMsg =
      step3Validation.message ||
      'Cannot proceed: Complete all required KYC verification checks before continuing to Step 4.';
    setStep3NextValidationError(fallbackMsg);
    if (typeof window !== 'undefined' && step3ValidationAlertRef.current?.scrollIntoView) {
      step3ValidationAlertRef.current.scrollIntoView({ behavior: 'smooth', block: 'nearest' });
    }
  };

  // Safe navigation handlers (strict 4-step workflow progression)
  const canAdvanceFromStep = (step: WizardStep): boolean => {
    if (isReadOnly || isHistoricallyVerified || isApplicationRejected || isApprovedDossier) return true;
    if (step === 1) return isApplicationValid;
    if (step === 2) return docStepReadiness.isComplete && !isDocDecisionInFlight;
    if (step === 3) {
      return (
        docStepReadiness.isComplete &&
        allMandatoryPassed &&
        !hasRejectedMandatoryCheck &&
        !isDocDecisionInFlight
      );
    }
    return false;
  };

  const handleStepClick = (targetStep: WizardStep) => {
    if (targetStep === currentStep) return;
    if (isReadOnly || isHistoricallyVerified || isApplicationRejected || isApprovedDossier) {
      setCurrentStep(targetStep);
      return;
    }
    // Allow clicking backwards at any time (respecting Step 2 lock if jumping back from Step 4 to 3 would violate Step 2)
    if (targetStep < currentStep) {
      if (targetStep === 3 && (!docStepReadiness.isComplete || isDocDecisionInFlight)) {
        return;
      }
      setCurrentStep(targetStep);
      return;
    }
    // Enforce backend prerequisite gates when advancing forward
    if (targetStep === 2 && isApplicationValid) {
      setCurrentStep(2);
    } else if (targetStep === 3 && isApplicationValid && docStepReadiness.isComplete && !isDocDecisionInFlight) {
      setCurrentStep(3);
    } else if (
      targetStep === 4 &&
      isApplicationValid &&
      docStepReadiness.isComplete &&
      allMandatoryPassed &&
      !hasRejectedMandatoryCheck &&
      !isDocDecisionInFlight
    ) {
      setStep3NextValidationError(null);
      setCurrentStep(4);
    } else if (targetStep === 4 && currentStep === 3) {
      triggerStep3BlockedFeedback();
    }
  };

  const handleNext = () => {
    if (currentStep === 3 && !canAdvanceFromStep(3)) {
      triggerStep3BlockedFeedback();
      return;
    }
    if (currentStep < 4 && canAdvanceFromStep(currentStep)) {
      const nextStep = (currentStep + 1) as WizardStep;
      if (nextStep === 4 && !isReadOnly && !isHistoricallyVerified && !isApplicationRejected && !isApprovedDossier && (!allMandatoryPassed || hasRejectedMandatoryCheck)) {
        triggerStep3BlockedFeedback();
        return;
      }
      setStep3NextValidationError(null);
      setCurrentStep(nextStep);
    }
  };

  const handlePrevious = () => {
    if (currentStep > 1) {
      const prevStep = (currentStep - 1) as WizardStep;
      setCurrentStep(prevStep);
    }
  };

  // Primary mobile number rendered masked by default with accessible reveal toggle (DEF-001)
  const displayMobileNumber = dossier?.phone || dossier?.phoneMasked || '';

  return (
    <div
      role="dialog"
      aria-modal="true"
      aria-labelledby="review-modal-title"
      className="verification-dossier-modal-backdrop"
      onClick={onClose}
      onKeyDown={handleModalKeyDown}
      style={{
        position: 'fixed',
        inset: 0,
        backgroundColor: 'rgba(15, 23, 42, 0.65)',
        backdropFilter: 'blur(3px)',
        display: 'flex',
        alignItems: 'center',
        justifyContent: 'center',
        zIndex: 950,
        padding: 'clamp(8px, 2vw, 20px)',
      }}
    >
      <div
        ref={modalContentRef}
        className="verification-dossier-modal-content"
        onClick={(e) => e.stopPropagation()}
        style={{
          backgroundColor: 'var(--color-surface)',
          borderRadius: 'var(--radius-xl)',
          boxShadow: '0 25px 60px -15px rgba(0, 0, 0, 0.35), 0 0 0 1px var(--color-border)',
          border: '1px solid var(--color-border)',
          width: 'min(96vw, 1050px)',
          maxWidth: '1050px',
          maxHeight: 'min(94vh, 920px)',
          height: 'min(94vh, 920px)',
          display: 'flex',
          flexDirection: 'column',
          overflow: 'hidden',
          position: 'relative',
        }}
      >
        {/* Loading State */}
        {isLoading && (
          <div
            style={{
              padding: 'var(--space-12)',
              display: 'flex',
              flexDirection: 'column',
              alignItems: 'center',
              justifyContent: 'center',
              height: '100%',
            }}
          >
            <LoadingSpinner message="Loading worker verification details..." />
            <button
              ref={closeButtonRef}
              onClick={onClose}
              aria-label="Close dossier view"
              title="Close dossier"
              style={{
                marginTop: 'var(--space-4)',
                padding: 'var(--space-2) var(--space-4)',
                borderRadius: 'var(--radius-md)',
                border: '1px solid var(--color-border)',
                backgroundColor: 'var(--color-bg-subtle)',
                cursor: 'pointer',
                fontSize: 'var(--font-size-xs)',
              }}
            >
              Close
            </button>
          </div>
        )}

        {/* Error or Not Found State */}
        {(isError || !dossier) && !isLoading && (
          <div
            style={{
              padding: 'var(--space-10)',
              display: 'flex',
              flexDirection: 'column',
              alignItems: 'center',
              justifyContent: 'center',
              height: '100%',
              textAlign: 'center',
              gap: 'var(--space-4)',
            }}
          >
            <div
              style={{
                width: '48px',
                height: '48px',
                borderRadius: '50%',
                backgroundColor: 'var(--color-error-bg)',
                color: 'var(--color-error-dark)',
                display: 'flex',
                alignItems: 'center',
                justifyContent: 'center',
              }}
            >
              <AlertTriangle size={24} />
            </div>
            <div>
              <h3 style={{ fontSize: 'var(--font-size-lg)', fontWeight: 700, margin: '0 0 var(--space-2) 0' }}>
                Unable to Retrieve Worker Application
              </h3>
              <p style={{ color: 'var(--color-text-secondary)', fontSize: 'var(--font-size-sm)', maxWidth: '420px', margin: 0 }}>
                {(dossierError as Error)?.message || 'The verification application could not be loaded from the backend.'}
              </p>
            </div>
            <div style={{ display: 'flex', gap: 'var(--space-3)' }}>
              <button
                onClick={() => refetchDossier()}
                style={{
                  padding: 'var(--space-2) var(--space-4)',
                  borderRadius: 'var(--radius-md)',
                  border: '1px solid var(--color-border)',
                  backgroundColor: 'var(--color-surface)',
                  fontWeight: 600,
                  cursor: 'pointer',
                }}
              >
                Retry
              </button>
              <button
                ref={closeButtonRef}
                onClick={onClose}
                aria-label="Close dossier view"
                title="Close dossier"
                style={{
                  padding: 'var(--space-2) var(--space-4)',
                  borderRadius: 'var(--radius-md)',
                  backgroundColor: 'var(--color-brand-600)',
                  color: '#fff',
                  border: 'none',
                  fontWeight: 600,
                  cursor: 'pointer',
                }}
              >
                Close
              </button>
            </div>
          </div>
        )}

        {/* Successful Content */}
        {!isLoading && !isError && dossier && (
          <>
            {/* Modal Header */}
            <div
              style={{
                flexShrink: 0,
                padding: 'var(--space-3) var(--space-6)',
                borderBottom: '1px solid var(--color-border)',
                backgroundColor: 'var(--color-bg-subtle)',
                display: 'flex',
                flexDirection: 'column',
                gap: 'var(--space-2)',
              }}
            >
              <div
                className="modal-header-container"
                style={{
                  padding: 0,
                  backgroundColor: 'transparent',
                  borderBottom: 'none',
                }}
              >
                <div className="modal-header-content">
                  <div style={{ display: 'flex', alignItems: 'center', gap: 'var(--space-2)', flexWrap: 'wrap' }}>
                    <h2
                      id="review-modal-title"
                      style={{
                        fontSize: 'var(--font-size-base)',
                        fontWeight: 800,
                        color: 'var(--color-text-primary)',
                        margin: 0,
                        wordBreak: 'break-word',
                      }}
                    >
                      Verification Dossier: {dossier.workerName}
                    </h2>
                    <div style={{ display: 'inline-flex', alignItems: 'center', gap: '4px' }}>
                      <span style={{ fontSize: '11px', color: 'var(--color-text-secondary)', fontWeight: 600 }}>App Status:</span>
                      <StatusBadge status={isApplicationRejected ? 'REJECTED' : (dossier.applicationStatus || dossier.status)} />
                    </div>
                    <div style={{ display: 'inline-flex', alignItems: 'center', gap: '4px' }}>
                      <span style={{ fontSize: '11px', color: 'var(--color-text-secondary)', fontWeight: 600 }}>KYC Level:</span>
                      <StatusBadge status={effectiveKycLevel} />
                    </div>

                    {isReadOnly && (
                      <span
                        data-testid="read-only-history-badge"
                        style={{
                          display: 'inline-flex',
                          alignItems: 'center',
                          gap: '4px',
                          padding: '2px 8px',
                          borderRadius: 'var(--radius-sm)',
                          fontSize: 'var(--font-size-xs)',
                          fontWeight: 600,
                          backgroundColor: '#f1f5f9',
                          border: '1px solid #cbd5e1',
                          color: '#475569',
                        }}
                      >
                        <History size={12} />
                        Read-Only Historical Record
                      </span>
                    )}

                    <ViewWorkerRecordButton
                      workerId={dossier?.workerId || initialDossier?.workerId || dossierId}
                    />

                    {isHistoricallyVerified && (
                      <span
                        style={{
                          display: 'inline-flex',
                          alignItems: 'center',
                          gap: '4px',
                          padding: '2px 8px',
                          borderRadius: 'var(--radius-sm)',
                          fontSize: 'var(--font-size-xs)',
                          fontWeight: 600,
                          backgroundColor: 'var(--color-status-success-bg)',
                          border: '1px solid var(--color-status-success-border)',
                          color: 'var(--color-status-success-text)',
                        }}
                      >
                        <CheckCircle2 size={12} />
                        Verified
                      </span>
                    )}
                  </div>
                </div>

                <div style={{ display: 'flex', alignItems: 'center', gap: '8px' }}>
                  {inRouter && <RouterProfileReturnButton onClose={onClose} />}

                  <button
                    ref={closeButtonRef}
                    onClick={onClose}
                    className="modal-close-btn"
                    aria-label="Close dossier view"
                    title="Close dossier"
                    type="button"
                  >
                    <X size={18} />
                  </button>
                </div>
              </div>

              {/* Backend Contract Inconsistency Warning Banner */}
              {dossier.contractInconsistency && (
                <div
                  data-testid="kyc-contract-inconsistency-banner"
                  style={{
                    backgroundColor: 'rgba(234, 88, 12, 0.08)',
                    border: '1px solid rgba(234, 88, 12, 0.3)',
                    borderRadius: 'var(--radius-md)',
                    padding: 'var(--space-2) var(--space-3)',
                    fontSize: 'var(--font-size-xs)',
                    color: '#c2410c',
                    display: 'flex',
                    alignItems: 'center',
                    gap: 'var(--space-2)',
                  }}
                >
                  <AlertTriangle size={16} color="#ea580c" style={{ flexShrink: 0 }} />
                  <div style={{ flex: 1 }}>
                    <strong>Contract Inconsistency Detected:</strong>{' '}
                    <span>{dossier.contractInconsistency}</span>
                  </div>
                </div>
              )}

              {/* All Criteria Satisfied Authoritative Acceptance Banner */}
              {allMandatoryPassed && !dossier.contractInconsistency && !isApplicationRejected && !hasRejectedMandatoryCheck && (
                <div
                  style={{
                    backgroundColor: 'var(--color-status-success-bg)',
                    border: '1px solid var(--color-status-success-border)',
                    borderRadius: 'var(--radius-md)',
                    padding: 'var(--space-2) var(--space-3)',
                    fontSize: 'var(--font-size-xs)',
                    color: 'var(--color-status-success-text)',
                    display: 'flex',
                    alignItems: 'center',
                    justifyContent: 'space-between',
                    flexWrap: 'wrap',
                    gap: 'var(--space-2)',
                  }}
                >
                  <div style={{ display: 'flex', alignItems: 'center', gap: 'var(--space-2)' }}>
                    <CheckCircle2 size={14} />
                    <span>All {totalMandatoryCount} Mandatory KYC Verification Criteria Satisfied</span>
                  </div>
                  <div style={{ fontSize: '11px', display: 'flex', gap: 'var(--space-3)', alignItems: 'center' }}>
                    <strong>Authoritative KYC Status: {dossier.level === 'VERIFIED' ? 'VERIFIED' : 'KYC READY FOR SIGNOFF'}</strong>
                    <span style={{ color: 'var(--color-text-secondary)' }}>(ARCH-VERIF-01)</span>
                  </div>
                </div>
              )}

              {/* Approved Read-Only Mode Banner */}
              {isHistoricallyVerified && (
                <div
                  style={{
                    backgroundColor: 'var(--color-status-success-bg)',
                    border: '1px solid var(--color-status-success-border)',
                    borderRadius: 'var(--radius-md)',
                    padding: 'var(--space-2) var(--space-3)',
                    fontSize: 'var(--font-size-xs)',
                    color: 'var(--color-status-success-text)',
                    display: 'flex',
                    alignItems: 'center',
                    gap: 'var(--space-2)',
                  }}
                >
                  <CheckCircle2 size={14} />
                  <span>Verification Approved & Complete — Dossier is in Read-Only Mode</span>
                </div>
              )}

              {/* Post-Approval Active Worker: Document Re-verification Active Banner */}
              {!isHistoricallyVerified && isPostApprovalActiveLifecycle && docReverificationSummary.hasActiveReverification && (
                <div
                  data-testid="post-approval-recheck-header-banner"
                  style={{
                    backgroundColor: '#eff6ff',
                    border: '1px solid #bfdbfe',
                    borderRadius: 'var(--radius-md)',
                    padding: 'var(--space-2) var(--space-3)',
                    fontSize: 'var(--font-size-xs)',
                    color: '#1e40af',
                    display: 'flex',
                    alignItems: 'center',
                    gap: 'var(--space-2)',
                  }}
                >
                  <RefreshCw size={14} style={{ flexShrink: 0 }} />
                  <span>
                    <strong>Document Re-verification Active</strong> ({docReverificationSummary.checkTypes.map((t) => formatCheckTypeLabel(t)).join(', ') || 'Document Check'}) — Worker remains <strong>Active</strong> and overall KYC remains <strong>Verified</strong> while only the selected document is reviewed.
                  </span>
                </div>
              )}

              {/* Rejected Application Header Banner */}
              {isApplicationRejected && (
                <div
                  data-testid="application-rejected-header-banner"
                  style={{
                    backgroundColor: 'var(--color-error-bg)',
                    border: '1px solid var(--color-error-border)',
                    borderRadius: 'var(--radius-md)',
                    padding: 'var(--space-2) var(--space-3)',
                    fontSize: 'var(--font-size-xs)',
                    color: 'var(--color-error-dark)',
                    display: 'flex',
                    flexDirection: 'column',
                    gap: '4px',
                  }}
                >
                  <div style={{ display: 'flex', alignItems: 'center', gap: 'var(--space-2)' }}>
                    <AlertTriangle size={14} style={{ flexShrink: 0 }} />
                    <span>
                      <strong>Authoritative Application Status: REJECTED</strong> — Worker application has been rejected and closed.
                    </span>
                  </div>
                  {originalRejectionSummary && (
                    <div
                      data-testid="rejected-header-summary"
                      style={{ paddingLeft: '22px', color: 'var(--color-text-secondary)', fontSize: '11px' }}
                    >
                      {originalRejectionSummary.reasonCode && (
                        <span>
                          <strong>Category:</strong> {originalRejectionSummary.reasonCode}
                          {originalRejectionSummary.remarksText ? ' • ' : ''}
                        </span>
                      )}
                      {originalRejectionSummary.remarksText && (
                        <span>
                          <strong>Reason / Remarks:</strong> {originalRejectionSummary.remarksText}
                        </span>
                      )}
                      {originalRejectionSummary.rejectedAt && (
                        <span> • {formatDateTimeIST(originalRejectionSummary.rejectedAt)}</span>
                      )}
                    </div>
                  )}
                </div>
              )}

              {/* Action Required Banner when check(s) are rejected or backend reports ACTION_REQUIRED */}
              {!isApplicationRejected && !isPostApprovalActiveLifecycle && (hasRejectedCheck || dossier.applicationStatus === 'ACTION_REQUIRED' || dossier.applicationStatus === 'CORRECTIONS_REQUIRED') && (
                <div
                  data-testid="application-action-required-header-banner"
                  style={{
                    backgroundColor: isReopenedApplication ? '#f8fafc' : 'rgba(234, 88, 12, 0.08)',
                    border: isReopenedApplication ? '1px solid #cbd5e1' : '1px solid rgba(234, 88, 12, 0.3)',
                    borderRadius: 'var(--radius-md)',
                    padding: 'var(--space-2) var(--space-3)',
                    fontSize: 'var(--font-size-xs)',
                    color: isReopenedApplication ? '#334155' : '#c2410c',
                    display: 'flex',
                    alignItems: 'center',
                    gap: 'var(--space-2)',
                  }}
                >
                  {isReopenedApplication ? (
                    <Info size={14} color="#0284c7" style={{ flexShrink: 0 }} />
                  ) : (
                    <AlertTriangle size={14} color="#ea580c" style={{ flexShrink: 0 }} />
                  )}
                  <span>
                    <strong>Authoritative Application Status: {dossier.applicationStatus || 'ACTION_REQUIRED'}</strong>{' '}
                    —{' '}
                    {isReopenedApplication
                      ? 'Application reopened for active review. Prior-cycle check statuses remain recorded by the backend until updated or re-reviewed.'
                      : 'One or more verification checks have been rejected and require candidate correction.'}
                  </span>
                </div>
              )}

              {/* Feedback Message (Success / Warning / Error styled accurately per BUG-037) */}
              {feedbackMessage && !isApplicationRejected && (() => {
                const isErr =
                  feedbackTone === 'error' ||
                  /^(approval failed|rejection failed|start review failed|re-verification request failed|reopen.*failed|error|failed)/i.test(
                    feedbackMessage.trim()
                  ) ||
                  /(cloudflare|bad gateway|http 50[234]|timed out|unable to connect)/i.test(feedbackMessage);
                const isWarn = !isErr && feedbackTone === 'warning';
                const isSuccess = !isErr && !isWarn && feedbackTone === 'success';
                return (
                  <div
                    role={isErr ? 'alert' : 'status'}
                    data-testid="dossier-feedback-banner"
                    data-tone={isErr ? 'error' : isWarn ? 'warning' : 'success'}
                    style={{
                      backgroundColor: isErr
                        ? 'var(--color-status-danger-bg)'
                        : isWarn
                          ? 'var(--color-status-warning-bg, #fffbeb)'
                          : isSuccess
                            ? 'var(--color-status-success-bg, #f0fdf4)'
                            : 'var(--color-primary-subtle)',
                      border: `1px solid ${isErr
                        ? 'var(--color-status-danger-border)'
                        : isWarn
                          ? 'var(--color-status-warning-border, #fde68a)'
                          : isSuccess
                            ? 'var(--color-status-success-border, #bbf7d0)'
                            : 'var(--color-border-subtle)'
                        }`,
                      borderRadius: 'var(--radius-md)',
                      padding: 'var(--space-2) var(--space-3)',
                      fontSize: 'var(--font-size-xs)',
                      color: isErr
                        ? 'var(--color-status-danger-text)'
                        : isWarn
                          ? 'var(--color-status-warning-text, #92400e)'
                          : isSuccess
                            ? 'var(--color-status-success-text, #166534)'
                            : 'var(--color-primary)',
                      display: 'flex',
                      alignItems: 'center',
                      gap: 'var(--space-2)',
                    }}
                  >
                    {isErr || isWarn ? <AlertTriangle size={14} style={{ flexShrink: 0 }} /> : <CheckCircle2 size={14} style={{ flexShrink: 0 }} />}
                    <span>{feedbackMessage}</span>
                  </div>
                );
              })()}
            </div>

            {/* MANDATORY HORIZONTAL PROGRESS STEPPER (VISUAL PROGRESS BUBBLES) */}
            {(
              <nav
                aria-label="Verification Progress"
                style={{
                  padding: 'var(--space-3) var(--space-4)',
                  borderBottom: '1px solid var(--color-border)',
                  backgroundColor: 'var(--color-surface)',
                  flexShrink: 0,
                  overflowX: 'auto',
                  WebkitOverflowScrolling: 'touch',
                }}
              >
                <div className="verification-stepper-track">
                  {([1, 2, 3, 4] as WizardStep[]).map((stepNum, idx) => {
                    const isCurrent = stepNum === currentStep;
                    const stepStatus = getStepStatus(stepNum);
                    const isStepCompleted = stepStatus === 'COMPLETED';
                    const isStepRejected = stepStatus === 'REJECTED';
                    const isStepInReview = stepStatus === 'IN_REVIEW';

                    const isBlocked = !isReadOnly && !isHistoricallyVerified && !isApplicationRejected && !isApprovedDossier && (
                      (stepNum === 2 && !isApplicationValid) ||
                      (stepNum === 3 && (!isApplicationValid || !docStepReadiness.isComplete || isDocDecisionInFlight)) ||
                      (stepNum === 4 && (!isApplicationValid || !docStepReadiness.isComplete || !allMandatoryPassed || hasRejectedMandatoryCheck || isDocDecisionInFlight))
                    );

                    const canClick =
                      isReadOnly ||
                      isHistoricallyVerified ||
                      isApplicationRejected ||
                      isApprovedDossier ||
                      !isBlocked ||
                      (stepNum < currentStep && !(stepNum === 3 && (!docStepReadiness.isComplete || isDocDecisionInFlight)));

                    const lineCompleted = isStepCompleted;

                    const blockedTooltip =
                      stepNum === 3 && docStepReadiness.blockerReason
                        ? `Locked: ${docStepReadiness.blockerReason}`
                        : 'Locked: Complete required verification checks in previous steps before advancing';

                    return (
                      <React.Fragment key={stepNum}>
                        {/* Bubble + Label */}
                        <div
                          data-testid={`step-bubble-${stepNum}`}
                          aria-disabled={!canClick}
                          style={{
                            display: 'flex',
                            flexDirection: 'column',
                            alignItems: 'center',
                            gap: '4px',
                            cursor: canClick ? 'pointer' : 'not-allowed',
                            userSelect: 'none',
                            position: 'relative',
                          }}
                          onClick={() => {
                            if (canClick) handleStepClick(stepNum);
                          }}
                          title={
                            isBlocked
                              ? blockedTooltip
                              : isStepCompleted
                                ? `Step ${stepNum}: ${STEP_LABELS[stepNum]} (Completed)`
                                : isStepRejected
                                  ? `Step ${stepNum}: ${STEP_LABELS[stepNum]} (Rejected)`
                                  : isStepInReview
                                    ? `Step ${stepNum}: ${STEP_LABELS[stepNum]} (In Review)`
                                    : `Step ${stepNum}: ${STEP_LABELS[stepNum]} (Pending)`
                          }
                        >
                          <div
                            style={{
                              width: '32px',
                              height: '32px',
                              borderRadius: '50%',
                              display: 'flex',
                              alignItems: 'center',
                              justifyContent: 'center',
                              fontSize: 'var(--font-size-xs)',
                              fontWeight: 700,
                              transition: 'all 0.2s ease',
                              backgroundColor: isCurrent
                                ? 'var(--color-primary)'
                                : isStepCompleted
                                  ? 'var(--color-success)'
                                  : isStepRejected
                                    ? 'var(--color-error)'
                                    : isStepInReview
                                      ? '#d97706'
                                      : 'var(--color-bg-subtle)',
                              border: isCurrent
                                ? '2px solid var(--color-primary)'
                                : isStepCompleted
                                  ? '2px solid var(--color-success)'
                                  : isStepRejected
                                    ? '2px solid var(--color-error)'
                                    : isStepInReview
                                      ? '2px solid #d97706'
                                      : '2px solid var(--color-border)',
                              color: isCurrent || isStepCompleted || isStepRejected || isStepInReview ? '#ffffff' : 'var(--color-text-secondary)',
                              boxShadow: isCurrent
                                ? '0 0 0 3px rgba(15, 118, 110, 0.35), 0 2px 4px rgba(0, 0, 0, 0.1)'
                                : 'none',
                            }}
                          >
                            {isCurrent ? (
                              stepNum
                            ) : isStepCompleted ? (
                              <Check size={16} strokeWidth={2.5} />
                            ) : isStepRejected ? (
                              <X size={16} strokeWidth={2.5} />
                            ) : (
                              stepNum
                            )}
                          </div>
                          <span
                            className="verification-stepper-label"
                            style={{
                              fontSize: '11px',
                              fontWeight: isCurrent ? 800 : isStepCompleted ? 600 : 500,
                              color: isCurrent
                                ? 'var(--color-primary)'
                                : isStepCompleted
                                  ? 'var(--color-success)'
                                  : isStepRejected
                                    ? 'var(--color-error-dark, #dc2626)'
                                    : isStepInReview
                                      ? '#b45309'
                                      : isBlocked
                                        ? 'var(--color-text-disabled)'
                                        : 'var(--color-text-secondary)',
                            }}
                          >
                            {STEP_LABELS[stepNum]}
                          </span>
                          {isCurrent && (
                            <div
                              className="verification-stepper-connector"
                              style={{
                                width: '16px',
                                height: '2px',
                                borderRadius: '1px',
                                backgroundColor: 'var(--color-primary)',
                                marginTop: '-2px',
                              }}
                            />
                          )}
                        </div>

                        {/* Connecting Line between bubbles */}
                        {idx < 3 && (
                          <div
                            className="verification-stepper-connector"
                            style={{
                              flex: 1,
                              minWidth: '16px',
                              height: '2px',
                              margin: '0 6px',
                              marginBottom: '16px',
                              backgroundColor: lineCompleted
                                ? 'var(--color-success)'
                                : isStepRejected
                                  ? 'var(--color-error)'
                                  : 'var(--color-border)',
                              transition: 'background-color 0.2s ease',
                            }}
                          />
                        )}
                      </React.Fragment>
                    );
                  })}
                </div>
              </nav>
            )}

            {/* Scrollable Main Content Area */}
            <div
              style={{
                flex: '1 1 auto',
                minHeight: 0,
                overflowY: 'auto',
                padding: 'clamp(12px, 3vw, 24px)',
                display: 'flex',
                flexDirection: 'column',
                gap: 'var(--space-6)',
                backgroundColor: 'var(--color-bg-app)',
              }}
            >
              {/* STEP 1: WORKER APPLICATION DETAILS */}
              {currentStep === 1 && (
                <div
                  style={{
                    backgroundColor: 'var(--color-surface)',
                    borderRadius: 'var(--radius-lg)',
                    border: '1px solid var(--color-border)',
                    padding: 'var(--space-6)',
                    display: 'flex',
                    flexDirection: 'column',
                    gap: 'var(--space-5)',
                  }}
                >
                  {/* Step Header */}
                  <div
                    style={{
                      display: 'flex',
                      alignItems: 'center',
                      justifyContent: 'space-between',
                      borderBottom: '1px solid var(--color-border)',
                      paddingBottom: 'var(--space-4)',
                      flexWrap: 'wrap',
                      gap: 'var(--space-2)',
                    }}
                  >
                    <div>
                      <h3
                        style={{
                          fontSize: 'var(--font-size-lg)',
                          fontWeight: 800,
                          color: 'var(--color-navy)',
                          margin: '0 0 4px 0',
                          letterSpacing: '-0.01em',
                        }}
                      >
                        Step 1 — Worker Application Details
                      </h3>
                      <p style={{ fontSize: 'var(--font-size-xs)', color: 'var(--color-text-secondary)', margin: 0 }}>
                        Inspect the authentic application profile information submitted by the domestic worker.
                      </p>
                    </div>
                    <div
                      style={{
                        display: 'inline-flex',
                        alignItems: 'center',
                        gap: '6px',
                        padding: '4px 12px',
                        backgroundColor: 'var(--color-primary-subtle)',
                        border: '1px solid var(--color-brand-100)',
                        borderRadius: 'var(--radius-full)',
                        fontSize: '11.5px',
                        fontWeight: 600,
                        color: 'var(--color-primary)',
                      }}
                    >
                      <ShieldCheck size={13} color="var(--color-primary)" />
                      <span>Official Intake Profile</span>
                    </div>
                  </div>

                  {/* Hero Applicant Identity & Status Banner */}
                  <div
                    style={{
                      padding: 'var(--space-4)',
                      backgroundColor: 'var(--color-bg-subtle)',
                      borderRadius: 'var(--radius-lg)',
                      border: '1px solid var(--color-border)',
                      display: 'flex',
                      flexWrap: 'wrap',
                      alignItems: 'center',
                      justifyContent: 'space-between',
                      gap: 'var(--space-3)',
                    }}
                  >
                    {/* Left: Avatar & Applicant Identity */}
                    <div style={{ display: 'flex', alignItems: 'center', gap: 'var(--space-3)', minWidth: 0, flex: '1 1 420px', maxWidth: '100%' }}>
                      <WorkerAvatar
                        workerId={dossier.workerId || dossierId}
                        name={dossier.workerName}
                        size="clamp(44px, 6vw, 56px)"
                        variant="large"
                        initialsCount={1}
                        resolvedPhoto={dossierPhoto}
                        alt={dossier.workerName || 'Worker profile photo'}
                        loadingTestId="worker-profile-photo-loading"
                      />
                      <div style={{ minWidth: 0, flex: 1 }}>
                        <div style={{ display: 'flex', alignItems: 'center', gap: '6px', marginBottom: '2px' }}>
                          <User size={13} color="var(--color-primary)" />
                          <span
                            style={{
                              fontSize: '11px',
                              fontWeight: 700,
                              textTransform: 'uppercase',
                              letterSpacing: '0.04em',
                              color: 'var(--color-primary)',
                            }}
                          >
                            Applicant Identity
                          </span>
                          {dossier.hasProfilePhoto && !dossierPhoto.photoSrc && (
                            <span
                              style={{
                                fontSize: '10px',
                                fontWeight: 600,
                                color: '#1d4ed8',
                                backgroundColor: '#eff6ff',
                                border: '1px solid #bfdbfe',
                                borderRadius: 'var(--radius-sm)',
                                padding: '1px 6px',
                                marginLeft: '4px',
                              }}
                              title="Worker uploaded profile photo in Workers App"
                            >
                              Photo on File
                            </span>
                          )}
                        </div>
                        <div
                          style={{
                            fontSize: '1.125rem',
                            fontWeight: 800,
                            color: 'var(--color-navy)',
                            letterSpacing: '-0.01em',
                          }}
                        >
                          {dossier.workerName}
                        </div>
                        <div
                          data-testid="step1-identity-pills"
                          style={{
                            display: 'flex',
                            alignItems: 'center',
                            justifyContent: 'flex-start',
                            gap: '6px',
                            flexWrap: 'wrap',
                            marginTop: '6px',
                            width: '100%',
                          }}
                        >
                          <span
                            data-testid="step1-worker-id"
                            style={{
                              display: 'inline-flex',
                              alignItems: 'center',
                              gap: '4px',
                              fontSize: '11px',
                              lineHeight: 1.4,
                              color: 'var(--color-text-secondary)',
                              backgroundColor: 'var(--color-surface)',
                              padding: '2px 7px',
                              borderRadius: 'var(--radius-sm)',
                              border: '1px solid var(--color-border)',
                              maxWidth: '100%',
                            }}
                          >
                            Worker ID: <strong style={{ color: 'var(--color-text-primary)' }}>{dossier.workerId || dossier.id}</strong>
                          </span>
                          <span
                            data-testid="step1-application-id"
                            style={{
                              display: 'inline-flex',
                              alignItems: 'center',
                              gap: '4px',
                              fontSize: '11px',
                              lineHeight: 1.4,
                              color: 'var(--color-text-secondary)',
                              backgroundColor: 'var(--color-surface)',
                              padding: '2px 7px',
                              borderRadius: 'var(--radius-sm)',
                              border: '1px solid var(--color-border)',
                              maxWidth: '100%',
                            }}
                          >
                            App ID: <strong style={{ color: 'var(--color-text-primary)' }}>{dossier.applicationId || 'Unavailable'}</strong>
                          </span>
                        </div>
                      </div>
                    </div>

                    {/* Right: Application & Verification Status */}
                    <div
                      style={{
                        display: 'flex',
                        flexDirection: 'column',
                        alignItems: 'flex-start',
                        padding: 'var(--space-2) var(--space-3)',
                        backgroundColor: 'var(--color-surface)',
                        borderRadius: 'var(--radius-md)',
                        border: '1px solid var(--color-border)',
                        minWidth: '220px',
                      }}
                    >
                      <div style={{ display: 'flex', alignItems: 'center', gap: '6px', marginBottom: '6px' }}>
                        <Award size={14} color="var(--color-primary)" />
                        <span
                          style={{
                            fontSize: '11px',
                            fontWeight: 700,
                            textTransform: 'uppercase',
                            letterSpacing: '0.04em',
                            color: 'var(--color-text-secondary)',
                          }}
                        >
                          Application & Verification Status
                        </span>
                      </div>
                      <div style={{ display: 'flex', alignItems: 'center', gap: 'var(--space-2)' }}>
                        <StatusBadge
                          status={
                            isApplicationRejected
                              ? 'REJECTED'
                              : dossier.contractInconsistency
                                ? dossier.status
                                : (dossier.status === 'APPROVED' &&
                                      (dossier.applicationStatus === 'VERIFIED' ||
                                        dossier.applicationStatus === 'ACTIVE')) ||
                                    isApprovedDossier ||
                                    isHistoricallyVerified ||
                                    isPostApprovalActiveLifecycle
                                  ? dossier.applicationStatus || 'VERIFIED'
                                  : dossier.applicationStatus === 'ACTION_REQUIRED' ||
                                      dossier.applicationStatus === 'CORRECTIONS_REQUIRED'
                                    ? 'ACTION_REQUIRED'
                                    : dossier.applicationStatus === 'UNDER_REVIEW'
                                      ? 'IN_REVIEW'
                                      : dossier.status
                          }
                        />
                        <span
                          style={{
                            fontSize: '11.5px',
                            fontWeight: 600,
                            color: 'var(--color-text-secondary)',
                            backgroundColor: 'var(--color-bg-subtle)',
                            padding: '2px 8px',
                            borderRadius: 'var(--radius-full)',
                            border: '1px solid var(--color-border)',
                          }}
                        >
                          {dossier.applicationStatus || 'SUBMITTED'}
                        </span>
                      </div>
                      <div
                        style={{
                          fontSize: 'var(--font-size-xs)',
                          color: 'var(--color-text-secondary)',
                          marginTop: '6px',
                          display: 'flex',
                          alignItems: 'center',
                          gap: '4px',
                        }}
                      >
                        <Clock size={12} color="var(--color-text-secondary)" />
                        <span>
                          Submitted:{' '}
                          <strong style={{ color: 'var(--color-text-primary)' }}>
                            {dossier.submissionTime || dossier.applicationSubmittedAt
                              ? formatDateTimeIST(dossier.submissionTime || dossier.applicationSubmittedAt)
                              : 'Unavailable'}
                          </strong>
                        </span>
                      </div>
                    </div>
                  </div>

                  {/* Core Details Grid (Two Distinct Logical Panels) */}
                  <div
                    style={{
                      display: 'grid',
                      gridTemplateColumns: 'repeat(auto-fit, minmax(min(100%, 260px), 1fr))',
                      gap: 'var(--space-4)',
                    }}
                  >
                    {/* Panel A: Professional & Contact Profile */}
                    <div
                      style={{
                        padding: 'var(--space-4)',
                        backgroundColor: 'var(--color-surface)',
                        borderRadius: 'var(--radius-md)',
                        border: '1px solid var(--color-border)',
                        display: 'flex',
                        flexDirection: 'column',
                        gap: 'var(--space-3)',
                      }}
                    >
                      <div
                        style={{
                          display: 'flex',
                          alignItems: 'center',
                          gap: '6px',
                          paddingBottom: 'var(--space-2)',
                          borderBottom: '1px solid var(--color-border-subtle)',
                        }}
                      >
                        <Briefcase size={14} color="var(--color-primary)" />
                        <span
                          style={{
                            fontSize: '11px',
                            fontWeight: 700,
                            textTransform: 'uppercase',
                            letterSpacing: '0.05em',
                            color: 'var(--color-navy)',
                          }}
                        >
                          Professional & Contact Profile
                        </span>
                      </div>

                      {/* Full Unmasked Mobile Number */}
                      <div
                        style={{
                          padding: 'var(--space-3)',
                          backgroundColor: 'var(--color-bg-subtle)',
                          borderRadius: 'var(--radius-sm)',
                          border: '1px solid var(--color-border-subtle)',
                        }}
                      >
                        <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', gap: '8px', flexWrap: 'wrap', marginBottom: '4px' }}>
                          <div style={{ display: 'flex', alignItems: 'center', gap: '6px' }}>
                            <Phone size={13} color="var(--color-primary)" />
                            <span style={{ fontSize: '11px', fontWeight: 700, textTransform: 'uppercase', color: 'var(--color-text-secondary)' }}>
                              Mobile Number
                            </span>
                          </div>
                          <span
                            data-testid="step1-mobile-otp-status"
                            style={{
                              fontSize: '10.5px',
                              fontWeight: 700,
                              padding: '2px 7px',
                              borderRadius: 'var(--radius-full)',
                              backgroundColor: preCheckOtpPassed ? 'var(--color-status-success-bg)' : '#fffbeb',
                              color: preCheckOtpPassed ? 'var(--color-status-success-text)' : '#b45309',
                              border: `1px solid ${preCheckOtpPassed ? 'var(--color-status-success-border)' : '#fde68a'}`,
                            }}
                          >
                            {preCheckOtpPassed ? 'Mobile OTP: Verified (Automated SMS)' : 'Mobile OTP: Pending Verification'}
                          </span>
                        </div>
                        <div style={{ marginTop: '2px' }}>
                          <MaskedPhoneText
                            phone={dossier?.phone || dossier?.phoneMasked}
                            unmaskedPhone={dossier?.phone}
                            entityId={dossier?.workerId || dossierId}
                            entityType="worker"
                            permissionKey="verification.review"
                            textStyle={{ fontSize: '15px', fontWeight: 700, color: 'var(--color-text-primary)', letterSpacing: '0.02em' }}
                          />
                        </div>
                        <div
                          data-testid="step1-mobile-helper-text"
                          style={{
                            fontSize: '11px',
                            color: 'var(--color-text-secondary)',
                            marginTop: '4px',
                            lineHeight: 1.45,
                            width: '100%',
                          }}
                        >
                          {dossier.phone || dossier.phoneMasked ? (
                            <>
                              OTP confirms phone ownership only; identity &amp; document review occur in{' '}
                              <span style={{ whiteSpace: 'nowrap' }}>Steps 2–3</span>
                            </>
                          ) : (
                            'Number not available'
                          )}
                        </div>
                      </div>

                      {/* Demographics (Date of Birth & Gender) */}
                      <div
                        data-testid="dossier-demographics-section"
                        style={{
                          padding: 'var(--space-3)',
                          backgroundColor: 'var(--color-bg-subtle)',
                          borderRadius: 'var(--radius-sm)',
                          border: '1px solid var(--color-border-subtle)',
                        }}
                      >
                        <div style={{ display: 'flex', alignItems: 'center', gap: '6px', marginBottom: '4px' }}>
                          <User size={13} color="var(--color-primary)" />
                          <span style={{ fontSize: '11px', fontWeight: 700, textTransform: 'uppercase', color: 'var(--color-text-secondary)' }}>
                            Demographics (DOB & Gender)
                          </span>
                        </div>
                        {(() => {
                          const formattedDob = formatWorkerDateOfBirth(dossier.dateOfBirth);
                          const formattedGender = formatWorkerGender(dossier.gender);
                          return (
                            <div
                              style={{
                                display: 'grid',
                                gridTemplateColumns: 'repeat(auto-fit, minmax(120px, 1fr))',
                                gap: '8px',
                                fontSize: 'var(--font-size-xs)',
                              }}
                            >
                              <div>
                                <span style={{ color: 'var(--color-text-secondary)', display: 'block', fontSize: '11px' }}>
                                  Date of Birth
                                </span>
                                {formattedDob ? (
                                  <strong data-testid="dossier-dob-value" style={{ fontSize: '13.5px', color: 'var(--color-text-primary)' }}>
                                    {formattedDob}
                                  </strong>
                                ) : (
                                  <span data-testid="dossier-dob-value" style={{ color: 'var(--color-text-secondary)', fontStyle: 'italic' }}>
                                    Not provided
                                  </span>
                                )}
                              </div>
                              <div>
                                <span style={{ color: 'var(--color-text-secondary)', display: 'block', fontSize: '11px' }}>
                                  Gender
                                </span>
                                {formattedGender ? (
                                  <strong data-testid="dossier-gender-value" style={{ fontSize: '13.5px', color: 'var(--color-text-primary)' }}>
                                    {formattedGender}
                                  </strong>
                                ) : (
                                  <span data-testid="dossier-gender-value" style={{ color: 'var(--color-text-secondary)', fontStyle: 'italic' }}>
                                    Not provided
                                  </span>
                                )}
                              </div>
                            </div>
                          );
                        })()}
                      </div>

                      {/* Service Category & Experience */}
                      <div
                        style={{
                          padding: 'var(--space-3)',
                          backgroundColor: 'var(--color-bg-subtle)',
                          borderRadius: 'var(--radius-sm)',
                          border: '1px solid var(--color-border-subtle)',
                        }}
                      >
                        <div style={{ display: 'flex', alignItems: 'center', gap: '6px', marginBottom: '4px' }}>
                          <Briefcase size={13} color="var(--color-primary)" />
                          <span style={{ fontSize: '11px', fontWeight: 700, textTransform: 'uppercase', color: 'var(--color-text-secondary)' }}>
                            Service Category & Experience
                          </span>
                        </div>
                        <div style={{ fontSize: '15px', fontWeight: 700, color: 'var(--color-text-primary)' }}>
                          {dossier.category || 'Unavailable'}
                        </div>
                        {dossier.categories && dossier.categories.length > 0 && (
                          <div style={{ display: 'flex', flexWrap: 'wrap', gap: '4px', marginTop: '4px' }}>
                            {dossier.categories.map((cat, cIdx) => (
                              <span
                                key={`${cat}-${cIdx}`}
                                style={{
                                  fontSize: '10.5px',
                                  fontWeight: 600,
                                  padding: '1px 7px',
                                  borderRadius: 'var(--radius-sm)',
                                  backgroundColor: 'var(--color-surface)',
                                  border: '1px solid var(--color-border)',
                                  color: 'var(--color-text-secondary)',
                                }}
                              >
                                {cat}
                              </span>
                            ))}
                          </div>
                        )}
                        <div style={{ fontSize: '11px', color: 'var(--color-text-secondary)', marginTop: '4px' }}>
                          Experience: <strong>{formatExperienceFull(dossier)}</strong>
                        </div>
                      </div>

                      {/* Languages Spoken */}
                      <div
                        style={{
                          padding: 'var(--space-3)',
                          backgroundColor: 'var(--color-bg-subtle)',
                          borderRadius: 'var(--radius-sm)',
                          border: '1px solid var(--color-border-subtle)',
                        }}
                      >
                        <div style={{ display: 'flex', alignItems: 'center', gap: '6px', marginBottom: '4px' }}>
                          <Globe size={13} color="var(--color-primary)" />
                          <span style={{ fontSize: '11px', fontWeight: 700, textTransform: 'uppercase', color: 'var(--color-text-secondary)' }}>
                            Languages Spoken
                          </span>
                        </div>
                        {(() => {
                          const formattedLanguages = formatLanguageList(dossier.languages);
                          return (
                            <div
                              data-testid="dossier-languages-value"
                              style={{
                                fontSize: '13.5px',
                                fontWeight: formattedLanguages ? 700 : 500,
                                color: formattedLanguages ? 'var(--color-text-primary)' : 'var(--color-text-secondary)',
                                fontStyle: formattedLanguages ? 'normal' : 'italic',
                              }}
                            >
                              {formattedLanguages || 'Unavailable'}
                            </div>
                          );
                        })()}
                      </div>

                      {/* Skills & Experience */}
                      <div
                        data-testid="dossier-skills-card"
                        style={{
                          padding: 'var(--space-3)',
                          backgroundColor: 'var(--color-bg-subtle)',
                          borderRadius: 'var(--radius-sm)',
                          border: '1px solid var(--color-border-subtle)',
                        }}
                      >
                        <h4
                          style={{
                            fontSize: '11px',
                            fontWeight: 700,
                            textTransform: 'uppercase',
                            color: 'var(--color-text-secondary)',
                            margin: '0 0 var(--space-2) 0',
                          }}
                        >
                          Skills & Experience
                        </h4>
                        {(() => {
                          const displaySkills =
                            dossier.skills !== undefined
                              ? dossier.skills
                              : dossier.categories && dossier.categories.length > 0
                                ? dossier.categories
                                : [];
                          return displaySkills.length > 0 ? (
                            <div style={{ display: 'flex', flexWrap: 'wrap', gap: '6px' }}>
                              {displaySkills.map((skill, sIdx) => (
                                <span
                                  key={sIdx}
                                  style={{
                                    padding: '3px 9px',
                                    borderRadius: 'var(--radius-full)',
                                    backgroundColor: 'var(--color-primary-subtle)',
                                    color: 'var(--color-primary)',
                                    border: '1px solid var(--color-brand-100)',
                                    fontSize: '11.5px',
                                    fontWeight: 600,
                                  }}
                                >
                                  {skill}
                                </span>
                              ))}
                            </div>
                          ) : (
                            <span style={{ fontSize: 'var(--font-size-xs)', color: 'var(--color-text-secondary)' }}>
                              No specific skills listed
                            </span>
                          );
                        })()}
                      </div>
                    </div>

                    {/* Panel B: Location & Schedule Logistics */}
                    <div
                      style={{
                        padding: 'var(--space-4)',
                        backgroundColor: 'var(--color-surface)',
                        borderRadius: 'var(--radius-md)',
                        border: '1px solid var(--color-border)',
                        display: 'flex',
                        flexDirection: 'column',
                        gap: 'var(--space-3)',
                      }}
                    >
                      <div
                        style={{
                          display: 'flex',
                          alignItems: 'center',
                          gap: '6px',
                          paddingBottom: 'var(--space-2)',
                          borderBottom: '1px solid var(--color-border-subtle)',
                        }}
                      >
                        <MapPin size={14} color="var(--color-primary)" />
                        <span
                          style={{
                            fontSize: '11px',
                            fontWeight: 700,
                            textTransform: 'uppercase',
                            letterSpacing: '0.05em',
                            color: 'var(--color-navy)',
                          }}
                        >
                          Location & Availability Logistics
                        </span>
                      </div>

                      {/* Locality & Service Area */}
                      <div
                        style={{
                          padding: 'var(--space-3)',
                          backgroundColor: 'var(--color-bg-subtle)',
                          borderRadius: 'var(--radius-sm)',
                          border: '1px solid var(--color-border-subtle)',
                        }}
                      >
                        <div style={{ display: 'flex', alignItems: 'center', gap: '6px', marginBottom: '4px' }}>
                          <MapPin size={13} color="var(--color-primary)" />
                          <span style={{ fontSize: '11px', fontWeight: 700, textTransform: 'uppercase', color: 'var(--color-text-secondary)' }}>
                            Locality & Service Area
                          </span>
                        </div>
                        <div style={{ fontSize: '14px', fontWeight: 700, color: 'var(--color-text-primary)' }}>
                          {dossier.locality || 'Unavailable'}
                        </div>
                        <div style={{ fontSize: '11.5px', color: 'var(--color-text-secondary)', marginTop: '2px', lineHeight: 1.4 }}>
                          {dossier.address
                            ? [
                              dossier.address.line1,
                              dossier.address.line2,
                              dossier.address.city,
                              dossier.address.state,
                              dossier.address.pincode,
                            ]
                              .filter(Boolean)
                              .join(', ')
                            : 'Specific service address unavailable'}
                        </div>
                      </div>

                      {/* Availability Schedule */}
                      <div
                        data-testid="dossier-availability-card"
                        style={{
                          padding: 'var(--space-3)',
                          backgroundColor: 'var(--color-bg-subtle)',
                          borderRadius: 'var(--radius-sm)',
                          border: '1px solid var(--color-border-subtle)',
                        }}
                      >
                        <div style={{ display: 'flex', alignItems: 'center', gap: '6px', marginBottom: '4px' }}>
                          <Calendar size={13} color="var(--color-primary)" />
                          <span style={{ fontSize: '11px', fontWeight: 700, textTransform: 'uppercase', color: 'var(--color-text-secondary)' }}>
                            Availability Schedule
                          </span>
                        </div>
                        {(() => {
                          const schedule = dossier.availabilitySchedule;
                          const prefLabel = formatEngagementPreferenceLabel(schedule?.engagementPreference);
                          const daysLabel = formatAvailabilityDaysLabel(schedule);
                          const timeWindows = schedule?.timeWindows || [];
                          const areas = schedule?.areas || [];
                          const hasStructuredSchedule = Boolean(
                            prefLabel || daysLabel || timeWindows.length > 0 || areas.length > 0
                          );

                          if (hasStructuredSchedule) {
                            const headerSummary = [prefLabel, daysLabel].filter(Boolean).join(' · ');
                            return (
                              <div style={{ display: 'flex', flexDirection: 'column', gap: '6px' }}>
                                {headerSummary && (
                                  <div style={{ fontSize: '13.5px', fontWeight: 700, color: 'var(--color-text-primary)' }}>
                                    {headerSummary}
                                  </div>
                                )}
                                {timeWindows.length > 0 && (
                                  <div style={{ display: 'flex', flexWrap: 'wrap', gap: '6px' }}>
                                    {timeWindows.map((tw, idx) => (
                                      <span
                                        key={idx}
                                        style={{
                                          fontFamily: 'monospace',
                                          fontSize: '11.5px',
                                          fontWeight: 700,
                                          padding: '2px 8px',
                                          borderRadius: 'var(--radius-sm)',
                                          backgroundColor: 'var(--color-surface)',
                                          border: '1px solid var(--color-border)',
                                          color: 'var(--color-text-primary)',
                                        }}
                                      >
                                        {tw.day ? `${tw.day}: ` : ''}{[tw.start, tw.end].filter(Boolean).join(' - ')}
                                      </span>
                                    ))}
                                  </div>
                                )}
                                {areas.length > 0 && (
                                  <div
                                    data-testid="step1-areas-section"
                                    style={{
                                      display: 'flex',
                                      flexDirection: 'column',
                                      gap: '6px',
                                      marginTop: '2px',
                                      marginBottom: '4px',
                                    }}
                                  >
                                    <span
                                      data-testid="step1-areas-label"
                                      style={{
                                        fontSize: '11px',
                                        fontWeight: 600,
                                        color: 'var(--color-text-secondary)',
                                        display: 'block',
                                      }}
                                    >
                                      Areas:
                                    </span>
                                    <div
                                      data-testid="step1-areas-tags"
                                      style={{ display: 'flex', flexWrap: 'wrap', gap: '6px', alignItems: 'center' }}
                                    >
                                      {areas.map((a, idx) => (
                                        <span
                                          key={a.id || idx}
                                          style={{
                                            display: 'inline-flex',
                                            alignItems: 'center',
                                            fontSize: '11px',
                                            fontWeight: 600,
                                            padding: '2px 8px',
                                            borderRadius: 'var(--radius-sm)',
                                            backgroundColor: 'var(--color-surface)',
                                            border: '1px solid var(--color-border-subtle)',
                                            color: 'var(--color-text-secondary)',
                                          }}
                                        >
                                          {a.city ? `${a.name} (${a.city})` : a.name}
                                        </span>
                                      ))}
                                    </div>
                                  </div>
                                )}
                              </div>
                            );
                          }

                          return (
                            <div style={{ fontSize: '14px', fontWeight: 700, color: 'var(--color-text-primary)' }}>
                              {dossier.availability || 'Unavailable'}
                            </div>
                          );
                        })()}
                        <div
                          data-testid="step1-expected-compensation"
                          style={{
                            fontSize: '11.5px',
                            color: 'var(--color-text-secondary)',
                            marginTop: '10px',
                            paddingTop: '8px',
                            borderTop: '1px solid var(--color-border-subtle)',
                          }}
                        >
                          Expected Compensation: <strong style={{ color: 'var(--color-text-primary)' }}>{dossier.expectedSalary || 'Not specified'}</strong>
                        </div>
                      </div>
                    </div>
                  </div>

                  {/* Emergency Contact Details (Authoritative registration data, PII-gated) */}
                  <div
                    data-testid="step1-emergency-contact-section"
                    style={{
                      padding: 'var(--space-4)',
                      backgroundColor: 'var(--color-bg-subtle)',
                      borderRadius: 'var(--radius-md)',
                      border: '1px solid var(--color-border)',
                    }}
                  >
                    <div
                      style={{
                        display: 'flex',
                        alignItems: 'center',
                        gap: '8px',
                        marginBottom: 'var(--space-3)',
                      }}
                    >
                      <Phone size={15} color="var(--color-primary)" />
                      <h4
                        style={{
                          fontSize: '12px',
                          fontWeight: 800,
                          textTransform: 'uppercase',
                          letterSpacing: '0.04em',
                          color: 'var(--color-navy)',
                          margin: 0,
                        }}
                      >
                        EMERGENCY CONTACT DETAILS
                      </h4>
                    </div>
                    {renderEmergencyContactFields({
                      testIdPrefix: 'step1-emergency-contact',
                      emptyMessage: 'Emergency contact details were not provided by the worker.',
                    })}
                  </div>

                  {/* Historical Rejection & Reopen Context (kept distinct from active wizard progression) */}
                  {isReopenedApplication &&
                    (originalRejectionSummary ||
                      Boolean(dossier.reconsiderationHistory?.length) ||
                      applicationAuditEvents.length > 0) && (
                      <div
                        data-testid="reopened-historical-rejection-summary"
                        style={{
                          padding: 'var(--space-4)',
                          borderRadius: 'var(--radius-md)',
                          backgroundColor: '#f8fafc',
                          border: '1px solid #cbd5e1',
                          display: 'flex',
                          flexDirection: 'column',
                          gap: 'var(--space-2)',
                          fontSize: 'var(--font-size-xs)',
                          color: '#334155',
                        }}
                      >
                        <div style={{ display: 'flex', alignItems: 'center', gap: '8px' }}>
                          <History size={15} color="#0284c7" style={{ flexShrink: 0 }} />
                          <strong style={{ color: '#0f172a', fontSize: 'var(--font-size-xs)', textTransform: 'uppercase', letterSpacing: '0.03em' }}>
                            Previous Cycle &amp; Reopening History (Historical Record)
                          </strong>
                        </div>
                        {dossier.reconsiderationHistory && dossier.reconsiderationHistory.length > 0 && (
                          <div style={{ display: 'flex', flexDirection: 'column', gap: '4px' }}>
                            {dossier.reconsiderationHistory.map((rec, idx) => (
                              <div key={`step1-reopen-${idx}`} data-testid={`step1-reconsideration-${idx}`}>
                                <strong>Reopened by {rec.reconsideredBy || 'Super Administrator'}:</strong>{' '}
                                <span>{rec.remarks || 'Application reopened for verification review'}</span>
                                {rec.reconsideredAt && (
                                  <span style={{ color: 'var(--color-text-secondary)' }}>
                                    {' '}• {formatDateTimeIST(rec.reconsideredAt)}
                                  </span>
                                )}
                              </div>
                            ))}
                          </div>
                        )}
                        {originalRejectionSummary && (
                          <div data-testid="step1-original-rejection-record" style={{ color: '#475569' }}>
                            <strong>Prior Rejection ({originalRejectionSummary.reasonCode || 'REJECTED'}):</strong>{' '}
                            <span>{originalRejectionSummary.remarksText || 'Previous verification cycle rejected.'}</span>
                            {originalRejectionSummary.rejectedAt && (
                              <span> • {formatDateTimeIST(originalRejectionSummary.rejectedAt)}</span>
                            )}
                          </div>
                        )}
                      </div>
                    )}
                </div>
              )}

              {/* STEP 2: DOCUMENTS REVIEW */}
              {currentStep === 2 && (
                <div
                  style={{
                    backgroundColor: 'var(--color-surface)',
                    borderRadius: 'var(--radius-lg)',
                    border: '1px solid var(--color-border)',
                    padding: 'var(--space-6)',
                    display: 'flex',
                    flexDirection: 'column',
                    gap: 'var(--space-5)',
                    minWidth: 0,
                    maxWidth: '100%',
                  }}
                >
                  <div style={{ borderBottom: '1px solid var(--color-border)', paddingBottom: 'var(--space-3)' }}>
                    <h3
                      style={{
                        fontSize: 'var(--font-size-lg)',
                        fontWeight: 800,
                        color: 'var(--color-navy)',
                        margin: '0 0 4px 0',
                      }}
                    >
                      Step 2 — Documents Review
                    </h3>
                    <p style={{ fontSize: 'var(--font-size-xs)', color: 'var(--color-text-secondary)', margin: 0 }}>
                      Inspect submitted KYC documents securely via authorized vault links. Click &apos;View Document&apos; to review, zoom, rotate, and approve or reject document checks.
                    </p>
                  </div>

                  {/* Step 2 Post-Approval Document Re-verification Notice (does not lock Steps 1-4) */}
                  {!isApplicationRejected && !isReadOnly && isPostApprovalActiveLifecycle && docReverificationSummary.hasActiveReverification && (
                    <div
                      data-testid="step2-doc-recheck-banner"
                      style={{
                        padding: 'var(--space-3) var(--space-4)',
                        borderRadius: 'var(--radius-md)',
                        backgroundColor: '#eff6ff',
                        border: '1px solid #bfdbfe',
                        display: 'flex',
                        alignItems: 'center',
                        gap: '8px',
                        flexWrap: 'wrap',
                        fontSize: 'var(--font-size-xs)',
                        color: '#1e40af',
                      }}
                    >
                      <RefreshCw size={15} style={{ flexShrink: 0 }} />
                      <span>
                        <strong>Document Re-verification In Progress:</strong>{' '}
                        {docReverificationSummary.checkTypes.map((t) => formatCheckTypeLabel(t)).join(', ')} ({docReverificationSummary.status.replace(/_/g, ' ')}). Worker remains Active & Verified; all completed onboarding steps stay unlocked.
                      </span>
                    </div>
                  )}

                  {/* Step 2 Document Gate / Missing Required Documents Banner */}
                  {!isApplicationRejected && !isApprovedDossier && !isReadOnly && (
                    <div
                      data-testid="step2-progression-banner"
                      style={{
                        padding: 'var(--space-3) var(--space-4)',
                        borderRadius: 'var(--radius-md)',
                        backgroundColor: docStepReadiness.isComplete && !isDocDecisionInFlight ? '#f0fdf4' : '#fffbeb',
                        border: `1px solid ${docStepReadiness.isComplete && !isDocDecisionInFlight ? '#bbf7d0' : '#fde68a'}`,
                        display: 'flex',
                        flexDirection: 'column',
                        gap: '6px',
                      }}
                    >
                      <div style={{ display: 'flex', alignItems: 'center', gap: '8px', flexWrap: 'wrap' }}>
                        {docStepReadiness.isComplete && !isDocDecisionInFlight ? (
                          <CheckCircle2 size={16} color="#15803d" style={{ flexShrink: 0 }} />
                        ) : (
                          <AlertTriangle size={16} color="#d97706" style={{ flexShrink: 0 }} />
                        )}
                        <strong
                          style={{
                            fontSize: 'var(--font-size-xs)',
                            color: docStepReadiness.isComplete && !isDocDecisionInFlight ? '#166534' : '#92400e',
                          }}
                        >
                          {docStepReadiness.isComplete && !isDocDecisionInFlight
                            ? 'All required documents are approved. Step 3 — KYC & Background Verification is unlocked.'
                            : isDocDecisionInFlight
                              ? 'Updating verification status from backend before evaluating Step 3 readiness...'
                              : docStepReadiness.blockerReason ||
                              'Approve all required documents and resolve any rejected or re-verification items before advancing to Step 3.'}
                        </strong>
                      </div>
                      {docStepReadiness.missingDocumentTypes.length > 0 && (
                        <div
                          data-testid="step2-missing-required-docs"
                          style={{ fontSize: '11.5px', color: '#92400e', paddingLeft: '24px' }}
                        >
                          Missing required document submission(s):{' '}
                          <strong>
                            {docStepReadiness.missingDocumentTypes.map((t) => formatCheckTypeLabel(t)).join(', ')}
                          </strong>
                        </div>
                      )}
                    </div>
                  )}

                  {/* Document Selection Grid (Applicable vs Non-Applicable separated cleanly) */}
                  {submittedDocs.length > 0 ? (() => {
                    const annotatedDocs = submittedDocs.map((docItem, docIdx) => {
                      const relatedCheck = resolveCheckForDocument(docItem, dossier.checks);
                      const effectiveDocCheckType = resolveDocumentPolicyCheckType(docItem, relatedCheck);
                      const docRequirement = effectiveDocCheckType
                        ? classifyCheckRequirement(effectiveDocCheckType, {
                          check: relatedCheck,
                          backendRequiredChecks: dossier?.requiredChecks,
                          category: dossier?.category,
                          categories: dossier?.categories,
                          trustExplicitRequiredChecksOnly,
                        })
                        : 'REQUIRED';
                      return { docItem, docIdx, relatedCheck, docRequirement };
                    });
                    const applicableDocs = annotatedDocs.filter((entry) => entry.docRequirement !== 'NOT_APPLICABLE');
                    const notApplicableDocs = annotatedDocs.filter((entry) => entry.docRequirement === 'NOT_APPLICABLE');

                    const renderStep2DocCard = ({
                      docItem,
                      docIdx,
                      relatedCheck,
                      docRequirement,
                    }: (typeof annotatedDocs)[number]) => {
                      const isDocNotApplicable = docRequirement === 'NOT_APPLICABLE';
                      const docRequirementBadgeLabel =
                        docRequirement === 'NOT_APPLICABLE'
                          ? '(Not Required for Category)'
                          : getCheckRequirementLabel(docRequirement);
                      const isRecheckPending = !isDocNotApplicable && hasPendingReVerification(relatedCheck, [docItem]);
                      const pendingRecheckReason = getPendingReVerificationReason(relatedCheck);
                      const isResubmitted = !isDocNotApplicable && isResubmittedCheck(relatedCheck, docItem);
                      const submissionDocs = getCheckSubmissionDocuments(relatedCheck, docItem);
                      const rawDisplayTitle = getDocumentTypeDisplayName(docItem.documentTypeName || docItem.checkType);
                      const sameTitleDocs = submittedDocs.filter(
                        (d) => getDocumentTypeDisplayName(d.documentTypeName || d.checkType) === rawDisplayTitle
                      );
                      const docDisplayTitle =
                        sameTitleDocs.length > 1
                          ? `${rawDisplayTitle} (#${sameTitleDocs.findIndex((d) => (d.documentId || d.id) === (docItem.documentId || docItem.id)) + 1 || docIdx + 1})`
                          : rawDisplayTitle;
                      const docCheckId = (relatedCheck?.id || relatedCheck?.checkId || docItem.checkId || '').trim();
                      const canReqRecheck =
                        !isReadOnly &&
                        (!isApprovedDossier || isPostApprovalActiveLifecycle) &&
                        canDecide &&
                        !isDocNotApplicable &&
                        !isApplicationRejected &&
                        Boolean(docCheckId) &&
                        canRequestReVerification(relatedCheck);
                      const cardBadge = resolveDocumentCardBadge(relatedCheck, docItem, isRecheckPending);
                      return (
                        <div
                          key={docItem.documentId || docItem.id}
                          data-testid={`document-box-${docItem.documentId || docItem.id}`}
                          style={{
                            padding: 'var(--space-4)',
                            borderRadius: 'var(--radius-md)',
                            border: '1px solid var(--color-border)',
                            backgroundColor: 'var(--color-surface)',
                            display: 'flex',
                            flexDirection: 'column',
                            gap: 'var(--space-3)',
                            boxShadow: 'var(--shadow-sm)',
                            transition: 'all 0.15s ease',
                            minWidth: 0,
                            maxWidth: '100%',
                            overflow: 'hidden',
                          }}
                        >
                          <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', width: '100%', gap: '8px' }}>
                            <div style={{ display: 'flex', alignItems: 'center', gap: 'var(--space-2)', minWidth: 0, flex: 1 }}>
                              <FileText size={18} color="var(--color-primary)" style={{ flexShrink: 0 }} />
                              <strong
                                style={{
                                  fontSize: 'var(--font-size-sm)',
                                  color: 'var(--color-text-primary)',
                                  overflow: 'hidden',
                                  textOverflow: 'ellipsis',
                                  whiteSpace: 'nowrap',
                                }}
                                title={docDisplayTitle}
                              >
                                {docDisplayTitle}
                              </strong>
                              <span
                                data-testid={`doc-requirement-badge-${docItem.documentId || docItem.id}`}
                                style={{
                                  fontSize: '10.5px',
                                  fontWeight: docRequirement === 'REQUIRED' ? 600 : 500,
                                  color:
                                    docRequirement === 'REQUIRED'
                                      ? 'var(--color-navy)'
                                      : 'var(--color-text-secondary)',
                                  whiteSpace: 'nowrap',
                                  flexShrink: 0,
                                }}
                              >
                                {docRequirementBadgeLabel}
                              </span>
                            </div>
                            {isDocNotApplicable ? (
                              <div style={{ display: 'flex', alignItems: 'center', gap: '4px', flexShrink: 0 }}>
                                <StatusBadge status="NOT_APPLICABLE" />
                              </div>
                            ) : cardBadge.kind === 'reverification_pending' ? (
                              <span
                                data-testid={`recheck-pending-badge-${docItem.checkType || docItem.documentId}`}
                                style={{
                                  padding: '2px 8px',
                                  borderRadius: 'var(--radius-full)',
                                  fontSize: '11px',
                                  fontWeight: 700,
                                  backgroundColor: 'var(--color-status-warning-bg, #fffbeb)',
                                  color: 'var(--color-status-warning-text, #92400e)',
                                  border: '1px solid var(--color-status-warning-border, #fde68a)',
                                  whiteSpace: 'nowrap',
                                  flexShrink: 0,
                                }}
                              >
                                {cardBadge.label}
                              </span>
                            ) : cardBadge.kind === 'resubmitted' || cardBadge.kind === 'recheck_in_review' ? (
                              <span
                                data-testid={`doc-recheck-submitted-badge-${docItem.checkType || docItem.documentId}`}
                                role="status"
                                aria-label={`Status: ${cardBadge.label}`}
                                style={{
                                  padding: '2px 8px',
                                  borderRadius: 'var(--radius-full)',
                                  fontSize: '10px',
                                  fontWeight: 700,
                                  backgroundColor: '#eff6ff',
                                  color: '#1d4ed8',
                                  border: '1px solid #bfdbfe',
                                  whiteSpace: 'nowrap',
                                  flexShrink: 0,
                                }}
                              >
                                {cardBadge.label}
                              </span>
                            ) : (
                              <div style={{ display: 'flex', alignItems: 'center', gap: '4px', flexShrink: 0 }}>
                                <StatusBadge status={cardBadge.status} />
                              </div>
                            )}
                          </div>

                          <div
                            style={{
                              fontSize: '11px',
                              color: 'var(--color-text-secondary)',
                              display: 'flex',
                              flexDirection: 'column',
                              gap: '4px',
                              backgroundColor: 'var(--color-bg-subtle)',
                              padding: 'var(--space-2) var(--space-3)',
                              borderRadius: 'var(--radius-sm)',
                              minWidth: 0,
                              maxWidth: '100%',
                              overflow: 'hidden',
                              overflowWrap: 'anywhere',
                              wordBreak: 'break-all',
                            }}
                          >
                            <div style={{ minWidth: 0, overflowWrap: 'anywhere', wordBreak: 'break-word' }}>
                              <span>Check: </span>
                              <strong style={{ color: 'var(--color-text-primary)' }}>
                                {getDocumentTypeDisplayName(docItem.checkTitle || docItem.checkType || 'KYC Attachment')}
                              </strong>
                            </div>
                            <div style={{ minWidth: 0, overflowWrap: 'anywhere', wordBreak: 'break-all' }}>
                              <span>Doc ID: </span>
                              <span style={{ fontFamily: 'monospace', color: 'var(--color-text-primary)' }}>
                                {docItem.documentId || docItem.id || 'Pending'}
                              </span>
                            </div>
                            {docItem.docNumberMasked && (
                              <div style={{ minWidth: 0, overflowWrap: 'anywhere', wordBreak: 'break-all' }}>
                                <span>Doc Number: </span>
                                <strong style={{ color: 'var(--color-text-primary)' }}>
                                  {docItem.docNumberMasked}
                                </strong>
                              </div>
                            )}
                            <div style={{ minWidth: 0, overflowWrap: 'anywhere', wordBreak: 'break-word' }}>
                              <span>Format: </span>
                              <span>
                                {docItem.contentType || docItem.mimeType || 'application/pdf'}
                                {docItem.sizeBytes !== undefined && docItem.sizeBytes !== null
                                  ? ` • ${formatDocumentSize(docItem.sizeBytes)}`
                                  : ''}
                              </span>
                            </div>
                            {(docItem.submittedAt || docItem.createdAt) && (
                              <div style={{ minWidth: 0, overflowWrap: 'anywhere', wordBreak: 'break-word' }}>
                                <span>Uploaded: </span>
                                <strong style={{ color: 'var(--color-text-primary)' }}>
                                  {formatDateTimeIST(docItem.submittedAt || docItem.createdAt)}
                                </strong>
                              </div>
                            )}
                            {isRecheckPending && pendingRecheckReason && (
                              <div
                                data-testid={`recheck-reason-${docItem.documentId || docItem.id}`}
                                style={{
                                  marginTop: '2px',
                                  paddingTop: '4px',
                                  borderTop: '1px dashed var(--color-border)',
                                  minWidth: 0,
                                  maxWidth: '100%',
                                  overflowWrap: 'anywhere',
                                  wordBreak: 'break-word',
                                  whiteSpace: 'pre-wrap',
                                  lineHeight: 1.4,
                                }}
                              >
                                <span style={{ fontWeight: 600, color: 'var(--color-text-primary)' }}>Re-verification Reason: </span>
                                <strong
                                  style={{
                                    color: 'var(--color-status-warning-text, #92400e)',
                                    fontWeight: 600,
                                    wordBreak: 'break-word',
                                    overflowWrap: 'anywhere',
                                  }}
                                >
                                  {pendingRecheckReason}
                                </strong>
                              </div>
                            )}
                            {isResubmitted && submissionDocs.previousDocs.length > 0 && (
                              <div
                                data-testid={`doc-submission-lineage-${docItem.documentId || docItem.id}`}
                                style={{
                                  marginTop: '2px',
                                  paddingTop: '4px',
                                  borderTop: '1px dashed var(--color-border)',
                                  color: '#1d4ed8',
                                  fontWeight: 600,
                                }}
                              >
                                Current Resubmission • Replaces previous doc ({submissionDocs.previousDocs[0].documentId || submissionDocs.previousDocs[0].id})
                              </div>
                            )}
                            {isDocNotApplicable && (
                              <div
                                data-testid={`doc-not-applicable-note-${docItem.documentId || docItem.id}`}
                                style={{
                                  marginTop: '2px',
                                  paddingTop: '4px',
                                  borderTop: '1px dashed var(--color-border)',
                                  color: 'var(--color-text-secondary)',
                                  fontWeight: 500,
                                  whiteSpace: 'normal',
                                  wordBreak: 'break-word',
                                }}
                              >
                                Not required for {dossier?.category || 'this service category'} — retained read-only without verification action.
                              </div>
                            )}
                          </div>

                          <div style={{ display: 'flex', gap: 'var(--space-2)', marginTop: 'auto', flexWrap: 'wrap' }}>
                            <button
                              type="button"
                              data-testid={`view-document-btn-${docItem.documentId || docItem.id}`}
                              aria-label={`View Document — ${getDocumentTypeDisplayName(docItem.documentTypeName || docItem.checkType)} (${getDocumentTypeDisplayName(docItem.checkTitle || docItem.checkType || '')})`}
                              onClick={(e) => {
                                e.stopPropagation();
                                setDocZoom(1);
                                setDocRotation(0);
                                setSelectedDocId(docItem.documentId || docItem.id || null);
                                if (docItem.checkType) setActiveDocType(docItem.checkType);
                                setIsDocPreviewOpen(true);
                              }}
                              style={{
                                flex: 1,
                                padding: '8px 14px',
                                borderRadius: 'var(--radius-md)',
                                backgroundColor: 'var(--color-primary)',
                                color: '#ffffff',
                                border: 'none',
                                fontSize: 'var(--font-size-xs)',
                                fontWeight: 600,
                                cursor: 'pointer',
                                display: 'inline-flex',
                                alignItems: 'center',
                                justifyContent: 'center',
                                gap: '6px',
                                transition: 'opacity 0.15s ease',
                              }}
                            >
                              <Eye size={14} />
                              View Document
                            </button>

                            {(relatedCheck?.status === 'REJECTED' || (isResubmitted && extractCheckRejectionDetails(relatedCheck).hasPriorRejection)) && (relatedCheck?.type || docItem.checkType) && (
                              <button
                                type="button"
                                data-testid={`doc-view-rejection-details-btn-${docItem.documentId || docItem.id}`}
                                onClick={(e) => {
                                  e.stopPropagation();
                                  setRejectionDetailsCheckType((relatedCheck?.type || docItem.checkType)!);
                                }}
                                style={{
                                  padding: '8px 12px',
                                  borderRadius: 'var(--radius-md)',
                                  backgroundColor: 'var(--color-error-bg)',
                                  color: 'var(--color-error-dark)',
                                  border: '1px solid var(--color-error)',
                                  fontSize: 'var(--font-size-xs)',
                                  fontWeight: 600,
                                  cursor: 'pointer',
                                  display: 'inline-flex',
                                  alignItems: 'center',
                                  justifyContent: 'center',
                                  gap: '5px',
                                }}
                              >
                                <XCircle size={13} />
                                View Rejection Details
                              </button>
                            )}

                            {canReqRecheck && (
                              <button
                                type="button"
                                data-testid={`request-reverification-doc-${docItem.documentId || docItem.id}`}
                                onClick={(e) => {
                                  e.stopPropagation();
                                  setRecheckCheckId(docCheckId);
                                  setRecheckCheckType(relatedCheck?.type || docItem.checkType || 'IDENTITY');
                                  setRecheckDocTitle(docItem.documentTypeName || formatCheckTypeLabel(docItem.checkType));
                                  setRecheckError(null);
                                  setIsRecheckDialogOpen(true);
                                }}
                                disabled={requestRecheckMutation.isPending}
                                style={{
                                  padding: '8px 12px',
                                  borderRadius: 'var(--radius-md)',
                                  backgroundColor: 'var(--color-warning-bg, #fffbeb)',
                                  color: 'var(--color-warning-dark, #b45309)',
                                  border: '1px solid var(--color-warning-border, #fcd34d)',
                                  fontSize: 'var(--font-size-xs)',
                                  fontWeight: 600,
                                  cursor: 'pointer',
                                  display: 'inline-flex',
                                  alignItems: 'center',
                                  justifyContent: 'center',
                                  gap: '5px',
                                }}
                              >
                                <RefreshCw size={13} />
                                Request Re-verification
                              </button>
                            )}

                            {!isReadOnly && canDecide && isRecheckPending && (
                              <button
                                type="button"
                                disabled
                                data-testid={`recheck-pending-btn-${docItem.documentId || docItem.id}`}
                                title="Re-verification is already pending for this document"
                                style={{
                                  padding: '8px 12px',
                                  borderRadius: 'var(--radius-md)',
                                  backgroundColor: 'var(--color-bg-disabled, #f1f5f9)',
                                  color: 'var(--color-text-muted, #64748b)',
                                  border: '1px solid var(--color-border)',
                                  fontSize: 'var(--font-size-xs)',
                                  fontWeight: 600,
                                  cursor: 'not-allowed',
                                  display: 'inline-flex',
                                  alignItems: 'center',
                                  justifyContent: 'center',
                                  gap: '5px',
                                }}
                              >
                                <Clock size={13} />
                                Re-verification Pending
                              </button>
                            )}
                          </div>
                        </div>
                      );
                    };

                    return (
                      <div style={{ display: 'flex', flexDirection: 'column', gap: 'var(--space-4)' }}>
                        {applicableDocs.length > 0 ? (
                          <div style={{ display: 'grid', gridTemplateColumns: 'repeat(auto-fill, minmax(min(100%, 280px), 1fr))', gap: 'var(--space-4)', minWidth: 0, maxWidth: '100%', overflow: 'hidden' }}>
                            {applicableDocs.map(renderStep2DocCard)}
                          </div>
                        ) : (
                          <div
                            data-testid="step2-no-applicable-docs"
                            style={{
                              padding: 'var(--space-4)',
                              backgroundColor: 'var(--color-bg-subtle)',
                              borderRadius: 'var(--radius-md)',
                              border: '1px solid var(--color-border)',
                              color: 'var(--color-text-secondary)',
                              fontSize: 'var(--font-size-xs)',
                            }}
                          >
                            No applicable digital KYC documents uploaded by this worker yet.
                          </div>
                        )}

                        {notApplicableDocs.length > 0 && (
                          <div
                            data-testid="step2-not-applicable-docs-section"
                            style={{
                              display: 'flex',
                              flexDirection: 'column',
                              gap: 'var(--space-2)',
                              paddingTop: 'var(--space-3)',
                              borderTop: '1px dashed var(--color-border)',
                            }}
                          >
                            <div style={{ fontSize: 'var(--font-size-xs)', fontWeight: 700, color: 'var(--color-text-secondary)', textTransform: 'uppercase', letterSpacing: '0.03em' }}>
                              Other Uploaded Files (Not Applicable for {dossier?.category || 'this service category'})
                            </div>
                            <div style={{ display: 'grid', gridTemplateColumns: 'repeat(auto-fill, minmax(min(100%, 280px), 1fr))', gap: 'var(--space-4)', minWidth: 0, maxWidth: '100%', overflow: 'hidden' }}>
                              {notApplicableDocs.map(renderStep2DocCard)}
                            </div>
                          </div>
                        )}
                      </div>
                    );
                  })() : (
                    <div
                      data-testid="verification-doc-missing-id"
                      style={{
                        padding: 'var(--space-4)',
                        backgroundColor: 'var(--color-bg-subtle)',
                        borderRadius: 'var(--radius-md)',
                        border: '1px solid var(--color-border)',
                        color: 'var(--color-text-secondary)',
                        fontSize: 'var(--font-size-xs)',
                      }}
                    >
                      <AlertTriangle size={18} color="var(--color-warning)" style={{ display: 'inline', marginRight: '6px' }} />
                      No digital document uploads submitted by worker yet. Manual checks apply.
                    </div>
                  )}

                  {/* Manual verification notice for Employer Reference and Police Certificate */}
                  <div
                    style={{
                      padding: 'var(--space-3) var(--space-4)',
                      backgroundColor: 'var(--color-bg-subtle)',
                      borderRadius: 'var(--radius-md)',
                      border: '1px solid var(--color-border)',
                      fontSize: 'var(--font-size-xs)',
                      color: 'var(--color-text-secondary)',
                      display: 'flex',
                      flexDirection: 'column',
                      gap: '4px',
                    }}
                  >
                    <div style={{ display: 'flex', alignItems: 'center', gap: 'var(--space-2)' }}>
                      <ShieldCheck size={16} color="var(--color-primary)" />
                      <strong style={{ color: 'var(--color-text-primary)' }}>Manual Verification Checks (No Digital Document Required by Protocol)</strong>
                    </div>
                    <div>
                      • <strong>Employer Reference:</strong> Telephonic verification only; call outcome notes are recorded directly before approval. Digital file attachment is not required.<br />
                      • <strong>Police Certificate:</strong> Manual certificate tracking & police verification supported without requiring digital file upload. Certificate reference number and validity date are recorded.
                    </div>
                  </div>
                </div>
              )}

              {/* STEP 3: KYC & Background Verification */}
              {currentStep === 3 && (
                <div
                  data-testid="simplified-kyc-verification-page"
                  style={{
                    backgroundColor: 'var(--color-surface)',
                    borderRadius: 'var(--radius-lg)',
                    border: '1px solid var(--color-border)',
                    padding: 'var(--space-5)',
                    display: 'flex',
                    flexDirection: 'column',
                    gap: 'var(--space-4)',
                  }}
                >
                  <div style={{ borderBottom: '1px solid var(--color-border)', paddingBottom: 'var(--space-3)', display: 'flex', alignItems: 'center', justifyContent: 'space-between', flexWrap: 'wrap', gap: 'var(--space-2)' }}>
                    <h3
                      style={{
                        fontSize: 'var(--font-size-lg)',
                        fontWeight: 800,
                        color: 'var(--color-navy)',
                        margin: 0,
                      }}
                    >
                      Step 3 — KYC & Background Verification
                    </h3>
                    <div style={{ display: 'flex', alignItems: 'center', gap: 'var(--space-3)' }}>
                      <span style={{ fontSize: 'var(--font-size-xs)', color: 'var(--color-text-secondary)' }}>
                        Progress: <strong style={{ color: allMandatoryPassed ? 'var(--color-success)' : 'var(--color-text-primary)' }}>
                          {approvedChecksCount} of {totalMandatoryCount} Checks Approved
                        </strong>
                      </span>
                    </div>
                  </div>

                  {step3NextValidationError && (
                    <div
                      id="step3-validation-alert"
                      ref={step3ValidationAlertRef}
                      role="alert"
                      aria-live="assertive"
                      data-testid="step3-validation-alert"
                      style={{
                        padding: 'var(--space-3) var(--space-4)',
                        borderRadius: 'var(--radius-md)',
                        backgroundColor: step3Validation.kind === 'rejected' ? '#fef2f2' : '#fffbeb',
                        border: `1px solid ${step3Validation.kind === 'rejected' ? '#fecaca' : '#fde68a'}`,
                        color: step3Validation.kind === 'rejected' ? '#991b1b' : '#92400e',
                        display: 'flex',
                        alignItems: 'flex-start',
                        gap: '8px',
                        fontSize: 'var(--font-size-xs)',
                        fontWeight: 600,
                        lineHeight: 1.5,
                      }}
                    >
                      <AlertTriangle
                        size={16}
                        color={step3Validation.kind === 'rejected' ? '#dc2626' : '#d97706'}
                        style={{ flexShrink: 0, marginTop: '2px' }}
                      />
                      <span>{step3NextValidationError}</span>
                    </div>
                  )}

                  {!step3NextValidationError && !isApplicationRejected && !isApprovedDossier && !isReadOnly && step3Validation.isBlocked && (
                    <div
                      role="status"
                      data-testid="step3-progression-banner"
                      style={{
                        padding: 'var(--space-2) var(--space-3)',
                        borderRadius: 'var(--radius-md)',
                        backgroundColor: step3Validation.kind === 'rejected' ? '#fef2f2' : '#fffbeb',
                        border: `1px solid ${step3Validation.kind === 'rejected' ? '#fecaca' : '#fde68a'}`,
                        color: step3Validation.kind === 'rejected' ? '#991b1b' : '#92400e',
                        display: 'flex',
                        alignItems: 'center',
                        gap: '8px',
                        fontSize: 'var(--font-size-xs)',
                        fontWeight: 500,
                      }}
                    >
                      <AlertTriangle
                        size={15}
                        color={step3Validation.kind === 'rejected' ? '#dc2626' : '#d97706'}
                        style={{ flexShrink: 0 }}
                      />
                      <span>
                        {step3Validation.kind === 'rejected'
                          ? 'Action required: Resolve rejected required KYC checks before advancing to Final Approval.'
                          : 'Complete all required KYC checks before advancing to Final Approval.'}
                      </span>
                    </div>
                  )}

                  {!canDecide && (
                    <div
                      style={{
                        padding: 'var(--space-2) var(--space-3)',
                        borderRadius: 'var(--radius-md)',
                        backgroundColor: 'var(--color-bg-subtle)',
                        border: '1px solid var(--color-border)',
                        fontSize: 'var(--font-size-xs)',
                        color: 'var(--color-text-secondary)',
                        display: 'flex',
                        alignItems: 'center',
                        gap: 'var(--space-2)',
                      }}
                    >
                      <Lock size={14} color="var(--color-warning)" />
                      <span>Verification decisions reserved for Verification Executives</span>
                    </div>
                  )}

                  {/* KYC & Background Verification Checks */}
                  <div style={{ display: 'flex', flexDirection: 'column', gap: 'var(--space-2)' }}>
                    {/* Read-only Mobile OTP Verification row */}
                    <div
                      data-testid="check-card-PHONE_OTP"
                      style={{
                        border: '1px solid var(--color-border)',
                        borderRadius: 'var(--radius-md)',
                        backgroundColor: 'var(--color-surface)',
                        padding: 'var(--space-3) var(--space-4)',
                        display: 'flex',
                        alignItems: 'center',
                        justifyContent: 'space-between',
                        flexWrap: 'wrap',
                        gap: 'var(--space-3)',
                      }}
                    >
                      <div style={{ display: 'flex', flexDirection: 'column', gap: '3px', minWidth: 0, flex: '1 1 auto' }}>
                        <h4 style={{ fontSize: 'var(--font-size-sm)', fontWeight: 700, color: 'var(--color-text-primary)', margin: 0 }}>
                          Mobile OTP Verification
                        </h4>
                        <div data-testid="step3-timestamp-PHONE_OTP" style={{ fontSize: '12px', color: 'var(--color-text-secondary)' }}>
                          {preCheckOtpPassed
                            ? dossier?.preCheckOtpVerifiedAt
                              ? `Verified on ${formatRegistrationDateIST(dossier.preCheckOtpVerifiedAt)}`
                              : 'Verified (timestamp unavailable)'
                            : 'Awaiting verification'}
                        </div>
                      </div>
                      <div style={{ display: 'flex', alignItems: 'center', gap: 'var(--space-2)' }}>
                        <span style={{ fontSize: 'var(--font-size-xs)', color: 'var(--color-text-secondary)', fontWeight: 500 }}>
                          Status:
                        </span>
                        <span
                          data-testid="step3-otp-status"
                          style={{
                            padding: '2px 10px',
                            borderRadius: 'var(--radius-full)',
                            fontSize: 'var(--font-size-xs)',
                            fontWeight: 700,
                            backgroundColor: preCheckOtpPassed ? 'var(--color-status-success-bg)' : '#fffbeb',
                            color: preCheckOtpPassed ? 'var(--color-status-success-text)' : '#b45309',
                            border: `1px solid ${preCheckOtpPassed ? 'var(--color-status-success-border)' : '#fde68a'}`,
                          }}
                        >
                          {preCheckOtpPassed ? 'Verified' : 'Pending'}
                        </span>
                      </div>
                    </div>

                    {allCheckItems.map((item) => {
                      const check = checks?.[item.type] || item.check || {
                        id: undefined,
                        type: item.type,
                        title: item.title,
                        status: item.status,
                        evaluationMethod: item.evaluationMethod,
                      };
                      const normType = normalizePolicyCheckType(check.type);
                      const isStep2DocumentCheck =
                        normType === 'IDENTITY' ||
                        normType === 'ADDRESS' ||
                        docStepReadiness.requiredDocumentTypes.includes(normType);
                      const isApproved = check.status === 'APPROVED';
                      const isRejected = check.status === 'REJECTED';
                      const isNotSubmitted = check.status === 'NOT_SUBMITTED';
                      const isPendingRecheck = hasPendingReVerification(check);
                      const isRecheckDue = check.status === 'RECHECK_DUE' || isPendingRecheck;
                      const isInReview = check.status === 'IN_REVIEW' && !isPendingRecheck;
                      const isTerminal = check.terminal === true || isTerminalRejectionCode(check.rejectionCode || check.rejectionCategory);
                      const rawCheckId = check.id || check.checkId || (item.type ? checks?.[item.type]?.id : undefined);
                      const checkId = rawCheckId && typeof rawCheckId === 'string' && rawCheckId.trim() !== '' ? rawCheckId.trim() : '';
                      const checkName = isPoliceCheckType(item.type) ? 'Police Certificate' : item.title;
                      const requirementClassification = classifyCheckRequirement(check.type, {
                        check,
                        backendRequiredChecks: dossier?.requiredChecks,
                        category: dossier?.category,
                        categories: dossier?.categories,
                        trustExplicitRequiredChecksOnly,
                      });

                      const emergencyCheck = checks?.EMERGENCY_CONTACT;
                      const emergencyRequirement = classifyCheckRequirement('EMERGENCY_CONTACT', {
                        check: emergencyCheck,
                        backendRequiredChecks: dossier?.requiredChecks,
                        category: dossier?.category,
                        categories: dossier?.categories,
                        trustExplicitRequiredChecksOnly,
                      });
                      const isDependencyLocked =
                        !isReadOnly &&
                        !isHistoricallyVerified &&
                        !isApplicationRejected &&
                        (normType === 'REFERENCE' || (normType as string) === 'PREVIOUS_EMPLOYMENT') &&
                        emergencyRequirement === 'REQUIRED' &&
                        emergencyCheck?.status !== 'APPROVED';

                      const isActionableState =
                        !isStep2DocumentCheck &&
                        requirementClassification !== 'NOT_APPLICABLE' &&
                        !isApproved &&
                        !isRejected &&
                        !isTerminal &&
                        !isNotSubmitted &&
                        Boolean(checkId);
                      const showDecisionButtons =
                        !isReadOnly &&
                        !isHistoricallyVerified &&
                        !isApplicationRejected &&
                        canReview &&
                        canDecide &&
                        isActionableState;

                      const rawFirstNote = check.notes && check.notes.length > 0 ? check.notes[0] : undefined;
                      const latestNote = typeof rawFirstNote === 'string' ? rawFirstNote : undefined;

                      // Locate associated reviewable document if one exists for document/certificate checks
                      const linkedDoc =
                        submittedDocs.find(
                          (d) =>
                            normalizePolicyCheckType(d.checkType) === normType ||
                            (isPoliceCheckType(d.checkType) && isPoliceCheckType(normType))
                        ) ||
                        check.documents?.find((d) => Boolean(d.documentId || d.id) && d.available !== false) ||
                        (check.documentMetadata && (check.documentMetadata.documentId || check.documentMetadata.id)
                          ? check.documentMetadata
                          : null);
                      const linkedDocId = linkedDoc ? (linkedDoc.documentId || linkedDoc.id || null) : null;
                      const isDetailsPanelType =
                        normType === 'EMERGENCY_CONTACT' || isReferenceCheckType(normType);

                      // Authentic backend event timestamp resolution (never fabricated or substituted with current time)
                      const historyList = Array.isArray(check.history) ? check.history : [];
                      const latestHistoryEvent = historyList.length > 0 ? historyList[historyList.length - 1] : undefined;
                      const approvedHistoryEvent = [...historyList].reverse().find(
                        (ev) => String(ev.toStatus || '').toUpperCase() === 'APPROVED' || String(ev.action || '').toUpperCase().includes('APPROV')
                      );
                      const rejectedHistoryEvent = [...historyList].reverse().find(
                        (ev) => String(ev.toStatus || '').toUpperCase() === 'REJECTED' || String(ev.action || '').toUpperCase().includes('REJECT')
                      );

                      const timestampLine = (() => {
                        if (requirementClassification === 'NOT_APPLICABLE') {
                          return 'Not applicable for this role';
                        }
                        if (isNotSubmitted) {
                          return 'Awaiting submission';
                        }
                        if (isTerminal || isRejected) {
                          const ts = check.decidedAt || check.verifiedAt || rejectedHistoryEvent?.createdAt || check.updatedAt;
                          return ts
                            ? `${isTerminal ? 'Disqualified' : 'Rejected'} on ${formatRegistrationDateIST(ts)}`
                            : `${isTerminal ? 'Disqualified' : 'Rejected'} (timestamp unavailable)`;
                        }
                        if (isRecheckDue) {
                          const ts = check.updatedAt || check.decidedAt || check.verifiedAt || latestHistoryEvent?.createdAt;
                          return ts
                            ? `Re-check requested on ${formatRegistrationDateIST(ts)}`
                            : 'Awaiting re-verification';
                        }
                        if (isApproved) {
                          const ts =
                            check.verifiedAt ||
                            check.decidedAt ||
                            check.approvedAt ||
                            approvedHistoryEvent?.createdAt ||
                            check.updatedAt;
                          const verb =
                            normType === 'EMERGENCY_CONTACT'
                              ? 'Verified on'
                              : isReferenceCheckType(normType)
                                ? 'Updated on'
                                : 'Approved on';
                          if (ts) {
                            return `${verb} ${formatRegistrationDateIST(ts)}`;
                          }
                          return normType === 'EMERGENCY_CONTACT'
                            ? 'Verified (timestamp unavailable)'
                            : 'Approved (timestamp unavailable)';
                        }
                        const ts =
                          check.updatedAt ||
                          check.claimedAt ||
                          check.submittedAt ||
                          linkedDoc?.submittedAt ||
                          linkedDoc?.createdAt ||
                          check.documentMetadata?.submittedAt ||
                          check.documentMetadata?.createdAt ||
                          latestHistoryEvent?.createdAt;
                        if (ts) {
                          const verb = isReferenceCheckType(normType) || isInReview ? 'Updated on' : 'Submitted on';
                          return `${verb} ${formatRegistrationDateIST(ts)}`;
                        }
                        return 'Awaiting verification';
                      })();

                      let unavailableLabel = 'Pending';
                      let unavailableTitle: string | undefined;
                      if (requirementClassification === 'NOT_APPLICABLE') {
                        unavailableLabel = 'Not Applicable';
                        unavailableTitle = `${checkName} is not applicable to this worker role (${dossier?.category || 'General'}).`;
                      } else if (isApproved) {
                        unavailableLabel = 'Approved';
                      } else if (isTerminal) {
                        unavailableLabel = 'Disqualified';
                      } else if (isRejected) {
                        unavailableLabel = 'Rejected';
                      } else if (isStep2DocumentCheck) {
                        unavailableLabel = isNotSubmitted ? 'Awaiting Submission' : isRecheckDue ? 'Re-check Due' : 'Review in Step 2';
                        unavailableTitle = 'Identity and Address documents are verified directly in Step 2 — Documents Review.';
                      } else if (isNotSubmitted || !checkId) {
                        if (requirementClassification === 'OPTIONAL') {
                          unavailableLabel = 'Not Required';
                          unavailableTitle = 'Optional check not submitted by worker; no admin verification required.';
                        } else {
                          unavailableLabel = 'Awaiting Submission';
                          unavailableTitle = 'Waiting for worker to submit this required check before admin review.';
                        }
                      } else if (isRecheckDue) {
                        unavailableLabel = 'Re-check Due';
                        unavailableTitle = 'Re-verification requested; awaiting updated submission or review.';
                      } else if (isInReview) {
                        unavailableLabel = 'In Review';
                        unavailableTitle = 'Verification check is currently under review.';
                      } else if (!canReview || !canDecide) {
                        unavailableLabel = 'Pending Review';
                        unavailableTitle = 'Verification decisions reserved for authorized Verification Executives.';
                      }

                      const showViewButton = requirementClassification !== 'NOT_APPLICABLE' || Boolean(linkedDocId);
                      const isDetailsOpen = step3DetailCheckType === check.type;

                      const handleStep3View = () => {
                        if (!isDetailsPanelType && linkedDocId) {
                          if (!canViewDocuments) {
                            setStep3DetailCheckType(isDetailsOpen ? null : check.type);
                            return;
                          }
                          setStep3DetailCheckType(null);
                          setDocZoom(1);
                          setDocRotation(0);
                          setSelectedDocId(linkedDocId);
                          setActiveDocType(check.type);
                          setIsDocPreviewOpen(true);
                          return;
                        }
                        setStep3DetailCheckType(isDetailsOpen ? null : check.type);
                      };

                      return (
                        <div
                          key={check.type}
                          data-testid={`check-card-${check.type}`}
                          style={{
                            border: '1px solid var(--color-border)',
                            borderRadius: 'var(--radius-md)',
                            backgroundColor: 'var(--color-surface)',
                            padding: 'var(--space-3) var(--space-4)',
                            display: 'flex',
                            flexDirection: 'column',
                            gap: 'var(--space-3)',
                          }}
                        >
                          <div
                            style={{
                              display: 'flex',
                              alignItems: 'center',
                              justifyContent: 'space-between',
                              flexWrap: 'wrap',
                              gap: 'var(--space-3)',
                            }}
                          >
                            <div style={{ display: 'flex', flexDirection: 'column', gap: '3px', minWidth: 0, flex: '1 1 auto' }}>
                              <h4
                                style={{
                                  fontSize: 'var(--font-size-sm)',
                                  fontWeight: 700,
                                  color: 'var(--color-text-primary)',
                                  margin: 0,
                                  display: 'inline-flex',
                                  alignItems: 'center',
                                  gap: '6px',
                                  flexWrap: 'wrap',
                                }}
                              >
                                <span>{checkName}</span>
                                {normType === 'REFERENCE' && requirementClassification === 'OPTIONAL' && (
                                  <span
                                    data-testid="step3-optional-tag-REFERENCE"
                                    style={{
                                      fontSize: '12px',
                                      fontWeight: 500,
                                      color: 'var(--color-text-secondary)',
                                    }}
                                  >
                                    (Optional)
                                  </span>
                                )}
                              </h4>
                              <div data-testid={`step3-timestamp-${check.type}`} style={{ fontSize: '12px', color: 'var(--color-text-secondary)' }}>
                                {timestampLine}
                              </div>

                              {isDependencyLocked && showDecisionButtons && (
                                <div
                                  data-testid={`step3-dependency-lock-${check.type}`}
                                  style={{
                                    fontSize: '11.5px',
                                    color: '#92400e',
                                    display: 'inline-flex',
                                    alignItems: 'center',
                                    gap: '5px',
                                    marginTop: '2px',
                                  }}
                                >
                                  <Lock size={12} color="#d97706" />
                                  <span>Approve required Emergency Contact first to unlock Employer Reference.</span>
                                </div>
                              )}
                              {isRejected && check.rejectionRemarks && (
                                <div
                                  data-testid={`step3-check-correction-note-${check.type}`}
                                  style={{
                                    fontSize: 'var(--font-size-xs)',
                                    color: 'var(--color-error-dark, #b91c1c)',
                                    wordBreak: 'break-word',
                                    marginTop: '2px',
                                  }}
                                >
                                  {check.rejectionRemarks}
                                </div>
                              )}
                            </div>

                            <div style={{ display: 'flex', alignItems: 'center', gap: 'var(--space-2)', flexWrap: 'wrap' }}>
                              {showViewButton && (
                                <>
                                  <button
                                    type="button"
                                    data-testid={`step3-view-btn-${check.type}`}
                                    aria-label={`View ${checkName}`}
                                    aria-expanded={isDetailsOpen ? true : undefined}
                                    onClick={handleStep3View}
                                    style={{
                                      padding: '4px 10px',
                                      borderRadius: 'var(--radius-sm)',
                                      backgroundColor: isDetailsOpen ? 'var(--color-primary-subtle)' : 'var(--color-bg-subtle)',
                                      color: 'var(--color-primary)',
                                      border: '1px solid var(--color-border)',
                                      fontSize: 'var(--font-size-xs)',
                                      fontWeight: 600,
                                      cursor: 'pointer',
                                      display: 'inline-flex',
                                      alignItems: 'center',
                                      gap: '4px',
                                    }}
                                  >
                                    <Eye size={13} />
                                    View
                                  </button>
                                  <span aria-hidden="true" style={{ color: 'var(--color-text-muted)', fontSize: 'var(--font-size-xs)' }}>
                                    —
                                  </span>
                                </>
                              )}

                              {showDecisionButtons ? (
                                <>
                                  <StatusBadge
                                    status={isRecheckDue ? 'RECHECK_DUE' : isInReview ? 'IN_REVIEW' : check.status === 'SUBMITTED' ? 'SUBMITTED' : 'PENDING'}
                                  />
                                  <button
                                    type="button"
                                    aria-label="Approve Check"
                                    onClick={() => {
                                      openApproveCheckDialog(checkId, check.type, item.title, check);
                                    }}
                                    disabled={approveCheckMutation.isPending || approveSubmitLockRef.current || isDependencyLocked}
                                    title={
                                      isDependencyLocked
                                        ? 'Locked: Approve Emergency Contact before Employer Reference'
                                        : 'Approve Check'
                                    }
                                    style={{
                                      padding: '6px 14px',
                                      borderRadius: 'var(--radius-sm)',
                                      backgroundColor: isDependencyLocked ? 'var(--color-bg-disabled, #e2e8f0)' : 'var(--color-success)',
                                      color: isDependencyLocked ? 'var(--color-text-disabled, #64748b)' : '#ffffff',
                                      border: 'none',
                                      fontSize: 'var(--font-size-xs)',
                                      fontWeight: 600,
                                      cursor: isDependencyLocked ? 'not-allowed' : 'pointer',
                                      display: 'inline-flex',
                                      alignItems: 'center',
                                      gap: '4px',
                                    }}
                                  >
                                    <Check size={13} />
                                    Approve
                                  </button>
                                </>
                              ) : isRejected ? (
                                <>
                                  {isTerminal ? (
                                    <span
                                      role="status"
                                      aria-label="Status: Disqualified"
                                      style={{
                                        display: 'inline-flex',
                                        alignItems: 'center',
                                        padding: '2px 8px',
                                        fontSize: 'var(--font-size-xs)',
                                        fontWeight: 600,
                                        borderRadius: 'var(--radius-full)',
                                        backgroundColor: 'var(--color-status-danger-bg)',
                                        border: '1px solid var(--color-status-danger-border)',
                                        color: 'var(--color-status-danger-text)',
                                      }}
                                    >
                                      Disqualified
                                    </span>
                                  ) : (
                                    <StatusBadge status="REJECTED" />
                                  )}
                                  <button
                                    type="button"
                                    data-testid={`step3-view-rejection-details-btn-${check.type}`}
                                    onClick={() => setRejectionDetailsCheckType(check.type)}
                                    style={{
                                      padding: '4px 10px',
                                      borderRadius: 'var(--radius-sm)',
                                      backgroundColor: 'var(--color-error-bg)',
                                      color: 'var(--color-error-dark)',
                                      border: '1px solid var(--color-error)',
                                      fontSize: 'var(--font-size-xs)',
                                      fontWeight: 600,
                                      cursor: 'pointer',
                                      display: 'inline-flex',
                                      alignItems: 'center',
                                      gap: '4px',
                                    }}
                                  >
                                    <XCircle size={13} />
                                    View Rejection Details
                                  </button>
                                </>
                              ) : isStep2DocumentCheck && !isApproved && !isReadOnly && !isApplicationRejected && requirementClassification !== 'NOT_APPLICABLE' ? (
                                <button
                                  type="button"
                                  data-testid={`review-in-step2-${check.type}`}
                                  onClick={() => {
                                    setActiveDocType(check.type);
                                    setCurrentStep(2);
                                  }}
                                  style={{
                                    padding: '4px 10px',
                                    borderRadius: 'var(--radius-sm)',
                                    backgroundColor: 'var(--color-bg-subtle)',
                                    color: 'var(--color-primary)',
                                    border: '1px solid var(--color-border)',
                                    fontSize: 'var(--font-size-xs)',
                                    fontWeight: 600,
                                    cursor: 'pointer',
                                  }}
                                >
                                  Review in Step 2
                                </button>
                              ) : isApproved ? (
                                <StatusBadge status="APPROVED" />
                              ) : (
                                <span
                                  title={unavailableTitle}
                                  style={{
                                    fontSize: 'var(--font-size-xs)',
                                    fontWeight: 600,
                                    color: isTerminal ? 'var(--color-error-dark)' : 'var(--color-text-secondary)',
                                  }}
                                >
                                  {unavailableLabel}
                                </span>
                              )}
                            </div>
                          </div>

                          {/* Compact inline evidence / details panel for Step 3 View action */}
                          {isDetailsOpen && (
                            <div
                              data-testid={`step3-details-panel-${check.type}`}
                              style={{
                                padding: 'var(--space-3)',
                                borderRadius: 'var(--radius-sm)',
                                backgroundColor: 'var(--color-bg-subtle)',
                                border: '1px solid var(--color-border)',
                                display: 'flex',
                                flexDirection: 'column',
                                gap: 'var(--space-2)',
                                fontSize: 'var(--font-size-xs)',
                              }}
                            >
                              <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', gap: 'var(--space-2)' }}>
                                <strong style={{ color: 'var(--color-navy)' }}>
                                  {checkName} Details
                                </strong>
                                <button
                                  type="button"
                                  aria-label={`Close ${checkName} details`}
                                  onClick={() => setStep3DetailCheckType(null)}
                                  style={{
                                    border: 'none',
                                    background: 'transparent',
                                    color: 'var(--color-text-secondary)',
                                    cursor: 'pointer',
                                    fontSize: '11px',
                                    fontWeight: 600,
                                    display: 'inline-flex',
                                    alignItems: 'center',
                                    gap: '2px',
                                  }}
                                >
                                  <X size={12} />
                                  Close
                                </button>
                              </div>

                              {normType === 'EMERGENCY_CONTACT' ? (
                                renderEmergencyContactFields({
                                  testIdPrefix: 'step3-emergency-contact',
                                  emptyMessage: 'Emergency contact details are not available yet.',
                                  overrideNotes: latestNote,
                                })
                              ) : isReferenceCheckType(normType) ? (
                                (() => {
                                  const matchingRef = (() => {
                                    const refs = dossier?.references;
                                    if (!Array.isArray(refs) || refs.length === 0) return undefined;
                                    const prevName = String(dossier?.previousEmployer?.name || '').trim().toLowerCase();
                                    const prevDigits = String(
                                      dossier?.previousEmployer?.mobile ||
                                        dossier?.previousEmployer?.phone ||
                                        ''
                                    )
                                      .replace(/\D/g, '')
                                      .slice(-10);
                                    if (!prevName && !prevDigits) {
                                      return refs[0];
                                    }
                                    return refs.find((r) => {
                                      const refDigits = String(r.mobile || '').replace(/\D/g, '').slice(-10);
                                      const refNm = String(r.name || '').trim().toLowerCase();
                                      return (
                                        (prevDigits && refDigits && refDigits === prevDigits) ||
                                        (prevName && refNm && refNm === prevName)
                                      );
                                    });
                                  })();
                                  const refName =
                                    check.contactDetails?.contactName ||
                                    dossier?.previousEmployer?.name ||
                                    matchingRef?.name;
                                  const refPhone =
                                    check.contactDetails?.phoneMasked ||
                                    dossier?.previousEmployer?.phone ||
                                    dossier?.previousEmployer?.mobile ||
                                    dossier?.previousEmployer?.phoneMasked ||
                                    matchingRef?.mobile;
                                  const refRole =
                                    check.contactDetails?.relationshipOrRole ||
                                    dossier?.previousEmployer?.role ||
                                    dossier?.previousEmployer?.relationship ||
                                    dossier?.previousEmployer?.relationshipOrRole ||
                                    matchingRef?.relationship ||
                                    undefined;
                                  const refPeriod = dossier?.previousEmployer?.period;
                                  const refNotes = check.contactDetails?.callNotes || dossier?.previousEmployer?.feedback || latestNote;
                                  if (!refName && !refPhone && !refRole && !refPeriod && !refNotes) {
                                    return (
                                      <div style={{ color: 'var(--color-text-secondary)' }}>
                                        Employer reference details are not available yet.
                                      </div>
                                    );
                                  }
                                  return (
                                    <div style={{ display: 'grid', gridTemplateColumns: 'repeat(auto-fit, minmax(160px, 1fr))', gap: 'var(--space-2)' }}>
                                      <div>
                                        <span style={{ color: 'var(--color-text-secondary)', display: 'block', fontSize: '11px' }}>Employer / Reference Name</span>
                                        <strong style={{ color: 'var(--color-text-primary)' }}>{refName || 'Not provided'}</strong>
                                      </div>
                                      <div>
                                        <span style={{ color: 'var(--color-text-secondary)', display: 'block', fontSize: '11px' }}>Contact Number</span>
                                        <strong style={{ color: 'var(--color-text-primary)' }}>{refPhone ? formatPhoneNumber(refPhone) : 'Not provided'}</strong>
                                      </div>
                                      <div>
                                        <span style={{ color: 'var(--color-text-secondary)', display: 'block', fontSize: '11px' }}>Role / Relationship</span>
                                        <strong style={{ color: 'var(--color-text-primary)' }}>{refRole || 'Not provided'}</strong>
                                      </div>
                                      {refPeriod && (
                                        <div>
                                          <span style={{ color: 'var(--color-text-secondary)', display: 'block', fontSize: '11px' }}>Tenure / Period</span>
                                          <strong style={{ color: 'var(--color-text-primary)' }}>{refPeriod}</strong>
                                        </div>
                                      )}
                                      {refNotes && (
                                        <div style={{ gridColumn: '1 / -1' }}>
                                          <span style={{ color: 'var(--color-text-secondary)', display: 'block', fontSize: '11px' }}>Call Notes / Feedback</span>
                                          <span style={{ color: 'var(--color-text-primary)' }}>{refNotes}</span>
                                        </div>
                                      )}
                                    </div>
                                  );
                                })()
                              ) : isPoliceCheckType(normType) ? (
                                (() => {
                                  const refNum = check.referenceNumber || check.documentMetadata?.docNumberMasked;
                                  const expDate = check.expiresOn || check.documentMetadata?.expiryDate;
                                  if (!refNum && !expDate && !latestNote) {
                                    return (
                                      <div style={{ color: 'var(--color-text-secondary)' }}>
                                        No police certificate document or reference details have been submitted yet.
                                      </div>
                                    );
                                  }
                                  return (
                                    <div style={{ display: 'grid', gridTemplateColumns: 'repeat(auto-fit, minmax(160px, 1fr))', gap: 'var(--space-2)' }}>
                                      <div>
                                        <span style={{ color: 'var(--color-text-secondary)', display: 'block', fontSize: '11px' }}>Certificate Reference</span>
                                        <strong style={{ color: 'var(--color-text-primary)' }}>{refNum || 'Not provided'}</strong>
                                      </div>
                                      <div>
                                        <span style={{ color: 'var(--color-text-secondary)', display: 'block', fontSize: '11px' }}>Valid Until</span>
                                        <strong style={{ color: 'var(--color-text-primary)' }}>
                                          {expDate ? String(expDate).split('T')[0] : 'Not provided'}
                                        </strong>
                                      </div>
                                      {latestNote && (
                                        <div style={{ gridColumn: '1 / -1' }}>
                                          <span style={{ color: 'var(--color-text-secondary)', display: 'block', fontSize: '11px' }}>Verification Notes</span>
                                          <span style={{ color: 'var(--color-text-primary)' }}>{latestNote}</span>
                                        </div>
                                      )}
                                      <div style={{ gridColumn: '1 / -1', color: 'var(--color-text-secondary)' }}>
                                        Certificate file: Not uploaded (verified via manual/offline certificate tracking).
                                      </div>
                                    </div>
                                  );
                                })()
                              ) : !canViewDocuments ? (
                                <div style={{ color: 'var(--color-text-secondary)', fontStyle: 'italic' }}>
                                  Restricted Personal Document: Document preview requires Verification Document View permission.
                                </div>
                              ) : (
                                <div style={{ color: 'var(--color-text-secondary)' }}>
                                  No uploaded document is available for this check.
                                  {check.documentMetadata?.docNumberMasked && (
                                    <span> Document Ref: <strong>{check.documentMetadata.docNumberMasked}</strong>.</span>
                                  )}
                                </div>
                              )}
                            </div>
                          )}
                        </div>
                      );
                    })}
                  </div>
                </div>
              )}

              {/* STEP 4: FINAL REVIEW & APPROVAL */}
              {currentStep === 4 && (() => {
                const serviceCategoryLabel =
                  dossier.categories && dossier.categories.length > 0
                    ? dossier.categories.join(', ')
                    : dossier.category || 'General';
                const workerInitials = (dossier.workerName || 'W')
                  .split(/\s+/)
                  .filter(Boolean)
                  .slice(0, 2)
                  .map((p) => p[0]?.toUpperCase() || '')
                  .join('') || 'W';
                const isFinalizedApproved = Boolean(
                  isApprovedDossier || isPostApprovalActiveLifecycle || isHistoricallyVerified
                );
                const pendingMandatoryItems = mandatoryChecks.filter(
                  (c) => c.required && c.status !== 'APPROVED' && (!c.isPreCheck || c.status !== 'PASSED')
                );
                const rejectedItems = mandatoryChecks.filter((c) => c.status === 'REJECTED');
                const trimmedFinalNotes = finalApprovalNotes.trim();
                const isFinalRemarksTooLong = trimmedFinalNotes.length > 1000;
                const isActionRequiredApp =
                  String(dossier.applicationStatus || '').trim().toUpperCase() === 'ACTION_REQUIRED' ||
                  String(dossier.applicationStatus || '').trim().toUpperCase() === 'CORRECTIONS_REQUIRED' ||
                  String(dossier.status || '').trim().toUpperCase() === 'ACTION_REQUIRED' ||
                  String(dossier.status || '').trim().toUpperCase() === 'CORRECTIONS_REQUIRED';
                const canSubmitFinalDecision = Boolean(
                  !isReadOnly &&
                  !isFinalizedApproved &&
                  !isApplicationRejected &&
                  allMandatoryPassed &&
                  !hasRejectedMandatoryCheck &&
                  !dossier.contractInconsistency &&
                  canApproveWorker &&
                  !isFinalRemarksTooLong
                );

                const verificationResultState =
                  isApplicationRejected || hasRejectedMandatoryCheck
                    ? {
                      label: 'Verification rejected',
                      tone: 'danger' as const,
                      detail: isApplicationRejected
                        ? 'Worker application was rejected and closed.'
                        : `${rejectedItems.map((c) => c.title).join(', ') || 'One or more mandatory checks'} rejected and unresolved.`,
                    }
                    : allMandatoryPassed || isFinalizedApproved
                      ? {
                        label: 'All mandatory checks passed',
                        tone: 'success' as const,
                        detail:
                          isPostApprovalActiveLifecycle && docReverificationSummary.hasActiveReverification
                            ? 'Approved KYC baseline remains valid while requested document re-upload is active.'
                            : 'All mandatory checks are satisfied; Optional and Not Applicable checks do not block approval.',
                      }
                      : {
                        label: 'Verification incomplete',
                        tone: 'warning' as const,
                        detail: isActionRequiredApp
                          ? `Application status is ${dossier.applicationStatus || dossier.status}. Corrections or remaining checks are required before final approval.`
                          : `${approvedChecksCount} of ${totalMandatoryCount} mandatory checks approved. Pending: ${pendingMandatoryItems.map((c) => c.title).join(', ') || 'Required checks'}.`,
                      };

                const eligibilityState = isFinalizedApproved
                  ? {
                    label: 'Approved & signed off',
                    tone: 'success' as const,
                    detail: 'Final administrative approval and verification sign-off are already recorded.',
                  }
                  : canSubmitFinalDecision
                    ? {
                      label: 'Eligible for approval',
                      tone: 'success' as const,
                      detail: 'All mandatory criteria and permissions are satisfied for final approval.',
                    }
                    : {
                      label: 'Approval blocked',
                      tone: 'danger' as const,
                      detail: isApplicationRejected
                        ? 'Application rejected and closed.'
                        : hasRejectedMandatoryCheck
                          ? 'Resolve rejected mandatory verification check(s) before final approval.'
                          : dossier.contractInconsistency
                            ? 'Backend verification contract inconsistency must be resolved first.'
                            : !allMandatoryPassed
                              ? 'Mandatory verification criteria are still incomplete.'
                              : !canApproveWorker
                                ? 'Account lacks verification.signoff permission.'
                                : 'Final executive remarks exceed the 1000-character limit.',
                    };

                const toneStyle = (tone: 'success' | 'warning' | 'danger') =>
                  tone === 'success'
                    ? {
                      bg: 'var(--color-status-success-bg)',
                      border: 'var(--color-status-success-border)',
                      text: 'var(--color-status-success-text)',
                    }
                    : tone === 'warning'
                      ? {
                        bg: 'var(--color-warning-bg)',
                        border: 'var(--color-warning-border)',
                        text: 'var(--color-warning-text)',
                      }
                      : {
                        bg: 'var(--color-error-bg)',
                        border: 'var(--color-error-border)',
                        text: 'var(--color-error-dark)',
                      };

                const vrStyle = toneStyle(verificationResultState.tone);
                const elStyle = toneStyle(eligibilityState.tone);
                const recordedFinalRemark = dossier.approvalHistory?.[0]?.remarks;

                return (
                  <div
                    data-testid="step4-final-review-page"
                    style={{
                      backgroundColor: 'var(--color-surface)',
                      borderRadius: 'var(--radius-lg)',
                      border: '1px solid var(--color-border)',
                      padding: 'var(--space-6)',
                      display: 'flex',
                      flexDirection: 'column',
                      gap: 'var(--space-5)',
                    }}
                  >
                    {/* A. Header */}
                    <div style={{ borderBottom: '1px solid var(--color-border)', paddingBottom: 'var(--space-3)' }}>
                      <h3
                        style={{
                          fontSize: 'var(--font-size-lg)',
                          fontWeight: 800,
                          color: 'var(--color-navy)',
                          margin: '0 0 4px 0',
                        }}
                      >
                        Step 4 — Final Review & Approval
                      </h3>
                      <p style={{ fontSize: 'var(--font-size-xs)', color: 'var(--color-text-secondary)', margin: 0 }}>
                        Review the worker application and verification outcome before making the final decision.
                      </p>
                    </div>

                    {/* Immediate Post-Approval Confirmation Summary (remains read-only on Step 4) */}
                    {isOnboardedSuccess && onboardedResult && (
                      <div
                        data-testid="step4-approval-confirmation-card"
                        style={{
                          backgroundColor: 'var(--color-status-success-bg)',
                          borderRadius: 'var(--radius-md)',
                          border: '1px solid var(--color-status-success-border)',
                          padding: 'var(--space-4)',
                          display: 'flex',
                          flexDirection: 'column',
                          gap: 'var(--space-3)',
                        }}
                      >
                        <div style={{ display: 'flex', alignItems: 'flex-start', justifyContent: 'space-between', flexWrap: 'wrap', gap: 'var(--space-3)' }}>
                          <div style={{ display: 'flex', alignItems: 'center', gap: 'var(--space-3)' }}>
                            <CheckCircle2 size={24} color="var(--color-status-success-text)" style={{ flexShrink: 0 }} />
                            <div>
                              <strong style={{ fontSize: 'var(--font-size-base)', color: 'var(--color-navy)', display: 'block' }}>
                                {onboardedResult.activationStatus === 'ACTIVE'
                                  ? 'Worker Successfully Onboarded'
                                  : 'Verification Sign-Off Recorded'}
                              </strong>
                              <span style={{ fontSize: 'var(--font-size-xs)', color: 'var(--color-text-secondary)' }}>
                                {onboardedResult.activationStatus === 'ACTIVE'
                                  ? 'The worker application has been formally verified, approved, and the worker is now active on the SevaNest platform roster.'
                                  : 'Final verification sign-off is saved on the backend. Worker activation remains pending until platform activation completes.'}
                              </span>
                            </div>
                          </div>
                          <button
                            type="button"
                            onClick={onClose}
                            style={{
                              padding: '6px 14px',
                              borderRadius: 'var(--radius-md)',
                              backgroundColor: 'var(--color-primary)',
                              color: '#ffffff',
                              border: 'none',
                              fontSize: 'var(--font-size-xs)',
                              fontWeight: 700,
                              cursor: 'pointer',
                              flexShrink: 0,
                            }}
                          >
                            Return to Verification Queue
                          </button>
                        </div>

                        <div
                          style={{
                            backgroundColor: 'var(--color-surface)',
                            borderRadius: 'var(--radius-sm)',
                            border: '1px solid var(--color-border)',
                            padding: 'var(--space-3)',
                            display: 'grid',
                            gridTemplateColumns: 'repeat(auto-fit, minmax(min(100%, 170px), 1fr))',
                            gap: 'var(--space-3)',
                          }}
                        >
                          <div>
                            <span style={{ fontSize: '11px', color: 'var(--color-text-secondary)', display: 'block' }}>
                              Worker Name
                            </span>
                            <strong style={{ fontSize: 'var(--font-size-xs)', color: 'var(--color-text-primary)' }}>
                              {onboardedResult.workerName}
                            </strong>
                          </div>
                          <div>
                            <span style={{ fontSize: '11px', color: 'var(--color-text-secondary)', display: 'block' }}>
                              Worker ID
                            </span>
                            <strong style={{ fontSize: 'var(--font-size-xs)', color: 'var(--color-text-primary)', fontFamily: 'monospace' }}>
                              {onboardedResult.workerId}
                            </strong>
                          </div>
                          <div>
                            <span style={{ fontSize: '11px', color: 'var(--color-text-secondary)', display: 'block' }}>
                              Confirmed Verification Status
                            </span>
                            <span
                              style={{
                                display: 'inline-block',
                                padding: '2px 8px',
                                borderRadius: 'var(--radius-sm)',
                                fontSize: '11px',
                                fontWeight: 700,
                                backgroundColor: 'var(--color-status-success-bg)',
                                color: 'var(--color-status-success-text)',
                                border: '1px solid var(--color-status-success-border)',
                              }}
                            >
                              {onboardedResult.verificationStatus}
                            </span>
                          </div>
                          <div>
                            <span style={{ fontSize: '11px', color: 'var(--color-text-secondary)', display: 'block' }}>
                              Confirmed Worker Activation Status
                            </span>
                            <span
                              data-testid="confirmed-activation-status"
                              style={{
                                display: 'inline-block',
                                padding: '2px 8px',
                                borderRadius: 'var(--radius-sm)',
                                fontSize: '11px',
                                fontWeight: 700,
                                backgroundColor:
                                  onboardedResult.activationStatus === 'ACTIVE'
                                    ? 'var(--color-status-success-bg)'
                                    : '#fffbeb',
                                color:
                                  onboardedResult.activationStatus === 'ACTIVE'
                                    ? 'var(--color-status-success-text)'
                                    : '#b45309',
                                border:
                                  onboardedResult.activationStatus === 'ACTIVE'
                                    ? '1px solid var(--color-status-success-border)'
                                    : '1px solid #fde68a',
                              }}
                            >
                              {onboardedResult.activationStatus}
                            </span>
                          </div>
                        </div>
                      </div>
                    )}

                    {/* Final Approval Error Banner (if mutation failed and dialog closed) */}
                    {!isConfirmFinalApproveOpen && finalApprovalError && (
                      <div
                        style={{
                          padding: 'var(--space-3) var(--space-4)',
                          backgroundColor: 'var(--color-error-bg)',
                          border: '1px solid var(--color-error-border)',
                          borderRadius: 'var(--radius-md)',
                          color: 'var(--color-error-dark)',
                          fontSize: 'var(--font-size-xs)',
                          display: 'flex',
                          alignItems: 'center',
                          gap: 'var(--space-2)',
                        }}
                      >
                        <AlertTriangle size={16} />
                        <span>{finalApprovalError}</span>
                      </div>
                    )}

                    {/* B. Worker Profile Summary */}
                    <section
                      aria-label="Worker Profile Summary"
                      data-testid="step4-worker-profile-summary"
                      style={{
                        padding: 'var(--space-4)',
                        backgroundColor: 'var(--color-bg-subtle)',
                        borderRadius: 'var(--radius-md)',
                        border: '1px solid var(--color-border)',
                        display: 'flex',
                        flexWrap: 'wrap',
                        alignItems: 'center',
                        justifyContent: 'space-between',
                        gap: 'var(--space-4)',
                      }}
                    >
                      <div style={{ display: 'flex', alignItems: 'center', gap: 'var(--space-3)', minWidth: 0, flex: '1 1 280px' }}>
                        <div
                          aria-hidden="true"
                          style={{
                            width: '44px',
                            height: '44px',
                            borderRadius: 'var(--radius-full)',
                            backgroundColor: 'var(--color-navy)',
                            color: '#ffffff',
                            display: 'flex',
                            alignItems: 'center',
                            justifyContent: 'center',
                            fontWeight: 800,
                            fontSize: 'var(--font-size-sm)',
                            flexShrink: 0,
                          }}
                        >
                          {workerInitials}
                        </div>
                        <div style={{ minWidth: 0, display: 'flex', flexDirection: 'column', gap: '4px' }}>
                          <div style={{ display: 'flex', alignItems: 'center', gap: 'var(--space-2)', flexWrap: 'wrap' }}>
                            <span style={{ fontSize: 'var(--font-size-base)', fontWeight: 700, color: 'var(--color-text-primary)' }}>
                              {dossier.workerName}
                            </span>
                            <span
                              style={{
                                fontSize: '11px',
                                fontFamily: 'monospace',
                                color: 'var(--color-text-secondary)',
                                backgroundColor: 'var(--color-surface)',
                                border: '1px solid var(--color-border)',
                                borderRadius: 'var(--radius-sm)',
                                padding: '1px 6px',
                                overflowWrap: 'anywhere',
                              }}
                            >
                              ID: {dossier.workerId || dossier.id}
                            </span>
                          </div>
                          <div
                            style={{
                              display: 'flex',
                              flexWrap: 'wrap',
                              gap: 'var(--space-3)',
                              fontSize: 'var(--font-size-xs)',
                              color: 'var(--color-text-secondary)',
                            }}
                          >
                            <span style={{ display: 'inline-flex', alignItems: 'center', gap: '4px' }}>
                              <Briefcase size={13} />
                              {serviceCategoryLabel}
                            </span>
                            <span style={{ display: 'inline-flex', alignItems: 'center', gap: '4px' }}>
                              <Phone size={13} />
                              <MaskedPhoneText
                                phone={displayMobileNumber}
                                unmaskedPhone={dossier?.phone}
                                entityId={dossier?.workerId || dossierId}
                                entityType="worker"
                                fallbackText="Unavailable"
                                testId="dossier-header-mobile"
                              />
                            </span>
                          </div>
                        </div>
                      </div>

                      <div style={{ display: 'flex', flexWrap: 'wrap', alignItems: 'center', gap: 'var(--space-4)' }}>
                        <div>
                          <span style={{ fontSize: '11px', color: 'var(--color-text-secondary)', display: 'block', marginBottom: '2px' }}>
                            Application Status
                          </span>
                          <StatusBadge status={isApplicationRejected ? 'REJECTED' : (dossier.applicationStatus || dossier.status)} />
                        </div>
                        <div>
                          <span style={{ fontSize: '11px', color: 'var(--color-text-secondary)', display: 'block', marginBottom: '2px' }}>
                            Verification Status
                          </span>
                          <StatusBadge status={effectiveKycLevel} />
                        </div>
                      </div>
                    </section>

                    {/* C. Application Assessment */}
                    <section aria-label="Application Assessment" data-testid="step4-application-assessment">
                      <h4 style={{ fontSize: 'var(--font-size-xs)', fontWeight: 700, textTransform: 'uppercase', letterSpacing: '0.04em', color: 'var(--color-text-secondary)', margin: '0 0 var(--space-2) 0' }}>
                        Application Assessment
                      </h4>
                      <div
                        style={{
                          display: 'grid',
                          gridTemplateColumns: 'repeat(auto-fit, minmax(min(100%, 220px), 1fr))',
                          gap: 'var(--space-3)',
                        }}
                      >
                        <div
                          data-testid="step4-verification-result-card"
                          style={{
                            padding: 'var(--space-4)',
                            borderRadius: 'var(--radius-md)',
                            backgroundColor: vrStyle.bg,
                            border: `1px solid ${vrStyle.border}`,
                            display: 'flex',
                            flexDirection: 'column',
                            gap: '6px',
                          }}
                        >
                          <span style={{ fontSize: '11px', fontWeight: 700, textTransform: 'uppercase', letterSpacing: '0.03em', color: vrStyle.text }}>
                            Verification Result
                          </span>
                          <div style={{ display: 'flex', alignItems: 'center', gap: '8px', color: vrStyle.text, fontWeight: 800, fontSize: 'var(--font-size-sm)' }}>
                            {verificationResultState.tone === 'success' ? (
                              <CheckCircle2 size={18} />
                            ) : (
                              <AlertTriangle size={18} />
                            )}
                            <span>{verificationResultState.label}</span>
                          </div>
                          <p style={{ margin: 0, fontSize: 'var(--font-size-xs)', color: 'var(--color-text-secondary)', lineHeight: 1.45 }}>
                            {verificationResultState.detail}
                          </p>
                        </div>

                        <div
                          data-testid="step4-application-eligibility-card"
                          style={{
                            padding: 'var(--space-4)',
                            borderRadius: 'var(--radius-md)',
                            backgroundColor: elStyle.bg,
                            border: `1px solid ${elStyle.border}`,
                            display: 'flex',
                            flexDirection: 'column',
                            gap: '6px',
                          }}
                        >
                          <span style={{ fontSize: '11px', fontWeight: 700, textTransform: 'uppercase', letterSpacing: '0.03em', color: elStyle.text }}>
                            Application Eligibility
                          </span>
                          <div style={{ display: 'flex', alignItems: 'center', gap: '8px', color: elStyle.text, fontWeight: 800, fontSize: 'var(--font-size-sm)' }}>
                            {eligibilityState.tone === 'success' ? (
                              <ShieldCheck size={18} />
                            ) : (
                              <Lock size={18} />
                            )}
                            <span>{eligibilityState.label}</span>
                          </div>
                          <p style={{ margin: 0, fontSize: 'var(--font-size-xs)', color: 'var(--color-text-secondary)', lineHeight: 1.45 }}>
                            {eligibilityState.detail}
                          </p>
                        </div>
                      </div>
                    </section>

                    {/* D. Applicant Information */}
                    <section
                      aria-label="Applicant Information"
                      data-testid="step4-applicant-information"
                      style={{
                        padding: 'var(--space-4)',
                        borderRadius: 'var(--radius-md)',
                        border: '1px solid var(--color-border)',
                        backgroundColor: 'var(--color-surface)',
                      }}
                    >
                      <h4 style={{ fontSize: 'var(--font-size-xs)', fontWeight: 700, textTransform: 'uppercase', letterSpacing: '0.04em', color: 'var(--color-text-secondary)', margin: '0 0 var(--space-3) 0' }}>
                        Applicant Information
                      </h4>
                      <div
                        style={{
                          display: 'grid',
                          gridTemplateColumns: 'repeat(auto-fit, minmax(min(100%, 180px), 1fr))',
                          gap: 'var(--space-3)',
                        }}
                      >
                        <div>
                          <span style={{ fontSize: '11px', color: 'var(--color-text-secondary)', display: 'block' }}>Worker Name</span>
                          <strong style={{ fontSize: 'var(--font-size-sm)', color: 'var(--color-text-primary)' }}>
                            {dossier.workerName}
                          </strong>
                        </div>
                        <div>
                          <span style={{ fontSize: '11px', color: 'var(--color-text-secondary)', display: 'block' }}>Service Category</span>
                          <strong style={{ fontSize: 'var(--font-size-sm)', color: 'var(--color-text-primary)' }}>
                            {serviceCategoryLabel}
                          </strong>
                        </div>
                        <div>
                          <span style={{ fontSize: '11px', color: 'var(--color-text-secondary)', display: 'block' }}>Mobile Number</span>
                          <strong style={{ fontSize: 'var(--font-size-sm)', color: 'var(--color-text-primary)' }}>
                            <MaskedPhoneText
                              phone={displayMobileNumber}
                              unmaskedPhone={dossier?.phone}
                              entityId={dossier?.workerId || dossierId}
                              entityType="worker"
                              fallbackText="Unavailable"
                              testId="dossier-summary-mobile"
                            />
                          </strong>
                        </div>
                        <div>
                          <span style={{ fontSize: '11px', color: 'var(--color-text-secondary)', display: 'block', marginBottom: '2px' }}>
                            Application Status
                          </span>
                          <StatusBadge status={isApplicationRejected ? 'REJECTED' : (dossier.applicationStatus || dossier.status)} />
                        </div>
                        <div>
                          <span style={{ fontSize: '11px', color: 'var(--color-text-secondary)', display: 'block', marginBottom: '2px' }}>
                            Verification Status
                          </span>
                          <StatusBadge status={effectiveKycLevel} />
                        </div>
                      </div>
                    </section>

                    {/* E. Executive Review */}
                    <section
                      aria-label="Executive Review"
                      data-testid="step4-executive-review"
                      style={{
                        padding: 'var(--space-4)',
                        borderRadius: 'var(--radius-md)',
                        border: '1px solid var(--color-border)',
                        backgroundColor: 'var(--color-bg-subtle)',
                        display: 'flex',
                        flexDirection: 'column',
                        gap: 'var(--space-2)',
                      }}
                    >
                      <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', gap: 'var(--space-2)' }}>
                        <label
                          htmlFor="step4-executive-remarks-input"
                          style={{ fontSize: 'var(--font-size-xs)', fontWeight: 700, color: 'var(--color-text-primary)' }}
                        >
                          Executive Review — Final Assessment Remarks
                        </label>
                        {!isReadOnly && !isFinalizedApproved && !isApplicationRejected && (
                          <span
                            style={{
                              fontSize: '11px',
                              color: isFinalRemarksTooLong ? 'var(--color-danger)' : 'var(--color-text-muted)',
                            }}
                          >
                            {finalApprovalNotes.length} / 1000
                          </span>
                        )}
                      </div>
                      {!isReadOnly && !isFinalizedApproved && !isApplicationRejected ? (
                        <>
                          <textarea
                            id="step4-executive-remarks-input"
                            data-testid="step4-executive-remarks-input"
                            value={finalApprovalNotes}
                            aria-invalid={isFinalRemarksTooLong}
                            onChange={(e) => {
                              setFinalApprovalNotes(e.target.value);
                              if (finalApprovalError) setFinalApprovalError(null);
                            }}
                            rows={3}
                            placeholder="Enter your final assessment or additional observations..."
                            style={{
                              width: '100%',
                              backgroundColor: 'var(--color-surface)',
                              border: isFinalRemarksTooLong
                                ? '1px solid var(--color-danger)'
                                : '1px solid var(--color-border)',
                              borderRadius: 'var(--radius-md)',
                              color: 'var(--color-text-primary)',
                              padding: 'var(--space-3)',
                              fontSize: 'var(--font-size-sm)',
                              fontFamily: 'inherit',
                              resize: 'vertical',
                            }}
                          />
                          {isFinalRemarksTooLong && (
                            <p
                              data-testid="step4-remarks-validation-error"
                              role="alert"
                              style={{ margin: 0, fontSize: 'var(--font-size-xs)', fontWeight: 500, color: 'var(--color-danger)' }}
                            >
                              Executive remarks cannot exceed 1000 characters.
                            </p>
                          )}
                        </>
                      ) : (
                        <p style={{ margin: 0, fontSize: 'var(--font-size-xs)', color: 'var(--color-text-secondary)', lineHeight: 1.5 }}>
                          {recordedFinalRemark
                            ? `Recorded sign-off remarks: ${recordedFinalRemark}`
                            : 'Final administrative review is read-only because this worker application decision is already finalized.'}
                        </p>
                      )}
                    </section>

                    {/* Active Worker Document Re-Verification Note (non-downgrading) */}
                    {!isApplicationRejected && isPostApprovalActiveLifecycle && docReverificationSummary.hasActiveReverification && (
                      <div
                        data-testid="step4-active-reverification-notice"
                        style={{
                          padding: 'var(--space-3) var(--space-4)',
                          backgroundColor: '#eff6ff',
                          border: '1px solid #bfdbfe',
                          borderRadius: 'var(--radius-md)',
                          fontSize: 'var(--font-size-xs)',
                          color: '#1e3a8a',
                          display: 'flex',
                          alignItems: 'center',
                          gap: 'var(--space-2)',
                        }}
                      >
                        <Info size={16} color="#2563eb" style={{ flexShrink: 0 }} />
                        <span>
                          <strong>Active Worker Re-Verification:</strong> Document update requested for{' '}
                          {docReverificationSummary.checkTypes.map((t) => formatCheckTypeLabel(t)).join(', ') || 'selected document'}. Existing approval and ACTIVE status remain intact.
                        </span>
                      </div>
                    )}

                    {/* Application Rejected Alert Card */}
                    {isApplicationRejected && (
                      <div
                        data-testid="application-rejected-notice"
                        style={{
                          padding: 'var(--space-4)',
                          backgroundColor: '#fef2f2',
                          border: '1px solid #fecaca',
                          borderRadius: 'var(--radius-md)',
                          display: 'flex',
                          flexDirection: 'column',
                          gap: 'var(--space-2)',
                        }}
                      >
                        <div style={{ display: 'flex', alignItems: 'center', gap: 'var(--space-2)' }}>
                          <AlertTriangle size={18} color="#dc2626" />
                          <strong style={{ fontSize: 'var(--font-size-sm)', color: '#991b1b' }}>
                            Worker Application Rejected — Final Approval Closed
                          </strong>
                        </div>
                        <p style={{ margin: 0, fontSize: 'var(--font-size-xs)', color: '#7f1d1d', lineHeight: 1.5 }}>
                          This worker application has been rejected and closed. Final verification sign-off and commercial platform activation are disabled.
                        </p>
                        {originalRejectionSummary && (
                          <div
                            data-testid="original-rejection-details"
                            style={{
                              marginTop: '4px',
                              padding: '8px 12px',
                              borderRadius: 'var(--radius-sm)',
                              backgroundColor: '#ffffff',
                              border: '1px solid #fecaca',
                              fontSize: 'var(--font-size-xs)',
                              color: '#7f1d1d',
                              display: 'flex',
                              flexDirection: 'column',
                              gap: '2px',
                            }}
                          >
                            {originalRejectionSummary.reasonCode && (
                              <div>
                                <strong>Original Rejection Category:</strong> {originalRejectionSummary.reasonCode}
                              </div>
                            )}
                            {originalRejectionSummary.remarksText && (
                              <div>
                                <strong>Original Rejection Reason & Remarks:</strong> {originalRejectionSummary.remarksText}
                              </div>
                            )}
                            {originalRejectionSummary.rejectedAt && (
                              <div>
                                <strong>Rejected At:</strong> {formatDateTimeIST(originalRejectionSummary.rejectedAt)}
                              </div>
                            )}
                          </div>
                        )}
                      </div>
                    )}

                    {/* Terminal Disqualification Banner */}
                    {isApplicationRejected && isTerminalDisqualified && (
                      <div
                        data-testid="terminal-disqualification-banner"
                        style={{
                          padding: 'var(--space-4)',
                          backgroundColor: '#fef2f2',
                          border: '1px solid #fecaca',
                          borderRadius: 'var(--radius-md)',
                          fontSize: 'var(--font-size-xs)',
                          color: '#991b1b',
                          display: 'flex',
                          flexDirection: 'column',
                          gap: 'var(--space-1)',
                        }}
                      >
                        <div style={{ display: 'flex', alignItems: 'center', gap: 'var(--space-2)', fontWeight: 700 }}>
                          <AlertTriangle size={16} color="#dc2626" />
                          <span>Permanent Compliance Disqualification</span>
                        </div>
                        <p style={{ margin: 0, color: '#7f1d1d', lineHeight: 1.4 }}>
                          This worker application was rejected for terminal compliance reasons (criminal record or suspected document tampering). Under platform governance, terminal disqualifications permanently block reopening, re-review, and platform activation.
                        </p>
                      </div>
                    )}

                    {/* Reopen Eligible Banner (Informational — action is rendered once in dossier footer for Super Admin) */}
                    {isApplicationRejected && !isTerminalDisqualified && (
                      <div
                        data-testid="reopen-eligible-banner"
                        style={{
                          padding: 'var(--space-4)',
                          backgroundColor: '#eff6ff',
                          border: '1px solid #bfdbfe',
                          borderRadius: 'var(--radius-md)',
                          fontSize: 'var(--font-size-xs)',
                          color: '#1e40af',
                          display: 'flex',
                          alignItems: 'center',
                          justifyContent: 'space-between',
                          gap: 'var(--space-4)',
                        }}
                      >
                        <div style={{ display: 'flex', alignItems: 'flex-start', gap: 'var(--space-2)' }}>
                          <RotateCcw size={18} color="#2563eb" style={{ flexShrink: 0, marginTop: '2px' }} />
                          <div>
                            <strong style={{ display: 'block', marginBottom: '2px', color: '#1e3a8a' }}>
                              Eligible to Reopen Application for Re-Review
                            </strong>
                            <span style={{ color: '#1d4ed8', lineHeight: 1.4 }}>
                              {canReopenApplication
                                ? 'This application was rejected for non-terminal reasons. As Super Admin, you may use Reopen Application below to return this application to active verification review.'
                                : 'This application was rejected for non-terminal reasons. Only an authorized Super Admin may reopen rejected worker applications.'}
                            </span>
                          </div>
                        </div>
                      </div>
                    )}

                    {/* Action Required Alert Card */}
                    {!isApplicationRejected && !isPostApprovalActiveLifecycle && (hasRejectedMandatoryCheck || dossier.applicationStatus === 'ACTION_REQUIRED' || dossier.applicationStatus === 'CORRECTIONS_REQUIRED') && (
                      <div
                        data-testid="application-action-required-step4-card"
                        style={{
                          padding: 'var(--space-4)',
                          backgroundColor: isReopenedApplication ? '#f8fafc' : '#fffbeb',
                          border: isReopenedApplication ? '1px solid #cbd5e1' : '1px solid #fde68a',
                          borderRadius: 'var(--radius-md)',
                          display: 'flex',
                          flexDirection: 'column',
                          gap: 'var(--space-2)',
                        }}
                      >
                        <div style={{ display: 'flex', alignItems: 'center', gap: 'var(--space-2)' }}>
                          {isReopenedApplication ? (
                            <Info size={18} color="#0284c7" />
                          ) : (
                            <AlertTriangle size={18} color="#d97706" />
                          )}
                          <strong style={{ fontSize: 'var(--font-size-sm)', color: isReopenedApplication ? '#0f172a' : '#92400e' }}>
                            {isReopenedApplication
                              ? 'Awaiting Updated Check Approvals — Reopened Verification Cycle'
                              : 'Prerequisites Incomplete — Candidate Correction Required'}
                          </strong>
                        </div>
                        <p style={{ margin: 0, fontSize: 'var(--font-size-xs)', color: isReopenedApplication ? '#334155' : '#78350f', lineHeight: 1.5 }}>
                          {isReopenedApplication
                            ? <>Authoritative backend status is <strong>{dossier.applicationStatus || 'ACTION_REQUIRED'}</strong> while previous-cycle checks remain unapproved. Final verification sign-off and platform activation remain gated until all mandatory checks pass.</>
                            : <>One or more verification checks have been rejected with <strong>ACTION REQUIRED</strong>. Final verification sign-off and platform activation are blocked until all prerequisite checks are satisfied.</>}
                        </p>
                      </div>
                    )}

                    {/* RBAC Permission Callout if Unauthorized */}
                    {!canApproveWorker && !isHistoricallyVerified && !isPostApprovalActiveLifecycle && dossier.status !== 'APPROVED' && !isApplicationRejected && !hasRejectedMandatoryCheck && (
                      <div
                        style={{
                          padding: 'var(--space-3) var(--space-4)',
                          backgroundColor: 'var(--color-warning-bg)',
                          border: '1px solid var(--color-warning-border)',
                          borderRadius: 'var(--radius-md)',
                          fontSize: 'var(--font-size-xs)',
                          color: 'var(--color-warning-text)',
                          display: 'flex',
                          alignItems: 'center',
                          gap: 'var(--space-2)',
                        }}
                      >
                        <Lock size={16} />
                        <span>
                          Permission Restricted: You do not have the required permission (<code>verification.signoff</code>) to execute final verification sign-off. Only Verification Executive and Super Admin accounts granted <code>verification.signoff</code> are authorized for final worker approval.
                        </span>
                      </div>
                    )}

                    {/* Already Approved Banner (preserves historical & active post-approval re-verification messaging) */}
                    {isFinalizedApproved && (
                      <div
                        style={{
                          padding: 'var(--space-3) var(--space-4)',
                          backgroundColor: 'var(--color-status-success-bg)',
                          border: '1px solid var(--color-status-success-border)',
                          borderRadius: 'var(--radius-md)',
                          display: 'flex',
                          alignItems: 'center',
                          gap: 'var(--space-3)',
                        }}
                      >
                        <CheckCircle2 size={20} color="var(--color-status-success-text)" />
                        <div>
                          <strong style={{ fontSize: 'var(--font-size-sm)', color: 'var(--color-status-success-text)', display: 'block' }}>
                            Worker Verification Completed & Signed Off
                          </strong>
                          <span style={{ fontSize: 'var(--font-size-xs)', color: 'var(--color-text-secondary)' }}>
                            Application has met all mandatory KYC standards and final sign-off has been granted.
                          </span>
                        </div>
                      </div>
                    )}

                    {/* Single Audit History Card (strictly real backend records) */}
                    {((dossier.rejectionHistory && dossier.rejectionHistory.length > 0) ||
                      (dossier.reconsiderationHistory && dossier.reconsiderationHistory.length > 0) ||
                      (dossier.approvalHistory && dossier.approvalHistory.length > 0) ||
                      applicationAuditEvents.length > 0) && (
                        <div
                          data-testid="verification-audit-trail-card"
                          style={{
                            padding: 'var(--space-4)',
                            borderRadius: 'var(--radius-md)',
                            border: '1px solid var(--color-border)',
                            backgroundColor: 'var(--color-bg-subtle)',
                          }}
                        >
                          <div style={{ display: 'flex', alignItems: 'center', gap: '8px', marginBottom: 'var(--space-3)' }}>
                            <Clock size={16} color="var(--color-text-secondary)" />
                            <h4
                              style={{
                                fontSize: 'var(--font-size-xs)',
                                fontWeight: 700,
                                textTransform: 'uppercase',
                                color: 'var(--color-text-secondary)',
                                margin: 0,
                              }}
                            >
                              Verification Decision & Audit History
                            </h4>
                          </div>
                          <div style={{ display: 'flex', flexDirection: 'column', gap: '8px', fontSize: 'var(--font-size-xs)' }}>
                            {dossier.rejectionHistory?.map((rej, idx) => (
                              <div
                                key={`rej-${idx}`}
                                data-testid={`audit-rejection-${idx}`}
                                style={{
                                  padding: '8px 12px',
                                  backgroundColor: '#fff5f5',
                                  borderRadius: 'var(--radius-sm)',
                                  borderLeft: '4px solid #ef4444',
                                  display: 'flex',
                                  flexDirection: 'column',
                                  gap: '2px',
                                }}
                              >
                                <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center' }}>
                                  <span style={{ fontWeight: 700, color: '#b91c1c' }}>
                                    • Rejection #{idx + 1}: {rej.reasonCode || 'OPERATIONAL_REJECTION'} {rej.terminal ? '(Permanent Compliance Disqualification)' : '(Eligible to Reopen)'}
                                  </span>
                                  <span style={{ color: 'var(--color-text-tertiary)', fontSize: '11px' }}>
                                    {formatDateTimeIST(rej.rejectedAt)}
                                  </span>
                                </div>
                                {rej.remarks && (
                                  <div style={{ color: 'var(--color-text-primary)' }}>
                                    <strong>Reason Remarks:</strong> {rej.remarks}
                                  </div>
                                )}
                              </div>
                            ))}

                            {dossier.reconsiderationHistory?.map((rec, idx) => (
                              <div
                                key={`rec-${idx}`}
                                data-testid={`audit-reconsideration-${idx}`}
                                style={{
                                  padding: '8px 12px',
                                  backgroundColor: '#eff6ff',
                                  borderRadius: 'var(--radius-sm)',
                                  borderLeft: '4px solid #3b82f6',
                                  display: 'flex',
                                  flexDirection: 'column',
                                  gap: '2px',
                                }}
                              >
                                <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center' }}>
                                  <span style={{ fontWeight: 700, color: '#1d4ed8' }}>
                                    • Application Reopened #{idx + 1} for Verification Review
                                  </span>
                                  <span style={{ color: 'var(--color-text-tertiary)', fontSize: '11px' }}>
                                    {formatDateTimeIST(rec.reconsideredAt)}
                                  </span>
                                </div>
                                <div style={{ color: 'var(--color-text-primary)' }}>
                                  <strong>Reopening Reason:</strong> {rec.remarks}
                                </div>
                                {rec.reconsideredBy && (
                                  <div style={{ color: 'var(--color-text-secondary)', fontSize: '11px' }}>
                                    <strong>Acting Super Admin:</strong> {rec.reconsideredBy}
                                  </div>
                                )}
                              </div>
                            ))}

                            {applicationAuditEvents.map((ev, idx) => (
                              <div
                                key={`audit-ev-${ev.id || idx}`}
                                data-testid={`backend-audit-event-${idx}`}
                                style={{
                                  padding: '8px 12px',
                                  backgroundColor: ev.action === 'worker.reject' ? '#fff5f5' : '#f8fafc',
                                  borderRadius: 'var(--radius-sm)',
                                  borderLeft: ev.action === 'worker.reject' ? '4px solid #dc2626' : '4px solid #0284c7',
                                  display: 'flex',
                                  flexDirection: 'column',
                                  gap: '2px',
                                }}
                              >
                                <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', gap: '8px' }}>
                                  <span style={{ fontWeight: 700, color: 'var(--color-navy)' }}>
                                    • Audit Log ({ev.action})
                                    {ev.fromStatus || ev.toStatus ? `: ${ev.fromStatus || '—'} -> ${ev.toStatus || '—'}` : ''}
                                  </span>
                                  <span style={{ color: 'var(--color-text-tertiary)', fontSize: '11px' }}>
                                    {formatDateTimeIST(ev.createdAt)}
                                  </span>
                                </div>
                                {ev.reason && (
                                  <div style={{ color: 'var(--color-text-primary)' }}>
                                    <strong>Reason:</strong> {ev.reason}
                                  </div>
                                )}
                                <div style={{ color: 'var(--color-text-secondary)', fontSize: '11px' }}>
                                  {ev.actorRole ? `Role: ${ev.actorRole}` : ''}
                                  {ev.actorId ? ` • Actor: ${ev.actorId}` : ''}
                                  {ev.entityId ? ` • Worker: ${ev.entityId}` : ''}
                                  {dossier.applicationId ? ` • Application: ${dossier.applicationId}` : ''}
                                </div>
                              </div>
                            ))}

                            {dossier.approvalHistory?.map((appr, idx) => (
                              <div
                                key={`appr-${idx}`}
                                data-testid={`audit-approval-${idx}`}
                                style={{
                                  padding: '8px 12px',
                                  backgroundColor: '#f0fdf4',
                                  borderRadius: 'var(--radius-sm)',
                                  borderLeft: '4px solid #22c55e',
                                  display: 'flex',
                                  flexDirection: 'column',
                                  gap: '2px',
                                }}
                              >
                                <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center' }}>
                                  <span style={{ fontWeight: 700, color: '#15803d' }}>
                                    • Approved & Signed Off #{idx + 1}
                                  </span>
                                  <span style={{ color: 'var(--color-text-tertiary)', fontSize: '11px' }}>
                                    {formatDateTimeIST(appr.approvedAt)}
                                  </span>
                                </div>
                                {appr.remarks && (
                                  <div style={{ color: 'var(--color-text-primary)' }}>
                                    <strong>Sign-Off Notes:</strong> {appr.remarks}
                                  </div>
                                )}
                              </div>
                            ))}
                          </div>
                        </div>
                      )}
                  </div>
                );
              })()}
            </div>

            {/* WIZARD NAVIGATION BAR (AT BOTTOM OF EACH STEP) */}
            {(
              <div
                aria-hidden={Boolean(isDocPreviewOpen && activeDoc) || undefined}
                style={{
                  flexShrink: 0,
                  padding: 'var(--space-3) var(--space-6)',
                  borderTop: '1px solid var(--color-border)',
                  backgroundColor: 'var(--color-surface)',
                  display: 'flex',
                  alignItems: 'center',
                  justifyContent: 'space-between',
                  flexWrap: 'wrap',
                  gap: 'var(--space-3)',
                }}
              >
                {/* Left: Previous Button (on steps 2 to 4) */}
                <div>
                  {currentStep > 1 && (
                    <button
                      type="button"
                      onClick={handlePrevious}
                      style={{
                        padding: 'var(--space-2) var(--space-4)',
                        borderRadius: 'var(--radius-md)',
                        border: '1px solid var(--color-border)',
                        backgroundColor: 'var(--color-surface)',
                        color: 'var(--color-text-primary)',
                        fontSize: 'var(--font-size-sm)',
                        fontWeight: 600,
                        cursor: 'pointer',
                        display: 'inline-flex',
                        alignItems: 'center',
                        gap: '4px',
                      }}
                    >
                      <ChevronLeft size={16} />
                      Previous
                    </button>
                  )}
                </div>

                {/* Right: Step-Specific Action Button */}
                <div
                  style={{
                    display: 'flex',
                    alignItems: 'center',
                    justifyContent: 'flex-end',
                    gap: 'var(--space-3)',
                    flexWrap: 'wrap',
                    marginLeft: 'auto',
                  }}
                >
                  {/* Single Super Admin Reopen Application button when rejected application is open */}
                  {canReopenApplication && (
                    <button
                      type="button"
                      data-testid="reopen-application-btn"
                      onClick={() => {
                        setReopenApplicationError(null);
                        setIsConfirmReopenOpen(true);
                      }}
                      disabled={reopenApplicationMutation.isPending}
                      style={{
                        padding: 'var(--space-2) var(--space-5)',
                        borderRadius: 'var(--radius-md)',
                        backgroundColor: '#0284c7',
                        color: '#ffffff',
                        border: '1px solid #0369a1',
                        fontSize: 'var(--font-size-sm)',
                        fontWeight: 700,
                        cursor: reopenApplicationMutation.isPending ? 'not-allowed' : 'pointer',
                        display: 'inline-flex',
                        alignItems: 'center',
                        gap: '6px',
                        boxShadow: '0 2px 4px rgba(2, 132, 199, 0.2)',
                      }}
                    >
                      <RotateCcw size={16} />
                      {reopenApplicationMutation.isPending ? 'Reopening Application...' : 'Reopen Application'}
                    </button>
                  )}

                  {/* Allow full-application Reject in footer only on Step 2 when a check has been rejected (never on Step 1 or Step 3; Step 4 uses Reject Application) */}
                  {currentStep === 2 && hasRejectedCheck && canShowApplicationRejectAction && (
                    <button
                      type="button"
                      data-testid="footer-reject-application-btn"
                      onClick={() => {
                        resetRejectApplicationState();
                        setIsConfirmRejectApplicationOpen(true);
                      }}
                      disabled={rejectApplicationMutation.isPending}
                      style={{
                        padding: 'var(--space-2) var(--space-5)',
                        borderRadius: 'var(--radius-md)',
                        backgroundColor: '#dc2626',
                        color: '#ffffff',
                        border: '1px solid #b91c1c',
                        fontSize: 'var(--font-size-sm)',
                        fontWeight: 700,
                        cursor: rejectApplicationMutation.isPending ? 'not-allowed' : 'pointer',
                        display: 'inline-flex',
                        alignItems: 'center',
                        justifyContent: 'center',
                        boxShadow: '0 2px 4px rgba(220, 38, 38, 0.2)',
                      }}
                    >
                      Reject
                    </button>
                  )}
                  {/* Step 1: Next */}
                  {currentStep === 1 && (
                    <button
                      type="button"
                      onClick={handleNext}
                      disabled={!canAdvanceFromStep(1)}
                      style={{
                        padding: 'var(--space-2) var(--space-5)',
                        borderRadius: 'var(--radius-md)',
                        backgroundColor: canAdvanceFromStep(1) ? 'var(--color-primary)' : 'var(--color-bg-disabled)',
                        color: canAdvanceFromStep(1) ? '#ffffff' : 'var(--color-text-disabled)',
                        border: 'none',
                        fontSize: 'var(--font-size-sm)',
                        fontWeight: 600,
                        cursor: canAdvanceFromStep(1) ? 'pointer' : 'not-allowed',
                        display: 'inline-flex',
                        alignItems: 'center',
                        gap: '4px',
                      }}
                    >
                      Next
                      <ChevronRight size={16} />
                    </button>
                  )}

                  {/* Step 2: Next (blocked until required docs approved & no unresolved doc rejection) */}
                  {currentStep === 2 && (
                    <button
                      type="button"
                      onClick={handleNext}
                      disabled={!canAdvanceFromStep(2)}
                      title={
                        !canAdvanceFromStep(2)
                          ? docStepReadiness.blockerReason || 'Approve all required documents before proceeding'
                          : 'Proceed to Step 3 — KYC & Background Verification'
                      }
                      style={{
                        padding: 'var(--space-2) var(--space-5)',
                        borderRadius: 'var(--radius-md)',
                        backgroundColor: canAdvanceFromStep(2) ? 'var(--color-primary)' : 'var(--color-bg-disabled)',
                        color: canAdvanceFromStep(2) ? '#ffffff' : 'var(--color-text-disabled)',
                        border: 'none',
                        fontSize: 'var(--font-size-sm)',
                        fontWeight: 600,
                        cursor: canAdvanceFromStep(2) ? 'pointer' : 'not-allowed',
                        display: 'inline-flex',
                        alignItems: 'center',
                        gap: '4px',
                      }}
                    >
                      Next
                      <ChevronRight size={16} />
                    </button>
                  )}

                  {/* Step 3: Next (validates mandatory KYC checks & displays inline feedback when blocked) */}
                  {currentStep === 3 && (
                    <button
                      type="button"
                      data-testid="step3-next-btn"
                      onClick={handleNext}
                      aria-disabled={!canAdvanceFromStep(3)}
                      aria-describedby={step3NextValidationError ? 'step3-validation-alert' : undefined}
                      title={
                        !canAdvanceFromStep(3)
                          ? step3Validation.kind === 'rejected'
                            ? step3Validation.message || 'One or more required KYC checks have been rejected'
                            : 'All mandatory KYC checks and mobile OTP must be approved before proceeding'
                          : 'Proceed to Step 4 — Final Review & Approval'
                      }
                      style={{
                        padding: 'var(--space-2) var(--space-5)',
                        borderRadius: 'var(--radius-md)',
                        backgroundColor: canAdvanceFromStep(3) ? 'var(--color-primary)' : 'var(--color-bg-disabled)',
                        color: canAdvanceFromStep(3) ? '#ffffff' : 'var(--color-text-disabled)',
                        border: 'none',
                        fontSize: 'var(--font-size-sm)',
                        fontWeight: 600,
                        cursor: canAdvanceFromStep(3) ? 'pointer' : 'not-allowed',
                        display: 'inline-flex',
                        alignItems: 'center',
                        gap: '4px',
                      }}
                    >
                      Next
                      <ChevronRight size={16} />
                    </button>
                  )}

                  {/* Step 4: Final Decision Actions */}
                  {currentStep === 4 && (
                    isReadOnly ? (
                      <div style={{ display: 'flex', alignItems: 'center', gap: 'var(--space-3)' }}>
                        <div
                          data-testid="read-only-historical-decision-notice"
                          style={{
                            display: 'inline-flex',
                            alignItems: 'center',
                            gap: '6px',
                            padding: '6px 12px',
                            backgroundColor: 'var(--color-bg-subtle, #f1f5f9)',
                            border: '1px solid var(--color-border)',
                            borderRadius: 'var(--radius-md)',
                            fontSize: 'var(--font-size-xs)',
                            color: 'var(--color-text-secondary)',
                            fontWeight: 600,
                          }}
                        >
                          <History size={14} />
                          Historical Record: Decision is finalized & read-only
                        </div>
                        <button
                          type="button"
                          data-testid="close-historical-dossier-btn"
                          onClick={onClose}
                          style={{
                            padding: 'var(--space-2) var(--space-6)',
                            borderRadius: 'var(--radius-md)',
                            backgroundColor: 'var(--color-navy)',
                            color: '#ffffff',
                            border: '1px solid var(--color-navy)',
                            fontSize: 'var(--font-size-sm)',
                            fontWeight: 700,
                            cursor: 'pointer',
                            display: 'inline-flex',
                            alignItems: 'center',
                            gap: '6px',
                            boxShadow: '0 2px 4px rgba(0,0,0,0.1)',
                          }}
                        >
                          Close Dossier
                        </button>
                      </div>
                    ) : isApprovedDossier ? (
                      <button
                        type="button"
                        data-testid="close-approved-dossier-btn"
                        onClick={onClose}
                        style={{
                          padding: 'var(--space-2) var(--space-6)',
                          borderRadius: 'var(--radius-md)',
                          backgroundColor: 'var(--color-navy)',
                          color: '#ffffff',
                          border: '1px solid var(--color-navy)',
                          fontSize: 'var(--font-size-sm)',
                          fontWeight: 700,
                          cursor: 'pointer',
                          display: 'inline-flex',
                          alignItems: 'center',
                          gap: '6px',
                          boxShadow: '0 2px 4px rgba(0,0,0,0.1)',
                        }}
                      >
                        <CheckCircle2 size={16} />
                        Close Dossier
                      </button>
                    ) : isApplicationRejected ? (
                      <div style={{ display: 'flex', alignItems: 'center', gap: 'var(--space-3)' }}>
                        <button
                          type="button"
                          onClick={onClose}
                          style={{
                            padding: 'var(--space-2) var(--space-6)',
                            borderRadius: 'var(--radius-md)',
                            backgroundColor: '#991b1b',
                            color: '#ffffff',
                            border: '1px solid #7f1d1d',
                            fontSize: 'var(--font-size-sm)',
                            fontWeight: 700,
                            cursor: 'pointer',
                            display: 'inline-flex',
                            alignItems: 'center',
                            gap: '6px',
                            boxShadow: '0 2px 4px rgba(153, 27, 27, 0.2)',
                          }}
                        >
                          <X size={16} />
                          {isTerminalDisqualified ? 'Worker Application Disqualified — Close Dossier' : 'Worker Application Rejected — Close Dossier'}
                        </button>
                      </div>
                    ) : (
                      <div style={{ display: 'flex', alignItems: 'center', gap: 'var(--space-3)' }}>
                        {canShowApplicationRejectAction && (
                          <button
                            type="button"
                            data-testid="reject-application-btn"
                            onClick={() => {
                              resetRejectApplicationState();
                              setIsConfirmRejectApplicationOpen(true);
                            }}
                            disabled={rejectApplicationMutation.isPending}
                            style={{
                              padding: 'var(--space-2) var(--space-5)',
                              borderRadius: 'var(--radius-md)',
                              backgroundColor: '#dc2626',
                              color: '#ffffff',
                              border: '1px solid #b91c1c',
                              fontSize: 'var(--font-size-sm)',
                              fontWeight: 700,
                              cursor: rejectApplicationMutation.isPending ? 'not-allowed' : 'pointer',
                              display: 'inline-flex',
                              alignItems: 'center',
                              gap: '6px',
                              boxShadow: '0 2px 4px rgba(220, 38, 38, 0.2)',
                            }}
                          >
                            <X size={16} />
                            {rejectApplicationMutation.isPending ? 'Rejecting...' : 'Reject Application'}
                          </button>
                        )}
                        {!isApplicationRejected && (() => {
                          const canTriggerFinalApproval =
                            allMandatoryPassed &&
                            canApproveWorker &&
                            !hasRejectedMandatoryCheck &&
                            !dossier?.contractInconsistency &&
                            finalApprovalNotes.trim().length <= 1000;
                          return (
                            <button
                              type="button"
                              data-testid="approve-verification-worker-btn"
                              onClick={() => {
                                if (!canTriggerFinalApproval || finalApproveMutation.isPending) return;
                                setIsConfirmFinalApproveOpen(true);
                              }}
                              disabled={!canTriggerFinalApproval || finalApproveMutation.isPending}
                              title={
                                hasRejectedMandatoryCheck
                                  ? 'One or more mandatory verification checks are rejected. Corrections are required before approval.'
                                  : !allMandatoryPassed
                                    ? 'All mandatory checks must be approved before final sign-off'
                                    : !canApproveWorker
                                      ? 'Missing permission to approve worker'
                                      : dossier?.contractInconsistency
                                        ? 'Resolve backend contract inconsistency before approval'
                                        : finalApprovalNotes.trim().length > 1000
                                          ? 'Executive remarks cannot exceed 1000 characters'
                                          : 'Approve and onboard worker'
                              }
                              style={{
                                padding: 'var(--space-2) var(--space-6)',
                                borderRadius: 'var(--radius-md)',
                                backgroundColor: canTriggerFinalApproval ? 'var(--color-success)' : '#e2e8f0',
                                color: canTriggerFinalApproval ? '#ffffff' : '#475569',
                                border: canTriggerFinalApproval ? '1px solid #15803d' : '1px solid #cbd5e1',
                                fontSize: 'var(--font-size-sm)',
                                fontWeight: 700,
                                cursor: canTriggerFinalApproval && !finalApproveMutation.isPending ? 'pointer' : 'not-allowed',
                                display: 'inline-flex',
                                alignItems: 'center',
                                gap: '6px',
                                boxShadow: canTriggerFinalApproval ? '0 2px 6px rgba(22, 163, 74, 0.3)' : 'none',
                              }}
                            >
                              <CheckCircle2 size={16} />
                              {finalApproveMutation.isPending ? 'Approving Worker...' : 'Approve Verification Worker'}
                            </button>
                          );
                        })()}
                      </div>
                    )
                  )}
                </div>
              </div>
            )}
          </>
        )}

        {/* Document Preview Overlay Modal */}
        {isDocPreviewOpen && activeDoc && (
          <div
            role="dialog"
            aria-modal="true"
            aria-label="Document Preview Overlay"
            style={{
              position: 'fixed',
              top: 0,
              left: 0,
              right: 0,
              bottom: 0,
              backgroundColor: 'rgba(15, 23, 42, 0.75)',
              backdropFilter: 'blur(3px)',
              zIndex: 1200,
              display: 'flex',
              alignItems: 'center',
              justifyContent: 'center',
              padding: 'var(--space-4)',
            }}
            onClick={(e) => {
              if (e.target === e.currentTarget) setIsDocPreviewOpen(false);
            }}
          >
            <div
              style={{
                position: 'relative',
                width: '100%',
                maxWidth: '920px',
                height: '86vh',
                maxHeight: '780px',
                backgroundColor: 'var(--color-surface)',
                borderRadius: 'var(--radius-lg)',
                boxShadow: 'var(--shadow-xl)',
                display: 'flex',
                flexDirection: 'column',
                overflow: 'hidden',
              }}
            >
              {/* Header with Title, Status & Close X */}
              <div
                className="modal-header-container"
                style={{
                  borderBottom: '1px solid var(--color-border)',
                  padding: 'var(--space-3) var(--space-4)',
                  backgroundColor: 'var(--color-surface)',
                  flexShrink: 0,
                }}
              >
                <div style={{ display: 'flex', alignItems: 'flex-start', gap: 'var(--space-2)', flex: '1 1 auto', minWidth: 0 }}>
                  <FileText size={20} color="var(--color-primary)" style={{ flexShrink: 0, marginTop: '2px' }} />
                  <div className="modal-header-content">
                    <div style={{ display: 'flex', alignItems: 'center', gap: 'var(--space-2)', flexWrap: 'wrap' }}>
                      <h3
                        style={{
                          margin: 0,
                          fontSize: 'var(--font-size-md)',
                          fontWeight: 700,
                          color: 'var(--color-navy)',
                          wordBreak: 'break-word',
                        }}
                      >
                        {getDocumentTypeDisplayName(activeDocMetadata?.documentTypeName || activeDocMetadata?.checkType) || 'Submitted Document Inspection'}
                      </h3>
                      {(() => {
                        const previewChk = resolveCheckForDocument(activeDoc, dossier?.checks);
                        const previewPolicyType = resolveDocumentPolicyCheckType(activeDoc, previewChk);
                        const previewRequirement = previewPolicyType
                          ? classifyCheckRequirement(previewPolicyType, {
                            check: previewChk,
                            backendRequiredChecks: dossier?.requiredChecks,
                            category: dossier?.category,
                            categories: dossier?.categories,
                            trustExplicitRequiredChecksOnly,
                          })
                          : 'REQUIRED';
                        if (previewRequirement === 'NOT_APPLICABLE') {
                          return <StatusBadge status="NOT_APPLICABLE" />;
                        }
                        if (isViewingPreviousDocument) {
                          return (
                            <span
                              data-testid="preview-previous-submission-badge"
                              role="status"
                              style={{
                                padding: '2px 8px',
                                borderRadius: 'var(--radius-full)',
                                fontSize: '11px',
                                fontWeight: 700,
                                backgroundColor: '#fef2f2',
                                color: '#b91c1c',
                                border: '1px solid #fecaca',
                              }}
                            >
                              Previous Rejected Submission
                            </span>
                          );
                        }
                        const previewBadge = resolveDocumentCardBadge(
                          previewChk,
                          activeDoc,
                          hasPendingReVerification(previewChk)
                        );
                        if (previewBadge.kind === 'resubmitted' || previewBadge.kind === 'recheck_in_review') {
                          return (
                            <span
                              data-testid="preview-recheck-submitted-badge"
                              role="status"
                              aria-label={`Status: ${previewBadge.label}`}
                              style={{
                                padding: '2px 8px',
                                borderRadius: 'var(--radius-full)',
                                fontSize: '11px',
                                fontWeight: 700,
                                backgroundColor: '#eff6ff',
                                color: '#1d4ed8',
                                border: '1px solid #bfdbfe',
                              }}
                            >
                              {previewBadge.label}
                            </span>
                          );
                        }
                        return <StatusBadge status={previewBadge.status} />;
                      })()}
                    </div>
                    <span style={{ fontSize: '11px', color: 'var(--color-text-secondary)', wordBreak: 'break-word' }}>
                      Check: {getDocumentTypeDisplayName(activeDoc.checkTitle || activeDoc.checkType)} • Worker: {activeDocMetadata?.nameOnDoc || dossier?.workerName || 'Applicant'}
                    </span>
                  </div>
                </div>
                <button
                  type="button"
                  data-testid="close-document-preview-overlay"
                  aria-label="Close document preview"
                  title="Close document preview"
                  onClick={() => {
                    setDocZoom(1);
                    setDocRotation(0);
                    setIsDocPreviewOpen(false);
                  }}
                  className="modal-close-btn"
                >
                  <X size={18} />
                </button>
              </div>

              {/* Document Metadata Ribbon */}
              <div
                style={{
                  display: 'grid',
                  gridTemplateColumns: 'repeat(auto-fit, minmax(min(100%, 160px), 1fr))',
                  gap: 'var(--space-3)',
                  fontSize: 'var(--font-size-xs)',
                  backgroundColor: 'var(--color-bg-subtle)',
                  padding: 'var(--space-3) var(--space-5)',
                  borderBottom: '1px solid var(--color-border)',
                  flexShrink: 0,
                }}
              >
                <div>
                  <span style={{ color: 'var(--color-text-secondary)', display: 'block', fontSize: '10px', textTransform: 'uppercase', letterSpacing: '0.5px' }}>Document Type</span>
                  <strong style={{ color: 'var(--color-text-primary)' }}>
                    {activeDocMetadata?.documentTypeName || 'Document Type Unavailable'}
                  </strong>
                </div>
                <div>
                  <span style={{ color: 'var(--color-text-secondary)', display: 'block', fontSize: '10px', textTransform: 'uppercase', letterSpacing: '0.5px' }}>Document ID</span>
                  <span style={{ fontFamily: 'monospace', color: 'var(--color-text-primary)', fontWeight: 600 }}>
                    {activeDocId || 'Unavailable'}
                  </span>
                </div>
                <div>
                  <span style={{ color: 'var(--color-text-secondary)', display: 'block', fontSize: '10px', textTransform: 'uppercase', letterSpacing: '0.5px' }}>Document Number (Masked)</span>
                  <strong style={{ color: 'var(--color-text-primary)' }}>
                    {activeDocMetadata?.docNumberMasked || 'Unavailable'}
                  </strong>
                </div>
                <div>
                  <span style={{ color: 'var(--color-text-secondary)', display: 'block', fontSize: '10px', textTransform: 'uppercase', letterSpacing: '0.5px' }}>Format & Size</span>
                  <strong style={{ color: 'var(--color-text-primary)' }}>
                    {activeDocMetadata?.contentType || activeDocMetadata?.mimeType || 'application/pdf'}
                    {activeDocMetadata?.sizeBytes !== undefined && activeDocMetadata?.sizeBytes !== null
                      ? ` (${formatDocumentSize(activeDocMetadata.sizeBytes)})`
                      : ''}
                  </strong>
                </div>
              </div>

              {/* Submission Lineage / Previous Rejection Context Bar */}
              {activeDoc.checkType && (() => {
                const previewChk = dossier?.checks?.[activeDoc.checkType];
                const previewRej = extractCheckRejectionDetails(previewChk);
                const subDocs = getCheckSubmissionDocuments(previewChk, activeDoc);
                if (!previewRej.hasRejection && subDocs.previousDocs.length === 0) return null;
                const currentLatestId =
                  previewChk?.documentMetadata?.documentId ||
                  previewChk?.documents?.[previewChk.documents.length - 1]?.documentId;
                return (
                  <div
                    data-testid="preview-submission-lineage-bar"
                    style={{
                      padding: '8px var(--space-5)',
                      backgroundColor: isViewingPreviousDocument ? '#fef2f2' : '#eff6ff',
                      borderBottom: `1px solid ${isViewingPreviousDocument ? '#fecaca' : '#bfdbfe'}`,
                      fontSize: '11.5px',
                      color: isViewingPreviousDocument ? '#991b1b' : '#1e3a8a',
                      display: 'flex',
                      alignItems: 'center',
                      justifyContent: 'space-between',
                      gap: 'var(--space-2)',
                      flexWrap: 'wrap',
                      flexShrink: 0,
                    }}
                  >
                    <span>
                      {isViewingPreviousDocument ? (
                        <>
                          <strong>Viewing Previous Submission:</strong> Document{' '}
                          <code>{activeDocId}</code> was superseded. Review the current resubmission before deciding.
                        </>
                      ) : previewRej.hasPriorRejection ? (
                        <>
                          <strong>Current Resubmitted Document</strong> (<code>{activeDocId || 'N/A'}</code>)
                          {subDocs.previousDocs.length > 0
                            ? ` • Replaces ${subDocs.previousDocs.length} previous submission(s)`
                            : ''}
                          {previewRej.reasonText ? ` • Prior reason: ${previewRej.reasonText}` : ''}
                        </>
                      ) : previewRej.isCurrentlyRejected ? (
                        <>
                          <strong>Check Rejected:</strong>{' '}
                          {previewRej.reasonText || 'Rejection reason unavailable'}
                        </>
                      ) : (
                        <>
                          <strong>Current Updated Document</strong> (<code>{activeDocId || 'N/A'}</code>)
                          {subDocs.previousDocs.length > 0
                            ? ` • Supersedes ${subDocs.previousDocs.length} previous submission(s)`
                            : ''}
                        </>
                      )}
                    </span>
                    <div style={{ display: 'flex', alignItems: 'center', gap: '8px' }}>
                      {isViewingPreviousDocument && currentLatestId && (
                        <button
                          type="button"
                          data-testid="preview-switch-to-current-doc-btn"
                          onClick={() => setSelectedDocId(currentLatestId)}
                          style={{
                            padding: '3px 8px',
                            borderRadius: 'var(--radius-sm)',
                            border: '1px solid #1d4ed8',
                            backgroundColor: '#ffffff',
                            color: '#1d4ed8',
                            fontSize: '11px',
                            fontWeight: 600,
                            cursor: 'pointer',
                          }}
                        >
                          Switch to Newly Submitted Document
                        </button>
                      )}
                    </div>
                  </div>
                );
              })()}

              {/* Secure Document Viewer Frame */}
              <div
                style={{
                  flex: 1,
                  display: 'flex',
                  flexDirection: 'column',
                  overflow: 'hidden',
                  backgroundColor: '#f8fafc',
                  position: 'relative',
                }}
              >
                {/* Confidentiality Notice Bar, Zoom/Rotate Controls & Authorized Download */}
                <div
                  style={{
                    backgroundColor: '#0f172a',
                    color: '#94a3b8',
                    padding: '8px var(--space-5)',
                    fontSize: '11px',
                    display: 'flex',
                    alignItems: 'center',
                    justifyContent: 'space-between',
                    gap: 'var(--space-3)',
                    flexWrap: 'wrap',
                    borderBottom: '1px solid #1e293b',
                    flexShrink: 0,
                  }}
                >
                  <span style={{ display: 'inline-flex', alignItems: 'center', gap: '6px' }}>
                    <ShieldCheck size={14} color="#38bdf8" />
                    CONFIDENTIAL KYC ATTACHMENT • Authorized Document Vault Record • Watermarked for Confidential Inspection
                  </span>
                  {signedDocUrlData?.signedUrl && canViewDocuments && (() => {
                    const toolbarMime = (
                      signedDocUrlData.mimeType ||
                      activeDocMetadata?.mimeType ||
                      activeDocMetadata?.contentType ||
                      ''
                    ).toLowerCase();
                    const isToolbarImage =
                      toolbarMime.startsWith('image/') ||
                      Boolean(signedDocUrlData.signedUrl.match(/\.(jpg|jpeg|png|webp|gif|svg)($|\?)/i));
                    return (
                      <div style={{ display: 'inline-flex', alignItems: 'center', gap: '8px', flexWrap: 'wrap' }}>
                        {isToolbarImage && (
                          <div style={{ display: 'inline-flex', alignItems: 'center', gap: '4px' }}>
                            <button
                              type="button"
                              data-testid="doc-zoom-out-btn"
                              onClick={() => setDocZoom((z) => Math.max(0.5, Number((z - 0.25).toFixed(2))))}
                              aria-label="Zoom out document"
                              title="Zoom Out"
                              style={{
                                padding: '3px 7px',
                                borderRadius: 'var(--radius-sm)',
                                backgroundColor: '#1e293b',
                                color: '#e2e8f0',
                                border: '1px solid #334155',
                                cursor: 'pointer',
                                display: 'inline-flex',
                                alignItems: 'center',
                                gap: '3px',
                                fontSize: '11px',
                              }}
                            >
                              <ZoomOut size={12} />
                            </button>
                            <span style={{ fontSize: '11px', color: '#cbd5e1', minWidth: '38px', textAlign: 'center' }}>
                              {Math.round(docZoom * 100)}%
                            </span>
                            <button
                              type="button"
                              data-testid="doc-zoom-in-btn"
                              onClick={() => setDocZoom((z) => Math.min(3, Number((z + 0.25).toFixed(2))))}
                              aria-label="Zoom in document"
                              title="Zoom In"
                              style={{
                                padding: '3px 7px',
                                borderRadius: 'var(--radius-sm)',
                                backgroundColor: '#1e293b',
                                color: '#e2e8f0',
                                border: '1px solid #334155',
                                cursor: 'pointer',
                                display: 'inline-flex',
                                alignItems: 'center',
                                gap: '3px',
                                fontSize: '11px',
                              }}
                            >
                              <ZoomIn size={12} />
                            </button>
                            <button
                              type="button"
                              data-testid="doc-rotate-btn"
                              onClick={() => setDocRotation((r) => (r + 90) % 360)}
                              aria-label="Rotate document 90 degrees"
                              title="Rotate 90°"
                              style={{
                                padding: '3px 7px',
                                borderRadius: 'var(--radius-sm)',
                                backgroundColor: '#1e293b',
                                color: '#e2e8f0',
                                border: '1px solid #334155',
                                cursor: 'pointer',
                                display: 'inline-flex',
                                alignItems: 'center',
                                gap: '3px',
                                fontSize: '11px',
                              }}
                            >
                              <RotateCw size={12} />
                              <span>{docRotation}°</span>
                            </button>
                            {(docZoom !== 1 || docRotation !== 0) && (
                              <button
                                type="button"
                                data-testid="doc-reset-view-btn"
                                onClick={() => {
                                  setDocZoom(1);
                                  setDocRotation(0);
                                }}
                                aria-label="Reset zoom and rotation"
                                style={{
                                  padding: '3px 7px',
                                  borderRadius: 'var(--radius-sm)',
                                  backgroundColor: '#1e293b',
                                  color: '#e2e8f0',
                                  border: '1px solid #334155',
                                  cursor: 'pointer',
                                  fontSize: '11px',
                                }}
                              >
                                Reset
                              </button>
                            )}
                          </div>
                        )}
                        <a
                          href={signedDocUrlData.signedUrl}
                          download={activeDocMetadata?.documentTypeName || activeDocMetadata?.documentId || 'kyc-document'}
                          data-testid="doc-download-btn"
                          aria-label="Download Authorized Document"
                          style={{
                            display: 'inline-flex',
                            alignItems: 'center',
                            gap: '4px',
                            padding: '3px 8px',
                            borderRadius: 'var(--radius-sm)',
                            backgroundColor: '#1e293b',
                            color: '#e2e8f0',
                            border: '1px solid #334155',
                            fontWeight: 600,
                            textDecoration: 'none',
                          }}
                        >
                          <Download size={12} />
                          Download
                        </a>
                        <a
                          href={signedDocUrlData.signedUrl}
                          target="_blank"
                          rel="noopener noreferrer"
                          data-testid="open-document-new-tab"
                          aria-label="Open Secure Document Link in new tab"
                          style={{
                            display: 'inline-flex',
                            alignItems: 'center',
                            gap: '4px',
                            color: '#38bdf8',
                            fontWeight: 600,
                            textDecoration: 'none',
                          }}
                        >
                          Open Secure Document Link (Open in New Tab)
                          <ExternalLink size={12} />
                        </a>
                      </div>
                    );
                  })()}
                </div>

                {/* Warning Banner for Minimal or Empty Document Attachment */}
                {isSuspiciousMinimalDocument(activeDocMetadata?.sizeBytes) && (
                  <div
                    data-testid="minimal-stub-warning"
                    style={{
                      backgroundColor: '#fffbeb',
                      borderBottom: '1px solid #fde68a',
                      color: '#92400e',
                      padding: '8px var(--space-5)',
                      fontSize: '11px',
                      display: 'flex',
                      alignItems: 'center',
                      gap: '8px',
                      flexShrink: 0,
                      width: '100%',
                      boxSizing: 'border-box',
                    }}
                  >
                    <AlertTriangle size={15} color="#d97706" style={{ flexShrink: 0 }} />
                    <span>
                      <strong>Minimal Document File ({formatDocumentSize(activeDocMetadata?.sizeBytes)}):</strong> This file is under 500 bytes and contains only minimal structural metadata without readable document content (renders as a blank page). If unreadable, request document re-upload.
                    </span>
                  </div>
                )}
                {isEmptyDocument(activeDocMetadata?.sizeBytes) && (
                  <div
                    data-testid="empty-file-warning"
                    style={{
                      backgroundColor: '#fef2f2',
                      borderBottom: '1px solid #fecaca',
                      color: '#991b1b',
                      padding: '8px var(--space-5)',
                      fontSize: '11px',
                      display: 'flex',
                      alignItems: 'center',
                      gap: '8px',
                      flexShrink: 0,
                      width: '100%',
                      boxSizing: 'border-box',
                    }}
                  >
                    <AlertTriangle size={15} color="#dc2626" style={{ flexShrink: 0 }} />
                    <span>
                      <strong>Empty Document (0 Bytes):</strong> The uploaded file contains 0 bytes and cannot be previewed.
                    </span>
                  </div>
                )}

                {/* Viewport Core Content */}
                <div
                  style={{
                    flex: 1,
                    display: 'flex',
                    flexDirection: 'column',
                    alignItems: 'center',
                    justifyContent: 'center',
                    overflow: 'hidden',
                    position: 'relative',
                  }}
                >
                  {!canViewDocuments && (
                    <div style={{ padding: 'var(--space-6)', textAlign: 'center' }}>
                      <Lock size={36} color="var(--color-warning)" style={{ margin: '0 auto var(--space-2)' }} />
                      <h4 style={{ margin: '0 0 4px 0', color: 'var(--color-text-primary)' }}>Restricted Personal Document (KYC)</h4>
                      <p style={{ margin: 0, fontSize: 'var(--font-size-xs)', color: 'var(--color-text-secondary)', maxWidth: '420px' }}>
                        Access requires authorized document inspection privileges (documents.view_restricted).
                      </p>
                    </div>
                  )}

                  {canViewDocuments && isLoadingSignedDocUrl && (
                    <div style={{ textAlign: 'center', padding: 'var(--space-6)' }}>
                      <LoadingSpinner message="Retrieving authorized document from secure vault..." />
                      <p style={{ fontSize: '11px', color: 'var(--color-text-secondary)', marginTop: '12px' }}>
                        Communicating with authorized storage vault...
                      </p>
                      <button
                        type="button"
                        onClick={() => {
                          setDocZoom(1);
                          setDocRotation(0);
                          setIsDocPreviewOpen(false);
                        }}
                        style={{
                          marginTop: '8px',
                          padding: '4px 14px',
                          fontSize: '11px',
                          color: 'var(--color-text-secondary)',
                          backgroundColor: 'var(--color-surface)',
                          border: '1px solid var(--color-border)',
                          borderRadius: 'var(--radius-sm)',
                          cursor: 'pointer',
                        }}
                      >
                        Cancel
                      </button>
                    </div>
                  )}

                  {canViewDocuments && isErrorSignedDocUrl && !isLoadingSignedDocUrl && (() => {
                    const formattedErr = formatDocumentVaultError(signedDocUrlError);
                    return (
                      <div
                        data-testid="document-vault-error-container"
                        style={{
                          maxWidth: '480px',
                          padding: 'var(--space-5)',
                          backgroundColor: 'var(--color-surface)',
                          borderRadius: 'var(--radius-md)',
                          border: '1px solid var(--color-border)',
                          boxShadow: 'var(--shadow-sm)',
                          textAlign: 'center',
                        }}
                      >
                        <AlertTriangle size={36} color="var(--color-error)" style={{ margin: '0 auto var(--space-2)' }} />
                        <h4 style={{ margin: '0 0 6px 0', color: 'var(--color-error-dark)', fontSize: 'var(--font-size-sm)' }}>
                          {formattedErr.title.includes('Document Access Failed') ? formattedErr.title : `Document Access Failed — ${formattedErr.title}`}
                        </h4>
                        <p style={{ margin: '0 0 var(--space-4) 0', fontSize: 'var(--font-size-xs)', color: 'var(--color-text-secondary)', lineHeight: 1.5 }}>
                          {formattedErr.message}
                        </p>
                        <div style={{ display: 'flex', gap: 'var(--space-2)', justifyContent: 'center' }}>
                          {formattedErr.canRetry && (
                            <button
                              type="button"
                              onClick={() => refetchSignedDocUrl()}
                              aria-label="Retry Fetching Document — Retry Document Access"
                              style={{
                                padding: '6px 14px',
                                borderRadius: 'var(--radius-md)',
                                border: '1px solid var(--color-border)',
                                backgroundColor: 'var(--color-surface)',
                                fontSize: 'var(--font-size-xs)',
                                fontWeight: 600,
                                cursor: 'pointer',
                                display: 'inline-flex',
                                alignItems: 'center',
                                gap: '6px',
                              }}
                            >
                              <RefreshCw size={12} />
                              Retry Document Access
                            </button>
                          )}
                          <button
                            type="button"
                            onClick={() => {
                              setDocZoom(1);
                              setDocRotation(0);
                              setIsDocPreviewOpen(false);
                            }}
                            style={{
                              padding: '6px 14px',
                              borderRadius: 'var(--radius-md)',
                              border: '1px solid var(--color-border)',
                              backgroundColor: 'var(--color-surface)',
                              fontSize: 'var(--font-size-xs)',
                              fontWeight: 600,
                              cursor: 'pointer',
                            }}
                          >
                            Close
                          </button>
                        </div>
                      </div>
                    );
                  })()}

                  {canViewDocuments && !isLoadingSignedDocUrl && !isErrorSignedDocUrl && signedDocUrlData && (
                    <div
                      data-testid="vault-document-inspection-viewer"
                      style={{ width: '100%', height: '100%', display: 'flex', flexDirection: 'column' }}
                    >
                      <div
                        style={{
                          backgroundColor: '#e2e8f0',
                          padding: '6px var(--space-5)',
                          fontSize: '11px',
                          color: '#475569',
                          display: 'flex',
                          alignItems: 'center',
                          justifyContent: 'space-between',
                          borderBottom: '1px solid #cbd5e1',
                          flexShrink: 0,
                        }}
                      >
                        <strong style={{ color: '#1e293b' }}>Authorized Document Vault Inspection</strong>
                        <span style={{ fontSize: '11px', color: '#64748b' }}>
                          Validity: {signedDocUrlData.expiresAt || '2026-10-25T18:00:00Z'}
                        </span>
                      </div>

                      {/* Genuine Document Display with Support for PDF and Images */}
                      {signedDocUrlData.signedUrl ? (() => {
                        const docMimeType = (
                          signedDocUrlData.mimeType ||
                          activeDocMetadata?.mimeType ||
                          activeDocMetadata?.contentType ||
                          ''
                        ).toLowerCase();
                        const isImage =
                          docMimeType.startsWith('image/') ||
                          Boolean(signedDocUrlData.signedUrl.match(/\.(jpg|jpeg|png|webp|gif|svg)($|\?)/i));

                        if (isImage) {
                          return imageLoadError ? (
                            <div style={{ flex: 1, display: 'flex', flexDirection: 'column', alignItems: 'center', justifyContent: 'center', padding: 'var(--space-6)', textAlign: 'center', backgroundColor: '#0f172a', color: '#ffffff' }}>
                              <AlertTriangle size={32} color="var(--color-warning)" style={{ marginBottom: '8px' }} />
                              <strong style={{ display: 'block', fontSize: 'var(--font-size-sm)', marginBottom: '4px' }}>
                                Image Preview Unavailable directly in viewer
                              </strong>
                              <p style={{ fontSize: 'var(--font-size-xs)', color: '#94a3b8', margin: '0 0 12px 0' }}>
                                The storage URL may have restricted framing or CORS policies. Use the direct link below.
                              </p>
                              <a
                                href={signedDocUrlData.signedUrl}
                                target="_blank"
                                rel="noopener noreferrer"
                                style={{
                                  display: 'inline-flex',
                                  alignItems: 'center',
                                  gap: '4px',
                                  color: '#38bdf8',
                                  fontSize: 'var(--font-size-xs)',
                                  fontWeight: 600,
                                }}
                              >
                                Open Document Directly in New Tab
                                <ExternalLink size={12} />
                              </a>
                            </div>
                          ) : (
                            <div
                              style={{
                                flex: 1,
                                display: 'flex',
                                alignItems: 'center',
                                justifyContent: 'center',
                                padding: 'var(--space-4)',
                                overflow: 'auto',
                                backgroundColor: '#0f172a',
                              }}
                            >
                              <img
                                data-testid="kyc-document-image"
                                src={signedDocUrlData.signedUrl}
                                alt="Submitted KYC Document"
                                onError={() => setImageLoadError(true)}
                                style={{
                                  maxWidth: '100%',
                                  maxHeight: '100%',
                                  objectFit: 'contain',
                                  borderRadius: 'var(--radius-sm)',
                                  boxShadow: '0 10px 25px -5px rgba(0, 0, 0, 0.5)',
                                  transform: `scale(${docZoom}) rotate(${docRotation}deg)`,
                                  transformOrigin: 'center center',
                                  transition: 'transform 0.15s ease',
                                }}
                              />
                            </div>
                          );
                        }

                        return (
                          <div style={{ flex: 1, width: '100%', height: '100%', overflow: 'hidden' }}>
                            <object
                              data-testid="kyc-document-pdf"
                              data={signedDocUrlData.signedUrl}
                              type={docMimeType || 'application/pdf'}
                              style={{ width: '100%', height: '100%', border: 'none', backgroundColor: '#ffffff' }}
                            >
                              <iframe
                                src={signedDocUrlData.signedUrl}
                                title="PDF document preview"
                                style={{ width: '100%', height: '100%', border: 'none' }}
                              >
                                <div
                                  data-testid="pdf-embed-fallback"
                                  style={{
                                    width: '100%',
                                    height: '100%',
                                    display: 'flex',
                                    flexDirection: 'column',
                                    alignItems: 'center',
                                    justifyContent: 'center',
                                    padding: 'var(--space-6)',
                                    backgroundColor: '#f8fafc',
                                    textAlign: 'center',
                                  }}
                                >
                                  <FileText size={36} color="#64748b" style={{ marginBottom: '10px' }} />
                                  <h4 style={{ margin: '0 0 4px 0', color: '#1e293b', fontSize: 'var(--font-size-sm)' }}>
                                    Document Viewer Notice
                                  </h4>
                                  <p style={{ margin: '0 0 12px 0', fontSize: 'var(--font-size-xs)', color: '#64748b', maxWidth: '380px', lineHeight: 1.5 }}>
                                    Inline embedding was restricted by browser policies. You can safely inspect the authorized document in a new tab.
                                  </p>
                                  <a
                                    href={signedDocUrlData.signedUrl}
                                    target="_blank"
                                    rel="noopener noreferrer"
                                    data-testid="open-document-fallback-link"
                                    style={{
                                      display: 'inline-flex',
                                      alignItems: 'center',
                                      gap: '6px',
                                      padding: '7px 14px',
                                      backgroundColor: 'var(--color-brand-600)',
                                      color: '#ffffff',
                                      borderRadius: 'var(--radius-md)',
                                      fontSize: 'var(--font-size-xs)',
                                      fontWeight: 600,
                                      textDecoration: 'none',
                                    }}
                                  >
                                    <ExternalLink size={13} /> View Document in External Tab
                                  </a>
                                </div>
                              </iframe>
                            </object>
                          </div>
                        );
                      })() : (
                        <div
                          data-testid="document-vault-error-container"
                          style={{
                            margin: 'auto',
                            padding: 'var(--space-5)',
                            textAlign: 'center',
                            maxWidth: '420px',
                          }}
                        >
                          <AlertTriangle size={32} color="var(--color-warning)" style={{ margin: '0 auto var(--space-2)' }} />
                          <h4 style={{ margin: '0 0 6px 0', color: 'var(--color-text-primary)', fontSize: 'var(--font-size-sm)' }}>
                            Document Attachment Unavailable
                          </h4>
                          <p style={{ margin: '0 0 var(--space-3) 0', fontSize: 'var(--font-size-xs)', color: 'var(--color-text-secondary)' }}>
                            No active secure URL was returned by the storage vault.
                          </p>
                          <button
                            type="button"
                            onClick={() => refetchSignedDocUrl()}
                            style={{
                              padding: '6px 14px',
                              borderRadius: 'var(--radius-md)',
                              border: '1px solid var(--color-border)',
                              backgroundColor: 'var(--color-surface)',
                              fontSize: 'var(--font-size-xs)',
                              fontWeight: 600,
                              cursor: 'pointer',
                            }}
                          >
                            Retry Fetching Document
                          </button>
                        </div>
                      )}
                    </div>
                  )}

                  {canViewDocuments && !isLoadingSignedDocUrl && !isErrorSignedDocUrl && !signedDocUrlData && !activeDocId && (
                    <div
                      data-testid="verification-doc-missing-id"
                      style={{
                        padding: 'var(--space-5)',
                        textAlign: 'center',
                        color: 'var(--color-text-secondary)',
                        fontSize: 'var(--font-size-xs)',
                        maxWidth: '420px',
                        margin: 'auto',
                      }}
                    >
                      <AlertTriangle size={32} color="var(--color-warning)" style={{ margin: '0 auto var(--space-2)' }} />
                      <strong style={{ display: 'block', color: 'var(--color-text-primary)', fontSize: 'var(--font-size-sm)', marginBottom: '4px' }}>
                        Document Not Available
                      </strong>
                      <p style={{ margin: 0 }}>
                        No document file is attached to this verification check.
                      </p>
                    </div>
                  )}
                </div>
              </div>

              {/* Document Decision Actions in Overlay */}
              <div
                style={{
                  display: 'flex',
                  alignItems: 'center',
                  justifyContent: 'space-between',
                  padding: 'var(--space-3) var(--space-4)',
                  backgroundColor: 'var(--color-bg-subtle)',
                  borderRadius: 'var(--radius-md)',
                  border: '1px solid var(--color-border)',
                  flexWrap: 'wrap',
                  gap: 'var(--space-3)',
                }}
              >
                <div>
                  <strong style={{ fontSize: 'var(--font-size-xs)', color: 'var(--color-text-primary)', display: 'block' }}>
                    Decision for {activeDoc.documentTypeName}
                  </strong>
                  <span style={{ fontSize: '11px', color: 'var(--color-text-secondary)' }}>
                    Check: {activeDoc.checkTitle || activeDoc.checkType} • Status: {(activeDoc.checkType && dossier?.checks?.[activeDoc.checkType]?.status) || activeDoc.status || 'SUBMITTED'}
                  </span>
                </div>
                <div style={{ display: 'flex', gap: 'var(--space-2)', flexWrap: 'wrap', alignItems: 'center' }}>
                  {(activeDoc.checkType || activeDoc.checkId) && (() => {
                    const chk = resolveCheckForDocument(activeDoc, dossier?.checks);
                    if (!chk || chk.status === 'APPROVED') return null;
                    const previewRejDetails = extractCheckRejectionDetails(chk);
                    const canShowPreviewRejDetails =
                      chk.status === 'REJECTED' ||
                      (isResubmittedCheck(chk, activeDoc) && previewRejDetails.hasPriorRejection);
                    if (!canShowPreviewRejDetails) return null;
                    const targetCheckType = chk.type || activeDoc.checkType;
                    if (!targetCheckType) return null;
                    return (
                      <button
                        type="button"
                        data-testid="preview-view-rejection-details-btn"
                        onClick={() => setRejectionDetailsCheckType(targetCheckType)}
                        style={{
                          padding: '6px 12px',
                          borderRadius: 'var(--radius-sm)',
                          backgroundColor: 'var(--color-error-bg)',
                          color: 'var(--color-error-dark)',
                          border: '1px solid var(--color-error)',
                          fontSize: 'var(--font-size-xs)',
                          fontWeight: 600,
                          cursor: 'pointer',
                          display: 'inline-flex',
                          alignItems: 'center',
                          gap: '5px',
                        }}
                      >
                        <XCircle size={13} />
                        View Rejection Details
                      </button>
                    );
                  })()}
                  {!isReadOnly && (!isApprovedDossier || isPostApprovalActiveLifecycle) && currentStep === 2 && canDecide && (activeDoc.checkType || activeDoc.checkId || resolveDocumentPolicyCheckType(activeDoc, resolveCheckForDocument(activeDoc, dossier?.checks))) && resolveCheckForDocument(activeDoc, dossier?.checks)?.status !== 'APPROVED' && (() => {
                    const chk = resolveCheckForDocument(activeDoc, dossier?.checks);
                    const previewPolicyType = resolveDocumentPolicyCheckType(activeDoc, chk);
                    const previewReq = previewPolicyType
                      ? classifyCheckRequirement(previewPolicyType, {
                        check: chk,
                        backendRequiredChecks: dossier?.requiredChecks,
                        category: dossier?.category,
                        categories: dossier?.categories,
                        trustExplicitRequiredChecksOnly,
                      })
                      : 'REQUIRED';
                    if (previewReq === 'NOT_APPLICABLE') {
                      return (
                        <span
                          data-testid="preview-not-applicable-notice"
                          style={{
                            fontSize: 'var(--font-size-xs)',
                            fontWeight: 600,
                            color: 'var(--color-text-secondary)',
                          }}
                        >
                          Not Applicable for service category (read-only)
                        </span>
                      );
                    }
                    const previewRejDetails = extractCheckRejectionDetails(chk);
                    const isTerminal = Boolean(chk?.terminal || previewRejDetails.isTerminal);
                    const isRejectedPreview =
                      chk?.status === 'REJECTED' ||
                      activeDoc.status === 'REJECTED' ||
                      isApplicationRejected ||
                      dossier?.status === 'REJECTED' ||
                      isTerminal ||
                      isViewingPreviousDocument;
                    if (isRejectedPreview) {
                      return null;
                    }
                    const rawCheckId = chk?.id || chk?.checkId || activeDoc.checkId;
                    const targetCheckId = rawCheckId && typeof rawCheckId === 'string' && rawCheckId.trim() !== '' ? rawCheckId.trim() : '';
                    const isPendingRecheck = hasPendingReVerification(chk, [activeDoc]);
                    const isResubmitted = isResubmittedCheck(chk, activeDoc);
                    const isDocReviewable = isDocumentMetadataReviewable(activeDoc);

                    // Resubmitted checks awaiting claim must transition SUBMITTED -> IN_REVIEW first
                    if (isResubmitted && chk?.status === 'SUBMITTED') {
                      if (!isDocReviewable) {
                        return (
                          <span
                            data-testid="preview-awaiting-reviewable-doc"
                            style={{
                              fontSize: 'var(--font-size-xs)',
                              fontWeight: 600,
                              color: 'var(--color-text-secondary)',
                            }}
                          >
                            Awaiting Confirmed Document
                          </span>
                        );
                      }
                      return canReview ? (
                        <button
                          type="button"
                          data-testid="preview-start-recheck-review-btn"
                          onClick={() => {
                            if (!targetCheckId || startCheckReviewMutation.isPending) return;
                            startCheckReviewMutation.mutate(targetCheckId);
                          }}
                          disabled={!targetCheckId || startCheckReviewMutation.isPending}
                          style={{
                            padding: '6px 14px',
                            borderRadius: 'var(--radius-sm)',
                            backgroundColor: !targetCheckId ? 'var(--color-bg-disabled)' : 'var(--color-primary)',
                            color: !targetCheckId ? 'var(--color-text-disabled)' : '#ffffff',
                            border: 'none',
                            fontSize: 'var(--font-size-xs)',
                            fontWeight: 600,
                            cursor: !targetCheckId ? 'not-allowed' : 'pointer',
                            display: 'inline-flex',
                            alignItems: 'center',
                            gap: '5px',
                          }}
                        >
                          <Eye size={14} />
                          {startCheckReviewMutation.isPending ? 'Starting Review...' : 'Start Review'}
                        </button>
                      ) : null;
                    }

                    const canDecideCurrentDoc =
                      canReview &&
                      isDocReviewable &&
                      Boolean(targetCheckId) &&
                      chk?.status !== 'NOT_SUBMITTED';

                    if (!canDecideCurrentDoc) {
                      return (
                        <span
                          style={{
                            fontSize: 'var(--font-size-xs)',
                            fontWeight: 600,
                            color: 'var(--color-text-secondary)',
                          }}
                        >
                          {!isDocReviewable ? 'Document Pending Confirmation' : 'Decision Unavailable'}
                        </span>
                      );
                    }

                    return (
                      <>
                        <button
                          type="button"
                          onClick={() => {
                            if (!targetCheckId) return;
                            openApproveCheckDialog(
                              targetCheckId,
                              activeDoc.checkType!,
                              activeDoc.checkTitle || activeDoc.documentTypeName,
                              chk
                            );
                          }}
                          disabled={!targetCheckId || approveCheckMutation.isPending || approveSubmitLockRef.current}
                          title={!targetCheckId ? 'Check UUID not yet assigned by backend' : 'Approve Check'}
                          style={{
                            padding: '6px 14px',
                            borderRadius: 'var(--radius-sm)',
                            backgroundColor: !targetCheckId ? 'var(--color-bg-disabled)' : 'var(--color-success)',
                            color: !targetCheckId ? 'var(--color-text-disabled)' : '#ffffff',
                            border: 'none',
                            fontSize: 'var(--font-size-xs)',
                            fontWeight: 600,
                            cursor: !targetCheckId ? 'not-allowed' : 'pointer',
                            display: 'inline-flex',
                            alignItems: 'center',
                            gap: '4px',
                          }}
                        >
                          <Check size={14} />
                          Approve Check
                        </button>
                        <button
                          type="button"
                          onClick={() => {
                            if (!targetCheckId) return;
                            setCheckToReject({
                              checkId: targetCheckId,
                              checkType: activeDoc.checkType!,
                              title: activeDoc.checkTitle || activeDoc.documentTypeName,
                            });
                          }}
                          disabled={!targetCheckId || rejectCheckMutation.isPending}
                          title={!targetCheckId ? 'Check UUID not yet assigned by backend' : 'Reject Check'}
                          style={{
                            padding: '6px 14px',
                            borderRadius: 'var(--radius-sm)',
                            backgroundColor: !targetCheckId ? 'var(--color-bg-disabled)' : 'var(--color-error)',
                            color: !targetCheckId ? 'var(--color-text-disabled)' : '#ffffff',
                            border: 'none',
                            fontSize: 'var(--font-size-xs)',
                            fontWeight: 600,
                            cursor: !targetCheckId ? 'not-allowed' : 'pointer',
                            display: 'inline-flex',
                            alignItems: 'center',
                            gap: '4px',
                          }}
                        >
                          <X size={14} />
                          Reject
                        </button>
                        {isPendingRecheck && (
                          <button
                            type="button"
                            disabled
                            data-testid="preview-recheck-pending-btn"
                            title="Re-verification is already pending for this document"
                            style={{
                              padding: '6px 14px',
                              borderRadius: 'var(--radius-sm)',
                              backgroundColor: 'var(--color-bg-disabled, #f1f5f9)',
                              color: 'var(--color-text-muted, #64748b)',
                              border: '1px solid var(--color-border)',
                              fontSize: 'var(--font-size-xs)',
                              fontWeight: 600,
                              cursor: 'not-allowed',
                              display: 'inline-flex',
                              alignItems: 'center',
                              gap: '4px',
                            }}
                          >
                            <Clock size={14} />
                            Re-verification Pending
                          </button>
                        )}
                      </>
                    );
                  })()}
                  {(() => {
                    const chk = resolveCheckForDocument(activeDoc, dossier?.checks);
                    const previewPolicyType = resolveDocumentPolicyCheckType(activeDoc, chk);
                    const previewReq = previewPolicyType
                      ? classifyCheckRequirement(previewPolicyType, {
                        check: chk,
                        backendRequiredChecks: dossier?.requiredChecks,
                        category: dossier?.category,
                        categories: dossier?.categories,
                        trustExplicitRequiredChecksOnly,
                      })
                      : 'REQUIRED';
                    if (previewReq === 'NOT_APPLICABLE') return null;
                    const rawCheckId = chk?.id || chk?.checkId || activeDoc.checkId;
                    const targetCheckId = rawCheckId && typeof rawCheckId === 'string' && rawCheckId.trim() !== '' ? rawCheckId.trim() : '';
                    const isDocApproved = Boolean(chk?.status === 'APPROVED' || (isHistoricallyVerified && !chk));
                    const canReqRecheckInPreview =
                      !isReadOnly &&
                      (!isApprovedDossier || isPostApprovalActiveLifecycle) &&
                      currentStep === 2 &&
                      canDecide &&
                      !isApplicationRejected &&
                      Boolean(targetCheckId) &&
                      canRequestReVerification(chk);

                    return isDocApproved ? (
                      <>
                        <span
                          style={{
                            display: 'inline-flex',
                            alignItems: 'center',
                            gap: '4px',
                            padding: '4px 10px',
                            borderRadius: 'var(--radius-sm)',
                            backgroundColor: 'var(--color-status-success-bg)',
                            border: '1px solid var(--color-status-success-border)',
                            color: 'var(--color-status-success-text)',
                            fontSize: '11px',
                            fontWeight: 600,
                          }}
                        >
                          <CheckCircle2 size={12} />
                          Verified & Approved
                        </span>
                        {canReqRecheckInPreview && (
                          <button
                            type="button"
                            data-testid="preview-request-reverification-btn"
                            onClick={() => {
                              setRecheckCheckId(targetCheckId);
                              setRecheckCheckType(activeDoc.checkType!);
                              setRecheckDocTitle(activeDoc.documentTypeName || activeDoc.checkTitle || '');
                              setRecheckError(null);
                              setIsRecheckDialogOpen(true);
                            }}
                            disabled={requestRecheckMutation.isPending}
                            style={{
                              padding: '6px 14px',
                              borderRadius: 'var(--radius-sm)',
                              backgroundColor: 'var(--color-warning-bg, #fffbeb)',
                              color: 'var(--color-warning-dark, #b45309)',
                              border: '1px solid var(--color-warning-border, #fcd34d)',
                              fontSize: 'var(--font-size-xs)',
                              fontWeight: 600,
                              cursor: 'pointer',
                              display: 'inline-flex',
                              alignItems: 'center',
                              gap: '4px',
                            }}
                          >
                            <RefreshCw size={14} />
                            Request Re-verification
                          </button>
                        )}
                      </>
                    ) : null;
                  })()}
                  {isReadOnly && (
                    <span
                      data-testid="read-only-preview-notice"
                      style={{
                        fontSize: '11px',
                        color: 'var(--color-text-muted)',
                        fontStyle: 'italic',
                        display: 'inline-flex',
                        alignItems: 'center',
                        gap: '4px',
                        padding: '4px 8px',
                      }}
                    >
                      <History size={12} />
                      Historical Record (Read-Only)
                    </span>
                  )}
                  <button
                    type="button"
                    onClick={() => {
                      setDocZoom(1);
                      setDocRotation(0);
                      setIsDocPreviewOpen(false);
                    }}
                    style={{
                      padding: '6px 14px',
                      borderRadius: 'var(--radius-sm)',
                      backgroundColor: 'var(--color-surface)',
                      color: 'var(--color-text-primary)',
                      border: '1px solid var(--color-border)',
                      fontSize: 'var(--font-size-xs)',
                      fontWeight: 600,
                      cursor: 'pointer',
                    }}
                  >
                    Close Preview
                  </button>
                </div>
              </div>
            </div>
          </div>
        )}

        {/* DIALOGS */}

        {/* Single Check Approval Confirm Dialog */}
        <ConfirmDialog
          isOpen={!!checkToApprove}
          title={`Approve ${checkToApprove?.title || 'Check'}`}
          description={`Are you sure you want to mark ${checkToApprove?.title || 'this check'} as verified and approved?`}
          confirmLabel={
            approveCheckMutation.isPending
              ? 'Approving...'
              : approvalCooldownSec > 0
                ? `Wait ${approvalCooldownSec}s`
                : 'Confirm Approval'
          }
          isLoading={approveCheckMutation.isPending}
          confirmDisabled={
            approvalCooldownSec > 0 ||
            (isReferenceCheckType(checkToApprove?.checkType) &&
              Boolean(validateEmployerReferenceCallNotes(callNotesInput))) ||
            (isPoliceCheckType(checkToApprove?.checkType) &&
              Boolean(validatePoliceClearanceReferenceNumber(referenceNumberInput)))
          }
          showRemarks={!isReferenceCheckType(checkToApprove?.checkType)}
          remarksPlaceholder="Enter notes on verification findings (optional)..."
          errorMessage={approvalValidationError}
          onConfirm={(remarks) => {
            if (approveSubmitLockRef.current || approveCheckMutation.isPending || approvalCooldownSec > 0) return;
            if (checkToApprove) {
              if (isReferenceCheckType(checkToApprove.checkType)) {
                const callNotesError = validateEmployerReferenceCallNotes(callNotesInput);
                if (callNotesError) {
                  setCallNotesValidationError(callNotesError);
                  setApprovalValidationError(null);
                  return;
                }
              }
              if (isLicenseCheckType(checkToApprove.checkType)) {
                const expVal = expiryDateInput.trim();
                if (!expVal) {
                  setApprovalValidationError('License Expiration Date is required before approving Commercial / Driving License Verification.');
                  return;
                }
                const selectedDate = new Date(expVal);
                const today = new Date();
                today.setHours(0, 0, 0, 0);
                if (isNaN(selectedDate.getTime()) || !/^\d{4}-\d{2}-\d{2}$/.test(expVal)) {
                  setApprovalValidationError('A valid License Expiration Date (YYYY-MM-DD) is required.');
                  return;
                }
                if (selectedDate <= today) {
                  setApprovalValidationError('License Expiration Date must be a future date.');
                  return;
                }
              }
              if (isPoliceCheckType(checkToApprove.checkType)) {
                const refError = validatePoliceClearanceReferenceNumber(referenceNumberInput);
                if (refError) {
                  setPoliceRefValidationError(refError);
                  setApprovalValidationError(null);
                  return;
                }
                const expVal = expiryDateInput.trim();
                if (!expVal) {
                  setApprovalValidationError('Certificate Expiration Date is required when recording Police Certificate details.');
                  return;
                }
                const selectedDate = new Date(expVal);
                const today = new Date();
                today.setHours(0, 0, 0, 0);
                if (isNaN(selectedDate.getTime()) || !/^\d{4}-\d{2}-\d{2}$/.test(expVal)) {
                  setApprovalValidationError('A valid Certificate Expiration Date (YYYY-MM-DD) is required.');
                  return;
                }
                if (selectedDate <= today) {
                  setApprovalValidationError('Certificate Expiration Date must be a future date.');
                  return;
                }
              }
              const normalizedCallNotes = normalizeEmployerReferenceCallNotes(callNotesInput);
              const normalizedPoliceRef = normalizePoliceClearanceReferenceNumber(referenceNumberInput);
              approveSubmitLockRef.current = true;
              setApprovalValidationError(null);
              setCallNotesValidationError(null);
              setPoliceRefValidationError(null);
              approveCheckMutation.mutate({
                checkId: checkToApprove.checkId,
                checkType: checkToApprove.checkType,
                notes:
                  remarks ||
                  checkApproveNotes ||
                  (isReferenceCheckType(checkToApprove.checkType)
                    ? normalizedCallNotes
                    : 'Verified authentic by Verification Executive'),
                metadata: {
                  callNotes: isReferenceCheckType(checkToApprove.checkType)
                    ? normalizedCallNotes || undefined
                    : callNotesInput.trim() || undefined,
                  referenceNumber: isPoliceCheckType(checkToApprove.checkType)
                    ? normalizedPoliceRef || undefined
                    : referenceNumberInput.trim() || undefined,
                  expiresOn: expiryDateInput.trim() || undefined,
                },
              });
            }
          }}
          onCancel={() => {
            if (approveCheckMutation.isPending) return;
            setCheckToApprove(null);
            setCheckApproveNotes('');
            setCallNotesInput('');
            setReferenceNumberInput('');
            setExpiryDateInput('');
            setApprovalValidationError(null);
            setCallNotesValidationError(null);
            setPoliceRefValidationError(null);
          }}
        >
          {isReferenceCheckType(checkToApprove?.checkType) && (
            <div style={{ display: 'flex', flexDirection: 'column', gap: 'var(--space-2)', marginTop: 'var(--space-2)' }}>
              <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', gap: 'var(--space-2)' }}>
                <label
                  htmlFor="verification-call-notes-input"
                  style={{ fontSize: 'var(--font-size-xs)', fontWeight: 600, color: 'var(--color-text-primary)' }}
                >
                  Employer Reference Call Outcome / Call Notes <RequiredIndicator />
                </label>
                <span
                  data-testid="call-notes-char-counter"
                  style={{
                    fontSize: '11px',
                    fontWeight:
                      Boolean(callNotesValidationError) ||
                        normalizeEmployerReferenceCallNotes(callNotesInput).length >= EMPLOYER_REFERENCE_CALL_NOTES_MAX_LENGTH
                        ? 600
                        : 400,
                    color:
                      Boolean(callNotesValidationError) ||
                        normalizeEmployerReferenceCallNotes(callNotesInput).length >= EMPLOYER_REFERENCE_CALL_NOTES_MAX_LENGTH
                        ? '#dc2626'
                        : 'var(--color-text-muted)',
                  }}
                >
                  {normalizeEmployerReferenceCallNotes(callNotesInput).length}/{EMPLOYER_REFERENCE_CALL_NOTES_MAX_LENGTH}
                </span>
              </div>
              <p style={{ fontSize: '11px', color: 'var(--color-text-secondary)', margin: 0 }}>
                Enter meaningful telephone call verification notes (10–{EMPLOYER_REFERENCE_CALL_NOTES_MAX_LENGTH} characters; numeric-only, punctuation-only, or repetitive text is not allowed).
              </p>
              <textarea
                id="verification-call-notes-input"
                data-testid="verification-call-notes-input"
                value={callNotesInput}
                maxLength={EMPLOYER_REFERENCE_CALL_NOTES_MAX_LENGTH}
                aria-invalid={Boolean(callNotesValidationError)}
                aria-describedby={callNotesValidationError ? 'call-notes-validation-error' : undefined}
                onChange={(e) => {
                  const boundedValue = e.target.value.slice(0, EMPLOYER_REFERENCE_CALL_NOTES_MAX_LENGTH);
                  setCallNotesInput(boundedValue);
                  setCallNotesValidationError(validateEmployerReferenceCallNotes(boundedValue));
                  if (approvalValidationError) setApprovalValidationError(null);
                }}
                onBlur={() => {
                  setCallNotesValidationError(validateEmployerReferenceCallNotes(callNotesInput));
                }}
                rows={3}
                placeholder="Enter call outcome with previous employer (e.g., Spoke with employer regarding employment from 2022 to 2025)..."
                style={{
                  backgroundColor: callNotesValidationError
                    ? '#fef2f2'
                    : 'var(--color-bg-app)',
                  border: callNotesValidationError
                    ? '1px solid #dc2626'
                    : '1px solid var(--color-border)',
                  borderRadius: 'var(--radius-md)',
                  color: 'var(--color-text-primary)',
                  padding: 'var(--space-3)',
                  fontSize: 'var(--font-size-sm)',
                  fontFamily: 'inherit',
                  resize: 'vertical',
                }}
              />
              {callNotesValidationError && (
                <p
                  id="call-notes-validation-error"
                  data-testid="call-notes-validation-error"
                  role="alert"
                  style={{
                    margin: 0,
                    fontSize: 'var(--font-size-xs)',
                    fontWeight: 500,
                    color: '#dc2626',
                  }}
                >
                  {callNotesValidationError}
                </p>
              )}
            </div>
          )}

          {isPoliceCheckType(checkToApprove?.checkType) && (
            <div style={{ display: 'flex', flexDirection: 'column', gap: 'var(--space-3)', marginTop: 'var(--space-2)' }}>
              <p style={{ fontSize: '11px', color: 'var(--color-text-secondary)', margin: 0 }}>
                For Police Certificate verification, provide the certificate or manual clearance reference details:
              </p>
              <div>
                <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', gap: 'var(--space-2)', marginBottom: '4px' }}>
                  <label
                    htmlFor="police-ref-number-input"
                    style={{ fontSize: 'var(--font-size-xs)', fontWeight: 600, color: 'var(--color-text-primary)' }}
                  >
                    Police Clearance / Certificate Reference Number <RequiredIndicator />
                  </label>
                  <span
                    data-testid="police-ref-char-counter"
                    style={{
                      fontSize: '11px',
                      fontWeight:
                        Boolean(policeRefValidationError) ||
                          normalizePoliceClearanceReferenceNumber(referenceNumberInput).length >= POLICE_CERTIFICATE_REF_MAX_LENGTH
                          ? 600
                          : 400,
                      color:
                        Boolean(policeRefValidationError) ||
                          normalizePoliceClearanceReferenceNumber(referenceNumberInput).length >= POLICE_CERTIFICATE_REF_MAX_LENGTH
                          ? '#dc2626'
                          : 'var(--color-text-muted)',
                    }}
                  >
                    {normalizePoliceClearanceReferenceNumber(referenceNumberInput).length}/{POLICE_CERTIFICATE_REF_MAX_LENGTH}
                  </span>
                </div>
                <p style={{ fontSize: '11px', color: 'var(--color-text-secondary)', margin: '0 0 6px 0' }}>
                  Enter a valid alphanumeric certificate reference ({4}–{POLICE_CERTIFICATE_REF_MAX_LENGTH} characters; hyphens or slashes allowed, no repeated spam).
                </p>
                <input
                  id="police-ref-number-input"
                  data-testid="police-ref-number-input"
                  type="text"
                  value={referenceNumberInput}
                  maxLength={POLICE_CERTIFICATE_REF_MAX_LENGTH}
                  aria-invalid={Boolean(policeRefValidationError)}
                  aria-describedby={policeRefValidationError ? 'police-ref-validation-error' : undefined}
                  onChange={(e) => {
                    const boundedValue = e.target.value.slice(0, POLICE_CERTIFICATE_REF_MAX_LENGTH);
                    setReferenceNumberInput(boundedValue);
                    setPoliceRefValidationError(validatePoliceClearanceReferenceNumber(boundedValue));
                    if (approvalValidationError) setApprovalValidationError(null);
                  }}
                  onBlur={() => {
                    setPoliceRefValidationError(validatePoliceClearanceReferenceNumber(referenceNumberInput));
                  }}
                  placeholder="e.g. PCC-2025-4455 or Station Ref"
                  style={{
                    width: '100%',
                    backgroundColor: policeRefValidationError
                      ? '#fef2f2'
                      : 'var(--color-bg-app)',
                    border: policeRefValidationError
                      ? '1px solid #dc2626'
                      : '1px solid var(--color-border)',
                    borderRadius: 'var(--radius-md)',
                    color: 'var(--color-text-primary)',
                    padding: 'var(--space-2) var(--space-3)',
                    fontSize: 'var(--font-size-sm)',
                    fontFamily: 'inherit',
                  }}
                />
                {policeRefValidationError && (
                  <p
                    id="police-ref-validation-error"
                    data-testid="police-ref-validation-error"
                    role="alert"
                    style={{
                      margin: '4px 0 0 0',
                      fontSize: 'var(--font-size-xs)',
                      fontWeight: 500,
                      color: '#dc2626',
                    }}
                  >
                    {policeRefValidationError}
                  </p>
                )}
              </div>
              <div>
                <label
                  htmlFor="police-expiry-date-input"
                  style={{ display: 'block', fontSize: 'var(--font-size-xs)', fontWeight: 600, color: 'var(--color-text-primary)', marginBottom: '4px' }}
                >
                  Certificate Expiration Date <RequiredIndicator />
                </label>
                <input
                  id="police-expiry-date-input"
                  data-testid="police-expiry-date-input"
                  type="date"
                  value={expiryDateInput}
                  onChange={(e) => {
                    setExpiryDateInput(e.target.value);
                    if (approvalValidationError) setApprovalValidationError(null);
                  }}
                  style={{
                    width: '100%',
                    backgroundColor: 'var(--color-bg-app)',
                    border: '1px solid var(--color-border)',
                    borderRadius: 'var(--radius-md)',
                    color: 'var(--color-text-primary)',
                    padding: 'var(--space-2) var(--space-3)',
                    fontSize: 'var(--font-size-sm)',
                    fontFamily: 'inherit',
                  }}
                />
              </div>
            </div>
          )}

          {isLicenseCheckType(checkToApprove?.checkType) && (
            <div style={{ display: 'flex', flexDirection: 'column', gap: 'var(--space-2)', marginTop: 'var(--space-2)' }}>
              <label
                htmlFor="license-expiry-date-input"
                style={{ display: 'block', fontSize: 'var(--font-size-xs)', fontWeight: 600, color: 'var(--color-text-primary)' }}
              >
                License Expiration Date <RequiredIndicator />
              </label>
              <p style={{ fontSize: '11px', color: 'var(--color-text-secondary)', margin: 0 }}>
                Backend requires a valid future license expiration date before Commercial / Driving License Verification can be approved.
              </p>
              <input
                id="license-expiry-date-input"
                data-testid="license-expiry-date-input"
                type="date"
                value={expiryDateInput}
                onChange={(e) => {
                  setExpiryDateInput(e.target.value);
                  if (approvalValidationError) setApprovalValidationError(null);
                }}
                style={{
                  width: '100%',
                  backgroundColor: 'var(--color-bg-app)',
                  border: '1px solid var(--color-border)',
                  borderRadius: 'var(--radius-md)',
                  color: 'var(--color-text-primary)',
                  padding: 'var(--space-2) var(--space-3)',
                  fontSize: 'var(--font-size-sm)',
                  fontFamily: 'inherit',
                }}
              />
            </div>
          )}
        </ConfirmDialog>

        {/* Rejection Details & Decision History Panel */}
        {rejectionDetailsCheckType && dossier && (() => {
          const detailCheck = dossier.checks?.[rejectionDetailsCheckType];
          const details = extractCheckRejectionDetails(detailCheck);
          const subDocs = getCheckSubmissionDocuments(detailCheck);
          const reopenEligibility = evaluateCheckReopenEligibility(detailCheck, { isReadOnly });
          const isReopenActionEnabled =
            canSeeReopenRejectedCheck && reopenEligibility.eligible;
          const reopenDisabledExplanation = !reopenEligibility.eligible
            ? reopenEligibility.ineligibilityReason
            : undefined;
          const detailCheckId = (detailCheck?.id || detailCheck?.checkId || '').trim();

          return (
            <div
              role="dialog"
              aria-modal="true"
              aria-labelledby="rejection-details-title"
              data-testid="rejection-details-panel"
              style={{
                position: 'fixed',
                inset: 0,
                backgroundColor: 'rgba(15, 23, 42, 0.72)',
                display: 'flex',
                alignItems: 'center',
                justifyContent: 'center',
                padding: 'var(--space-4)',
                zIndex: 1350,
              }}
              onClick={(e) => {
                e.stopPropagation();
                if (e.target === e.currentTarget) setRejectionDetailsCheckType(null);
              }}
            >
              <div
                style={{
                  width: 'min(94vw, 880px)',
                  maxWidth: '880px',
                  maxHeight: '86vh',
                  backgroundColor: 'var(--color-surface)',
                  borderRadius: 'var(--radius-lg)',
                  border: '1px solid var(--color-border)',
                  boxShadow: 'var(--shadow-xl)',
                  display: 'flex',
                  flexDirection: 'column',
                  overflow: 'hidden',
                }}
              >
                {/* Fixed Header */}
                <div
                  style={{
                    display: 'flex',
                    alignItems: 'center',
                    justifyContent: 'space-between',
                    gap: 'var(--space-3)',
                    padding: 'var(--space-3) var(--space-5)',
                    borderBottom: '1px solid var(--color-border)',
                    backgroundColor: 'var(--color-surface)',
                    flexShrink: 0,
                  }}
                >
                  <div style={{ display: 'flex', alignItems: 'center', gap: 'var(--space-2)', flexWrap: 'wrap', minWidth: 0 }}>
                    <h3
                      id="rejection-details-title"
                      style={{ margin: 0, fontSize: 'var(--font-size-md)', fontWeight: 800, color: 'var(--color-navy)' }}
                    >
                      Rejection Details — {detailCheck?.title || formatCheckTypeLabel(rejectionDetailsCheckType)}
                    </h3>
                    {(() => {
                      const detailBadge = resolveDocumentCardBadge(
                        detailCheck,
                        detailCheck?.documentMetadata,
                        hasPendingReVerification(detailCheck)
                      );
                      if (detailBadge.kind === 'resubmitted' || detailBadge.kind === 'recheck_in_review') {
                        return (
                          <span
                            role="status"
                            aria-label={`Status: ${detailBadge.label}`}
                            style={{
                              padding: '2px 8px',
                              borderRadius: 'var(--radius-full)',
                              fontSize: '11px',
                              fontWeight: 700,
                              backgroundColor: '#eff6ff',
                              color: '#1d4ed8',
                              border: '1px solid #bfdbfe',
                            }}
                          >
                            {detailBadge.label}
                          </span>
                        );
                      }
                      return <StatusBadge status={detailCheck?.status || 'REJECTED'} />;
                    })()}
                    {details.isTerminal && (
                      <span
                        style={{
                          padding: '2px 8px',
                          borderRadius: 'var(--radius-full)',
                          fontSize: '11px',
                          fontWeight: 700,
                          backgroundColor: '#fef2f2',
                          color: '#b91c1c',
                          border: '1px solid #fecaca',
                        }}
                      >
                        Terminal Disqualification
                      </span>
                    )}
                  </div>
                  <button
                    type="button"
                    data-testid="close-rejection-details-panel"
                    aria-label="Close rejection details"
                    onClick={() => setRejectionDetailsCheckType(null)}
                    className="modal-close-btn"
                    style={{ flexShrink: 0 }}
                  >
                    <X size={18} />
                  </button>
                </div>

                {/* Compact Horizontal Scrollable Body */}
                <div
                  style={{
                    flex: 1,
                    overflowY: 'auto',
                    padding: 'var(--space-4) var(--space-5)',
                    display: 'flex',
                    flexDirection: 'column',
                    gap: 'var(--space-3)',
                  }}
                >
                  {/* Rejection Summary Grid */}
                  <div
                    data-testid="rejection-details-summary-grid"
                    style={{
                      padding: 'var(--space-3) var(--space-4)',
                      borderRadius: 'var(--radius-md)',
                      backgroundColor: '#fff5f5',
                      border: '1px solid #fecaca',
                      display: 'grid',
                      gridTemplateColumns: 'repeat(auto-fit, minmax(min(100%, 220px), 1fr))',
                      gap: 'var(--space-3)',
                      alignItems: 'start',
                    }}
                  >
                    <div style={{ display: 'flex', flexDirection: 'column', gap: '4px', minWidth: 0 }}>
                      <div style={{ fontSize: '11px', fontWeight: 700, textTransform: 'uppercase', color: '#b91c1c' }}>
                        Recorded Rejection Reason
                      </div>
                      {details.reasonCode && (
                        <div style={{ fontSize: 'var(--font-size-xs)', color: 'var(--color-text-secondary)' }}>
                          Category:{' '}
                          <strong style={{ color: 'var(--color-text-primary)' }}>
                            {details.reasonLabel || details.reasonCode}
                          </strong>{' '}
                          (<code>{details.reasonCode}</code>)
                        </div>
                      )}
                      <div
                        data-testid="rejection-details-reason-text"
                        style={{
                          fontSize: 'var(--font-size-sm)',
                          color: 'var(--color-text-primary)',
                          fontWeight: 600,
                          lineHeight: 1.4,
                          wordBreak: 'break-word',
                        }}
                      >
                        {details.reasonText || 'Rejection reason unavailable'}
                      </div>
                    </div>

                    <div
                      style={{
                        display: 'grid',
                        gridTemplateColumns: 'repeat(auto-fit, minmax(150px, 1fr))',
                        gap: 'var(--space-2)',
                        padding: 'var(--space-2) var(--space-3)',
                        borderRadius: 'var(--radius-sm)',
                        backgroundColor: 'rgba(255, 255, 255, 0.72)',
                        border: '1px solid #fecaca',
                        fontSize: '12px',
                      }}
                    >
                      <div>
                        <span style={{ display: 'block', fontSize: '10px', textTransform: 'uppercase', fontWeight: 700, color: 'var(--color-text-secondary)' }}>
                          Rejected At
                        </span>
                        <strong style={{ color: 'var(--color-text-primary)' }}>
                          {details.rejectedAt ? formatDateTimeIST(details.rejectedAt) : 'Unavailable'}
                        </strong>
                      </div>
                      <div>
                        <span style={{ display: 'block', fontSize: '10px', textTransform: 'uppercase', fontWeight: 700, color: 'var(--color-text-secondary)' }}>
                          Rejected By
                        </span>
                        <strong style={{ color: 'var(--color-text-primary)', wordBreak: 'break-word' }}>
                          {details.rejectedBy || 'Unavailable'}
                        </strong>
                      </div>
                    </div>
                  </div>

                  {/* Authoritative Attempt & Retry Policy Indicator */}
                  {(() => {
                    const policy = details.attemptPolicy;
                    const policyColors =
                      policy.status === 'TERMINAL_BLOCKED' || policy.status === 'LIMIT_REACHED'
                        ? { bg: '#fef2f2', border: '#fecaca', text: '#991b1b', badgeBg: '#fee2e2', label: policy.status === 'TERMINAL_BLOCKED' ? 'Terminal Disqualification — Resubmission Blocked' : 'Server Retry Limit Reached' }
                        : policy.status === 'ESCALATED'
                          ? { bg: '#fffbeb', border: '#fde68a', text: '#92400e', badgeBg: '#fef3c7', label: 'Escalated Review Threshold Reached' }
                          : policy.status === 'SERVER_TRACKED'
                            ? { bg: '#eff6ff', border: '#bfdbfe', text: '#1e3a8a', badgeBg: '#dbeafe', label: 'Server Retry Policy Active' }
                            : { bg: '#f8fafc', border: '#cbd5e1', text: '#334155', badgeBg: '#e2e8f0', label: 'No Retry Limit Configured' };

                    return (
                      <div
                        data-testid="rejection-details-attempt-policy"
                        style={{
                          padding: 'var(--space-3) var(--space-4)',
                          borderRadius: 'var(--radius-md)',
                          backgroundColor: policyColors.bg,
                          border: `1px solid ${policyColors.border}`,
                          display: 'flex',
                          flexDirection: 'column',
                          gap: '6px',
                        }}
                      >
                        <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', flexWrap: 'wrap', gap: '8px' }}>
                          <span style={{ fontSize: '11px', fontWeight: 700, textTransform: 'uppercase', color: policyColors.text }}>
                            Submission & Retry Policy Status
                          </span>
                          <span
                            data-testid="rejection-details-policy-badge"
                            style={{
                              padding: '2px 8px',
                              borderRadius: 'var(--radius-full)',
                              fontSize: '11px',
                              fontWeight: 700,
                              backgroundColor: policyColors.badgeBg,
                              color: policyColors.text,
                            }}
                          >
                            {policyColors.label}
                          </span>
                        </div>
                        <div style={{ display: 'flex', flexWrap: 'wrap', gap: '12px', fontSize: 'var(--font-size-xs)', color: 'var(--color-text-primary)' }}>
                          <span data-testid="rejection-details-submission-count">
                            Recorded Submissions: <strong>{policy.submissionCount}</strong>
                          </span>
                          <span data-testid="rejection-details-rejection-count">
                            Recorded Rejections: <strong>{policy.rejectionCount}</strong>
                          </span>
                          {policy.maxAttempts !== undefined && (
                            <span data-testid="rejection-details-max-attempts">
                              Configured Retry Limit: <strong>{policy.rejectionCount} / {policy.maxAttempts}</strong>
                              {policy.remainingAttempts !== undefined ? ` (${policy.remainingAttempts} remaining)` : ''}
                            </span>
                          )}
                          {policy.escalationThreshold !== undefined && (
                            <span data-testid="rejection-details-escalation-threshold">
                              Escalation Threshold: <strong>{policy.escalationThreshold} rejections</strong>
                            </span>
                          )}
                        </div>
                        <div style={{ fontSize: '11.5px', color: 'var(--color-text-secondary)', lineHeight: 1.45 }}>
                          {policy.status === 'TERMINAL_BLOCKED'
                            ? 'Backend marked this check as terminally disqualified. Replacement uploads are blocked.'
                            : policy.status === 'LIMIT_REACHED'
                              ? 'Backend retry limit has been reached; further replacement uploads are blocked.'
                              : policy.status === 'ESCALATED'
                                ? 'Backend escalated this check after reaching the configured rejection threshold.'
                                : policy.status === 'SERVER_TRACKED'
                                  ? 'Replacement uploads remain permitted within the server-configured attempt limit.'
                                  : 'No retry limit or automatic escalation rule is configured in backend policy for non-terminal rejections. Repeated replacement uploads remain permitted until approved or terminally disqualified.'}
                        </div>
                      </div>
                    );
                  })()}

                  {/* Horizontal Submission Documents */}
                  {(subDocs.currentDoc || subDocs.previousDocs.length > 0) && (
                    <div
                      data-testid="rejection-details-documents-comparison"
                      style={{
                        padding: 'var(--space-3) var(--space-4)',
                        borderRadius: 'var(--radius-md)',
                        backgroundColor: 'var(--color-bg-subtle)',
                        border: '1px solid var(--color-border)',
                        display: 'flex',
                        flexDirection: 'column',
                        gap: 'var(--space-2)',
                      }}
                    >
                      <div style={{ fontSize: '11px', fontWeight: 700, textTransform: 'uppercase', color: 'var(--color-text-secondary)' }}>
                        Submission Documents
                      </div>
                      <div
                        style={{
                          display: 'grid',
                          gridTemplateColumns: 'repeat(auto-fit, minmax(min(100%, 240px), 1fr))',
                          gap: 'var(--space-2)',
                        }}
                      >
                        {subDocs.currentDoc && (
                          <div
                            data-testid="rejection-details-current-doc"
                            style={{
                              padding: '8px 12px',
                              borderRadius: 'var(--radius-sm)',
                              backgroundColor: 'var(--color-surface)',
                              border: '1px solid var(--color-border)',
                              fontSize: 'var(--font-size-xs)',
                              display: 'flex',
                              alignItems: 'center',
                              justifyContent: 'space-between',
                              gap: '8px',
                              minWidth: 0,
                            }}
                          >
                            <div style={{ minWidth: 0 }}>
                              <strong style={{ color: details.hasPriorRejection ? '#1d4ed8' : 'var(--color-text-primary)', display: 'block' }}>
                                {details.hasPriorRejection ? 'Current Submission (Resubmitted)' : 'Current Document'}
                              </strong>
                              <div style={{ color: 'var(--color-text-secondary)', fontSize: '11px', overflowWrap: 'anywhere' }}>
                                Doc ID: <code>{subDocs.currentDoc.documentId || subDocs.currentDoc.id}</code>
                                {subDocs.currentDoc.submittedAt ? ` • ${formatDateTimeIST(subDocs.currentDoc.submittedAt)}` : ''}
                              </div>
                            </div>
                            {canViewDocuments && (subDocs.currentDoc.documentId || subDocs.currentDoc.id) && (
                              <button
                                type="button"
                                onClick={() => {
                                  setSelectedDocId(subDocs.currentDoc!.documentId || subDocs.currentDoc!.id || null);
                                  setActiveDocType(rejectionDetailsCheckType);
                                  setRejectionDetailsCheckType(null);
                                  setIsDocPreviewOpen(true);
                                }}
                                style={{
                                  padding: '5px 10px',
                                  borderRadius: 'var(--radius-sm)',
                                  border: '1px solid var(--color-primary)',
                                  backgroundColor: 'var(--color-primary)',
                                  color: '#ffffff',
                                  fontSize: '11px',
                                  fontWeight: 600,
                                  cursor: 'pointer',
                                  flexShrink: 0,
                                }}
                              >
                                Inspect Current
                              </button>
                            )}
                          </div>
                        )}
                        {subDocs.previousDocs.map((prevDoc, pIdx) => {
                          const prevId = prevDoc.documentId || prevDoc.id || `prev-${pIdx}`;
                          return (
                            <div
                              key={prevId}
                              data-testid={`rejection-details-previous-doc-${prevId}`}
                              style={{
                                padding: '8px 12px',
                                borderRadius: 'var(--radius-sm)',
                                backgroundColor: '#fef2f2',
                                border: '1px solid #fecaca',
                                fontSize: 'var(--font-size-xs)',
                                display: 'flex',
                                alignItems: 'center',
                                justifyContent: 'space-between',
                                gap: '8px',
                                minWidth: 0,
                              }}
                            >
                              <div style={{ minWidth: 0 }}>
                                <strong style={{ color: '#991b1b', display: 'block' }}>
                                  {subDocs.previousDocs.length > 1
                                    ? `Previous Rejected Submission #${pIdx + 1}`
                                    : 'Previous Rejected Submission'}
                                </strong>
                                <div style={{ color: 'var(--color-text-secondary)', fontSize: '11px', overflowWrap: 'anywhere' }}>
                                  Doc ID: <code>{prevId}</code>
                                  {prevDoc.submittedAt ? ` • ${formatDateTimeIST(prevDoc.submittedAt)}` : ''}
                                </div>
                              </div>
                              {canViewDocuments && prevDoc.documentId && (
                                <button
                                  type="button"
                                  onClick={() => {
                                    setSelectedDocId(prevDoc.documentId || null);
                                    setActiveDocType(rejectionDetailsCheckType);
                                    setRejectionDetailsCheckType(null);
                                    setIsDocPreviewOpen(true);
                                  }}
                                  style={{
                                    padding: '5px 10px',
                                    borderRadius: 'var(--radius-sm)',
                                    border: '1px solid #b91c1c',
                                    backgroundColor: '#ffffff',
                                    color: '#b91c1c',
                                    fontSize: '11px',
                                    fontWeight: 600,
                                    cursor: 'pointer',
                                    flexShrink: 0,
                                  }}
                                >
                                  Preview Previous
                                </button>
                              )}
                            </div>
                          );
                        })}
                      </div>
                    </div>
                  )}

                  {/* Verification Decision History */}
                  <div
                    data-testid="rejection-details-history-list"
                    style={{ display: 'flex', flexDirection: 'column', gap: '6px' }}
                  >
                    <div style={{ fontSize: '11px', fontWeight: 700, textTransform: 'uppercase', color: 'var(--color-text-secondary)' }}>
                      Verification Decision History
                    </div>
                    {details.decisionHistory.length > 0 ? (
                      <div style={{ display: 'flex', flexDirection: 'column', gap: '6px' }}>
                        {details.decisionHistory.map((ev, hIdx) => (
                          <div
                            key={`hist-${hIdx}`}
                            style={{
                              padding: '7px 12px',
                              borderRadius: 'var(--radius-sm)',
                              backgroundColor: 'var(--color-bg-subtle)',
                              border: '1px solid var(--color-border)',
                              fontSize: '11.5px',
                              display: 'grid',
                              gridTemplateColumns: 'repeat(auto-fit, minmax(min(100%, 150px), 1fr))',
                              alignItems: 'center',
                              gap: '6px 12px',
                            }}
                          >
                            <strong style={{ color: 'var(--color-text-primary)' }}>
                              {ev.fromStatus ? `${ev.fromStatus} -> ${ev.toStatus || ''}` : ev.toStatus || ev.eventCode || ev.action || 'Decision Event'}
                            </strong>
                            <div style={{ color: 'var(--color-text-secondary)', minWidth: 0, overflowWrap: 'anywhere' }}>
                              {(ev.actorName || ev.actorUserId) && (
                                <span style={{ marginRight: ev.remarks ? '8px' : 0 }}>
                                  <strong>By:</strong> {ev.actorName || ev.actorUserId}
                                </span>
                              )}
                              {ev.remarks && (
                                <span style={{ color: 'var(--color-text-primary)' }}>
                                  <strong>Remarks:</strong> {ev.remarks}
                                </span>
                              )}
                            </div>
                            <span style={{ color: 'var(--color-text-secondary)' }}>
                              {ev.createdAt ? formatDateTimeIST(ev.createdAt) : 'Timestamp unavailable'}
                            </span>
                          </div>
                        ))}
                      </div>
                    ) : (
                      <div style={{ fontSize: 'var(--font-size-xs)', color: 'var(--color-text-secondary)' }}>
                        No prior decision transitions recorded.
                      </div>
                    )}
                  </div>
                </div>

                {/* Sticky Footer with Super Admin-only Reopen Action */}
                <div
                  data-testid="rejection-details-footer"
                  style={{
                    position: 'sticky',
                    bottom: 0,
                    padding: 'var(--space-3) var(--space-5)',
                    borderTop: '1px solid var(--color-border)',
                    backgroundColor: 'var(--color-bg-subtle)',
                    display: 'flex',
                    alignItems: 'center',
                    justifyContent: canSeeReopenRejectedCheck ? 'space-between' : 'flex-end',
                    gap: 'var(--space-3)',
                    flexWrap: 'wrap',
                    flexShrink: 0,
                  }}
                >
                  {canSeeReopenRejectedCheck && (
                    <div style={{ display: 'flex', alignItems: 'center', gap: 'var(--space-3)', flexWrap: 'wrap', flex: '1 1 auto' }}>
                      <button
                        type="button"
                        data-testid="reopen-rejected-check-btn"
                        disabled={!isReopenActionEnabled}
                        title={reopenDisabledExplanation || 'Reopen this rejected check for verification review'}
                        onClick={() => {
                          if (!isReopenActionEnabled || !detailCheckId) return;
                          setReopenError(null);
                          setReopenCheckToConfirm({
                            checkId: detailCheckId,
                            checkType: rejectionDetailsCheckType,
                            title: detailCheck?.title || formatCheckTypeLabel(rejectionDetailsCheckType),
                          });
                        }}
                        style={{
                          padding: '7px 14px',
                          borderRadius: 'var(--radius-sm)',
                          border: isReopenActionEnabled ? '1px solid var(--color-primary)' : '1px solid var(--color-border)',
                          backgroundColor: isReopenActionEnabled ? 'var(--color-primary)' : 'var(--color-bg-disabled, #e2e8f0)',
                          color: isReopenActionEnabled ? '#ffffff' : 'var(--color-text-muted, #64748b)',
                          fontSize: 'var(--font-size-xs)',
                          fontWeight: 700,
                          cursor: isReopenActionEnabled ? 'pointer' : 'not-allowed',
                          display: 'inline-flex',
                          alignItems: 'center',
                          gap: '6px',
                          flexShrink: 0,
                        }}
                      >
                        <RotateCcw size={13} />
                        Reopen Rejected Check
                      </button>
                      {reopenDisabledExplanation && (
                        <span
                          data-testid="reopen-rejected-check-notice"
                          style={{
                            fontSize: '11.5px',
                            color: !reopenEligibility.eligible ? 'var(--color-error-dark)' : 'var(--color-text-secondary)',
                            fontWeight: 500,
                          }}
                        >
                          {reopenDisabledExplanation}
                        </span>
                      )}
                    </div>
                  )}

                  <button
                    type="button"
                    data-testid="footer-close-rejection-details-panel"
                    onClick={() => setRejectionDetailsCheckType(null)}
                    style={{
                      padding: '7px 14px',
                      borderRadius: 'var(--radius-sm)',
                      border: '1px solid var(--color-border)',
                      backgroundColor: 'var(--color-surface)',
                      color: 'var(--color-text-primary)',
                      fontSize: 'var(--font-size-xs)',
                      fontWeight: 600,
                      cursor: 'pointer',
                      flexShrink: 0,
                    }}
                  >
                    Close
                  </button>
                </div>
              </div>
            </div>
          );
        })()}

        {/* Reopen Rejected Check Informative Confirmation Dialog (Super Admin Only) */}
        <ConfirmDialog
          isOpen={!!reopenCheckToConfirm}
          title={`Reopen Rejected Check: ${reopenCheckToConfirm?.title || 'Verification Check'}`}
          description="Reopening returns a non-terminal rejected check to SUBMITTED for fresh Verification Executive review without auto-approving or erasing rejection history."
          confirmLabel="Confirm Reopen"
          requireRemarks={true}
          remarksLabel="Mandatory Reason for Reopening"
          remarksPlaceholder="Enter mandatory administrative reason for reopening this rejected check..."
          errorMessage={reopenError || undefined}
          onConfirm={(remarks) => {
            const reason = (remarks || '').trim();
            if (!reason) {
              setReopenError('Mandatory explanation is required to reopen a rejected check.');
              return;
            }
            if (verificationRepository.supportsReopenRejectedCheck !== true) {
              setReopenError(
                'The backend reopen operation is not yet available. No API request was sent and check status remains unchanged.'
              );
              return;
            }
          }}
          onCancel={() => {
            setReopenError(null);
            setReopenCheckToConfirm(null);
          }}
        >
          {verificationRepository.supportsReopenRejectedCheck !== true && (
            <div
              data-testid="reopen-backend-unavailable-notice"
              style={{
                padding: 'var(--space-2) var(--space-3)',
                borderRadius: 'var(--radius-sm)',
                backgroundColor: 'var(--color-status-warning-bg, #fffbeb)',
                border: '1px solid var(--color-status-warning-border, #fcd34d)',
                color: 'var(--color-status-warning-text, #92400e)',
                fontSize: 'var(--font-size-xs)',
                lineHeight: 1.45,
                display: 'flex',
                alignItems: 'flex-start',
                gap: '8px',
              }}
            >
              <AlertTriangle size={15} style={{ flexShrink: 0, marginTop: '2px' }} />
              <span>
                <strong>Backend Reopen Operation Not Yet Available:</strong> The live backend does not currently expose a dedicated Super Admin endpoint or permission to reopen rejected checks. Existing rejection status and decision history remain unchanged.
              </span>
            </div>
          )}
        </ConfirmDialog>

        {/* Single Check Rejection Dialog */}
        <ConfirmDialog
          isOpen={!!checkToReject}
          title={`Reject ${checkToReject?.title || 'Check'}`}
          description="Rejecting this check will notify the domestic worker to provide corrected documentation."
          confirmLabel={rejectCheckMutation.isPending ? 'Rejecting...' : 'Confirm Rejection'}
          isDestructive={true}
          requireRemarks={true}
          remarksPlaceholder="Enter mandatory operational remarks..."
          validateRemarks={(val) => {
            const trimmed = val.trim();
            if (!trimmed) return null;
            return validateDescriptiveRemarks(trimmed, 'Operational remarks');
          }}
          isLoading={rejectCheckMutation.isPending}
          errorMessage={rejectionError || undefined}
          onConfirm={(remarks) => {
            if (rejectCheckMutation.isPending) return;
            const finalRemarks = (remarks || rejectionRemarks || '').trim();
            const remarksValidation = finalRemarks
              ? validateDescriptiveRemarks(finalRemarks, 'Operational remarks')
              : null;
            if (remarksValidation) {
              setRejectionError(remarksValidation);
              return;
            }
            if (rejectionCategory === 'OTHER' && !finalRemarks) {
              setRejectionError('Mandatory remarks explanation is required when selecting rejection reason OTHER.');
              return;
            }
            if (checkToReject) {
              setRejectionError(null);
              rejectCheckMutation.mutate({
                checkId: checkToReject.checkId,
                checkType: checkToReject.checkType,
                category: rejectionCategory,
                remarks: finalRemarks,
              });
            }
          }}
          onCancel={() => {
            if (rejectCheckMutation.isPending) return;
            setCheckToReject(null);
            setRejectionRemarks('');
            setRejectionError(null);
          }}
        >
          <div style={{ marginBottom: 'var(--space-2)' }}>
            <label style={{ display: 'block', fontSize: 'var(--font-size-xs)', fontWeight: 600, color: 'var(--color-text-muted)', marginBottom: '4px' }}>
              Rejection Category <RequiredIndicator />
            </label>
            <CustomSelect
              value={rejectionCategory}
              onChange={(val) => {
                setRejectionCategory(val as RejectionReasonCategory);
                setRejectionError(null);
              }}
              options={REJECTION_CATEGORIES.map((cat) => ({ value: cat.key, label: cat.label }))}
              width="100%"
            />

            {isTerminalRejectionCode(rejectionCategory) && (
              <div
                style={{
                  marginTop: 'var(--space-2)',
                  padding: 'var(--space-2) var(--space-3)',
                  borderRadius: 'var(--radius-sm)',
                  backgroundColor: 'var(--color-status-danger-bg)',
                  border: '1px solid var(--color-status-danger-border)',
                  color: 'var(--color-status-danger-text)',
                  fontSize: '11px',
                  fontWeight: 600,
                  display: 'flex',
                  alignItems: 'center',
                  gap: '6px',
                }}
              >
                <AlertTriangle size={14} />
                <span>
                  Terminal Rejection: This code permanently disqualifies the check and application. Worker resubmission and verification sign-off will be permanently blocked.
                </span>
              </div>
            )}

            {rejectionCategory === 'OTHER' && (
              <div
                style={{
                  marginTop: 'var(--space-2)',
                  padding: 'var(--space-2) var(--space-3)',
                  borderRadius: 'var(--radius-sm)',
                  backgroundColor: 'var(--color-status-warning-bg)',
                  border: '1px solid var(--color-status-warning-border)',
                  color: 'var(--color-status-warning-text)',
                  fontSize: '11px',
                  fontWeight: 500,
                }}
              >
                Mandatory explanation required: Detailed operational rationale must be entered in the remarks box below.
              </div>
            )}
          </div>
        </ConfirmDialog>

        {/* Request Re-Verification Dialog */}
        <ConfirmDialog
          isOpen={isRecheckDialogOpen}
          title={`Request Re-verification: ${recheckDocTitle || formatCheckTypeLabel(recheckCheckType)}`}
          description="Request backend re-verification for this approved document (moves check from APPROVED to IN_REVIEW)."
          confirmLabel={requestRecheckMutation.isPending ? 'Requesting...' : 'Confirm Re-verification'}
          requireRemarks={true}
          remarksLabel="Re-verification Reason"
          remarksPlaceholder="Enter reason / instructions for re-verification..."
          validateRemarks={validateReVerificationReason}
          errorMessage={recheckError}
          isLoading={requestRecheckMutation.isPending}
          onConfirm={(remarks) => {
            if (requestRecheckMutation.isPending) return;
            const trimmedReason = remarks?.trim() ?? '';
            const validationError = validateReVerificationReason(trimmedReason);
            if (validationError) {
              setRecheckError(validationError);
              return;
            }
            if (recheckCheckId && trimmedReason) {
              setRecheckError(null);
              requestRecheckMutation.mutate({
                checkId: recheckCheckId,
                checkTypes: [recheckCheckType],
                instructions: trimmedReason,
              });
            }
          }}
          onCancel={() => {
            setRecheckError(null);
            setIsRecheckDialogOpen(false);
          }}
        />

        {/* Final Approval Confirmation Dialog */}
        <ConfirmDialog
          isOpen={isConfirmFinalApproveOpen}
          title="Confirm Worker Approval & Platform Onboarding"
          description="You are about to approve worker verification and activate this worker on the live SevaNest platform roster."
          confirmLabel={finalApproveMutation.isPending ? 'Approving...' : 'Confirm Final Approval'}
          isLoading={finalApproveMutation.isPending}
          errorMessage={finalApprovalError}
          onConfirm={() => {
            if (finalApproveMutation.isPending) return;
            const trimmedNotes = finalApprovalNotes.trim();
            if (trimmedNotes.length > 1000) {
              setFinalApprovalError('Executive remarks cannot exceed 1000 characters.');
              return;
            }
            const targetWorkerId = (dossier?.workerId || dossier?.id || dossierId || '').trim();
            if (targetWorkerId) {
              setFinalApprovalError(null);
              finalApproveMutation.mutate({
                workerId: targetWorkerId,
                notes: trimmedNotes || 'All 6 KYC verification checks approved under standard protocol',
              });
            }
          }}
          onCancel={() => {
            if (finalApproveMutation.isPending) return;
            setIsConfirmFinalApproveOpen(false);
            setFinalApprovalError(null);
          }}
        >
          <div style={{ display: 'flex', flexDirection: 'column', gap: 'var(--space-3)' }}>
            <p style={{ margin: 0, fontSize: 'var(--font-size-sm)' }}>
              Are you sure you want to approve <strong>{dossier?.workerName}</strong> (Worker ID: <strong>{dossier?.workerId}</strong>)?
            </p>
            <p style={{ margin: 0, fontSize: 'var(--font-size-xs)', color: 'var(--color-text-secondary)' }}>
              {canActivateWorker
                ? 'This will submit final verification sign-off and activate the worker on the SevaNest platform commercial roster.'
                : 'This will submit final verification sign-off and mark the worker VERIFIED. Platform activation remains a separate lifecycle step.'}
            </p>
            <div
              data-testid="confirm-approval-remarks-summary"
              style={{
                padding: 'var(--space-3)',
                borderRadius: 'var(--radius-sm)',
                border: '1px solid var(--color-border)',
                backgroundColor: 'var(--color-bg-subtle)',
              }}
            >
              <span
                style={{
                  display: 'block',
                  fontSize: 'var(--font-size-xs)',
                  fontWeight: 600,
                  color: 'var(--color-text-secondary)',
                  marginBottom: '4px',
                }}
              >
                Executive Assessment Remarks to Submit:
              </span>
              <p
                style={{
                  margin: 0,
                  fontSize: 'var(--font-size-xs)',
                  color: finalApprovalNotes.trim() ? 'var(--color-text-primary)' : 'var(--color-text-secondary)',
                  fontStyle: finalApprovalNotes.trim() ? 'normal' : 'italic',
                  whiteSpace: 'pre-wrap',
                  wordBreak: 'break-word',
                }}
              >
                {finalApprovalNotes.trim() ||
                  'No custom remarks entered — default verification sign-off note will be recorded.'}
              </p>
            </div>
          </div>
        </ConfirmDialog>

        {/* Reject Application Confirmation Dialog */}
        <ConfirmDialog
          isOpen={isConfirmRejectApplicationOpen}
          title={`Reject Application: ${dossier?.workerName || 'Worker'}`}
          description="This will formally reject the entire domestic worker application at the platform level. The applicant will be notified with the selected reason and explanation remarks."
          confirmLabel={rejectApplicationMutation.isPending ? 'Rejecting Application...' : 'Confirm Reject Application'}
          isDestructive={true}
          requireRemarks={true}
          remarksPlaceholder="Enter mandatory rejection remarks / rationale (minimum 5 characters)..."
          validateRemarks={(val) => {
            const trimmed = val.trim();
            if (!trimmed) return null;
            if (trimmed.length < 5 && (trimmed.match(/\p{L}/gu) ?? []).length >= 3) {
              return null;
            }
            return validateDescriptiveRemarks(trimmed, 'Operational remarks');
          }}
          isLoading={rejectApplicationMutation.isPending}
          confirmDisabled={!isValidRejectApplicationCategory}
          onDisabledConfirmClick={() => {
            if (!isValidRejectApplicationCategory) {
              setRejectApplicationCategoryTouched(true);
            }
          }}
          errorMessage={rejectApplicationError}
          onConfirm={(remarks) => {
            if (!isValidRejectApplicationCategory) {
              setRejectApplicationCategoryTouched(true);
              setRejectApplicationError('Please select a rejection reason category.');
              return;
            }
            const finalRemarks = (remarks || rejectApplicationRemarks || '').trim();
            const remarksFormatError = finalRemarks
              ? validateDescriptiveRemarks(finalRemarks, 'Operational remarks')
              : null;
            if (remarksFormatError) {
              setRejectApplicationError(remarksFormatError);
              return;
            }
            if (!finalRemarks || finalRemarks.length < 5) {
              setRejectApplicationError('Mandatory remarks must be at least 5 characters explaining the rejection rationale.');
              return;
            }
            if (dossier?.workerId || dossierId) {
              setRejectApplicationError(null);
              rejectApplicationMutation.mutate({
                workerId: dossier?.workerId || dossierId,
                category: rejectApplicationCategory,
                remarks: finalRemarks,
              });
            }
          }}
          onCancel={() => {
            setIsConfirmRejectApplicationOpen(false);
            resetRejectApplicationState();
          }}
        >
          <div style={{ marginBottom: 'var(--space-2)' }}>
            <label
              htmlFor="reject-app-reason-category-select"
              style={{ display: 'block', fontSize: 'var(--font-size-xs)', fontWeight: 600, color: 'var(--color-text-muted)', marginBottom: '4px' }}
            >
              Rejection Reason Code / Category <RequiredIndicator />
            </label>
            <CustomSelect
              id="reject-app-reason-category-select"
              testId="reject-app-reason-category-select"
              ariaLabel="Rejection Reason Code / Category"
              placeholder="Select rejection reason"
              value={rejectApplicationCategory}
              onChange={(val) => {
                setRejectApplicationCategory(val as RejectionReasonCategory | '');
                setRejectApplicationCategoryTouched(true);
                if (rejectApplicationError) setRejectApplicationError(null);
              }}
              options={REJECTION_CATEGORIES.map((cat) => ({
                value: cat.key,
                label: `${cat.label} (${cat.key})`,
              }))}
              triggerStyle={{
                color: isValidRejectApplicationCategory
                  ? 'var(--color-text-primary, #0f172a)'
                  : 'var(--color-text-muted, #64748b)',
                borderColor:
                  rejectApplicationCategoryTouched && !isValidRejectApplicationCategory
                    ? 'var(--color-error, #dc2626)'
                    : undefined,
              }}
              width="100%"
            />
            {rejectApplicationCategoryTouched && !isValidRejectApplicationCategory && (
              <p
                id="reject-app-category-error"
                data-testid="reject-app-category-error"
                role="alert"
                style={{
                  margin: '4px 0 0 0',
                  fontSize: 'var(--font-size-xs)',
                  color: 'var(--color-status-danger-text, #b91c1c)',
                  lineHeight: 1.4,
                }}
              >
                Please select a rejection reason category.
              </p>
            )}
          </div>
        </ConfirmDialog>

        {/* Reopen Application Confirmation Dialog (Super Admin only) */}
        <ConfirmDialog
          isOpen={isConfirmReopenOpen}
          title="Reopen Application"
          description="Confirm reopening this rejected worker application so it returns to verification review. Existing rejection history and audit records will be preserved, and no checks or activation will be approved automatically."
          confirmLabel={reopenApplicationMutation.isPending ? 'Reopening Application...' : 'Confirm Reopen Application'}
          cancelLabel="Cancel"
          isDestructive={false}
          requireRemarks={true}
          remarksLabel="Reopening Reason"
          remarksPlaceholder="Enter mandatory reason for reopening this application (minimum 5 characters)..."
          validateRemarks={(val) => {
            const trimmed = val.trim();
            if (!trimmed) {
              return 'Reopening reason is required (cannot be empty or whitespace).';
            }
            if (trimmed.length < 5) {
              return 'Reopening reason must be at least 5 characters.';
            }
            return null;
          }}
          isLoading={reopenApplicationMutation.isPending}
          errorMessage={reopenApplicationError}
          onConfirm={(remarks) => {
            if (reopenApplicationMutation.isPending) return;
            const finalReason = (remarks || '').trim();
            if (!finalReason) {
              setReopenApplicationError('Reopening reason is required (cannot be empty or whitespace).');
              return;
            }
            if (finalReason.length < 5) {
              setReopenApplicationError('Reopening reason must be at least 5 characters.');
              return;
            }
            if (dossier?.workerId || dossierId) {
              setReopenApplicationError(null);
              reopenApplicationMutation.mutate({
                workerId: dossier?.workerId || dossierId,
                remarks: finalReason,
              });
            }
          }}
          onCancel={() => {
            if (reopenApplicationMutation.isPending) return;
            setIsConfirmReopenOpen(false);
            setReopenApplicationError(null);
          }}
        >
          {dossier && (
            <div
              data-testid="reopen-application-summary"
              style={{
                padding: 'var(--space-3)',
                backgroundColor: 'var(--color-bg-subtle, #f8fafc)',
                border: '1px solid var(--color-border)',
                borderRadius: 'var(--radius-md)',
                fontSize: 'var(--font-size-xs)',
                display: 'flex',
                flexDirection: 'column',
                gap: '6px',
              }}
            >
              <div style={{ display: 'grid', gridTemplateColumns: 'repeat(auto-fit, minmax(min(100%, 180px), 1fr))', gap: '6px 12px' }}>
                <div>
                  <span style={{ color: 'var(--color-text-muted)' }}>Worker Name: </span>
                  <strong style={{ color: 'var(--color-text-primary)' }}>{dossier.workerName || 'Unknown'}</strong>
                </div>
                <div>
                  <span style={{ color: 'var(--color-text-muted)' }}>Worker ID: </span>
                  <strong style={{ fontFamily: 'monospace', color: 'var(--color-text-primary)' }}>{dossier.workerId || dossierId}</strong>
                </div>
                <div>
                  <span style={{ color: 'var(--color-text-muted)' }}>Application ID: </span>
                  <strong style={{ fontFamily: 'monospace', color: 'var(--color-text-primary)' }}>{dossier.applicationId || dossier.id || 'N/A'}</strong>
                </div>
                <div>
                  <span style={{ color: 'var(--color-text-muted)' }}>Current Application Status: </span>
                  <strong style={{ color: '#b91c1c' }}>{dossier.applicationStatus === 'REJECTED' ? 'REJECTED' : dossier.status || 'REJECTED'}</strong>
                </div>
              </div>
              {originalRejectionSummary && (
                <div
                  data-testid="reopen-dialog-original-rejection"
                  style={{
                    marginTop: '4px',
                    paddingTop: '6px',
                    borderTop: '1px solid var(--color-border)',
                    color: 'var(--color-text-secondary)',
                    display: 'flex',
                    flexDirection: 'column',
                    gap: '2px',
                  }}
                >
                  <div>
                    <strong style={{ color: 'var(--color-text-primary)' }}>Original Rejection Reason: </strong>
                    {originalRejectionSummary.reasonCode || 'OPERATIONAL_REJECTION'}
                  </div>
                  {originalRejectionSummary.remarksText && (
                    <div>
                      <strong style={{ color: 'var(--color-text-primary)' }}>Original Remarks: </strong>
                      {originalRejectionSummary.remarksText}
                    </div>
                  )}
                </div>
              )}
            </div>
          )}
        </ConfirmDialog>
      </div>
    </div>
  );
};
