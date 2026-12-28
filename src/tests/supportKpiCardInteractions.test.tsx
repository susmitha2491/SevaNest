import { describe, it, expect, vi, beforeEach } from 'vitest';
import { render, screen, waitFor, fireEvent } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { MemoryRouter } from 'react-router-dom';
import { SupportTicketsPage } from '../features/support/presentation/SupportTicketsPage';
import { RealSupportRepository, supportRepository } from '../features/support/data/supportRepository';
import { useAuthStore } from '../core/auth/authStore';
import { httpClient } from '../core/api/httpClient';
import { PERMISSIONS } from '../core/rbac/permissions';

function buildRawBackendDataset(): Record<string, unknown>[] {
  const list: Record<string, unknown>[] = [];
  // 1..6: Open Inquiries (unassigned OPEN); #1 AT_RISK, #2 BREACHED, #3..6 NORMAL
  for (let i = 1; i <= 6; i++) {
    list.push({
      id: `TKT-OPEN-${i}`,
      status: 'OPEN',
      priority: 'MEDIUM',
      slaStatus: i === 1 ? 'AT_RISK' : i === 2 ? 'BREACHED' : 'NORMAL',
      creatorKind: 'CUSTOMER',
      complainantName: `Open Customer ${i}`,
      description: `Open ticket ${i}`,
      createdAt: '2026-12-08T08:00:00.000Z',
      category: { name: 'Cook', code: 'COOK' },
    });
  }
  // 7..10: In Investigation (assigned IN_PROGRESS); #7 AT_RISK, #8..10 NORMAL
  for (let i = 7; i <= 10; i++) {
    list.push({
      id: `TKT-INV-${i}`,
      status: 'IN_PROGRESS',
      assignedToUserId: 'staff-1',
      priority: 'HIGH',
      slaStatus: i === 7 ? 'AT_RISK' : 'NORMAL',
      creatorKind: 'WORKER',
      complainantName: `Investigating Worker ${i}`,
      description: `Investigation ticket ${i}`,
      createdAt: '2026-12-08T09:00:00.000Z',
      category: { name: 'Driver', code: 'DRIVER' },
    });
  }
  // 11..12: Escalated; #11 BREACHED, #12 NORMAL
  for (let i = 11; i <= 12; i++) {
    list.push({
      id: `TKT-ESC-${i}`,
      status: 'ESCALATED',
      assignedToUserId: 'staff-1',
      priority: 'CRITICAL',
      slaStatus: i === 11 ? 'BREACHED' : 'NORMAL',
      creatorKind: 'CUSTOMER',
      complainantName: `Escalated Customer ${i}`,
      description: `Escalated ticket ${i}`,
      createdAt: '2026-12-08T10:00:00.000Z',
      category: { name: 'Babysitter', code: 'BABYSITTER' },
    });
  }
  // 13..15: Resolved/Closed; even if slaStatus was AT_RISK before closing, resolved tickets are excluded from impending breach
  for (let i = 13; i <= 15; i++) {
    list.push({
      id: `TKT-RES-${i}`,
      status: 'CLOSED',
      assignedToUserId: 'staff-1',
      priority: 'LOW',
      slaStatus: i === 13 ? 'AT_RISK' : 'NORMAL',
      creatorKind: 'CUSTOMER',
      complainantName: `Resolved Customer ${i}`,
      description: `Resolved ticket ${i}`,
      createdAt: '2026-12-08T11:00:00.000Z',
      closedAt: '2026-12-08T12:00:00.000Z',
      category: { name: 'House Maid', code: 'HOUSE_MAID' },
    });
  }
  return list;
}

function renderSupportPage(viewMode: 'all' | 'escalated' | 'resolved' = 'all', initialRoute = '/support') {
  const queryClient = new QueryClient({
    defaultOptions: {
      queries: { retry: false, gcTime: 0 },
    },
  });

  return render(
    <QueryClientProvider client={queryClient}>
      <MemoryRouter initialEntries={[initialRoute]}>
        <SupportTicketsPage viewMode={viewMode} />
      </MemoryRouter>
    </QueryClientProvider>
  );
}

describe('Support KPI Summary Cards Interactions', () => {
  beforeEach(() => {
    vi.restoreAllMocks();
    useAuthStore.setState({
      user: {
        id: 'staff-support-01',
        name: 'Support Executive',
        email: 'support.executive@sevanest.example.com',
        role: 'SUPPORT_EXECUTIVE',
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

  function setupRealRepoSpy() {
    const rawDataset = buildRawBackendDataset();
    const realRepo = new RealSupportRepository();

    vi.spyOn(httpClient, 'get').mockImplementation(async (url, config) => {
      if (url === '/admin/customers' || url === '/admin/workers') {
        return { data: { data: [] } } as never;
      }
      if (url === '/admin/support/tickets') {
        const params = (config?.params || {}) as { page?: number; limit?: number };
        const limit = params.limit ?? 10;
        if (limit === 100) {
          return {
            data: { success: true, data: rawDataset, meta: { page: 1, limit: 100, total: rawDataset.length } },
          } as never;
        }
        const page = params.page ?? 1;
        return {
          data: {
            success: true,
            data: rawDataset.slice((page - 1) * limit, page * limit),
            meta: { page, limit, total: rawDataset.length },
          },
        } as never;
      }
      throw new Error(`Unexpected GET ${url}`);
    });

    return vi
      .spyOn(supportRepository, 'getTickets')
      .mockImplementation((filter) => realRepo.getTickets(filter));
  }

  it('switches queues, applies SLA Impending Breach filter accurately, resets page to 1, keeps KPI counts unchanged, and preserves All Tickets pagination', async () => {
    const user = userEvent.setup();
    const repoSpy = setupRealRepoSpy();
    renderSupportPage('all');

    // Initial page 1 load (15 total -> Page 1 of 2; SLA At Risk = 4, Open = 6, Escalated = 2, Resolved = 3)
    expect(await screen.findByText('TKT-OPEN-1')).toBeInTheDocument();
    expect(screen.getByText('Page 1 of 2 (15 grievance cases)')).toBeInTheDocument();

    const slaCardBtn = screen.getByRole('button', { name: 'Filter queue: SLA Impending Breach' });
    const openCardBtn = screen.getByRole('button', { name: 'Filter queue: Open Inquiries' });
    const escalatedCardBtn = screen.getByRole('button', { name: 'Filter queue: Escalated to Operations' });
    const resolvedCardBtn = screen.getByRole('button', { name: 'Filter queue: Resolved Cases' });

    const assertKpiCountsUnchanged = () => {
      expect(slaCardBtn).toHaveTextContent('4');
      expect(openCardBtn).toHaveTextContent('6');
      expect(escalatedCardBtn).toHaveTextContent('2');
      expect(resolvedCardBtn).toHaveTextContent('3');
    };
    assertKpiCountsUnchanged();

    // Advance to Page 2 first so we prove every KPI card resets pagination back to Page 1
    await user.click(screen.getByRole('button', { name: /Next/i }));
    expect(await screen.findByText('TKT-ESC-11')).toBeInTheDocument();
    expect(screen.getByText('Page 2 of 2 (15 grievance cases)')).toBeInTheDocument();

    // 1. Clicking Open Inquiries switches to Open Inquiries tab & resets to page 1
    await user.click(openCardBtn);
    expect(await screen.findByText('TKT-OPEN-6')).toBeInTheDocument();
    expect(screen.queryByText('TKT-INV-7')).not.toBeInTheDocument();
    expect(screen.queryByText('TKT-ESC-11')).not.toBeInTheDocument();
    expect(openCardBtn).toHaveAttribute('aria-pressed', 'true');
    expect(screen.getByRole('button', { name: /^Open Inquiries$/i })).toHaveAttribute('aria-pressed', 'true');
    expect(repoSpy.mock.calls.at(-1)?.[0]).toMatchObject({ status: 'CREATED', slaStatus: 'ALL', page: 1 });
    assertKpiCountsUnchanged();

    // 2. Clicking Escalated to Operations switches to Escalated tab
    await user.click(escalatedCardBtn);
    expect(await screen.findByText('TKT-ESC-11')).toBeInTheDocument();
    expect(screen.getByText('TKT-ESC-12')).toBeInTheDocument();
    expect(screen.queryByText('TKT-OPEN-1')).not.toBeInTheDocument();
    expect(escalatedCardBtn).toHaveAttribute('aria-pressed', 'true');
    expect(screen.getByRole('button', { name: /^Escalated$/i })).toHaveAttribute('aria-pressed', 'true');
    expect(repoSpy.mock.calls.at(-1)?.[0]).toMatchObject({ status: 'ESCALATED', slaStatus: 'ALL', page: 1 });
    assertKpiCountsUnchanged();

    // 3. Clicking Resolved Cases switches to Resolved tab
    await user.click(resolvedCardBtn);
    expect(await screen.findByText('TKT-RES-13')).toBeInTheDocument();
    expect(screen.getByText('TKT-RES-15')).toBeInTheDocument();
    expect(screen.queryByText('TKT-ESC-11')).not.toBeInTheDocument();
    expect(resolvedCardBtn).toHaveAttribute('aria-pressed', 'true');
    expect(screen.getByRole('button', { name: /^Resolved$/i })).toHaveAttribute('aria-pressed', 'true');
    expect(repoSpy.mock.calls.at(-1)?.[0]).toMatchObject({ status: 'RESOLVED', slaStatus: 'ALL', page: 1 });
    assertKpiCountsUnchanged();

    // 4. Clicking SLA Impending Breach applies AT_RISK_OR_BREACHED SLA filter (not Open or Resolved queue)
    await user.click(slaCardBtn);
    expect(await screen.findByText('TKT-OPEN-1')).toBeInTheDocument();
    expect(screen.getByText('TKT-OPEN-2')).toBeInTheDocument();
    expect(screen.getByText('TKT-INV-7')).toBeInTheDocument();
    expect(screen.getByText('TKT-ESC-11')).toBeInTheDocument();
    // Normal & closed tickets excluded
    expect(screen.queryByText('TKT-OPEN-3')).not.toBeInTheDocument();
    expect(screen.queryByText('TKT-RES-13')).not.toBeInTheDocument();
    expect(slaCardBtn).toHaveAttribute('aria-pressed', 'true');
    expect(screen.getByLabelText('Filter by SLA status', { selector: 'select' })).toHaveValue('AT_RISK_OR_BREACHED');
    expect(repoSpy.mock.calls.at(-1)?.[0]).toMatchObject({ status: 'ALL', slaStatus: 'AT_RISK_OR_BREACHED', page: 1 });
    assertKpiCountsUnchanged();

    // 8. Returning to All Tickets resets SLA filter and preserves working All Tickets pagination
    await user.click(screen.getByRole('button', { name: /^All Tickets$/i }));
    expect(await screen.findByText('Page 1 of 2 (15 grievance cases)')).toBeInTheDocument();
    expect(screen.getByLabelText('Filter by SLA status', { selector: 'select' })).toHaveValue('ALL');
    await user.click(screen.getByRole('button', { name: /Next/i }));
    expect(await screen.findByText('Page 2 of 2 (15 grievance cases)')).toBeInTheDocument();
    expect(screen.getByText('TKT-ESC-12')).toBeInTheDocument();
  });

  it('supports keyboard Enter and Space activation on KPI summary cards and keeps non-actionable cards static', async () => {
    const user = userEvent.setup();
    setupRealRepoSpy();
    const { unmount } = renderSupportPage('all');

    const openCardBtn = await screen.findByRole('button', { name: 'Filter queue: Open Inquiries' });
    const slaCardBtn = screen.getByRole('button', { name: 'Filter queue: SLA Impending Breach' });
    const escalatedCardBtn = screen.getByRole('button', { name: 'Filter queue: Escalated to Operations' });

    // Keyboard Enter activation
    openCardBtn.focus();
    await user.keyboard('{Enter}');
    await waitFor(() => {
      expect(openCardBtn).toHaveAttribute('aria-pressed', 'true');
      expect(screen.queryByText('TKT-ESC-11')).not.toBeInTheDocument();
    });

    // Keyboard Space activation
    slaCardBtn.focus();
    await user.keyboard(' ');
    await waitFor(() => {
      expect(slaCardBtn).toHaveAttribute('aria-pressed', 'true');
      expect(screen.getByText('TKT-ESC-11')).toBeInTheDocument();
      expect(screen.queryByText('TKT-OPEN-3')).not.toBeInTheDocument();
    });

    // Keyboard Enter to Escalated
    escalatedCardBtn.focus();
    await user.keyboard('{Enter}');
    await waitFor(() => {
      expect(escalatedCardBtn).toHaveAttribute('aria-pressed', 'true');
      expect(screen.queryByText('TKT-OPEN-1')).not.toBeInTheDocument();
    });

    const resolvedCardBtn = screen.getByRole('button', { name: 'Filter queue: Resolved Cases' });

    // Keyboard Enter to Resolved
    resolvedCardBtn.focus();
    await user.keyboard('{Enter}');
    await waitFor(() => {
      expect(resolvedCardBtn).toHaveAttribute('aria-pressed', 'true');
      expect(screen.getByText('TKT-RES-13')).toBeInTheDocument();
    });

    unmount();

    // Non-actionable cards in sub-views must not render as buttons
    renderSupportPage('escalated');
    await waitFor(() => {
      expect(screen.getAllByText('Replacement Handoffs').length).toBeGreaterThanOrEqual(2);
    });
    // Only the status tab is a button; the KPI card itself is non-interactive
    expect(screen.getAllByRole('button', { name: /Replacement Handoffs/i })).toHaveLength(1);
    expect(screen.queryByRole('button', { name: /Critical Escalations/i })).not.toBeInTheDocument();
  });

  it('preserves search and priority filters across KPI card clicks, keeps KPI counts stable, and excludes resolved breached tickets from SLA card', async () => {
    const user = userEvent.setup();
    const rawDataset = [
      ...buildRawBackendDataset(),
      {
        id: 'TKT-RES-BREACH-16',
        status: 'CLOSED',
        assignedToUserId: 'staff-1',
        priority: 'HIGH',
        slaStatus: 'BREACHED',
        slaBreachedAt: '2026-12-08T10:30:00.000Z',
        creatorKind: 'CUSTOMER',
        complainantName: 'Closed Previously Breached',
        description: 'Resolved after prior breach',
        createdAt: '2026-12-08T11:30:00.000Z',
        closedAt: '2026-12-08T12:30:00.000Z',
        category: { name: 'Cook', code: 'COOK' },
      },
      {
        id: 'TKT-OPEN-HIGH-17',
        status: 'OPEN',
        priority: 'HIGH',
        slaStatus: 'AT_RISK',
        creatorKind: 'CUSTOMER',
        complainantName: 'Priority Open Customer',
        description: 'Urgent priority match',
        createdAt: '2026-12-08T12:00:00.000Z',
        category: { name: 'Cook', code: 'COOK' },
      },
    ];
    const realRepo = new RealSupportRepository();

    const httpGetSpy = vi.spyOn(httpClient, 'get').mockImplementation(async (url, config) => {
      if (url === '/admin/customers' || url === '/admin/workers') {
        return { data: { data: [] } } as never;
      }
      if (url === '/admin/support/tickets') {
        const params = (config?.params || {}) as { page?: number; limit?: number };
        const limit = params.limit ?? 10;
        if (limit === 100) {
          return {
            data: { success: true, data: rawDataset, meta: { page: 1, limit: 100, total: rawDataset.length } },
          } as never;
        }
        const page = params.page ?? 1;
        return {
          data: {
            success: true,
            data: rawDataset.slice((page - 1) * limit, page * limit),
            meta: { page, limit, total: rawDataset.length },
          },
        } as never;
      }
      throw new Error(`Unexpected GET ${url}`);
    });
    const repoSpy = vi.spyOn(supportRepository, 'getTickets').mockImplementation((f) => realRepo.getTickets(f));

    renderSupportPage('all');
    expect(await screen.findByText('TKT-OPEN-1')).toBeInTheDocument();

    // Closed previously-breached ticket is included in Resolved Cases (4) and EXCLUDED from SLA Impending Breach (4 from OPEN-1, OPEN-2, INV-7, ESC-11 + 1 from OPEN-HIGH-17 = 5)
    const slaCardBtn = screen.getByRole('button', { name: 'Filter queue: SLA Impending Breach' });
    const openCardBtn = screen.getByRole('button', { name: 'Filter queue: Open Inquiries' });
    const resolvedCardBtn = screen.getByRole('button', { name: 'Filter queue: Resolved Cases' });
    expect(slaCardBtn).toHaveTextContent('5');
    expect(resolvedCardBtn).toHaveTextContent('4');

    // Click SLA Impending Breach and confirm CLOSED breached ticket is excluded
    await user.click(slaCardBtn);
    await waitFor(() => {
      expect(screen.getByText('TKT-OPEN-HIGH-17')).toBeInTheDocument();
      expect(screen.queryByText('TKT-RES-BREACH-16')).not.toBeInTheDocument();
    });

    // Apply Priority = HIGH -> KPI counts reflect HIGH subset (SLA=2: INV-7 & OPEN-HIGH-17; Open=1; Escalated=0; Resolved=1)
    fireEvent.change(screen.getByLabelText('Filter by priority', { selector: 'select' }), { target: { value: 'HIGH' } });
    await waitFor(() => {
      expect(slaCardBtn).toHaveTextContent('2');
      expect(openCardBtn).toHaveTextContent('1');
      expect(resolvedCardBtn).toHaveTextContent('1');
      expect(screen.getByText('TKT-INV-7')).toBeInTheDocument();
      expect(screen.getByText('TKT-OPEN-HIGH-17')).toBeInTheDocument();
    });

    // Switch to Open Inquiries while Priority = HIGH -> Priority filter remains, only TKT-OPEN-HIGH-17 matches, KPI counts stay identical
    const fullPopCallsBefore = httpGetSpy.mock.calls.filter(
      (c) => c[0] === '/admin/support/tickets' && (c[1] as { params?: { limit?: number } })?.params?.limit === 100
    ).length;

    await user.click(openCardBtn);
    await waitFor(() => {
      expect(openCardBtn).toHaveAttribute('aria-pressed', 'true');
      expect(screen.getByText('TKT-OPEN-HIGH-17')).toBeInTheDocument();
      expect(screen.queryByText('TKT-INV-7')).not.toBeInTheDocument();
    });
    // Support Executive actions remain functional
    expect(screen.getByRole('button', { name: /^Resolve$/i })).toBeInTheDocument();
    expect(screen.getByRole('button', { name: /^Escalate$/i })).toBeInTheDocument();
    expect(slaCardBtn).toHaveTextContent('2');
    expect(openCardBtn).toHaveTextContent('1');
    expect(resolvedCardBtn).toHaveTextContent('1');

    // Reuses cached population on KPI card clicks instead of re-fetching limit=100
    const fullPopCallsAfter = httpGetSpy.mock.calls.filter(
      (c) => c[0] === '/admin/support/tickets' && (c[1] as { params?: { limit?: number } })?.params?.limit === 100
    ).length;
    expect(fullPopCallsAfter).toBe(fullPopCallsBefore);

    // Clicking already-active Open Inquiries card on page 1 triggers no redundant repo query
    const repoCallCount = repoSpy.mock.calls.length;
    await user.click(openCardBtn);
    expect(repoSpy.mock.calls.length).toBe(repoCallCount);

    // Combining with Search filter updates results cleanly under active KPI filter
    const searchInput = screen.getByLabelText('Search support tickets');
    await user.type(searchInput, 'Urgent priority');
    await waitFor(() => {
      expect(screen.getByText('TKT-OPEN-HIGH-17')).toBeInTheDocument();
    });
  });

  it('transitions cleanly from deep-linked ?status=CREATED route when clicking another KPI card and typing search', async () => {
    const user = userEvent.setup();
    setupRealRepoSpy();
    renderSupportPage('all', '/support?status=CREATED');

    expect(await screen.findByText('TKT-OPEN-1')).toBeInTheDocument();
    expect(screen.getByRole('button', { name: 'Filter queue: Open Inquiries' })).toHaveAttribute('aria-pressed', 'true');

    const resolvedCardBtn = screen.getByRole('button', { name: 'Filter queue: Resolved Cases' });
    await user.click(resolvedCardBtn);

    await waitFor(() => {
      expect(resolvedCardBtn).toHaveAttribute('aria-pressed', 'true');
      expect(screen.getByText('TKT-RES-13')).toBeInTheDocument();
      expect(screen.queryByText('TKT-OPEN-1')).not.toBeInTheDocument();
    });

    // Typing search must keep the Resolved Cases KPI view instead of reverting to ?status=CREATED
    await user.type(screen.getByLabelText('Search support tickets'), 'Resolved Customer 14');
    await waitFor(() => {
      expect(screen.getByText('TKT-RES-14')).toBeInTheDocument();
      expect(screen.queryByText('TKT-RES-13')).not.toBeInTheDocument();
      expect(resolvedCardBtn).toHaveAttribute('aria-pressed', 'true');
    });
  });
});
