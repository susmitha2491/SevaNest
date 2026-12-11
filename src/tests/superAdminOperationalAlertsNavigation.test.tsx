import React from 'react';
import { describe, it, expect, beforeEach, afterEach, vi } from 'vitest';
import { render, screen, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { MemoryRouter, useLocation } from 'react-router-dom';
import { useAuthStore } from '../core/auth/authStore';
import { SuperAdminDashboard } from '../features/dashboard/presentation/SuperAdminDashboard';
import { dashboardRepository } from '../features/dashboard/data/dashboardRepository';
import { SuperAdminDashboardData } from '../features/dashboard/domain/types';

const LocationProbe: React.FC = () => {
  const location = useLocation();
  return <div data-testid="location-probe">{`${location.pathname}${location.search}`}</div>;
};

function createTestQueryClient() {
  return new QueryClient({
    defaultOptions: {
      queries: { retry: false, gcTime: 0 },
      mutations: { retry: false },
    },
  });
}

function buildSuperAdminData(
  alertsSection: { open: number; critical: number; warning: number; info?: number }
): SuperAdminDashboardData {
  return {
    generatedAt: '2026-12-11T06:00:00.000Z',
    kpis: {
      grossBookings: 120,
      activeWorkforce: 45,
      verificationQueue: 6,
      activeGrievances: 3,
      replacementVolume: 2,
      platformRevenueINR: 245000,
      scheduledTrials: 4,
      policeVerifDue: 1,
    },
    queues: [],
    sections: {
      alerts: alertsSection,
    },
  };
}

function renderDashboard(initialEntry = '/dashboard') {
  const queryClient = createTestQueryClient();
  return render(
    <QueryClientProvider client={queryClient}>
      <MemoryRouter initialEntries={[initialEntry]}>
        <LocationProbe />
        <SuperAdminDashboard />
      </MemoryRouter>
    </QueryClientProvider>
  );
}

describe('Super Admin Dashboard — Operational Alerts Navigation', () => {
  beforeEach(() => {
    vi.restoreAllMocks();
    useAuthStore.setState({
      isAuthenticated: true,
      accessToken: 'super-admin-token',
      user: {
        id: '01a11eec-ff90-73c8-972a-b88e3151ada0',
        name: 'Super Administrator',
        email: 'sevanest@admin.in',
        role: 'SUPER_ADMIN',
        permissions: ['*'],
      },
    });
    vi.spyOn(dashboardRepository, 'getSuperAdminAnalytics').mockResolvedValue({
      bookingFunnel: null,
      categoryDemand: null,
      areaDemand: null,
      workerRegistrations: null,
      workerUtilization: null,
      interviewConversion: null,
      cancellationRate: null,
      replacementRate: null,
      paymentCollections: null,
      supportTickets: null,
      topRatedWorkers: null,
      repeatCustomers: null,
    });
  });

  afterEach(() => {
    vi.restoreAllMocks();
  });

  it('displays Operational Alerts button inside System Alerts & Platform Health card and navigates to /alerts', async () => {
    const user = userEvent.setup();
    vi.spyOn(dashboardRepository, 'getSuperAdminDashboard').mockResolvedValue(
      buildSuperAdminData({ open: 49, critical: 23, warning: 2, info: 24 })
    );

    renderDashboard();

    const heading = await screen.findByRole('heading', { name: /System Alerts & Platform Health/i });
    const card = heading.closest('div')?.parentElement?.parentElement;
    if (!card) throw new Error('System Alerts & Platform Health card not found');

    const alertsBtn = within(card).getByRole('button', { name: /Operational Alerts/i });
    const auditBtn = within(card).getByRole('button', { name: /Audit Trail/i });

    expect(alertsBtn).toBeVisible();
    expect(alertsBtn).toHaveAttribute('type', 'button');
    expect(auditBtn).toBeVisible();

    await user.click(alertsBtn);
    expect(screen.getByTestId('location-probe')).toHaveTextContent('/alerts');
  });

  it('keeps Audit Trail button unchanged and navigating to /audit', async () => {
    const user = userEvent.setup();
    vi.spyOn(dashboardRepository, 'getSuperAdminDashboard').mockResolvedValue(
      buildSuperAdminData({ open: 5, critical: 1, warning: 2, info: 2 })
    );

    renderDashboard();

    const heading = await screen.findByRole('heading', { name: /System Alerts & Platform Health/i });
    const card = heading.closest('div')?.parentElement?.parentElement;
    if (!card) throw new Error('System Alerts & Platform Health card not found');

    const auditBtn = within(card).getByRole('button', { name: /Audit Trail/i });
    await user.click(auditBtn);
    expect(screen.getByTestId('location-probe')).toHaveTextContent('/audit');
  });

  it('preserves alert counts, severity indicators, and health state badges cleanly', async () => {
    vi.spyOn(dashboardRepository, 'getSuperAdminDashboard').mockResolvedValue(
      buildSuperAdminData({ open: 10, critical: 3, warning: 4, info: 3 })
    );

    renderDashboard();

    const heading = await screen.findByRole('heading', { name: /System Alerts & Platform Health/i });
    const card = heading.closest('div')?.parentElement?.parentElement;
    if (!card) throw new Error('System Alerts & Platform Health card not found');

    expect(within(card).getByText('Open Alerts')).toBeInTheDocument();
    expect(within(card).getByText('10')).toBeInTheDocument();
    expect(within(card).getByText('Critical Severity Alerts')).toBeInTheDocument();
    expect(within(card).getByText('Warning Alerts')).toBeInTheDocument();
    expect(within(card).getByText('Info Alerts')).toBeInTheDocument();
    expect(within(card).getByText('CRITICAL INCIDENTS')).toBeInTheDocument();
  });

  it('supports keyboard activation (Enter) for Operational Alerts navigation', async () => {
    const user = userEvent.setup();
    vi.spyOn(dashboardRepository, 'getSuperAdminDashboard').mockResolvedValue(
      buildSuperAdminData({ open: 0, critical: 0, warning: 0, info: 0 })
    );

    renderDashboard();

    expect(await screen.findByText('ALL SYSTEMS OPERATIONAL')).toBeInTheDocument();
    const alertsBtn = screen.getByRole('button', { name: /Operational Alerts/i });
    alertsBtn.focus();
    expect(alertsBtn).toHaveFocus();

    await user.keyboard('{Enter}');
    expect(screen.getByTestId('location-probe')).toHaveTextContent('/alerts');
  });
});
