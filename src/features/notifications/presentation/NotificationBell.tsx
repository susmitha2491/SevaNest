/* global HTMLDivElement, HTMLButtonElement, MouseEvent, Node, KeyboardEvent, CustomEvent */
import React, { useState, useRef, useEffect, useCallback, useMemo } from 'react';
import { useNavigate } from 'react-router-dom';
import { useQuery, useMutation, useQueryClient } from '@tanstack/react-query';
import {
  Bell,
  CheckCircle2,
  CheckCheck,
  Users,
  Briefcase,
  ShieldCheck,
  Calendar,
  Headphones,
  CreditCard,
  AlertTriangle,
  RotateCw,
  X,
  ExternalLink,
  Clock,
  Star,
} from 'lucide-react';
import {
  notificationRepository,
  resolveNotificationNavigation,
  getNotificationActionLabel,
  classifySupportNotificationEvent,
  getSupportNotificationEventLabel,
  formatVerificationCheckDisplayLabel,
  getVerificationNotificationMeta,
} from '../data/notificationRepository';
import {
  NotificationCategory,
  NotificationItem,
  formatNotificationBadgeCount,
} from '../domain/types';
import { useAuthStore } from '../../../core/auth/authStore';
import { env } from '../../../core/config/env';
import { UnauthorizedError } from '../../../core/errors/DomainError';

function formatRelativeTime(isoString: string): string {
  try {
    const diffMs = Date.now() - new Date(isoString).getTime();
    if (isNaN(diffMs) || diffMs < 0) return 'Just now';
    const minutes = Math.floor(diffMs / 60000);
    if (minutes < 1) return 'Just now';
    if (minutes < 60) return `${minutes}m ago`;
    const hours = Math.floor(minutes / 60);
    if (hours < 24) return `${hours}h ago`;
    const days = Math.floor(hours / 24);
    if (days < 7) return `${days}d ago`;
    return new Date(isoString).toLocaleDateString();
  } catch {
    return 'Recently';
  }
}

function isSupportTicketItem(item: NotificationItem): boolean {
  return (
    item.category === 'SUPPORT' ||
    item.route?.type === 'ticket' ||
    Boolean(item.ticketId)
  );
}

function isWorkerVerificationItem(item: NotificationItem): boolean {
  return item.category === 'VERIFICATION' || item.route?.type === 'verification';
}

interface BadgeColors {
  bg: string;
  color: string;
  border: string;
}

function getTonePalette(tone: 'warning' | 'success' | 'danger' | 'info' | 'primary' | 'neutral'): BadgeColors {
  switch (tone) {
    case 'danger':
      return { bg: '#fef2f2', color: '#b91c1c', border: '#fecaca' };
    case 'warning':
      return { bg: '#fffbeb', color: '#b45309', border: '#fde68a' };
    case 'success':
      return { bg: '#ecfdf5', color: '#047857', border: '#a7f3d0' };
    case 'info':
      return { bg: '#eff6ff', color: '#1d4ed8', border: '#bfdbfe' };
    case 'primary':
      return { bg: '#f0fdfa', color: '#0f766e', border: '#99f6e4' };
    case 'neutral':
    default:
      return { bg: '#f1f5f9', color: '#334155', border: '#cbd5e1' };
  }
}

function getSupportPriorityBadge(priority?: string): ({ label: string } & BadgeColors) | null {
  switch ((priority || '').toUpperCase()) {
    case 'CRITICAL':
      return { label: 'Critical', ...getTonePalette('danger') };
    case 'HIGH':
      return { label: 'High', bg: '#fff7ed', color: '#c2410c', border: '#fed7aa' };
    case 'MEDIUM':
      return { label: 'Medium', ...getTonePalette('warning') };
    case 'LOW':
      return { label: 'Low', ...getTonePalette('neutral') };
    default:
      return null;
  }
}

function getSupportEventBadge(item: NotificationItem): { label: string } & BadgeColors {
  const kind = classifySupportNotificationEvent(
    (item.event || '').toUpperCase(),
    item.title,
    item.body
  );
  const label = getSupportNotificationEventLabel(item.event, item.title, item.body);
  switch (kind) {
    case 'SLA_BREACHED':
    case 'TICKET_ESCALATED':
      return { label, ...getTonePalette('danger') };
    case 'SLA_WARNING':
      return { label, ...getTonePalette('warning') };
    case 'TICKET_ASSIGNED':
    case 'NEW_TICKET':
      return { label, ...getTonePalette('primary') };
    case 'TICKET_MESSAGE':
    case 'TICKET_UPDATED':
    default:
      return { label, ...getTonePalette('neutral') };
  }
}

function sanitizeCardWorkerName(name?: string): string | undefined {
  const trimmed = typeof name === 'string' ? name.trim() : '';
  if (!trimmed) return undefined;
  const lower = trimmed.toLowerCase();
  if (lower === 'worker' || lower === 'user' || lower === 'unknown' || lower === 'n/a') {
    return undefined;
  }
  return trimmed;
}

function formatCompactWorkerId(workerId?: string): string | undefined {
  const trimmed = typeof workerId === 'string' ? workerId.trim() : '';
  if (!trimmed || /^(null|undefined|nan)$/i.test(trimmed)) return undefined;
  return trimmed;
}

interface GeneralNotificationMeta {
  eventLabel: string;
  tone: 'warning' | 'success' | 'danger' | 'info' | 'primary' | 'neutral';
  statusBadge?: { label: string; tone: 'warning' | 'success' | 'danger' | 'info' | 'primary' | 'neutral' };
  actionRequired: string | null;
}

function getGeneralNotificationMeta(item: NotificationItem): GeneralNotificationMeta {
  const ev = (item.event || '').toUpperCase();

  if (item.category === 'BOOKING') {
    if (ev === 'BOOKING_CANCELLED') {
      return {
        eventLabel: 'Booking Cancelled',
        tone: 'danger',
        actionRequired: 'Review cancellation reason',
      };
    }
    if (ev === 'BOOKING_PAYMENT_DUE') {
      return {
        eventLabel: 'Payment Due',
        tone: 'warning',
        actionRequired: 'Follow up on pending payment',
      };
    }
    if (ev === 'REPLACEMENT_UPDATE' || ev === 'REPLACEMENT_REQUESTED' || ev === 'FIND_ANOTHER_WORKER') {
      return {
        eventLabel: 'Replacement Update',
        tone: 'warning',
        statusBadge: item.bookingStatus ? { label: item.bookingStatus, tone: 'warning' } : undefined,
        actionRequired: 'Review replacement request',
      };
    }
    if (ev.startsWith('INTERVIEW_')) {
      return {
        eventLabel: 'Interview Update',
        tone: 'info',
        statusBadge: item.bookingStatus ? { label: item.bookingStatus, tone: 'info' } : undefined,
        actionRequired: 'Review interview status',
      };
    }
    if (ev === 'BOOKING_CONFIRMED' || ev === 'BOOKING_COMPLETED' || ev === 'BOOKING_MATCHED') {
      const label =
        ev === 'BOOKING_CONFIRMED'
          ? 'Booking Confirmed'
          : ev === 'BOOKING_COMPLETED'
            ? 'Booking Completed'
            : 'Worker Matched';
      return {
        eventLabel: label,
        tone: 'success',
        actionRequired: ev === 'BOOKING_MATCHED' ? 'Track customer confirmation' : null,
      };
    }
    return {
      eventLabel: 'Booking Update',
      tone: 'info',
      statusBadge: item.bookingStatus ? { label: item.bookingStatus, tone: 'neutral' } : undefined,
      actionRequired: null,
    };
  }

  if (item.category === 'CUSTOMER') {
    const isSuspended = ev.includes('SUSPEND');
    const isKyc = ev.includes('KYC') || ev.includes('VERIF');
    const statusTone =
      item.customerStatus?.toLowerCase().includes('pending')
        ? 'warning'
        : item.customerStatus?.toLowerCase().includes('verified')
          ? 'success'
          : 'neutral';
    return {
      eventLabel: isSuspended ? 'Account Suspended' : isKyc ? 'Customer KYC' : 'New Customer',
      tone: isSuspended ? 'danger' : 'primary',
      statusBadge: item.customerStatus ? { label: `KYC: ${item.customerStatus}`, tone: statusTone } : undefined,
      actionRequired:
        item.customerStatus?.toLowerCase().includes('pending')
          ? 'Customer verification pending'
          : isSuspended
            ? 'Review customer account'
            : 'Review customer profile',
    };
  }

  if (item.category === 'WORKER') {
    if (ev === 'WORKER_REGISTERED') {
      return {
        eventLabel: 'New Worker',
        tone: 'primary',
        statusBadge: item.workerStatus ? { label: item.workerStatus, tone: 'info' } : undefined,
        actionRequired: 'Review onboarding progress',
      };
    }
    if (ev === 'WORKER_ACTIVATED' || ev === 'WORKER_VERIFIED') {
      return {
        eventLabel: ev === 'WORKER_VERIFIED' ? 'Worker Verified' : 'Worker Activated',
        tone: 'success',
        statusBadge: item.workerStatus ? { label: item.workerStatus, tone: 'success' } : undefined,
        actionRequired: ev === 'WORKER_ACTIVATED' ? 'Confirm operational availability' : null,
      };
    }
    if (ev === 'WORKER_DECLINED' || ev.includes('REJECTED')) {
      return {
        eventLabel: ev === 'WORKER_DECLINED' ? 'Booking Declined' : 'Application Rejected',
        tone: 'warning',
        actionRequired: ev === 'WORKER_DECLINED' ? 'Reassign replacement candidate' : 'Review worker record',
      };
    }
    return {
      eventLabel: ev === 'WORKER_ACCEPTED' ? 'Booking Accepted' : 'Worker Update',
      tone: ev === 'WORKER_ACCEPTED' ? 'success' : 'neutral',
      statusBadge: item.workerStatus ? { label: item.workerStatus, tone: 'neutral' } : undefined,
      actionRequired: null,
    };
  }

  if (item.category === 'PAYMENT') {
    const isFailed = ev === 'PAYMENT_FAILED' || ev === 'PAYMENT_EXCEPTION_ALERT' || item.paymentStatus?.toLowerCase().includes('failed');
    const isPending = ev === 'PAYMENT_UNDER_REVIEW' || ev === 'PAYMENT_REFUND_INITIATED' || item.paymentStatus?.toLowerCase().includes('pending');
    const eventLabel =
      ev === 'PAYMENT_FAILED'
        ? 'Payment Failed'
        : ev === 'PAYMENT_EXCEPTION_ALERT'
          ? 'Payment Exception'
          : ev === 'PAYMENT_REFUND_INITIATED'
            ? 'Refund Initiated'
            : ev === 'PAYMENT_REFUNDED'
              ? 'Refund Completed'
              : ev === 'PAYMENT_UNDER_REVIEW'
                ? 'Under Review'
                : 'Payment Succeeded';
    return {
      eventLabel,
      tone: isFailed ? 'danger' : isPending ? 'warning' : 'success',
      statusBadge: item.paymentStatus ? { label: item.paymentStatus, tone: isFailed ? 'danger' : isPending ? 'warning' : 'success' } : undefined,
      actionRequired: isFailed
        ? 'Investigate payment failure'
        : isPending
          ? 'Monitor payment settlement'
          : null,
    };
  }

  if (item.category === 'ATTENDANCE') {
    const isAlert =
      ev.includes('EXCEPTION') ||
      ev.includes('ABSENT') ||
      ev.includes('LATE') ||
      item.attendanceStatus?.toLowerCase() === 'absent' ||
      item.attendanceStatus?.toLowerCase() === 'late' ||
      item.attendanceStatus?.toLowerCase() === 'exception';
    return {
      eventLabel: ev.includes('ABSENT')
        ? 'Worker Absent'
        : ev.includes('LATE')
          ? 'Late Check-in'
          : ev.includes('EXCEPTION')
            ? 'Attendance Exception'
            : 'Attendance Log',
      tone: isAlert ? 'warning' : 'info',
      statusBadge: item.attendanceStatus
        ? { label: item.attendanceStatus, tone: isAlert ? 'warning' : 'success' }
        : undefined,
      actionRequired: isAlert ? 'Review attendance exception' : 'Verify attendance log',
    };
  }

  if (item.category === 'RATING') {
    const isLow = typeof item.ratingScore === 'number' && item.ratingScore <= 2;
    return {
      eventLabel: 'Rating & Review',
      tone: isLow ? 'warning' : 'info',
      statusBadge:
        typeof item.ratingScore === 'number'
          ? { label: `${item.ratingScore.toFixed(1)} ★`, tone: isLow ? 'warning' : 'success' }
          : undefined,
      actionRequired: isLow ? 'Review low customer feedback' : 'Inspect customer review',
    };
  }

  return {
    eventLabel: 'System Alert',
    tone: 'neutral',
    actionRequired: null,
  };
}

function getCategoryIcon(category: NotificationCategory): React.ReactElement {
  switch (category) {
    case 'CUSTOMER':
      return <Users size={15} color="var(--color-primary)" />;
    case 'WORKER':
      return <Briefcase size={15} color="var(--color-primary)" />;
    case 'VERIFICATION':
      return <ShieldCheck size={15} color="#0284c7" />;
    case 'BOOKING':
      return <Calendar size={15} color="#059669" />;
    case 'ATTENDANCE':
      return <Clock size={15} color="#0284c7" />;
    case 'RATING':
      return <Star size={15} color="#d97706" />;
    case 'SUPPORT':
      return <Headphones size={15} color="#ea580c" />;
    case 'PAYMENT':
      return <CreditCard size={15} color="#7c3aed" />;
    case 'SYSTEM':
    default:
      return <AlertTriangle size={15} color="var(--color-accent)" />;
  }
}

export interface NotificationBellProps {
  /** Override interim REST polling interval (ms); defaults to env.VITE_NOTIFICATION_POLL_INTERVAL_MS. */
  pollIntervalMs?: number;
}

export const NotificationBell: React.FC<NotificationBellProps> = ({ pollIntervalMs }) => {
  const navigate = useNavigate();
  const queryClient = useQueryClient();
  const user = useAuthStore((s) => s.user);
  const isAuthenticated = useAuthStore((s) => s.isAuthenticated);
  const accessToken = useAuthStore((s) => s.accessToken);
  const hasActiveAuth = Boolean(user && isAuthenticated && accessToken);
  const [isOpen, setIsOpen] = useState(false);
  const [filterMode, setFilterMode] = useState<'all' | 'unread'>('all');
  const panelRef = useRef<HTMLDivElement>(null);
  const triggerRef = useRef<HTMLButtonElement>(null);
  const prevUnreadCountRef = useRef<number | null>(null);
  const navigatingNotificationIdRef = useRef<string | null>(null);

  const effectivePollIntervalMs = Math.max(
    1000,
    pollIntervalMs ?? env.VITE_NOTIFICATION_POLL_INTERVAL_MS ?? 10000
  );

  const unreadCountQueryKey = useMemo(
    () => ['notifications', 'unread-count', user?.id, user?.role] as const,
    [user?.id, user?.role]
  );

  // Interim REST polling for unread badge + live list cache sync (backend OpenAPI has no WS/SSE push yet)
  const { data: unreadCount = 0 } = useQuery({
    queryKey: unreadCountQueryKey,
    queryFn: () => notificationRepository.getUnreadCount(),
    staleTime: effectivePollIntervalMs,
    refetchInterval: (query) =>
      hasActiveAuth && !(query.state.error instanceof UnauthorizedError)
        ? effectivePollIntervalMs
        : false,
    refetchIntervalInBackground: false,
    refetchOnMount: true,
    refetchOnWindowFocus: true,
    refetchOnReconnect: true,
    placeholderData: undefined,
    enabled: hasActiveAuth,
  });

  const {
    data: notificationsData,
    isLoading,
    isError,
    error,
    refetch,
  } = useQuery({
    queryKey: ['notifications', 'list', user?.id, user?.role, filterMode],
    queryFn: () => notificationRepository.getNotifications({ unreadOnly: filterMode === 'unread' }),
    staleTime: 0,
    refetchInterval: (query) =>
      hasActiveAuth && isOpen && !(query.state.error instanceof UnauthorizedError)
        ? effectivePollIntervalMs
        : false,
    refetchIntervalInBackground: false,
    refetchOnWindowFocus: true,
    refetchOnReconnect: true,
    placeholderData: undefined,
    enabled: hasActiveAuth && isOpen,
  });

  // Reset cached tracking on logout/user switch
  useEffect(() => {
    prevUnreadCountRef.current = null;
    if (!hasActiveAuth) {
      setIsOpen(false);
    }
  }, [hasActiveAuth, user?.id, user?.role]);

  // Synchronize panel list whenever badge unread count changes (ensures new notifications appear immediately)
  useEffect(() => {
    if (!hasActiveAuth) return;
    if (prevUnreadCountRef.current !== null && prevUnreadCountRef.current !== unreadCount) {
      queryClient.invalidateQueries({
        queryKey: ['notifications', 'list', user?.id, user?.role],
      });
    }
    prevUnreadCountRef.current = unreadCount;
  }, [unreadCount, hasActiveAuth, user?.id, user?.role, queryClient]);

  // Re-sync notifications on tab resume or network reconnection with full listener cleanup
  useEffect(() => {
    if (!hasActiveAuth || typeof window === 'undefined' || typeof document === 'undefined') return;
    const handleSync = () => {
      if (document.visibilityState === 'hidden') return;
      queryClient.invalidateQueries({ queryKey: ['notifications'] });
    };
    window.addEventListener('online', handleSync);
    document.addEventListener('visibilitychange', handleSync);
    return () => {
      window.removeEventListener('online', handleSync);
      document.removeEventListener('visibilitychange', handleSync);
    };
  }, [hasActiveAuth, queryClient]);

  const notifications = useMemo(() => {
    const rawItems = notificationsData?.items || [];
    const seen = new Set<string>();
    return rawItems.filter((item) => {
      if (!item.id) return true;
      if (seen.has(item.id)) return false;
      seen.add(item.id);
      return true;
    });
  }, [notificationsData?.items]);

  // Mutations
  const markAsReadMutation = useMutation({
    mutationFn: (id: string) => notificationRepository.markAsRead(id),
    onMutate: async () => {
      await queryClient.cancelQueries({ queryKey: unreadCountQueryKey });
      const previousCount = queryClient.getQueryData<number>(unreadCountQueryKey);
      if (typeof previousCount === 'number' && previousCount > 0) {
        queryClient.setQueryData<number>(unreadCountQueryKey, Math.max(0, previousCount - 1));
      }
      return { previousCount };
    },
    onError: (_err, _id, context) => {
      if (context && typeof context.previousCount === 'number') {
        queryClient.setQueryData<number>(unreadCountQueryKey, context.previousCount);
      }
    },
    onSettled: () => {
      queryClient.invalidateQueries({ queryKey: ['notifications'] });
    },
  });

  const markAllAsReadMutation = useMutation({
    mutationFn: () => notificationRepository.markAllAsRead(),
    onMutate: async () => {
      await queryClient.cancelQueries({ queryKey: unreadCountQueryKey });
      const previousCount = queryClient.getQueryData<number>(unreadCountQueryKey);
      queryClient.setQueryData<number>(unreadCountQueryKey, 0);
      return { previousCount };
    },
    onError: (_err, _vars, context) => {
      if (context && typeof context.previousCount === 'number') {
        queryClient.setQueryData<number>(unreadCountQueryKey, context.previousCount);
      }
    },
    onSettled: () => {
      queryClient.invalidateQueries({ queryKey: ['notifications'] });
    },
  });

  // Close on outside click
  useEffect(() => {
    if (!isOpen) return;
    const handleOutsideClick = (e: MouseEvent) => {
      if (
        panelRef.current &&
        !panelRef.current.contains(e.target as Node) &&
        triggerRef.current &&
        !triggerRef.current.contains(e.target as Node)
      ) {
        setIsOpen(false);
      }
    };
    document.addEventListener('mousedown', handleOutsideClick);
    return () => document.removeEventListener('mousedown', handleOutsideClick);
  }, [isOpen]);

  // Close on Escape key
  useEffect(() => {
    if (!isOpen) return;
    const handleKeyDown = (e: KeyboardEvent) => {
      if (e.key === 'Escape') {
        setIsOpen(false);
        triggerRef.current?.focus();
      }
    };
    window.addEventListener('keydown', handleKeyDown);
    return () => window.removeEventListener('keydown', handleKeyDown);
  }, [isOpen]);

  const handleNotificationClick = useCallback(
    async (item: NotificationItem) => {
      if (navigatingNotificationIdRef.current === item.id) return;
      navigatingNotificationIdRef.current = item.id;

      // 1. Mark notification as read
      if (!item.readAt) {
        markAsReadMutation.mutate(item.id);
      }

      // 2. Close panel
      setIsOpen(false);

      // 3. Resolve target URL (including userId -> workerId/customerId mapping & RBAC check)
      try {
        const resolution = await resolveNotificationNavigation(item, user);
        if (resolution.url) {
          if (
            item.category === 'VERIFICATION' ||
            item.category === 'WORKER' ||
            resolution.url.startsWith('/verification')
          ) {
            queryClient.invalidateQueries({ queryKey: ['verification'] });
            queryClient.invalidateQueries({ queryKey: ['workers'] });
          }
          navigate(resolution.url);
        } else if (resolution.message && typeof window !== 'undefined' && typeof CustomEvent === 'function') {
          window.dispatchEvent(
            new CustomEvent('sevanest:toast', {
              detail: { message: resolution.message, type: 'error' },
            })
          );
        }
      } catch (navError) {
        console.warn('Notification navigation failed gracefully:', navError);
      } finally {
        if (navigatingNotificationIdRef.current === item.id) {
          navigatingNotificationIdRef.current = null;
        }
      }
    },
    [markAsReadMutation, navigate, queryClient, user]
  );

  if (!hasActiveAuth) {
    return null;
  }

  const formattedBadgeCount = formatNotificationBadgeCount(unreadCount);

  return (
    <div
      className="notification-bell-container"
      style={{ position: 'relative', flexShrink: 0, overflow: 'visible', zIndex: 46 }}
    >
      {/* Trigger Bell Button */}
      <button
        ref={triggerRef}
        type="button"
        data-testid="notification-bell-button"
        onClick={() => setIsOpen((prev) => !prev)}
        aria-label={unreadCount > 0 ? `Notifications (${unreadCount} unread)` : 'Notifications'}
        aria-haspopup="dialog"
        aria-expanded={isOpen}
        style={{
          position: 'relative',
          display: 'inline-flex',
          alignItems: 'center',
          justifyContent: 'center',
          width: '36px',
          height: '36px',
          borderRadius: 'var(--radius-full)',
          backgroundColor: isOpen ? 'var(--color-bg-subtle)' : 'transparent',
          border: '1px solid var(--color-border-subtle)',
          color: 'var(--color-text-primary)',
          cursor: 'pointer',
          overflow: 'visible',
          transition: 'all var(--transition-fast)',
        }}
      >
        <Bell size={18} />
        {unreadCount > 0 && (
          <span
            data-testid="notification-badge"
            aria-hidden="true"
            style={{
              position: 'absolute',
              top: '-5px',
              right: '-5px',
              minWidth: '18px',
              height: '18px',
              padding: '0 5px',
              borderRadius: 'var(--radius-full, 9999px)',
              backgroundColor: 'var(--color-error, #dc2626)',
              color: '#ffffff',
              fontSize: '10px',
              fontWeight: 700,
              fontVariantNumeric: 'tabular-nums',
              display: 'inline-flex',
              alignItems: 'center',
              justifyContent: 'center',
              lineHeight: 1,
              whiteSpace: 'nowrap',
              boxSizing: 'border-box',
              pointerEvents: 'none',
              zIndex: 2,
              boxShadow: '0 1px 3px rgba(15, 23, 42, 0.25)',
              border: '2px solid var(--color-bg-surface, #ffffff)',
            }}
          >
            {formattedBadgeCount}
          </span>
        )}
      </button>

      {/* Dropdown Panel */}
      {isOpen && (
        <div
          ref={panelRef}
          role="dialog"
          aria-label="Notifications Panel"
          data-testid="notification-panel"
          style={{
            position: 'absolute',
            top: 'calc(100% + 8px)',
            right: 0,
            width: '380px',
            maxWidth: 'min(380px, calc(100vw - 24px))',
            backgroundColor: 'var(--color-bg-surface, #ffffff)',
            borderRadius: 'var(--radius-xl, 12px)',
            border: '1px solid var(--color-border, #e2e8f0)',
            boxShadow: '0 12px 30px -4px rgba(0, 0, 0, 0.12), 0 4px 6px -2px rgba(0, 0, 0, 0.05)',
            zIndex: 100,
            display: 'flex',
            flexDirection: 'column',
            overflow: 'hidden',
          }}
        >
          {/* Panel Header */}
          <div
            style={{
              padding: '12px 16px',
              borderBottom: '1px solid var(--color-border-subtle, #f1f5f9)',
              display: 'flex',
              alignItems: 'center',
              justifyContent: 'space-between',
              backgroundColor: 'var(--color-bg-surface, #ffffff)',
            }}
          >
            <div style={{ display: 'flex', alignItems: 'center', gap: '8px' }}>
              <h3
                style={{
                  fontSize: 'var(--font-size-sm, 14px)',
                  fontWeight: 700,
                  color: 'var(--color-text-primary, #0f172a)',
                  margin: 0,
                }}
              >
                Notifications
              </h3>
              {unreadCount > 0 && (
                <span
                  style={{
                    fontSize: '11px',
                    fontWeight: 600,
                    padding: '1px 6px',
                    borderRadius: 'var(--radius-full)',
                    backgroundColor: 'var(--color-primary-subtle, #ecfdf5)',
                    color: 'var(--color-primary, #0d9488)',
                  }}
                >
                  {unreadCount} unread
                </span>
              )}
            </div>

            <div style={{ display: 'flex', alignItems: 'center', gap: '6px' }}>
              {unreadCount > 0 && (
                <button
                  type="button"
                  data-testid="mark-all-read-button"
                  onClick={() => markAllAsReadMutation.mutate()}
                  disabled={markAllAsReadMutation.isPending}
                  style={{
                    display: 'inline-flex',
                    alignItems: 'center',
                    gap: '4px',
                    background: 'none',
                    border: 'none',
                    color: 'var(--color-primary, #0d9488)',
                    fontSize: '11px',
                    fontWeight: 600,
                    cursor: 'pointer',
                    padding: '4px 6px',
                    borderRadius: 'var(--radius-sm)',
                  }}
                  title="Mark all as read"
                >
                  <CheckCheck size={14} />
                  <span>Mark all read</span>
                </button>
              )}
              <button
                type="button"
                onClick={() => setIsOpen(false)}
                aria-label="Close Notifications"
                style={{
                  background: 'none',
                  border: 'none',
                  color: 'var(--color-text-muted, #94a3b8)',
                  cursor: 'pointer',
                  padding: '2px',
                  display: 'flex',
                  alignItems: 'center',
                  justifyContent: 'center',
                }}
              >
                <X size={16} />
              </button>
            </div>
          </div>

          {/* Filter Pills */}
          <div
            style={{
              padding: '8px 16px',
              display: 'flex',
              gap: '6px',
              borderBottom: '1px solid var(--color-border-subtle, #f1f5f9)',
              backgroundColor: 'var(--color-bg-app, #f8fafc)',
            }}
          >
            <button
              type="button"
              data-testid="filter-all"
              onClick={() => setFilterMode('all')}
              style={{
                padding: '3px 10px',
                borderRadius: 'var(--radius-full, 9999px)',
                fontSize: '11px',
                fontWeight: 600,
                border: 'none',
                cursor: 'pointer',
                backgroundColor: filterMode === 'all' ? 'var(--color-primary, #0d9488)' : 'transparent',
                color: filterMode === 'all' ? '#ffffff' : 'var(--color-text-secondary, #64748b)',
                transition: 'all var(--transition-fast)',
              }}
            >
              All
            </button>
            <button
              type="button"
              data-testid="filter-unread"
              onClick={() => setFilterMode('unread')}
              style={{
                padding: '3px 10px',
                borderRadius: 'var(--radius-full, 9999px)',
                fontSize: '11px',
                fontWeight: 600,
                border: 'none',
                cursor: 'pointer',
                backgroundColor: filterMode === 'unread' ? 'var(--color-primary, #0d9488)' : 'transparent',
                color: filterMode === 'unread' ? '#ffffff' : 'var(--color-text-secondary, #64748b)',
                transition: 'all var(--transition-fast)',
              }}
            >
              Unread {unreadCount > 0 && `(${unreadCount})`}
            </button>
          </div>

          {/* Notification List Container */}
          <div
            style={{
              maxHeight: '380px',
              overflowY: 'auto',
              display: 'flex',
              flexDirection: 'column',
            }}
          >
            {isLoading && (
              <div
                data-testid="notification-loading"
                style={{
                  padding: '32px 16px',
                  display: 'flex',
                  flexDirection: 'column',
                  alignItems: 'center',
                  gap: '8px',
                  color: 'var(--color-text-muted, #94a3b8)',
                  fontSize: 'var(--font-size-xs, 12px)',
                }}
              >
                <RotateCw size={18} className="animate-spin" />
                <span>Loading notifications...</span>
              </div>
            )}

            {isError && (
              <div
                data-testid="notification-error"
                style={{
                  padding: '24px 16px',
                  display: 'flex',
                  flexDirection: 'column',
                  alignItems: 'center',
                  gap: '8px',
                  textAlign: 'center',
                }}
              >
                <AlertTriangle size={24} color="var(--color-status-danger-text, #dc2626)" />
                <span
                  style={{
                    fontSize: 'var(--font-size-xs, 12px)',
                    color: 'var(--color-text-secondary, #64748b)',
                  }}
                >
                  {error instanceof Error ? error.message : 'Failed to load notifications.'}
                </span>
                <button
                  type="button"
                  onClick={() => refetch()}
                  style={{
                    padding: '4px 12px',
                    borderRadius: 'var(--radius-md, 6px)',
                    backgroundColor: 'var(--color-bg-subtle, #f1f5f9)',
                    border: '1px solid var(--color-border-subtle, #e2e8f0)',
                    fontSize: '11px',
                    fontWeight: 600,
                    cursor: 'pointer',
                    color: 'var(--color-text-primary, #0f172a)',
                  }}
                >
                  Retry
                </button>
              </div>
            )}

            {!isLoading && !isError && notifications.length === 0 && (
              <div
                data-testid="notification-empty"
                style={{
                  padding: '40px 20px',
                  display: 'flex',
                  flexDirection: 'column',
                  alignItems: 'center',
                  textAlign: 'center',
                  gap: '10px',
                }}
              >
                <div
                  style={{
                    width: '44px',
                    height: '44px',
                    borderRadius: 'var(--radius-full)',
                    backgroundColor: 'var(--color-primary-subtle, #ecfdf5)',
                    display: 'flex',
                    alignItems: 'center',
                    justifyContent: 'center',
                  }}
                >
                  <CheckCircle2 size={24} color="var(--color-primary, #0d9488)" />
                </div>
                <div>
                  <div
                    style={{
                      fontSize: 'var(--font-size-sm, 14px)',
                      fontWeight: 700,
                      color: 'var(--color-text-primary, #0f172a)',
                    }}
                  >
                    You're all caught up
                  </div>
                  <div
                    style={{
                      fontSize: 'var(--font-size-xs, 12px)',
                      color: 'var(--color-text-muted, #94a3b8)',
                      marginTop: '2px',
                    }}
                  >
                    {filterMode === 'unread' ? 'No unread notifications to review.' : 'No recent notifications.'}
                  </div>
                </div>
              </div>
            )}

            {!isLoading &&
              !isError &&
              notifications.map((item) => {
                const isUnread = !item.readAt;
                return (
                  <div
                    key={item.id}
                    role="button"
                    tabIndex={0}
                    data-testid={`notification-item-${item.id}`}
                    data-unread={isUnread ? 'true' : 'false'}
                    onClick={() => handleNotificationClick(item)}
                    onKeyDown={(e) => {
                      if (e.key === 'Enter' || e.key === ' ') {
                        e.preventDefault();
                        handleNotificationClick(item);
                      }
                    }}
                    style={{
                      padding: '12px 16px',
                      display: 'flex',
                      gap: '12px',
                      alignItems: 'flex-start',
                      cursor: 'pointer',
                      borderBottom: '1px solid var(--color-border-subtle, #f1f5f9)',
                      backgroundColor: isUnread
                        ? 'rgba(13, 148, 136, 0.04)'
                        : 'transparent',
                      transition: 'background-color var(--transition-fast)',
                    }}
                    className="notification-item-card"
                  >
                    {/* Category Icon */}
                    <div
                      style={{
                        width: '32px',
                        height: '32px',
                        borderRadius: 'var(--radius-md, 8px)',
                        backgroundColor: isUnread
                          ? 'var(--color-bg-surface, #ffffff)'
                          : 'var(--color-bg-subtle, #f8fafc)',
                        border: '1px solid var(--color-border-subtle, #e2e8f0)',
                        display: 'flex',
                        alignItems: 'center',
                        justifyContent: 'center',
                        flexShrink: 0,
                        marginTop: '2px',
                      }}
                    >
                      {getCategoryIcon(item.category)}
                    </div>

                    {/* Content */}
                    {isSupportTicketItem(item) ? (
                      (() => {
                        const eventBadge = getSupportEventBadge(item);
                        const priorityBadge = getSupportPriorityBadge(item.ticketPriority);
                        const issueText = item.ticketSubject || item.ticketDescription;
                        const isNewTicketWithInlineName =
                          Boolean(item.complainantName) &&
                          item.title.toLowerCase().startsWith('new ticket raised by ');
                        const roleTag =
                          item.complainantType === 'WORKER'
                            ? 'Worker'
                            : item.complainantType === 'CUSTOMER'
                              ? 'Customer'
                              : null;

                        return (
                          <div style={{ flex: 1, minWidth: 0 }}>
                            {/* Top Meta Row: Event Type, Priority, Timestamp */}
                            <div
                              style={{
                                display: 'flex',
                                alignItems: 'center',
                                justifyContent: 'space-between',
                                gap: '6px',
                                flexWrap: 'wrap',
                              }}
                            >
                              <div
                                style={{
                                  display: 'inline-flex',
                                  alignItems: 'center',
                                  gap: '5px',
                                  flexWrap: 'wrap',
                                  minWidth: 0,
                                }}
                              >
                                <span
                                  data-testid="notification-event-type"
                                  style={{
                                    fontSize: '10px',
                                    fontWeight: 700,
                                    padding: '1px 6px',
                                    borderRadius: '4px',
                                    backgroundColor: eventBadge.bg,
                                    color: eventBadge.color,
                                    border: `1px solid ${eventBadge.border}`,
                                    whiteSpace: 'nowrap',
                                  }}
                                >
                                  {eventBadge.label}
                                </span>
                                {priorityBadge && (
                                  <span
                                    data-testid="notification-priority"
                                    style={{
                                      fontSize: '10px',
                                      fontWeight: 700,
                                      padding: '1px 6px',
                                      borderRadius: '4px',
                                      backgroundColor: priorityBadge.bg,
                                      color: priorityBadge.color,
                                      border: `1px solid ${priorityBadge.border}`,
                                      whiteSpace: 'nowrap',
                                    }}
                                  >
                                    {priorityBadge.label}
                                  </span>
                                )}
                              </div>
                              <span
                                data-testid="notification-timestamp"
                                style={{
                                  fontSize: '10px',
                                  color: 'var(--color-text-muted, #94a3b8)',
                                  whiteSpace: 'nowrap',
                                  flexShrink: 0,
                                }}
                              >
                                {formatRelativeTime(item.createdAt)}
                              </span>
                            </div>

                            {/* Event Headline (with inline complainant role tag for New Ticket) */}
                            <div
                              style={{
                                marginTop: '4px',
                                fontSize: 'var(--font-size-xs, 12px)',
                                fontWeight: isUnread ? 700 : 600,
                                color: 'var(--color-text-primary, #0f172a)',
                                lineHeight: 1.35,
                                overflowWrap: 'anywhere',
                                wordBreak: 'break-word',
                              }}
                            >
                              {isNewTicketWithInlineName ? (
                                <>
                                  <span>New ticket raised by </span>
                                  <strong data-testid="notification-complainant-name">
                                    {item.complainantName}
                                  </strong>
                                  {roleTag && (
                                    <span
                                      style={{
                                        fontSize: '10.5px',
                                        fontWeight: 500,
                                        color: 'var(--color-text-muted, #64748b)',
                                      }}
                                    >
                                      {' '}({roleTag})
                                    </span>
                                  )}
                                </>
                              ) : (
                                item.title
                              )}
                            </div>

                            {/* Prominent Complainant Name Row */}
                            {item.complainantName && !isNewTicketWithInlineName && (
                              <div
                                data-testid="notification-complainant"
                                style={{
                                  marginTop: '3px',
                                  fontSize: '11.5px',
                                  color: 'var(--color-text-secondary, #334155)',
                                  lineHeight: 1.35,
                                  overflowWrap: 'anywhere',
                                  wordBreak: 'break-word',
                                }}
                              >
                                <span>Raised by: </span>
                                <strong
                                  data-testid="notification-complainant-name"
                                  style={{ fontWeight: 700, color: 'var(--color-text-primary, #0f172a)' }}
                                >
                                  {item.complainantName}
                                </strong>
                                {roleTag && (
                                  <span
                                    style={{
                                      fontSize: '10.5px',
                                      color: 'var(--color-text-muted, #64748b)',
                                    }}
                                  >
                                    {' '}({roleTag})
                                  </span>
                                )}
                              </div>
                            )}

                            {/* Grievance Subject / Description */}
                            {(issueText || item.body) && (
                              <p
                                data-testid="notification-issue-text"
                                style={{
                                  margin: '3px 0 0 0',
                                  fontSize: '11px',
                                  color: isUnread
                                    ? 'var(--color-text-secondary, #475569)'
                                    : 'var(--color-text-muted, #94a3b8)',
                                  lineHeight: 1.4,
                                  display: '-webkit-box',
                                  WebkitLineClamp: 2,
                                  WebkitBoxOrient: 'vertical',
                                  overflow: 'hidden',
                                  overflowWrap: 'anywhere',
                                  wordBreak: 'break-word',
                                }}
                              >
                                {issueText ? `Issue: ${issueText}` : item.body}
                              </p>
                            )}

                            {/* Footer Row: View Ticket CTA aligned bottom-right */}
                            {item.route && (
                              <div
                                style={{
                                  marginTop: '6px',
                                  display: 'flex',
                                  alignItems: 'center',
                                  justifyContent: 'flex-end',
                                }}
                              >
                                <div
                                  style={{
                                    display: 'inline-flex',
                                    alignItems: 'center',
                                    gap: '3px',
                                    fontSize: '10px',
                                    fontWeight: 600,
                                    color: 'var(--color-primary, #0d9488)',
                                    whiteSpace: 'nowrap',
                                  }}
                                >
                                  <span>{getNotificationActionLabel(item)}</span>
                                  <ExternalLink size={10} />
                                </div>
                              </div>
                            )}
                          </div>
                        );
                      })()
                    ) : isWorkerVerificationItem(item) ? (
                      (() => {
                        const meta = getVerificationNotificationMeta(item);
                        const eventColors = getTonePalette(meta.tone);
                        const verificationTypeLabel = formatVerificationCheckDisplayLabel(item.checkType);
                        const workerName = sanitizeCardWorkerName(item.workerName);
                        const workerId = formatCompactWorkerId(
                          item.workerId || (item.route?.type === 'verification' ? item.route.id : undefined)
                        );
                        const hasStructuredDetails = Boolean(
                          workerName || verificationTypeLabel || meta.actionRequired
                        );

                        return (
                          <div style={{ flex: 1, minWidth: 0 }}>
                            {/* Top Meta Row: Event Badge + Timestamp */}
                            <div
                              style={{
                                display: 'flex',
                                alignItems: 'center',
                                justifyContent: 'space-between',
                                gap: '6px',
                                flexWrap: 'wrap',
                              }}
                            >
                              <div
                                style={{
                                  display: 'inline-flex',
                                  alignItems: 'center',
                                  gap: '5px',
                                  flexWrap: 'wrap',
                                  minWidth: 0,
                                }}
                              >
                                <span
                                  data-testid="verification-event-badge"
                                  style={{
                                    fontSize: '10px',
                                    fontWeight: 700,
                                    padding: '1px 6px',
                                    borderRadius: '4px',
                                    backgroundColor: eventColors.bg,
                                    color: eventColors.color,
                                    border: `1px solid ${eventColors.border}`,
                                    whiteSpace: 'nowrap',
                                  }}
                                >
                                  {meta.eventLabel}
                                </span>
                              </div>
                              <span
                                data-testid="notification-timestamp"
                                style={{
                                  fontSize: '10px',
                                  color: 'var(--color-text-muted, #94a3b8)',
                                  whiteSpace: 'nowrap',
                                  flexShrink: 0,
                                }}
                              >
                                {formatRelativeTime(item.createdAt)}
                              </span>
                            </div>

                            {/* Notification Title */}
                            <div
                              style={{
                                marginTop: '4px',
                                fontSize: 'var(--font-size-xs, 12px)',
                                fontWeight: isUnread ? 700 : 600,
                                color: 'var(--color-text-primary, #0f172a)',
                                lineHeight: 1.35,
                                overflowWrap: 'anywhere',
                                wordBreak: 'break-word',
                              }}
                            >
                              {item.title}
                            </div>

                            {/* Prominent Worker Name + optional compact Worker ID */}
                            {(workerName || workerId) && (
                              <div
                                data-testid="notification-worker-row"
                                style={{
                                  marginTop: '3px',
                                  display: 'flex',
                                  alignItems: 'center',
                                  gap: '6px',
                                  flexWrap: 'wrap',
                                  fontSize: '11.5px',
                                  color: 'var(--color-text-secondary, #334155)',
                                  lineHeight: 1.35,
                                }}
                              >
                                {workerName && (
                                  <span>
                                    <span>Worker: </span>
                                    <strong
                                      data-testid="notification-worker-name"
                                      style={{ fontWeight: 700, color: 'var(--color-text-primary, #0f172a)' }}
                                    >
                                      {workerName}
                                    </strong>
                                  </span>
                                )}
                                {workerId && (
                                  <span
                                    data-testid="notification-worker-id"
                                    title={workerId}
                                    style={{
                                      fontFamily: 'monospace',
                                      fontSize: '10px',
                                      fontWeight: 600,
                                      padding: '0 5px',
                                      borderRadius: '4px',
                                      backgroundColor: 'var(--color-bg-subtle, #f1f5f9)',
                                      color: 'var(--color-text-secondary, #475569)',
                                      maxWidth: '140px',
                                      overflow: 'hidden',
                                      textOverflow: 'ellipsis',
                                      whiteSpace: 'nowrap',
                                    }}
                                  >
                                    {workerId}
                                  </span>
                                )}
                              </div>
                            )}

                            {/* Verification Type + Action Required */}
                            {(verificationTypeLabel || meta.actionRequired) && (
                              <div
                                style={{
                                  marginTop: '3px',
                                  display: 'flex',
                                  flexDirection: 'column',
                                  gap: '1px',
                                  fontSize: '11px',
                                  color: isUnread
                                    ? 'var(--color-text-secondary, #475569)'
                                    : 'var(--color-text-muted, #64748b)',
                                  lineHeight: 1.4,
                                  overflowWrap: 'anywhere',
                                  wordBreak: 'break-word',
                                }}
                              >
                                {verificationTypeLabel && (
                                  <div data-testid="notification-verification-type">
                                    Verification: <strong style={{ fontWeight: 600 }}>{verificationTypeLabel}</strong>
                                  </div>
                                )}
                                {meta.actionRequired && (
                                  <div data-testid="notification-action-required">
                                    Action: {meta.actionRequired}
                                  </div>
                                )}
                              </div>
                            )}

                            {/* Fallback body only when structured details are unavailable */}
                            {!hasStructuredDetails && item.body && (
                              <p
                                style={{
                                  margin: '3px 0 0 0',
                                  fontSize: '11px',
                                  color: isUnread
                                    ? 'var(--color-text-secondary, #475569)'
                                    : 'var(--color-text-muted, #94a3b8)',
                                  lineHeight: 1.4,
                                  display: '-webkit-box',
                                  WebkitLineClamp: 2,
                                  WebkitBoxOrient: 'vertical',
                                  overflow: 'hidden',
                                  overflowWrap: 'anywhere',
                                  wordBreak: 'break-word',
                                }}
                              >
                                {item.body}
                              </p>
                            )}

                            {/* Bottom-Right Action CTA */}
                            {item.route && (
                              <div
                                style={{
                                  marginTop: '6px',
                                  display: 'flex',
                                  alignItems: 'center',
                                  justifyContent: 'flex-end',
                                }}
                              >
                                <div
                                  style={{
                                    display: 'inline-flex',
                                    alignItems: 'center',
                                    gap: '3px',
                                    fontSize: '10px',
                                    fontWeight: 600,
                                    color: 'var(--color-primary, #0d9488)',
                                    whiteSpace: 'nowrap',
                                  }}
                                >
                                  <span>{getNotificationActionLabel(item)}</span>
                                  <ExternalLink size={10} />
                                </div>
                              </div>
                            )}
                          </div>
                        );
                      })()
                    ) : (
                      (() => {
                        const meta = getGeneralNotificationMeta(item);
                        const eventColors = getTonePalette(meta.tone);
                        const statusColors = meta.statusBadge ? getTonePalette(meta.statusBadge.tone) : null;
                        const entityDetails: string[] = [];
                        if (item.bookingRef) entityDetails.push(`Booking: ${item.bookingRef}`);
                        if (item.serviceCategory) entityDetails.push(`Service: ${item.serviceCategory}`);
                        if (item.paymentAmountText) entityDetails.push(`Amount: ${item.paymentAmountText}`);
                        if (item.transactionRef) entityDetails.push(`Ref: ${item.transactionRef}`);
                        if (item.attendanceDate) entityDetails.push(`Date: ${item.attendanceDate}`);

                        return (
                          <div style={{ flex: 1, minWidth: 0 }}>
                            {/* 1. Event Badge, Optional Status Badge, and Timestamp */}
                            <div
                              style={{
                                display: 'flex',
                                alignItems: 'center',
                                justifyContent: 'space-between',
                                gap: '6px',
                                flexWrap: 'wrap',
                              }}
                            >
                              <div
                                style={{
                                  display: 'inline-flex',
                                  alignItems: 'center',
                                  gap: '5px',
                                  flexWrap: 'wrap',
                                  minWidth: 0,
                                }}
                              >
                                <span
                                  data-testid="notification-event-type"
                                  style={{
                                    fontSize: '10px',
                                    fontWeight: 700,
                                    padding: '1px 6px',
                                    borderRadius: '4px',
                                    backgroundColor: eventColors.bg,
                                    color: eventColors.color,
                                    border: `1px solid ${eventColors.border}`,
                                    whiteSpace: 'nowrap',
                                  }}
                                >
                                  {meta.eventLabel}
                                </span>
                                {meta.statusBadge && statusColors && (
                                  <span
                                    data-testid="notification-status-badge"
                                    style={{
                                      fontSize: '10px',
                                      fontWeight: 700,
                                      padding: '1px 6px',
                                      borderRadius: '4px',
                                      backgroundColor: statusColors.bg,
                                      color: statusColors.color,
                                      border: `1px solid ${statusColors.border}`,
                                      whiteSpace: 'nowrap',
                                    }}
                                  >
                                    {meta.statusBadge.label}
                                  </span>
                                )}
                              </div>
                              <span
                                data-testid="notification-timestamp"
                                style={{
                                  fontSize: '10px',
                                  color: 'var(--color-text-muted, #94a3b8)',
                                  whiteSpace: 'nowrap',
                                  flexShrink: 0,
                                }}
                              >
                                {formatRelativeTime(item.createdAt)}
                              </span>
                            </div>

                            {/* 2. Clear Notification Title */}
                            <div
                              style={{
                                marginTop: '4px',
                                fontSize: 'var(--font-size-xs, 12px)',
                                fontWeight: isUnread ? 700 : 600,
                                color: 'var(--color-text-primary, #0f172a)',
                                lineHeight: 1.35,
                                overflowWrap: 'anywhere',
                                wordBreak: 'break-word',
                              }}
                            >
                              {item.title}
                            </div>

                            {/* 3. Relevant Person Name(s) & Role */}
                            {(item.customerName || item.workerName) && (
                              <div
                                data-testid="notification-person-summary"
                                style={{
                                  marginTop: '3px',
                                  display: 'flex',
                                  flexDirection: 'column',
                                  gap: '1px',
                                  fontSize: '11.5px',
                                  color: 'var(--color-text-secondary, #334155)',
                                  lineHeight: 1.35,
                                  overflowWrap: 'anywhere',
                                  wordBreak: 'break-word',
                                }}
                              >
                                {item.customerName && (
                                  <div>
                                    Customer: <strong style={{ fontWeight: 700, color: '#0f172a' }}>{item.customerName}</strong>
                                  </div>
                                )}
                                {item.workerName && (
                                  <div>
                                    Worker: <strong style={{ fontWeight: 700, color: '#0f172a' }}>{item.workerName}</strong>
                                  </div>
                                )}
                              </div>
                            )}

                            {/* 4. Related Entity Details (Booking, Payment, Attendance, Review) */}
                            {entityDetails.length > 0 && (
                              <div
                                data-testid="notification-entity-details"
                                style={{
                                  marginTop: '3px',
                                  fontSize: '11px',
                                  fontWeight: 500,
                                  color: 'var(--color-text-secondary, #475569)',
                                  lineHeight: 1.35,
                                  overflowWrap: 'anywhere',
                                  wordBreak: 'break-word',
                                }}
                              >
                                {entityDetails.join(' · ')}
                              </div>
                            )}

                            {item.reviewText && (
                              <p
                                data-testid="notification-review-text"
                                style={{
                                  margin: '3px 0 0 0',
                                  fontSize: '11px',
                                  fontStyle: 'italic',
                                  color: 'var(--color-text-secondary, #475569)',
                                  lineHeight: 1.4,
                                  display: '-webkit-box',
                                  WebkitLineClamp: 2,
                                  WebkitBoxOrient: 'vertical',
                                  overflow: 'hidden',
                                  overflowWrap: 'anywhere',
                                  wordBreak: 'break-word',
                                }}
                              >
                                &ldquo;{item.reviewText}&rdquo;
                              </p>
                            )}

                            {/* 5. Short Description & Optional Action Required */}
                            {item.body && (
                              <p
                                style={{
                                  margin: '3px 0 0 0',
                                  fontSize: '11px',
                                  color: isUnread
                                    ? 'var(--color-text-secondary, #475569)'
                                    : 'var(--color-text-muted, #94a3b8)',
                                  lineHeight: 1.4,
                                  display: '-webkit-box',
                                  WebkitLineClamp: 2,
                                  WebkitBoxOrient: 'vertical',
                                  overflow: 'hidden',
                                  overflowWrap: 'anywhere',
                                  wordBreak: 'break-word',
                                }}
                              >
                                {item.body}
                              </p>
                            )}

                            {meta.actionRequired && (
                              <div
                                data-testid="notification-action-required"
                                style={{
                                  marginTop: '3px',
                                  fontSize: '10.5px',
                                  fontWeight: 600,
                                  color: eventColors.color,
                                }}
                              >
                                Action: {meta.actionRequired}
                              </div>
                            )}

                            {/* 6. Relevant Action Link (Aligned Bottom-Right, No Bottom IDs) */}
                            {item.route && (
                              <div
                                style={{
                                  marginTop: '6px',
                                  display: 'flex',
                                  alignItems: 'center',
                                  justifyContent: 'flex-end',
                                }}
                              >
                                <div
                                  style={{
                                    display: 'inline-flex',
                                    alignItems: 'center',
                                    gap: '3px',
                                    fontSize: '10px',
                                    fontWeight: 600,
                                    color: 'var(--color-primary, #0d9488)',
                                    whiteSpace: 'nowrap',
                                  }}
                                >
                                  <span>{getNotificationActionLabel(item)}</span>
                                  <ExternalLink size={10} />
                                </div>
                              </div>
                            )}
                          </div>
                        );
                      })()
                    )}

                    {/* Unread dot */}
                    {isUnread && (
                      <span
                        data-testid="unread-indicator"
                        style={{
                          width: '7px',
                          height: '7px',
                          borderRadius: 'var(--radius-full)',
                          backgroundColor: 'var(--color-primary, #0d9488)',
                          flexShrink: 0,
                          marginTop: '6px',
                        }}
                      />
                    )}
                  </div>
                );
              })}
          </div>
        </div>
      )}
    </div>
  );
};
