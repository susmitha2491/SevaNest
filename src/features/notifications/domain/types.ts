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
  | 'SYSTEM';

export interface NotificationRoute {
  type: 'worker' | 'customer' | 'booking' | 'ticket' | 'verification' | 'payment';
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
}

export interface NotificationFilter {
  unreadOnly?: boolean;
  page?: number;
  limit?: number;
}

export interface NotificationPageResult {
  items: NotificationItem[];
  total: number;
  unreadCount: number;
}

export interface INotificationRepository {
  getNotifications(filter?: NotificationFilter): Promise<NotificationPageResult>;
  getUnreadCount(): Promise<number>;
  markAsRead(notificationId: string): Promise<void>;
  markAsUnread(notificationId: string): Promise<void>;
  markAllAsRead(): Promise<void>;
}
