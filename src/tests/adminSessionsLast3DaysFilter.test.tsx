import { describe, it, expect, beforeEach, vi } from 'vitest';
import { render, screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { MemoryRouter } from 'react-router-dom';
import {
  RealAuthRepository,
  authRepository,
  filterRecentAdminSessions,
} from '../features/auth/data/authRepository';
import { ConfigurationMastersPage } from '../features/configuration/presentation/ConfigurationMastersPage';
import { configurationRepository } from '../features/configuration/data/configurationRepository';
import { httpClient } from '../core/api/httpClient';
import { useAuthStore } from '../core/auth/authStore';
import { PERMISSIONS } from '../core/rbac/permissions';
import type { AdminUser } from '../core/auth/authTypes';

const SUPER_ADMIN_USER: AdminUser = {
  id: '01a11eec-ff90-73c8-972a-b88e3151ada0',
  name: 'Super Administrator',
  email: 'sevanest@admin.in',
  role: 'SUPER_ADMIN',
  permissions: Object.values(PERMISSIONS),
};

function renderSecurityTab() {
  const qc = new QueryClient({
    defaultOptions: { queries: { retry: false, gcTime: 0 } },
  });
  return render(
    <QueryClientProvider client={qc}>
      <MemoryRouter initialEntries={['/configuration?tab=security']}>
        <ConfigurationMastersPage />
      </MemoryRouter>
    </QueryClientProvider>
  );
}

describe('Session & Security — Last 3 Days Filtering & Standard Pagination', () => {
  beforeEach(() => {
    vi.restoreAllMocks();
    useAuthStore.setState({
      user: SUPER_ADMIN_USER,
      isAuthenticated: true,
      accessToken: 'test-token',
    });
    vi.spyOn(configurationRepository, 'getServiceCategories').mockResolvedValue([]);
  });

  it('RealAuthRepository.listSessions maps backend lastUsedAt and current fields accurately', async () => {
    const repo = new RealAuthRepository();
    vi.spyOn(httpClient, 'get').mockResolvedValueOnce({
      data: [
        {
          id: 'sess-backend-1',
          deviceName: null,
          createdAt: '2026-12-01T10:00:00.000Z',
          lastUsedAt: '2026-12-06T12:00:00.000Z',
          expiresAt: '2027-01-01T10:00:00.000Z',
          current: true,
        },
        {
          id: 'sess-backend-2',
          deviceName: 'Edge Admin Console',
          createdAt: '2026-11-15T08:00:00.000Z',
          lastUsedAt: null,
          expiresAt: '2026-12-15T08:00:00.000Z',
          current: false,
        },
      ],
    } as never);

    const sessions = await repo.listSessions();
    expect(sessions).toEqual([
      expect.objectContaining({
        id: 'sess-backend-1',
        createdAt: '2026-12-01T10:00:00.000Z',
        lastActiveAt: '2026-12-06T12:00:00.000Z',
        isCurrent: true,
      }),
      expect.objectContaining({
        id: 'sess-backend-2',
        deviceName: 'Edge Admin Console',
        createdAt: '2026-11-15T08:00:00.000Z',
        lastActiveAt: undefined,
        isCurrent: false,
      }),
    ]);
  });

  it('filters to last 72h by createdAt or lastActiveAt, includes older-created recently used sessions, excludes >72h inactive sessions, and sorts newest first', () => {
    const nowMs = Date.parse('2026-12-07T12:00:00.000Z');
    const recent = filterRecentAdminSessions(
      [
        {
          id: 'sess-old-inactive',
          deviceName: 'Old Inactive Chrome',
          createdAt: '2026-11-20T10:00:00.000Z',
          lastActiveAt: '2026-12-04T11:59:59.000Z',
          isCurrent: false,
        },
        {
          id: 'sess-old-created-recent-used',
          deviceName: 'Older Created But Active Yesterday',
          createdAt: '2026-11-18T09:00:00.000Z',
          lastActiveAt: '2026-12-06T09:00:00.000Z',
          isCurrent: false,
        },
        {
          id: 'sess-recent-created',
          deviceName: 'New Login Today',
          createdAt: '2026-12-07T08:00:00.000Z',
          isCurrent: true,
        },
      ],
      nowMs
    );

    expect(recent.map((s) => s.id)).toEqual([
      'sess-recent-created',
      'sess-old-created-recent-used',
    ]);
  });

  it('displays 10 sessions per page with Previous/Next pagination, no internal vertical scroll, no View Older Sessions button, and resets to Page 1 on Refresh and Revoke', async () => {
    const user = userEvent.setup();
    const now = Date.now();
    const minutesAgo = (m: number) => new Date(now - m * 60 * 1000).toISOString();
    const daysAgo = (d: number) => new Date(now - d * 24 * 3600 * 1000).toISOString();

    let sessionList = [
      // 11 recently created sessions + 1 older-created recently active session = 12 recent total (2 pages)
      ...Array.from({ length: 11 }, (_, idx) => ({
        id: `sess-recent-${idx + 1}`,
        deviceName: `Recent Device ${idx + 1}`,
        createdAt: minutesAgo(idx * 30 + 1),
        lastActiveAt: undefined,
        isCurrent: idx === 0,
      })),
      {
        id: 'sess-older-reused',
        deviceName: 'Older Created Reused Device',
        createdAt: daysAgo(12),
        lastActiveAt: minutesAgo(10),
        isCurrent: false,
      },
      // Excluded (> 72h inactive)
      {
        id: 'sess-stale-old',
        deviceName: 'Legacy November Device',
        createdAt: daysAgo(15),
        lastActiveAt: daysAgo(14),
        isCurrent: false,
      },
    ];

    const listSpy = vi.spyOn(authRepository, 'listSessions').mockImplementation(async () => [...sessionList]);
    const revokeSpy = vi.spyOn(authRepository, 'revokeSession').mockImplementation(async (id: string) => {
      sessionList = sessionList.filter((s) => s.id !== id);
    });

    renderSecurityTab();

    // Verify badge, absence of View Older Sessions, and exclusion of stale session
    expect(await screen.findByTestId('sessions-window-badge')).toHaveTextContent('Last 3 Days');
    expect(screen.queryByTestId('toggle-older-sessions-btn')).not.toBeInTheDocument();
    expect(screen.queryByText(/View Older Sessions/i)).not.toBeInTheDocument();
    expect(screen.queryByText('Legacy November Device')).not.toBeInTheDocument();

    // Verify no internal vertical scroll on table wrapper once sessions load
    const table = await screen.findByRole('table');
    const tableWrapper = table.parentElement!;
    expect(tableWrapper.style.maxHeight).toBe('');
    expect(tableWrapper.style.overflowY).toBe('');

    // Verify 10 rows per page + Older-created recently reused sorted up with recent activity
    expect(screen.getByText('Older Created Reused Device')).toBeInTheDocument();
    expect(screen.getAllByRole('row')).toHaveLength(11); // 1 header + 10 body rows
    expect(screen.getByTestId('active-sessions-pagination')).toHaveTextContent('Showing 1–10 of 12 sessions');
    expect(screen.getByText('Page 1 of 2')).toBeInTheDocument();
    expect(screen.getByRole('button', { name: 'Previous' })).toBeDisabled();
    expect(screen.getByRole('button', { name: 'Next' })).toBeEnabled();

    // Navigate to Page 2
    await user.click(screen.getByRole('button', { name: 'Next' }));
    expect(screen.getByTestId('active-sessions-pagination')).toHaveTextContent('Showing 11–12 of 12 sessions');
    expect(screen.getByText('Page 2 of 2')).toBeInTheDocument();
    expect(screen.getByRole('button', { name: 'Next' })).toBeDisabled();
    expect(screen.getByRole('button', { name: 'Previous' })).toBeEnabled();
    expect(screen.getAllByRole('row')).toHaveLength(3); // 1 header + 2 body rows

    // Revoke works and resets / updates count to 11
    const secondPageRow = screen.getByText('Recent Device 11').closest('tr')!;
    await user.click(within(secondPageRow).getByRole('button', { name: 'Revoke' }));
    await waitFor(() => expect(revokeSpy).toHaveBeenCalledWith('sess-recent-11'));
    await waitFor(() =>
      expect(screen.getByTestId('active-sessions-pagination')).toHaveTextContent('Showing 1–10 of 11 sessions')
    );

    // Go back to page 2 then Refresh -> resets back to Page 1
    await user.click(screen.getByRole('button', { name: 'Next' }));
    expect(screen.getByText('Page 2 of 2')).toBeInTheDocument();

    await user.click(screen.getByTitle('Refresh sessions list'));
    await waitFor(() => expect(listSpy.mock.calls.length).toBeGreaterThanOrEqual(2));
    expect(screen.getByText('Page 1 of 2')).toBeInTheDocument();
    expect(screen.queryByText('Legacy November Device')).not.toBeInTheDocument();
  });
});
