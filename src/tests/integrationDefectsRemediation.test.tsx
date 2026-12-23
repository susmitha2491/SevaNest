import { describe, it, expect, beforeEach, vi } from 'vitest';
import { render, screen, waitFor } from '@testing-library/react';
import { RouterProvider, createMemoryRouter } from 'react-router-dom';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { routes } from '../app/router/routes';
import { useAuthStore } from '../core/auth/authStore';
import { env, isQuickLoginEnabled } from '../core/config/env';
import { QUICK_LOGIN_ROLES } from '../features/auth/presentation/quickLoginRoles';
import { hasExactPermission, PERMISSIONS } from '../core/rbac/permissions';
import { isRouteAccessibleForUser } from '../core/rbac/navigationRegistry';
import { ratingRepository } from '../features/ratings/data/ratingRepository';
import { workerRepository } from '../features/workers/data/workerRepository';
import { dashboardRepository } from '../features/dashboard/data/dashboardRepository';
import { RealBookingRepository } from '../features/bookings/data/bookingRepository';
import { RealPaymentRepository } from '../features/payments/data/paymentRepository';
import { httpClient } from '../core/api/httpClient';
import { mapHttpErrorToDomainError } from '../core/errors/errorMapper';
import { ValidationError } from '../core/errors/DomainError';
import { OperationalAlertsDrawer } from '../features/dashboard/presentation/OperationalAlertsDrawer';
import { OperationalAlertsPage } from '../features/dashboard/presentation/OperationalAlertsPage';
import { RatingsReviewsPage } from '../features/ratings/presentation/RatingsReviewsPage';
import { BookingsListPage } from '../features/bookings/presentation/BookingsListPage';
import { MemoryRouter } from 'react-router-dom';

const SUP_PERMS = [
  'booking.view',
  'customer.view',
  'rating.view',
  'support.manage',
  'support.view',
  'worker.view',
];

const OPS_PERMS = [
  'alert.view',
  'alert.manage',
  'booking.view',
  'booking.manage',
  'customer.view',
  'rating.view',
  'replacement.view',
  'replacement.manage',
  'worker.view',
  'worker.manage',
  'support.view',
  'support.manage',
];

function createTestQueryClient() {
  return new QueryClient({
    defaultOptions: { queries: { retry: false, gcTime: 0 }, mutations: { retry: false } },
  });
}

describe('Quick Login Security Hardening (DEF-001)', () => {
  beforeEach(() => {
    useAuthStore.getState().clearSession();
    vi.restoreAllMocks();
  });

  it('disables Quick Login by default when VITE_ENABLE_QUICK_LOGIN is unset', () => {
    expect(env.VITE_ENABLE_QUICK_LOGIN).toBe(false);
    expect(isQuickLoginEnabled()).toBe(false);
  });

  it('contains zero password or email fields in QUICK_LOGIN_ROLES', () => {
    for (const role of QUICK_LOGIN_ROLES) {
      expect('password' in role).toBe(false);
      expect('email' in role).toBe(false);
      expect(JSON.stringify(role)).not.toMatch(/@/);
    }
  });

  it('does not render Quick Login panel or staff credentials on /auth/login', async () => {
    const router = createMemoryRouter(routes, { initialEntries: ['/auth/login'] });
    render(
      <QueryClientProvider client={createTestQueryClient()}>
        <RouterProvider router={router} />
      </QueryClientProvider>
    );

    expect(await screen.findByText('Staff Sign In')).toBeInTheDocument();
    expect(screen.queryByText(/Quick Login/i)).not.toBeInTheDocument();
    expect(screen.queryByTestId(/quick-login-card-/i)).not.toBeInTheDocument();
  });
});

describe('Unauthorized Secondary API Requests Guard (DEF-002)', () => {
  beforeEach(() => {
    useAuthStore.getState().clearSession();
    vi.restoreAllMocks();
  });

  it('hasExactPermission does NOT grant alert.view from support.view or support.manage', () => {
    expect(hasExactPermission(SUP_PERMS, PERMISSIONS.ALERT_VIEW)).toBe(false);
    expect(hasExactPermission(OPS_PERMS, PERMISSIONS.ALERT_VIEW)).toBe(true);
    expect(hasExactPermission(['*'], PERMISSIONS.ALERT_VIEW)).toBe(true);
  });

  it('blocks /alerts route for Support Executive while allowing Operations Admin', () => {
    expect(
      isRouteAccessibleForUser('/alerts', {
        id: 'sup-1',
        name: 'Support Exec',
        email: 'sup@test.local',
        role: 'SUPPORT_EXECUTIVE',
        permissions: SUP_PERMS,
      })
    ).toBe(false);

    expect(
      isRouteAccessibleForUser('/alerts', {
        id: 'ops-1',
        name: 'Ops Admin',
        email: 'ops@test.local',
        role: 'OPERATIONS_ADMIN',
        permissions: OPS_PERMS,
      })
    ).toBe(true);
  });

  it('OperationalAlertsPage and Drawer do NOT query /admin/alerts for Support Executive', async () => {
    const alertsSpy = vi.spyOn(dashboardRepository as Required<typeof dashboardRepository>, 'getOperationalAlerts').mockResolvedValue({
      items: [],
      total: 0,
      page: 1,
      limit: 15,
      totalPages: 1,
    });

    useAuthStore.getState().setSession(
      {
        id: 'sup-1',
        name: 'Support Exec',
        email: 'sup@test.local',
        role: 'SUPPORT_EXECUTIVE',
        permissions: SUP_PERMS,
      },
      'tok'
    );

    render(
      <QueryClientProvider client={createTestQueryClient()}>
        <MemoryRouter>
          <OperationalAlertsPage />
          <OperationalAlertsDrawer isOpen={true} onClose={vi.fn()} />
        </MemoryRouter>
      </QueryClientProvider>
    );

    expect(await screen.findByText('Access Restricted')).toBeInTheDocument();
    expect(alertsSpy).not.toHaveBeenCalled();
  });

  it('RatingsReviewsPage does NOT call getRatingTags for Operations Admin or Support Executive, but calls it for Super Admin', async () => {
    vi.spyOn(ratingRepository, 'getRatings').mockResolvedValue({
      items: [],
      total: 0,
      page: 1,
      limit: 10,
      totalPages: 1,
      overview: {
        total: 0,
        visible: 0,
        hidden: 0,
        averageScore: null,
        isCompleteDataset: true,
        distribution: [],
      },
    });
    const tagsSpy = vi.spyOn(ratingRepository as Required<typeof ratingRepository>, 'getRatingTags').mockResolvedValue({ PUNCTUAL: 'Punctual' });

    for (const [role, perms] of [
      ['OPERATIONS_ADMIN', OPS_PERMS],
      ['SUPPORT_EXECUTIVE', SUP_PERMS],
    ] as const) {
      tagsSpy.mockClear();
      useAuthStore.getState().setSession(
        { id: role, name: role, email: 'staff@test.local', role, permissions: [...perms] },
        'tok'
      );
      const { unmount } = render(
        <QueryClientProvider client={createTestQueryClient()}>
          <MemoryRouter>
            <RatingsReviewsPage />
          </MemoryRouter>
        </QueryClientProvider>
      );
      await waitFor(() => expect(ratingRepository.getRatings).toHaveBeenCalled());
      expect(tagsSpy).not.toHaveBeenCalled();
      unmount();
    }

    tagsSpy.mockClear();
    useAuthStore.getState().setSession(
      { id: 'adm', name: 'Super Admin', email: 'adm@test.local', role: 'SUPER_ADMIN', permissions: ['*'] },
      'tok'
    );
    render(
      <QueryClientProvider client={createTestQueryClient()}>
        <MemoryRouter>
          <RatingsReviewsPage />
        </MemoryRouter>
      </QueryClientProvider>
    );
    await waitFor(() => expect(tagsSpy).toHaveBeenCalledTimes(1));
  });

  it('BookingsListPage skips service-categories and service-areas lookups for Support Executive', async () => {
    const categoriesSpy = vi.spyOn(workerRepository as Required<typeof workerRepository>, 'getServiceCategoriesCatalog').mockResolvedValue([]);
    const areasSpy = vi.spyOn(workerRepository as Required<typeof workerRepository>, 'getServiceAreasCatalog').mockResolvedValue([]);

    useAuthStore.getState().setSession(
      {
        id: 'sup-1',
        name: 'Support Exec',
        email: 'sup@test.local',
        role: 'SUPPORT_EXECUTIVE',
        permissions: SUP_PERMS,
      },
      'tok'
    );

    const { unmount } = render(
      <QueryClientProvider client={createTestQueryClient()}>
        <MemoryRouter>
          <BookingsListPage />
        </MemoryRouter>
      </QueryClientProvider>
    );

    await waitFor(() => {
      expect(screen.getByText(/Booking & Service Management/i)).toBeInTheDocument();
    });
    expect(categoriesSpy).not.toHaveBeenCalled();
    expect(areasSpy).not.toHaveBeenCalled();
    unmount();

    useAuthStore.getState().setSession(
      {
        id: 'ops-1',
        name: 'Ops Admin',
        email: 'ops@test.local',
        role: 'OPERATIONS_ADMIN',
        permissions: OPS_PERMS,
      },
      'tok'
    );

    render(
      <QueryClientProvider client={createTestQueryClient()}>
        <MemoryRouter>
          <BookingsListPage />
        </MemoryRouter>
      </QueryClientProvider>
    );

    await waitFor(() => {
      expect(categoriesSpy).toHaveBeenCalled();
      expect(areasSpy).toHaveBeenCalled();
    });
  });

  it('RealBookingRepository skips /admin/service-areas and /admin/replacement-requests for Support Executive', async () => {
    const getSpy = vi.spyOn(httpClient, 'get').mockResolvedValue({ data: { data: [], meta: { total: 0 } } } as never);
    useAuthStore.getState().setSession(
      {
        id: 'sup-1',
        name: 'Support Exec',
        email: 'sup@test.local',
        role: 'SUPPORT_EXECUTIVE',
        permissions: SUP_PERMS,
      },
      'tok'
    );

    const repo = new RealBookingRepository();
    await repo.getBookings({ page: 1, pageSize: 10 });

    const requestedUrls = getSpy.mock.calls.map((c) => String(c[0]));
    expect(requestedUrls).not.toContain('/admin/service-areas');
    expect(requestedUrls).not.toContain('/admin/replacement-requests');

    getSpy.mockClear();
    await repo.getBookingById('bkg-123');
    const detailUrls = getSpy.mock.calls.map((c) => String(c[0]));
    expect(detailUrls).not.toContain('/admin/replacement-requests');
  });
});

describe('API Contract & Error Handling Verification (DEF-004, DEF-005)', () => {
  beforeEach(() => {
    vi.restoreAllMocks();
  });

  it('parses GET /admin/payment-recovery/summary counters object without array assumptions (DEF-004)', async () => {
    vi.spyOn(httpClient, 'get').mockResolvedValueOnce({
      data: {
        dueForCheck: 2,
        claimedNow: 1,
        waitingForCheck: 4,
        oldestDueSeconds: 120,
        openExceptions: 3,
        openExceptionsByKind: { REFUND_STUCK: 3 },
        unknownOrderEvents: 0,
      },
    } as never);

    const repo = new RealPaymentRepository();
    const summary = await repo.getPaymentRecoverySummary();
    expect(summary).toEqual({
      dueForCheck: 2,
      claimedNow: 1,
      waitingForCheck: 4,
      oldestDueSeconds: 120,
      openExceptions: 3,
      openExceptionsByKind: { REFUND_STUCK: 3 },
      unknownOrderEvents: 0,
    });
  });

  it('maps HTTP 422 business-rule responses cleanly to ValidationError with code and safe message (DEF-005)', () => {
    for (const [code, message] of [
      ['CURRENT_PASSWORD_INCORRECT', 'Current password is incorrect.'],
      ['REASON_REQUIRED', 'A reason is required to reveal emergency contact.'],
      ['SAFETY_USER_INVALID', 'Target user is invalid for safety block.'],
    ]) {
      const err = mapHttpErrorToDomainError({
        isAxiosError: true,
        response: {
          status: 422,
          data: { code, message },
        },
      });
      expect(err).toBeInstanceOf(ValidationError);
      expect(err.message).toBe(message);
      expect((err as ValidationError).errorCode).toBe(code);
    }
  });
});
