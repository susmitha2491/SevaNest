import { describe, it, expect, beforeEach, vi } from 'vitest';
import { render, screen, fireEvent } from '@testing-library/react';
import { MemoryRouter, Routes, Route } from 'react-router-dom';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { useAuthStore } from '../core/auth/authStore';
import { AdminRole, AdminUser } from '../core/auth/authTypes';
import { PERMISSIONS } from '../core/rbac/permissions';
import { AppShell } from '../app/layouts/AppShell';

const VE_USER: AdminUser = {
  id: 've-01',
  name: 'Verification Executive',
  email: 've@sevanest.internal',
  role: 'VERIFICATION_EXECUTIVE' as AdminRole,
  permissions: [
    PERMISSIONS.DASHBOARD_VIEW,
    PERMISSIONS.WORKER_VIEW,
    PERMISSIONS.VERIFICATION_REVIEW,
    PERMISSIONS.VERIFICATION_DECIDE,
    PERMISSIONS.VERIFICATION_SIGNOFF,
    PERMISSIONS.VERIFICATION_DOCUMENT_VIEW,
  ],
};

function renderSidebarWithRoute(initialRoute: string, user: AdminUser = VE_USER) {
  useAuthStore.setState({ user, isAuthenticated: true });

  const queryClient = new QueryClient({
    defaultOptions: { queries: { retry: false, gcTime: 0 } },
  });

  return render(
    <QueryClientProvider client={queryClient}>
      <MemoryRouter initialEntries={[initialRoute]}>
        <Routes>
          <Route element={<AppShell />}>
            <Route path="/dashboard" element={<div data-testid="dashboard-page">Dashboard Page</div>} />
            <Route path="/verification" element={<div data-testid="verification-all-page">All Applications Page</div>} />
            <Route path="/verification/rechecks" element={<div data-testid="verification-rechecks-page">Rechecks Page</div>} />
            <Route path="/verification/corrections" element={<div data-testid="verification-corrections-page">Corrections Page</div>} />
            <Route path="/verification/history" element={<div data-testid="verification-history-page">History Page</div>} />
            <Route path="/directory" element={<div data-testid="directory-page">Directory Page</div>} />
            <Route path="/workers" element={<div data-testid="workers-page">Workers Page</div>} />
          </Route>
        </Routes>
      </MemoryRouter>
    </QueryClientProvider>
  );
}

describe('Verification Executive Sidebar Navigation & Active-State Styling', () => {
  beforeEach(() => {
    vi.clearAllMocks();
  });

  it('1. On /verification: highlights Verification as active module, and no submenus exist', () => {
    renderSidebarWithRoute('/verification');

    const parentVerification = screen.getByRole('link', { name: /^Verification$/i });
    expect(parentVerification).toHaveClass('active');
    expect(parentVerification.style.backgroundColor).toBe('var(--color-primary-subtle)');
    expect(parentVerification.style.color).toBe('var(--color-primary)');
    expect(parentVerification.style.borderLeft).toBe('3px solid var(--color-primary)');
    expect(parentVerification.style.fontWeight).toBe('600');

    // Submenus must NOT exist in the sidebar
    expect(screen.queryByRole('link', { name: /^All Applications$/i })).not.toBeInTheDocument();
    expect(screen.queryByRole('link', { name: /^Rechecks & Expiry$/i })).not.toBeInTheDocument();
    expect(screen.queryByRole('link', { name: /^Corrections Required$/i })).not.toBeInTheDocument();
  });

  it('2. On /verification/history: highlights ONLY Reviews History, Verification stays neutral', () => {
    renderSidebarWithRoute('/verification/history');

    const parentVerification = screen.getByRole('link', { name: /^Verification$/i });
    const reviewsHistory = screen.getByRole('link', { name: /^Verification History$/i });

    // Parent Verification must NOT be active
    expect(parentVerification).not.toHaveClass('active');
    expect(parentVerification.style.backgroundColor).toBe('transparent');
    expect(parentVerification.style.borderLeft).toBe('3px solid transparent');

    // Reviews History MUST be active
    expect(reviewsHistory).toHaveClass('active');
    expect(reviewsHistory.style.backgroundColor).toBe('var(--color-primary-subtle)');
    expect(reviewsHistory.style.color).toBe('var(--color-primary)');
    expect(reviewsHistory.style.borderLeft).toBe('3px solid var(--color-primary)');
  });

  it('3. On /dashboard: highlights Dashboard, Verification and Reviews History are not active', () => {
    renderSidebarWithRoute('/dashboard');

    const dashboardLink = screen.getByRole('link', { name: /^Dashboard$/i });
    const parentVerification = screen.getByRole('link', { name: /^Verification$/i });
    const reviewsHistory = screen.getByRole('link', { name: /^Verification History$/i });

    expect(dashboardLink).toHaveClass('active');
    expect(dashboardLink.style.backgroundColor).toBe('var(--color-primary-subtle)');
    expect(dashboardLink.style.color).toBe('var(--color-primary)');
    expect(dashboardLink.style.borderLeft).toBe('3px solid var(--color-primary)');

    expect(parentVerification).not.toHaveClass('active');
    expect(reviewsHistory).not.toHaveClass('active');
  });

  it('4. Directory link is absent from sidebar even if /directory is visited directly', () => {
    renderSidebarWithRoute('/directory');

    expect(screen.queryByRole('link', { name: /^Directory$/i })).not.toBeInTheDocument();
    const parentVerification = screen.getByRole('link', { name: /^Verification$/i });
    const reviewsHistory = screen.getByRole('link', { name: /^Verification History$/i });
    expect(parentVerification).not.toHaveClass('active');
    expect(reviewsHistory).not.toHaveClass('active');
  });

  it('5. On /workers: highlights Workers Management, Verification and Reviews History are not active', () => {
    renderSidebarWithRoute('/workers');

    const workersLink = screen.getByRole('link', { name: /^Workers Management$/i });
    const parentVerification = screen.getByRole('link', { name: /^Verification$/i });
    const reviewsHistory = screen.getByRole('link', { name: /^Verification History$/i });

    expect(workersLink).toHaveClass('active');
    expect(parentVerification).not.toHaveClass('active');
    expect(reviewsHistory).not.toHaveClass('active');
  });

  it('6. Verification module behaves as a single normal sidebar module without expandable arrow or accordion toggle', () => {
    renderSidebarWithRoute('/verification');

    const parentVerification = screen.getByRole('link', { name: /^Verification$/i });
    expect(parentVerification).toBeInTheDocument();

    // No expandable arrow (chevron) inside Verification link
    expect(parentVerification.querySelector('svg.lucide-chevron-down')).toBeNull();
    expect(parentVerification.querySelector('svg.lucide-chevron-right')).toBeNull();

    // Clicking does not collapse or reveal submenus
    fireEvent.click(parentVerification);
    expect(screen.queryByRole('link', { name: /^All Applications$/i })).not.toBeInTheDocument();
    expect(parentVerification).toHaveClass('active');
  });

  it('7. Displays exactly the four required sidebar entries in exact order (Directory removed)', () => {
    renderSidebarWithRoute('/verification');

    const links = screen.getAllByRole('link');
    const labels = links
      .map((l) => l.textContent?.trim())
      .filter((t): t is string => Boolean(t && ['Dashboard', 'Notifications', 'Verification', 'Directory', 'Workers Management', 'Verification History'].includes(t)));

    expect(labels).toEqual(['Dashboard', 'Notifications', 'Verification', 'Workers Management', 'Verification History']);
  });
});
