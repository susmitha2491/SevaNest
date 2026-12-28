import { describe, it, expect, vi, beforeEach } from 'vitest';
import { render, screen, within, waitFor } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { MemoryRouter } from 'react-router-dom';
import { CustomersListPage } from '../features/customers/presentation/CustomersListPage';
import {
  RealCustomerRepository,
  customerRepository,
  clearCustomerDetailAddressCache,
  clearCustomerBookingCountCache,
} from '../features/customers/data/customerRepository';
import { useAuthStore } from '../core/auth/authStore';
import { httpClient } from '../core/api/httpClient';
import { getDefaultPermissionsForRole } from '../features/auth/data/authRepository';

interface TestCustomerRecord {
  id: string;
  userId: string;
  name: string;
  email: string;
  mobile: string;
  accountStatus: 'ACTIVE' | 'SUSPENDED';
  verificationStatus: 'VERIFIED' | 'PENDING';
  createdAt: string;
  addresses: Array<{
    area: string;
    city: string;
    line: string;
    isDefault: boolean;
  }>;
}

function buildClusterDataset(): TestCustomerRecord[] {
  const base: TestCustomerRecord[] = [
    {
      id: 'cust-siddiq-01',
      userId: 'usr-siddiq-01',
      name: 'Siddiq Resident One',
      email: 'siddiq1@example.com',
      mobile: '+919800011101',
      accountStatus: 'ACTIVE',
      verificationStatus: 'VERIFIED',
      createdAt: '2026-12-10T10:00:00.000Z',
      addresses: [
        { area: 'Siddiq Nagar', city: 'Gachibowli', line: 'Plot 12, Lane 3', isDefault: true },
      ],
    },
    {
      id: 'cust-kondapur-02',
      userId: 'usr-kondapur-02',
      name: 'Kondapur Resident Two',
      email: 'kondapur2@example.com',
      mobile: '+919800011102',
      accountStatus: 'SUSPENDED',
      verificationStatus: 'VERIFIED',
      createdAt: '2026-12-09T10:00:00.000Z',
      addresses: [
        { area: 'Kondapur', city: 'Hyderabad', line: 'Aditya Enclave', isDefault: true },
      ],
    },
    {
      id: 'cust-hitec-03',
      userId: 'usr-hitec-03',
      name: 'HITEC Resident Three',
      email: 'hitec3@example.com',
      mobile: '+919800011103',
      accountStatus: 'ACTIVE',
      verificationStatus: 'VERIFIED',
      createdAt: '2026-12-08T10:00:00.000Z',
      addresses: [
        { area: 'HITEC City', city: 'Hyderabad', line: 'Cyber Towers Rd', isDefault: true },
      ],
    },
    {
      id: 'cust-hitec-dup-04',
      userId: 'usr-hitec-04',
      name: 'Hitech Duplicate Four',
      email: 'hitec4@example.com',
      mobile: '+919800011104',
      accountStatus: 'ACTIVE',
      verificationStatus: 'VERIFIED',
      createdAt: '2026-12-07T10:00:00.000Z',
      addresses: [
        { area: 'hitech  city', city: 'hyderabad', line: 'Mindspace Gate 2', isDefault: true },
      ],
    },
  ];

  // Pad beyond 20 items so Page 2 introduces an extra cluster ("Jubilee Hills, Hyderabad")
  for (let i = 5; i <= 22; i++) {
    const day = String(Math.max(1, 27 - i)).padStart(2, '0');
    const area = i === 22 ? 'Jubilee Hills' : 'Madhapur';
    base.push({
      id: `cust-pad-${String(i).padStart(2, '0')}`,
      userId: `usr-pad-${i}`,
      name: i === 22 ? 'Jubilee Resident TwentyTwo' : `Madhapur Resident ${i}`,
      email: `pad${i}@example.com`,
      mobile: `+9198000222${String(i).padStart(2, '0')}`,
      accountStatus: 'ACTIVE',
      verificationStatus: 'VERIFIED',
      createdAt: `2026-11-${day}T10:00:00.000Z`,
      addresses: [{ area, city: 'Hyderabad', line: `Road ${i}`, isDefault: true }],
    });
  }

  return base;
}

function setupClusterBackendMock(dataset: TestCustomerRecord[]) {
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
        filtered = filtered.filter((c) => c.addresses.some((a) => a.city.toLowerCase() === q));
      }

      const page = Number(params.page || 1);
      const limit = Number(params.limit || 20);
      const slice = filtered.slice((page - 1) * limit, page * limit);
      const summaries = slice.map(({ addresses: _a, ...rest }) => rest);

      return {
        data: {
          data: summaries,
          meta: { page, limit, total: filtered.length },
        },
      } as never;
    }

    if (url.startsWith('/admin/customers/')) {
      const id = decodeURIComponent(url.replace('/admin/customers/', '').replace(/\/notes$/, ''));
      if (url.endsWith('/notes')) return { data: { data: [] } } as never;
      const found = dataset.find((c) => c.id === id || c.userId === id);
      if (found) return { data: found } as never;
    }

    if (url === '/admin/bookings') {
      return { data: { data: [], meta: { total: 0 } } } as never;
    }

    return { data: { data: [] } } as never;
  });
}

function renderCustomersPage(initialRoute = '/customers') {
  const queryClient = new QueryClient({
    defaultOptions: {
      queries: { retry: false, gcTime: 0 },
    },
  });

  return render(
    <QueryClientProvider client={queryClient}>
      <MemoryRouter initialEntries={[initialRoute]}>
        <CustomersListPage />
      </MemoryRouter>
    </QueryClientProvider>
  );
}

function getSelectTrigger(ariaLabel: string) {
  const nativeSelect = screen.getByLabelText(ariaLabel, { selector: 'select' });
  const trigger = nativeSelect.parentElement?.querySelector('button.custom-select-trigger');
  if (!trigger) {
    throw new Error(`Expected custom-select-trigger button for "${ariaLabel}"`);
  }
  return trigger as Parameters<typeof within>[0];
}

describe('Customer Management — Locality Dropdown Options Preservation & Filtering', () => {
  beforeEach(() => {
    vi.restoreAllMocks();
    clearCustomerDetailAddressCache();
    clearCustomerBookingCountCache();
    useAuthStore.setState({
      user: {
        id: 'super-admin-01',
        name: 'Super Admin',
        email: 'sevanest@admin.in',
        role: 'SUPER_ADMIN',
        permissions: getDefaultPermissionsForRole('SUPER_ADMIN'),
      },
      accessToken: 'super-admin-token',
      isAuthenticated: true,
      isLoading: false,
      isInitialized: true,
    });
  });

  it('1-8. Preserves all locality clusters after selecting Siddiq Nagar, Gachibowli, allows direct switching, deduplicates HITEC/Hitech, and resets on All Clusters', async () => {
    const dataset = buildClusterDataset();
    setupClusterBackendMock(dataset);
    const realRepo = new RealCustomerRepository();
    vi.spyOn(customerRepository, 'getCustomersPage').mockImplementation((f, p, l) =>
      realRepo.getCustomersPage(f, p, l)
    );

    const user = userEvent.setup();
    renderCustomersPage();

    expect(await screen.findByText('Siddiq Resident One')).toBeInTheDocument();

    // 1. Open locality dropdown -> all clusters (including Page 2's Jubilee Hills) are visible and HITEC duplicates merged
    const localityTrigger = getSelectTrigger('Filter by cluster locality');
    await user.click(localityTrigger);

    let listbox = await screen.findByRole('listbox');
    let optionLabels = within(listbox)
      .getAllByRole('option')
      .map((el) => el.textContent?.trim());

    expect(optionLabels).toEqual(
      expect.arrayContaining([
        'Locality: All Clusters',
        'Siddiq Nagar, Gachibowli',
        'Kondapur, Hyderabad',
        'HITEC City, Hyderabad',
        'Madhapur, Hyderabad',
        'Jubilee Hills, Hyderabad',
      ])
    );
    // Duplicate "hitech  city, hyderabad" is deduplicated into canonical "HITEC City, Hyderabad"
    expect(optionLabels.filter((l) => /\bhi[\s-]?tech?\b/i.test(l || ''))).toHaveLength(1);

    // 2. Select "Siddiq Nagar, Gachibowli" -> customer results filter accurately
    await user.click(within(listbox).getByRole('option', { name: 'Siddiq Nagar, Gachibowli' }));

    await waitFor(() => {
      expect(screen.getByText('Siddiq Resident One')).toBeInTheDocument();
      expect(screen.queryByText('Kondapur Resident Two')).not.toBeInTheDocument();
      expect(screen.queryByText('HITEC Resident Three')).not.toBeInTheDocument();
      expect(screen.getByText('Showing 1 to 1 of 1 customers')).toBeInTheDocument();
    });

    // 3. Reopen the dropdown -> "Locality: All Clusters", selected cluster, AND all other clusters remain available
    await user.click(localityTrigger);
    listbox = await screen.findByRole('listbox');
    optionLabels = within(listbox)
      .getAllByRole('option')
      .map((el) => el.textContent?.trim());

    expect(optionLabels).toEqual(
      expect.arrayContaining([
        'Locality: All Clusters',
        'Siddiq Nagar, Gachibowli',
        'Kondapur, Hyderabad',
        'HITEC City, Hyderabad',
        'Madhapur, Hyderabad',
        'Jubilee Hills, Hyderabad',
      ])
    );
    expect(
      within(listbox).getByRole('option', { name: 'Siddiq Nagar, Gachibowli' })
    ).toHaveAttribute('aria-selected', 'true');

    // 4. Switch directly from "Siddiq Nagar, Gachibowli" to "HITEC City, Hyderabad" without resetting to All Clusters first
    await user.click(within(listbox).getByRole('option', { name: 'HITEC City, Hyderabad' }));

    await waitFor(() => {
      expect(screen.getByText('HITEC Resident Three')).toBeInTheDocument();
      expect(screen.getByText('Hitech Duplicate Four')).toBeInTheDocument();
      expect(screen.queryByText('Siddiq Resident One')).not.toBeInTheDocument();
      expect(screen.getByText('Showing 1 to 2 of 2 customers')).toBeInTheDocument();
    });

    // Keyboard navigation works across full list when reopening after selection
    await user.click(localityTrigger);
    listbox = await screen.findByRole('listbox');
    expect(within(listbox).getAllByRole('option').length).toBeGreaterThanOrEqual(6);

    // 5. Selecting "Locality: All Clusters" resets the filter and restores all customers
    await user.click(within(listbox).getByRole('option', { name: 'Locality: All Clusters' }));

    await waitFor(() => {
      expect(screen.getByText('Siddiq Resident One')).toBeInTheDocument();
      expect(screen.getByText('Kondapur Resident Two')).toBeInTheDocument();
      expect(screen.getByText('HITEC Resident Three')).toBeInTheDocument();
      expect(screen.getByText('Showing 1 to 20 of 22 customers')).toBeInTheDocument();
    });
  });

  it('6 & 9. Deep-linked filtered URL (/customers?locality=...) and combined Search/Status filters still preserve all cluster options', async () => {
    const dataset = buildClusterDataset();
    setupClusterBackendMock(dataset);
    const realRepo = new RealCustomerRepository();
    vi.spyOn(customerRepository, 'getCustomersPage').mockImplementation((f, p, l) =>
      realRepo.getCustomersPage(f, p, l)
    );

    const user = userEvent.setup();
    renderCustomersPage('/customers?locality=Siddiq%20Nagar%2C%20Gachibowli');

    await waitFor(() => {
      expect(screen.getByText('Siddiq Resident One')).toBeInTheDocument();
      expect(screen.queryByText('Kondapur Resident Two')).not.toBeInTheDocument();
    });

    const localityTrigger = getSelectTrigger('Filter by cluster locality');
    expect(localityTrigger).toHaveTextContent('Siddiq Nagar, Gachibowli');

    await user.click(localityTrigger);
    let listbox = await screen.findByRole('listbox');
    const labels = within(listbox)
      .getAllByRole('option')
      .map((o) => o.textContent?.trim());

    expect(labels).toEqual(
      expect.arrayContaining([
        'Locality: All Clusters',
        'Siddiq Nagar, Gachibowli',
        'Kondapur, Hyderabad',
        'HITEC City, Hyderabad',
        'Madhapur, Hyderabad',
        'Jubilee Hills, Hyderabad',
      ])
    );

    // Switch directly to Kondapur, Hyderabad and combine with Suspended status + Search
    await user.click(within(listbox).getByRole('option', { name: 'Kondapur, Hyderabad' }));
    await waitFor(() => {
      expect(screen.getByText('Kondapur Resident Two')).toBeInTheDocument();
    });

    const statusTrigger = getSelectTrigger('Filter by account status');
    await user.click(statusTrigger);
    const statusListbox = await screen.findByRole('listbox');
    await user.click(within(statusListbox).getByRole('option', { name: 'Suspended' }));

    const searchInput = screen.getByLabelText('Search customers');
    await user.type(searchInput, 'Kondapur');

    await waitFor(() => {
      expect(screen.getByText('Kondapur Resident Two')).toBeInTheDocument();
    });

    // Reopening locality dropdown while search + status + locality filters are active still keeps every cluster
    await user.click(localityTrigger);
    listbox = await screen.findByRole('listbox');
    expect(within(listbox).getByRole('option', { name: 'Jubilee Hills, Hyderabad' })).toBeInTheDocument();
    expect(within(listbox).getByRole('option', { name: 'Siddiq Nagar, Gachibowli' })).toBeInTheDocument();
  });

  it('11. Empty and error backend states never inject hardcoded or fabricated locality options', async () => {
    vi.spyOn(customerRepository, 'getCustomersPage').mockResolvedValue({
      items: [],
      total: 0,
      page: 1,
      limit: 20,
      hasMore: false,
      availableLocalities: [],
    });

    const user = userEvent.setup();
    renderCustomersPage();

    expect(
      await screen.findByText('No customer accounts match your search and filter criteria.')
    ).toBeInTheDocument();

    const localityTrigger = getSelectTrigger('Filter by cluster locality');
    await user.click(localityTrigger);

    const listbox = await screen.findByRole('listbox');
    const options = within(listbox)
      .getAllByRole('option')
      .map((o) => o.textContent?.trim());

    expect(options).toEqual(['Locality: All Clusters']);
  });
});
