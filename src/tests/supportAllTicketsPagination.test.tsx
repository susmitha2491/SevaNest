import { describe, it, expect, vi, beforeEach } from 'vitest';
import { render, screen, waitFor, fireEvent } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { MemoryRouter } from 'react-router-dom';
import { SupportTicketsPage } from '../features/support/presentation/SupportTicketsPage';
import { RealSupportRepository, supportRepository } from '../features/support/data/supportRepository';
import { SupportTicketDetail, PaginatedSupportTickets, SupportFilterCriteria } from '../features/support/domain/types';
import { useAuthStore } from '../core/auth/authStore';
import { httpClient } from '../core/api/httpClient';
import { PERMISSIONS } from '../core/rbac/permissions';

function buildTicket(index: number, overrides: Partial<SupportTicketDetail> = {}): SupportTicketDetail {
  return {
    id: `TKT-${String(index).padStart(4, '0')}`,
    complainantId: `USR-${index}`,
    complainantName: `Complainant ${index}`,
    complainantType: index % 2 === 0 ? 'WORKER' : 'CUSTOMER',
    complainantPhoneMasked: `+91 98765 ${String(10000 + index).slice(-5)}`,
    serviceCategory: 'House Maid',
    disputeCategory: 'SERVICE_QUALITY',
    description: `Ticket description ${index}`,
    bookingRef: `BK-${index}`,
    priority: index % 3 === 0 ? 'HIGH' : 'MEDIUM',
    slaStatus: 'NORMAL',
    slaRemainingText: 'Standard SLA Window',
    status: 'ASSIGNED',
    createdAt: '2026-12-08T10:00:00.000Z',
    caseNotes: [],
    ...overrides,
  };
}

function buildBackendTicket(index: number): Record<string, unknown> {
  return {
    id: `TKT-BE-${String(index).padStart(4, '0')}`,
    status: 'IN_PROGRESS',
    priority: index % 2 === 0 ? 'HIGH' : 'MEDIUM',
    creatorKind: index % 3 === 0 ? 'WORKER' : 'CUSTOMER',
    complainantName: `Backend User ${index}`,
    description: `Backend ticket ${index}`,
    createdAt: '2026-12-08T10:00:00.000Z',
    category: { name: 'Cook', code: 'COOK' },
  };
}

function makePaginatedResponse(
  allTickets: SupportTicketDetail[],
  page: number,
  pageSize = 10
): PaginatedSupportTickets {
  const totalCount = allTickets.length;
  const totalPages = Math.max(1, Math.ceil(totalCount / pageSize));
  const items = allTickets.slice((page - 1) * pageSize, page * pageSize);
  return {
    items,
    totalCount,
    page,
    pageSize,
    totalPages,
    slaAtRiskCount: 1,
    unassignedCount: 2,
    escalatedCount: 0,
    resolvedTodayCount: 0,
  };
}

function renderSupportPage() {
  const queryClient = new QueryClient({
    defaultOptions: {
      queries: {
        retry: false,
        gcTime: 0,
      },
    },
  });

  return render(
    <QueryClientProvider client={queryClient}>
      <MemoryRouter initialEntries={['/support']}>
        <SupportTicketsPage viewMode="all" />
      </MemoryRouter>
    </QueryClientProvider>
  );
}

describe('Support All Tickets Pagination & Failure Handling', () => {
  beforeEach(() => {
    vi.restoreAllMocks();
    useAuthStore.setState({
      user: {
        id: 'staff-support-1',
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

  it('loads page 1, navigates cleanly across Next and Prev without duplicates/skips, and disables Next on last page', async () => {
    const user = userEvent.setup();
    const dataset = Array.from({ length: 25 }, (_, idx) => buildTicket(idx + 1));

    const getTicketsSpy = vi
      .spyOn(supportRepository, 'getTickets')
      .mockImplementation(async (filter?: SupportFilterCriteria) => {
        return makePaginatedResponse(dataset, filter?.page || 1, filter?.pageSize || 10);
      });

    renderSupportPage();

    // 1. Initial All Tickets load (Page 1 of 3)
    expect(await screen.findByText('TKT-0001')).toBeInTheDocument();
    expect(screen.getByText('TKT-0010')).toBeInTheDocument();
    expect(screen.queryByText('TKT-0011')).not.toBeInTheDocument();
    expect(screen.getByText('Page 1 of 3 (25 grievance cases)')).toBeInTheDocument();

    const prevBtn = screen.getByRole('button', { name: /Prev/i });
    const nextBtn = screen.getByRole('button', { name: /Next/i });
    expect(prevBtn).toBeDisabled();
    expect(nextBtn).toBeEnabled();

    // 2. Clicking Next loads Page 2
    await user.click(nextBtn);
    expect(await screen.findByText('TKT-0011')).toBeInTheDocument();
    expect(screen.getByText('TKT-0020')).toBeInTheDocument();
    expect(screen.queryByText('TKT-0001')).not.toBeInTheDocument();
    expect(screen.queryByText('TKT-0021')).not.toBeInTheDocument();
    expect(screen.getByText('Page 2 of 3 (25 grievance cases)')).toBeInTheDocument();
    expect(prevBtn).toBeEnabled();
    expect(nextBtn).toBeEnabled();

    // 4. Clicking Next loads last page (Page 3) and disables Next
    await user.click(nextBtn);
    expect(await screen.findByText('TKT-0021')).toBeInTheDocument();
    expect(screen.getByText('TKT-0025')).toBeInTheDocument();
    expect(screen.queryByText('TKT-0020')).not.toBeInTheDocument();
    expect(screen.getByText('Page 3 of 3 (25 grievance cases)')).toBeInTheDocument();
    expect(prevBtn).toBeEnabled();
    expect(nextBtn).toBeDisabled();

    // 3. Clicking Prev returns to Page 2, then Page 1
    await user.click(prevBtn);
    expect(await screen.findByText('TKT-0011')).toBeInTheDocument();
    expect(screen.getByText('Page 2 of 3 (25 grievance cases)')).toBeInTheDocument();

    await user.click(prevBtn);
    expect(await screen.findByText('TKT-0001')).toBeInTheDocument();
    expect(screen.getByText('Page 1 of 3 (25 grievance cases)')).toBeInTheDocument();
    expect(prevBtn).toBeDisabled();

    // Verify requested pages sequence: 1 -> 2 -> 3 -> 2 -> 1 (no skipped pages)
    expect(getTicketsSpy.mock.calls.map((c) => c[0]?.page)).toEqual([1, 2, 3, 2, 1]);
  });

  it('paginates cleanly when search/filters are active and resets to page 1 on filter change', async () => {
    const user = userEvent.setup();
    const dataset = Array.from({ length: 24 }, (_, idx) =>
      buildTicket(idx + 1, {
        priority: idx < 15 ? 'HIGH' : 'LOW',
      })
    );

    vi.spyOn(supportRepository, 'getTickets').mockImplementation(async (filter?: SupportFilterCriteria) => {
      let filtered = [...dataset];
      if (filter?.priority && filter.priority !== 'ALL') {
        filtered = filtered.filter((t) => t.priority === filter.priority);
      }
      if (filter?.searchTerm?.trim()) {
        const q = filter.searchTerm.trim().toLowerCase();
        filtered = filtered.filter((t) => t.id.toLowerCase().includes(q) || t.complainantName.toLowerCase().includes(q));
      }
      return makePaginatedResponse(filtered, filter?.page || 1, filter?.pageSize || 10);
    });

    renderSupportPage();

    expect(await screen.findByText('Page 1 of 3 (24 grievance cases)')).toBeInTheDocument();

    // Advance to Page 2 first, then select High Priority -> should reset to Page 1 of filtered 15 items
    await user.click(screen.getByRole('button', { name: /Next/i }));
    expect(await screen.findByText('Page 2 of 3 (24 grievance cases)')).toBeInTheDocument();

    fireEvent.change(screen.getByLabelText('Filter by priority', { selector: 'select' }), { target: { value: 'HIGH' } });

    expect(await screen.findByText('Page 1 of 2 (15 grievance cases)')).toBeInTheDocument();
    expect(screen.getByText('TKT-0001')).toBeInTheDocument();

    await user.click(screen.getByRole('button', { name: /Next/i }));
    expect(await screen.findByText('Page 2 of 2 (15 grievance cases)')).toBeInTheDocument();
    expect(screen.getByText('TKT-0011')).toBeInTheDocument();
    expect(screen.getByText('TKT-0015')).toBeInTheDocument();
    expect(screen.getByRole('button', { name: /Next/i })).toBeDisabled();

    // Typing a search query resets back to Page 1 of matching records
    const searchInput = screen.getByPlaceholderText('Search by complainant, worker, ticket ID, booking ref...');
    await user.type(searchInput, 'TKT-001');
    await waitFor(() => {
      expect(screen.queryByText(/Page 2 of 2/i)).not.toBeInTheDocument();
      expect(screen.getByText('TKT-0010')).toBeInTheDocument();
      expect(screen.getByText('TKT-0015')).toBeInTheDocument();
    });
  });

  it('shows visible error with Retry and preserves non-corrupted pagination controls when Page 2 fails', async () => {
    const user = userEvent.setup();
    const dataset = Array.from({ length: 25 }, (_, idx) => buildTicket(idx + 1));
    let failPage2 = true;

    vi.spyOn(supportRepository, 'getTickets').mockImplementation(async (filter?: SupportFilterCriteria) => {
      const page = filter?.page || 1;
      if (page === 2 && failPage2) {
        throw new Error('Request failed with status 500');
      }
      return makePaginatedResponse(dataset, page, filter?.pageSize || 10);
    });

    renderSupportPage();

    expect(await screen.findByText('TKT-0001')).toBeInTheDocument();
    expect(screen.getByText('Page 1 of 3 (25 grievance cases)')).toBeInTheDocument();

    // Click Next -> Page 2 fails
    await user.click(screen.getByRole('button', { name: /Next/i }));

    expect(await screen.findByText('Failed to load support tickets')).toBeInTheDocument();
    expect(screen.getByText('Request failed with status 500')).toBeInTheDocument();

    // Pagination state remains on Page 2 of 3: Prev works to go back, Next is disabled during error
    expect(screen.getByText('Page 2 of 3 (25 grievance cases)')).toBeInTheDocument();
    const prevBtn = screen.getByRole('button', { name: /Prev/i });
    const nextBtn = screen.getByRole('button', { name: /Next/i });
    expect(prevBtn).toBeEnabled();
    expect(nextBtn).toBeDisabled();

    // Retry recovers Page 2 cleanly
    failPage2 = false;
    await user.click(screen.getByRole('button', { name: /Retry/i }));
    expect(await screen.findByText('TKT-0011')).toBeInTheDocument();
    expect(screen.getByText('Page 2 of 3 (25 grievance cases)')).toBeInTheDocument();
    expect(screen.getByRole('button', { name: /Next/i })).toBeEnabled();

    // Going Prev also returns cleanly to Page 1
    await user.click(screen.getByRole('button', { name: /Prev/i }));
    expect(await screen.findByText('TKT-0001')).toBeInTheDocument();
    expect(screen.getByText('Page 1 of 3 (25 grievance cases)')).toBeInTheDocument();
  });

  it('RealSupportRepository paginates across pages without duplicate records or redundant summary/phone bursts', async () => {
    const repo = new RealSupportRepository();
    const all25 = Array.from({ length: 25 }, (_, i) => buildBackendTicket(i + 1));

    const httpGetSpy = vi.spyOn(httpClient, 'get').mockImplementation(async (url, config) => {
      if (url === '/admin/customers' || url === '/admin/workers') {
        return { data: { data: [] } } as never;
      }
      if (url === '/admin/support/tickets') {
        const params = (config?.params || {}) as { page?: number; limit?: number };
        const limit = params.limit ?? 10;
        if (limit === 100) {
          return {
            data: { success: true, data: all25, meta: { page: 1, limit: 100, total: 25 } },
          } as never;
        }
        const page = params.page ?? 1;
        const slice = all25.slice((page - 1) * limit, page * limit);
        return {
          data: { success: true, data: slice, meta: { page: String(page), limit: String(limit), total: '25' } },
        } as never;
      }
      throw new Error(`Unexpected URL ${url}`);
    });

    const p1 = await repo.getTickets({ status: 'ALL', page: 1, pageSize: 10 });
    expect(p1.page).toBe(1);
    expect(p1.totalPages).toBe(3);
    expect(p1.items).toHaveLength(10);

    const callsBeforeP2 = httpGetSpy.mock.calls.length;
    const p2 = await repo.getTickets({ status: 'ALL', page: 2, pageSize: 10 });
    const p2Urls = httpGetSpy.mock.calls.slice(callsBeforeP2).map((c) => `${c[0]}:${JSON.stringify(c[1]?.params)}`);

    // Page 2 only issues the paged ticket request (no repeat customers/workers/limit=100 burst)
    expect(p2Urls).toEqual(['/admin/support/tickets:{"page":2,"limit":10}']);
    expect(p2.page).toBe(2);
    expect(p2.pageSize).toBe(10);
    expect(p2.totalPages).toBe(3);
    expect(p2.items).toHaveLength(10);

    const p3 = await repo.getTickets({ status: 'ALL', page: 3, pageSize: 10 });
    expect(p3.page).toBe(3);
    expect(p3.items).toHaveLength(5);

    const seenIds = [...p1.items, ...p2.items, ...p3.items].map((t) => t.id);
    expect(new Set(seenIds).size).toBe(25);
  });
});
