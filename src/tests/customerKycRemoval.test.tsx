import { describe, it, expect, vi, beforeEach } from 'vitest';
import { render, screen } from '@testing-library/react';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { MemoryRouter } from 'react-router-dom';
import { CustomersListPage } from '../features/customers/presentation/CustomersListPage';
import { CustomerDetailModal } from '../features/customers/presentation/CustomerDetailModal';
import { customerRepository } from '../features/customers/data/customerRepository';
import { Customer, CustomerPageResult } from '../features/customers/domain/types';
import { useAuthStore } from '../core/auth/authStore';
import { PERMISSIONS } from '../core/rbac/permissions';

describe('Customer Management — KYC Verification Presentation Removal', () => {
  let queryClient: QueryClient;

  const mockCustomers: Customer[] = [
    {
      id: 'C-001',
      userId: 'user-001',
      name: 'Ananya Sharma',
      phone: '+91 98450 11111',
      maskedPhone: '+91 98*** **111',
      maskedEmail: 'a***@example.com',
      locality: 'Kondapur',
      status: 'ACTIVE',
      verificationStatus: 'PENDING',
      totalBookings: 5,
      registeredDate: '2026-11-20T10:00:00.000Z',
    },
    {
      id: 'C-002',
      userId: 'user-002',
      name: 'Rajesh Gupta',
      phone: '+91 98450 22222',
      maskedPhone: '+91 98*** **222',
      maskedEmail: 'r***@example.com',
      locality: 'Madhapur',
      status: 'SUSPENDED',
      verificationStatus: 'VERIFIED',
      totalBookings: 12,
      registeredDate: '2026-11-15T10:00:00.000Z',
    },
  ];

  const mockPageResult: CustomerPageResult = {
    items: mockCustomers,
    total: 2,
    page: 1,
    limit: 20,
    hasMore: false,
  };

  beforeEach(() => {
    vi.clearAllMocks();
    useAuthStore.setState({
      user: {
        id: 'admin-1',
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

    vi.spyOn(customerRepository, 'getCustomersPage').mockResolvedValue(mockPageResult);
    vi.spyOn(customerRepository, 'getCustomers').mockResolvedValue(mockCustomers);
  });

  const renderListPage = () => {
    return render(
      <QueryClientProvider client={queryClient}>
        <MemoryRouter initialEntries={['/customers']}>
          <CustomersListPage />
        </MemoryRouter>
      </QueryClientProvider>
    );
  };

  const renderModal = (customerId: string = 'C-001') => {
    const customer = mockCustomers.find((c) => c.id === customerId)!;
    vi.spyOn(customerRepository, 'getCustomerById').mockResolvedValue({
      ...customer,
      phoneMasked: customer.maskedPhone,
      email: 'customer@example.com',
      addresses: [
        {
          id: 'addr-1',
          street: 'Flat 402, Green Towers',
          city: 'Hyderabad',
          locality: customer.locality,
          postalCode: '500084',
          isDefault: true,
        },
      ],
      preferredCommunication: ['call', 'whatsapp'],
      emergencyContact: {
        name: 'Suresh Sharma',
        phone: '+91 98765 43210',
        relation: 'Spouse',
      },
      activeBookings: [],
      bookings: [],
      complaints: [],
      notes: [],
    } as never);

    return render(
      <QueryClientProvider client={queryClient}>
        <MemoryRouter>
          <CustomerDetailModal customerId={customerId} onClose={() => {}} />
        </MemoryRouter>
      </QueryClientProvider>
    );
  };

  describe('1. Customer Management Listing (CustomersListPage)', () => {
    it('does NOT render Verification Status column header and renders exactly 7 business columns', async () => {
      renderListPage();

      expect(await screen.findByText('Ananya Sharma')).toBeInTheDocument();

      // Verification Status column header must NOT exist
      expect(screen.queryByText('Verification Status')).not.toBeInTheDocument();
      expect(screen.queryByRole('columnheader', { name: /Verification/i })).not.toBeInTheDocument();

      // Exactly 7 columns must be present
      const headers = screen.getAllByRole('columnheader');
      expect(headers.length).toBe(7);

      expect(screen.getByRole('columnheader', { name: /Customer ID/i })).toBeInTheDocument();
      expect(screen.getByRole('columnheader', { name: /Customer Name/i })).toBeInTheDocument();
      expect(screen.getByRole('columnheader', { name: /Contact/i })).toBeInTheDocument();
      expect(screen.getByRole('columnheader', { name: /Cluster Locality/i })).toBeInTheDocument();
      expect(screen.getByRole('columnheader', { name: /Account Status/i })).toBeInTheDocument();
      expect(screen.getByRole('columnheader', { name: /Bookings/i })).toBeInTheDocument();
      expect(screen.getByRole('columnheader', { name: /Actions/i })).toBeInTheDocument();
    });

    it('does NOT render customer KYC badges (Pending KYC or Verified) in table rows', async () => {
      renderListPage();

      expect(await screen.findByText('Ananya Sharma')).toBeInTheDocument();

      // Customer KYC badges must NOT be rendered
      expect(screen.queryByText('Pending KYC')).not.toBeInTheDocument();
      expect(screen.queryByText('Pending Verification')).not.toBeInTheDocument();
      expect(screen.queryByText('Verified')).not.toBeInTheDocument();

      // Account Status badges MUST be rendered
      expect(screen.getByRole('status', { name: /Status: Active/i })).toBeInTheDocument();
      expect(screen.getByRole('status', { name: /Status: Suspended/i })).toBeInTheDocument();
    });

    it('does NOT render the Verification filter dropdown while preserving Account Status and Locality filters', async () => {
      renderListPage();

      expect(await screen.findByText('Ananya Sharma')).toBeInTheDocument();

      // Verification dropdown must NOT exist
      expect(screen.queryByLabelText(/Filter by customer verification status/i, { selector: 'select' })).not.toBeInTheDocument();
      expect(screen.queryByText(/Verification: All/i)).not.toBeInTheDocument();

      // Preserved filters
      expect(screen.getByLabelText(/Filter by account status/i, { selector: 'select' })).toBeInTheDocument();
      expect(screen.getByLabelText(/Filter by cluster locality/i, { selector: 'select' })).toBeInTheDocument();
      expect(screen.getByPlaceholderText(/Search by customer name, ID, mobile number, or locality/i)).toBeInTheDocument();
    });

    it('preserves Actions column with View Profile button and table responsive styling', async () => {
      renderListPage();

      expect(await screen.findByText('Ananya Sharma')).toBeInTheDocument();

      const viewProfileBtns = screen.getAllByRole('button', { name: /View profile for/i });
      expect(viewProfileBtns.length).toBeGreaterThan(0);

      const table = screen.getByRole('table');
      expect(table).toHaveStyle({ minWidth: '680px' });
    });
  });

  describe('2. Customer Details Modal (CustomerDetailModal)', () => {
    it('does NOT render VerificationBadge or KYC status in modal header', async () => {
      renderModal('C-001');

      expect(await screen.findByRole('heading', { name: 'Ananya Sharma' })).toBeInTheDocument();

      // Modal header displays Account Status badge
      expect(screen.getByText('Active')).toBeInTheDocument();

      // Modal header does NOT display VerificationBadge
      expect(screen.queryByText('Pending KYC')).not.toBeInTheDocument();
      expect(screen.queryByText('Pending Verification')).not.toBeInTheDocument();
      expect(screen.queryByText('Verified')).not.toBeInTheDocument();
    });

    it('does NOT render Mark Customer Verified or Mark Verification Pending buttons or verification dialogs', async () => {
      renderModal('C-001');

      expect(await screen.findByRole('heading', { name: 'Ananya Sharma' })).toBeInTheDocument();

      // Verification action button and dialog must NOT exist
      expect(screen.queryByRole('button', { name: /Mark Customer Verified/i })).not.toBeInTheDocument();
      expect(screen.queryByRole('button', { name: /Mark Verification Pending/i })).not.toBeInTheDocument();
      expect(screen.queryByText(/Customer Verification Status/i)).not.toBeInTheDocument();
    });

    it('preserves customer profile, contact, addresses, booking history, and account status actions', async () => {
      renderModal('C-001');

      expect(await screen.findByRole('heading', { name: 'Ananya Sharma' })).toBeInTheDocument();

      // Header identity
      expect(screen.getByText(/C-001 • Registered/i)).toBeInTheDocument();

      // Navigation tabs
      expect(screen.getByText(/1\. Profile & Household/i)).toBeInTheDocument();
      expect(screen.getByText(/2\. Bookings & History/i)).toBeInTheDocument();
      expect(screen.getByText(/3\. Support & Complaints/i)).toBeInTheDocument();
      expect(screen.getByText(/4\. Operational Notes/i)).toBeInTheDocument();

      // Account status action (Suspend Customer) is preserved
      expect(screen.getByRole('button', { name: /Suspend Customer/i })).toBeInTheDocument();
    });
  });
});
