import { beforeEach, describe, expect, it, vi } from 'vitest';
import { render, screen, within } from '@testing-library/react';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { MemoryRouter } from 'react-router-dom';
import { httpClient } from '../core/api/httpClient';
import { useAuthStore } from '../core/auth/authStore';
import { PERMISSIONS } from '../core/rbac/permissions';
import { dynamicAdminAccountsCache } from '../features/audit/data/auditRepository';
import { RealSupportRepository } from '../features/support/data/supportRepository';
import { TicketDetailModal } from '../features/support/presentation/TicketDetailModal';
import { SupportTicketDetail } from '../features/support/domain/types';

function renderModal(ticket: SupportTicketDetail) {
  const queryClient = new QueryClient({
    defaultOptions: {
      queries: { retry: false, gcTime: 0 },
      mutations: { retry: false },
    },
  });

  return render(
    <QueryClientProvider client={queryClient}>
      <MemoryRouter>
        <TicketDetailModal ticket={ticket} isOpen={true} onClose={vi.fn()} />
      </MemoryRouter>
    </QueryClientProvider>
  );
}

describe('Support Ticket Audit Actor Attribution', () => {
  beforeEach(() => {
    vi.restoreAllMocks();
    dynamicAdminAccountsCache.clear();
  });

  it('1, 2, 3, 4 & 6. resolves Super Admin, Support Executive, and Operations Admin actors across distinct historical events in the same ticket without assuming current user acted', async () => {
    const SUPER_ID = '01a11eec-ff90-73c8-972a-b88e3151ada0';
    const SUPPORT_ID = '01a12fa2-37c7-7531-ad8a-da94787eb8d3';
    const OPS_ID = '01a12fa2-413e-7741-96e1-1047692e8527';

    // Logged in as Super Admin with fallback placeholder 'Account' (when backend /users/me omits personal name)
    useAuthStore.setState({
      user: {
        id: SUPER_ID,
        name: 'Account',
        email: 'sevanest@admin.in',
        role: 'SUPER_ADMIN',
        permissions: ['*'],
      },
      isAuthenticated: true,
      accessToken: 'sa-token',
    });

    vi.spyOn(httpClient, 'get').mockImplementation(async (url: string) => {
      if (url === '/admin/support/tickets/TKT-ACTOR-1') {
        return {
          headers: { etag: '"v4"' },
          data: {
            data: {
              id: 'TKT-ACTOR-1',
              category: { id: 'cat-1', code: 'WORKER_CONDUCT', name: 'Worker conduct' },
              creatorUserId: 'CUST-1',
              creatorKind: 'CUSTOMER',
              complainantName: 'Polo',
              description: 'Worker behaviour concern',
              status: 'CLOSED',
              priority: 'MEDIUM',
              assignedToUserId: OPS_ID,
              createdAt: '2026-12-16T09:01:06.203Z',
              escalatedAt: '2026-12-16T11:47:47.513Z',
              closedAt: '2026-12-17T06:00:00.000Z',
              resolution: 'Warning issued and replacement scheduled.',
              history: [
                {
                  type: 'CREATED',
                  fromStatus: null,
                  toStatus: 'OPEN',
                  createdAt: '2026-12-16T09:01:06.224Z',
                  actorUserId: 'CUST-1',
                  internalNote: null,
                },
                {
                  type: 'ESCALATED',
                  fromStatus: 'OPEN',
                  toStatus: 'ESCALATED',
                  createdAt: '2026-12-16T11:47:47.521Z',
                  actorUserId: SUPPORT_ID,
                  internalNote: 'okay!',
                },
                {
                  type: 'PRIORITY_SET',
                  fromStatus: 'ESCALATED',
                  toStatus: 'ESCALATED',
                  createdAt: '2026-12-17T04:57:53.235Z',
                  actorUserId: SUPER_ID,
                  internalNote: 'priority none -> LOW',
                },
                {
                  type: 'ASSIGNED',
                  fromStatus: 'ESCALATED',
                  toStatus: 'IN_PROGRESS',
                  createdAt: '2026-12-17T05:10:00.000Z',
                  actorUserId: OPS_ID,
                  internalNote: 'Assigned to Operations team for resolution.',
                },
                {
                  type: 'CLOSED',
                  fromStatus: 'IN_PROGRESS',
                  toStatus: 'CLOSED',
                  createdAt: '2026-12-17T06:00:00.000Z',
                  actorUserId: OPS_ID,
                  internalNote: 'Warning issued and replacement scheduled.',
                },
              ],
            },
          },
        } as never;
      }

      if (url === '/admin/support/tickets/TKT-ACTOR-1/messages') {
        return {
          data: {
            data: [
              {
                id: 'msg-int-1',
                from: 'ADMIN',
                body: 'Escalation follow-up completed with worker.',
                createdAt: '2026-12-17T05:30:00.000Z',
                authorUserId: OPS_ID,
                internal: true,
              },
            ],
          },
        } as never;
      }

      if (url === '/admin/users') {
        return {
          data: {
            data: [
              {
                id: SUPER_ID,
                email: 'sevanest@admin.in',
                roles: ['SUPER_ADMIN'],
              },
              {
                id: SUPPORT_ID,
                email: 'support.executive@sevanest.example.com',
                roles: ['SUPPORT_EXECUTIVE'],
              },
              {
                id: OPS_ID,
                email: 'operations.manager@sevanest.example.com',
                roles: ['OPERATIONS_ADMIN'],
              },
            ],
          },
        } as never;
      }

      return { data: { data: [] } } as never;
    });

    const repo = new RealSupportRepository();
    const ticket = await repo.getTicketById('TKT-ACTOR-1');
    expect(ticket).not.toBeNull();

    renderModal(ticket!);

    const escalationEl = await screen.findByTestId('timeline-escalation-event');
    expect(escalationEl).toHaveTextContent('Actor: Support Executive');
    expect(escalationEl).toHaveTextContent('16 Dec 2026, 05:17 PM IST');

    const lifecycleCards = screen.getAllByTestId('timeline-lifecycle-event');
    const priorityCard = lifecycleCards.find((el) => el.textContent?.includes('Priority set to Low'));
    expect(priorityCard).toBeDefined();
    expect(priorityCard!).toHaveTextContent('Actor: Super Admin');
    expect(priorityCard!).toHaveTextContent('17 Dec 2026, 10:27 AM IST');

    const assignedCard = lifecycleCards.find((el) => el.textContent?.includes('Case Assigned'));
    expect(assignedCard).toBeDefined();
    expect(assignedCard!).toHaveTextContent('Actor: Operations Admin');

    expect(screen.getByText(/Escalation follow-up completed with worker\./)).toBeInTheDocument();
    expect(document.body.textContent).not.toContain('Staff (01a11eec');
    expect(document.body.textContent).not.toContain('Account (');
    expect(document.body.textContent).not.toContain('Super Admin (Super Admin)');
  });

  it('4. displays administrator personal name alongside role when authoritative backend record includes personal name', async () => {
    const NAMED_SUPER_ID = 'admin-named-001';
    useAuthStore.setState({
      user: {
        id: 'other-admin',
        name: 'Account',
        email: 'ops@sevanest.in',
        role: 'SUPER_ADMIN',
        permissions: ['*'],
      },
      isAuthenticated: true,
      accessToken: 'token',
    });

    vi.spyOn(httpClient, 'get').mockImplementation(async (url: string) => {
      if (url === '/admin/support/tickets/TKT-NAMED-1') {
        return {
          data: {
            data: {
              id: 'TKT-NAMED-1',
              category: { name: 'Worker conduct' },
              creatorUserId: 'CUST-9',
              creatorKind: 'CUSTOMER',
              complainantName: 'Ramesh',
              description: 'Priority review ticket',
              status: 'OPEN',
              priority: 'HIGH',
              createdAt: '2026-12-17T04:00:00.000Z',
              history: [
                {
                  type: 'PRIORITY_SET',
                  fromStatus: 'OPEN',
                  toStatus: 'OPEN',
                  createdAt: '2026-12-17T04:57:53.235Z',
                  actorUserId: NAMED_SUPER_ID,
                  internalNote: 'priority LOW -> HIGH',
                },
              ],
            },
          },
        } as never;
      }
      if (url === '/admin/support/tickets/TKT-NAMED-1/messages') {
        return { data: { data: [] } } as never;
      }
      if (url === '/admin/users') {
        return {
          data: {
            data: [
              {
                id: NAMED_SUPER_ID,
                name: 'Susmitha Polugari',
                email: 'susmitha@sevanest.in',
                roles: ['SUPER_ADMIN'],
              },
            ],
          },
        } as never;
      }
      return { data: { data: [] } } as never;
    });

    const repo = new RealSupportRepository();
    const ticket = await repo.getTicketById('TKT-NAMED-1');
    renderModal(ticket!);

    const cards = await screen.findAllByTestId('timeline-lifecycle-event');
    const priorityCard = cards.find((el) => el.textContent?.includes('Priority changed from Low to High'));
    expect(priorityCard).toBeDefined();
    expect(priorityCard!).toHaveTextContent('Actor: Susmitha Polugari (Super Admin)');
  });

  it('2 & 5. falls back safely to Administrator for unresolvable actor IDs without exposing raw Staff (UUID) and fixes Account (Support Executive) placeholder', async () => {
    const CURRENT_SUPPORT_ID = '01a12fa2-37c7-7531-ad8a-da94787eb8d3';
    const OTHER_ADMIN_ID = '01a11eec-ff90-73c8-972a-b88e3151ada0';

    useAuthStore.setState({
      user: {
        id: CURRENT_SUPPORT_ID,
        name: 'Account',
        email: 'support.executive@sevanest.example.com',
        role: 'SUPPORT_EXECUTIVE',
        permissions: [PERMISSIONS.SUPPORT_VIEW, PERMISSIONS.SUPPORT_MANAGE],
      },
      isAuthenticated: true,
      accessToken: 'se-token',
    });

    const getSpy = vi.spyOn(httpClient, 'get').mockImplementation(async (url: string) => {
      if (url === '/admin/support/tickets/TKT-FALLBACK-1') {
        return {
          data: {
            data: {
              id: 'TKT-FALLBACK-1',
              category: { name: 'Worker conduct' },
              creatorUserId: 'CUST-2',
              creatorKind: 'CUSTOMER',
              complainantName: 'Polo',
              description: 'Worker Behaviour is not feeling well',
              status: 'ESCALATED',
              priority: 'MEDIUM',
              createdAt: '2026-12-16T09:01:06.203Z',
              escalatedAt: '2026-12-16T11:47:47.513Z',
              history: [
                {
                  type: 'ESCALATED',
                  fromStatus: 'OPEN',
                  toStatus: 'ESCALATED',
                  createdAt: '2026-12-16T11:47:47.521Z',
                  actorUserId: CURRENT_SUPPORT_ID,
                  internalNote: 'okay!',
                },
                {
                  type: 'PRIORITY_SET',
                  fromStatus: 'ESCALATED',
                  toStatus: 'ESCALATED',
                  createdAt: '2026-12-17T04:57:53.235Z',
                  actorUserId: OTHER_ADMIN_ID,
                  internalNote: 'priority none -> LOW',
                },
              ],
            },
          },
        } as never;
      }
      return { data: { data: [] } } as never;
    });

    const repo = new RealSupportRepository();
    const ticket = await repo.getTicketById('TKT-FALLBACK-1');
    renderModal(ticket!);

    // Support Executive without user.view / audit.view must NOT spam /admin/users or /admin/audit-logs
    expect(getSpy).not.toHaveBeenCalledWith('/admin/users', expect.anything());
    expect(getSpy).not.toHaveBeenCalledWith('/admin/audit-logs', expect.anything());

    const summary = await screen.findByTestId('escalation-summary-card');
    expect(within(summary).getByText('Support Executive')).toBeInTheDocument();
    expect(within(summary).queryByText(/Account/i)).not.toBeInTheDocument();

    const escCard = screen.getByTestId('timeline-escalation-event');
    expect(escCard).toHaveTextContent('Actor: Support Executive');
    expect(escCard).not.toHaveTextContent('Account');

    const lifecycleCards = screen.getAllByTestId('timeline-lifecycle-event');
    const prioCard = lifecycleCards.find((el) => el.textContent?.includes('Priority set to Low'));
    expect(prioCard).toBeDefined();
    expect(prioCard!).toHaveTextContent('Actor: Administrator');
    expect(prioCard!).not.toHaveTextContent('Staff (');
    expect(prioCard!).not.toHaveTextContent('01a11eec');
  });

  it('1 & 4. resolves historical actors from /admin/audit-logs when /admin/users directory omits the actor', async () => {
    const HIST_OPS_ID = '01a12fa2-413e-7741-96e1-1047692e8527';

    useAuthStore.setState({
      user: {
        id: 'sa-001',
        name: 'Account',
        email: 'sevanest@admin.in',
        role: 'SUPER_ADMIN',
        permissions: [PERMISSIONS.SUPPORT_VIEW, PERMISSIONS.AUDIT_VIEW],
      },
      isAuthenticated: true,
      accessToken: 'sa-token',
    });

    vi.spyOn(httpClient, 'get').mockImplementation(async (url: string) => {
      if (url === '/admin/support/tickets/TKT-AUDIT-FALLBACK') {
        return {
          data: {
            data: {
              id: 'TKT-AUDIT-FALLBACK',
              category: { name: 'Payment' },
              creatorUserId: 'CUST-4',
              creatorKind: 'CUSTOMER',
              complainantName: 'Anita',
              description: 'Status check',
              status: 'IN_PROGRESS',
              priority: 'MEDIUM',
              createdAt: '2026-12-17T03:00:00.000Z',
              history: [
                {
                  type: 'STATUS_UPDATE',
                  fromStatus: 'OPEN',
                  toStatus: 'IN_PROGRESS',
                  createdAt: '2026-12-17T04:00:00.000Z',
                  actorUserId: HIST_OPS_ID,
                  internalNote: 'Investigating transaction log',
                },
              ],
            },
          },
        } as never;
      }
      if (url === '/admin/audit-logs') {
        return {
          data: {
            data: [
              {
                id: 'aud-1',
                actorId: HIST_OPS_ID,
                actorRole: 'OPERATIONS_ADMIN',
                action: 'ticket.assign',
                entityId: 'TKT-AUDIT-FALLBACK',
                createdAt: '2026-12-17T04:00:00.000Z',
              },
            ],
          },
        } as never;
      }
      return { data: { data: [] } } as never;
    });

    const repo = new RealSupportRepository();
    const ticket = await repo.getTicketById('TKT-AUDIT-FALLBACK');
    renderModal(ticket!);

    const cards = await screen.findAllByTestId('timeline-lifecycle-event');
    const statusCard = cards.find((el) => el.textContent?.includes('Investigating transaction log'));
    expect(statusCard).toBeDefined();
    expect(statusCard!).toHaveTextContent('Actor: Operations Admin');
    expect(statusCard!).toHaveTextContent('17 Dec 2026, 09:30 AM IST');
  });
});
