/* eslint-disable @typescript-eslint/no-explicit-any */
import { describe, it, expect, vi, beforeEach, beforeAll } from 'vitest';
import { render, screen, waitFor, fireEvent } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import React from 'react';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { MemoryRouter } from 'react-router-dom';
import { PaymentsListPage } from '../features/payments/presentation/PaymentsListPage';
import { TransactionDetailModal } from '../features/payments/presentation/TransactionDetailModal';
import {
  RealPaymentRepository,
  clearCustomerRegistryCache,
  clearBookingRegistryCache,
  getDefaultReportingDateRangeIST,
} from '../features/payments/data/paymentRepository';
import {
  generatePaymentsCsvString,
  generatePaymentsExcelBlob,
  formatBackendPaymentsCsvToAdminCsv,
} from '../features/payments/utils/paymentExportGenerator';
import { formatExportDateTimeIST } from '../shared/formatters/dateTime';
import { RealBookingRepository } from '../features/bookings/data/bookingRepository';
import { useAuthStore } from '../core/auth/authStore';
import { PERMISSIONS } from '../core/rbac/permissions';
import { httpClient } from '../core/api/httpClient';

function renderWithProviders(ui: React.ReactElement) {
  const testQueryClient = new QueryClient({
    defaultOptions: {
      queries: { retry: false, gcTime: 0 },
    },
  });

  return render(
    <QueryClientProvider client={testQueryClient}>
      <MemoryRouter>{ui}</MemoryRouter>
    </QueryClientProvider>
  );
}

describe('Payments Module — PRD Compliance & Backend Contract Verification', () => {
  // Pre-warm exceljs module cache so cold bind-mount import (~10s+) does not distort per-test export timings.
  beforeAll(async () => {
    await import('exceljs');
  }, 60000);

  beforeEach(() => {
    vi.restoreAllMocks();
    clearCustomerRegistryCache();
    clearBookingRegistryCache();
  });

  describe('1. RBAC & Personas Enforcement', () => {
    it('restricts refund initiation buttons from Operations Admin who holds only payment.view', async () => {
      useAuthStore.setState({
        user: {
          id: 'ops-user-01',
          name: 'Operations Manager',
          email: 'ops@sevanest.internal',
          role: 'OPERATIONS_ADMIN',
          permissions: [
            PERMISSIONS.DASHBOARD_VIEW,
            PERMISSIONS.PAYMENTS_VIEW,
            PERMISSIONS.BOOKINGS_VIEW,
          ],
        },
        isAuthenticated: true,
      });

      renderWithProviders(<PaymentsListPage />);

      expect(await screen.findByRole('heading', { name: /Financial Transactions/i })).toBeInTheDocument();
      // Wait for table to load
      expect(await screen.findByText('TXN-892104')).toBeInTheDocument();

      // No row refund buttons or initiate refund modal triggers should exist for Operations Admin
      expect(screen.queryByRole('button', { name: /^Refund$/i })).not.toBeInTheDocument();
      expect(screen.queryByRole('button', { name: /Initiate Audited Refund/i })).not.toBeInTheDocument();
    });

    it('renders refund action for Super Admin holding payment.refund permission', async () => {
      useAuthStore.setState({
        user: {
          id: 'super-admin-01',
          name: 'Super Admin',
          email: 'sevanest@admin.in',
          role: 'SUPER_ADMIN',
          permissions: [
            PERMISSIONS.DASHBOARD_VIEW,
            PERMISSIONS.PAYMENTS_VIEW,
            PERMISSIONS.REFUNDS_MANAGE, // maps to payment.refund
            PERMISSIONS.PAYMENT_MANAGE,
            PERMISSIONS.BOOKINGS_VIEW,
          ],
        },
        isAuthenticated: true,
      });

      renderWithProviders(<PaymentsListPage />);

      expect(await screen.findByRole('heading', { name: /Financial Transactions/i })).toBeInTheDocument();
      expect(await screen.findByText('TXN-892104')).toBeInTheDocument();

      // Super Admin should see row refund button for paid transactions
      const refundButtons = await screen.findAllByRole('button', { name: /^Refund$/i });
      expect(refundButtons.length).toBeGreaterThan(0);
    });

    it('denies module access entirely when user lacks payments.view', async () => {
      useAuthStore.setState({
        user: {
          id: 've-user-01',
          name: 'Verification Officer',
          email: 've@sevanest.internal',
          role: 'VERIFICATION_EXECUTIVE',
          permissions: [PERMISSIONS.DASHBOARD_VIEW, PERMISSIONS.VERIFICATION_REVIEW],
        },
        isAuthenticated: true,
      });

      renderWithProviders(<PaymentsListPage />);

      expect(screen.getByText(/Access Restricted/i)).toBeInTheDocument();
      expect(screen.queryByRole('heading', { name: /Financial Transactions/i })).not.toBeInTheDocument();
    });
  });

  describe('2. PRD Commercial Revenue Streams & Fee Records Tab', () => {
    it('switches to Fee Records tab and displays commercial fee categories', async () => {
      const user = userEvent.setup();
      useAuthStore.setState({
        user: {
          id: 'super-admin-01',
          name: 'Super Admin',
          email: 'sevanest@admin.in',
          role: 'SUPER_ADMIN',
          permissions: [
            PERMISSIONS.DASHBOARD_VIEW,
            PERMISSIONS.PAYMENTS_VIEW,
            PERMISSIONS.CONFIGURATION_MANAGE,
          ],
        },
        isAuthenticated: true,
      });

      renderWithProviders(<PaymentsListPage />);

      expect(await screen.findByRole('heading', { name: /Financial Transactions/i })).toBeInTheDocument();

      // Click Fee Records tab
      const feeTab = screen.getByRole('button', { name: /Fee Records & Revenue Streams/i });
      await user.click(feeTab);

      // Verify revenue stream framework details
      expect(await screen.findByText(/Commercial Revenue Streams & Configured Rates/i)).toBeInTheDocument();
      expect(screen.queryByText(/PRD Commercial Revenue Streams/i)).not.toBeInTheDocument();
      expect(screen.getByText(/Configure in Pricing Plans/i)).toBeInTheDocument();

      // Verify fee items
      expect(await screen.findByText('BOOKING_FEE')).toBeInTheDocument();
      expect(screen.getByText('CANCELLATION_FEE')).toBeInTheDocument();
      expect(screen.getByText('PLACEMENT_FEE')).toBeInTheDocument();
      expect(screen.getByText('VERIFICATION_FEE')).toBeInTheDocument();
      expect(screen.getByText('REPLACEMENT_PLAN_FEE')).toBeInTheDocument();
    });
  });

  describe('3. Audited Refund Processing Modal Workflow', () => {
    it('opens refund modal, validates approval checkbox and reason, and invokes processRefund', async () => {
      const user = userEvent.setup();
      useAuthStore.setState({
        user: {
          id: 'super-admin-01',
          name: 'Super Admin',
          email: 'sevanest@admin.in',
          role: 'SUPER_ADMIN',
          permissions: [
            PERMISSIONS.DASHBOARD_VIEW,
            PERMISSIONS.PAYMENTS_VIEW,
            PERMISSIONS.REFUNDS_MANAGE,
          ],
        },
        isAuthenticated: true,
      });

      renderWithProviders(<PaymentsListPage />);

      const refundButtons = await screen.findAllByRole('button', { name: /^Refund$/i });
      await user.click(refundButtons[0]);

      // Refund modal should open
      expect(await screen.findByRole('heading', { name: /Approve & Initiate Full Refund/i })).toBeInTheDocument();
      expect(screen.getByText(/Payment Reference:/i)).toBeInTheDocument();

      // Enter reason
      const reasonInput = screen.getByLabelText(/Operational Justification Reason/i);
      await user.type(reasonInput, 'Candidate failed initial trial period. Approved full refund per policy.');

      // Check explicit APPROVE checkbox
      const checkbox = screen.getByRole('checkbox');
      await user.click(checkbox);

      // Submit
      const confirmBtn = screen.getByRole('button', { name: /Confirm & Authorize Refund/i });
      await user.click(confirmBtn);

      // Success feedback banner
      await waitFor(() => {
        expect(screen.getByTestId('action-feedback-banner')).toHaveTextContent(/Refund successfully processed and audited/i);
      });
    });
  });

  describe('4. Real Backend API Integration Contract', () => {
    it('calls POST /admin/payments/:id/refund with exact { approval: "APPROVE", reason } contract', async () => {
      vi.spyOn(httpClient, 'get').mockResolvedValue({ data: [] } as never);
      const postSpy = vi.spyOn(httpClient, 'post').mockResolvedValueOnce({
        data: {
          id: 'test-payment-uuid',
          status: 'REFUNDED',
          refundStatus: 'REFUNDED',
        },
      } as never);

      const repo = new RealPaymentRepository();
      await repo.processRefund('test-payment-uuid', {
        approval: 'APPROVE',
        reason: 'Customer cancelled booking prior to commencement.',
      });

      expect(postSpy).toHaveBeenCalledWith(
        '/admin/payments/test-payment-uuid/refund',
        {
          approval: 'APPROVE',
          reason: 'Customer cancelled booking prior to commencement.',
        },
        expect.objectContaining({
          idempotencyKey: expect.stringMatching(/^refund_/),
          headers: expect.objectContaining({
            'Idempotency-Key': expect.stringMatching(/^refund_/),
          }),
        })
      );
    });

    it('calls GET /admin/fees and parses backend fee catalog correctly', async () => {
      vi.spyOn(httpClient, 'get').mockResolvedValueOnce({
        data: [
          {
            code: 'BOOKING_FEE',
            kind: 'BOOKING',
            amountMinor: 50000,
            currency: 'INR',
            isActive: true,
            updatedAt: '2026-10-09T04:41:43.293Z',
          },
          {
            code: 'PLACEMENT_FEE',
            kind: 'PLACEMENT',
            amountMinor: 150000,
            currency: 'INR',
            isActive: false,
            updatedAt: '2026-10-15T00:00:00.000Z',
          },
        ],
      } as any);

      const repo = new RealPaymentRepository();
      const fees = await repo.getFeeRecords();

      expect(fees.length).toBe(2);
      expect(fees[0].code).toBe('BOOKING_FEE');
      expect(fees[0].amountINR).toBe(500);
      expect(fees[0].isActive).toBe(true);
      expect(fees[1].code).toBe('PLACEMENT_FEE');
      expect(fees[1].amountINR).toBe(1500);
      expect(fees[1].isActive).toBe(false);
    });

    it('calls GET /admin/payments-export with exact from and to parameters and formats CSV to IST & INR', async () => {
      const getSpy = vi.spyOn(httpClient, 'get').mockResolvedValueOnce({
        data: 'payment_id,booking_id,status,amount_minor,currency,receipt_number,provider_order_id,provider_payment_id,paid_at,refund_status,refunded_at,created_at\n01a1,01b1,SUCCEEDED,50000,INR,RCPT-1,ord-1,pay-1,2026-10-09T04:42:24.245Z,,,2026-10-09T04:42:23.286Z',
      } as any);

      const repo = new RealPaymentRepository();
      const csv = await repo.exportPaymentsCsv('2026-10-01', '2026-10-31');

      expect(getSpy).toHaveBeenCalledWith('/admin/payments-export', {
        params: { from: '2026-10-01', to: '2026-10-31' },
        responseType: 'text',
      });
      expect(csv).toContain('"Payment ID","Booking ID","Payment Status","Amount (INR)"');
      expect(csv).toContain('01a1');
      expect(csv).toContain('500.00');
      expect(csv).toContain('09 Oct 2026, 10:12:24 AM IST');
      expect(csv).not.toContain('2026-10-09T04:42:24.245Z');
    });

    it('queries authoritative GET /admin/reports/payment-collections for financial metrics', async () => {
      vi.spyOn(httpClient, 'get').mockImplementation(async (url: string) => {
        if (url === '/admin/reports/payment-collections') {
          return {
            data: {
              data: {
                totalsByFeeType: [
                  { feeCode: 'BOOKING_FEE', grossMinor: 700000, refundedMinor: 50000 },
                ],
              },
            },
          } as any;
        }
        if (url === '/admin/payments') {
          return {
            data: { meta: { total: 17 } },
          } as any;
        }
        return { data: {} } as any;
      });

      const repo = new RealPaymentRepository();
      const overview = await repo.getFinancialOverview('2026-10-01', '2026-11-16');

      expect(overview.grossSettledCollectionsINR).toBe(7000);
      expect(overview.totalRefundedINR).toBe(500);
      expect(overview.totalLedgerRecords).toBe(17);
    });
  });

  describe('5. Payments Audit Regression Safeguards (Contracts, Precision, Filters & Booking Link)', () => {
    it('normalizes single-object GET /admin/fees?kind=BOOKING response and surfaces fee load errors', async () => {
      const getSpy = vi.spyOn(httpClient, 'get').mockResolvedValueOnce({
        data: {
          code: 'BOOKING_FEE',
          kind: 'BOOKING',
          amountMinor: 4900,
          currency: 'INR',
          isActive: true,
          updatedAt: '2026-11-20T05:12:16.277Z',
        },
      } as any);

      const repo = new RealPaymentRepository();
      const fees = await repo.getFeeRecords('BOOKING');

      expect(getSpy).toHaveBeenCalledWith('/admin/fees', { params: { kind: 'BOOKING' } });
      expect(fees).toHaveLength(1);
      expect(fees[0].code).toBe('BOOKING_FEE');
      expect(fees[0].amountINR).toBe(49);

      getSpy.mockRejectedValueOnce(new Error('Fee service unavailable'));
      await expect(repo.getFeeRecords()).rejects.toThrow();
    });

    it('preserves VERIFICATION_FEE / CANCELLATION_FEE codes, omits fabricated phone fallback, and supports receipt/order search', async () => {
      vi.spyOn(httpClient, 'get').mockImplementation(async (url: string) => {
        if (url === '/admin/customers') {
          return {
            data: {
              data: [
                { id: 'c-no-phone', userId: 'u-no-phone', name: 'Kiran Rao' },
              ],
              meta: { total: 1, page: 1, limit: 100, totalPages: 1 },
            },
          } as any;
        }
        if (url === '/admin/bookings') {
          return { data: { data: [], meta: { total: 0, page: 1, limit: 100, totalPages: 1 } } } as any;
        }
        if (url === '/admin/payments') {
          return {
            data: {
              data: [
                {
                  id: 'pay-verif-1',
                  bookingId: '01a23a2d-43fd-77bc-bac5-26abe1580595',
                  status: 'SUCCEEDED',
                  amountMinor: 4950,
                  currency: 'INR',
                  customerUserId: 'u-no-phone',
                  feeCode: 'VERIFICATION_FEE',
                  receiptNumber: 'RCPT-20261209-XYZ',
                  providerOrderId: 'order_LiveTest123',
                  providerPaymentId: 'pay_LiveTest123',
                },
              ],
              meta: { total: 1, page: 1, limit: 100, totalPages: 1 },
            },
          } as any;
        }
        return { data: {} } as any;
      });

      const repo = new RealPaymentRepository();
      const byReceipt = await repo.getTransactions({
        searchTerm: '  RCPT-20261209-XYZ ',
        feeType: 'VERIFICATION_FEE',
        status: 'SUCCEEDED',
      });

      expect(byReceipt.items).toHaveLength(1);
      expect(byReceipt.items[0].feeType).toBe('VERIFICATION_FEE');
      expect(byReceipt.items[0].feeCode).toBe('VERIFICATION_FEE');
      expect(byReceipt.items[0].amountINR).toBe(49.5);
      expect(byReceipt.items[0].customerPhoneMasked).toBe('');
      expect(byReceipt.items[0].customerPhoneMasked).not.toBe('+91 98765 43210');

      const byOrder = await repo.getTransactions({ searchTerm: 'order_LiveTest123' });
      expect(byOrder.items).toHaveLength(1);
      expect(byOrder.items[0].id).toBe('pay-verif-1');
    });

    it('preserves exact paise precision in getFinancialOverview', async () => {
      vi.spyOn(httpClient, 'get').mockImplementation(async (url: string) => {
        if (url === '/admin/reports/payment-collections') {
          return {
            data: {
              data: {
                totalsByFeeType: [
                  { feeCode: 'BOOKING_FEE', grossMinor: 4950, refundedMinor: 2425 },
                ],
              },
            },
          } as any;
        }
        if (url === '/admin/payments') {
          return { data: { meta: { total: 2 } } } as any;
        }
        return { data: {} } as any;
      });

      const repo = new RealPaymentRepository();
      const overview = await repo.getFinancialOverview();
      expect(overview.grossSettledCollectionsINR).toBe(49.5);
      expect(overview.totalRefundedINR).toBe(24.25);
    });

    it('renders active Refund Records status filter in Excel export and displays fee error alert instead of empty state', async () => {
      const user = userEvent.setup();
      const { paymentRepository } = await import('../features/payments/data/paymentRepository');

      useAuthStore.setState({
        user: {
          id: 'super-admin-01',
          name: 'Super Admin',
          email: 'sevanest@admin.in',
          role: 'SUPER_ADMIN',
          permissions: [
            PERMISSIONS.DASHBOARD_VIEW,
            PERMISSIONS.PAYMENTS_VIEW,
            PERMISSIONS.REFUNDS_MANAGE,
          ],
        },
        isAuthenticated: true,
      });

      vi.spyOn(paymentRepository, 'getTransactions').mockResolvedValue({
        items: [],
        totalCount: 0,
        page: 1,
        pageSize: 10,
        totalPages: 1,
        totalGrossCollectionsINR: 0,
      });
      vi.spyOn(paymentRepository, 'getFinancialOverview').mockResolvedValue({
        grossSettledCollectionsINR: 0,
        totalLedgerRecords: 0,
        totalRefundedINR: 0,
      });
      const exportExcelSpy = vi
        .spyOn(paymentRepository, 'exportPaymentsExcel')
        .mockResolvedValueOnce(new Blob(['ok']));
      vi.spyOn(paymentRepository, 'getFeeRecords').mockRejectedValueOnce(new Error('Fee API failure'));

      renderWithProviders(<PaymentsListPage />);

      await user.click(await screen.findByRole('button', { name: /Refund Records/i }));
      const statusSelect = screen.getByTestId('refunds-status-filter');
      fireEvent.change(statusSelect, { target: { value: 'REFUND_PENDING' } });

      await user.click(screen.getByRole('button', { name: /Export Excel/i }));
      await waitFor(() => {
        expect(exportExcelSpy).toHaveBeenCalledWith(
          expect.objectContaining({
            status: 'REFUND_PENDING',
            refunded: true,
          })
        );
      });

      await user.click(screen.getByRole('button', { name: /Fee Records & Revenue Streams/i }));
      expect(await screen.findByText(/Failed to load fee schedule/i)).toBeInTheDocument();
    });

    it('renders actual backend payment amounts in BookingDetailModal instead of hardcoded 2360 or fake rzp_live rows', async () => {
      const { BookingDetailModal } = await import('../features/bookings/presentation/BookingDetailModal');
      const { bookingRepository } = await import('../features/bookings/data/bookingRepository');

      useAuthStore.setState({
        user: {
          id: 'super-admin-01',
          name: 'Super Admin',
          email: 'sevanest@admin.in',
          role: 'SUPER_ADMIN',
          permissions: [PERMISSIONS.BOOKINGS_VIEW, PERMISSIONS.PAYMENTS_VIEW],
        },
        isAuthenticated: true,
      });

      const bookingFixture: any = {
        id: '01a23a2d-43fd-77bc-bac5-26abe1580595',
        customerId: 'cust-1',
        customerName: 'Sita Devi',
        customerPhoneMasked: '+91 98*** 00001',
        customerLocality: 'Madhapur',
        serviceCategory: 'House Maid',
        engagementType: 'FULL_TIME_LIVE_OUT',
        timingShift: 'Morning',
        salaryBudgetMax: 15000,
        specialRequirements: '',
        status: 'BOOKING_CONFIRMED',
        createdAt: '2026-12-09T08:45:00.000Z',
        platformFeePaid: true,
        platformFeeAmount: 499,
        internalNotes: [],
      };

      const histSpy = vi.spyOn(bookingRepository, 'getBookingHistory').mockResolvedValueOnce({
        timeline: [],
        interviews: [],
        replacementChain: [],
        auditLogs: [],
        communications: [],
        payments: [
          {
            id: 'pay-real-49',
            bookingId: '01a23a2d-43fd-77bc-bac5-26abe1580595',
            status: 'SUCCEEDED',
            amountMinor: 4900,
            amountINR: 49,
            currency: 'INR',
            receiptNumber: 'RCPT-20261209-29A3792D',
            paidAt: '2026-12-09T08:48:10.632Z',
            refundStatus: null,
            refundedAt: null,
            refundReason: null,
            refundedByUserId: null,
            paymentMethod: 'upi',
            paymentMethodDetail: 'su***@razorpay',
            gatewayReference: 'pay_U9t4DbDnw3r9VD',
            providerOrderId: 'order_U9t3oyA7rzlKH3',
            providerPaymentId: 'pay_U9t4DbDnw3r9VD',
            failureCode: null,
            failureReason: null,
            feeCode: 'BOOKING_FEE',
            createdAt: '2026-12-09T08:46:02.683Z',
          },
        ],
      } as any);

      const { unmount } = renderWithProviders(
        <BookingDetailModal booking={bookingFixture} isOpen={true} onClose={vi.fn()} initialSection="PAYMENTS" />
      );

      expect(await screen.findByText('RCPT-20261209-29A3792D')).toBeInTheDocument();
      expect(screen.getAllByText(/₹49(\.00)?/).length).toBeGreaterThan(0);
      expect(screen.queryByText(/₹2,360/)).not.toBeInTheDocument();
      unmount();

      histSpy.mockResolvedValueOnce({
        timeline: [],
        interviews: [],
        replacementChain: [],
        auditLogs: [],
        communications: [],
        payments: [],
      } as any);

      renderWithProviders(
        <BookingDetailModal booking={bookingFixture} isOpen={true} onClose={vi.fn()} initialSection="PAYMENTS" />
      );

      expect(await screen.findByText(/No payment records recorded for this booking\./i)).toBeInTheDocument();
      expect(screen.queryByText(/rzp_live_/i)).not.toBeInTheDocument();
    });
  });

  describe('4. Financial Integrity, Search/Channel/Date Filtering, Exports & Recovery Queue', () => {
    it('renders attempted/uncollected labels for PAYMENT_FAILED and pending labels for PENDING in TransactionDetailModal', () => {
      const baseTxn: any = {
        id: '01a23f4a-4201-717e-ba5b-6baab56cc609',
        bookingId: '01a23f4a-1111-2222-3333-8a6b52eb0001',
        bookingRef: 'BK-8A6B52EB',
        customerId: '01a23b55-84fb-7236-ac10-05db1e57a664',
        customerName: 'QA Smoke Customer Two',
        customerPhoneMasked: '+91 90000 00911',
        serviceCategory: 'House Maid',
        feeType: 'BOOKING_FEE' as const,
        feeDescription: 'Initial Matching & Candidate Shortlist Fee',
        amountINR: 49,
        paymentMethod: 'netbanking',
        gatewayRef: 'pay_U7q6s9uXEYdR1M',
        timestamp: '2026-12-04T04:22:00.000Z',
        breakdown: { baseAmount: 41.53, gstAmount: 7.47, totalINR: 49 },
      };

      const { unmount } = renderWithProviders(
        <TransactionDetailModal
          transaction={{ ...baseTxn, status: 'PAYMENT_FAILED', failureReason: 'Declined by bank' }}
          isOpen={true}
          onClose={vi.fn()}
        />
      );

      expect(screen.getByText('Attempted Charge (Not Collected)')).toBeInTheDocument();
      expect(screen.getByText(/₹0\.00 captured — payment failed prior to settlement\./i)).toBeInTheDocument();
      expect(screen.getByText(/Attempted Fee & Tax Breakdown \(INR — Not Collected\)/i)).toBeInTheDocument();
      expect(screen.getByText('Attempted Payable Amount (Not Collected)')).toBeInTheDocument();
      expect(screen.queryByText('Gross Platform Collection')).not.toBeInTheDocument();
      expect(screen.queryByText('Total Invoice / Collected Amount')).not.toBeInTheDocument();
      unmount();

      const { unmount: unmountPending } = renderWithProviders(
        <TransactionDetailModal
          transaction={{ ...baseTxn, status: 'PENDING' }}
          isOpen={true}
          onClose={vi.fn()}
        />
      );

      expect(screen.getByText('Pending Charge (Awaiting Settlement)')).toBeInTheDocument();
      expect(screen.getByText(/Pending Fee & Tax Breakdown \(INR — Unsettled\)/i)).toBeInTheDocument();
      expect(screen.getByText('Total Payable Amount (Pending Settlement)')).toBeInTheDocument();
      unmountPending();

      renderWithProviders(
        <TransactionDetailModal
          transaction={{ ...baseTxn, status: 'PAID' }}
          isOpen={true}
          onClose={vi.fn()}
        />
      );

      expect(screen.getByText('Gross Platform Collection')).toBeInTheDocument();
      expect(screen.getByText('Total Invoice / Collected Amount')).toBeInTheDocument();
    });

    it('supports customerId search, paymentMethod filter, IST date range filter, and pagination in RealPaymentRepository', async () => {
      vi.spyOn(httpClient, 'get').mockImplementation(async (url: string) => {
        if (url === '/admin/customers') {
          return {
            data: {
              data: [{ id: 'cust-100', userId: 'user-100', name: 'Asha Menon', mobile: '9876500001' }],
              meta: { total: 1, page: 1, limit: 100, totalPages: 1 },
            },
          } as any;
        }
        if (url === '/admin/bookings') {
          return { data: { data: [], meta: { total: 0, page: 1, limit: 100, totalPages: 1 } } } as any;
        }
        if (url === '/admin/payments') {
          return {
            data: {
              data: [
                {
                  id: 'pay-upi-dec09',
                  bookingId: 'bk-1',
                  status: 'SUCCEEDED',
                  amountMinor: 4900,
                  currency: 'INR',
                  customerUserId: 'user-100',
                  paymentMethod: 'upi',
                  feeCode: 'BOOKING_FEE',
                  paidAt: '2026-12-09T18:45:00.000Z', // 2026-12-10 00:15 AM IST
                  createdAt: '2026-12-09T18:40:00.000Z',
                },
                {
                  id: 'pay-nb-nov15',
                  bookingId: 'bk-2',
                  status: 'FAILED',
                  amountMinor: 4900,
                  currency: 'INR',
                  customerUserId: 'user-100',
                  paymentMethod: 'netbanking',
                  feeCode: 'BOOKING_FEE',
                  createdAt: '2026-11-15T06:00:00.000Z', // 2026-11-15 11:30 AM IST
                },
                {
                  id: 'pay-upi-dec01',
                  bookingId: 'bk-3',
                  status: 'SUCCEEDED',
                  amountMinor: 50000,
                  currency: 'INR',
                  customerUserId: 'user-100',
                  paymentMethod: 'upi',
                  feeCode: 'BOOKING_FEE',
                  paidAt: '2026-12-01T05:00:00.000Z', // 2026-12-01 10:30 AM IST
                  createdAt: '2026-12-01T04:55:00.000Z',
                },
              ],
              meta: { total: 3, page: 1, limit: 100, totalPages: 1 },
            },
          } as any;
        }
        return { data: {} } as any;
      });

      const repo = new RealPaymentRepository();
      const byCust = await repo.getTransactions({ searchTerm: 'cust-100', paymentMethod: 'netbanking' });
      expect(byCust.items).toHaveLength(1);
      expect(byCust.items[0].id).toBe('pay-nb-nov15');

      const byIstDate = await repo.getTransactions({
        paymentMethod: 'upi',
        dateFrom: '2026-12-10',
        dateTo: '2026-12-10',
      });
      expect(byIstDate.items).toHaveLength(1);
      expect(byIstDate.items[0].id).toBe('pay-upi-dec09');

      const paged = await repo.getTransactions({ paymentMethod: 'upi', page: 2, pageSize: 1 });
      expect(paged.totalCount).toBe(2);
      expect(paged.totalPages).toBe(2);
      expect(paged.items).toHaveLength(1);
    });

    it('uses contract-compliant <=366-day IST range for getFinancialOverview & exports, reconciles Net Collections, excludes REFUND_PENDING from settled refunds, and scopes filtered exports without counting failed charges', async () => {
      const expectedRange = getDefaultReportingDateRangeIST();
      const spanDays =
        Math.round(
          (Date.parse(`${expectedRange.to}T00:00:00Z`) - Date.parse(`${expectedRange.from}T00:00:00Z`)) /
            (24 * 60 * 60 * 1000)
        ) + 1;
      expect(spanDays).toBeLessThanOrEqual(366);
      expect(expectedRange.from).not.toBe('2024-01-01');

      const getSpy = vi.spyOn(httpClient, 'get').mockImplementation(async (url: string) => {
        if (url === '/admin/reports/payment-collections') {
          return {
            data: {
              data: {
                totalsByFeeType: [
                  { feeCode: 'BOOKING_FEE', currency: 'INR', payments: 19, grossMinor: 769600, refundedMinor: 59800 },
                ],
              },
            },
          } as any;
        }
        if (url === '/admin/payments-export') {
          return { data: 'payment_id,booking_id,status,amount_minor\np1,b1,SUCCEEDED,4900' } as any;
        }
        if (url === '/admin/customers') {
          return { data: { data: [], meta: { total: 0, page: 1, limit: 100, totalPages: 1 } } } as any;
        }
        if (url === '/admin/bookings') {
          return { data: { data: [], meta: { total: 0, page: 1, limit: 100, totalPages: 1 } } } as any;
        }
        if (url === '/admin/payments') {
          return {
            data: {
              data: [
                { id: 'p-paid', bookingId: 'b-1', status: 'SUCCEEDED', amountMinor: 4900, currency: 'INR', paymentMethod: 'upi', feeCode: 'BOOKING_FEE', createdAt: '2026-12-09T09:00:00.000Z' },
                { id: 'p-fail', bookingId: 'b-2', status: 'FAILED', amountMinor: 4900, currency: 'INR', paymentMethod: 'card', feeCode: 'BOOKING_FEE', createdAt: '2026-12-09T09:00:00.000Z' },
                { id: 'p-pend-ref', bookingId: 'b-3', status: 'REFUND_PENDING', amountMinor: 50000, currency: 'INR', paymentMethod: 'netbanking', feeCode: 'BOOKING_FEE', refundStatus: 'REFUND_PENDING', createdAt: '2026-11-17T04:02:00.000Z' },
                { id: 'p-ref', bookingId: 'b-4', status: 'REFUNDED', amountMinor: 4900, currency: 'INR', paymentMethod: 'upi', feeCode: 'BOOKING_FEE', refundStatus: 'REFUNDED', refundedAt: '2026-12-10T09:00:00.000Z', createdAt: '2026-12-08T09:00:00.000Z' },
              ],
              meta: { total: 4, page: 1, limit: 100, totalPages: 1 },
            },
          } as any;
        }
        return { data: {} } as any;
      });

      const repo = new RealPaymentRepository();
      const overview = await repo.getFinancialOverview();
      expect(getSpy).toHaveBeenCalledWith(
        '/admin/reports/payment-collections',
        expect.objectContaining({
          params: expect.objectContaining({ from: expectedRange.from, to: expectedRange.to }),
        })
      );
      expect(overview.grossSettledCollectionsINR).toBe(7696);
      expect(overview.totalRefundedINR).toBe(598);
      expect(overview.netCollectionsINR).toBe(7098);
      expect(overview.byFeeTypeTotals).toHaveLength(1);
      expect(overview.byFeeTypeTotals?.[0].payments).toBe(19);

      // Unfiltered CSV hits /admin/payments-export with valid <=366-day IST range and formats headers
      const unfilteredCsv = await repo.exportPaymentsCsv();
      expect(unfilteredCsv).toContain('"Payment ID","Booking ID","Payment Status","Amount (INR)"');
      expect(unfilteredCsv).toContain('49.00');
      expect(getSpy).toHaveBeenCalledWith(
        '/admin/payments-export',
        expect.objectContaining({
          params: { from: expectedRange.from, to: expectedRange.to },
          responseType: 'text',
        })
      );

      // Filtered CSV export produces scoped rows (not raw unfiltered /admin/payments-export)
      const filteredCsv = await repo.exportPaymentsCsv(expectedRange.from, expectedRange.to, { paymentMethod: 'upi' });
      expect(filteredCsv).toContain('p-paid');
      expect(filteredCsv).toContain('p-ref');
      expect(filteredCsv).not.toContain('p-fail');
      expect(filteredCsv).toContain('Refund Status');

      // Direct CSV generator includes Refund Status / Refund Amount / Refund Settled At columns
      const csvDirect = generatePaymentsCsvString(
        [
          { id: 'tx-1', bookingId: 'b1', bookingRef: 'BK-1', customerId: 'c1', customerName: 'A', customerPhoneMasked: '', serviceCategory: 'Cook', feeType: 'BOOKING_FEE', feeDescription: 'Booking Fee', amountINR: 49, paymentMethod: 'upi', gatewayRef: 'g1', status: 'PAID', timestamp: '2026-12-09T09:00:00.000Z', breakdown: { baseAmount: 41.53, gstAmount: 7.47, gstRatePercent: 18, grossTotal: 49 } },
          { id: 'tx-2', bookingId: 'b2', bookingRef: 'BK-2', customerId: 'c2', customerName: 'B', customerPhoneMasked: '', serviceCategory: 'Cook', feeType: 'BOOKING_FEE', feeDescription: 'Booking Fee', amountINR: 49, paymentMethod: 'card', gatewayRef: 'g2', status: 'PAYMENT_FAILED', timestamp: '2026-12-09T09:00:00.000Z', breakdown: { baseAmount: 41.53, gstAmount: 7.47, gstRatePercent: 18, grossTotal: 49 } },
        ] as any,
        { status: 'ALL', paymentMethod: 'upi', dateFrom: '2026-12-01', dateTo: '2026-12-10', exportedBy: 'QA Audit' }
      );
      expect(csvDirect).toContain('Refund Status');
      expect(csvDirect).toContain('# Payment Method: UPI');
      expect(csvDirect).toContain('# Date Range (IST): 2026-12-01 to 2026-12-10');

      const ExcelJS = (await import('exceljs')).default;
      const excelBlob = await generatePaymentsExcelBlob(
        [
          { id: 'tx-1', bookingId: 'b1', bookingRef: 'BK-1', customerId: 'c1', customerName: 'A', customerPhoneMasked: '', serviceCategory: 'Cook', feeType: 'BOOKING_FEE', feeDescription: 'Booking Fee', amountINR: 49, paymentMethod: 'upi', gatewayRef: 'g1', status: 'PAID', timestamp: '2026-12-09T09:00:00.000Z', breakdown: { baseAmount: 41.53, gstAmount: 7.47, gstRatePercent: 18, grossTotal: 49 } },
          { id: 'tx-2', bookingId: 'b2', bookingRef: 'BK-2', customerId: 'c2', customerName: 'B', customerPhoneMasked: '', serviceCategory: 'Cook', feeType: 'BOOKING_FEE', feeDescription: 'Booking Fee', amountINR: 500, paymentMethod: 'netbanking', gatewayRef: 'g2', status: 'REFUND_PENDING', refundStatus: 'REFUND_PENDING', timestamp: '2026-11-17T04:02:00.000Z', breakdown: { baseAmount: 423.73, gstAmount: 76.27, gstRatePercent: 18, grossTotal: 500 } },
          { id: 'tx-3', bookingId: 'b3', bookingRef: 'BK-3', customerId: 'c3', customerName: 'C', customerPhoneMasked: '', serviceCategory: 'Cook', feeType: 'BOOKING_FEE', feeDescription: 'Booking Fee', amountINR: 49, paymentMethod: 'upi', gatewayRef: 'g3', status: 'REFUNDED', refundStatus: 'REFUNDED', refundedAt: '2026-12-10T09:00:00.000Z', timestamp: '2026-12-08T09:00:00.000Z', breakdown: { baseAmount: 41.53, gstAmount: 7.47, gstRatePercent: 18, grossTotal: 49 } },
          { id: 'tx-4', bookingId: 'b4', bookingRef: 'BK-4', customerId: 'c4', customerName: 'D', customerPhoneMasked: '', serviceCategory: 'Cook', feeType: 'BOOKING_FEE', feeDescription: 'Booking Fee', amountINR: 49, paymentMethod: 'card', gatewayRef: 'g4', status: 'PAYMENT_FAILED', timestamp: '2026-12-09T09:00:00.000Z', breakdown: { baseAmount: 41.53, gstAmount: 7.47, gstRatePercent: 18, grossTotal: 49 } },
        ] as any,
        { status: 'ALL' }
      );
      expect(excelBlob.size).toBeGreaterThan(0);
      const wb = new ExcelJS.Workbook();
      const arrayBuf =
        typeof excelBlob.arrayBuffer === 'function'
          ? await excelBlob.arrayBuffer()
          : await new Promise<ArrayBuffer>((resolve, reject) => {
              const reader = new FileReader();
              reader.onload = () => resolve(reader.result as ArrayBuffer);
              reader.onerror = () => reject(reader.error);
              reader.readAsArrayBuffer(excelBlob);
            });
      await wb.xlsx.load(arrayBuf);
      const ws = wb.getWorksheet('Payments Ledger');
      const totalRow = ws?.getRows(1, ws.rowCount)?.find((r) => r.getCell(1).value === 'Total (Paid / Refunded Only)');
      // Gross = 49 + 500 + 49 = 598 (excludes 49 failed); Settled Refunds = 49 (excludes 500 REFUND_PENDING)
      const gCellVal = totalRow?.getCell(7).value as { formula?: string; result?: number };
      const pCellVal = totalRow?.getCell(16).value as { formula?: string; result?: number };
      expect(gCellVal?.formula).toContain('SUMIF(');
      expect(gCellVal?.result).toBe(598);
      expect(pCellVal?.formula).toContain('SUMIF(');
      expect(pCellVal?.result).toBe(49);
      const netRow = ws?.getRows(1, ws.rowCount)?.find((r) => r.getCell(1).value === 'Net Collections (Gross Paid - Settled Refunds)');
      const netVal = netRow?.getCell(7).value as { formula?: string; result?: number };
      expect(netVal?.result).toBe(549);
      const summaryBannerText = String(ws?.getRow(5).getCell(1).value || '');
      expect(summaryBannerText).toContain('Net Collections: ₹549.00');
      expect(summaryBannerText).toContain('Pending Refunds (Unsettled): ₹500.00');
    });

    it('lazy-loads Exceptions & Recovery tab and enforces payment.manage RBAC for exception resolution', async () => {
      const user = userEvent.setup();
      const { paymentRepository } = await import('../features/payments/data/paymentRepository');

      const excSpy = vi.spyOn(paymentRepository as any, 'getPaymentExceptions').mockResolvedValue({
        items: [
          {
            id: 'exc-open-1',
            kind: 'REFUND_STUCK',
            status: 'OPEN',
            paymentId: '01a1e7ab-6e19-71ac-b565-4d320ba468f5',
            bookingId: '01a1e7a3-f471-72a4-9bf4-49ca5eb0073e',
            paymentStatus: 'REFUND_PENDING',
            amountMinor: 50000,
            amountINR: 500,
            currency: 'INR',
            requiredAction: 'CHECK_PROVIDER_REFUND_STATUS',
            attempts: 12,
            lastNote: 'PROVIDER_REJECTED',
            createdAt: '2026-11-17T04:02:00.000Z',
          },
        ],
        total: 1,
      });
      const recSpy = vi.spyOn(paymentRepository as any, 'getPaymentRecoverySummary').mockResolvedValue({
        dueForCheck: 0,
        claimedNow: 0,
        waitingForCheck: 6,
        oldestDueSeconds: null,
        openExceptions: 6,
        openExceptionsByKind: { REFUND_STUCK: 6 },
        unknownOrderEvents: 0,
      });
      const resolveSpy = vi.spyOn(paymentRepository as any, 'resolvePaymentException').mockResolvedValue({
        id: 'exc-open-1',
        kind: 'REFUND_STUCK',
        status: 'RESOLVED',
        paymentId: '01a1e7ab-6e19-71ac-b565-4d320ba468f5',
        amountMinor: 50000,
        amountINR: 500,
        currency: 'INR',
        createdAt: '2026-11-17T04:02:00.000Z',
      });

      // Operations Admin (payment.view only, no payment.manage): cannot Resolve
      useAuthStore.setState({
        user: {
          id: 'ops-01',
          name: 'Ops Admin',
          email: 'ops@sevanest.in',
          role: 'OPERATIONS_ADMIN',
          permissions: [PERMISSIONS.DASHBOARD_VIEW, PERMISSIONS.PAYMENTS_VIEW],
        },
        isAuthenticated: true,
        isLoading: false,
      });

      const { unmount } = renderWithProviders(<PaymentsListPage />);
      expect(excSpy).not.toHaveBeenCalled();

      await user.click(screen.getByTestId('payments-exceptions-tab'));
      expect(await screen.findByText('REFUND_STUCK')).toBeInTheDocument();
      expect(recSpy).toHaveBeenCalledTimes(1);
      expect(screen.queryByRole('button', { name: /^Resolve$/i })).not.toBeInTheDocument();
      unmount();

      // Super Admin (with payment.manage): can Resolve with justification note
      useAuthStore.setState({
        user: {
          id: 'super-01',
          name: 'Super Admin',
          email: 'super@sevanest.in',
          role: 'SUPER_ADMIN',
          permissions: [PERMISSIONS.DASHBOARD_VIEW, PERMISSIONS.PAYMENTS_VIEW, PERMISSIONS.PAYMENT_MANAGE],
        },
        isAuthenticated: true,
        isLoading: false,
      });

      renderWithProviders(<PaymentsListPage />);
      await user.click(screen.getByTestId('payments-exceptions-tab'));
      await user.click(await screen.findByRole('button', { name: /^Resolve$/i }));
      await user.type(screen.getByLabelText('Exception resolution note'), 'Verified settlement UTR via gateway dashboard');
      await user.click(screen.getByRole('button', { name: /Confirm Resolution/i }));

      await waitFor(() => {
        expect(resolveSpy).toHaveBeenCalledWith('exc-open-1', 'Verified settlement UTR via gateway dashboard');
      });
    });

    it('omits fabricated ₹499 / paid defaults in RealBookingRepository and renders Checking... in BookingDetailModal while loading', async () => {
      vi.spyOn(httpClient, 'get').mockImplementation(async (url: string) => {
        if (url === '/admin/bookings') {
          return {
            data: {
              data: [
                {
                  id: 'bk-no-fee-meta',
                  status: 'NEW',
                  categoryId: 'COOK',
                  locality: 'HITEC City',
                  customerId: 'c1',
                  createdAt: '2026-12-09T08:45:00.000Z',
                },
              ],
              meta: { total: 1, page: 1, limit: 20, totalPages: 1 },
            },
          } as any;
        }
        return { data: { data: [], meta: { total: 0 } } } as any;
      });

      const bookingRepo = new RealBookingRepository();
      const result = await bookingRepo.getBookings({ page: 1, pageSize: 20 });
      expect(result.items[0].platformFeePaid).toBe(false);
      expect(result.items[0].platformFeeAmount).toBe(0);

      const { BookingDetailModal } = await import('../features/bookings/presentation/BookingDetailModal');
      const { bookingRepository } = await import('../features/bookings/data/bookingRepository');
      vi.spyOn(bookingRepository, 'getBookingHistory').mockImplementation(
        () => new Promise(() => {}) // keep pending
      );

      renderWithProviders(
        <BookingDetailModal
          booking={result.items[0] as any}
          isOpen={true}
          onClose={vi.fn()}
          initialSection="PAYMENTS"
        />
      );

      expect(await screen.findAllByText('Checking...')).not.toHaveLength(0);
    });

    it('keeps PaymentsListPage KPIs independent of filters/pagination, never counts REFUND_PENDING as settled refund in fallback, and exports complete multi-page filtered datasets', async () => {
      const { paymentRepository } = await import('../features/payments/data/paymentRepository');

      useAuthStore.setState({
        user: {
          id: 'super-admin-kpi',
          name: 'Super Admin',
          email: 'sevanest@admin.in',
          role: 'SUPER_ADMIN',
          permissions: [
            PERMISSIONS.DASHBOARD_VIEW,
            PERMISSIONS.PAYMENTS_VIEW,
            PERMISSIONS.REFUNDS_MANAGE,
            PERMISSIONS.EXPORTS_GENERATE,
          ],
        },
        isAuthenticated: true,
        isLoading: false,
      });

      vi.spyOn(paymentRepository, 'getFinancialOverview').mockResolvedValue({
        grossSettledCollectionsINR: 7696,
        totalRefundedINR: 598,
        netCollectionsINR: 7098,
        totalLedgerRecords: 24,
      });

      vi.spyOn(paymentRepository, 'getTransactions').mockImplementation(async (filter) => {
        if (filter?.paymentMethod === 'netbanking') {
          return {
            items: [
              {
                id: 'pay-nb-only',
                bookingId: 'bk-nb-1',
                bookingRef: 'BK-NB1',
                customerId: 'c1',
                customerName: 'Test Filter Row',
                customerPhoneMasked: '',
                serviceCategory: 'Cook',
                feeType: 'BOOKING_FEE',
                feeDescription: 'Booking Fee',
                amountINR: 500,
                paymentMethod: 'netbanking',
                gatewayRef: 'pay_nb',
                status: 'REFUND_PENDING',
                refundStatus: 'REFUND_PENDING',
                timestamp: '2026-11-17T04:02:00.000Z',
                breakdown: { baseAmount: 423.73, gstAmount: 76.27, platformCommission: 423.73 },
              },
            ],
            totalCount: 1,
            page: 1,
            pageSize: 10,
            totalPages: 1,
            totalGrossCollectionsINR: 500,
          };
        }
        return {
          items: [
            {
              id: 'pay-page1',
              bookingId: 'bk-p1',
              bookingRef: 'BK-P1',
              customerId: 'c1',
              customerName: 'Page One User',
              customerPhoneMasked: '',
              serviceCategory: 'Cook',
              feeType: 'BOOKING_FEE',
              feeDescription: 'Booking Fee',
              amountINR: 49,
              paymentMethod: 'upi',
              gatewayRef: 'pay_p1',
              status: 'PAID',
              timestamp: '2026-12-09T09:00:00.000Z',
              breakdown: { baseAmount: 41.53, gstAmount: 7.47, platformCommission: 41.53 },
            },
          ],
          totalCount: 24,
          page: 1,
          pageSize: 10,
          totalPages: 3,
          totalGrossCollectionsINR: 49,
        };
      });

      renderWithProviders(<PaymentsListPage />);

      expect(await screen.findByText('₹7,696.00')).toBeInTheDocument();
      const exportCsvBtn = screen.getByRole('button', { name: /^Export CSV$/i });
      const exportExcelBtn = screen.getByRole('button', { name: /^Export Excel$/i });
      expect(exportCsvBtn).toBeInTheDocument();
      expect(exportExcelBtn).toBeInTheDocument();
      expect(exportCsvBtn).toHaveStyle({
        border: '1px solid var(--color-border)',
        backgroundColor: 'var(--color-surface)',
        color: 'var(--color-text-primary)',
      });
      expect(exportExcelBtn).toHaveStyle({
        border: '1px solid var(--color-border)',
        backgroundColor: 'var(--color-surface)',
        color: 'var(--color-text-primary)',
      });
      expect(screen.queryByText(/Export CSV \(Backend\)/i)).not.toBeInTheDocument();
      expect(screen.getByText('₹598.00')).toBeInTheDocument();
      expect(screen.getByText('₹7,098.00')).toBeInTheDocument();
      expect(screen.getByText('24')).toBeInTheDocument();

      // Apply channel filter -> table shows 1 filtered row (500), KPI cards remain authoritatively 7696 / 598 / 7098 / 24
      const methodSelect = screen.getByTestId('payments-method-filter');
      fireEvent.change(methodSelect, { target: { value: 'netbanking' } });

      expect(await screen.findByText('Test Filter Row')).toBeInTheDocument();
      expect(screen.getByText('₹7,696.00')).toBeInTheDocument();
      expect(screen.getByText('₹598.00')).toBeInTheDocument();
      expect(screen.getByText('₹7,098.00')).toBeInTheDocument();
      expect(screen.getByText('24')).toBeInTheDocument();

      // Verify fallback path excludes REFUND_PENDING from totalRefundedINR and net deduction is single-counted
      vi.restoreAllMocks();
      clearCustomerRegistryCache();
      clearBookingRegistryCache();

      vi.spyOn(httpClient, 'get').mockImplementation(async (url: string, config?: any) => {
        if (url === '/admin/reports/payment-collections') {
          throw new Error('Temporary report timeout');
        }
        if (url === '/admin/customers') {
          return { data: { data: [], meta: { total: 0, page: 1, limit: 100, totalPages: 1 } } } as any;
        }
        if (url === '/admin/bookings') {
          return { data: { data: [], meta: { total: 0, page: 1, limit: 100, totalPages: 1 } } } as any;
        }
        if (url === '/admin/payments') {
          if (config?.params?.limit === 1) {
            return { data: { data: [], meta: { total: 4 } } } as any;
          }
          const pageNum = Number(config?.params?.page || 1);
          if (pageNum === 1) {
            return {
              data: {
                data: [
                  { id: 'p-1', bookingId: 'b-1', status: 'SUCCEEDED', amountMinor: 409800, currency: 'INR', createdAt: '2026-12-09T09:00:00.000Z' },
                  { id: 'p-2', bookingId: 'b-2', status: 'REFUND_PENDING', amountMinor: 300000, currency: 'INR', refundStatus: 'REFUND_PENDING', createdAt: '2026-11-17T04:02:00.000Z' },
                ],
                meta: { total: 4, page: 1, limit: 2, totalPages: 2 },
              },
            } as any;
          }
          return {
            data: {
              data: [
                { id: 'p-3', bookingId: 'b-3', status: 'REFUNDED', amountMinor: 59800, currency: 'INR', refundStatus: 'REFUNDED', createdAt: '2026-12-04T04:00:00.000Z' },
                { id: 'p-4', bookingId: 'b-4', status: 'FAILED', amountMinor: 159800, currency: 'INR', createdAt: '2026-12-04T04:22:00.000Z' },
              ],
              meta: { total: 4, page: 2, limit: 2, totalPages: 2 },
            },
          } as any;
        }
        return { data: {} } as any;
      });

      const realRepo = new RealPaymentRepository();
      const fallbackOverview = await realRepo.getFinancialOverview();
      expect(fallbackOverview.grossSettledCollectionsINR).toBe(7696);
      expect(fallbackOverview.totalRefundedINR).toBe(598);
      expect(fallbackOverview.netCollectionsINR).toBe(7098);
      expect(fallbackOverview.totalLedgerRecords).toBe(4);

      // Multi-page export includes matching records across page 1 + page 2 without dropping page 2
      const multiPageCsv = await realRepo.exportPaymentsCsv(undefined, undefined, { status: 'ALL', feeType: 'BOOKING_FEE' });
      expect(multiPageCsv).toContain('p-1');
      expect(multiPageCsv).toContain('p-2');
      expect(multiPageCsv).toContain('p-3');
      expect(multiPageCsv).toContain('p-4');
    });

    it('accurately converts ISO Z, Unix seconds, Unix ms, null timestamps, avoids double IST conversion, and deduplicates multi-page exports', async () => {
      // 1. Exact IST conversion matching audit requirement example
      expect(formatExportDateTimeIST('2026-10-09T04:42:24.245Z')).toBe('09 Oct 2026, 10:12:24 AM IST');
      // Unix seconds & milliseconds for 2026-10-09T04:42:24Z
      const unixSec = Math.floor(Date.parse('2026-10-09T04:42:24Z') / 1000);
      const unixMs = Date.parse('2026-10-09T04:42:24.245Z');
      expect(formatExportDateTimeIST(unixSec)).toBe('09 Oct 2026, 10:12:24 AM IST');
      expect(formatExportDateTimeIST(unixMs)).toBe('09 Oct 2026, 10:12:24 AM IST');
      // Prevent double timezone conversion
      expect(formatExportDateTimeIST('09 Oct 2026, 10:12:24 AM IST')).toBe('09 Oct 2026, 10:12:24 AM IST');
      // Null/empty/invalid handling & date-only preservation
      expect(formatExportDateTimeIST(null)).toBe('—');
      expect(formatExportDateTimeIST(undefined)).toBe('—');
      expect(formatExportDateTimeIST('not-a-date')).toBe('—');
      expect(formatExportDateTimeIST('2026-10-09')).toBe('09 Oct 2026');

      // 2. Backend raw CSV conversion deduplicates by payment_id and strips raw Z timestamps / paise headers
      const rawBackendCsv = [
        'payment_id,booking_id,status,amount_minor,currency,receipt_number,provider_order_id,provider_payment_id,paid_at,refund_status,refunded_at,created_at',
        '01a11ef8-2cb6,01b1,SUCCEEDED,50000,INR,RCPT-1,1234567890123456,pay_1,2026-10-09T04:42:24.245Z,,,2026-10-09T04:42:23.286Z',
        '01a11ef8-2cb6,01b1,SUCCEEDED,50000,INR,RCPT-1,1234567890123456,pay_1,2026-10-09T04:42:24.245Z,,,2026-10-09T04:42:23.286Z',
        '01a1e7ab-6e19,01b2,REFUND_PENDING,50000,INR,RCPT-2,order_2,pay_2,2026-11-17T04:02:00.000Z,REFUND_PENDING,,2026-11-17T04:01:00.000Z',
        '01a23f4a-4201,01b3,FAILED,4900,INR,,order_3,pay_3,,,,2026-12-04T04:22:00.000Z',
      ].join('\n');

      const adminCsv = formatBackendPaymentsCsvToAdminCsv(rawBackendCsv, {
        dateFrom: '2026-10-01',
        dateTo: '2026-12-14',
      });

      expect(adminCsv).not.toContain('2026-10-09T04:42:24.245Z');
      expect(adminCsv).toContain('09 Oct 2026, 10:12:24 AM IST');
      expect(adminCsv).toContain('Total Records Exported: 3 | Gross Paid Value: ₹1000.00 | Settled Refunds: ₹0.00 | Net Collections: ₹1000.00 | Pending Refunds (Unsettled): ₹500.00');
      expect(adminCsv).toContain('49.00');
      expect(adminCsv).not.toContain('50000');

      // 3. Excel text format prevents scientific notation for long numeric identifiers
      const ExcelJS = (await import('exceljs')).default;
      const longNumericBlob = await generatePaymentsExcelBlob([
        {
          id: '12345678901234567890',
          bookingId: 'b-long',
          bookingRef: '9876543210987654',
          customerId: 'c1',
          customerName: 'Test Customer',
          customerPhoneMasked: '+919876543210',
          serviceCategory: 'Cook',
          feeType: 'BOOKING_FEE',
          feeDescription: 'Booking Fee',
          amountINR: 500,
          paymentMethod: 'upi',
          gatewayRef: '9988776655443322',
          receiptNumber: '2026120900001234',
          status: 'PAID',
          createdAt: '2026-10-09T04:42:24.245Z',
          paidAt: '2026-10-09T04:42:24.245Z',
          timestamp: '2026-10-09T04:42:24.245Z',
          breakdown: { baseAmount: 423.73, gstAmount: 76.27, platformCommission: 423.73 },
        } as any,
      ]);

      const wb = new ExcelJS.Workbook();
      const buf = await new Promise<ArrayBuffer>((resolve, reject) => {
        const reader = new FileReader();
        reader.onload = () => resolve(reader.result as ArrayBuffer);
        reader.onerror = () => reject(reader.error);
        reader.readAsArrayBuffer(longNumericBlob);
      });
      await wb.xlsx.load(buf);
      const sheet = wb.getWorksheet('Payments Ledger');
      const dataRow = sheet?.getRow(8);
      expect(dataRow?.getCell(1).numFmt).toBe('@');
      expect(dataRow?.getCell(4).numFmt).toBe('@');
      expect(dataRow?.getCell(13).numFmt).toBe('@');
      expect(dataRow?.getCell(14).numFmt).toBe('@');
      expect(dataRow?.getCell(11).value).toBe('09 Oct 2026, 10:12:24 AM IST');
    });
  });
});
