/* global CustomEvent, Event */
import { describe, it, expect, beforeEach, afterEach, vi } from 'vitest';
import { render, screen, waitFor, fireEvent } from '@testing-library/react';
import { MemoryRouter, Routes, Route } from 'react-router-dom';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import axios from 'axios';
import { useAuthStore } from '../core/auth/authStore';
import { PERMISSIONS } from '../core/rbac/permissions';
import { env } from '../core/config/env';
import { httpClient } from '../core/api/httpClient';
import { NotificationBell } from '../features/notifications/presentation/NotificationBell';
import {
  notificationRepository,
  resolveNotificationNavigation,
} from '../features/notifications/data/notificationRepository';
import {
  verificationRepository,
  RealVerificationRepository,
  clearWorkerEnrichmentCache,
} from '../features/verification/data/verificationRepository';
import { WorkerVerificationReviewModal } from '../features/verification/presentation/WorkerVerificationReviewModal';
import { NotificationItem } from '../features/notifications/domain/types';

const mockNavigate = vi.fn();
vi.mock('react-router-dom', async () => {
  const actual = await vi.importActual('react-router-dom');
  return {
    ...actual,
    useNavigate: () => mockNavigate,
  };
});

function createTestQueryClient() {
  return new QueryClient({
    defaultOptions: {
      queries: { retry: false, gcTime: 0 },
    },
  });
}

function make404Error(code = 'WORKER_NOT_FOUND', message = 'Worker not found') {
  return new axios.AxiosError(message, 'ERR_BAD_REQUEST', undefined, undefined, {
    status: 404,
    statusText: 'Not Found',
    headers: {},
    config: {} as never,
    data: { code, message },
  });
}

describe('Notification Click-Through, userId->workerId Resolution & 404 Prevention', () => {
  const originalMockAuth = env.VITE_USE_MOCK_AUTH;

  beforeEach(() => {
    vi.restoreAllMocks();
    mockNavigate.mockReset();
    clearWorkerEnrichmentCache();
    useAuthStore.getState().clearSession(false);
    env.VITE_USE_MOCK_AUTH = false;
  });

  afterEach(() => {
    env.VITE_USE_MOCK_AUTH = originalMockAuth;
    vi.restoreAllMocks();
  });

  it('resolves WORKER_REGISTERED userId -> canonical workerId with ZERO 404 requests for Verification Executive', async () => {
    const userId = '01a22fe2-a95f-73d7-8dad-5f4c8a702a12';
    const workerId = '01a22fe2-accb-760d-9648-761d53c24923';

    const getSpy = vi.spyOn(httpClient, 'get').mockImplementation(async (url: string) => {
      if (url === '/admin/workers') {
        return {
          data: {
            data: [{ id: workerId, userId, name: 'Abdul', onboardingStatus: 'DRAFT' }],
            meta: { page: 1, limit: 100, total: 1, totalPages: 1 },
          },
        } as never;
      }
      throw make404Error();
    });

    const result = await resolveNotificationNavigation(
      { event: 'WORKER_REGISTERED', route: { type: 'worker', id: userId } },
      {
        id: 've-1',
        name: 'Verification Executive',
        email: 'verification.executive@sevanest.example.com',
        role: 'VERIFICATION_EXECUTIVE',
        permissions: [PERMISSIONS.VERIFICATION_REVIEW, PERMISSIONS.WORKER_VIEW],
      }
    );

    expect(result.url).toBe(`/workers?workerId=${workerId}`);
    // Must not call /admin/workers/{userId} first and get a 404
    expect(getSpy).toHaveBeenCalledTimes(1);
    expect(getSpy).toHaveBeenCalledWith('/admin/workers', { params: { limit: 100, page: 1 } });

    // RBAC fallback: Verification Executive without WORKER_VIEW falls back to /verification
    const fallbackResult = await resolveNotificationNavigation(
      { event: 'WORKER_REGISTERED', route: { type: 'worker', id: userId } },
      {
        id: 've-no-worker-view',
        name: 'Verification Executive Restricted',
        email: 'verif.restricted@sevanest.example.com',
        role: 'VERIFICATION_EXECUTIVE',
        permissions: [PERMISSIONS.VERIFICATION_REVIEW],
      }
    );
    expect(fallbackResult.url).toBe(`/verification?workerId=${workerId}`);
  });

  it('resolves WORKER_REGISTERED userId -> /workers?workerId=<workerId> for Operations Admin and scans page 2 when needed', async () => {
    const userId = 'user-page-2';
    const workerId = 'worker-page-2';

    const getSpy = vi.spyOn(httpClient, 'get').mockImplementation(async (url: string, cfg) => {
      const page = (cfg?.params as { page?: number } | undefined)?.page;
      if (url === '/admin/workers' && page === 1) {
        return {
          data: {
            data: [{ id: 'other-worker', userId: 'other-user' }],
            meta: { page: 1, limit: 100, total: 117, totalPages: 2 },
          },
        } as never;
      }
      if (url === '/admin/workers' && page === 2) {
        return {
          data: {
            data: [{ id: workerId, userId, name: 'Page 2 Worker' }],
            meta: { page: 2, limit: 100, total: 117, totalPages: 2 },
          },
        } as never;
      }
      throw make404Error();
    });

    const result = await resolveNotificationNavigation(
      { event: 'WORKER_REGISTERED', route: { type: 'worker', id: userId } },
      {
        id: 'ops-1',
        name: 'Operations Admin',
        email: 'operations.manager@sevanest.example.com',
        role: 'OPERATIONS_ADMIN',
        permissions: [PERMISSIONS.WORKER_VIEW, 'alert.view'],
      }
    );

    expect(result.url).toBe(`/workers?workerId=${workerId}`);
    expect(getSpy).toHaveBeenCalledTimes(2);
  });

  it('routes WORKER_APPLICATION_SUBMITTED, VERIFICATION_APPROVED, and DOCUMENTS_SUBMITTED directly when workerId exists', async () => {
    const workerId = '01a22c00-0f9d-7256-aff3-8bea2e161971';
    const veUser = {
      id: 've-1',
      name: 'Verification Executive',
      email: 'verification.executive@sevanest.example.com',
      role: 'VERIFICATION_EXECUTIVE' as const,
      permissions: [PERMISSIONS.VERIFICATION_REVIEW, PERMISSIONS.WORKER_VIEW],
    };

    vi.spyOn(httpClient, 'get').mockResolvedValue({
      data: { id: workerId, name: 'Kabir', onboardingStatus: 'SUBMITTED' },
    } as never);

    for (const item of [
      { event: 'WORKER_APPLICATION_SUBMITTED', route: { type: 'worker' as const, id: workerId } },
      { event: 'VERIFICATION_APPROVED', route: { type: 'verification' as const, id: workerId } },
      { event: 'DOCUMENTS_SUBMITTED', route: { type: 'verification' as const, id: workerId } },
    ]) {
      const res = await resolveNotificationNavigation(item, veUser);
      expect(res.url).toBe(`/verification?workerId=${workerId}`);
    }
  });

  it('resolves CUSTOMER_REGISTERED userId -> canonical customerId for Operations Admin', async () => {
    const userId = '01a22fd0-292a-7103-81e0-1ed37c25826a';
    const customerId = '01a22fd0-655f-76da-9787-aa48caa98703';

    vi.spyOn(httpClient, 'get').mockResolvedValueOnce({
      data: {
        data: [{ id: customerId, userId, name: 'varshini' }],
        meta: { page: 1, limit: 100, total: 1, totalPages: 1 },
      },
    } as never);

    const res = await resolveNotificationNavigation(
      { event: 'CUSTOMER_REGISTERED', route: { type: 'customer', id: userId } },
      {
        id: 'ops-1',
        name: 'Operations Admin',
        email: 'operations.manager@sevanest.example.com',
        role: 'OPERATIONS_ADMIN',
        permissions: [PERMISSIONS.CUSTOMER_VIEW, 'alert.view'],
      }
    );

    expect(res.url).toBe(`/customers?customerId=${customerId}`);
  });

  it('handles missing, empty, or check-prefixed IDs cleanly without navigating to a broken route', async () => {
    const veUser = {
      id: 've-1',
      name: 'Verification Executive',
      email: 'verification.executive@sevanest.example.com',
      role: 'VERIFICATION_EXECUTIVE' as const,
      permissions: [PERMISSIONS.VERIFICATION_REVIEW],
    };

    const noRoute = await resolveNotificationNavigation({ event: 'RECHECK_DUE', route: null }, veUser);
    expect(noRoute.url).toBeNull();
    expect(noRoute.reason).toBe('NO_ROUTE');

    const emptyId = await resolveNotificationNavigation(
      { event: 'WORKER_REGISTERED', route: { type: 'worker', id: '   ' } },
      veUser
    );
    expect(emptyId.url).toBeNull();
    expect(emptyId.reason).toBe('INVALID_ID');

    const checkId = await resolveNotificationNavigation(
      { event: 'DOCUMENTS_SUBMITTED', route: { type: 'verification', id: 'chk-abc' } },
      veUser
    );
    expect(checkId.url).toBeNull();
    expect(checkId.reason).toBe('INVALID_ID');
  });

  it('blocks navigation to entities inaccessible to the current role without weakening RBAC', async () => {
    const getSpy = vi.spyOn(httpClient, 'get');

    const veUser = {
      id: 've-1',
      name: 'Verification Executive',
      email: 'verification.executive@sevanest.example.com',
      role: 'VERIFICATION_EXECUTIVE' as const,
      permissions: [PERMISSIONS.VERIFICATION_REVIEW, PERMISSIONS.WORKER_VIEW],
    };

    const customerRes = await resolveNotificationNavigation(
      { event: 'CUSTOMER_REGISTERED', route: { type: 'customer', id: 'cust-123' } },
      veUser
    );
    expect(customerRes.url).toBeNull();
    expect(customerRes.reason).toBe('UNAUTHORIZED');

    const supportUser = {
      id: 'se-1',
      name: 'Support Executive',
      email: 'support.executive@sevanest.example.com',
      role: 'SUPPORT_EXECUTIVE' as const,
      permissions: [PERMISSIONS.SUPPORT_VIEW, PERMISSIONS.CUSTOMER_VIEW],
    };

    const verifRes = await resolveNotificationNavigation(
      { event: 'DOCUMENTS_SUBMITTED', route: { type: 'verification', id: 'worker-123' } },
      supportUser
    );
    expect(verifRes.url).toBeNull();
    expect(verifRes.reason).toBe('UNAUTHORIZED');
    expect(getSpy).not.toHaveBeenCalled();
  });

  it('NotificationBell marks read, navigates to resolved workerId, and emits error toast if referenced worker is deleted', async () => {
    const userId = '01a22fe2-a95f-73d7-8dad-5f4c8a702a12';
    const workerId = '01a22fe2-accb-760d-9648-761d53c24923';
    const missingUserId = '99999999-9999-7999-8999-999999999999';

    useAuthStore.getState().setSession(
      {
        id: 've-1',
        name: 'Verification Executive',
        email: 'verification.executive@sevanest.example.com',
        role: 'VERIFICATION_EXECUTIVE',
        permissions: [PERMISSIONS.VERIFICATION_REVIEW, PERMISSIONS.WORKER_VIEW, 'alert.view'],
      },
      'token-ve'
    );

    const notifications: NotificationItem[] = [
      {
        id: 'notif-valid',
        event: 'WORKER_REGISTERED',
        title: 'New worker registration',
        body: 'Abdul joined.',
        category: 'WORKER',
        route: { type: 'worker', id: userId },
        readAt: null,
        createdAt: new Date().toISOString(),
        targetRoles: ['VERIFICATION_EXECUTIVE'],
      },
      {
        id: 'notif-deleted',
        event: 'WORKER_REGISTERED',
        title: 'New worker registration',
        body: 'Deleted user.',
        category: 'WORKER',
        route: { type: 'worker', id: missingUserId },
        readAt: null,
        createdAt: new Date().toISOString(),
        targetRoles: ['VERIFICATION_EXECUTIVE'],
      },
    ];

    vi.spyOn(notificationRepository, 'getUnreadCount').mockResolvedValue(2);
    vi.spyOn(notificationRepository, 'getNotifications').mockResolvedValue({
      items: notifications,
      total: 2,
      unreadCount: 2,
    });
    const markReadSpy = vi.spyOn(notificationRepository, 'markAsRead').mockResolvedValue(undefined);

    vi.spyOn(httpClient, 'get').mockImplementation(async (url: string) => {
      if (url === '/admin/workers') {
        return {
          data: {
            data: [{ id: workerId, userId, name: 'Abdul', onboardingStatus: 'DRAFT' }],
            meta: { page: 1, limit: 100, total: 1, totalPages: 1 },
          },
        } as never;
      }
      throw make404Error();
    });

    const toastEvents: Array<{ message: string; type: string }> = [];
    const onToast = (e: Event) => {
      toastEvents.push((e as CustomEvent<{ message: string; type: string }>).detail);
    };
    window.addEventListener('sevanest:toast', onToast);

    const qc = createTestQueryClient();
    render(
      <QueryClientProvider client={qc}>
        <MemoryRouter>
          <NotificationBell />
        </MemoryRouter>
      </QueryClientProvider>
    );

    fireEvent.click(await screen.findByTestId('notification-bell-button'));
    fireEvent.click(await screen.findByTestId('notification-item-notif-valid'));

    await waitFor(() => {
      expect(markReadSpy).toHaveBeenCalledWith('notif-valid');
      expect(mockNavigate).toHaveBeenCalledWith(`/workers?workerId=${workerId}`);
    });

    // Open again and click notification pointing to non-existent worker -> no silent redirect, emits error toast
    fireEvent.click(screen.getByTestId('notification-bell-button'));
    fireEvent.click(await screen.findByTestId('notification-item-notif-deleted'));

    await waitFor(() => {
      expect(markReadSpy).toHaveBeenCalledWith('notif-deleted');
      expect(toastEvents.length).toBe(1);
    });
    expect(toastEvents[0].type).toBe('error');
    expect(toastEvents[0].message).toMatch(/could not be found/i);
    // Must not navigate to the missing workerId
    expect(mockNavigate).toHaveBeenCalledTimes(1);

    window.removeEventListener('sevanest:toast', onToast);
  });

  it('RealVerificationRepository.getDossierById resolves direct userId URL fallback and prevents repeated 404 retries in modal', async () => {
    const userId = '01a22fe2-a95f-73d7-8dad-5f4c8a702a12';
    const workerId = '01a22fe2-accb-760d-9648-761d53c24923';

    const realVerif = new RealVerificationRepository();
    vi.spyOn(httpClient, 'get').mockImplementation(async (url: string) => {
      if (url === `/admin/workers/${userId}/verification` || url === `/admin/workers/${userId}`) {
        throw make404Error();
      }
      if (url === '/admin/workers') {
        return {
          data: {
            data: [{ id: workerId, userId, name: 'Abdul', onboardingStatus: 'DRAFT' }],
            meta: { page: 1, limit: 100, total: 1, totalPages: 1 },
          },
        } as never;
      }
      if (url === `/admin/workers/${workerId}/verification`) {
        return {
          data: {
            workerId,
            applicationReference: null,
            applicationStatus: 'DRAFT',
            level: 'NOT_STARTED',
            requiredChecks: ['IDENTITY'],
            checks: [{ checkType: 'IDENTITY', status: 'NOT_SUBMITTED', required: true, documents: [] }],
          },
        } as never;
      }
      if (url === `/admin/workers/${workerId}`) {
        return {
          data: {
            id: workerId,
            userId,
            name: 'Abdul',
            mobile: '+919767840461',
            onboardingStatus: 'DRAFT',
          },
        } as never;
      }
      throw make404Error();
    });

    const dossier = await realVerif.getDossierById(userId);
    expect(dossier).not.toBeNull();
    expect(dossier?.workerId).toBe(workerId);
    expect(dossier?.workerName).toBe('Abdul');

    // Now test genuine non-existent dossierId in WorkerVerificationReviewModal -> only 1 verification attempt (no 404 retry)
    const missingGetSpy = vi.spyOn(httpClient, 'get').mockRejectedValue(make404Error());
    vi.spyOn(verificationRepository, 'getDossierById').mockImplementation((id) => realVerif.getDossierById(id));
    const retryingClient = new QueryClient({
      defaultOptions: {
        queries: { retry: 2, retryDelay: 10, gcTime: 0 },
      },
    });
    render(
      <QueryClientProvider client={retryingClient}>
        <MemoryRouter initialEntries={['/verification?workerId=missing-worker-id']}>
          <Routes>
            <Route
              path="/verification"
              element={
                <WorkerVerificationReviewModal
                  dossierId="missing-worker-id"
                  onClose={() => {}}
                />
              }
            />
          </Routes>
        </MemoryRouter>
      </QueryClientProvider>
    );

    expect(await screen.findByText('Unable to Retrieve Worker Application')).toBeInTheDocument();
    const verifCalls = missingGetSpy.mock.calls.filter(([u]) => String(u).includes('/missing-worker-id/verification'));
    expect(verifCalls.length).toBe(1);
  });
});
