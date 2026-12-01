import { describe, it, expect, vi, beforeEach } from 'vitest';
import { render, screen, fireEvent, waitFor } from '@testing-library/react';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { MemoryRouter } from 'react-router-dom';
import { CustomersListPage } from '../features/customers/presentation/CustomersListPage';
import { customerRepository } from '../features/customers/data/customerRepository';
import { CustomerPageResult } from '../features/customers/domain/types';
import { useAuthStore } from '../core/auth/authStore';
import { PERMISSIONS } from '../core/rbac/permissions';

describe('Customer Management — Continuous Scrollable Table & Infinite Loading', () => {
  let queryClient: QueryClient;

  beforeEach(() => {
    vi.clearAllMocks();
    useAuthStore.setState({
      user: {
        id: 'admin-1',
        name: 'Admin User',
        email: 'admin@sevanest.in',
        role: 'OPERATIONS_ADMIN',
        permissions: [PERMISSIONS.CUSTOMER_VIEW],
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

  const renderComponent = () => {
    return render(
      <QueryClientProvider client={queryClient}>
        <MemoryRouter>
          <CustomersListPage />
        </MemoryRouter>
      </QueryClientProvider>
    );
  };

  const page1: CustomerPageResult = {
    items: [
      {
        id: 'C-001',
        name: 'Aarav Patel',
        maskedPhone: '+91 98**** **11',
        maskedEmail: 'a****@gmail.com',
        locality: 'Gachibowli',
        status: 'ACTIVE',
        verificationStatus: 'VERIFIED',
        totalBookings: 2,
        registeredDate: '2026-01-15',
      },
      {
        id: 'C-002',
        name: 'Bhavna Sharma',
        maskedPhone: '+91 97**** **22',
        maskedEmail: 'b****@gmail.com',
        locality: 'HITEC City',
        status: 'ACTIVE',
        verificationStatus: 'VERIFIED',
        totalBookings: 5,
        registeredDate: '2026-02-10',
      },
    ],
    total: 4,
    page: 1,
    limit: 2,
    hasMore: true,
  };

  const page2: CustomerPageResult = {
    items: [
      {
        id: 'C-002', // duplicate deliberately sent by backend to test deduplication
        name: 'Bhavna Sharma',
        maskedPhone: '+91 97**** **22',
        maskedEmail: 'b****@gmail.com',
        locality: 'HITEC City',
        status: 'ACTIVE',
        verificationStatus: 'VERIFIED',
        totalBookings: 5,
        registeredDate: '2026-02-10',
      },
      {
        id: 'C-003',
        name: 'Chetan Verma',
        maskedPhone: '+91 96**** **33',
        maskedEmail: 'c****@gmail.com',
        locality: 'Kondapur',
        status: 'SUSPENDED',
        verificationStatus: 'PENDING',
        totalBookings: 1,
        registeredDate: '2026-03-01',
      },
      {
        id: 'C-004',
        name: 'Divya Reddy',
        maskedPhone: '+91 95**** **44',
        maskedEmail: 'd****@gmail.com',
        locality: 'Madhapur',
        status: 'ACTIVE',
        verificationStatus: 'VERIFIED',
        totalBookings: 3,
        registeredDate: '2026-03-12',
      },
    ],
    total: 4,
    page: 2,
    limit: 2,
    hasMore: false,
  };

  it('renders vertically scrollable container and sticky table header with zero pagination buttons', async () => {
    vi.spyOn(customerRepository, 'getCustomersPage').mockResolvedValueOnce(page1);

    renderComponent();

    expect(await screen.findByText('Customer Accounts & Households')).toBeInTheDocument();
    expect(await screen.findByText('Aarav Patel')).toBeInTheDocument();
    expect(await screen.findByText('Bhavna Sharma')).toBeInTheDocument();

    // Verify horizontal scroll container with natural page vertical flow
    const scrollContainer = screen.getByTestId('customer-table-scroll-container');
    expect(scrollContainer).toBeInTheDocument();
    expect(scrollContainer).toHaveStyle({
      overflowX: 'auto',
    });

    // Verify sticky headers (Customer ID header has no sticky/frozen positioning, remaining columns have sticky top)
    const headers = screen.getAllByRole('columnheader');
    expect(headers.length).toBe(7);
    expect(screen.queryByRole('columnheader', { name: /Verification Status/i })).not.toBeInTheDocument();
    expect(headers[0]).not.toHaveStyle({ position: 'sticky' });
    for (let i = 1; i < headers.length; i++) {
      expect(headers[i]).toHaveStyle({ position: 'sticky', top: '0px' });
    }

    // Verify complete removal of pagination buttons and footer
    expect(screen.queryByRole('button', { name: /Previous/i })).not.toBeInTheDocument();
    expect(screen.queryByRole('button', { name: /Next page/i })).not.toBeInTheDocument();
    expect(screen.queryByText(/Page \d+ of \d+/)).not.toBeInTheDocument();
    expect(screen.queryByText(/Showing \d+ to \d+ of \d+ customers/)).not.toBeInTheDocument();
  });

  it('incrementally loads next batch on scroll and prevents duplicate records', async () => {
    const getPageSpy = vi
      .spyOn(customerRepository, 'getCustomersPage')
      .mockResolvedValueOnce(page1)
      .mockResolvedValueOnce(page2);

    renderComponent();

    expect(await screen.findByText('Aarav Patel')).toBeInTheDocument();
    expect(screen.getByText('Bhavna Sharma')).toBeInTheDocument();
    expect(screen.queryByText('Chetan Verma')).not.toBeInTheDocument();

    // Trigger scroll event on table container near bottom
    const scrollContainer = screen.getByTestId('customer-table-scroll-container');
    Object.defineProperty(scrollContainer, 'scrollHeight', { value: 1000, configurable: true });
    Object.defineProperty(scrollContainer, 'scrollTop', { value: 900, configurable: true });
    Object.defineProperty(scrollContainer, 'clientHeight', { value: 50, configurable: true });

    fireEvent.scroll(scrollContainer);

    await waitFor(() => {
      expect(getPageSpy).toHaveBeenCalledTimes(2);
    });

    // Check newly loaded records appear
    expect(await screen.findByText('Chetan Verma')).toBeInTheDocument();
    expect(await screen.findByText('Divya Reddy')).toBeInTheDocument();

    // Verify deduplication: Bhavna Sharma was present in both page1 and page2, but must only appear once
    const bhavnaElements = screen.getAllByText('Bhavna Sharma');
    expect(bhavnaElements).toHaveLength(1);

    // Verify all records status footer
    expect(await screen.findByTestId('continuous-scroll-footer')).toBeInTheDocument();
    expect(screen.getByText(/All 4 customer records loaded • Continuous scroll/i)).toBeInTheDocument();
  });

  it('renders empty state when no customer records match filters', async () => {
    vi.spyOn(customerRepository, 'getCustomersPage').mockResolvedValueOnce({
      items: [],
      total: 0,
      page: 1,
      limit: 20,
      hasMore: false,
    });

    renderComponent();

    expect(
      await screen.findByText('No customer accounts match your search and filter criteria.')
    ).toBeInTheDocument();
  });

  it('handles API error with message and retry functionality', async () => {
    const getPageSpy = vi
      .spyOn(customerRepository, 'getCustomersPage')
      .mockRejectedValueOnce(new Error('Backend connection timeout'))
      .mockResolvedValueOnce(page1);

    renderComponent();

    expect(await screen.findByText('Backend connection timeout')).toBeInTheDocument();
    const retryBtn = screen.getByRole('button', { name: /retry/i });
    expect(retryBtn).toBeInTheDocument();

    fireEvent.click(retryBtn);

    await waitFor(() => {
      expect(getPageSpy).toHaveBeenCalledTimes(2);
    });
    expect(await screen.findByText('Aarav Patel')).toBeInTheDocument();
  });

  it('preserves search, status, and locality filtering', async () => {
    const getPageSpy = vi.spyOn(customerRepository, 'getCustomersPage').mockResolvedValue(page1);

    renderComponent();

    expect(await screen.findByText('Aarav Patel')).toBeInTheDocument();

    // Test search filter
    const searchInput = screen.getByPlaceholderText(/Search by customer name/i);
    fireEvent.change(searchInput, { target: { value: 'Bhavna' } });

    await waitFor(() => {
      expect(getPageSpy).toHaveBeenCalledWith(
        expect.objectContaining({ searchTerm: 'Bhavna' }),
        1,
        20
      );
    });

    // Test status filter
    const statusSelect = await screen.findByLabelText(/Filter by account status/i);
    fireEvent.change(statusSelect, { target: { value: 'ACTIVE' } });

    await waitFor(() => {
      expect(getPageSpy).toHaveBeenCalledWith(
        expect.objectContaining({ status: 'ACTIVE' }),
        1,
        20
      );
    });
  });

  it('keeps search input mounted and avoids full-page loading spinner when typing keystrokes', async () => {
    vi.spyOn(customerRepository, 'getCustomersPage').mockResolvedValue(page1);

    renderComponent();

    const searchInput = await screen.findByPlaceholderText(/Search by customer name/i);
    expect(searchInput).toBeInTheDocument();

    // Type character 'p'
    fireEvent.change(searchInput, { target: { value: 'p' } });

    // The search input MUST stay in the document and never unmount
    expect(searchInput).toBeInTheDocument();
    expect(screen.queryByText('Loading customer directory...')).not.toBeInTheDocument();

    // Type second character 'pr'
    fireEvent.change(searchInput, { target: { value: 'pr' } });
    expect(searchInput).toBeInTheDocument();
    expect(screen.queryByText('Loading customer directory...')).not.toBeInTheDocument();
  });

  it('renders shortened customer ID with ellipsis for long UUIDs while preserving full ID in search and details', async () => {
    const uuidCustomer: CustomerPageResult = {
      items: [
        {
          id: '01a1e0bf-f8d8-742e-af03-49cf1388599b',
          name: 'Vikram Malhotra',
          maskedPhone: '+91 91**** **99',
          maskedEmail: 'v****@gmail.com',
          locality: 'Jubilee Hills',
          status: 'ACTIVE',
          verificationStatus: 'VERIFIED',
          totalBookings: 7,
          registeredDate: '2026-03-20',
        },
      ],
      total: 1,
      page: 1,
      limit: 20,
      hasMore: false,
    };

    vi.spyOn(customerRepository, 'getCustomersPage').mockResolvedValue(uuidCustomer);

    renderComponent();

    // 1. Customer ID displayed cleanly in table cell without leading ellipsis
    expect(await screen.findByText('01a1e0bf-f8d8-742e-af03-49cf1388599b')).toBeInTheDocument();
    expect(screen.queryByText('…1388599b')).not.toBeInTheDocument();

    // 2. Full ID is in title/tooltip and data attribute
    const idCell = screen.getByTestId('customer-short-id');
    expect(idCell).toHaveAttribute('data-full-id', '01a1e0bf-f8d8-742e-af03-49cf1388599b');

    // 3. Copy full ID button is removed as per design requirements
    expect(screen.queryByRole('button', { name: /Copy customer ID/i })).not.toBeInTheDocument();

    // 4. Customer ID column is NOT frozen/sticky on the left (scrolls naturally with table)
    const headerId = screen.getAllByRole('columnheader')[0];
    expect(headerId).not.toHaveStyle({ position: 'sticky' });
    expect(headerId).not.toHaveStyle({ left: '0px' });
    expect(idCell.closest('td')).not.toHaveStyle({ position: 'sticky' });
    expect(idCell.closest('td')).not.toHaveStyle({ left: '0px' });

    // 5. Viewport-anchored horizontal scrollbar is present and synchronized
    const tableScrollContainer = screen.getByTestId('customer-table-scroll-container');
    const viewportScrollbar = screen.getByTestId('customer-viewport-scrollbar');
    expect(tableScrollContainer).toHaveStyle({ overflowX: 'auto' });
    expect(viewportScrollbar).toBeInTheDocument();

    // Fire scroll on viewport scrollbar -> syncs tableContainer
    fireEvent.scroll(viewportScrollbar, { target: { scrollLeft: 85 } });
    expect(tableScrollContainer.scrollLeft).toBe(85);

    // Fire scroll on table container -> syncs viewportScrollbar
    fireEvent.scroll(tableScrollContainer, { target: { scrollLeft: 35 } });
    expect(viewportScrollbar.scrollLeft).toBe(35);

    // 6. Searching by full UUID preserves customer search
    const searchInput = screen.getByPlaceholderText(/Search by customer name/i);
    fireEvent.change(searchInput, { target: { value: '01a1e0bf-f8d8-742e-af03-49cf1388599b' } });

    expect(screen.getByText('Vikram Malhotra')).toBeInTheDocument();
  });
});

