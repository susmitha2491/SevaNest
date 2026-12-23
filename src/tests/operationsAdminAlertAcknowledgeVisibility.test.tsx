import { describe, it, expect, beforeEach, vi, afterEach } from 'vitest';
import { render, screen } from '@testing-library/react';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { MemoryRouter } from 'react-router-dom';
import { OperationsAdminDashboard } from '../features/dashboard/presentation/OperationsAdminDashboard';
import { dashboardRepository } from '../features/dashboard/data/dashboardRepository';
import { OperationalAlertItem, OperationsAdminDashboardData } from '../features/dashboard/domain/types';
import { useAuthStore } from '../core/auth/authStore';
import { PERMISSIONS } from '../core/rbac/permissions';

function buildDashboardData(alerts: OperationalAlertItem[]): OperationsAdminDashboardData {
  return {
    kpis: {
      totalBookings: 10,
      newBookingRequests: 2,
      activeLiveEngagements: 4,
      totalWorkers: 20,
      verifiedAndActiveWorkers: 15,
    },
    sections: {
      alerts: {
        open: alerts.filter((a) => a.status === 'OPEN').length,
        critical: alerts.filter((a) => a.severity === 'CRITICAL').length,
        warning: alerts.filter((a) => a.severity === 'WARNING').length,
        info: alerts.filter((a) => a.severity === 'INFO').length,
      },
    },
    operationsOverview: {
      openAlertsList: alerts,
    },
    generatedAt: '2026-12-20T12:00:00.000Z',
  } as unknown as OperationsAdminDashboardData;
}

function renderDashboard() {
  const queryClient = new QueryClient({
    defaultOptions: { queries: { retry: false, gcTime: 0 } },
  });
  return render(
    <QueryClientProvider client={queryClient}>
      <MemoryRouter>
        <OperationsAdminDashboard />
      </MemoryRouter>
    </QueryClientProvider>
  );
}

describe('OBS-002: OperationsAdminDashboard Acknowledge Button Visibility', () => {
  const basePermissions = [
    PERMISSIONS.DASHBOARD_VIEW,
    PERMISSIONS.ALERT_VIEW,
    PERMISSIONS.ALERT_MANAGE,
    PERMISSIONS.SUPPORT_MANAGE,
  ];

  beforeEach(() => {
    vi.clearAllMocks();
    useAuthStore.getState().setSession(
      {
        id: 'ops-1',
        name: 'Ops Admin',
        email: 'ops@sevanest.internal',
        role: 'OPERATIONS_ADMIN',
        permissions: basePermissions,
      },
      'test-token'
    );
  });

  afterEach(() => {
    vi.restoreAllMocks();
  });

  it('shows Acknowledge only for OPEN alerts and hides it for ACKNOWLEDGED and RESOLVED while preserving Resolve', async () => {
    const alerts: OperationalAlertItem[] = [
      {
        id: 'alert-open',
        type: 'PAYMENT_STUCK',
        severity: 'CRITICAL',
        status: 'OPEN',
        title: 'Open Stuck Payment Alert',
        occurrences: 1,
        createdAt: '2026-12-20T10:00:00.000Z',
      },
      {
        id: 'alert-ack',
        type: 'PAYMENT_STUCK',
        severity: 'WARNING',
        status: 'ACKNOWLEDGED',
        title: 'Acknowledged Payment Alert',
        occurrences: 1,
        createdAt: '2026-12-20T11:00:00.000Z',
      },
      {
        id: 'alert-resolved',
        type: 'PAYMENT_STUCK',
        severity: 'INFO',
        status: 'RESOLVED',
        title: 'Resolved Payment Alert',
        occurrences: 1,
        createdAt: '2026-12-20T12:00:00.000Z',
      },
    ];

    vi.spyOn(dashboardRepository, 'getOperationsAdminDashboard').mockResolvedValue(
      buildDashboardData(alerts)
    );

    renderDashboard();

    await screen.findByText('Open Stuck Payment Alert');
    expect(screen.getByText('Acknowledged Payment Alert')).toBeInTheDocument();
    expect(screen.getByText('Resolved Payment Alert')).toBeInTheDocument();

    // Only the OPEN alert should show Acknowledge
    const ackButtons = screen.getAllByRole('button', { name: 'Acknowledge' });
    expect(ackButtons).toHaveLength(1);

    // Existing Resolve behavior is preserved across all three alerts when ALERT_MANAGE is held
    const resolveButtons = screen.getAllByRole('button', { name: 'Resolve' });
    expect(resolveButtons).toHaveLength(3);
  });

  it('hides Acknowledge and Resolve even for OPEN alerts when admin lacks alert.manage permission', async () => {
    useAuthStore.getState().setSession(
      {
        id: 'ops-viewer',
        name: 'Ops Viewer',
        email: 'ops.viewer@sevanest.internal',
        role: 'OPERATIONS_ADMIN',
        permissions: [PERMISSIONS.DASHBOARD_VIEW, PERMISSIONS.ALERT_VIEW],
      },
      'test-token'
    );

    const alerts: OperationalAlertItem[] = [
      {
        id: 'alert-open-ro',
        type: 'PAYMENT_STUCK',
        severity: 'CRITICAL',
        status: 'OPEN',
        title: 'Read-only Open Alert',
        occurrences: 1,
        createdAt: '2026-12-20T10:00:00.000Z',
      },
    ];

    vi.spyOn(dashboardRepository, 'getOperationsAdminDashboard').mockResolvedValue(
      buildDashboardData(alerts)
    );

    renderDashboard();

    await screen.findByText('Read-only Open Alert');
    expect(screen.queryByRole('button', { name: 'Acknowledge' })).not.toBeInTheDocument();
    expect(screen.queryByRole('button', { name: 'Resolve' })).not.toBeInTheDocument();
  });
});
