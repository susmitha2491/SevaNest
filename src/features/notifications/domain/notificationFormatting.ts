import { AdminUser } from '../../../core/auth/authTypes';
import { hasPermission, PERMISSIONS } from '../../../core/rbac/permissions';
import { NotificationCategory, NotificationItem } from './types';

export interface NotificationCategoryMeta {
  id: NotificationCategory;
  label: string;
  shortLabel: string;
  requiredAnyPermissions: string[];
}

export const NOTIFICATION_CATEGORY_ORDER: NotificationCategory[] = [
  'WORKER',
  'VERIFICATION',
  'CUSTOMER',
  'BOOKING',
  'PAYMENT',
  'SUPPORT',
  'ATTENDANCE',
  'RATING',
  'SYSTEM',
];

export const NOTIFICATION_CATEGORY_META: Record<NotificationCategory, NotificationCategoryMeta> = {
  WORKER: {
    id: 'WORKER',
    label: 'New Workers',
    shortLabel: 'Workers',
    requiredAnyPermissions: [PERMISSIONS.WORKER_VIEW, PERMISSIONS.VERIFICATION_REVIEW],
  },
  VERIFICATION: {
    id: 'VERIFICATION',
    label: 'Worker Verification',
    shortLabel: 'Verification',
    requiredAnyPermissions: [PERMISSIONS.VERIFICATION_REVIEW],
  },
  CUSTOMER: {
    id: 'CUSTOMER',
    label: 'Customer Updates',
    shortLabel: 'Customers',
    requiredAnyPermissions: [PERMISSIONS.CUSTOMER_VIEW],
  },
  BOOKING: {
    id: 'BOOKING',
    label: 'Bookings',
    shortLabel: 'Bookings',
    requiredAnyPermissions: [PERMISSIONS.BOOKINGS_VIEW],
  },
  PAYMENT: {
    id: 'PAYMENT',
    label: 'Payments',
    shortLabel: 'Payments',
    requiredAnyPermissions: [PERMISSIONS.PAYMENTS_VIEW],
  },
  SUPPORT: {
    id: 'SUPPORT',
    label: 'Support',
    shortLabel: 'Support',
    requiredAnyPermissions: [PERMISSIONS.SUPPORT_VIEW],
  },
  ATTENDANCE: {
    id: 'ATTENDANCE',
    label: 'Attendance Logs',
    shortLabel: 'Attendance',
    requiredAnyPermissions: [PERMISSIONS.ATTENDANCE_VIEW],
  },
  RATING: {
    id: 'RATING',
    label: 'Ratings & Reviews',
    shortLabel: 'Ratings',
    requiredAnyPermissions: [PERMISSIONS.RATING_VIEW],
  },
  SYSTEM: {
    id: 'SYSTEM',
    label: 'System Updates',
    shortLabel: 'System',
    requiredAnyPermissions: [],
  },
};

export function getNotificationCategoryLabel(category: NotificationCategory): string {
  return NOTIFICATION_CATEGORY_META[category]?.label || 'System Updates';
}

/**
 * Evaluates strictly whether a notification category is permitted for the given administrator.
 */
export function isNotificationCategoryAuthorized(
  category: NotificationCategory,
  user: AdminUser | null | undefined
): boolean {
  if (!user) return false;
  const userRole = (user.role || '').toUpperCase();
  const userPermissions = user.permissions;
  const hasPermsArray = Array.isArray(userPermissions) && userPermissions.length > 0;
  const hasWildcard = Boolean(userPermissions?.includes('*')) || userRole === 'SUPER_ADMIN';

  if (hasWildcard || !userRole) return true;
  if (category === 'SYSTEM') return true;

  if (hasPermsArray) {
    const reqs = NOTIFICATION_CATEGORY_META[category]?.requiredAnyPermissions || [];
    if (reqs.length === 0) return true;
    return reqs.some((perm) => hasPermission(userPermissions, perm));
  }

  if (userRole === 'VERIFICATION_EXECUTIVE' || userRole === 'VERIFICATION_SUPERVISOR') {
    return category === 'VERIFICATION' || category === 'WORKER';
  }
  if (userRole === 'SUPPORT_EXECUTIVE') {
    return category === 'SUPPORT';
  }
  if (userRole === 'OPERATIONS_ADMIN') {
    return category !== 'VERIFICATION';
  }
  return true;
}

export function getAuthorizedCategoriesFromBackendSet(
  presentCategories: Iterable<NotificationCategory>,
  user: AdminUser | null | undefined,
  selectedCategory?: NotificationCategory | 'ALL'
): NotificationCategoryMeta[] {
  const presentSet = new Set<NotificationCategory>(presentCategories);
  if (selectedCategory && selectedCategory !== 'ALL') {
    presentSet.add(selectedCategory);
  }
  return NOTIFICATION_CATEGORY_ORDER.filter(
    (cat) => presentSet.has(cat) && isNotificationCategoryAuthorized(cat, user)
  ).map((cat) => NOTIFICATION_CATEGORY_META[cat]);
}

export function formatRelativeTime(isoString: string): string {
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

export function isSupportTicketItem(item: NotificationItem): boolean {
  return (
    item.category === 'SUPPORT' ||
    item.route?.type === 'ticket' ||
    Boolean(item.ticketId)
  );
}

export function isWorkerVerificationItem(item: NotificationItem): boolean {
  return item.category === 'VERIFICATION' || item.route?.type === 'verification';
}

export interface BadgeColors {
  bg: string;
  color: string;
  border: string;
}

export function getTonePalette(
  tone: 'warning' | 'success' | 'danger' | 'info' | 'primary' | 'neutral'
): BadgeColors {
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

export function getSupportPriorityBadge(priority?: string): ({ label: string } & BadgeColors) | null {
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

export function sanitizeCardWorkerName(name?: string): string | undefined {
  const trimmed = typeof name === 'string' ? name.trim() : '';
  if (!trimmed) return undefined;
  const lower = trimmed.toLowerCase();
  if (lower === 'worker' || lower === 'user' || lower === 'unknown' || lower === 'n/a') {
    return undefined;
  }
  return trimmed;
}

export function formatCompactWorkerId(workerId?: string): string | undefined {
  const trimmed = typeof workerId === 'string' ? workerId.trim() : '';
  if (!trimmed || /^(null|undefined|nan)$/i.test(trimmed)) return undefined;
  return trimmed;
}

export interface GeneralNotificationMeta {
  eventLabel: string;
  tone: 'warning' | 'success' | 'danger' | 'info' | 'primary' | 'neutral';
  statusBadge?: { label: string; tone: 'warning' | 'success' | 'danger' | 'info' | 'primary' | 'neutral' };
  actionRequired: string | null;
}

export function getGeneralNotificationMeta(item: NotificationItem): GeneralNotificationMeta {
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
    const isFailed =
      ev === 'PAYMENT_FAILED' ||
      ev === 'PAYMENT_EXCEPTION_ALERT' ||
      item.paymentStatus?.toLowerCase().includes('failed');
    const isPending =
      ev === 'PAYMENT_UNDER_REVIEW' ||
      ev === 'PAYMENT_REFUND_INITIATED' ||
      item.paymentStatus?.toLowerCase().includes('pending');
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
      statusBadge: item.paymentStatus
        ? { label: item.paymentStatus, tone: isFailed ? 'danger' : isPending ? 'warning' : 'success' }
        : undefined,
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
