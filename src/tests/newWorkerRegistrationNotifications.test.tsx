import React from 'react';
import { describe, it, expect, beforeEach, afterEach, vi } from 'vitest';
import { render, screen, fireEvent, waitFor, act } from '@testing-library/react';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { MemoryRouter, useLocation } from 'react-router-dom';
import { useAuthStore } from '../core/auth/authStore';
import { PERMISSIONS } from '../core/rbac/permissions';
import { httpClient } from '../core/api/httpClient';
import { NotificationBell } from '../features/notifications/presentation/NotificationBell';
import {
  notificationRepository,
  RealNotificationRepository,
} from '../features/notifications/data/notificationRepository';
import { UnauthorizedError } from '../core/errors/DomainError';

const RouteDisplay: React.FC = () => {
  const loc = useLocation();
  return <div data-testid="route-display">{loc.pathname + loc.search}</div>;
};

function renderBellWithRouter(pollIntervalMs = 10000) {
  const queryClient = new QueryClient({
    defaultOptions: {
      queries: { retry: false, gcTime: 0 },
      mutations: { retry: false },
    },
  });

  const result = render(
    <QueryClientProvider client={queryClient}>
      <MemoryRouter initialEntries={['/dashboard']}>
        <NotificationBell pollIntervalMs={pollIntervalMs} />
        <RouteDisplay />
      </MemoryRouter>
    </QueryClientProvider>
  );

  return { ...result, queryClient };
}

describe('Real-Time Worker Registration Notifications & Polling Delivery', () => {
  beforeEach(() => {
    vi.restoreAllMocks();
    useAuthStore.getState().clearSession();
  });

  afterEach(() => {
    vi.useRealTimers();
  });

  it('delivers WORKER_REGISTERED and WORKER_APPLICATION_SUBMITTED notifications to Verification Executive and Super Admin', async () => {
    const repo = new RealNotificationRepository();
    vi.spyOn(httpClient, 'get').mockResolvedValue({
      data: {
        data: [
          {
            id: 'notif-reg-1',
            event: 'WORKER_REGISTERED',
            title: 'New worker registered',
            body: 'Meena Kumari registered via Worker App.',
            route: { type: 'worker', id: 'W-NEW-101' },
            readAt: null,
            createdAt: '2026-12-01T10:00:00Z',
          },
          {
            id: 'notif-sub-1',
            event: 'WORKER_APPLICATION_SUBMITTED',
            title: 'Worker application awaiting verification',
            body: 'Meena Kumari submitted her application.',
            route: null,
            metadata: { workerId: 'W-NEW-101' },
            readAt: null,
            createdAt: '2026-12-01T10:01:00Z',
          },
        ],
        meta: { total: 2 },
      },
    } as never);

    useAuthStore.getState().setSession(
      {
        id: 've-1',
        name: 'Verif Exec',
        email: 've@sevanest.in',
        role: 'VERIFICATION_EXECUTIVE',
        permissions: [PERMISSIONS.VERIFICATION_REVIEW, PERMISSIONS.VERIFICATION_DOCUMENT_VIEW],
      },
      've-token'
    );
    const veRes = await repo.getNotifications();
    expect(veRes.items).toHaveLength(2);
    expect(veRes.items[1].route).toEqual({ type: 'verification', id: 'W-NEW-101' });

    useAuthStore.getState().setSession(
      {
        id: 'sa-1',
        name: 'Super Admin',
        email: 'sa@sevanest.in',
        role: 'SUPER_ADMIN',
        permissions: Object.values(PERMISSIONS),
      },
      'sa-token'
    );
    const saRes = await repo.getNotifications();
    expect(saRes.items).toHaveLength(2);
    expect(saRes.unreadCount).toBe(2);
  });

  it('excludes worker registration notifications from unauthorized roles (Support Executive or user lacking worker/verification permissions)', async () => {
    const repo = new RealNotificationRepository();
    vi.spyOn(httpClient, 'get').mockResolvedValue({
      data: {
        data: [
          {
            id: 'notif-reg-secret',
            event: 'WORKER_REGISTERED',
            title: 'New worker registered',
            body: 'Confidential applicant',
            route: { type: 'worker', id: 'W-CONF-1' },
            readAt: null,
            createdAt: '2026-12-01T10:00:00Z',
          },
          {
            id: 'notif-tkt-1',
            event: 'TICKET_CREATED',
            title: 'New customer support ticket',
            body: 'Ticket TKT-100',
            route: { type: 'ticket', id: 'TKT-100' },
            readAt: null,
            createdAt: '2026-12-01T09:50:00Z',
          },
        ],
        meta: { total: 2 },
      },
    } as never);

    useAuthStore.getState().setSession(
      {
        id: 'supp-1',
        name: 'Support Exec',
        email: 'support@sevanest.in',
        role: 'SUPPORT_EXECUTIVE',
        permissions: [PERMISSIONS.SUPPORT_VIEW],
      },
      'supp-token'
    );
    const suppRes = await repo.getNotifications();
    expect(suppRes.items.map((i) => i.id)).toEqual(['notif-tkt-1']);

    // Even for non-super admin roles, lacking WORKER_VIEW / VERIFICATION_REVIEW hides worker info
    useAuthStore.getState().setSession(
      {
        id: 'ops-restricted',
        name: 'Limited Ops',
        email: 'ops@sevanest.in',
        role: 'OPERATIONS_ADMIN',
        permissions: [PERMISSIONS.DASHBOARD_VIEW, PERMISSIONS.BOOKINGS_VIEW],
      },
      'ops-token'
    );
    const limitedRes = await repo.getNotifications();
    expect(limitedRes.items).toHaveLength(0);
  });

  it('updates badge count AND notification list automatically without page refresh on new worker registration', async () => {
    vi.useFakeTimers({ shouldAdvanceTime: true });
    let unread = 0;
    let listItems = [] as Array<Record<string, unknown>>;

    vi.spyOn(notificationRepository, 'getUnreadCount').mockImplementation(async () => unread);
    vi.spyOn(notificationRepository, 'getNotifications').mockImplementation(async () => ({
      items: listItems as never,
      total: listItems.length,
      unreadCount: unread,
    }));

    useAuthStore.getState().setSession(
      {
        id: 've-live',
        name: 'Verification Executive',
        email: 've@sevanest.in',
        role: 'VERIFICATION_EXECUTIVE',
        permissions: [PERMISSIONS.VERIFICATION_REVIEW],
      },
      've-token'
    );

    renderBellWithRouter(5000);

    await waitFor(() => {
      expect(screen.getByTestId('notification-bell-button')).toBeInTheDocument();
    });
    expect(screen.queryByTestId('notification-badge')).not.toBeInTheDocument();

    // Open panel while empty, then keep it open as a new worker registers
    fireEvent.click(screen.getByTestId('notification-bell-button'));
    expect(await screen.findByTestId('notification-empty')).toBeInTheDocument();

    unread = 1;
    listItems = [
      {
        id: 'notif-new-worker',
        event: 'WORKER_REGISTERED',
        title: 'New worker registered',
        body: 'Kiran Verma registered via Worker App.',
        category: 'WORKER',
        route: { type: 'worker', id: 'W-NEW-77' },
        readAt: null,
        createdAt: '2026-12-01T10:05:00Z',
        targetRoles: ['VERIFICATION_EXECUTIVE', 'SUPER_ADMIN'],
      },
    ];

    await act(async () => {
      await vi.advanceTimersByTimeAsync(5200);
    });

    await waitFor(() => {
      expect(screen.getByTestId('notification-badge')).toHaveTextContent('1');
      expect(screen.getByText('New worker registered')).toBeInTheDocument();
      expect(screen.getByText('Kiran Verma registered via Worker App.')).toBeInTheDocument();
    });
  });

  it('clicks new worker notification to route Verification Executive to /verification and Super Admin to /workers', async () => {
    const userWorkerId = 'user-reg-55';
    const canonicalWorkerId = 'worker-uuid-55';

    vi.spyOn(notificationRepository, 'getUnreadCount').mockResolvedValue(1);
    vi.spyOn(notificationRepository, 'getNotifications').mockResolvedValue({
      items: [
        {
          id: 'notif-click-1',
          event: 'WORKER_REGISTERED',
          title: 'New worker registered',
          body: 'Anitha Rao joined SevaNest.',
          category: 'WORKER',
          route: { type: 'worker', id: userWorkerId },
          readAt: null,
          createdAt: '2026-12-01T10:10:00Z',
          targetRoles: ['VERIFICATION_EXECUTIVE', 'SUPER_ADMIN'],
        },
      ],
      total: 1,
      unreadCount: 1,
    });
    vi.spyOn(notificationRepository, 'markAsRead').mockResolvedValue(undefined);
    vi.spyOn(httpClient, 'get').mockResolvedValue({
      data: {
        data: [{ id: canonicalWorkerId, userId: userWorkerId, fullName: 'Anitha Rao' }],
        meta: { total: 1, totalPages: 1 },
      },
    } as never);

    // 1. Verification Executive
    useAuthStore.getState().setSession(
      {
        id: 've-click',
        name: 'Verif Exec',
        email: 've@sevanest.in',
        role: 'VERIFICATION_EXECUTIVE',
        permissions: [PERMISSIONS.VERIFICATION_REVIEW],
      },
      've-tok'
    );
    const { unmount } = renderBellWithRouter(10000);
    fireEvent.click(await screen.findByTestId('notification-bell-button'));
    fireEvent.click(await screen.findByTestId('notification-item-notif-click-1'));
    await waitFor(() => {
      expect(screen.getByTestId('route-display')).toHaveTextContent(
        `/workers?workerId=${userWorkerId}`.replace('/workers', '/verification')
      );
    });
    unmount();

    // 2. Super Admin
    useAuthStore.getState().setSession(
      {
        id: 'sa-click',
        name: 'Super Admin',
        email: 'sa@sevanest.in',
        role: 'SUPER_ADMIN',
        permissions: Object.values(PERMISSIONS),
      },
      'sa-tok'
    );
    renderBellWithRouter(10000);
    fireEvent.click(await screen.findByTestId('notification-bell-button'));
    fireEvent.click(await screen.findByTestId('notification-item-notif-click-1'));
    await waitFor(() => {
      expect(screen.getByTestId('route-display')).toHaveTextContent(
        `/workers?workerId=${userWorkerId}`
      );
    });
  });

  it('deduplicates notifications across duplicate events and reconnect refreshes', async () => {
    const repo = new RealNotificationRepository();
    vi.spyOn(httpClient, 'get').mockResolvedValue({
      data: {
        data: [
          {
            id: 'dup-1',
            event: 'WORKER_REGISTERED',
            title: 'New worker registered',
            body: 'Worker A registered.',
            route: { type: 'worker', id: 'W-1' },
            readAt: null,
            createdAt: '2026-12-01T10:15:00Z',
          },
          {
            id: 'dup-1',
            event: 'WORKER_REGISTERED',
            title: 'New worker registered',
            body: 'Worker A registered.',
            route: { type: 'worker', id: 'W-1' },
            readAt: null,
            createdAt: '2026-12-01T10:15:00Z',
          },
        ],
        meta: { total: 2 },
      },
    } as never);

    useAuthStore.getState().setSession(
      {
        id: 'sa-dedupe',
        name: 'Super Admin',
        email: 'sa@sevanest.in',
        role: 'SUPER_ADMIN',
        permissions: Object.values(PERMISSIONS),
      },
      'sa-tok'
    );

    const repoResult = await repo.getNotifications();
    expect(repoResult.items).toHaveLength(1);

    const getListSpy = vi.spyOn(notificationRepository, 'getNotifications').mockResolvedValue(repoResult);
    vi.spyOn(notificationRepository, 'getUnreadCount').mockResolvedValue(1);

    renderBellWithRouter(10000);
    fireEvent.click(await screen.findByTestId('notification-bell-button'));
    expect(await screen.findAllByTestId('notification-item-dup-1')).toHaveLength(1);

    // Simulate network reconnection triggering refetch without duplicating old notifications
    await act(async () => {
      window.dispatchEvent(new window.Event('online'));
      await Promise.resolve();
    });
    await waitFor(() => {
      expect(getListSpy.mock.calls.length).toBeGreaterThanOrEqual(2);
    });
    expect(screen.getAllByTestId('notification-item-dup-1')).toHaveLength(1);
  });

  it('cleans up listeners and stops polling timers on unmount, logout, and expired auth (401)', async () => {
    vi.useFakeTimers({ shouldAdvanceTime: true });
    const removeWindowSpy = vi.spyOn(window, 'removeEventListener');
    const removeDocSpy = vi.spyOn(document, 'removeEventListener');

    const countSpy = vi
      .spyOn(notificationRepository, 'getUnreadCount')
      .mockRejectedValueOnce(new UnauthorizedError('Token expired'));

    useAuthStore.getState().setSession(
      {
        id: 've-auth-exp',
        name: 'Verif Exec',
        email: 've@sevanest.in',
        role: 'VERIFICATION_EXECUTIVE',
        permissions: [PERMISSIONS.VERIFICATION_REVIEW],
      },
      'expired-tok'
    );

    const { unmount } = renderBellWithRouter(4000);

    await waitFor(() => {
      expect(countSpy).toHaveBeenCalledTimes(1);
    });

    // Polling stops after UnauthorizedError instead of hammering server
    await act(async () => {
      await vi.advanceTimersByTimeAsync(12_000);
    });
    expect(countSpy).toHaveBeenCalledTimes(1);

    unmount();
    expect(removeWindowSpy).toHaveBeenCalledWith('online', expect.any(Function));
    expect(removeDocSpy).toHaveBeenCalledWith('visibilitychange', expect.any(Function));
  });
});
