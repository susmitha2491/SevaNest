import { describe, it, expect, vi, beforeEach } from 'vitest';
import { render, screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { MemoryRouter } from 'react-router-dom';
import { httpClient } from '../core/api/httpClient';
import {
  NetworkError,
  ServerFailureError,
  TimeoutError,
  ValidationError,
} from '../core/errors/DomainError';
import { useAuthStore } from '../core/auth/authStore';
import { PERMISSIONS } from '../core/rbac/permissions';
import {
  RealPaymentRepository,
  buildRefundOperationSignature,
  paymentRepository,
} from '../features/payments/data/paymentRepository';
import { RefundProcessingModal } from '../features/payments/presentation/RefundProcessingModal';
import { PaymentsListPage } from '../features/payments/presentation/PaymentsListPage';
import { PaymentTransaction } from '../features/payments/domain/types';

function makeTransaction(overrides: Partial<PaymentTransaction> = {}): PaymentTransaction {
  return {
    id: '01a1e7ab-6e19-71ac-b565-4d320ba468f5',
    customerId: 'CUST-100',
    customerName: 'Anand Sharma',
    customerPhoneMasked: '+91 98765 43210',
    bookingRef: 'BK-5EB0073E',
    bookingId: 'bk-5eb0073e',
    serviceCategory: 'Cook',
    feeType: 'BOOKING_FEE',
    feeCode: 'BOOKING_FEE',
    feeDescription: 'Booking Fee',
    amountINR: 500,
    amountMinor: 50000,
    paymentMethod: 'upi',
    gatewayRef: 'pay_test_123',
    status: 'PAID',
    timestamp: '2026-12-01T10:00:00.000Z',
    breakdown: {
      baseAmount: 423.73,
      gstAmount: 76.27,
      platformCommission: 500,
    },
    ...overrides,
  };
}

describe('Refund Idempotency-Key Enforcement & Retry Lifecycle', () => {
  beforeEach(() => {
    vi.restoreAllMocks();
    useAuthStore.setState({
      user: {
        id: 'super-admin-1',
        name: 'Super Admin',
        email: 'sevanest@admin.in',
        role: 'SUPER_ADMIN',
        permissions: [
          PERMISSIONS.PAYMENTS_VIEW,
          PERMISSIONS.REFUNDS_MANAGE,
          PERMISSIONS.PAYMENT_MANAGE,
        ],
      },
      accessToken: 'test-token',
      isAuthenticated: true,
      isInitialized: true,
    });
  });

  it('builds deterministic operation signatures incorporating paymentId and complete RefundDto (approval + reason)', () => {
    const sig1 = buildRefundOperationSignature('pay-1', {
      approval: 'APPROVE',
      reason: 'Customer cancelled booking',
    });
    const sig2 = buildRefundOperationSignature('pay-2', {
      approval: 'APPROVE',
      reason: 'Customer cancelled booking',
    });
    const sig3 = buildRefundOperationSignature('pay-1', {
      approval: 'APPROVE',
      reason: 'Updated cancellation reason',
    });

    expect(sig1).toContain('pay-1');
    expect(sig1).toContain('APPROVE');
    expect(sig1).toContain('Customer cancelled booking');
    expect(sig1).not.toBe(sig2);
    expect(sig1).not.toBe(sig3);
  });

  it('sends Idempotency-Key header (8-100 chars) via fallback generation when no key is passed and preserves payload', async () => {
    vi.spyOn(httpClient, 'get').mockResolvedValue({ data: [] } as never);
    const postSpy = vi.spyOn(httpClient, 'post').mockResolvedValue({
      data: {
        id: 'pay-fallback-01',
        status: 'REFUNDED',
        refundStatus: 'REFUNDED',
        amountMinor: 50000,
      },
    } as never);

    const repo = new RealPaymentRepository();
    await repo.processRefund('pay-fallback-01', {
      approval: 'APPROVE',
      reason: 'Customer requested cancellation',
    });
    await repo.processRefund('pay-fallback-02', {
      approval: 'APPROVE',
      reason: 'Customer requested cancellation',
    });

    expect(postSpy).toHaveBeenCalledTimes(2);
    const firstConfig = postSpy.mock.calls[0]?.[2] as { headers?: Record<string, string>; idempotencyKey?: string };
    const secondConfig = postSpy.mock.calls[1]?.[2] as { headers?: Record<string, string>; idempotencyKey?: string };

    const key1 = firstConfig?.headers?.['Idempotency-Key'];
    const key2 = secondConfig?.headers?.['Idempotency-Key'];

    expect(typeof key1).toBe('string');
    expect(key1!.length).toBeGreaterThanOrEqual(8);
    expect(key1!.length).toBeLessThanOrEqual(100);
    expect(firstConfig.idempotencyKey).toBe(key1);
    expect(postSpy.mock.calls[0]?.[1]).toEqual({
      approval: 'APPROVE',
      reason: 'Customer requested cancellation',
    });

    expect(typeof key2).toBe('string');
    expect(key2).not.toBe(key1);
  });

  it('reuses the exact same Idempotency-Key on modal retries after network, timeout, and 5xx server failures', async () => {
    const user = userEvent.setup();
    const txn = makeTransaction();
    const capturedKeys: string[] = [];

    const onConfirmRefund = vi
      .fn()
      .mockImplementationOnce(async (_id, _dto, options) => {
        capturedKeys.push(options!.idempotencyKey!);
        throw new NetworkError('Network drop while contacting server.');
      })
      .mockImplementationOnce(async (_id, _dto, options) => {
        capturedKeys.push(options!.idempotencyKey!);
        throw new TimeoutError('Gateway timeout exceeded.');
      })
      .mockImplementationOnce(async (_id, _dto, options) => {
        capturedKeys.push(options!.idempotencyKey!);
        throw new ServerFailureError('Ambiguous 502 Bad Gateway response.');
      })
      .mockImplementationOnce(async (_id, _dto, options) => {
        capturedKeys.push(options!.idempotencyKey!);
      });

    render(
      <RefundProcessingModal
        transaction={txn}
        isOpen={true}
        onClose={vi.fn()}
        onConfirmRefund={onConfirmRefund}
      />
    );

    await user.type(screen.getByLabelText(/Operational Justification Reason/i), 'Customer cancelled early');
    await user.click(screen.getByRole('checkbox'));

    // 1st attempt -> NetworkError
    await user.click(screen.getByRole('button', { name: /Confirm & Authorize Refund/i }));
    expect(await screen.findByText(/Network drop while contacting server/i)).toBeInTheDocument();

    // 2nd attempt (retry) -> TimeoutError
    await user.click(screen.getByRole('button', { name: /Confirm & Authorize Refund/i }));
    expect(await screen.findByText(/Gateway timeout exceeded/i)).toBeInTheDocument();

    // 3rd attempt (retry) -> 5xx ServerFailureError
    await user.click(screen.getByRole('button', { name: /Confirm & Authorize Refund/i }));
    expect(await screen.findByText(/Ambiguous 502 Bad Gateway/i)).toBeInTheDocument();

    // 4th attempt (retry) -> Succeeds
    await user.click(screen.getByRole('button', { name: /Confirm & Authorize Refund/i }));

    await waitFor(() => expect(onConfirmRefund).toHaveBeenCalledTimes(4));
    expect(capturedKeys).toHaveLength(4);
    expect(new Set(capturedKeys).size).toBe(1);
    expect(capturedKeys[0]).toMatch(/^refund_/);
  });

  it('generates a fresh Idempotency-Key when reason changes, modal reopens, or refund targets a new transaction', async () => {
    const user = userEvent.setup();
    const capturedKeys: string[] = [];
    const onClose = vi.fn();

    const onConfirmRefund = vi
      .fn()
      .mockImplementationOnce(async (_id, _dto, options) => {
        capturedKeys.push(options!.idempotencyKey!);
        throw new ValidationError('Invalid operational reason.');
      })
      .mockImplementation(async (_id, _dto, options) => {
        capturedKeys.push(options!.idempotencyKey!);
      });

    const txn1 = makeTransaction({ id: 'pay-op-1' });
    const txn2 = makeTransaction({ id: 'pay-op-2', bookingRef: 'BK-NEW-02' });

    const { rerender } = render(
      <RefundProcessingModal
        transaction={txn1}
        isOpen={true}
        onClose={onClose}
        onConfirmRefund={onConfirmRefund}
      />
    );

    const reasonInput = screen.getByLabelText(/Operational Justification Reason/i);
    await user.type(reasonInput, 'Initial reason text');
    await user.click(screen.getByRole('checkbox'));
    await user.click(screen.getByRole('button', { name: /Confirm & Authorize Refund/i }));
    await screen.findByText(/Invalid operational reason/i);

    // Editing reason produces a different refund DTO signature -> fresh key
    await user.clear(reasonInput);
    await user.type(reasonInput, 'Revised approved refund reason');
    await user.click(screen.getByRole('button', { name: /Confirm & Authorize Refund/i }));
    await waitFor(() => expect(onConfirmRefund).toHaveBeenCalledTimes(2));

    // Close and reopen for the same transaction -> genuinely new operation -> fresh key
    rerender(
      <RefundProcessingModal
        transaction={txn1}
        isOpen={false}
        onClose={onClose}
        onConfirmRefund={onConfirmRefund}
      />
    );
    rerender(
      <RefundProcessingModal
        transaction={txn1}
        isOpen={true}
        onClose={onClose}
        onConfirmRefund={onConfirmRefund}
      />
    );

    await user.type(screen.getByLabelText(/Operational Justification Reason/i), 'Revised approved refund reason');
    await user.click(screen.getByRole('checkbox'));
    await user.click(screen.getByRole('button', { name: /Confirm & Authorize Refund/i }));
    await waitFor(() => expect(onConfirmRefund).toHaveBeenCalledTimes(3));

    // Different transaction -> fresh key
    rerender(
      <RefundProcessingModal
        transaction={txn2}
        isOpen={true}
        onClose={onClose}
        onConfirmRefund={onConfirmRefund}
      />
    );
    await user.type(screen.getByLabelText(/Operational Justification Reason/i), 'New payment refund');
    await user.click(screen.getByRole('checkbox'));
    await user.click(screen.getByRole('button', { name: /Confirm & Authorize Refund/i }));
    await waitFor(() => expect(onConfirmRefund).toHaveBeenCalledTimes(4));

    expect(new Set(capturedKeys).size).toBe(4);
  });

  it('forwards modal Idempotency-Key end-to-end through PaymentsListPage to paymentRepository.processRefund', async () => {
    const user = userEvent.setup();
    const txn = makeTransaction({ id: 'pay-e2e-01', status: 'PAID' });

    vi.spyOn(paymentRepository, 'getTransactions').mockResolvedValue({
      items: [txn],
      totalCount: 1,
      page: 1,
      pageSize: 10,
      totalPages: 1,
      totalGrossCollectionsINR: 500,
    });
    vi.spyOn(paymentRepository, 'getFinancialOverview').mockResolvedValue({
      grossSettledCollectionsINR: 500,
      totalLedgerRecords: 1,
      totalRefundedINR: 0,
      netCollectionsINR: 500,
    });
    const processSpy = vi
      .spyOn(paymentRepository, 'processRefund')
      .mockRejectedValueOnce(new TimeoutError('Upstream timeout'))
      .mockResolvedValueOnce({ ...txn, status: 'REFUNDED', refundStatus: 'REFUNDED' });

    const qc = new QueryClient({
      defaultOptions: { queries: { retry: false, gcTime: 0 } },
    });

    render(
      <QueryClientProvider client={qc}>
        <MemoryRouter>
          <PaymentsListPage />
        </MemoryRouter>
      </QueryClientProvider>
    );

    const refundButtons = await screen.findAllByRole('button', { name: /^Refund$/i });
    await user.click(refundButtons[0]);

    await user.type(screen.getByLabelText(/Operational Justification Reason/i), 'Authorized E2E refund retry test');
    await user.click(screen.getByRole('checkbox'));

    // First attempt times out
    await user.click(screen.getByRole('button', { name: /Confirm & Authorize Refund/i }));
    const refundDialog = screen.getByRole('dialog');
    expect(await within(refundDialog).findByText(/Upstream timeout/i)).toBeInTheDocument();

    // Retry reuses exact same key
    await user.click(screen.getByRole('button', { name: /Confirm & Authorize Refund/i }));
    await waitFor(() => expect(processSpy).toHaveBeenCalledTimes(2));

    const opts1 = processSpy.mock.calls[0]?.[2];
    const opts2 = processSpy.mock.calls[1]?.[2];
    expect(opts1?.idempotencyKey).toMatch(/^refund_/);
    expect(opts2?.idempotencyKey).toBe(opts1?.idempotencyKey);
  });
});
