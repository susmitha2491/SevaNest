/* global HTMLDivElement, HTMLTextAreaElement */
import React, { useState, useEffect, useRef, useContext } from 'react';
import { UNSAFE_NavigationContext } from 'react-router-dom';
import { useQuery, useMutation, useQueryClient } from '@tanstack/react-query';
import {
  X,
  User,
  Clock,
  ArrowUpRight,
  CheckCircle2,
  AlertTriangle,
  Phone,
  Briefcase,
  Lock,
  Send,
  Loader2,
  Calendar,
  Eye,
  MessageSquare,
  ShieldAlert,
  History,
} from 'lucide-react';
import { SupportTicketDetail, SupportMessage } from '../domain/types';
import {
  buildEscalationOverview,
  buildUnifiedTimeline,
  canUserResolveTicket,
  getEscalationUiConfig,
  SupportTimelineEntry,
} from '../domain/supportTimeline';
import { supportRepository } from '../data/supportRepository';
import { workerRepository } from '../../workers/data/workerRepository';
import { customerRepository } from '../../customers/data/customerRepository';
import { bookingRepository } from '../../bookings/data/bookingRepository';
import {
  getWorkerName,
  setWorkerName,
  getCustomerName,
  setCustomerName,
  resolveWorkerName,
  resolveCustomerName,
} from '../../../core/utils/phoneDirectory';
import { StatusBadge } from '../../../shared/components/StatusBadge/StatusBadge';
import { useAuthStore } from '../../../core/auth/authStore';
import { PERMISSIONS, hasPermission } from '../../../core/rbac/permissions';
import { ConcurrencyConflictError } from '../../../core/errors/DomainError';
import { formatDateTimeIST } from '../../../shared/formatters/dateTime';
import { CustomSelect } from '../../../components/common/CustomSelect';
import { useBodyScrollLock } from '../../../shared/hooks/useBodyScrollLock';
import { useDialogA11y } from '../../../shared/hooks/useDialogA11y';
import { MaskedPhoneText } from '../../../shared/components/MaskedPhoneText';
import { isEmergencyContactUpdateTicket } from '../domain/emergencyContactSupport';
import { UpdateEmergencyContactModal } from './UpdateEmergencyContactModal';


interface TicketDetailModalProps {
  ticket: SupportTicketDetail | null;
  isOpen: boolean;
  onClose: () => void;
  onOpenResolve?: (ticket: SupportTicketDetail) => void;
  onOpenEscalate?: (ticket: SupportTicketDetail) => void;
  actionFeedback?: { type: 'success' | 'error'; message: string } | null;
  onDismissActionFeedback?: () => void;
}

export const TicketDetailModal: React.FC<TicketDetailModalProps> = ({
  ticket,
  isOpen,
  onClose,
  onOpenResolve,
  onOpenEscalate,
  actionFeedback,
  onDismissActionFeedback,
}) => {
  const queryClient = useQueryClient();
  const navigationContext = useContext(UNSAFE_NavigationContext);
  const user = useAuthStore((s) => s.user);
  const canManage = hasPermission(user?.permissions, PERMISSIONS.SUPPORT_MANAGE);
  const canViewSupport = hasPermission(user?.permissions, PERMISSIONS.SUPPORT_VIEW) || canManage;
  const canViewBookings = hasPermission(user?.permissions, PERMISSIONS.BOOKINGS_VIEW);
  const canUpdateEmergencyContact = hasPermission(user?.permissions, PERMISSIONS.WORKER_EMERGENCY_CONTACT_UPDATE);

  const [messageText, setMessageText] = useState('');
  const [isInternalNote, setIsInternalNote] = useState(false);
  const [errorMessage, setErrorMessage] = useState<string | null>(null);
  const [staleWarning, setStaleWarning] = useState<string | null>(null);
  const [isEmergencyUpdateOpen, setIsEmergencyUpdateOpen] = useState(false);
  const [emergencyUpdateSuccess, setEmergencyUpdateSuccess] = useState<string | null>(null);

  // Global reference-counted modal scroll lock
  useBodyScrollLock(isOpen);

  const dialogRef = useRef<HTMLDivElement>(null);
  const messagesEndRef = useRef<HTMLDivElement | null>(null);
  const textareaRef = useRef<HTMLTextAreaElement | null>(null);

  useDialogA11y(dialogRef, {
    isOpen: isOpen && Boolean(ticket),
    onClose,
  });

  // Complainant Name Resolution (Worker or Customer)
  const isWorker = ticket?.complainantType === 'WORKER';
  const isCustomer = ticket?.complainantType === 'CUSTOMER';

  const rawTicketName = ticket?.complainantName?.trim();
  const hasSpecificTicketName = Boolean(
    rawTicketName &&
    rawTicketName !== 'Worker' &&
    rawTicketName !== 'Customer' &&
    rawTicketName !== 'User'
  );

  const compId = ticket?.complainantId;
  const directoryName = isWorker
    ? (getWorkerName(compId) || (ticket?.subjectWorkerId ? getWorkerName(ticket.subjectWorkerId) : undefined))
    : getCustomerName(compId);

  const subjectName = isWorker ? ticket?.subjectWorkerName : undefined;
  const candidateName = hasSpecificTicketName ? rawTicketName : (directoryName || subjectName);

  const targetWorkerId = (compId && compId !== 'U-00') ? compId : ticket?.subjectWorkerId;
  const shouldQueryWorker = Boolean(
    isOpen &&
    isWorker &&
    !candidateName &&
    targetWorkerId &&
    targetWorkerId !== 'U-00'
  );

  const { data: workerResolvedName } = useQuery({
    queryKey: ['workers', 'resolved-name', targetWorkerId],
    queryFn: async () => {
      const fromDir = await resolveWorkerName(targetWorkerId!);
      if (fromDir) return fromDir;
      const profile = await workerRepository.getWorkerById(targetWorkerId!).catch(() => null);
      return profile?.name;
    },
    enabled: shouldQueryWorker,
    staleTime: 1000 * 60 * 10,
    retry: false,
  });

  const shouldQueryCustomer = Boolean(
    isOpen &&
    isCustomer &&
    !candidateName &&
    compId &&
    compId !== 'U-00'
  );

  const { data: customerResolvedName } = useQuery({
    queryKey: ['customers', 'resolved-name', compId],
    queryFn: async () => {
      const fromDir = await resolveCustomerName(compId!);
      if (fromDir) return fromDir;
      const profile = await customerRepository.getCustomerById(compId!).catch(() => null);
      return profile?.name;
    },
    enabled: shouldQueryCustomer,
    staleTime: 1000 * 60 * 10,
    retry: false,
  });

  const shouldQueryBooking = Boolean(
    isOpen &&
    ticket?.bookingRef &&
    !candidateName &&
    !workerResolvedName &&
    !customerResolvedName
  );

  const { data: bookingDetail } = useQuery({
    queryKey: ['bookings', 'detail', ticket?.bookingRef],
    queryFn: () => bookingRepository.getBookingById(ticket!.bookingRef!).catch(() => null),
    enabled: shouldQueryBooking,
    staleTime: 1000 * 60 * 10,
    retry: false,
  });

  const resolvedWorkerName =
    candidateName ||
    workerResolvedName ||
    (bookingDetail as unknown as { workerName?: string })?.workerName ||
    (bookingDetail as unknown as { worker?: { name?: string } })?.worker?.name ||
    ticket?.subjectWorkerName;

  const resolvedCustomerName =
    candidateName ||
    customerResolvedName ||
    (bookingDetail as unknown as { customerName?: string })?.customerName ||
    (bookingDetail as unknown as { customer?: { name?: string } })?.customer?.name;

  const displayName = isWorker
    ? (resolvedWorkerName && resolvedWorkerName !== 'Worker' ? resolvedWorkerName : (ticket?.complainantName || 'Worker'))
    : (resolvedCustomerName && resolvedCustomerName !== 'Customer' ? resolvedCustomerName : (ticket?.complainantName || 'Customer'));

  useEffect(() => {
    if (workerResolvedName && targetWorkerId) {
      setWorkerName(targetWorkerId, workerResolvedName);
    }
  }, [workerResolvedName, targetWorkerId]);

  useEffect(() => {
    if (customerResolvedName && compId) {
      setCustomerName(compId, customerResolvedName);
    }
  }, [customerResolvedName, compId]);

  // Fetch Conversation Messages (structured audit history and case notes are merged chronologically below)
  const {
    data: fetchedMessages = [],
    isLoading: isLoadingMessages,
    isError: isMessagesError,
  } = useQuery({
    queryKey: ['support', 'messages', ticket?.id],
    queryFn: async () => {
      if (!ticket) return [];
      const fetched = await supportRepository.getTicketMessages(ticket.id);
      if (fetched && fetched.length > 0) return [...fetched];
      if (ticket.messages && ticket.messages.length > 0) return [...ticket.messages];
      return [];
    },
    enabled: isOpen && Boolean(ticket?.id) && canViewSupport,
    refetchInterval: isOpen && canManage ? 6000 : false,
  });

  const timelineEntries: SupportTimelineEntry[] = ticket
    ? buildUnifiedTimeline(ticket, fetchedMessages, user)
    : [];

  const detectionMessages: SupportMessage[] = ticket
    ? [
        ...(fetchedMessages.length > 0 ? fetchedMessages : ticket.messages || []),
        ...(ticket.caseNotes || []).map((cn, idx) => ({
          id: cn.id || `note-${idx}`,
          ticketId: ticket.id,
          from: (cn.noteType === 'TELEPHONIC_LOG' ? 'CUSTOMER' : 'ADMIN') as SupportMessage['from'],
          body: cn.noteText,
          createdAt: cn.timestamp,
          authorUserId: cn.authorName,
          internal: cn.noteType !== 'TELEPHONIC_LOG',
        })),
      ]
    : [];

  // Auto-scroll to bottom of conversation
  const scrollToBottom = (smooth = true) => {
    if (messagesEndRef.current && typeof messagesEndRef.current.scrollIntoView === 'function') {
      messagesEndRef.current.scrollIntoView({ behavior: smooth ? 'smooth' : 'auto' });
    }
  };

  useEffect(() => {
    if (isOpen) {
      scrollToBottom(false);
    }
  }, [isOpen, timelineEntries.length]);

  // Send Message / Add Internal Note Mutation
  const sendMutation = useMutation({
    mutationFn: async ({ text, internal }: { text: string; internal: boolean }) => {
      if (!ticket || !text.trim() || !canManage) return;
      return await supportRepository.sendTicketMessage(ticket.id, text.trim(), internal);
    },
    onSuccess: () => {
      setMessageText('');
      setErrorMessage(null);
      queryClient.invalidateQueries({ queryKey: ['support', 'messages', ticket?.id] });
      queryClient.invalidateQueries({ queryKey: ['support', 'ticket', ticket?.id] });
      queryClient.invalidateQueries({ queryKey: ['support', 'tickets'] });
      queryClient.invalidateQueries({ queryKey: ['dashboard'] });
      setTimeout(() => scrollToBottom(true), 100);
    },
    onError: (err: unknown) => {
      const status = (err as { statusCode?: number })?.statusCode;
      if (status === 409) {
        setErrorMessage('Cannot send message: This support ticket has been closed or resolved.');
      } else {
        setErrorMessage((err as Error)?.message || 'Failed to send message. Please retry.');
      }
    },
  });

  // Priority Change Mutation
  const priorityMutation = useMutation({
    mutationFn: async (newPriority: 'LOW' | 'MEDIUM' | 'HIGH') => {
      if (!ticket || !canManage) return;
      await supportRepository.setPriority(ticket.id, newPriority, ticket.etag);
    },
    onSuccess: () => {
      queryClient.invalidateQueries({ queryKey: ['support', 'tickets'] });
      queryClient.invalidateQueries({ queryKey: ['support', 'ticket', ticket?.id] });
      queryClient.invalidateQueries({ queryKey: ['dashboard'] });
      setStaleWarning(null);
    },
    onError: (err: unknown) => {
      if (
        err instanceof ConcurrencyConflictError ||
        (err as { statusCode?: number })?.statusCode === 412 ||
        (err as { statusCode?: number })?.statusCode === 428
      ) {
        setStaleWarning(
          'This ticket was modified by another transaction (stale version). Data has been refreshed.'
        );
        queryClient.invalidateQueries({ queryKey: ['support', 'tickets'] });
        queryClient.invalidateQueries({ queryKey: ['support', 'ticket', ticket?.id] });
      }
    },
  });

  // Reset local emergency-update state when switching tickets or closing modal
  useEffect(() => {
    if (!isOpen) {
      setIsEmergencyUpdateOpen(false);
      setEmergencyUpdateSuccess(null);
    }
  }, [isOpen, ticket?.id]);

  if (!isOpen || !ticket) return null;

  const isClosed = ticket.status === 'RESOLVED' || ticket.status === 'CLOSED';
  const isEscalated = ticket.status === 'ESCALATED' || ticket.status === 'REPLACEMENT_INITIATED';
  const canResolveCurrentTicket = canUserResolveTicket(ticket.status, user?.role, canManage);
  const escalationConfig = getEscalationUiConfig();
  const escalationOverview = isEscalated ? buildEscalationOverview(ticket, user) : null;
  const isEmergencyContactRequest = isEmergencyContactUpdateTicket(ticket, detectionMessages);

  // SLA visual tokens
  const slaTheme =
    ticket.slaStatus === 'BREACHED'
      ? {
          bg: '#fef2f2',
          border: '#fecaca',
          text: '#b91c1c',
          badgeBg: '#fee2e2',
          badgeText: '#991b1b',
          icon: <AlertTriangle size={14} color="#b91c1c" />,
        }
      : ticket.slaStatus === 'AT_RISK'
      ? {
          bg: '#fffbeb',
          border: '#fde68a',
          text: '#b45309',
          badgeBg: '#fef3c7',
          badgeText: '#92400e',
          icon: <Clock size={14} color="#b45309" />,
        }
      : {
          bg: '#f0fdf4',
          border: '#bbf7d0',
          text: '#15803d',
          badgeBg: '#dcfce7',
          badgeText: '#166534',
          icon: <CheckCircle2 size={14} color="#15803d" />,
        };

  const handleSendMessage = () => {
    const trimmed = messageText.trim();
    if (!trimmed || sendMutation.isPending || isClosed || !canManage) return;
    sendMutation.mutate({ text: trimmed, internal: isInternalNote });
  };

  const handleKeyDown = (e: React.KeyboardEvent<HTMLTextAreaElement>) => {
    if (e.key === 'Enter' && !e.shiftKey) {
      e.preventDefault();
      handleSendMessage();
    }
  };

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
        padding: '16px',
        backdropFilter: 'blur(4px)',
        overscrollBehavior: 'contain',
      }}
      role="dialog"
      aria-modal="true"
      aria-labelledby="ticket-chat-title"
      onClick={(e) => {
        if (e.target === e.currentTarget) {
          onClose();
        }
      }}
    >
      <div
        ref={dialogRef}
        className="modal-content"
        style={{
          backgroundColor: 'var(--color-bg-surface, #ffffff)',
          borderRadius: '16px',
          maxWidth: '920px',
          width: '100%',
          height: '90vh',
          maxHeight: '850px',
          display: 'flex',
          flexDirection: 'column',
          boxShadow: '0 25px 50px -12px rgba(0, 0, 0, 0.25)',
          overflow: 'hidden',
          border: '1px solid var(--color-border, #e2e8f0)',
          overscrollBehavior: 'contain',
        }}
      >
        {/* =========================================================================
            HEADER: Conversation Identity, Status, SLA & Primary Actions
            ========================================================================= */}
        <div
          className="modal-header-container"
          style={{
            padding: '12px 20px',
            borderBottom: '1px solid var(--color-border, #e2e8f0)',
            backgroundColor: 'var(--color-bg-app, #f8fafc)',
            display: 'flex',
            flexDirection: 'column',
            gap: '10px',
            flexShrink: 0,
          }}
        >
          {/* Top row: Identity on Left, Pinned Close (X) button on Top-Right */}
          <div style={{ display: 'flex', alignItems: 'flex-start', justifyContent: 'space-between', gap: '12px', width: '100%' }}>
            {/* Left: User Identity & Ticket Info */}
            <div style={{ display: 'flex', alignItems: 'center', gap: '10px', minWidth: 0, flex: '1 1 auto' }}>
              <div
                style={{
                  width: '38px',
                  height: '38px',
                  borderRadius: '50%',
                  backgroundColor: ticket.complainantType === 'CUSTOMER' ? '#e0f2fe' : '#f3e8ff',
                  color: ticket.complainantType === 'CUSTOMER' ? '#0369a1' : '#7e22ce',
                  display: 'flex',
                  alignItems: 'center',
                  justifyContent: 'center',
                  fontWeight: 700,
                  fontSize: '14px',
                  flexShrink: 0,
                }}
              >
                {displayName ? displayName.charAt(0).toUpperCase() : (isWorker ? 'W' : 'C')}
              </div>

              <div style={{ minWidth: 0, flex: '1 1 auto' }}>
                <div style={{ display: 'flex', alignItems: 'center', gap: '8px', flexWrap: 'wrap' }}>
                  <h2
                    id="ticket-chat-title"
                    style={{
                      fontSize: '15px',
                      fontWeight: 700,
                      color: 'var(--color-text-primary, #0f172a)',
                      margin: 0,
                      letterSpacing: '-0.01em',
                      wordBreak: 'break-word',
                    }}
                  >
                    {displayName}
                  </h2>
                  <h3
                    style={{
                      fontSize: '12px',
                      fontWeight: 500,
                      color: 'var(--color-text-secondary, #64748b)',
                      margin: 0,
                      wordBreak: 'break-word',
                    }}
                  >
                    Grievance Case: {ticket.id}
                  </h3>

                  <span
                    style={{
                      fontSize: '11px',
                      padding: '1px 8px',
                      borderRadius: '9999px',
                      backgroundColor: ticket.complainantType === 'CUSTOMER' ? '#e0f2fe' : '#f3e8ff',
                      color: ticket.complainantType === 'CUSTOMER' ? '#0369a1' : '#7e22ce',
                      fontWeight: 700,
                      textTransform: 'uppercase',
                      letterSpacing: '0.04em',
                    }}
                  >
                    {ticket.complainantType}
                  </span>

                  <span
                    style={{
                      fontSize: '12px',
                      color: 'var(--color-text-secondary, #64748b)',
                      fontFamily: 'monospace',
                      fontWeight: 600,
                    }}
                  >
                    #{ticket.id}
                  </span>

                  {!canManage && (
                    <span
                      style={{
                        fontSize: '11px',
                        padding: '1px 8px',
                        borderRadius: '4px',
                        backgroundColor: '#f1f5f9',
                        color: '#475569',
                        fontWeight: 600,
                      }}
                    >
                      Read-Only Inspection
                    </span>
                  )}
                </div>

                <div
                  style={{
                    fontSize: '12px',
                    color: 'var(--color-text-secondary, #64748b)',
                    marginTop: '2px',
                    whiteSpace: 'nowrap',
                    overflow: 'hidden',
                    textOverflow: 'ellipsis',
                  }}
                >
                  {(() => {
                    const svc = (ticket.serviceCategory || '').trim();
                    const cleanSvc = svc.toLowerCase() === '[object object]' ? '' : svc;
                    const rawDispute = typeof ticket.disputeCategory === 'string'
                      ? ticket.disputeCategory.replace(/_/g, ' ').trim()
                      : '';
                    const cleanDispute = rawDispute.toLowerCase() === '[object object]' ? '' : rawDispute;
                    const showDispute = Boolean(cleanDispute) && cleanDispute.toLowerCase() !== cleanSvc.toLowerCase();
                    return (
                      <>
                        <span>{cleanSvc || cleanDispute || 'Support'}</span>
                        {showDispute && (
                          <>
                            <span style={{ margin: '0 5px' }}>•</span>
                            <span>{cleanDispute}</span>
                          </>
                        )}
                      </>
                    );
                  })()}
                </div>
              </div>
            </div>

            {/* Pinned Top-Right Close Button */}
            <button
              type="button"
              data-testid="close-ticket-modal-button"
              onClick={onClose}
              className="modal-close-btn"
              aria-label="Close ticket modal"
              title="Close ticket modal"
            >
              <X size={18} />
            </button>
          </div>

          {/* Quick Actions Row below: Status, Priority, SLA & Modal Action Controls */}
          <div style={{ display: 'flex', alignItems: 'center', gap: '8px', flexWrap: 'wrap', width: '100%' }}>
            <StatusBadge status={ticket.status} />

            {/* Editable Priority if Open/In-Progress */}
            {!isClosed && canManage ? (
              <div style={{ display: 'inline-flex', alignItems: 'center' }}>
                <CustomSelect
                  value={ticket.priority || ''}
                  placeholder="Not Set"
                  onChange={(val) => {
                    if (val) priorityMutation.mutate(val as 'LOW' | 'MEDIUM' | 'HIGH');
                  }}
                  options={[
                    { value: 'LOW', label: 'Low Priority' },
                    { value: 'MEDIUM', label: 'Medium Priority' },
                    { value: 'HIGH', label: 'High Priority' },
                  ]}
                  ariaLabel="Select ticket priority"
                  minWidth="120px"
                />
              </div>
            ) : (
              <span
                style={{
                  fontSize: '11px',
                  padding: '4px 8px',
                  borderRadius: '6px',
                  backgroundColor: '#f1f5f9',
                  color: '#475569',
                  fontWeight: 600,
                }}
              >
                {ticket.priority ? `${ticket.priority} Priority` : 'Not Set'}
              </span>
            )}

            {/* Update Emergency Contact Action for Worker Emergency Contact Update Requests */}
            {!isClosed && canUpdateEmergencyContact && isEmergencyContactRequest && (
              <button
                type="button"
                data-testid="open-update-emergency-contact-btn"
                aria-label="Update Emergency Contact"
                onClick={() => {
                  setEmergencyUpdateSuccess(null);
                  setIsEmergencyUpdateOpen(true);
                }}
                style={{
                  padding: '6px 12px',
                  borderRadius: '8px',
                  border: '1px solid #0f766e',
                  backgroundColor: '#f0fdfa',
                  color: '#0f766e',
                  fontSize: '12px',
                  fontWeight: 600,
                  cursor: 'pointer',
                  display: 'inline-flex',
                  alignItems: 'center',
                  gap: '5px',
                  boxShadow: '0 1px 2px rgba(0, 0, 0, 0.05)',
                }}
                title="Update this worker's emergency contact number on profile"
              >
                <Phone size={13} />
                <span>Update Emergency Contact</span>
              </button>
            )}

            {/* Resolve Conversation Button */}
            {canResolveCurrentTicket && onOpenResolve && (
              <button
                type="button"
                aria-label="Mark Resolved"
                onClick={() => onOpenResolve(ticket)}
                style={{
                  padding: '6px 12px',
                  borderRadius: '8px',
                  border: '1px solid #16a34a',
                  backgroundColor: '#16a34a',
                  color: '#ffffff',
                  fontSize: '12px',
                  fontWeight: 600,
                  cursor: 'pointer',
                  display: 'inline-flex',
                  alignItems: 'center',
                  gap: '4px',
                  boxShadow: '0 1px 2px rgba(0, 0, 0, 0.05)',
                  transition: 'background-color 0.15s ease',
                }}
                onMouseEnter={(e) => {
                  e.currentTarget.style.backgroundColor = '#15803d';
                }}
                onMouseLeave={(e) => {
                  e.currentTarget.style.backgroundColor = '#16a34a';
                }}
              >
                <CheckCircle2 size={13} />
                <span>Resolve Ticket</span>
              </button>
            )}

            {/* Escalate to Operations Action Button */}
            {!isClosed && !isEscalated && canManage && onOpenEscalate && (
              <button
                type="button"
                data-testid="ticket-detail-escalate-btn"
                aria-label={escalationConfig.actionAriaLabel}
                onClick={() => onOpenEscalate(ticket)}
                style={{
                  padding: '6px 10px',
                  borderRadius: '8px',
                  border: '1px solid #fecaca',
                  backgroundColor: '#fff1f2',
                  color: '#be123c',
                  fontSize: '12px',
                  fontWeight: 600,
                  cursor: 'pointer',
                  display: 'inline-flex',
                  alignItems: 'center',
                  gap: '4px',
                }}
                title={escalationConfig.actionTitle}
              >
                <ArrowUpRight size={13} />
                <span>{escalationConfig.actionLabel}</span>
              </button>
            )}
          </div>
        </div>

        {/* =========================================================================
            CONTEXT RIBBON: Complainant details, Booking Ref & SLA Tracking
            ========================================================================= */}
        <div
          style={{
            padding: '8px 20px',
            backgroundColor: '#ffffff',
            borderBottom: '1px solid var(--color-border-subtle, #f1f5f9)',
            display: 'flex',
            alignItems: 'center',
            justifyContent: 'space-between',
            fontSize: '12px',
            color: 'var(--color-text-secondary, #475569)',
            flexWrap: 'wrap',
            gap: '8px',
          }}
        >
          <div style={{ display: 'flex', alignItems: 'center', gap: '14px', flexWrap: 'wrap' }}>
            {/* Phone */}
            <div style={{ display: 'flex', alignItems: 'center', gap: '5px' }}>
              <Phone size={12} color="var(--color-primary, #0f766e)" />
              <MaskedPhoneText
                phone={ticket.complainantPhoneMasked}
                entityId={ticket.complainantId}
                entityType={ticket.complainantType === 'WORKER' ? 'worker' : 'customer'}
                textStyle={{ color: 'var(--color-text-primary, #0f172a)', fontWeight: 700 }}
              />
            </div>

            {/* Linked Booking */}
            {ticket.bookingRef && (
              <div style={{ display: 'flex', alignItems: 'center', gap: '5px' }}>
                <Briefcase size={12} color="#64748b" />
                <span>
                  Booking:{' '}
                  {canViewBookings ? (
                    <button
                      type="button"
                      onClick={() => {
                        const target = `/bookings?search=${encodeURIComponent(ticket.bookingRef!)}`;
                        onClose();
                        if (navigationContext?.navigator) {
                          navigationContext.navigator.push(target);
                        } else if (typeof window !== 'undefined') {
                          window.location.assign(target);
                        }
                      }}
                      style={{
                        background: 'none',
                        border: 'none',
                        padding: 0,
                        color: 'var(--color-primary, #0f766e)',
                        fontFamily: 'monospace',
                        fontWeight: 700,
                        cursor: 'pointer',
                        textDecoration: 'underline',
                        fontSize: '12px',
                      }}
                      title="Open linked booking in Booking Management"
                    >
                      {ticket.bookingRef}
                    </button>
                  ) : (
                    <strong style={{ color: 'var(--color-text-primary, #0f172a)', fontFamily: 'monospace' }}>
                      {ticket.bookingRef}
                    </strong>
                  )}
                </span>
              </div>
            )}

            {/* Subject Worker if available */}
            {ticket.subjectWorkerName && (
              <div style={{ display: 'flex', alignItems: 'center', gap: '5px' }}>
                <User size={12} color="#64748b" />
                <span>
                  Worker:{' '}
                  <strong style={{ color: 'var(--color-text-primary, #0f172a)' }}>
                    {ticket.subjectWorkerName}
                  </strong>
                </span>
              </div>
            )}
          </div>

          {/* SLA Tracking Pill & Intake Timestamp */}
          <div style={{ display: 'flex', alignItems: 'center', gap: '10px' }}>
            <div
              style={{
                display: 'inline-flex',
                alignItems: 'center',
                gap: '5px',
                padding: '2px 8px',
                borderRadius: '9999px',
                backgroundColor: slaTheme.badgeBg,
                color: slaTheme.badgeText,
                fontSize: '11px',
                fontWeight: 600,
                border: `1px solid ${slaTheme.border}`,
              }}
            >
              {slaTheme.icon}
              <span>{ticket.slaRemainingText || `SLA: ${ticket.slaStatus}`}</span>
            </div>

            <div style={{ display: 'flex', alignItems: 'center', gap: '4px', fontSize: '11px' }}>
              <Calendar size={11} style={{ opacity: 0.7 }} />
              <span>Intake: {formatDateTimeIST(ticket.createdAt)}</span>
            </div>
          </div>
        </div>

        {/* Action Feedback Banner */}
        {actionFeedback && (
          <div
            role={actionFeedback.type === 'error' ? 'alert' : 'status'}
            data-testid="ticket-modal-action-feedback"
            style={{
              padding: '8px 20px',
              backgroundColor: actionFeedback.type === 'success' ? '#f0fdf4' : '#fef2f2',
              borderBottom: `1px solid ${actionFeedback.type === 'success' ? '#bbf7d0' : '#fecaca'}`,
              color: actionFeedback.type === 'success' ? '#166534' : '#b91c1c',
              fontSize: '12px',
              fontWeight: 600,
              display: 'flex',
              alignItems: 'center',
              justifyContent: 'space-between',
              gap: '8px',
            }}
          >
            <span>{actionFeedback.message}</span>
            {onDismissActionFeedback && (
              <button
                type="button"
                onClick={onDismissActionFeedback}
                style={{
                  background: 'none',
                  border: 'none',
                  color: actionFeedback.type === 'success' ? '#166534' : '#b91c1c',
                  cursor: 'pointer',
                  fontWeight: 700,
                }}
              >
                Dismiss
              </button>
            )}
          </div>
        )}

        {/* Emergency Contact Update Success Banner */}
        {emergencyUpdateSuccess && (
          <div
            role="status"
            data-testid="emergency-contact-update-banner"
            style={{
              padding: '8px 20px',
              backgroundColor: '#f0fdf4',
              borderBottom: '1px solid #bbf7d0',
              color: '#166534',
              fontSize: '12px',
              display: 'flex',
              alignItems: 'center',
              justifyContent: 'space-between',
            }}
          >
            <span>{emergencyUpdateSuccess}</span>
            <button
              type="button"
              onClick={() => setEmergencyUpdateSuccess(null)}
              style={{ background: 'none', border: 'none', color: '#166534', cursor: 'pointer', fontWeight: 700 }}
            >
              Dismiss
            </button>
          </div>
        )}

        {/* Stale Warning Banner */}
        {staleWarning && (
          <div
            style={{
              padding: '8px 20px',
              backgroundColor: '#fffbeb',
              borderBottom: '1px solid #fde68a',
              color: '#92400e',
              fontSize: '12px',
              display: 'flex',
              alignItems: 'center',
              justifyContent: 'space-between',
            }}
          >
            <span>{staleWarning}</span>
            <button
              type="button"
              onClick={() => setStaleWarning(null)}
              style={{ background: 'none', border: 'none', color: '#92400e', cursor: 'pointer', fontWeight: 700 }}
            >
              Dismiss
            </button>
          </div>
        )}

        {/* =========================================================================
            CHAT & AUDIT ACTIVITY AREA: Escalation Summary + Chronological Timeline
            ========================================================================= */}
        <div
          className="modal-scrollable-body"
          style={{
            flex: 1,
            minHeight: 0,
            overflowY: 'auto',
            padding: '16px 20px',
            backgroundColor: '#f8fafc',
            display: 'flex',
            flexDirection: 'column',
            gap: '12px',
            overscrollBehavior: 'contain',
          }}
        >
          {/* Escalation Overview Card when Ticket is Escalated */}
          {escalationOverview && (
            <div
              data-testid="escalation-summary-card"
              style={{
                padding: '14px 16px',
                borderRadius: '12px',
                backgroundColor: '#fff5f5',
                border: '1px solid #fecdd3',
                boxShadow: '0 1px 3px rgba(190, 18, 60, 0.06)',
                display: 'flex',
                flexDirection: 'column',
                gap: '10px',
              }}
            >
              <div
                style={{
                  display: 'flex',
                  alignItems: 'center',
                  justifyContent: 'space-between',
                  flexWrap: 'wrap',
                  gap: '8px',
                  borderBottom: '1px solid #ffe4e6',
                  paddingBottom: '8px',
                }}
              >
                <div style={{ display: 'flex', alignItems: 'center', gap: '8px' }}>
                  <ShieldAlert size={16} color="#be123c" />
                  <span style={{ fontSize: '13px', fontWeight: 700, color: '#9f1239' }}>
                    Escalation Summary
                  </span>
                  <span
                    style={{
                      fontSize: '11px',
                      fontWeight: 700,
                      padding: '2px 8px',
                      borderRadius: '9999px',
                      backgroundColor: '#ffe4e6',
                      color: '#9f1239',
                      border: '1px solid #fecdd3',
                    }}
                  >
                    {escalationOverview.statusLabel}
                  </span>
                </div>
              </div>

              <div
                style={{
                  display: 'grid',
                  gridTemplateColumns: 'repeat(auto-fit, minmax(210px, 1fr))',
                  gap: '10px',
                  fontSize: '12px',
                }}
              >
                <div>
                  <div style={{ fontSize: '10px', fontWeight: 700, textTransform: 'uppercase', color: '#9f1239', letterSpacing: '0.04em' }}>
                    Initiated By
                  </div>
                  <div style={{ fontWeight: 600, color: '#0f172a', marginTop: '2px' }}>
                    {escalationOverview.initiatedByName}
                    {escalationOverview.initiatedByRole && (
                      <span style={{ color: '#64748b', fontWeight: 500 }}>
                        {' '}• {escalationOverview.initiatedByRole}
                      </span>
                    )}
                  </div>
                </div>

                <div>
                  <div style={{ fontSize: '10px', fontWeight: 700, textTransform: 'uppercase', color: '#9f1239', letterSpacing: '0.04em' }}>
                    Escalated Time
                  </div>
                  <div style={{ fontWeight: 600, color: '#0f172a', marginTop: '2px' }}>
                    {escalationOverview.escalatedAt ? formatDateTimeIST(escalationOverview.escalatedAt) : 'Not recorded'}
                  </div>
                </div>

                <div>
                  <div style={{ fontSize: '10px', fontWeight: 700, textTransform: 'uppercase', color: '#9f1239', letterSpacing: '0.04em' }}>
                    Current Ticket Owner
                  </div>
                  <div style={{ fontWeight: 600, color: '#0f172a', marginTop: '2px' }}>
                    {escalationOverview.currentTicketOwner}
                  </div>
                </div>
              </div>

              <div
                style={{
                  padding: '8px 10px',
                  borderRadius: '8px',
                  backgroundColor: '#ffffff',
                  border: '1px solid #ffe4e6',
                  fontSize: '12px',
                  color: '#1e293b',
                  lineHeight: 1.5,
                }}
              >
                <span style={{ fontWeight: 700, color: '#9f1239' }}>Escalation Reason: </span>
                <span>{escalationOverview.reason}</span>
              </div>

              {!escalationOverview.hasAssignedOwner && (
                <div
                  style={{
                    fontSize: '11px',
                    color: '#881337',
                    lineHeight: 1.45,
                  }}
                >
                  Status is Escalated; no specific Operations owner is assigned in the backend ticket record.
                </div>
              )}
            </div>
          )}

          {/* Loading Indicator */}
          {isLoadingMessages && timelineEntries.length <= 1 && (
            <div style={{ display: 'flex', justifyContent: 'center', padding: '12px 0' }}>
              <Loader2 size={22} className="animate-spin" color="var(--color-primary, #0f766e)" />
            </div>
          )}

          {/* Error Notice */}
          {isMessagesError && (
            <div
              style={{
                padding: '10px 14px',
                borderRadius: '8px',
                backgroundColor: '#fef2f2',
                border: '1px solid #fecaca',
                color: '#b91c1c',
                fontSize: '12px',
                textAlign: 'center',
              }}
            >
              Failed to load recent conversation messages. Real-time chat history may be delayed.
            </div>
          )}

          {/* Chronological Unified Timeline */}
          {timelineEntries.map((entry) => {
            if (entry.kind === 'GRIEVANCE') {
              return (
                <div
                  key={entry.id}
                  style={{
                    display: 'flex',
                    flexDirection: 'column',
                    alignItems: 'flex-start',
                    maxWidth: '82%',
                  }}
                >
                  <div
                    style={{
                      fontSize: '11px',
                      fontWeight: 600,
                      color: 'var(--color-text-secondary, #64748b)',
                      marginBottom: '4px',
                      display: 'flex',
                      alignItems: 'center',
                      gap: '6px',
                      flexWrap: 'wrap',
                    }}
                  >
                    <span>{entry.actorName}</span>
                    <span style={{ fontSize: '10px', color: '#94a3b8' }}>•</span>
                    <span style={{ color: '#0369a1', fontWeight: 600 }}>{entry.title}</span>
                    <span style={{ fontSize: '10px', color: '#94a3b8' }}>•</span>
                    <span>{formatDateTimeIST(entry.createdAt)}</span>
                  </div>

                  <div
                    style={{
                      padding: '12px 16px',
                      backgroundColor: '#ffffff',
                      color: '#0f172a',
                      borderRadius: '16px 16px 16px 4px',
                      border: '1px solid #e2e8f0',
                      boxShadow: '0 1px 3px rgba(0, 0, 0, 0.04)',
                      fontSize: '13px',
                      lineHeight: 1.55,
                      whiteSpace: 'pre-wrap',
                    }}
                  >
                    {entry.body}
                  </div>
                </div>
              );
            }

            if (entry.kind === 'ESCALATION_EVENT') {
              return (
                <div
                  key={entry.id}
                  data-testid="timeline-escalation-event"
                  style={{
                    alignSelf: 'center',
                    maxWidth: '88%',
                    width: '100%',
                    margin: '4px 0',
                    padding: '10px 14px',
                    borderRadius: '10px',
                    backgroundColor: '#fff1f2',
                    border: '1px solid #fecdd3',
                    boxShadow: '0 1px 2px rgba(190, 18, 60, 0.05)',
                  }}
                >
                  <div
                    style={{
                      display: 'flex',
                      alignItems: 'center',
                      justifyContent: 'space-between',
                      flexWrap: 'wrap',
                      gap: '6px',
                      marginBottom: '4px',
                      fontSize: '11px',
                      color: '#9f1239',
                    }}
                  >
                    <div style={{ display: 'flex', alignItems: 'center', gap: '6px', fontWeight: 700, flexWrap: 'wrap' }}>
                      <ShieldAlert size={13} color="#be123c" />
                      <span>{entry.title}</span>
                      <span
                        style={{
                          fontSize: '10px',
                          padding: '1px 6px',
                          borderRadius: '4px',
                          backgroundColor: '#ffe4e6',
                          color: '#9f1239',
                          fontWeight: 600,
                        }}
                      >
                        {entry.badgeLabel || 'Escalated'}
                      </span>
                      {entry.isPrivate && (
                        <span style={{ fontSize: '10px', color: '#be123c', fontWeight: 600 }}>
                          • Private • Staff-Only
                        </span>
                      )}
                    </div>
                    <span>{formatDateTimeIST(entry.createdAt)}</span>
                  </div>

                  <div style={{ fontSize: '12px', color: '#881337', lineHeight: 1.5, whiteSpace: 'pre-wrap' }}>
                    {entry.body}
                  </div>
                  <div style={{ marginTop: '4px', fontSize: '11px', color: '#9f1239', display: 'flex', flexWrap: 'wrap', gap: '8px' }}>
                    <span>
                      Actor: <strong>{entry.actorName}</strong>
                      {entry.actorRole ? ` (${entry.actorRole})` : ''}
                    </span>
                    {entry.secondaryText && <span>• {entry.secondaryText}</span>}
                  </div>
                </div>
              );
            }

            if (entry.kind === 'RESOLUTION_EVENT') {
              return (
                <div
                  key={entry.id}
                  style={{
                    alignSelf: 'center',
                    maxWidth: '88%',
                    width: '100%',
                    margin: '4px 0',
                    padding: '10px 14px',
                    borderRadius: '10px',
                    backgroundColor: '#f0fdf4',
                    border: '1px solid #bbf7d0',
                    boxShadow: '0 1px 2px rgba(22, 163, 74, 0.04)',
                  }}
                >
                  <div
                    style={{
                      display: 'flex',
                      alignItems: 'center',
                      justifyContent: 'space-between',
                      flexWrap: 'wrap',
                      gap: '6px',
                      marginBottom: '4px',
                      fontSize: '11px',
                      color: '#166534',
                    }}
                  >
                    <div style={{ display: 'flex', alignItems: 'center', gap: '6px', fontWeight: 700, flexWrap: 'wrap' }}>
                      {entry.isPrivate && <Lock size={12} color="#15803d" aria-hidden="true" />}
                      <span>{entry.title}</span>
                      <span
                        style={{
                          fontSize: '10px',
                          padding: '1px 6px',
                          borderRadius: '4px',
                          backgroundColor: entry.isPrivate ? '#dcfce7' : '#e0f2fe',
                          color: entry.isPrivate ? '#166534' : '#075985',
                          fontWeight: 600,
                        }}
                      >
                        {entry.isPrivate
                          ? entry.badgeLabel || 'Private • Staff-Only'
                          : entry.badgeLabel || 'Visible to Customer'}
                      </span>
                    </div>
                    <span>{formatDateTimeIST(entry.createdAt)}</span>
                  </div>

                  <div style={{ fontSize: '12px', color: '#14532d', lineHeight: 1.5, whiteSpace: 'pre-wrap' }}>
                    {entry.body}
                  </div>
                  <div style={{ marginTop: '4px', fontSize: '11px', color: '#15803d', display: 'flex', flexWrap: 'wrap', gap: '8px' }}>
                    <span>
                      Actor: <strong>{entry.actorName}</strong>
                      {entry.actorRole ? ` (${entry.actorRole})` : ''}
                    </span>
                    {entry.secondaryText && <span>• {entry.secondaryText}</span>}
                  </div>
                </div>
              );
            }

            if (entry.kind === 'LIFECYCLE_EVENT') {
              return (
                <div
                  key={entry.id}
                  data-testid="timeline-lifecycle-event"
                  style={{
                    alignSelf: 'center',
                    maxWidth: '88%',
                    width: '100%',
                    margin: '2px 0',
                    padding: '8px 14px',
                    borderRadius: '10px',
                    backgroundColor: '#ffffff',
                    border: '1px solid #e2e8f0',
                    boxShadow: '0 1px 2px rgba(15, 23, 42, 0.02)',
                  }}
                >
                  <div
                    style={{
                      display: 'flex',
                      alignItems: 'center',
                      justifyContent: 'space-between',
                      flexWrap: 'wrap',
                      gap: '6px',
                      fontSize: '11px',
                      color: '#475569',
                      marginBottom: '3px',
                    }}
                  >
                    <div style={{ display: 'flex', alignItems: 'center', gap: '6px', fontWeight: 700, flexWrap: 'wrap' }}>
                      <History size={12} color="#64748b" />
                      <span>{entry.title}</span>
                      {entry.badgeLabel && (
                        <span
                          style={{
                            fontSize: '10px',
                            padding: '1px 6px',
                            borderRadius: '4px',
                            backgroundColor: '#f1f5f9',
                            color: '#334155',
                            fontWeight: 600,
                          }}
                        >
                          {entry.badgeLabel}
                        </span>
                      )}
                    </div>
                    <span>{formatDateTimeIST(entry.createdAt)}</span>
                  </div>

                  <div style={{ fontSize: '12px', color: '#1e293b', lineHeight: 1.45 }}>
                    {entry.body}
                  </div>
                  <div style={{ marginTop: '3px', fontSize: '11px', color: '#64748b', display: 'flex', flexWrap: 'wrap', gap: '8px' }}>
                    <span>
                      Actor: <strong>{entry.actorName}</strong>
                      {entry.actorRole ? ` (${entry.actorRole})` : ''}
                    </span>
                    {entry.secondaryText && <span>• {entry.secondaryText}</span>}
                  </div>
                </div>
              );
            }

            if (entry.kind === 'INTERNAL_NOTE') {
              return (
                <div
                  key={entry.id}
                  style={{
                    alignSelf: 'center',
                    maxWidth: '88%',
                    width: '100%',
                    margin: '4px 0',
                    padding: '10px 14px',
                    borderRadius: '10px',
                    backgroundColor: '#fffbeb',
                    border: '1px solid #fde68a',
                    boxShadow: '0 1px 2px rgba(0,0,0,0.03)',
                  }}
                >
                  <div
                    style={{
                      display: 'flex',
                      alignItems: 'center',
                      justifyContent: 'space-between',
                      flexWrap: 'wrap',
                      gap: '6px',
                      marginBottom: '4px',
                      fontSize: '11px',
                      color: '#92400e',
                    }}
                  >
                    <div style={{ display: 'flex', alignItems: 'center', gap: '6px', fontWeight: 700, flexWrap: 'wrap' }}>
                      <Lock size={12} color="#b45309" />
                      <span>{entry.title}</span>
                      <span
                        style={{
                          fontSize: '10px',
                          padding: '1px 5px',
                          borderRadius: '4px',
                          backgroundColor: '#fef3c7',
                          color: '#78350f',
                          fontWeight: 600,
                        }}
                      >
                        Private • Staff-Only
                      </span>
                      {entry.secondaryText && (
                        <span style={{ fontSize: '10px', fontWeight: 600, color: '#92400e' }}>
                          • {entry.secondaryText}
                        </span>
                      )}
                    </div>
                    <span>{formatDateTimeIST(entry.createdAt)}</span>
                  </div>

                  <div style={{ fontSize: '12px', color: '#78350f', lineHeight: 1.5, whiteSpace: 'pre-wrap' }}>
                    {entry.body}
                  </div>
                  <div style={{ marginTop: '4px', fontSize: '11px', color: '#92400e' }}>
                    Actor: <strong>{entry.actorName}</strong>
                    {entry.actorRole ? ` (${entry.actorRole})` : ''}
                  </div>
                </div>
              );
            }

            if (entry.kind === 'STAFF_REPLY') {
              return (
                <div
                  key={entry.id}
                  style={{
                    display: 'flex',
                    flexDirection: 'column',
                    alignItems: 'flex-end',
                    maxWidth: '80%',
                    alignSelf: 'flex-end',
                  }}
                >
                  <div
                    style={{
                      fontSize: '11px',
                      color: 'var(--color-text-secondary, #64748b)',
                      marginBottom: '3px',
                      display: 'flex',
                      alignItems: 'center',
                      gap: '6px',
                    }}
                  >
                    <span style={{ fontWeight: 600, color: '#0f766e' }}>Support Team</span>
                    <span
                      style={{
                        fontSize: '10px',
                        padding: '1px 5px',
                        borderRadius: '4px',
                        backgroundColor: '#f0fdfa',
                        color: '#0f766e',
                        fontWeight: 600,
                      }}
                    >
                      Staff Reply
                    </span>
                    <span style={{ fontSize: '10px', color: '#94a3b8' }}>•</span>
                    <span>{formatDateTimeIST(entry.createdAt)}</span>
                  </div>

                  <div
                    style={{
                      padding: '10px 14px',
                      backgroundColor: 'var(--color-primary, #0f766e)',
                      color: '#ffffff',
                      borderRadius: '16px 16px 4px 16px',
                      boxShadow: '0 1px 3px rgba(15, 118, 110, 0.2)',
                      fontSize: '13px',
                      lineHeight: 1.5,
                      whiteSpace: 'pre-wrap',
                      wordBreak: 'break-word',
                    }}
                  >
                    {entry.body}
                  </div>
                </div>
              );
            }

            return (
              <div
                key={entry.id}
                style={{
                  display: 'flex',
                  flexDirection: 'column',
                  alignItems: 'flex-start',
                  maxWidth: '80%',
                  alignSelf: 'flex-start',
                }}
              >
                <div
                  style={{
                    fontSize: '11px',
                    color: 'var(--color-text-secondary, #64748b)',
                    marginBottom: '3px',
                    display: 'flex',
                    alignItems: 'center',
                    gap: '6px',
                    flexWrap: 'wrap',
                  }}
                >
                  <span style={{ fontWeight: 600 }}>{entry.title}</span>
                  {entry.badgeLabel && (
                    <span
                      style={{
                        fontSize: '10px',
                        padding: '1px 5px',
                        borderRadius: '4px',
                        backgroundColor: entry.kind === 'WORKER_MESSAGE' ? '#f3e8ff' : '#e0f2fe',
                        color: entry.kind === 'WORKER_MESSAGE' ? '#7e22ce' : '#0369a1',
                        fontWeight: 600,
                      }}
                    >
                      {entry.badgeLabel}
                    </span>
                  )}
                  <span style={{ fontSize: '10px', color: '#94a3b8' }}>•</span>
                  <span>{formatDateTimeIST(entry.createdAt)}</span>
                </div>

                <div
                  style={{
                    padding: '10px 14px',
                    backgroundColor: '#ffffff',
                    color: '#0f172a',
                    borderRadius: '16px 16px 16px 4px',
                    border: '1px solid #e2e8f0',
                    boxShadow: '0 1px 2px rgba(0, 0, 0, 0.04)',
                    fontSize: '13px',
                    lineHeight: 1.5,
                    whiteSpace: 'pre-wrap',
                    wordBreak: 'break-word',
                  }}
                >
                  {entry.body}
                </div>
              </div>
            );
          })}

          <div ref={messagesEndRef} />
        </div>

        {/* =========================================================================
            MESSAGE COMPOSER & CASE CONTROLS
            ========================================================================= */}
        <div
          style={{
            padding: '14px 20px',
            backgroundColor: '#ffffff',
            borderTop: '1px solid var(--color-border, #e2e8f0)',
          }}
        >
          {/* Error Message Alert */}
          {errorMessage && (
            <div
              style={{
                marginBottom: '10px',
                padding: '8px 12px',
                borderRadius: '8px',
                backgroundColor: '#fef2f2',
                border: '1px solid #fecaca',
                color: '#b91c1c',
                fontSize: '12px',
                display: 'flex',
                alignItems: 'center',
                justifyContent: 'space-between',
              }}
            >
              <span>{errorMessage}</span>
              <button
                type="button"
                onClick={() => setErrorMessage(null)}
                style={{ background: 'none', border: 'none', color: '#b91c1c', cursor: 'pointer', fontWeight: 700 }}
              >
                ×
              </button>
            </div>
          )}

          {isClosed ? (
            /* Closed / Resolved Read-Only Banner */
            <div
              style={{
                padding: '14px 16px',
                borderRadius: '10px',
                backgroundColor: '#f8fafc',
                border: '1px dashed var(--color-border, #cbd5e1)',
                textAlign: 'center',
                color: 'var(--color-text-secondary, #64748b)',
                fontSize: '13px',
                display: 'flex',
                alignItems: 'center',
                justifyContent: 'center',
                gap: '8px',
              }}
            >
              <CheckCircle2 size={16} color="#16a34a" />
              <span>
                This grievance case has been <strong>{ticket.status === 'CLOSED' ? 'RESOLVED' : ticket.status}</strong>. The conversation is archived and read-only.
              </span>
              <button
                type="button"
                data-testid="bottom-close-ticket-modal-button"
                onClick={onClose}
                style={{
                  marginLeft: '8px',
                  padding: '4px 10px',
                  borderRadius: '6px',
                  border: '1px solid #cbd5e1',
                  backgroundColor: '#ffffff',
                  fontSize: '12px',
                  cursor: 'pointer',
                }}
              >
                Close
              </button>
            </div>
          ) : !canManage ? (
            /* Read-Only Inspection Notice */
            <div
              style={{
                padding: '14px 16px',
                borderRadius: '10px',
                backgroundColor: '#f8fafc',
                border: '1px dashed var(--color-border, #cbd5e1)',
                display: 'flex',
                alignItems: 'center',
                justifyContent: 'space-between',
                flexWrap: 'wrap',
                gap: '12px',
                color: 'var(--color-text-secondary, #64748b)',
                fontSize: '13px',
              }}
            >
              <div style={{ display: 'flex', alignItems: 'center', gap: '8px', flex: '1 1 auto' }}>
                <Eye size={16} color="var(--color-primary, #0f766e)" />
                <span>
                  <strong>Read-Only Inspection Mode:</strong> You are viewing this support grievance in read-only mode. Interactive replies, note additions, and ticket resolutions are restricted to Support Executives (support.manage).
                </span>
              </div>
              <button
                type="button"
                onClick={onClose}
                style={{
                  padding: '5px 12px',
                  borderRadius: '6px',
                  border: '1px solid #cbd5e1',
                  backgroundColor: '#ffffff',
                  fontSize: '12px',
                  fontWeight: 600,
                  color: 'var(--color-text-primary, #0f172a)',
                  cursor: 'pointer',
                  flexShrink: 0,
                }}
              >
                Close Inspection
              </button>
            </div>
          ) : (
            /* Active Message Composer */
            <div style={{ display: 'flex', flexDirection: 'column', gap: '8px' }}>
              {/* Mode Selector Tabs: Public Reply vs Internal Note */}
              <div style={{ display: 'flex', gap: '6px' }}>
                <button
                  type="button"
                  onClick={() => setIsInternalNote(false)}
                  style={{
                    padding: '4px 10px',
                    borderRadius: '6px',
                    border: '1px solid',
                    borderColor: !isInternalNote ? 'var(--color-primary, #0f766e)' : 'transparent',
                    backgroundColor: !isInternalNote ? '#f0fdfa' : 'transparent',
                    color: !isInternalNote ? '#0f766e' : '#64748b',
                    fontSize: '11px',
                    fontWeight: !isInternalNote ? 700 : 500,
                    cursor: 'pointer',
                    display: 'inline-flex',
                    alignItems: 'center',
                    gap: '4px',
                  }}
                >
                  <MessageSquare size={12} />
                  <span>Reply to {ticket.complainantType === 'CUSTOMER' ? 'Customer' : 'Worker'}</span>
                </button>

                <button
                  type="button"
                  onClick={() => setIsInternalNote(true)}
                  style={{
                    padding: '4px 10px',
                    borderRadius: '6px',
                    border: '1px solid',
                    borderColor: isInternalNote ? '#d97706' : 'transparent',
                    backgroundColor: isInternalNote ? '#fffbeb' : 'transparent',
                    color: isInternalNote ? '#b45309' : '#64748b',
                    fontSize: '11px',
                    fontWeight: isInternalNote ? 700 : 500,
                    cursor: 'pointer',
                    display: 'inline-flex',
                    alignItems: 'center',
                    gap: '4px',
                  }}
                >
                  <Lock size={12} />
                  <span>Internal Note (Staff-Only)</span>
                </button>
              </div>

              {/* Multiline Input & Send Row */}
              <div
                style={{
                  display: 'flex',
                  gap: '8px',
                  alignItems: 'flex-end',
                }}
              >
                <div style={{ flex: 1, position: 'relative' }}>
                  <textarea
                    ref={textareaRef}
                    rows={2}
                    value={messageText}
                    onChange={(e) => setMessageText(e.target.value)}
                    onKeyDown={handleKeyDown}
                    placeholder={
                      isInternalNote
                        ? 'Write an internal staff note...'
                        : `Type a response to ${displayName}...`
                    }
                    style={{
                      width: '100%',
                      padding: '10px 12px',
                      borderRadius: '8px',
                      border: isInternalNote
                        ? '1px solid #fde68a'
                        : '1px solid var(--color-border, #cbd5e1)',
                      backgroundColor: isInternalNote ? '#fffdf7' : '#ffffff',
                      fontSize: '13px',
                      fontFamily: 'inherit',
                      color: 'var(--color-text-primary, #0f172a)',
                      outline: 'none',
                      lineHeight: 1.45,
                      boxSizing: 'border-box',
                      resize: 'none',
                      minHeight: '56px',
                    }}
                    aria-label={isInternalNote ? 'Internal note text' : 'Support reply text'}
                  />
                </div>

                <button
                  type="button"
                  disabled={!messageText.trim() || sendMutation.isPending}
                  onClick={handleSendMessage}
                  aria-label={isInternalNote ? 'Log Note' : 'Send Message'}
                  style={{
                    height: '56px',
                    padding: '0 18px',
                    borderRadius: '8px',
                    border: 'none',
                    backgroundColor: !messageText.trim()
                      ? '#e2e8f0'
                      : isInternalNote
                      ? '#d97706'
                      : 'var(--color-primary, #0f766e)',
                    color: !messageText.trim() ? '#94a3b8' : '#ffffff',
                    fontSize: '13px',
                    fontWeight: 600,
                    cursor: !messageText.trim() || sendMutation.isPending ? 'not-allowed' : 'pointer',
                    display: 'inline-flex',
                    alignItems: 'center',
                    gap: '6px',
                    flexShrink: 0,
                    transition: 'all 0.15s ease',
                  }}
                >
                  {sendMutation.isPending ? (
                    <Loader2 size={16} className="animate-spin" />
                  ) : (
                    <Send size={15} />
                  )}
                  <span>{isInternalNote ? 'Log Note' : 'Send'}</span>
                </button>
              </div>

              <div
                style={{
                  display: 'flex',
                  justifyContent: 'space-between',
                  alignItems: 'center',
                  fontSize: '11px',
                  color: 'var(--color-text-tertiary, #94a3b8)',
                  paddingLeft: '2px',
                }}
              >
                <span>
                  {isInternalNote
                    ? '🔒 Internal notes are audited and strictly hidden from customers and domestic workers.'
                    : '💬 Replies are dispatched directly to the complainant mobile application.'}
                </span>
              </div>
            </div>
          )}
        </div>
      </div>

      <UpdateEmergencyContactModal
        ticket={ticket}
        messages={detectionMessages}
        isOpen={isEmergencyUpdateOpen}
        onClose={() => setIsEmergencyUpdateOpen(false)}
        onSuccess={(msg) => {
          setEmergencyUpdateSuccess(msg);
          setIsEmergencyUpdateOpen(false);
        }}
      />
    </div>
  );
};
