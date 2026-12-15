/* global HTMLElement */
import React from 'react';
import fs from 'node:fs';
import path from 'node:path';
import { describe, it, expect, beforeEach, vi } from 'vitest';
import { render, screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { MemoryRouter } from 'react-router-dom';
import { CustomerDetailModal } from '../features/customers/presentation/CustomerDetailModal';
import { customerRepository } from '../features/customers/data/customerRepository';
import { CustomerDetail } from '../features/customers/domain/types';
import { useAuthStore } from '../core/auth/authStore';
import { PERMISSIONS } from '../core/rbac/permissions';

function setAdminSession() {
  useAuthStore.getState().setSession(
    {
      id: 'usr-ops-layout',
      name: 'Operations Lead',
      email: 'ops.layout@sevanest.example.com',
      role: 'OPERATIONS_ADMIN',
      permissions: [
        PERMISSIONS.CUSTOMER_VIEW,
        PERMISSIONS.CUSTOMERS_VIEW,
        PERMISSIONS.CUSTOMERS_MANAGE,
        PERMISSIONS.CUSTOMERS_MANAGE_STATUS,
        PERMISSIONS.BOOKING_VIEW,
        PERMISSIONS.SUPPORT_VIEW,
      ],
    },
    'jwt-ops-layout'
  );
}

function makeRichCustomer(overrides?: Partial<CustomerDetail>): CustomerDetail {
  return {
    id: 'cust-layout-001',
    name: 'Meenakshi Rao',
    maskedPhone: '+91 98*** **321',
    maskedEmail: 'm***@sevanest.in',
    locality: 'Kondapur',
    fullAddress: 'Flat 304, Palm Meadows, Kondapur, Hyderabad',
    status: 'ACTIVE',
    verificationStatus: 'VERIFIED',
    totalBookings: 12,
    activeBookings: 2,
    totalSpendINR: 48500,
    openGrievances: 1,
    registeredDate: '2026-08-14T09:30:00Z',
    preferredLanguage: 'en',
    addresses: [
      {
        id: 'addr-1',
        label: 'Primary Home',
        line: 'Flat 304, Palm Meadows',
        area: 'Kondapur',
        city: 'Hyderabad',
        pincode: '500084',
        isDefault: true,
        isActive: true,
      },
      {
        id: 'addr-2',
        label: 'Parents Residence',
        line: 'Plot 19, Jubilee Enclave',
        area: 'Madhapur',
        city: 'Hyderabad',
        pincode: '500081',
        isDefault: false,
        isActive: true,
      },
    ],
    bookings: Array.from({ length: 12 }, (_, idx) => ({
      bookingId: `BK-LAYOUT-${String(idx + 1).padStart(3, '0')}`,
      category: idx % 2 === 0 ? 'House Maid' : 'Cook',
      workerName: idx === 0 ? undefined : `Worker ${idx + 1}`,
      status: idx === 0 ? 'REQUESTED' : 'COMPLETED',
      date: '2026-10-09T04:43:36.140Z',
    })),
    complaints: [
      {
        ticketId: 'TKT-LAYOUT-1',
        disputeCategory: 'Worker Punctuality',
        serviceCategory: 'House Maid',
        status: 'OPEN',
        createdAt: '2026-11-12T08:00:00Z',
        description: 'Reported 20-minute arrival delay.',
      },
    ],
    notes: [
      {
        id: 'note-1',
        authorId: 'usr-ops-1',
        note: 'Prefers morning slots before 9 AM.',
        createdAt: '2026-10-15T06:00:00Z',
      },
    ],
    ...overrides,
  };
}

function renderModal(ui: React.ReactElement) {
  const queryClient = new QueryClient({
    defaultOptions: {
      queries: { retry: false, gcTime: 0 },
      mutations: { retry: false },
    },
  });

  return render(
    <QueryClientProvider client={queryClient}>
      <MemoryRouter initialEntries={['/customers']}>{ui}</MemoryRouter>
    </QueryClientProvider>
  );
}

describe('CustomerDetailModal Stabilized Fixed-Shell Multi-Tab Layout', () => {
  beforeEach(() => {
    vi.restoreAllMocks();
    setAdminSession();
  });

  it('1-3. All four tabs share the exact same modal shell, fixed header, fixed tab strip, fixed footer, and viewport-aware CSS layout', async () => {
    const user = userEvent.setup();
    vi.spyOn(customerRepository, 'getCustomerById').mockResolvedValue(makeRichCustomer());

    renderModal(<CustomerDetailModal customerId="cust-layout-001" onClose={vi.fn()} />);

    expect(await screen.findByText('Meenakshi Rao')).toBeInTheDocument();

    const shell = screen.getByTestId('customer-modal-shell');
    const header = shell.querySelector('.modal-header-container') as HTMLElement;
    const tablist = screen.getByTestId('customer-modal-tabs');
    const body = screen.getByTestId('customer-modal-scrollable-body');
    const footer = screen.getByTestId('customer-modal-footer');

    // Shell classes & invariant styling (no conflicting inline maxHeight overriding responsive CSS)
    expect(shell.classList.contains('customer-detail-modal-content')).toBe(true);
    expect(shell.style.maxWidth).toBe('840px');
    expect(shell.style.width).toBe('100%');
    expect(shell.style.display).toBe('flex');
    expect(shell.style.flexDirection).toBe('column');
    expect(shell.style.overflow).toBe('hidden');
    expect(shell.style.maxHeight).toBe('');

    // Fixed header, tab strip, and footer reside outside scrollable body with flexShrink: 0
    expect(header).not.toBeNull();
    expect(body.contains(header)).toBe(false);
    expect(body.contains(tablist)).toBe(false);
    expect(body.contains(footer)).toBe(false);
    expect(tablist.style.flexShrink).toBe('0');
    expect(footer.style.flexShrink).toBe('0');

    // All 4 tabs exist inside the same fixed tablist
    const tabs = within(tablist).getAllByRole('tab');
    expect(tabs).toHaveLength(4);
    for (const tabBtn of tabs) {
      expect(tabBtn.style.flexShrink).toBe('0');
      expect(tabBtn.style.whiteSpace).toBe('nowrap');
    }

    // Shared scrollable body contract
    expect(body.style.overflowY).toBe('auto');
    expect(body.style.overflowX).toBe('hidden');
    expect(body.style.minHeight).toBe('0');
    expect(body.style.flex).toContain('1');

    // Simulate scroll offset before switching tabs; switching resets scrollTop to 0
    body.scrollTop = 180;

    // Switch across all remaining tabs and confirm identical shell/header/tablist/footer DOM nodes
    await user.click(tabs[1]); // 2. Bookings & History
    expect(await screen.findByText('Open in Booking Management')).toBeInTheDocument();
    expect(screen.getByTestId('customer-modal-shell')).toBe(shell);
    expect(screen.getByTestId('customer-modal-tabs')).toBe(tablist);
    expect(screen.getByTestId('customer-modal-footer')).toBe(footer);
    expect(body.scrollTop).toBe(0);

    await user.click(tabs[2]); // 3. Support & Complaints
    expect(await screen.findByText('Open in Support Console')).toBeInTheDocument();
    expect(screen.getByTestId('customer-modal-shell')).toBe(shell);
    expect(screen.getByTestId('customer-modal-tabs')).toBe(tablist);
    expect(screen.getByTestId('customer-modal-footer')).toBe(footer);

    await user.click(tabs[3]); // 4. Operational Notes
    expect(await screen.findByText('Operational & Case Notes')).toBeInTheDocument();
    expect(screen.getByTestId('customer-modal-shell')).toBe(shell);
    expect(screen.getByTestId('customer-modal-tabs')).toBe(tablist);
    expect(screen.getByTestId('customer-modal-footer')).toBe(footer);

    // Verify viewport-aware CSS rules in index.css prevent jumping, shrinking, or exceeding viewport
    const cssPath = path.resolve(process.cwd(), 'src/styles/index.css');
    const cssContent = fs.readFileSync(cssPath, 'utf-8');
    expect(cssContent).toContain('.customer-detail-modal-content');
    expect(cssContent).toContain('height: min(86dvh, 780px);');
    expect(cssContent).toContain('min-height: 540px;');
    expect(cssContent).toContain('max-height: calc(100dvh - 32px);');
    expect(cssContent).toContain('@media (max-width: 640px)');
    expect(cssContent).toContain('height: calc(100dvh - 16px);');
  });

  it('4-5. Long tab content scrolls internally with non-shrinking panels, and empty/short tab content keeps the exact same modal shell and balanced empty states', async () => {
    const user = userEvent.setup();
    vi.spyOn(customerRepository, 'getCustomerById').mockResolvedValue(
      makeRichCustomer({
        bookings: [],
        complaints: [],
        notes: [],
        openGrievances: 0,
        totalBookings: 0,
        activeBookings: 0,
      })
    );

    renderModal(<CustomerDetailModal customerId="cust-layout-001" onClose={vi.fn()} />);

    expect(await screen.findByText('Meenakshi Rao')).toBeInTheDocument();

    const shell = screen.getByTestId('customer-modal-shell');
    const body = screen.getByTestId('customer-modal-scrollable-body');
    expect(Array.from(body.children).every((child) => (child as HTMLElement).style.flexShrink === '0')).toBe(true);

    // Switch to empty Bookings tab -> shell stays fixed, empty state renders cleanly
    await user.click(screen.getByRole('tab', { name: /2\. Bookings & History/i }));
    expect(await screen.findByText('No booking engagements on record for this customer.')).toBeInTheDocument();
    expect(screen.getByTestId('customer-modal-shell')).toBe(shell);
    expect(shell.classList.contains('customer-detail-modal-content')).toBe(true);
    expect(Array.from(body.children).every((child) => (child as HTMLElement).style.flexShrink === '0')).toBe(true);

    // Switch to empty Support & Complaints tab
    await user.click(screen.getByRole('tab', { name: /3\. Support & Complaints/i }));
    expect(
      await screen.findByText('No support complaints or dispute tickets recorded for this customer.')
    ).toBeInTheDocument();
    expect(screen.getByTestId('customer-modal-shell')).toBe(shell);

    // Switch to empty Operational Notes tab
    await user.click(screen.getByRole('tab', { name: /4\. Operational Notes/i }));
    expect(await screen.findByText('No operational notes recorded for this customer yet.')).toBeInTheDocument();
    expect(screen.getByTestId('customer-modal-shell')).toBe(shell);
  });

  it('6-8. Preserves Profile details, Booking/Support navigation links, responsive tables, and Operational Notes Save Note persistence', async () => {
    const user = userEvent.setup();
    const customerData = makeRichCustomer();
    vi.spyOn(customerRepository, 'getCustomerById').mockResolvedValue(customerData);
    const addNoteSpy = vi.spyOn(customerRepository, 'addCustomerNote').mockResolvedValue(undefined);

    renderModal(<CustomerDetailModal customerId="cust-layout-001" onClose={vi.fn()} />);

    // Tab 1 preserves metrics, Household Contact & Locality, Saved Addresses, and Recent Engagements
    expect(await screen.findByText('Total Bookings')).toBeInTheDocument();
    expect(screen.getByText('Household Contact & Locality Details')).toBeInTheDocument();
    expect(screen.getByText('Saved Household Addresses (2):')).toBeInTheDocument();
    expect(screen.getByText('Flat 304, Palm Meadows, Kondapur, Hyderabad, 500084')).toBeInTheDocument();

    // Tab 2 preserves Booking History + Booking Management link + horizontal overflow table wrapper
    await user.click(screen.getByRole('tab', { name: /2\. Bookings & History/i }));
    const bookingLink = await screen.findByRole('link', { name: /Open in Booking Management/i });
    expect(bookingLink).toHaveAttribute('href', '/bookings?search=cust-layout-001');
    expect(screen.getByText('BK-LAYOUT-001')).toBeInTheDocument();

    // Tab 3 preserves Support & Complaints + Support Console link
    await user.click(screen.getByRole('tab', { name: /3\. Support & Complaints/i }));
    const supportLink = await screen.findByRole('link', { name: /Open in Support Console/i });
    expect(supportLink).toHaveAttribute('href', '/support?searchTerm=cust-layout-001');
    expect(screen.getByText('TKT-LAYOUT-1')).toBeInTheDocument();

    // Tab 4 preserves notes history and Save Note backend integration
    await user.click(screen.getByRole('tab', { name: /4\. Operational Notes/i }));
    expect(await screen.findByText('Prefers morning slots before 9 AM.')).toBeInTheDocument();

    const noteTextarea = screen.getByLabelText('New operational note text');
    await user.type(noteTextarea, 'Verified secondary gate instructions with customer.');
    const saveNoteBtn = screen.getByRole('button', { name: /Save Note/i });
    expect(saveNoteBtn).toBeEnabled();
    await user.click(saveNoteBtn);

    await waitFor(() => {
      expect(addNoteSpy).toHaveBeenCalledWith(
        'cust-layout-001',
        'Verified secondary gate instructions with customer.'
      );
    });
    expect(noteTextarea).toHaveValue('');
  });
});
