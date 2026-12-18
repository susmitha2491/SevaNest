import { describe, it, expect, beforeEach, afterEach, vi } from 'vitest';
import { render, screen, within, waitFor, cleanup } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { MemoryRouter, useLocation } from 'react-router-dom';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { useAuthStore } from '../core/auth/authStore';
import { PERMISSIONS } from '../core/rbac/permissions';
import { httpClient } from '../core/api/httpClient';
import { NotificationBell } from '../features/notifications/presentation/NotificationBell';
import {
  clearNotificationSupportLookupCache,
  clearNotificationWorkerLookupCache,
  notificationRepository,
  RealNotificationRepository,
} from '../features/notifications/data/notificationRepository';

const RouteDisplay = () => {
  const loc = useLocation();
  return <div data-testid="route-display">{`${loc.pathname}${loc.search}`}</div>;
};

function renderBell(initialRoute = '/support') {
  const qc = new QueryClient({
    defaultOptions: {
      queries: { retry: false, gcTime: 0 },
      mutations: { retry: false },
    },
  });
  const utils = render(
    <QueryClientProvider client={qc}>
      <MemoryRouter initialEntries={[initialRoute]}>
        <NotificationBell />
        <RouteDisplay />
      </MemoryRouter>
    </QueryClientProvider>
  );
  return { ...utils, qc };
}

function setSupportExecSession() {
  useAuthStore.getState().setSession(
    {
      id: 'supp-exec-01',
      name: 'Pooja Sharma',
      email: 'support.exec@sevanest.in',
      role: 'SUPPORT_EXECUTIVE',
      permissions: [
        PERMISSIONS.SUPPORT_VIEW,
        PERMISSIONS.SUPPORT_MANAGE,
        PERMISSIONS.CUSTOMER_VIEW,
        PERMISSIONS.WORKER_VIEW,
      ],
    },
    'token-supp-01'
  );
}

describe('Support Notifications with Ticket Context', () => {
  beforeEach(() => {
    vi.restoreAllMocks();
    clearNotificationSupportLookupCache();
    clearNotificationWorkerLookupCache();
    useAuthStore.getState().clearSession(false);
    setSupportExecSession();
  });

  afterEach(() => {
    cleanup();
    vi.restoreAllMocks();
  });

  it('enriches generic backend support notifications in batch for New Ticket, Assigned, SLA Breached, and Escalated events', async () => {
    const repo = new RealNotificationRepository();

    const getSpy = vi.spyOn(httpClient, 'get').mockImplementation(async (url: string) => {
      if (url === '/notifications') {
        return {
          data: {
            data: [
              {
                id: 'n-sla',
                event: 'SUPPORT_SLA_BREACH',
                title: 'SLA breach',
                body: 'A ticket you own missed its resolution target.',
                route: { type: 'ticket', id: 'tkt-sla-1' },
                readAt: null,
                createdAt: new Date(Date.now() - 5 * 60_000).toISOString(),
              },
              {
                id: 'n-new',
                event: 'TICKET_CREATED',
                title: 'New support ticket',
                body: 'A new support ticket was submitted.',
                route: { type: 'ticket', id: 'tkt-new-2' },
                readAt: null,
                createdAt: new Date(Date.now() - 10 * 60_000).toISOString(),
              },
              {
                id: 'n-assigned',
                event: 'TICKET_ASSIGNED',
                title: 'Ticket assigned',
                body: 'A ticket has been assigned to you.',
                route: { type: 'ticket', id: 'tkt-ass-3' },
                readAt: null,
                createdAt: new Date(Date.now() - 15 * 60_000).toISOString(),
              },
              {
                id: 'n-escalated',
                event: 'TICKET_ESCALATED',
                title: 'Ticket escalated',
                body: 'A ticket was escalated to Operations.',
                route: { type: 'ticket', id: 'tkt-esc-4' },
                readAt: null,
                createdAt: new Date(Date.now() - 20 * 60_000).toISOString(),
              },
            ],
            meta: { total: 4 },
          },
        } as never;
      }

      if (url === '/admin/support/tickets') {
        return {
          data: {
            data: [
              {
                id: 'tkt-sla-1',
                creatorUserId: 'cust-user-1',
                creatorKind: 'CUSTOMER',
                subject: 'Morning cleaning shift no-show',
                description: 'Worker did not arrive at 7:00 AM.',
                priority: 'HIGH',
                status: 'IN_PROGRESS',
              },
              {
                id: 'tkt-new-2',
                creatorUserId: 'worker-user-2',
                creatorKind: 'WORKER',
                subject: 'Payout deduction clarification',
                description: 'Requested breakdown of weekly fee.',
                priority: 'MEDIUM',
                status: 'OPEN',
              },
              {
                id: 'tkt-ass-3',
                creatorUserId: 'cust-user-3',
                creatorKind: 'CUSTOMER',
                complainantName: 'Priya Reddy',
                subject: null,
                description: 'Cook arrived late without notice and missed meal prep.',
                priority: 'CRITICAL',
                status: 'IN_PROGRESS',
              },
              {
                id: 'tkt-esc-4',
                creatorUserId: 'cust-user-4',
                creatorKind: 'CUSTOMER',
                complainantName: 'Rajesh Kumar',
                subject: 'Immediate replacement requested',
                description: 'Need verified replacement elderly care helper.',
                priority: 'LOW',
                status: 'ESCALATED',
              },
            ],
            meta: { page: 1, limit: 100, total: 4, totalPages: 1 },
          },
        } as never;
      }

      if (url === '/admin/customers') {
        return {
          data: {
            data: [{ id: 'cust-profile-1', userId: 'cust-user-1', fullName: 'Anand Sharma' }],
          },
        } as never;
      }

      if (url === '/admin/workers') {
        return {
          data: {
            data: [{ id: 'worker-profile-2', userId: 'worker-user-2', fullName: 'Meena Bai' }],
          },
        } as never;
      }

      return { data: { data: [] } } as never;
    });

    const result = await repo.getNotifications();
    expect(result.items).toHaveLength(4);

    // Batched lookups: 1x /notifications, 1x /admin/support/tickets, 1x /admin/customers, 1x /admin/workers
    expect(getSpy.mock.calls.filter(([u]) => u === '/admin/support/tickets')).toHaveLength(1);
    expect(getSpy.mock.calls.filter(([u]) => u === '/admin/customers')).toHaveLength(1);
    expect(getSpy.mock.calls.filter(([u]) => u === '/admin/workers')).toHaveLength(1);

    const slaItem = result.items.find((i) => i.id === 'n-sla')!;
    expect(slaItem.title).toBe('SLA target breached');
    expect(slaItem.complainantName).toBe('Anand Sharma');
    expect(slaItem.complainantType).toBe('CUSTOMER');
    expect(slaItem.ticketSubject).toBe('Morning cleaning shift no-show');
    expect(slaItem.ticketPriority).toBe('HIGH');
    expect(slaItem.body).toContain('Raised by: Anand Sharma');
    expect(slaItem.body).toContain('Issue: Morning cleaning shift no-show');
    expect(slaItem.body).not.toContain('missed its resolution target');

    const newItem = result.items.find((i) => i.id === 'n-new')!;
    expect(newItem.title).toBe('New ticket raised by Meena Bai');
    expect(newItem.complainantName).toBe('Meena Bai');
    expect(newItem.complainantType).toBe('WORKER');
    expect(newItem.body).toBe('Issue: Payout deduction clarification');

    const assignedItem = result.items.find((i) => i.id === 'n-assigned')!;
    expect(assignedItem.title).toBe('Ticket assigned to you');
    expect(assignedItem.complainantName).toBe('Priya Reddy');
    expect(assignedItem.ticketDescription).toBe('Cook arrived late without notice and missed meal prep.');
    expect(assignedItem.ticketPriority).toBe('CRITICAL');

    const escItem = result.items.find((i) => i.id === 'n-escalated')!;
    expect(escItem.title).toBe('Ticket escalated');
    expect(escItem.complainantName).toBe('Rajesh Kumar');
    expect(escItem.ticketPriority).toBe('LOW');

    // Calling again within cache TTL reuses cached support tickets without re-fetching /admin/support/tickets
    await repo.getNotifications();
    expect(getSpy.mock.calls.filter(([u]) => u === '/admin/support/tickets')).toHaveLength(1);
  });

  it('omits generic placeholders like "Customer" or "Worker" cleanly when complainant details are genuinely unavailable', async () => {
    const repo = new RealNotificationRepository();

    vi.spyOn(httpClient, 'get').mockImplementation(async (url: string) => {
      if (url === '/notifications') {
        return {
          data: {
            data: [
              {
                id: 'n-missing-name',
                event: 'TICKET_ASSIGNED',
                title: 'Ticket assigned',
                body: 'A ticket has been assigned to you.',
                route: { type: 'ticket', id: 'tkt-no-name' },
                readAt: null,
                createdAt: new Date().toISOString(),
              },
            ],
            meta: { total: 1 },
          },
        } as never;
      }
      if (url === '/admin/support/tickets') {
        return {
          data: {
            data: [
              {
                id: 'tkt-no-name',
                creatorUserId: 'unknown-user',
                creatorKind: 'CUSTOMER',
                complainantName: 'Customer',
                subject: 'Invoice receipt requested',
                description: 'Need receipt copy',
                priority: null,
                status: 'OPEN',
              },
            ],
            meta: { page: 1, limit: 100, total: 1, totalPages: 1 },
          },
        } as never;
      }
      return { data: { data: [] } } as never;
    });

    const result = await repo.getNotifications();
    expect(result.items).toHaveLength(1);
    const item = result.items[0];
    expect(item.complainantName).toBeUndefined();
    expect(item.ticketPriority).toBeUndefined();
    expect(item.title).toBe('Ticket assigned to you');
    expect(item.body).toBe('Issue: Invoice receipt requested');
    expect(item.body).not.toMatch(/Raised by:\s*Customer/i);
  });

  it('renders rich Support ticket hierarchy in NotificationBell and supports View Ticket click-through and mark-all-read', async () => {
    const user = userEvent.setup();

    const items = [
      {
        id: 'supp-ui-1',
        event: 'SUPPORT_SLA_BREACH',
        title: 'SLA target breached',
        body: 'Raised by: Anand Sharma · Issue: Worker absent without notice',
        category: 'SUPPORT' as const,
        route: { type: 'ticket' as const, id: 'TKT-9001' },
        readAt: null,
        createdAt: new Date(Date.now() - 4 * 60_000).toISOString(),
        targetRoles: ['SUPPORT_EXECUTIVE'],
        ticketId: 'TKT-9001',
        complainantName: 'Anand Sharma',
        complainantType: 'CUSTOMER' as const,
        ticketSubject: 'Worker absent without notice for morning shift',
        ticketPriority: 'HIGH',
      },
      {
        id: 'supp-ui-2',
        event: 'TICKET_CREATED',
        title: 'New ticket raised by Meena Bai',
        body: 'Issue: Platform fee deduction question',
        category: 'SUPPORT' as const,
        route: { type: 'ticket' as const, id: 'TKT-9002' },
        readAt: null,
        createdAt: new Date(Date.now() - 12 * 60_000).toISOString(),
        targetRoles: ['SUPPORT_EXECUTIVE'],
        ticketId: 'TKT-9002',
        complainantName: 'Meena Bai',
        complainantType: 'WORKER' as const,
        ticketDescription: 'Very detailed grievance explanation about weekly payout fee calculation discrepancy.',
        ticketPriority: 'MEDIUM',
      },
    ];

    vi.spyOn(notificationRepository, 'getUnreadCount').mockResolvedValue(2);
    vi.spyOn(notificationRepository, 'getNotifications').mockResolvedValue({
      items,
      total: 2,
      unreadCount: 2,
    });
    const markAsReadSpy = vi.spyOn(notificationRepository, 'markAsRead').mockResolvedValue(undefined);
    const markAllSpy = vi.spyOn(notificationRepository, 'markAllAsRead').mockResolvedValue(undefined);

    renderBell();

    const bell = await screen.findByTestId('notification-bell-button');
    await user.click(bell);

    const card1 = await screen.findByTestId('notification-item-supp-ui-1');
    expect(within(card1).getByTestId('notification-event-type')).toHaveTextContent('SLA Breached');
    expect(within(card1).getByTestId('notification-priority')).toHaveTextContent('High');
    expect(within(card1).getByTestId('notification-timestamp')).toBeInTheDocument();
    expect(within(card1).getByText('SLA target breached')).toBeInTheDocument();
    expect(within(card1).getByTestId('notification-complainant')).toHaveTextContent('Raised by: Anand Sharma (Customer)');
    expect(within(card1).getByTestId('notification-issue-text')).toHaveTextContent(
      'Issue: Worker absent without notice for morning shift'
    );
    expect(within(card1).queryByTestId('notification-ticket-id')).not.toBeInTheDocument();
    expect(within(card1).queryByText(/#?TKT-9001/)).not.toBeInTheDocument();
    expect(within(card1).getByText('View Ticket')).toBeInTheDocument();

    const card2 = screen.getByTestId('notification-item-supp-ui-2');
    expect(within(card2).getByTestId('notification-event-type')).toHaveTextContent('New Ticket');
    expect(within(card2).getByTestId('notification-priority')).toHaveTextContent('Medium');
    expect(within(card2).getByTestId('notification-complainant-name')).toHaveTextContent('Meena Bai');
    expect(within(card2).getByText('(Worker)')).toBeInTheDocument();
    expect(within(card2).getByTestId('notification-issue-text')).toHaveTextContent(
      'Issue: Very detailed grievance explanation about weekly payout fee calculation discrepancy.'
    );
    expect(within(card2).queryByTestId('notification-ticket-id')).not.toBeInTheDocument();
    expect(within(card2).queryByText(/#?TKT-9002/)).not.toBeInTheDocument();

    // Mark all read works cleanly
    await user.click(screen.getByTestId('mark-all-read-button'));
    expect(markAllSpy).toHaveBeenCalledTimes(1);

    // Click View Ticket card -> marks read and navigates to /support?ticketId=TKT-9001
    await user.click(card1);
    await waitFor(() => {
      expect(markAsReadSpy).toHaveBeenCalledWith('supp-ui-1');
      expect(screen.getByTestId('route-display')).toHaveTextContent('/support?ticketId=TKT-9001');
    });
  });

  it('does not query support tickets for Verification Executive lacking SUPPORT_VIEW', async () => {
    useAuthStore.getState().setSession(
      {
        id: 've-only-1',
        name: 'Verification Officer',
        email: 've@sevanest.in',
        role: 'VERIFICATION_EXECUTIVE',
        permissions: [PERMISSIONS.VERIFICATION_REVIEW],
      },
      've-tok'
    );

    const repo = new RealNotificationRepository();
    const getSpy = vi.spyOn(httpClient, 'get').mockImplementation(async (url: string) => {
      if (url === '/notifications') {
        return {
          data: {
            data: [
              {
                id: 'n-supp-hidden',
                event: 'TICKET_CREATED',
                title: 'New ticket',
                body: 'Support ticket',
                route: { type: 'ticket', id: 'tkt-secret' },
                readAt: null,
                createdAt: new Date().toISOString(),
              },
            ],
            meta: { total: 1 },
          },
        } as never;
      }
      return { data: { data: [] } } as never;
    });

    const result = await repo.getNotifications();
    expect(result.items).toHaveLength(0);
    expect(getSpy.mock.calls.filter(([u]) => u === '/admin/support/tickets')).toHaveLength(0);
  });
});
