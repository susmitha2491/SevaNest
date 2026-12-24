import React from 'react';
import { describe, it, expect, beforeEach, vi } from 'vitest';
import { render, screen, waitFor } from '@testing-library/react';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { MemoryRouter, Routes, Route } from 'react-router-dom';
import { ProtectedRoute } from '../app/router/ProtectedRoute';
import { AppShell } from '../layouts/AppShell';
import { BookingsListPage } from '../features/bookings/presentation/BookingsListPage';
import { PaymentsListPage } from '../features/payments/presentation/PaymentsListPage';
import { SupportTicketsPage } from '../features/support/presentation/SupportTicketsPage';
import { RatingsReviewsPage } from '../features/ratings/presentation/RatingsReviewsPage';
import { bookingRepository } from '../features/bookings/data/bookingRepository';
import { paymentRepository } from '../features/payments/data/paymentRepository';
import { supportRepository } from '../features/support/data/supportRepository';
import { ratingRepository } from '../features/ratings/data/ratingRepository';
import { httpClient } from '../core/api/httpClient';
import { useAuthStore } from '../core/auth/authStore';
import {
  PERMISSIONS,
  hasExactPermission,
  isSuperAdminOnlyPermission,
  mapLegacyPermissionToCanonical,
} from '../core/rbac/permissions';
import {
  getRequiredPermissionForRoute,
  isRouteAccessibleForUser,
} from '../core/rbac/navigationRegistry';
import type { AdminUser } from '../core/auth/authTypes';

const SUPPORT_EXEC_USER: AdminUser = {
  id: 'sup-exec-1',
  name: 'Support Executive',
  email: 'support.exec@sevanest.example.com',
  role: 'SUPPORT_EXECUTIVE',
  permissions: [
    'booking.view',
    'customer.view',
    'rating.view',
    'support.manage',
    'support.view',
    'user.view',
    'worker.view',
  ],
};

const VERIFICATION_EXEC_USER: AdminUser = {
  id: 'verif-exec-1',
  name: 'Verification Executive',
  email: 'verification.exec@sevanest.example.com',
  role: 'VERIFICATION_EXECUTIVE',
  permissions: [
    'alert.view',
    'verification.decide',
    'verification.document.view',
    'verification.review',
    'worker.view',
  ],
};

const OPS_ADMIN_ACTUAL_USER: AdminUser = {
  id: 'ops-admin-1',
  name: 'Operations Admin',
  email: 'ops.admin@sevanest.example.com',
  role: 'OPERATIONS_ADMIN',
  permissions: [
    'alert.manage',
    'alert.view',
    'area.manage',
    'attendance.manage',
    'attendance.view',
    'booking.manage',
    'booking.view',
    'category.manage',
    'customer.manage',
    'customer.view',
    'matching.run',
    'notification.manage',
    'payment.view',
    'rating.moderate',
    'rating.view',
    'replacement.manage',
    'replacement.view',
    'report.view',
    'support.view',
    'user.view',
    'verification.reassign',
    'verification.signoff',
    'worker.activate',
    'worker.manage',
    'worker.view',
  ],
};

const SUPER_ADMIN_USER: AdminUser = {
  id: 'super-admin-1',
  name: 'Super Admin',
  email: 'super.admin@sevanest.example.com',
  role: 'SUPER_ADMIN',
  permissions: ['*'],
};

function renderRoute(element: React.ReactElement, initialRoute: string) {
  const queryClient = new QueryClient({
    defaultOptions: {
      queries: { retry: false, gcTime: 0 },
    },
  });

  return render(
    <QueryClientProvider client={queryClient}>
      <MemoryRouter initialEntries={[initialRoute]}>{element}</MemoryRouter>
    </QueryClientProvider>
  );
}

describe('RBAC v2 Remediation — Replacements Route, Ops Presentation & Rating Tags', () => {
  beforeEach(() => {
    vi.restoreAllMocks();
    useAuthStore.getState().clearSession();
    vi.spyOn(bookingRepository, 'getBookings').mockResolvedValue({
      items: [],
      totalCount: 0,
      page: 1,
      pageSize: 10,
      totalPages: 1,
    });
  });

  describe('DEF-002: /replacements route authorization', () => {
    it('maps /replacements strictly to replacement.view', () => {
      expect(getRequiredPermissionForRoute('/replacements')).toBe(PERMISSIONS.REPLACEMENT_VIEW);
      expect(isRouteAccessibleForUser('/replacements', SUPPORT_EXEC_USER)).toBe(false);
      expect(isRouteAccessibleForUser('/replacements', VERIFICATION_EXEC_USER)).toBe(false);
      expect(isRouteAccessibleForUser('/replacements', OPS_ADMIN_ACTUAL_USER)).toBe(true);
      expect(isRouteAccessibleForUser('/replacements', SUPER_ADMIN_USER)).toBe(true);
    });

    it('blocks Support Executive from direct URL /replacements without calling replacement API', async () => {
      const httpGetSpy = vi.spyOn(httpClient, 'get');
      useAuthStore.getState().setSession(SUPPORT_EXEC_USER, 'token-sup');

      renderRoute(
        <Routes>
          <Route
            path="/replacements"
            element={
              <ProtectedRoute permission={PERMISSIONS.REPLACEMENT_VIEW}>
                <BookingsListPage defaultStatus="REPLACEMENT_REQUESTED" />
              </ProtectedRoute>
            }
          />
        </Routes>,
        '/replacements'
      );

      expect(await screen.findByRole('heading', { name: /Access Restricted/i })).toBeInTheDocument();
      expect(screen.getByText(/Required permission: replacement\.view/i)).toBeInTheDocument();
      expect(screen.queryByText('Replacement Management')).not.toBeInTheDocument();
      expect(httpGetSpy).not.toHaveBeenCalledWith(
        expect.stringContaining('/admin/replacement-requests'),
        expect.anything()
      );
    });

    it('blocks Verification Executive from direct URL /replacements', async () => {
      useAuthStore.getState().setSession(VERIFICATION_EXEC_USER, 'token-verif');

      renderRoute(
        <Routes>
          <Route
            path="/replacements"
            element={
              <ProtectedRoute permission={PERMISSIONS.REPLACEMENT_VIEW}>
                <BookingsListPage defaultStatus="REPLACEMENT_REQUESTED" />
              </ProtectedRoute>
            }
          />
        </Routes>,
        '/replacements'
      );

      expect(await screen.findByRole('heading', { name: /Access Restricted/i })).toBeInTheDocument();
      expect(screen.getByText(/Required permission: replacement\.view/i)).toBeInTheDocument();
    });

    it('allows Operations Admin with replacement.view to access /replacements', async () => {
      useAuthStore.getState().setSession(OPS_ADMIN_ACTUAL_USER, 'token-ops');

      renderRoute(
        <Routes>
          <Route
            path="/replacements"
            element={
              <ProtectedRoute permission={PERMISSIONS.REPLACEMENT_VIEW}>
                <BookingsListPage defaultStatus="REPLACEMENT_REQUESTED" />
              </ProtectedRoute>
            }
          />
        </Routes>,
        '/replacements'
      );

      expect(await screen.findByText('Replacement Management')).toBeInTheDocument();
    });

    it('allows Super Admin to access /replacements', async () => {
      useAuthStore.getState().setSession(SUPER_ADMIN_USER, 'token-super');

      renderRoute(
        <Routes>
          <Route
            path="/replacements"
            element={
              <ProtectedRoute permission={PERMISSIONS.REPLACEMENT_VIEW}>
                <BookingsListPage defaultStatus="REPLACEMENT_REQUESTED" />
              </ProtectedRoute>
            }
          />
        </Routes>,
        '/replacements'
      );

      expect(await screen.findByText('Replacement Management')).toBeInTheDocument();
    });

    it('hides Replacements option on BookingsListPage without replacement.view and shows it with replacement.view', async () => {
      useAuthStore.getState().setSession(SUPPORT_EXEC_USER, 'token-sup');
      const { unmount } = renderRoute(<BookingsListPage />, '/bookings');

      const supportStatusSelect = await screen.findByTestId('bookings-status-filter');
      const supportOptions = Array.from(supportStatusSelect.querySelectorAll('option')).map((o) => o.value);
      expect(supportOptions).not.toContain('REPLACEMENT_REQUESTED');
      unmount();

      useAuthStore.getState().setSession(OPS_ADMIN_ACTUAL_USER, 'token-ops');
      renderRoute(<BookingsListPage />, '/bookings');

      const opsStatusSelect = await screen.findByTestId('bookings-status-filter');
      const opsOptions = Array.from(opsStatusSelect.querySelectorAll('option')).map((o) => o.value);
      expect(opsOptions).toContain('REPLACEMENT_REQUESTED');
    });

    it('blocks BookingsListPage directly rendered with defaultStatus=REPLACEMENT_REQUESTED without replacement.view', async () => {
      useAuthStore.getState().setSession(SUPPORT_EXEC_USER, 'token-sup');
      renderRoute(<BookingsListPage defaultStatus="REPLACEMENT_REQUESTED" />, '/replacements');

      expect(await screen.findByRole('heading', { name: /Access Restricted/i })).toBeInTheDocument();
      expect(screen.getByText(/Required permission: replacement\.view/i)).toBeInTheDocument();
    });
  });

  describe('Task 2: Sidebar visibility & Operations Admin view-only presentation', () => {
    it('shows view-only Payments and Support labels for Operations Admin lacking manage permissions', () => {
      useAuthStore.getState().setSession(OPS_ADMIN_ACTUAL_USER, 'token-ops');
      renderRoute(<AppShell />, '/dashboard');

      expect(screen.getByText('Payments')).toBeInTheDocument();
      expect(screen.queryByText('Payments Management')).not.toBeInTheDocument();
      expect(screen.getByText('Support')).toBeInTheDocument();
      expect(screen.queryByText('Support Management')).not.toBeInTheDocument();
      expect(screen.queryByRole('link', { name: /Replacement Management/i })).not.toBeInTheDocument();
    });

    it('shows Management labels for Operations Admin when backend grants manage permissions', () => {
      useAuthStore.getState().setSession(
        {
          ...OPS_ADMIN_ACTUAL_USER,
          permissions: [
            ...OPS_ADMIN_ACTUAL_USER.permissions,
            PERMISSIONS.PAYMENT_MANAGE,
            PERMISSIONS.SUPPORT_MANAGE,
          ],
        },
        'token-ops-manage'
      );
      renderRoute(<AppShell />, '/dashboard');

      expect(screen.getByText('Payments Management')).toBeInTheDocument();
      expect(screen.getByText('Support Management')).toBeInTheDocument();
    });

    it('keeps sidebar scoped for Support Executive and Verification Executive', () => {
      useAuthStore.getState().setSession(SUPPORT_EXEC_USER, 'token-sup');
      const { unmount } = renderRoute(<AppShell />, '/dashboard');
      expect(screen.getByText('Support')).toBeInTheDocument();
      expect(screen.queryByText('Payments')).not.toBeInTheDocument();
      expect(screen.queryByText('Configuration')).not.toBeInTheDocument();
      expect(screen.queryByRole('link', { name: /Replacement/i })).not.toBeInTheDocument();
      unmount();

      useAuthStore.getState().setSession(VERIFICATION_EXEC_USER, 'token-verif');
      renderRoute(<AppShell />, '/dashboard');
      expect(screen.getByText('Verification')).toBeInTheDocument();
      expect(screen.queryByText('Booking Management')).not.toBeInTheDocument();
      expect(screen.queryByText('Payments')).not.toBeInTheDocument();
      expect(screen.queryByText('Support')).not.toBeInTheDocument();
    });

    it('displays View-Only indicator on PaymentsListPage for Operations Admin without manage/refund permissions', async () => {
      vi.spyOn(paymentRepository, 'getTransactions').mockResolvedValue({
        items: [],
        totalCount: 0,
        page: 1,
        pageSize: 10,
        totalPages: 1,
        totalGrossCollectionsINR: 0,
      });
      useAuthStore.getState().setSession(OPS_ADMIN_ACTUAL_USER, 'token-ops');
      renderRoute(<PaymentsListPage />, '/payments');

      expect(await screen.findByText('Financial Transactions')).toBeInTheDocument();
      expect(screen.getByText('View-Only')).toBeInTheDocument();
      expect(screen.getByText(/read-only ledger inspection/i)).toBeInTheDocument();
      expect(screen.queryByRole('button', { name: /Export CSV/i })).not.toBeInTheDocument();
    });

    it('displays View-Only indicator on SupportTicketsPage for Operations Admin without support.manage', async () => {
      vi.spyOn(supportRepository, 'getTickets').mockResolvedValue({
        items: [],
        totalCount: 0,
        page: 1,
        pageSize: 10,
        totalPages: 1,
        slaAtRiskCount: 0,
        unassignedCount: 0,
        escalatedCount: 0,
        resolvedTodayCount: 0,
      });
      useAuthStore.getState().setSession(OPS_ADMIN_ACTUAL_USER, 'token-ops');
      renderRoute(<SupportTicketsPage />, '/support');

      expect(await screen.findByText('Support Grievance & SLA Queue')).toBeInTheDocument();
      expect(screen.getByText('View-Only')).toBeInTheDocument();
    });
  });

  describe('Task 3 / OBS-001: /admin/rating-tags request gating', () => {
    beforeEach(() => {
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
    });

    it('does not call getRatingTags for Operations Admin or Support Executive lacking config.manage', async () => {
      const tagsSpy = vi
        .spyOn(ratingRepository as Required<typeof ratingRepository>, 'getRatingTags')
        .mockResolvedValue({});

      useAuthStore.getState().setSession(OPS_ADMIN_ACTUAL_USER, 'token-ops');
      const { unmount } = renderRoute(<RatingsReviewsPage />, '/ratings');
      await waitFor(() => expect(ratingRepository.getRatings).toHaveBeenCalledTimes(1));
      expect(tagsSpy).not.toHaveBeenCalled();
      unmount();

      useAuthStore.getState().setSession(SUPPORT_EXEC_USER, 'token-sup');
      renderRoute(<RatingsReviewsPage />, '/ratings');
      await waitFor(() => expect(ratingRepository.getRatings).toHaveBeenCalledTimes(2));
      expect(tagsSpy).not.toHaveBeenCalled();
    });

    it('calls getRatingTags for Super Admin with wildcard permissions', async () => {
      const tagsSpy = vi
        .spyOn(ratingRepository as Required<typeof ratingRepository>, 'getRatingTags')
        .mockResolvedValue({
          PUNCTUAL: 'Punctual',
        });

      useAuthStore.getState().setSession(SUPER_ADMIN_USER, 'token-super');
      renderRoute(<RatingsReviewsPage />, '/ratings');
      await waitFor(() => expect(tagsSpy).toHaveBeenCalledTimes(1));
    });
  });

  describe('Phase 4: Secondary API gating, permission aliases & emergency contact routes', () => {
    it('prevents dashboard.view/support.view aliases from granting exact alert.view access to /alerts', () => {
      expect(hasExactPermission(['support.view', 'support.manage'], PERMISSIONS.ALERT_VIEW)).toBe(false);
      expect(isRouteAccessibleForUser('/alerts', SUPPORT_EXEC_USER)).toBe(false);
      expect(isRouteAccessibleForUser('/alerts', OPS_ADMIN_ACTUAL_USER)).toBe(true);
      expect(isRouteAccessibleForUser('/alerts', VERIFICATION_EXEC_USER)).toBe(true);
    });

    it('aligns /emergency-contact-requests and /support/emergency-contact-requests route checks', () => {
      const supportWithUpdate: AdminUser = {
        ...SUPPORT_EXEC_USER,
        permissions: [...SUPPORT_EXEC_USER.permissions, PERMISSIONS.WORKER_EMERGENCY_CONTACT_UPDATE],
      };

      expect(isRouteAccessibleForUser('/support/emergency-contact-requests', supportWithUpdate)).toBe(true);
      expect(isRouteAccessibleForUser('/emergency-contact-requests', supportWithUpdate)).toBe(true);
      expect(isRouteAccessibleForUser('/emergency-contact-requests', OPS_ADMIN_ACTUAL_USER)).toBe(false);
      expect(isRouteAccessibleForUser('/emergency-contact-requests', VERIFICATION_EXEC_USER)).toBe(false);
      expect(isRouteAccessibleForUser('/emergency-contact-requests', SUPER_ADMIN_USER)).toBe(true);
      expect(
        isRouteAccessibleForUser('/emergency-contact-requests', {
          ...SUPPORT_EXEC_USER,
          permissions: [PERMISSIONS.WORKER_EMERGENCY_CONTACT_UPDATE],
        })
      ).toBe(false);
    });

    it('skips unauthorized secondary API calls in getBookingHistory', async () => {
      const { RealBookingRepository } = await import('../features/bookings/data/bookingRepository');
      const repo = new RealBookingRepository();
      const getSpy = vi.spyOn(httpClient, 'get').mockResolvedValue({ data: { data: [] } });

      // Support Executive lacks replacement.view, payment.view, audit.view
      useAuthStore.getState().setSession(SUPPORT_EXEC_USER, 'token-sup');
      await repo.getBookingHistory('bk-rbac-1');
      const supUrls = getSpy.mock.calls.map(([u]) => String(u));
      expect(supUrls.some((u) => u.includes('/replacement-chain'))).toBe(false);
      expect(supUrls.some((u) => u.includes('/admin/payments'))).toBe(false);
      expect(supUrls.some((u) => u.includes('/admin/audit-logs'))).toBe(false);

      // Operations Admin has replacement.view & payment.view, lacks audit.view
      getSpy.mockClear();
      useAuthStore.getState().setSession(OPS_ADMIN_ACTUAL_USER, 'token-ops');
      await repo.getBookingHistory('bk-rbac-2');
      const opsUrls = getSpy.mock.calls.map(([u]) => String(u));
      expect(opsUrls.some((u) => u.includes('/replacement-chain'))).toBe(true);
      expect(opsUrls.some((u) => u.includes('/admin/payments'))).toBe(true);
      expect(opsUrls.some((u) => u.includes('/admin/audit-logs'))).toBe(false);

      // Super Admin calls all three
      getSpy.mockClear();
      useAuthStore.getState().setSession(SUPER_ADMIN_USER, 'token-super');
      await repo.getBookingHistory('bk-rbac-3');
      const superUrls = getSpy.mock.calls.map(([u]) => String(u));
      expect(superUrls.some((u) => u.includes('/replacement-chain'))).toBe(true);
      expect(superUrls.some((u) => u.includes('/admin/payments'))).toBe(true);
      expect(superUrls.some((u) => u.includes('/admin/audit-logs'))).toBe(true);
    });

    it('aligns emergency contact override permission with backend worker.emergency_contact.override', async () => {
      expect(PERMISSIONS.WORKER_EMERGENCY_CONTACT_OVERRIDE).toBe('worker.emergency_contact.override');
      expect(PERMISSIONS.EMERGENCY_CONTACT_REQUEST_OVERRIDE).toBe('worker.emergency_contact.override');
      expect(isSuperAdminOnlyPermission('worker.emergency_contact.override')).toBe(true);
      expect(mapLegacyPermissionToCanonical('emergency_contact_request.override')).toBe(
        'worker.emergency_contact.override'
      );

      const { RealEmergencyContactRequestRepository } = await import(
        '../features/support/data/emergencyContactRequestRepository'
      );
      const repo = new RealEmergencyContactRequestRepository();
      const postSpy = vi.spyOn(httpClient, 'post').mockResolvedValue({
        data: {
          id: 'ec-req-1',
          workerId: 'w-1',
          status: 'APPROVED',
          requestedContact: { name: 'Asha', relation: 'Sister', phone: '9876543210' },
          createdAt: '2026-12-24T00:00:00.000Z',
          updatedAt: '2026-12-24T00:00:00.000Z',
        },
      });

      // Non-Super-Admin without worker.emergency_contact.override is forbidden before hitting network
      useAuthStore.getState().setSession(OPS_ADMIN_ACTUAL_USER, 'token-ops');
      await expect(
        repo.overrideRequest('ec-req-1', 'APPROVED', 'Valid executive override rationale')
      ).rejects.toThrow(/Only Super Administrators/i);
      expect(postSpy).not.toHaveBeenCalled();

      // User holding canonical backend permission worker.emergency_contact.override is authorized
      useAuthStore.getState().setSession(
        {
          ...OPS_ADMIN_ACTUAL_USER,
          permissions: [...OPS_ADMIN_ACTUAL_USER.permissions, 'worker.emergency_contact.override'],
        },
        'token-override'
      );
      await repo.overrideRequest('ec-req-1', 'APPROVED', 'Valid executive override rationale');
      expect(postSpy).toHaveBeenCalledWith(
        '/admin/emergency-contact-requests/ec-req-1/override',
        expect.anything(),
        expect.anything()
      );
    });
  });
});
