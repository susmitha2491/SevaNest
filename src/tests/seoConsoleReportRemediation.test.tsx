import { describe, it, expect, beforeEach, afterEach, vi } from 'vitest';
import { render, screen, waitFor } from '@testing-library/react';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { MemoryRouter, Route, Routes } from 'react-router-dom';
import fs from 'fs';
import path from 'path';
import { httpClient } from '../core/api/httpClient';
import { clearSharedEntityRegistries } from '../core/api/paginatedFetch';
import { normalizeAuthError } from '../core/errors/authErrorNormalizer';
import { useAuthStore } from '../core/auth/authStore';
import { PERMISSIONS } from '../core/rbac/permissions';
import { resolveDocumentTitle } from '../shared/hooks/useDocumentTitle';
import { parsePositivePageParam, setPageQueryParam } from '../shared/utils/paginationUrl';
import { NotFoundView } from '../components/feedback/NotFoundView';
import { NoAccessView } from '../components/feedback/NoAccessView';
import { RealWorkerRepository, clearWorkerSummaryCache } from '../features/workers/data/workerRepository';
import { clearVerificationQueueCache } from '../features/verification/data/verificationQueueClient';
import { RealDashboardRepository, clearDashboardQueueCache, clearDashboardWorkerCountCache } from '../features/dashboard/data/dashboardRepository';
import { PaymentsListPage } from '../features/payments/presentation/PaymentsListPage';
import { paymentRepository } from '../features/payments/data/paymentRepository';
import { SupportTicketsPage } from '../features/support/presentation/SupportTicketsPage';
import { supportRepository } from '../features/support/data/supportRepository';
import { ConfigurationMastersPage } from '../features/configuration/presentation/ConfigurationMastersPage';
import { configurationRepository } from '../features/configuration/data/configurationRepository';
import { AuditTrailPage } from '../features/audit/presentation/AuditTrailPage';
import { auditRepository } from '../features/audit/data/auditRepository';

function createTestQueryClient() {
  return new QueryClient({
    defaultOptions: {
      queries: { retry: false, refetchOnWindowFocus: false },
    },
  });
}

describe('SEO, Browser Console & Network Error Report Remediation (D-01..D-15)', () => {
  beforeEach(() => {
    vi.restoreAllMocks();
    clearSharedEntityRegistries();
    clearWorkerSummaryCache();
    clearVerificationQueueCache();
    clearDashboardQueueCache();
    clearDashboardWorkerCountCache();
    useAuthStore.getState().clearSession(false);
    document.title = 'SevaNest Admin Portal';
  });

  afterEach(() => {
    clearSharedEntityRegistries();
  });

  describe('D-01 & D-05: Vercel & Nginx routing and cache-header configuration', () => {
    it('excludes static file extensions, /assets/, and /.well-known/ from SPA fallback in vercel.json', () => {
      const raw = fs.readFileSync(path.resolve(process.cwd(), 'vercel.json'), 'utf8');
      const config = JSON.parse(raw) as {
        headers: Array<{ source: string; headers: Array<{ key: string; value: string }> }>;
        rewrites: Array<{ source: string; destination: string }>;
      };

      const spaRewrite = config.rewrites.find((r) => r.destination === '/index.html');
      expect(spaRewrite).toBeDefined();
      const regex = new RegExp(`^${spaRewrite!.source}$`);

      // Valid React SPA routes must match /index.html
      expect(regex.test('/dashboard')).toBe(true);
      expect(regex.test('/workers')).toBe(true);
      expect(regex.test('/auth/login')).toBe(true);
      expect(regex.test('/zz-not-found-qa')).toBe(true);

      // Missing static files & well-known paths must NOT rewrite to /index.html
      expect(regex.test('/sitemap.xml')).toBe(false);
      expect(regex.test('/sw.js')).toBe(false);
      expect(regex.test('/manifest.json')).toBe(false);
      expect(regex.test('/.well-known/security.txt')).toBe(false);
      expect(regex.test('/assets/missing-12345678.js')).toBe(false);
    });

    it('applies immutable caching only to fingerprinted /assets/* JS/CSS and revalidates HTML', () => {
      const raw = fs.readFileSync(path.resolve(process.cwd(), 'vercel.json'), 'utf8');
      const config = JSON.parse(raw) as {
        headers: Array<{ source: string; headers: Array<{ key: string; value: string }> }>;
      };

      const assetRule = config.headers.find((h) => h.source.includes('/assets/'));
      expect(assetRule).toBeDefined();
      const assetCache = assetRule!.headers.find((h) => h.key.toLowerCase() === 'cache-control');
      expect(assetCache?.value).toBe('public, max-age=31536000, immutable');

      const indexRule = config.headers.find((h) => h.source === '/index.html');
      expect(indexRule?.headers.find((h) => h.key.toLowerCase() === 'cache-control')?.value).toBe(
        'public, max-age=0, must-revalidate'
      );

      // Ensure fingerprinted assets match while unhashed public/assets/* do not
      const innerPattern = assetRule!.source.replace(/^\/assets\//, '');
      const assetRegex = new RegExp(`^/assets/${innerPattern}$`);
      expect(assetRegex.test('/assets/index-D-OfhX6p.js')).toBe(true);
      expect(assetRegex.test('/assets/index-5atcO6O4.css')).toBe(true);
      expect(assetRegex.test('/assets/favicon.ico')).toBe(false);
      expect(assetRegex.test('/assets/SevaNest_logo-removebg-preview.png')).toBe(false);
    });

    it('preserves robots.txt Disallow: / for the private admin portal', () => {
      const robots = fs.readFileSync(path.resolve(process.cwd(), 'public/robots.txt'), 'utf8');
      expect(robots).toMatch(/User-agent:\s*\*/i);
      expect(robots).toMatch(/Disallow:\s*\//i);
    });

    it('configures Nginx static-file 404 handling and immutable hashed asset caching', () => {
      const nginx = fs.readFileSync(path.resolve(process.cwd(), 'nginx.conf'), 'utf8');
      expect(nginx).toContain('Cache-Control "public, max-age=31536000, immutable"');
      expect(nginx).toContain('location ^~ /.well-known/');
      expect(nginx).toContain('try_files $uri =404;');
      expect(nginx).toContain('xml|json|txt');
    });
  });

  describe('D-04: Login HTTP 429 explicit rate-limit messaging', () => {
    it('shows explicit rate-limit message with Retry-After seconds instead of generic connectivity error', () => {
      const err429 = {
        isAxiosError: true,
        response: {
          status: 429,
          headers: { 'retry-after': '12' },
          data: { code: 'RATE_LIMITED', message: 'Too many requests' },
        },
      };
      const normalized = normalizeAuthError(err429);
      expect(normalized.userMessage).toMatch(/Too many login attempts/i);
      expect(normalized.userMessage).toContain('12s');
      expect(normalized.userMessage).not.toMatch(/Unable to connect/i);
      expect(normalized.userMessage).not.toMatch(/temporarily unavailable/i);
      expect(normalized.cooldownSeconds).toBe(12);
    });

    it('shows explicit rate-limit message even when HTTP 429 includes Cloudflare headers', () => {
      const cf429 = {
        isAxiosError: true,
        response: {
          status: 429,
          headers: { 'cf-mitigated': 'challenge', 'cf-ray': 'abc123', 'retry-after': '9' },
          data: '<html><title>Just a moment...</title>challenges.cloudflare.com</html>',
        },
      };
      const normalized = normalizeAuthError(cf429);
      expect(normalized.userMessage).toMatch(/Too many login attempts/i);
      expect(normalized.userMessage).toContain('9s');
      expect(normalized.userMessage).not.toMatch(/Unable to connect/i);
      expect(normalized.cooldownSeconds).toBe(9);
    });
  });

  describe('D-08: Route-specific document titles', () => {
    it('maps all modules to "<Module> | SevaNest Admin" format', () => {
      expect(resolveDocumentTitle('/auth/login')).toBe('Sign In | SevaNest Admin');
      expect(resolveDocumentTitle('/dashboard')).toBe('Dashboard | SevaNest Admin');
      expect(resolveDocumentTitle('/customers')).toBe('Customers | SevaNest Admin');
      expect(resolveDocumentTitle('/workers')).toBe('Workers | SevaNest Admin');
      expect(resolveDocumentTitle('/payments')).toBe('Payments | SevaNest Admin');
      expect(resolveDocumentTitle('/support')).toBe('Support | SevaNest Admin');
      expect(resolveDocumentTitle('/verification')).toBe('Verification | SevaNest Admin');
      expect(resolveDocumentTitle('/bookings')).toBe('Bookings | SevaNest Admin');
      expect(resolveDocumentTitle('/attendance')).toBe('Attendance & Daily Logs | SevaNest Admin');
      expect(resolveDocumentTitle('/ratings')).toBe('Ratings & Reviews | SevaNest Admin');
      expect(resolveDocumentTitle('/reports')).toBe('Reports | SevaNest Admin');
      expect(resolveDocumentTitle('/configuration')).toBe('Configuration | SevaNest Admin');
      expect(resolveDocumentTitle('/audit')).toBe('Audit Trail | SevaNest Admin');
      expect(resolveDocumentTitle('/account')).toBe('My Account | SevaNest Admin');
      expect(resolveDocumentTitle('/notifications')).toBe('Notifications | SevaNest Admin');
      expect(resolveDocumentTitle('/zz-unknown')).toBe('Page Not Found | SevaNest Admin');
    });

    it('updates document.title on NotFoundView and NoAccessView (verifies authenticated 404 UX)', () => {
      useAuthStore.getState().setSession(
        {
          id: 'u-1',
          name: 'Admin',
          email: 'admin@sevanest.internal',
          role: 'SUPER_ADMIN',
          permissions: ['*'],
        },
        'tok'
      );

      const { unmount } = render(
        <MemoryRouter initialEntries={['/zz-unknown']}>
          <Routes>
            <Route path="*" element={<NotFoundView />} />
          </Routes>
        </MemoryRouter>
      );
      expect(screen.getByRole('heading', { name: /404 — Page Not Found/i })).toBeInTheDocument();
      expect(document.title).toBe('Page Not Found | SevaNest Admin');
      unmount();

      render(
        <MemoryRouter>
          <NoAccessView moduleName="Audit Trail" requiredPermission={PERMISSIONS.AUDIT_VIEW} />
        </MemoryRouter>
      );
      expect(screen.getByRole('heading', { name: /Access Restricted/i })).toBeInTheDocument();
      expect(document.title).toBe('Access Restricted | SevaNest Admin');
    });
  });

  describe('D-11: Permission-gated verification queue calls on Workers page', () => {
    it('does NOT call /admin/verification/queue when Operations Manager lacks verification.review', async () => {
      useAuthStore.getState().setSession(
        {
          id: 'ops-1',
          name: 'Ops Manager',
          email: 'ops@sevanest.internal',
          role: 'OPERATIONS_ADMIN',
          permissions: [PERMISSIONS.WORKER_VIEW, PERMISSIONS.BOOKINGS_VIEW],
        },
        'tok-ops'
      );

      const requestedUrls: string[] = [];
      vi.spyOn(httpClient, 'get').mockImplementation(async (url: string) => {
        requestedUrls.push(url);
        if (url === '/admin/workers') {
          return {
            data: {
              items: [
                {
                  id: 'W-1',
                  fullName: 'Sunita Devi',
                  status: 'ACTIVE',
                  accountStatus: 'ACTIVE',
                  verificationLevel: 'VERIFIED',
                  isFullyVerified: true,
                },
              ],
              meta: { total: 1, page: 1, limit: 10 },
            },
          } as never;
        }
        return { data: { data: [] } } as never;
      });

      const repo = new RealWorkerRepository();
      const page = await repo.getWorkersPage({}, 1, 10);

      expect(page.items).toHaveLength(1);
      expect(requestedUrls.some((u) => u.includes('/admin/verification/queue'))).toBe(false);
    });
  });

  describe('D-12: API failure states vs empty states', () => {
    it('PaymentsListPage displays error banner with Retry and "—" KPIs instead of ₹0.00 when API fails', async () => {
      useAuthStore.getState().setSession(
        {
          id: 'sa-1',
          name: 'Super Admin',
          email: 'sa@sevanest.internal',
          role: 'SUPER_ADMIN',
          permissions: ['*'],
        },
        'tok-sa'
      );
      vi.spyOn(paymentRepository, 'getTransactions').mockRejectedValue(new Error('Network offline'));

      render(
        <QueryClientProvider client={createTestQueryClient()}>
          <MemoryRouter>
            <PaymentsListPage />
          </MemoryRouter>
        </QueryClientProvider>
      );

      const banner = await screen.findByTestId('payments-error-banner');
      expect(banner).toHaveTextContent(/Failed to load payment records/i);
      expect(screen.getAllByText('—').length).toBeGreaterThanOrEqual(4);
      expect(screen.queryByText('₹0.00')).not.toBeInTheDocument();
    });

    it('SupportTicketsPage displays error banner with Retry and "—" KPIs instead of 0 when API fails', async () => {
      useAuthStore.getState().setSession(
        {
          id: 'sa-1',
          name: 'Super Admin',
          email: 'sa@sevanest.internal',
          role: 'SUPER_ADMIN',
          permissions: ['*'],
        },
        'tok-sa'
      );
      vi.spyOn(supportRepository, 'getTickets').mockRejectedValue(new Error('Gateway failure'));

      render(
        <QueryClientProvider client={createTestQueryClient()}>
          <MemoryRouter>
            <SupportTicketsPage />
          </MemoryRouter>
        </QueryClientProvider>
      );

      const banner = await screen.findByTestId('support-error-banner');
      expect(banner).toHaveTextContent(/Failed to load support tickets/i);
      expect(screen.getAllByText('—').length).toBeGreaterThanOrEqual(4);
    });

    it('ConfigurationMastersPage displays active-tab error banner with Retry when fee plans API fails', async () => {
      useAuthStore.getState().setSession(
        {
          id: 'sa-1',
          name: 'Super Admin',
          email: 'sa@sevanest.internal',
          role: 'SUPER_ADMIN',
          permissions: ['*'],
        },
        'tok-sa'
      );
      vi.spyOn(configurationRepository, 'getFeePlans').mockRejectedValue(new Error('Config API offline'));

      render(
        <QueryClientProvider client={createTestQueryClient()}>
          <MemoryRouter initialEntries={['/configuration?tab=fees']}>
            <ConfigurationMastersPage />
          </MemoryRouter>
        </QueryClientProvider>
      );

      const banner = await screen.findByTestId('config-tab-error-banner');
      expect(banner).toHaveTextContent(/Failed to load fee plans/i);
    });

    it('RealDashboardRepository.getVerificationExecutiveDashboard throws instead of returning zeros when every upstream call fails', async () => {
      vi.spyOn(httpClient, 'get').mockRejectedValue(new Error('Offline'));
      const repo = new RealDashboardRepository();
      await expect(repo.getVerificationExecutiveDashboard()).rejects.toThrow();
    });
  });

  describe('D-15: URL pagination parsing, preservation & clamping', () => {
    it('safely parses valid, negative, zero, decimal, and non-numeric page params', () => {
      expect(parsePositivePageParam('3')).toBe(3);
      expect(parsePositivePageParam('10')).toBe(10);
      expect(parsePositivePageParam('0')).toBe(1);
      expect(parsePositivePageParam('-5')).toBe(1);
      expect(parsePositivePageParam('abc')).toBe(1);
      expect(parsePositivePageParam('2.5')).toBe(1);
      expect(parsePositivePageParam(null)).toBe(1);

      const params = new window.URLSearchParams('status=ACTIVE&page=4');
      expect(setPageQueryParam(params, 2).toString()).toBe('status=ACTIVE&page=2');
      expect(setPageQueryParam(params, 1).toString()).toBe('status=ACTIVE');
    });

    it('AuditTrailPage initializes page from ?page=3 and preserves it on mount', async () => {
      useAuthStore.getState().setSession(
        {
          id: 'sa-1',
          name: 'Super Admin',
          email: 'sa@sevanest.internal',
          role: 'SUPER_ADMIN',
          permissions: ['*'],
        },
        'tok-sa'
      );

      const getAuditSpy = vi.spyOn(auditRepository, 'getAuditLogs').mockResolvedValue({
        items: [
          {
            id: 'ev-1',
            timestamp: '2026-12-28T06:00:00Z',
            actorName: 'Admin',
            actorRole: 'SUPER_ADMIN',
            actorStaffId: 'staff-1',
            actionType: 'auth',
            targetEntityType: 'USER',
            targetRecordId: 'sess-1',
            summary: 'Admin login',
          },
        ],
        totalCount: 40,
        page: 3,
        pageSize: 8,
        totalPages: 5,
      });

      render(
        <QueryClientProvider client={createTestQueryClient()}>
          <MemoryRouter initialEntries={['/audit?page=3']}>
            <AuditTrailPage />
          </MemoryRouter>
        </QueryClientProvider>
      );

      await waitFor(() => {
        expect(getAuditSpy).toHaveBeenCalledWith(expect.objectContaining({ page: 3 }));
      });
    });

    it('AuditTrailPage clamps out-of-range ?page=99999 down to totalPages', async () => {
      useAuthStore.getState().setSession(
        {
          id: 'sa-1',
          name: 'Super Admin',
          email: 'sa@sevanest.internal',
          role: 'SUPER_ADMIN',
          permissions: ['*'],
        },
        'tok-sa'
      );

      const getAuditSpy = vi.spyOn(auditRepository, 'getAuditLogs').mockImplementation(async (params) => ({
        items: [
          {
            id: 'ev-1',
            timestamp: '2026-12-28T06:00:00Z',
            actorName: 'Admin',
            actorRole: 'SUPER_ADMIN',
            actorStaffId: 'staff-1',
            actionType: 'auth',
            targetEntityType: 'USER',
            targetRecordId: 'sess-1',
            summary: 'Admin login',
          },
        ],
        totalCount: 16,
        page: params?.page || 1,
        pageSize: 8,
        totalPages: 2,
      }));

      render(
        <QueryClientProvider client={createTestQueryClient()}>
          <MemoryRouter initialEntries={['/audit?page=99999']}>
            <AuditTrailPage />
          </MemoryRouter>
        </QueryClientProvider>
      );

      await waitFor(() => {
        expect(getAuditSpy).toHaveBeenCalledWith(expect.objectContaining({ page: 2 }));
      });
    });
  });
});
