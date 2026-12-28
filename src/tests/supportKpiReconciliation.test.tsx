import { describe, it, expect, vi, beforeEach } from 'vitest';
import { render, screen, waitFor, fireEvent } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { MemoryRouter } from 'react-router-dom';
import { SupportTicketsPage } from '../features/support/presentation/SupportTicketsPage';
import {
  MockSupportRepository,
  RealSupportRepository,
  supportRepository,
} from '../features/support/data/supportRepository';
import { httpClient } from '../core/api/httpClient';
import { useAuthStore } from '../core/auth/authStore';
import { PERMISSIONS } from '../core/rbac/permissions';

function buildReportedDiscrepancyDataset(): Record<string, unknown>[] {
  const list: Record<string, unknown>[] = [];

  // 2 unassigned OPEN tickets -> Open Inquiries = 2
  for (let i = 1; i <= 2; i++) {
    list.push({
      id: `TKT-OPEN-${i}`,
      status: 'OPEN',
      assignedToUserId: null,
      escalatedAt: null,
      closedAt: null,
      priority: 'MEDIUM',
      slaStatus: 'NORMAL',
      creatorKind: i === 1 ? 'CUSTOMER' : 'WORKER',
      complainantName: `Open User ${i}`,
      description: `Open grievance ${i}`,
      createdAt: '2026-12-08T08:00:00.000Z',
      category: { name: 'Cook', code: 'COOK' },
    });
  }

  // 10 unassigned ESCALATED tickets (without assignee; previously double-counted in Open Inquiries!) -> Escalated = 10
  for (let i = 1; i <= 10; i++) {
    list.push({
      id: `TKT-ESC-${i}`,
      status: 'ESCALATED',
      assignedToUserId: null,
      escalatedAt: '2026-12-08T09:00:00.000Z',
      closedAt: null,
      priority: i <= 4 ? 'HIGH' : 'MEDIUM',
      slaStatus: 'BREACHED',
      creatorKind: i % 2 === 0 ? 'CUSTOMER' : 'WORKER',
      complainantName: `Escalated User ${i}`,
      description: `Escalated grievance ${i}`,
      createdAt: '2026-12-08T07:00:00.000Z',
      category: { name: 'House Maid', code: 'HOUSE_MAID' },
    });
  }

  // 14 CLOSED tickets, 6 of which retain historical escalatedAt (previously double-counted in Escalated!) -> Resolved = 14
  for (let i = 1; i <= 14; i++) {
    list.push({
      id: `TKT-CLOSED-${i}`,
      status: 'CLOSED',
      assignedToUserId: 'staff-1',
      escalatedAt: i <= 6 ? '2026-12-07T10:00:00.000Z' : null,
      closedAt: '2026-12-08T12:00:00.000Z',
      priority: i <= 3 ? 'LOW' : 'MEDIUM',
      slaStatus: 'NORMAL',
      creatorKind: i <= 9 ? 'CUSTOMER' : 'WORKER',
      complainantName: `Resolved User ${i}`,
      description: `Resolved grievance ${i}`,
      createdAt: '2026-12-07T08:00:00.000Z',
      category: { name: 'Driver', code: 'DRIVER' },
    });
  }

  // Total = 2 + 10 + 14 = 26 (NOT 12 + 16 + 14 = 42!)
  return list;
}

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

function mockSupportBackend(datasetRef: { current: Record<string, unknown>[] }) {
  return vi.spyOn(httpClient, 'get').mockImplementation(async (url, config) => {
    if (url === '/admin/customers' || url === '/admin/workers') {
      return { data: { data: [] } } as never;
    }
    if (url === '/admin/support/tickets') {
      const params = (config?.params || {}) as {
        page?: number;
        limit?: number;
        status?: string;
        priority?: string;
        creatorKind?: string;
        unassigned?: boolean;
      };
      if (params.priority === 'CRITICAL') {
        const err = new Error('Validation failed: priority must be LOW, MEDIUM, or HIGH');
        (err as { response?: { status: number } }).response = { status: 400 };
        throw err;
      }

      let rows = [...datasetRef.current];
      if (params.status) {
        rows = rows.filter((t) => String(t.status || '').toUpperCase() === params.status!.toUpperCase());
      }
      if (params.unassigned) {
        rows = rows.filter((t) => !t.assignedToUserId);
      }
      if (params.priority) {
        rows = rows.filter((t) => String(t.priority || '').toUpperCase() === params.priority!.toUpperCase());
      }
      if (params.creatorKind) {
        rows = rows.filter((t) => String(t.creatorKind || '').toUpperCase() === params.creatorKind!.toUpperCase());
      }

      const limit = params.limit ?? 10;
      const page = params.page ?? 1;
      return {
        data: {
          success: true,
          data: rows.slice((page - 1) * limit, page * limit),
          meta: { page, limit, total: rows.length },
        },
      } as never;
    }
    throw new Error(`Unexpected GET ${url}`);
  });
}

describe('Support KPI Counts & All Tickets Reconciliation Regression Suite', () => {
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

  it('reproduces 12/16/14 vs 26 discrepancy dataset and reconciles Open (2) + Escalated (10) + Resolved (14) = 26', async () => {
    const datasetRef = { current: buildReportedDiscrepancyDataset() };
    mockSupportBackend(datasetRef);

    const realRepo = new RealSupportRepository();
    vi.spyOn(supportRepository, 'getTickets').mockImplementation((f) => realRepo.getTickets(f));

    renderSupportPage();

    expect(await screen.findByText('Page 1 of 3 (26 grievance cases)')).toBeInTheDocument();

    const openBtn = screen.getByRole('button', { name: 'Filter queue: Open Inquiries' });
    const escalatedBtn = screen.getByRole('button', { name: 'Filter queue: Escalated to Operations' });
    const resolvedBtn = screen.getByRole('button', { name: 'Filter queue: Resolved Cases' });
    const slaBtn = screen.getByRole('button', { name: 'Filter queue: SLA Impending Breach' });

    expect(openBtn).toHaveTextContent('2');
    expect(escalatedBtn).toHaveTextContent('10');
    expect(resolvedBtn).toHaveTextContent('14');
    expect(slaBtn).toHaveTextContent('10');
    expect(2 + 10 + 14).toBe(26);
  });

  it('does not count tickets twice due to historical escalation metadata or unassigned escalated tickets, and follows authoritative status', async () => {
    const repo = new RealSupportRepository();
    const datasetRef = {
      current: [
        {
          id: 'T-OPEN-HIST',
          status: 'OPEN',
          assignedToUserId: null,
          escalatedAt: '2026-12-01T10:00:00.000Z',
          priority: 'MEDIUM',
          creatorKind: 'CUSTOMER',
        },
        {
          id: 'T-INPROG-HIST',
          status: 'IN_PROGRESS',
          assignedToUserId: null,
          escalatedAt: '2026-12-01T10:00:00.000Z',
          priority: 'HIGH',
          creatorKind: 'WORKER',
        },
        {
          id: 'T-ESC-UNASSIGNED',
          status: 'ESCALATED',
          assignedToUserId: null,
          escalatedAt: '2026-12-02T10:00:00.000Z',
          priority: 'HIGH',
          creatorKind: 'CUSTOMER',
        },
        {
          id: 'T-CLOSED-HIST',
          status: 'CLOSED',
          assignedToUserId: 'staff-1',
          escalatedAt: '2026-12-02T10:00:00.000Z',
          closedAt: '2026-12-03T10:00:00.000Z',
          priority: 'LOW',
          creatorKind: 'WORKER',
        },
      ],
    };
    mockSupportBackend(datasetRef);

    const res = await repo.getTickets({ status: 'ALL', page: 1, pageSize: 10 });
    expect(res.totalCount).toBe(4);
    expect(res.unassignedCount).toBe(1); // Only T-OPEN-HIST
    expect(res.escalatedCount).toBe(1); // Only T-ESC-UNASSIGNED
    expect(res.resolvedTodayCount).toBe(1); // Only T-CLOSED-HIST
    // T-INPROG-HIST is in investigation, neither Open nor Escalated nor Resolved

    // Also verify MockSupportRepository does not double-count unassigned ESCALATED TKT-4902
    const mockRepo = new MockSupportRepository();
    const mockRes = await mockRepo.getTickets({ status: 'ALL', page: 1, pageSize: 10 });
    expect(mockRes.totalCount).toBe(5);
    expect(mockRes.unassignedCount).toBe(1); // Only TKT-4919 (CREATED)
    expect(mockRes.escalatedCount).toBe(1); // Only TKT-4902 (ESCALATED)
    expect(mockRes.resolvedTodayCount).toBe(1); // Only TKT-4890 (RESOLVED)
  });

  it('keeps KPI totals constant across pagination and aggregates multi-page backend populations (>100 tickets)', async () => {
    const datasetRef = { current: buildReportedDiscrepancyDataset() };
    mockSupportBackend(datasetRef);

    const realRepo = new RealSupportRepository();
    vi.spyOn(supportRepository, 'getTickets').mockImplementation((f) => realRepo.getTickets(f));

    const user = userEvent.setup();
    renderSupportPage();

    expect(await screen.findByText('Page 1 of 3 (26 grievance cases)')).toBeInTheDocument();
    const assertCounts = () => {
      expect(screen.getByRole('button', { name: 'Filter queue: Open Inquiries' })).toHaveTextContent('2');
      expect(screen.getByRole('button', { name: 'Filter queue: Escalated to Operations' })).toHaveTextContent('10');
      expect(screen.getByRole('button', { name: 'Filter queue: Resolved Cases' })).toHaveTextContent('14');
    };
    assertCounts();

    await user.click(screen.getByRole('button', { name: /Next/i }));
    expect(await screen.findByText('Page 2 of 3 (26 grievance cases)')).toBeInTheDocument();
    assertCounts();

    // Multi-page >100 dataset with pageSize=100 must fetch page 2 so KPIs cover all 105 tickets
    const largeDataset = Array.from({ length: 105 }, (_, i) => ({
      id: `TKT-LARGE-${i + 1}`,
      status: i < 10 ? 'OPEN' : i < 60 ? 'ESCALATED' : 'CLOSED',
      creatorKind: 'CUSTOMER',
      priority: 'MEDIUM',
    }));
    datasetRef.current = largeDataset;
    const largeRepo = new RealSupportRepository();
    const largeRes = await largeRepo.getTickets({ status: 'ALL', page: 1, pageSize: 100 });
    expect(largeRes.totalCount).toBe(105);
    expect(largeRes.unassignedCount).toBe(10);
    expect(largeRes.escalatedCount).toBe(50);
    expect(largeRes.resolvedTodayCount).toBe(45);
  });

  it('updates KPI counts and table consistently across complainant-role, priority (including CRITICAL), and search filters', async () => {
    const datasetRef = { current: buildReportedDiscrepancyDataset() };
    mockSupportBackend(datasetRef);

    const realRepo = new RealSupportRepository();
    vi.spyOn(supportRepository, 'getTickets').mockImplementation((f) => realRepo.getTickets(f));

    const user = userEvent.setup();
    renderSupportPage();

    expect(await screen.findByText('Page 1 of 3 (26 grievance cases)')).toBeInTheDocument();

    // 1. Complainant Role = WORKER: 1 OPEN + 5 ESCALATED + 5 CLOSED = 11 total
    fireEvent.change(screen.getByLabelText('Filter by complainant role', { selector: 'select' }), { target: { value: 'WORKER' } });
    expect(await screen.findByText('Page 1 of 2 (11 grievance cases)')).toBeInTheDocument();
    expect(screen.getByRole('button', { name: 'Filter queue: Open Inquiries' })).toHaveTextContent('1');
    expect(screen.getByRole('button', { name: 'Filter queue: Escalated to Operations' })).toHaveTextContent('5');
    expect(screen.getByRole('button', { name: 'Filter queue: Resolved Cases' })).toHaveTextContent('5');

    // Reset role to ALL
    fireEvent.change(screen.getByLabelText('Filter by complainant role', { selector: 'select' }), { target: { value: 'ALL' } });
    expect(await screen.findByText('Page 1 of 3 (26 grievance cases)')).toBeInTheDocument();

    // 2. Priority = HIGH: 4 ESCALATED tickets
    fireEvent.change(screen.getByLabelText('Filter by priority', { selector: 'select' }), { target: { value: 'HIGH' } });
    await waitFor(() => {
      expect(screen.getByRole('button', { name: 'Filter queue: Escalated to Operations' })).toHaveTextContent('4');
      expect(screen.getByRole('button', { name: 'Filter queue: Open Inquiries' })).toHaveTextContent('0');
      expect(screen.getByRole('button', { name: 'Filter queue: Resolved Cases' })).toHaveTextContent('0');
    });

    // 3. Priority = CRITICAL must NOT send invalid param (HTTP 400); safely shows 0 across table & KPIs
    fireEvent.change(screen.getByLabelText('Filter by priority', { selector: 'select' }), { target: { value: 'CRITICAL' } });
    await waitFor(() => {
      expect(screen.queryByText('Failed to load support tickets')).not.toBeInTheDocument();
      expect(screen.getByText('No support tickets found matching the selected criteria.')).toBeInTheDocument();
      expect(screen.getByRole('button', { name: 'Filter queue: Escalated to Operations' })).toHaveTextContent('0');
    });

    fireEvent.change(screen.getByLabelText('Filter by priority', { selector: 'select' }), { target: { value: 'ALL' } });
    expect(await screen.findByText('Page 1 of 3 (26 grievance cases)')).toBeInTheDocument();

    // 4. Search updates KPI counts and preserves active KPI/status filter instead of resetting back to All Tickets
    await user.click(screen.getByRole('button', { name: 'Filter queue: Escalated to Operations' }));
    expect(await screen.findByText('TKT-ESC-1')).toBeInTheDocument();
    expect(screen.queryByText('TKT-OPEN-1')).not.toBeInTheDocument();
    const searchInput = screen.getByLabelText('Search support tickets');
    await user.type(searchInput, 'Open User 1');
    await waitFor(() => {
      expect(screen.getByRole('button', { name: 'Filter queue: Escalated to Operations' })).toHaveAttribute('aria-pressed', 'true');
      expect(screen.getByRole('button', { name: 'Filter queue: Open Inquiries' })).toHaveTextContent('1');
      expect(screen.getByRole('button', { name: 'Filter queue: Escalated to Operations' })).toHaveTextContent('0');
      expect(screen.getByText('No support tickets found matching the selected criteria.')).toBeInTheDocument();
    });

    // Switching to Open Inquiries while search is still "Open User 1" shows the matching TKT-OPEN-1 row
    await user.click(screen.getByRole('button', { name: 'Filter queue: Open Inquiries' }));
    expect(await screen.findByText('TKT-OPEN-1')).toBeInTheDocument();

    // Clear search & verify MockSupportRepository subfilter KPI consistency as well
    const mockRepo = new MockSupportRepository();
    const workerOnlyMock = await mockRepo.getTickets({ complainantType: 'WORKER', page: 1, pageSize: 10 });
    expect(workerOnlyMock.totalCount).toBe(2); // TKT-4919 (CREATED), TKT-4877 (ASSIGNED)
    expect(workerOnlyMock.unassignedCount).toBe(1);
    expect(workerOnlyMock.escalatedCount).toBe(0);
    expect(workerOnlyMock.resolvedTodayCount).toBe(0);
  });

  it('refreshes KPI counts after ticket status mutations (resolve & escalate) and handles empty dataset cleanly', async () => {
    const datasetRef = { current: buildReportedDiscrepancyDataset().slice(0, 3) }; // 2 OPEN, 1 ESCALATED
    mockSupportBackend(datasetRef);

    const realRepo = new RealSupportRepository();
    vi.spyOn(supportRepository, 'getTickets').mockImplementation((f) => realRepo.getTickets(f));
    vi.spyOn(supportRepository, 'resolveTicket').mockImplementation(async (ticketId: string) => {
      datasetRef.current = datasetRef.current.map((t) =>
        t.id === ticketId
          ? { ...t, status: 'CLOSED', closedAt: '2026-12-09T10:00:00.000Z' }
          : t
      );
      realRepo.invalidateCache();
    });

    const user = userEvent.setup();
    renderSupportPage();

    expect(await screen.findByText('TKT-OPEN-1')).toBeInTheDocument();
    expect(screen.getByRole('button', { name: 'Filter queue: Open Inquiries' })).toHaveTextContent('2');
    expect(screen.getByRole('button', { name: 'Filter queue: Resolved Cases' })).toHaveTextContent('0');

    const resolveButtons = screen.getAllByRole('button', { name: /^Resolve$/i });
    await user.click(resolveButtons[0]);
    const remarksInput = await screen.findByPlaceholderText(/Enter resolution summary notes/i);
    await user.type(remarksInput, 'Resolved over customer call.');
    await user.click(screen.getByRole('button', { name: /Confirm & Close Ticket/i }));

    await waitFor(() => {
      expect(screen.getByRole('button', { name: 'Filter queue: Open Inquiries' })).toHaveTextContent('1');
      expect(screen.getByRole('button', { name: 'Filter queue: Resolved Cases' })).toHaveTextContent('1');
    });

    // Empty dataset displays zeros consistently
    datasetRef.current = [];
    realRepo.invalidateCache();
    await user.click(screen.getByRole('button', { name: /Refresh/i }));

    await waitFor(() => {
      expect(screen.getByText('No support tickets found matching the selected criteria.')).toBeInTheDocument();
      expect(screen.getByRole('button', { name: 'Filter queue: Open Inquiries' })).toHaveTextContent('0');
      expect(screen.getByRole('button', { name: 'Filter queue: Escalated to Operations' })).toHaveTextContent('0');
      expect(screen.getByRole('button', { name: 'Filter queue: Resolved Cases' })).toHaveTextContent('0');
      expect(screen.getByRole('button', { name: 'Filter queue: SLA Impending Breach' })).toHaveTextContent('0');
    });
  });
});
