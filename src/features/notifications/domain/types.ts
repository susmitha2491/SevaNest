/**
 * Notification Domain Types for SevaNest Admin Portal.
 * Aligns with OpenAPI /api/v1/notifications and /api/v1/notifications/unread-count.
 */

export type NotificationCategory =
  | 'WORKER'
  | 'CUSTOMER'
  | 'BOOKING'
  | 'VERIFICATION'
  | 'SUPPORT'
  | 'PAYMENT'
  | 'ATTENDANCE'
  | 'RATING'
  | 'SYSTEM';

export interface NotificationRoute {
  type:
    | 'worker'
    | 'customer'
    | 'booking'
    | 'ticket'
    | 'verification'
    | 'payment'
    | 'replacement'
    | 'attendance'
    | 'rating';
  id: string;
}

export interface NotificationItem {
  id: string;
  event: string;
  title: string;
  body: string;
  route?: NotificationRoute | null;
  readAt?: string | null;
  createdAt: string;
  category: NotificationCategory;
  targetRoles: string[];
  targetPermissions?: string[];
  workerId?: string;
  workerName?: string;
  workerStatus?: string;
  checkType?: string;
  isCorrection?: boolean;
  ticketId?: string;
  complainantName?: string;
  complainantType?: 'CUSTOMER' | 'WORKER';
  ticketSubject?: string;
  ticketDescription?: string;
  ticketPriority?: 'LOW' | 'MEDIUM' | 'HIGH' | 'CRITICAL' | string;
  customerId?: string;
  customerName?: string;
  customerStatus?: string;
  bookingRef?: string;
  serviceCategory?: string;
  bookingStatus?: string;
  paymentAmountText?: string;
  transactionRef?: string;
  paymentStatus?: string;
  attendanceDate?: string;
  attendanceStatus?: string;
  ratingScore?: number;
  reviewText?: string;
}

export type NotificationReadStatusFilter = 'RECENT' | 'ALL' | 'UNREAD' | 'READ';

export interface NotificationFilter {
  unreadOnly?: boolean;
  readOnly?: boolean;
  category?: NotificationCategory | 'ALL';
  search?: string;
  page?: number;
  limit?: number;
}

export interface NotificationPageResult {
  items: NotificationItem[];
  total: number;
  unreadCount: number;
  page?: number;
  limit?: number;
  totalPages?: number;
  hasMore?: boolean;
  availableCategories?: NotificationCategory[];
}

export interface INotificationRepository {
  getNotifications(filter?: NotificationFilter): Promise<NotificationPageResult>;
  getUnreadCount(): Promise<number>;
  getAvailableCategories?(): Promise<NotificationCategory[]>;
  markAsRead(notificationId: string): Promise<void>;
  markAsUnread(notificationId: string): Promise<void>;
  markAllAsRead(): Promise<void>;
}

/**
 * Formats unread notification badge display: empty when <= 0, 1..99 verbatim, and 99+ above 99.
 */
export function formatNotificationBadgeCount(count: number): string {
  if (!Number.isFinite(count) || count <= 0) return '';
  return count > 99 ? '99+' : String(Math.floor(count));
}
