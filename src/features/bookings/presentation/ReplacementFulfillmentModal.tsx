/* global HTMLDivElement */
import React, { useRef, useState } from 'react';
import { useQuery, useMutation, useQueryClient } from '@tanstack/react-query';
import {
  X,
  RefreshCw,
  ShieldCheck,
  Star,
  MapPin,
  CheckCircle,
  AlertTriangle,
  UserCheck,
  XCircle,
  Calendar,
} from 'lucide-react';
import {
  BookingDetail,
  CandidateMatch,
  REPLACEMENT_REASONS,
  ReplacementDetail,
  ReplacementStatus,
} from '../domain/types';
import {
  normalizeBookingStatus,
  normalizeReplacementStatus,
  isReplacementCancelled,
  isReplacementTerminalStatus,
} from '../domain/replacementStatus';
import { ConflictError } from '../../../core/errors/DomainError';
import { bookingRepository } from '../data/bookingRepository';
import { CustomSelect } from '../../../components/common/CustomSelect';
import { RequiredIndicator } from '../../../components/common/RequiredIndicator';
import { useBodyScrollLock } from '../../../shared/hooks/useBodyScrollLock';
import { useDialogA11y } from '../../../shared/hooks/useDialogA11y';
import { MaskedPhoneText } from '../../../shared/components/MaskedPhoneText';
import { formatDateTimeIST } from '../../../shared/formatters/dateTime';
import { formatExperienceBadge } from '../../../shared/formatters/experience';


interface ReplacementFulfillmentModalProps {
  booking: BookingDetail | null;
  isOpen: boolean;
  onClose: () => void;
  onReplacementProcessed?: () => void;
}

export const ReplacementFulfillmentModal: React.FC<ReplacementFulfillmentModalProps> = ({
  booking,
  isOpen,
  onClose,
  onReplacementProcessed,
}) => {
  const queryClient = useQueryClient();
  const dialogRef = useRef<HTMLDivElement>(null);
  const [selectedCandidate, setSelectedCandidate] = useState<CandidateMatch | null>(null);

  // Global reference-counted modal scroll lock
  useBodyScrollLock(isOpen && Boolean(booking));
  useDialogA11y(dialogRef, {
    isOpen: isOpen && Boolean(booking),
    onClose,
  });
  const [remarks, setRemarks] = useState('');
  const [confirmedPolicy, setConfirmedPolicy] = useState(false);
  const [rejectRemarks, setRejectRemarks] = useState('');
  const [isRejecting, setIsRejecting] = useState(false);
  const [isSchedulingTrial, setIsSchedulingTrial] = useState(false);
  const [trialSlot, setTrialSlot] = useState('Morning (09:00 AM - 11:00 AM)');
  const [trialDate, setTrialDate] = useState('Upcoming Slot');
  const [trialDuration, setTrialDuration] = useState(2);
  const [trialNotes, setTrialNotes] = useState('');

  const [decisionMessage, setDecisionMessage] = useState('');
  const [actionError, setActionError] = useState<string | null>(null);
  const [mutationOverride, setMutationOverride] = useState<{
    requestKey: string;
    status: ReplacementStatus;
  } | null>(null);

  const rawReplacementId = booking?.replacement?.id;

  // Query authoritative replacement request state from backend when workstation opens
  const { data: authoritativeReplacement } = useQuery({
    queryKey: ['bookings', 'replacement-request', booking?.id, rawReplacementId],
    queryFn: async () => {
      if (!booking) return null;
      if (bookingRepository.getReplacementRequest) {
        return bookingRepository.getReplacementRequest(rawReplacementId, booking.id);
      }
      return null;
    },
    enabled: isOpen && Boolean(booking?.id),
    staleTime: 0,
  });

  const normalizedBookingStatus = normalizeBookingStatus(booking?.status);

  const effectiveReplacement: ReplacementDetail | undefined = (() => {
    if (!booking) return undefined;
    if (authoritativeReplacement) {
      return {
        ...(booking.replacement || {}),
        ...authoritativeReplacement,
        status: normalizeReplacementStatus(authoritativeReplacement.status) as ReplacementStatus,
        priorWorkerId:
          authoritativeReplacement.priorWorkerId ||
          booking.replacement?.priorWorkerId ||
          booking.assignedWorkerId ||
          '',
        priorWorkerName:
          (authoritativeReplacement.priorWorkerName && authoritativeReplacement.priorWorkerName !== 'Prior Worker'
            ? authoritativeReplacement.priorWorkerName
            : undefined) ||
          booking.replacement?.priorWorkerName ||
          booking.assignedWorkerName ||
          'Prior Worker',
      };
    }
    if (booking.replacement) {
      return {
        ...booking.replacement,
        status: normalizeReplacementStatus(booking.replacement.status || 'REQUESTED') as ReplacementStatus,
      };
    }
    if (normalizedBookingStatus === 'CANCELLED') {
      return {
        id: booking.id,
        bookingId: booking.id,
        status: 'CANCELLED',
        reasonCode: 'OTHER',
        reason: booking.cancelReason || 'Booking cancelled',
        notes: null,
        requestedAt: booking.createdAt || '',
        priorWorkerId: booking.assignedWorkerId || '',
        priorWorkerName: booking.assignedWorkerName || 'Prior Worker',
        currentWorkerId: booking.assignedWorkerId || '',
      };
    }
    if (normalizedBookingStatus === 'REPLACEMENT_REQUESTED') {
      return {
        id: booking.id,
        bookingId: booking.id,
        status: 'REQUESTED',
        reasonCode: 'OTHER',
        reason: 'Customer requested replacement',
        notes: null,
        requestedAt: booking.createdAt || '',
        priorWorkerId: booking.assignedWorkerId || '',
        priorWorkerName: booking.assignedWorkerName || 'Prior Worker',
        currentWorkerId: booking.assignedWorkerId || '',
      };
    }
    return undefined;
  })();

  const replacementId = effectiveReplacement?.id || booking?.id || '';
  const requestKey = `${booking?.id || ''}:${replacementId}`;

  // Reset transient workstation inputs and status overrides whenever modal opens or target request changes
  React.useEffect(() => {
    setSelectedCandidate(null);
    setRemarks('');
    setConfirmedPolicy(false);
    setRejectRemarks('');
    setIsRejecting(false);
    setIsSchedulingTrial(false);
    setDecisionMessage('');
    setActionError(null);
    setMutationOverride(null);
  }, [isOpen, requestKey]);

  const overrideStatus =
    mutationOverride && mutationOverride.requestKey === requestKey
      ? mutationOverride.status
      : undefined;

  const currentStatus = normalizeReplacementStatus(
    overrideStatus ||
      authoritativeReplacement?.status ||
      effectiveReplacement?.status ||
      'REQUESTED'
  );

  const isCancelled = isReplacementCancelled(
    booking,
    overrideStatus
      ? { status: overrideStatus }
      : authoritativeReplacement || effectiveReplacement
  );
  const isRejected = !isCancelled && currentStatus === 'REJECTED';
  const isFulfilled = !isCancelled && currentStatus === 'COMPLETED';
  const isApprovedStage = !isCancelled && currentStatus === 'APPROVED';
  const isPendingReview = !isCancelled && !isApprovedStage && !isFulfilled && !isRejected;
  const isTerminal = isCancelled || isReplacementTerminalStatus(currentStatus);

  // Re-verify authoritative backend status immediately prior to executing any mutation
  const assertCanMutate = async (
    allowedStatuses: ReplacementStatus[],
    actionLabel: string
  ): Promise<void> => {
    if (!booking || isCancelled || isTerminal || !allowedStatuses.includes(currentStatus as ReplacementStatus)) {
      throw new ConflictError(
        `Cannot ${actionLabel}: replacement request is ${isCancelled ? 'cancelled' : currentStatus.toLowerCase()}.`
      );
    }
    if (bookingRepository.getReplacementRequest) {
      const latest = await bookingRepository.getReplacementRequest(
        effectiveReplacement?.id,
        booking.id
      );
      const latestStatus = normalizeReplacementStatus(latest?.status);
      if (
        latestStatus &&
        (latestStatus === 'CANCELLED' ||
          isReplacementTerminalStatus(latestStatus) ||
          !allowedStatuses.includes(latestStatus as ReplacementStatus))
      ) {
        setMutationOverride({ requestKey, status: latestStatus as ReplacementStatus });
        queryClient.invalidateQueries({ queryKey: ['bookings'] });
        throw new ConflictError(
          `Cannot ${actionLabel}: replacement request is ${latestStatus.toLowerCase()}.`
        );
      }
    }
  };

  // Query candidate matches only when request is in an active, non-terminal review/approved stage
  const { data: candidates, isLoading: isCandidatesLoading } = useQuery({
    queryKey: ['bookings', 'replacement-candidates', replacementId],
    queryFn: async () => {
      if (!replacementId || isCancelled || isTerminal) return [];
      if (bookingRepository.getReplacementCandidates) {
        return bookingRepository.getReplacementCandidates(replacementId);
      }
      return bookingRepository.getCandidateSuggestions(booking?.id || '');
    },
    enabled: !!booking && isOpen && !isTerminal && (isApprovedStage || isPendingReview),
  });

  // Approve eligibility mutation (REQUESTED -> APPROVED)
  const approveMutation = useMutation({
    mutationFn: async () => {
      await assertCanMutate(['REQUESTED'], 'approve replacement request');
      if (!booking) return;
      setActionError(null);
      if (bookingRepository.approveReplacement) {
        const approvalRemarks = remarks.trim() || 'Replacement eligibility verified and approved by Operations Admin';
        if (decisionMessage.trim()) {
          await bookingRepository.approveReplacement(
            replacementId,
            approvalRemarks,
            decisionMessage.trim()
          );
        } else {
          await bookingRepository.approveReplacement(
            replacementId,
            approvalRemarks
          );
        }
      }
    },
    onSuccess: () => {
      queryClient.invalidateQueries({ queryKey: ['bookings'] });
      setMutationOverride({ requestKey, status: 'APPROVED' });
      if (booking && booking.replacement) {
        booking.replacement.status = 'APPROVED';
      }
    },
    onError: (err: unknown) => {
      setActionError(err instanceof Error ? err.message : 'Unable to approve replacement request.');
    },
  });

  // Reject replacement mutation (REQUESTED -> REJECTED, reverts booking to ACTIVE)
  const rejectMutation = useMutation({
    mutationFn: async () => {
      await assertCanMutate(['REQUESTED'], 'reject replacement request');
      if (!booking || !rejectRemarks.trim()) return;
      setActionError(null);
      if (bookingRepository.rejectReplacement) {
        if (decisionMessage.trim()) {
          await bookingRepository.rejectReplacement(
            replacementId,
            rejectRemarks.trim(),
            decisionMessage.trim()
          );
        } else {
          await bookingRepository.rejectReplacement(
            replacementId,
            rejectRemarks.trim()
          );
        }
      }
    },
    onSuccess: () => {
      queryClient.invalidateQueries({ queryKey: ['bookings'] });
      setMutationOverride({ requestKey, status: 'REJECTED' });
      if (booking && booking.replacement) {
        booking.replacement.status = 'REJECTED';
      }
      if (onReplacementProcessed) onReplacementProcessed();
      onClose();
    },
    onError: (err: unknown) => {
      setActionError(err instanceof Error ? err.message : 'Unable to reject replacement request.');
    },
  });

  // Schedule Replacement Trial mutation
  const scheduleTrialMutation = useMutation({
    mutationFn: async () => {
      await assertCanMutate(['APPROVED'], 'schedule replacement trial');
      if (!booking || !selectedCandidate) return;
      setActionError(null);
      await bookingRepository.scheduleTrial(booking.id, selectedCandidate.workerId, {
        scheduledDate: trialDate,
        timeSlot: trialSlot,
        durationHours: trialDuration,
        customerAddress: `${booking.customerLocality} Residential Address`,
        contactPerson: booking.customerName,
        contactPhone: booking.customerPhoneMasked,
        trialFeeAmount: 0,
        notes: trialNotes || 'Replacement candidate trial coordinated with customer',
      });
    },
    onSuccess: () => {
      queryClient.invalidateQueries({ queryKey: ['bookings'] });
      if (onReplacementProcessed) onReplacementProcessed();
      onClose();
    },
    onError: (err: unknown) => {
      setActionError(err instanceof Error ? err.message : 'Unable to schedule replacement trial.');
    },
  });

  // Assign candidate worker mutation
  const assignMutation = useMutation({
    mutationFn: async () => {
      await assertCanMutate(['APPROVED'], 'assign replacement worker');
      if (!booking || !selectedCandidate) return;
      setActionError(null);
      if (bookingRepository.selectReplacementWorker) {
        await bookingRepository.selectReplacementWorker(
          replacementId,
          selectedCandidate.workerId
        );
      } else {
        await bookingRepository.processReplacement(
          booking.id,
          selectedCandidate.workerId,
          remarks || 'Replacement fulfilled under active coverage guarantee plan.'
        );
      }
    },
    onSuccess: () => {
      queryClient.invalidateQueries({ queryKey: ['bookings'] });
      setMutationOverride({ requestKey, status: 'COMPLETED' });
      if (booking && booking.replacement) {
        booking.replacement.status = 'COMPLETED';
        booking.replacement.replacementWorkerId = selectedCandidate?.workerId;
        booking.replacement.replacementWorkerName = selectedCandidate?.workerName;
      }
      if (onReplacementProcessed) onReplacementProcessed();
      onClose();
    },
    onError: (err: unknown) => {
      setActionError(err instanceof Error ? err.message : 'Unable to assign replacement worker.');
    },
  });

  const handleOpenReject = () => {
    if (isCancelled || isTerminal || !isPendingReview) return;
    setActionError(null);
    setIsRejecting(true);
  };

  const handleApproveDecision = () => {
    if (isCancelled || isTerminal || !isPendingReview || approveMutation.isPending) return;
    approveMutation.mutate();
  };

  const handleConfirmRejection = () => {
    if (isCancelled || isTerminal || !isPendingReview || !rejectRemarks.trim() || rejectMutation.isPending) return;
    rejectMutation.mutate();
  };

  const handleScheduleTrial = () => {
    if (isCancelled || isTerminal || !isApprovedStage || !selectedCandidate || !confirmedPolicy || scheduleTrialMutation.isPending) return;
    scheduleTrialMutation.mutate();
  };

  const handleAssignWorker = () => {
    if (isCancelled || isTerminal || !isApprovedStage || !selectedCandidate || !confirmedPolicy || assignMutation.isPending) return;
    assignMutation.mutate();
  };

  if (!isOpen || !booking || !effectiveReplacement) return null;

  return (
    <div
      className="modal-backdrop"
      style={{
        position: 'fixed',
        inset: 0,
        backgroundColor: 'rgba(15, 23, 42, 0.65)',
        display: 'flex',
        alignItems: 'center',
        justifyContent: 'center',
        zIndex: 1000,
        padding: 'var(--space-4)',
        backdropFilter: 'blur(3px)',
        overscrollBehavior: 'contain',
      }}
      role="dialog"
      aria-modal="true"
      aria-labelledby="replacement-modal-title"
    >
      <div
        ref={dialogRef}
        className="modal-content"
        style={{
          backgroundColor: 'var(--color-surface)',
          borderRadius: 'var(--radius-xl)',
          maxWidth: '850px',
          width: '100%',
          maxHeight: '90vh',
          display: 'flex',
          flexDirection: 'column',
          boxShadow: 'var(--shadow-xl)',
          overflow: 'hidden',
          overscrollBehavior: 'contain',
        }}
      >
        {/* Header */}
        <div
          className="modal-header-container"
          style={{
            padding: 'var(--space-4) var(--space-6)',
            borderBottom: '1px solid var(--color-border)',
            backgroundColor: 'var(--color-bg-subtle)',
          }}
        >
          <div className="modal-header-content">
            <div style={{ display: 'flex', alignItems: 'center', gap: 'var(--space-2)', flexWrap: 'wrap' }}>
              <h2
                id="replacement-modal-title"
                style={{ fontSize: 'var(--font-size-lg)', fontWeight: 800, color: 'var(--color-text-primary)', margin: 0, wordBreak: 'break-word' }}
              >
                Replacement Request Workstation
              </h2>
              <span
                style={{
                  padding: '2px 8px',
                  borderRadius: 'var(--radius-full)',
                  backgroundColor:
                    isApprovedStage
                      ? 'var(--color-status-info-bg)'
                      : isFulfilled
                      ? 'var(--color-status-success-bg)'
                      : isRejected || isCancelled
                      ? 'var(--color-status-danger-bg)'
                      : 'var(--color-status-warning-bg)',
                  border: `1px solid ${
                    isApprovedStage
                      ? 'var(--color-status-info-border)'
                      : isFulfilled
                      ? 'var(--color-status-success-border)'
                      : isRejected || isCancelled
                      ? 'var(--color-status-danger-border)'
                      : 'var(--color-status-warning-border)'
                  }`,
                  color:
                    isApprovedStage
                      ? 'var(--color-status-info-text)'
                      : isFulfilled
                      ? 'var(--color-status-success-text)'
                      : isRejected || isCancelled
                      ? 'var(--color-status-danger-text)'
                      : 'var(--color-status-warning-text)',
                  fontSize: 'var(--font-size-xs)',
                  fontWeight: 700,
                }}
              >
                {isCancelled
                  ? 'Cancelled'
                  : isApprovedStage
                  ? 'Eligibility Approved • Rematch Pending'
                  : isFulfilled
                  ? 'Replacement Fulfilled'
                  : isRejected
                  ? 'Request Rejected'
                  : 'Replacement Review'}
              </span>
            </div>
            <p style={{ fontSize: 'var(--font-size-xs)', color: 'var(--color-text-secondary)', margin: '2px 0 0', wordBreak: 'break-word', display: 'flex', alignItems: 'center', gap: '4px', flexWrap: 'wrap' }}>
              <span>Booking: <strong>{booking.id}</strong> • Customer: <strong>{booking.customerName}</strong> ({booking.customerLocality} •</span>
              <MaskedPhoneText
                phone={booking.customerPhoneMasked}
                entityId={booking.customerId}
                entityType="customer"
              />
              <span>)</span>
            </p>
          </div>
          <button
            onClick={onClose}
            className="modal-close-btn"
            type="button"
            aria-label="Close replacement modal"
            title="Close replacement modal"
          >
            <X size={18} />
          </button>
        </div>

        {/* Modal Body */}
        <div
          className="modal-scrollable-body"
          style={{
            padding: 'var(--space-6)',
            overflowY: 'auto',
            flex: 1,
            minHeight: 0,
            display: 'flex',
            flexDirection: 'column',
            gap: 'var(--space-4)',
            overscrollBehavior: 'contain',
          }}
        >
          {/* Replacement Case Info Card */}
          <div
            style={{
              padding: 'var(--space-4)',
              backgroundColor: '#fffbeb',
              borderRadius: 'var(--radius-lg)',
              border: '1px solid var(--color-warning-dark)',
              display: 'flex',
              flexDirection: 'column',
              gap: 'var(--space-2)',
              fontSize: 'var(--font-size-xs)',
            }}
          >
            <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center' }}>
              <strong style={{ color: 'var(--color-warning-dark)', fontSize: 'var(--font-size-sm)', display: 'flex', alignItems: 'center', gap: '4px' }}>
                <RefreshCw size={14} /> Replacement Dispute & Coverage Breakdown
              </strong>
              {effectiveReplacement.coveragePlanName ? (
                <span style={{ color: 'var(--color-status-success-text)', fontWeight: 700 }}>
                  ✓ {effectiveReplacement.coveragePlanName}
                </span>
              ) : effectiveReplacement.id ? (
                <span style={{ color: 'var(--color-text-secondary)', fontFamily: 'monospace', fontWeight: 600 }}>
                  Case Ref: {effectiveReplacement.id}
                </span>
              ) : null}
            </div>
            <div style={{ display: 'grid', gridTemplateColumns: 'repeat(auto-fit, minmax(min(100%, 220px), 1fr))', gap: 'var(--space-2)', marginTop: '4px' }}>
              <div>
                <strong>Prior Domestic Worker:</strong> {effectiveReplacement.priorWorkerName || effectiveReplacement.priorWorkerId || 'Unassigned'} {effectiveReplacement.priorWorkerId ? `(${effectiveReplacement.priorWorkerId})` : ''}
              </div>
              <div>
                <strong>Request Date:</strong>{' '}
                <span data-testid="replacement-request-date">
                  {formatDateTimeIST(effectiveReplacement.createdAt || effectiveReplacement.requestedAt || booking.createdAt)}
                </span>
              </div>
              <div>
                <strong>Reason Category:</strong> {(effectiveReplacement.reasonCode && REPLACEMENT_REASONS[effectiveReplacement.reasonCode]) || effectiveReplacement.reasonCode || effectiveReplacement.reasonCategory || 'Dispute'}
              </div>
              <div style={{ display: 'flex', alignItems: 'center', gap: '4px' }}>
                <strong>Customer Contact:</strong>
                <MaskedPhoneText
                  phone={booking.customerPhoneMasked}
                  entityId={booking.customerId}
                  entityType="customer"
                />
              </div>
              {effectiveReplacement.neededFrom && (
                <div>
                  <strong>Needed From:</strong> {effectiveReplacement.neededFrom}
                </div>
              )}
            </div>
            {(effectiveReplacement.reason || effectiveReplacement.customerExplanation) && (
              <div style={{ marginTop: '2px' }}>
                <strong>Customer Stated Reason:</strong> {effectiveReplacement.reason || effectiveReplacement.customerExplanation}
              </div>
            )}
            {effectiveReplacement.notes && (
              <div style={{ marginTop: '2px', padding: '6px 10px', backgroundColor: '#ffffff', borderRadius: 'var(--radius-md)', border: '1px solid #fde68a' }}>
                <strong>Customer Notes:</strong> {effectiveReplacement.notes}
              </div>
            )}
          </div>

          {actionError && (
            <div
              role="alert"
              style={{
                padding: 'var(--space-3)',
                borderRadius: 'var(--radius-md)',
                border: '1px solid #fca5a5',
                backgroundColor: '#fef2f2',
                color: '#b91c1c',
                fontSize: 'var(--font-size-xs)',
                fontWeight: 600,
              }}
            >
              {actionError}
            </div>
          )}

          {/* STAGE 1: Pending Review (Accept / Reject) */}
          {isPendingReview && (
            <div
              style={{
                padding: 'var(--space-4)',
                borderRadius: 'var(--radius-lg)',
                border: '1px solid var(--color-border)',
                backgroundColor: 'var(--color-bg-subtle)',
                display: 'flex',
                flexDirection: 'column',
                gap: 'var(--space-3)',
              }}
            >
              <div style={{ display: 'flex', alignItems: 'center', gap: 'var(--space-2)' }}>
                <AlertTriangle size={18} color="#d97706" />
                <h3 style={{ fontSize: 'var(--font-size-sm)', fontWeight: 700, color: 'var(--color-navy)', margin: 0 }}>
                  Step 1: Review & Decide Replacement Eligibility
                </h3>
              </div>
              <p style={{ fontSize: 'var(--font-size-xs)', color: 'var(--color-text-secondary)', margin: 0 }}>
                Operations Admin must review eligibility according to placement terms. Approving the request enables verified worker selection. Rejecting closes the replacement request.
              </p>

              {!isRejecting ? (
                <div style={{ display: 'flex', flexDirection: 'column', gap: 'var(--space-3)', marginTop: 'var(--space-2)' }}>
                  <div>
                    <label style={{ display: 'block', fontSize: '11px', fontWeight: 600, color: 'var(--color-text-secondary)', marginBottom: '4px' }}>
                      Internal Staff Remarks (Optional, max 1000 chars):
                    </label>
                    <input
                      type="text"
                      maxLength={1000}
                      placeholder="e.g. Verified policy eligibility and customer engagement timeline"
                      value={remarks}
                      onChange={(e) => setRemarks(e.target.value)}
                      style={{
                        width: '100%',
                        padding: '6px 10px',
                        borderRadius: 'var(--radius-md)',
                        border: '1px solid var(--color-border)',
                        fontSize: 'var(--font-size-xs)',
                      }}
                    />
                  </div>

                  <div>
                    <label style={{ display: 'block', fontSize: '11px', fontWeight: 600, color: 'var(--color-text-secondary)', marginBottom: '4px' }}>
                      Customer-Facing Decision Message (Optional, max 1000 chars):
                    </label>
                    <input
                      type="text"
                      maxLength={1000}
                      placeholder="Message visible to the customer explaining the approval outcome"
                      value={decisionMessage}
                      onChange={(e) => setDecisionMessage(e.target.value)}
                      style={{
                        width: '100%',
                        padding: '6px 10px',
                        borderRadius: 'var(--radius-md)',
                        border: '1px solid var(--color-border)',
                        fontSize: 'var(--font-size-xs)',
                      }}
                    />
                  </div>

                  <div style={{ display: 'flex', gap: 'var(--space-3)', justifyContent: 'flex-end', marginTop: 'var(--space-1)' }}>
                    <button
                      onClick={handleOpenReject}
                      style={{
                        padding: '6px 12px',
                        borderRadius: 'var(--radius-md)',
                        border: '1px solid var(--color-error-dark)',
                        backgroundColor: 'var(--color-error-bg)',
                        color: 'var(--color-error-dark)',
                        fontSize: 'var(--font-size-xs)',
                        fontWeight: 600,
                        cursor: 'pointer',
                        display: 'inline-flex',
                        alignItems: 'center',
                        gap: '4px',
                      }}
                    >
                      <XCircle size={14} /> Reject Request
                    </button>

                    <button
                      disabled={approveMutation.isPending}
                      onClick={handleApproveDecision}
                      style={{
                        padding: '6px 16px',
                        borderRadius: 'var(--radius-md)',
                        border: 'none',
                        backgroundColor: 'var(--color-primary)',
                        color: '#ffffff',
                        fontSize: 'var(--font-size-xs)',
                        fontWeight: 700,
                        cursor: approveMutation.isPending ? 'not-allowed' : 'pointer',
                        display: 'inline-flex',
                        alignItems: 'center',
                        gap: '6px',
                      }}
                    >
                      <UserCheck size={14} />
                      {approveMutation.isPending ? 'Approving...' : 'Accept & Proceed to Rematch'}
                    </button>
                  </div>
                </div>
              ) : (
                <div
                  style={{
                    padding: 'var(--space-3)',
                    borderRadius: 'var(--radius-md)',
                    border: '1px solid var(--color-error-dark)',
                    backgroundColor: '#fef2f2',
                    display: 'flex',
                    flexDirection: 'column',
                    gap: 'var(--space-2)',
                  }}
                >
                  <strong style={{ color: 'var(--color-error-dark)', fontSize: 'var(--font-size-xs)' }}>
                    Reject Replacement Request Remarks (max 1000 chars) <RequiredIndicator />
                  </strong>
                  <textarea
                    rows={2}
                    maxLength={1000}
                    placeholder="Provide specific justification for rejection under replacement policy..."
                    value={rejectRemarks}
                    onChange={(e) => setRejectRemarks(e.target.value)}
                    style={{
                      width: '100%',
                      padding: 'var(--space-2)',
                      borderRadius: 'var(--radius-md)',
                      border: '1px solid var(--color-border)',
                      fontSize: 'var(--font-size-xs)',
                      fontFamily: 'inherit',
                    }}
                  />
                  <div>
                    <label style={{ display: 'block', fontSize: '11px', fontWeight: 600, color: 'var(--color-text-secondary)', marginBottom: '4px' }}>
                      Customer-Facing Rejection Explanation (Optional, max 1000 chars):
                    </label>
                    <input
                      type="text"
                      maxLength={1000}
                      placeholder="Explanation visible to the customer regarding the rejection"
                      value={decisionMessage}
                      onChange={(e) => setDecisionMessage(e.target.value)}
                      style={{
                        width: '100%',
                        padding: '6px 10px',
                        borderRadius: 'var(--radius-md)',
                        border: '1px solid var(--color-border)',
                        fontSize: 'var(--font-size-xs)',
                      }}
                    />
                  </div>
                  <div style={{ display: 'flex', gap: 'var(--space-2)', justifyContent: 'flex-end' }}>
                    <button
                      onClick={() => setIsRejecting(false)}
                      style={{
                        padding: '4px 10px',
                        borderRadius: 'var(--radius-md)',
                        border: '1px solid var(--color-border)',
                        backgroundColor: '#fff',
                        fontSize: '11px',
                        cursor: 'pointer',
                      }}
                    >
                      Cancel
                    </button>
                    <button
                      disabled={!rejectRemarks.trim() || rejectMutation.isPending}
                      onClick={handleConfirmRejection}
                      style={{
                        padding: '4px 12px',
                        borderRadius: 'var(--radius-md)',
                        border: 'none',
                        backgroundColor: !rejectRemarks.trim() ? '#94a3b8' : 'var(--color-error-dark)',
                        color: '#fff',
                        fontSize: '11px',
                        fontWeight: 700,
                        cursor: !rejectRemarks.trim() || rejectMutation.isPending ? 'not-allowed' : 'pointer',
                      }}
                    >
                      {rejectMutation.isPending ? 'Rejecting...' : 'Confirm Rejection'}
                    </button>
                  </div>
                </div>
              )}
            </div>
          )}

          {/* STAGE 2: Candidate Matching & Worker Selection (When Approved) */}
          {isApprovedStage && !isCancelled && (
            <div>
              <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', marginBottom: 'var(--space-2)' }}>
                <h3 style={{ fontSize: 'var(--font-size-sm)', fontWeight: 700, color: 'var(--color-text-primary)', margin: 0 }}>
                  Step 2: Select & Assign Verified Replacement Worker:
                </h3>
                <span style={{ fontSize: '11px', color: 'var(--color-status-success-text)', fontWeight: 600 }}>
                  ● Only fully verified & eligible workers displayed
                </span>
              </div>

              {isCandidatesLoading ? (
                <div style={{ padding: 'var(--space-4)', textAlign: 'center', color: 'var(--color-text-secondary)', fontSize: 'var(--font-size-xs)' }}>
                  Loading eligible replacement workers from backend...
                </div>
              ) : !candidates || candidates.length === 0 ? (
                <div style={{ padding: 'var(--space-4)', textAlign: 'center', color: 'var(--color-text-secondary)', fontSize: 'var(--font-size-xs)', backgroundColor: 'var(--color-bg-subtle)', borderRadius: 'var(--radius-md)' }}>
                  No eligible replacement candidates currently available for this category and locality.
                </div>
              ) : (
                <div style={{ display: 'grid', gridTemplateColumns: 'repeat(auto-fill, minmax(min(100%, 240px), 1fr))', gap: 'var(--space-3)' }}>
                  {candidates.map((cand) => {
                    const isSelected = selectedCandidate?.workerId === cand.workerId;
                    return (
                      <div
                        key={cand.workerId}
                        onClick={() => setSelectedCandidate(cand)}
                        style={{
                          padding: 'var(--space-3)',
                          borderRadius: 'var(--radius-lg)',
                          border: isSelected ? '2px solid var(--color-brand-600)' : '1px solid var(--color-border)',
                          backgroundColor: isSelected ? 'var(--color-brand-50)' : 'var(--color-surface)',
                          cursor: 'pointer',
                          transition: 'all 0.15s ease',
                        }}
                      >
                        <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'flex-start' }}>
                          <div>
                            <div style={{ fontWeight: 700, fontSize: 'var(--font-size-sm)', color: 'var(--color-text-primary)' }}>
                              {cand.workerName}
                            </div>
                            <div style={{ fontSize: 'var(--font-size-xs)', color: 'var(--color-brand-600)', fontFamily: 'monospace' }}>
                              {cand.workerId}
                            </div>
                          </div>
                          <span title="Fully Verified Candidate">
                            <ShieldCheck size={16} color="var(--color-status-success-text)" />
                          </span>
                        </div>

                        <div style={{ marginTop: 'var(--space-2)', fontSize: 'var(--font-size-xs)', color: 'var(--color-text-secondary)', display: 'flex', flexDirection: 'column', gap: '2px' }}>
                          <div style={{ display: 'flex', alignItems: 'center', gap: '4px' }}>
                            {cand.ratingAverage !== undefined && cand.ratingAverage !== null && (
                              <span style={{ display: 'inline-flex', alignItems: 'center', gap: '2px', color: '#b45309' }}>
                                <Star size={12} fill="#eab308" color="#eab308" />
                                <strong>{cand.ratingAverage.toFixed(1)}</strong> •
                              </span>
                            )}
                            <span>
                              {formatExperienceBadge(cand)}
                            </span>
                          </div>
                          {cand.locality && (
                            <div style={{ display: 'flex', alignItems: 'center', gap: '4px' }}>
                              <MapPin size={12} /> {cand.locality}
                            </div>
                          )}
                          {cand.engagementPreference && (
                            <div style={{ fontSize: '11px', color: 'var(--color-text-secondary)' }}>
                              Preference: {cand.engagementPreference.replace(/_/g, ' ')}
                            </div>
                          )}
                          {cand.languages && cand.languages.length > 0 && (
                            <div style={{ fontSize: '11px', color: 'var(--color-text-tertiary)' }}>
                              Languages: {cand.languages.join(', ')}
                            </div>
                          )}
                        </div>

                        <div style={{ marginTop: 'var(--space-2)', paddingTop: 'var(--space-2)', borderTop: '1px solid var(--color-border)', display: 'flex', justifyContent: 'flex-end' }}>
                          <span style={{ fontSize: 'var(--font-size-xs)', fontWeight: 700, color: isSelected ? 'var(--color-brand-700)' : 'var(--color-text-tertiary)', display: 'flex', alignItems: 'center', gap: '2px' }}>
                            {isSelected && <CheckCircle size={14} color="var(--color-brand-600)" />}
                            {isSelected ? 'Selected for Assignment' : 'Select'}
                          </span>
                        </div>
                      </div>
                    );
                  })}
                </div>
              )}

              {/* Optional Replacement Trial Coordination */}
              {isSchedulingTrial && selectedCandidate && (
                <div style={{ marginTop: 'var(--space-3)', padding: 'var(--space-4)', backgroundColor: '#eff6ff', borderRadius: 'var(--radius-lg)', border: '1px solid #bfdbfe', display: 'flex', flexDirection: 'column', gap: 'var(--space-3)' }}>
                  <div style={{ display: 'flex', alignItems: 'center', gap: 'var(--space-2)' }}>
                    <Calendar size={16} color="var(--color-brand-600)" />
                    <strong style={{ fontSize: 'var(--font-size-xs)', color: 'var(--color-brand-700)' }}>
                      Schedule Replacement Trial for {selectedCandidate.workerName}
                    </strong>
                  </div>

                  <div style={{ display: 'grid', gridTemplateColumns: 'repeat(auto-fit, minmax(200px, 1fr))', gap: 'var(--space-2)' }}>
                    <div>
                      <label style={{ display: 'block', fontSize: '11px', fontWeight: 600, color: 'var(--color-text-secondary)', marginBottom: '2px' }}>
                        Trial Date / Timing:
                      </label>
                      <input
                        type="text"
                        value={trialDate}
                        onChange={(e) => setTrialDate(e.target.value)}
                        placeholder="e.g. 2026-10-15 or Tomorrow Morning"
                        style={{ width: '100%', padding: '6px 8px', borderRadius: 'var(--radius-md)', border: '1px solid var(--color-border)', fontSize: 'var(--font-size-xs)' }}
                      />
                    </div>

                    <div>
                      <label style={{ display: 'block', fontSize: '11px', fontWeight: 600, color: 'var(--color-text-secondary)', marginBottom: '2px' }}>
                        Time Slot:
                      </label>
                      <CustomSelect
                        value={trialSlot}
                        onChange={(val) => setTrialSlot(val)}
                        options={[
                          { value: 'Morning (09:00 AM - 11:00 AM)', label: 'Morning (09:00 AM - 11:00 AM)' },
                          { value: 'Afternoon (01:00 PM - 03:00 PM)', label: 'Afternoon (01:00 PM - 03:00 PM)' },
                          { value: 'Evening (05:00 PM - 07:00 PM)', label: 'Evening (05:00 PM - 07:00 PM)' },
                        ]}
                        ariaLabel="Trial time slot"
                        width="100%"
                      />
                    </div>

                    <div>
                      <label style={{ display: 'block', fontSize: '11px', fontWeight: 600, color: 'var(--color-text-secondary)', marginBottom: '2px' }}>
                        Duration (Hours):
                      </label>
                      <input
                        type="number"
                        min={1}
                        max={8}
                        value={trialDuration}
                        onChange={(e) => setTrialDuration(Number(e.target.value))}
                        style={{ width: '100%', padding: '6px 8px', borderRadius: 'var(--radius-md)', border: '1px solid var(--color-border)', fontSize: 'var(--font-size-xs)' }}
                      />
                    </div>
                  </div>

                  <div>
                    <label style={{ display: 'block', fontSize: '11px', fontWeight: 600, color: 'var(--color-text-secondary)', marginBottom: '2px' }}>
                      Operational Trial Notes:
                    </label>
                    <input
                      type="text"
                      value={trialNotes}
                      onChange={(e) => setTrialNotes(e.target.value)}
                      placeholder="Special instructions or trial agenda for replacement candidate..."
                      style={{ width: '100%', padding: '6px 8px', borderRadius: 'var(--radius-md)', border: '1px solid var(--color-border)', fontSize: 'var(--font-size-xs)' }}
                    />
                  </div>
                </div>
              )}

              {/* Assignment Confirmation Checkbox */}
              <div style={{ marginTop: 'var(--space-4)', padding: 'var(--space-3)', backgroundColor: 'var(--color-bg-subtle)', borderRadius: 'var(--radius-md)', border: '1px solid var(--color-border)' }}>
                <label style={{ display: 'flex', alignItems: 'flex-start', gap: 'var(--space-2)', fontSize: 'var(--font-size-xs)', color: 'var(--color-text-primary)', cursor: 'pointer' }}>
                  <input
                    type="checkbox"
                    checked={confirmedPolicy}
                    onChange={(e) => setConfirmedPolicy(e.target.checked)}
                    style={{ marginTop: '2px' }}
                  />
                  <span>
                    I confirm that this replacement complies with SevaNest Replacement Policy, archives the prior worker engagement history, and transfers active service allocations.
                  </span>
                </label>
              </div>
            </div>
          )}

          {/* Completed / Fulfilled View */}
          {isFulfilled && (
            <div style={{ padding: 'var(--space-4)', backgroundColor: '#f0fdf4', border: '1px solid #86efac', borderRadius: 'var(--radius-lg)' }}>
              <div style={{ display: 'flex', alignItems: 'center', gap: 'var(--space-2)', color: '#15803d', fontWeight: 700, fontSize: 'var(--font-size-sm)' }}>
                <CheckCircle size={18} /> Replacement Fulfilled & Synchronized
              </div>
              <p style={{ fontSize: 'var(--font-size-xs)', color: '#166534', marginTop: '4px', marginBottom: 0 }}>
                A replacement worker has been assigned to this booking. Service has resumed and the prior worker record has been archived in the replacement chain.
              </p>
            </div>
          )}

          {/* Cancelled View (Read-only) */}
          {isCancelled && (
            <div style={{ padding: 'var(--space-4)', backgroundColor: '#fef2f2', border: '1px solid #fca5a5', borderRadius: 'var(--radius-lg)' }}>
              <div style={{ display: 'flex', alignItems: 'center', gap: 'var(--space-2)', color: '#b91c1c', fontWeight: 700, fontSize: 'var(--font-size-sm)' }}>
                <XCircle size={18} /> Replacement Request Cancelled
              </div>
              <p style={{ fontSize: 'var(--font-size-xs)', color: '#991b1b', marginTop: '4px', marginBottom: 0 }}>
                This replacement request is cancelled and opened in read-only mode. Rejection and rematching actions are disabled.
              </p>
            </div>
          )}

          {/* Rejected View */}
          {isRejected && !isCancelled && (
            <div style={{ padding: 'var(--space-4)', backgroundColor: '#fef2f2', border: '1px solid #fca5a5', borderRadius: 'var(--radius-lg)' }}>
              <div style={{ display: 'flex', alignItems: 'center', gap: 'var(--space-2)', color: '#b91c1c', fontWeight: 700, fontSize: 'var(--font-size-sm)' }}>
                <XCircle size={18} /> Replacement Request Rejected
              </div>
              <p style={{ fontSize: 'var(--font-size-xs)', color: '#991b1b', marginTop: '4px', marginBottom: 0 }}>
                This request was rejected under replacement policy terms. The customer engagement has returned to Active service with the existing assigned domestic worker.
              </p>
            </div>
          )}
        </div>

        {/* Footer */}
        <div
          style={{
            padding: 'var(--space-4) var(--space-6)',
            borderTop: '1px solid var(--color-border)',
            display: 'flex',
            justifyContent: 'space-between',
            alignItems: 'center',
            backgroundColor: 'var(--color-bg-subtle)',
          }}
        >
          <button
            onClick={onClose}
            style={{
              padding: 'var(--space-2) var(--space-4)',
              borderRadius: 'var(--radius-md)',
              border: '1px solid var(--color-border)',
              backgroundColor: 'var(--color-surface)',
              color: 'var(--color-text-primary)',
              fontSize: 'var(--font-size-sm)',
              fontWeight: 600,
              cursor: 'pointer',
            }}
          >
            Close
          </button>

          {isApprovedStage && !isCancelled && (
            <div style={{ display: 'flex', gap: 'var(--space-2)' }}>
              {selectedCandidate && (
                <button
                  type="button"
                  onClick={() => setIsSchedulingTrial(!isSchedulingTrial)}
                  style={{
                    padding: 'var(--space-2) var(--space-3)',
                    borderRadius: 'var(--radius-md)',
                    border: '1px solid var(--color-brand-600)',
                    backgroundColor: isSchedulingTrial ? 'var(--color-brand-50)' : 'var(--color-surface)',
                    color: 'var(--color-brand-700)',
                    fontSize: 'var(--font-size-xs)',
                    fontWeight: 600,
                    cursor: 'pointer',
                    display: 'inline-flex',
                    alignItems: 'center',
                    gap: '4px',
                  }}
                >
                  <Calendar size={13} />
                  {isSchedulingTrial ? 'Switch to Direct Assign' : 'Schedule Trial First'}
                </button>
              )}

              {isSchedulingTrial ? (
                <button
                  disabled={!selectedCandidate || !confirmedPolicy || scheduleTrialMutation.isPending}
                  onClick={handleScheduleTrial}
                  style={{
                    padding: 'var(--space-2) var(--space-5)',
                    borderRadius: 'var(--radius-md)',
                    border: 'none',
                    backgroundColor: !selectedCandidate || !confirmedPolicy ? 'var(--color-text-tertiary)' : 'var(--color-brand-600)',
                    color: '#ffffff',
                    fontSize: 'var(--font-size-sm)',
                    fontWeight: 700,
                    cursor: !selectedCandidate || !confirmedPolicy || scheduleTrialMutation.isPending ? 'not-allowed' : 'pointer',
                    display: 'inline-flex',
                    alignItems: 'center',
                    gap: '6px',
                  }}
                >
                  {scheduleTrialMutation.isPending ? 'Scheduling...' : 'Confirm & Schedule Trial'}
                </button>
              ) : (
                <button
                  disabled={!selectedCandidate || !confirmedPolicy || assignMutation.isPending}
                  onClick={handleAssignWorker}
                  style={{
                    padding: 'var(--space-2) var(--space-5)',
                    borderRadius: 'var(--radius-md)',
                    border: 'none',
                    backgroundColor: !selectedCandidate || !confirmedPolicy ? 'var(--color-text-tertiary)' : 'var(--color-warning-dark)',
                    color: '#ffffff',
                    fontSize: 'var(--font-size-sm)',
                    fontWeight: 700,
                    cursor: !selectedCandidate || !confirmedPolicy || assignMutation.isPending ? 'not-allowed' : 'pointer',
                    display: 'inline-flex',
                    alignItems: 'center',
                    gap: '6px',
                  }}
                >
                  {assignMutation.isPending ? 'Assigning...' : 'Confirm Replacement Match'}
                </button>
              )}
            </div>
          )}
        </div>
      </div>
    </div>
  );
};
