import React from 'react';
import { describe, it, expect, beforeEach, afterEach, vi } from 'vitest';
import { render, screen, waitFor } from '@testing-library/react';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { MemoryRouter } from 'react-router-dom';
import axios from 'axios';
import { httpClient } from '../core/api/httpClient';
import { useAuthStore } from '../core/auth/authStore';
import { PERMISSIONS } from '../core/rbac/permissions';
import { isQuickLoginEnabled } from '../core/config/env';
import { QUICK_LOGIN_ROLES } from '../features/auth/presentation/quickLoginRoles';
import { RatingsReviewsPage } from '../features/ratings/presentation/RatingsReviewsPage';
import { ratingRepository } from '../features/ratings/data/ratingRepository';
import { RealBookingRepository } from '../features/bookings/data/bookingRepository';
import { BookingDetailModal } from '../features/bookings/presentation/BookingDetailModal';
import {
  RealCustomerRepository,
  customerRepository,
  clearCustomerDetailAddressCache,
  clearCustomerBookingCountCache,
} from '../features/customers/data/customerRepository';
import { CustomersListPage } from '../features/customers/presentation/CustomersListPage';
import { workerRepository } from '../features/workers/data/workerRepository';
import { WorkersListPage } from '../features/workers/presentation/WorkersListPage';
import * as phoneDirectory from '../core/utils/phoneDirectory';
import { reportRepository } from '../features/reports/data/reportRepository';
import { BookingDetail } from '../features/bookings/domain/types';
import { NotFoundError, RateLimitExceededError } from '../core/errors/DomainError';

function renderWithQuery(ui: React.ReactElement, route = '/') {
  const queryClient = new QueryClient({
    defaultOptions: {
      queries: { retry: false, gcTime: 0 },
      mutations: { retry: false },
    },
  });
  return render(
    <QueryClientProvider client={queryClient}>
      <MemoryRouter initialEntries={[route]}>{ui}</MemoryRouter>
    </QueryClientProvider>
  );
}

describe('Smoke Testing Report Remediation', () => {
  beforeEach(() => {
    vi.restoreAllMocks();
    clearCustomerDetailAddressCache();
    clearCustomerBookingCountCache();
    phoneDirectory.clearPhoneDirectoryLookupCache();
    useAuthStore.getState().setSession(
      {
        id: 'super-smoke-1',
        name: 'Super Admin',
        email: 'super.smoke@sevanest.example.com',
        role: 'SUPER_ADMIN',
        permissions: ['*'],
      },
      'token-smoke-super'
    );
  });

  afterEach(() => {
    vi.restoreAllMocks();
  });

  describe('DEF-001: Quick Login stays disabled and credential-free', () => {
    it('disables Quick Login by default and exposes no email or password properties', () => {
      expect(isQuickLoginEnabled()).toBe(false);
      for (const role of QUICK_LOGIN_ROLES) {
        expect(Object.keys(role)).not.toContain('email');
        expect(Object.keys(role)).not.toContain('password');
      }
    });
  });

  describe('DEF-002: Rating-tags permission gating on /ratings', () => {
    it('does not invoke getRatingTags for Operations Admin or Support Executive holding only rating.view', async () => {
      vi.spyOn(ratingRepository, 'getRatings').mockResolvedValue({
        items: [],
        total: 0,
        page: 1,
        limit: 20,
        totalPages: 1,
        overview: { total: 0, visible: 0, hidden: 0, avgScore: 0 },
      } as never);
      const tagsSpy = vi
        .spyOn(ratingRepository as { getRatingTags: () => Promise<Record<string, string>> }, 'getRatingTags')
        .mockResolvedValue({});

      useAuthStore.getState().setSession(
        {
          id: 'ops-smoke-1',
          name: 'Ops Admin',
          email: 'ops.smoke@sevanest.example.com',
          role: 'OPERATIONS_ADMIN',
          permissions: [PERMISSIONS.RATING_VIEW, PERMISSIONS.RATING_MODERATE],
        },
        'token-smoke-ops'
      );

      const { unmount } = renderWithQuery(<RatingsReviewsPage />, '/ratings');
      await screen.findByText(/Ratings & Reviews/i);
      expect(tagsSpy).not.toHaveBeenCalled();
      unmount();

      useAuthStore.getState().setSession(
        {
          id: 'sup-smoke-1',
          name: 'Support Exec',
          email: 'sup.smoke@sevanest.example.com',
          role: 'SUPPORT_EXECUTIVE',
          permissions: [PERMISSIONS.RATING_VIEW],
        },
        'token-smoke-sup'
      );

      renderWithQuery(<RatingsReviewsPage />, '/ratings');
      await screen.findByText(/Ratings & Reviews/i);
      expect(tagsSpy).not.toHaveBeenCalled();
    });

    it('invokes getRatingTags for Super Admin holding config.manage', async () => {
      vi.spyOn(ratingRepository, 'getRatings').mockResolvedValue({
        items: [],
        total: 0,
        page: 1,
        limit: 20,
        totalPages: 1,
        overview: { total: 0, visible: 0, hidden: 0, avgScore: 0 },
      } as never);
      const tagsSpy = vi
        .spyOn(ratingRepository as { getRatingTags: () => Promise<Record<string, string>> }, 'getRatingTags')
        .mockResolvedValue({
          PUNCTUAL: 'Punctual',
        });

      renderWithQuery(<RatingsReviewsPage />, '/ratings');
      await waitFor(() => expect(tagsSpy).toHaveBeenCalledTimes(1));
    });
  });

  describe('DEF-003: Booking customer ID mapping & graceful 404 handling', () => {
    it('resolves canonical customer profile id from customer registry when booking omits customerId', async () => {
      const bookingRepo = new RealBookingRepository();
      vi.spyOn(httpClient, 'get').mockImplementation(async (url: string) => {
        if (url === '/admin/customers') {
          return {
            data: {
              data: [
                {
                  id: 'cust-profile-canonical-100',
                  userId: 'cust-user-uuid-100',
                  fullName: 'Ananya Rao',
                  mobile: '+919876543210',
                },
              ],
              meta: { page: 1, limit: 100, total: 1, totalPages: 1 },
            },
          } as never;
        }
        if (url === '/admin/workers') {
          return {
            data: { data: [], meta: { page: 1, limit: 100, total: 0, totalPages: 1 } },
          } as never;
        }
        if (url === '/admin/bookings/bkg-map-100') {
          return {
            data: {
              data: {
                id: 'bkg-map-100',
                customerUserId: 'cust-user-uuid-100',
                status: 'CONFIRMED',
              },
            },
          } as never;
        }
        if (url === '/admin/replacement-requests') {
          return { data: { data: [] } } as never;
        }
        return { data: { data: [] } } as never;
      });

      const booking = await bookingRepo.getBookingById('bkg-map-100');
      expect(booking).not.toBeNull();
      expect(booking?.customerId).toBe('cust-profile-canonical-100');
      expect(booking?.customerUserId).toBe('cust-user-uuid-100');
      expect(booking?.customerName).toBe('Ananya Rao');
    });

    it('renders Customer Details Unavailable cleanly when customer lookup returns 404', async () => {
      const err404 = new axios.AxiosError('Not Found');
      err404.response = {
        status: 404,
        data: { code: 'CUSTOMER_NOT_FOUND', message: 'Customer not found' },
        headers: {},
      } as never;
      vi.spyOn(customerRepository, 'getCustomerById').mockRejectedValueOnce(err404);

      const booking: BookingDetail = {
        id: 'bkg-404-1',
        customerId: '01a17bcf-d1a5-714e-bf97-7a9a6cefe4a0',
        customerUserId: '01a17bcf-d1a5-714e-bf97-7a9a6cefe4a0',
        customerName: 'Customer Details Unavailable',
        customerPhoneMasked: '',
        customerLocality: 'Kondapur',
        serviceCategory: 'House Maid',
        engagementType: 'FULL_TIME',
        timingShift: 'Morning',
        salaryBudgetMax: 12000,
        specialRequirements: '',
        status: 'REQUESTED',
        createdAt: '2026-12-20T00:00:00.000Z',
        platformFeePaid: false,
        platformFeeAmount: 0,
        internalNotes: [],
      };

      renderWithQuery(
        <BookingDetailModal booking={booking} isOpen={true} onClose={vi.fn()} initialSection="CUSTOMER" />
      );

      expect(await screen.findByText('Customer Details Unavailable')).toBeInTheDocument();
      expect(screen.getByText(/01a17bcf-d1a5-714e-bf97-7a9a6cefe4a0/)).toBeInTheDocument();
    });
  });

  describe('DEF-004: Eliminate duplicate per-row /admin/customers and /admin/workers fetches', () => {
    it('fetches GET /admin/customers/{id} at most once per customer even across locality warming and masked phones', async () => {
      const detailCalls = new Map<string, number>();
      const customers = [
        { id: 'c-dup-1', userId: 'u-dup-1', name: 'Customer One', mobile: '+91 ******1111', accountStatus: 'ACTIVE', verificationStatus: 'VERIFIED' },
        { id: 'c-dup-2', userId: 'u-dup-2', name: 'Customer Two', mobile: '+91 ******2222', accountStatus: 'ACTIVE', verificationStatus: 'VERIFIED' },
      ];
      // Pad with 2nd page so locality warming triggers scanCustomersWithFilters
      for (let i = 3; i <= 22; i++) {
        customers.push({
          id: `c-dup-${i}`,
          userId: `u-dup-${i}`,
          name: `Customer ${i}`,
          mobile: `+91 ******${String(1000 + i)}`,
          accountStatus: 'ACTIVE',
          verificationStatus: 'VERIFIED',
        });
      }

      vi.spyOn(httpClient, 'get').mockImplementation(async (url: string, config?: unknown) => {
        if (url === '/admin/customers') {
          const params = (config as { params?: Record<string, unknown> } | undefined)?.params || {};
          const page = Number(params.page || 1);
          const limit = Number(params.limit || 20);
          return {
            data: {
              data: customers.slice((page - 1) * limit, page * limit),
              meta: { page, limit, total: customers.length, totalPages: Math.ceil(customers.length / limit) },
            },
          } as never;
        }
        if (url.startsWith('/admin/customers/')) {
          const id = decodeURIComponent(url.replace('/admin/customers/', ''));
          detailCalls.set(id, (detailCalls.get(id) || 0) + 1);
          return {
            data: {
              id,
              name: `Detail ${id}`,
              mobile: '+91 ******9999', // remains masked -> must NOT trigger duplicate fetch
              addresses: [{ area: 'Kondapur', city: 'Hyderabad', isDefault: true }],
            },
          } as never;
        }
        return { data: { data: [] } } as never;
      });

      const realRepo = new RealCustomerRepository();
      const page1 = await realRepo.getCustomersPage({}, 1, 20);
      expect(page1.items).toHaveLength(20);

      for (const [id, count] of detailCalls.entries()) {
        expect(count, `Customer ${id} should be fetched at most once`).toBe(1);
      }
      expect(detailCalls.size).toBe(22);
    });

    it('caches masked 200 and 404 outcomes in phoneDirectory lookup helpers until cleared', async () => {
      const custGetSpy = vi.spyOn(httpClient, 'get').mockResolvedValueOnce({
        data: { id: 'c-mask-1', mobile: '+91 ******1234' },
      } as never);

      expect(await phoneDirectory.fetchCustomerUnmaskedPhone('c-mask-1')).toBeUndefined();
      expect(await phoneDirectory.fetchCustomerUnmaskedPhone('c-mask-1')).toBeUndefined();
      expect(custGetSpy).toHaveBeenCalledTimes(1);

      phoneDirectory.clearPhoneDirectoryLookupCache();
      custGetSpy.mockResolvedValueOnce({
        data: { id: 'c-mask-1', mobile: '+919876541234' },
      } as never);
      expect(await phoneDirectory.fetchCustomerUnmaskedPhone('c-mask-1')).toBe('+91 98765 41234');
      expect(custGetSpy).toHaveBeenCalledTimes(2);

      const err404 = new axios.AxiosError('Not Found');
      err404.response = { status: 404, data: { code: 'WORKER_NOT_FOUND' }, headers: {} } as never;
      const workerGetSpy = vi.spyOn(httpClient, 'get').mockRejectedValueOnce(err404);
      expect(await phoneDirectory.fetchWorkerUnmaskedPhone('w-404-1')).toBeUndefined();
      expect(await phoneDirectory.fetchWorkerUnmaskedPhone('w-404-1')).toBeUndefined();
      expect(workerGetSpy).toHaveBeenCalledTimes(1);
    });

    it('does not loop fetchCustomerUnmaskedPhone or fetchWorkerUnmaskedPhone for masked rows on list pages', async () => {
      const custPhoneSpy = vi.spyOn(phoneDirectory, 'fetchCustomerUnmaskedPhone').mockResolvedValue(undefined);
      vi.spyOn(customerRepository, 'getCustomersPage').mockResolvedValue({
        items: [
          {
            id: 'cust-loop-1',
            userId: 'usr-loop-1',
            name: 'Masked Household',
            phone: '+91 ******0001',
            maskedPhone: '+91 ******0001',
            maskedEmail: 'm****@example.com',
            locality: 'Kondapur',
            status: 'ACTIVE',
            verificationStatus: 'VERIFIED',
            totalBookings: 0,
            registeredDate: '2026-12-20T00:00:00.000Z',
          },
        ],
        total: 1,
        page: 1,
        limit: 20,
        hasMore: false,
      });
      vi.spyOn(customerRepository, 'getCustomerBookingCount').mockResolvedValue(0);

      const { unmount } = renderWithQuery(<CustomersListPage />, '/customers');
      await screen.findByText('Masked Household');
      await waitFor(() => expect(custPhoneSpy).toHaveBeenCalledTimes(1));
      unmount();

      const workerPhoneSpy = vi.spyOn(phoneDirectory, 'fetchWorkerUnmaskedPhone').mockResolvedValue(undefined);
      vi.spyOn(workerRepository, 'getWorkersPage').mockResolvedValue({
        items: [
          {
            id: 'wrk-loop-1',
            userId: 'wusr-loop-1',
            name: 'Masked Worker',
            phoneMasked: '+91 ******0002',
            category: 'House Maid',
            locality: 'Kondapur',
            status: 'ACTIVE',
            verificationStatus: 'VERIFIED',
            ratingAverage: 4.5,
            totalReviews: 2,
          } as never,
        ],
        total: 1,
        page: 1,
        limit: 20,
        hasMore: false,
      });
      vi.spyOn(
        workerRepository as { getServiceCategoriesCatalog: () => Promise<Array<{ id: string; code: string; name: string }>> },
        'getServiceCategoriesCatalog'
      ).mockResolvedValue([]);

      renderWithQuery(<WorkersListPage />, '/workers');
      await screen.findByText('Masked Worker');
      await waitFor(() => expect(workerPhoneSpy).toHaveBeenCalledTimes(1));
    });

    it('handles DomainError NotFoundError (404) and RateLimitExceededError (429) without list-fallback storms', async () => {
      const getSpy = vi
        .spyOn(httpClient, 'get')
        .mockRejectedValueOnce(new NotFoundError('Worker not found'))
        .mockRejectedValueOnce(new RateLimitExceededError('Too many requests'));

      // 404 DomainError must be cached and must NOT call /admin/workers?limit=100
      expect(await phoneDirectory.fetchWorkerUnmaskedPhone('w-domain-404')).toBeUndefined();
      expect(await phoneDirectory.fetchWorkerUnmaskedPhone('w-domain-404')).toBeUndefined();
      expect(getSpy).toHaveBeenCalledTimes(1);
      expect(getSpy).toHaveBeenCalledWith('/admin/workers/w-domain-404');

      // 429 DomainError must NOT trigger preloadWorkerPhones (/admin/workers?limit=100)
      expect(await phoneDirectory.fetchWorkerUnmaskedPhone('w-domain-429')).toBeUndefined();
      expect(getSpy).toHaveBeenCalledTimes(2);
      expect(getSpy).toHaveBeenLastCalledWith('/admin/workers/w-domain-429');

      // Customer NotFoundError must trigger one lookup + one list fallback, then cache the 404
      getSpy.mockClear();
      getSpy
        .mockRejectedValueOnce(new NotFoundError('Customer not found'))
        .mockResolvedValueOnce({ data: { data: [] } } as never);
      expect(await phoneDirectory.fetchCustomerUnmaskedPhone('c-domain-404')).toBeUndefined();
      expect(await phoneDirectory.fetchCustomerUnmaskedPhone('c-domain-404')).toBeUndefined();
      expect(getSpy).toHaveBeenCalledTimes(2);
    });

    it('suppresses duplicate phoneDirectory lookup after RealCustomerRepository receives masked 200 or 404', async () => {
      const httpSpy = vi.spyOn(httpClient, 'get').mockImplementation(async (url: string) => {
        if (url === '/admin/customers') {
          return {
            data: {
              data: [
                {
                  id: 'c-xcache-mask',
                  userId: 'u-xcache-mask',
                  name: 'Masked Cross Cache',
                  mobile: '+91 ******7777',
                  accountStatus: 'ACTIVE',
                  verificationStatus: 'VERIFIED',
                },
                {
                  id: 'c-xcache-404',
                  userId: 'u-xcache-404',
                  name: 'Missing Cross Cache',
                  mobile: '+91 ******8888',
                  accountStatus: 'ACTIVE',
                  verificationStatus: 'VERIFIED',
                },
              ],
              meta: { page: 1, limit: 20, total: 2, totalPages: 1 },
            },
          } as never;
        }
        if (url === '/admin/customers/c-xcache-mask') {
          return {
            data: {
              id: 'c-xcache-mask',
              userId: 'u-xcache-mask',
              name: 'Masked Cross Cache',
              mobile: '+91 ******7777',
              addresses: [{ area: 'Kondapur', city: 'Hyderabad', isDefault: true }],
            },
          } as never;
        }
        if (url === '/admin/customers/c-xcache-404') {
          throw new NotFoundError('Customer not found');
        }
        return { data: { data: [] } } as never;
      });

      const realRepo = new RealCustomerRepository();
      await realRepo.getCustomersPage({}, 1, 20);
      const callsAfterPage = httpSpy.mock.calls.length;

      expect(await phoneDirectory.fetchCustomerUnmaskedPhone('c-xcache-mask')).toBeUndefined();
      expect(await phoneDirectory.fetchCustomerUnmaskedPhone('c-xcache-404')).toBeUndefined();
      expect(httpSpy).toHaveBeenCalledTimes(callsAfterPage);
    });
  });

  describe('DEF-005: Reports catalogue shows 12 unique entries covering both FR-RPT-012 views', () => {
    it('returns 12 unique report items with FR-RPT-012 exposing both top-rated-workers and repeat-customers', async () => {
      const reports = await reportRepository.getReports();
      expect(reports).toHaveLength(12);
      const fr12 = reports.find((r) => r.requirement === 'FR-RPT-012');
      expect(fr12).toBeDefined();
      const subTabs = fr12?.subTabs?.map((t) => t.id) || [];
      expect(subTabs).toEqual(expect.arrayContaining(['top-rated-workers', 'repeat-customers']));
    });
  });
});
