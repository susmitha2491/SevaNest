import { beforeEach, describe, expect, it, vi } from 'vitest';
import { act, fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { RouterProvider, createMemoryRouter } from 'react-router-dom';
import { routes } from '../app/router/routes';
import { useAuthStore } from '../core/auth/authStore';
import { AdminRole } from '../core/auth/authTypes';
import { PERMISSIONS } from '../core/rbac/permissions';
import { getAccessibleNavigation } from '../core/rbac/navigationRegistry';
import {
  notificationRepository,
  RealNotificationRepository,
} from '../features/notifications/data/notificationRepository';
import {
  INotificationRepository,
  NotificationCategory,
  NotificationItem,
} from '../features/notifications/domain/types';
import { httpClient } from '../core/api/httpClient';

function renderPortal(initialEntry = '/notifications') {
  const queryClient = new QueryClient({
    defaultOptions: {
      queries: { retry: false, gcTime: 0 },
      mutations: { retry: false },
    },
  });
  const router = createMemoryRouter(routes, {
    initialEntries: [initialEntry],
  });

  return {
    ...render(
      <QueryClientProvider client={queryClient}>
        <RouterProvider router={router} />
      </QueryClientProvider>
    ),
    router,
    queryClient,
  };
}

function setSessionForRole(role: AdminRole, permissions: string[]) {
  useAuthStore.getState().setSession(
    {
      id: `user-${role.toLowerCase()}`,
      name: role,
      email: `${role.toLowerCase()}@sevanest.in`,
      role,
      permissions,
    },
    `token-${role.toLowerCase()}`
  );
}

function buildSamplePool(): NotificationItem[] {
  const baseMs = Date.parse('2026-12-21T10:00:00.000Z');
  return [
    {
      id: 'n-worker-1',
      event: 'WORKER_REGISTERED',
      title: 'New Worker Registered',
      body: 'Ravi Kumar joined onboarding queue.',
      category: 'WORKER',
      route: { type: 'worker', id: 'wrk-101' },
      readAt: null,
      createdAt: new Date(baseMs - 5 * 60_000).toISOString(),
      targetRoles: [],
      workerId: 'wrk-101',
      workerName: 'Ravi Kumar',
    },
    {
      id: 'n-verif-1',
      event: 'DOCUMENTS_SUBMITTED',
      title: 'Verification Documents Submitted',
      body: 'Aadhaar submitted by Zoya Khan.',
      category: 'VERIFICATION',
      route: { type: 'verification', id: 'wrk-102' },
      readAt: null,
      createdAt: new Date(baseMs - 10 * 60_000).toISOString(),
      targetRoles: [],
      workerId: 'wrk-102',
      workerName: 'Zoya Khan',
      checkType: 'IDENTITY',
    },
    {
      id: 'n-cust-1',
      event: 'CUSTOMER_REGISTERED',
      title: 'Customer Account Created',
      body: 'Meera Nair registered in Madhapur.',
      category: 'CUSTOMER',
      route: { type: 'customer', id: 'cust-201' },
      readAt: '2026-12-21T09:00:00.000Z',
      createdAt: new Date(baseMs - 20 * 60_000).toISOString(),
      targetRoles: [],
      customerId: 'cust-201',
      customerName: 'Meera Nair',
    },
    {
      id: 'n-book-1',
      event: 'BOOKING_CANCELLED',
      title: 'Booking Cancelled',
      body: 'Booking BK-90210 cancelled by customer.',
      category: 'BOOKING',
      route: { type: 'booking', id: 'bk-90210' },
      readAt: null,
      createdAt: new Date(baseMs - 30 * 60_000).toISOString(),
      targetRoles: [],
      bookingRef: 'BK-90210',
      customerName: 'Anand Sharma',
    },
    {
      id: 'n-pay-1',
      event: 'PAYMENT_FAILED',
      title: 'Payment Failed',
      body: 'Gateway failure on TXN-4455.',
      category: 'PAYMENT',
      route: { type: 'payment', id: 'pay-4455' },
      readAt: null,
      createdAt: new Date(baseMs - 40 * 60_000).toISOString(),
      targetRoles: [],
      transactionRef: 'TXN-4455',
      paymentAmountText: '₹499.00',
    },
    {
      id: 'n-supp-1',
      event: 'TICKET_CREATED',
      title: 'New Ticket Raised',
      body: 'Worker late arrival grievance opened.',
      category: 'SUPPORT',
      route: { type: 'ticket', id: 'tkt-771' },
      readAt: null,
      createdAt: new Date(baseMs - 50 * 60_000).toISOString(),
      targetRoles: [],
      ticketId: 'tkt-771',
      complainantName: 'Priya Reddy',
      complainantType: 'CUSTOMER',
      ticketSubject: 'Worker late arrival',
      ticketPriority: 'HIGH',
    },
    {
      id: 'n-sys-1',
      event: 'SYSTEM_ALERT',
      title: 'Scheduled Maintenance Completed',
      body: 'SLA webhook job synchronization completed.',
      category: 'SYSTEM',
      route: null,
      readAt: '2026-12-21T08:00:00.000Z',
      createdAt: new Date(baseMs - 60 * 60_000).toISOString(),
      targetRoles: [],
    },
  ];
}

describe('Global Notifications Module (Sidebar, Dedicated Page & Bell Sync)', () => {
  beforeEach(() => {
    vi.restoreAllMocks();
    useAuthStore.getState().clearSession(false);
    window.localStorage.clear();
    window.sessionStorage.clear();
  });

  it('places Notifications with Bell icon immediately below Dashboard for all 4 Admin roles without rendering a sidebar count badge', async () => {
    const roles: Array<{ role: AdminRole; perms: string[]; count: number }> = [
      { role: 'SUPER_ADMIN', perms: ['*'], count: 14 },
      { role: 'OPERATIONS_ADMIN', perms: [PERMISSIONS.DASHBOARD_VIEW, PERMISSIONS.BOOKINGS_VIEW], count: 3 },
      { role: 'VERIFICATION_EXECUTIVE', perms: [PERMISSIONS.DASHBOARD_VIEW, PERMISSIONS.VERIFICATION_REVIEW, PERMISSIONS.WORKER_VIEW], count: 8 },
      { role: 'SUPPORT_EXECUTIVE', perms: [PERMISSIONS.DASHBOARD_VIEW, PERMISSIONS.SUPPORT_VIEW], count: 57 },
    ];

    for (const cfg of roles) {
      const nav = getAccessibleNavigation({
        id: `u-${cfg.role}`,
        name: cfg.role,
        email: `${cfg.role.toLowerCase()}@sevanest.in`,
        role: cfg.role,
        permissions: cfg.perms,
      });
      expect(nav[0].id).toBe('dashboard');
      expect(nav[1].id).toBe('notifications');
      expect(nav[1].name).toBe('Notifications');
      expect(nav[1].path).toBe('/notifications');
    }

    // Verify rendered sidebar immediately after Dashboard with clean normal item (no sidebar unread badge) while header bell shows unread count
    setSessionForRole('VERIFICATION_EXECUTIVE', [
      PERMISSIONS.DASHBOARD_VIEW,
      PERMISSIONS.VERIFICATION_REVIEW,
      PERMISSIONS.WORKER_VIEW,
    ]);
    vi.spyOn(notificationRepository, 'getUnreadCount').mockResolvedValue(8);
    vi.spyOn(notificationRepository, 'getNotifications').mockResolvedValue({
      items: buildSamplePool().filter((i) => i.category === 'VERIFICATION' || i.category === 'WORKER'),
      total: 2,
      unreadCount: 2,
      availableCategories: ['WORKER', 'VERIFICATION'],
    });
    vi.spyOn(
      notificationRepository as Required<INotificationRepository>,
      'getAvailableCategories'
    ).mockResolvedValue(['WORKER', 'VERIFICATION'] as NotificationCategory[]);

    renderPortal('/notifications');

    expect(await screen.findByTestId('notification-badge')).toHaveTextContent('8');
    expect(await screen.findByTestId('notifications-tab-RECENT', {}, { timeout: 5000 })).toBeInTheDocument();
    expect(screen.queryByTestId('sidebar-notifications-unread-badge')).not.toBeInTheDocument();

    const navEl = screen.getByRole('navigation');
    const links = within(navEl).getAllByRole('link');
    expect(links[0]).toHaveAttribute('href', '/dashboard');
    expect(links[1]).toHaveAttribute('href', '/notifications');
    expect(links[1]).toHaveTextContent('Notifications');
    expect(links[1].querySelector('svg')).toBeInTheDocument();
    expect(links[1]).toHaveClass('active');
  });

  it('enforces role-based notification category visibility and filters (All/Unread/Read, Category, Search, Pagination)', async () => {
    const user = userEvent.setup();
    const fullPool = buildSamplePool();

    setSessionForRole('SUPPORT_EXECUTIVE', [
      PERMISSIONS.DASHBOARD_VIEW,
      PERMISSIONS.SUPPORT_VIEW,
      PERMISSIONS.SUPPORT_MANAGE,
    ]);

    const getSpy = vi.spyOn(notificationRepository, 'getNotifications').mockImplementation(async (filter) => {
      // Simulate repository returning authorized items
      let filtered = fullPool.filter((i) => i.category === 'SUPPORT' || i.category === 'SYSTEM');
      if (filter?.unreadOnly) filtered = filtered.filter((i) => !i.readAt);
      if (filter?.readOnly) filtered = filtered.filter((i) => Boolean(i.readAt));
      if (filter?.category && filter.category !== 'ALL') {
        filtered = filtered.filter((i) => i.category === filter.category);
      }
      if (filter?.search) {
        const q = filter.search.toLowerCase();
        filtered = filtered.filter(
          (i) => i.title.toLowerCase().includes(q) || i.body.toLowerCase().includes(q)
        );
      }
      const page = filter?.page || 1;
      const limit = filter?.limit || 20;
      return {
        items: filtered.slice((page - 1) * limit, page * limit),
        total: filtered.length,
        unreadCount: filtered.filter((i) => !i.readAt).length,
        page,
        limit,
        totalPages: Math.max(1, Math.ceil(filtered.length / limit)),
        hasMore: page * limit < filtered.length,
        availableCategories: ['SUPPORT', 'SYSTEM'],
      };
    });
    vi.spyOn(notificationRepository, 'getUnreadCount').mockResolvedValue(1);
    vi.spyOn(
      notificationRepository as Required<INotificationRepository>,
      'getAvailableCategories'
    ).mockResolvedValue([
      'SUPPORT',
      'SYSTEM',
      'VERIFICATION',
      'PAYMENT',
    ] as NotificationCategory[]);

    renderPortal('/notifications');

    // Simplified 3-tab navigation: Recent (default), Unread, All Notifications (no Read tab or category chip row)
    expect(await screen.findByTestId('notifications-tab-RECENT')).toHaveAttribute(
      'aria-selected',
      'true'
    );
    expect(screen.getByTestId('notifications-tab-UNREAD')).toBeInTheDocument();
    expect(screen.getByTestId('notifications-tab-ALL')).toBeInTheDocument();
    expect(screen.queryByTestId('notifications-tab-READ')).not.toBeInTheDocument();
    expect(screen.queryByTestId('notifications-category-filters')).not.toBeInTheDocument();

    // Default Recent tab displays unread notifications only (n-supp-1) with clean card metadata
    const supportCard = await screen.findByTestId('notifications-page-item-n-supp-1');
    expect(supportCard).toBeInTheDocument();
    expect(within(supportCard).getByText(/Raised by:\s*Priya Reddy \(Customer\)/i)).toBeInTheDocument();
    expect(within(supportCard).getByText(/Issue:\s*Worker late arrival/i)).toBeInTheDocument();
    expect(within(supportCard).getByText('High')).toBeInTheDocument();
    expect(within(supportCard).getByRole('button', { name: /View Ticket/i })).toBeInTheDocument();
    expect(screen.queryByTestId('notifications-page-item-n-sys-1')).not.toBeInTheDocument();

    // Category dropdown enforces RBAC: Support & System options present; Verification & Payment excluded
    const categorySelect = screen.getByTestId('notifications-category-select');
    const optionValues = Array.from(categorySelect.querySelectorAll('option')).map((o) =>
      o.getAttribute('value')
    );
    expect(optionValues).toEqual(['ALL', 'SUPPORT', 'SYSTEM']);

    // Unread tab fetches unread notifications including all unread pages
    await user.click(screen.getByTestId('notifications-tab-UNREAD'));
    await waitFor(() =>
      expect(getSpy).toHaveBeenLastCalledWith(expect.objectContaining({ unreadOnly: true }))
    );
    expect(await screen.findByTestId('notifications-page-item-n-supp-1')).toBeInTheDocument();
    expect(screen.queryByTestId('notifications-page-item-n-sys-1')).not.toBeInTheDocument();

    // All Notifications preserves read notification history + supports compact Category dropdown & Search
    await user.click(screen.getByTestId('notifications-tab-ALL'));
    expect(await screen.findByTestId('notifications-page-item-n-sys-1')).toBeInTheDocument();

    await user.selectOptions(categorySelect, 'SUPPORT');
    await waitFor(() =>
      expect(getSpy).toHaveBeenLastCalledWith(expect.objectContaining({ category: 'SUPPORT' }))
    );
    expect(screen.queryByTestId('notifications-page-item-n-sys-1')).not.toBeInTheDocument();

    await user.selectOptions(categorySelect, 'ALL');
    const searchInput = screen.getByTestId('notifications-search-input');
    await user.type(searchInput, 'Maintenance');
    await waitFor(() =>
      expect(getSpy).toHaveBeenLastCalledWith(expect.objectContaining({ search: 'Maintenance' }))
    );
  });

  it('synchronizes Mark as Read (immediate removal from Recent/Unread), Mark as Unread, and Mark All as Read between Bell badge and Full Page', async () => {
    const user = userEvent.setup();
    let pool = buildSamplePool();

    setSessionForRole('SUPER_ADMIN', ['*']);

    vi.spyOn(notificationRepository, 'getUnreadCount').mockImplementation(
      async () => pool.filter((i) => !i.readAt).length
    );
    vi.spyOn(
      notificationRepository as Required<INotificationRepository>,
      'getAvailableCategories'
    ).mockResolvedValue([
      'WORKER',
      'VERIFICATION',
      'CUSTOMER',
      'BOOKING',
      'PAYMENT',
      'SUPPORT',
      'SYSTEM',
    ] as NotificationCategory[]);
    vi.spyOn(notificationRepository, 'getNotifications').mockImplementation(async (filter) => {
      let list = [...pool];
      if (filter?.unreadOnly) list = list.filter((i) => !i.readAt);
      if (filter?.readOnly) list = list.filter((i) => Boolean(i.readAt));
      return {
        items: list,
        total: list.length,
        unreadCount: pool.filter((i) => !i.readAt).length,
        page: 1,
        limit: 20,
        totalPages: 1,
        hasMore: false,
        availableCategories: [...new Set(pool.map((i) => i.category))],
      };
    });
    const readSpy = vi.spyOn(notificationRepository, 'markAsRead').mockImplementation(async (id) => {
      pool = pool.map((i) => (i.id === id ? { ...i, readAt: '2026-12-21T10:30:00.000Z' } : i));
    });
    const unreadSpy = vi.spyOn(notificationRepository, 'markAsUnread').mockImplementation(async (id) => {
      pool = pool.map((i) => (i.id === id ? { ...i, readAt: null } : i));
    });
    const markAllSpy = vi.spyOn(notificationRepository, 'markAllAsRead').mockImplementation(async () => {
      pool = pool.map((i) => ({ ...i, readAt: i.readAt || '2026-12-21T10:35:00.000Z' }));
    });

    renderPortal('/notifications');

    // Initially 5 unread across header bell & page pill, and read items excluded from Recent (sidebar stays clean)
    expect(await screen.findByTestId('notification-badge')).toHaveTextContent('5');
    expect(await screen.findByTestId('notifications-page-unread-pill')).toHaveTextContent('5 unread');
    expect(screen.queryByTestId('sidebar-notifications-unread-badge')).not.toBeInTheDocument();
    expect(await screen.findByTestId('notifications-page-item-n-worker-1')).toBeInTheDocument();
    expect(screen.getByTestId('notifications-page-unread-dot-n-worker-1')).toBeInTheDocument();
    expect(screen.queryByTestId('notifications-page-item-n-cust-1')).not.toBeInTheDocument();

    // Mark 1 unread notification as read -> removed from Recent immediately & counts drop to 4
    await user.click(await screen.findByTestId('notifications-mark-read-n-worker-1'));
    await waitFor(() => expect(readSpy).toHaveBeenCalledWith('n-worker-1'));
    await waitFor(() => {
      expect(screen.queryByTestId('notifications-page-item-n-worker-1')).not.toBeInTheDocument();
      expect(screen.getByTestId('notification-badge')).toHaveTextContent('4');
      expect(screen.getByTestId('notifications-page-unread-pill')).toHaveTextContent('4 unread');
    });

    // Also removed from Unread view while preserved in All Notifications
    await user.click(screen.getByTestId('notifications-tab-UNREAD'));
    expect(await screen.findByTestId('notifications-page-item-n-verif-1')).toBeInTheDocument();
    expect(screen.queryByTestId('notifications-page-item-n-worker-1')).not.toBeInTheDocument();

    // Switch to All Notifications -> previously read & newly read items remain accessible
    await user.click(screen.getByTestId('notifications-tab-ALL'));
    expect(await screen.findByTestId('notifications-page-item-n-cust-1')).toBeInTheDocument();
    expect(await screen.findByTestId('notifications-page-item-n-worker-1')).toBeInTheDocument();

    // Mark 1 read notification as unread from All Notifications -> counts increment to 5 and appears back in Recent
    await user.click(await screen.findByTestId('notifications-mark-unread-n-cust-1'));
    await waitFor(() => expect(unreadSpy).toHaveBeenCalledWith('n-cust-1'));
    await waitFor(() => {
      expect(screen.getByTestId('notification-badge')).toHaveTextContent('5');
      expect(screen.getByTestId('notifications-page-unread-pill')).toHaveTextContent('5 unread');
    });

    // Return to Recent -> newly unread item appears and Mark All Read clears badge & pill
    await user.click(screen.getByTestId('notifications-tab-RECENT'));
    expect(await screen.findByTestId('notifications-page-item-n-cust-1')).toBeInTheDocument();
    await user.click(screen.getByTestId('notifications-mark-all-read-btn'));
    await waitFor(() => expect(markAllSpy).toHaveBeenCalled());
    await waitFor(() => {
      expect(screen.queryByTestId('notification-badge')).not.toBeInTheDocument();
      expect(screen.queryByTestId('notifications-page-unread-pill')).not.toBeInTheDocument();
    });
    expect(await screen.findByTestId('notifications-empty-view-all-btn')).toBeInTheDocument();
  });

  it('keeps Bell as a compact non-mutating preview and navigates to /notifications on View All Notifications', async () => {
    const user = userEvent.setup();
    setSessionForRole('OPERATIONS_ADMIN', [
      PERMISSIONS.DASHBOARD_VIEW,
      PERMISSIONS.BOOKINGS_VIEW,
      PERMISSIONS.PAYMENTS_VIEW,
    ]);

    const eighteenNotifications: NotificationItem[] = Array.from({ length: 18 }, (_, idx) => ({
      id: `n-op-${idx + 1}`,
      event: 'BOOKING_CONFIRMED',
      title: `Booking ${idx + 1} confirmed`,
      body: `Service schedule active for B-${100 + idx}.`,
      category: 'BOOKING',
      route: { type: 'booking', id: `b-${100 + idx}` },
      readAt: null,
      createdAt: new Date(Date.now() - idx * 60_000).toISOString(),
      targetRoles: [],
    }));

    vi.spyOn(notificationRepository, 'getUnreadCount').mockResolvedValue(18);
    vi.spyOn(notificationRepository, 'getNotifications').mockImplementation(async (filter) => {
      const page = filter?.page || 1;
      const limit = filter?.limit || 20;
      return {
        items: eighteenNotifications.slice((page - 1) * limit, page * limit),
        total: eighteenNotifications.length,
        unreadCount: 18,
        page,
        limit,
        totalPages: 1,
        hasMore: false,
        availableCategories: ['BOOKING'],
      };
    });
    const markReadSpy = vi.spyOn(notificationRepository, 'markAsRead').mockResolvedValue(undefined);

    const { router } = renderPortal('/account');

    // Open bell preview
    await user.click(await screen.findByTestId('notification-bell-button'));
    expect(await screen.findByTestId('notification-panel')).toBeInTheDocument();

    // Bell renders compact preview (15 items) and never marks read on open
    expect(await screen.findByTestId('notification-item-n-op-1')).toBeInTheDocument();
    expect(screen.queryByTestId('notification-item-n-op-16')).not.toBeInTheDocument();
    expect(markReadSpy).not.toHaveBeenCalled();

    // Clicking View All Notifications opens /notifications showing all 18 items
    await user.click(screen.getByTestId('view-all-notifications-btn'));
    await waitFor(() => expect(router.state.location.pathname).toBe('/notifications'));
    expect(screen.queryByTestId('notification-panel')).not.toBeInTheDocument();
    expect(await screen.findByTestId('notifications-page-item-n-op-18')).toBeInTheDocument();
  });

  it('supports pagination controls, error recovery state, and RealNotificationRepository server/client filtering', async () => {
    const user = userEvent.setup();
    setSessionForRole('SUPER_ADMIN', ['*']);

    // Verify RealNotificationRepository handles filtered pagination without extra entity calls on non-visible pages
    vi.spyOn(httpClient, 'get').mockImplementation(async (url: string, config?: { params?: unknown }) => {
      if (url === '/notifications') {
        const params = config?.params as Record<string, unknown> | undefined;
        const p = Number(params?.page || 1);
        const l = Number(params?.limit || 20);
        const isUnreadOnly = Boolean(params?.unreadOnly);
        if (p === 1 && l === 100) {
          return {
            data: {
              data: [
                {
                  id: 'sys-1',
                  event: 'SYSTEM_ALERT',
                  title: 'Config Published',
                  body: 'Area rules synced',
                  readAt: '2026-12-21T07:00:00.000Z',
                  createdAt: '2026-12-21T07:00:00.000Z',
                  route: null,
                },
                {
                  id: 'sys-2',
                  event: 'SYSTEM_ALERT',
                  title: 'SLA Threshold Updated',
                  body: 'Response SLA updated to 4h',
                  readAt: null,
                  createdAt: '2026-12-21T08:00:00.000Z',
                  route: null,
                },
              ],
              meta: { total: 2 },
            },
          } as never;
        }
        if (p === 1 && l === 20 && isUnreadOnly) {
          return {
            data: {
              data: [
                {
                  id: 'sys-2',
                  event: 'SYSTEM_ALERT',
                  title: 'SLA Threshold Updated',
                  body: 'Response SLA updated to 4h',
                  readAt: null,
                  createdAt: '2026-12-21T08:00:00.000Z',
                  route: null,
                },
              ],
              meta: { total: 1, totalPages: 1, page: 1, limit: 20 },
            },
          } as never;
        }
      }
      return { data: { data: [], meta: { total: 0 } } } as never;
    });

    const realRepo = new RealNotificationRepository();
    const newestUnreadRes = await realRepo.getNotifications({
      unreadOnly: true,
      page: 1,
      limit: 20,
    });
    expect(newestUnreadRes.items).toHaveLength(1);
    expect(newestUnreadRes.items[0].id).toBe('sys-2');

    // Verify RealNotificationRepository sorts newest-first in filtered mode when backend returns unsorted items
    vi.spyOn(httpClient, 'get').mockImplementationOnce(async () => ({
      data: {
        data: [
          {
            id: 'sys-older',
            event: 'SYSTEM_ALERT',
            title: 'Older Alert',
            body: 'Older event',
            readAt: null,
            createdAt: '2026-12-20T06:00:00.000Z',
            route: null,
          },
          {
            id: 'sys-newer',
            event: 'SYSTEM_ALERT',
            title: 'Newer Alert',
            body: 'Newer event',
            readAt: null,
            createdAt: '2026-12-21T12:00:00.000Z',
            route: null,
          },
        ],
        meta: { total: 2, totalPages: 1, page: 1, limit: 100 },
      },
    } as never));
    const sortedFiltered = await realRepo.getNotifications({
      category: 'SYSTEM',
      page: 1,
      limit: 20,
    });
    expect(sortedFiltered.items.map((i) => i.id)).toEqual(['sys-newer', 'sys-older']);

    const readOnlyRes = await realRepo.getNotifications({
      readOnly: true,
      category: 'SYSTEM',
      search: 'Config',
      page: 1,
      limit: 10,
    });
    expect(readOnlyRes.items).toHaveLength(1);
    expect(readOnlyRes.items[0].id).toBe('sys-1');

    vi.restoreAllMocks();
    setSessionForRole('SUPER_ADMIN', ['*']);
    vi.spyOn(notificationRepository, 'getUnreadCount').mockResolvedValue(25);
    vi.spyOn(
      notificationRepository as Required<INotificationRepository>,
      'getAvailableCategories'
    ).mockResolvedValue(['SYSTEM'] as NotificationCategory[]);
    const pageSpy = vi
      .spyOn(notificationRepository, 'getNotifications')
      .mockRejectedValueOnce(new Error('Notification service temporarily unavailable.'))
      .mockImplementation(async (filter) => {
        const pg = filter?.page || 1;
        return {
          items: [
            {
              id: `pg-${pg}`,
              event: 'SYSTEM_ALERT',
              title: `Alert Page ${pg}`,
              body: 'System diagnostic item',
              category: 'SYSTEM',
              route: null,
              readAt: null,
              createdAt: '2026-12-21T09:00:00.000Z',
              targetRoles: [],
            },
            {
              id: `pg-${pg}-newer`,
              event: 'SYSTEM_ALERT',
              title: `Latest Alert Page ${pg}`,
              body: 'Latest diagnostic item',
              category: 'SYSTEM',
              route: null,
              readAt: null,
              createdAt: '2026-12-21T11:00:00.000Z',
              targetRoles: [],
            },
          ],
          total: 40,
          unreadCount: 25,
          page: pg,
          limit: 20,
          totalPages: 2,
          hasMore: pg < 2,
          availableCategories: ['SYSTEM'],
        };
      });

    renderPortal('/notifications');

    // Error state renders with Retry
    expect(await screen.findByTestId('notifications-page-error')).toBeInTheDocument();
    expect(screen.getByText('Notification service temporarily unavailable.')).toBeInTheDocument();

    await act(async () => {
      fireEvent.click(screen.getByRole('button', { name: /Retry/i }));
    });

    expect(await screen.findByTestId('notifications-page-item-pg-1')).toBeInTheDocument();
    const renderedPage1Ids = screen
      .getAllByTestId(/^notifications-page-item-pg-1/)
      .map((el) => el.getAttribute('data-testid'));
    expect(renderedPage1Ids).toEqual([
      'notifications-page-item-pg-1-newer',
      'notifications-page-item-pg-1',
    ]);
    expect(screen.getByTestId('notifications-pagination')).toHaveTextContent('Page 1 of 2');

    // Navigate to Page 2
    await user.click(screen.getByTestId('notifications-next-page'));
    await waitFor(() =>
      expect(pageSpy).toHaveBeenLastCalledWith(expect.objectContaining({ page: 2, limit: 20 }))
    );
    expect(await screen.findByTestId('notifications-page-item-pg-2')).toBeInTheDocument();
    expect(screen.getByTestId('notifications-pagination')).toHaveTextContent('Page 2 of 2');
  });
});
