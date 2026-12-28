import React from 'react';
import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';
import { render, screen, waitFor } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { MemoryRouter } from 'react-router-dom';
import { httpClient } from '../core/api/httpClient';
import { useAuthStore } from '../core/auth/authStore';
import { PERMISSIONS, hasPermission } from '../core/rbac/permissions';
import { getAccessibleNavigation } from '../core/rbac/navigationRegistry';
import { isQuickLoginEnabled } from '../core/config/env';
import { RealConfigurationRepository, configurationRepository } from '../features/configuration/data/configurationRepository';
import { ConfigurationMastersPage } from '../features/configuration/presentation/ConfigurationMastersPage';
import { matchesLocalityFilterValue } from '../features/customers/domain/localityOptions';
import { RealAuditRepository, auditRepository } from '../features/audit/data/auditRepository';
import { AuditTrailPage } from '../features/audit/presentation/AuditTrailPage';
import { RealSupportRepository, supportRepository } from '../features/support/data/supportRepository';
import { SupportTicketsPage } from '../features/support/presentation/SupportTicketsPage';
import { TicketDetailModal } from '../features/support/presentation/TicketDetailModal';
import { SuperAdminDashboard } from '../features/dashboard/presentation/SuperAdminDashboard';
import { dashboardRepository } from '../features/dashboard/data/dashboardRepository';
import { SuperAdminDashboardData } from '../features/dashboard/domain/types';
import { NoAccessView } from '../components/feedback/NoAccessView';
import { SupportTicketDetail } from '../features/support/domain/types';

function renderWithProviders(ui: React.ReactElement, initialEntry = '/') {
  const queryClient = new QueryClient({
    defaultOptions: {
      queries: { retry: false },
      mutations: { retry: false },
    },
  });
  return render(
    <QueryClientProvider client={queryClient}>
      <MemoryRouter initialEntries={[initialEntry]}>{ui}</MemoryRouter>
    </QueryClientProvider>
  );
}

describe('Functional Testing Report Remediation', () => {
  beforeEach(() => {
    vi.restoreAllMocks();
    useAuthStore.setState({
      user: {
        id: 'admin-1',
        email: 'super@sevanest.test',
        fullName: 'Super Admin',
        role: 'SUPER_ADMIN',
        permissions: ['*'],
      },
      isAuthenticated: true,
    } as never);
  });

  afterEach(() => {
    vi.restoreAllMocks();
  });

  describe('DEF-001: Reports sidebar permission and routing separation', () => {
    it('excludes enterprise /reports from Support Executive nav while keeping /support/reports scoped to support.view', () => {
      const supNav = getAccessibleNavigation({
        id: 'sup-1',
        email: 'sup@sevanest.test',
        fullName: 'Support Exec',
        role: 'SUPPORT_EXECUTIVE',
        permissions: [
          'support.view',
          'support.manage',
          'booking.view',
          'customer.view',
          'rating.view',
          'worker.view',
          'worker.emergency_contact.update',
        ],
      } as never);

      expect(supNav.find((m) => m.path === '/reports')).toBeUndefined();
      const supportReportsItem = supNav.find((m) => m.path === '/support/reports');
      expect(supportReportsItem).toBeDefined();
      expect(supportReportsItem?.requiredPermission).toBe('support.view');
    });

    it('hides /reports when a non-support user lacks report.view', () => {
      const nav = getAccessibleNavigation({
        id: 'ver-1',
        email: 'ver@sevanest.test',
        fullName: 'Ver Exec',
        role: 'VERIFICATION_EXECUTIVE',
        permissions: ['verification.review', 'worker.view', 'alert.view'],
      } as never);
      expect(nav.find((m) => m.path === '/reports')).toBeUndefined();
    });
  });

  describe('DEF-002: Notification templates pagination, channel mapping, filters, and card badges', () => {
    it('fetches all paginated templates (e.g. 76 across 4 pages of 20) and deduplicates', async () => {
      const all76 = Array.from({ length: 76 }, (_, idx) => ({
        id: `tpl-${idx + 1}`,
        channel: idx < 44 ? 'IN_APP' : idx < 65 ? 'PUSH' : idx < 70 ? 'SMS' : idx < 73 ? 'WHATSAPP' : 'EMAIL',
        eventCode: `EVENT_${idx + 1}`,
        title: `Template ${idx + 1}`,
        body: `Body ${idx + 1}`,
      }));

      const getSpy = vi.spyOn(httpClient, 'get').mockImplementation(async (_url, config) => {
        const params = (config?.params ?? {}) as Record<string, unknown>;
        const page = Number(params.page ?? 1);
        const start = (page - 1) * 20;
        const slice = all76.slice(start, start + 20);
        return {
          data: {
            data: slice,
            meta: { total: 76, page, limit: 20, totalPages: 4 },
          },
        } as never;
      });

      const repo = new RealConfigurationRepository();
      const result = await repo.getNotificationTemplates('ALL');

      expect(result).toHaveLength(76);
      expect(getSpy).toHaveBeenCalledTimes(4);
      expect(result.filter((t) => t.channel === 'PUSH')).toHaveLength(21);
      expect(result.filter((t) => t.channel === 'IN_APP')).toHaveLength(44);
      expect(result.filter((t) => t.channel === 'EMAIL')).toHaveLength(3);
      expect(result[0].eventTrigger).toBe('EVENT_1');
    });

    it('maps legacy FCM_PUSH query to canonical backend PUSH parameter', async () => {
      const getSpy = vi.spyOn(httpClient, 'get').mockResolvedValue({
        data: {
          data: [{ id: 'p1', channel: 'PUSH', eventCode: 'E_PUSH', title: 'Push Alert', body: 'Hello' }],
          meta: { total: 1, page: 1, limit: 100, totalPages: 1 },
        },
      } as never);

      const repo = new RealConfigurationRepository();
      const res = await repo.getNotificationTemplates('FCM_PUSH');
      expect(getSpy).toHaveBeenCalledWith('/admin/notification-templates', {
        params: { page: 1, limit: 100, channel: 'PUSH' },
      });
      expect(res).toHaveLength(1);
    });

    it('renders IN_APP, PUSH, SMS, WHATSAPP, EMAIL filters and displays channel badge on each card', async () => {
      const templates = [
        { id: 't1', channel: 'IN_APP', eventTrigger: 'BOOKING_CANCELLED', titleTemplate: 'Booking cancelled', bodyTemplate: 'In-app copy', allowedPlaceholders: [], status: 'ACTIVE' as const },
        { id: 't2', channel: 'PUSH', eventTrigger: 'BOOKING_CANCELLED', titleTemplate: 'Booking cancelled', bodyTemplate: 'Push copy', allowedPlaceholders: [], status: 'ACTIVE' as const },
        { id: 't3', channel: 'EMAIL', eventTrigger: 'RECEIPT_SENT', titleTemplate: 'Receipt ready', bodyTemplate: 'Email copy', allowedPlaceholders: [], status: 'ACTIVE' as const },
      ];
      vi.spyOn(configurationRepository, 'getNotificationTemplates').mockImplementation(async (ch?: string) => {
        if (!ch || ch === 'ALL') return templates;
        return templates.filter((t) => t.channel === ch);
      });

      const user = userEvent.setup();
      renderWithProviders(<ConfigurationMastersPage />, '/configuration?tab=templates');

      expect(await screen.findByTestId('template-channel-badge-t1')).toHaveTextContent('IN_APP');
      expect(screen.getByTestId('template-channel-badge-t2')).toHaveTextContent('PUSH');
      expect(screen.getByTestId('template-channel-badge-t3')).toHaveTextContent('EMAIL');

      expect(screen.getByRole('button', { name: /^IN_APP$/i })).toBeInTheDocument();
      expect(screen.getByRole('button', { name: /^PUSH$/i })).toBeInTheDocument();
      expect(screen.getByRole('button', { name: /^SMS$/i })).toBeInTheDocument();
      expect(screen.getByRole('button', { name: /^WHATSAPP$/i })).toBeInTheDocument();
      expect(screen.getByRole('button', { name: /^EMAIL$/i })).toBeInTheDocument();

      await user.click(screen.getByRole('button', { name: /^EMAIL$/i }));
      await waitFor(() => {
        expect(screen.getByText('Receipt ready')).toBeInTheDocument();
        expect(screen.queryByTestId('template-channel-badge-t1')).not.toBeInTheDocument();
      });
    });
  });

  describe('DEF-003: Dashboard Active Workforce population labeling', () => {
    it('displays both submitted and total registered worker counts clearly when submitted is provided', async () => {
      const data: SuperAdminDashboardData = {
        kpis: {
          grossBookings: 108,
          activeWorkforce: 2,
          verificationQueue: 63,
          activeGrievances: 1,
          replacementVolume: 0,
          platformRevenueINR: 245,
          scheduledTrials: 0,
          policeVerifDue: 0,
          registeredCustomers: 68,
        },
        queues: [],
        sections: {
          bookings: { byStatus: [], grossBookings: 108 },
          workers: { registered: 190, submitted: 96, verifiedAndActive: 2 },
          pendingKyc: { submitted: 30, inReview: 33 },
        },
      };
      vi.spyOn(dashboardRepository, 'getSuperAdminDashboard').mockResolvedValue(data);

      renderWithProviders(<SuperAdminDashboard />);

      expect(await screen.findByText('2 verified of 96 submitted (190 total registered)')).toBeInTheDocument();
      expect(screen.getByText('Submitted Worker Applications')).toBeInTheDocument();
      expect(screen.getByText('190')).toBeInTheDocument();
    });
  });

  describe('DEF-005: Customer locality filter accuracy', () => {
    it('does not match a Siddiq Nagar customer when filtering for Gachibowli via fullAddress', () => {
      expect(
        matchesLocalityFilterValue(
          'Siddiq Nagar',
          'Plot 12, Lane 3, Siddiq Nagar, Gachibowli, Hyderabad',
          'Gachibowli'
        )
      ).toBe(false);
    });

    it('matches when displayed locality matches the selected filter', () => {
      expect(
        matchesLocalityFilterValue('Gachibowli', 'Tower A, Gachibowli, Hyderabad', 'Gachibowli')
      ).toBe(true);
      expect(
        matchesLocalityFilterValue(
          'Siddiq Nagar, Gachibowli',
          'Plot 12, Siddiq Nagar, Gachibowli',
          'Siddiq Nagar, Gachibowli'
        )
      ).toBe(true);
    });
  });

  describe('DEF-007: Canonical singular permission codes in Access Restricted messages', () => {
    it('uses canonical booking.view, payment.view, and report.view constants while honoring legacy aliases', () => {
      expect(PERMISSIONS.BOOKINGS_VIEW).toBe('booking.view');
      expect(PERMISSIONS.PAYMENTS_VIEW).toBe('payment.view');
      expect(PERMISSIONS.REPORTS_VIEW).toBe('report.view');

      expect(hasPermission(['bookings.view'], PERMISSIONS.BOOKINGS_VIEW)).toBe(true);
      expect(hasPermission(['payments.view'], PERMISSIONS.PAYMENTS_VIEW)).toBe(true);
      expect(hasPermission(['reports.view'], PERMISSIONS.REPORTS_VIEW)).toBe(true);
    });

    it('displays canonical permission code in NoAccessView', () => {
      renderWithProviders(
        <NoAccessView moduleName="Booking Management" requiredPermission={PERMISSIONS.BOOKINGS_VIEW} />
      );
      expect(screen.getByText(/Required permission: booking\.view$/)).toBeInTheDocument();
    });
  });

  describe('DEF-009: Audit Trail empty search resets stale pagination', () => {
    it('resets totalCount to 0 and totalPages to 1 when client-side search yields zero rows on page 1', async () => {
      vi.spyOn(httpClient, 'get').mockResolvedValue({
        data: {
          data: [
            {
              id: 'evt-1',
              action: 'auth.login',
              entityType: 'session',
              entityId: 'sess-1',
              createdAt: '2026-12-22T10:00:00.000Z',
            },
          ],
          meta: { total: 8009, page: 1, limit: 8 },
        },
      } as never);

      const repo = new RealAuditRepository();
      const res = await repo.getAuditLogs({ search: 'zzzzqqqq9', page: 1, pageSize: 8 });
      expect(res.items).toHaveLength(0);
      expect(res.totalCount).toBe(0);
      expect(res.totalPages).toBe(1);
    });

    it('hides stale pagination bar when search returns empty items', async () => {
      const repoSpy = vi
        .spyOn(auditRepository, 'getAuditLogs')
        .mockImplementation(async (criteria) => {
          if (criteria?.search?.trim()) {
            return {
              items: [],
              totalCount: 0,
              page: 1,
              pageSize: 8,
              totalPages: 1,
            };
          }
          return {
            items: [
              {
                id: 'evt-1',
                actorName: 'Super Admin',
                actorRole: 'SUPER_ADMIN',
                actorStaffId: 'staff-1',
                actionType: 'auth.login',
                targetEntityType: 'session',
                targetRecordId: 'sess-1',
                summary: 'Admin logged in',
                timestamp: '22 Dec 2026',
              },
            ],
            totalCount: 8009,
            page: 1,
            pageSize: 8,
            totalPages: 1002,
          };
        });

      const user = userEvent.setup();
      renderWithProviders(<AuditTrailPage />);

      expect(await screen.findByText(/Page 1 of 1002 \(8009 audit events\)/)).toBeInTheDocument();

      const searchInput = screen.getByRole('textbox');
      await user.type(searchInput, 'zzzzqqqq9');

      await waitFor(() => {
        expect(repoSpy).toHaveBeenCalledWith(
          expect.objectContaining({ search: 'zzzzqqqq9' })
        );
        expect(screen.queryByText(/8009 audit events/)).not.toBeInTheDocument();
      });
    });
  });

  describe('OBS-011: Quick Login remains disabled by default', () => {
    it('returns false from isQuickLoginEnabled when env var is unset', () => {
      expect(isQuickLoginEnabled()).toBe(false);
    });
  });

  describe('OBS-012 & OBS-013: Support null priority display and SLA filter resilience', () => {
    it('preserves null ticket priority instead of coercing to MEDIUM and does not match MEDIUM filter', async () => {
      vi.spyOn(httpClient, 'get').mockResolvedValue({
        data: {
          success: true,
          data: [
            {
              id: 'tkt-null',
              description: 'Unprioritized ticket',
              status: 'CREATED',
              priority: null,
              slaStatus: 'NORMAL',
              createdAt: '2026-12-22T10:00:00.000Z',
            },
            {
              id: 'tkt-med',
              description: 'Medium ticket',
              status: 'CREATED',
              priority: 'MEDIUM',
              slaStatus: 'NORMAL',
              createdAt: '2026-12-22T10:00:00.000Z',
            },
          ],
          meta: { total: 2, page: 1, limit: 10 },
        },
      } as never);

      const repo = new RealSupportRepository();
      const all = await repo.getTickets({ page: 1, pageSize: 10 });
      expect(all.items.find((t) => t.id === 'tkt-null')?.priority).toBeNull();

      const medOnly = await repo.getTickets({ priority: 'MEDIUM', page: 1, pageSize: 10 });
      expect(medOnly.items.map((t) => t.id)).toEqual(['tkt-med']);
    });

    it('renders "Not Set" for null priority in SupportTicketsPage and TicketDetailModal', async () => {
      const nullPriorityTicket: SupportTicketDetail = {
        id: 'tkt-null-ui',
        complainantId: 'cust-1',
        complainantName: 'Test Customer',
        complainantType: 'CUSTOMER',
        complainantPhoneMasked: '******3210',
        serviceCategory: 'Cook',
        disputeCategory: 'OTHER',
        description: 'Ticket without priority',
        priority: null,
        slaStatus: 'NORMAL',
        status: 'CREATED',
        createdAt: '2026-12-22T10:00:00.000Z',
        caseNotes: [],
      };
      vi.spyOn(supportRepository, 'getTickets').mockResolvedValue({
        items: [nullPriorityTicket],
        totalCount: 1,
        page: 1,
        pageSize: 10,
        totalPages: 1,
        slaAtRiskCount: 0,
        unassignedCount: 1,
        escalatedCount: 0,
        resolvedTodayCount: 0,
      });

      const { unmount } = renderWithProviders(<SupportTicketsPage viewMode="all" />);
      expect((await screen.findAllByText(/Not Set/)).length).toBeGreaterThanOrEqual(1);
      expect(screen.queryByText(/^MEDIUM$/)).not.toBeInTheDocument();
      unmount();

      renderWithProviders(
        <TicketDetailModal
          isOpen
          onClose={() => {}}
          ticket={{ ...nullPriorityTicket, status: 'CLOSED' }}
        />
      );
      expect(await screen.findByText(/^Not Set$/)).toBeInTheDocument();
    });

    it('retries once when Breached SLA full-population fetch transiently fails', async () => {
      const breachedTicket = {
        id: 'tkt-breached',
        description: 'Breached SLA ticket',
        status: 'CREATED',
        priority: 'HIGH',
        slaStatus: 'BREACHED',
        createdAt: '2026-12-20T10:00:00.000Z',
      };
      let ticketCallCount = 0;
      vi.spyOn(httpClient, 'get').mockImplementation(async (url, config) => {
        if (!String(url).includes('/admin/support/tickets')) {
          return { data: { data: [] } } as never;
        }
        ticketCallCount += 1;
        const params = (config?.params ?? {}) as Record<string, unknown>;
        // First call: primary paged query (limit=10) returns empty/unrelated page
        if (params.limit === 10) {
          return { data: { success: true, data: [], meta: { total: 1, page: 1, limit: 10 } } } as never;
        }
        // Second call: first summary attempt transiently fails (503)
        if (ticketCallCount === 2) {
          throw new Error('503 Service Unavailable');
        }
        // Third call: retry succeeds with the breached ticket
        return { data: { success: true, data: [breachedTicket], meta: { total: 1, page: 1, limit: 100 } } } as never;
      });

      const repo = new RealSupportRepository();
      const res = await repo.getTickets({ slaStatus: 'BREACHED', page: 1, pageSize: 10 });
      expect(res.items.map((t) => t.id)).toEqual(['tkt-breached']);
      expect(ticketCallCount).toBe(3);
    });
  });
});
