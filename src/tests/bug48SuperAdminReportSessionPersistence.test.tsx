import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { render, screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { MemoryRouter, Route, Routes } from 'react-router-dom';
import { AppShell } from '../app/layouts/AppShell';
import { useAuthStore } from '../core/auth/authStore';
import { resetRefreshCoordinator, requestTokenRefresh } from '../core/auth/tokenRefreshCoordinator';
import { resetSessionRestorationState, restoreSession } from '../core/auth/sessionRestoration';
import { clearStoredRefreshToken, getStoredRefreshToken, setStoredRefreshToken } from '../core/auth/tokenStorage';
import { PERMISSIONS } from '../core/rbac/permissions';
import { httpClient } from '../core/api/httpClient';
import {
  mapBackendUserToAdminUser,
  RealAuthRepository,
  authRepository,
} from '../features/auth/data/authRepository';
import { ReportsDashboardPage } from '../features/reports/presentation/ReportsDashboardPage';
import { clearReportEnrichmentCache } from '../features/reports/data/reportDetailEnricher';
import { reportRepository } from '../features/reports/data/reportRepository';
import type { AdminRole } from '../core/auth/authTypes';

const SUPER_ADMIN_ID = '01a11eec-ff90-73c8-972a-b88e3151ada0';
const OPS_ADMIN_ID = '01a12fa2-413e-7741-96e1-1047692e8527';

function renderReportsShell(initialEntries = ['/reports']) {
  const client = new QueryClient({
    defaultOptions: {
      queries: { retry: false, gcTime: 0 },
      mutations: { retry: false },
    },
  });

  return render(
    <QueryClientProvider client={client}>
      <MemoryRouter initialEntries={initialEntries}>
        <Routes>
          <Route path="/" element={<AppShell />}>
            <Route path="reports" element={<ReportsDashboardPage />} />
            <Route path="verification" element={<div>Verification Workspace</div>} />
            <Route path="audit" element={<div>Audit Trail Workspace</div>} />
          </Route>
        </Routes>
      </MemoryRouter>
    </QueryClientProvider>
  );
}

function mockReportCatalog() {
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
    {
      id: 'payment-collections',
      requirement: 'FR-RPT-010',
      name: 'Payment Collections & Fee Realization',
      category: 'Finance',
      description: 'Gross payment collections and fee realization.',
      cadence: 'Periodic',
      metricsSummary: [{ label: 'Gross Collections', value: 7696 }],
      previewColumns: ['Period', 'Collected'],
      previewRows: [{ Period: '2026-10', Collected: 7696 }],
      supportedFilters: { dateRange: true, interval: true, minRatings: false },
    },
    {
      id: 'worker-utilization',
      requirement: 'FR-RPT-005',
      name: 'Worker Utilization & Repeat Engagement',
      category: 'Operations',
      description: 'Active deployment rates.',
      cadence: 'Periodic',
      metricsSummary: [{ label: 'Active Workers', value: 18 }],
      previewColumns: ['Metric', 'Value'],
      previewRows: [{ Metric: 'Active Workers', Value: 18 }],
      supportedFilters: { dateRange: false, interval: false, minRatings: false },
    },
  ]);

  vi.spyOn(reportRepository, 'getReportById').mockImplementation(async (reportId) => ({
    id: reportId,
    requirement:
      reportId === 'new-customers'
        ? 'FR-RPT-001'
        : reportId === 'payment-collections'
          ? 'FR-RPT-010'
          : 'FR-RPT-005',
    name:
      reportId === 'new-customers'
        ? 'New Customer Acquisition by Period & Locality'
        : reportId === 'payment-collections'
          ? 'Payment Collections & Fee Realization'
          : 'Worker Utilization & Repeat Engagement',
    category: reportId === 'new-customers' ? 'Growth' : 'Finance',
    description: 'Detailed report view.',
    cadence: 'Periodic',
    metricsSummary: [{ label: 'Records', value: 1 }],
    previewColumns: ['Column'],
    previewRows: [{ Column: 'Row 1' }],
    supportedFilters: { dateRange: true, interval: true, minRatings: false },
    detailDataset: {
      title: `${reportId} Details`,
      subtitle: 'Authoritative records',
      columns: ['ID', 'Name'],
      rows: [{ ID: 'REC-1', Name: 'Sample Record' }],
    },
  }));
}

describe('Bug 48 — Super Admin Session Persistence & Role Normalization', () => {
  beforeEach(() => {
    vi.restoreAllMocks();
    vi.unstubAllGlobals();
    clearReportEnrichmentCache();
    resetRefreshCoordinator();
    resetSessionRestorationState();
    clearStoredRefreshToken();
    useAuthStore.setState({
      user: {
        id: SUPER_ADMIN_ID,
        name: 'Super Administrator',
        email: 'sevanest@admin.in',
        role: 'SUPER_ADMIN',
        permissions: [
          PERMISSIONS.DASHBOARD_VIEW,
          PERMISSIONS.REPORTS_VIEW,
          PERMISSIONS.VERIFICATION_REVIEW,
          PERMISSIONS.AUDIT_VIEW,
          PERMISSIONS.ADMIN_MANAGE_USERS,
        ],
      },
      accessToken: 'super-access-token',
      refreshToken: 'super-refresh-token',
      isAuthenticated: true,
      isInitialized: true,
      isRestoring: false,
      restorationError: null,
    });
    setStoredRefreshToken('super-refresh-token');
  });

  afterEach(() => {
    vi.unstubAllGlobals();
    resetRefreshCoordinator();
    resetSessionRestorationState();
    clearStoredRefreshToken();
  });

  it('1. Super Admin opens FR-RPT-001 and returns to /reports without role switching to Operations Admin', async () => {
    const user = userEvent.setup();
    mockReportCatalog();

    renderReportsShell(['/reports']);

    expect(await screen.findByTestId('header-user-role')).toHaveTextContent('Super Admin');
    expect(screen.getByTestId('sidebar-user-role')).toHaveTextContent('Super Admin');
    const nav = screen.getByRole('navigation');
    expect(within(nav).getByText('Verification')).toBeInTheDocument();
    expect(within(nav).getByText('Audit Trail')).toBeInTheDocument();

    await user.click(await screen.findByTestId('view-report-new-customers'));
    expect(await screen.findByRole('button', { name: /Back to Reports/i })).toBeInTheDocument();
    expect(screen.getByTestId('header-user-role')).toHaveTextContent('Super Admin');

    await user.click(screen.getByRole('button', { name: /Back to Reports/i }));
    await waitFor(() => {
      expect(screen.getByTestId('view-report-new-customers')).toBeInTheDocument();
    });

    expect(useAuthStore.getState().user?.role).toBe('SUPER_ADMIN');
    expect(screen.getByTestId('header-user-role')).toHaveTextContent('Super Admin');
    expect(screen.getByTestId('sidebar-user-role')).toHaveTextContent('Super Admin');
    expect(within(screen.getByRole('navigation')).getByText('Verification')).toBeInTheDocument();
    expect(within(screen.getByRole('navigation')).getByText('Audit Trail')).toBeInTheDocument();
  });

  it('2. Super Admin refreshes browser on /reports using server roles: ["SUPER_ADMIN"] array response', async () => {
    useAuthStore.setState({
      user: null,
      accessToken: null,
      refreshToken: null,
      isAuthenticated: false,
      isInitialized: false,
      isRestoring: true,
      restorationError: null,
    });
    setStoredRefreshToken('stored-super-refresh');

    const realAuthRepo = new RealAuthRepository();
    vi.spyOn(authRepository, 'refreshToken').mockImplementation((token) =>
      realAuthRepo.refreshToken(token)
    );
    vi.spyOn(authRepository, 'getCurrentSession').mockImplementation((token) =>
      realAuthRepo.getCurrentSession(token)
    );

    vi.spyOn(httpClient, 'post').mockResolvedValue({
      status: 200,
      headers: {},
      data: {
        accessToken: 'restored-super-access',
        refreshToken: 'restored-super-refresh',
        user: {
          id: SUPER_ADMIN_ID,
          fullName: 'Super Administrator',
          email: 'sevanest@admin.in',
          roles: ['SUPER_ADMIN'],
          permissions: [
            PERMISSIONS.REPORTS_VIEW,
            PERMISSIONS.VERIFICATION_REVIEW,
            PERMISSIONS.AUDIT_VIEW,
            PERMISSIONS.ADMIN_MANAGE_USERS,
          ],
        },
      },
    });

    vi.spyOn(httpClient, 'get').mockResolvedValue({
      status: 200,
      headers: {},
      data: {
        id: SUPER_ADMIN_ID,
        fullName: 'Super Administrator',
        email: 'sevanest@admin.in',
        roles: ['SUPER_ADMIN'],
        permissions: [
          PERMISSIONS.REPORTS_VIEW,
          PERMISSIONS.VERIFICATION_REVIEW,
          PERMISSIONS.AUDIT_VIEW,
          PERMISSIONS.ADMIN_MANAGE_USERS,
        ],
      },
    });

    mockReportCatalog();

    const restored = await restoreSession();
    expect(restored).toBe(true);
    expect(useAuthStore.getState().user?.role).toBe('SUPER_ADMIN');
    expect(useAuthStore.getState().accessToken).toBe('restored-super-access');

    renderReportsShell(['/reports']);

    expect(await screen.findByTestId('header-user-role')).toHaveTextContent('Super Admin');
    expect(screen.getByTestId('sidebar-user-role')).toHaveTextContent('Super Admin');
    const nav = screen.getByRole('navigation');
    expect(within(nav).getByText('Verification')).toBeInTheDocument();
    expect(within(nav).getByText('Audit Trail')).toBeInTheDocument();
  });

  it('3. Super Admin navigates between multiple reports (FR-RPT-001 -> FR-RPT-010 -> FR-RPT-005) preserving role and sidebar links', async () => {
    const user = userEvent.setup();
    mockReportCatalog();

    renderReportsShell(['/reports']);

    await user.click(await screen.findByTestId('view-report-new-customers'));
    expect(await screen.findByRole('button', { name: /Back to Reports/i })).toBeInTheDocument();
    expect(screen.getByTestId('header-user-role')).toHaveTextContent('Super Admin');

    await user.click(screen.getByRole('button', { name: /Back to Reports/i }));
    await user.click(await screen.findByTestId('view-report-payment-collections'));
    expect(await screen.findByRole('button', { name: /Back to Reports/i })).toBeInTheDocument();
    expect(screen.getByTestId('header-user-role')).toHaveTextContent('Super Admin');

    await user.click(screen.getByRole('button', { name: /Back to Reports/i }));
    await user.click(await screen.findByTestId('view-report-worker-utilization'));
    expect(await screen.findByRole('button', { name: /Back to Reports/i })).toBeInTheDocument();

    const nav = screen.getByRole('navigation');
    expect(screen.getByTestId('header-user-role')).toHaveTextContent('Super Admin');
    expect(screen.getByTestId('sidebar-user-role')).toHaveTextContent('Super Admin');
    expect(within(nav).getByText('Verification')).toBeInTheDocument();
    expect(within(nav).getByText('Audit Trail')).toBeInTheDocument();
  });

  it('4. Ignores stale/mismatched Operations Admin refresh response without overwriting active Super Admin tokens or role', async () => {
    vi.spyOn(httpClient, 'post').mockResolvedValueOnce({
      status: 200,
      headers: {},
      data: {
        accessToken: 'stale-ops-access-token',
        refreshToken: 'stale-ops-refresh-token',
        user: {
          id: OPS_ADMIN_ID,
          fullName: 'Operations Manager',
          email: 'operations.manager@sevanest.example.com',
          roles: ['OPERATIONS_ADMIN'],
          permissions: [PERMISSIONS.REPORTS_VIEW],
        },
      },
    });

    const result = await requestTokenRefresh('super-refresh-token');

    expect(result.accessToken).toBe('super-access-token');
    expect(result.user?.role).toBe('SUPER_ADMIN');
    expect(useAuthStore.getState().user?.role).toBe('SUPER_ADMIN');
    expect(useAuthStore.getState().accessToken).toBe('super-access-token');
    expect(useAuthStore.getState().refreshToken).toBe('super-refresh-token');
    expect(getStoredRefreshToken()).toBe('super-refresh-token');

    mockReportCatalog();
    renderReportsShell(['/reports']);

    expect(await screen.findByTestId('header-user-role')).toHaveTextContent('Super Admin');
    const nav = screen.getByRole('navigation');
    expect(within(nav).getByText('Verification')).toBeInTheDocument();
    expect(within(nav).getByText('Audit Trail')).toBeInTheDocument();
  });

  it('5. Isolates cross-tab Operations Admin REFRESH_SUCCESS from overwriting active Super Admin or unauthenticated restoring tabs', async () => {
    const posted: Array<(event: { data?: unknown }) => void> = [];
    class MockBroadcastChannel {
      onmessage?: (event: { data?: unknown }) => void;
      constructor() {
        posted.push((evt) => this.onmessage?.(evt));
      }
      postMessage() {}
      close() {}
    }

    vi.resetModules();
    vi.stubGlobal('BroadcastChannel', MockBroadcastChannel);

    const { useAuthStore: isolatedStore } = await import('../core/auth/authStore');
    await import('../core/auth/tokenRefreshCoordinator');

    isolatedStore.getState().setSession(
      {
        id: SUPER_ADMIN_ID,
        name: 'Super Administrator',
        email: 'sevanest@admin.in',
        role: 'SUPER_ADMIN',
        permissions: [PERMISSIONS.VERIFICATION_REVIEW, PERMISSIONS.AUDIT_VIEW, PERMISSIONS.REPORTS_VIEW],
      },
      'super-tab-access',
      'super-tab-refresh'
    );

    expect(posted.length).toBeGreaterThan(0);
    for (const listener of posted) {
      listener({
        data: {
          type: 'REFRESH_SUCCESS',
          accessToken: 'other-tab-ops-access',
          refreshToken: 'other-tab-ops-refresh',
          user: {
            id: OPS_ADMIN_ID,
            name: 'Operations Manager',
            email: 'operations.manager@sevanest.example.com',
            role: 'OPERATIONS_ADMIN',
            permissions: [PERMISSIONS.REPORTS_VIEW],
          },
        },
      });
    }

    // Active Super Admin tab must remain Super Admin with its own tokens
    expect(isolatedStore.getState().user?.id).toBe(SUPER_ADMIN_ID);
    expect(isolatedStore.getState().user?.role).toBe('SUPER_ADMIN');
    expect(isolatedStore.getState().accessToken).toBe('super-tab-access');

    // Logged-out / restoring tab must stay unauthenticated instead of adopting Operations Admin from another tab
    isolatedStore.getState().clearSession(false);
    for (const listener of posted) {
      listener({
        data: {
          type: 'REFRESH_SUCCESS',
          accessToken: 'other-tab-ops-access-2',
          refreshToken: 'other-tab-ops-refresh-2',
          user: {
            id: OPS_ADMIN_ID,
            name: 'Operations Manager',
            email: 'operations.manager@sevanest.example.com',
            role: 'OPERATIONS_ADMIN',
            permissions: [PERMISSIONS.REPORTS_VIEW],
          },
        },
      });
    }

    expect(isolatedStore.getState().isAuthenticated).toBe(false);
    expect(isolatedStore.getState().user).toBeNull();
  });

  it('6. Operations Admin remains Operations Admin without Super Admin navigation and maps roles arrays faithfully', async () => {
    const opsUser = mapBackendUserToAdminUser({
      id: OPS_ADMIN_ID,
      fullName: 'Operations Manager',
      email: 'operations.manager@sevanest.example.com',
      roles: ['OPERATIONS_ADMIN'],
      permissions: [PERMISSIONS.DASHBOARD_VIEW, PERMISSIONS.REPORTS_VIEW, PERMISSIONS.BOOKINGS_VIEW],
    });

    expect(opsUser.role).toBe('OPERATIONS_ADMIN');
    expect(opsUser.permissions).not.toContain(PERMISSIONS.AUDIT_VIEW);
    expect(opsUser.permissions).not.toContain(PERMISSIONS.VERIFICATION_REVIEW);

    // Dual-role payload selects authoritative SUPER_ADMIN rank without inventing extra permissions
    const rankedUser = mapBackendUserToAdminUser({
      id: SUPER_ADMIN_ID,
      fullName: 'Super Administrator',
      email: 'sevanest@admin.in',
      roles: ['OPERATIONS_ADMIN', 'SUPER_ADMIN'],
      permissions: [PERMISSIONS.REPORTS_VIEW],
    });
    expect(rankedUser.role).toBe('SUPER_ADMIN');
    expect(rankedUser.permissions).toEqual([PERMISSIONS.REPORTS_VIEW]);

    useAuthStore.getState().setSession(opsUser, 'ops-access', 'ops-refresh');
    mockReportCatalog();

    renderReportsShell(['/reports']);

    expect(await screen.findByTestId('header-user-role')).toHaveTextContent('Operations Admin');
    expect(screen.getByTestId('sidebar-user-role')).toHaveTextContent('Operations Admin');
    const nav = screen.getByRole('navigation');
    expect(within(nav).getByText('Reports & Analytics')).toBeInTheDocument();
    expect(within(nav).queryByText('Verification')).not.toBeInTheDocument();
    expect(within(nav).queryByText('Audit Trail')).not.toBeInTheDocument();
  });

  it('7. Verification Executive and Support Executive retain their exact roles, permissions, and sidebar links', async () => {
    const roleCases: Array<{
      role: AdminRole;
      label: string;
      email: string;
      permissions: string[];
      expectedVisibleNav: string[];
      expectedHiddenNav: string[];
    }> = [
      {
        role: 'VERIFICATION_EXECUTIVE',
        label: 'Verification Executive',
        email: 'verification.executive@sevanest.example.com',
        permissions: [PERMISSIONS.VERIFICATION_REVIEW, PERMISSIONS.WORKER_VIEW],
        expectedVisibleNav: ['Verification', 'Workers Management', 'Verification History'],
        expectedHiddenNav: ['Audit Trail', 'Reports'],
      },
      {
        role: 'SUPPORT_EXECUTIVE',
        label: 'Support Executive',
        email: 'support.executive@sevanest.example.com',
        permissions: [PERMISSIONS.SUPPORT_VIEW, PERMISSIONS.SUPPORT_MANAGE, PERMISSIONS.CUSTOMER_VIEW],
        expectedVisibleNav: ['Support', 'Customer Management'],
        expectedHiddenNav: ['Audit Trail', 'Verification'],
      },
    ];

    for (const tc of roleCases) {
      const mapped = mapBackendUserToAdminUser({
        id: `user-${tc.role}`,
        fullName: tc.label,
        email: tc.email,
        roles: [tc.role],
        permissions: tc.permissions,
      });

      expect(mapped.role).toBe(tc.role);
      expect(mapped.permissions).toEqual(tc.permissions);

      useAuthStore.getState().setSession(mapped, `token-${tc.role}`, `refresh-${tc.role}`);
      const { unmount } = renderReportsShell(['/verification']);

      expect(await screen.findByTestId('header-user-role')).toHaveTextContent(tc.label);
      expect(screen.getByTestId('sidebar-user-role')).toHaveTextContent(tc.label);
      const nav = screen.getByRole('navigation');
      for (const linkText of tc.expectedVisibleNav) {
        expect(within(nav).getByText(linkText)).toBeInTheDocument();
      }
      for (const linkText of tc.expectedHiddenNav) {
        expect(within(nav).queryByText(linkText)).not.toBeInTheDocument();
      }

      unmount();
    }
  });
});
