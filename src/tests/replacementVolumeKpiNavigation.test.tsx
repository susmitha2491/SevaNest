import React from 'react';
import { describe, it, expect, beforeEach, afterEach, vi } from 'vitest';
import { render, screen, waitFor } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { MemoryRouter, Routes, Route, useLocation, useNavigate } from 'react-router-dom';
import { SuperAdminDashboard } from '../features/dashboard/presentation/SuperAdminDashboard';
import { BookingsListPage } from '../features/bookings/presentation/BookingsListPage';
import { dashboardRepository } from '../features/dashboard/data/dashboardRepository';
import { bookingRepository } from '../features/bookings/data/bookingRepository';
import { workerRepository } from '../features/workers/data/workerRepository';
import { useAuthStore } from '../core/auth/authStore';
import { PERMISSIONS } from '../core/rbac/permissions';

const RouteTracker: React.FC = () => {
  const loc = useLocation();
  return <div data-testid="current-route">{loc.pathname + loc.search}</div>;
};

const SidebarAllBookingsButton: React.FC = () => {
  const navigate = useNavigate();
  return (
    <button type="button" onClick={() => navigate('/bookings')}>
      Nav All Bookings
    </button>
  );
};

function renderWithRoutes(ui: React.ReactElement, initialPath = '/dashboard') {
  const qc = new QueryClient({
    defaultOptions: {
      queries: { retry: false, gcTime: 0 },
      mutations: { retry: false },
    },
  });
  return {
    qc,
    ...render(
      <QueryClientProvider client={qc}>
        <MemoryRouter initialEntries={[initialPath]}>
          {ui}
          <RouteTracker />
        </MemoryRouter>
      </QueryClientProvider>
    ),
  };
}

describe('Replacement Volume KPI Navigation & Booking Status Tab Sync', () => {
  beforeEach(() => {
    vi.restoreAllMocks();
    useAuthStore.getState().setSession(
      {
        id: 'STAFF-SUPER-01',
        name: 'Super Administrator',
        email: 'sevanest@admin.in',
        role: 'SUPER_ADMIN',
        permissions: Object.values(PERMISSIONS),
      },
      'super-admin-token'
    );

    vi.spyOn(dashboardRepository, 'getSuperAdminDashboard').mockResolvedValue({
      kpis: {
        grossBookings: 12,
        activeWorkforce: 8,
        verificationQueue: 4,
        activeGrievances: 2,
        replacementVolume: 3,
        platformRevenueINR: 45000,
        scheduledTrials: 5,
        policeVerifDue: 1,
      },
      queues: [],
    });

    vi.spyOn(
      workerRepository as Required<typeof workerRepository>,
      'getServiceCategoriesCatalog'
    ).mockResolvedValue([]);
    vi.spyOn(
      workerRepository as Required<typeof workerRepository>,
      'getServiceAreasCatalog'
    ).mockResolvedValue([]);

    vi.spyOn(bookingRepository, 'getBookings').mockImplementation(async (filter) => {
      const replacementRow = {
        id: 'BK-REP-101',
        customerId: 'CUST-REP-1',
        customerName: 'Kavita Menon',
        customerPhoneMasked: '+91 98***00112',
        customerLocality: 'Kondapur',
        serviceCategory: 'Cook',
        engagementType: 'PART_TIME' as const,
        timingShift: 'Morning',
        salaryBudgetMax: 9000,
        status: 'REPLACEMENT_REQUESTED' as const,
        assignedWorkerId: 'W-PRIOR-1',
        assignedWorkerName: 'Rekha Devi',
        createdAt: '2026-12-07T08:00:00.000Z',
        platformFeePaid: true,
        platformFeeAmount: 499,
        internalNotes: [],
        replacement: {
          id: 'REP-101',
          bookingId: 'BK-REP-101',
          status: 'REQUESTED' as const,
          reasonCode: 'MISMATCH' as const,
          reason: 'Timing adjustment required',
          priorWorkerId: 'W-PRIOR-1',
          priorWorkerName: 'Rekha Devi',
          requestedAt: '2026-12-07T08:00:00.000Z',
        },
      };

      const trialRow = {
        id: 'BK-TRIAL-102',
        customerId: 'CUST-TRIAL-2',
        customerName: 'Arjun Nair',
        customerPhoneMasked: '+91 97***11223',
        customerLocality: 'Madhapur',
        serviceCategory: 'House Maid',
        engagementType: 'FULL_TIME_LIVE_OUT' as const,
        timingShift: 'Full Day',
        salaryBudgetMax: 14000,
        status: 'INTERVIEW_SCHEDULED' as const,
        assignedWorkerId: 'W-TRIAL-2',
        assignedWorkerName: 'Sita Verma',
        createdAt: '2026-12-07T07:00:00.000Z',
        platformFeePaid: true,
        platformFeeAmount: 499,
        internalNotes: [],
      };

      const allRows = [replacementRow, trialRow];
      const items =
        !filter?.status || filter.status === 'ALL'
          ? allRows
          : allRows.filter((item) => item.status === filter.status);

      return {
        items,
        totalCount: items.length,
        page: 1,
        pageSize: 6,
        totalPages: 1,
      };
    });
  });

  afterEach(() => {
    vi.restoreAllMocks();
  });

  it('navigates from Replacement Volume KPI to /bookings?status=REPLACEMENT_REQUESTED and selects Replacements tab', async () => {
    const user = userEvent.setup();
    renderWithRoutes(
      <Routes>
        <Route path="/dashboard" element={<SuperAdminDashboard />} />
        <Route path="/bookings" element={<BookingsListPage />} />
      </Routes>,
      '/dashboard'
    );

    await user.click(await screen.findByText('Replacement Volume'));

    await waitFor(() => {
      expect(screen.getByTestId('current-route')).toHaveTextContent(
        '/bookings?status=REPLACEMENT_REQUESTED'
      );
    });

    const statusSelect = await screen.findByTestId('bookings-status-filter');
    expect(statusSelect).toHaveValue('REPLACEMENT_REQUESTED');
    expect(statusSelect.closest('.custom-select-wrapper')?.querySelector('[role="combobox"]')).toHaveTextContent('Replacements');

    expect(await screen.findByText('BK-REP-101')).toBeInTheDocument();
    expect(screen.queryByText('BK-TRIAL-102')).not.toBeInTheDocument();
    expect(bookingRepository.getBookings).toHaveBeenCalledWith(
      expect.objectContaining({ status: 'REPLACEMENT_REQUESTED' })
    );
  });

  it('selects Replacements when opening /bookings?status=REPLACEMENT_REQUESTED directly and preserves it on refresh', async () => {
    const user = userEvent.setup();
    const firstRender = renderWithRoutes(
      <Routes>
        <Route path="/bookings" element={<BookingsListPage />} />
      </Routes>,
      '/bookings?status=REPLACEMENT_REQUESTED'
    );

    const initialSelect = await screen.findByTestId('bookings-status-filter');
    expect(initialSelect).toHaveValue('REPLACEMENT_REQUESTED');
    expect(initialSelect.closest('.custom-select-wrapper')?.querySelector('[role="combobox"]')).toHaveTextContent('Replacements');
    expect(await screen.findByText('BK-REP-101')).toBeInTheDocument();

    // Click Refresh button and verify selection & filter remain Replacements
    await user.click(screen.getByRole('button', { name: /^Refresh$/i }));
    await waitFor(() => {
      const refreshedSelect = screen.getByTestId('bookings-status-filter');
      expect(refreshedSelect).toHaveValue('REPLACEMENT_REQUESTED');
      expect(refreshedSelect.closest('.custom-select-wrapper')?.querySelector('[role="combobox"]')).toHaveTextContent('Replacements');
    });

    const persistedUrl = screen.getByTestId('current-route').textContent || '/bookings?status=REPLACEMENT_REQUESTED';
    firstRender.unmount();

    // Simulate browser page refresh at the persisted URL
    renderWithRoutes(
      <Routes>
        <Route path="/bookings" element={<BookingsListPage />} />
      </Routes>,
      persistedUrl
    );
    const reloadedSelect = await screen.findByTestId('bookings-status-filter');
    expect(reloadedSelect).toHaveValue('REPLACEMENT_REQUESTED');
    expect(reloadedSelect.closest('.custom-select-wrapper')?.querySelector('[role="combobox"]')).toHaveTextContent('Replacements');
  });

  it('defaults to All Bookings when no status query parameter is present and resets cleanly when status param is removed', async () => {
    const user = userEvent.setup();
    renderWithRoutes(
      <div>
        <SidebarAllBookingsButton />
        <Routes>
          <Route path="/bookings" element={<BookingsListPage />} />
        </Routes>
      </div>,
      '/bookings'
    );

    const statusSelect = await screen.findByTestId('bookings-status-filter');
    expect(statusSelect).toHaveValue('ALL');
    expect(statusSelect.closest('.custom-select-wrapper')?.querySelector('[role="combobox"]')).toHaveTextContent('All Bookings');
    expect(await screen.findByText('BK-REP-101')).toBeInTheDocument();
    expect(screen.getByText('BK-TRIAL-102')).toBeInTheDocument();

    // Selecting Replacements updates URL query parameter so refreshes stay in sync
    await user.selectOptions(screen.getByTestId('bookings-status-filter'), 'REPLACEMENT_REQUESTED');
    await waitFor(() => {
      expect(screen.getByTestId('current-route')).toHaveTextContent(
        '/bookings?status=REPLACEMENT_REQUESTED'
      );
      expect(screen.getByTestId('bookings-status-filter')).toHaveValue('REPLACEMENT_REQUESTED');
    });

    // Navigating back to /bookings (no status param) resets back to All Bookings
    await user.click(screen.getByRole('button', { name: 'Nav All Bookings' }));
    await waitFor(() => {
      expect(screen.getByTestId('current-route')).toHaveTextContent('/bookings');
      const resetSelect = screen.getByTestId('bookings-status-filter');
      expect(resetSelect).toHaveValue('ALL');
      expect(resetSelect.closest('.custom-select-wrapper')?.querySelector('[role="combobox"]')).toHaveTextContent('All Bookings');
    });
  });

  it('keeps Scheduled Trials and Gross Bookings KPI navigation working', async () => {
    const user = userEvent.setup();
    const { unmount } = renderWithRoutes(
      <Routes>
        <Route path="/dashboard" element={<SuperAdminDashboard />} />
        <Route path="/bookings" element={<BookingsListPage />} />
      </Routes>,
      '/dashboard'
    );

    await user.click(await screen.findByText('Scheduled Trials'));
    await waitFor(() => {
      expect(screen.getByTestId('current-route')).toHaveTextContent(
        '/bookings?status=INTERVIEW_SCHEDULED'
      );
    });
    const trialsSelect = await screen.findByTestId('bookings-status-filter');
    expect(trialsSelect).toHaveValue('INTERVIEW_SCHEDULED');
    expect(trialsSelect.closest('.custom-select-wrapper')?.querySelector('[role="combobox"]')).toHaveTextContent('Trials Scheduled');
    expect(await screen.findByText('BK-TRIAL-102')).toBeInTheDocument();
    expect(screen.queryByText('BK-REP-101')).not.toBeInTheDocument();
    unmount();

    renderWithRoutes(
      <Routes>
        <Route path="/dashboard" element={<SuperAdminDashboard />} />
        <Route path="/bookings" element={<BookingsListPage />} />
      </Routes>,
      '/dashboard'
    );
    await user.click(await screen.findByText('Gross Bookings'));
    await waitFor(() => {
      expect(screen.getByTestId('current-route')).toHaveTextContent('/bookings');
    });
    const grossSelect = await screen.findByTestId('bookings-status-filter');
    expect(grossSelect).toHaveValue('ALL');
    expect(grossSelect.closest('.custom-select-wrapper')?.querySelector('[role="combobox"]')).toHaveTextContent('All Bookings');
  });

  it('normalizes status query parameter casing and backend aliases to canonical booking tabs', async () => {
    const first = renderWithRoutes(
      <Routes>
        <Route path="/bookings" element={<BookingsListPage />} />
      </Routes>,
      '/bookings?status=replacement_requested'
    );
    const repSelect = await screen.findByTestId('bookings-status-filter');
    expect(repSelect).toHaveValue('REPLACEMENT_REQUESTED');
    expect(repSelect.closest('.custom-select-wrapper')?.querySelector('[role="combobox"]')).toHaveTextContent('Replacements');
    first.unmount();

    renderWithRoutes(
      <Routes>
        <Route path="/bookings" element={<BookingsListPage />} />
      </Routes>,
      '/bookings?status=INTERVIEW_TRIAL_SCHEDULED'
    );
    const trialSelect = await screen.findByTestId('bookings-status-filter');
    expect(trialSelect).toHaveValue('INTERVIEW_SCHEDULED');
    expect(trialSelect.closest('.custom-select-wrapper')?.querySelector('[role="combobox"]')).toHaveTextContent('Trials Scheduled');
  });
});
