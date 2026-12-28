import { describe, it, expect, vi, beforeEach } from 'vitest';
import { render, screen, fireEvent, waitFor } from '@testing-library/react';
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
import { PERMISSIONS } from '../core/rbac/permissions';

interface LiveBackendCustomerRecord {
  id: string;
  userId: string;
  name: string;
  email: string;
  mobile: string;
  preferredLanguage: string;
  verificationStatus: 'VERIFIED' | 'PENDING';
  accountStatus: 'ACTIVE' | 'SUSPENDED';
  createdAt: string;
  addresses: Array<{
    area?: string;
    city?: string;
    line?: string;
    pincode?: string;
    isDefault?: boolean;
  }>;
}

function buildRealisticCustomerRecords(): LiveBackendCustomerRecord[] {
  const base: LiveBackendCustomerRecord[] = [
    {
      id: '01a25e3b-73a6-7755-acc4-86039a7555fc',
      userId: 'usr-rahul',
      name: 'rahul',
      email: 'ascanauvn@gmail.com',
      mobile: '+919704037817',
      preferredLanguage: 'en',
      verificationStatus: 'VERIFIED',
      accountStatus: 'ACTIVE',
      createdAt: '2026-12-10T04:34:44.262Z',
      addresses: [{ area: 'SVR Colony', city: 'Kurnool', line: '45/203-A-58-A', pincode: '518002', isDefault: true }],
    },
    {
      id: '01a23f70-f728-7059-8ae0-2b662658160f',
      userId: 'usr-qa-func',
      name: 'QA Functional Customer',
      email: 'qa.functional@example.com',
      mobile: '+919000009951',
      preferredLanguage: 'en',
      verificationStatus: 'VERIFIED',
      accountStatus: 'ACTIVE',
      createdAt: '2026-12-08T05:04:57.640Z',
      addresses: [{ area: 'Gachibowli', city: 'Hyderabad', line: 'QA Test Flat 1', pincode: '500032', isDefault: true }],
    },
    {
      id: '01a23b55-84fb-7236-ac10-05db1e57a664',
      userId: 'usr-madhapur-susp',
      name: 'Anand Sharma',
      email: 'anand.sharma@example.com',
      mobile: '+919845012312',
      preferredLanguage: 'en',
      verificationStatus: 'VERIFIED',
      accountStatus: 'SUSPENDED',
      createdAt: '2026-12-07T09:56:30.075Z',
      addresses: [{ area: 'Madhapur', city: 'Hyderabad', line: 'Image Hospital Lane', pincode: '500081', isDefault: true }],
    },
    {
      id: '01a23521-aaaa-7000-8000-000000000004',
      userId: 'usr-kondapur-act',
      name: 'Gayatri Devi',
      email: 'gayatri.devi@example.com',
      mobile: '+919645045631',
      preferredLanguage: 'te',
      verificationStatus: 'VERIFIED',
      accountStatus: 'ACTIVE',
      createdAt: '2026-12-06T08:10:00.000Z',
      addresses: [
        { area: 'Kondapur', city: 'Hyderabad', line: 'Raghavendra Colony', isDefault: true },
        { area: 'HITEC City', city: 'Hyderabad', line: 'Cyber Towers Road', isDefault: false },
      ],
    },
  ];

  // Add 22 more Hyderabad customers (latest -> oldest) so total Hyderabad = 25 (>20 for pagination)
  for (let i = 5; i <= 26; i++) {
    const day = String(Math.max(1, 27 - i)).padStart(2, '0');
    base.push({
      id: `01a20000-0000-7000-8000-0000000000${String(i).padStart(2, '0')}`,
      userId: `usr-hyd-${i}`,
      name: `Hyderabad Resident ${i}`,
      email: `resident${i}@example.com`,
      mobile: `+9198111000${String(i).padStart(2, '0')}`,
      preferredLanguage: 'en',
      verificationStatus: 'VERIFIED',
      accountStatus: i % 6 === 0 ? 'SUSPENDED' : 'ACTIVE',
      createdAt: `2026-11-${day}T10:00:00.000Z`,
      addresses: [
        {
          area: i === 8 ? 'madhapur' : (i % 2 === 0 ? 'Madhapur' : 'Banjara Hills'),
          city: 'Hyderabad',
          line: `Flat ${i}01`,
          isDefault: true,
        },
      ],
    });
  }

  return base;
}

function setupLiveLikeCustomerApiMock(dataset: LiveBackendCustomerRecord[]) {
  return vi.spyOn(httpClient, 'get').mockImplementation(async (url: string, config?: unknown) => {
    if (url === '/admin/customers') {
      const params = (config as { params?: Record<string, unknown> } | undefined)?.params || {};
      let filtered = [...dataset];

      if (params.accountStatus) {
        filtered = filtered.filter((c) => c.accountStatus === params.accountStatus);
      }
      if (params.verificationStatus) {
        filtered = filtered.filter((c) => c.verificationStatus === params.verificationStatus);
      }
      if (params.name) {
        const q = String(params.name).toLowerCase();
        filtered = filtered.filter((c) => c.name.toLowerCase().includes(q));
      }
      if (params.city) {
        // Backend city query matches ONLY saved address.city, NOT area/locality!
        const q = String(params.city).toLowerCase();
        filtered = filtered.filter((c) =>
          c.addresses.some((a) => (a.city || '').toLowerCase() === q)
        );
      }
      if (params.mobile) {
        const m = String(params.mobile).replace(/\D/g, '');
        filtered = filtered.filter((c) => c.mobile.replace(/\D/g, '').endsWith(m));
      }

      const page = Number(params.page || 1);
      const limit = Number(params.limit || 20);
      const slice = filtered.slice((page - 1) * limit, page * limit);
      // Strictly mirror live AdminCustomerSummary: addresses, city, and locality are OMITTED in list payload
      const summaryRows = slice.map(({ addresses: _addrs, ...summary }) => summary);

      return {
        data: {
          data: summaryRows,
          meta: { page, limit, total: filtered.length },
        },
      } as never;
    }

    if (url.startsWith('/admin/customers/')) {
      const id = decodeURIComponent(url.replace('/admin/customers/', '').replace(/\/notes$/, ''));
      if (url.endsWith('/notes')) {
        return { data: { data: [] } } as never;
      }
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

describe('Customer Management Search Regression Suite (Support Executive & Locality Enrichment)', () => {
  beforeEach(() => {
    vi.restoreAllMocks();
    clearCustomerDetailAddressCache();
    clearCustomerBookingCountCache();
    useAuthStore.setState({
      user: {
        id: '01a12fa2-37c7-7531-ad8a-da94787eb8d3',
        name: 'Support Executive',
        email: 'support.executive@sevanest.example.com',
        role: 'SUPPORT_EXECUTIVE',
        permissions: [
          PERMISSIONS.BOOKINGS_VIEW,
          PERMISSIONS.CUSTOMER_VIEW,
          'rating.view',
          PERMISSIONS.SUPPORT_VIEW,
          PERMISSIONS.SUPPORT_MANAGE,
          PERMISSIONS.WORKER_VIEW,
        ],
      },
      accessToken: 'support-exec-token',
      isAuthenticated: true,
      isLoading: false,
      isInitialized: true,
    });
  });

  it('reproduces Support Executive Hyderabad, neighborhood area (Madhapur/Kondapur/Kurnool), name, ID, mobile, email, case-insensitive, whitespace, filter, and pagination searches', async () => {
    const dataset = buildRealisticCustomerRecords();
    setupLiveLikeCustomerApiMock(dataset);
    const realRepo = new RealCustomerRepository();
    vi.spyOn(customerRepository, 'getCustomersPage').mockImplementation((f, p, l) =>
      realRepo.getCustomersPage(f, p, l)
    );

    const user = userEvent.setup();
    renderCustomersPage();

    // Wait for initial load (Latest Registered: rahul Dec 10 first; total = 26 -> Page 1 of 2)
    expect(await screen.findByText('rahul')).toBeInTheDocument();
    expect(screen.getByText('Page 1 of 2')).toBeInTheDocument();
    expect(screen.getByText('Showing 1 to 20 of 26 customers')).toBeInTheDocument();

    // Support Executive has customer.view only (no Suspend/Activate buttons)
    expect(screen.queryByRole('button', { name: /Suspend/i })).not.toBeInTheDocument();
    expect(screen.queryByRole('button', { name: /Activate/i })).not.toBeInTheDocument();

    const searchInput = screen.getByLabelText('Search customers');

    // 1. Exact reproduction: Status = All, Locality = All Clusters, Sort = Latest Registered, Search = "Hyderabad"
    await user.type(searchInput, 'Hyderabad');
    await waitFor(() => {
      expect(screen.getByText('QA Functional Customer')).toBeInTheDocument();
      expect(screen.getByText('Showing 1 to 20 of 25 customers')).toBeInTheDocument();
      expect(screen.getByText('Page 1 of 2')).toBeInTheDocument();
    });
    expect(screen.queryByText('No customer accounts match your search and filter criteria.')).not.toBeInTheDocument();
    expect(screen.queryByText('rahul')).not.toBeInTheDocument(); // rahul is in Kurnool, not Hyderabad

    // Paginate to Page 2 of Hyderabad search (21 to 25 of 25)
    await user.click(screen.getByRole('button', { name: /Next page/i }));
    await waitFor(() => {
      expect(screen.getByText('Showing 21 to 25 of 25 customers')).toBeInTheDocument();
      expect(screen.getByText('Page 2 of 2')).toBeInTheDocument();
    });

    // 2. Neighborhood area/locality search when list summary omits addresses: "  mAdHaPuR  "
    await user.clear(searchInput);
    await user.type(searchInput, '  mAdHaPuR  ');
    await waitFor(() => {
      expect(screen.getByText('Anand Sharma')).toBeInTheDocument();
      expect(screen.queryByText('QA Functional Customer')).not.toBeInTheDocument();
    });
    expect(screen.queryByText('No customer accounts match your search and filter criteria.')).not.toBeInTheDocument();

    // Multi-address secondary address search: "HITEC City" matches Gayatri Devi
    await user.clear(searchInput);
    await user.type(searchInput, 'HITEC City');
    await waitFor(() => {
      expect(screen.getByText('Gayatri Devi')).toBeInTheDocument();
      expect(screen.getByText('Showing 1 to 1 of 1 customers')).toBeInTheDocument();
    });

    // Area + street city search: "Kurnool" finds rahul
    await user.clear(searchInput);
    await user.type(searchInput, '  kUrNoOl ');
    await waitFor(() => {
      expect(screen.getByText('rahul')).toBeInTheDocument();
      expect(screen.getByText('Showing 1 to 1 of 1 customers')).toBeInTheDocument();
    });

    // Search by Customer Name (case-insensitive)
    await user.clear(searchInput);
    await user.type(searchInput, 'GAYATRI DEVI');
    await waitFor(() => {
      expect(screen.getByText('Gayatri Devi')).toBeInTheDocument();
      expect(screen.getByText('Showing 1 to 1 of 1 customers')).toBeInTheDocument();
    });

    // Search by Full UUID and Partial Customer ID
    await user.clear(searchInput);
    await user.type(searchInput, '01a25e3b-73a6-7755-acc4-86039a7555fc');
    await waitFor(() => {
      expect(screen.getByText('rahul')).toBeInTheDocument();
      expect(screen.getByText('Showing 1 to 1 of 1 customers')).toBeInTheDocument();
    });

    await user.clear(searchInput);
    await user.type(searchInput, '01a23f70');
    await waitFor(() => {
      expect(screen.getByText('QA Functional Customer')).toBeInTheDocument();
      expect(screen.getByText('Showing 1 to 1 of 1 customers')).toBeInTheDocument();
    });

    // Search by Mobile Number (+91 format and partial digits)
    await user.clear(searchInput);
    await user.type(searchInput, '+91 97040 37817');
    await waitFor(() => {
      expect(screen.getByText('rahul')).toBeInTheDocument();
    });

    await user.clear(searchInput);
    await user.type(searchInput, '37817');
    await waitFor(() => {
      expect(screen.getByText('rahul')).toBeInTheDocument();
      expect(screen.queryByText('QA Functional Customer')).not.toBeInTheDocument();
    });

    // Clearing search restores full list and resets pagination cleanly
    await user.clear(searchInput);
    await waitFor(() => {
      expect(screen.getByText('Showing 1 to 20 of 26 customers')).toBeInTheDocument();
      expect(screen.getByText('rahul')).toBeInTheDocument();
    });

    // Verify Latest Registered ordering: first row is rahul (Dec 10), second row is QA Functional Customer (Dec 08)
    const rows = Array.from(document.querySelectorAll('.mobile-record-card, tbody tr'));
    expect(rows[0]).toHaveTextContent('rahul');
    expect(rows[1]).toHaveTextContent('QA Functional Customer');

    // Combine Search ("Hyderabad") with Specific Locality filter (Madhapur) across pages
    await user.type(searchInput, 'Hyderabad');
    await waitFor(() => {
      expect(screen.getByText('Showing 1 to 20 of 25 customers')).toBeInTheDocument();
    });

    const localitySelect = screen.getByLabelText('Filter by cluster locality', { selector: 'select' });
    const madhapurOptions = Array.from(localitySelect.querySelectorAll('option')).filter((o) =>
      o.value.toLowerCase().includes('madhapur')
    );
    expect(madhapurOptions).toHaveLength(1);
    const madhapurOption = madhapurOptions[0];
    expect(madhapurOption).toBeDefined();
    fireEvent.change(localitySelect, { target: { value: madhapurOption!.value } });

    await waitFor(() => {
      expect(screen.getByText('Anand Sharma')).toBeInTheDocument();
      expect(screen.getByText('Showing 1 to 12 of 12 customers')).toBeInTheDocument();
      expect(screen.queryByText('QA Functional Customer')).not.toBeInTheDocument();
    });

    // Combine with Status filter (SUSPENDED -> only suspended Madhapur accounts)
    fireEvent.change(screen.getByLabelText('Filter by account status', { selector: 'select' }), { target: { value: 'SUSPENDED' } });
    await waitFor(() => {
      expect(screen.getByText('Anand Sharma')).toBeInTheDocument();
    });
  });

  it('blocks unauthorized roles without customer.view while allowing Support Executive read-only search', async () => {
    useAuthStore.setState({
      user: {
        id: 've-no-cust',
        name: 'Verification Only',
        email: 've@sevanest.example.com',
        role: 'VERIFICATION_EXECUTIVE',
        permissions: [PERMISSIONS.VERIFICATION_REVIEW],
      },
      isAuthenticated: true,
    });
    renderCustomersPage();
    expect(await screen.findByText(/Access Restricted/i)).toBeInTheDocument();
  });
});
