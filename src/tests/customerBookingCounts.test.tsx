import React from 'react';
import { describe, it, expect, vi, beforeEach } from 'vitest';
import { render, screen, waitFor, fireEvent, act } from '@testing-library/react';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { MemoryRouter } from 'react-router-dom';
import { CustomersListPage } from '../features/customers/presentation/CustomersListPage';
import { CustomerDetailModal } from '../features/customers/presentation/CustomerDetailModal';
import {
  customerRepository,
  fetchCustomerBookingCount,
  clearCustomerBookingCountCache,
} from '../features/customers/data/customerRepository';
import { Customer, CustomerPageResult, CustomerDetail } from '../features/customers/domain/types';
import { useAuthStore } from '../core/auth/authStore';
import { PERMISSIONS } from '../core/rbac/permissions';
import { httpClient } from '../core/api/httpClient';

describe('Customer Management — Booking Counts Using Real Backend Data', () => {
  let queryClient: QueryClient;

  beforeEach(() => {
    vi.clearAllMocks();
    clearCustomerBookingCountCache();

    useAuthStore.setState({
      user: {
        id: 'ops-admin-1',
        name: 'Operations Admin',
        email: 'ops@sevanest.in',
        role: 'OPERATIONS_ADMIN',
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

  const renderWithProviders = (ui: React.ReactElement) => {
    return render(
      <QueryClientProvider client={queryClient}>
        <MemoryRouter>{ui}</MemoryRouter>
      </QueryClientProvider>
    );
  };

  const createMockCustomer = (overrides: Partial<Customer>): Customer => ({
    id: '01a1b0bd-a78b-71db-8763-71821cfdfc63',
    userId: '01a1b0bf-c69f-73bb-812d-bbb3d73fb4e0',
    name: 'Jack Sparrow',
    phone: '+91 87654 32109',
    maskedPhone: '+91 87*** **109',
    maskedEmail: 'j***@example.com',
    locality: 'Kondapur',
    status: 'ACTIVE',
    verificationStatus: 'VERIFIED',
    totalBookings: 0,
    registeredDate: '2026-11-20T10:00:00.000Z',
    ...overrides,
  });

  // --------------------------------------------------------------------------
  // Scenario 1: Customer with zero bookings
  // --------------------------------------------------------------------------
  it('Scenario 1: displays 0 for customer with zero bookings', async () => {
    const customer = createMockCustomer({
      id: 'cust-zero-1',
      userId: 'user-zero-1',
      name: 'Zero Bookings Customer',
    });

    const pageResult: CustomerPageResult = {
      items: [customer],
      total: 1,
      page: 1,
      limit: 20,
      hasMore: false,
    };

    vi.spyOn(customerRepository, 'getCustomersPage').mockResolvedValue(pageResult);
    const getCountSpy = vi.spyOn(customerRepository, 'getCustomerBookingCount').mockResolvedValue(0);

    renderWithProviders(<CustomersListPage />);

    expect(await screen.findByText('Zero Bookings Customer')).toBeInTheDocument();
    const cell = await screen.findByTestId(`customer-booking-count-${customer.id}`);
    expect(cell).toHaveTextContent('0');
    expect(getCountSpy).toHaveBeenCalledWith(customer.id, customer.userId);
  });

  // --------------------------------------------------------------------------
  // Scenario 2: Customer with one booking
  // --------------------------------------------------------------------------
  it('Scenario 2: displays 1 for customer with single booking', async () => {
    const customer = createMockCustomer({
      id: 'cust-one-1',
      userId: 'user-one-1',
      name: 'Single Booking Customer',
    });

    const pageResult: CustomerPageResult = {
      items: [customer],
      total: 1,
      page: 1,
      limit: 20,
      hasMore: false,
    };

    vi.spyOn(customerRepository, 'getCustomersPage').mockResolvedValue(pageResult);
    vi.spyOn(customerRepository, 'getCustomerBookingCount').mockResolvedValue(1);

    renderWithProviders(<CustomersListPage />);

    expect(await screen.findByText('Single Booking Customer')).toBeInTheDocument();
    const cell = await screen.findByTestId(`customer-booking-count-${customer.id}`);
    expect(cell).toHaveTextContent('1');
  });

  // --------------------------------------------------------------------------
  // Scenario 3: Customer with multiple bookings
  // --------------------------------------------------------------------------
  it('Scenario 3: displays 5 for customer with multiple bookings', async () => {
    const customer = createMockCustomer({
      id: 'cust-multi-1',
      userId: 'user-multi-1',
      name: 'Multiple Bookings Customer',
    });

    const pageResult: CustomerPageResult = {
      items: [customer],
      total: 1,
      page: 1,
      limit: 20,
      hasMore: false,
    };

    vi.spyOn(customerRepository, 'getCustomersPage').mockResolvedValue(pageResult);
    vi.spyOn(customerRepository, 'getCustomerBookingCount').mockResolvedValue(5);

    renderWithProviders(<CustomersListPage />);

    expect(await screen.findByText('Multiple Bookings Customer')).toBeInTheDocument();
    const cell = await screen.findByTestId(`customer-booking-count-${customer.id}`);
    expect(cell).toHaveTextContent('5');
  });

  // --------------------------------------------------------------------------
  // Scenario 4: Different customers with different booking counts
  // --------------------------------------------------------------------------
  it('Scenario 4: associates each respective customer with their unique booking counts', async () => {
    const customerA = createMockCustomer({
      id: 'cust-a',
      userId: 'user-a',
      name: 'Customer A (Zero)',
    });
    const customerB = createMockCustomer({
      id: 'cust-b',
      userId: 'user-b',
      name: 'Customer B (Three)',
    });
    const customerC = createMockCustomer({
      id: 'cust-c',
      userId: 'user-c',
      name: 'Customer C (Seven)',
    });

    const pageResult: CustomerPageResult = {
      items: [customerA, customerB, customerC],
      total: 3,
      page: 1,
      limit: 20,
      hasMore: false,
    };

    vi.spyOn(customerRepository, 'getCustomersPage').mockResolvedValue(pageResult);
    vi.spyOn(customerRepository, 'getCustomerBookingCount').mockImplementation(async (id: string) => {
      if (id === 'cust-a') return 0;
      if (id === 'cust-b') return 3;
      if (id === 'cust-c') return 7;
      return 0;
    });

    renderWithProviders(<CustomersListPage />);

    expect(await screen.findByText('Customer A (Zero)')).toBeInTheDocument();
    expect(await screen.findByText('Customer B (Three)')).toBeInTheDocument();
    expect(await screen.findByText('Customer C (Seven)')).toBeInTheDocument();

    const cellA = await screen.findByTestId(`customer-booking-count-${customerA.id}`);
    const cellB = await screen.findByTestId(`customer-booking-count-${customerB.id}`);
    const cellC = await screen.findByTestId(`customer-booking-count-${customerC.id}`);

    expect(cellA).toHaveTextContent('0');
    expect(cellB).toHaveTextContent('3');
    expect(cellC).toHaveTextContent('7');
  });

  // --------------------------------------------------------------------------
  // Scenario 5: Correct customer ID mapping (customerUserId vs customer.id)
  // --------------------------------------------------------------------------
  it('Scenario 5: uses customer.userId as customerUserId for backend booking endpoint query', async () => {
    const customerProfileId = 'profile-uuid-001';
    const customerUserUuid = 'auth-user-uuid-999';

    const httpGetSpy = vi.spyOn(httpClient, 'get').mockResolvedValue({
      data: {
        data: [{ id: 'b-1', status: 'ACTIVE' }],
        meta: { page: 1, limit: 1, total: 4 },
      },
    });

    const count = await fetchCustomerBookingCount(customerProfileId, customerUserUuid);

    expect(count).toBe(4);
    expect(httpGetSpy).toHaveBeenCalledWith('/admin/bookings', {
      params: {
        customerUserId: customerUserUuid,
        limit: 1,
      },
    });
  });

  // --------------------------------------------------------------------------
  // Scenario 6: Duplicate booking prevention
  // --------------------------------------------------------------------------
  it('Scenario 6: prevents duplicate booking counting via meta.total and distinct fallback IDs', async () => {
    // When meta.total is available, it provides the authoritative count
    vi.spyOn(httpClient, 'get').mockResolvedValueOnce({
      data: {
        data: [
          { id: 'b-1', status: 'COMPLETED' },
          { id: 'b-1', status: 'COMPLETED' }, // Duplicate item in response list
        ],
        meta: { page: 1, limit: 1, total: 2 },
      },
    });

    const countWithMeta = await fetchCustomerBookingCount('cust-dup-1', 'user-dup-1');
    expect(countWithMeta).toBe(2);

    // Fallback without meta.total deduplicates IDs in the list
    clearCustomerBookingCountCache();
    vi.spyOn(httpClient, 'get').mockResolvedValueOnce({
      data: {
        data: [
          { id: 'b-100', status: 'COMPLETED' },
          { id: 'b-100', status: 'COMPLETED' }, // Duplicate in array
          { id: 'b-200', status: 'ACTIVE' },
        ],
      },
    });

    const countWithoutMeta = await fetchCustomerBookingCount('cust-dup-2', 'user-dup-2');
    expect(countWithoutMeta).toBe(2); // Deduplicated 2 unique bookings, not 3
  });

  // --------------------------------------------------------------------------
  // Scenario 7: Booking API pagination (meta.total independence from page limit)
  // --------------------------------------------------------------------------
  it('Scenario 7: accurately reports total bookings regardless of API page limit', async () => {
    // Response has limit=1 with only 1 item returned, but meta.total=42
    vi.spyOn(httpClient, 'get').mockResolvedValueOnce({
      data: {
        data: [{ id: 'b-recent', serviceCategory: 'Elderly Care' }],
        meta: { page: 1, limit: 1, total: 42, totalPages: 42 },
      },
    });

    const total = await fetchCustomerBookingCount('cust-paginated', 'user-paginated');
    expect(total).toBe(42);
  });

  // --------------------------------------------------------------------------
  // Scenario 8: Booking API failure (must not misleadingly display 0)
  // --------------------------------------------------------------------------
  it('Scenario 8: displays graceful error indicator (—) and does NOT show 0 when API fails', async () => {
    const customer = createMockCustomer({
      id: 'cust-err-1',
      userId: 'user-err-1',
      name: 'API Error Customer',
    });

    const pageResult: CustomerPageResult = {
      items: [customer],
      total: 1,
      page: 1,
      limit: 20,
      hasMore: false,
    };

    vi.spyOn(customerRepository, 'getCustomersPage').mockResolvedValue(pageResult);
    // Booking API throws a 500 error
    vi.spyOn(customerRepository, 'getCustomerBookingCount').mockRejectedValue(
      new Error('500 Internal Server Error: Database timeout')
    );

    renderWithProviders(<CustomersListPage />);

    expect(await screen.findByText('API Error Customer')).toBeInTheDocument();

    // Verify error state is rendered with danger indicator
    const errorEl = await screen.findByTestId(`customer-booking-count-error-${customer.id}`);
    expect(errorEl).toBeInTheDocument();
    expect(errorEl).toHaveTextContent('—');
    expect(errorEl).toHaveAttribute('title', 'Failed to load booking count from server');

    // Confirm it does NOT show 0
    expect(screen.queryByTestId(`customer-booking-count-${customer.id}`)).toBeNull();
  });

  // --------------------------------------------------------------------------
  // Scenario 9: Loading and empty states
  // --------------------------------------------------------------------------
  it('Scenario 9: renders loading indicator while fetching, and handles empty directory gracefully', async () => {
    const customer = createMockCustomer({
      id: 'cust-load-1',
      userId: 'user-load-1',
      name: 'Loading Customer',
      totalBookings: undefined as unknown as number,
    });

    const pageResult: CustomerPageResult = {
      items: [customer],
      total: 1,
      page: 1,
      limit: 20,
      hasMore: false,
    };

    let resolvePromise!: (val: number) => void;
    const delayedPromise = new Promise<number>((resolve) => {
      resolvePromise = resolve;
    });

    vi.spyOn(customerRepository, 'getCustomersPage').mockResolvedValue(pageResult);
    vi.spyOn(customerRepository, 'getCustomerBookingCount').mockReturnValue(delayedPromise);

    const { unmount } = renderWithProviders(<CustomersListPage />);

    expect(await screen.findByText('Loading Customer')).toBeInTheDocument();

    // Loading indicator is visible
    const loadingEl = await screen.findByTestId(`customer-booking-count-loading-${customer.id}`);
    expect(loadingEl).toBeInTheDocument();
    expect(loadingEl).toHaveTextContent('...');

    // Now resolve
    await act(async () => {
      resolvePromise(3);
    });

    const resolvedEl = await screen.findByTestId(`customer-booking-count-${customer.id}`);
    expect(resolvedEl).toHaveTextContent('3');

    unmount();

    // Empty state test
    vi.spyOn(customerRepository, 'getCustomersPage').mockResolvedValue({
      items: [],
      total: 0,
      page: 1,
      limit: 20,
      hasMore: false,
    });

    renderWithProviders(<CustomersListPage />);
    expect(await screen.findByText(/No customer accounts match your search/i)).toBeInTheDocument();
  });

  // --------------------------------------------------------------------------
  // Scenario 10: Correct counts after refreshing customer data
  // --------------------------------------------------------------------------
  it('Scenario 10: reloads fresh booking counts when directory refresh is triggered', async () => {
    const customer = createMockCustomer({
      id: 'cust-refresh-1',
      userId: 'user-refresh-1',
      name: 'Refreshable Customer',
    });

    const pageResult: CustomerPageResult = {
      items: [customer],
      total: 1,
      page: 1,
      limit: 20,
      hasMore: false,
    };

    vi.spyOn(customerRepository, 'getCustomersPage').mockResolvedValue(pageResult);
    const countMock = vi.spyOn(customerRepository, 'getCustomerBookingCount')
      .mockResolvedValueOnce(2) // Initial count: 2
      .mockResolvedValueOnce(5); // Updated count after refresh: 5

    renderWithProviders(<CustomersListPage />);

    expect(await screen.findByText('Refreshable Customer')).toBeInTheDocument();
    const countEl = await screen.findByTestId(`customer-booking-count-${customer.id}`);
    expect(countEl).toHaveTextContent('2');

    // Trigger Refresh button (exact match for "Refresh")
    const refreshBtn = screen.getByRole('button', { name: /^Refresh$/i });
    fireEvent.click(refreshBtn);

    // After refresh, the updated booking count (5) is displayed
    await waitFor(() => {
      const refreshedCountEl = screen.getByTestId(`customer-booking-count-${customer.id}`);
      expect(refreshedCountEl).toHaveTextContent('5');
    });

    expect(countMock).toHaveBeenCalledTimes(2);
  });

  // --------------------------------------------------------------------------
  // Additional: Sorting by totalBookings accurately orders records
  // --------------------------------------------------------------------------
  it('correctly sorts customer records by resolved total booking counts', async () => {
    const cust1 = createMockCustomer({
      id: 'cust-sort-1',
      userId: 'user-sort-1',
      name: 'Customer 1 Booking',
    });
    const cust8 = createMockCustomer({
      id: 'cust-sort-8',
      userId: 'user-sort-8',
      name: 'Customer 8 Bookings',
    });
    const cust3 = createMockCustomer({
      id: 'cust-sort-3',
      userId: 'user-sort-3',
      name: 'Customer 3 Bookings',
    });

    const pageResult: CustomerPageResult = {
      items: [cust1, cust8, cust3],
      total: 3,
      page: 1,
      limit: 20,
      hasMore: false,
    };

    vi.spyOn(customerRepository, 'getCustomersPage').mockResolvedValue(pageResult);
    vi.spyOn(customerRepository, 'getCustomerBookingCount').mockImplementation(async (id: string) => {
      if (id === 'cust-sort-1') return 1;
      if (id === 'cust-sort-8') return 8;
      if (id === 'cust-sort-3') return 3;
      return 0;
    });

    renderWithProviders(<CustomersListPage />);

    expect(await screen.findByText('Customer 1 Booking')).toBeInTheDocument();
    expect(await screen.findByText('Customer 8 Bookings')).toBeInTheDocument();
    expect(await screen.findByText('Customer 3 Bookings')).toBeInTheDocument();

    // Select "Sort: Most Bookings"
    const sortSelect = screen.getByLabelText(/Sort customer records/i, { selector: 'select' });
    fireEvent.change(sortSelect, { target: { value: 'totalBookings-desc' } });

    await waitFor(() => {
      const rows = document.querySelectorAll('tbody tr');
      expect(rows[0]).toHaveTextContent('Customer 8 Bookings');
      expect(rows[1]).toHaveTextContent('Customer 3 Bookings');
      expect(rows[2]).toHaveTextContent('Customer 1 Booking');
    });
  });

  // --------------------------------------------------------------------------
  // Additional: Detail Modal synchronization with totalBookings
  // --------------------------------------------------------------------------
  it('CustomerDetailModal displays total booking count synchronized with backend meta.total', async () => {
    const detailCustomer: CustomerDetail = {
      ...createMockCustomer({
        id: 'C-DETAIL-1',
        name: 'Detail Modal Customer',
        totalBookings: 8,
      }),
      fullAddress: 'Plot 42, Hitec City, Hyderabad',
      activeBookings: 2,
      totalSpendINR: 8500,
      openGrievances: 0,
      notes: [],
      bookings: [
        {
          bookingId: 'B-001',
          category: 'House Cleaning',
          workerName: 'Laxmi Devi',
          status: 'ACTIVE',
          date: '2026-11-25T10:00:00.000Z',
        },
      ],
    };

    vi.spyOn(customerRepository, 'getCustomerById').mockResolvedValue(detailCustomer);

    renderWithProviders(
      <CustomerDetailModal
        customerId="C-DETAIL-1"
        onClose={vi.fn()}
      />
    );

    expect(await screen.findByText('Detail Modal Customer')).toBeInTheDocument();

    // The modal shows "View All (8)" on the overview tab, and "Total: 8 Records" on the bookings tab
    expect(screen.getByText(/View All \(8\)/i)).toBeInTheDocument();

    // Switch to bookings tab
    fireEvent.click(screen.getByText(/2\. Bookings & History/i));
    expect(await screen.findByText(/Total: 8 Records/i)).toBeInTheDocument();
  });
});
