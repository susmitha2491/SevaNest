import React, { useState, useEffect, useRef } from 'react';
import { useSearchParams, useNavigate, useLocation, Link } from 'react-router-dom';
import { useQuery, useQueryClient, keepPreviousData } from '@tanstack/react-query';
import {
  Eye,
  AlertTriangle,
  ChevronLeft,
  ChevronRight,
  IndianRupee,
  Receipt,
  CheckCircle2,
  RefreshCw,
  RotateCcw,
  Tag,
  ArrowUpRight,
  FileSpreadsheet,
  FileText,
} from 'lucide-react';
import { StatusBadge } from '../../../shared/components/StatusBadge/StatusBadge';
import { LoadingSpinner } from '../../../shared/components/LoadingSpinner/LoadingSpinner';
import { formatCurrencyINR } from '../../../shared/formatters/currency';
import { formatDateTimeIST } from '../../../shared/formatters/dateTime';
import { PaymentTransaction, ProcessRefundOptions, RefundDto } from '../domain/types';
import { paymentRepository, getDefaultReportingDateRangeIST } from '../data/paymentRepository';
import { useAuthStore } from '../../../core/auth/authStore';
import { PERMISSIONS, hasPermission } from '../../../core/rbac/permissions';
import { NoAccessView } from '../../../shared/components/NoAccessView/NoAccessView';
import { TransactionDetailModal } from './TransactionDetailModal';
import { RefundProcessingModal } from './RefundProcessingModal';
import { useDebounce } from '../../../shared/hooks/useDebounce';
import { CustomSelect } from '../../../components/common/CustomSelect';
import { SearchInput } from '../../../components/common/SearchInput';
import { MaskedPhoneText } from '../../../shared/components/MaskedPhoneText';
import { useIsMobile } from '../../../shared/hooks/useIsMobile';

export const PaymentsListPage: React.FC = () => {
  const isMobile = useIsMobile(767);
  const navigate = useNavigate();
  const location = useLocation();
  const [searchParams, setSearchParams] = useSearchParams();
  const user = useAuthStore((s) => s.user);
  const isFromDashboard = Boolean(location.state?.fromDashboard || searchParams.get('from') === 'dashboard');

  // Primary Module Tab state: 'transactions' | 'refunds' | 'fee-records' | 'exceptions'
  const [activeTab, setActiveTab] = useState<'transactions' | 'refunds' | 'fee-records' | 'exceptions'>(() => {
    const t = searchParams.get('tab');
    if (t === 'refunds' || t === 'fees' || t === 'fee-records' || t === 'exceptions') {
      return t === 'fees' ? 'fee-records' : (t as 'refunds' | 'fee-records' | 'exceptions');
    }
    return 'transactions';
  });

  // Filter & Search state
  const [searchTerm, setSearchTerm] = useState(() => searchParams.get('search') || '');
  const debouncedSearchTerm = useDebounce(searchTerm, 400);
  const lastSyncedSearchRef = useRef<string>(searchTerm);

  const [selectedStatus, setSelectedStatus] = useState<string>(() => searchParams.get('status') || 'ALL');
  const [selectedFeeType, setSelectedFeeType] = useState('ALL');
  const [selectedPaymentMethod, setSelectedPaymentMethod] = useState('ALL');
  const [dateFrom, setDateFrom] = useState('');
  const [dateTo, setDateTo] = useState('');
  const [exceptionStatusFilter, setExceptionStatusFilter] = useState<'OPEN' | 'RESOLVED' | 'ALL'>('OPEN');
  const [resolvingExceptionId, setResolvingExceptionId] = useState<string | null>(null);
  const [exceptionResolutionNote, setExceptionResolutionNote] = useState('');
  const [isResolvingException, setIsResolvingException] = useState(false);
  const [currentPage, setCurrentPage] = useState(1);

  // Sync tab change to URL
  const handleTabChange = (tab: 'transactions' | 'refunds' | 'fee-records' | 'exceptions') => {
    setActiveTab(tab);
    setSelectedStatus('ALL');
    setCurrentPage(1);
    setSearchParams((prev) => {
      const next = new window.URLSearchParams(prev);
      if (tab === 'transactions') {
        next.delete('tab');
      } else {
        next.set('tab', tab === 'fee-records' ? 'fees' : tab);
      }
      return next;
    }, { replace: true });
  };

  const handleClearFilters = () => {
    setSearchTerm('');
    setSelectedStatus('ALL');
    setSelectedFeeType('ALL');
    setSelectedPaymentMethod('ALL');
    setDateFrom('');
    setDateTo('');
    setCurrentPage(1);
  };

  // Reset page when debounced search term changes
  useEffect(() => {
    setCurrentPage(1);
  }, [debouncedSearchTerm]);

  // Sync debounced search to URL without reloading or thrashing
  useEffect(() => {
    const trimmed = debouncedSearchTerm.trim();
    if (trimmed !== lastSyncedSearchRef.current) {
      lastSyncedSearchRef.current = trimmed;
      setSearchParams((prev) => {
        const next = new window.URLSearchParams(prev);
        if (trimmed) {
          if (next.get('search') !== trimmed) next.set('search', trimmed);
        } else {
          if (next.has('search')) next.delete('search');
        }
        return next;
      }, { replace: true });
    }
  }, [debouncedSearchTerm, setSearchParams]);

  // Sync URL search param to state only when external change occurs
  useEffect(() => {
    const searchParam = searchParams.get('search') || '';
    if (searchParam !== lastSyncedSearchRef.current) {
      lastSyncedSearchRef.current = searchParam;
      setSearchTerm(searchParam);
    }
  }, [searchParams]);

  useEffect(() => {
    const statusParam = searchParams.get('status');
    if (statusParam) {
      setSelectedStatus(statusParam);
    }
  }, [searchParams]);

  // Modal states
  const [selectedTxn, setSelectedTxn] = useState<PaymentTransaction | null>(null);
  const [isDetailOpen, setIsDetailOpen] = useState(false);
  const [isRefundModalOpen, setIsRefundModalOpen] = useState(false);
  const [refundTargetTxn, setRefundTargetTxn] = useState<PaymentTransaction | null>(null);
  const [isProcessingRefund, setIsProcessingRefund] = useState(false);

  const [isVerifying, setIsVerifying] = useState(false);
  const [isExporting, setIsExporting] = useState(false);
  const [exportFormat, setExportFormat] = useState<'csv' | 'xlsx' | null>(null);
  const [actionFeedback, setActionFeedback] = useState<string | null>(null);
  const feedbackTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null);
  const [modalFeedback, setModalFeedback] = useState<{ type: 'success' | 'error' | 'info'; message: string } | null>(null);

  useEffect(() => {
    return () => {
      if (feedbackTimerRef.current !== null) {
        clearTimeout(feedbackTimerRef.current);
      }
    };
  }, []);

  const scheduleFeedbackClear = (delayMs: number) => {
    if (feedbackTimerRef.current !== null) {
      clearTimeout(feedbackTimerRef.current);
    }
    feedbackTimerRef.current = setTimeout(() => {
      setActionFeedback(null);
      feedbackTimerRef.current = null;
    }, delayMs);
  };

  const queryClient = useQueryClient();
  const canView = hasPermission(user?.permissions, PERMISSIONS.PAYMENTS_VIEW);
  const canRefund = hasPermission(user?.permissions, PERMISSIONS.REFUNDS_MANAGE);
  const canManagePayment = hasPermission(user?.permissions, PERMISSIONS.PAYMENT_MANAGE);
  const canManageConfig = hasPermission(user?.permissions, PERMISSIONS.CONFIGURATION_MANAGE);
  const canViewBookings = hasPermission(user?.permissions, PERMISSIONS.BOOKINGS_VIEW);
  const canExportRawCsv =
    hasPermission(user?.permissions, '*') ||
    hasPermission(user?.permissions, PERMISSIONS.AUDIT_VIEW) ||
    hasPermission(user?.permissions, PERMISSIONS.CONFIGURATION_MANAGE) ||
    Boolean(user?.permissions?.includes(PERMISSIONS.EXPORTS_GENERATE));

  const handleVerifyPaymentStatus = async (txn: PaymentTransaction) => {
    if (isVerifying) return; // Prevent duplicate concurrent verification calls
    try {
      setIsVerifying(true);
      setModalFeedback(null);
      const previousStatus = txn.status;
      const verifiedTxn = await paymentRepository.reconcilePayment(txn.id);

      // Compare gateway status with stored status and report exact outcome
      let msg = '';
      if (verifiedTxn.status !== previousStatus) {
        msg = `Payment status verified: Status updated from ${previousStatus} to ${verifiedTxn.status} per gateway confirmation.`;
      } else {
        msg = `Payment status verified with gateway: Confirmed as ${verifiedTxn.status} (no status change).`;
      }

      setActionFeedback(msg);
      setModalFeedback({ type: 'success', message: msg });
      setSelectedTxn(verifiedTxn);
      queryClient.invalidateQueries({ queryKey: ['payments'] });
    } catch (err: unknown) {
      let isVerifiedPending = false;
      let errorMsg = `Failed to verify payment status: ${err instanceof Error ? err.message : 'Unknown error'}`;
      let feedbackType: 'error' | 'info' = 'error';

      try {
        const current = await paymentRepository.getTransactionById(txn.id);
        if (current) {
          const errMsgLower = err instanceof Error ? err.message.toLowerCase() : '';
          const statusCode = (err as { statusCode?: number; response?: { status?: number } })?.statusCode ??
            (err as { response?: { status?: number } })?.response?.status;
          const isGatewayDown =
            statusCode === 503 ||
            errMsgLower.includes('unavailable') ||
            errMsgLower.includes('payment_provider_unavailable');

          if (current.status === 'REFUND_PENDING' || current.refundStatus === 'REFUND_PENDING') {
            isVerifiedPending = true;
            errorMsg = isGatewayDown
              ? 'Payment gateway is temporarily unavailable. Authoritative backend status verified: Refund Pending (awaiting settlement).'
              : 'Gateway verification did not complete. Authoritative backend status remains Refund Pending.';
            feedbackType = 'info';
            setSelectedTxn(current);
            queryClient.invalidateQueries({ queryKey: ['payments'] });
          } else if (current.status === 'REFUNDED' || current.refundStatus === 'REFUNDED') {
            isVerifiedPending = true;
            errorMsg = `Payment status confirmed: Successfully settled as REFUNDED.`;
            feedbackType = 'info';
            setSelectedTxn(current);
            queryClient.invalidateQueries({ queryKey: ['payments'] });
          }
        }
      } catch {
        // Fallback to error message
      }

      if (!isVerifiedPending && err instanceof Error) {
        errorMsg = `Failed to verify payment status: ${err.message}`;
      }

      setActionFeedback(errorMsg);
      setModalFeedback({ type: feedbackType, message: errorMsg });
    } finally {
      setIsVerifying(false);
      scheduleFeedbackClear(5000);
    }
  };

  const handleInitiateRefundClick = (txn: PaymentTransaction) => {
    setRefundTargetTxn(txn);
    setIsRefundModalOpen(true);
  };

  const handleConfirmRefund = async (paymentId: string, dto: RefundDto, options?: ProcessRefundOptions) => {
    if (isProcessingRefund) return; // Prevent duplicate refund submissions
    try {
      setIsProcessingRefund(true);
      setModalFeedback(null);
      const refundedTxn = await paymentRepository.processRefund(paymentId, dto, options);

      // Determine feedback based on actual backend response status
      let msg = '';
      if (refundedTxn.refundStatus === 'REFUND_PENDING' || refundedTxn.status === 'REFUND_PENDING') {
        msg = `Refund initiated and currently pending gateway settlement for transaction ${paymentId}.`;
      } else if (refundedTxn.refundStatus === 'REFUND_FAILED' || refundedTxn.status === 'REFUND_FAILED') {
        msg = `Refund request failed at payment gateway for transaction ${paymentId}.`;
      } else {
        msg = `Refund successfully processed and audited for transaction ${paymentId}.`;
      }

      setActionFeedback(msg);
      setModalFeedback({
        type: (refundedTxn.refundStatus === 'REFUND_FAILED' || refundedTxn.status === 'REFUND_FAILED') ? 'error' : 'success',
        message: msg,
      });
      queryClient.invalidateQueries({ queryKey: ['payments'] });
      setIsRefundModalOpen(false);
      setRefundTargetTxn(null);
      setSelectedTxn(refundedTxn);
    } catch (err: unknown) {
      const errorMsg = `Failed to process refund: ${err instanceof Error ? err.message : 'Unknown error'}`;
      setActionFeedback(errorMsg);
      setModalFeedback({ type: 'error', message: errorMsg });
      queryClient.invalidateQueries({ queryKey: ['payments'] });
      throw err;
    } finally {
      setIsProcessingRefund(false);
      scheduleFeedbackClear(5000);
    }
  };

  // Export handlers
  const handleExportCsv = async () => {
    try {
      setIsExporting(true);
      setExportFormat('csv');
      const defaultRange = getDefaultReportingDateRangeIST();
      const from = dateFrom || defaultRange.from;
      const to = dateTo || defaultRange.to;
      const csvData = await paymentRepository.exportPaymentsCsv(from, to, {
        status: activeTab === 'refunds' ? (selectedStatus === 'ALL' ? undefined : selectedStatus) : selectedStatus,
        feeType: selectedFeeType,
        paymentMethod: selectedPaymentMethod,
        dateFrom: dateFrom || undefined,
        dateTo: dateTo || undefined,
        searchTerm: debouncedSearchTerm,
        refunded: activeTab === 'refunds',
        exportedBy: user?.name ? `${user.name} (${user.role})` : 'Admin Portal',
      });

      const blob = new Blob([csvData], { type: 'text/csv;charset=utf-8;' });
      const url = window.URL.createObjectURL(blob);
      const link = document.createElement('a');
      link.href = url;
      link.setAttribute('download', `SevaNest_Payments_Export_${to}.csv`);
      document.body.appendChild(link);
      link.click();
      document.body.removeChild(link);
      window.URL.revokeObjectURL(url);
      setActionFeedback('Official CSV reference export generated successfully.');
    } catch (err: unknown) {
      setActionFeedback(`Failed to export CSV: ${err instanceof Error ? err.message : 'Unknown error'}`);
    } finally {
      setIsExporting(false);
      setExportFormat(null);
      scheduleFeedbackClear(4000);
    }
  };

  const handleExportExcel = async () => {
    try {
      setIsExporting(true);
      setExportFormat('xlsx');
      const now = new Date().toISOString().slice(0, 10);
      const filterCriteria = {
        status: activeTab === 'refunds' ? (selectedStatus === 'ALL' ? undefined : selectedStatus) : selectedStatus,
        feeType: selectedFeeType,
        paymentMethod: selectedPaymentMethod,
        dateFrom: dateFrom || undefined,
        dateTo: dateTo || undefined,
        searchTerm: debouncedSearchTerm,
        refunded: activeTab === 'refunds',
        exportedBy: user?.name ? `${user.name} (${user.role})` : 'Admin Portal',
      };

      const blob = await paymentRepository.exportPaymentsExcel(filterCriteria);
      if (typeof window !== 'undefined' && typeof window.URL?.createObjectURL === 'function') {
        const url = window.URL.createObjectURL(blob);
        const link = document.createElement('a');
        link.href = url;
        link.setAttribute('download', `SevaNest_Payments_Ledger_${now}.xlsx`);
        document.body.appendChild(link);
        link.click();
        document.body.removeChild(link);
        window.URL.revokeObjectURL(url);
      }
      setActionFeedback('Formatted Excel transactions ledger exported successfully.');
    } catch (err: unknown) {
      setActionFeedback(`Failed to export transactions: ${err instanceof Error ? err.message : 'Unknown error'}`);
    } finally {
      setIsExporting(false);
      setExportFormat(null);
      scheduleFeedbackClear(4000);
    }
  };

  // Query transactions with debounced search and keepPreviousData
  const { data: paymentsData, isLoading, isFetching, isError, error, refetch } = useQuery({
    queryKey: [
      'payments',
      'transactions',
      activeTab,
      debouncedSearchTerm,
      selectedStatus,
      selectedFeeType,
      selectedPaymentMethod,
      dateFrom,
      dateTo,
      currentPage,
    ],
    queryFn: () =>
      paymentRepository.getTransactions({
        searchTerm: debouncedSearchTerm,
        status: activeTab === 'refunds' ? (selectedStatus === 'ALL' ? undefined : selectedStatus) : selectedStatus,
        refunded: activeTab === 'refunds' ? true : undefined,
        feeType: selectedFeeType,
        paymentMethod: selectedPaymentMethod,
        dateFrom: dateFrom || undefined,
        dateTo: dateTo || undefined,
        page: currentPage,
        pageSize: 10,
      }),
    enabled: canView && (activeTab === 'transactions' || activeTab === 'refunds'),
    placeholderData: keepPreviousData,
  });

  // Query fee records from backend
  const {
    data: feeRecords,
    isLoading: isFeesLoading,
    isError: isFeesError,
    refetch: refetchFees,
  } = useQuery({
    queryKey: ['payments', 'fee-records'],
    queryFn: () => paymentRepository.getFeeRecords(),
    enabled: canView && activeTab === 'fee-records',
    staleTime: 60000,
  });

  // Lazy-load payment recovery summary & exceptions ONLY when the Exceptions tab is opened
  const { data: recoverySummary } = useQuery({
    queryKey: ['payments', 'recovery-summary'],
    queryFn: () =>
      typeof paymentRepository.getPaymentRecoverySummary === 'function'
        ? paymentRepository.getPaymentRecoverySummary()
        : Promise.resolve(null),
    enabled: canView && activeTab === 'exceptions',
    staleTime: 30000,
  });

  const {
    data: exceptionsData,
    isLoading: isExceptionsLoading,
    isError: isExceptionsError,
    refetch: refetchExceptions,
  } = useQuery({
    queryKey: ['payments', 'exceptions', exceptionStatusFilter],
    queryFn: () =>
      typeof paymentRepository.getPaymentExceptions === 'function'
        ? paymentRepository.getPaymentExceptions({
            status: exceptionStatusFilter === 'ALL' ? undefined : exceptionStatusFilter,
            limit: 50,
          })
        : Promise.resolve({ items: [], total: 0 }),
    enabled: canView && activeTab === 'exceptions',
    staleTime: 30000,
  });

  const handleInspectExceptionPayment = async (paymentId: string) => {
    try {
      const txn = await paymentRepository.getTransactionById(paymentId);
      if (txn) {
        setSelectedTxn(txn);
        setModalFeedback(null);
        setIsDetailOpen(true);
      } else {
        setActionFeedback(`Payment record ${paymentId} could not be found in the ledger.`);
        scheduleFeedbackClear(4000);
      }
    } catch (err: unknown) {
      setActionFeedback(`Failed to load payment ${paymentId}: ${err instanceof Error ? err.message : 'Unknown error'}`);
      scheduleFeedbackClear(4000);
    }
  };

  const handleResolveExceptionSubmit = async (exceptionId: string) => {
    const trimmedNote = exceptionResolutionNote.trim();
    if (!canManagePayment || trimmedNote.length < 3 || isResolvingException) return;
    if (typeof paymentRepository.resolvePaymentException !== 'function') return;
    try {
      setIsResolvingException(true);
      await paymentRepository.resolvePaymentException(exceptionId, trimmedNote);
      setActionFeedback(`Payment exception ${exceptionId.slice(0, 8)}... marked resolved.`);
      setResolvingExceptionId(null);
      setExceptionResolutionNote('');
      await queryClient.invalidateQueries({ queryKey: ['payments'] });
    } catch (err: unknown) {
      setActionFeedback(`Failed to resolve exception: ${err instanceof Error ? err.message : 'Unknown error'}`);
    } finally {
      setIsResolvingException(false);
      scheduleFeedbackClear(5000);
    }
  };

  // Query authoritative financial overview metrics from backend APIs
  const { data: financialOverview } = useQuery({
    queryKey: ['payments', 'financial-overview'],
    queryFn: () => paymentRepository.getFinancialOverview(),
    enabled: canView,
    staleTime: 60000,
  });

  const grossSettledCollectionsINR =
    financialOverview?.grossSettledCollectionsINR !== undefined
      ? financialOverview.grossSettledCollectionsINR
      : (paymentsData?.totalGrossCollectionsINR || 0);

  const totalLedgerRecords =
    financialOverview?.totalLedgerRecords !== undefined
      ? financialOverview.totalLedgerRecords
      : (paymentsData?.totalCount || 0);

  const totalRefundedINR = financialOverview?.totalRefundedINR ?? 0;

  const netCollectionsINR =
    financialOverview?.netCollectionsINR !== undefined
      ? financialOverview.netCollectionsINR
      : Number((grossSettledCollectionsINR - totalRefundedINR).toFixed(2));

  if (!canView) {
    return <NoAccessView moduleName="Financial Transactions & Ledger" requiredPermission={PERMISSIONS.PAYMENTS_VIEW} />;
  }

  return (
    <div style={{ display: 'flex', flexDirection: 'column', gap: 'var(--space-4)' }}>
      {isFromDashboard && (
        <button
          type="button"
          onClick={() => navigate('/dashboard')}
          style={{
            display: 'inline-flex',
            alignItems: 'center',
            gap: '6px',
            padding: '5px 12px',
            borderRadius: 'var(--radius-md)',
            backgroundColor: 'var(--color-bg-surface)',
            border: '1px solid var(--color-border)',
            color: 'var(--color-text-secondary)',
            fontSize: 'var(--font-size-xs)',
            fontWeight: 600,
            cursor: 'pointer',
            width: 'fit-content',
            marginBottom: 'var(--space-1)',
            boxShadow: 'var(--shadow-sm)',
          }}
          aria-label="Back to Dashboard"
        >
          <ChevronLeft size={14} />
          <span>Back to Dashboard</span>
        </button>
      )}

      {/* Header */}
      <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'flex-start', flexWrap: 'wrap', gap: 'var(--space-4)' }}>
        <div>
          <div style={{ display: 'flex', alignItems: 'center', gap: 'var(--space-3)', flexWrap: 'wrap' }}>
            <h1 style={{ fontSize: 'var(--font-size-3xl)', fontWeight: 700, color: 'var(--color-navy)', margin: 0 }}>
              Financial Transactions
            </h1>
            {!canManagePayment && !canRefund && (
              <span
                style={{
                  fontSize: '11px',
                  fontWeight: 700,
                  padding: '3px 10px',
                  borderRadius: 'var(--radius-full)',
                  backgroundColor: '#f1f5f9',
                  color: '#475569',
                  border: '1px solid #cbd5e1',
                  display: 'inline-flex',
                  alignItems: 'center',
                }}
              >
                View-Only
              </span>
            )}
          </div>
          <p style={{ fontSize: 'var(--font-size-sm)', color: 'var(--color-text-secondary)', marginTop: 'var(--space-1)' }}>
            {canManagePayment || canRefund
              ? 'Commercial operations: transaction status tracking, fee records, refunds, and audited reference exports.'
              : 'Commercial operations: transaction status tracking, fee records, and read-only ledger inspection.'}
          </p>
        </div>

        <div style={{ display: 'flex', alignItems: 'center', gap: 'var(--space-3)', flexWrap: 'wrap' }}>
          {/* Official Backend CSV Export (restricted to exports.generate / governance roles) */}
          {canExportRawCsv && (
          <button
            type="button"
            onClick={handleExportCsv}
            disabled={isExporting}
            style={{
              padding: '6px 14px',
              borderRadius: 'var(--radius-md)',
              border: '1px solid var(--color-border)',
              backgroundColor: 'var(--color-surface)',
              color: 'var(--color-text-primary)',
              fontSize: 'var(--font-size-xs)',
              fontWeight: 600,
              cursor: isExporting ? 'not-allowed' : 'pointer',
              display: 'inline-flex',
              alignItems: 'center',
              gap: '6px',
            }}
            title="Export authoritative backend CSV reference report"
          >
            <FileText size={14} className={isExporting && exportFormat === 'csv' ? 'animate-spin' : ''} />
            <span>{isExporting && exportFormat === 'csv' ? 'Exporting...' : 'Export CSV'}</span>
          </button>
          )}

          {/* Formatted Excel Export */}
          <button
            type="button"
            onClick={handleExportExcel}
            disabled={isExporting}
            style={{
              padding: '6px 14px',
              borderRadius: 'var(--radius-md)',
              border: '1px solid var(--color-border)',
              backgroundColor: 'var(--color-surface)',
              color: 'var(--color-text-primary)',
              fontSize: 'var(--font-size-xs)',
              fontWeight: 600,
              cursor: isExporting ? 'not-allowed' : 'pointer',
              display: 'inline-flex',
              alignItems: 'center',
              gap: '6px',
            }}
            title="Download formatted Excel workbook"
          >
            <FileSpreadsheet size={14} className={isExporting && exportFormat === 'xlsx' ? 'animate-spin' : ''} />
            <span>{isExporting && exportFormat === 'xlsx' ? 'Generating...' : 'Export Excel'}</span>
          </button>

          <button
            type="button"
            onClick={async () => {
              if (isFetching) return;
              await queryClient.invalidateQueries({ queryKey: ['payments'] });
            }}
            disabled={isFetching}
            style={{
              padding: '6px 14px',
              borderRadius: 'var(--radius-md)',
              border: '1px solid var(--color-border)',
              backgroundColor: 'var(--color-surface)',
              color: 'var(--color-text-primary)',
              fontSize: 'var(--font-size-xs)',
              fontWeight: 600,
              cursor: isFetching ? 'not-allowed' : 'pointer',
              display: 'inline-flex',
              alignItems: 'center',
              gap: '6px',
            }}
            aria-label="Refresh"
            title="Refresh payment transactions and ledger"
          >
            <RefreshCw size={14} className={isFetching ? 'animate-spin' : ''} />
            <span>{isFetching ? 'Refreshing...' : 'Refresh'}</span>
          </button>
        </div>
      </div>

      {/* Action Feedback Banner */}
      {actionFeedback && (
        <div
          role="status"
          data-testid="action-feedback-banner"
          style={{
            padding: 'var(--space-3) var(--space-4)',
            backgroundColor: actionFeedback.includes('Failed') ? 'var(--color-status-danger-bg)' : 'var(--color-status-success-bg)',
            border: `1px solid ${actionFeedback.includes('Failed') ? 'var(--color-status-danger-border)' : 'var(--color-status-success-border)'}`,
            borderRadius: 'var(--radius-md)',
            color: actionFeedback.includes('Failed') ? 'var(--color-status-danger-text)' : 'var(--color-status-success-text)',
            fontSize: 'var(--font-size-xs)',
            fontWeight: 600,
            display: 'flex',
            alignItems: 'center',
            gap: '8px',
          }}
        >
          {actionFeedback.includes('Failed') ? <AlertTriangle size={16} /> : <CheckCircle2 size={16} />}
          <span>{actionFeedback}</span>
        </div>
      )}

      {/* API Failure Banner */}
      {isError && (
        <div
          role="alert"
          data-testid="payments-error-banner"
          style={{
            padding: 'var(--space-3) var(--space-4)',
            backgroundColor: 'var(--color-status-danger-bg)',
            border: '1px solid var(--color-status-danger-border)',
            borderRadius: 'var(--radius-md)',
            color: 'var(--color-status-danger-text)',
            fontSize: 'var(--font-size-xs)',
            fontWeight: 600,
            display: 'flex',
            alignItems: 'center',
            justifyContent: 'space-between',
            gap: '8px',
            flexWrap: 'wrap',
          }}
        >
          <div style={{ display: 'flex', alignItems: 'center', gap: '8px' }}>
            <AlertTriangle size={16} />
            <span>
              {error instanceof Error && error.message
                ? `Failed to load payment records: ${error.message}`
                : 'Failed to load payment records. Please retry.'}
            </span>
          </div>
          <button
            type="button"
            onClick={() => refetch()}
            style={{
              padding: '4px 12px',
              borderRadius: 'var(--radius-sm)',
              backgroundColor: 'var(--color-brand-600)',
              color: '#fff',
              border: 'none',
              fontSize: 'var(--font-size-xs)',
              fontWeight: 600,
              cursor: 'pointer',
            }}
          >
            Retry
          </button>
        </div>
      )}

      {/* Metric Summary Cards */}
      <div style={{ display: 'grid', gridTemplateColumns: 'repeat(auto-fit, minmax(min(100%, 220px), 1fr))', gap: 'var(--space-4)' }}>
        <div
          style={{
            backgroundColor: 'var(--color-surface)',
            padding: 'var(--space-4)',
            borderRadius: 'var(--radius-lg)',
            border: '1px solid var(--color-border)',
            boxShadow: 'var(--shadow-sm)',
            display: 'flex',
            alignItems: 'center',
            gap: 'var(--space-3)',
          }}
        >
          <div style={{ padding: 'var(--space-3)', backgroundColor: 'var(--color-brand-50)', borderRadius: 'var(--radius-md)', color: 'var(--color-brand-600)' }}>
            <IndianRupee size={24} />
          </div>
          <div>
            <div style={{ fontSize: 'var(--font-size-xs)', color: 'var(--color-text-secondary)', fontWeight: 600 }}>
              Gross Settled Collections
            </div>
            <div style={{ fontSize: 'var(--font-size-xl)', fontWeight: 800, color: 'var(--color-text-primary)' }}>
              {isError ? '—' : formatCurrencyINR(grossSettledCollectionsINR)}
            </div>
            <div style={{ fontSize: '11px', color: 'var(--color-text-tertiary)', marginTop: '2px' }}>
              All-time paid receipts incl. refunded (excl. failed)
            </div>
          </div>
        </div>

        <div
          style={{
            backgroundColor: 'var(--color-surface)',
            padding: 'var(--space-4)',
            borderRadius: 'var(--radius-lg)',
            border: '1px solid var(--color-border)',
            boxShadow: 'var(--shadow-sm)',
            display: 'flex',
            alignItems: 'center',
            gap: 'var(--space-3)',
          }}
        >
          <div style={{ padding: 'var(--space-3)', backgroundColor: '#fff1f2', borderRadius: 'var(--radius-md)', color: '#e11d48' }}>
            <RotateCcw size={24} />
          </div>
          <div>
            <div style={{ fontSize: 'var(--font-size-xs)', color: 'var(--color-text-secondary)', fontWeight: 600 }}>
              Total Settled Refunds
            </div>
            <div style={{ fontSize: 'var(--font-size-xl)', fontWeight: 800, color: 'var(--color-text-primary)' }}>
              {isError ? '—' : formatCurrencyINR(totalRefundedINR)}
            </div>
            <div style={{ fontSize: '11px', color: 'var(--color-text-tertiary)', marginTop: '2px' }}>
              Completed REFUNDED only (excl. REFUND_PENDING)
            </div>
          </div>
        </div>

        <div
          style={{
            backgroundColor: 'var(--color-surface)',
            padding: 'var(--space-4)',
            borderRadius: 'var(--radius-lg)',
            border: '1px solid var(--color-border)',
            boxShadow: 'var(--shadow-sm)',
            display: 'flex',
            alignItems: 'center',
            gap: 'var(--space-3)',
          }}
        >
          <div style={{ padding: 'var(--space-3)', backgroundColor: '#ecfdf5', borderRadius: 'var(--radius-md)', color: '#059669' }}>
            <CheckCircle2 size={24} />
          </div>
          <div>
            <div style={{ fontSize: 'var(--font-size-xs)', color: 'var(--color-text-secondary)', fontWeight: 600 }}>
              Net Collections
            </div>
            <div style={{ fontSize: 'var(--font-size-xl)', fontWeight: 800, color: 'var(--color-text-primary)' }}>
              {isError ? '—' : formatCurrencyINR(netCollectionsINR)}
            </div>
            <div style={{ fontSize: '11px', color: 'var(--color-text-tertiary)', marginTop: '2px' }}>
              Gross paid minus settled refunds
            </div>
          </div>
        </div>

        <div
          style={{
            backgroundColor: 'var(--color-surface)',
            padding: 'var(--space-4)',
            borderRadius: 'var(--radius-lg)',
            border: '1px solid var(--color-border)',
            boxShadow: 'var(--shadow-sm)',
            display: 'flex',
            alignItems: 'center',
            gap: 'var(--space-3)',
          }}
        >
          <div style={{ padding: 'var(--space-3)', backgroundColor: 'var(--color-status-success-bg)', borderRadius: 'var(--radius-md)', color: 'var(--color-status-success-text)' }}>
            <FileText size={24} />
          </div>
          <div>
            <div style={{ fontSize: 'var(--font-size-xs)', color: 'var(--color-text-secondary)', fontWeight: 600 }}>
              Total Ledger Records
            </div>
            <div style={{ fontSize: 'var(--font-size-xl)', fontWeight: 800, color: 'var(--color-text-primary)' }}>
              {isError ? '—' : totalLedgerRecords}
            </div>
            <div style={{ fontSize: '11px', color: 'var(--color-text-tertiary)', marginTop: '2px' }}>
              All entries (paid, pending refund, refunded, failed)
            </div>
          </div>
        </div>
      </div>

      {/* Primary Module Tabs Navigation */}
      <div className="payments-tab-strip" style={{ display: 'flex', gap: '8px', borderBottom: '2px solid var(--color-border)', paddingBottom: '0px', flexWrap: 'wrap' }}>
        <button
          type="button"
          onClick={() => handleTabChange('transactions')}
          style={{
            padding: '10px 18px',
            borderBottom: activeTab === 'transactions' ? '2px solid var(--color-brand-600)' : '2px solid transparent',
            marginBottom: '-2px',
            backgroundColor: 'transparent',
            borderTop: 'none',
            borderLeft: 'none',
            borderRight: 'none',
            color: activeTab === 'transactions' ? 'var(--color-brand-600)' : 'var(--color-text-secondary)',
            fontWeight: activeTab === 'transactions' ? 700 : 500,
            fontSize: 'var(--font-size-sm)',
            cursor: 'pointer',
            display: 'inline-flex',
            alignItems: 'center',
            gap: '8px',
          }}
        >
          <FileText size={16} />
          <span>Transactions Ledger</span>
        </button>

        <button
          type="button"
          onClick={() => handleTabChange('refunds')}
          style={{
            padding: '10px 18px',
            borderBottom: activeTab === 'refunds' ? '2px solid var(--color-brand-600)' : '2px solid transparent',
            marginBottom: '-2px',
            backgroundColor: 'transparent',
            borderTop: 'none',
            borderLeft: 'none',
            borderRight: 'none',
            color: activeTab === 'refunds' ? 'var(--color-brand-600)' : 'var(--color-text-secondary)',
            fontWeight: activeTab === 'refunds' ? 700 : 500,
            fontSize: 'var(--font-size-sm)',
            cursor: 'pointer',
            display: 'inline-flex',
            alignItems: 'center',
            gap: '8px',
          }}
        >
          <RotateCcw size={16} />
          <span>Refund Records</span>
        </button>

        <button
          type="button"
          onClick={() => handleTabChange('fee-records')}
          style={{
            padding: '10px 18px',
            borderBottom: activeTab === 'fee-records' ? '2px solid var(--color-brand-600)' : '2px solid transparent',
            marginBottom: '-2px',
            backgroundColor: 'transparent',
            borderTop: 'none',
            borderLeft: 'none',
            borderRight: 'none',
            color: activeTab === 'fee-records' ? 'var(--color-brand-600)' : 'var(--color-text-secondary)',
            fontWeight: activeTab === 'fee-records' ? 700 : 500,
            fontSize: 'var(--font-size-sm)',
            cursor: 'pointer',
            display: 'inline-flex',
            alignItems: 'center',
            gap: '8px',
          }}
        >
          <Tag size={16} />
          <span>Fee Records & Revenue Streams</span>
        </button>

        <button
          type="button"
          onClick={() => handleTabChange('exceptions')}
          data-testid="payments-exceptions-tab"
          style={{
            padding: '10px 18px',
            borderBottom: activeTab === 'exceptions' ? '2px solid var(--color-brand-600)' : '2px solid transparent',
            marginBottom: '-2px',
            backgroundColor: 'transparent',
            borderTop: 'none',
            borderLeft: 'none',
            borderRight: 'none',
            color: activeTab === 'exceptions' ? 'var(--color-brand-600)' : 'var(--color-text-secondary)',
            fontWeight: activeTab === 'exceptions' ? 700 : 500,
            fontSize: 'var(--font-size-sm)',
            cursor: 'pointer',
            display: 'inline-flex',
            alignItems: 'center',
            gap: '8px',
          }}
        >
          <AlertTriangle size={16} />
          <span>Exceptions & Recovery</span>
        </button>
      </div>

      {/* Tab Content 1 & 2: Transactions or Refunds */}
      {(activeTab === 'transactions' || activeTab === 'refunds') && (
        <div
          style={{
            backgroundColor: 'var(--color-surface, #ffffff)',
            padding: '16px',
            borderRadius: 'var(--radius-lg, 12px)',
            border: '1px solid var(--color-border, #e2e8f0)',
            boxShadow: 'var(--shadow-sm, 0 1px 2px 0 rgba(0, 0, 0, 0.05))',
            display: 'flex',
            flexDirection: 'column',
            gap: '16px',
          }}
        >
          {/* Status Quick-Filter Tabs */}
          {/* Search, Status Filter Dropdown & Fee Type Dropdown */}
          <div style={{ display: 'flex', flexWrap: 'wrap', gap: '12px', alignItems: 'center', width: '100%' }}>
            <SearchInput
              value={searchTerm}
              onChange={(val) => setSearchTerm(val)}
              placeholder="Search by customer, booking ref, transaction ID..."
              ariaLabel="Search transactions"
              isLoading={isFetching && debouncedSearchTerm.trim().length > 0}
              containerStyle={{ flex: '1 1 280px', minWidth: 'min(100%, 240px)' }}
            />

            <div style={{ display: 'flex', gap: '12px', alignItems: 'center', flexWrap: 'wrap' }}>
              <CustomSelect
                value={selectedStatus}
                onChange={(val) => {
                  setSelectedStatus(val);
                  setCurrentPage(1);
                }}
                options={
                  activeTab === 'transactions'
                    ? [
                        { value: 'ALL', label: 'All Transactions' },
                        { value: 'PAID', label: 'Paid' },
                        { value: 'PENDING', label: 'Pending' },
                        { value: 'CREATED', label: 'Created' },
                        { value: 'PAYMENT_FAILED', label: 'Failed' },
                        { value: 'REFUNDED', label: 'Refunded' },
                        { value: 'REFUND_PENDING', label: 'Refund Pending' },
                        { value: 'REFUND_FAILED', label: 'Refund Failed' },
                      ]
                    : [
                        { value: 'ALL', label: 'All Audited Refunds' },
                        { value: 'REFUNDED', label: 'Settled Refunds' },
                        { value: 'REFUND_PENDING', label: 'Pending Settlement' },
                        { value: 'REFUND_FAILED', label: 'Refund Failed' },
                      ]
                }
                ariaLabel={activeTab === 'transactions' ? 'Filter by transaction status' : 'Filter by refund status'}
                testId={activeTab === 'transactions' ? 'payments-status-filter' : 'refunds-status-filter'}
                minWidth="175px"
              />
              <CustomSelect
                value={selectedFeeType}
                onChange={(val) => {
                  setSelectedFeeType(val);
                  setCurrentPage(1);
                }}
                options={[
                  { value: 'ALL', label: 'All Fee Classifications' },
                  { value: 'BOOKING_FEE', label: 'Booking / Matching Fee' },
                  { value: 'PLACEMENT_FEE', label: 'Placement Commission' },
                  { value: 'VERIFICATION_FEE', label: 'Background Verification Fee' },
                  { value: 'REPLACEMENT_PLAN', label: 'Replacement Guarantee Plan' },
                  { value: 'SUBSCRIPTION', label: 'Subscription / Membership' },
                  { value: 'CANCELLATION_FEE', label: 'Cancellation Fee' },
                ]}
                ariaLabel="Filter by fee classification"
                minWidth="180px"
              />
              <CustomSelect
                value={selectedPaymentMethod}
                onChange={(val) => {
                  setSelectedPaymentMethod(val);
                  setCurrentPage(1);
                }}
                options={[
                  { value: 'ALL', label: 'All Channels' },
                  { value: 'upi', label: 'UPI' },
                  { value: 'card', label: 'Card' },
                  { value: 'netbanking', label: 'NetBanking' },
                  { value: 'wallet', label: 'Wallet' },
                  { value: 'emi', label: 'EMI' },
                ]}
                ariaLabel="Filter by payment channel"
                testId="payments-method-filter"
                minWidth="145px"
              />
              <div style={{ display: 'inline-flex', alignItems: 'center', gap: '6px' }}>
                <input
                  type="date"
                  value={dateFrom}
                  onChange={(e) => {
                    setDateFrom(e.target.value);
                    setCurrentPage(1);
                  }}
                  aria-label="Filter from date"
                  data-testid="payments-date-from"
                  style={{
                    height: '38px',
                    padding: '0 10px',
                    borderRadius: 'var(--radius-md)',
                    border: '1px solid var(--color-border)',
                    backgroundColor: 'var(--color-surface)',
                    color: 'var(--color-text-primary)',
                    fontSize: 'var(--font-size-xs)',
                  }}
                />
                <span style={{ fontSize: 'var(--font-size-xs)', color: 'var(--color-text-tertiary)' }}>to</span>
                <input
                  type="date"
                  value={dateTo}
                  onChange={(e) => {
                    setDateTo(e.target.value);
                    setCurrentPage(1);
                  }}
                  aria-label="Filter to date"
                  data-testid="payments-date-to"
                  style={{
                    height: '38px',
                    padding: '0 10px',
                    borderRadius: 'var(--radius-md)',
                    border: '1px solid var(--color-border)',
                    backgroundColor: 'var(--color-surface)',
                    color: 'var(--color-text-primary)',
                    fontSize: 'var(--font-size-xs)',
                  }}
                />
              </div>
              {(searchTerm || selectedStatus !== 'ALL' || selectedFeeType !== 'ALL' || selectedPaymentMethod !== 'ALL' || dateFrom || dateTo) && (
                <button
                  type="button"
                  onClick={handleClearFilters}
                  data-testid="payments-clear-filters"
                  style={{
                    height: '38px',
                    padding: '0 12px',
                    borderRadius: 'var(--radius-md)',
                    border: '1px solid var(--color-border)',
                    backgroundColor: 'var(--color-bg-subtle)',
                    color: 'var(--color-text-secondary)',
                    fontSize: 'var(--font-size-xs)',
                    fontWeight: 600,
                    cursor: 'pointer',
                  }}
                >
                  Clear Filters
                </button>
              )}
            </div>
          </div>

          {/* Transactions / Refunds Table */}
          {isLoading ? (
            <div style={{ display: 'flex', justifyContent: 'center', padding: 'var(--space-12)' }}>
              <LoadingSpinner size={32} />
            </div>
          ) : isError ? (
            <div
              style={{
                padding: 'var(--space-8)',
                textAlign: 'center',
                backgroundColor: 'var(--color-status-danger-bg)',
                borderRadius: 'var(--radius-lg)',
                border: '1px solid var(--color-status-danger-border)',
              }}
            >
              <AlertTriangle size={32} color="var(--color-status-danger-text)" style={{ margin: '0 auto var(--space-2)' }} />
              <h3 style={{ fontSize: 'var(--font-size-base)', fontWeight: 700, color: 'var(--color-status-danger-text)' }}>
                Failed to load transactions
              </h3>
              <p style={{ fontSize: 'var(--font-size-sm)', color: 'var(--color-status-danger-text)', marginTop: 'var(--space-1)' }}>
                The payment repository could not be reached. Please check backend connection.
              </p>
              <button
                type="button"
                onClick={() => refetch()}
                style={{
                  marginTop: 'var(--space-4)',
                  padding: 'var(--space-2) var(--space-4)',
                  borderRadius: 'var(--radius-md)',
                  backgroundColor: 'var(--color-surface)',
                  border: '1px solid var(--color-border)',
                  cursor: 'pointer',
                  fontWeight: 600,
                  fontSize: 'var(--font-size-xs)',
                }}
              >
                Retry
              </button>
            </div>
          ) : !paymentsData || paymentsData.items.length === 0 ? (
            <div
              style={{
                padding: 'var(--space-12)',
                textAlign: 'center',
                backgroundColor: 'var(--color-bg-subtle)',
                borderRadius: 'var(--radius-lg)',
                border: '1px dashed var(--color-border)',
              }}
            >
              <Receipt size={36} color="var(--color-text-tertiary)" style={{ margin: '0 auto var(--space-2)' }} />
              <h3 style={{ fontSize: 'var(--font-size-base)', fontWeight: 600, color: 'var(--color-text-secondary)' }}>
                {activeTab === 'refunds' ? 'No refund records found' : 'No payment records found'}
              </h3>
              <p style={{ fontSize: 'var(--font-size-xs)', color: 'var(--color-text-tertiary)', marginTop: 'var(--space-1)' }}>
                {debouncedSearchTerm || selectedStatus !== 'ALL' || selectedFeeType !== 'ALL' || selectedPaymentMethod !== 'ALL' || dateFrom || dateTo
                  ? 'No payment transactions matched your active filters.'
                  : 'No payment transactions are currently logged in the ledger.'}
              </p>
            </div>
          ) : (
            <>
              {isMobile ? (
                <div className="mobile-record-list" data-testid="payments-mobile-cards">
                  {paymentsData.items.map((txn) => {
                    const isRefunded =
                      txn.status === 'REFUNDED' ||
                      txn.status === 'REFUND_PENDING' ||
                      txn.refundStatus === 'REFUNDED' ||
                      txn.refundStatus === 'REFUND_PENDING';
                    return (
                      <div
                        key={txn.id}
                        className="mobile-record-card"
                        onClick={() => {
                          setSelectedTxn(txn);
                          setIsDetailOpen(true);
                        }}
                        style={{ cursor: 'pointer' }}
                      >
                        <div className="mobile-record-card-header">
                          <div style={{ minWidth: 0, flex: 1 }}>
                            <div style={{ fontFamily: 'monospace', fontWeight: 700, fontSize: 'var(--font-size-xs)', color: 'var(--color-text-primary)', overflowWrap: 'anywhere' }}>
                              {txn.id}
                            </div>
                            <div style={{ fontWeight: 700, fontSize: 'var(--font-size-base)', color: 'var(--color-brand-700)', marginTop: '2px' }}>
                              {formatCurrencyINR(txn.amountINR)}
                            </div>
                          </div>
                          <StatusBadge status={txn.status} />
                        </div>

                        <div className="mobile-record-meta-grid">
                          <div>
                            <div className="mobile-record-label">Customer Payer</div>
                            <div className="mobile-record-value">{txn.customerName}</div>
                            <div style={{ fontSize: '11px', color: 'var(--color-text-secondary)' }}>
                              <MaskedPhoneText phone={txn.customerPhoneMasked} entityId={txn.customerId} entityType="customer" />
                            </div>
                          </div>
                          <div>
                            <div className="mobile-record-label">Booking</div>
                            <div className="mobile-record-value">
                              {canViewBookings && txn.bookingId ? (
                                <Link
                                  to={`/bookings?search=${encodeURIComponent(txn.bookingRef)}`}
                                  style={{ color: 'var(--color-brand-600)', fontWeight: 600, textDecoration: 'none' }}
                                  onClick={(e) => e.stopPropagation()}
                                >
                                  {txn.bookingRef}
                                </Link>
                              ) : (
                                txn.bookingRef
                              )}
                            </div>
                          </div>
                          <div>
                            <div className="mobile-record-label">Fee Type</div>
                            <div className="mobile-record-value">{txn.feeType.replace(/_/g, ' ')}</div>
                          </div>
                          <div>
                            <div className="mobile-record-label">Method</div>
                            <div className="mobile-record-value">{txn.paymentMethod}</div>
                          </div>
                          {activeTab === 'refunds' && (
                            <div>
                              <div className="mobile-record-label">Refunded</div>
                              <div className="mobile-record-value" style={{ color: '#e11d48' }}>
                                {formatCurrencyINR(txn.refund?.refundAmountINR || txn.amountINR)}
                              </div>
                            </div>
                          )}
                          <div>
                            <div className="mobile-record-label">Recorded Date</div>
                            <div className="mobile-record-value">{formatDateTimeIST(txn.paidAt || txn.createdAt || txn.timestamp)}</div>
                          </div>
                        </div>

                        <div className="mobile-record-actions" onClick={(e) => e.stopPropagation()}>
                          <button
                            type="button"
                            onClick={() => {
                              setSelectedTxn(txn);
                              setIsDetailOpen(true);
                            }}
                            style={{
                              padding: '6px 12px',
                              borderRadius: 'var(--radius-sm)',
                              border: '1px solid var(--color-border)',
                              backgroundColor: 'var(--color-surface)',
                              cursor: 'pointer',
                              display: 'inline-flex',
                              alignItems: 'center',
                              gap: '4px',
                              fontSize: '12px',
                              fontWeight: 600,
                              minHeight: '34px',
                            }}
                          >
                            <Eye size={13} />
                            <span>View</span>
                          </button>
                          {canRefund && (txn.status === 'REFUND_PENDING' || txn.refundStatus === 'REFUND_PENDING') && (
                            <button
                              type="button"
                              onClick={() => handleVerifyPaymentStatus(txn)}
                              disabled={isVerifying}
                              style={{
                                padding: '6px 12px',
                                borderRadius: 'var(--radius-sm)',
                                border: '1px solid #fde68a',
                                backgroundColor: '#fffbeb',
                                color: '#92400e',
                                cursor: isVerifying ? 'not-allowed' : 'pointer',
                                display: 'inline-flex',
                                alignItems: 'center',
                                gap: '4px',
                                fontSize: '12px',
                                fontWeight: 700,
                                minHeight: '34px',
                              }}
                            >
                              <RefreshCw size={12} className={isVerifying ? 'animate-spin' : ''} />
                              <span>Reconcile</span>
                            </button>
                          )}
                          {canRefund && (txn.status === 'PAID' || txn.status === 'SUCCEEDED') && !isRefunded && (
                            <button
                              type="button"
                              onClick={() => handleInitiateRefundClick(txn)}
                              style={{
                                padding: '6px 12px',
                                borderRadius: 'var(--radius-sm)',
                                border: '1px solid #fecdd3',
                                backgroundColor: '#fff1f2',
                                color: '#e11d48',
                                cursor: 'pointer',
                                display: 'inline-flex',
                                alignItems: 'center',
                                gap: '4px',
                                fontSize: '12px',
                                fontWeight: 700,
                                minHeight: '34px',
                              }}
                            >
                              <RotateCcw size={12} />
                              <span>Refund</span>
                            </button>
                          )}
                        </div>
                      </div>
                    );
                  })}
                </div>
              ) : (
              <div
                className="table-responsive-container"
                tabIndex={0}
                role="region"
                aria-label={activeTab === 'refunds' ? 'Refund records scrollable table' : 'Payment transactions scrollable table'}
                style={{ overflowX: 'auto', WebkitOverflowScrolling: 'touch', border: '1px solid var(--color-border)', borderRadius: 'var(--radius-md)', width: '100%', maxWidth: '100%' }}
              >
                <table style={{ width: '100%', minWidth: '760px', borderCollapse: 'collapse', fontSize: 'var(--font-size-xs)' }}>
                  <thead>
                    <tr style={{ backgroundColor: 'var(--color-bg-subtle)', borderBottom: '1px solid var(--color-border)', textAlign: 'left' }}>
                      <th style={{ padding: 'var(--space-3) var(--space-4)', fontWeight: 700, color: 'var(--color-text-secondary)', whiteSpace: 'nowrap' }}>Transaction Ref</th>
                      <th style={{ padding: 'var(--space-3) var(--space-4)', fontWeight: 700, color: 'var(--color-text-secondary)', whiteSpace: 'nowrap' }}>Booking</th>
                      <th style={{ padding: 'var(--space-3) var(--space-4)', fontWeight: 700, color: 'var(--color-text-secondary)', whiteSpace: 'nowrap' }}>Customer Payer</th>
                      <th style={{ padding: 'var(--space-3) var(--space-4)', fontWeight: 700, color: 'var(--color-text-secondary)', whiteSpace: 'nowrap' }}>Fee Type</th>
                      <th style={{ padding: 'var(--space-3) var(--space-4)', fontWeight: 700, color: 'var(--color-text-secondary)', whiteSpace: 'nowrap' }}>Amount</th>
                      {activeTab === 'refunds' && (
                        <th style={{ padding: 'var(--space-3) var(--space-4)', fontWeight: 700, color: 'var(--color-text-secondary)', whiteSpace: 'nowrap' }}>Refunded</th>
                      )}
                      <th style={{ padding: 'var(--space-3) var(--space-4)', fontWeight: 700, color: 'var(--color-text-secondary)', whiteSpace: 'nowrap' }}>Payment Method</th>
                      <th style={{ padding: 'var(--space-3) var(--space-4)', fontWeight: 700, color: 'var(--color-text-secondary)', whiteSpace: 'nowrap' }}>Status</th>
                      <th style={{ padding: 'var(--space-3) var(--space-4)', fontWeight: 700, color: 'var(--color-text-secondary)', whiteSpace: 'nowrap' }}>Recorded Date</th>
                      <th style={{ padding: 'var(--space-3) var(--space-4)', fontWeight: 700, color: 'var(--color-text-secondary)', textAlign: 'right', whiteSpace: 'nowrap' }}>Actions</th>
                    </tr>
                  </thead>
                  <tbody>
                    {paymentsData.items.map((txn) => {
                      const isRefunded =
                        txn.status === 'REFUNDED' ||
                        txn.status === 'REFUND_PENDING' ||
                        txn.refundStatus === 'REFUNDED' ||
                        txn.refundStatus === 'REFUND_PENDING';
                      return (
                        <tr
                          key={txn.id}
                          className="table-data-row"
                          style={{
                            borderBottom: '1px solid var(--color-border)',
                            backgroundColor: 'var(--color-surface)',
                            transition: 'background-color 150ms ease',
                          }}
                        >
                          <td style={{ padding: 'var(--space-3) var(--space-4)', fontFamily: 'monospace', fontWeight: 600 }}>
                            {txn.id}
                          </td>
                          <td style={{ padding: 'var(--space-3) var(--space-4)' }}>
                            {canViewBookings && txn.bookingId ? (
                              <Link
                                to={`/bookings?search=${encodeURIComponent(txn.bookingRef)}`}
                                style={{
                                  color: 'var(--color-brand-600)',
                                  fontWeight: 600,
                                  textDecoration: 'none',
                                  display: 'inline-flex',
                                  alignItems: 'center',
                                  minHeight: '24px',
                                }}
                                onClick={(e) => e.stopPropagation()}
                              >
                                {txn.bookingRef}
                              </Link>
                            ) : (
                              <strong>{txn.bookingRef}</strong>
                            )}
                          </td>
                          <td style={{ padding: 'var(--space-3) var(--space-4)' }}>
                            <div style={{ fontWeight: 600, color: 'var(--color-text-primary)' }}>{txn.customerName}</div>
                            <div style={{ color: 'var(--color-text-secondary)', fontSize: '11px' }}>
                              <MaskedPhoneText
                                phone={txn.customerPhoneMasked}
                                entityId={txn.customerId}
                                entityType="customer"
                              />
                            </div>
                          </td>
                          <td style={{ padding: 'var(--space-3) var(--space-4)' }}>
                            <span style={{ fontWeight: 500 }}>{(txn.feeCode || txn.feeType).replace(/_/g, ' ')}</span>
                          </td>
                          <td style={{ padding: 'var(--space-3) var(--space-4)', fontWeight: 700, color: 'var(--color-text-primary)' }}>
                            {formatCurrencyINR(txn.amountINR)}
                          </td>
                          {activeTab === 'refunds' && (
                            <td style={{ padding: 'var(--space-3) var(--space-4)', fontWeight: 700, color: '#e11d48' }}>
                              {formatCurrencyINR(txn.refund?.refundAmountINR || txn.amountINR)}
                            </td>
                          )}
                          <td style={{ padding: 'var(--space-3) var(--space-4)', color: 'var(--color-text-secondary)' }}>
                            {txn.paymentMethod
                              ? /^(upi|neft|rtgs|imps|emi|cod)$/i.test(txn.paymentMethod.trim())
                                ? txn.paymentMethod.trim().toUpperCase()
                                : txn.paymentMethod
                              : '—'}
                          </td>
                          <td style={{ padding: 'var(--space-3) var(--space-4)' }}>
                            <StatusBadge status={txn.status} />
                          </td>
                          <td style={{ padding: 'var(--space-3) var(--space-4)', color: 'var(--color-text-secondary)', whiteSpace: 'nowrap' }}>
                            {formatDateTimeIST(txn.paidAt || txn.createdAt || txn.timestamp)}
                          </td>
                          <td style={{ padding: 'var(--space-3) var(--space-4)', textAlign: 'right' }} onClick={(e) => e.stopPropagation()}>
                            <div style={{ display: 'inline-flex', alignItems: 'center', gap: 'var(--space-2)' }}>
                              <button
                                type="button"
                                onClick={() => {
                                  setSelectedTxn(txn);
                                  setIsDetailOpen(true);
                                }}
                                style={{
                                  padding: '4px 8px',
                                  borderRadius: 'var(--radius-sm)',
                                  border: '1px solid var(--color-border)',
                                  backgroundColor: 'var(--color-surface)',
                                  cursor: 'pointer',
                                  display: 'inline-flex',
                                  alignItems: 'center',
                                  gap: '4px',
                                  fontSize: '11px',
                                  fontWeight: 600,
                                }}
                              >
                                <Eye size={12} />
                                <span>View</span>
                              </button>

                              {/* Reconcile Action for pending refunds */}
                              {canRefund && (txn.status === 'REFUND_PENDING' || txn.refundStatus === 'REFUND_PENDING') && (
                                <button
                                  type="button"
                                  onClick={() => handleVerifyPaymentStatus(txn)}
                                  disabled={isVerifying}
                                  style={{
                                    padding: '4px 8px',
                                    borderRadius: 'var(--radius-sm)',
                                    border: '1px solid #fde68a',
                                    backgroundColor: '#fffbeb',
                                    color: '#92400e',
                                    cursor: isVerifying ? 'not-allowed' : 'pointer',
                                    display: 'inline-flex',
                                    alignItems: 'center',
                                    gap: '4px',
                                    fontSize: '11px',
                                    fontWeight: 700,
                                  }}
                                  title="Reconcile refund status with payment gateway"
                                >
                                  <RefreshCw size={12} className={isVerifying ? 'animate-spin' : ''} />
                                  <span>Reconcile</span>
                                </button>
                              )}

                              {/* Direct Refund Action for Super Admin with permission */}
                              {canRefund && (txn.status === 'PAID' || txn.status === 'SUCCEEDED') && !isRefunded && (
                                <button
                                  type="button"
                                  onClick={() => handleInitiateRefundClick(txn)}
                                  style={{
                                    padding: '4px 8px',
                                    borderRadius: 'var(--radius-sm)',
                                    border: '1px solid #fecdd3',
                                    backgroundColor: '#fff1f2',
                                    color: '#e11d48',
                                    cursor: 'pointer',
                                    display: 'inline-flex',
                                    alignItems: 'center',
                                    gap: '4px',
                                    fontSize: '11px',
                                    fontWeight: 700,
                                  }}
                                >
                                  <RotateCcw size={12} />
                                  <span>Refund</span>
                                </button>
                              )}
                            </div>
                          </td>
                        </tr>
                      );
                    })}
                  </tbody>
                </table>
              </div>
              )}

              {/* Pagination Controls */}
              {paymentsData.totalPages > 1 && (
                <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', paddingTop: 'var(--space-3)', flexWrap: 'wrap', gap: 'var(--space-2)' }}>
                  <span style={{ fontSize: 'var(--font-size-xs)', color: 'var(--color-text-secondary)' }}>
                    Showing Page {paymentsData.page} of {paymentsData.totalPages} ({paymentsData.totalCount} total records)
                  </span>
                  <div style={{ display: 'flex', gap: 'var(--space-2)' }}>
                    <button
                      type="button"
                      disabled={paymentsData.page <= 1}
                      onClick={() => setCurrentPage((p) => Math.max(1, p - 1))}
                      style={{
                        padding: '4px 10px',
                        borderRadius: 'var(--radius-md)',
                        border: '1px solid var(--color-border)',
                        backgroundColor: 'var(--color-surface)',
                        cursor: paymentsData.page <= 1 ? 'not-allowed' : 'pointer',
                        opacity: paymentsData.page <= 1 ? 0.5 : 1,
                        fontSize: 'var(--font-size-xs)',
                        display: 'inline-flex',
                        alignItems: 'center',
                        gap: '4px',
                      }}
                    >
                      <ChevronLeft size={14} /> Previous
                    </button>
                    <button
                      type="button"
                      disabled={paymentsData.page >= paymentsData.totalPages}
                      onClick={() => setCurrentPage((p) => Math.min(paymentsData.totalPages, p + 1))}
                      style={{
                        padding: '4px 10px',
                        borderRadius: 'var(--radius-md)',
                        border: '1px solid var(--color-border)',
                        backgroundColor: 'var(--color-surface)',
                        cursor: paymentsData.page >= paymentsData.totalPages ? 'not-allowed' : 'pointer',
                        opacity: paymentsData.page >= paymentsData.totalPages ? 0.5 : 1,
                        fontSize: 'var(--font-size-xs)',
                        display: 'inline-flex',
                        alignItems: 'center',
                        gap: '4px',
                      }}
                    >
                      Next <ChevronRight size={14} />
                    </button>
                  </div>
                </div>
              )}
            </>
          )}
        </div>
      )}

      {/* Tab Content 3: Fee Records & Revenue Streams (Commercial Model) */}
      {activeTab === 'fee-records' && (
        <div style={{ display: 'flex', flexDirection: 'column', gap: 'var(--space-4)' }}>
          {/* Commercial Framework Notice */}
          <div
            style={{
              padding: 'var(--space-4)',
              backgroundColor: 'var(--color-bg-subtle)',
              borderRadius: 'var(--radius-lg)',
              border: '1px solid var(--color-border)',
              display: 'flex',
              justifyContent: 'space-between',
              alignItems: 'center',
              flexWrap: 'wrap',
              gap: 'var(--space-3)',
            }}
          >
            <div>
              <h3 style={{ fontSize: 'var(--font-size-sm)', fontWeight: 700, color: 'var(--color-navy)', margin: 0 }}>
                Commercial Revenue Streams & Configured Rates
              </h3>
              <p style={{ fontSize: 'var(--font-size-xs)', color: 'var(--color-text-secondary)', marginTop: '4px', margin: 0 }}>
                Commercial rates are flexible and configurable from the Admin Portal without rebuilding payment logic.
              </p>
            </div>

            {(canManagePayment || canManageConfig) && (
              <Link
                to="/configuration?tab=fees"
                style={{
                  padding: '6px 14px',
                  borderRadius: 'var(--radius-md)',
                  backgroundColor: 'var(--color-brand-600)',
                  color: '#ffffff',
                  fontSize: 'var(--font-size-xs)',
                  fontWeight: 600,
                  textDecoration: 'none',
                  display: 'inline-flex',
                  alignItems: 'center',
                  gap: '6px',
                }}
              >
                <span>Configure in Pricing Plans</span>
                <ArrowUpRight size={14} />
              </Link>
            )}
          </div>

          {/* Fee Records Table */}
          {isFeesLoading ? (
            <div style={{ display: 'flex', justifyContent: 'center', padding: 'var(--space-12)' }}>
              <LoadingSpinner size={32} />
            </div>
          ) : isFeesError ? (
            <div
              style={{
                padding: 'var(--space-8)',
                textAlign: 'center',
                backgroundColor: 'var(--color-status-danger-bg)',
                borderRadius: 'var(--radius-lg)',
                border: '1px solid var(--color-status-danger-border)',
              }}
            >
              <AlertTriangle size={32} color="var(--color-status-danger-text)" style={{ margin: '0 auto var(--space-2)' }} />
              <h3 style={{ fontSize: 'var(--font-size-base)', fontWeight: 700, color: 'var(--color-status-danger-text)' }}>
                Failed to load fee schedule
              </h3>
              <p style={{ fontSize: 'var(--font-size-sm)', color: 'var(--color-status-danger-text)', marginTop: 'var(--space-1)' }}>
                Unable to retrieve the commercial fee catalog from the backend. Please retry.
              </p>
              <button
                type="button"
                onClick={() => refetchFees()}
                style={{
                  marginTop: 'var(--space-4)',
                  padding: 'var(--space-2) var(--space-4)',
                  borderRadius: 'var(--radius-md)',
                  backgroundColor: 'var(--color-surface)',
                  border: '1px solid var(--color-border)',
                  cursor: 'pointer',
                  fontWeight: 600,
                  fontSize: 'var(--font-size-xs)',
                }}
              >
                Retry Loading Fees
              </button>
            </div>
          ) : !feeRecords || feeRecords.length === 0 ? (
            <div
              style={{
                padding: 'var(--space-12)',
                textAlign: 'center',
                backgroundColor: 'var(--color-surface)',
                borderRadius: 'var(--radius-lg)',
                border: '1px dashed var(--color-border)',
              }}
            >
              <Tag size={36} color="var(--color-text-tertiary)" style={{ margin: '0 auto var(--space-2)' }} />
              <h3 style={{ fontSize: 'var(--font-size-base)', fontWeight: 600, color: 'var(--color-text-secondary)' }}>
                No fee records configured
              </h3>
              <p style={{ fontSize: 'var(--font-size-xs)', color: 'var(--color-text-tertiary)', marginTop: 'var(--space-1)' }}>
                No active commercial fee entries were returned by the backend fee catalog.
              </p>
            </div>
          ) : isMobile ? (
            <div className="mobile-record-list" data-testid="payments-fees-mobile-cards">
              {feeRecords.map((fee) => {
                const policyMap: Record<string, string> = {
                  BOOKING: 'One-time platform fee for confirmed worker booking',
                  PLACEMENT: 'Fee for successful monthly domestic staff placement',
                  VERIFICATION: 'Optional background & police verification service',
                  REPLACEMENT_PLAN: 'Extended replacement coverage plan',
                  SUBSCRIPTION: 'Monthly/quarterly customer membership support plan',
                  CANCELLATION: 'Cancellation policy terms & processing rate',
                };
                return (
                  <div key={fee.code} className="mobile-record-card">
                    <div className="mobile-record-card-header">
                      <div>
                        <div style={{ fontFamily: 'monospace', fontWeight: 700, fontSize: 'var(--font-size-xs)' }}>
                          {fee.code}
                        </div>
                        <div style={{ fontWeight: 800, color: 'var(--color-brand-700)', fontSize: 'var(--font-size-base)', marginTop: '2px' }}>
                          {formatCurrencyINR(fee.amountINR)}
                        </div>
                      </div>
                      <span
                        style={{
                          padding: '2px 8px',
                          borderRadius: 'var(--radius-full)',
                          fontSize: '11px',
                          fontWeight: 700,
                          backgroundColor: fee.isActive ? 'var(--color-status-success-bg)' : 'var(--color-bg-subtle)',
                          color: fee.isActive ? 'var(--color-status-success-text)' : 'var(--color-text-tertiary)',
                          border: `1px solid ${fee.isActive ? 'var(--color-status-success-border)' : 'var(--color-border)'}`,
                        }}
                      >
                        {fee.isActive ? 'ACTIVE' : 'INACTIVE'}
                      </span>
                    </div>
                    <div className="mobile-record-meta-grid">
                      <div>
                        <div className="mobile-record-label">Revenue Stream Kind</div>
                        <div className="mobile-record-value">{fee.kind.replace(/_/g, ' ')}</div>
                      </div>
                      <div>
                        <div className="mobile-record-label">Last Updated</div>
                        <div className="mobile-record-value">{formatDateTimeIST(fee.updatedAt)}</div>
                      </div>
                    </div>
                    <div>
                      <div className="mobile-record-label">Revenue Policy</div>
                      <div style={{ fontSize: '12px', color: 'var(--color-text-secondary)', lineHeight: 1.4 }}>
                        {policyMap[fee.kind] || 'Commercial fee schedule'}
                      </div>
                    </div>
                  </div>
                );
              })}
            </div>
          ) : (
            <div
              className="table-responsive-container"
              tabIndex={0}
              role="region"
              aria-label="Fee records scrollable table"
              style={{ overflowX: 'auto', WebkitOverflowScrolling: 'touch', border: '1px solid var(--color-border)', borderRadius: 'var(--radius-md)', backgroundColor: 'var(--color-surface)', width: '100%', maxWidth: '100%' }}
            >
              <table style={{ width: '100%', minWidth: '680px', borderCollapse: 'collapse', fontSize: 'var(--font-size-xs)' }}>
                <thead>
                  <tr style={{ backgroundColor: 'var(--color-bg-subtle)', borderBottom: '1px solid var(--color-border)', textAlign: 'left' }}>
                    <th style={{ padding: 'var(--space-3)', fontWeight: 700, color: 'var(--color-text-secondary)', whiteSpace: 'nowrap' }}>Fee Code</th>
                    <th style={{ padding: 'var(--space-3)', fontWeight: 700, color: 'var(--color-text-secondary)', whiteSpace: 'nowrap' }}>Revenue Stream Kind</th>
                    <th style={{ padding: 'var(--space-3)', fontWeight: 700, color: 'var(--color-text-secondary)', whiteSpace: 'nowrap' }}>Configured Rate</th>
                    <th style={{ padding: 'var(--space-3)', fontWeight: 700, color: 'var(--color-text-secondary)', whiteSpace: 'nowrap' }}>Commercial Status</th>
                    <th style={{ padding: 'var(--space-3)', fontWeight: 700, color: 'var(--color-text-secondary)', whiteSpace: 'nowrap' }}>Realized Collections</th>
                    <th style={{ padding: 'var(--space-3)', fontWeight: 700, color: 'var(--color-text-secondary)', whiteSpace: 'nowrap' }}>Last Updated</th>
                    <th className="table-policy-wrap" style={{ padding: 'var(--space-3)', fontWeight: 700, color: 'var(--color-text-secondary)', minWidth: '220px' }}>Revenue Policy</th>
                  </tr>
                </thead>
                <tbody>
                  {feeRecords.map((fee) => {
                    const feeTotal = financialOverview?.byFeeTypeTotals?.find(
                      (item) => item.feeCode === fee.code || item.feeCode === fee.kind
                    );
                    const policyMap: Record<string, string> = {
                      BOOKING: 'One-time platform fee for confirmed worker booking',
                      PLACEMENT: 'Fee for successful monthly domestic staff placement',
                      VERIFICATION: 'Optional background & police verification service',
                      REPLACEMENT_PLAN: 'Extended replacement coverage plan',
                      SUBSCRIPTION: 'Monthly/quarterly customer membership support plan',
                      CANCELLATION: 'Cancellation policy terms & processing rate',
                    };
                    return (
                      <tr key={fee.code} style={{ borderBottom: '1px solid var(--color-border)' }}>
                        <td style={{ padding: 'var(--space-3) var(--space-4)', fontFamily: 'monospace', fontWeight: 700 }}>
                          {fee.code}
                        </td>
                        <td style={{ padding: 'var(--space-3) var(--space-4)', fontWeight: 600 }}>
                          {fee.kind.replace(/_/g, ' ')}
                        </td>
                        <td style={{ padding: 'var(--space-3) var(--space-4)', fontWeight: 800, color: 'var(--color-brand-700)', fontSize: 'var(--font-size-sm)' }}>
                          {formatCurrencyINR(fee.amountINR)}
                        </td>
                        <td style={{ padding: 'var(--space-3) var(--space-4)' }}>
                          <span
                            style={{
                              padding: '2px 8px',
                              borderRadius: 'var(--radius-full)',
                              fontSize: '11px',
                              fontWeight: 700,
                              backgroundColor: fee.isActive ? 'var(--color-status-success-bg)' : 'var(--color-bg-subtle)',
                              color: fee.isActive ? 'var(--color-status-success-text)' : 'var(--color-text-tertiary)',
                              border: `1px solid ${fee.isActive ? 'var(--color-status-success-border)' : 'var(--color-border)'}`,
                            }}
                          >
                            {fee.isActive ? 'ACTIVE' : 'INACTIVE'}
                          </span>
                        </td>
                        <td style={{ padding: 'var(--space-3) var(--space-4)', color: 'var(--color-text-primary)' }}>
                          {feeTotal ? (
                            <div style={{ display: 'flex', flexDirection: 'column', gap: '2px' }}>
                              <span style={{ fontWeight: 700 }}>
                                {formatCurrencyINR(feeTotal.grossMinor / 100)} ({feeTotal.payments} paid)
                              </span>
                              {feeTotal.refundedMinor > 0 && (
                                <span style={{ fontSize: '11px', color: '#be123c' }}>
                                  Refunded: {formatCurrencyINR(feeTotal.refundedMinor / 100)}
                                </span>
                              )}
                            </div>
                          ) : (
                            <span style={{ color: 'var(--color-text-tertiary)' }}>No settled collections yet</span>
                          )}
                        </td>
                        <td style={{ padding: 'var(--space-3) var(--space-4)', color: 'var(--color-text-secondary)' }}>
                          {formatDateTimeIST(fee.updatedAt)}
                        </td>
                        <td className="table-policy-wrap" style={{ padding: 'var(--space-3)', color: 'var(--color-text-secondary)', minWidth: '220px' }}>
                          {policyMap[fee.kind] || 'Commercial fee schedule'}
                        </td>
                      </tr>
                    );
                  })}
                </tbody>
              </table>
            </div>
          )}
        </div>
      )}

      {/* Tab Content 4: Payment Exceptions & Recovery */}
      {activeTab === 'exceptions' && (
        <div style={{ display: 'flex', flexDirection: 'column', gap: 'var(--space-4)' }} data-testid="payments-exceptions-panel">
          {recoverySummary && (
            <div style={{ display: 'grid', gridTemplateColumns: 'repeat(auto-fit, minmax(170px, 1fr))', gap: 'var(--space-3)' }}>
              <div style={{ padding: 'var(--space-3)', borderRadius: 'var(--radius-md)', border: '1px solid var(--color-border)', backgroundColor: 'var(--color-surface)' }}>
                <div style={{ fontSize: '11px', color: 'var(--color-text-secondary)', fontWeight: 600 }}>OPEN EXCEPTIONS</div>
                <div style={{ fontSize: 'var(--font-size-lg)', fontWeight: 800, color: '#b45309' }}>{recoverySummary.openExceptions}</div>
              </div>
              <div style={{ padding: 'var(--space-3)', borderRadius: 'var(--radius-md)', border: '1px solid var(--color-border)', backgroundColor: 'var(--color-surface)' }}>
                <div style={{ fontSize: '11px', color: 'var(--color-text-secondary)', fontWeight: 600 }}>DUE FOR RECOVERY CHECK</div>
                <div style={{ fontSize: 'var(--font-size-lg)', fontWeight: 800, color: 'var(--color-text-primary)' }}>{recoverySummary.dueForCheck}</div>
              </div>
              <div style={{ padding: 'var(--space-3)', borderRadius: 'var(--radius-md)', border: '1px solid var(--color-border)', backgroundColor: 'var(--color-surface)' }}>
                <div style={{ fontSize: '11px', color: 'var(--color-text-secondary)', fontWeight: 600 }}>WAITING RETRY WINDOW</div>
                <div style={{ fontSize: 'var(--font-size-lg)', fontWeight: 800, color: 'var(--color-text-primary)' }}>{recoverySummary.waitingForCheck}</div>
              </div>
              <div style={{ padding: 'var(--space-3)', borderRadius: 'var(--radius-md)', border: '1px solid var(--color-border)', backgroundColor: 'var(--color-surface)' }}>
                <div style={{ fontSize: '11px', color: 'var(--color-text-secondary)', fontWeight: 600 }}>UNKNOWN ORDER EVENTS</div>
                <div style={{ fontSize: 'var(--font-size-lg)', fontWeight: 800, color: 'var(--color-text-primary)' }}>{recoverySummary.unknownOrderEvents}</div>
              </div>
            </div>
          )}

          <div
            style={{
              backgroundColor: 'var(--color-surface)',
              padding: 'var(--space-4)',
              borderRadius: 'var(--radius-lg)',
              border: '1px solid var(--color-border)',
              display: 'flex',
              flexDirection: 'column',
              gap: 'var(--space-3)',
            }}
          >
            <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', flexWrap: 'wrap', gap: 'var(--space-2)' }}>
              <div>
                <h3 style={{ margin: 0, fontSize: 'var(--font-size-sm)', fontWeight: 700, color: 'var(--color-navy)' }}>
                  Payment Recovery &amp; Exception Queue
                </h3>
                <p style={{ margin: '2px 0 0 0', fontSize: 'var(--font-size-xs)', color: 'var(--color-text-secondary)' }}>
                  Tracks stuck refunds and gateway exceptions from /admin/payment-exceptions without mutating historical transactions.
                </p>
              </div>
              <CustomSelect
                value={exceptionStatusFilter}
                onChange={(val) => setExceptionStatusFilter(val as 'OPEN' | 'RESOLVED' | 'ALL')}
                options={[
                  { value: 'OPEN', label: 'Open Exceptions' },
                  { value: 'RESOLVED', label: 'Resolved Exceptions' },
                  { value: 'ALL', label: 'All Exceptions' },
                ]}
                ariaLabel="Filter exceptions by status"
                testId="exceptions-status-filter"
                minWidth="170px"
              />
            </div>

            {isExceptionsLoading ? (
              <div style={{ display: 'flex', justifyContent: 'center', padding: 'var(--space-8)' }}>
                <LoadingSpinner size={28} />
              </div>
            ) : isExceptionsError ? (
              <div style={{ padding: 'var(--space-6)', textAlign: 'center', color: 'var(--color-status-danger-text)' }}>
                <p style={{ fontSize: 'var(--font-size-sm)', fontWeight: 600 }}>Failed to load payment exceptions.</p>
                <button
                  type="button"
                  onClick={() => refetchExceptions()}
                  style={{ marginTop: '8px', padding: '4px 12px', borderRadius: '6px', border: '1px solid var(--color-border)', cursor: 'pointer' }}
                >
                  Retry
                </button>
              </div>
            ) : !exceptionsData || exceptionsData.items.length === 0 ? (
              <div style={{ padding: 'var(--space-8)', textAlign: 'center', color: 'var(--color-text-tertiary)', fontSize: 'var(--font-size-xs)' }}>
                No payment exceptions matched the selected filter.
              </div>
            ) : (
              <div style={{ overflowX: 'auto' }}>
                <table style={{ width: '100%', minWidth: '720px', borderCollapse: 'collapse', fontSize: 'var(--font-size-xs)' }}>
                  <thead>
                    <tr style={{ backgroundColor: 'var(--color-bg-subtle)', borderBottom: '1px solid var(--color-border)', textAlign: 'left' }}>
                      <th style={{ padding: 'var(--space-3)', fontWeight: 700, color: 'var(--color-text-secondary)' }}>Kind / Status</th>
                      <th style={{ padding: 'var(--space-3)', fontWeight: 700, color: 'var(--color-text-secondary)' }}>Payment &amp; Booking</th>
                      <th style={{ padding: 'var(--space-3)', fontWeight: 700, color: 'var(--color-text-secondary)' }}>Amount</th>
                      <th style={{ padding: 'var(--space-3)', fontWeight: 700, color: 'var(--color-text-secondary)' }}>Recovery Diagnostics</th>
                      <th style={{ padding: 'var(--space-3)', fontWeight: 700, color: 'var(--color-text-secondary)' }}>Created</th>
                      <th style={{ padding: 'var(--space-3)', fontWeight: 700, color: 'var(--color-text-secondary)', textAlign: 'right' }}>Actions</th>
                    </tr>
                  </thead>
                  <tbody>
                    {exceptionsData.items.map((exc) => (
                      <React.Fragment key={exc.id}>
                        <tr style={{ borderBottom: '1px solid var(--color-border)' }}>
                          <td style={{ padding: 'var(--space-3)' }}>
                            <div style={{ fontWeight: 700, color: 'var(--color-navy)' }}>{exc.kind}</div>
                            <div style={{ fontSize: '11px', fontWeight: 700, color: exc.status === 'OPEN' ? '#b45309' : '#15803d', marginTop: '2px' }}>
                              {exc.status}
                            </div>
                          </td>
                          <td style={{ padding: 'var(--space-3)', fontFamily: 'monospace' }}>
                            <div>{exc.paymentId}</div>
                            {exc.bookingId && (
                              <div style={{ fontSize: '11px', color: 'var(--color-text-tertiary)' }}>
                                Booking: {exc.bookingId.slice(0, 8)}...
                              </div>
                            )}
                          </td>
                          <td style={{ padding: 'var(--space-3)', fontWeight: 700 }}>
                            {formatCurrencyINR(exc.amountINR)}
                            {exc.paymentStatus && (
                              <div style={{ fontSize: '11px', color: 'var(--color-text-tertiary)', fontWeight: 500 }}>
                                {exc.paymentStatus}
                              </div>
                            )}
                          </td>
                          <td style={{ padding: 'var(--space-3)', color: 'var(--color-text-secondary)' }}>
                            <div>
                              Attempts: <strong>{exc.attempts ?? 0}</strong>
                              {exc.requiredAction ? ` • Action: ${exc.requiredAction}` : ''}
                            </div>
                            {exc.lastNote && (
                              <div style={{ fontSize: '11px', color: 'var(--color-text-tertiary)', marginTop: '2px' }}>
                                Note: {exc.lastNote}
                              </div>
                            )}
                            {exc.resolutionNote && (
                              <div style={{ fontSize: '11px', color: '#15803d', marginTop: '2px' }}>
                                Resolution: {exc.resolutionNote}
                              </div>
                            )}
                          </td>
                          <td style={{ padding: 'var(--space-3)', color: 'var(--color-text-secondary)' }}>
                            {formatDateTimeIST(exc.createdAt)}
                          </td>
                          <td style={{ padding: 'var(--space-3)', textAlign: 'right' }}>
                            <div style={{ display: 'inline-flex', gap: '6px' }}>
                              <button
                                type="button"
                                onClick={() => handleInspectExceptionPayment(exc.paymentId)}
                                style={{
                                  padding: '4px 10px',
                                  borderRadius: '6px',
                                  border: '1px solid var(--color-border)',
                                  backgroundColor: 'var(--color-surface)',
                                  color: 'var(--color-text-primary)',
                                  fontSize: '11px',
                                  fontWeight: 600,
                                  cursor: 'pointer',
                                  display: 'inline-flex',
                                  alignItems: 'center',
                                  gap: '4px',
                                }}
                              >
                                <Eye size={12} /> Inspect Payment
                              </button>
                              {exc.status === 'OPEN' && canManagePayment && (
                                <button
                                  type="button"
                                  onClick={() => {
                                    setResolvingExceptionId(resolvingExceptionId === exc.id ? null : exc.id);
                                    setExceptionResolutionNote('');
                                  }}
                                  style={{
                                    padding: '4px 10px',
                                    borderRadius: '6px',
                                    border: '1px solid var(--color-brand-600)',
                                    backgroundColor: 'var(--color-brand-50)',
                                    color: 'var(--color-brand-700)',
                                    fontSize: '11px',
                                    fontWeight: 600,
                                    cursor: 'pointer',
                                  }}
                                >
                                  Resolve
                                </button>
                              )}
                            </div>
                          </td>
                        </tr>
                        {resolvingExceptionId === exc.id && canManagePayment && (
                          <tr style={{ backgroundColor: '#f8fafc', borderBottom: '1px solid var(--color-border)' }}>
                            <td colSpan={6} style={{ padding: 'var(--space-3)' }}>
                              <div style={{ display: 'flex', gap: '8px', alignItems: 'center', flexWrap: 'wrap' }}>
                                <input
                                  type="text"
                                  value={exceptionResolutionNote}
                                  onChange={(e) => setExceptionResolutionNote(e.target.value)}
                                  placeholder="Enter verified resolution justification (min 3 characters)..."
                                  aria-label="Exception resolution note"
                                  style={{
                                    flex: '1 1 280px',
                                    height: '34px',
                                    padding: '0 10px',
                                    borderRadius: '6px',
                                    border: '1px solid var(--color-border)',
                                    fontSize: 'var(--font-size-xs)',
                                  }}
                                />
                                <button
                                  type="button"
                                  disabled={isResolvingException || exceptionResolutionNote.trim().length < 3}
                                  onClick={() => handleResolveExceptionSubmit(exc.id)}
                                  style={{
                                    height: '34px',
                                    padding: '0 12px',
                                    borderRadius: '6px',
                                    border: 'none',
                                    backgroundColor: 'var(--color-brand-600)',
                                    color: '#ffffff',
                                    fontSize: 'var(--font-size-xs)',
                                    fontWeight: 600,
                                    cursor: isResolvingException || exceptionResolutionNote.trim().length < 3 ? 'not-allowed' : 'pointer',
                                    opacity: isResolvingException || exceptionResolutionNote.trim().length < 3 ? 0.6 : 1,
                                  }}
                                >
                                  {isResolvingException ? 'Saving...' : 'Confirm Resolution'}
                                </button>
                                <button
                                  type="button"
                                  onClick={() => {
                                    setResolvingExceptionId(null);
                                    setExceptionResolutionNote('');
                                  }}
                                  style={{
                                    height: '34px',
                                    padding: '0 10px',
                                    borderRadius: '6px',
                                    border: '1px solid var(--color-border)',
                                    backgroundColor: 'var(--color-surface)',
                                    fontSize: 'var(--font-size-xs)',
                                    cursor: 'pointer',
                                  }}
                                >
                                  Cancel
                                </button>
                              </div>
                            </td>
                          </tr>
                        )}
                      </React.Fragment>
                    ))}
                  </tbody>
                </table>
              </div>
            )}
          </div>
        </div>
      )}

      {/* Transaction Detail Modal */}
      <TransactionDetailModal
        transaction={selectedTxn}
        isOpen={isDetailOpen}
        onClose={() => {
          setIsDetailOpen(false);
          setModalFeedback(null);
        }}
        onVerifyPaymentStatus={handleVerifyPaymentStatus}
        onReconcile={handleVerifyPaymentStatus}
        isVerifying={isVerifying}
        isReconciling={isVerifying}
        isProcessingRefund={isProcessingRefund}
        onProcessRefund={handleInitiateRefundClick}
        onInitiateRefund={handleInitiateRefundClick}
        feedback={modalFeedback}
      />

      {/* Audited Refund Processing Modal */}
      <RefundProcessingModal
        transaction={refundTargetTxn}
        isOpen={isRefundModalOpen}
        onClose={() => {
          setIsRefundModalOpen(false);
          setRefundTargetTxn(null);
        }}
        onConfirmRefund={handleConfirmRefund}
        isProcessing={isProcessingRefund}
      />
    </div>
  );
};

export default PaymentsListPage;
