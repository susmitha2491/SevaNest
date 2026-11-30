import React from 'react';
import { describe, it, expect, vi, beforeEach } from 'vitest';
import { render, screen, fireEvent, waitFor } from '@testing-library/react';
import { MemoryRouter } from 'react-router-dom';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { useAuthStore } from '../core/auth/authStore';
import { SupportTicketsPage } from '../features/support/presentation/SupportTicketsPage';
import { TicketDetailModal } from '../features/support/presentation/TicketDetailModal';
import { DirectoryPage } from '../features/directory/presentation/DirectoryPage';
import { WorkersDirectoryPage } from '../features/workers/presentation/WorkersDirectoryPage';
import { WorkerDirectoryModal } from '../features/workers/presentation/WorkerDirectoryModal';
import { WorkerDetailModal } from '../features/workers/presentation/WorkerDetailModal';
import { CustomersListPage } from '../features/customers/presentation/CustomersListPage';
import { supportRepository } from '../features/support/data/supportRepository';
import { workerRepository } from '../features/workers/data/workerRepository';
import { customerRepository } from '../features/customers/data/customerRepository';
import { SupportTicketDetail } from '../features/support/domain/types';
import { Worker, WorkerDetail } from '../features/workers/domain/types';
import { Customer, CustomerDetail } from '../features/customers/domain/types';
import { AdminRole } from '../core/auth/authTypes';

function renderWithProviders(ui: React.ReactElement, initialRoute = '/') {
  const queryClient = new QueryClient({
    defaultOptions: {
      queries: {
        retry: false,
      },
    },
  });
  return render(
    <QueryClientProvider client={queryClient}>
      <MemoryRouter initialEntries={[initialRoute]}>{ui}</MemoryRouter>
    </QueryClientProvider>
  );
}

const mockSupportExecutive = {
  id: 'supp-exec-01',
  name: 'Support Executive User',
  email: 'support.exec@sevanest.example.com',
  role: 'SUPPORT_EXECUTIVE' as AdminRole,
  permissions: ['support.view', 'support.manage', 'worker.view', 'customer.view', 'dashboard.view'],
};

describe('Support Executive Bugs (BUG-01 to BUG-10) Regression Suite', () => {
  beforeEach(() => {
    vi.clearAllMocks();
    useAuthStore.setState({
      user: mockSupportExecutive,
      isAuthenticated: true,
      isInitialized: true,
    });
  });

  describe('BUG-01 — Support Queue Search Bar Placeholder Layout', () => {
    it('renders the complete search placeholder text without clipping layout', () => {
      vi.spyOn(supportRepository, 'getTickets').mockResolvedValue({
        items: [],
        totalCount: 0,
        page: 1,
        pageSize: 10,
        totalPages: 0,
        slaAtRiskCount: 0,
        unassignedCount: 0,
        escalatedCount: 0,
        resolvedTodayCount: 0,
      });

      renderWithProviders(<SupportTicketsPage viewMode="all" />, '/support');

      const searchInput = screen.getByPlaceholderText(
        'Search by complainant, worker, ticket ID, booking ref...'
      );
      expect(searchInput).toBeInTheDocument();
      const wrapper = searchInput.closest('.search-input-wrapper');
      expect(wrapper).toBeInTheDocument();
      // Verify flex / minWidth accommodates the full placeholder
      expect(wrapper).toHaveStyle({ minWidth: 'min(100%, 380px)' });
    });
  });

  describe('BUG-02 — Support Queue Table Actions Column Centering', () => {
    it('centers the action buttons within the Actions column', async () => {
      const mockTicket = {
        id: 'TKT-001',
        complainantName: 'Ramesh Customer',
        complainantType: 'CUSTOMER',
        complainantId: 'C-01',
        complainantPhoneMasked: '+91 98**** **11',
        serviceCategory: 'Cook',
        disputeCategory: 'SERVICE_QUALITY',
        priority: 'MEDIUM',
        status: 'ASSIGNED',
        slaStatus: 'NORMAL',
        slaRemainingText: '2h remaining',
        description: 'Service Quality Issue',
        createdAt: '2026-11-20T10:00:00.000Z',
        caseNotes: [],
      } as unknown as SupportTicketDetail;

      vi.spyOn(supportRepository, 'getTickets').mockResolvedValue({
        items: [mockTicket],
        totalCount: 1,
        page: 1,
        pageSize: 10,
        totalPages: 1,
        slaAtRiskCount: 0,
        unassignedCount: 0,
        escalatedCount: 0,
        resolvedTodayCount: 0,
      });

      renderWithProviders(<SupportTicketsPage viewMode="all" />, '/support');

      const actionsHeader = await screen.findByRole('columnheader', { name: /actions/i });
      expect(actionsHeader).toHaveStyle({ textAlign: 'center' });

      const viewChatBtn = await screen.findByRole('button', { name: /view chat/i });
      const actionsCell = viewChatBtn.closest('td');
      expect(actionsCell).toHaveStyle({ textAlign: 'center' });
    });
  });

  describe('BUG-03 — Invalid Actions on Already Escalated Tickets', () => {
    const escalatedTicket = {
      id: '01a206de-a0c2-71a4-babf-f09f68cd2bf4',
      complainantName: 'Anil Worker',
      complainantType: 'WORKER',
      complainantId: 'W-01',
      complainantPhoneMasked: '+91 97**** **22',
      serviceCategory: 'Driver',
      disputeCategory: 'PAYMENT_QUERY',
      priority: 'HIGH',
      status: 'ESCALATED',
      slaStatus: 'BREACHED',
      slaRemainingText: 'Breached',
      description: 'Payment Dispute',
      createdAt: '2026-11-20T10:00:00.000Z',
      caseNotes: [],
    } as unknown as SupportTicketDetail;

    it('hides Resolve and Escalate buttons on already escalated tickets in the table', async () => {
      vi.spyOn(supportRepository, 'getTickets').mockResolvedValue({
        items: [escalatedTicket],
        totalCount: 1,
        page: 1,
        pageSize: 10,
        totalPages: 1,
        slaAtRiskCount: 0,
        unassignedCount: 0,
        escalatedCount: 1,
        resolvedTodayCount: 0,
      });

      renderWithProviders(<SupportTicketsPage viewMode="all" />, '/support');

      expect(await screen.findByRole('button', { name: /view chat/i })).toBeInTheDocument();
      expect(screen.queryByRole('button', { name: /^Resolve$/i })).not.toBeInTheDocument();
      expect(screen.queryByRole('button', { name: /^Escalate$/i })).not.toBeInTheDocument();
    });

    it('hides Resolve and Escalate buttons in TicketDetailModal when ticket is ESCALATED', () => {
      const detailTicket: SupportTicketDetail = {
        ...escalatedTicket,
        description: 'Detailed grievance note',
        caseNotes: [],
      };

      renderWithProviders(
        <TicketDetailModal
          ticket={detailTicket}
          isOpen={true}
          onClose={vi.fn()}
          onOpenResolve={vi.fn()}
          onOpenEscalate={vi.fn()}
        />
      );

      expect(screen.queryByRole('button', { name: /Resolve Ticket/i })).not.toBeInTheDocument();
      expect(screen.queryByRole('button', { name: /Escalate Ops/i })).not.toBeInTheDocument();
    });
  });

  describe('BUG-04 — Verification Dossier Access Control for Support Executive', () => {
    it('hides Verification Dossier button in WorkerDirectoryModal for Support Executive', async () => {
      const mockDetail = {
        id: '01a21632-57c2-73cb-bc13-40b7791c8a60',
        name: 'Kavitha',
        phone: '+919848011223',
        category: 'House Maid',
        experienceYears: 4,
        ratingAverage: 4.9,
        totalReviews: 20,
        locality: 'Banjara Hills',
        status: 'ACTIVE',
        isFullyVerified: true,
        verificationLevel: 'VERIFIED',
        verificationStatus: 'VERIFIED',
      } as unknown as WorkerDetail;

      vi.spyOn(workerRepository, 'getWorkerById').mockResolvedValue(mockDetail);

      renderWithProviders(
        <WorkerDirectoryModal
          workerId="01a21632-57c2-73cb-bc13-40b7791c8a60"
          onClose={vi.fn()}
        />
      );

      expect(await screen.findByRole('heading', { name: 'Kavitha' })).toBeInTheDocument();
      expect(screen.queryByTestId('open-verification-dossier-btn')).not.toBeInTheDocument();
      expect(screen.queryByText('Verification Dossier')).not.toBeInTheDocument();
    });

    it('hides Dossier button in WorkersDirectoryPage for Support Executive', async () => {
      const mockWorker = {
        id: '01a21632-57c2-73cb-bc13-40b7791c8a60',
        name: 'Kavitha',
        phone: '+919848011223',
        category: 'House Maid',
        categories: ['House Maid'],
        experienceYears: 4,
        ratingAverage: 4.9,
        totalReviews: 20,
        locality: 'Banjara Hills',
        status: 'ACTIVE',
        isFullyVerified: true,
        verificationLevel: 'VERIFIED',
        verificationStatus: 'VERIFIED',
      } as unknown as Worker;

      vi.spyOn(workerRepository, 'getWorkersPage').mockResolvedValue({
        items: [mockWorker],
        total: 1,
        page: 1,
        limit: 10,
        hasMore: false,
      });

      renderWithProviders(<WorkersDirectoryPage />);

      expect(await screen.findByText('Kavitha')).toBeInTheDocument();
      expect(screen.queryByTitle(/Inspect verification dossier/i)).not.toBeInTheDocument();
    });
  });

  describe('BUG-05 — Directory Worker Pagination Advancement', () => {
    it('enables Next button on Page 1 when multiple pages exist and updates page on click', async () => {
      const page1Workers: Worker[] = Array.from({ length: 10 }, (_, i) => ({
        id: `W-P1-${i + 1}`,
        name: `Worker Page1 ${i + 1}`,
        phone: '+919848011000',
        category: 'Cook',
        categories: ['Cook'],
        experienceYears: 2,
        ratingAverage: 4.5,
        totalReviews: 10,
        locality: 'Madhapur',
        status: 'ACTIVE',
        isFullyVerified: true,
        verificationLevel: 'VERIFIED',
        verificationStatus: 'VERIFIED',
      } as unknown as Worker));

      const page2Workers: Worker[] = Array.from({ length: 10 }, (_, i) => ({
        id: `W-P2-${i + 1}`,
        name: `Worker Page2 ${i + 1}`,
        phone: '+919848012000',
        category: 'Cook',
        categories: ['Cook'],
        experienceYears: 2,
        ratingAverage: 4.5,
        totalReviews: 10,
        locality: 'Madhapur',
        status: 'ACTIVE',
        isFullyVerified: true,
        verificationLevel: 'VERIFIED',
        verificationStatus: 'VERIFIED',
      } as unknown as Worker));

      const getWorkersPageSpy = vi.spyOn(workerRepository, 'getWorkersPage');
      getWorkersPageSpy.mockImplementation(async (_filter, page) => {
        return {
          items: page === 2 ? page2Workers : page1Workers,
          total: 41,
          page: page || 1,
          limit: 10,
          hasMore: (page || 1) < 5,
        };
      });

      renderWithProviders(<DirectoryPage />, '/directory?tab=workers');

      expect(await screen.findByText('Showing 10 of 41 verified workers')).toBeInTheDocument();
      expect(screen.getByText('Page 1 of 5')).toBeInTheDocument();

      const nextBtn = screen.getByRole('button', { name: /^Next$/i });
      expect(nextBtn).toBeEnabled();

      fireEvent.click(nextBtn);

      await waitFor(() => {
        expect(screen.getByText('Page 2 of 5')).toBeInTheDocument();
      });
      expect(await screen.findByText('Worker Page2 1')).toBeInTheDocument();
    });
  });

  describe('BUG-06 — Directory Worker Row Click Isolation', () => {
    it('does not open profile when clicking worker name or non-action cells', async () => {
      const mockWorker = {
        id: '01a21242-5b6b-76bd-a126-094762056d18',
        name: 'Hyy',
        phone: '+919848033445',
        category: 'Driver',
        categories: ['Driver'],
        experienceYears: 5,
        ratingAverage: 4.7,
        totalReviews: 15,
        locality: 'Gachibowli',
        status: 'ACTIVE',
        isFullyVerified: true,
        verificationLevel: 'VERIFIED',
        verificationStatus: 'VERIFIED',
      } as unknown as Worker;

      vi.spyOn(workerRepository, 'getWorkersPage').mockResolvedValue({
        items: [mockWorker],
        total: 1,
        page: 1,
        limit: 10,
        hasMore: false,
      });

      renderWithProviders(<DirectoryPage />, '/directory?tab=workers');

      const nameCell = await screen.findByText('Hyy');
      fireEvent.click(nameCell);

      // Modal should NOT open from row click
      expect(screen.queryByRole('dialog')).not.toBeInTheDocument();
      expect(screen.queryByLabelText(/Close modal/i)).not.toBeInTheDocument();

      // Only View Profile button opens the profile
      const viewProfileBtn = screen.getByRole('button', { name: /View Profile/i });
      fireEvent.click(viewProfileBtn);

      await waitFor(() => {
        expect(screen.getByRole('dialog')).toBeInTheDocument();
      });
    });
  });

  describe('BUG-07 — Directory Customer Row Click Isolation', () => {
    it('does not open profile when clicking customer name or non-action cells', async () => {
      const mockCustomer: Customer = {
        id: '01a20cd3-8802-743f-8191-20bfecc2eacc',
        name: 'nana',
        phone: '+919848055667',
        maskedPhone: '+91 98**** **67',
        maskedEmail: 'n****@gmail.com',
        locality: 'Kondapur',
        status: 'ACTIVE',
        verificationStatus: 'VERIFIED',
        totalBookings: 3,
        registeredDate: '2026-10-15T09:00:00.000Z',
      };
      const mockCustomerDetail: CustomerDetail = {
        ...mockCustomer,
        fullAddress: 'Flat 401, Kondapur, Hyderabad',
        activeBookings: 1,
        totalSpendINR: 4500,
        openGrievances: 0,
        bookings: [],
        complaints: [],
        notes: [],
      };

      vi.spyOn(customerRepository, 'getCustomersPage').mockResolvedValue({
        items: [mockCustomer],
        total: 1,
        page: 1,
        limit: 20,
        hasMore: false,
      });
      vi.spyOn(customerRepository, 'getCustomerById').mockResolvedValue(mockCustomerDetail);
      vi.spyOn(workerRepository, 'getWorkersPage').mockResolvedValue({
        items: [],
        total: 0,
        page: 1,
        limit: 10,
        hasMore: false,
      });

      renderWithProviders(<DirectoryPage />, '/directory?tab=customers');

      const nameCell = await screen.findByText('nana');
      fireEvent.click(nameCell);

      // Modal should NOT open from row click
      expect(screen.queryByRole('dialog')).not.toBeInTheDocument();

      // Only View Profile button opens customer profile
      const viewProfileBtn = screen.getByRole('button', { name: /View Profile/i });
      fireEvent.click(viewProfileBtn);

      await waitFor(() => {
        expect(screen.getByRole('dialog')).toBeInTheDocument();
      });
    });
  });

  describe('BUG-08 — Worker Management KYC Controls Restriction', () => {
    it('restricts KYC verification controls when viewed in read-only mode for Support Executive', async () => {
      const mockWorkerDetail = {
        id: 'W-PENDING-01',
        name: 'Pending Worker Raju',
        phone: '+919848099887',
        category: 'Cook',
        experienceYears: 3,
        ratingAverage: 0,
        totalReviews: 0,
        locality: 'Jubilee Hills',
        status: 'ACTIVE',
        isFullyVerified: false,
        verificationLevel: 'UNVERIFIED',
        verificationStatus: 'PENDING',
        verification: {
          phoneOtpVerified: true,
          criminalRecordStatus: 'PENDING',
          identityProofStatus: 'PENDING',
          addressProofStatus: 'PENDING',
          referenceCheckStatus: 'PENDING',
          skillProofStatus: 'PENDING',
        },
        documents: [
          {
            id: 'DOC-01',
            documentType: 'IDENTITY',
            documentTypeName: 'Aadhaar Identity Card',
            status: 'SUBMITTED',
            submittedAt: '2026-11-10T10:00:00.000Z',
          },
        ],
      } as unknown as WorkerDetail;

      vi.spyOn(workerRepository, 'getWorkerById').mockResolvedValue(mockWorkerDetail);

      renderWithProviders(
        <WorkerDetailModal
          workerId="W-PENDING-01"
          onClose={vi.fn()}
          readOnly={true}
        />
      );

      expect(await screen.findByText('Pending Worker Raju')).toBeInTheDocument();

      // Verify KYC verification controls are hidden
      expect(screen.queryByRole('button', { name: /^Accept$/i })).not.toBeInTheDocument();
      expect(screen.queryByRole('button', { name: /Reject Document/i })).not.toBeInTheDocument();
      expect(screen.queryByRole('button', { name: /Request Re-verification/i })).not.toBeInTheDocument();
      expect(screen.queryByTestId('stage4-card-reject-btn')).not.toBeInTheDocument();
      expect(screen.queryByRole('button', { name: /Sign Off Verification/i })).not.toBeInTheDocument();
    });
  });

  describe('BUG-09 — Customer Management Actions Column Visibility', () => {
    it('renders visible View Profile button in the Actions column for Support Executive', async () => {
      const mockCustomer: Customer = {
        id: '01a20cd3-8802-743f-8191-20bfecc2eacc',
        name: 'nana',
        phone: '+919848055667',
        maskedPhone: '+91 98**** **67',
        maskedEmail: 'n****@gmail.com',
        locality: 'Kondapur',
        status: 'ACTIVE',
        verificationStatus: 'VERIFIED',
        totalBookings: 2,
        registeredDate: '2026-10-15T09:00:00.000Z',
      };

      const mockCustomerDetail: CustomerDetail = {
        ...mockCustomer,
        fullAddress: 'Flat 401, Kondapur, Hyderabad',
        activeBookings: 1,
        totalSpendINR: 4500,
        openGrievances: 0,
        bookings: [],
        complaints: [],
        notes: [],
      };

      vi.spyOn(customerRepository, 'getCustomersPage').mockResolvedValue({
        items: [mockCustomer],
        total: 1,
        page: 1,
        limit: 20,
        hasMore: false,
      });
      vi.spyOn(customerRepository, 'getCustomerById').mockResolvedValue(mockCustomerDetail);

      renderWithProviders(<CustomersListPage />, '/customers');

      // Actions column must have a visible View Profile button
      const viewProfileBtn = await screen.findByTestId('customer-view-profile-btn');
      expect(viewProfileBtn).toBeInTheDocument();
      expect(viewProfileBtn).toBeVisible();

      // Clicking View Profile opens the customer modal
      fireEvent.click(viewProfileBtn);
      await waitFor(() => {
        expect(screen.getByRole('dialog')).toBeInTheDocument();
      });
    });
  });

  describe('BUG-10 — Customer IDs Display Clean Format Without Leading Ellipsis', () => {
    it('displays customer ID cleanly without leading ellipsis (…)', async () => {
      const mockCustomer: Customer = {
        id: '01a20cd3-8802-743f-8191-20bfecc2eacc',
        name: 'nana',
        phone: '+919848055667',
        maskedPhone: '+91 98**** **67',
        maskedEmail: 'n****@gmail.com',
        locality: 'Kondapur',
        status: 'ACTIVE',
        verificationStatus: 'VERIFIED',
        totalBookings: 2,
        registeredDate: '2026-10-15T09:00:00.000Z',
      };

      vi.spyOn(customerRepository, 'getCustomersPage').mockResolvedValue({
        items: [mockCustomer],
        total: 1,
        page: 1,
        limit: 20,
        hasMore: false,
      });

      renderWithProviders(<CustomersListPage />, '/customers');

      const idSpan = await screen.findByTestId('customer-short-id');
      expect(idSpan).toBeInTheDocument();
      expect(idSpan.textContent).not.toMatch(/^…/);
      expect(idSpan.textContent).toContain('01a20cd3');
      expect(idSpan).toHaveAttribute('data-full-id', '01a20cd3-8802-743f-8191-20bfecc2eacc');
    });
  });
});
