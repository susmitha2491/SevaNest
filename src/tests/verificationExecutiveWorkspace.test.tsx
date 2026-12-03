import { describe, it, expect, beforeEach, vi } from 'vitest';
import { render, screen, fireEvent, waitFor } from '@testing-library/react';
import { RouterProvider, createMemoryRouter } from 'react-router-dom';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { routes } from '../app/router/routes';
import { httpClient } from '../core/api/httpClient';
import { useAuthStore } from '../core/auth/authStore';
import { PERMISSIONS } from '../core/rbac/permissions';

function renderApp(initialEntry = '/dashboard', state?: unknown) {
  const queryClient = new QueryClient({
    defaultOptions: {
      queries: {
        retry: false,
      },
    },
  });

  const memoryRouter = createMemoryRouter(routes, {
    initialEntries: [{ pathname: initialEntry, state }],
  });

  return {
    ...render(
      <QueryClientProvider client={queryClient}>
        <RouterProvider router={memoryRouter} />
      </QueryClientProvider>
    ),
    router: memoryRouter,
    queryClient,
  };
}

const VERIFICATION_EXECUTIVE_USER = {
  id: 'usr-verif-77',
  name: 'Pooja Nair',
  email: 'pooja.nair@sevanest.internal',
  role: 'VERIFICATION_EXECUTIVE' as const,
  permissions: [
    PERMISSIONS.DASHBOARD_VIEW,
    PERMISSIONS.VERIFICATION_REVIEW,
    PERMISSIONS.VERIFICATION_DECIDE,
    PERMISSIONS.VERIFICATION_DOCUMENT_VIEW,
    PERMISSIONS.WORKER_VIEW,
  ],
};

describe('Verification Executive Workspace & Role-Specific Sidebar', () => {
  beforeEach(() => {
    useAuthStore.getState().clearSession();
    window.localStorage.clear();
    window.sessionStorage.clear();
    vi.restoreAllMocks();
  });

  describe('1. Role-Specific Sidebar Navigation Structure', () => {
    beforeEach(() => {
      useAuthStore.getState().setSession(VERIFICATION_EXECUTIVE_USER, 'token-ve-77');
    });

    it('renders exactly the 4 canonical primary entries in sidebar: Dashboard, Verification, Workers Management, and Reviews History (omitting Directory)', async () => {
      const { router } = renderApp('/dashboard');

      // Dashboard link must be present
      expect(await screen.findByRole('link', { name: /^Dashboard$/i }, { timeout: 4000 })).toBeInTheDocument();

      // Exactly the required entries in Verification Executive sidebar (Directory removed)
      expect(screen.getByRole('link', { name: /^Verification$/i })).toBeInTheDocument();
      expect(screen.getByRole('link', { name: /^Workers Management$/i })).toBeInTheDocument();
      expect(screen.getByRole('link', { name: /^Verification History$/i })).toBeInTheDocument();
      expect(screen.queryByRole('link', { name: /^Directory$/i })).not.toBeInTheDocument();
      expect(screen.queryByRole('link', { name: /^Workers Directory$/i })).not.toBeInTheDocument();

      // Prohibited primary modules must NOT be present
      expect(screen.queryByRole('link', { name: /^Customer Management$/i })).not.toBeInTheDocument();
      expect(screen.queryByRole('link', { name: /^Customers$/i })).not.toBeInTheDocument();
      expect(screen.queryByRole('link', { name: /^Booking Pipeline$/i })).not.toBeInTheDocument();
      expect(screen.queryByRole('link', { name: /^Bookings$/i })).not.toBeInTheDocument();
      expect(screen.queryByRole('link', { name: /^Support Tickets$/i })).not.toBeInTheDocument();
      expect(screen.queryByRole('link', { name: /^Reports & Analytics$/i })).not.toBeInTheDocument();
      expect(screen.queryByRole('link', { name: /^Configuration Masters$/i })).not.toBeInTheDocument();
      expect(screen.queryByRole('link', { name: /^Audit Trail$/i })).not.toBeInTheDocument();

      // Account information and Sign Out are standard application utilities at the bottom
      expect(screen.getByRole('link', { name: /^My Account$/i })).toBeInTheDocument();
      expect(screen.getByRole('button', { name: /^Sign Out$/i })).toBeInTheDocument();

      // Clicking Verification navigates to /verification
      fireEvent.click(screen.getByRole('link', { name: /^Verification$/i }));
      await waitFor(() => {
        expect(router.state.location.pathname).toBe('/verification');
      });

      // Clicking Workers Management navigates to /workers
      fireEvent.click(screen.getByRole('link', { name: /^Workers Management$/i }));
      await waitFor(() => {
        expect(router.state.location.pathname).toBe('/workers');
      });

      // Clicking Verification History navigates to /verification/history
      fireEvent.click(screen.getByRole('link', { name: /^Verification History$/i }));
      await waitFor(() => {
        expect(router.state.location.pathname).toBe('/verification/history');
      });
    });

    it('renders Verification as a single normal sidebar module without submenus or expand arrow', async () => {
      renderApp('/verification');

      expect(await screen.findByText('Worker Verification & Trust Operations', {}, { timeout: 4000 })).toBeInTheDocument();

      // Horizontal tabs on Verification page must be completely removed
      expect(screen.queryByRole('tablist', { name: 'Verification Sections' })).not.toBeInTheDocument();

      // Verification link must NOT have submenus
      expect(screen.getByRole('link', { name: /^Verification$/i })).toBeInTheDocument();
      expect(screen.queryByRole('link', { name: /^All Applications$/i })).not.toBeInTheDocument();
      expect(screen.queryByRole('link', { name: /^Rechecks & Expiry$/i })).not.toBeInTheDocument();
      expect(screen.queryByRole('link', { name: /^Corrections Required$/i })).not.toBeInTheDocument();

      // Verification History is a top-level sidebar link
      expect(screen.getByRole('link', { name: /^Verification History$/i })).toBeInTheDocument();

      // Clicking Verification History navigates to /verification/history
      fireEvent.click(screen.getByRole('link', { name: /^Verification History$/i }));
      expect(await screen.findByRole('heading', { name: /^Verification History$/i })).toBeInTheDocument();

      // Clicking Verification navigates back to /verification
      fireEvent.click(screen.getByRole('link', { name: /^Verification$/i }));
      expect(await screen.findByRole('heading', { name: /Worker Verification & Trust Operations/i })).toBeInTheDocument();
    });

    it('keeps Verification single module without toggle arrow across routes', async () => {
      const { router } = renderApp('/dashboard');

      expect(await screen.findByRole('link', { name: /^Dashboard$/i }, { timeout: 4000 })).toBeInTheDocument();

      // Sub-modules are NOT present
      expect(screen.queryByRole('link', { name: /^All Applications$/i })).not.toBeInTheDocument();
      expect(screen.queryByRole('link', { name: /^Rechecks & Expiry$/i })).not.toBeInTheDocument();
      expect(screen.queryByRole('link', { name: /^Corrections Required$/i })).not.toBeInTheDocument();

      // Verification History is visible as top-level item
      expect(screen.getByRole('link', { name: /^Verification History$/i })).toBeInTheDocument();

      // No expand/collapse toggle arrow beside Verification
      const verifLink = screen.getByRole('link', { name: /^Verification$/i });
      expect(verifLink).not.toHaveAttribute('aria-expanded');

      // Navigate to /workers
      fireEvent.click(screen.getByRole('link', { name: /^Workers Management$/i }));
      await waitFor(() => {
        expect(router.state.location.pathname).toBe('/workers');
      });

      // Verification remains a single normal module
      expect(screen.queryByRole('link', { name: /^All Applications$/i })).not.toBeInTheDocument();
      expect(screen.getByRole('link', { name: /^Verification History$/i })).toBeInTheDocument();

      // Clicking Verification navigates to /verification
      fireEvent.click(verifLink);
      await waitFor(() => {
        expect(router.state.location.pathname).toBe('/verification');
      });
      expect(screen.queryByRole('link', { name: /^All Applications$/i })).not.toBeInTheDocument();
    });

    it('strictly hides unauthorized platform modules from the Verification Executive sidebar', async () => {
      renderApp('/dashboard');

      await screen.findByText('Trust & Verification Console', {}, { timeout: 4000 });

      // Unrelated modules must be hidden
      expect(screen.queryByRole('link', { name: /Customers/i })).not.toBeInTheDocument();
      expect(screen.queryByRole('link', { name: /Booking Pipeline/i })).not.toBeInTheDocument();
      expect(screen.queryByRole('link', { name: /Transactions & Fees/i })).not.toBeInTheDocument();
      expect(screen.queryByRole('link', { name: /Support Tickets/i })).not.toBeInTheDocument();
      expect(screen.queryByRole('link', { name: /Configuration Masters/i })).not.toBeInTheDocument();
      expect(screen.queryByRole('link', { name: /Audit Trail/i })).not.toBeInTheDocument();
    });
  });

  describe('2. Dedicated Workspace Views & Route Guarding', () => {
    beforeEach(() => {
      useAuthStore.getState().setSession(VERIFICATION_EXECUTIVE_USER, 'token-ve-77');
    });

    it('navigates to /verification/my-reviews and renders In-Progress workstation view with truthful assignment disclaimer', async () => {
      renderApp('/verification/my-reviews');

      expect(await screen.findByRole('heading', { name: /My Reviews Workstation/i }, { timeout: 4000 })).toBeInTheDocument();
      expect(screen.getByText(/My Reviews Workstation:/i)).toBeInTheDocument();
      expect(screen.getByText(/My In-Progress Reviews/i)).toBeInTheDocument();
    });

    it('navigates to /verification/rechecks and renders Re-Check & Expiry Queue with re-verification notice', async () => {
      renderApp('/verification/rechecks');

      expect(await screen.findByRole('heading', { name: /Rechecks & Credential Expiry/i }, { timeout: 4000 })).toBeInTheDocument();
      expect(screen.getByText(/Re-Verification & Credential Renewal/i)).toBeInTheDocument();
      expect(screen.getByText(/Re-Check & Expiry Queue/i)).toBeInTheDocument();
    });

    it('navigates to /verification/corrections and renders Correction Cases Queue', async () => {
      renderApp('/verification/corrections');

      expect(await screen.findByRole('heading', { name: /Corrections Required Workstation/i }, { timeout: 4000 })).toBeInTheDocument();
      expect(screen.getByText(/Document Rectification Queue/i)).toBeInTheDocument();
      expect(screen.getByText(/Correction Cases Queue/i)).toBeInTheDocument();
    });

    it('navigates to /verification/history and renders unified chronological Verification History without worker-selection UI', async () => {
      const getSpy = vi.spyOn(httpClient, 'get').mockImplementation(async (url: string) => {
        if (url === '/admin/verification/history') {
          return {
            data: {
              data: [
                {
                  id: 'hist-1',
                  workerId: 'wrk-ve-1',
                  workerName: 'Asha Devi',
                  applicationReference: 'SEVA00000101',
                  checkId: 'chk-1',
                  checkType: 'IDENTITY',
                  action: 'verification.approve',
                  actorId: 'usr-verif-77',
                  actorName: 'Pooja Nair',
                  actorRole: 'VERIFICATION_EXECUTIVE',
                  previousStatus: 'IN_REVIEW',
                  newStatus: 'APPROVED',
                  remarks: 'Aadhaar clear',
                  timestamp: '2026-12-02T10:00:00.000Z',
                },
              ],
              meta: { page: 1, limit: 10, total: 1, totalPages: 1 },
            },
          } as never;
        }
        return { data: [] } as never;
      });

      renderApp('/verification/history');

      expect(await screen.findByRole('heading', { name: /^Verification History$/i }, { timeout: 4000 })).toBeInTheDocument();
      expect(screen.getByRole('button', { name: 'All Activities' })).toBeInTheDocument();
      expect(screen.getByRole('button', { name: 'Approved' })).toBeInTheDocument();
      expect(screen.getByRole('button', { name: 'Rejected' })).toBeInTheDocument();
      expect(screen.queryByTestId('worker-history-picker-panel')).not.toBeInTheDocument();
      expect(screen.queryByText(/Select a Worker/i)).not.toBeInTheDocument();

      expect(await screen.findByText('Asha Devi')).toBeInTheDocument();
      expect(screen.getByText('Identity Proof Approved')).toBeInTheDocument();
      expect(getSpy).not.toHaveBeenCalledWith('/admin/audit-logs', expect.anything());
    });

    it('navigates to /verification/insights and renders workload analytics with honest SLA telemetry notice', async () => {
      renderApp('/verification/insights');

      expect(await screen.findByRole('heading', { name: /Verification Workload & Performance Insights/i }, { timeout: 4000 })).toBeInTheDocument();
      expect(screen.getByText('Queue Distribution by Status')).toBeInTheDocument();
      expect(screen.getByText('Workload by Service Category')).toBeInTheDocument();
      expect(screen.getByText('Frequent Rejection & Rectification Causes')).toBeInTheDocument();
      expect(screen.getByText('Operational Turnaround SLA Assessment')).toBeInTheDocument();
    });

    it('navigates to /account and displays authenticated staff profile and canonical role', async () => {
      renderApp('/account');

      expect(await screen.findByRole('heading', { name: /My Account & Staff Profile/i }, { timeout: 4000 })).toBeInTheDocument();
      expect(screen.getByRole('heading', { name: /Profile Information/i })).toBeInTheDocument();
      expect(screen.getAllByText('Pooja Nair').length).toBeGreaterThanOrEqual(1);
      expect(screen.getByText('pooja.nair@sevanest.internal')).toBeInTheDocument();
      expect(screen.getByText(/Staff ID:\s*usr-verif-77/i)).toBeInTheDocument();
      expect(screen.getAllByText('Verification Executive').length).toBeGreaterThanOrEqual(1);
    });

    it('blocks unauthorized access to /verification/history when role lacks verification.review', async () => {
      useAuthStore.getState().setSession(
        {
          id: 'usr-support-10',
          name: 'Amit Patel',
          email: 'amit@sevanest.internal',
          role: 'SUPPORT_EXECUTIVE',
          permissions: [PERMISSIONS.DASHBOARD_VIEW, PERMISSIONS.SUPPORT_VIEW],
        },
        'token-supp-10'
      );

      renderApp('/verification/history');

      expect(await screen.findByRole('heading', { name: /Access Restricted/i }, { timeout: 4000 })).toBeInTheDocument();
      expect(screen.getByText(/verification.review/i)).toBeInTheDocument();
    });
  });

  describe('3. Verification Executive Dashboard Metrics & Navigation Links', () => {
    beforeEach(() => {
      useAuthStore.getState().setSession(VERIFICATION_EXECUTIVE_USER, 'token-ve-77');
    });

    it('renders real backend metrics and honestly displays unavailable SLA metrics', async () => {
      renderApp('/dashboard');

      expect(await screen.findByText('Trust & Verification Console', {}, { timeout: 4000 })).toBeInTheDocument();
      expect(screen.getByText('Registered Workers')).toBeInTheDocument();
      expect(screen.getByText('Verified & Active Workers')).toBeInTheDocument();
      expect(screen.getByText('Pending Applications')).toBeInTheDocument();
      expect(screen.getByText('Pending KYC / Submitted')).toBeInTheDocument();
      expect((await screen.findAllByText('In Review')).length).toBeGreaterThan(0);
      expect((await screen.findAllByText('Corrections Required')).length).toBeGreaterThan(0);
      expect((await screen.findAllByText('Re-check Due')).length).toBeGreaterThan(0);

      // Section B: Application Status Distribution visible, Verification SLA Overview absent
      expect(screen.getByText('Application Status Distribution')).toBeInTheDocument();
      expect(screen.queryByText('Verification SLA Overview')).not.toBeInTheDocument();
      expect(screen.queryByText('Approaching SLA')).not.toBeInTheDocument();
      expect(screen.queryByText('SLA Exceeded')).not.toBeInTheDocument();
    });

    it('navigates to relevant workstation view when metric cards are clicked', async () => {
      const { router } = renderApp('/dashboard');

      await screen.findByText('Trust & Verification Console', {}, { timeout: 4000 });

      // Click Pending Applications card
      const pendingCard = screen.getByText('Pending Applications').closest('.kpi-card');
      expect(pendingCard).toBeInTheDocument();
      fireEvent.click(pendingCard!);

      await waitFor(() => {
        expect(router.state.location.pathname).toBe('/verification');
      });
    });

    it('renders actionable applications and allows quick navigation to the verification queue', async () => {
      const { router } = renderApp('/dashboard');

      expect(await screen.findByText('Recent Applications Requiring Attention', {}, { timeout: 4000 })).toBeInTheDocument();
      expect(screen.getByText('Sunita Devi')).toBeInTheDocument();

      // Click Open Verification Queue button (Section E)
      const openQueueBtn = screen.getByRole('button', { name: /Open Verification Queue/i });
      fireEvent.click(openQueueBtn);

      await waitFor(() => {
        expect(router.state.location.pathname).toBe('/verification');
      });
    });
  });

  describe('4. Preservation of Non-Verification Executive Navigation', () => {
    it('preserves standard navigation structure for Operations Admin without Verification Executive sections', async () => {
      useAuthStore.getState().setSession(
        {
          id: 'usr-ops-01',
          name: 'Vikram Mehta',
          email: 'vikram@sevanest.internal',
          role: 'OPERATIONS_ADMIN',
          permissions: [
            PERMISSIONS.DASHBOARD_VIEW,
            PERMISSIONS.CUSTOMERS_VIEW,
            PERMISSIONS.WORKER_VIEW,
            PERMISSIONS.BOOKINGS_VIEW,
          ],
        },
        'token-ops-01'
      );

      renderApp('/dashboard');

      expect(await screen.findByRole('link', { name: /^Customer Management$/i }, { timeout: 4000 })).toBeInTheDocument();
      expect(screen.getByRole('link', { name: /^Worker Management$/i })).toBeInTheDocument();
      expect(screen.getByRole('link', { name: /^Booking Management$/i })).toBeInTheDocument();

      // Verification Executive specific section titles should NOT be rendered
      expect(screen.queryByText('Verification Operations')).not.toBeInTheDocument();
      expect(screen.queryByRole('link', { name: /My Reviews/i })).not.toBeInTheDocument();
      expect(screen.queryByRole('link', { name: /Rechecks & Expiry/i })).not.toBeInTheDocument();
    });
  });
});
