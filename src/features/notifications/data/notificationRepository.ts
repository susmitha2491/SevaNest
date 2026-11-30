import { httpClient } from '../../../core/api/httpClient';
import { env } from '../../../core/config/env';
import { useAuthStore } from '../../../core/auth/authStore';
import { mapHttpErrorToDomainError } from '../../../core/errors/errorMapper';
import {
  INotificationRepository,
  NotificationCategory,
  NotificationFilter,
  NotificationItem,
  NotificationPageResult,
  NotificationRoute,
} from '../domain/types';

/**
 * Derives a functional notification category from event code or route type.
 */
function deriveCategory(event: string, route?: NotificationRoute | null): NotificationCategory {
  const ev = (event || '').toUpperCase();
  if (route?.type === 'customer' || ev.includes('CUSTOMER')) return 'CUSTOMER';
  if (route?.type === 'verification' || ev.includes('VERIF') || ev.includes('RECHECK') || ev.includes('DOC')) return 'VERIFICATION';
  if (route?.type === 'worker' || ev.includes('WORKER')) return 'WORKER';
  if (route?.type === 'booking' || ev.includes('BOOKING')) return 'BOOKING';
  if (route?.type === 'ticket' || ev.includes('TICKET') || ev.includes('SUPPORT') || ev.includes('COMPLAINT')) return 'SUPPORT';
  if (route?.type === 'payment' || ev.includes('PAYMENT')) return 'PAYMENT';
  return 'SYSTEM';
}

/**
 * Derives user-friendly title when backend notification title is omitted.
 */
function deriveTitle(event: string, category: NotificationCategory): string {
  const ev = (event || '').toUpperCase();
  if (ev === 'CUSTOMER_REGISTERED') return 'New customer registered';
  if (ev === 'WORKER_REGISTERED') return 'New worker registered';
  if (ev === 'WORKER_APPLICATION_SUBMITTED') return 'Worker application awaiting verification';
  if (ev === 'DOCUMENTS_SUBMITTED') return 'Documents submitted for verification';
  if (ev === 'RECHECK_DUE') return 'Re-check due';
  if (ev === 'CORRECTIONS_SUBMITTED') return 'Corrections submitted';
  if (ev === 'BOOKING_CONFIRMED') return 'New booking confirmed';
  if (ev === 'BOOKING_CANCELLED') return 'Booking cancellation alert';
  if (ev === 'WORKER_ACTIVATED') return 'Worker activation readiness';
  if (ev === 'TICKET_CREATED') return 'New customer support ticket';
  if (ev === 'CUSTOMER_COMPLAINT') return 'Customer complaint escalated';
  if (ev === 'SUPPORT_SLA_BREACH') return 'Support SLA breach warning';
  if (ev === 'PAYMENT_FAILED') return 'Payment processing failed';
  if (ev === 'SYSTEM_ALERT') return 'System platform notification';
  return `${category.charAt(0) + category.slice(1).toLowerCase()} Notification`;
}

/**
 * Resolves destination deep link route path based on notification route and user role.
 */
export function resolveNotificationUrl(route?: NotificationRoute | null, userRole?: string): string | null {
  if (!route || !route.id) return null;
  const isVerificationRole = userRole === 'VERIFICATION_EXECUTIVE' || userRole === 'VERIFICATION_SUPERVISOR';
  switch (route.type) {
    case 'customer':
      return `/customers?customerId=${encodeURIComponent(route.id)}`;
    case 'worker':
      return isVerificationRole
        ? `/verification?workerId=${encodeURIComponent(route.id)}`
        : `/workers?workerId=${encodeURIComponent(route.id)}`;
    case 'verification':
      return `/verification?workerId=${encodeURIComponent(route.id)}`;
    case 'booking':
      return `/bookings?bookingId=${encodeURIComponent(route.id)}&search=${encodeURIComponent(route.id)}`;
    case 'ticket':
      return `/support?ticketId=${encodeURIComponent(route.id)}`;
    case 'payment':
      return `/payments?search=${encodeURIComponent(route.id)}`;
    default:
      return null;
  }
}

/**
 * Authoritative initial mock notifications using real backend entities.
 */
function createInitialMockNotifications(): NotificationItem[] {
  const now = Date.now();
  return [
    {
      id: 'notif-ops-01',
      event: 'CUSTOMER_REGISTERED',
      title: 'New customer registered',
      body: 'Anand Sharma has joined SevaNest.',
      category: 'CUSTOMER',
      route: { type: 'customer', id: 'C-1092' },
      createdAt: new Date(now - 10 * 60 * 1000).toISOString(),
      readAt: null,
      targetRoles: ['OPERATIONS_ADMIN', 'SUPER_ADMIN'],
    },
    {
      id: 'notif-ops-02',
      event: 'WORKER_REGISTERED',
      title: 'New worker registered',
      body: 'Ravi Kumar has joined SevaNest.',
      category: 'WORKER',
      route: { type: 'worker', id: 'W-10482' },
      createdAt: new Date(now - 25 * 60 * 1000).toISOString(),
      readAt: null,
      targetRoles: ['OPERATIONS_ADMIN', 'VERIFICATION_EXECUTIVE', 'SUPER_ADMIN'],
    },
    {
      id: 'notif-ops-03',
      event: 'BOOKING_CONFIRMED',
      title: 'New booking confirmed',
      body: 'Booking B-90210 confirmed for Elderly Care Helper.',
      category: 'BOOKING',
      route: { type: 'booking', id: 'B-90210' },
      createdAt: new Date(now - 45 * 60 * 1000).toISOString(),
      readAt: null,
      targetRoles: ['OPERATIONS_ADMIN', 'SUPER_ADMIN'],
    },
    {
      id: 'notif-ops-04',
      event: 'WORKER_ACTIVATED',
      title: 'Worker activation readiness',
      body: 'Sunita Devi has completed verification and is ready for activation.',
      category: 'WORKER',
      route: { type: 'worker', id: 'W-20491' },
      createdAt: new Date(now - 90 * 60 * 1000).toISOString(),
      readAt: null,
      targetRoles: ['OPERATIONS_ADMIN', 'SUPER_ADMIN'],
    },
    {
      id: 'notif-ops-05',
      event: 'BOOKING_CANCELLED',
      title: 'Booking cancellation alert',
      body: 'Booking B-90211 was cancelled by customer Deepak Verma.',
      category: 'BOOKING',
      route: { type: 'booking', id: 'B-90211' },
      createdAt: new Date(now - 180 * 60 * 1000).toISOString(),
      readAt: null,
      targetRoles: ['OPERATIONS_ADMIN', 'SUPER_ADMIN'],
    },
    {
      id: 'notif-verif-01',
      event: 'WORKER_APPLICATION_SUBMITTED',
      title: 'Worker application awaiting verification',
      body: 'Ravi Kumar (APP-10482) submitted application for verification review.',
      category: 'VERIFICATION',
      route: { type: 'verification', id: 'W-10482' },
      createdAt: new Date(now - 20 * 60 * 1000).toISOString(),
      readAt: null,
      targetRoles: ['VERIFICATION_EXECUTIVE', 'SUPER_ADMIN'],
    },
    {
      id: 'notif-verif-02',
      event: 'DOCUMENTS_SUBMITTED',
      title: 'Documents submitted for verification',
      body: 'Identity proof and police certificate uploaded for Zoya Khan.',
      category: 'VERIFICATION',
      route: { type: 'verification', id: 'W-101' },
      createdAt: new Date(now - 60 * 60 * 1000).toISOString(),
      readAt: null,
      targetRoles: ['VERIFICATION_EXECUTIVE', 'SUPER_ADMIN'],
    },
    {
      id: 'notif-verif-03',
      event: 'RECHECK_DUE',
      title: 'Re-check due',
      body: 'Annual background re-check due for Rekha Sharma.',
      category: 'VERIFICATION',
      route: { type: 'verification', id: 'W-104' },
      createdAt: new Date(now - 120 * 60 * 1000).toISOString(),
      readAt: null,
      targetRoles: ['VERIFICATION_EXECUTIVE', 'SUPER_ADMIN'],
    },
    {
      id: 'notif-supp-01',
      event: 'TICKET_CREATED',
      title: 'New customer support ticket',
      body: 'Customer Anand Sharma opened ticket TKT-1082 regarding service feedback.',
      category: 'SUPPORT',
      route: { type: 'ticket', id: 'TKT-1082' },
      createdAt: new Date(now - 15 * 60 * 1000).toISOString(),
      readAt: null,
      targetRoles: ['SUPPORT_EXECUTIVE', 'SUPER_ADMIN'],
    },
    {
      id: 'notif-supp-02',
      event: 'CUSTOMER_COMPLAINT',
      title: 'Customer complaint escalated',
      body: 'Urgent dispute resolution requested for cleaning ticket TKT-1082.',
      category: 'SUPPORT',
      route: { type: 'ticket', id: 'TKT-1082' },
      createdAt: new Date(now - 50 * 60 * 1000).toISOString(),
      readAt: null,
      targetRoles: ['SUPPORT_EXECUTIVE', 'SUPER_ADMIN'],
    },
    {
      id: 'notif-supp-03',
      event: 'SUPPORT_SLA_BREACH',
      title: 'Support SLA breach warning',
      body: 'High-priority complaint TKT-1082 response window expiring in 15 minutes.',
      category: 'SUPPORT',
      route: { type: 'ticket', id: 'TKT-1082' },
      createdAt: new Date(now - 80 * 60 * 1000).toISOString(),
      readAt: null,
      targetRoles: ['SUPPORT_EXECUTIVE', 'OPERATIONS_ADMIN', 'SUPER_ADMIN'],
    },
    {
      id: 'notif-sys-01',
      event: 'SYSTEM_ALERT',
      title: 'Platform configuration synchronized',
      body: 'Updated service area cluster definitions and commission fee matrices published.',
      category: 'SYSTEM',
      route: null,
      createdAt: new Date(now - 240 * 60 * 1000).toISOString(),
      readAt: null,
      targetRoles: ['SUPER_ADMIN'],
    },
  ];
}

/**
 * Real backend Notification Repository connecting to live /api/v1/notifications endpoints.
 */
export class RealNotificationRepository implements INotificationRepository {
  async getNotifications(filter?: NotificationFilter): Promise<NotificationPageResult> {
    try {
      const params: Record<string, unknown> = {};
      if (filter?.unreadOnly) params.unreadOnly = true;
      if (filter?.page) params.page = filter.page;
      if (filter?.limit) params.limit = filter.limit;

      const response = await httpClient.get<{
        data: Array<Record<string, unknown>>;
        meta?: { total?: number };
      }>('/notifications', { params });

      const rawList = Array.isArray(response.data?.data)
        ? response.data.data
        : Array.isArray(response.data)
          ? response.data
          : [];

      const user = useAuthStore.getState().user;
      const userRole = (user?.role || '').toUpperCase();

      const items: NotificationItem[] = rawList.map((raw) => {
        const id = String(raw.id || '');
        const event = String(raw.event || '');
        const routeObj = raw.route && typeof raw.route === 'object'
          ? (raw.route as { type?: string; id?: string })
          : null;
        const route: NotificationRoute | null = routeObj && routeObj.type && routeObj.id
          ? { type: routeObj.type as NotificationRoute['type'], id: String(routeObj.id) }
          : null;
        const category = deriveCategory(event, route);
        const title = raw.title ? String(raw.title) : deriveTitle(event, category);
        const body = String(raw.body || '');
        const readAt = raw.readAt ? String(raw.readAt) : null;
        const createdAt = raw.createdAt ? String(raw.createdAt) : new Date().toISOString();

        return {
          id,
          event,
          title,
          body,
          route,
          readAt,
          createdAt,
          category,
          targetRoles: [],
        };
      });

      // Role-based guarding on client side
      const filtered = userRole === 'SUPER_ADMIN' || !userRole
        ? items
        : items.filter((item) => {
            if (userRole === 'VERIFICATION_EXECUTIVE' || userRole === 'VERIFICATION_SUPERVISOR') {
              return item.category === 'VERIFICATION' || item.category === 'WORKER';
            }
            if (userRole === 'SUPPORT_EXECUTIVE') {
              return item.category === 'SUPPORT';
            }
            if (userRole === 'OPERATIONS_ADMIN') {
              return item.category !== 'VERIFICATION';
            }
            return true;
          });

      const unreadCount = filtered.filter((i) => !i.readAt).length;

      return {
        items: filtered,
        total: response.data?.meta?.total ?? filtered.length,
        unreadCount,
      };
    } catch (err) {
      throw mapHttpErrorToDomainError(err);
    }
  }

  async getUnreadCount(): Promise<number> {
    try {
      const response = await httpClient.get<{ count: number; unread?: number }>('/notifications/unread-count');
      return Number(response.data?.count ?? response.data?.unread ?? 0);
    } catch (err) {
      throw mapHttpErrorToDomainError(err);
    }
  }

  async markAsRead(notificationId: string): Promise<void> {
    try {
      await httpClient.post(`/notifications/${encodeURIComponent(notificationId)}/read`);
    } catch (err) {
      throw mapHttpErrorToDomainError(err);
    }
  }

  async markAsUnread(notificationId: string): Promise<void> {
    try {
      await httpClient.post(`/notifications/${encodeURIComponent(notificationId)}/unread`);
    } catch (err) {
      throw mapHttpErrorToDomainError(err);
    }
  }

  async markAllAsRead(): Promise<void> {
    try {
      await httpClient.post('/notifications/read-all');
    } catch (err) {
      throw mapHttpErrorToDomainError(err);
    }
  }
}

/**
 * Mock Notification Repository simulating backend in-app inbox with role-based delivery and persistence.
 */
export class MockNotificationRepository implements INotificationRepository {
  private notifications: NotificationItem[] = createInitialMockNotifications();

  public resetMockNotifications(): void {
    this.notifications = createInitialMockNotifications();
  }

  public setMockNotifications(items: NotificationItem[]): void {
    this.notifications = items;
  }

  private filterByRole(items: NotificationItem[]): NotificationItem[] {
    const user = useAuthStore.getState().user;
    if (!user || !user.role) return items;
    const role = user.role.toUpperCase();
    if (role === 'SUPER_ADMIN') return items;

    return items.filter((item) => {
      if (item.targetRoles && item.targetRoles.length > 0) {
        return item.targetRoles.some((tr) => tr.toUpperCase() === role);
      }
      return true;
    });
  }

  async getNotifications(filter?: NotificationFilter): Promise<NotificationPageResult> {
    let list = this.filterByRole(this.notifications);

    if (filter?.unreadOnly) {
      list = list.filter((n) => !n.readAt);
    }

    const unreadCount = this.filterByRole(this.notifications).filter((n) => !n.readAt).length;

    // Sort newest first
    list.sort((a, b) => new Date(b.createdAt).getTime() - new Date(a.createdAt).getTime());

    const page = filter?.page || 1;
    const limit = filter?.limit || 50;
    const startIndex = (page - 1) * limit;
    const paged = list.slice(startIndex, startIndex + limit);

    return {
      items: JSON.parse(JSON.stringify(paged)),
      total: list.length,
      unreadCount,
    };
  }

  async getUnreadCount(): Promise<number> {
    const list = this.filterByRole(this.notifications);
    return list.filter((n) => !n.readAt).length;
  }

  async markAsRead(notificationId: string): Promise<void> {
    const item = this.notifications.find((n) => n.id === notificationId);
    if (item) {
      item.readAt = new Date().toISOString();
    }
  }

  async markAsUnread(notificationId: string): Promise<void> {
    const item = this.notifications.find((n) => n.id === notificationId);
    if (item) {
      item.readAt = null;
    }
  }

  async markAllAsRead(): Promise<void> {
    const visibleIds = new Set(this.filterByRole(this.notifications).map((n) => n.id));
    const now = new Date().toISOString();
    this.notifications.forEach((n) => {
      if (visibleIds.has(n.id)) {
        n.readAt = now;
      }
    });
  }
}

let notificationRepoInstance: INotificationRepository | null = null;

export function createNotificationRepository(): INotificationRepository {
  if (!notificationRepoInstance) {
    if (env.VITE_USE_MOCK_AUTH) {
      notificationRepoInstance = new MockNotificationRepository();
    } else {
      notificationRepoInstance = new RealNotificationRepository();
    }
  }
  return notificationRepoInstance;
}

export const notificationRepository = createNotificationRepository();
