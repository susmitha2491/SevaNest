import { describe, it, expect, beforeEach } from 'vitest';
import { render, screen, fireEvent, waitFor } from '@testing-library/react';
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
        gcTime: 0,
      },
    },
  });

  const memoryRouter = createMemoryRouter(routes, {
    initialEntries: [initialEntry],
  });

  return {
    ...render(
      <QueryClientProvider client={queryClient}>
        <RouterProvider router={memoryRouter} />
      </QueryClientProvider>
    ),
    router: memoryRouter,
  };
}

describe('Worker Directory — Consistent Worker Profile Navigation & Row-Click Isolation', () => {
  beforeEach(() => {
    useAuthStore.getState().clearSession();
    useAuthStore.getState().setSession(
      {
        id: 'ops-01',
        name: 'Operations Admin',
        email: 'ops@sevanest.internal',
        role: 'OPERATIONS_ADMIN',
        permissions: [
          PERMISSIONS.DASHBOARD_VIEW,
          PERMISSIONS.WORKERS_VIEW,
          PERMISSIONS.WORKERS_MANAGE,
          PERMISSIONS.WORKERS_MANAGE_STATUS,
          PERMISSIONS.VERIFICATION_REVIEW,
          PERMISSIONS.DOCUMENTS_VIEW_RESTRICTED,
        ],
      },
      'ops-token'
    );
  });

  it('renders worker rows with visual hover class and without conflicting row button semantics', async () => {
    renderApp('/workers');

    expect(await screen.findByText('Domestic Worker Roster & Profiles', {}, { timeout: 10000 })).toBeInTheDocument();
    const sunitaCell = await screen.findByText('Sunita Devi');
    const firstRow = sunitaCell.closest('tr')!;
    expect(firstRow).toHaveClass('worker-directory-row');
    expect(firstRow).not.toHaveAttribute('role', 'button');
    expect(firstRow).not.toHaveAttribute('tabindex');
  });

  it('clicking informational cells or empty space on a worker row does not open WorkerDetailModal', async () => {
    renderApp('/workers');

    const sunitaName = await screen.findByText('Sunita Devi');
    const sunitaRow = sunitaName.closest('tr')!;
    fireEvent.click(sunitaName);
    fireEvent.click(sunitaRow);

    expect(screen.queryByRole('dialog')).not.toBeInTheDocument();
    expect(screen.queryByRole('heading', { level: 2, name: 'Sunita Devi' })).not.toBeInTheDocument();
  });

  it('clicking View Profile button opens the worker profile (WorkerDetailModal)', async () => {
    renderApp('/workers');

    expect(await screen.findByText('Ramesh Yadav')).toBeInTheDocument();
    const viewProfileButton = screen.getByRole('button', { name: 'View profile for Ramesh Yadav' });
    expect(viewProfileButton.tagName).toBe('BUTTON');

    fireEvent.click(viewProfileButton);

    expect(await screen.findByRole('heading', { level: 2, name: 'Ramesh Yadav' })).toBeInTheDocument();
    expect(screen.getAllByText(/Gachibowli/i).length).toBeGreaterThan(0);
  });

  it('View Profile buttons preserve each selected worker ID and do not mix up worker data', async () => {
    renderApp('/workers');

    expect(await screen.findByText('Sunita Devi')).toBeInTheDocument();
    fireEvent.click(screen.getByRole('button', { name: 'View profile for Sunita Devi' }));

    expect(await screen.findByRole('heading', { level: 2, name: 'Sunita Devi' })).toBeInTheDocument();
    expect(screen.getByText('ID: W-10482')).toBeInTheDocument();
    expect(screen.getByText(/• House Maid •/i)).toBeInTheDocument();

    fireEvent.click(screen.getByRole('button', { name: 'Close dossier' }));

    fireEvent.click(screen.getByRole('button', { name: 'View profile for Ramesh Yadav' }));

    expect(await screen.findByRole('heading', { level: 2, name: 'Ramesh Yadav' })).toBeInTheDocument();
    expect(screen.getByText('ID: W-10483')).toBeInTheDocument();
    expect(screen.getByText(/• Driver •/i)).toBeInTheDocument();
  });

  it('removes independent Approve and Reject action buttons from Worker Management per PRD', async () => {
    renderApp('/workers');

    expect(await screen.findByText('Ramesh Yadav')).toBeInTheDocument();
    expect(screen.queryByRole('button', { name: 'Approve verification for Ramesh Yadav' })).not.toBeInTheDocument();
    expect(screen.queryByRole('button', { name: 'Reject verification for Ramesh Yadav' })).not.toBeInTheDocument();
  });

  it('clicking action buttons inside a row opens exactly one modal without triggering a parent row handler', async () => {
    renderApp('/workers');

    expect(await screen.findByText('Ramesh Yadav')).toBeInTheDocument();
    const viewProfileBtn = screen.getByRole('button', { name: 'View profile for Ramesh Yadav' });

    fireEvent.click(viewProfileBtn);

    expect(await screen.findAllByRole('dialog')).toHaveLength(1);
    expect(await screen.findByRole('heading', { level: 2, name: 'Ramesh Yadav' })).toBeInTheDocument();
    expect(screen.getAllByText('ID: W-10483').length).toBeGreaterThan(0);
  });

  it('pressing Enter or Space on non-interactive row cells does not unexpectedly open profile', async () => {
    renderApp('/workers');

    const sunitaCell = await screen.findByText('Sunita Devi');
    const sunitaRow = sunitaCell.closest('tr')!;

    fireEvent.keyDown(sunitaRow, { key: 'Enter', code: 'Enter' });
    fireEvent.keyDown(sunitaRow, { key: ' ', code: 'Space' });

    expect(screen.queryByRole('heading', { level: 2, name: 'Sunita Devi' })).not.toBeInTheDocument();
  });

  it('preserves URL search params when workerId query parameter is present', async () => {
    const { router } = renderApp('/workers?workerId=W-10482');

    expect(await screen.findByRole('heading', { level: 2, name: 'Sunita Devi' })).toBeInTheDocument();
    expect(screen.getByText('ID: W-10482')).toBeInTheDocument();

    const closeBtn = screen.getByRole('button', { name: 'Close dossier' });
    fireEvent.click(closeBtn);

    await waitFor(() => {
      expect(router.state.location.search).not.toContain('workerId=W-10482');
    });
  });

  it('maps legacy applicationId query parameter to worker profile modal seamlessly', async () => {
    renderApp('/workers?applicationId=W-10483');

    expect(await screen.findByRole('heading', { level: 2, name: 'Ramesh Yadav' })).toBeInTheDocument();
    expect(screen.getByText('ID: W-10483')).toBeInTheDocument();
  });
});
