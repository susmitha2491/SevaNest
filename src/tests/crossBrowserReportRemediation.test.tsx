import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';
import { render, screen, waitFor, fireEvent } from '@testing-library/react';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { MemoryRouter } from 'react-router-dom';
import { CustomersListPage } from '../features/customers/presentation/CustomersListPage';
import {
  customerRepository,
  RealCustomerRepository,
  clearCustomerBookingCountCache,
} from '../features/customers/data/customerRepository';
import { Customer, CustomerPageResult } from '../features/customers/domain/types';
import { useAuthStore } from '../core/auth/authStore';
import { PERMISSIONS } from '../core/rbac/permissions';
import { httpClient } from '../core/api/httpClient';
import { ServerFailureError, NotFoundError } from '../core/errors/DomainError';

const createCustomer = (overrides: Partial<Customer> = {}): Customer => ({
  id: '01a1b0bd-a78b-71db-8763-71821cfdfc63',
  userId: '01a1b0bf-c69f-73bb-812d-bbb3d73fb4e0',
  name: 'Anita Sharma',
  phone: '+91 98765 43210',
  maskedPhone: '+91 98*** **210',
  maskedEmail: 'a***@example.com',
  locality: 'Gachibowli',
  status: 'ACTIVE',
  verificationStatus: 'VERIFIED',
  totalBookings: 2,
  registeredDate: '2026-11-20T10:00:00.000Z',
  ...overrides,
});

const createDeferred = <T,>() => {
  let resolve!: (value: T) => void;
  let reject!: (reason?: unknown) => void;
  const promise = new Promise<T>((res, rej) => {
    resolve = res;
    reject = rej;
  });
  return { promise, resolve, reject };
};

describe('Cross-Browser Report Remediation (APP-01 & APP-02)', () => {
  let queryClient: QueryClient;
  const originalMatchMedia = window.matchMedia;
  const originalInnerWidth = window.innerWidth;

  beforeEach(() => {
    vi.restoreAllMocks();
    clearCustomerBookingCountCache();

    useAuthStore.setState({
      user: {
        id: 'super-admin-1',
        name: 'Super Admin',
        email: 'admin@sevanest.in',
        role: 'SUPER_ADMIN',
        permissions: [
          PERMISSIONS.CUSTOMER_VIEW,
          PERMISSIONS.CUSTOMERS_MANAGE,
          PERMISSIONS.CUSTOMERS_MANAGE_STATUS,
        ],
      },
      isAuthenticated: true,
      isInitialized: true,
    });

    queryClient = new QueryClient({
      defaultOptions: {
        queries: {
          retry: false,
          gcTime: 0,
        },
      },
    });
  });

  afterEach(() => {
    window.matchMedia = originalMatchMedia;
    Object.defineProperty(window, 'innerWidth', {
      writable: true,
      configurable: true,
      value: originalInnerWidth,
    });
  });

  const renderPage = (initialEntry = '/customers') =>
    render(
      <QueryClientProvider client={queryClient}>
        <MemoryRouter initialEntries={[initialEntry]}>
          <CustomersListPage />
        </MemoryRouter>
      </QueryClientProvider>
    );

  // --------------------------------------------------------------------------
  // APP-01 (XB-ERR-003): Repository must propagate HTTP 500 instead of []
  // --------------------------------------------------------------------------
  describe('APP-01 (XB-ERR-003) — Repository HTTP 500 propagation', () => {
    const realRepo = new RealCustomerRepository();

    it('rethrows HTTP 500 on standard customer list request', async () => {
      vi.spyOn(httpClient, 'get').mockRejectedValueOnce(
        new ServerFailureError('Internal Server Error (500)')
      );

      await expect(realRepo.getCustomersPage({}, 1, 20)).rejects.toThrow(/500|Internal Server Error/i);
    });

    it('rethrows HTTP 500 on UUID customer lookup instead of returning empty list', async () => {
      const uuid = '01a1b0bd-a78b-71db-8763-71821cfdfc63';
      vi.spyOn(realRepo, 'getCustomerById').mockRejectedValueOnce(
        new ServerFailureError('Customer service unavailable (500)')
      );

      await expect(
        realRepo.getCustomersPage({ searchTerm: uuid }, 1, 20)
      ).rejects.toThrow(/500|unavailable/i);
    });

    it('returns empty page only when UUID customer lookup responds with 404', async () => {
      const uuid = '01a1b0bd-a78b-71db-8763-71821cfdfc63';
      vi.spyOn(realRepo, 'getCustomerById').mockRejectedValueOnce(
        new NotFoundError('Customer not found')
      );

      const res = await realRepo.getCustomersPage({ searchTerm: uuid }, 1, 20);
      expect(res.items).toEqual([]);
      expect(res.total).toBe(0);
    });

    it('rethrows HTTP 500 when locality filter scan fails on page 1', async () => {
      vi.spyOn(httpClient, 'get').mockRejectedValueOnce(
        new ServerFailureError('Database timeout (500)')
      );

      await expect(
        realRepo.getCustomersPage({ locality: 'Gachibowli' }, 1, 20)
      ).rejects.toThrow(/500|timeout/i);
    });
  });

  // --------------------------------------------------------------------------
  // APP-01 (XB-ERR-003): UI Error Handling & Retry Recovery
  // --------------------------------------------------------------------------
  describe('APP-01 (XB-ERR-003) — CustomersListPage HTTP 500 UI & Retry', () => {
    it('renders accessible error state with heading and Retry on cold-load HTTP 500, and recovers on Retry', async () => {
      const customer = createCustomer();
      const pageResult: CustomerPageResult = {
        items: [customer],
        total: 1,
        page: 1,
        limit: 20,
        hasMore: false,
      };

      const pageSpy = vi
        .spyOn(customerRepository, 'getCustomersPage')
        .mockRejectedValueOnce(new ServerFailureError('Internal Server Error: HTTP 500'))
        .mockResolvedValueOnce(pageResult);
      vi.spyOn(customerRepository, 'getCustomerBookingCount').mockResolvedValue(2);

      renderPage();

      const errorState = await screen.findByTestId('customers-error-state');
      expect(errorState).toHaveAttribute('role', 'alert');
      expect(screen.getByRole('heading', { name: /Customer Accounts & Households/i })).toBeInTheDocument();
      expect(errorState).toHaveTextContent(/Failed to load customer accounts/i);
      expect(errorState).toHaveTextContent(/HTTP 500/i);
      expect(
        screen.queryByText(/No customer accounts match your search and filter criteria/i)
      ).not.toBeInTheDocument();

      fireEvent.click(screen.getByRole('button', { name: /^Retry$/i }));

      expect(await screen.findByText('Anita Sharma')).toBeInTheDocument();
      expect(screen.queryByTestId('customers-error-state')).not.toBeInTheDocument();
      expect(pageSpy).toHaveBeenCalledTimes(2);
    });

    it('shows error banner with Retry and does NOT show success banner when Refresh fails with HTTP 500', async () => {
      const customer = createCustomer();
      const pageResult: CustomerPageResult = {
        items: [customer],
        total: 1,
        page: 1,
        limit: 20,
        hasMore: false,
      };

      vi.spyOn(customerRepository, 'getCustomersPage')
        .mockResolvedValueOnce(pageResult)
        .mockRejectedValueOnce(new ServerFailureError('Gateway Error 500'));
      vi.spyOn(customerRepository, 'getCustomerBookingCount').mockResolvedValue(2);

      renderPage();
      expect(await screen.findByText('Anita Sharma')).toBeInTheDocument();

      fireEvent.click(screen.getByRole('button', { name: 'Refresh' }));

      const banner = await screen.findByTestId('customers-error-banner');
      expect(banner).toHaveAttribute('role', 'alert');
      expect(banner).toHaveTextContent(/Failed to load customer accounts/i);
      expect(banner).toHaveTextContent(/Gateway Error 500/i);
      expect(screen.queryByTestId('customer-action-success-banner')).not.toBeInTheDocument();
      expect(screen.queryByText(/refreshed successfully/i)).not.toBeInTheDocument();
    });

    it('renders inline role="alert" with Retry button on mobile viewport error', async () => {
      Object.defineProperty(window, 'innerWidth', {
        writable: true,
        configurable: true,
        value: 390,
      });
      window.matchMedia = vi.fn().mockImplementation((query: string) => ({
        matches: query.includes('max-width'),
        media: query,
        onchange: null,
        addListener: vi.fn(),
        removeListener: vi.fn(),
        addEventListener: vi.fn(),
        removeEventListener: vi.fn(),
        dispatchEvent: vi.fn(),
      }));

      const customer = createCustomer();
      vi.spyOn(customerRepository, 'getCustomersPage')
        .mockRejectedValueOnce(new ServerFailureError('Mobile list load failed (500)'))
        .mockResolvedValueOnce({
          items: [customer],
          total: 1,
          page: 1,
          limit: 20,
          hasMore: false,
        });
      vi.spyOn(customerRepository, 'getCustomerBookingCount').mockResolvedValue(2);

      renderPage('/customers?search=Anita');

      const alerts = await screen.findAllByRole('alert');
      expect(alerts.some((el) => /Mobile list load failed/i.test(el.textContent || ''))).toBe(true);
      const retryButtons = screen.getAllByRole('button', { name: /^Retry$/i });
      expect(retryButtons.length).toBeGreaterThanOrEqual(1);

      fireEvent.click(retryButtons[0]);
      expect(await screen.findByTestId('customers-mobile-cards')).toBeInTheDocument();
      expect(screen.getByText('Anita Sharma')).toBeInTheDocument();
    });
  });

  // --------------------------------------------------------------------------
  // APP-02 (XB-ERR-004): Visible Loading Indicator for Delayed Responses
  // --------------------------------------------------------------------------
  describe('APP-02 (XB-ERR-004) — Delayed API loading feedback', () => {
    it('shows accessible loading spinner during delayed initial load and hides once resolved', async () => {
      const deferred = createDeferred<CustomerPageResult>();
      vi.spyOn(customerRepository, 'getCustomersPage').mockReturnValueOnce(deferred.promise);
      vi.spyOn(customerRepository, 'getCustomerBookingCount').mockResolvedValue(1);

      renderPage();

      const status = await screen.findByRole('status');
      expect(status).toHaveAttribute('aria-live', 'polite');
      expect(status).toHaveTextContent(/Loading customer directory/i);
      expect(screen.getByTestId('customer-table-scroll-container')).toHaveAttribute('aria-busy', 'true');
      expect(screen.getByRole('button', { name: 'Refresh' })).toBeDisabled();

      deferred.resolve({
        items: [createCustomer()],
        total: 1,
        page: 1,
        limit: 20,
        hasMore: false,
      });

      expect(await screen.findByText('Anita Sharma')).toBeInTheDocument();
      await waitFor(() => {
        expect(screen.queryByText(/Loading customer directory/i)).not.toBeInTheDocument();
      });
      expect(screen.getByTestId('customer-table-scroll-container')).toHaveAttribute('aria-busy', 'false');
      expect(screen.getByRole('button', { name: 'Refresh' })).not.toBeDisabled();
    });

    it('shows loading indicator, disables duplicate Refresh, and clears after delayed refetch succeeds', async () => {
      const firstPage: CustomerPageResult = {
        items: [createCustomer()],
        total: 1,
        page: 1,
        limit: 20,
        hasMore: false,
      };
      const deferredRefresh = createDeferred<CustomerPageResult>();
      const pageSpy = vi
        .spyOn(customerRepository, 'getCustomersPage')
        .mockResolvedValueOnce(firstPage)
        .mockReturnValueOnce(deferredRefresh.promise);
      vi.spyOn(customerRepository, 'getCustomerBookingCount').mockResolvedValue(2);

      renderPage();
      expect(await screen.findByText('Anita Sharma')).toBeInTheDocument();

      const refreshBtn = screen.getByRole('button', { name: 'Refresh' });
      fireEvent.click(refreshBtn);

      const indicator = await screen.findByTestId('customers-loading-indicator');
      expect(indicator).toHaveAttribute('role', 'status');
      expect(indicator).toHaveAttribute('aria-live', 'polite');
      expect(indicator).toHaveAttribute('aria-busy', 'true');
      expect(indicator).toHaveTextContent(/Loading customer records/i);
      expect(screen.getByTestId('customer-table-scroll-container')).toHaveAttribute('aria-busy', 'true');
      expect(refreshBtn).toBeDisabled();

      // Clicking again while disabled must not trigger a duplicate request
      fireEvent.click(refreshBtn);
      expect(pageSpy).toHaveBeenCalledTimes(2);

      deferredRefresh.resolve({
        items: [createCustomer({ name: 'Anita Sharma Updated' })],
        total: 1,
        page: 1,
        limit: 20,
        hasMore: false,
      });

      expect(await screen.findByText('Anita Sharma Updated')).toBeInTheDocument();
      await waitFor(() => {
        expect(screen.queryByTestId('customers-loading-indicator')).not.toBeInTheDocument();
      });
      expect(refreshBtn).not.toBeDisabled();
      expect(screen.getByTestId('customer-action-success-banner')).toBeInTheDocument();
    });

    it('hides loading indicator and shows error banner when delayed refetch fails with HTTP 500', async () => {
      const firstPage: CustomerPageResult = {
        items: [createCustomer()],
        total: 1,
        page: 1,
        limit: 20,
        hasMore: false,
      };
      const deferredRefresh = createDeferred<CustomerPageResult>();
      vi.spyOn(customerRepository, 'getCustomersPage')
        .mockResolvedValueOnce(firstPage)
        .mockReturnValueOnce(deferredRefresh.promise);
      vi.spyOn(customerRepository, 'getCustomerBookingCount').mockResolvedValue(2);

      renderPage();
      expect(await screen.findByText('Anita Sharma')).toBeInTheDocument();

      const refreshBtn = screen.getByRole('button', { name: 'Refresh' });
      fireEvent.click(refreshBtn);

      expect(await screen.findByTestId('customers-loading-indicator')).toBeInTheDocument();
      expect(refreshBtn).toBeDisabled();

      deferredRefresh.reject(new ServerFailureError('Delayed HTTP 500 error'));

      const banner = await screen.findByTestId('customers-error-banner');
      expect(banner).toHaveAttribute('role', 'alert');
      expect(banner).toHaveTextContent(/Delayed HTTP 500 error/i);
      await waitFor(() => {
        expect(screen.queryByTestId('customers-loading-indicator')).not.toBeInTheDocument();
      });
      expect(refreshBtn).not.toBeDisabled();
      expect(screen.queryByTestId('customer-action-success-banner')).not.toBeInTheDocument();
    });
  });
});
