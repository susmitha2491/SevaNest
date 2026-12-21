import { beforeEach, describe, expect, it, vi } from 'vitest';
import { render, screen, waitFor } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { MemoryRouter } from 'react-router-dom';
import { Workbook } from 'exceljs';
import { useAuthStore } from '../core/auth/authStore';
import { PERMISSIONS } from '../core/rbac/permissions';
import { httpClient } from '../core/api/httpClient';
import { clearReportEnrichmentCache } from '../features/reports/data/reportDetailEnricher';
import { RealReportRepository, reportRepository } from '../features/reports/data/reportRepository';
import { ReportsDashboardPage } from '../features/reports/presentation/ReportsDashboardPage';

function renderReportsPage() {
  const client = new QueryClient({
    defaultOptions: {
      queries: { retry: false, gcTime: 0 },
      mutations: { retry: false },
    },
  });
  return render(
    <QueryClientProvider client={client}>
      <MemoryRouter initialEntries={['/reports']}>
        <ReportsDashboardPage />
      </MemoryRouter>
    </QueryClientProvider>
  );
}

function buildCustomerRecord(index: number, month: '10' | '11', dayOffset: number) {
  const day = String(((dayOffset % 28) + 1)).padStart(2, '0');
  const id = `cust-${month}-${String(index).padStart(3, '0')}`;
  return {
    id,
    userId: `usr-${month}-${String(index).padStart(3, '0')}`,
    name: `Customer ${month === '10' ? 'Oct' : 'Nov'} ${index}`,
    mobile: `+91 98***0${String(index).padStart(4, '0')}`,
    accountStatus: 'ACTIVE',
    verificationStatus: 'VERIFIED',
    createdAt: `2026-${month}-${day}T06:30:00.000Z`,
  };
}

describe('FR-RPT-001 Customer Registration Count Reconciliation & Multi-Page Retrieval', () => {
  beforeEach(() => {
    vi.restoreAllMocks();
    clearReportEnrichmentCache();
    useAuthStore.setState({
      user: {
        id: 'STAFF-SUPER-01',
        name: 'Super Administrator',
        email: 'sevanest@admin.in',
        role: 'SUPER_ADMIN',
        permissions: Object.values(PERMISSIONS),
      },
      accessToken: 'super-token',
      isAuthenticated: true,
      isInitialized: true,
      isRestoring: false,
      restorationError: null,
    });
  });

  it('retrieves all 52 customers (20 Oct + 32 Nov) across multiple pages without duplicates/missing IDs and exports all 52 rows to Excel', async () => {
    const repo = new RealReportRepository();
    const octCustomers = Array.from({ length: 20 }, (_, i) => buildCustomerRecord(i + 1, '10', i));
    // Include one record at 2026-10-31T20:00:00.000Z = 2026-11-01T01:30:00+05:30 (November in IST)
    const novCustomers = Array.from({ length: 32 }, (_, i) =>
      i === 0
        ? {
            id: 'cust-11-001',
            userId: 'usr-11-001',
            name: 'Customer Nov 1 (IST Boundary)',
            mobile: '+91 98***00001',
            accountStatus: 'ACTIVE',
            verificationStatus: 'VERIFIED',
            createdAt: '2026-10-31T20:00:00.000Z',
          }
        : buildCustomerRecord(i + 1, '11', i)
    );
    const all52 = [...octCustomers, ...novCustomers];
    const requestedCustomerPages: Array<{ page?: number; createdFrom?: string; createdTo?: string }> = [];

    const getSpy = vi.spyOn(httpClient, 'get').mockImplementation(async (url, config) => {
      const params = (config as { params?: Record<string, unknown> } | undefined)?.params;
      if (url === '/admin/reports/new-customers') {
        return {
          data: {
            report: 'new-customers',
            definition: 'Customer accounts created per day/week/month.',
            notes: ['Counts accounts, not completed profiles.'],
            from: '2026-10-01',
            to: '2026-11-30',
            data: {
              interval: 'month',
              total: 52,
              series: [
                { period: '2026-10-01', count: 20 },
                { period: '2026-11-01', count: 32 },
              ],
            },
          },
        } as never;
      }

      if (url === '/admin/customers') {
        const page = Number(params?.page || 1);
        requestedCustomerPages.push({
          page,
          createdFrom: params?.createdFrom ? String(params.createdFrom) : undefined,
          createdTo: params?.createdTo ? String(params.createdTo) : undefined,
        });
        // Simulate server page limit = 20 across 3 pages + overlapping boundary item to verify deduplication
        const pageData =
          page === 1
            ? all52.slice(0, 20)
            : page === 2
            ? [all52[19], ...all52.slice(20, 40)]
            : all52.slice(40, 52);
        return {
          data: {
            data: pageData,
            meta: { page, limit: 20, total: 52 },
          },
        } as never;
      }

      if (url.startsWith('/admin/customers/')) {
        const id = decodeURIComponent(url.replace('/admin/customers/', ''));
        const found = all52.find((c) => c.id === id);
        return {
          data: {
            data: found
              ? { ...found, mobile: '+919876543210', addresses: [{ area: 'Madhapur', city: 'Hyderabad', isDefault: true }] }
              : null,
          },
        } as never;
      }

      return { data: { data: [] } } as never;
    });

    const report = await repo.getReportById('new-customers', {
      from: '2026-10-01',
      to: '2026-11-30',
      interval: 'month',
      includeDetailedRecords: true,
    });

    expect(report).not.toBeNull();
    expect(report?.metricsSummary.find((m) => m.label === 'Total New Customers')?.value).toBe(52);
    expect(report?.previewRows).toEqual([
      { 'Reporting Period': '2026-10-01', 'New Customer Accounts': 20, 'Share of Total %': '38.5%' },
      { 'Reporting Period': '2026-11-01', 'New Customer Accounts': 32, 'Share of Total %': '61.5%' },
    ]);

    // Verify all 3 pages were fetched with matching date bounds
    expect(requestedCustomerPages).toEqual([
      { page: 1, createdFrom: '2026-10-01', createdTo: '2026-11-30' },
      { page: 2, createdFrom: '2026-10-01', createdTo: '2026-11-30' },
      { page: 3, createdFrom: '2026-10-01', createdTo: '2026-11-30' },
    ]);

    const detailRows = report?.detailDataset?.rows || [];
    expect(detailRows).toHaveLength(52);
    expect(report?.detailDataset?.missingFieldsNote).toBeUndefined();

    // Verify 0 duplicate or missing customer IDs
    const exportedIds = detailRows.map((r) => String(r['Customer ID']));
    expect(new Set(exportedIds).size).toBe(52);
    for (const c of all52) {
      expect(exportedIds).toContain(c.id);
    }

    // Verify exact monthly split (Oct: 20, Nov: 32) in IST
    const octDetailCount = detailRows.filter((r) => String(r['Registration Date']).includes('Oct 2026')).length;
    const novDetailCount = detailRows.filter((r) => String(r['Registration Date']).includes('Nov 2026')).length;
    expect(octDetailCount).toBe(20);
    expect(novDetailCount).toBe(32);

    // Verify Excel export includes all 52 detailed rows and both summary period rows
    const xlsx = await repo.generateExport('new-customers', 'XLSX', {
      from: '2026-10-01',
      to: '2026-11-30',
      interval: 'month',
      includeDetailedRecords: true,
    });
    expect(xlsx.rowCount).toBe(54); // 2 monthly summary rows + 52 detailed customer rows

    const verifyWb = new Workbook();
    const buf = xlsx.xlsxBuffer!;
    const arrayBuf = buf instanceof Uint8Array
      ? (buf.buffer.slice(buf.byteOffset, buf.byteOffset + buf.byteLength) as ArrayBuffer)
      : buf;
    await verifyWb.xlsx.load(arrayBuf);
    const detailWs = verifyWb.getWorksheet('Customer Registrations');
    expect(detailWs).toBeDefined();

    const excelCustomerIds = new Set<string>();
    detailWs?.eachRow((row) => {
      const val = String(row.getCell(1).value || '');
      if (val.startsWith('cust-')) excelCustomerIds.add(val);
    });
    expect(excelCustomerIds.size).toBe(52);

    getSpy.mockRestore();
  });

  it('communicates backend OTP-account vs completed-profile gap clearly in UI and Excel when telemetry (52) differs from directory (50) without fabricating records', async () => {
    const user = userEvent.setup();
    const repo = new RealReportRepository();
    vi.spyOn(reportRepository, 'getReports').mockImplementation((cat, s) => repo.getReports(cat, s));
    vi.spyOn(reportRepository, 'getReportById').mockImplementation((id, c) => repo.getReportById(id, c));
    const octProfiles = Array.from({ length: 18 }, (_, i) => buildCustomerRecord(i + 1, '10', i));
    const novProfiles = Array.from({ length: 32 }, (_, i) => buildCustomerRecord(i + 1, '11', i));
    const all50 = [...octProfiles, ...novProfiles];

    const getSpy = vi.spyOn(httpClient, 'get').mockImplementation(async (url, config) => {
      const params = (config as { params?: Record<string, unknown> } | undefined)?.params;
      if (url === '/admin/reports') {
        return {
          data: {
            data: [
              {
                report: 'new-customers',
                requirement: 'FR-RPT-001',
                definition: 'Customer accounts created per day/week/month (a customer registers when the first OTP login creates the account).',
                notes: ['Counts accounts, not completed profiles.', 'Counts only what is recorded; nothing is estimated or back-filled.'],
              },
            ],
          },
        } as never;
      }

      if (url === '/admin/reports/new-customers') {
        return {
          data: {
            report: 'new-customers',
            definition: 'Customer accounts created per day/week/month (a customer registers when the first OTP login creates the account).',
            notes: ['Counts accounts, not completed profiles.', 'Counts only what is recorded; nothing is estimated or back-filled.'],
            from: '2026-10-01',
            to: '2026-11-30',
            data: {
              interval: 'month',
              total: 52,
              series: [
                { period: '2026-10-01', count: 20 },
                { period: '2026-11-01', count: 32 },
              ],
            },
          },
        } as never;
      }

      if (url === '/admin/customers') {
        const page = Number(params?.page || 1);
        const pageData = page === 1 ? all50.slice(0, 25) : all50.slice(25, 50);
        return {
          data: {
            data: pageData,
            meta: { page, limit: 25, total: 50 },
          },
        } as never;
      }

      if (url.startsWith('/admin/customers/')) {
        const id = decodeURIComponent(url.replace('/admin/customers/', ''));
        const found = all50.find((c) => c.id === id);
        return {
          data: {
            data: found
              ? { ...found, mobile: '+919876543210', addresses: [] }
              : null,
          },
        } as never;
      }

      return { data: { data: [] } } as never;
    });

    renderReportsPage();
    await user.click(await screen.findByTestId('view-report-new-customers'));

    await waitFor(() => {
      expect(screen.getByText(/Customer Registrations \(50 Records\)/i)).toBeInTheDocument();
    });

    expect(
      screen.getByText(/50 directory records for 52 reported customer accounts \(2 not present in directory results\)/i)
    ).toBeInTheDocument();

    const notice = screen.getByTestId('report-detail-discrepancy-notice');
    expect(notice).toHaveTextContent(
      'Report telemetry counts 52 customer accounts in this period, while the customer directory returned 50 records (2 accounts not returned by the directory endpoint for this date filter).'
    );

    // Export Excel and verify it contains exactly the 50 real rows plus the explanatory note
    const xlsx = await repo.generateExport('new-customers', 'XLSX', {
      from: '2026-10-01',
      to: '2026-11-30',
      interval: 'month',
      includeDetailedRecords: true,
    });
    expect(xlsx.rowCount).toBe(52); // 2 monthly summary rows + 50 real customer profile rows

    const verifyWb = new Workbook();
    const buf = xlsx.xlsxBuffer!;
    const arrayBuf = buf instanceof Uint8Array
      ? (buf.buffer.slice(buf.byteOffset, buf.byteOffset + buf.byteLength) as ArrayBuffer)
      : buf;
    await verifyWb.xlsx.load(arrayBuf);
    const detailWs = verifyWb.getWorksheet('Customer Registrations');
    expect(String(detailWs?.getRow(3).getCell(1).value || '')).toContain(
      'Report telemetry counts 52 customer accounts in this period, while the customer directory returned 50 records'
    );

    getSpy.mockRestore();
  });

  it('reconciles all 52 customer accounts (20 Oct + 32 Nov) via /admin/users(CUSTOMER) + /admin/customers including account-only records and shifted profile timestamps', async () => {
    const repo = new RealReportRepository();
    const octUsers = Array.from({ length: 20 }, (_, i) => ({
      id: `usr-10-${String(i + 1).padStart(3, '0')}`,
      type: 'CUSTOMER',
      status: 'ACTIVE',
      mobile: `+919800001${String(i + 1).padStart(3, '0')}`,
      createdAt: `2026-10-${String((i % 28) + 1).padStart(2, '0')}T06:30:00.000Z`,
    }));
    const novUsers = Array.from({ length: 32 }, (_, i) => ({
      id: `usr-11-${String(i + 1).padStart(3, '0')}`,
      type: 'CUSTOMER',
      status: 'ACTIVE',
      mobile: `+919800002${String(i + 1).padStart(3, '0')}`,
      createdAt: `2026-11-${String((i % 28) + 1).padStart(2, '0')}T06:30:00.000Z`,
    }));
    const all52Users = [...octUsers, ...novUsers];

    // 49 profiles inside Oct-Nov date filter, 1 Nov user whose profile.createdAt is in December (outside createdTo),
    // and 2 Oct users absent from /admin/customers (matching the 50 vs 52 discrepancy before user reconciliation)
    const profilesInRange = [
      ...octUsers.slice(0, 18).map((u, i) => ({
        id: `cust-10-${String(i + 1).padStart(3, '0')}`,
        userId: u.id,
        name: `Customer Oct ${i + 1}`,
        mobile: u.mobile,
        accountStatus: 'ACTIVE',
        verificationStatus: 'VERIFIED',
        createdAt: u.createdAt,
      })),
      ...novUsers.slice(0, 31).map((u, i) => ({
        id: `cust-11-${String(i + 1).padStart(3, '0')}`,
        userId: u.id,
        name: `Customer Nov ${i + 1}`,
        mobile: u.mobile,
        accountStatus: 'ACTIVE',
        verificationStatus: 'VERIFIED',
        createdAt: u.createdAt,
      })),
    ];
    const shiftedNovProfile = {
      id: 'cust-11-032',
      userId: novUsers[31].id,
      name: 'Shifted Profile Customer',
      mobile: novUsers[31].mobile,
      accountStatus: 'ACTIVE',
      verificationStatus: 'PENDING',
      createdAt: '2026-12-05T08:00:00.000Z',
    };
    const all50Profiles = [...profilesInRange, shiftedNovProfile];

    const getSpy = vi.spyOn(httpClient, 'get').mockImplementation(async (url, config) => {
      const params = (config as { params?: Record<string, unknown> } | undefined)?.params;
      if (url === '/admin/reports/new-customers') {
        return {
          data: {
            report: 'new-customers',
            from: '2026-10-01',
            to: '2026-11-30',
            data: {
              interval: 'month',
              total: 52,
              series: [
                { period: '2026-10-01', count: 20 },
                { period: '2026-11-01', count: 32 },
              ],
            },
          },
        } as never;
      }

      if (url === '/admin/users') {
        const page = Number(params?.page || 1);
        const pageData = page === 1 ? all52Users.slice(0, 30) : all52Users.slice(30, 52);
        return {
          data: {
            data: pageData,
            meta: { page, limit: 30, total: 52 },
          },
        } as never;
      }

      if (url === '/admin/customers') {
        const hasDateFilter = Boolean(params?.createdFrom || params?.createdTo);
        const source = hasDateFilter ? profilesInRange : all50Profiles;
        const page = Number(params?.page || 1);
        const pageData = page === 1 ? source.slice(0, 30) : source.slice(30);
        return {
          data: {
            data: pageData,
            meta: { page, limit: 30, total: source.length },
          },
        } as never;
      }

      if (url.startsWith('/admin/customers/')) {
        const id = decodeURIComponent(url.replace('/admin/customers/', ''));
        const found = all50Profiles.find((c) => c.id === id);
        return {
          data: {
            data: found ? { ...found, addresses: [] } : null,
          },
        } as never;
      }

      return { data: { data: [] } } as never;
    });

    const report = await repo.getReportById('new-customers', {
      from: '2026-10-01',
      to: '2026-11-30',
      interval: 'month',
      includeDetailedRecords: true,
    });

    const rows = report?.detailDataset?.rows || [];
    expect(rows).toHaveLength(52);
    expect(report?.detailDataset?.missingFieldsNote).toBeUndefined();
    expect(report?.detailDataset?.subtitle).toContain('2 accounts without directory profile');

    // Confirm shifted profile recovered with user registration date in Nov 2026
    const shiftedRow = rows.find((r) => r['Customer ID'] === 'cust-11-032');
    expect(shiftedRow?.['Customer Name']).toBe('Shifted Profile Customer');
    expect(String(shiftedRow?.['Registration Date'])).toContain('Nov 2026');

    // Confirm account-only rows included with real user IDs, mobiles, and Oct 2026 dates
    const accountOnlyRows = rows.filter((r) => r['Customer Name'] === 'Profile Not Created');
    expect(accountOnlyRows).toHaveLength(2);
    expect(rows.filter((r) => String(r['Registration Date']).includes('Oct 2026'))).toHaveLength(20);
    expect(rows.filter((r) => String(r['Registration Date']).includes('Nov 2026'))).toHaveLength(32);

    // Excel export reconciles 2 summary + 52 customer rows = 54
    const xlsx = await repo.generateExport('new-customers', 'XLSX', {
      from: '2026-10-01',
      to: '2026-11-30',
      interval: 'month',
      includeDetailedRecords: true,
    });
    expect(xlsx.rowCount).toBe(54);

    getSpy.mockRestore();
  });
});
