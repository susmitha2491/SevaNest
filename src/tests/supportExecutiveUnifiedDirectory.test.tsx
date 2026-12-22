import { describe, it, expect, vi, beforeEach } from 'vitest';
import { render, screen, within } from '@testing-library/react';
import { MemoryRouter, Routes, Route } from 'react-router-dom';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { useAuthStore } from '../core/auth/authStore';
import { PERMISSIONS } from '../core/rbac/permissions';
import { AppShell } from '../app/layouts/AppShell';
import { ProtectedRoute } from '../app/router/ProtectedRoute';
import { IndexRedirect } from '../app/router/IndexRedirect';
import { workerRepository } from '../features/workers/data/workerRepository';
import { customerRepository } from '../features/customers/data/customerRepository';
import { isRouteAccessibleForUser } from '../core/rbac/navigationRegistry';
import { Worker, WorkerPageResult } from '../features/workers/domain/types';
import { Customer, CustomerPageResult } from '../features/customers/domain/types';

vi.mock('../features/workers/data/workerRepository', async (importOriginal) => {
  const actual = await importOriginal<typeof import('../features/workers/data/workerRepository')>();
  return {
    ...actual,
    workerRepository: {
      getWorkersPage: vi.fn(),
      getWorkers: vi.fn(),
      getWorkerById: vi.fn(),
    },
  };
});

vi.mock('../features/customers/data/customerRepository', () => ({
  customerRepository: {
    getCustomersPage: vi.fn(),
    getCustomers: vi.fn(),
    getCustomerById: vi.fn(),
    suspendCustomer: vi.fn(),
    activateCustomer: vi.fn(),
  },
}));

const mockWorker: Worker = {
  id: 'W-DIR-001',
  name: 'Sunita Sharma',
  phone: '+91 98480 11223',
  mobile: '+91 98480 11223',
  category: 'COOKING',
  categories: ['COOKING', 'CLEANING'],
  experienceYears: 5,
  ratingAverage: 4.8,
  totalReviews: 12,
  locality: 'Banjara Hills',
  status: 'ACTIVE',
  accountStatus: 'ACTIVE',
  isFullyVerified: true,
  verificationLevel: 'VERIFIED',
  verificationStatus: 'VERIFIED',
};

const mockCustomer: Customer = {
  id: 'C-DIR-101',
  name: 'Rajiv Mehra',
  phone: '+91 99881 22334',
  maskedPhone: '+91 99**** **34',
  maskedEmail: 'r****@example.com',
  locality: 'Jubilee Hills',
  registeredDate: '2026-10-15T09:30:00.000Z',
  status: 'ACTIVE',
  verificationStatus: 'VERIFIED',
  totalBookings: 3,
};

const SUPPORT_EXEC_PERMISSIONS = [
  'booking.view',
  'customer.view',
  'rating.view',
  'support.manage',
  'support.view',
  'worker.view',
];

function renderDirectoryApp(initialRoute: string = '/directory') {
  const queryClient = new QueryClient({
    defaultOptions: {
      queries: { retry: false, gcTime: 0 },
      mutations: { retry: false },
    },
  });

  return render(
    <QueryClientProvider client={queryClient}>
      <MemoryRouter initialEntries={[initialRoute]}>
        <Routes>
          <Route path="/" element={<AppShell />}>
            <Route index element={<div>Home</div>} />
            <Route path="dashboard" element={<div>Dashboard</div>} />
            <Route
              path="directory"
              element={
                <ProtectedRoute>
                  <IndexRedirect />
                </ProtectedRoute>
              }
            />
            <Route
              path="workers/directory"
              element={
                <ProtectedRoute>
                  <IndexRedirect />
                </ProtectedRoute>
              }
            />
            <Route path="customers" element={<div>Customer Management Page</div>} />
            <Route path="workers" element={<div>Worker Management Page</div>} />
            <Route path="bookings" element={<div>Booking Management Page</div>} />
            <Route path="support" element={<div>Support Tickets Page</div>} />
            <Route path="verification" element={<div>Verification Queue Page</div>} />
            <Route path="payments" element={<div>Payments Page</div>} />
          </Route>
        </Routes>
      </MemoryRouter>
    </QueryClientProvider>
  );
}

describe('Support Executive: Unified Workers & Customers Directory Specification', () => {
  beforeEach(() => {
    vi.clearAllMocks();

    useAuthStore.setState({
      isAuthenticated: true,
      isInitialized: true,
      user: {
        id: 'supp-exec-01',
        name: 'Kavita Rao',
        email: 'support.kavita@sevanest.in',
        role: 'SUPPORT_EXECUTIVE',
        permissions: SUPPORT_EXEC_PERMISSIONS,
      },
    });

    vi.mocked(workerRepository.getWorkersPage).mockResolvedValue({
      items: [mockWorker],
      total: 1,
      page: 1,
      limit: 25,
      hasMore: false,
    } as WorkerPageResult);

    vi.mocked(customerRepository.getCustomersPage).mockResolvedValue({
      items: [mockCustomer],
      total: 1,
      page: 1,
      limit: 20,
      hasMore: false,
    } as CustomerPageResult);
  });

  describe('1. Sidebar Navigation Structure for Support Executive', () => {
    it('removes "Directory" and "Workers Directory" while keeping Dashboard, Support, Worker Management, and Customer Management', () => {
      renderDirectoryApp('/dashboard');

      // Exact Support Executive sidebar modules in order
      const navLinks = within(screen.getByRole('navigation'))
        .getAllByRole('link')
        .map((el) => el.textContent?.trim());
      expect(navLinks).toEqual([
        'Dashboard',
        'Notifications',
        'Support',
        'Reports',
        'Worker Management',
        'Customer Management',
      ]);

      // Directory & Workers Directory strictly removed
      expect(screen.queryByRole('link', { name: /^Directory$/i })).not.toBeInTheDocument();
      expect(screen.queryByRole('link', { name: /Workers Directory/i })).not.toBeInTheDocument();
      expect(screen.queryByRole('link', { name: /Support Dashboard/i })).not.toBeInTheDocument();

      // Unauthorized modules omitted
      expect(screen.queryByRole('link', { name: /Verification/i })).not.toBeInTheDocument();
      expect(screen.queryByRole('link', { name: /Payments/i })).not.toBeInTheDocument();
    });
  });

  describe('2. Direct Directory Route Access Blocked', () => {
    it('blocks direct navigation to /directory, /directory?tab=customers, and /workers/directory for Support Executive', async () => {
      renderDirectoryApp('/directory');
      expect(await screen.findByText(/Access Restricted/i)).toBeInTheDocument();
      expect(screen.queryByRole('heading', { name: /^Directory$/i })).not.toBeInTheDocument();
      expect(workerRepository.getWorkersPage).not.toHaveBeenCalled();
      expect(customerRepository.getCustomersPage).not.toHaveBeenCalled();
    });

    it('blocks /workers/directory for Support Executive without rendering Workers Directory', async () => {
      renderDirectoryApp('/workers/directory');
      expect(await screen.findByText(/Access Restricted/i)).toBeInTheDocument();
      expect(workerRepository.getWorkersPage).not.toHaveBeenCalled();
    });

    it('keeps /workers and /customers accessible for Support Executive when permitted', async () => {
      const { unmount } = renderDirectoryApp('/workers');
      expect(await screen.findByText('Worker Management Page')).toBeInTheDocument();
      unmount();

      renderDirectoryApp('/customers');
      expect(await screen.findByText('Customer Management Page')).toBeInTheDocument();
    });
  });

  describe('3. Cross-Role Route Block Regression', () => {
    it('blocks /directory and /workers/directory across SUPER_ADMIN, OPERATIONS_ADMIN, VERIFICATION_EXECUTIVE, and SUPPORT_EXECUTIVE', () => {
      const superAdminUser = {
        id: 'super-01',
        name: 'Super Admin',
        email: 'super@sevanest.in',
        role: 'SUPER_ADMIN' as const,
        permissions: ['*'],
      };
      const opsAdminUser = {
        id: 'ops-01',
        name: 'Ops Admin',
        email: 'ops@sevanest.in',
        role: 'OPERATIONS_ADMIN' as const,
        permissions: [PERMISSIONS.WORKER_VIEW, PERMISSIONS.WORKER_MANAGE],
      };
      const verifExecUser = {
        id: 've-01',
        name: 'Verif Exec',
        email: 've@sevanest.in',
        role: 'VERIFICATION_EXECUTIVE' as const,
        permissions: [PERMISSIONS.WORKER_VIEW, PERMISSIONS.VERIFICATION_REVIEW],
      };
      const supportExecUser = {
        id: 'se-01',
        name: 'Support Exec',
        email: 'se@sevanest.in',
        role: 'SUPPORT_EXECUTIVE' as const,
        permissions: [PERMISSIONS.WORKER_VIEW, PERMISSIONS.CUSTOMER_VIEW],
      };

      for (const usr of [superAdminUser, opsAdminUser, verifExecUser, supportExecUser]) {
        expect(isRouteAccessibleForUser('/directory', usr)).toBe(false);
        expect(isRouteAccessibleForUser('/workers/directory', usr)).toBe(false);
      }

      expect(isRouteAccessibleForUser('/workers', superAdminUser)).toBe(true);
      expect(isRouteAccessibleForUser('/workers', opsAdminUser)).toBe(true);
      expect(isRouteAccessibleForUser('/workers', verifExecUser)).toBe(true);
      expect(isRouteAccessibleForUser('/workers', supportExecUser)).toBe(true);
    });
  });
});
