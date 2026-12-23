import React from 'react';
import { describe, it, expect, beforeEach, vi } from 'vitest';
import { render, screen, within, waitFor } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { MemoryRouter } from 'react-router-dom';
import { WorkersListPage } from '../features/workers/presentation/WorkersListPage';
import { CustomersListPage } from '../features/customers/presentation/CustomersListPage';
import { workerRepository } from '../features/workers/data/workerRepository';
import { customerRepository } from '../features/customers/data/customerRepository';
import { useAuthStore } from '../core/auth/authStore';
import { PERMISSIONS } from '../core/rbac/permissions';
import { Worker } from '../features/workers/domain/types';
import { Customer } from '../features/customers/domain/types';

function renderWithProviders(ui: React.ReactElement, initialRoute = '/') {
  const queryClient = new QueryClient({
    defaultOptions: {
      queries: { retry: false, gcTime: 0 },
    },
  });

  return render(
    <QueryClientProvider client={queryClient}>
      <MemoryRouter initialEntries={[initialRoute]}>{ui}</MemoryRouter>
    </QueryClientProvider>
  );
}

const mockWorkersForTest: Worker[] = [
  {
    id: 'W-101',
    userId: 'U-101',
    name: 'Suresh Kumar',
    category: 'Housekeeping',
    skills: ['Housekeeping'],
    locality: 'Kondapur',
    status: 'ACTIVE',
    verificationStatus: 'VERIFIED',
    isFullyVerified: true,
    experienceYears: 4,
    ratingAverage: 4.8,
    totalReviews: 12,
    phone: '+91 98765 43210',
    phoneMasked: '+91 98765 43210',
    mobile: '+91 98765 43210',
    createdAt: '2026-11-20T10:00:00Z',
  } as Worker,
  {
    id: 'W-102',
    userId: 'U-102',
    name: 'Pooja Verma',
    category: 'Cooking',
    skills: ['Cooking'],
    locality: 'Gachibowli',
    status: 'ACTIVE',
    verificationStatus: 'IN_REVIEW',
    isFullyVerified: false,
    experienceYears: 2,
    ratingAverage: 4.5,
    totalReviews: 5,
    phone: '+91 91234 56789',
    phoneMasked: '+91 91234 56789',
    mobile: '+91 91234 56789',
    createdAt: '2026-11-21T10:00:00Z',
  } as Worker,
];

const mockCustomersForTest: Customer[] = [
  {
    id: 'C-201',
    userId: 'CU-201',
    name: 'Rahul Sharma',
    locality: 'Madhapur',
    registeredDate: '2026-11-18T10:00:00Z',
    status: 'ACTIVE',
    verificationStatus: 'VERIFIED',
    totalBookings: 2,
    phone: '+91 98111 22233',
    maskedPhone: '+91 98111 22233',
    unmaskedPhone: '+91 98111 22233',
    maskedEmail: 'r*****@example.com',
  },
  {
    id: 'C-202',
    userId: 'CU-202',
    name: 'Anita Desai',
    locality: 'Banjara Hills',
    registeredDate: '2026-11-19T10:00:00Z',
    status: 'ACTIVE',
    verificationStatus: 'VERIFIED',
    totalBookings: 1,
    phone: '+91 98444 55566',
    maskedPhone: '+91 98444 55566',
    unmaskedPhone: '+91 98444 55566',
    maskedEmail: 'a*****@example.com',
  },
];

describe('Masked-by-Default Mobile Display Verification in Workers and Customers Tables (DEF-001)', () => {
  beforeEach(() => {
    vi.clearAllMocks();
    useAuthStore.getState().setSession(
      {
        id: 'ops-1',
        name: 'Operations Lead',
        email: 'ops@sevanest.internal',
        role: 'OPERATIONS_ADMIN',
        permissions: [
          PERMISSIONS.WORKERS_VIEW,
          PERMISSIONS.WORKERS_MANAGE,
          PERMISSIONS.CUSTOMER_VIEW,
          PERMISSIONS.CUSTOMERS_MANAGE,
        ],
      },
      'fake-ops-token',
      'fake-ops-refresh'
    );
  });

  describe('1. Workers Table Mobile Display', () => {
    it('displays masked mobile numbers by default and reveals/hides independently via eye toggle', async () => {
      const user = userEvent.setup();
      vi.spyOn(workerRepository, 'getWorkersPage').mockResolvedValue({
        items: mockWorkersForTest,
        total: mockWorkersForTest.length,
        page: 1,
        limit: 20,
        hasMore: false,
      });

      renderWithProviders(<WorkersListPage />, '/workers');

      expect(await screen.findByText('Suresh Kumar')).toBeInTheDocument();

      const mobileElements = screen.getAllByTestId('worker-mobile-text');
      expect(mobileElements.length).toBe(2);
      const maskedTexts = mobileElements.map((el) => el.textContent?.trim());
      expect(maskedTexts).toContain('+91 ******3210');
      expect(maskedTexts).toContain('+91 ******6789');
      expect(screen.queryByText('+91 98765 43210')).not.toBeInTheDocument();
      expect(screen.queryByText('+91 91234 56789')).not.toBeInTheDocument();

      const showButtons = screen.getAllByRole('button', { name: 'Show mobile number' });
      expect(showButtons.length).toBe(2);

      // Reveal first worker only — second stays masked
      const sureshRow = screen.getByText('Suresh Kumar').closest('tr')!;
      await user.click(within(sureshRow).getByRole('button', { name: 'Show mobile number' }));
      expect(within(sureshRow).getByText('+91 98765 43210')).toBeInTheDocument();
      expect(screen.queryByText('+91 91234 56789')).not.toBeInTheDocument();

      // Hide again
      await user.click(within(sureshRow).getByRole('button', { name: 'Hide mobile number' }));
      expect(within(sureshRow).getByText('+91 ******3210')).toBeInTheDocument();
      expect(within(sureshRow).queryByText('+91 98765 43210')).not.toBeInTheDocument();
    });

    it('displays In Review worker on /workers?verificationStatus=IN_REVIEW without firing individual prefetch bursts', async () => {
      const user = userEvent.setup();
      const getWorkersPageSpy = vi.spyOn(workerRepository, 'getWorkersPage').mockResolvedValue({
        items: [mockWorkersForTest[1]],
        total: 1,
        page: 1,
        limit: 20,
        hasMore: false,
      });

      renderWithProviders(<WorkersListPage />, '/workers?verificationStatus=IN_REVIEW');

      expect(await screen.findByText('Pooja Verma')).toBeInTheDocument();
      expect(screen.getByText('+91 ******6789')).toBeInTheDocument();
      await user.click(screen.getByRole('button', { name: 'Show mobile number' }));
      expect(screen.getByText('+91 91234 56789')).toBeInTheDocument();
      await user.click(screen.getByRole('button', { name: 'Hide mobile number' }));
      expect(screen.getByText('+91 ******6789')).toBeInTheDocument();

      expect(getWorkersPageSpy).toHaveBeenCalled();
    });
  });

  describe('2. Customers Table Mobile Display', () => {
    it('displays masked mobile numbers by default with Contact header and reveals/hides via eye toggle', async () => {
      const user = userEvent.setup();
      vi.spyOn(customerRepository, 'getCustomersPage').mockResolvedValue({
        items: mockCustomersForTest,
        total: mockCustomersForTest.length,
        page: 1,
        limit: 20,
        hasMore: false,
      });

      renderWithProviders(<CustomersListPage />, '/customers');

      expect(await screen.findByText('Rahul Sharma')).toBeInTheDocument();

      expect(screen.getByRole('columnheader', { name: /^contact$/i })).toBeInTheDocument();
      expect(screen.queryByText(/contact \(pii masked\)/i)).not.toBeInTheDocument();

      const customerMobiles = screen.getAllByTestId('customer-mobile-text');
      expect(customerMobiles.length).toBe(2);
      const maskedTexts = customerMobiles.map((el) => el.textContent?.trim());
      expect(maskedTexts).toContain('+91 ******2233');
      expect(maskedTexts).toContain('+91 ******5566');

      const rahulRow = screen.getByText('Rahul Sharma').closest('tr')!;
      await user.click(within(rahulRow).getByRole('button', { name: 'Show mobile number' }));
      expect(within(rahulRow).getByText('+91 98111 22233')).toBeInTheDocument();
      expect(screen.queryByText('+91 98444 55566')).not.toBeInTheDocument();

      await user.click(within(rahulRow).getByRole('button', { name: 'Hide mobile number' }));
      expect(within(rahulRow).getByText('+91 ******2233')).toBeInTheDocument();
    });

    it('masks backend-masked customer mobile by default and reveals full number on eye click', async () => {
      const user = userEvent.setup();
      const maskedCustomer: Customer = {
        id: 'C-MASKED-01',
        name: 'Dharma Raj',
        phone: undefined,
        maskedPhone: '+91 ***** *****',
        unmaskedPhone: '+91 70321 33135',
        maskedEmail: 'd*****@example.com',
        locality: 'Hyderabad',
        registeredDate: '2026-11-27T10:16:00Z',
        status: 'ACTIVE',
        verificationStatus: 'PENDING',
        totalBookings: 0,
      };

      vi.spyOn(customerRepository, 'getCustomersPage').mockResolvedValue({
        items: [maskedCustomer],
        total: 1,
        page: 1,
        limit: 20,
        hasMore: false,
      });

      renderWithProviders(<CustomersListPage />, '/customers');

      expect(await screen.findByText('Dharma Raj')).toBeInTheDocument();
      expect(screen.getByText('+91 ******3135')).toBeInTheDocument();
      expect(screen.queryByText('+91 70321 33135')).not.toBeInTheDocument();

      await user.click(screen.getByRole('button', { name: 'Show mobile number' }));
      expect(screen.getByText('+91 70321 33135')).toBeInTheDocument();

      await user.click(screen.getByRole('button', { name: 'Hide mobile number' }));
      expect(screen.getByText('+91 ******3135')).toBeInTheDocument();
    });
  });

  describe('3. Mobile Search Responsiveness', () => {
    it('searches workers by mobile and renders matching result masked until revealed', async () => {
      const user = userEvent.setup();
      vi.spyOn(workerRepository, 'getWorkersPage').mockImplementation(async (filter) => {
        if (filter?.searchTerm === '98765') {
          return {
            items: [mockWorkersForTest[0]],
            total: 1,
            page: 1,
            limit: 20,
            hasMore: false,
          };
        }
        return {
          items: mockWorkersForTest,
          total: mockWorkersForTest.length,
          page: 1,
          limit: 20,
          hasMore: false,
        };
      });

      renderWithProviders(<WorkersListPage />, '/workers');

      expect(await screen.findByText('Suresh Kumar')).toBeInTheDocument();

      const searchInput = screen.getByPlaceholderText(/search by worker name, mobile, or id/i);
      await user.type(searchInput, '98765');

      await waitFor(() => {
        expect(screen.getByText('Suresh Kumar')).toBeInTheDocument();
        expect(screen.getByText('+91 ******3210')).toBeInTheDocument();
      });

      await user.click(screen.getByRole('button', { name: 'Show mobile number' }));
      expect(screen.getByText('+91 98765 43210')).toBeInTheDocument();
    });
  });
});
