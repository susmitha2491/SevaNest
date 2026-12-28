import React from 'react';
import { describe, it, expect, vi, beforeEach } from 'vitest';
import { render, screen, waitFor } from '@testing-library/react';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { MemoryRouter } from 'react-router-dom';
import { httpClient } from '../core/api/httpClient';
import { useAuthStore } from '../core/auth/authStore';
import { PERMISSIONS } from '../core/rbac/permissions';
import { getAccessibleNavigation } from '../core/rbac/navigationRegistry';
import {
  enrichReportWithBackendRecords,
  clearReportEnrichmentCache,
} from '../features/reports/data/reportDetailEnricher';
import { generateCleanCsv } from '../features/reports/utils/reportExportGenerator';
import { ReportItem } from '../features/reports/domain/types';
import { RealAuditRepository, ACTION_DESCRIPTIONS } from '../features/audit/data/auditRepository';
import { buildUnifiedTimeline } from '../features/support/domain/supportTimeline';
import { RealAdminUserRepository } from '../features/adminUsers/data/adminUserRepository';
import { SupportTicketsPage } from '../features/support/presentation/SupportTicketsPage';
import { TicketDetailModal } from '../features/support/presentation/TicketDetailModal';
import { supportRepository } from '../features/support/data/supportRepository';
import { BookingsListPage } from '../features/bookings/presentation/BookingsListPage';
import { bookingRepository } from '../features/bookings/data/bookingRepository';
import { formatBookingReference } from '../features/payments/data/paymentRepository';
import { RealWorkerRepository } from '../features/workers/data/workerRepository';
import { PaymentsListPage } from '../features/payments/presentation/PaymentsListPage';
import { paymentRepository } from '../features/payments/data/paymentRepository';

const makeQueryClient = () =>
  new QueryClient({
    defaultOptions: {
      queries: { retry: false, gcTime: 0 },
      mutations: { retry: false },
    },
  });

const renderWithProviders = (ui: React.ReactElement, route = '/') =>
  render(
    <QueryClientProvider client={makeQueryClient()}>
      <MemoryRouter initialEntries={[route]}>{ui}</MemoryRouter>
    </QueryClientProvider>
  );

describe('UAT Final Report Remediation Regression Suite', () => {
  beforeEach(() => {
    vi.restoreAllMocks();
    clearReportEnrichmentCache();
    useAuthStore.setState({
      isAuthenticated: true,
      isInitialized: true,
      user: {
        id: 'super-admin-1',
        name: 'Super Admin',
        email: 'sevanest@admin.in',
        role: 'SUPER_ADMIN',
        permissions: ['*'],
      },
    });
  });

  // --------------------------------------------------------------------------
  // DEF-002 (RPT-008): Mask customer mobile numbers in Reports & exports
  // --------------------------------------------------------------------------
  describe('DEF-002 (RPT-008) — Reports mobile number masking', () => {
    it('masks customer mobile numbers in New Customers report detail rows', async () => {
      const getSpy = vi.spyOn(httpClient, 'get').mockImplementation(async (url: string) => {
        if (url === '/admin/customers') {
          return {
            data: {
              items: [
                {
                  id: 'cust-1',
                  userId: 'user-1',
                  name: 'UAT QA Customer',
                  mobile: '+919000099101',
                  accountStatus: 'ACTIVE',
                  createdAt: '2026-12-23T12:00:00.000Z',
                },
              ],
              total: 1,
            },
          };
        }
        if (url === '/admin/customers/cust-1') {
          return {
            data: {
              id: 'cust-1',
              userId: 'user-1',
              name: 'UAT QA Customer',
              mobile: '+919000099101',
              addresses: [{ area: 'Madhapur', city: 'Hyderabad' }],
            },
          };
        }
        return { data: { items: [], total: 0 } };
      });

      const baseReport: ReportItem = {
        id: 'new-customers',
        requirement: 'FR-RPT-001',
        name: 'New Customers by Period',
        description: 'Registered customers',
        category: 'Growth',
        cadence: 'Monthly',
        metricsSummary: [{ label: 'New Customers', value: 1 }],
        previewColumns: ['Period', 'New Customers'],
        previewRows: [{ Period: '2026-12', 'New Customers': 1 }],
      };

      const enriched = await enrichReportWithBackendRecords('new-customers', baseReport);
      expect(getSpy).toHaveBeenCalled();
      const rows = enriched.detailDataset?.rows || [];
      expect(rows.length).toBe(1);
      expect(String(rows[0]['Mobile Number'])).toBe('+91 ******9101');
      expect(String(rows[0]['Mobile Number'])).not.toContain('90000');
    });

    it('masks raw mobile numbers during CSV export generation', () => {
      const csv = generateCleanCsv(
        ['Customer Name', 'Mobile Number'],
        [{ 'Customer Name': 'UAT QA Customer', 'Mobile Number': '+91 90000 99101' }]
      );
      expect(csv).toContain('+91 ******9101');
      expect(csv).not.toContain('90000 99101');
    });
  });

  // --------------------------------------------------------------------------
  // DEF-005 (AUD-009): Audit Trail Customer Suspended filter & UUID resolution
  // --------------------------------------------------------------------------
  describe('DEF-005 (AUD-009) — Audit Trail suspension filter & customer UUID lookup', () => {
    const repo = new RealAuditRepository();

    it('uses neutral label for user.status_change covering customer/worker/staff accounts', () => {
      expect(ACTION_DESCRIPTIONS['user.status_change'].label).not.toMatch(/^Admin User Only/i);
      expect(ACTION_DESCRIPTIONS['user.status_change'].label).toMatch(/Account Status Changed/i);
    });

    it('maps CUSTOMER_SUSPEND filter to backend action user.status_change', async () => {
      const getSpy = vi.spyOn(httpClient, 'get').mockResolvedValueOnce({
        data: {
          items: [
            {
              id: 'evt-1',
              action: 'user.status_change',
              entityType: 'user',
              entityId: 'user-uuid-123',
              createdAt: new Date().toISOString(),
            },
          ],
          total: 1,
        },
      });

      const res = await repo.getAuditLogs({ actionType: 'CUSTOMER_SUSPEND', page: 1, pageSize: 10 });
      const auditCall = getSpy.mock.calls.find(([url]) => url === '/admin/audit-logs');
      expect(auditCall).toBeDefined();
      expect((auditCall?.[1] as { params?: Record<string, unknown> })?.params?.action).toBe('user.status_change');
      expect(res.items).toHaveLength(1);
    });

    it('resolves customer profile UUID to userId when searching audit logs returns zero rows', async () => {
      const customerId = '01a2a2df-f462-70bf-8444-7c62034698ef';
      const userId = '01a2a2da-74a0-76e1-9999-111111111111';

      const getSpy = vi.spyOn(httpClient, 'get').mockImplementation(async (url: string, config?: unknown) => {
        const params = (config as { params?: Record<string, unknown> })?.params;
        if (url === '/admin/audit-logs' && params?.entityId === customerId) {
          return { data: { items: [], total: 0 } };
        }
        if (url === `/admin/customers/${customerId}`) {
          return { data: { id: customerId, userId } };
        }
        if (url === '/admin/audit-logs' && params?.entityId === userId) {
          return {
            data: {
              items: [
                {
                  id: 'evt-suspend-1',
                  action: 'user.status_change',
                  entityType: 'user',
                  entityId: userId,
                  createdAt: new Date().toISOString(),
                },
              ],
              total: 1,
            },
          };
        }
        return { data: { items: [], total: 0 } };
      });

      const res = await repo.getAuditLogs({ search: customerId, page: 1, pageSize: 10 });
      expect(getSpy).toHaveBeenCalledWith(`/admin/customers/${customerId}`);
      expect(res.items).toHaveLength(1);
      expect(res.items[0].targetRecordId).toBe(userId);
    });
  });

  // --------------------------------------------------------------------------
  // DEF-006 (SUPP-014): Internal notes remain private; customer-visible resolution is clearly labeled
  // --------------------------------------------------------------------------
  describe('DEF-006 (SUPP-014) — Support resolution privacy & labeling security', () => {
    it('keeps msg.internal === true and internal caseNotes strictly Private • Staff-Only even for resolution records', () => {
      const timeline = buildUnifiedTimeline(
        {
          id: 'tkt-1',
          complainantId: 'cust-1',
          complainantName: 'Customer One',
          complainantType: 'CUSTOMER',
          complainantPhoneMasked: '+91 ******9101',
          serviceCategory: 'Booking issue',
          disputeCategory: 'OTHER',
          description: 'Need help',
          status: 'CLOSED',
          priority: 'MEDIUM',
          slaStatus: 'NORMAL',
          createdAt: '2026-12-24T04:00:00.000Z',
          resolution: 'Public outcome communicated to customer.',
          messages: [],
          caseNotes: [
            {
              id: 'cn-res-1',
              authorName: 'Support Exec',
              authorRole: 'Support Executive',
              timestamp: '2026-12-24T05:05:00.000Z',
              noteText: 'Internal QA audit summary on resolution.',
              noteType: 'RESOLUTION_SUMMARY',
            },
          ],
        },
        [
          {
            id: 'm-1',
            from: 'ADMIN',
            authorUserId: 'admin-1',
            internal: true,
            body: 'Internal investigation log.',
            createdAt: '2026-12-24T04:30:00.000Z',
          },
          {
            id: 'm-2',
            from: 'ADMIN',
            authorUserId: 'admin-1',
            internal: true,
            body: 'Case Resolved: Internal staff remark.',
            createdAt: '2026-12-24T05:00:00.000Z',
          },
        ],
        null
      );

      const internalNote = timeline.find((e) => e.kind === 'INTERNAL_NOTE');
      const resolutionMsg = timeline.find((e) => e.id === 'm-2');
      const resolutionCaseNote = timeline.find((e) => e.id === 'cn-res-1');

      expect(internalNote?.isPrivate).toBe(true);
      expect(internalNote?.badgeLabel).toBe('Private • Staff-Only');
      expect(resolutionMsg?.isPrivate).toBe(true);
      expect(resolutionMsg?.title).toBe('Resolution Record (Internal)');
      expect(resolutionMsg?.badgeLabel).toBe('Private • Staff-Only');
      expect(resolutionCaseNote?.isPrivate).toBe(true);
      expect(resolutionCaseNote?.title).toBe('Resolution Record (Internal)');
      expect(resolutionCaseNote?.badgeLabel).toBe('Private • Staff-Only');
    });

    it('keeps CLOSED history event with internal staff note private, and labels public ticket.resolution as Visible to Customer', () => {
      const withInternalNote = buildUnifiedTimeline(
        {
          id: 'tkt-priv',
          complainantId: 'cust-1',
          complainantName: 'Customer One',
          complainantType: 'CUSTOMER',
          complainantPhoneMasked: '+91 ******9101',
          serviceCategory: 'Booking issue',
          disputeCategory: 'OTHER',
          description: 'Need help',
          status: 'CLOSED',
          priority: 'MEDIUM',
          slaStatus: 'NORMAL',
          createdAt: '2026-12-24T04:00:00.000Z',
          resolution: 'Public outcome.',
          messages: [],
          caseNotes: [],
          history: [
            {
              id: 'h-priv-1',
              type: 'CLOSED',
              fromStatus: 'OPEN',
              toStatus: 'CLOSED',
              internalNote: 'Staff-only closure justification.',
              createdAt: '2026-12-24T05:00:00.000Z',
            },
          ],
        },
        [],
        null
      );

      const privEvent = withInternalNote.find((e) => e.id === 'h-priv-1');
      expect(privEvent?.isPrivate).toBe(true);
      expect(privEvent?.title).toBe('Resolution Record (Internal)');
      expect(privEvent?.badgeLabel).toBe('Private • Staff-Only');

      const withCustomerResolutionOnly = buildUnifiedTimeline(
        {
          id: 'tkt-pub',
          complainantId: 'cust-1',
          complainantName: 'Customer One',
          complainantType: 'CUSTOMER',
          complainantPhoneMasked: '+91 ******9101',
          serviceCategory: 'Booking issue',
          disputeCategory: 'OTHER',
          description: 'Need help',
          status: 'CLOSED',
          priority: 'MEDIUM',
          slaStatus: 'NORMAL',
          createdAt: '2026-12-24T04:00:00.000Z',
          resolution: 'Replacement worker arranged for customer.',
          messages: [],
          caseNotes: [],
          history: [
            {
              id: 'h-pub-1',
              type: 'CLOSED',
              fromStatus: 'OPEN',
              toStatus: 'CLOSED',
              createdAt: '2026-12-24T05:00:00.000Z',
            },
          ],
        },
        [],
        null
      );

      const pubEvent = withCustomerResolutionOnly.find((e) => e.id === 'h-pub-1');
      expect(pubEvent?.isPrivate).toBe(false);
      expect(pubEvent?.title).toBe('Resolution Summary');
      expect(pubEvent?.badgeLabel).toBe('Visible to Customer');
      expect(pubEvent?.body).toBe('Replacement worker arranged for customer.');
    });

    it('renders Visible to Customer badge (not Private • Staff-Only) for public ticket.resolution in TicketDetailModal', async () => {
      const closedTicket = {
        id: 'tkt-modal-res-1',
        complainantId: 'cust-1',
        complainantName: 'Customer One',
        complainantType: 'CUSTOMER' as const,
        complainantPhoneMasked: '+91 ******9101',
        serviceCategory: 'Booking issue',
        disputeCategory: 'OTHER' as const,
        description: 'Need help',
        status: 'CLOSED' as const,
        priority: 'MEDIUM' as const,
        slaStatus: 'NORMAL' as const,
        createdAt: '2026-12-24T04:00:00.000Z',
        resolution: 'Replacement worker arranged with customer consent.',
        messages: [],
        caseNotes: [],
        history: [
          {
            id: 'h-pub-modal',
            type: 'CLOSED' as const,
            fromStatus: 'OPEN' as const,
            toStatus: 'CLOSED' as const,
            createdAt: '2026-12-24T05:00:00.000Z',
          },
        ],
      };

      vi.spyOn(supportRepository, 'getTicketById').mockResolvedValue(closedTicket);
      vi.spyOn(supportRepository, 'getTicketMessages').mockResolvedValue([]);

      renderWithProviders(
        <TicketDetailModal
          ticket={closedTicket}
          isOpen={true}
          onClose={vi.fn()}
          onOpenResolve={vi.fn()}
          onOpenEscalate={vi.fn()}
        />
      );

      expect(await screen.findByText('Resolution Summary')).toBeInTheDocument();
      expect(screen.getByText('Visible to Customer')).toBeInTheDocument();
      expect(screen.queryByText(/Private • Staff-Only/i)).not.toBeInTheDocument();
    });
  });

  // --------------------------------------------------------------------------
  // DEF-007 (RBAC-005 / RBAC-011 / RBAC-009): Role navigation & forbidden calls
  // --------------------------------------------------------------------------
  describe('DEF-007 — RBAC navigation and Workers verification-queue gating', () => {
    it('does not call /admin/verification/queue from Workers for Ops Admin or Support Executive', async () => {
      const workerRepo = new RealWorkerRepository();
      const getSpy = vi.spyOn(httpClient, 'get').mockImplementation(async (url: string) => {
        if (url === '/admin/workers') {
          return { data: { items: [{ id: 'w-1', name: 'Worker One', mobile: '+919876543210' }], total: 1 } };
        }
        return { data: { items: [], total: 0 } };
      });

      for (const role of [
        { role: 'OPERATIONS_ADMIN' as const, perms: [PERMISSIONS.WORKER_VIEW, PERMISSIONS.WORKER_MANAGE] },
        { role: 'SUPPORT_EXECUTIVE' as const, perms: [PERMISSIONS.WORKER_VIEW, PERMISSIONS.SUPPORT_VIEW] },
      ]) {
        getSpy.mockClear();
        useAuthStore.setState({
          user: { id: role.role, name: role.role, email: 'test@sevanest.in', role: role.role, permissions: role.perms },
        });
        await workerRepo.getWorkersPage({}, 1, 10);
        const queueCalls = getSpy.mock.calls.filter(([u]) => String(u).includes('/verification/queue'));
        expect(queueCalls).toHaveLength(0);
      }
    });

    it('keeps navigation aligned across all four admin personas', () => {
      const sa = getAccessibleNavigation({
        id: '1', name: 'SA', email: 'sa@x.in', role: 'SUPER_ADMIN', permissions: ['*'],
      }).map((m) => m.id);
      const ops = getAccessibleNavigation({
        id: '2', name: 'OPS', email: 'ops@x.in', role: 'OPERATIONS_ADMIN',
        permissions: [PERMISSIONS.DASHBOARD_VIEW, PERMISSIONS.CUSTOMER_VIEW, PERMISSIONS.WORKER_VIEW, PERMISSIONS.BOOKINGS_VIEW],
      }).map((m) => m.id);
      const ver = getAccessibleNavigation({
        id: '3', name: 'VER', email: 'ver@x.in', role: 'VERIFICATION_EXECUTIVE',
        permissions: [PERMISSIONS.DASHBOARD_VIEW, PERMISSIONS.VERIFICATION_REVIEW, PERMISSIONS.WORKER_VIEW],
      }).map((m) => m.id);
      const sup = getAccessibleNavigation({
        id: '4', name: 'SUP', email: 'sup@x.in', role: 'SUPPORT_EXECUTIVE',
        permissions: [PERMISSIONS.DASHBOARD_VIEW, PERMISSIONS.SUPPORT_VIEW, PERMISSIONS.CUSTOMER_VIEW, PERMISSIONS.WORKER_VIEW, PERMISSIONS.BOOKINGS_VIEW, PERMISSIONS.RATING_VIEW],
      }).map((m) => m.id);

      expect(sa).toContain('audit');
      expect(ops).not.toContain('verification');
      expect(ver).toContain('verification');
      expect(ver).not.toContain('payments');
      expect(sup).toEqual(['dashboard', 'notifications', 'support', 'support-reports', 'workers', 'customers']);
    });
  });

  // --------------------------------------------------------------------------
  // DEF-008 (DASH-013): Payments period subtitle clarity
  // --------------------------------------------------------------------------
  describe('DEF-008 (DASH-013) — Financial period label clarity', () => {
    it('labels Payments Gross Settled Collections subtitle as All-time', async () => {
      useAuthStore.setState({
        user: { id: 'sa', name: 'SA', email: 'sa@x.in', role: 'SUPER_ADMIN', permissions: [PERMISSIONS.PAYMENTS_VIEW] },
      });
      vi.spyOn(paymentRepository, 'getTransactions').mockResolvedValue({
        items: [],
        totalCount: 0,
        page: 1,
        pageSize: 10,
        totalPages: 0,
        totalGrossCollectionsINR: 0,
      });

      renderWithProviders(<PaymentsListPage />, '/payments');
      expect(await screen.findByText(/All-time paid receipts incl\. refunded/i)).toBeInTheDocument();
    });
  });

  // --------------------------------------------------------------------------
  // DEF-009 (SUPP-003): Suppress redundant OTHER next to Booking issue
  // --------------------------------------------------------------------------
  describe('DEF-009 (SUPP-003) — Support ticket category label', () => {
    it('displays Booking issue cleanly without redundant OTHER label', async () => {
      vi.spyOn(supportRepository, 'getTickets').mockResolvedValue({
        items: [
          {
            id: '01a2a630-a85e-76db-9391-dcf1837c4abb',
            complainantId: 'cust-1',
            complainantName: 'UAT QA Customer',
            complainantType: 'CUSTOMER',
            complainantPhoneMasked: '+91 ******9101',
            serviceCategory: 'Booking issue',
            disputeCategory: 'OTHER',
            description: 'Help with booking',
            status: 'CREATED',
            priority: 'MEDIUM',
            slaStatus: 'NORMAL',
            createdAt: '2026-12-24T04:00:00.000Z',
            caseNotes: [],
          },
        ],
        totalCount: 1,
        page: 1,
        pageSize: 10,
        totalPages: 1,
        slaAtRiskCount: 0,
        unassignedCount: 0,
        escalatedCount: 0,
        resolvedTodayCount: 0,
      });

      renderWithProviders(<SupportTicketsPage viewMode="all" />, '/support');
      expect(await screen.findByText('Booking issue')).toBeInTheDocument();
      expect(screen.queryByText(/^OTHER$/)).not.toBeInTheDocument();
    });
  });

  // --------------------------------------------------------------------------
  // DEF-010 (BKG-021): Bookings list displays short BK-xxxxxxxx reference
  // --------------------------------------------------------------------------
  describe('DEF-010 (BKG-021) — Consistent booking reference display', () => {
    it('shows short BK- reference while preserving full UUID in title attribute', async () => {
      const uuid = '01a2a3c5-9119-745d-8de8-bb611f851883';
      const expectedRef = formatBookingReference(uuid);

      vi.spyOn(bookingRepository, 'getBookings').mockResolvedValue({
        items: [
          {
            id: uuid,
            customerId: 'cust-1',
            customerName: 'UAT QA Customer',
            customerPhoneMasked: '+91 ******9101',
            customerLocality: 'Madhapur',
            serviceCategory: 'House Maid',
            engagementType: 'PART_TIME',
            timingShift: '08:00 - 12:00',
            salaryBudgetMax: 10000,
            platformFeePaid: false,
            platformFeeAmount: 0,
            internalNotes: [],
            status: 'REQUESTED',
            createdAt: '2026-12-23T16:39:00.000Z',
          },
        ],
        totalCount: 1,
        page: 1,
        pageSize: 10,
        totalPages: 1,
      });

      renderWithProviders(<BookingsListPage />, '/bookings');
      const refEl = await screen.findByText(expectedRef);
      expect(refEl).toBeInTheDocument();
      expect(refEl).toHaveAttribute('title', uuid);
    });
  });

  // --------------------------------------------------------------------------
  // DEF-011 (CFG-023): Admin Users status PATCH sends If-Match ETag
  // --------------------------------------------------------------------------
  describe('DEF-011 (CFG-023) — Admin Users If-Match ETag handling', () => {
    const repo = new RealAdminUserRepository();

    it('fetches ETag via GET /admin/users/{id} and sends If-Match on PATCH /status', async () => {
      vi.spyOn(httpClient, 'get').mockResolvedValueOnce({
        data: {
          id: 'adm-1',
          email: 'qa.staff@sevanest.example.com',
          roleCode: 'SUPPORT_EXECUTIVE',
          status: 'ACTIVE',
        },
        headers: { etag: 'W/"adm-v1"' },
      });
      const patchSpy = vi.spyOn(httpClient, 'patch').mockResolvedValueOnce({
        data: {
          id: 'adm-1',
          email: 'qa.staff@sevanest.example.com',
          roleCode: 'SUPPORT_EXECUTIVE',
          status: 'SUSPENDED',
        },
        headers: { etag: 'W/"adm-v2"' },
      });

      const updated = await repo.updateAdminUserStatus('adm-1', {
        status: 'SUSPENDED',
        reason: 'UAT suspension verification',
      });

      expect(patchSpy).toHaveBeenCalledWith(
        '/admin/users/adm-1/status',
        { status: 'SUSPENDED', reason: 'UAT suspension verification' },
        { headers: { 'If-Match': 'W/"adm-v1"' } }
      );
      expect(updated.status).toBe('SUSPENDED');
      expect(updated.etag).toBe('W/"adm-v2"');
    });

    it('rejects cleanly when GET response omits ETag instead of sending unguarded PATCH', async () => {
      vi.spyOn(httpClient, 'get').mockResolvedValueOnce({
        data: {
          id: 'adm-1',
          email: 'qa.staff@sevanest.example.com',
          roleCode: 'SUPPORT_EXECUTIVE',
          status: 'ACTIVE',
        },
        headers: {},
      });
      const patchSpy = vi.spyOn(httpClient, 'patch');

      await expect(
        repo.updateAdminUserStatus('adm-1', {
          status: 'SUSPENDED',
          reason: 'Missing ETag test',
        })
      ).rejects.toThrow(/ETag/i);
      expect(patchSpy).not.toHaveBeenCalled();
    });

    it('propagates HTTP 428 / 412 errors cleanly when backend rejects precondition', async () => {
      vi.spyOn(httpClient, 'patch').mockRejectedValueOnce({
        isAxiosError: true,
        response: {
          status: 428,
          data: { message: 'Send the If-Match header' },
        },
      });

      await waitFor(async () => {
        await expect(
          repo.updateAdminUserStatus('adm-1', {
            status: 'SUSPENDED',
            reason: 'Precondition test',
            etag: 'W/"stale-etag"',
          })
        ).rejects.toThrow(/If-Match|428|precondition|modified/i);
      });
    });
  });
});
