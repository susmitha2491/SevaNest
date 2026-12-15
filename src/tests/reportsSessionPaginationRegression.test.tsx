import React from 'react';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { render, screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { MemoryRouter, Route, Routes } from 'react-router-dom';
import * as XLSX from 'xlsx';
import { AppShell } from '../app/layouts/AppShell';
import { useAuthStore } from '../core/auth/authStore';
import { resetRefreshCoordinator } from '../core/auth/tokenRefreshCoordinator';
import { PERMISSIONS } from '../core/rbac/permissions';
import { httpClient } from '../core/api/httpClient';
import { ReportsDashboardPage } from '../features/reports/presentation/ReportsDashboardPage';
import { clearReportEnrichmentCache } from '../features/reports/data/reportDetailEnricher';
import { RealReportRepository, reportRepository } from '../features/reports/data/reportRepository';
import { RatingsReviewsPage } from '../features/ratings/presentation/RatingsReviewsPage';
import { RealRatingRepository, ratingRepository } from '../features/ratings/data/ratingRepository';

function renderWithQuery(ui: React.ReactElement, initialEntries = ['/reports']) {
  const client = new QueryClient({
    defaultOptions: {
      queries: { retry: false, gcTime: 0 },
      mutations: { retry: false },
    },
  });
  return render(
    <QueryClientProvider client={client}>
      <MemoryRouter initialEntries={initialEntries}>{ui}</MemoryRouter>
    </QueryClientProvider>
  );
}

describe('Bugs 47-50 Regression Suite: Reports, Session Persistence & Pagination', () => {
  beforeEach(() => {
    vi.restoreAllMocks();
    clearReportEnrichmentCache();
    resetRefreshCoordinator();
    useAuthStore.setState({
      user: {
        id: '01a11eec-ff90-73c8-972a-b88e3151ada0',
        name: 'Super Administrator',
        email: 'sevanest@admin.in',
        role: 'SUPER_ADMIN',
        permissions: ['*'],
      },
      accessToken: 'super-access-token',
      refreshToken: 'super-refresh-token',
      isAuthenticated: true,
      isInitialized: true,
      isRestoring: false,
      restorationError: null,
    });
  });

  it('Bug 47: reconciles FR-RPT-010 (19 paid vs 5 FAILED/PAYMENT_FAILED excluded) across UI pagination and Excel/CSV exports', async () => {
    const user = userEvent.setup();
    const repo = new RealReportRepository();

    vi.spyOn(httpClient, 'get').mockImplementation(async (url) => {
      if (url === '/admin/reports') {
        return {
          data: {
            data: [
              { report: 'payment-collections', requirement: 'FR-RPT-010', definition: 'Payments paid in period.' },
            ],
          },
        } as never;
      }
      if (url === '/admin/reports/payment-collections') {
        return {
          data: {
            report: 'payment-collections',
            from: '2026-10-01',
            to: '2026-12-15',
            data: {
              interval: 'month',
              totalsByFeeType: [
                { feeCode: 'BOOKING_FEE', currency: 'INR', payments: 19, grossMinor: 769600, refundedMinor: 59800 },
              ],
              series: [
                { period: '2026-10-01', feeCode: 'BOOKING_FEE', currency: 'INR', payments: 7, grossMinor: 350000, refundedMinor: 0 },
                { period: '2026-11-01', feeCode: 'BOOKING_FEE', currency: 'INR', payments: 9, grossMinor: 404900, refundedMinor: 54900 },
                { period: '2026-12-01', feeCode: 'BOOKING_FEE', currency: 'INR', payments: 3, grossMinor: 14700, refundedMinor: 4900 },
              ],
            },
          },
        } as never;
      }
      if (url === '/admin/payments') {
        const succeeded = Array.from({ length: 10 }, (_, i) => ({
          id: `PAY-OK-${i + 1}`,
          bookingId: `BK-OK-${i + 1}`,
          feeCode: 'BOOKING_FEE',
          amountMinor: 50000,
          status: 'SUCCEEDED',
          paidAt: '2026-10-09T04:42:24.245Z',
          createdAt: '2026-10-09T04:42:23.286Z',
        }));
        const refunded = Array.from({ length: 3 }, (_, i) => ({
          id: `PAY-REF-${i + 1}`,
          bookingId: `BK-REF-${i + 1}`,
          feeCode: 'BOOKING_FEE',
          amountMinor: 4900,
          status: 'REFUNDED',
          paidAt: '2026-11-12T04:54:24.997Z',
          refundedAt: '2026-11-12T06:00:00.000Z',
          createdAt: '2026-11-12T04:53:31.190Z',
        }));
        const refundPending = Array.from({ length: 6 }, (_, i) => ({
          id: `PAY-RP-${i + 1}`,
          bookingId: `BK-RP-${i + 1}`,
          feeCode: 'BOOKING_FEE',
          amountMinor: 50000,
          status: 'REFUND_PENDING',
          paidAt: '2026-11-06T10:07:11.565Z',
          createdAt: '2026-11-06T10:06:37.617Z',
        }));
        const failed = [
          ...Array.from({ length: 4 }, (_, i) => ({
            id: `PAY-FAIL-${i + 1}`,
            bookingId: `BK-F-${i + 1}`,
            feeCode: 'BOOKING_FEE',
            amountMinor: 50000,
            status: 'FAILED',
            paidAt: null,
            createdAt: '2026-11-12T05:14:09.939Z',
          })),
          {
            id: 'PAY-PFAIL-5',
            bookingId: 'BK-PF-5',
            feeCode: 'BOOKING_FEE',
            amountMinor: 4900,
            status: 'PAYMENT_FAILED',
            paidAt: null,
            createdAt: '2026-12-04T04:22:40.897Z',
          },
        ];
        return {
          data: {
            data: [...succeeded, ...refunded, ...refundPending, ...failed],
            meta: { page: 1, limit: 100, total: 24 },
          },
        } as never;
      }
      return { data: { data: [], meta: { page: 1, limit: 100, total: 0 } } } as never;
    });

    vi.spyOn(reportRepository, 'getReports').mockImplementation((c, s) => repo.getReports(c, s));
    vi.spyOn(reportRepository, 'getReportById').mockImplementation((id, c) => repo.getReportById(id, c));
    vi.spyOn(reportRepository, 'generateExport').mockImplementation((id, f, c) => repo.generateExport(id, f, c));

    renderWithQuery(<ReportsDashboardPage />);

    await user.click(await screen.findByTestId('view-report-payment-collections'));

    expect(await screen.findByText('Payment Transactions (19 Records)')).toBeInTheDocument();
    expect(screen.getByText(/19 paid\/settled transactions \(5 failed or unpaid attempts excluded to match report totals\)/i)).toBeInTheDocument();
    expect(screen.getByText('₹7,696.00')).toBeInTheDocument();
    expect(screen.getByText('₹598.00')).toBeInTheDocument();
    expect(screen.queryByText('PAY-FAIL-1')).not.toBeInTheDocument();
    expect(screen.queryByText('PAY-PFAIL-5')).not.toBeInTheDocument();

    // Detail table paginates 19 records across 2 pages (10 + 9)
    const detailPagination = screen.getByTestId('report-detail-pagination');
    expect(within(detailPagination).getByText(/Showing 1–10 of 19 records/i)).toBeInTheDocument();
    expect(within(detailPagination).getByText('Page 1 of 2')).toBeInTheDocument();

    await user.click(within(detailPagination).getByRole('button', { name: /Next page/i }));
    expect(within(detailPagination).getByText(/Showing 11–19 of 19 records/i)).toBeInTheDocument();
    expect(within(detailPagination).getByText('Page 2 of 2')).toBeInTheDocument();
    expect(await screen.findByText('PAY-RP-6')).toBeInTheDocument();

    // Verify Excel and CSV exports preserve the exact 19 paid detail rows
    const xlsxRes = await repo.generateExport('payment-collections', 'XLSX', {
      from: '2026-10-01',
      to: '2026-12-15',
      includeDetailedRecords: true,
    });
    const wb = XLSX.read(xlsxRes.xlsxBuffer, { type: 'buffer' });
    const payCsv = XLSX.utils.sheet_to_csv(wb.Sheets['Payment Transactions']);
    expect(payCsv).toContain('PAY-OK-1');
    expect(payCsv).toContain('PAY-RP-6');
    expect(payCsv).not.toContain('PAY-FAIL-1');
    expect(payCsv).not.toContain('PAY-PFAIL-5');
  });

  it('Bug 48: preserves Super Admin role & Verification/Audit Trail nav across BroadcastChannel interference during restoration or active report view', async () => {
    const posted: Array<(event: { data?: unknown }) => void> = [];
    class MockBroadcastChannel {
      onmessage?: (event: { data?: unknown }) => void;
      constructor() {
        posted.push((evt) => this.onmessage?.(evt));
      }
      postMessage() {}
    }
    vi.stubGlobal('BroadcastChannel', MockBroadcastChannel);
    vi.resetModules();

    const { useAuthStore: freshStore } = await import('../core/auth/authStore');
    await import('../core/auth/tokenRefreshCoordinator');

    // Simulate unauthenticated/restoring Super Admin tab receiving Operations Admin REFRESH_SUCCESS
    freshStore.setState({
      user: null,
      accessToken: null,
      refreshToken: 'super-refresh',
      isAuthenticated: false,
      isInitialized: false,
      isRestoring: true,
    });

    for (const listener of posted) {
      listener({
        data: {
          type: 'REFRESH_SUCCESS',
          accessToken: 'ops-tab-token',
          refreshToken: 'ops-tab-refresh',
          user: {
            id: '01a12fa2-413e-7741-96e1-1047692e8527',
            name: 'Operations Manager',
            email: 'operations.manager@sevanest.example.com',
            role: 'OPERATIONS_ADMIN',
            permissions: [PERMISSIONS.REPORTS_VIEW],
          },
        },
      });
    }

    // Must NOT have adopted the Operations Admin persona from the other tab
    expect(freshStore.getState().isAuthenticated).toBe(false);
    expect(freshStore.getState().user).toBeNull();

    // Now sign in as Super Admin and navigate FR-RPT-001 -> Back to Reports
    vi.unstubAllGlobals();
    useAuthStore.getState().setSession(
      {
        id: '01a11eec-ff90-73c8-972a-b88e3151ada0',
        name: 'Super Administrator',
        email: 'sevanest@admin.in',
        role: 'SUPER_ADMIN',
        permissions: ['*'],
      },
      'super-access',
      'super-refresh'
    );

    const user = userEvent.setup();
    vi.spyOn(reportRepository, 'getReports').mockResolvedValue([
      {
        id: 'new-customers',
        requirement: 'FR-RPT-001',
        name: 'New Customer Acquisition by Period & Locality',
        category: 'Growth',
        description: 'Customer accounts created per day/week/month.',
        cadence: 'Periodic',
        metricsSummary: [{ label: 'Total New Customers', value: 2 }],
        previewColumns: ['Period', 'New Customers'],
        previewRows: [{ Period: '2026-10', 'New Customers': 2 }],
        supportedFilters: { dateRange: true, interval: true, minRatings: false },
      },
    ]);
    vi.spyOn(reportRepository, 'getReportById').mockResolvedValue({
      id: 'new-customers',
      requirement: 'FR-RPT-001',
      name: 'New Customer Acquisition by Period & Locality',
      category: 'Growth',
      description: 'Customer accounts created per day/week/month.',
      cadence: 'Periodic',
      metricsSummary: [{ label: 'Total New Customers', value: 2 }],
      previewColumns: ['Period', 'New Customers'],
      previewRows: [{ Period: '2026-10', 'New Customers': 2 }],
      supportedFilters: { dateRange: true, interval: true, minRatings: false },
      detailDataset: {
        title: 'Customer Registrations',
        subtitle: 'Customer Directory',
        columns: ['Customer ID', 'Customer Name'],
        rows: [{ 'Customer ID': 'CUST-1', 'Customer Name': 'Priya Nair' }],
      },
    });

    render(
      <QueryClientProvider
        client={new QueryClient({ defaultOptions: { queries: { retry: false, gcTime: 0 } } })}
      >
        <MemoryRouter initialEntries={['/reports']}>
          <Routes>
            <Route path="/" element={<AppShell />}>
              <Route path="reports" element={<ReportsDashboardPage />} />
            </Route>
          </Routes>
        </MemoryRouter>
      </QueryClientProvider>
    );

    await user.click(await screen.findByTestId('view-report-new-customers'));
    expect(await screen.findByText('Priya Nair')).toBeInTheDocument();
    await user.click(screen.getByRole('button', { name: /Back to Reports/i }));

    expect(await screen.findByTestId('view-report-new-customers')).toBeInTheDocument();
    expect(screen.getByTestId('header-user-role')).toHaveTextContent('Super Admin');
    expect(screen.getByRole('link', { name: /Verification/i })).toBeInTheDocument();
    expect(screen.getByRole('link', { name: /Audit Trail/i })).toBeInTheDocument();
  });

  it('Bug 49: paginates Customer Registrations (68 records) with Previous/Next controls and filter reset', async () => {
    const user = userEvent.setup();
    const customerRows = Array.from({ length: 68 }, (_, i) => ({
      'Customer ID': `CUST-${String(i + 1).padStart(2, '0')}`,
      'Customer Name': `Customer ${i + 1}`,
      Locality: i === 24 ? 'Madhapur, Hyderabad' : 'HITEC City, Hyderabad',
    }));

    vi.spyOn(reportRepository, 'getReports').mockResolvedValue([
      {
        id: 'new-customers',
        requirement: 'FR-RPT-001',
        name: 'New Customer Acquisition by Period & Locality',
        category: 'Growth',
        description: 'Customer accounts created per day/week/month.',
        cadence: 'Periodic',
        metricsSummary: [{ label: 'Total New Customers', value: 68 }],
        previewColumns: ['Period', 'New Customers'],
        previewRows: [{ Period: '2026-10', 'New Customers': 68 }],
        supportedFilters: { dateRange: true, interval: true, minRatings: false },
      },
    ]);
    vi.spyOn(reportRepository, 'getReportById').mockResolvedValue({
      id: 'new-customers',
      requirement: 'FR-RPT-001',
      name: 'New Customer Acquisition by Period & Locality',
      category: 'Growth',
      description: 'Customer accounts created per day/week/month.',
      cadence: 'Periodic',
      metricsSummary: [{ label: 'Total New Customers', value: 68 }],
      previewColumns: ['Period', 'New Customers'],
      previewRows: [{ Period: '2026-10', 'New Customers': 68 }],
      supportedFilters: { dateRange: true, interval: true, minRatings: false },
      detailDataset: {
        title: 'Customer Registrations',
        subtitle: 'Customer Directory',
        columns: ['Customer ID', 'Customer Name', 'Locality'],
        rows: customerRows,
      },
    });

    renderWithQuery(<ReportsDashboardPage />);
    await user.click(await screen.findByTestId('view-report-new-customers'));

    expect(await screen.findByText('Customer Registrations (68 Records)')).toBeInTheDocument();
    const pagination = screen.getByTestId('report-detail-pagination');
    const prevBtn = within(pagination).getByRole('button', { name: /Previous page/i });
    const nextBtn = within(pagination).getByRole('button', { name: /Next page/i });

    expect(prevBtn).toBeDisabled();
    expect(nextBtn).toBeEnabled();
    expect(within(pagination).getByText('Page 1 of 7')).toBeInTheDocument();
    expect(within(pagination).getByText(/Showing 1–10 of 68 records/i)).toBeInTheDocument();
    expect(screen.getByText('Customer 1')).toBeInTheDocument();
    expect(screen.queryByText('Customer 11')).not.toBeInTheDocument();

    // Advance to page 2
    await user.click(nextBtn);
    expect(within(pagination).getByText('Page 2 of 7')).toBeInTheDocument();
    expect(within(pagination).getByText(/Showing 11–20 of 68 records/i)).toBeInTheDocument();
    expect(screen.getByText('Customer 11')).toBeInTheDocument();
    expect(screen.queryByText('Customer 1')).not.toBeInTheDocument();
    expect(prevBtn).toBeEnabled();

    // Searching filters across all 68 records and resets page to 1
    const searchBox = screen.getByRole('textbox', { name: 'Filter Customer Registrations' });
    await user.type(searchBox, 'Madhapur');
    expect(within(pagination).getByText('Page 1 of 1')).toBeInTheDocument();
    expect(within(pagination).getByText(/Showing 1–1 of 1 record/i)).toBeInTheDocument();
    expect(screen.getByText('Customer 25')).toBeInTheDocument();
    expect(prevBtn).toBeDisabled();
    expect(nextBtn).toBeDisabled();
  });

  it('Bug 50: renders Previous/Next pagination controls on RatingsReviewsPage across multi-page and single-page datasets', async () => {
    const user = userEvent.setup();
    const repo = new RealRatingRepository();

    const allRatings = Array.from({ length: 23 }, (_, i) => ({
      id: `RAT-${String(i + 1).padStart(2, '0')}`,
      bookingId: `01a11111-0000-7000-8000-0000000000${String(i + 1).padStart(2, '0')}`,
      workerId: `WRK-${i + 1}`,
      workerName: `Worker ${i + 1}`,
      customerUserId: `CUST-${i + 1}`,
      customerName: `Customer ${i + 1}`,
      score: 5,
      review: `Great service #${i + 1}`,
      tags: ['PUNCTUAL'],
      status: 'VISIBLE',
      createdAt: '2026-12-10T10:00:00.000Z',
    }));

    vi.spyOn(httpClient, 'get').mockImplementation(async (url, config) => {
      const params = (config?.params || {}) as { page?: number; limit?: number };
      if (url === '/admin/ratings') {
        const page = Number(params.page || 1);
        const limit = Number(params.limit || 10);
        const slice = allRatings.slice((page - 1) * limit, page * limit);
        return {
          data: {
            data: slice,
            meta: { page, limit, total: allRatings.length },
          },
        } as never;
      }
      if (url === '/admin/workers') {
        return { data: { data: [{ id: 'WRK-1', name: 'Worker 1' }], meta: { page: 1, limit: 100, total: 1 } } } as never;
      }
      if (url === '/admin/customers') {
        return { data: { data: [{ id: 'CUST-1', name: 'Customer 1' }], meta: { page: 1, limit: 100, total: 1 } } } as never;
      }
      if (url === '/admin/rating-tags') {
        return { data: [{ code: 'PUNCTUAL', label: 'Punctual' }] } as never;
      }
      return { data: { data: [] } } as never;
    });

    vi.spyOn(ratingRepository, 'getRatings').mockImplementation((f) => repo.getRatings(f));
    vi.spyOn(
      ratingRepository as Required<typeof ratingRepository>,
      'getRatingTags'
    ).mockImplementation(() => repo.getRatingTags());

    const { unmount } = renderWithQuery(<RatingsReviewsPage />, ['/ratings']);

    expect(await screen.findByText('Worker 1')).toBeInTheDocument();
    const pagination = await screen.findByTestId('ratings-pagination');
    const prevBtn = within(pagination).getByRole('button', { name: /Previous page/i });
    const nextBtn = within(pagination).getByRole('button', { name: /Next page/i });

    expect(prevBtn).toBeDisabled();
    expect(nextBtn).toBeEnabled();
    expect(within(pagination).getByText('Page 1 of 3')).toBeInTheDocument();
    expect(within(pagination).getByText(/Showing 1–10 of 23 ratings/i)).toBeInTheDocument();

    // Navigate to page 2 and verify backend page=2 records appear without duplicates
    await user.click(nextBtn);
    await waitFor(() => {
      expect(within(pagination).getByText('Page 2 of 3')).toBeInTheDocument();
    });
    expect(screen.getByText('Worker 11')).toBeInTheDocument();
    expect(screen.queryByText('Worker 1')).not.toBeInTheDocument();
    expect(prevBtn).toBeEnabled();

    // Advance to final page (page 3) and confirm Next is disabled
    await user.click(nextBtn);
    await waitFor(() => {
      expect(within(pagination).getByText('Page 3 of 3')).toBeInTheDocument();
    });
    expect(within(pagination).getByText(/Showing 21–23 of 23 ratings/i)).toBeInTheDocument();
    expect(screen.getByText('Worker 23')).toBeInTheDocument();
    expect(nextBtn).toBeDisabled();

    unmount();

    // Single-page dataset (e.g., 5 total live reviews) keeps Previous/Next visibly rendered and disabled
    vi.spyOn(ratingRepository, 'getRatings').mockResolvedValueOnce({
      items: allRatings.slice(0, 5),
      total: 5,
      page: 1,
      limit: 10,
      totalPages: 1,
      overview: {
        total: 5,
        visible: 5,
        hidden: 0,
        averageScore: 5,
        isCompleteDataset: true,
        distribution: [{ score: 5, count: 5 }],
      },
    });

    renderWithQuery(<RatingsReviewsPage />, ['/ratings']);
    const singlePagination = await screen.findByTestId('ratings-pagination');
    expect(within(singlePagination).getByText('Page 1 of 1')).toBeInTheDocument();
    expect(within(singlePagination).getByRole('button', { name: /Previous page/i })).toBeDisabled();
    expect(within(singlePagination).getByRole('button', { name: /Next page/i })).toBeDisabled();
  });
});
