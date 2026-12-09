import { describe, it, expect, vi, beforeEach } from 'vitest';
import { render, screen, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { MemoryRouter } from 'react-router-dom';
import { SupportTicketsPage } from '../features/support/presentation/SupportTicketsPage';
import { TicketDetailModal } from '../features/support/presentation/TicketDetailModal';
import { RealSupportRepository, supportRepository } from '../features/support/data/supportRepository';
import { StatusBadge } from '../shared/components/StatusBadge/StatusBadge';
import { STATUS_MAPPINGS, getStatusDescriptor } from '../shared/constants/statusLabels';
import { httpClient } from '../core/api/httpClient';
import { useAuthStore } from '../core/auth/authStore';
import { PERMISSIONS } from '../core/rbac/permissions';

function renderSupportPage(initialRoute = '/support') {
  const queryClient = new QueryClient({
    defaultOptions: {
      queries: { retry: false, gcTime: 0 },
    },
  });

  return render(
    <QueryClientProvider client={queryClient}>
      <MemoryRouter initialEntries={[initialRoute]}>
        <SupportTicketsPage viewMode="all" />
      </MemoryRouter>
    </QueryClientProvider>
  );
}

describe('Support Ticket Status Terminology Standardization', () => {
  beforeEach(() => {
    vi.restoreAllMocks();
    useAuthStore.setState({
      user: {
        id: 'super-admin-01',
        name: 'Super Admin',
        email: 'sevanest@admin.in',
        role: 'SUPER_ADMIN',
        permissions: [
          PERMISSIONS.DASHBOARD_VIEW,
          PERMISSIONS.SUPPORT_VIEW,
          PERMISSIONS.SUPPORT_MANAGE,
          PERMISSIONS.CUSTOMERS_VIEW,
          PERMISSIONS.WORKERS_VIEW,
        ],
      },
      accessToken: 'test-token',
      isAuthenticated: true,
      isLoading: false,
      isInitialized: true,
    });
  });

  it('maps backend CLOSED status to display label "Resolved" with success variant while preserving existing labels for other statuses', () => {
    expect(STATUS_MAPPINGS.CLOSED).toEqual({ label: 'Resolved', variant: 'success' });
    expect(getStatusDescriptor('CLOSED')).toEqual({ label: 'Resolved', variant: 'success' });
    expect(getStatusDescriptor('RESOLVED')).toEqual({ label: 'Resolved', variant: 'success' });

    // Other statuses retain their existing labels
    expect(getStatusDescriptor('OPEN').label).toBe('OPEN');
    expect(getStatusDescriptor('IN_PROGRESS').label).toBe('In progress');
    expect(getStatusDescriptor('ESCALATED').label).toBe('Escalated');
    expect(getStatusDescriptor('CREATED').label).toBe('Created');
    expect(getStatusDescriptor('ASSIGNED').label).toBe('Assigned');

    const { unmount } = render(
      <div>
        <StatusBadge status="CLOSED" />
        <StatusBadge status="OPEN" />
        <StatusBadge status="IN_PROGRESS" />
        <StatusBadge status="ESCALATED" />
      </div>
    );

    expect(screen.getByRole('status', { name: 'Status: Resolved' })).toHaveTextContent('Resolved');
    expect(screen.queryByText('Closed')).not.toBeInTheDocument();
    expect(screen.getByRole('status', { name: 'Status: OPEN' })).toHaveTextContent('OPEN');
    expect(screen.getByRole('status', { name: 'Status: In progress' })).toHaveTextContent('In progress');
    expect(screen.getByRole('status', { name: 'Status: Escalated' })).toHaveTextContent('Escalated');
    unmount();
  });

  it('displays "Resolved" badge for CLOSED tickets in Support table and preserves "Resolved Cases" KPI and "Resolved" tab', async () => {
    const dataset = [
      {
        id: 'TKT-OPEN-1',
        status: 'OPEN',
        priority: 'MEDIUM',
        creatorKind: 'CUSTOMER',
        complainantName: 'Open Customer',
        description: 'Open ticket',
        createdAt: '2026-12-08T08:00:00.000Z',
        category: { name: 'Cook', code: 'COOK' },
      },
      {
        id: 'TKT-INPROG-1',
        status: 'IN_PROGRESS',
        assignedToUserId: 'staff-1',
        priority: 'HIGH',
        creatorKind: 'WORKER',
        complainantName: 'Progress Worker',
        description: 'In progress ticket',
        createdAt: '2026-12-08T09:00:00.000Z',
        category: { name: 'Driver', code: 'DRIVER' },
      },
      {
        id: 'TKT-ESC-1',
        status: 'ESCALATED',
        priority: 'HIGH',
        creatorKind: 'CUSTOMER',
        complainantName: 'Escalated Customer',
        description: 'Escalated ticket',
        createdAt: '2026-12-08T10:00:00.000Z',
        category: { name: 'House Maid', code: 'HOUSE_MAID' },
      },
      {
        id: 'TKT-CLOSED-1',
        status: 'CLOSED',
        assignedToUserId: 'staff-1',
        priority: 'LOW',
        creatorKind: 'CUSTOMER',
        complainantName: 'Closed Customer',
        description: 'Completed ticket',
        createdAt: '2026-12-08T11:00:00.000Z',
        closedAt: '2026-12-08T12:00:00.000Z',
        category: { name: 'House Maid', code: 'HOUSE_MAID' },
      },
    ];

    const httpGetSpy = vi.spyOn(httpClient, 'get').mockImplementation(async (url, config) => {
      if (url === '/admin/customers' || url === '/admin/workers') {
        return { data: { data: [] } } as never;
      }
      if (url === '/admin/support/tickets') {
        const params = (config?.params || {}) as { status?: string; limit?: number; page?: number };
        const filtered = params.status
          ? dataset.filter((t) => t.status === params.status)
          : dataset;
        const limit = params.limit ?? 10;
        const page = params.page ?? 1;
        return {
          data: {
            success: true,
            data: filtered.slice((page - 1) * limit, page * limit),
            meta: { page, limit, total: filtered.length },
          },
        } as never;
      }
      throw new Error(`Unexpected GET ${url}`);
    });

    const realRepo = new RealSupportRepository();
    vi.spyOn(supportRepository, 'getTickets').mockImplementation((f) => realRepo.getTickets(f));

    const user = userEvent.setup();
    renderSupportPage();

    // 1. All Tickets table renders CLOSED ticket with "Resolved" badge, alongside existing OPEN / In progress / Escalated labels
    const closedRow = (await screen.findByText('TKT-CLOSED-1')).closest('tr')!;
    expect(within(closedRow).getByRole('status', { name: 'Status: Resolved' })).toHaveTextContent('Resolved');
    expect(screen.queryByText('Closed')).not.toBeInTheDocument();

    const openRow = screen.getByText('TKT-OPEN-1').closest('tr')!;
    expect(within(openRow).getByRole('status', { name: 'Status: OPEN' })).toHaveTextContent('OPEN');

    const inProgRow = screen.getByText('TKT-INPROG-1').closest('tr')!;
    expect(within(inProgRow).getByRole('status', { name: 'Status: In progress' })).toHaveTextContent('In progress');

    const escRow = screen.getByText('TKT-ESC-1').closest('tr')!;
    expect(within(escRow).getByRole('status', { name: 'Status: Escalated' })).toHaveTextContent('Escalated');

    // 2. KPI card & filter tab remain "Resolved Cases" and "Resolved"
    const resolvedKpiCard = screen.getByRole('button', { name: 'Filter queue: Resolved Cases' });
    expect(resolvedKpiCard).toHaveTextContent('Resolved Cases');
    expect(resolvedKpiCard).toHaveTextContent('1');

    const resolvedTab = screen.getByRole('button', { name: /^Resolved$/i });
    expect(resolvedTab).toBeInTheDocument();

    // 3. Selecting the Resolved tab filters using backend status=CLOSED and displays only the CLOSED ticket as "Resolved"
    await user.click(resolvedTab);
    expect(await screen.findByText('TKT-CLOSED-1')).toBeInTheDocument();
    expect(screen.queryByText('TKT-OPEN-1')).not.toBeInTheDocument();
    expect(screen.queryByText('TKT-INPROG-1')).not.toBeInTheDocument();
    expect(screen.queryByText('TKT-ESC-1')).not.toBeInTheDocument();

    const statusParamsSent = httpGetSpy.mock.calls
      .filter(([u]) => u === '/admin/support/tickets')
      .map(([, c]) => (c?.params as { status?: string } | undefined)?.status)
      .filter(Boolean);
    expect(statusParamsSent).toContain('CLOSED');
  });

  it('displays "Resolved" status badge inside TicketDetailModal when ticket backend status is CLOSED', () => {
    render(
      <QueryClientProvider client={new QueryClient({ defaultOptions: { queries: { retry: false } } })}>
        <MemoryRouter>
          <TicketDetailModal
            isOpen={true}
            onClose={() => {}}
            ticket={{
              id: 'TKT-DETAIL-CLOSED',
              complainantId: 'C-1',
              complainantName: 'Test Customer',
              complainantType: 'CUSTOMER',
              complainantPhoneMasked: '+91 98765 43210',
              serviceCategory: 'Cook',
              disputeCategory: 'SERVICE_QUALITY',
              description: 'Resolved grievance',
              priority: 'MEDIUM',
              slaStatus: 'NORMAL',
              status: 'CLOSED',
              createdAt: '2026-12-08T10:00:00.000Z',
              caseNotes: [],
            }}
          />
        </MemoryRouter>
      </QueryClientProvider>
    );

    expect(screen.getByRole('status', { name: 'Status: Resolved' })).toHaveTextContent('Resolved');
    expect(screen.queryByRole('status', { name: 'Status: Closed' })).not.toBeInTheDocument();
  });
});
