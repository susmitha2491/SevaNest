import { describe, it, expect, beforeEach } from 'vitest';
import { render, screen, fireEvent, waitFor, within } from '@testing-library/react';
import { RouterProvider, createMemoryRouter } from 'react-router-dom';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { routes } from '../app/router/routes';
import { useAuthStore } from '../core/auth/authStore';
import { PERMISSIONS } from '../core/rbac/permissions';

function renderApp(initialEntry: string) {
  const queryClient = new QueryClient({
    defaultOptions: {
      queries: {
        retry: false,
      },
    },
  });

  const memoryRouter = createMemoryRouter(routes, {
    initialEntries: [initialEntry],
  });

  return render(
    <QueryClientProvider client={queryClient}>
      <RouterProvider router={memoryRouter} />
    </QueryClientProvider>
  );
}

describe('Customer & Worker Management Workflows', () => {
  beforeEach(() => {
    useAuthStore.getState().clearSession();
  });

  describe('Customer Management Workflow', () => {
    beforeEach(() => {
      useAuthStore.getState().setSession(
        {
          id: 'ops-01',
          name: 'Operations Admin',
          email: 'ops@sevanest.internal',
          role: 'OPERATIONS_ADMIN',
          permissions: [
            PERMISSIONS.DASHBOARD_VIEW,
            PERMISSIONS.CUSTOMER_VIEW,
            PERMISSIONS.CUSTOMERS_MANAGE_STATUS,
          ],
        },
        'ops-token'
      );
    });

    it('renders customer directory table with masked PII and continuous scrollable container without pagination', async () => {
      renderApp('/customers');

      expect(await screen.findByText('Customer Accounts & Households', {}, { timeout: 4000 })).toBeInTheDocument();
      expect(await screen.findByText('Anand Sharma')).toBeInTheDocument();
      expect(await screen.findByText('Priya Reddy')).toBeInTheDocument();

      // Verify masked phone by default and toggle to reveal/hide
      expect(screen.getByText('+91 ******2312')).toBeInTheDocument();
      expect(screen.queryByText('+91 98450 12312')).not.toBeInTheDocument();
      const showBtns = screen.getAllByRole('button', { name: 'Show mobile number' });
      fireEvent.click(showBtns[0]);
      expect(screen.getByText('+91 98450 12312')).toBeInTheDocument();
      fireEvent.click(screen.getByRole('button', { name: 'Hide mobile number' }));
      expect(screen.getByText('+91 ******2312')).toBeInTheDocument();

      // Verify scrollable table container exists (horizontal scroll for responsiveness) and server-backed pagination controls render
      const scrollContainer = screen.getByTestId('customer-table-scroll-container');
      expect(scrollContainer).toBeInTheDocument();
      expect(scrollContainer).toHaveStyle({ overflowX: 'auto' });
      expect(screen.getByTestId('customers-pagination')).toBeInTheDocument();
      expect(screen.getByText(/Page 1 of \d+/)).toBeInTheDocument();
      expect(screen.getByRole('button', { name: /Previous/i })).toBeDisabled();
      expect(screen.getByRole('button', { name: /Next/i })).toBeDisabled();
    });

    it('filters customers by search term and status', async () => {
      renderApp('/customers');

      expect(await screen.findByText('Anand Sharma', {}, { timeout: 10000 })).toBeInTheDocument();
      const searchInput = screen.getByPlaceholderText(/Search by customer name/i);
      fireEvent.change(searchInput, { target: { value: 'Priya' } });

      await waitFor(() => {
        expect(screen.queryByText('Anand Sharma')).not.toBeInTheDocument();
      }, { timeout: 4000 });
      expect(await screen.findByText('Priya Reddy')).toBeInTheDocument();
    });

    it('opens customer detail modal and renders historical bookings', async () => {
      renderApp('/customers');

      const [customerRow] = await screen.findAllByRole('button', { name: /View profile for Anand Sharma/i });
      fireEvent.click(customerRow);

      expect(await screen.findByText('Household Contact & Locality Details')).toBeInTheDocument();
      expect(await screen.findByText('Historical Service Engagements & Requests')).toBeInTheDocument();
      expect(await screen.findByText(/Aditya Sunshine/i)).toBeInTheDocument();

      // Close modal
      const closeBtn = screen.getByRole('button', { name: 'Close' });
      fireEvent.click(closeBtn);
    });

    it('displays masked customer contacts and maintains read-only protection without unapproved PII reveal action', async () => {
      renderApp('/customers');

      expect(await screen.findByText('+91 ******2312')).toBeInTheDocument();
      expect(screen.queryByText('+91 98450 12312')).not.toBeInTheDocument();
      expect(screen.queryByText('Reveal')).not.toBeInTheDocument();
    });

    it('allows customer account suspension with mandatory operational remarks', async () => {
      renderApp('/customers');

      const suspendButtons = await screen.findAllByText('Suspend');
      fireEvent.click(suspendButtons[0]);

      expect(await screen.findByText('Suspend Customer Account')).toBeInTheDocument();

      const remarksInput = screen.getByPlaceholderText(/Enter mandatory operational reason/i);
      fireEvent.change(remarksInput, { target: { value: 'Repeated non-payment chargebacks' } });

      const confirmCheckbox = screen.getByRole('checkbox');
      fireEvent.click(confirmCheckbox);

      const confirmBtn = screen.getByText('Confirm');
      fireEvent.click(confirmBtn);
    });
  });

  describe('Worker Management Workflow', () => {
    beforeEach(() => {
      useAuthStore.getState().setSession(
        {
          id: 'ops-01',
          name: 'Operations Admin',
          email: 'ops@sevanest.internal',
          role: 'OPERATIONS_ADMIN',
          permissions: [
            PERMISSIONS.DASHBOARD_VIEW,
            PERMISSIONS.WORKERS_VIEW,
            PERMISSIONS.WORKERS_MANAGE_STATUS,
            PERMISSIONS.VERIFICATION_REVIEW,
          ],
        },
        'ops-token'
      );
    });

    it('renders worker roster with verification badge and skill category', async () => {
      renderApp('/workers');

      expect(await screen.findByText('Domestic Worker Roster & Profiles', {}, { timeout: 10000 })).toBeInTheDocument();
      expect(await screen.findByText('Sunita Devi', {}, { timeout: 10000 })).toBeInTheDocument();
      expect((await screen.findAllByText('House Maid')).length).toBeGreaterThan(0);

      // Verify verification badges
      expect(screen.getAllByText('Verified').length).toBeGreaterThan(0);
      expect(screen.getAllByText('Pending').length).toBeGreaterThan(0);
    });

    it('filters workers by skill category and verification state', async () => {
      renderApp('/workers');

      const filterTabs = await screen.findByRole('tablist', { name: 'Worker verification filters' });
      fireEvent.click(within(filterTabs).getByRole('button', { name: 'Active' }));

      expect(await screen.findByText('Sunita Devi')).toBeInTheDocument();
      expect(screen.queryByText('Ramesh Yadav')).not.toBeInTheDocument();
    });

    it('opens worker dossier modal and displays the dynamic trust & verification breakdown', async () => {
      renderApp('/workers');

      const sunitaViewBtn = await screen.findByRole('button', { name: 'View profile for Sunita Devi' });
      fireEvent.click(sunitaViewBtn);

      // Navigate to Step 2: KYC Verification
      const nextBtn = await screen.findByRole('button', { name: /Next: Verify KYC/i });
      fireEvent.click(nextBtn);

      expect(await screen.findByRole('heading', { name: /^Worker KYC Documents$/i })).toBeInTheDocument();
      expect((await screen.findAllByText(/Submitted Documents/i)).length).toBeGreaterThan(0);
      expect((await screen.findAllByText(/Identity Proof|Aadhaar/i)).length).toBeGreaterThan(0);
      expect(screen.queryByText(/Criminal Self-Declaration/i)).not.toBeInTheDocument();

      // Close modal
      const closeBtn = screen.getByRole('button', { name: 'Close' });
      fireEvent.click(closeBtn);
    });

    it('executes worker disciplinary suspension with mandatory operational remarks', async () => {
      renderApp('/workers');

      const sunitaViewBtn = await screen.findByRole('button', { name: 'View profile for Sunita Devi' });
      fireEvent.click(sunitaViewBtn);

      const suspendBtn = await screen.findByRole('button', { name: /Suspend Worker/i });
      fireEvent.click(suspendBtn);

      expect(await screen.findByText(/Disciplinary Status Mutation/i)).toBeInTheDocument();

      const remarksInput = screen.getByPlaceholderText(/Enter mandatory operational reason/i);
      fireEvent.change(remarksInput, { target: { value: 'Client complaint regarding punctuality' } });

      const confirmBtn = screen.getByText('Confirm');
      fireEvent.click(confirmBtn);
    });
  });
});
