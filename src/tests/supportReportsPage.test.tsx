/* eslint-disable @typescript-eslint/no-explicit-any */
import { describe, it, expect, vi, beforeEach } from 'vitest';
import { render, screen, within, waitFor } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { createMemoryRouter, RouterProvider } from 'react-router-dom';
import ExcelJS from 'exceljs';
import { routes } from '../app/router/routes';
import { useAuthStore } from '../core/auth/authStore';
import { PERMISSIONS } from '../core/rbac/permissions';
import { getAccessibleNavigation } from '../core/rbac/navigationRegistry';
import { httpClient } from '../core/api/httpClient';
import { supportRepository, RealSupportRepository } from '../features/support/data/supportRepository';
import { reportRepository, RealReportRepository } from '../features/reports/data/reportRepository';
import { buildSupportReportsBundle } from '../features/support/domain/supportReports';
import {
  generateAllSupportReportsExcelBuffer,
  generateSupportSectionExcelBuffer,
} from '../features/support/utils/supportReportExport';
import { SupportTicketDetail } from '../features/support/domain/types';

function renderPortal(initialPath = '/support/reports') {
  const queryClient = new QueryClient({
    defaultOptions: {
      queries: { retry: false, gcTime: 0 },
    },
  });
  const router = createMemoryRouter(routes, {
    initialEntries: [initialPath],
    initialIndex: 0,
  });

  const view = render(
    <QueryClientProvider client={queryClient}>
      <RouterProvider router={router} />
    </QueryClientProvider>
  );

  return { ...view, router, queryClient };
}

const SAMPLE_TICKETS: SupportTicketDetail[] = [
  {
    id: 'TKT-901',
    complainantId: 'CUST-1',
    complainantName: 'Ananya Sharma',
    complainantType: 'CUSTOMER',
    complainantPhoneMasked: '+91 98*** ***10',
    serviceCategory: 'House Maid',
    disputeCategory: 'ATTENDANCE_BREACH',
    description: 'Worker absent for morning shift.',
    bookingRef: 'BK-901',
    priority: 'HIGH',
    slaStatus: 'AT_RISK',
    status: 'CREATED',
    createdAt: '2026-12-10T04:30:00.000Z',
    dueAt: '2099-12-11T04:30:00.000Z',
    caseNotes: [],
  },
  {
    id: 'TKT-902',
    complainantId: 'W-1',
    complainantName: 'Sunita Devi',
    complainantType: 'WORKER',
    complainantPhoneMasked: '+91 97*** ***22',
    serviceCategory: 'Cook',
    disputeCategory: 'PAYMENT_QUERY',
    description: 'Payout clarification requested.',
    bookingRef: 'BK-902',
    priority: 'MEDIUM',
    slaStatus: 'NORMAL',
    assignedToStaffId: 'staff-1',
    assignedToStaffName: 'Pooja Sharma',
    assignedAt: '2026-12-11T05:00:00.000Z',
    status: 'IN_PROGRESS',
    createdAt: '2026-12-11T04:00:00.000Z',
    updatedAt: '2026-12-11T06:30:00.000Z',
    caseNotes: [],
  },
  {
    id: 'TKT-903',
    complainantId: 'CUST-2',
    complainantName: 'Vikram Patel',
    complainantType: 'CUSTOMER',
    complainantPhoneMasked: '+91 96*** ***33',
    serviceCategory: 'Cook',
    disputeCategory: 'REPLACEMENT_REQUEST',
    description: 'Requested replacement cook.',
    bookingRef: 'BK-903',
    priority: 'HIGH',
    slaStatus: 'BREACHED',
    status: 'ESCALATED',
    createdAt: '2026-12-08T03:00:00.000Z',
    escalatedAt: '2026-12-09T03:00:00.000Z',
    slaBreachedAt: '2026-12-09T02:30:00.000Z',
    caseNotes: [],
  },
  {
    id: 'TKT-904',
    complainantId: 'CUST-3',
    complainantName: 'Meera Nair',
    complainantType: 'CUSTOMER',
    complainantPhoneMasked: '+91 95*** ***44',
    serviceCategory: 'Driver',
    disputeCategory: 'SERVICE_QUALITY',
    description: 'Shift delay mediation.',
    bookingRef: 'BK-904',
    priority: 'LOW',
    slaStatus: 'NORMAL',
    status: 'CLOSED',
    createdAt: '2026-12-05T05:00:00.000Z',
    closedAt: '2026-12-05T09:00:00.000Z',
    closedByUserId: 'adm-004',
    resolution: 'Mediated and confirmed morning schedule with driver.',
    caseNotes: [],
  },
];

describe('Dedicated Support Reports Page & Sidebar Navigation', () => {
  beforeEach(() => {
    vi.restoreAllMocks();
    useAuthStore.getState().clearSession(false);

    useAuthStore.getState().setSession(
      {
        id: 'adm-004',
        name: 'Pooja Sharma',
        email: 'support.exec@sevanest.internal',
        role: 'SUPPORT_EXECUTIVE',
        permissions: [
          PERMISSIONS.DASHBOARD_VIEW,
          PERMISSIONS.SUPPORT_VIEW,
          PERMISSIONS.SUPPORT_MANAGE,
          PERMISSIONS.CUSTOMER_VIEW,
          PERMISSIONS.WORKER_VIEW,
          PERMISSIONS.BOOKINGS_VIEW,
        ],
      },
      'token-supp-004'
    );
  });

  it('adds Reports navigation directly below Support with chart icon and clean active state on /support/reports', async () => {
    const user = userEvent.setup();
    const realReportRepo = new RealReportRepository();
    vi.spyOn(reportRepository, 'getReportById').mockImplementation((id, criteria) =>
      realReportRepo.getReportById(id, criteria)
    );

    vi.spyOn(supportRepository, 'getAllTickets' as any).mockResolvedValue({
      items: SAMPLE_TICKETS,
      totalCount: SAMPLE_TICKETS.length,
    });

    const { router } = renderPortal('/dashboard');
    await screen.findByRole('heading', { name: /^Dashboard$/i }, { timeout: 8000 });

    const nav = screen.getByRole('navigation');
    const navLinks = within(nav).getAllByRole('link');
    expect(navLinks.map((el) => el.textContent?.trim())).toEqual([
      'Dashboard',
      'Notifications',
      'Support',
      'Reports',
      'Worker Management',
      'Customer Management',
    ]);

    const reportsLink = within(nav).getByRole('link', { name: /^Reports$/i });
    expect(reportsLink).toHaveAttribute('href', '/support/reports');
    expect(reportsLink.querySelector('svg')).toBeInTheDocument();

    await user.click(reportsLink);
    expect(await screen.findByRole('heading', { name: /^Support Reports$/i }, { timeout: 8000 })).toBeInTheDocument();
    expect(router.state.location.pathname).toBe('/support/reports');

    expect(reportsLink).toHaveClass('active');
    expect(within(nav).getByRole('link', { name: /^Support$/i })).not.toHaveClass('active');
  });

  it('keeps single Reports link for Super Admin and Operations Admin without duplicating Support Reports in sidebar', () => {
    const superNav = getAccessibleNavigation({
      id: 'sa-1',
      name: 'Super Admin',
      email: 'sa@sevanest.in',
      role: 'SUPER_ADMIN',
      permissions: ['*'],
    });
    expect(superNav.filter((m) => m.name.toLowerCase().includes('report'))).toHaveLength(1);

    const opsNav = getAccessibleNavigation({
      id: 'ops-1',
      name: 'Ops Admin',
      email: 'ops@sevanest.in',
      role: 'OPERATIONS_ADMIN',
      permissions: [PERMISSIONS.SUPPORT_VIEW, PERMISSIONS.REPORTS_VIEW],
    });
    expect(opsNav.filter((m) => m.name.toLowerCase().includes('report'))).toHaveLength(1);
  });

  it('blocks /support/reports for users without support.view permission without calling support APIs', async () => {
    const ticketSpy = vi.spyOn(httpClient, 'get');
    useAuthStore.getState().setSession(
      {
        id: 've-1',
        name: 'Verif Exec',
        email: 've@sevanest.internal',
        role: 'VERIFICATION_EXECUTIVE',
        permissions: [PERMISSIONS.VERIFICATION_REVIEW, PERMISSIONS.WORKER_VIEW],
      },
      'token-ve-1'
    );

    renderPortal('/support/reports');
    expect(await screen.findByRole('heading', { name: /Access Restricted/i }, { timeout: 8000 })).toBeInTheDocument();
    expect(screen.getByText(/support\.view/i)).toBeInTheDocument();
    expect(ticketSpy).not.toHaveBeenCalled();
  });

  it('renders only 4 primary KPI cards, Ticket Status Overview chart, and 1 selected report at a time from live backend tickets', async () => {
    const user = userEvent.setup();
    const getSpy = vi.spyOn(httpClient, 'get').mockImplementation(async (url: string) => {
      if (url === '/admin/support/tickets') {
        return {
          data: {
            success: true,
            data: [
              {
                id: 'TKT-LIVE-1',
                category: { id: 'cat-1', code: 'HOUSE_MAID', name: 'House Maid' },
                creatorUserId: 'CUST-1',
                creatorKind: 'CUSTOMER',
                complainantName: 'Riya Kapoor',
                bookingId: 'BK-101',
                subject: 'Attendance issue',
                description: 'Absent today',
                status: 'OPEN',
                priority: 'HIGH',
                assignedToUserId: null,
                assignedAt: null,
                escalatedAt: null,
                resolution: null,
                closedAt: null,
                closedByUserId: null,
                dueAt: '2099-12-20T10:00:00.000Z',
                slaBreachedAt: null,
                createdAt: '2026-12-10T04:30:00.000Z',
                updatedAt: '2026-12-10T04:30:00.000Z',
              },
              {
                id: 'TKT-LIVE-2',
                category: { id: 'cat-2', code: 'COOK', name: 'Cook' },
                creatorUserId: 'W-2',
                creatorKind: 'WORKER',
                complainantName: 'Lakshmi Devi',
                bookingId: null,
                subject: 'Schedule resolved',
                description: 'Clarified timings',
                status: 'CLOSED',
                priority: 'LOW',
                assignedToUserId: 'adm-004',
                assignedAt: '2026-12-08T05:00:00.000Z',
                escalatedAt: null,
                resolution: 'Timings confirmed with customer.',
                closedAt: '2026-12-08T08:00:00.000Z',
                closedByUserId: 'adm-004',
                dueAt: '2026-12-09T04:00:00.000Z',
                slaBreachedAt: null,
                createdAt: '2026-12-08T04:00:00.000Z',
                updatedAt: '2026-12-08T08:00:00.000Z',
              },
            ],
            meta: { total: 2, totalPages: 1, page: 1, limit: 100 },
          },
        } as any;
      }
      throw new Error(`Unexpected GET ${url}`);
    });

    const realRepo = new RealSupportRepository();
    vi.spyOn(supportRepository, 'getAllTickets' as any).mockImplementation(() => realRepo.getAllTickets());

    renderPortal('/support/reports');

    expect(await screen.findByRole('heading', { name: /^Support Reports$/i }, { timeout: 8000 })).toBeInTheDocument();

    // Only 4 primary KPI cards
    const kpiGrid = screen.getByTestId('support-reports-kpi-grid');
    expect(within(kpiGrid).getByText('Total Tickets')).toBeInTheDocument();
    expect(within(kpiGrid).getByText('Open Tickets')).toBeInTheDocument();
    expect(within(kpiGrid).getByText('Escalated Tickets')).toBeInTheDocument();
    expect(within(kpiGrid).getByText('Resolved Tickets')).toBeInTheDocument();
    expect(kpiGrid.querySelectorAll('.kpi-card')).toHaveLength(4);

    // Ticket Status Overview chart with Open, In Investigation, Escalated, Resolved and zero tables
    const overviewCard = screen.getByTestId('ticket-status-overview');
    expect(within(overviewCard).getByRole('heading', { name: /^Ticket Status Overview$/i })).toBeInTheDocument();
    expect(within(overviewCard).getByText('Open')).toBeInTheDocument();
    expect(within(overviewCard).getByText('In Investigation')).toBeInTheDocument();
    expect(within(overviewCard).getByText('Escalated')).toBeInTheDocument();
    expect(within(overviewCard).getByText('Resolved')).toBeInTheDocument();
    expect(within(overviewCard).queryByRole('table')).not.toBeInTheDocument();

    // Default selected report is Support Overview ONLY (other detailed reports not rendered simultaneously)
    expect(screen.getByRole('heading', { name: /^Support Overview$/i })).toBeInTheDocument();
    expect(screen.queryByRole('heading', { name: /^Resolution Report$/i })).not.toBeInTheDocument();
    expect(screen.queryByRole('heading', { name: /^Escalation Report$/i })).not.toBeInTheDocument();
    expect(screen.queryByRole('heading', { name: /^SLA Performance Report$/i })).not.toBeInTheDocument();
    expect(screen.queryByRole('heading', { name: /^Support Activity Report$/i })).not.toBeInTheDocument();

    // Did NOT call /admin/reports/support-tickets without report.view
    expect(getSpy).not.toHaveBeenCalledWith('/admin/reports/support-tickets', expect.anything());

    // Switch selector to Resolution Report -> shows Resolution Report with 4.0 hrs & resolution text
    const selectTrigger = screen.getByTestId('support-report-selector').parentElement?.querySelector('[role="combobox"]');
    expect(selectTrigger).toBeTruthy();
    await user.click(selectTrigger!);
    const menu = await screen.findByRole('listbox', { name: /Select support report/i });
    await user.click(within(menu).getByRole('option', { name: /^Resolution Report$/i }));

    const resolutionSection = await screen.findByTestId('support-report-section-resolution');
    expect(within(resolutionSection).getByRole('heading', { name: /^Resolution Report$/i })).toBeInTheDocument();
    expect(within(resolutionSection).getAllByText('4.0 hrs').length).toBeGreaterThanOrEqual(1);
    expect(within(resolutionSection).getByText('Timings confirmed with customer.')).toBeInTheDocument();
    expect(screen.queryByRole('heading', { name: /^Support Overview$/i })).not.toBeInTheDocument();

    // No developer-facing backend endpoints, permission names, or technical disclosures in UI
    expect(screen.queryByText(/Backend Data Sources & Missing Endpoint Notes/i)).not.toBeInTheDocument();
    expect(screen.queryByText(/\/api\/v1\//i)).not.toBeInTheDocument();
    expect(screen.queryByText(/GET \/admin\//i)).not.toBeInTheDocument();
    expect(screen.queryByText(/Requires report\.view/i)).not.toBeInTheDocument();
  });

  it('reuses FR-RPT-011 /admin/reports/support-tickets when user holds report.view', async () => {
    useAuthStore.getState().setSession(
      {
        id: 'sa-1',
        name: 'Super Admin',
        email: 'sa@sevanest.in',
        role: 'SUPER_ADMIN',
        permissions: ['*'],
      },
      'token-sa-1'
    );

    const realReportRepo = new RealReportRepository();
    vi.spyOn(reportRepository, 'getReportById').mockImplementation((id, criteria) =>
      realReportRepo.getReportById(id, criteria)
    );

    vi.spyOn(supportRepository, 'getAllTickets' as any).mockResolvedValue({
      items: SAMPLE_TICKETS,
      totalCount: SAMPLE_TICKETS.length,
    });

    const getSpy = vi.spyOn(httpClient, 'get').mockImplementation(async (url: string) => {
      if (url === '/admin/reports/support-tickets') {
        return {
          data: {
            report: 'support-tickets',
            definition: 'Support ticket volume and resolution time',
            notes: [],
            from: '2026-01-01',
            to: '2026-12-17',
            data: {
              created: 4,
              closed: 1,
              averageResolutionSeconds: 14400,
              byStatus: [{ status: 'OPEN', count: 1 }],
              series: [{ period: '2026-12-01', count: 4 }],
            },
          },
        } as any;
      }
      return { data: { data: [] } } as any;
    });

    renderPortal('/support/reports');
    await screen.findByRole('heading', { name: /^Support Overview$/i }, { timeout: 8000 });

    await waitFor(() => {
      expect(getSpy).toHaveBeenCalledWith('/admin/reports/support-tickets', expect.anything());
    });
    expect(await screen.findByText(/Platform Average Resolution Time: 4\.0 hrs/i)).toBeInTheDocument();
    expect(screen.queryByText(/FR-RPT-011/i)).not.toBeInTheDocument();
  });

  it('generates professionally formatted multi-sheet and single-section .xlsx workbooks with IST timestamps', async () => {
    const filters = {
      period: 'ALL_TIME' as const,
      from: '',
      to: '',
      category: 'ALL',
      complainantType: 'ALL',
      priority: 'ALL',
    };
    const bundle = buildSupportReportsBundle(SAMPLE_TICKETS, filters);

    const allBuf = await generateAllSupportReportsExcelBuffer(bundle, filters);
    expect(allBuf.byteLength).toBeGreaterThan(1000);
    // ZIP/XLSX magic bytes 'PK'
    expect(allBuf[0]).toBe(0x50);
    expect(allBuf[1]).toBe(0x4b);

    const wb = new ExcelJS.Workbook();
    await wb.xlsx.load(allBuf.buffer as ArrayBuffer);
    const sheetNames = wb.worksheets.map((ws) => ws.name);
    expect(sheetNames).toEqual([
      'Support Overview',
      'Ticket Status Report',
      'Resolution Report',
      'Escalation Report',
      'SLA Performance Report',
      'Support Activity Report',
      'Tickets Register',
    ]);

    // Verify formatting, frozen headers, AutoFilter, column widths, and print layout on all 6 sheets + register
    for (const ws of wb.worksheets) {
      expect(ws.getCell('A1').font?.bold).toBe(true);
      expect(String(ws.getCell('A3').value)).toContain('Generated (IST):');
      expect(ws.views[0]?.state).toBe('frozen');
      expect((ws.views[0] as { ySplit?: number })?.ySplit).toBeGreaterThan(4);
      expect(ws.autoFilter).toBeDefined();
      expect(ws.pageSetup.fitToPage).toBe(true);
      expect(ws.pageSetup.fitToWidth).toBe(1);
      for (let colIdx = 1; colIdx <= ws.columnCount; colIdx += 1) {
        expect(ws.getColumn(colIdx).width).toBeGreaterThanOrEqual(14);
      }
    }

    // Verify Escalation Report places user-friendly coverage notes in bottom Notes section, not top banner, with zero API paths
    const escalationSheet = wb.getWorksheet('Escalation Report')!;
    const topRowsText = [1, 2, 3, 4].map((r) => String(escalationSheet.getRow(r).getCell(1).value ?? '')).join(' ');
    expect(topRowsText).not.toContain('currently unavailable');
    expect(topRowsText).not.toContain('GET /admin/');

    let foundNotesHeader = false;
    let foundNotesBody = false;
    let foundKpiWithoutBlankContext = false;
    escalationSheet.eachRow((row) => {
      const c1 = String(row.getCell(1).value ?? '');
      expect(c1).not.toMatch(/\/admin\/support\//i);
      if (c1 === 'KPI Summary') {
        expect(row.getCell(3).value).toBeNull();
        foundKpiWithoutBlankContext = true;
      }
      if (c1 === 'Notes & Data Coverage Disclosures') foundNotesHeader = true;
      if (c1.includes('Some escalation details') && c1.includes('currently unavailable')) {
        foundNotesBody = true;
        expect(row.getCell(1).alignment?.wrapText).toBe(true);
      }
    });
    expect(foundKpiWithoutBlankContext).toBe(true);
    expect(foundNotesHeader).toBe(true);
    expect(foundNotesBody).toBe(true);

    // Verify Support Overview percentage & numeric formatting integrity
    const overviewSheet = wb.getWorksheet('Support Overview')!;
    const ySplit = (overviewSheet.views[0] as { ySplit: number }).ySplit;
    const firstDataRow = overviewSheet.getRow(ySplit + 1);
    expect(typeof firstDataRow.getCell(2).value).toBe('number');
    expect(firstDataRow.getCell(8).numFmt).toBe('0.0%');

    const sectionBuf = await generateSupportSectionExcelBuffer(bundle.resolutionReport, filters);
    const sectionWb = new ExcelJS.Workbook();
    await sectionWb.xlsx.load(sectionBuf.buffer as ArrayBuffer);
    expect(sectionWb.worksheets.map((ws) => ws.name)).toEqual([
      'Resolution Report',
      'Resolved Tickets Register',
    ]);
    const registerSheet = sectionWb.getWorksheet('Resolved Tickets Register')!;
    expect(registerSheet.views[0]?.state).toBe('frozen');
    expect(registerSheet.pageSetup.orientation).toBe('landscape');
    const regHeaderRow = (registerSheet.views[0] as { ySplit: number }).ySplit;
    expect(String(registerSheet.getRow(regHeaderRow + 1).getCell(5).value)).toMatch(/IST$/);
  });

  it('switches among all 5 selector reports and triggers Export Excel and Export All .xlsx downloads', async () => {
    const user = userEvent.setup();
    vi.spyOn(supportRepository, 'getAllTickets' as any).mockResolvedValue({
      items: SAMPLE_TICKETS,
      totalCount: SAMPLE_TICKETS.length,
    });

    const createObjectUrlSpy = vi.fn(() => 'blob:mock-xlsx');
    const revokeObjectUrlSpy = vi.fn();
    Object.defineProperty(window.URL, 'createObjectURL', { value: createObjectUrlSpy, configurable: true });
    Object.defineProperty(window.URL, 'revokeObjectURL', { value: revokeObjectUrlSpy, configurable: true });

    renderPortal('/support/reports');
    await screen.findByRole('heading', { name: /^Support Reports$/i }, { timeout: 8000 });

    const selectReportByName = async (optionName: RegExp) => {
      const trigger = screen.getByTestId('support-report-selector').parentElement?.querySelector('[role="combobox"]');
      expect(trigger).toBeTruthy();
      await user.click(trigger!);
      const listbox = await screen.findByRole('listbox', { name: /Select support report/i });
      await user.click(within(listbox).getByRole('option', { name: optionName }));
    };

    // Switch through Escalation Report, SLA Performance Report, and Support Activity Report via dropdown
    await selectReportByName(/^Escalation Report$/i);
    expect(await screen.findByRole('heading', { name: /^Escalation Report$/i })).toBeInTheDocument();
    expect(screen.queryByRole('heading', { name: /^Support Overview$/i })).not.toBeInTheDocument();
    expect(screen.getByText(/Some escalation details.*currently unavailable/i)).toBeInTheDocument();
    expect(screen.queryByText(/GET \/admin\//i)).not.toBeInTheDocument();

    // Prominent Export Excel button exports the selected Escalation Report
    await user.click(screen.getByTestId('export-selected-report-xlsx'));
    expect(await screen.findByText(/Exported SevaNest_Support_escalation_Report_/i)).toBeInTheDocument();
    expect(createObjectUrlSpy).toHaveBeenCalledTimes(1);

    await selectReportByName(/^SLA Performance Report$/i);
    expect(await screen.findByRole('heading', { name: /^SLA Performance Report$/i })).toBeInTheDocument();

    await selectReportByName(/^Support Activity Report$/i);
    expect(await screen.findByRole('heading', { name: /^Support Activity Report$/i })).toBeInTheDocument();
    expect(screen.getByText(/Some activity details.*currently unavailable/i)).toBeInTheDocument();
    expect(screen.queryByText(/audit\.view|\/admin\/audit-logs/i)).not.toBeInTheDocument();

    // Optional Export All action downloads consolidated workbook
    await user.click(screen.getByTestId('export-all-support-reports-xlsx'));
    expect(await screen.findByText(/Exported consolidated workbook/i)).toBeInTheDocument();
    expect(createObjectUrlSpy).toHaveBeenCalledTimes(2);
  });
});
