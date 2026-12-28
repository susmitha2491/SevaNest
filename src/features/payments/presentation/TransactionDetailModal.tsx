/* global HTMLDivElement */
import React, { useState, useEffect, useRef } from 'react';
import { Link } from 'react-router-dom';
import {
  X,
  Receipt,
  User,
  RotateCcw,
  CreditCard,
  RefreshCw,
  CheckCircle2,
  AlertTriangle,
  ShieldCheck,
  Copy,
  Check,
  Clock,
  ExternalLink,
} from 'lucide-react';
import { PaymentTransaction, RefundDiagnosticContext } from '../domain/types';
import { StatusBadge } from '../../../shared/components/StatusBadge/StatusBadge';
import { formatCurrencyINR } from '../../../shared/formatters/currency';
import { formatDateTimeIST } from '../../../shared/formatters/dateTime';
import { getCustomerPhone, fetchCustomerUnmaskedPhone } from '../../../core/utils/phoneDirectory';
import {
  paymentRepository,
  fetchRefundDiagnosticContext,
  resolveKnownRefundActor,
} from '../data/paymentRepository';
import { env } from '../../../core/config/env';
import { useAuthStore } from '../../../core/auth/authStore';
import { PERMISSIONS, hasPermission } from '../../../core/rbac/permissions';
import { useBodyScrollLock } from '../../../shared/hooks/useBodyScrollLock';
import { useDialogA11y } from '../../../shared/hooks/useDialogA11y';
import { MaskedPhoneText } from '../../../shared/components/MaskedPhoneText';


interface TransactionDetailModalProps {
  transaction: PaymentTransaction | null;
  isOpen: boolean;
  onClose: () => void;
  onProcessRefund?: (transaction: PaymentTransaction) => void;
  onInitiateRefund?: (transaction: PaymentTransaction) => void;
  onVerifyPaymentStatus?: (transaction: PaymentTransaction) => Promise<void>;
  onReconcile?: (transaction: PaymentTransaction) => Promise<void>;
  isVerifying?: boolean;
  isReconciling?: boolean;
  isProcessingRefund?: boolean;
  feedback?: { type: 'success' | 'error' | 'info'; message: string } | null;
}

export const TransactionDetailModal: React.FC<TransactionDetailModalProps> = ({
  transaction,
  isOpen,
  onClose,
  onProcessRefund,
  onInitiateRefund,
  onVerifyPaymentStatus,
  onReconcile,
  isVerifying = false,
  isReconciling = false,
  isProcessingRefund = false,
  feedback = null,
}) => {
  const { user } = useAuthStore();
  const canRefund = hasPermission(user?.permissions, PERMISSIONS.REFUNDS_MANAGE);
  const canManagePayment = hasPermission(user?.permissions, PERMISSIONS.PAYMENT_MANAGE);
  const canViewBookings = hasPermission(user?.permissions, PERMISSIONS.BOOKINGS_VIEW);
  const canViewAudit = hasPermission(user?.permissions, PERMISSIONS.AUDIT_VIEW);

  const verifyAction = onVerifyPaymentStatus || onReconcile;
  const isVerifyingStatus = isVerifying || isReconciling;
  const refundAction = onProcessRefund || onInitiateRefund;

  const dialogRef = useRef<HTMLDivElement>(null);
  // Global reference-counted modal scroll lock
  useBodyScrollLock(isOpen && Boolean(transaction));
  useDialogA11y(dialogRef, {
    isOpen: isOpen && Boolean(transaction),
    onClose,
    isBusy: isVerifyingStatus || isProcessingRefund,
  });

  const [resolvedContact, setResolvedContact] = useState<string | undefined>(() => {
    if (!transaction) return undefined;
    const phone = transaction.customerPhone;
    if (phone && !phone.includes('*')) return phone;
    const masked = transaction.customerPhoneMasked;
    if (masked && !masked.includes('*')) return masked;
    const fromDirectory = getCustomerPhone(transaction.customerId);
    if (fromDirectory && !fromDirectory.includes('*')) return fromDirectory;
    return undefined;
  });

  const [copiedField, setCopiedField] = useState<string | null>(null);
  const [isAlertDismissed, setIsAlertDismissed] = useState(false);
  const [refundContext, setRefundContext] = useState<RefundDiagnosticContext | null>(null);

  useEffect(() => {
    setIsAlertDismissed(false);
  }, [feedback]);

  useEffect(() => {
    const isRefRelated = Boolean(
      transaction &&
        (transaction.status === 'REFUND_PENDING' ||
          transaction.refundStatus === 'REFUND_PENDING' ||
          transaction.status === 'REFUNDED' ||
          transaction.refundStatus === 'REFUNDED' ||
          transaction.status === 'REFUND_FAILED' ||
          transaction.refundStatus === 'REFUND_FAILED' ||
          transaction.refund)
    );
    if (!isOpen || !transaction || !isRefRelated || env.VITE_USE_MOCK_AUTH) {
      setRefundContext(null);
      return;
    }

    let isSubscribed = true;
    fetchRefundDiagnosticContext(transaction.id, {
      canViewAudit,
      refundedByUserId: transaction.refund?.refundedByUserId || null,
    })
      .then((ctx) => {
        if (isSubscribed) {
          setRefundContext(ctx);
        }
      })
      .catch(() => {
        if (isSubscribed) {
          setRefundContext(null);
        }
      });

    return () => {
      isSubscribed = false;
    };
  }, [isOpen, transaction, canViewAudit]);

  useEffect(() => {
    if (!isOpen || !transaction) {
      setResolvedContact(undefined);
      return;
    }

    const currentPhone = transaction.customerPhone;
    if (currentPhone && !currentPhone.includes('*')) {
      setResolvedContact(currentPhone);
      return;
    }
    const masked = transaction.customerPhoneMasked;
    if (masked && !masked.includes('*')) {
      setResolvedContact(masked);
      return;
    }

    let isSubscribed = true;
    (async () => {
      const fromDir = getCustomerPhone(transaction.customerId);
      if (fromDir && !fromDir.includes('*')) {
        if (isSubscribed) setResolvedContact(fromDir);
        return;
      }

      if (!env.VITE_USE_MOCK_AUTH && transaction.customerId && !transaction.customerId.startsWith('Customer')) {
        const full = await fetchCustomerUnmaskedPhone(transaction.customerId);
        if (isSubscribed && full && !full.includes('*')) {
          setResolvedContact(full);
          return;
        }
      }

      if (!env.VITE_USE_MOCK_AUTH) {
        try {
          const refreshed = await paymentRepository.getTransactionById(transaction.id);
          const refPhone =
            refreshed?.customerPhone ||
            (refreshed?.customerPhoneMasked && !refreshed.customerPhoneMasked.includes('*')
              ? refreshed.customerPhoneMasked
              : undefined);
          if (isSubscribed && refPhone && !refPhone.includes('*')) {
            setResolvedContact(refPhone);
          }
        } catch {
          // Fallback gracefully
        }
      }
    })();

    return () => {
      isSubscribed = false;
    };
  }, [isOpen, transaction]);

  if (!isOpen || !transaction) return null;


  const isRefundPending = transaction.status === 'REFUND_PENDING' || transaction.refundStatus === 'REFUND_PENDING';
  const isRefunded = transaction.status === 'REFUNDED' || transaction.refundStatus === 'REFUNDED';
  const isRefundFailed = transaction.status === 'REFUND_FAILED' || transaction.refundStatus === 'REFUND_FAILED';
  const isRefundRelated = isRefundPending || isRefunded || isRefundFailed || Boolean(transaction.refund);

  const handleCopy = (text: string, fieldName: string) => {
    navigator.clipboard.writeText(text);
    setCopiedField(fieldName);
    setTimeout(() => setCopiedField(null), 2000);
  };

  return (
    <div
      className="modal-backdrop"
      style={{
        position: 'fixed',
        inset: 0,
        backgroundColor: 'rgba(15, 23, 42, 0.65)',
        display: 'flex',
        alignItems: 'center',
        justifyContent: 'center',
        zIndex: 1000,
        padding: 'var(--space-4)',
        backdropFilter: 'blur(3px)',
        overscrollBehavior: 'contain',
      }}
      role="dialog"
      aria-modal="true"
      aria-labelledby="txn-modal-title"
    >
      <div ref={dialogRef} className="txn-detail-modal-content">
        {/* Header */}
        <div className="modal-header-container">
          <div className="modal-header-content" style={{ display: 'flex', flexDirection: 'column', gap: '6px', width: '100%' }}>
            <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', width: '100%', gap: '8px', flexWrap: 'wrap' }}>
              <div style={{ display: 'flex', alignItems: 'center', gap: '8px', minWidth: 0, flex: 1 }}>
                <Receipt size={18} color="var(--color-brand-600)" style={{ flexShrink: 0 }} />
                <h2
                  id="txn-modal-title"
                  style={{
                    fontSize: 'var(--font-size-md)',
                    fontWeight: 800,
                    color: 'var(--color-navy)',
                    margin: 0,
                    wordBreak: 'break-all',
                  }}
                >
                  Transaction: {transaction.id}
                </h2>
                <button
                  type="button"
                  onClick={() => handleCopy(transaction.id, 'txn-id')}
                  style={{
                    background: 'none',
                    border: 'none',
                    cursor: 'pointer',
                    color: 'var(--color-text-secondary)',
                    padding: '2px',
                    display: 'inline-flex',
                    alignItems: 'center',
                  }}
                  title="Click to copy Transaction ID"
                  aria-label="Copy Transaction ID"
                >
                  {copiedField === 'txn-id' ? <Check size={14} color="#16a34a" /> : <Copy size={14} />}
                </button>
              </div>
              <div style={{ display: 'flex', alignItems: 'center', gap: '8px', flexShrink: 0 }}>
                <StatusBadge status={transaction.status} />
              </div>
            </div>

            {/* Sub-header Context Chips */}
            <div style={{ display: 'flex', alignItems: 'center', gap: '8px', flexWrap: 'wrap', fontSize: '11px', color: 'var(--color-text-secondary)' }}>
              <div style={{ display: 'inline-flex', alignItems: 'center', gap: '4px' }}>
                <span>Booking:</span>
                {canViewBookings && transaction.bookingId ? (
                  <Link
                    to={`/bookings?search=${encodeURIComponent(transaction.bookingRef)}`}
                    style={{
                      fontFamily: 'monospace',
                      fontWeight: 700,
                      color: 'var(--color-brand-600)',
                      textDecoration: 'none',
                      display: 'inline-flex',
                      alignItems: 'center',
                      gap: '2px',
                    }}
                    onClick={onClose}
                    title="View linked booking"
                  >
                    <span>{transaction.bookingRef}</span>
                    <ExternalLink size={10} />
                  </Link>
                ) : (
                  <strong style={{ fontFamily: 'monospace' }}>{transaction.bookingRef}</strong>
                )}
              </div>

              <span>•</span>
              <span>Category: <strong>{transaction.serviceCategory}</strong></span>
            </div>
          </div>

          <button
            onClick={onClose}
            className="modal-close-btn"
            type="button"
            aria-label="Close transaction details modal"
            title="Close transaction details modal"
          >
            <X size={18} />
          </button>
        </div>

        {/* Concise Inline Alert / Feedback Banner (Requirement 9) */}
        {feedback && !isAlertDismissed && (
          <div
            role="status"
            data-testid="modal-feedback-banner"
            style={{
              margin: '8px 20px 0',
              padding: '8px 12px',
              borderRadius: 'var(--radius-md)',
              backgroundColor:
                feedback.type === 'error'
                  ? '#fff1f2'
                  : feedback.type === 'info'
                  ? '#fefce8'
                  : '#f0fdf4',
              border: `1px solid ${
                feedback.type === 'error'
                  ? '#fecdd3'
                  : feedback.type === 'info'
                  ? '#fef08a'
                  : '#bbf7d0'
              }`,
              color:
                feedback.type === 'error'
                  ? '#9f1239'
                  : feedback.type === 'info'
                  ? '#854d0e'
                  : '#166534',
              fontSize: 'var(--font-size-xs)',
              fontWeight: 500,
              display: 'flex',
              alignItems: 'center',
              justifyContent: 'space-between',
              gap: '8px',
              lineHeight: 1.4,
              flexShrink: 0,
            }}
          >
            <div style={{ display: 'flex', alignItems: 'center', gap: '8px' }}>
              {feedback.type === 'error' ? (
                <AlertTriangle size={15} style={{ flexShrink: 0 }} />
              ) : feedback.type === 'info' ? (
                <AlertTriangle size={15} style={{ flexShrink: 0 }} />
              ) : (
                <CheckCircle2 size={15} style={{ flexShrink: 0 }} />
              )}
              <span>{feedback.message}</span>
            </div>
            <button
              type="button"
              onClick={() => setIsAlertDismissed(true)}
              style={{
                background: 'none',
                border: 'none',
                cursor: 'pointer',
                color: 'inherit',
                opacity: 0.7,
                padding: '2px',
                display: 'flex',
                alignItems: 'center',
              }}
              aria-label="Dismiss alert"
            >
              <X size={13} />
            </button>
          </div>
        )}

        {/* Scrollable Content Body (Requirement 3, 5, 6, 7, 8) */}
        <div
          className="modal-scrollable-body"
          data-testid="txn-modal-scrollable-body"
          style={{
            padding: '16px 20px 24px',
            overflowY: 'auto',
            overflowX: 'hidden',
            flex: '1 1 auto',
            minHeight: 0,
            display: 'flex',
            flexDirection: 'column',
            gap: '14px',
            overscrollBehavior: 'contain',
          }}
        >
          {/* Section 1: Transaction Summary */}
          {(() => {
            const st = String(transaction.status || '').toUpperCase();
            const isFailedAttempt = st === 'PAYMENT_FAILED' || st === 'FAILED';
            const isPendingCapture = st === 'PENDING' || st === 'CREATED';
            const summaryTitle = isFailedAttempt
              ? 'Attempted Charge (Not Collected)'
              : isPendingCapture
              ? 'Pending Charge (Awaiting Settlement)'
              : 'Gross Platform Collection';
            const summaryNote = isFailedAttempt
              ? '₹0.00 captured — payment failed prior to settlement.'
              : isPendingCapture
              ? '₹0.00 settled — awaiting payment gateway confirmation.'
              : null;
            const timeLabel = isFailedAttempt
              ? 'Attempted'
              : isPendingCapture
              ? 'Created'
              : 'Recorded';

            return (
              <div
                data-testid="txn-summary-card"
                style={{
                  padding: '14px 16px',
                  backgroundColor: '#f8fafc',
                  borderRadius: 'var(--radius-lg)',
                  border: '1px solid var(--color-border)',
                  display: 'flex',
                  justifyContent: 'space-between',
                  alignItems: 'center',
                  flexWrap: 'wrap',
                  gap: '12px',
                  flexShrink: 0,
                }}
              >
                <div>
                  <span style={{ fontSize: '11px', color: 'var(--color-text-secondary)', textTransform: 'uppercase', fontWeight: 700, letterSpacing: '0.05em' }}>
                    {summaryTitle}
                  </span>
                  <div style={{ fontSize: '24px', fontWeight: 800, color: isFailedAttempt ? 'var(--color-text-secondary)' : 'var(--color-brand-700)', lineHeight: 1.2 }}>
                    {formatCurrencyINR(transaction.amountINR)}
                  </div>
                  <div style={{ fontSize: 'var(--font-size-xs)', color: 'var(--color-text-secondary)', marginTop: '2px' }}>
                    {transaction.feeDescription}
                  </div>
                  {summaryNote && (
                    <div style={{ fontSize: '11px', color: isFailedAttempt ? '#b91c1c' : '#92400e', fontWeight: 600, marginTop: '2px' }}>
                      {summaryNote}
                    </div>
                  )}
                </div>

                <div style={{ textAlign: 'right', fontSize: '11px', color: 'var(--color-text-secondary)', display: 'flex', flexDirection: 'column', gap: '3px' }}>
                  <div>
                    <span>Fee Type: </span>
                    <strong style={{ color: 'var(--color-text-primary)' }}>{(transaction.feeCode || transaction.feeType).replace(/_/g, ' ')}</strong>
                  </div>
                  <div>
                    <span>Receipt: </span>
                    <span style={{ fontFamily: 'monospace', fontWeight: 600 }}>{transaction.receiptNumber || 'N/A'}</span>
                  </div>
                  <div>
                    <Clock size={11} style={{ display: 'inline', marginRight: '4px', verticalAlign: 'middle' }} />
                    <span>{timeLabel}: {formatDateTimeIST(transaction.paidAt || transaction.createdAt || transaction.timestamp)}</span>
                  </div>
                </div>
              </div>
            );
          })()}

          {/* Section 2: Customer and Booking */}
          <div
            style={{
              padding: '12px 16px',
              backgroundColor: 'var(--color-surface)',
              borderRadius: 'var(--radius-lg)',
              border: '1px solid var(--color-border)',
              display: 'flex',
              flexDirection: 'column',
              gap: '10px',
              flexShrink: 0,
            }}
          >
            <div style={{ fontSize: '11px', fontWeight: 700, color: 'var(--color-text-secondary)', textTransform: 'uppercase', letterSpacing: '0.05em', display: 'flex', alignItems: 'center', gap: '4px' }}>
              <User size={13} /> Customer & Booking Context
            </div>

            <div className="txn-detail-grid-2col" style={{ fontSize: 'var(--font-size-xs)' }}>
              <div style={{ minWidth: 0 }}>
                <div style={{ color: 'var(--color-text-secondary)', fontSize: '11px' }}>Payer Profile</div>
                <div
                  style={{
                    fontWeight: 700,
                    fontSize: 'var(--font-size-sm)',
                    color: transaction.customerName === 'Customer Details Unavailable' ? 'var(--color-text-tertiary)' : 'var(--color-text-primary)',
                    marginTop: '2px',
                  }}
                >
                  {transaction.customerName}
                </div>
                <div style={{ color: 'var(--color-text-secondary)', marginTop: '2px', display: 'flex', alignItems: 'center', gap: '4px' }}>
                  <span>Contact:</span>
                  {transaction.customerName === 'Customer Details Unavailable' ? (
                    <strong style={{ color: 'var(--color-brand-600)' }}>—</strong>
                  ) : (
                    <MaskedPhoneText
                      phone={transaction.customerPhoneMasked || transaction.customerPhone}
                      unmaskedPhone={resolvedContact && !resolvedContact.includes('*') ? resolvedContact : (transaction.customerPhone && !transaction.customerPhone.includes('*') ? transaction.customerPhone : undefined)}
                      entityId={transaction.customerId}
                      entityType="customer"
                      textStyle={{ color: 'var(--color-brand-600)', fontWeight: 700 }}
                    />
                  )}
                </div>
                {transaction.customerName !== 'Customer Details Unavailable' && transaction.customerId && !transaction.customerId.startsWith('C-NA') && (
                  <div style={{ fontFamily: 'monospace', fontSize: '11px', color: 'var(--color-text-tertiary)', marginTop: '2px' }}>
                    Customer Ref: {transaction.customerId}
                  </div>
                )}
              </div>

              <div style={{ minWidth: 0 }}>
                <div style={{ color: 'var(--color-text-secondary)', fontSize: '11px' }}>Linked Service Booking</div>
                <div style={{ fontWeight: 700, marginTop: '2px' }}>
                  {transaction.bookingRef}
                </div>
                <div style={{ color: 'var(--color-text-secondary)', marginTop: '2px' }}>
                  Service Category: <strong>{transaction.serviceCategory}</strong>
                </div>
                <div style={{ color: 'var(--color-text-secondary)', marginTop: '2px' }}>
                  Classification Code: <span style={{ fontFamily: 'monospace' }}>{transaction.feeCode || transaction.feeType}</span>
                </div>
              </div>
            </div>
          </div>

          {/* Section 3: Payment Gateway Details */}
          <div
            style={{
              padding: '12px 16px',
              backgroundColor: 'var(--color-surface)',
              borderRadius: 'var(--radius-lg)',
              border: '1px solid var(--color-border)',
              display: 'flex',
              flexDirection: 'column',
              gap: '10px',
              flexShrink: 0,
            }}
          >
            <div style={{ fontSize: '11px', fontWeight: 700, color: 'var(--color-text-secondary)', textTransform: 'uppercase', letterSpacing: '0.05em', display: 'flex', alignItems: 'center', gap: '4px' }}>
              <CreditCard size={13} /> Payment Gateway Details
            </div>

            <div className="txn-detail-grid-2col" style={{ fontSize: 'var(--font-size-xs)' }}>
              <div style={{ minWidth: 0 }}>
                <div style={{ color: 'var(--color-text-secondary)', fontSize: '11px' }}>Payment Channel</div>
                <div style={{ fontWeight: 700, color: 'var(--color-text-primary)', marginTop: '2px' }}>
                  {transaction.paymentMethod}
                </div>
                {transaction.paymentMethodDetail && (
                  <div style={{ color: 'var(--color-text-secondary)', fontSize: '11px', marginTop: '2px' }}>
                    Channel Detail: <code>{transaction.paymentMethodDetail}</code>
                  </div>
                )}
              </div>

              <div style={{ display: 'flex', flexDirection: 'column', gap: '3px', minWidth: 0 }}>
                <div>
                  <span style={{ color: 'var(--color-text-secondary)' }}>Gateway Ref: </span>
                  <span style={{ fontFamily: 'monospace', fontWeight: 600, wordBreak: 'break-all' }}>{transaction.gatewayRef || 'N/A'}</span>
                </div>
                {transaction.providerPaymentId && (
                  <div>
                    <span style={{ color: 'var(--color-text-secondary)' }}>Provider Payment ID: </span>
                    <span style={{ fontFamily: 'monospace', wordBreak: 'break-all' }}>{transaction.providerPaymentId}</span>
                  </div>
                )}
                {transaction.providerOrderId && (
                  <div>
                    <span style={{ color: 'var(--color-text-secondary)' }}>Provider Order ID: </span>
                    <span style={{ fontFamily: 'monospace', wordBreak: 'break-all' }}>{transaction.providerOrderId}</span>
                  </div>
                )}
              </div>
            </div>

            {/* Failure Diagnostic Alert */}
            {(transaction.status === 'PAYMENT_FAILED' ||
              transaction.status === 'REFUND_FAILED' ||
              transaction.failureReason ||
              transaction.failureCode) && (
              <div
                data-testid="gateway-failure-diagnostics"
                style={{
                  padding: '8px 12px',
                  backgroundColor: 'var(--color-status-danger-bg)',
                  border: '1px solid var(--color-status-danger-border)',
                  borderRadius: 'var(--radius-md)',
                  fontSize: '11px',
                  display: 'flex',
                  flexDirection: 'column',
                  gap: '2px',
                  marginTop: '4px',
                }}
              >
                <div style={{ fontWeight: 700, color: 'var(--color-status-danger-text)' }}>
                  {transaction.status === 'REFUND_FAILED' ? 'Gateway Refund Failure Diagnostics' : 'Gateway Failure Diagnostics'}
                </div>
                <div style={{ color: 'var(--color-status-danger-text)', overflowWrap: 'anywhere', wordBreak: 'break-word' }}>
                  Failure Reason: <strong>{transaction.failureReason || (transaction.status === 'REFUND_FAILED' ? 'Gateway rejected the refund transaction.' : 'Transaction declined or cancelled before settlement.')}</strong>
                  {transaction.failureCode && ` (Code: ${transaction.failureCode})`}
                </div>
              </div>
            )}
          </div>

          {/* Section 4: Fee and Tax Ledger (Requirement 5 — NO CLIPPING) */}
          {(() => {
            const st = String(transaction.status || '').toUpperCase();
            const isFailedAttempt = st === 'PAYMENT_FAILED' || st === 'FAILED';
            const isPendingCapture = st === 'PENDING' || st === 'CREATED';
            const ledgerHeader = isFailedAttempt
              ? 'Attempted Fee & Tax Breakdown (INR — Not Collected)'
              : isPendingCapture
              ? 'Pending Fee & Tax Breakdown (INR — Unsettled)'
              : 'Platform Fee & Tax Calculation Ledger (INR)';
            const ledgerTotalLabel = isFailedAttempt
              ? 'Attempted Payable Amount (Not Collected)'
              : isPendingCapture
              ? 'Total Payable Amount (Pending Settlement)'
              : 'Total Invoice / Collected Amount';

            return (
              <div
                data-testid="txn-fee-tax-ledger"
                style={{
                  borderRadius: 'var(--radius-lg)',
                  border: '1px solid var(--color-border)',
                  backgroundColor: 'var(--color-surface)',
                  flexShrink: 0,
                }}
              >
                <div
                  style={{
                    padding: '8px 14px',
                    backgroundColor: 'var(--color-bg-subtle)',
                    borderBottom: '1px solid var(--color-border)',
                    borderTopLeftRadius: 'var(--radius-lg)',
                    borderTopRightRadius: 'var(--radius-lg)',
                    fontSize: '11px',
                    fontWeight: 700,
                    color: 'var(--color-text-primary)',
                    display: 'flex',
                    alignItems: 'center',
                    gap: '6px',
                    letterSpacing: '0.025em',
                  }}
                >
                  <Receipt size={14} color="var(--color-brand-600)" />
                  <span>{ledgerHeader}</span>
                </div>
                <table style={{ width: '100%', borderCollapse: 'collapse', fontSize: 'var(--font-size-xs)' }}>
                  <tbody>
                    <tr style={{ borderBottom: '1px solid var(--color-border)', backgroundColor: 'var(--color-surface)' }}>
                      <td style={{ padding: '8px 14px', color: 'var(--color-text-secondary)' }}>Platform Base Charge</td>
                      <td style={{ padding: '8px 14px', textAlign: 'right', fontWeight: 600, whiteSpace: 'nowrap' }}>
                        {formatCurrencyINR(transaction.breakdown.baseAmount)}
                      </td>
                    </tr>
                    <tr style={{ borderBottom: '1px solid var(--color-border)', backgroundColor: 'var(--color-surface)' }}>
                      <td style={{ padding: '8px 14px', color: 'var(--color-text-secondary)' }}>Applicable GST (18% Goods & Services Tax)</td>
                      <td style={{ padding: '8px 14px', textAlign: 'right', fontWeight: 600, whiteSpace: 'nowrap' }}>
                        {formatCurrencyINR(transaction.breakdown.gstAmount)}
                      </td>
                    </tr>
                    <tr style={{ backgroundColor: '#f8fafc', fontWeight: 700 }}>
                      <td style={{ padding: '9px 14px', color: 'var(--color-text-primary)', borderBottomLeftRadius: 'var(--radius-lg)' }}>{ledgerTotalLabel}</td>
                      <td style={{ padding: '9px 14px', textAlign: 'right', color: isFailedAttempt ? 'var(--color-text-secondary)' : 'var(--color-brand-700)', fontSize: '13px', whiteSpace: 'nowrap', borderBottomRightRadius: 'var(--radius-lg)' }}>
                        {formatCurrencyINR(transaction.amountINR)}
                      </td>
                    </tr>
                  </tbody>
                </table>
              </div>
            );
          })()}

          {/* Section 5: Refund Settlement Details */}
          {isRefundRelated && (
            <div
              style={{
                padding: '12px 16px',
                backgroundColor: isRefundPending ? '#fffbeb' : isRefunded ? '#f0fdf4' : '#fff1f2',
                border: `1px solid ${isRefundPending ? '#fef08a' : isRefunded ? '#bbf7d0' : '#fecdd3'}`,
                borderRadius: 'var(--radius-lg)',
                fontSize: 'var(--font-size-xs)',
                display: 'flex',
                flexDirection: 'column',
                gap: '8px',
                flexShrink: 0,
              }}
            >
              <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', flexWrap: 'wrap', gap: '6px' }}>
                <strong
                  style={{
                    color: isRefundPending ? '#854d0e' : isRefunded ? '#166534' : '#9f1239',
                    display: 'flex',
                    alignItems: 'center',
                    gap: '6px',
                    fontSize: '12px',
                  }}
                >
                  <RotateCcw size={14} />
                  <span>
                    Refund Settlement Details:{' '}
                    {isRefundPending
                      ? refundContext?.exception?.status === 'OPEN'
                        ? 'Refund Pending (Exception Open)'
                        : 'Refund Pending'
                      : isRefunded
                      ? 'Settled & Completed'
                      : 'Settlement Failed'}
                  </span>
                </strong>
                <span
                  style={{
                    fontWeight: 700,
                    fontSize: '12px',
                    color: isRefundPending ? '#854d0e' : isRefunded ? '#166534' : '#9f1239',
                  }}
                >
                  {formatCurrencyINR(transaction.refund?.refundAmountINR || transaction.amountINR)}{' '}
                  {isRefundPending ? 'Refund Pending' : isRefunded ? 'Refunded' : 'Failed'}
                </span>
              </div>

              {isRefundPending && (() => {
                const gatewayResultCode =
                  refundContext?.audit?.lastGatewayResultCode || transaction.refund?.gatewayResultCode;
                const exception = refundContext?.exception;
                return (
                  <div
                    data-testid="refund-pending-explanation"
                    style={{ color: '#854d0e', lineHeight: 1.45, fontSize: '11px', display: 'flex', flexDirection: 'column', gap: '4px' }}
                  >
                    <div>Refund status: Pending confirmation from the payment service.</div>
                    {gatewayResultCode && (
                      <div style={{ overflowWrap: 'anywhere', wordBreak: 'break-word' }}>
                        <strong>Latest gateway result:</strong> <code>{gatewayResultCode}</code>
                        {refundContext?.audit?.lastGatewayAttemptAt &&
                          ` (recorded ${formatDateTimeIST(refundContext.audit.lastGatewayAttemptAt)})`}
                      </div>
                    )}
                    {exception && (
                      <div style={{ overflowWrap: 'anywhere', wordBreak: 'break-word' }}>
                        <strong>Recovery exception ({exception.kind} • {exception.status}):</strong>{' '}
                        {typeof exception.attempts === 'number' &&
                          `Automated recovery attempts: ${exception.attempts}`}
                        {exception.lastNote && ` • Last recovery note: ${exception.lastNote}`}
                        {exception.requiredAction &&
                          ` • Action: ${exception.requiredAction.replace(/_/g, ' ').toLowerCase()}`}
                      </div>
                    )}
                    {transaction.failureReason && (
                      <div style={{ overflowWrap: 'anywhere', wordBreak: 'break-word' }}>
                        <strong>Failure details:</strong> {transaction.failureReason}
                      </div>
                    )}
                  </div>
                );
              })()}

              {isRefunded && (() => {
                const settledAt =
                  transaction.refundedAt || transaction.refund?.refundedAt || transaction.refund?.processedAt;
                return (
                  <div style={{ color: '#166534', lineHeight: 1.4, fontSize: '11px' }}>
                    {settledAt
                      ? `Disbursement settled and confirmed by payment service on ${formatDateTimeIST(settledAt)}.`
                      : 'Refund status: Settled (settlement timestamp unavailable).'}
                  </div>
                );
              })()}

              {isRefundFailed && (
                <div style={{ color: '#9f1239', lineHeight: 1.4, fontSize: '11px', overflowWrap: 'anywhere', wordBreak: 'break-word' }}>
                  {transaction.failureReason
                    ? `Refund settlement failed: ${transaction.failureReason}${transaction.failureCode ? ` (Code: ${transaction.failureCode})` : ''}. Retry or manual reconciliation review is required.`
                    : 'Refund disbursement did not settle (REFUND_FAILED). Gateway reconciliation or manual retry review is required.'}
                </div>
              )}

              {transaction.refund?.providerRefundId && (
                <div style={{ fontSize: '11px', fontFamily: 'monospace', color: 'var(--color-text-secondary)' }}>
                  Gateway Refund ID: {transaction.refund.providerRefundId}
                </div>
              )}
            </div>
          )}

          {/* Section 6: Refund Audit History */}
          {isRefundRelated && transaction.refund && (() => {
            const syncActor = resolveKnownRefundActor(
              transaction.refund.refundedByUserId,
              transaction.refund.processedBy
            );
            const authoritativeActor = refundContext?.adminActor || syncActor;
            const authorizedByDisplay = authoritativeActor?.name
              ? authoritativeActor.email && !authoritativeActor.name.includes(authoritativeActor.email)
                ? `${authoritativeActor.name} (${authoritativeActor.email})`
                : authoritativeActor.name
              : authoritativeActor?.email
              ? authoritativeActor.email
              : transaction.refund.refundedByUserId || 'Unavailable';

            const settledTs =
              transaction.refund.processedAt || transaction.refund.refundedAt || transaction.refundedAt;
            const authorizedTs = transaction.refund.authorizedAt || refundContext?.audit?.authorizedAt;
            const hasAuditSummary = Boolean(refundContext?.audit);
            const auditRetryCount = refundContext?.audit?.retryCount ?? 0;
            const adminGatewayAttemptCount = refundContext?.audit?.adminGatewayAttemptCount ?? 0;
            const isAuditIncomplete = Boolean(refundContext?.audit?.isIncomplete);

            return (
              <div
                style={{
                  padding: '12px 16px',
                  backgroundColor: '#fafafa',
                  border: '1px solid var(--color-border)',
                  borderRadius: 'var(--radius-lg)',
                  fontSize: 'var(--font-size-xs)',
                  display: 'flex',
                  flexDirection: 'column',
                  gap: '6px',
                  flexShrink: 0,
                }}
              >
                <div style={{ fontSize: '11px', fontWeight: 700, color: 'var(--color-text-secondary)', textTransform: 'uppercase', letterSpacing: '0.05em', display: 'flex', alignItems: 'center', gap: '4px' }}>
                  <ShieldCheck size={13} color="var(--color-brand-600)" /> Refund Audit History & Governance
                </div>

                <div style={{ overflowWrap: 'anywhere', wordBreak: 'break-word' }}>
                  <strong>Operational Justification:</strong>{' '}
                  <span>
                    {transaction.refund.refundReason ||
                      transaction.refund.remarks ||
                      (transaction.refund.reasonCategory ? transaction.refund.reasonCategory.replace(/_/g, ' ') : 'No justification recorded')}
                  </span>
                </div>

                <div
                  style={{
                    color: 'var(--color-text-secondary)',
                    display: 'flex',
                    justifyContent: 'space-between',
                    paddingTop: '6px',
                    borderTop: '1px dashed var(--color-border)',
                    flexWrap: 'wrap',
                    gap: '6px',
                    fontSize: '11px',
                  }}
                >
                  <span data-testid="refund-authorized-by" title={transaction.refund.refundedByUserId || undefined}>
                    Authorized by: <strong>{authorizedByDisplay}</strong>
                  </span>
                  <span data-testid="refund-audit-date">
                    {settledTs ? (
                      <>
                        Settled Date: <strong>{formatDateTimeIST(settledTs)}</strong>
                      </>
                    ) : authorizedTs ? (
                      <>
                        Authorized Date: <strong>{formatDateTimeIST(authorizedTs)}</strong>
                      </>
                    ) : (
                      <>
                        Date: <strong>Timestamp unavailable (pending settlement)</strong>
                      </>
                    )}
                  </span>
                  {hasAuditSummary && (
                    <>
                      <span data-testid="refund-admin-retry-count">
                        Administrator Retry Actions: <strong>{auditRetryCount}{isAuditIncomplete ? '+' : ''}</strong>
                      </span>
                      <span data-testid="refund-admin-gateway-count">
                        Admin Gateway Calls Logged: <strong>{adminGatewayAttemptCount}{isAuditIncomplete ? '+' : ''}</strong>
                      </span>
                    </>
                  )}
                  {(transaction.refund.idempotencyKey || transaction.refund.mockIdempotencyKey) && (
                    <span style={{ fontFamily: 'monospace' }}>
                      Idempotency: {transaction.refund.idempotencyKey || transaction.refund.mockIdempotencyKey}
                    </span>
                  )}
                </div>
              </div>
            );
          })()}
        </div>

        {/* Fixed Footer (Requirement 4, 12, Part 3) */}
        <div
          data-testid="txn-modal-footer"
          style={{
            padding: '12px 20px',
            borderTop: '1px solid var(--color-border)',
            display: 'flex',
            justifyContent: 'space-between',
            alignItems: 'center',
            backgroundColor: 'var(--color-bg-subtle)',
            flexShrink: 0,
            gap: '10px',
            flexWrap: 'wrap',
          }}
        >
          <div style={{ display: 'flex', gap: '8px', alignItems: 'center', flexWrap: 'wrap' }}>
            {verifyAction && canManagePayment && !isRefunded && (
              <button
                type="button"
                data-testid="verify-payment-status-button"
                onClick={() => verifyAction(transaction)}
                disabled={isVerifyingStatus}
                style={{
                  padding: '6px 14px',
                  borderRadius: 'var(--radius-md)',
                  border: '1px solid var(--color-border)',
                  backgroundColor: 'var(--color-surface)',
                  color: 'var(--color-text-primary)',
                  fontSize: 'var(--font-size-xs)',
                  fontWeight: 600,
                  cursor: isVerifyingStatus ? 'not-allowed' : 'pointer',
                  display: 'inline-flex',
                  alignItems: 'center',
                  gap: '6px',
                  opacity: isVerifyingStatus ? 0.7 : 1,
                  boxShadow: 'var(--shadow-sm)',
                }}
                title="Verify real-time payment status against payment gateway"
              >
                <RefreshCw size={14} className={isVerifyingStatus ? 'animate-spin' : ''} />
                <span>{isVerifyingStatus ? 'Verifying...' : 'Verify Payment Status'}</span>
              </button>
            )}

            {/* Refund Action for Super Admin (Initial Refund or Settlement Retry) */}
            {refundAction && canRefund && (
              <>
                {(transaction.status === 'PAID' || transaction.status === 'SUCCEEDED') && !isRefundRelated && (
                  <button
                    type="button"
                    data-testid="process-refund-button"
                    onClick={() => refundAction(transaction)}
                    disabled={isProcessingRefund || isVerifyingStatus}
                    style={{
                      padding: '6px 14px',
                      borderRadius: 'var(--radius-md)',
                      border: '1px solid #fecdd3',
                      backgroundColor: '#fff1f2',
                      color: '#e11d48',
                      fontSize: 'var(--font-size-xs)',
                      fontWeight: 700,
                      cursor: isProcessingRefund || isVerifyingStatus ? 'not-allowed' : 'pointer',
                      opacity: isProcessingRefund || isVerifyingStatus ? 0.7 : 1,
                      display: 'inline-flex',
                      alignItems: 'center',
                      gap: '4px',
                      boxShadow: 'var(--shadow-sm)',
                    }}
                    title="Review booking and process audited refund"
                  >
                    <RotateCcw size={13} />
                    <span>Process Refund</span>
                  </button>
                )}

                {isRefundPending && (
                  <button
                    type="button"
                    data-testid="retry-settlement-button"
                    onClick={() => refundAction(transaction)}
                    disabled={isProcessingRefund || isVerifyingStatus}
                    style={{
                      padding: '6px 14px',
                      borderRadius: 'var(--radius-md)',
                      border: '1px solid #fde68a',
                      backgroundColor: '#fffbeb',
                      color: '#92400e',
                      fontSize: 'var(--font-size-xs)',
                      fontWeight: 700,
                      cursor: isProcessingRefund || isVerifyingStatus ? 'not-allowed' : 'pointer',
                      opacity: isProcessingRefund || isVerifyingStatus ? 0.7 : 1,
                      display: 'inline-flex',
                      alignItems: 'center',
                      gap: '4px',
                      boxShadow: 'var(--shadow-sm)',
                    }}
                    title="Retry settlement instruction with payment service"
                  >
                    <RotateCcw size={13} />
                    <span>{isProcessingRefund ? 'Retrying Settlement...' : 'Retry Settlement'}</span>
                  </button>
                )}

                {isRefundFailed && (
                  <button
                    type="button"
                    data-testid="process-refund-button"
                    onClick={() => refundAction(transaction)}
                    disabled={isProcessingRefund || isVerifyingStatus}
                    style={{
                      padding: '6px 14px',
                      borderRadius: 'var(--radius-md)',
                      border: '1px solid #fecdd3',
                      backgroundColor: '#fff1f2',
                      color: '#e11d48',
                      fontSize: 'var(--font-size-xs)',
                      fontWeight: 700,
                      cursor: isProcessingRefund || isVerifyingStatus ? 'not-allowed' : 'pointer',
                      opacity: isProcessingRefund || isVerifyingStatus ? 0.7 : 1,
                      display: 'inline-flex',
                      alignItems: 'center',
                      gap: '4px',
                      boxShadow: 'var(--shadow-sm)',
                    }}
                    title="Retry failed refund request"
                  >
                    <RotateCcw size={13} />
                    <span>{isProcessingRefund ? 'Retrying Refund...' : 'Retry Refund'}</span>
                  </button>
                )}
              </>
            )}
          </div>

          <button
            onClick={onClose}
            type="button"
            style={{
              padding: '6px 16px',
              borderRadius: 'var(--radius-md)',
              border: '1px solid var(--color-border)',
              backgroundColor: 'var(--color-surface)',
              color: 'var(--color-text-primary)',
              fontSize: 'var(--font-size-xs)',
              fontWeight: 600,
              cursor: 'pointer',
            }}
          >
            Close
          </button>
        </div>
      </div>
    </div>
  );
};
