import { describe, it, expect, vi, beforeEach } from 'vitest';
import { render, screen, fireEvent, waitFor } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { MemoryRouter } from 'react-router-dom';
import { CustomersListPage } from '../features/customers/presentation/CustomersListPage';
import { RealCustomerRepository, customerRepository } from '../features/customers/data/customerRepository';
import { useAuthStore } from '../core/auth/authStore';
import { httpClient } from '../core/api/httpClient';
import { PERMISSIONS } from '../core/rbac/permissions';

interface RawTestCustomer {
  id: string;
  userId: string;
  name: string;
  email: string;
  mobile: string;
  locality?: string;
  city?: string;
  accountStatus: 'ACTIVE' | 'SUSPENDED';
  verificationStatus: 'VERIFIED' | 'PENDING';
  createdAt: string;
}

function buildBackendCustomersDataset(): RawTestCustomer[] {
  const list: RawTestCustomer[] = [
    {
      id: '01a23f70-f728-7059-8ae0-2b662658160f',
      userId: 'usr-qa-01',
      name: 'QA Functional Customer',
      email: 'qa.functional@example.com',
      mobile: '+919000009951',
      city: 'Hyderabad',
      accountStatus: 'ACTIVE',
      verificationStatus: 'VERIFIED',
      createdAt: '2026-12-04T05:04:57.640Z',
    },
    {
      id: '01a23b55-84fb-7236-ac10-05db1e57a664',
      userId: 'usr-hyd-02',
      name: 'Anand Sharma',
      email: 'anand.sharma@example.com',
      mobile: '+919845012312',
      locality: 'Kondapur',
      city: 'Hyderabad',
      accountStatus: 'SUSPENDED',
      verificationStatus: 'VERIFIED',
      createdAt: '2026-12-03T10:00:00.000Z',
    },
    {
      id: '01a23b54-624c-73ad-8997-e1546ce3d318',
      userId: 'usr-blr-03',
      name: 'Meera Nair',
      email: 'meera.nair@example.com',
      mobile: '+919745023444',
      locality: 'Indiranagar',
      city: 'Bengaluru',
      accountStatus: 'ACTIVE',
      verificationStatus: 'VERIFIED',
      createdAt: '2026-12-02T10:00:00.000Z',
    },
  ];
  // Pad to 25 total records so pagination (> 20) can be tested
  for (let i = 4; i <= 25; i++) {
    list.push({
      id: `01a20000-0000-7000-8000-0000000000${String(i).padStart(2, '0')}`,
      userId: `usr-extra-${i}`,
      name: `Household User ${i}`,
      email: `user${i}@example.com`,
      mobile: `+9191111000${String(i).padStart(2, '0')}`,
      locality: i <= 10 ? 'Gachibowli' : 'Madhapur',
      city: i <= 15 ? 'Hyderabad' : 'Pune',
      accountStatus: i % 5 === 0 ? 'SUSPENDED' : 'ACTIVE',
      verificationStatus: 'VERIFIED',
      createdAt: `2026-11-${String((i % 28) + 1).padStart(2, '0')}T10:00:00.000Z`,
    });
  }
  return list;
}

function setupBackendHttpMock(dataset: RawTestCustomer[]) {
  return vi.spyOn(httpClient, 'get').mockImplementation(async (url: string, config?: unknown) => {
    if (url === '/admin/customers') {
      const params = (config as { params?: Record<string, unknown> } | undefined)?.params || {};
      let filtered = [...dataset];

      if (params.accountStatus) {
        filtered = filtered.filter((c) => c.accountStatus === params.accountStatus);
      }
      if (params.name) {
        const q = String(params.name).toLowerCase();
        filtered = filtered.filter((c) => c.name.toLowerCase().includes(q));
      }
      if (params.city) {
        const q = String(params.city).toLowerCase();
        filtered = filtered.filter((c) => (c.city || '').toLowerCase() === q);
      }
      if (params.mobile) {
        const m = String(params.mobile).replace(/\D/g, '');
        filtered = filtered.filter((c) => c.mobile.replace(/\D/g, '').endsWith(m));
      }

      const page = Number(params.page || 1);
      const limit = Number(params.limit || 20);
      const slice = filtered.slice((page - 1) * limit, page * limit);
      // Mirror live summary contract where city/addresses are omitted unless fetched by ID
      const stripped = slice.map(({ city: _c, ...rest }) => rest);

      return {
        data: {
          data: stripped,
          meta: { page, limit, total: filtered.length },
        },
      } as never;
    }

    if (url.startsWith('/admin/customers/')) {
      const id = decodeURIComponent(url.replace('/admin/customers/', ''));
      const found = dataset.find((c) => c.id === id || c.userId === id);
      if (found) {
        return { data: found } as never;
      }
    }

    if (url === '/admin/bookings') {
      return { data: { data: [], meta: { total: 0 } } } as never;
    }

    return { data: { data: [] } } as never;
  });
}

function renderCustomersPage() {
  const queryClient = new QueryClient({
    defaultOptions: {
      queries: { retry: false, gcTime: 0 },
    },
  });

  return render(
    <QueryClientProvider client={queryClient}>
      <MemoryRouter initialEntries={['/customers']}>
        <CustomersListPage />
      </MemoryRouter>
    </QueryClientProvider>
  );
}

describe('Customer Accounts & Households Search Functionality', () => {
  beforeEach(() => {
    vi.restoreAllMocks();
    useAuthStore.setState({
      user: {
        id: 'staff-se-01',
        name: 'Support Executive',
        email: 'support.executive@sevanest.example.com',
        role: 'SUPPORT_EXECUTIVE',
        permissions: [
          PERMISSIONS.DASHBOARD_VIEW,
          PERMISSIONS.CUSTOMER_VIEW,
          PERMISSIONS.CUSTOMERS_MANAGE,
          PERMISSIONS.SUPPORT_VIEW,
        ],
      },
      accessToken: 'test-token',
      isAuthenticated: true,
      isLoading: false,
      isInitialized: true,
    });
  });

  it('RealCustomerRepository searches by locality city (Hyderabad), name, full/partial ID, mobile, case-insensitively with whitespace trimming and filters', async () => {
    const dataset = buildBackendCustomersDataset();
    setupBackendHttpMock(dataset);
    const repo = new RealCustomerRepository();

    // 4 & 5 & 6. Locality search "  hyderabad  " falls back to city=Hyderabad and matches all 14 Hyderabad records
    const hydPage1 = await repo.getCustomersPage({ searchTerm: '  hyderabad  ', status: 'ALL', locality: 'ALL' }, 1, 20);
    expect(hydPage1.total).toBe(14);
    expect(hydPage1.items.map((c) => c.name)).toContain('QA Functional Customer');
    expect(hydPage1.items.map((c) => c.name)).toContain('Anand Sharma');
    expect(hydPage1.items.map((c) => c.name)).not.toContain('Meera Nair');

    // 1. Search by customer name (case-insensitive)
    const byName = await repo.getCustomersPage({ searchTerm: 'meera nair' }, 1, 20);
    expect(byName.items.map((c) => c.name)).toEqual(['Meera Nair']);

    // 2. Search by full Customer ID and partial Customer ID
    const byFullUuid = await repo.getCustomersPage({ searchTerm: '01a23f70-f728-7059-8ae0-2b662658160f' }, 1, 20);
    expect(byFullUuid.items.map((c) => c.name)).toEqual(['QA Functional Customer']);

    const byPartialId = await repo.getCustomersPage({ searchTerm: '01a23b54' }, 1, 20);
    expect(byPartialId.items.map((c) => c.name)).toEqual(['Meera Nair']);

    // 3. Search by full & partial mobile number
    const byFullMobile = await repo.getCustomersPage({ searchTerm: '+91 90000 09951' }, 1, 20);
    expect(byFullMobile.items.map((c) => c.name)).toEqual(['QA Functional Customer']);

    const byPartialMobile = await repo.getCustomersPage({ searchTerm: '09951' }, 1, 20);
    expect(byPartialMobile.items.map((c) => c.name)).toEqual(['QA Functional Customer']);

    // 7. Combined with Status filter (Hyderabad + SUSPENDED)
    const hydSuspended = await repo.getCustomersPage({ searchTerm: 'Hyderabad', status: 'SUSPENDED' }, 1, 20);
    expect(hydSuspended.items.length).toBeGreaterThan(0);
    expect(hydSuspended.items.every((c) => c.status === 'SUSPENDED')).toBe(true);
    expect(hydSuspended.items.map((c) => c.name)).toContain('Anand Sharma');
    expect(hydSuspended.items.map((c) => c.name)).not.toContain('QA Functional Customer');

    // 8. Combined with Locality filter (Hyderabad + Kondapur cluster)
    const hydKondapur = await repo.getCustomersPage({ searchTerm: 'Hyderabad', locality: 'Kondapur' }, 1, 20);
    expect(hydKondapur.items.map((c) => c.name)).toEqual(['Anand Sharma']);
  });

  it('handles Hyderabad search, filter combinations, clearing, pagination reset to page 1, and empty state in CustomersListPage', async () => {
    const user = userEvent.setup();
    const dataset = buildBackendCustomersDataset();
    setupBackendHttpMock(dataset);
    const realRepo = new RealCustomerRepository();
    const getPageSpy = vi
      .spyOn(customerRepository, 'getCustomersPage')
      .mockImplementation((filter, page, limit) => realRepo.getCustomersPage(filter, page, limit));

    renderCustomersPage();

    // Initial page 1 of 2 (25 total customers)
    expect(await screen.findByText('QA Functional Customer')).toBeInTheDocument();
    expect(screen.getByText('Page 1 of 2')).toBeInTheDocument();

    // Advance to page 2
    await user.click(screen.getByRole('button', { name: /Next page/i }));
    expect(await screen.findByText('Page 2 of 2')).toBeInTheDocument();

    // 4 & 10. Searching "  Hyderabad  " resets pagination to page 1 and displays Hyderabad accounts
    const searchInput = screen.getByLabelText('Search customers');
    await user.clear(searchInput);
    await user.type(searchInput, '  Hyderabad  ');

    await waitFor(() => {
      expect(getPageSpy).toHaveBeenCalledWith(
        expect.objectContaining({ searchTerm: 'Hyderabad' }),
        1,
        20
      );
      expect(screen.getByText('Page 1 of 1')).toBeInTheDocument();
      expect(screen.getByText('Showing 1 to 14 of 14 customers')).toBeInTheDocument();
    });
    expect(screen.getByText('QA Functional Customer')).toBeInTheDocument();
    expect(screen.getByText('Anand Sharma')).toBeInTheDocument();
    expect(screen.queryByText('Meera Nair')).not.toBeInTheDocument();

    // 7. Combine with Status: Suspended
    fireEvent.change(screen.getByLabelText('Filter by account status', { selector: 'select' }), { target: { value: 'SUSPENDED' } });
    await waitFor(() => {
      expect(screen.getByText('Anand Sharma')).toBeInTheDocument();
      expect(screen.queryByText('QA Functional Customer')).not.toBeInTheDocument();
    });

    // Reset Status back to ALL, then combine with Locality: Kondapur
    fireEvent.change(screen.getByLabelText('Filter by account status', { selector: 'select' }), { target: { value: 'ALL' } });
    await waitFor(() => {
      expect(screen.getByText('QA Functional Customer')).toBeInTheDocument();
    });
    fireEvent.change(screen.getByLabelText('Filter by cluster locality', { selector: 'select' }), { target: { value: 'Kondapur' } });
    await waitFor(() => {
      expect(screen.getByText('Anand Sharma')).toBeInTheDocument();
      expect(screen.queryByText('QA Functional Customer')).not.toBeInTheDocument();
    });

    // Reset Locality to ALL, then verify 11. Empty state on non-matching search
    fireEvent.change(screen.getByLabelText('Filter by cluster locality', { selector: 'select' }), { target: { value: 'ALL' } });
    await user.clear(searchInput);
    await user.type(searchInput, 'NonExistentCityXYZ');
    expect(await screen.findByText('No customer accounts match your search and filter criteria.')).toBeInTheDocument();

    // 9. Clearing the search restores full customer directory
    await user.clear(searchInput);
    await waitFor(() => {
      expect(screen.getByText('Showing 1 to 20 of 25 customers')).toBeInTheDocument();
      expect(screen.getByText('Meera Nair')).toBeInTheDocument();
    });
  });
});
