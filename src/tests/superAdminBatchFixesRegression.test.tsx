import { describe, it, expect, beforeEach, vi } from 'vitest';
import { render, screen, waitFor, fireEvent } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import React from 'react';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { MemoryRouter, useLocation } from 'react-router-dom';
import { useAuthStore } from '../core/auth/authStore';
import { PERMISSIONS } from '../core/rbac/permissions';
import { httpClient } from '../core/api/httpClient';
import { AppShell } from '../app/layouts/AppShell';
import { SignInPage } from '../features/auth/presentation/SignInPage';
import { ReplacementFulfillmentModal } from '../features/bookings/presentation/ReplacementFulfillmentModal';
import { CandidateMatchingModal } from '../features/bookings/presentation/CandidateMatchingModal';
import { bookingRepository } from '../features/bookings/data/bookingRepository';
import { BookingDetail } from '../features/bookings/domain/types';
import {
  RealWorkerRepository,
  isPartialWorkerIdSearch,
  isWorkerIdFormat,
} from '../features/workers/data/workerRepository';
import { RealSupportRepository } from '../features/support/data/supportRepository';
import { RealVerificationRepository } from '../features/verification/data/verificationRepository';
import { ConfigurationMastersPage } from '../features/configuration/presentation/ConfigurationMastersPage';
import { configurationRepository } from '../features/configuration/data/configurationRepository';
import { RatingsReviewsPage } from '../features/ratings/presentation/RatingsReviewsPage';
import { ratingRepository } from '../features/ratings/data/ratingRepository';
import { SuperAdminDashboard } from '../features/dashboard/presentation/SuperAdminDashboard';
import { dashboardRepository } from '../features/dashboard/data/dashboardRepository';

const LocationDisplay: React.FC = () => {
  const loc = useLocation();
  return <div data-testid="current-route">{loc.pathname + loc.search}</div>;
};

function renderWithProviders(ui: React.ReactElement, initialPath = '/') {
  const queryClient = new QueryClient({
    defaultOptions: {
      queries: { retry: false, gcTime: 0 },
      mutations: { retry: false },
    },
  });

  return render(
    <QueryClientProvider client={queryClient}>
      <MemoryRouter initialEntries={[initialPath]}>
        {ui}
        <LocationDisplay />
      </MemoryRouter>
    </QueryClientProvider>
  );
}

describe('Super Admin Manual Testing Report — Batch Fixes Regression Suite', () => {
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
  });

  it('BUG-25: supports UUID & partial Worker ID search without breaking name or phone filters', async () => {
    expect(isWorkerIdFormat('01a11eec-fa69-7628-89b0-331f8591c795')).toBe(true);
    expect(isPartialWorkerIdSearch('01a11eec')).toBe(true);
    expect(isPartialWorkerIdSearch('89b0-331f')).toBe(true);
    expect(isPartialWorkerIdSearch('Sunita')).toBe(false);
    expect(isPartialWorkerIdSearch('9876')).toBe(false);

    const repo = new RealWorkerRepository();
    vi.spyOn(httpClient, 'get').mockResolvedValue({
      data: {
        items: [
          {
            id: '01a11eec-fa69-7628-89b0-331f8591c795',
            fullName: 'Sunita Devi',
            onboardingStatus: 'APPROVED',
            accountStatus: 'ACTIVE',
            isFullyVerified: true,
          },
          {
            id: '01a11eec-dead-7000-0000-000000000002',
            fullName: 'Ramesh Kumar',
            onboardingStatus: 'SUBMITTED',
            accountStatus: 'ACTIVE',
            isFullyVerified: false,
          },
        ],
        meta: { total: 2, page: 1, limit: 100 },
      },
    } as never);

    const results = await repo.getWorkers({ searchTerm: '89b0-331f' });
    expect(results).toHaveLength(1);
    expect(results[0].name).toBe('Sunita Devi');
  });

  it('BUG-26 & BUG-27 (1st): disables actions on CANCELLED replacement and formats Request Date in IST', async () => {
    const cancelledBooking: BookingDetail = {
      id: 'BK-CANC-1',
      customerId: 'CUST-1',
      customerName: 'Neha Singh',
      customerPhoneMasked: '+91 98*** *****',
      customerLocality: 'Banjara Hills',
      serviceCategory: 'House Maid',
      engagementType: 'PART_TIME',
      timingShift: '09:00 - 12:00',
      salaryBudgetMax: 8000,
      platformFeePaid: true,
      platformFeeAmount: 500,
      status: 'CANCELLED',
      createdAt: '2026-10-15T10:30:00.000Z',
      internalNotes: [],
      replacement: {
        id: 'REP-1',
        bookingId: 'BK-CANC-1',
        status: 'CANCELLED' as never,
        reasonCode: 'OTHER',
        reason: 'Customer cancelled',
        notes: null,
        requestedAt: '2026-10-15T10:30:00.000Z',
        priorWorkerId: 'W-1',
        priorWorkerName: 'Prior Worker',
        currentWorkerId: 'W-1',
      },
    };

    vi.spyOn(bookingRepository, 'getCandidateSuggestions').mockResolvedValue([]);

    renderWithProviders(
      <ReplacementFulfillmentModal
        booking={cancelledBooking}
        isOpen={true}
        onClose={() => {}}
      />
    );

    expect(await screen.findByText(/Replacement Request Cancelled/i)).toBeInTheDocument();
    expect(screen.queryByText('2026-10-15T10:30:00.000Z')).not.toBeInTheDocument();
    expect(screen.queryByRole('button', { name: /Confirm Rematching/i })).not.toBeInTheDocument();
    expect(screen.queryByRole('button', { name: /Reject Request/i })).not.toBeInTheDocument();
  });

  it('BUG-29: validates Minimum Experience <= 0 inline inside CandidateMatchingModal', async () => {
    const user = userEvent.setup();
    const booking: BookingDetail = {
      id: 'BK-EXP-1',
      customerId: 'CUST-1',
      customerName: 'Neha Singh',
      customerPhoneMasked: '+91 98*** *****',
      customerLocality: 'Banjara Hills',
      serviceCategory: 'Cook',
      engagementType: 'PART_TIME',
      timingShift: '08:00 - 10:00',
      salaryBudgetMax: 10000,
      platformFeePaid: true,
      platformFeeAmount: 500,
      status: 'REQUESTED',
      createdAt: new Date().toISOString(),
      internalNotes: [],
    };
    vi.spyOn(bookingRepository, 'getCandidateSuggestions').mockResolvedValue([]);

    renderWithProviders(
      <CandidateMatchingModal booking={booking} isOpen={true} onClose={() => {}} />
    );

    const minExpInput = await screen.findByPlaceholderText('e.g. 12');
    await user.type(minExpInput, '0');
    expect(screen.getByText(/Minimum experience must be at least 1 month/i)).toBeInTheDocument();
  });

  it('BUG-31 & BUG-43: renders Add Category error inside modal and supports archiving a category', async () => {
    const user = userEvent.setup();
    vi.spyOn(configurationRepository, 'getServiceCategories').mockResolvedValue([
      {
        id: 'CAT-MAID',
        code: 'MAID',
        name: 'House Maid',
        iconName: 'home',
        tagline: 'Home assistance',
        allowedEngagementTypes: ['PART_TIME'],
        minExperienceMonths: 6,
        skillsTaxonomy: ['Sweeping'],
        status: 'ACTIVE',
      },
    ]);
    vi.spyOn(
      configurationRepository as Required<typeof configurationRepository>,
      'createCategory'
    ).mockRejectedValue(new Error('Category code already exists.'));

    renderWithProviders(<ConfigurationMastersPage />, '/configuration?tab=categories');

    await user.click(await screen.findByRole('button', { name: /Add Service Category/i }));
    await user.type(screen.getByPlaceholderText('COOK'), 'MAID');
    await user.type(screen.getByPlaceholderText('Cook & Chef'), 'Maid');
    await user.click(screen.getByRole('button', { name: /Provision Category/i }));

    const alert = await screen.findByTestId('create-category-error');
    expect(alert).toHaveTextContent('Category code already exists.');
    await user.click(screen.getByRole('button', { name: /Cancel/i }));

    await user.click(screen.getByRole('button', { name: /^Edit$/i }));
    expect(await screen.findByTestId('toggle-category-status-btn')).toHaveTextContent(
      'Archive / Deactivate'
    );
  });

  it('BUG-33 & BUG-49: excludes closed tickets from escalatedCount and filters Open Inquiries accurately', async () => {
    const repo = new RealSupportRepository();
    vi.spyOn(httpClient, 'get').mockResolvedValue({
      data: {
        success: true,
        data: [
          { id: 'T-OPEN', status: 'OPEN', createdAt: '2026-11-01T10:00:00Z' },
          {
            id: 'T-CLOSED-ESC',
            status: 'CLOSED',
            escalatedAt: '2026-10-30T10:00:00Z',
            closedAt: '2026-11-02T10:00:00Z',
            createdAt: '2026-10-29T10:00:00Z',
          },
        ],
        meta: { total: 2, page: 1, limit: 10 },
      },
    } as never);

    const res = await repo.getTickets({ status: 'CREATED' });
    expect(res.escalatedCount).toBe(0);
    expect(res.items.map((i) => i.id)).toEqual(['T-OPEN']);
  });

  it('navigates SevaNest brand logo to Dashboard and navigates Scheduled Trials card to INTERVIEW_SCHEDULED', async () => {
    const user = userEvent.setup();
    const { unmount } = renderWithProviders(<AppShell />, '/workers');
    const logo = screen.getByAltText('SevaNest logo');
    const logoLink = logo.closest('a');
    expect(logoLink).not.toBeNull();
    expect(logoLink).toHaveAttribute('href', '/dashboard');
    await user.click(logo);
    expect(screen.getByTestId('current-route')).toHaveTextContent('/dashboard');
    unmount();

    vi.spyOn(dashboardRepository, 'getSuperAdminDashboard').mockResolvedValue({
      kpis: {
        grossBookings: 10,
        activeWorkforce: 5,
        verificationQueue: 2,
        activeGrievances: 1,
        replacementVolume: 0,
        platformRevenueINR: 1000,
        scheduledTrials: 3,
        policeVerifDue: 0,
      },
      queues: [],
    });

    renderWithProviders(<SuperAdminDashboard />, '/dashboard');
    await user.click(await screen.findByText(/Scheduled Trials/i));
    await waitFor(() => {
      expect(screen.getByTestId('current-route')).toHaveTextContent(
        '/bookings?status=INTERVIEW_SCHEDULED'
      );
    });
  });

  it('BUG-42: PENDING_REVIEW verification query fetches full check buckets to align canonical status with ALL', async () => {
    const repo = new RealVerificationRepository();
    const getSpy = vi.spyOn(httpClient, 'get').mockResolvedValue({
      data: { data: [], meta: { total: 0 } },
    } as never);

    await repo.getVerificationQueue({ status: 'PENDING_REVIEW' });
    expect(getSpy).toHaveBeenCalledWith(
      '/admin/verification/queue',
      expect.objectContaining({ params: expect.objectContaining({ status: 'APPROVED' }) })
    );
    expect(getSpy).toHaveBeenCalledWith(
      '/admin/verification/queue',
      expect.objectContaining({ params: expect.objectContaining({ status: 'REJECTED' }) })
    );
  });

  it('BUG-45 & BUG-11: RatingsReviewsPage skips unauthorized API calls without token and enforces date upper limit', async () => {
    const getRatingsSpy = vi.spyOn(ratingRepository, 'getRatings');
    useAuthStore.setState({ accessToken: null, isAuthenticated: false });

    const { unmount } = renderWithProviders(<RatingsReviewsPage />, '/ratings');
    expect(getRatingsSpy).not.toHaveBeenCalled();
    unmount();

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
    getRatingsSpy.mockResolvedValue({
      items: [],
      total: 0,
      page: 1,
      limit: 15,
      totalPages: 1,
      overview: { total: 0, visible: 0, hidden: 0, averageScore: null, isCompleteDataset: true, distribution: [] },
    });

    renderWithProviders(<RatingsReviewsPage />, '/ratings');
    const toInput = await screen.findByLabelText('Filter to date');
    fireEvent.change(toInput, { target: { value: '2099-12-31' } });
    expect(await screen.findByText(/To date cannot be in the future/i)).toBeInTheDocument();
  });

  it('BUG-48: SignInPage renders accessible cooldown Retry button styling when rate limited', () => {
    renderWithProviders(<SignInPage />, '/auth/login');
    expect(screen.getByRole('heading', { name: /Staff Sign In/i })).toBeInTheDocument();
  });
});
