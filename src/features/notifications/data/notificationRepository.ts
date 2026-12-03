import { httpClient } from '../../../core/api/httpClient';
import { findRecordInPaginatedList } from '../../../core/api/entityResolution';
import { env } from '../../../core/config/env';
import { useAuthStore } from '../../../core/auth/authStore';
import { AdminUser } from '../../../core/auth/authTypes';
import { hasPermission, PERMISSIONS } from '../../../core/rbac/permissions';
import { NotFoundError, ForbiddenError, UnauthorizedError } from '../../../core/errors/DomainError';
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
  if (
    route?.type === 'verification' ||
    ev.includes('VERIF') ||
    ev.includes('RECHECK') ||
    ev.includes('DOC') ||
    ev.includes('CHECK_SUBMIT') ||
    ev.includes('CORRECTION')
  ) {
    return 'VERIFICATION';
  }
  if (route?.type === 'worker' || ev.includes('WORKER')) return 'WORKER';
  if (
    route?.type === 'booking' ||
    ev.includes('BOOKING') ||
    ev.includes('INTERVIEW') ||
    ev.includes('JOB_OPPORTUNITY') ||
    ev.includes('ATTENDANCE') ||
    ev.includes('REPLACEMENT') ||
    ev.includes('FIND_ANOTHER_WORKER')
  ) {
    return 'BOOKING';
  }
  if (route?.type === 'ticket' || ev.includes('TICKET') || ev.includes('SUPPORT') || ev.includes('COMPLAINT') || ev.includes('SLA')) return 'SUPPORT';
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
  if (ev === 'DOCUMENTS_RESUBMITTED' || ev === 'DOCUMENT_REUPLOADED') {
    return 'Updated documents submitted for verification';
  }
  if (ev === 'CHECK_SUBMITTED' || ev === 'VERIFICATION_CHECK_SUBMITTED') {
    return 'Verification check submitted';
  }
  if (ev === 'RECHECK_DUE') return 'Periodic re-check due';
  if (ev === 'CORRECTIONS_SUBMITTED') return 'Corrections submitted';
  if (ev === 'BOOKING_CONFIRMED') return 'New booking confirmed';
  if (ev === 'BOOKING_CANCELLED') return 'Booking cancellation alert';
  if (ev === 'BOOKING_STARTED') return 'Booking service started';
  if (ev === 'BOOKING_COMPLETED') return 'Booking completed';
  if (ev === 'BOOKING_MATCHED') return 'Worker matched for booking';
  if (ev === 'BOOKING_PAYMENT_DUE') return 'Booking payment due';
  if (ev === 'BOOKING_SLOT_PROPOSED') return 'New booking slot proposed';
  if (ev === 'BOOKING_SLOT_ANSWERED') return 'Booking slot answered';
  if (ev === 'INTERVIEW_TRIAL_SCHEDULED') return 'Interview / trial scheduled';
  if (ev === 'INTERVIEW_REQUESTED') return 'Interview requested';
  if (ev === 'INTERVIEW_RESPONDED') return 'Interview response received';
  if (ev === 'INTERVIEW_CANCELLED') return 'Interview cancelled';
  if (ev === 'INTERVIEW_OUTCOME') return 'Interview outcome updated';
  if (ev === 'JOB_OPPORTUNITY') return 'New job opportunity';
  if (ev === 'ATTENDANCE_EXCEPTION') return 'Attendance exception logged';
  if (ev === 'WORKER_ACTIVATED') return 'Worker activation readiness';
  if (ev === 'WORKER_VERIFIED') return 'Worker verification complete';
  if (ev === 'WORKER_ACCEPTED') return 'Worker accepted booking';
  if (ev === 'WORKER_DECLINED') return 'Worker declined booking';
  if (ev === 'VERIFICATION_APPROVED') return 'Verification check approved';
  if (ev === 'VERIFICATION_REJECTED') return 'Verification check rejected';
  if (ev === 'TICKET_CREATED') return 'New customer support ticket';
  if (ev === 'TICKET_UPDATE') return 'Support ticket updated';
  if (ev === 'TICKET_MESSAGE') return 'New ticket message';
  if (ev === 'CUSTOMER_COMPLAINT') return 'Customer complaint escalated';
  if (ev === 'SUPPORT_SLA_BREACH') return 'Support SLA breach warning';
  if (ev === 'PAYMENT_SUCCEEDED') return 'Payment received successfully';
  if (ev === 'PAYMENT_FAILED') return 'Payment processing failed';
  if (ev === 'PAYMENT_UNDER_REVIEW') return 'Payment under review';
  if (ev === 'PAYMENT_REFUND_INITIATED') return 'Payment refund initiated';
  if (ev === 'PAYMENT_REFUNDED') return 'Payment refund completed';
  if (ev === 'PAYMENT_EXCEPTION_ALERT') return 'Payment exception alert';
  if (ev === 'REPLACEMENT_UPDATE') return 'Worker replacement update';
  if (ev === 'FIND_ANOTHER_WORKER') return 'Replacement worker search initiated';
  if (ev === 'RATING_RECEIVED') return 'New rating / review received';
  if (ev === 'SYSTEM_ALERT') return 'System platform notification';
  return `${category.charAt(0) + category.slice(1).toLowerCase()} Notification`;
}

/**
 * Resolves destination deep link route path based on notification route and user role.
 */
export function resolveNotificationUrl(route?: NotificationRoute | null, userRole?: string): string | null {
  if (!route || !route.id || !route.id.trim()) return null;
  const cleanId = route.id.trim();
  const isVerificationRole = userRole === 'VERIFICATION_EXECUTIVE' || userRole === 'VERIFICATION_SUPERVISOR';
  switch (route.type) {
    case 'customer':
      return `/customers?customerId=${encodeURIComponent(cleanId)}`;
    case 'worker':
      return isVerificationRole
        ? `/verification?workerId=${encodeURIComponent(cleanId)}`
        : `/workers?workerId=${encodeURIComponent(cleanId)}`;
    case 'verification':
      return `/verification?workerId=${encodeURIComponent(cleanId)}`;
    case 'booking':
      return `/bookings?bookingId=${encodeURIComponent(cleanId)}&search=${encodeURIComponent(cleanId)}`;
    case 'ticket':
      return `/support?ticketId=${encodeURIComponent(cleanId)}`;
    case 'payment':
      return `/payments?search=${encodeURIComponent(cleanId)}`;
    default:
      return null;
  }
}

export interface NotificationNavigationResolution {
  url: string | null;
  reason?: 'NO_ROUTE' | 'INVALID_ID' | 'UNAUTHORIZED' | 'NOT_FOUND';
  message?: string;
}

function isUserAuthorizedForNotificationRoute(
  route: NotificationRoute,
  user: AdminUser | null | undefined
): boolean {
  if (!user) return false;
  const role = (user.role || '').toUpperCase();
  if (role === 'SUPER_ADMIN' || user.permissions?.includes('*')) return true;

  const hasPermsArray = Array.isArray(user.permissions) && user.permissions.length > 0;
  const isVerificationRole = role === 'VERIFICATION_EXECUTIVE' || role === 'VERIFICATION_SUPERVISOR';

  switch (route.type) {
    case 'customer':
      return hasPermsArray ? hasPermission(user.permissions, PERMISSIONS.CUSTOMER_VIEW) : !isVerificationRole;
    case 'worker':
      if (isVerificationRole) {
        return hasPermsArray
          ? hasPermission(user.permissions, PERMISSIONS.VERIFICATION_REVIEW) ||
              hasPermission(user.permissions, PERMISSIONS.WORKER_VIEW)
          : true;
      }
      return hasPermsArray ? hasPermission(user.permissions, PERMISSIONS.WORKER_VIEW) : true;
    case 'verification':
      return hasPermsArray ? hasPermission(user.permissions, PERMISSIONS.VERIFICATION_REVIEW) : isVerificationRole;
    case 'booking':
      return hasPermsArray ? hasPermission(user.permissions, PERMISSIONS.BOOKINGS_VIEW) : !isVerificationRole;
    case 'ticket':
      return hasPermsArray ? hasPermission(user.permissions, PERMISSIONS.SUPPORT_VIEW) : !isVerificationRole;
    case 'payment':
      return hasPermsArray ? hasPermission(user.permissions, PERMISSIONS.PAYMENTS_VIEW) : role === 'OPERATIONS_ADMIN';
    default:
      return false;
  }
}

async function resolveAdminEntityId(
  endpoint: '/admin/workers' | '/admin/customers',
  rawId: string,
  preferListLookup: boolean
): Promise<{ resolvedId: string | null; notFound: boolean; forbidden: boolean }> {
  if (preferListLookup) {
    try {
      const match = await findRecordInPaginatedList(endpoint, rawId);
      if (match?.id) return { resolvedId: String(match.id), notFound: false, forbidden: false };
      return { resolvedId: null, notFound: true, forbidden: false };
    } catch (err) {
      const mapped = mapHttpErrorToDomainError(err);
      if (mapped instanceof ForbiddenError || mapped instanceof UnauthorizedError) {
        return { resolvedId: null, notFound: false, forbidden: true };
      }
      // Fall back to direct lookup if list endpoint failed transiently
    }
  }

  try {
    await httpClient.get(`${endpoint}/${encodeURIComponent(rawId)}`);
    return { resolvedId: rawId, notFound: false, forbidden: false };
  } catch (err) {
    const mapped = mapHttpErrorToDomainError(err);
    if (mapped instanceof ForbiddenError || mapped instanceof UnauthorizedError) {
      return { resolvedId: null, notFound: false, forbidden: true };
    }
    if (mapped instanceof NotFoundError) {
      try {
        const match = await findRecordInPaginatedList(endpoint, rawId);
        if (match?.id) {
          return { resolvedId: String(match.id), notFound: false, forbidden: false };
        }
        return { resolvedId: null, notFound: true, forbidden: false };
      } catch (listErr) {
        const mappedListErr = mapHttpErrorToDomainError(listErr);
        if (mappedListErr instanceof ForbiddenError || mappedListErr instanceof UnauthorizedError) {
          return { resolvedId: null, notFound: false, forbidden: true };
        }
        return { resolvedId: null, notFound: true, forbidden: false };
      }
    }
    // Transient server/network failure: let destination view load and offer Retry
    return { resolvedId: rawId, notFound: false, forbidden: false };
  }
}

/**
 * Resolves the safe, role-authorized destination URL for a notification click.
 * Maps user-scoped registration IDs (WORKER_REGISTERED / CUSTOMER_REGISTERED) to their
 * canonical workerId / customerId without issuing repeated 404 requests.
 */
export async function resolveNotificationNavigation(
  item: Pick<NotificationItem, 'event' | 'route'>,
  user: AdminUser | null | undefined
): Promise<NotificationNavigationResolution> {
  if (!item.route) {
    return { url: null, reason: 'NO_ROUTE' };
  }

  const cleanId = typeof item.route.id === 'string' ? item.route.id.trim() : '';
  if (
    !cleanId ||
    cleanId.startsWith('chk-') ||
    cleanId.startsWith('check-') ||
    /^(null|undefined|nan)$/i.test(cleanId)
  ) {
    return {
      url: null,
      reason: 'INVALID_ID',
      message: 'This notification does not reference a valid record identifier.',
    };
  }

  if (!isUserAuthorizedForNotificationRoute(item.route, user)) {
    return {
      url: null,
      reason: 'UNAUTHORIZED',
      message: 'You do not have permission to access the referenced record.',
    };
  }

  let effectiveId = cleanId;
  const eventCode = (item.event || '').toUpperCase();

  if (!env.VITE_USE_MOCK_AUTH) {
    if (item.route.type === 'worker' || item.route.type === 'verification') {
      const preferListLookup = eventCode === 'WORKER_REGISTERED';
      const lookup = await resolveAdminEntityId('/admin/workers', cleanId, preferListLookup);
      if (lookup.forbidden) {
        return {
          url: null,
          reason: 'UNAUTHORIZED',
          message: 'You do not have permission to view this worker record.',
        };
      }
      if (lookup.notFound || !lookup.resolvedId) {
        return {
          url: null,
          reason: 'NOT_FOUND',
          message: 'The referenced worker application could not be found or registration is incomplete.',
        };
      }
      effectiveId = lookup.resolvedId;
    } else if (item.route.type === 'customer') {
      const preferListLookup = eventCode === 'CUSTOMER_REGISTERED';
      const lookup = await resolveAdminEntityId('/admin/customers', cleanId, preferListLookup);
      if (lookup.forbidden) {
        return {
          url: null,
          reason: 'UNAUTHORIZED',
          message: 'You do not have permission to view this customer record.',
        };
      }
      if (lookup.notFound || !lookup.resolvedId) {
        return {
          url: null,
          reason: 'NOT_FOUND',
          message: 'The referenced customer account could not be found.',
        };
      }
      effectiveId = lookup.resolvedId;
    }
  }

  const url = resolveNotificationUrl({ type: item.route.type, id: effectiveId }, user?.role);
  return url ? { url } : { url: null, reason: 'INVALID_ID', message: 'Unable to open referenced record.' };
}

/**
 * Removes duplicate notification records with matching IDs while preserving order.
 */
function deduplicateNotificationsById(items: NotificationItem[]): NotificationItem[] {
  const seenIds = new Set<string>();
  return items.filter((item) => {
    if (!item.id) return true;
    if (seenIds.has(item.id)) return false;
    seenIds.add(item.id);
    return true;
  });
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
      const userPermissions = user?.permissions;
      const hasPermsArray = Array.isArray(userPermissions) && userPermissions.length > 0;
      const hasWildcard = Boolean(userPermissions?.includes('*')) || userRole === 'SUPER_ADMIN';

      const mappedItems: NotificationItem[] = rawList.map((raw) => {
        const id = String(raw.id || '');
        const event = String(raw.event || '');
        const routeObj = raw.route && typeof raw.route === 'object'
          ? (raw.route as { type?: string; id?: string })
          : null;
        const metadata = raw.metadata && typeof raw.metadata === 'object'
          ? (raw.metadata as Record<string, unknown>)
          : undefined;

        let route: NotificationRoute | null = routeObj && routeObj.type && routeObj.id
          ? { type: routeObj.type as NotificationRoute['type'], id: String(routeObj.id) }
          : null;

        if (!route) {
          const evUpper = event.toUpperCase();
          const fallbackWorkerId =
            raw.workerId ||
            metadata?.workerId ||
            raw.applicantId ||
            metadata?.applicantId ||
            metadata?.userId ||
            raw.userId ||
            raw.entityId;
          if (
            fallbackWorkerId &&
            (evUpper === 'WORKER_REGISTERED' ||
              evUpper === 'WORKER_APPLICATION_SUBMITTED' ||
              evUpper === 'DOCUMENTS_SUBMITTED' ||
              evUpper === 'DOCUMENTS_RESUBMITTED' ||
              evUpper === 'DOCUMENT_REUPLOADED' ||
              evUpper === 'CHECK_SUBMITTED' ||
              evUpper === 'VERIFICATION_CHECK_SUBMITTED' ||
              evUpper === 'RECHECK_DUE' ||
              evUpper === 'CORRECTIONS_SUBMITTED')
          ) {
            route = {
              type: evUpper === 'WORKER_REGISTERED' ? 'worker' : 'verification',
              id: String(fallbackWorkerId),
            };
          }
        }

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

      // Deduplicate items by ID while preserving newest order
      const items = deduplicateNotificationsById(mappedItems);

      // Role & server-issued RBAC permission guarding on client side
      const filtered = hasWildcard || !userRole
        ? items
        : items.filter((item) => {
            if (item.category === 'SYSTEM') return true;
            if (hasPermsArray) {
              if (item.category === 'WORKER') {
                return (
                  hasPermission(userPermissions, PERMISSIONS.WORKER_VIEW) ||
                  hasPermission(userPermissions, PERMISSIONS.VERIFICATION_REVIEW)
                );
              }
              if (item.category === 'VERIFICATION') {
                return hasPermission(userPermissions, PERMISSIONS.VERIFICATION_REVIEW);
              }
              if (item.category === 'CUSTOMER') return hasPermission(userPermissions, PERMISSIONS.CUSTOMER_VIEW);
              if (item.category === 'BOOKING') return hasPermission(userPermissions, PERMISSIONS.BOOKINGS_VIEW);
              if (item.category === 'SUPPORT') return hasPermission(userPermissions, PERMISSIONS.SUPPORT_VIEW);
              if (item.category === 'PAYMENT') return hasPermission(userPermissions, PERMISSIONS.PAYMENTS_VIEW);
            }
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
      const response = await httpClient.get<Record<string, unknown>>('/notifications/unread-count');
      const root = response.data as Record<string, unknown> | undefined;
      const nested =
        root?.data && typeof root.data === 'object' ? (root.data as Record<string, unknown>) : undefined;
      const rawCount =
        nested?.count ??
        nested?.unread ??
        nested?.unreadCount ??
        root?.count ??
        root?.unread ??
        root?.unreadCount ??
        0;
      const numeric = Number(rawCount);
      return Number.isFinite(numeric) && numeric > 0 ? Math.floor(numeric) : 0;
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
    const dedupedVisible = deduplicateNotificationsById(this.filterByRole(this.notifications));

    let list = [...dedupedVisible];

    if (filter?.unreadOnly) {
      list = list.filter((n) => !n.readAt);
    }

    const unreadCount = dedupedVisible.filter((n) => !n.readAt).length;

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
    const list = deduplicateNotificationsById(this.filterByRole(this.notifications));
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
