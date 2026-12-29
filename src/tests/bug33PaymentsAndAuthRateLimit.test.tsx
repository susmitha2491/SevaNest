/* global Response */
import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';
import { render, screen, fireEvent, waitFor, act } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import axios from 'axios';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { MemoryRouter, Routes, Route } from 'react-router-dom';
import { httpClient } from '../core/api/httpClient';
import { useAuthStore } from '../core/auth/authStore';
import { PERMISSIONS } from '../core/rbac/permissions';
import { RateLimitExceededError } from '../core/errors/DomainError';
import { normalizeAuthError } from '../core/errors/authErrorNormalizer';
import {
  RealPaymentRepository,
  getCustomerRegistry,
  getBookingRegistry,
  clearCustomerRegistryCache,
  clearBookingRegistryCache,
} from '../features/payments/data/paymentRepository';
import { paymentRepository } from '../features/payments/data/paymentRepository';
import { PaymentsListPage } from '../features/payments/presentation/PaymentsListPage';
import { SignInPage } from '../features/auth/presentation/SignInPage';
import { authRepository } from '../features/auth/data/authRepository';
import { restoreSession, resetSessionRestorationState } from '../core/auth/sessionRestoration';
import { requestTokenRefresh } from '../core/auth/tokenRefreshCoordinator';
import { setStoredRefreshToken } from '../core/auth/tokenStorage';

function createHttp429Error(headers: Record<string, string> = {}, data: Record<string, unknown> = {}) {
  return new axios.AxiosError(
    'Request failed with status code 429',
    'ERR_BAD_REQUEST',
    undefined,
    undefined,
    {
      status: 429,
      statusText: 'Too Many Requests',
      headers,
      config: {} as never,
      data: {
        code: 'RATE_LIMIT_EXCEEDED',
        message: 'Too many requests. Please slow down.',
        ...data,
      },
    }
  );
}

function renderPaymentsPage() {
  const queryClient = new QueryClient({
    defaultOptions: {
      queries: { retry: false, gcTime: 0 },
    },
  });

  return render(
    <QueryClientProvider client={queryClient}>
      <MemoryRouter initialEntries={['/payments']}>
        <PaymentsListPage />
      </MemoryRouter>
    </QueryClientProvider>
  );
}

describe('Bug 33 — Payments API Optimization & Auth Rate-Limit Handling', () => {
  beforeEach(() => {
    vi.restoreAllMocks();
    vi.useRealTimers();
    clearCustomerRegistryCache();
    clearBookingRegistryCache();
    resetSessionRestorationState();
    window.sessionStorage.clear();
    window.localStorage.clear();
    useAuthStore.getState().clearSession(false);
    Object.defineProperty(navigator, 'onLine', {
      writable: true,
      value: true,
    });
  });

  afterEach(() => {
    vi.useRealTimers();
  });

  describe('1. Payments Registry Deduplication, Caching & Failure Recovery', () => {
    it('deduplicates concurrent customer and booking registry calls and reuses valid cache', async () => {
      let customerCalls = 0;
      let bookingCalls = 0;

      vi.spyOn(httpClient, 'get').mockImplementation(async (url: string) => {
        await new Promise((resolve) => setTimeout(resolve, 15));
        if (url === '/admin/customers') {
          customerCalls += 1;
          return {
            data: {
              data: [
                { id: 'cust-1', userId: 'u-1', name: 'Asha Devi', phone: '+91 9876500001' },
              ],
              meta: { total: 1, page: 1, limit: 100, totalPages: 1 },
            },
          };
        }
        if (url === '/admin/bookings') {
          bookingCalls += 1;
          return {
            data: {
              data: [
                { id: 'bk-1', category: { name: 'House Maid' }, customerUserId: 'u-1', status: 'CONFIRMED' },
              ],
              meta: { total: 1, page: 1, limit: 100, totalPages: 1 },
            },
          };
        }
        throw new Error(`Unexpected GET ${url}`);
      });

      const [c1, c2, c3, b1, b2] = await Promise.all([
        getCustomerRegistry(),
        getCustomerRegistry(),
        getCustomerRegistry(),
        getBookingRegistry(),
        getBookingRegistry(),
      ]);

      expect(customerCalls).toBe(1);
      expect(bookingCalls).toBe(1);
      expect(c1.get('cust-1')?.name).toBe('Asha Devi');
      expect(c2).toBe(c1);
      expect(c3).toBe(c1);
      expect(b1.get('bk-1')?.categoryName).toBe('House Maid');
      expect(b2).toBe(b1);

      // Subsequent calls reuse cached registries without network requests
      await Promise.all([getCustomerRegistry(), getBookingRegistry()]);
      expect(customerCalls).toBe(1);
      expect(bookingCalls).toBe(1);
    });

    it('does not retain failed registry promises and recovers on next attempt', async () => {
      let customerAttempt = 0;
      vi.spyOn(httpClient, 'get').mockImplementation(async (url: string) => {
        if (url === '/admin/customers') {
          customerAttempt += 1;
          if (customerAttempt === 1) {
            throw new Error('Temporary network hiccup');
          }
          return {
            data: {
              data: [{ id: 'cust-2', userId: 'u-2', name: 'Ramesh Rao', phone: '9876500002' }],
              meta: { total: 1, page: 1, limit: 100, totalPages: 1 },
            },
          };
        }
        throw new Error(`Unexpected GET ${url}`);
      });

      const first = await getCustomerRegistry();
      expect(first.size).toBe(0);

      const second = await getCustomerRegistry();
      expect(customerAttempt).toBe(2);
      expect(second.get('cust-2')?.name).toBe('Ramesh Rao');
    });
  });

  describe('2. Customer-Detail Fan-Out Reduction, Bounded Concurrency & 429 Protection', () => {
    it('skips /admin/customers/:id when phone is unmasked in registry and throttles remaining detail calls cleanly', async () => {
      const repo = new RealPaymentRepository();
      let activeDetailRequests = 0;
      let maxConcurrentDetailRequests = 0;
      const detailRequestedIds: string[] = [];

      vi.spyOn(httpClient, 'get').mockImplementation(async (url: string) => {
        if (url === '/admin/customers') {
          return {
            data: {
              data: [
                { id: 'c-unmasked', userId: 'u-unmasked', name: 'Priya Sharma', phone: '+919800000001' },
                { id: 'c-m1', userId: 'u-m1', name: 'Masked One', phone: '+91******0001' },
                { id: 'c-m2', userId: 'u-m2', name: 'Masked Two', phone: '+91******0002' },
                { id: 'c-m3', userId: 'u-m3', name: 'Masked Three', phone: '+91******0003' },
                { id: 'c-m4', userId: 'u-m4', name: 'Masked Four', phone: '+91******0004' },
                { id: 'c-m5', userId: 'u-m5', name: 'Masked Five', phone: '+91******0005' },
              ],
              meta: { total: 6, page: 1, limit: 100, totalPages: 1 },
            },
          };
        }
        if (url === '/admin/bookings') {
          return {
            data: { data: [], meta: { total: 0, page: 1, limit: 100, totalPages: 1 } },
          };
        }
        if (url === '/admin/payments') {
          return {
            data: {
              data: [
                { id: 'pay-0', bookingId: 'bk-0', customerId: 'c-unmasked', customerUserId: 'u-unmasked', amountMinor: 50000, status: 'SUCCEEDED', feeType: 'TRIAL' },
                { id: 'pay-1', bookingId: 'bk-1', customerId: 'c-m1', customerUserId: 'u-m1', amountMinor: 50000, status: 'SUCCEEDED', feeType: 'TRIAL' },
                { id: 'pay-1b', bookingId: 'bk-1b', customerId: 'c-m1', customerUserId: 'u-m1', amountMinor: 50000, status: 'SUCCEEDED', feeType: 'TRIAL' },
                { id: 'pay-2', bookingId: 'bk-2', customerId: 'c-m2', customerUserId: 'u-m2', amountMinor: 50000, status: 'SUCCEEDED', feeType: 'TRIAL' },
                { id: 'pay-3', bookingId: 'bk-3', customerId: 'c-m3', customerUserId: 'u-m3', amountMinor: 50000, status: 'SUCCEEDED', feeType: 'TRIAL' },
                { id: 'pay-4', bookingId: 'bk-4', customerId: 'c-m4', customerUserId: 'u-m4', amountMinor: 50000, status: 'SUCCEEDED', feeType: 'TRIAL' },
                { id: 'pay-5', bookingId: 'bk-5', customerId: 'c-m5', customerUserId: 'u-m5', amountMinor: 50000, status: 'SUCCEEDED', feeType: 'TRIAL' },
              ],
              meta: { total: 7, page: 1, limit: 10, totalPages: 1 },
            },
          };
        }
        if (url.startsWith('/admin/customers/')) {
          const cid = url.replace('/admin/customers/', '');
          detailRequestedIds.push(cid);
          activeDetailRequests += 1;
          maxConcurrentDetailRequests = Math.max(maxConcurrentDetailRequests, activeDetailRequests);
          await new Promise((resolve) => setTimeout(resolve, 15));
          activeDetailRequests -= 1;
          return { data: { data: { id: cid, mobile: `980000000${cid.slice(-1)}` } } };
        }
        throw new Error(`Unexpected GET ${url}`);
      });

      const pageResult = await repo.getTransactions({ page: 1, pageSize: 10 });

      expect(pageResult.totalCount).toBe(7);
      expect(pageResult.totalGrossCollectionsINR).toBe(3500);
      expect(pageResult.items).toHaveLength(7);
      expect(detailRequestedIds).not.toContain('c-unmasked');
      // c-m1 appeared twice on the page -> fetched only once
      expect(detailRequestedIds.filter((id) => id === 'c-m1')).toHaveLength(1);
      expect(detailRequestedIds).toHaveLength(5);
      // Bounded concurrency <= 3
      expect(maxConcurrentDetailRequests).toBeLessThanOrEqual(3);
    });

    it('stops dispatching customer-detail and financial-overview fallback calls when HTTP 429 occurs', async () => {
      const repo = new RealPaymentRepository();
      const getSpy = vi.spyOn(httpClient, 'get').mockImplementation(async (url: string) => {
        if (url === '/admin/customers') {
          return {
            data: {
              data: Array.from({ length: 6 }, (_, i) => ({
                id: `c-429-${i}`,
                userId: `u-429-${i}`,
                name: `Customer ${i}`,
                phone: '+91******1111',
              })),
              meta: { total: 6, page: 1, limit: 100, totalPages: 1 },
            },
          };
        }
        if (url === '/admin/bookings') {
          return { data: { data: [], meta: { total: 0, page: 1, limit: 100, totalPages: 1 } } };
        }
        if (url === '/admin/payments') {
          return {
            data: {
              data: Array.from({ length: 6 }, (_, i) => ({
                id: `p-429-${i}`,
                customerId: `c-429-${i}`,
                customerUserId: `u-429-${i}`,
                amountMinor: 10000,
                status: 'SUCCEEDED',
              })),
              meta: { total: 6, page: 1, limit: 10, totalPages: 1 },
            },
          };
        }
        if (url.startsWith('/admin/customers/')) {
          throw createHttp429Error({ 'retry-after': '60' });
        }
        if (url === '/admin/reports/payment-collections') {
          throw createHttp429Error({ 'retry-after': '60' });
        }
        throw new Error(`Unexpected GET ${url}`);
      });

      const txResult = await repo.getTransactions({ page: 1, pageSize: 10 });
      expect(txResult.items).toHaveLength(6);

      const detailCallsAfterFirstBatch = getSpy.mock.calls.filter(([url]) =>
        String(url).startsWith('/admin/customers/')
      ).length;
      // Worker pool stops scheduling queued items once 429 sets cooldown (only initial <=3 worker batch runs)
      expect(detailCallsAfterFirstBatch).toBeLessThanOrEqual(3);

      // Next getTransactions call within cooldown does zero additional /admin/customers/:id requests
      await repo.getTransactions({ page: 1, pageSize: 10 });
      const detailCallsAfterSecondPage = getSpy.mock.calls.filter(([url]) =>
        String(url).startsWith('/admin/customers/')
      ).length;
      expect(detailCallsAfterSecondPage).toBe(detailCallsAfterFirstBatch);

      // getFinancialOverview throws RateLimitExceededError instead of issuing fallback /admin/payments requests or overwriting metrics with zeros
      const paymentFallbackCallsBefore = getSpy.mock.calls.filter(([url]) => url === '/admin/payments').length;
      await expect(repo.getFinancialOverview()).rejects.toBeInstanceOf(RateLimitExceededError);
      const paymentFallbackCallsAfter = getSpy.mock.calls.filter(([url]) => url === '/admin/payments').length;
      expect(paymentFallbackCallsAfter).toBe(paymentFallbackCallsBefore);
    });
  });

  describe('3. PaymentsListPage Single Refresh Execution & Pagination Accuracy', () => {
    it('executes a single refresh cycle per Refresh button click without duplicate queries', async () => {
      useAuthStore.setState({
        user: {
          id: 'super-01',
          name: 'Super Admin',
          email: 'super@sevanest.internal',
          role: 'SUPER_ADMIN',
          permissions: [PERMISSIONS.DASHBOARD_VIEW, PERMISSIONS.PAYMENTS_VIEW],
        },
        accessToken: 'valid-jwt',
        isAuthenticated: true,
      });

      const txSpy = vi.spyOn(paymentRepository, 'getTransactions').mockResolvedValue({
        items: [
          {
            id: 'TXN-1001',
            customerId: 'cust-1001',
            bookingRef: 'BK-1001',
            customerName: 'Kavita Rao',
            customerPhoneMasked: '+91 98*** ***10',
            customerPhone: '+91 98765 43210',
            serviceCategory: 'House Maid',
            feeType: 'BOOKING_FEE',
            feeDescription: 'Booking Fee',
            amountINR: 1500,
            paymentMethod: 'UPI',
            gatewayRef: 'pay_test_1001',
            status: 'PAID',
            timestamp: '2026-10-01T10:00:00Z',
            breakdown: {
              baseAmount: 1271,
              gstAmount: 229,
              platformCommission: 150,
            },
          },
        ],
        totalCount: 15,
        page: 1,
        pageSize: 10,
        totalPages: 2,
        totalGrossCollectionsINR: 1500,
      });
      const overviewSpy = vi.spyOn(paymentRepository, 'getFinancialOverview').mockResolvedValue({
        grossSettledCollectionsINR: 15000,
        totalLedgerRecords: 15,
        totalRefundedINR: 0,
      });

      renderPaymentsPage();
      expect(await screen.findByText('TXN-1001')).toBeInTheDocument();
      expect(txSpy).toHaveBeenCalledTimes(1);
      expect(overviewSpy).toHaveBeenCalledTimes(1);

      const refreshBtn = screen.getByRole('button', { name: /^Refresh$/i });
      await userEvent.click(refreshBtn);

      await waitFor(() => {
        expect(txSpy).toHaveBeenCalledTimes(2);
        expect(overviewSpy).toHaveBeenCalledTimes(2);
      });
      // Confirm no extra third invocation fired concurrently
      expect(txSpy).toHaveBeenCalledTimes(2);
      expect(overviewSpy).toHaveBeenCalledTimes(2);
    });
  });

  describe('4. App-Config Pre-Warm Cooldown & Persistence Across Reloads', () => {
    it('skips repeated /app-config pre-warm requests across remounts when healthy and persists 429 cooldown across reloads', async () => {
      const fetchSpy = vi
        .spyOn(globalThis, 'fetch')
        .mockResolvedValueOnce(
          new Response('Too Many Requests', {
            status: 429,
            headers: { 'Retry-After': '45' },
          })
        );

      const firstRender = render(
        <MemoryRouter initialEntries={['/auth/login']}>
          <Routes>
            <Route path="/auth/login" element={<SignInPage />} />
          </Routes>
        </MemoryRouter>
      );

      await waitFor(() => {
        expect(fetchSpy).toHaveBeenCalledTimes(1);
      });

      // Verify cache: 'no-store' is not forced
      const fetchInit = fetchSpy.mock.calls[0]?.[1];
      expect(fetchInit?.cache).toBeUndefined();

      // Verify cooldown persisted as numeric timestamp with no PII/tokens
      const storedCooldown = window.sessionStorage.getItem('sevanest_app_config_cooldown_until');
      expect(storedCooldown).not.toBeNull();
      expect(Number(storedCooldown)).toBeGreaterThan(Date.now());

      // Simulate full page reload (unmount + remount without clearing sessionStorage)
      firstRender.unmount();
      render(
        <MemoryRouter initialEntries={['/auth/login']}>
          <Routes>
            <Route path="/auth/login" element={<SignInPage />} />
          </Routes>
        </MemoryRouter>
      );

      await new Promise((resolve) => setTimeout(resolve, 25));
      // Zero duplicate or retry calls to /app-config
      expect(fetchSpy).toHaveBeenCalledTimes(1);
    });

    it('rejects malformed sessionStorage cooldown timestamps and performs single pre-warm when needed', async () => {
      window.sessionStorage.setItem('sevanest_app_config_cooldown_until', '99999999999999');
      window.sessionStorage.setItem('sevanest_app_config_prewarm_at', 'not-a-timestamp');

      const fetchSpy = vi
        .spyOn(globalThis, 'fetch')
        .mockResolvedValue(new Response('OK', { status: 200 }));

      const firstRender = render(
        <MemoryRouter initialEntries={['/auth/login']}>
          <Routes>
            <Route path="/auth/login" element={<SignInPage />} />
          </Routes>
        </MemoryRouter>
      );

      await waitFor(() => {
        expect(fetchSpy).toHaveBeenCalledTimes(1);
      });

      // Reload within 5-minute TTL does not call /app-config again
      firstRender.unmount();
      render(
        <MemoryRouter initialEntries={['/auth/login']}>
          <Routes>
            <Route path="/auth/login" element={<SignInPage />} />
          </Routes>
        </MemoryRouter>
      );

      await new Promise((resolve) => setTimeout(resolve, 25));
      expect(fetchSpy).toHaveBeenCalledTimes(1);
    });
  });

  describe('5. Auth Rate-Limit Handling (Headers + Fallback) & Session Preservation', () => {
    it('extracts X-RateLimit-Reset and applies conservative fallback cooldown when 429 omits headers', () => {
      vi.useFakeTimers();
      vi.setSystemTime(new Date('2026-10-01T12:00:00Z'));

      const resetEpoch = Math.floor(Date.now() / 1000) + 75;
      const withResetHeader = normalizeAuthError(
        createHttp429Error({ 'x-ratelimit-reset': String(resetEpoch) })
      );
      expect(withResetHeader.cooldownSeconds).toBe(75);
      expect(withResetHeader.userMessage).toContain('Please try again in 75s');

      const withoutHeaders = normalizeAuthError(
        new RateLimitExceededError('Too many requests', 'req-1', 'RATE_LIMIT_EXCEEDED')
      );
      expect(withoutHeaders.cooldownSeconds).toBe(30);
      expect(withoutHeaders.userMessage).toContain('Please try again in 30s');
    });

    it('blocks repeated login submissions during fallback 429 cooldown and restores button at zero', async () => {
      vi.useFakeTimers();

      const loginSpy = vi
        .spyOn(authRepository, 'login')
        .mockRejectedValueOnce(new RateLimitExceededError('Rate limit exceeded', 'req-fallback', 'RATE_LIMIT_EXCEEDED'))
        .mockResolvedValueOnce({
          accessToken: 'jwt-ok',
          refreshToken: 'rt-ok',
          user: {
            id: 'super-1',
            name: 'Super Admin',
            email: 'super@sevanest.internal',
            role: 'SUPER_ADMIN',
            permissions: ['*'],
          },
        });

      render(
        <MemoryRouter initialEntries={['/auth/login']}>
          <Routes>
            <Route path="/auth/login" element={<SignInPage />} />
            <Route path="/dashboard" element={<div>Dashboard Ready</div>} />
          </Routes>
        </MemoryRouter>
      );

      fireEvent.change(screen.getByLabelText(/Admin Email Address/i), {
        target: { value: 'super@sevanest.internal' },
      });
      fireEvent.change(screen.getByLabelText(/Password \*/i), {
        target: { value: 'Password123' },
      });

      const submitBtn = screen.getByRole('button', { name: /^Sign In$/i });
      await act(async () => {
        fireEvent.click(submitBtn);
      });

      expect(screen.getByRole('alert')).toHaveTextContent(/Try again in 30s/i);
      expect(submitBtn).toBeDisabled();
      expect(screen.getByText('Wait 30s to Sign In')).toBeInTheDocument();

      // Advance full 30s cooldown
      act(() => {
        vi.advanceTimersByTime(30_000);
      });

      const retryBtn = screen.getByRole('button', { name: /Retry Sign In Now/i });
      expect(retryBtn).not.toBeDisabled();
      expect(submitBtn).not.toBeDisabled();

      await act(async () => {
        fireEvent.click(submitBtn);
      });

      expect(loginSpy).toHaveBeenCalledTimes(2);
      expect(screen.getByText('Dashboard Ready')).toBeInTheDocument();
    });

    it('preserves session restoration and single-flight token refresh without unnecessary /auth/admin/login calls', async () => {
      setStoredRefreshToken('valid-refresh-token');

      const postSpy = vi.spyOn(httpClient, 'post').mockResolvedValueOnce({
        data: {
          accessToken: 'fresh-access-jwt',
          refreshToken: 'fresh-refresh-jwt',
          user: {
            id: 'adm-restore',
            name: 'Finance Admin',
            email: 'finance@sevanest.internal',
            role: 'SUPER_ADMIN',
            permissions: ['*'],
          },
        },
      });
      const getSpy = vi.spyOn(httpClient, 'get').mockResolvedValueOnce({
        data: {
          data: {
            id: 'adm-restore',
            name: 'Finance Admin',
            email: 'finance@sevanest.internal',
            role: 'SUPER_ADMIN',
            permissions: ['*'],
          },
        },
      });

      const [r1, r2] = await Promise.all([
        requestTokenRefresh('valid-refresh-token'),
        requestTokenRefresh('valid-refresh-token'),
      ]);
      expect(r1.accessToken).toBe('fresh-access-jwt');
      expect(r2.accessToken).toBe('fresh-access-jwt');
      // Two concurrent refresh callers share one refresh HTTP POST and never touch /auth/admin/login
      expect(postSpy).toHaveBeenCalledTimes(1);
      expect(postSpy).toHaveBeenCalledWith('/auth/token/refresh', { refreshToken: 'valid-refresh-token' });

      // Now clear auth store while keeping stored refresh token and restore session cleanly
      useAuthStore.getState().clearSession(false);
      setStoredRefreshToken('valid-refresh-token-2');
      vi.spyOn(authRepository, 'refreshToken').mockImplementation((token) => requestTokenRefresh(token));
      vi.spyOn(authRepository, 'getCurrentSession').mockImplementation(async (token) => {
        const res = await httpClient.get('/users/me', {
          headers: { Authorization: `Bearer ${token}` },
        });
        return (res.data as { data: typeof r1.user }).data!;
      });
      postSpy.mockResolvedValueOnce({
        data: {
          accessToken: 'restored-access-jwt',
          refreshToken: 'restored-refresh-jwt',
        },
      });

      const restored = await restoreSession();
      expect(restored).toBe(true);
      expect(getSpy).toHaveBeenCalledTimes(1);
    });
  });
});
