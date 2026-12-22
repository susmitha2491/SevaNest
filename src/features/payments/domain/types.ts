export type FeeClassification =
  | 'BOOKING_FEE'
  | 'PLACEMENT_FEE'
  | 'REPLACEMENT_PLAN'
  | 'SUBSCRIPTION'
  | 'VERIFICATION_FEE'
  | 'CANCELLATION_FEE'
  | string;

export type PaymentStatus =
  | 'PAID'
  | 'SUCCEEDED'
  | 'CREATED'
  | 'PENDING'
  | 'FAILED'
  | 'PAYMENT_FAILED'
  | 'REFUND_PENDING'
  | 'REFUNDED'
  | 'REFUND_FAILED';

export type RefundStatus = 'REFUND_PENDING' | 'REFUNDED' | 'REFUND_FAILED';

export interface RefundDto {
  approval: 'APPROVE';
  reason: string;
}

export interface ProcessRefundOptions {
  idempotencyKey?: string;
}

export interface RefundRecord {
  refundStatus: RefundStatus;
  refundAmountINR: number;
  refundedAt?: string;
  authorizedAt?: string;
  refundReason?: string;
  refundedByUserId?: string;
  refundId?: string;
  providerRefundId?: string;
  gatewayResultCode?: string;
  reasonCategory?: string;
  remarks?: string;
  processedBy?: string;
  processedAt?: string;
  idempotencyKey?: string;
  mockIdempotencyKey?: string;
}

export interface RefundExceptionSummary {
  id: string;
  kind: string;
  status: string;
  requiredAction?: string | null;
  attempts?: number;
  lastNote?: string | null;
  createdAt?: string;
}

export interface RefundAuditSummary {
  authorizedAt?: string;
  lastGatewayOutcome?: string;
  lastGatewayResultCode?: string;
  lastGatewayAttemptAt?: string;
  retryCount: number;
  initialAuthorizationCount: number;
  adminGatewayAttemptCount: number;
  isIncomplete?: boolean;
}

export interface AdminActorSummary {
  id: string;
  name?: string;
  email?: string;
  role?: string;
}

export interface RefundDiagnosticContext {
  exception?: RefundExceptionSummary | null;
  audit?: RefundAuditSummary | null;
  adminActor?: AdminActorSummary | null;
}

export type FeeKind =
  | 'BOOKING'
  | 'PLACEMENT'
  | 'VERIFICATION'
  | 'REPLACEMENT_PLAN'
  | 'SUBSCRIPTION'
  | 'CANCELLATION';

export interface FeeRecord {
  code: string;
  kind: FeeKind;
  amountMinor: number;
  amountINR: number;
  currency: string;
  isActive: boolean;
  updatedAt: string;
}

export interface FeeBreakdown {
  baseAmount: number;
  gstAmount: number;
  platformCommission: number;
}

export interface PaymentTransaction {
  id: string;
  customerId: string;
  customerUserId?: string;
  customerName: string;
  customerPhoneMasked: string;
  customerPhone?: string;
  bookingRef: string;
  bookingId?: string;
  serviceCategory: string;
  feeType: FeeClassification;
  feeCode?: string;
  feeKind?: FeeKind;
  feeDescription: string;
  amountINR: number;
  amountMinor?: number;
  paymentMethod: string;
  paymentMethodDetail?: string;
  gatewayRef: string;
  status: PaymentStatus;
  rawStatus?: string;
  timestamp: string;
  createdAt?: string;
  paidAt?: string;
  providerOrderId?: string;
  providerPaymentId?: string;
  receiptNumber?: string;
  failureReason?: string;
  failureCode?: string;
  breakdown: FeeBreakdown;
  refundStatus?: RefundStatus | null;
  refundedAt?: string | null;
  refund?: RefundRecord;
}

export interface PaymentFilterCriteria {
  searchTerm?: string;
  status?: string;
  feeType?: string;
  paymentMethod?: string;
  dateFrom?: string;
  dateTo?: string;
  page?: number;
  pageSize?: number;
  sortBy?: 'timestamp' | 'amountINR' | 'customerName' | 'status';
  sortOrder?: 'asc' | 'desc';
  refunded?: boolean;
  exportedBy?: string;
}

export interface PaginatedPayments {
  items: PaymentTransaction[];
  totalCount: number;
  page: number;
  pageSize: number;
  totalPages: number;
  totalGrossCollectionsINR: number;
}

export interface FeeTypeCollectionSummary {
  feeCode: string;
  currency: string;
  payments: number;
  grossMinor: number;
  refundedMinor: number;
}

export interface FinancialOverviewMetrics {
  grossSettledCollectionsINR: number;
  totalLedgerRecords: number;
  totalRefundedINR?: number;
  netCollectionsINR?: number;
  byFeeTypeTotals?: FeeTypeCollectionSummary[];
}

export interface PaymentExceptionRecord {
  id: string;
  kind: string;
  status: string;
  paymentId: string;
  bookingId?: string;
  bookingStatus?: string | null;
  paymentStatus?: string;
  amountMinor: number;
  amountINR: number;
  currency: string;
  providerOrderId?: string | null;
  providerPaymentId?: string | null;
  requiredAction?: string | null;
  attempts?: number;
  lastNote?: string | null;
  createdAt: string;
  resolvedAt?: string | null;
  resolvedByUserId?: string | null;
  resolutionNote?: string | null;
}

export interface PaymentRecoverySummary {
  dueForCheck: number;
  claimedNow: number;
  waitingForCheck: number;
  oldestDueSeconds: number | null;
  openExceptions: number;
  openExceptionsByKind: Record<string, number>;
  unknownOrderEvents: number;
}

export interface IPaymentRepository {
  getTransactions(filter?: PaymentFilterCriteria): Promise<PaginatedPayments>;
  getTransactionById(id: string): Promise<PaymentTransaction | null>;
  getFinancialOverview(from?: string, to?: string): Promise<FinancialOverviewMetrics>;
  reconcilePayment(paymentId: string): Promise<PaymentTransaction>;
  processRefund(paymentId: string, dto: RefundDto, options?: ProcessRefundOptions): Promise<PaymentTransaction>;
  getFeeRecords(kind?: string): Promise<FeeRecord[]>;
  exportPaymentsCsv(from?: string, to?: string, filter?: PaymentFilterCriteria): Promise<string>;
  exportPaymentsExcel(filter?: PaymentFilterCriteria): Promise<Blob>;
  getAllFilteredTransactions?(filter?: PaymentFilterCriteria): Promise<PaymentTransaction[]>;
  getPaymentExceptions?(filter?: { status?: string; kind?: string; paymentId?: string; page?: number; limit?: number }): Promise<{ items: PaymentExceptionRecord[]; total: number }>;
  getPaymentRecoverySummary?(): Promise<PaymentRecoverySummary | null>;
  resolvePaymentException?(exceptionId: string, note: string): Promise<PaymentExceptionRecord>;
}
