import React from 'react';
import { describe, it, expect, beforeEach, vi } from 'vitest';
import { render, screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { MemoryRouter } from 'react-router-dom';
import { httpClient } from '../core/api/httpClient';
import { useAuthStore } from '../core/auth/authStore';
import { PERMISSIONS } from '../core/rbac/permissions';
import { RealSupportRepository, supportRepository } from '../features/support/data/supportRepository';
import { TicketDetailModal } from '../features/support/presentation/TicketDetailModal';
import { SupportTicketsPage } from '../features/support/presentation/SupportTicketsPage';
import { SupportTicketDetail } from '../features/support/domain/types';

function renderWithProviders(ui: React.ReactElement, initialRoute = '/support') {
  const queryClient = new QueryClient({
    defaultOptions: {
      queries: { retry: false, gcTime: 0 },
      mutations: { retry: false },
    },
  });

  return render(
    <QueryClientProvider client={queryClient}>
      <MemoryRouter initialEntries={[initialRoute]}>{ui}</MemoryRouter>
    </QueryClientProvider>
  );
}

describe('Support Escalation Workflow & Activity Timeline (PRD Alignment)', () => {
  beforeEach(() => {
    vi.restoreAllMocks();
    useAuthStore.setState({
      user: {
        id: 'STAFF-SUPP-01',
        name: 'Pooja Sharma',
        email: 'support.exec@sevanest.internal',
        role: 'SUPPORT_EXECUTIVE',
        permissions: [
          PERMISSIONS.DASHBOARD_VIEW,
          PERMISSIONS.SUPPORT_VIEW,
          PERMISSIONS.SUPPORT_MANAGE,
          PERMISSIONS.CUSTOMER_VIEW,
          PERMISSIONS.WORKER_VIEW,
        ],
      },
      isAuthenticated: true,
      accessToken: 'test-token',
    });
  });

  it('transforms raw backend history events into human-readable chronological timeline items without technical transition strings', async () => {
    vi.spyOn(httpClient, 'get').mockImplementation(async (url: string) => {
      if (url.includes('/messages')) {
        return {
          data: {
            success: true,
            data: [
              {
                id: 'msg-2',
                from: 'ADMIN',
                body: 'Checking with operations regarding replacement.',
                createdAt: '2026-12-10T06:00:00.000Z',
                authorUserId: 'STAFF-SUPP-01',
                internal: false,
              },
              {
                id: 'msg-1',
                from: 'CUSTOMER',
                body: 'Worker still has not arrived today.',
                createdAt: '2026-12-10T05:15:00.000Z',
                authorUserId: 'CUST-1',
                internal: false,
              },
              {
                id: 'msg-3',
                from: 'ADMIN',
                body: 'Called worker twice; voicemail full.',
                createdAt: '2026-12-10T05:45:00.000Z',
                authorUserId: 'STAFF-SUPP-01',
                internal: true,
              },
            ],
          },
        } as never;
      }

      return {
        headers: { etag: '"v5"' },
        data: {
          success: true,
          data: {
            id: 'TKT-ESC-100',
            category: { id: 'cat-1', code: 'ATTENDANCE', name: 'House Maid' },
            creatorUserId: 'CUST-1',
            creatorKind: 'CUSTOMER',
            complainantName: 'Meera Nair',
            bookingId: 'BK-100',
            description: 'Worker absent for morning shift.',
            status: 'ESCALATED',
            priority: 'LOW',
            assignedToUserId: 'STAFF-SUPP-01',
            assignedToStaffName: 'Pooja Sharma',
            escalatedAt: '2026-12-10T06:30:00.000Z',
            createdAt: '2026-12-10T05:00:00.000Z',
            history: [
              {
                type: 'CREATED',
                fromStatus: null,
                toStatus: 'OPEN',
                createdAt: '2026-12-10T05:00:00.000Z',
                actorUserId: 'CUST-1',
                internalNote: null,
              },
              {
                type: 'PRIORITY_SET',
                fromStatus: 'OPEN',
                toStatus: 'OPEN',
                createdAt: '2026-12-10T05:30:00.000Z',
                actorUserId: 'STAFF-SUPP-01',
                internalNote: 'priority none -> LOW',
              },
              {
                type: 'ESCALATED',
                fromStatus: 'IN_PROGRESS',
                toStatus: 'ESCALATED',
                createdAt: '2026-12-10T06:30:00.000Z',
                actorUserId: 'STAFF-SUPP-01',
                internalNote: 'Repeated attendance breach requires immediate rematch.',
              },
            ],
          },
        },
      } as never;
    });

    const repo = new RealSupportRepository();
    const ticket = await repo.getTicketById('TKT-ESC-100');
    expect(ticket).not.toBeNull();

    renderWithProviders(
      <TicketDetailModal ticket={ticket} isOpen={true} onClose={vi.fn()} />
    );

    const summaryCard = await screen.findByTestId('escalation-summary-card');
    expect(within(summaryCard).getByText('Escalation Summary')).toBeInTheDocument();
    expect(
      within(summaryCard).getByText('Repeated attendance breach requires immediate rematch.')
    ).toBeInTheDocument();
    expect(within(summaryCard).getAllByText(/Pooja Sharma/i).length).toBeGreaterThanOrEqual(2);
    expect(within(summaryCard).getByText(/Current Ticket Owner/i)).toBeInTheDocument();
    expect(within(summaryCard).getByText(/10 Dec 2026, 12:00 PM IST/)).toBeInTheDocument();
    expect(within(summaryCard).queryByText(/Super Admin/i)).not.toBeInTheDocument();

    // Meaningful human event titles appear instead of raw technical strings
    expect(screen.getByText('Ticket Created')).toBeInTheDocument();
    expect(screen.getByText('Priority Updated')).toBeInTheDocument();
    expect(screen.getByText('Priority set to Low')).toBeInTheDocument();
    expect(screen.getByText('Escalated to Operations')).toBeInTheDocument();

    // Raw confusing strings and invented Super Admin/Flag wording must NOT appear
    expect(screen.queryByText(/CREATED \(START/i)).not.toBeInTheDocument();
    expect(screen.queryByText(/START -> OPEN/i)).not.toBeInTheDocument();
    expect(screen.queryByText(/priority none -> LOW/i)).not.toBeInTheDocument();
    expect(screen.queryByText(/Flagged for Executive Action/i)).not.toBeInTheDocument();

    // Chronological ordering: Customer msg (05:15) -> Priority set (05:30) -> Private note (05:45) -> Staff reply (06:00) -> Escalated (06:30)
    const bodyText = document.body.textContent || '';
    const idxCustomer = bodyText.indexOf('Worker still has not arrived today.');
    const idxPriority = bodyText.indexOf('Priority set to Low');
    const idxNote = bodyText.indexOf('Called worker twice; voicemail full.');
    const idxReply = bodyText.indexOf('Checking with operations regarding replacement.');
    const idxEscalated = bodyText.indexOf('Escalated to Operations');
    expect(idxCustomer).toBeLessThan(idxPriority);
    expect(idxPriority).toBeLessThan(idxNote);
    expect(idxNote).toBeLessThan(idxReply);
    expect(idxReply).toBeLessThan(idxEscalated);
  });

  it('represents automatic SLA breach escalations and unassigned owner truthfully without fabricating assignment', () => {
    const slaEscalatedTicket: SupportTicketDetail = {
      id: 'TKT-SLA-1',
      complainantId: 'C-500',
      complainantName: 'Kavitha Rao',
      complainantType: 'CUSTOMER',
      complainantPhoneMasked: '+91 98**** **10',
      serviceCategory: 'Cook',
      disputeCategory: 'SERVICE_QUALITY',
      description: 'Cook missed two morning meals.',
      priority: 'HIGH',
      slaStatus: 'BREACHED',
      status: 'ESCALATED',
      createdAt: '2026-12-10T03:00:00.000Z',
      escalatedAt: '2026-12-10T09:00:00.000Z',
      slaBreachedAt: '2026-12-10T09:00:00.000Z',
      caseNotes: [],
      history: [
        {
          id: 'h-sla',
          type: 'ESCALATED',
          fromStatus: 'OPEN',
          toStatus: 'ESCALATED',
          createdAt: '2026-12-10T09:00:00.000Z',
          actorUserId: null,
          internalNote: null,
        },
      ],
      escalationDetails: {
        isEscalated: true,
        escalatedAt: '2026-12-10T09:00:00.000Z',
        escalatedByUserId: null,
        isAutomaticSlaEscalation: true,
        reason: null,
      },
    };

    renderWithProviders(
      <TicketDetailModal ticket={slaEscalatedTicket} isOpen={true} onClose={vi.fn()} />
    );

    const card = screen.getByTestId('escalation-summary-card');
    expect(within(card).getByText('Escalated (SLA Breached)')).toBeInTheDocument();
    expect(within(card).getByText('System (Automatic SLA Policy)')).toBeInTheDocument();
    expect(within(card).getByText('Unassigned')).toBeInTheDocument();
    expect(
      within(card).getByText(/no specific Operations owner is assigned in the backend ticket record/i)
    ).toBeInTheDocument();
    expect(screen.getByText('Automatic SLA Escalation')).toBeInTheDocument();
  });

  it('uses Escalate to Operations terminology consistently for Super Admin and Operations Admin without Flag Case or Super Admin target labels', async () => {
    const user = userEvent.setup();
    useAuthStore.setState({
      user: {
        id: 'STAFF-SUPER-01',
        name: 'Super Administrator',
        email: 'sevanest@admin.in',
        role: 'SUPER_ADMIN',
        permissions: Object.values(PERMISSIONS),
      },
      isAuthenticated: true,
      accessToken: 'super-token',
    });

    const openTicket: SupportTicketDetail = {
      id: 'TKT-SUPER-1',
      etag: '"v1"',
      complainantId: 'C-101',
      complainantName: 'Ramesh Iyer',
      complainantType: 'CUSTOMER',
      complainantPhoneMasked: '+91 98**** **01',
      serviceCategory: 'Driver',
      disputeCategory: 'PAYMENT_QUERY',
      description: 'Double charge inquiry on booking.',
      priority: 'HIGH',
      slaStatus: 'NORMAL',
      status: 'IN_PROGRESS',
      createdAt: '2026-12-10T04:00:00.000Z',
      caseNotes: [],
      messages: [],
    };

    vi.spyOn(supportRepository, 'getTickets').mockResolvedValue({
      items: [openTicket],
      totalCount: 1,
      page: 1,
      pageSize: 10,
      totalPages: 1,
      slaAtRiskCount: 0,
      unassignedCount: 0,
      escalatedCount: 0,
      resolvedTodayCount: 0,
    });

    renderWithProviders(<SupportTicketsPage />);

    const escalateRowBtn = await screen.findByRole('button', { name: /^Escalate$/i });
    expect(escalateRowBtn).toBeInTheDocument();
    expect(screen.queryByRole('button', { name: /Flag Case/i })).not.toBeInTheDocument();

    await user.click(escalateRowBtn);
    expect(await screen.findByRole('heading', { name: /Escalate Ticket TKT-SUPER-1 to Operations/i })).toBeInTheDocument();
    expect(screen.getByRole('button', { name: /Escalate to Operations/i })).toBeInTheDocument();
    expect(screen.queryByText(/Escalate .* to Super Admin/i)).not.toBeInTheDocument();
    expect(screen.queryByText(/Flag Ticket/i)).not.toBeInTheDocument();
  });

  it('prevents duplicate escalation while preserving Operations Admin resolution capability and enforcing support.manage', async () => {
    const escalatedTicket: SupportTicketDetail = {
      id: 'TKT-ESC-OPS',
      etag: '"v2"',
      complainantId: 'C-202',
      complainantName: 'Anita Desai',
      complainantType: 'CUSTOMER',
      complainantPhoneMasked: '+91 98**** **22',
      serviceCategory: 'Elderly Care Helper',
      disputeCategory: 'BEHAVIORAL_DISPUTE',
      description: 'Escalated complaint awaiting Operations follow-up.',
      priority: 'HIGH',
      slaStatus: 'BREACHED',
      status: 'ESCALATED',
      createdAt: '2026-12-10T04:00:00.000Z',
      escalatedAt: '2026-12-10T07:00:00.000Z',
      caseNotes: [],
    };

    // Operations Admin cannot duplicate-escalate but can resolve
    useAuthStore.setState({
      user: {
        id: 'STAFF-OPS-01',
        name: 'Operations Manager',
        email: 'ops@sevanest.internal',
        role: 'OPERATIONS_ADMIN',
        permissions: [PERMISSIONS.SUPPORT_VIEW, PERMISSIONS.SUPPORT_MANAGE],
      },
      isAuthenticated: true,
      accessToken: 'ops-token',
    });

    const { rerender } = render(
      <QueryClientProvider client={new QueryClient({ defaultOptions: { queries: { retry: false } } })}>
        <MemoryRouter>
          <TicketDetailModal
            ticket={escalatedTicket}
            isOpen={true}
            onClose={vi.fn()}
            onOpenResolve={vi.fn()}
            onOpenEscalate={vi.fn()}
          />
        </MemoryRouter>
      </QueryClientProvider>
    );

    expect(screen.queryByTestId('ticket-detail-escalate-btn')).not.toBeInTheDocument();
    expect(screen.getByRole('button', { name: /Mark Resolved/i })).toBeInTheDocument();

    // User with only support.view (without support.manage) stays strictly read-only
    useAuthStore.setState({
      user: {
        id: 'STAFF-VIEW-01',
        name: 'Read Only Viewer',
        email: 'viewer@sevanest.internal',
        role: 'OPERATIONS_ADMIN',
        permissions: [PERMISSIONS.SUPPORT_VIEW],
      },
      isAuthenticated: true,
      accessToken: 'view-token',
    });

    rerender(
      <QueryClientProvider client={new QueryClient({ defaultOptions: { queries: { retry: false } } })}>
        <MemoryRouter>
          <TicketDetailModal
            ticket={{ ...escalatedTicket, status: 'IN_PROGRESS' }}
            isOpen={true}
            onClose={vi.fn()}
            onOpenResolve={vi.fn()}
            onOpenEscalate={vi.fn()}
          />
        </MemoryRouter>
      </QueryClientProvider>
    );

    expect(screen.queryByTestId('ticket-detail-escalate-btn')).not.toBeInTheDocument();
    expect(screen.queryByRole('button', { name: /Mark Resolved/i })).not.toBeInTheDocument();
    expect(screen.getByText(/Read-Only Inspection Mode/i)).toBeInTheDocument();
  });

  it('shows error without faking success on API failure, then updates ticket details and shows confirmed feedback on Operations escalation', async () => {
    const user = userEvent.setup();
    const initialTicket: SupportTicketDetail = {
      id: 'TKT-MUT-1',
      etag: '"v1"',
      complainantId: 'C-303',
      complainantName: 'Deepak Verma',
      complainantType: 'CUSTOMER',
      complainantPhoneMasked: '+91 98**** **33',
      serviceCategory: 'House Maid',
      disputeCategory: 'ATTENDANCE_BREACH',
      description: 'Repeated late arrival.',
      priority: 'HIGH',
      slaStatus: 'AT_RISK',
      status: 'IN_PROGRESS',
      createdAt: '2026-12-10T04:00:00.000Z',
      caseNotes: [],
      messages: [],
    };

    const updatedEscalatedTicket: SupportTicketDetail = {
      ...initialTicket,
      etag: '"v2"',
      status: 'ESCALATED',
      escalatedAt: '2026-12-10T08:00:00.000Z',
      history: [
        {
          id: 'h-esc',
          type: 'ESCALATED',
          fromStatus: 'IN_PROGRESS',
          toStatus: 'ESCALATED',
          createdAt: '2026-12-10T08:00:00.000Z',
          actorUserId: 'STAFF-SUPP-01',
          internalNote: 'Confirmed chronic absenteeism.',
        },
      ],
    };

    vi.spyOn(supportRepository, 'getTickets').mockResolvedValue({
      items: [initialTicket],
      totalCount: 1,
      page: 1,
      pageSize: 10,
      totalPages: 1,
      slaAtRiskCount: 1,
      unassignedCount: 0,
      escalatedCount: 0,
      resolvedTodayCount: 0,
    });
    vi.spyOn(supportRepository, 'getTicketById')
      .mockResolvedValueOnce(initialTicket)
      .mockResolvedValue(updatedEscalatedTicket);
    vi.spyOn(supportRepository, 'getTicketMessages').mockResolvedValue([]);

    const escalateSpy = vi
      .spyOn(supportRepository, 'escalateToOperations')
      .mockRejectedValueOnce(new Error('Upstream escalation service unavailable'))
      .mockResolvedValueOnce(undefined);

    renderWithProviders(<SupportTicketsPage />);

    // Open Ticket Detail Modal and click Escalate from header
    await user.click(await screen.findByRole('button', { name: /View Chat/i }));
    await user.click(await screen.findByTestId('ticket-detail-escalate-btn'));

    // First attempt fails -> dialog stays open with error alert, no success banner
    await user.type(
      screen.getByPlaceholderText(/Enter mandatory escalation rationale for Operations/i),
      'Confirmed chronic absenteeism.'
    );
    await user.click(screen.getByRole('checkbox'));
    await user.click(screen.getByRole('button', { name: /Escalate to Operations/i }));

    expect(await screen.findByText('Upstream escalation service unavailable')).toBeInTheDocument();
    expect(screen.queryByTestId('support-action-feedback')).not.toBeInTheDocument();

    // Retry succeeds -> modal reopens with Escalation Summary card and confirmed feedback
    await user.click(screen.getByRole('button', { name: /Escalate to Operations/i }));

    await waitFor(() => {
      expect(escalateSpy).toHaveBeenCalledTimes(2);
    });
    expect(await screen.findByTestId('ticket-modal-action-feedback')).toHaveTextContent(
      /Ticket TKT-MUT-1 escalated to Operations \(status updated to Escalated\)\./i
    );
    const summaryCard = await screen.findByTestId('escalation-summary-card');
    expect(within(summaryCard).getByText('Confirmed chronic absenteeism.')).toBeInTheDocument();
    expect(within(summaryCard).getByText('Unassigned')).toBeInTheDocument();
  });
});
