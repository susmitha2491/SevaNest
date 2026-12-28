import { describe, it, expect, beforeEach, afterEach, vi } from 'vitest';
import { render, screen, waitFor } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { MemoryRouter } from 'react-router-dom';
import axios from 'axios';
import { httpClient } from '../core/api/httpClient';
import { useAuthStore } from '../core/auth/authStore';
import { ConcurrencyConflictError, ValidationError } from '../core/errors/DomainError';
import {
  MockAdminUserRepository,
  RealAdminUserRepository,
  adminUserRepository,
  createAdminUserRepository,
} from '../features/adminUsers/data/adminUserRepository';
import { ConfigurationMastersPage } from '../features/configuration/presentation/ConfigurationMastersPage';
import { getAccessibleNavigation } from '../core/rbac/navigationRegistry';
import { isQuickLoginEnabled } from '../core/config/env';
import { QUICK_LOGIN_ROLES } from '../features/auth/presentation/quickLoginRoles';

function renderConfigAdminUsers() {
  const queryClient = new QueryClient({
    defaultOptions: {
      queries: { retry: false, gcTime: 0 },
      mutations: { retry: false },
    },
  });

  return render(
    <QueryClientProvider client={queryClient}>
      <MemoryRouter initialEntries={['/configuration?tab=adminUsers']}>
        <ConfigurationMastersPage />
      </MemoryRouter>
    </QueryClientProvider>
  );
}

describe('Automation E2E Report Remediation', () => {
  beforeEach(() => {
    vi.restoreAllMocks();
    useAuthStore.getState().setSession(
      {
        id: 'super-e2e-1',
        name: 'Super Admin',
        email: 'super.e2e@sevanest.example.com',
        role: 'SUPER_ADMIN',
        permissions: ['*'],
      },
      'token-e2e-super'
    );
  });

  afterEach(() => {
    vi.restoreAllMocks();
  });

  describe('DEF-001: Admin Users If-Match ETag concurrency protection', () => {
    it('captures ETag header case-insensitively on getAdminUserById', async () => {
      const repo = new RealAdminUserRepository();
      vi.spyOn(httpClient, 'get').mockResolvedValueOnce({
        data: {
          id: 'adm-etag-1',
          email: 'etag@sevanest.example.com',
          roleCode: 'OPERATIONS_ADMIN',
          status: 'ACTIVE',
          createdAt: '2026-12-20T00:00:00.000Z',
        },
        headers: { ETag: 'W/"adm-etag-1-v5"' },
      } as never);

      const user = await repo.getAdminUserById('adm-etag-1');
      expect(user.etag).toBe('W/"adm-etag-1-v5"');
    });

    it('uses provided ETag without extra GET on changeAdminUserRole', async () => {
      const repo = new RealAdminUserRepository();
      const getSpy = vi.spyOn(httpClient, 'get');
      const putSpy = vi.spyOn(httpClient, 'put').mockResolvedValueOnce({
        data: {
          id: 'adm-etag-2',
          email: 'ops@sevanest.example.com',
          roleCode: 'SUPPORT_EXECUTIVE',
          status: 'ACTIVE',
          createdAt: '2026-12-20T00:00:00.000Z',
        },
        headers: { etag: 'W/"adm-etag-2-v2"' },
      } as never);

      const updated = await repo.changeAdminUserRole('adm-etag-2', {
        roleCode: 'SUPPORT_EXECUTIVE',
        reason: 'Role rotation',
        etag: 'W/"adm-etag-2-v1"',
      });

      expect(getSpy).not.toHaveBeenCalled();
      expect(putSpy).toHaveBeenCalledWith(
        '/admin/users/adm-etag-2/role',
        { roleCode: 'SUPPORT_EXECUTIVE', reason: 'Role rotation' },
        { headers: { 'If-Match': 'W/"adm-etag-2-v1"' } }
      );
      expect(updated.etag).toBe('W/"adm-etag-2-v2"');
    });

    it('fetches ETag via GET before PATCH status for both SUSPENDED and ACTIVE transitions', async () => {
      const repo = new RealAdminUserRepository();
      const getSpy = vi
        .spyOn(httpClient, 'get')
        .mockResolvedValueOnce({
          data: {
            id: 'adm-etag-3',
            email: 'status@sevanest.example.com',
            roleCode: 'OPERATIONS_ADMIN',
            status: 'ACTIVE',
            createdAt: '2026-12-20T00:00:00.000Z',
          },
          headers: { etag: '"v10"' },
        } as never)
        .mockResolvedValueOnce({
          data: {
            id: 'adm-etag-3',
            email: 'status@sevanest.example.com',
            roleCode: 'OPERATIONS_ADMIN',
            status: 'SUSPENDED',
            createdAt: '2026-12-20T00:00:00.000Z',
          },
          headers: { etag: '"v11"' },
        } as never);

      const patchSpy = vi
        .spyOn(httpClient, 'patch')
        .mockResolvedValueOnce({
          data: {
            id: 'adm-etag-3',
            email: 'status@sevanest.example.com',
            roleCode: 'OPERATIONS_ADMIN',
            status: 'SUSPENDED',
            createdAt: '2026-12-20T00:00:00.000Z',
          },
          headers: { etag: '"v11"' },
        } as never)
        .mockResolvedValueOnce({
          data: {
            id: 'adm-etag-3',
            email: 'status@sevanest.example.com',
            roleCode: 'OPERATIONS_ADMIN',
            status: 'ACTIVE',
            createdAt: '2026-12-20T00:00:00.000Z',
          },
          headers: { etag: '"v12"' },
        } as never);

      const suspended = await repo.updateAdminUserStatus('adm-etag-3', {
        status: 'SUSPENDED',
        reason: 'Temporary leave suspension',
      });
      expect(suspended.status).toBe('SUSPENDED');
      expect(suspended.etag).toBe('"v11"');

      const reactivated = await repo.updateAdminUserStatus('adm-etag-3', {
        status: 'ACTIVE',
        reason: 'Returned from leave',
      });
      expect(reactivated.status).toBe('ACTIVE');
      expect(reactivated.etag).toBe('"v12"');

      expect(getSpy).toHaveBeenCalledTimes(2);
      expect(patchSpy).toHaveBeenNthCalledWith(
        1,
        '/admin/users/adm-etag-3/status',
        { status: 'SUSPENDED', reason: 'Temporary leave suspension' },
        { headers: { 'If-Match': '"v10"' } }
      );
      expect(patchSpy).toHaveBeenNthCalledWith(
        2,
        '/admin/users/adm-etag-3/status',
        { status: 'ACTIVE', reason: 'Returned from leave' },
        { headers: { 'If-Match': '"v11"' } }
      );
    });

    it('fails safely without sending wildcard If-Match when GET returns no ETag', async () => {
      const repo = new RealAdminUserRepository();
      vi.spyOn(httpClient, 'get').mockResolvedValueOnce({
        data: {
          id: 'adm-no-etag',
          email: 'noetag@sevanest.example.com',
          roleCode: 'OPERATIONS_ADMIN',
          status: 'ACTIVE',
          createdAt: '2026-12-20T00:00:00.000Z',
        },
        headers: {},
      } as never);
      const putSpy = vi.spyOn(httpClient, 'put');
      const patchSpy = vi.spyOn(httpClient, 'patch');

      await expect(
        repo.changeAdminUserRole('adm-no-etag', {
          roleCode: 'SUPPORT_EXECUTIVE',
          reason: 'Should fail safely',
        })
      ).rejects.toThrow(ValidationError);

      expect(putSpy).not.toHaveBeenCalled();

      vi.spyOn(httpClient, 'get').mockResolvedValueOnce({
        data: {
          id: 'adm-no-etag',
          email: 'noetag@sevanest.example.com',
          roleCode: 'OPERATIONS_ADMIN',
          status: 'ACTIVE',
          createdAt: '2026-12-20T00:00:00.000Z',
        },
        headers: {},
      } as never);

      await expect(
        repo.updateAdminUserStatus('adm-no-etag', {
          status: 'SUSPENDED',
          reason: 'Should fail safely',
        })
      ).rejects.toThrow(ValidationError);

      expect(patchSpy).not.toHaveBeenCalled();
    });

    it('maps HTTP 412 and 428 responses to ConcurrencyConflictError', async () => {
      const repo = new RealAdminUserRepository();

      const err412 = new axios.AxiosError('Precondition Failed');
      err412.response = {
        status: 412,
        data: { code: 'STALE_VERSION', message: 'ETag mismatch' },
        headers: {},
      } as never;
      vi.spyOn(httpClient, 'put').mockRejectedValueOnce(err412);

      await expect(
        repo.changeAdminUserRole('adm-412', {
          roleCode: 'SUPPORT_EXECUTIVE',
          reason: 'Stale test',
          etag: '"old-v1"',
        })
      ).rejects.toThrow(ConcurrencyConflictError);

      const err428 = new axios.AxiosError('Precondition Required');
      err428.response = {
        status: 428,
        data: { code: 'PRECONDITION_REQUIRED', message: 'If-Match required' },
        headers: {},
      } as never;
      vi.spyOn(httpClient, 'patch').mockRejectedValueOnce(err428);

      await expect(
        repo.updateAdminUserStatus('adm-428', {
          status: 'SUSPENDED',
          reason: 'Missing precondition test',
          etag: '"old-v1"',
        })
      ).rejects.toThrow(ConcurrencyConflictError);
    });

    it('rejects stale explicit ETag in MockAdminUserRepository and bumps ETag on success', async () => {
      const mockRepo = new MockAdminUserRepository();
      const target = await mockRepo.getAdminUserById('adm-002');
      expect(target.etag).toBeTruthy();

      await expect(
        mockRepo.changeAdminUserRole('adm-002', {
          roleCode: 'SUPPORT_EXECUTIVE',
          reason: 'Stale mock attempt',
          etag: 'W/"stale-etag"',
        })
      ).rejects.toThrow(ConcurrencyConflictError);

      const updated = await mockRepo.updateAdminUserStatus('adm-002', {
        status: 'SUSPENDED',
        reason: 'Valid mock ETag transition',
        etag: target.etag,
      });
      expect(updated.status).toBe('SUSPENDED');
      expect(updated.etag).not.toBe(target.etag);
    });

    it('passes etag, refreshes list on success, and surfaces modal alert on stale conflict in ConfigurationMastersPage', async () => {
      const user = userEvent.setup();
      const listSpy = vi.spyOn(adminUserRepository, 'getAdminUsers').mockResolvedValue({
        items: [
          {
            id: 'adm-ui-2',
            email: 'ops.ui@sevanest.example.com',
            name: 'UI Ops Admin',
            type: 'ADMIN',
            status: 'ACTIVE',
            role: 'OPERATIONS_ADMIN',
            createdAt: '2026-12-20T00:00:00.000Z',
            etag: 'W/"ui-v1"',
          },
        ],
        totalCount: 1,
        page: 1,
        limit: 20,
        totalPages: 1,
      });

      const roleSpy = vi
        .spyOn(adminUserRepository, 'changeAdminUserRole')
        .mockRejectedValueOnce(
          new ConcurrencyConflictError('STALE_VERSION: Record changed in another session.', undefined, 412, 'STALE_VERSION')
        )
        .mockResolvedValueOnce({
          id: 'adm-ui-2',
          email: 'ops.ui@sevanest.example.com',
          name: 'UI Ops Admin',
          type: 'ADMIN',
          status: 'ACTIVE',
          role: 'SUPPORT_EXECUTIVE',
          createdAt: '2026-12-20T00:00:00.000Z',
          etag: 'W/"ui-v2"',
        });

      const statusSpy = vi.spyOn(adminUserRepository, 'updateAdminUserStatus').mockResolvedValueOnce({
        id: 'adm-ui-2',
        email: 'ops.ui@sevanest.example.com',
        name: 'UI Ops Admin',
        type: 'ADMIN',
        status: 'SUSPENDED',
        role: 'OPERATIONS_ADMIN',
        createdAt: '2026-12-20T00:00:00.000Z',
        etag: 'W/"ui-v3"',
      });

      renderConfigAdminUsers();

      await screen.findAllByText('UI Ops Admin');
      const initialListCalls = listSpy.mock.calls.length;

      // Change Role — first attempt hits 412 conflict, displays alert inside modal, refreshes list
      const changeRoleButtons = await screen.findAllByRole('button', { name: 'Change Role' });
      await user.click(changeRoleButtons[0]);

      await user.type(screen.getByPlaceholderText(/Reason for role change/i), 'Quarterly reassignment');
      await user.click(screen.getByRole('button', { name: 'Confirm Role Reassignment' }));

      expect(await screen.findByRole('alert')).toHaveTextContent(/STALE_VERSION/i);
      expect(roleSpy).toHaveBeenCalledWith('adm-ui-2', {
        roleCode: 'OPERATIONS_ADMIN',
        reason: 'Quarterly reassignment',
        etag: 'W/"ui-v1"',
      });
      await waitFor(() => expect(listSpy.mock.calls.length).toBeGreaterThan(initialListCalls));

      // Second attempt succeeds and refreshes list
      await user.click(screen.getByRole('button', { name: 'Confirm Role Reassignment' }));
      await waitFor(() => {
        expect(screen.queryByText('Reassign Administrative Role')).not.toBeInTheDocument();
      });

      // Suspend — passes etag and refreshes list
      const suspendButtons = await screen.findAllByRole('button', { name: 'Suspend' });
      await user.click(suspendButtons[0]);
      await user.type(screen.getByPlaceholderText(/Mandatory justification recorded/i), 'Account review');
      await user.click(screen.getByRole('button', { name: 'Confirm Suspension' }));

      await waitFor(() => {
        expect(statusSpy).toHaveBeenCalledWith('adm-ui-2', {
          status: 'SUSPENDED',
          reason: 'Account review',
          etag: 'W/"ui-v1"',
        });
      });
    });
  });

  describe('DEF-002: Provision Administrator password validation (11 rejected, 12 accepted)', () => {
    it('shows inline alert and disables submit for 11 chars, enables and submits for 12 chars', async () => {
      const user = userEvent.setup();
      vi.spyOn(adminUserRepository, 'getAdminUsers').mockResolvedValue({
        items: [],
        totalCount: 0,
        page: 1,
        limit: 20,
        totalPages: 1,
      });
      const createSpy = vi.spyOn(adminUserRepository, 'createAdminUser').mockResolvedValueOnce({
        id: 'adm-new-12',
        email: 'new.admin@sevanest.example.com',
        name: 'new.admin',
        type: 'ADMIN',
        status: 'ACTIVE',
        role: 'OPERATIONS_ADMIN',
        createdAt: '2026-12-20T00:00:00.000Z',
      });

      renderConfigAdminUsers();

      await user.click(await screen.findByRole('button', { name: /Provision Administrator/i }));

      const emailInput = screen.getByPlaceholderText('name@sevanest.internal');
      const passwordInput = screen.getByLabelText(/Temporary Password \(min 12 characters\)/i);
      const submitBtns = screen.getAllByRole('button', { name: 'Provision Administrator' });
      const modalSubmitBtn = submitBtns[submitBtns.length - 1];

      expect(screen.getByText(/Minimum 12 characters \(up to 256 characters\)/i)).toBeInTheDocument();

      await user.type(emailInput, 'new.admin@sevanest.example.com');
      await user.type(passwordInput, 'Abcdefgh123'); // 11 chars

      expect(passwordInput).toHaveAttribute('aria-invalid', 'true');
      expect(await screen.findByRole('alert')).toHaveTextContent('Password must be at least 12 characters long.');
      expect(modalSubmitBtn).toBeDisabled();

      await user.type(passwordInput, '!'); // now 12 chars
      expect(passwordInput).toHaveAttribute('aria-invalid', 'false');
      expect(screen.queryByRole('alert')).not.toBeInTheDocument();
      expect(modalSubmitBtn).toBeEnabled();

      await user.click(modalSubmitBtn);
      await waitFor(() => {
        expect(createSpy).toHaveBeenCalledWith({
          email: 'new.admin@sevanest.example.com',
          password: 'Abcdefgh123!',
          roleCode: 'OPERATIONS_ADMIN',
        });
      });
    });
  });

  describe('DEF-004 & DEF-005 verification guards', () => {
    it('routes Support Executive to /support/reports rather than enterprise /reports', () => {
      const nav = getAccessibleNavigation({
        id: 'sup-e2e-1',
        email: 'sup.e2e@sevanest.example.com',
        name: 'Support Exec',
        role: 'SUPPORT_EXECUTIVE',
        permissions: ['support.view', 'support.manage', 'booking.view', 'customer.view', 'rating.view', 'worker.view'],
      } as never);

      expect(nav.find((item) => item.path === '/reports')).toBeUndefined();
      expect(nav.find((item) => item.path === '/support/reports')).toBeDefined();
    });

    it('keeps Quick Login disabled by default and free of embedded email/password fields', () => {
      expect(isQuickLoginEnabled()).toBe(false);
      for (const role of QUICK_LOGIN_ROLES) {
        const keys = Object.keys(role);
        expect(keys).not.toContain('email');
        expect(keys).not.toContain('password');
      }
    });

    it('forces RealAdminUserRepository in production builds and preserves dev/test mock selection', () => {
      expect(createAdminUserRepository(false)).toBeInstanceOf(RealAdminUserRepository);
      expect(createAdminUserRepository(true)).toBeInstanceOf(MockAdminUserRepository);

      vi.stubEnv('PROD', true);
      try {
        const prodRepo = createAdminUserRepository(true);
        expect(prodRepo).toBeInstanceOf(RealAdminUserRepository);
        expect(prodRepo).not.toBeInstanceOf(MockAdminUserRepository);
      } finally {
        vi.unstubAllEnvs();
      }
    });

    it('does not return mock administrator accounts from RealAdminUserRepository on production build', async () => {
      const getSpy = vi.spyOn(httpClient, 'get').mockResolvedValueOnce({
        data: { items: [], totalCount: 0 },
        status: 200,
      } as never);

      vi.stubEnv('PROD', true);
      try {
        const prodRepo = createAdminUserRepository(true);
        const page = await prodRepo.getAdminUsers();
        expect(getSpy).toHaveBeenCalledWith('/admin/users', {
          params: { type: 'ADMIN', page: 1, limit: 20 },
        });
        expect(page.items).toEqual([]);
      } finally {
        vi.unstubAllEnvs();
      }
    });
  });
});
