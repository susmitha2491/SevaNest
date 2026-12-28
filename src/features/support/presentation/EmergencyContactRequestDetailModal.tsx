/* global HTMLDivElement */
import React, { useState, useEffect, useRef } from 'react';
import { useQuery, useMutation, useQueryClient } from '@tanstack/react-query';
import {
  X,
  Phone,
  ShieldAlert,
  ShieldCheck,
  CheckCircle2,
  XCircle,
  Play,
  MessageSquarePlus,
  Eye,
  Lock,
  History,
  UserCheck,
  Loader2,
  AlertTriangle,
} from 'lucide-react';
import {
  EmergencyContactUpdateRequest,
  canDecideRequest,
  canStartReviewRequest,
  validateOverrideReason,
  validateRejectionReason,
  validateRemarkText,
} from '../domain/emergencyContactRequests';
import { emergencyContactRequestRepository } from '../data/emergencyContactRequestRepository';
import { workerRepository } from '../../workers/data/workerRepository';
import { useDialogA11y } from '../../../shared/hooks/useDialogA11y';
import { useAuthStore } from '../../../core/auth/authStore';
import { PERMISSIONS, hasAnyPermission, hasPermission } from '../../../core/rbac/permissions';
import { ConcurrencyConflictError } from '../../../core/errors/DomainError';
import { StatusBadge } from '../../../shared/components/StatusBadge/StatusBadge';
import { ConfirmDialog } from '../../../shared/components/ConfirmDialog/ConfirmDialog';
import { MaskedPhoneText } from '../../../shared/components/MaskedPhoneText';
import { LoadingSpinner } from '../../../shared/components/LoadingSpinner/LoadingSpinner';
import { formatDateTimeIST } from '../../../shared/formatters/dateTime';
import { formatPhoneNumber } from '../../../core/utils/phoneDirectory';
import { useBodyScrollLock } from '../../../shared/hooks/useBodyScrollLock';

export interface EmergencyContactRequestDetailModalProps {
  requestId: string | null;
  initialRequest?: EmergencyContactUpdateRequest | null;
  isOpen: boolean;
  onClose: () => void;
  onActionSuccess?: (message: string) => void;
}

export const EmergencyContactRequestDetailModal: React.FC<
  EmergencyContactRequestDetailModalProps
> = ({ requestId, initialRequest, isOpen, onClose, onActionSuccess }) => {
  const queryClient = useQueryClient();
  const user = useAuthStore((s) => s.user);
  useBodyScrollLock(isOpen);

  const isSuperAdmin =
    user?.role === 'SUPER_ADMIN' || Boolean(user?.permissions?.includes('*'));
  const canReview =
    isSuperAdmin ||
    hasAnyPermission(user?.permissions, [
      PERMISSIONS.SUPPORT_MANAGE,
      PERMISSIONS.WORKER_EMERGENCY_CONTACT_UPDATE,
      PERMISSIONS.EMERGENCY_CONTACT_REQUEST_REVIEW,
    ]);
  const canApprove =
    isSuperAdmin ||
    hasAnyPermission(user?.permissions, [
      PERMISSIONS.WORKER_EMERGENCY_CONTACT_UPDATE,
      PERMISSIONS.EMERGENCY_CONTACT_REQUEST_REVIEW,
    ]);
  const canOverride =
    isSuperAdmin ||
    hasPermission(user?.permissions, PERMISSIONS.WORKER_EMERGENCY_CONTACT_OVERRIDE);
  const canRevealEmergencyContact =
    isSuperAdmin ||
    hasPermission(user?.permissions, PERMISSIONS.WORKER_REVEAL_EMERGENCY_CONTACT);

  const [remarkText, setRemarkText] = useState('');
  const [remarkError, setRemarkError] = useState<string | null>(null);
  const [actionFeedback, setActionFeedback] = useState<{
    type: 'success' | 'error';
    message: string;
  } | null>(null);

  const [isApproveOpen, setIsApproveOpen] = useState(false);
  const [isRejectOpen, setIsRejectOpen] = useState(false);
  const [rejectError, setRejectError] = useState<string | null>(null);
  const [overrideDecision, setOverrideDecision] = useState<'APPROVED' | 'REJECTED' | null>(null);
  const [overrideError, setOverrideError] = useState<string | null>(null);
  const [revealedCurrentContact, setRevealedCurrentContact] = useState<{
    name: string;
    mobile: string;
    relationship?: string | null;
  } | null>(null);
  const [revealError, setRevealError] = useState<string | null>(null);

  useEffect(() => {
    if (!isOpen) {
      setRemarkText('');
      setRemarkError(null);
      setActionFeedback(null);
      setIsApproveOpen(false);
      setIsRejectOpen(false);
      setRejectError(null);
      setOverrideDecision(null);
      setOverrideError(null);
      setRevealedCurrentContact(null);
      setRevealError(null);
    }
  }, [isOpen, requestId]);

  const {
    data: fetchedDetail,
    isLoading,
    refetch,
  } = useQuery({
    queryKey: ['emergency-contact-requests', 'detail', requestId],
    queryFn: () => emergencyContactRequestRepository.getRequestById(requestId!),
    enabled: Boolean(isOpen && requestId),
    retry: false,
  });

  const request = fetchedDetail || initialRequest || null;

  const invalidateRelated = async () => {
    await Promise.all([
      queryClient.invalidateQueries({ queryKey: ['emergency-contact-requests'] }),
      queryClient.invalidateQueries({ queryKey: ['emergency-contact-requests', 'detail', requestId] }),
      queryClient.invalidateQueries({ queryKey: ['workers'] }),
      queryClient.invalidateQueries({ queryKey: ['audit'] }),
      queryClient.invalidateQueries({ queryKey: ['dashboard'] }),
    ]);
  };

  const revealMutation = useMutation({
    mutationFn: async () => {
      if (!request?.workerId || typeof workerRepository.revealEmergencyContact !== 'function') {
        throw new Error('Emergency contact reveal is unavailable.');
      }
      return workerRepository.revealEmergencyContact(
        request.workerId,
        `Reviewing emergency contact update request ${request.id}`
      );
    },
    onSuccess: (data) => {
      setRevealedCurrentContact(data);
      setRevealError(null);
    },
    onError: (err: unknown) => {
      setRevealError(
        err instanceof Error ? err.message : 'Unable to reveal existing emergency contact.'
      );
    },
  });

  const handleMutationError = (err: unknown, setter?: (msg: string) => void) => {
    const isConflict =
      err instanceof ConcurrencyConflictError ||
      (err as { statusCode?: number })?.statusCode === 409 ||
      (err as { statusCode?: number })?.statusCode === 412;
    const msg =
      err instanceof Error && err.message
        ? err.message
        : isConflict
          ? 'This request was modified concurrently. Refreshing latest request state.'
          : 'Action failed. Please try again.';
    setter?.(msg);
    setActionFeedback({ type: 'error', message: msg });
    if (isConflict) {
      invalidateRelated();
      refetch();
    }
  };

  const startReviewMutation = useMutation({
    mutationFn: () =>
      emergencyContactRequestRepository.startReview(request!.id, request!.etag),
    onSuccess: async () => {
      await invalidateRelated();
      await refetch();
      const msg = `Request ${request?.id} moved to Under Review.`;
      setActionFeedback({ type: 'success', message: msg });
      onActionSuccess?.(msg);
    },
    onError: (err) => handleMutationError(err),
  });

  const addRemarkMutation = useMutation({
    mutationFn: (body: string) =>
      emergencyContactRequestRepository.addRemark(request!.id, body, request!.etag),
    onSuccess: async () => {
      setRemarkText('');
      setRemarkError(null);
      await invalidateRelated();
      await refetch();
      setActionFeedback({ type: 'success', message: 'Review remark recorded.' });
    },
    onError: (err) => handleMutationError(err, (msg) => setRemarkError(msg)),
  });

  const approveMutation = useMutation({
    mutationFn: (remarks?: string) =>
      emergencyContactRequestRepository.approveRequest(request!.id, remarks, request!.etag),
    onSuccess: async () => {
      setIsApproveOpen(false);
      await invalidateRelated();
      await refetch();
      const msg = `Emergency contact update approved for ${request?.workerName || 'worker'}.`;
      setActionFeedback({ type: 'success', message: msg });
      onActionSuccess?.(msg);
    },
    onError: (err) => {
      setIsApproveOpen(false);
      handleMutationError(err);
    },
  });

  const rejectMutation = useMutation({
    mutationFn: (reason: string) =>
      emergencyContactRequestRepository.rejectRequest(request!.id, reason, undefined, request!.etag),
    onSuccess: async () => {
      setIsRejectOpen(false);
      setRejectError(null);
      await invalidateRelated();
      await refetch();
      const msg = `Request ${request?.id} rejected. Worker emergency contact remained unchanged.`;
      setActionFeedback({ type: 'success', message: msg });
      onActionSuccess?.(msg);
    },
    onError: (err) => handleMutationError(err, (msg) => setRejectError(msg)),
  });

  const overrideMutation = useMutation({
    mutationFn: ({ decision, reason }: { decision: 'APPROVED' | 'REJECTED'; reason: string }) =>
      emergencyContactRequestRepository.overrideRequest(
        request!.id,
        decision,
        reason,
        request!.etag
      ),
    onSuccess: async (_, variables) => {
      setOverrideDecision(null);
      setOverrideError(null);
      await invalidateRelated();
      await refetch();
      const msg = `Super Admin override (${variables.decision}) applied to request ${request?.id}.`;
      setActionFeedback({ type: 'success', message: msg });
      onActionSuccess?.(msg);
    },
    onError: (err) => handleMutationError(err, (msg) => setOverrideError(msg)),
  });

  const dialogRef = useRef<HTMLDivElement>(null);
  useDialogA11y(dialogRef, {
    isOpen: isOpen && Boolean(requestId),
    onClose,
  });

  if (!isOpen || !requestId) return null;

  const canStart = canReview && canStartReviewRequest(request, user?.id);
  const canDecide =
    canDecideRequest(request, user?.id) ||
    (isSuperAdmin && request?.status === 'IN_REVIEW');
  const assignedToOtherAdmin =
    request?.status === 'IN_REVIEW' &&
    Boolean(request.assignedAdminId) &&
    Boolean(user?.id) &&
    request.assignedAdminId !== user?.id;

  const handleRemarkSubmit = (e: React.FormEvent) => {
    e.preventDefault();
    const err = validateRemarkText(remarkText);
    if (err) {
      setRemarkError(err);
      return;
    }
    setRemarkError(null);
    addRemarkMutation.mutate(remarkText);
  };

  return (
    <div
      role="dialog"
      aria-modal="true"
      aria-labelledby="ec-request-detail-title"
      data-testid="emergency-contact-request-detail-modal"
      style={{
        position: 'fixed',
        inset: 0,
        backgroundColor: 'rgba(15, 23, 42, 0.58)',
        backdropFilter: 'blur(3px)',
        display: 'flex',
        alignItems: 'center',
        justifyContent: 'center',
        zIndex: 1050,
        padding: '16px',
      }}
      onClick={onClose}
    >
      <div
        ref={dialogRef}
        onClick={(e) => e.stopPropagation()}
        style={{
          backgroundColor: 'var(--color-surface, #ffffff)',
          borderRadius: '14px',
          width: '100%',
          maxWidth: '780px',
          maxHeight: '90vh',
          display: 'flex',
          flexDirection: 'column',
          overflow: 'hidden',
          boxShadow: '0 24px 48px rgba(15, 23, 42, 0.24)',
          border: '1px solid var(--color-border, #e2e8f0)',
        }}
      >
        {/* Header */}
        <div
          style={{
            padding: '16px 20px',
            borderBottom: '1px solid var(--color-border, #e2e8f0)',
            backgroundColor: '#f8fafc',
            display: 'flex',
            justifyContent: 'space-between',
            alignItems: 'flex-start',
            gap: '12px',
          }}
        >
          <div style={{ minWidth: 0 }}>
            <div style={{ display: 'flex', alignItems: 'center', gap: '8px', flexWrap: 'wrap' }}>
              <h2
                id="ec-request-detail-title"
                style={{ margin: 0, fontSize: '16px', fontWeight: 700, color: '#0f172a' }}
              >
                Emergency Contact Update Request
              </h2>
              {request && <StatusBadge status={request.status} />}
              {request?.escalated && (
                <span
                  data-testid="request-escalated-badge"
                  style={{
                    padding: '2px 8px',
                    borderRadius: '9999px',
                    fontSize: '11px',
                    fontWeight: 700,
                    backgroundColor: '#fef2f2',
                    border: '1px solid #fecaca',
                    color: '#b91c1c',
                  }}
                >
                  Escalated
                </span>
              )}
            </div>
            <div style={{ fontSize: '12px', color: '#475569', marginTop: '4px' }}>
              Request ID: <code>{request?.id || requestId}</code>
              {request?.submittedAt && ` • Submitted ${formatDateTimeIST(request.submittedAt)}`}
            </div>
          </div>

          <button
            type="button"
            aria-label="Close request details"
            onClick={onClose}
            style={{
              background: 'none',
              border: 'none',
              color: '#64748b',
              cursor: 'pointer',
              padding: '4px',
              borderRadius: '6px',
            }}
          >
            <X size={18} />
          </button>
        </div>

        {/* Body */}
        <div
          style={{
            padding: '20px',
            overflowY: 'auto',
            display: 'flex',
            flexDirection: 'column',
            gap: '16px',
          }}
        >
          {isLoading && !request ? (
            <div style={{ padding: '32px', display: 'flex', justifyContent: 'center' }}>
              <LoadingSpinner message="Loading emergency contact update request..." />
            </div>
          ) : !request ? (
            <div style={{ padding: '24px', textAlign: 'center', color: '#64748b' }}>
              Request details are unavailable.
            </div>
          ) : (
            <>
              {actionFeedback && (
                <div
                  role={actionFeedback.type === 'error' ? 'alert' : 'status'}
                  data-testid="request-detail-feedback"
                  style={{
                    padding: '10px 12px',
                    borderRadius: '8px',
                    backgroundColor: actionFeedback.type === 'success' ? '#f0fdf4' : '#fef2f2',
                    border: `1px solid ${actionFeedback.type === 'success' ? '#bbf7d0' : '#fecaca'}`,
                    color: actionFeedback.type === 'success' ? '#166534' : '#b91c1c',
                    fontSize: '12px',
                    fontWeight: 600,
                    display: 'flex',
                    alignItems: 'center',
                    gap: '8px',
                  }}
                >
                  {actionFeedback.type === 'success' ? (
                    <CheckCircle2 size={15} />
                  ) : (
                    <AlertTriangle size={15} />
                  )}
                  <span>{actionFeedback.message}</span>
                </div>
              )}

              {assignedToOtherAdmin && !isSuperAdmin && (
                <div
                  data-testid="concurrent-reviewer-notice"
                  style={{
                    padding: '10px 12px',
                    borderRadius: '8px',
                    backgroundColor: '#fffbeb',
                    border: '1px solid #fde68a',
                    color: '#92400e',
                    fontSize: '12px',
                    display: 'flex',
                    alignItems: 'center',
                    gap: '8px',
                  }}
                >
                  <ShieldAlert size={15} />
                  <span>
                    Currently claimed by <strong>{request.assignedAdminName || request.assignedAdminId}</strong>. Concurrent decisions are locked to avoid conflicting updates.
                  </span>
                </div>
              )}

              {/* Worker Profile Summary */}
              <section
                style={{
                  padding: '12px 14px',
                  borderRadius: '10px',
                  backgroundColor: '#f8fafc',
                  border: '1px solid #e2e8f0',
                  display: 'grid',
                  gridTemplateColumns: 'repeat(auto-fit, minmax(170px, 1fr))',
                  gap: '10px',
                  fontSize: '12px',
                }}
              >
                <div>
                  <span style={{ color: '#64748b', display: 'block', fontSize: '11px' }}>Worker Name</span>
                  <strong style={{ color: '#0f172a' }}>{request.workerName}</strong>
                </div>
                <div>
                  <span style={{ color: '#64748b', display: 'block', fontSize: '11px' }}>Worker ID</span>
                  <code style={{ color: '#0f172a' }}>{request.workerId}</code>
                </div>
                <div>
                  <span style={{ color: '#64748b', display: 'block', fontSize: '11px' }}>Worker Mobile</span>
                  <MaskedPhoneText
                    phone={request.workerMobileMasked}
                    unmaskedPhone={request.workerMobile || undefined}
                    entityId={request.workerId}
                    entityType="worker"
                  />
                </div>
                <div>
                  <span style={{ color: '#64748b', display: 'block', fontSize: '11px' }}>Assigned Administrator</span>
                  <strong style={{ color: '#0f172a' }}>
                    {request.assignedAdminName || request.assignedAdminId || 'Unassigned'}
                  </strong>
                </div>
              </section>

              {/* Existing vs Requested Comparison */}
              <div
                style={{
                  display: 'grid',
                  gridTemplateColumns: 'repeat(auto-fit, minmax(260px, 1fr))',
                  gap: '12px',
                }}
              >
                {/* Existing Contact */}
                <section
                  data-testid="existing-emergency-contact-card"
                  style={{
                    padding: '14px',
                    borderRadius: '10px',
                    border: '1px solid #e2e8f0',
                    backgroundColor: '#ffffff',
                    display: 'flex',
                    flexDirection: 'column',
                    gap: '8px',
                    fontSize: '12px',
                  }}
                >
                  <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', gap: '8px' }}>
                    <span style={{ fontSize: '11px', fontWeight: 700, textTransform: 'uppercase', color: '#475569' }}>
                      Existing Emergency Contact
                    </span>
                    {canRevealEmergencyContact && !revealedCurrentContact && request.currentEmergencyContact.hasEmergencyContact && (
                      <button
                        type="button"
                        data-testid="reveal-existing-contact-btn"
                        disabled={revealMutation.isPending}
                        onClick={() => revealMutation.mutate()}
                        style={{
                          display: 'inline-flex',
                          alignItems: 'center',
                          gap: '4px',
                          padding: '3px 8px',
                          borderRadius: '6px',
                          border: '1px solid #cbd5e1',
                          backgroundColor: '#f8fafc',
                          color: '#0f172a',
                          fontSize: '11px',
                          fontWeight: 600,
                          cursor: 'pointer',
                        }}
                      >
                        <Eye size={12} />
                        <span>{revealMutation.isPending ? 'Revealing...' : 'Reveal (Audited)'}</span>
                      </button>
                    )}
                  </div>
                  <div>
                    <span style={{ color: '#64748b' }}>Name: </span>
                    <strong>
                      {revealedCurrentContact?.name ||
                        request.currentEmergencyContact.name ||
                        (request.currentEmergencyContact.hasEmergencyContact ? 'Protected on file' : 'Not on file')}
                    </strong>
                  </div>
                  <div>
                    <span style={{ color: '#64748b' }}>Mobile: </span>
                    <strong>
                      {revealedCurrentContact?.mobile
                        ? formatPhoneNumber(revealedCurrentContact.mobile)
                        : request.currentEmergencyContact.mobileMasked ||
                          (canRevealEmergencyContact ? 'Masked (click Reveal)' : 'Protected (PII restricted)')}
                    </strong>
                  </div>
                  <div>
                    <span style={{ color: '#64748b' }}>Relationship: </span>
                    <span>
                      {revealedCurrentContact?.relationship ||
                        request.currentEmergencyContact.relationship ||
                        'Not provided'}
                    </span>
                  </div>
                  {!canRevealEmergencyContact && (
                    <div style={{ fontSize: '11px', color: '#64748b', display: 'flex', alignItems: 'center', gap: '4px' }}>
                      <Lock size={11} />
                      <span>Full existing number requires audited PII reveal privilege.</span>
                    </div>
                  )}
                  {revealError && (
                    <div style={{ fontSize: '11px', color: '#b91c1c' }}>{revealError}</div>
                  )}
                </section>

                {/* Requested Contact */}
                <section
                  data-testid="requested-emergency-contact-card"
                  style={{
                    padding: '14px',
                    borderRadius: '10px',
                    border: '1px solid #99f6e4',
                    backgroundColor: '#f0fdfa',
                    display: 'flex',
                    flexDirection: 'column',
                    gap: '8px',
                    fontSize: '12px',
                  }}
                >
                  <div style={{ display: 'flex', alignItems: 'center', gap: '6px' }}>
                    <Phone size={14} color="#0f766e" />
                    <span style={{ fontSize: '11px', fontWeight: 700, textTransform: 'uppercase', color: '#0f766e' }}>
                      Requested Emergency Contact
                    </span>
                  </div>
                  <div>
                    <span style={{ color: '#475569' }}>Name: </span>
                    <strong style={{ color: '#0f172a' }}>{request.requestedEmergencyContact.name || '—'}</strong>
                  </div>
                  <div>
                    <span style={{ color: '#475569' }}>Mobile: </span>
                    <strong style={{ fontFamily: 'monospace', color: '#0f172a' }}>
                      {request.requestedEmergencyContact.mobile
                        ? formatPhoneNumber(request.requestedEmergencyContact.mobile)
                        : request.requestedEmergencyContact.mobileMasked || '—'}
                    </strong>
                  </div>
                  <div>
                    <span style={{ color: '#475569' }}>Relationship: </span>
                    <strong style={{ color: '#0f172a' }}>
                      {request.requestedEmergencyContact.relationship || request.relationship || 'Not specified'}
                    </strong>
                  </div>
                  {request.reason && (
                    <div>
                      <span style={{ color: '#475569' }}>Worker Reason: </span>
                      <span style={{ color: '#0f172a' }}>{request.reason}</span>
                    </div>
                  )}
                </section>
              </div>

              {request.rejectionReason && (
                <div
                  data-testid="request-rejection-reason-box"
                  style={{
                    padding: '10px 12px',
                    borderRadius: '8px',
                    backgroundColor: '#fef2f2',
                    border: '1px solid #fecaca',
                    fontSize: '12px',
                    color: '#991b1b',
                  }}
                >
                  <strong>Rejection Reason:</strong> {request.rejectionReason}
                </div>
              )}

              {/* Review Remarks */}
              <section
                style={{
                  padding: '14px',
                  borderRadius: '10px',
                  border: '1px solid #e2e8f0',
                  display: 'flex',
                  flexDirection: 'column',
                  gap: '10px',
                }}
              >
                <div style={{ fontSize: '12px', fontWeight: 700, color: '#0f172a' }}>
                  Review Remarks ({request.remarksList?.length || 0})
                </div>
                {request.remarksList && request.remarksList.length > 0 ? (
                  <div style={{ display: 'flex', flexDirection: 'column', gap: '8px' }}>
                    {request.remarksList.map((r) => (
                      <div
                        key={r.id}
                        style={{
                          padding: '8px 10px',
                          borderRadius: '8px',
                          backgroundColor: '#f8fafc',
                          border: '1px solid #e2e8f0',
                          fontSize: '12px',
                        }}
                      >
                        <div style={{ color: '#0f172a' }}>{r.body}</div>
                        <div style={{ fontSize: '11px', color: '#64748b', marginTop: '3px' }}>
                          {r.authorName || r.authorRole || 'Staff'}
                          {r.createdAt ? ` • ${formatDateTimeIST(r.createdAt)}` : ''}
                        </div>
                      </div>
                    ))}
                  </div>
                ) : (
                  <div style={{ fontSize: '12px', color: '#64748b' }}>No review remarks recorded yet.</div>
                )}

                {canReview && request.status !== 'COMPLETED' && (
                  <form onSubmit={handleRemarkSubmit} style={{ display: 'flex', gap: '8px', alignItems: 'flex-start', flexWrap: 'wrap' }}>
                    <input
                      type="text"
                      value={remarkText}
                      onChange={(e) => {
                        setRemarkText(e.target.value);
                        if (remarkError) setRemarkError(null);
                      }}
                      placeholder="Add verification or follow-up remark..."
                      aria-label="Review remark"
                      style={{
                        flex: '1 1 240px',
                        padding: '8px 10px',
                        borderRadius: '8px',
                        border: `1px solid ${remarkError ? '#dc2626' : '#cbd5e1'}`,
                        fontSize: '12px',
                      }}
                    />
                    <button
                      type="submit"
                      data-testid="add-request-remark-btn"
                      disabled={addRemarkMutation.isPending}
                      style={{
                        padding: '8px 12px',
                        borderRadius: '8px',
                        border: '1px solid #0f766e',
                        backgroundColor: '#f0fdfa',
                        color: '#0f766e',
                        fontSize: '12px',
                        fontWeight: 600,
                        cursor: addRemarkMutation.isPending ? 'not-allowed' : 'pointer',
                        display: 'inline-flex',
                        alignItems: 'center',
                        gap: '5px',
                      }}
                    >
                      <MessageSquarePlus size={14} />
                      <span>{addRemarkMutation.isPending ? 'Saving...' : 'Add Remark'}</span>
                    </button>
                    {remarkError && (
                      <div style={{ width: '100%', fontSize: '11px', color: '#dc2626' }}>{remarkError}</div>
                    )}
                  </form>
                )}
              </section>

              {/* Audit & Transition History */}
              <section
                data-testid="request-audit-history"
                style={{
                  padding: '14px',
                  borderRadius: '10px',
                  border: '1px solid #e2e8f0',
                  display: 'flex',
                  flexDirection: 'column',
                  gap: '8px',
                }}
              >
                <div style={{ display: 'flex', alignItems: 'center', gap: '6px', fontSize: '12px', fontWeight: 700, color: '#0f172a' }}>
                  <History size={14} />
                  <span>Request Lifecycle & Audit History</span>
                </div>
                {request.history && request.history.length > 0 ? (
                  <div style={{ display: 'flex', flexDirection: 'column', gap: '6px' }}>
                    {request.history.map((ev) => (
                      <div
                        key={ev.id}
                        style={{
                          padding: '8px 10px',
                          borderRadius: '8px',
                          backgroundColor: '#f8fafc',
                          fontSize: '11.5px',
                          display: 'flex',
                          justifyContent: 'space-between',
                          gap: '10px',
                          flexWrap: 'wrap',
                        }}
                      >
                        <div>
                          <strong>{ev.action}</strong>
                          {(ev.fromStatus || ev.toStatus) && (
                            <span style={{ color: '#475569' }}>
                              {' '}({ev.fromStatus || 'NEW'} → {ev.toStatus || '?'})
                            </span>
                          )}
                          {ev.remarks && <div style={{ color: '#334155', marginTop: '2px' }}>{ev.remarks}</div>}
                        </div>
                        <div style={{ color: '#64748b', textAlign: 'right' }}>
                          <div>{ev.actorName || ev.actorRole || 'System'}</div>
                          {ev.createdAt && <div>{formatDateTimeIST(ev.createdAt)}</div>}
                        </div>
                      </div>
                    ))}
                  </div>
                ) : (
                  <div style={{ fontSize: '12px', color: '#64748b' }}>
                    Submitted on {request.submittedAt ? formatDateTimeIST(request.submittedAt) : '—'}.
                  </div>
                )}

                {request.previousRequests && request.previousRequests.length > 0 && (
                  <div style={{ marginTop: '8px', paddingTop: '8px', borderTop: '1px dashed #e2e8f0' }}>
                    <div style={{ fontSize: '11px', fontWeight: 700, color: '#475569', marginBottom: '6px' }}>
                      Previous Emergency Contact Requests ({request.previousRequests.length})
                    </div>
                    {request.previousRequests.map((prev) => (
                      <div key={prev.id} style={{ fontSize: '11.5px', color: '#334155', marginBottom: '4px' }}>
                        <code>{prev.id}</code> • {prev.status} • {prev.requestedEmergencyContact.name}{' '}
                        ({prev.requestedEmergencyContact.relationship || prev.relationship || '—'}) •{' '}
                        {prev.submittedAt ? formatDateTimeIST(prev.submittedAt) : '—'}
                      </div>
                    ))}
                  </div>
                )}
              </section>
            </>
          )}
        </div>

        {/* Footer Actions */}
        <div
          style={{
            padding: '14px 20px',
            borderTop: '1px solid var(--color-border, #e2e8f0)',
            backgroundColor: '#f8fafc',
            display: 'flex',
            justifyContent: 'space-between',
            alignItems: 'center',
            gap: '8px',
            flexWrap: 'wrap',
          }}
        >
          <div style={{ display: 'flex', gap: '8px', flexWrap: 'wrap' }}>
            {request && canStart && (
              <button
                type="button"
                data-testid="request-start-review-btn"
                disabled={startReviewMutation.isPending}
                onClick={() => startReviewMutation.mutate()}
                style={{
                  padding: '8px 14px',
                  borderRadius: '8px',
                  border: 'none',
                  backgroundColor: '#0284c7',
                  color: '#ffffff',
                  fontSize: '12px',
                  fontWeight: 600,
                  cursor: 'pointer',
                  display: 'inline-flex',
                  alignItems: 'center',
                  gap: '5px',
                }}
              >
                {startReviewMutation.isPending ? <Loader2 size={14} className="animate-spin" /> : <Play size={14} />}
                <span>Start Review</span>
              </button>
            )}

            {request && canApprove && canDecide && (
              <button
                type="button"
                data-testid="request-approve-btn"
                disabled={approveMutation.isPending}
                onClick={() => setIsApproveOpen(true)}
                style={{
                  padding: '8px 14px',
                  borderRadius: '8px',
                  border: 'none',
                  backgroundColor: '#16a34a',
                  color: '#ffffff',
                  fontSize: '12px',
                  fontWeight: 600,
                  cursor: 'pointer',
                  display: 'inline-flex',
                  alignItems: 'center',
                  gap: '5px',
                }}
              >
                <CheckCircle2 size={14} />
                <span>Approve & Update Contact</span>
              </button>
            )}

            {request && canReview && canDecide && (
              <button
                type="button"
                data-testid="request-reject-btn"
                disabled={rejectMutation.isPending}
                onClick={() => {
                  setRejectError(null);
                  setIsRejectOpen(true);
                }}
                style={{
                  padding: '8px 14px',
                  borderRadius: '8px',
                  border: '1px solid #dc2626',
                  backgroundColor: '#fef2f2',
                  color: '#dc2626',
                  fontSize: '12px',
                  fontWeight: 600,
                  cursor: 'pointer',
                  display: 'inline-flex',
                  alignItems: 'center',
                  gap: '5px',
                }}
              >
                <XCircle size={14} />
                <span>Reject Request</span>
              </button>
            )}

            {request && canOverride && request.status !== 'COMPLETED' && (
              <>
                <button
                  type="button"
                  data-testid="request-override-approve-btn"
                  disabled={overrideMutation.isPending}
                  onClick={() => {
                    setOverrideError(null);
                    setOverrideDecision('APPROVED');
                  }}
                  style={{
                    padding: '8px 12px',
                    borderRadius: '8px',
                    border: '1px solid #0f766e',
                    backgroundColor: '#ffffff',
                    color: '#0f766e',
                    fontSize: '12px',
                    fontWeight: 600,
                    cursor: 'pointer',
                    display: 'inline-flex',
                    alignItems: 'center',
                    gap: '5px',
                  }}
                >
                  <ShieldCheck size={14} />
                  <span>Override Approve</span>
                </button>
                <button
                  type="button"
                  data-testid="request-override-reject-btn"
                  disabled={overrideMutation.isPending}
                  onClick={() => {
                    setOverrideError(null);
                    setOverrideDecision('REJECTED');
                  }}
                  style={{
                    padding: '8px 12px',
                    borderRadius: '8px',
                    border: '1px solid #b45309',
                    backgroundColor: '#fffbeb',
                    color: '#b45309',
                    fontSize: '12px',
                    fontWeight: 600,
                    cursor: 'pointer',
                    display: 'inline-flex',
                    alignItems: 'center',
                    gap: '5px',
                  }}
                >
                  <UserCheck size={14} />
                  <span>Override Reject</span>
                </button>
              </>
            )}
          </div>

          <button
            type="button"
            onClick={onClose}
            style={{
              padding: '8px 14px',
              borderRadius: '8px',
              border: '1px solid #cbd5e1',
              backgroundColor: '#ffffff',
              color: '#334155',
              fontSize: '12px',
              fontWeight: 600,
              cursor: 'pointer',
            }}
          >
            Close
          </button>
        </div>
      </div>

      {/* Approve Confirmation Dialog */}
      <ConfirmDialog
        isOpen={isApproveOpen}
        title="Confirm Emergency Contact Update"
        description={`Approving request ${request?.id} will update ${request?.workerName || 'the worker'}'s emergency contact to ${request?.requestedEmergencyContact.name || 'the requested contact'} (${request?.requestedEmergencyContact.mobile || ''}) on the backend and notify the worker.`}
        confirmLabel="Confirm & Approve"
        remarksLabel="Approval Remarks (Optional)"
        showRemarks={true}
        requireRemarks={false}
        remarksPlaceholder="Optional verification notes (e.g., confirmed telephonically with worker)..."
        isLoading={approveMutation.isPending}
        onConfirm={(remarks) => approveMutation.mutate(remarks)}
        onCancel={() => setIsApproveOpen(false)}
      />

      {/* Reject Confirmation Dialog */}
      <ConfirmDialog
        isOpen={isRejectOpen}
        title="Reject Emergency Contact Update Request"
        description="Rejecting this request preserves the worker's existing emergency contact details and notifies the worker with the rejection reason."
        confirmLabel="Confirm Rejection"
        isDestructive={true}
        remarksLabel="Mandatory Rejection Reason"
        requireRemarks={true}
        validateRemarks={validateRejectionReason}
        remarksPlaceholder="Explain why the requested emergency contact update is rejected..."
        isLoading={rejectMutation.isPending}
        errorMessage={rejectError}
        onConfirm={(reason) => {
          const err = validateRejectionReason(reason);
          if (err) {
            setRejectError(err);
            return;
          }
          setRejectError(null);
          rejectMutation.mutate((reason || '').trim());
        }}
        onCancel={() => {
          setIsRejectOpen(false);
          setRejectError(null);
        }}
      />

      {/* Super Admin Override Confirmation Dialog */}
      <ConfirmDialog
        isOpen={Boolean(overrideDecision)}
        title={`Super Admin Override (${overrideDecision || ''})`}
        description={
          overrideDecision === 'APPROVED'
            ? 'Executive override will immediately approve this request, update the worker emergency contact on backend confirmation, and record an audited Super Admin override event.'
            : 'Executive override will reject this request without updating the worker emergency contact and record an audited Super Admin override event.'
        }
        confirmLabel={`Confirm Override (${overrideDecision || ''})`}
        isDestructive={overrideDecision === 'REJECTED'}
        remarksLabel="Mandatory Override Rationale"
        requireRemarks={true}
        validateRemarks={validateOverrideReason}
        remarksPlaceholder="Enter mandatory executive rationale for this override..."
        isLoading={overrideMutation.isPending}
        errorMessage={overrideError}
        onConfirm={(reason) => {
          const err = validateOverrideReason(reason);
          if (err) {
            setOverrideError(err);
            return;
          }
          if (overrideDecision) {
            setOverrideError(null);
            overrideMutation.mutate({
              decision: overrideDecision,
              reason: (reason || '').trim(),
            });
          }
        }}
        onCancel={() => {
          setOverrideDecision(null);
          setOverrideError(null);
        }}
      />
    </div>
  );
};
