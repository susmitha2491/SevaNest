import {
  IPaymentRepository,
  PaginatedPayments,
  PaymentFilterCriteria,
  PaymentTransaction,
  FinancialOverviewMetrics,
  RefundDto,
  RefundRecord,
  FeeRecord,
  FeeKind,
  RefundStatus,
  RefundDiagnosticContext,
  AdminActorSummary,
  RefundExceptionSummary,
  RefundAuditSummary,
  FeeTypeCollectionSummary,
  PaymentExceptionRecord,
  PaymentRecoverySummary,
} from '../domain/types';
import { httpClient } from '../../../core/api/httpClient';
import {
  getCustomerPhone,
  setCustomerPhone,
  setCustomerEmail,
  formatPhoneNumber,
} from '../../../core/utils/phoneDirectory';
import { env } from '../../../core/config/env';
import { RateLimitExceededError } from '../../../core/errors/DomainError';
import { mapHttpErrorToDomainError } from '../../../core/errors/errorMapper';
import { resolveActorIdentity } from '../../audit/data/auditRepository';
import {
  generatePaymentsCsvString,
  generatePaymentsExcelBlob,
  formatBackendPaymentsCsvToAdminCsv,
} from '../utils/paymentExportGenerator';

export interface CachedCustomer {
  id: string;
  userId?: string;
  name: string;
  mobile?: string;
  email?: string;
}

export interface CachedBooking {
  id: string;
  categoryName?: string;
  customerUserId?: string;
  status?: string;
}

export const isInvalidCustomerName = (str: string): boolean => {
  if (!str) return true;
  const s = str.trim().toLowerCase();
  return (
    /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i.test(s) ||
    /^[0-9a-f]{20,}$/i.test(s) ||
    /^c-\d+$/i.test(s) ||
    /^cust[-_]\d*$/i.test(s) ||
    s.startsWith('customer (') ||
    s === 'customer' ||
    s === 'customer user' ||
    s === 'unknown' ||
    s === 'unknown customer' ||
    s === 'not provided' ||
    s === 'customer details unavailable' ||
    s === 'merchant' ||
    s === 'platform' ||
    s === 'system'
  );
};

export const isIdLike = (str: string): boolean => {
  return isInvalidCustomerName(str);
};

const UUID_REGEX = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

export function formatBookingReference(id?: string): string {
  if (!id) return 'BK-NA';
  const clean = id.trim();
  if (UUID_REGEX.test(clean)) {
    return `BK-${clean.slice(-8).toUpperCase()}`;
  }
  if (clean.toUpperCase().startsWith('BK-')) {
    return clean.toUpperCase();
  }
  return `BK-${clean.toUpperCase().replace(/[^A-Z0-9]/g, '').slice(0, 8)}`;
}

const REGISTRY_CACHE_TTL_MS = 60_000;
const CUSTOMER_DETAIL_CACHE_TTL_MS = 60_000;
const RATE_LIMIT_COOLDOWN_MS = 60_000;
const CUSTOMER_DETAIL_CONCURRENCY = 3;

let customerRegistryCache: Map<string, CachedCustomer> | null = null;
let lastCustomerFetch = 0;
let inFlightCustomerRegistryPromise: Promise<Map<string, CachedCustomer>> | null = null;
let customerRegistryCooldownUntil = 0;

let bookingRegistryCache: Map<string, CachedBooking> | null = null;
let lastBookingFetch = 0;
let inFlightBookingRegistryPromise: Promise<Map<string, CachedBooking>> | null = null;
let bookingRegistryCooldownUntil = 0;

const inFlightCustomerDetailMap = new Map<string, Promise<void>>();
const customerDetailResolvedAt = new Map<string, number>();
let customerDetailCooldownUntil = 0;

function isRateLimitError(err: unknown): boolean {
  if (err instanceof RateLimitExceededError) return true;
  if (!err || typeof err !== 'object') return false;
  const candidate = err as { statusCode?: number; response?: { status?: number } };
  return candidate.statusCode === 429 || candidate.response?.status === 429;
}

function resolveRateLimitCooldownMs(err: unknown): number {
  if (err instanceof RateLimitExceededError && err.retryAfterSeconds && err.retryAfterSeconds > 0) {
    return Math.min(err.retryAfterSeconds * 1000, 300_000);
  }
  if (err && typeof err === 'object') {
    const headers = (err as { response?: { headers?: Record<string, unknown> } }).response?.headers;
    const rawRetryAfter = headers?.['retry-after'] ?? headers?.['Retry-After'];
    const parsed = Number(rawRetryAfter);
    if (Number.isFinite(parsed) && parsed > 0) {
      return Math.min(Math.ceil(parsed) * 1000, 300_000);
    }
  }
  return RATE_LIMIT_COOLDOWN_MS;
}

export function clearCustomerRegistryCache(): void {
  customerRegistryCache = null;
  lastCustomerFetch = 0;
  inFlightCustomerRegistryPromise = null;
  customerRegistryCooldownUntil = 0;
  inFlightCustomerDetailMap.clear();
  customerDetailResolvedAt.clear();
  customerDetailCooldownUntil = 0;
}

export function clearBookingRegistryCache(): void {
  bookingRegistryCache = null;
  lastBookingFetch = 0;
  inFlightBookingRegistryPromise = null;
  bookingRegistryCooldownUntil = 0;
}

export async function getCustomerRegistry(): Promise<Map<string, CachedCustomer>> {
  const now = Date.now();
  if (customerRegistryCache && now - lastCustomerFetch < REGISTRY_CACHE_TTL_MS) {
    return customerRegistryCache;
  }
  if (now < customerRegistryCooldownUntil) {
    return customerRegistryCache || new Map<string, CachedCustomer>();
  }
  if (inFlightCustomerRegistryPromise) {
    return inFlightCustomerRegistryPromise;
  }

  inFlightCustomerRegistryPromise = (async () => {
    const map = new Map<string, CachedCustomer>();
    let page = 1;
    const limit = 100;

    try {
      // Paginate through all customers
      while (page <= 25) {
        const res = await httpClient.get<{
          data?: Array<Record<string, unknown>>;
          items?: Array<Record<string, unknown>>;
          meta?: { total?: number; page?: number; limit?: number; totalPages?: number };
        }>('/admin/customers', {
          params: { page, limit },
        });
        const raw = res.data;
        const list: Array<Record<string, unknown>> = Array.isArray(raw)
          ? (raw as Array<Record<string, unknown>>)
          : Array.isArray(raw?.data)
          ? (raw.data as Array<Record<string, unknown>>)
          : Array.isArray(raw?.items)
          ? (raw.items as Array<Record<string, unknown>>)
          : [];

        for (const c of list) {
          const id = String(c.id || c.customerId || '');
          const userId = c.userId ? String(c.userId) : undefined;
          const rawName = String(c.name || c.fullName || c.customerName || '').trim();
          const name = isInvalidCustomerName(rawName) ? '' : rawName;
          const mobile = c.phone || c.mobile ? String(c.phone || c.mobile) : undefined;
          const email = c.email ? String(c.email) : undefined;

          const entry: CachedCustomer = { id, userId, name, mobile, email };
          if (id) map.set(id, entry);
          if (userId) map.set(userId, entry);
          if (mobile) {
            setCustomerPhone(id, mobile);
            if (userId) setCustomerPhone(userId, mobile);
          }
          if (email) {
            setCustomerEmail(id, email);
            if (userId) setCustomerEmail(userId, email);
          }
        }

        const total = typeof raw?.meta?.total === 'number' ? raw.meta.total : list.length;
        const resLimit = typeof raw?.meta?.limit === 'number' && raw.meta.limit > 0 ? raw.meta.limit : limit;
        const totalPages = typeof raw?.meta?.totalPages === 'number' ? raw.meta.totalPages : Math.ceil(total / resLimit);
        if (!list.length || page >= totalPages) {
          break;
        }
        page++;
      }

      customerRegistryCache = map;
      lastCustomerFetch = Date.now();
      return map;
    } catch (err) {
      if (isRateLimitError(err)) {
        customerRegistryCooldownUntil = Date.now() + resolveRateLimitCooldownMs(err);
        // Preserve any partial page data without marking lastCustomerFetch fresh so full pagination resumes after cooldown.
        if (map.size > 0 && !customerRegistryCache) {
          customerRegistryCache = map;
        }
        return customerRegistryCache || map;
      }
      console.warn('Failed to load customer registry for payments:', err);
      return customerRegistryCache || new Map<string, CachedCustomer>();
    } finally {
      inFlightCustomerRegistryPromise = null;
    }
  })();

  return inFlightCustomerRegistryPromise;
}

export async function getBookingRegistry(): Promise<Map<string, CachedBooking>> {
  const now = Date.now();
  if (bookingRegistryCache && now - lastBookingFetch < REGISTRY_CACHE_TTL_MS) {
    return bookingRegistryCache;
  }
  if (now < bookingRegistryCooldownUntil) {
    return bookingRegistryCache || new Map<string, CachedBooking>();
  }
  if (inFlightBookingRegistryPromise) {
    return inFlightBookingRegistryPromise;
  }

  inFlightBookingRegistryPromise = (async () => {
    const map = new Map<string, CachedBooking>();
    let page = 1;
    const limit = 100;

    try {
      while (page <= 25) {
        const res = await httpClient.get<{
          data?: Array<Record<string, unknown>>;
          meta?: { total?: number; page?: number; limit?: number; totalPages?: number };
        }>('/admin/bookings', { params: { page, limit } });
        const raw = res.data;
        const list: Array<Record<string, unknown>> = Array.isArray(raw?.data)
          ? (raw.data as Array<Record<string, unknown>>)
          : Array.isArray(raw)
          ? (raw as Array<Record<string, unknown>>)
          : [];
        for (const b of list) {
          const id = String(b.id || '');
          if (!id) continue;
          const cat = b.category as Record<string, unknown> | undefined;
          const categoryName = typeof cat === 'object' && cat ? String(cat.name || cat.code || '') : undefined;
          const customerUserId = b.customerUserId ? String(b.customerUserId) : undefined;
          const status = b.status ? String(b.status) : undefined;
          map.set(id, { id, categoryName, customerUserId, status });
        }
        const total = typeof raw?.meta?.total === 'number' ? raw.meta.total : list.length;
        const resLimit = typeof raw?.meta?.limit === 'number' && raw.meta.limit > 0 ? raw.meta.limit : limit;
        const totalPages = typeof raw?.meta?.totalPages === 'number' ? raw.meta.totalPages : Math.ceil(total / resLimit);
        if (list.length === 0 || page >= totalPages) break;
        page++;
      }

      bookingRegistryCache = map;
      lastBookingFetch = Date.now();
      return map;
    } catch (err) {
      if (isRateLimitError(err)) {
        bookingRegistryCooldownUntil = Date.now() + resolveRateLimitCooldownMs(err);
        // Preserve any partial page data without marking lastBookingFetch fresh so full pagination resumes after cooldown.
        if (map.size > 0 && !bookingRegistryCache) {
          bookingRegistryCache = map;
        }
        return bookingRegistryCache || map;
      }
      return bookingRegistryCache || new Map<string, CachedBooking>();
    } finally {
      inFlightBookingRegistryPromise = null;
    }
  })();

  return inFlightBookingRegistryPromise;
}

function hasUnmaskedPhone(cid: string, customerMap: Map<string, CachedCustomer>): boolean {
  const cachedPhone = getCustomerPhone(cid);
  if (cachedPhone && !cachedPhone.includes('*')) return true;
  const registryPhone = customerMap.get(cid)?.mobile;
  if (registryPhone && !registryPhone.includes('*')) {
    const formatted = formatPhoneNumber(registryPhone);
    setCustomerPhone(cid, formatted);
    return true;
  }
  return false;
}

async function resolveCustomerPhoneDetail(
  cid: string,
  customerMap: Map<string, CachedCustomer>
): Promise<void> {
  if (Date.now() < customerDetailCooldownUntil) return;
  if (hasUnmaskedPhone(cid, customerMap)) return;

  const lastChecked = customerDetailResolvedAt.get(cid);
  if (lastChecked && Date.now() - lastChecked < CUSTOMER_DETAIL_CACHE_TTL_MS) return;

  const existing = inFlightCustomerDetailMap.get(cid);
  if (existing) return existing;

  const promise = (async () => {
    try {
      const detailRes = await httpClient.get<{
        data?: Record<string, unknown>;
        mobile?: string;
        phone?: string;
      }>(`/admin/customers/${cid}`);
      const detail = detailRes.data?.data || detailRes.data;
      const fullMobile = String(detail?.mobile || detail?.phone || '');
      if (fullMobile && !fullMobile.includes('*')) {
        const formatted = formatPhoneNumber(fullMobile);
        setCustomerPhone(cid, formatted);
        const cEntry = customerMap.get(cid);
        if (cEntry) {
          cEntry.mobile = formatted;
          if (cEntry.userId) {
            setCustomerPhone(cEntry.userId, formatted);
            const uEntry = customerMap.get(cEntry.userId);
            if (uEntry) uEntry.mobile = formatted;
          }
        }
      }
      customerDetailResolvedAt.set(cid, Date.now());
    } catch (err) {
      if (isRateLimitError(err)) {
        customerDetailCooldownUntil = Date.now() + resolveRateLimitCooldownMs(err);
      } else {
        customerDetailResolvedAt.set(cid, Date.now());
      }
    } finally {
      inFlightCustomerDetailMap.delete(cid);
    }
  })();

  inFlightCustomerDetailMap.set(cid, promise);
  return promise;
}

async function resolveCustomerPhonesBatched(
  customerIds: string[],
  customerMap: Map<string, CachedCustomer>
): Promise<void> {
  const queue = customerIds.filter((cid) => !hasUnmaskedPhone(cid, customerMap));
  if (queue.length === 0) return;

  let cursor = 0;
  const workerCount = Math.min(CUSTOMER_DETAIL_CONCURRENCY, queue.length);
  await Promise.all(
    Array.from({ length: workerCount }, async () => {
      while (cursor < queue.length && Date.now() >= customerDetailCooldownUntil) {
        const cid = queue[cursor++];
        if (cid) {
          await resolveCustomerPhoneDetail(cid, customerMap);
        }
      }
    })
  );
}

export class MockPaymentRepository implements IPaymentRepository {
  private transactions: PaymentTransaction[] = [
    {
      id: 'TXN-892104',
      customerId: 'C-1092',
      customerName: 'Anand Sharma',
      customerPhoneMasked: '+91 98765 43210',
      bookingRef: 'B-84920',
      serviceCategory: 'House Maid',
      feeType: 'BOOKING_FEE',
      feeDescription: 'Initial Matching & Candidate Shortlist Fee',
      amountINR: 1500,
      paymentMethod: 'UPI (Google Pay)',
      gatewayRef: 'pay_29QQoUBi66xm2f',
      status: 'PAID',
      timestamp: '2026-11-12 14:32:10',
      breakdown: {
        baseAmount: 1271.19,
        gstAmount: 228.81,
        platformCommission: 1271.19,
      },
    },
    {
      id: 'TXN-892050',
      customerId: 'C-3081',
      customerName: 'Rajesh Kumar',
      customerPhoneMasked: '+91 99881 23456',
      bookingRef: 'B-84890',
      serviceCategory: 'Driver',
      feeType: 'BOOKING_FEE',
      feeDescription: 'Interview & Trial Coordination Fee',
      amountINR: 499,
      paymentMethod: 'Credit Card (ICICI Visa)',
      gatewayRef: 'pay_P0912481m',
      status: 'PAID',
      timestamp: '2026-11-12 10:15:00',
      breakdown: {
        baseAmount: 422.88,
        gstAmount: 76.12,
        platformCommission: 422.88,
      },
    },
    {
      id: 'TXN-892105',
      customerId: 'C-1093',
      customerName: 'Meera Patel',
      customerPhoneMasked: '+91 94451 22377',
      bookingRef: 'B-84921',
      serviceCategory: 'Cook',
      feeType: 'PLACEMENT_FEE',
      feeDescription: 'Full-time Placement Commission (Quarterly Plan)',
      amountINR: 4500,
      paymentMethod: 'Credit Card (HDFC)',
      gatewayRef: 'pay_29QR87Lk11no9z',
      status: 'PAID',
      timestamp: '2026-11-12 11:20:45',
      breakdown: {
        baseAmount: 3813.56,
        gstAmount: 686.44,
        platformCommission: 3813.56,
      },
    },
    {
      id: 'TXN-892106',
      customerId: 'C-1094',
      customerName: 'Kavita Reddy',
      customerPhoneMasked: '+91 97890 12345',
      bookingRef: 'B-84922',
      serviceCategory: 'Driver',
      feeType: 'REPLACEMENT_PLAN',
      feeDescription: '6-Month Comprehensive Replacement Guarantee',
      amountINR: 2000,
      paymentMethod: 'Net Banking (ICICI)',
      gatewayRef: 'pay_29QS44Aa00pp5x',
      status: 'REFUNDED',
      timestamp: '2026-11-11 16:45:00',
      refundStatus: 'REFUNDED',
      refundedAt: '2026-11-11 18:00:00',
      refund: {
        refundStatus: 'REFUNDED',
        refundAmountINR: 2000,
        refundReason: 'Candidate failed trial period. Customer requested full refund within 24 hours.',
        refundedAt: '2026-11-11 18:00:00',
        refundedByUserId: 'STAFF-OPS-01',
      },
      breakdown: {
        baseAmount: 1694.92,
        gstAmount: 305.08,
        platformCommission: 1694.92,
      },
    },
    {
      id: 'TXN-892107',
      customerId: 'C-1095',
      customerName: 'Rajesh Varma',
      customerPhoneMasked: '+91 91234 56789',
      bookingRef: 'B-84923',
      serviceCategory: 'Babysitter',
      feeType: 'BOOKING_FEE',
      feeDescription: 'Trial Session Platform Fee',
      amountINR: 500,
      paymentMethod: 'UPI (PhonePe)',
      gatewayRef: 'pay_29QT12Bb33qq1m',
      status: 'PAYMENT_FAILED',
      timestamp: '2026-11-11 09:12:33',
      breakdown: {
        baseAmount: 423.73,
        gstAmount: 76.27,
        platformCommission: 423.73,
      },
    },
  ];

  async getTransactions(filter?: PaymentFilterCriteria): Promise<PaginatedPayments> {
    const filtered = await this.getAllFilteredTransactions(filter);

    const pageSize = filter?.pageSize || 10;
    const page = filter?.page || 1;
    const totalPages = Math.ceil(filtered.length / pageSize) || 1;
    const items = filtered.slice((page - 1) * pageSize, page * pageSize);

    const totalGross = this.transactions
      .filter((t) => t.status === 'PAID')
      .reduce((sum, t) => sum + t.amountINR, 0);

    return {
      items,
      totalCount: filtered.length,
      page,
      pageSize,
      totalPages,
      totalGrossCollectionsINR: totalGross,
    };
  }

  async getTransactionById(id: string): Promise<PaymentTransaction | null> {
    const txn = this.transactions.find((t) => t.id === id);
    return txn || null;
  }

  async reconcilePayment(paymentId: string): Promise<PaymentTransaction> {
    const txn = this.transactions.find((t) => t.id === paymentId);
    if (!txn) {
      throw new Error(`Payment transaction ${paymentId} not found.`);
    }
    if (txn.status === 'PAYMENT_FAILED' || txn.status === 'FAILED') {
      txn.status = 'PAID';
    }
    return { ...txn };
  }

  async processRefund(paymentId: string, dto: RefundDto): Promise<PaymentTransaction> {
    const txn = this.transactions.find((t) => t.id === paymentId);
    if (!txn) {
      throw new Error(`Payment transaction ${paymentId} not found.`);
    }
    txn.status = 'REFUNDED';
    txn.refundStatus = 'REFUNDED';
    txn.refundedAt = new Date().toISOString();
    txn.refund = {
      refundStatus: 'REFUNDED',
      refundAmountINR: txn.amountINR,
      refundedAt: txn.refundedAt,
      refundReason: dto.reason,
      refundedByUserId: 'STAFF-OPS-01',
    };
    return { ...txn };
  }

  async getFeeRecords(kind?: string): Promise<FeeRecord[]> {
    const records: FeeRecord[] = [
      {
        code: 'BOOKING_FEE',
        kind: 'BOOKING',
        amountMinor: 50000,
        amountINR: 500,
        currency: 'INR',
        isActive: true,
        updatedAt: '2026-10-09T04:41:43.293Z',
      },
      {
        code: 'CANCELLATION_FEE',
        kind: 'CANCELLATION',
        amountMinor: 0,
        amountINR: 0,
        currency: 'INR',
        isActive: true,
        updatedAt: '2026-10-16T07:11:54.406Z',
      },
      {
        code: 'PLACEMENT_FEE',
        kind: 'PLACEMENT',
        amountMinor: 150000,
        amountINR: 1500,
        currency: 'INR',
        isActive: false,
        updatedAt: '2026-10-15T00:00:00.000Z',
      },
      {
        code: 'VERIFICATION_FEE',
        kind: 'VERIFICATION',
        amountMinor: 30000,
        amountINR: 300,
        currency: 'INR',
        isActive: false,
        updatedAt: '2026-10-15T00:00:00.000Z',
      },
      {
        code: 'REPLACEMENT_PLAN_FEE',
        kind: 'REPLACEMENT_PLAN',
        amountMinor: 99900,
        amountINR: 999,
        currency: 'INR',
        isActive: false,
        updatedAt: '2026-10-15T00:00:00.000Z',
      },
      {
        code: 'SUBSCRIPTION_FEE',
        kind: 'SUBSCRIPTION',
        amountMinor: 49900,
        amountINR: 499,
        currency: 'INR',
        isActive: false,
        updatedAt: '2026-10-15T00:00:00.000Z',
      },
    ];
    if (kind && kind !== 'ALL') {
      return records.filter((r) => r.kind === kind);
    }
    return records;
  }

  async getFinancialOverview(): Promise<FinancialOverviewMetrics> {
    const grossSettledCollectionsINR = this.transactions
      .filter((t) => t.status === 'PAID' || t.status === 'REFUNDED' || t.status === 'REFUND_PENDING')
      .reduce((sum, t) => sum + t.amountINR, 0);
    const totalRefundedINR = this.transactions
      .filter((t) => t.status === 'REFUNDED')
      .reduce((sum, t) => sum + (t.refund?.refundAmountINR || t.amountINR), 0);
    const netCollectionsINR = Number((grossSettledCollectionsINR - totalRefundedINR).toFixed(2));
    const totalLedgerRecords = this.transactions.length;
    return {
      grossSettledCollectionsINR,
      totalLedgerRecords,
      totalRefundedINR,
      netCollectionsINR,
    };
  }

  async exportPaymentsCsv(from?: string, to?: string, filter?: PaymentFilterCriteria): Promise<string> {
    const defaultRange = getDefaultReportingDateRangeIST();
    const fromDate = filter?.dateFrom || from || defaultRange.from;
    const toDate = filter?.dateTo || to || defaultRange.to;
    const spanDays = getInclusiveDaySpan(fromDate, toDate);
    const hasScopedFilters = Boolean(
      (filter?.status && filter.status !== 'ALL') ||
        (filter?.feeType && filter.feeType !== 'ALL') ||
        (filter?.paymentMethod && filter.paymentMethod !== 'ALL') ||
        filter?.searchTerm?.trim() ||
        filter?.refunded ||
        (spanDays !== null && spanDays > 366)
    );
    if (!hasScopedFilters) {
      try {
        const res = await httpClient.get<string>('/admin/payments-export', {
          params: { from: fromDate, to: toDate },
          responseType: 'text',
        });
        if (res.data && typeof res.data === 'string' && res.data.includes('payment_id')) {
          return formatBackendPaymentsCsvToAdminCsv(res.data, {
            dateFrom: fromDate,
            dateTo: toDate,
            exportedBy: filter?.exportedBy,
          });
        }
      } catch {
        // Fallback to client-side formatted CSV if date range export fails
      }
    }
    const transactions = await this.getAllFilteredTransactions(filter);
    return generatePaymentsCsvString(transactions, {
      search: filter?.searchTerm,
      status: filter?.status,
      feeType: filter?.feeType,
      paymentMethod: filter?.paymentMethod,
      dateFrom: filter?.dateFrom,
      dateTo: filter?.dateTo,
    });
  }

  async exportPaymentsExcel(filter?: PaymentFilterCriteria): Promise<Blob> {
    const transactions = await this.getAllFilteredTransactions(filter);
    return generatePaymentsExcelBlob(transactions, {
      search: filter?.searchTerm,
      status: filter?.status,
      feeType: filter?.feeType,
      paymentMethod: filter?.paymentMethod,
      dateFrom: filter?.dateFrom,
      dateTo: filter?.dateTo,
      filterDescription: filter?.status && filter.status !== 'ALL' ? `Status: ${filter.status}` : 'All Statuses',
      exportedBy: filter?.exportedBy || 'Admin Portal',
    });
  }

  async getAllFilteredTransactions(filter?: PaymentFilterCriteria): Promise<PaymentTransaction[]> {
    return applyTransactionFilters([...this.transactions], filter);
  }

  async getPaymentExceptions(): Promise<{ items: PaymentExceptionRecord[]; total: number }> {
    return { items: [], total: 0 };
  }

  async getPaymentRecoverySummary(): Promise<PaymentRecoverySummary | null> {
    return null;
  }

  async resolvePaymentException(exceptionId: string, note: string): Promise<PaymentExceptionRecord> {
    return {
      id: exceptionId,
      kind: 'REFUND_STUCK',
      status: 'RESOLVED',
      paymentId: '',
      amountMinor: 0,
      amountINR: 0,
      currency: 'INR',
      createdAt: new Date().toISOString(),
      resolutionNote: note,
    };
  }
}

function toISTDateKey(raw?: string | null): string | null {
  if (!raw) return null;
  const s = String(raw).trim();
  if (/^\d{4}-\d{2}-\d{2}$/.test(s)) return s;
  const parsed = new Date(s);
  if (Number.isNaN(parsed.getTime())) return null;
  try {
    return new Intl.DateTimeFormat('en-CA', {
      timeZone: 'Asia/Kolkata',
      year: 'numeric',
      month: '2-digit',
      day: '2-digit',
    }).format(parsed);
  } catch {
    return parsed.toISOString().slice(0, 10);
  }
}

export function getDefaultReportingDateRangeIST(now: Date = new Date()): { from: string; to: string } {
  const to = toISTDateKey(now.toISOString()) || new Date(now.getTime() + 5.5 * 3600 * 1000).toISOString().slice(0, 10);
  // Backend /admin/reports/payment-collections and /admin/payments-export cap ranges at 366 days.
  const fromInstant = new Date(now.getTime() - 365 * 24 * 60 * 60 * 1000);
  const from = toISTDateKey(fromInstant.toISOString()) || new Date(fromInstant.getTime() + 5.5 * 3600 * 1000).toISOString().slice(0, 10);
  return { from, to };
}

function getInclusiveDaySpan(from: string, to: string): number | null {
  const f = Date.parse(`${from}T00:00:00Z`);
  const t = Date.parse(`${to}T00:00:00Z`);
  if (!Number.isFinite(f) || !Number.isFinite(t)) return null;
  return Math.round((t - f) / (24 * 60 * 60 * 1000)) + 1;
}

export function applyTransactionFilters(
  allItems: PaymentTransaction[],
  filter?: PaymentFilterCriteria
): PaymentTransaction[] {
  let filtered = allItems;
  if (filter?.refunded) {
    filtered = filtered.filter(
      (t) =>
        t.status === 'REFUNDED' ||
        t.status === 'REFUND_PENDING' ||
        t.status === 'REFUND_FAILED' ||
        t.refundStatus === 'REFUNDED' ||
        t.refundStatus === 'REFUND_PENDING' ||
        t.refundStatus === 'REFUND_FAILED' ||
        Boolean(t.refund)
    );
  }
  if (filter?.status && filter.status !== 'ALL') {
    const requestedStatus = String(filter.status).toUpperCase();
    const normalizedTarget =
      requestedStatus === 'SUCCEEDED'
        ? 'PAID'
        : requestedStatus === 'FAILED'
        ? 'PAYMENT_FAILED'
        : requestedStatus;
    filtered = filtered.filter((t) => String(t.status).toUpperCase() === normalizedTarget);
  }
  if (filter?.feeType && filter.feeType !== 'ALL') {
    const targetFee = String(filter.feeType).toUpperCase();
    filtered = filtered.filter((t) => {
      const itemFeeType = String(t.feeType || '').toUpperCase();
      const itemFeeCode = String(t.feeCode || '').toUpperCase();
      if (itemFeeType === targetFee || itemFeeCode === targetFee) return true;
      if (targetFee === 'REPLACEMENT_PLAN' && (itemFeeType === 'REPLACEMENT_PLAN_FEE' || itemFeeCode === 'REPLACEMENT_PLAN_FEE')) return true;
      if (targetFee === 'SUBSCRIPTION' && (itemFeeType === 'SUBSCRIPTION_FEE' || itemFeeCode === 'SUBSCRIPTION_FEE')) return true;
      return false;
    });
  }
  if (filter?.paymentMethod && filter.paymentMethod !== 'ALL') {
    const methodTarget = filter.paymentMethod.trim().toLowerCase();
    filtered = filtered.filter((t) => {
      const m = String(t.paymentMethod || '').toLowerCase();
      const d = String(t.paymentMethodDetail || '').toLowerCase();
      if (methodTarget === 'card') return m.includes('card');
      return m.includes(methodTarget) || d.includes(methodTarget);
    });
  }
  if (filter?.dateFrom || filter?.dateTo) {
    filtered = filtered.filter((t) => {
      const dateKey = toISTDateKey(t.paidAt || t.createdAt || t.timestamp);
      if (!dateKey) return false;
      if (filter.dateFrom && dateKey < filter.dateFrom) return false;
      if (filter.dateTo && dateKey > filter.dateTo) return false;
      return true;
    });
  }
  if (filter?.searchTerm?.trim()) {
    const q = filter.searchTerm.trim().toLowerCase();
    filtered = filtered.filter(
      (t) =>
        t.id.toLowerCase().includes(q) ||
        t.customerName.toLowerCase().includes(q) ||
        t.customerId.toLowerCase().includes(q) ||
        (t.customerUserId && t.customerUserId.toLowerCase().includes(q)) ||
        t.bookingRef.toLowerCase().includes(q) ||
        (t.bookingId && t.bookingId.toLowerCase().includes(q)) ||
        (t.gatewayRef && t.gatewayRef.toLowerCase().includes(q)) ||
        (t.receiptNumber && t.receiptNumber.toLowerCase().includes(q)) ||
        (t.providerOrderId && t.providerOrderId.toLowerCase().includes(q)) ||
        (t.providerPaymentId && t.providerPaymentId.toLowerCase().includes(q)) ||
        (t.feeCode && t.feeCode.toLowerCase().includes(q)) ||
        (t.paymentMethod && t.paymentMethod.toLowerCase().includes(q))
    );
  }
  return filtered;
}

export function mapBackendPaymentToDomain(
  raw: Record<string, unknown>,
  customerMap?: Map<string, CachedCustomer>,
  bookingMap?: Map<string, CachedBooking>
): PaymentTransaction {
  const customer = raw.customer as Record<string, unknown> | undefined;
  const breakdown = raw.breakdown as Record<string, unknown> | undefined;

  const rawAmount = raw.amount ?? raw.amountINR;
  const amount =
    rawAmount !== undefined && rawAmount !== null
      ? Number(rawAmount)
      : raw.amountMinor !== undefined && raw.amountMinor !== null
      ? Number(raw.amountMinor) / 100
      : 0;

  const baseAmount = Number(breakdown?.baseAmount ?? (amount / 1.18).toFixed(2));
  const gstAmount = Number(breakdown?.gstAmount ?? (amount - baseAmount).toFixed(2));

  let status: PaymentTransaction['status'] = 'PAID';
  const rawStatus = String(raw.status || '').toUpperCase();
  if (rawStatus === 'SUCCEEDED' || rawStatus === 'PAID') {
    status = 'PAID';
  } else if (rawStatus === 'FAILED' || rawStatus === 'PAYMENT_FAILED') {
    status = 'PAYMENT_FAILED';
  } else if (rawStatus === 'REFUNDED') {
    status = 'REFUNDED';
  } else if (rawStatus === 'REFUND_PENDING') {
    status = 'REFUND_PENDING';
  } else if (rawStatus === 'REFUND_FAILED') {
    status = 'REFUND_FAILED';
  } else if (rawStatus === 'PENDING') {
    status = 'PENDING';
  } else if (rawStatus === 'CREATED') {
    status = 'CREATED';
  }

  const rawRefundStatus = raw.refundStatus ? String(raw.refundStatus).toUpperCase() : undefined;
  const refundStatus = (rawRefundStatus as RefundStatus) ||
    (rawStatus === 'REFUNDED' || rawStatus === 'REFUND_PENDING' || rawStatus === 'REFUND_FAILED'
      ? (rawStatus as RefundStatus)
      : null);

  const rawRefund = raw.refund as Record<string, unknown> | undefined;
  const refund: RefundRecord | undefined =
    refundStatus || raw.refundedAt || raw.refundReason || rawRefund
      ? {
          refundStatus: refundStatus || 'REFUNDED',
          refundAmountINR: rawRefund?.refundAmountINR
            ? Number(rawRefund.refundAmountINR)
            : raw.refundAmountMinor !== undefined
            ? Number(raw.refundAmountMinor) / 100
            : amount,
          refundedAt: raw.refundedAt ? String(raw.refundedAt) : rawRefund?.processedAt ? String(rawRefund.processedAt) : undefined,
          authorizedAt: raw.refundAuthorizedAt ? String(raw.refundAuthorizedAt) : rawRefund?.authorizedAt ? String(rawRefund.authorizedAt) : undefined,
          refundReason: raw.refundReason ? String(raw.refundReason) : rawRefund?.remarks ? String(rawRefund.remarks) : undefined,
          refundedByUserId: raw.refundedByUserId ? String(raw.refundedByUserId) : rawRefund?.processedBy ? String(rawRefund.processedBy) : undefined,
          providerRefundId: raw.providerRefundId ? String(raw.providerRefundId) : rawRefund?.providerRefundId ? String(rawRefund.providerRefundId) : undefined,
          gatewayResultCode: raw.gatewayResultCode ? String(raw.gatewayResultCode) : rawRefund?.gatewayResultCode ? String(rawRefund.gatewayResultCode) : undefined,
        }
      : undefined;

  const rawFeeType = String(raw.feeType || raw.feeCode || '')
    .trim()
    .toUpperCase();
  const feeType = (rawFeeType || 'BOOKING_FEE') as PaymentTransaction['feeType'];

  const feeDescription = String(
    raw.feeDescription ||
      raw.description ||
      (feeType === 'BOOKING_FEE' ? 'Initial Matching & Candidate Shortlist Fee' : 'Service Placement Fee')
  );

  const bookingIdStr = raw.bookingId ? String(raw.bookingId) : undefined;
  const linkedBooking = bookingIdStr ? bookingMap?.get(bookingIdStr) : undefined;
  const bookingRef = raw.bookingRef
    ? String(raw.bookingRef)
    : bookingIdStr
    ? formatBookingReference(bookingIdStr)
    : 'BK-NA';

  const rawCustUserId = raw.customerUserId
    ? String(raw.customerUserId)
    : linkedBooking?.customerUserId
    ? String(linkedBooking.customerUserId)
    : undefined;
  const rawCustId = raw.customerId || customer?.id ? String(raw.customerId || customer?.id) : undefined;
  const custKey = rawCustUserId || rawCustId || '';

  const custObj =
    (rawCustUserId ? customerMap?.get(rawCustUserId) : undefined) ||
    (rawCustId ? customerMap?.get(rawCustId) : undefined) ||
    (custKey ? customerMap?.get(custKey) : undefined);

  let customerName = String(
    custObj?.name ||
      raw.customerName ||
      customer?.fullName ||
      customer?.name ||
      ''
  ).trim();

  if (!customerName || isInvalidCustomerName(customerName)) {
    if (custObj?.name && !isInvalidCustomerName(custObj.name)) {
      customerName = custObj.name;
    } else {
      customerName = 'Customer Details Unavailable';
    }
  }

  const cachedCustPhone =
    (custObj?.id ? getCustomerPhone(custObj.id) : undefined) ||
    (rawCustUserId ? getCustomerPhone(rawCustUserId) : undefined) ||
    (custKey ? getCustomerPhone(custKey) : undefined);
  const rawCustPhone =
    (custObj?.mobile && !custObj.mobile.includes('*') ? custObj.mobile : undefined) ||
    (cachedCustPhone && !cachedCustPhone.includes('*') ? cachedCustPhone : undefined) ||
    (raw.customerPhone && !String(raw.customerPhone).includes('*') ? String(raw.customerPhone) : undefined) ||
    (raw.phone && !String(raw.phone).includes('*') ? String(raw.phone) : undefined);
  const unmaskedCustPhone =
    customerName !== 'Customer Details Unavailable'
      ? (cachedCustPhone && !cachedCustPhone.includes('*') ? cachedCustPhone : undefined) ||
        (custObj?.mobile && !custObj.mobile.includes('*') ? formatPhoneNumber(custObj.mobile) : undefined) ||
        (rawCustPhone ? formatPhoneNumber(String(rawCustPhone)) : undefined)
      : undefined;

  const fallbackMasked =
    customerName !== 'Customer Details Unavailable'
      ? (custObj?.mobile && custObj.mobile.includes('*') ? custObj.mobile : undefined) ||
        (cachedCustPhone && cachedCustPhone.includes('*') ? cachedCustPhone : undefined) ||
        (raw.customerPhoneMasked ? String(raw.customerPhoneMasked) : undefined) ||
        (customer?.phoneMasked ? String(customer.phoneMasked) : undefined) ||
        ''
      : '';

  const serviceCategory = String(
    linkedBooking?.categoryName ||
      raw.serviceCategory ||
      (typeof raw.category === 'object' && raw.category !== null ? (raw.category as Record<string, unknown>).name : raw.category) ||
      'Household Services'
  );

  return {
    id: String(raw.id || raw.paymentId || ''),
    customerId: custObj?.id || rawCustId || 'C-NA',
    customerUserId: rawCustUserId,
    customerName,
    customerPhoneMasked: String(unmaskedCustPhone || fallbackMasked),
    customerPhone: unmaskedCustPhone,
    bookingRef,
    bookingId: bookingIdStr,
    serviceCategory,
    feeType,
    feeCode: String(raw.feeCode || rawFeeType || 'BOOKING_FEE'),
    feeDescription,
    amountINR: amount,
    amountMinor: raw.amountMinor !== undefined ? Number(raw.amountMinor) : Math.round(amount * 100),
    paymentMethod: String(
      raw.paymentMethod ||
        raw.paymentMethodDetail ||
        raw.method ||
        (rawStatus === 'SUCCEEDED' ? 'Online / UPI' : 'Pending Gateway')
    ),
    paymentMethodDetail: raw.paymentMethodDetail ? String(raw.paymentMethodDetail) : undefined,
    gatewayRef: String(
      raw.gatewayRef ||
        raw.providerPaymentId ||
        raw.providerOrderId ||
        raw.gatewayReference ||
        'N/A'
    ),
    status,
    rawStatus: String(raw.status || ''),
    timestamp: String(raw.paidAt || raw.createdAt || raw.timestamp || new Date().toISOString()),
    createdAt: raw.createdAt ? String(raw.createdAt) : undefined,
    paidAt: raw.paidAt ? String(raw.paidAt) : undefined,
    providerOrderId: raw.providerOrderId ? String(raw.providerOrderId) : undefined,
    providerPaymentId: raw.providerPaymentId ? String(raw.providerPaymentId) : undefined,
    receiptNumber: raw.receiptNumber ? String(raw.receiptNumber) : undefined,
    failureReason: raw.failureReason ? String(raw.failureReason) : undefined,
    failureCode: raw.failureCode ? String(raw.failureCode) : undefined,
    refundStatus,
    refundedAt: raw.refundedAt ? String(raw.refundedAt) : undefined,
    refund,
    breakdown: {
      baseAmount,
      gstAmount,
      platformCommission: baseAmount,
    },
  };
}

export class RealPaymentRepository implements IPaymentRepository {
  async getTransactions(filter?: PaymentFilterCriteria): Promise<PaginatedPayments> {
    try {
      const hasSearch = Boolean(filter?.searchTerm?.trim());
      const hasFeeFilter = Boolean(filter?.feeType && filter.feeType !== 'ALL');
      const hasRefundFilter = Boolean(filter?.refunded);
      const hasMethodFilter = Boolean(filter?.paymentMethod && filter.paymentMethod !== 'ALL');
      const hasDateFilter = Boolean(filter?.dateFrom || filter?.dateTo);

      // If text search, fee filter, refund filter, payment method, or date range is active, fetch across all pages to ensure no truncated results
      if (hasSearch || hasFeeFilter || hasRefundFilter || hasMethodFilter || hasDateFilter) {
        const allTransactions = await this.getAllFilteredTransactions(filter);
        const pageSize = filter?.pageSize || 10;
        const page = filter?.page || 1;
        const totalCount = allTransactions.length;
        const totalPages = Math.ceil(totalCount / pageSize) || 1;
        const items = allTransactions.slice((page - 1) * pageSize, page * pageSize);

        const totalGross = allTransactions
          .filter((t) => t.status === 'PAID' || t.status === 'SUCCEEDED' || t.status === 'REFUNDED' || t.status === 'REFUND_PENDING')
          .reduce((sum, t) => sum + t.amountINR, 0);

        return {
          items,
          totalCount,
          page,
          pageSize,
          totalPages,
          totalGrossCollectionsINR: totalGross,
        };
      }

      const [customerMap, bookingMap] = await Promise.all([
        getCustomerRegistry(),
        getBookingRegistry(),
      ]);

      const params: Record<string, unknown> = {
        page: filter?.page || 1,
        limit: filter?.pageSize || 10,
      };

      if (filter?.status && filter.status !== 'ALL') {
        let backendStatus = filter.status;
        if (filter.status === 'PAID') backendStatus = 'SUCCEEDED';
        else if (filter.status === 'PAYMENT_FAILED') backendStatus = 'FAILED';
        params.status = backendStatus;
      }

      if (filter?.refunded) {
        params.refunded = true;
      }

      const res = await httpClient.get<{
        success?: boolean;
        data?: Array<Record<string, unknown>>;
        meta?: {
          total?: number;
          totalItems?: number;
          page?: number;
          currentPage?: number;
          limit?: number;
          itemsPerPage?: number;
          totalPages?: number;
        };
      }>('/admin/payments', { params });

      const payload = res.data;
      const rawItems: Array<Record<string, unknown>> = Array.isArray(payload.data) ? payload.data : [];

      const customerIdsToResolve = Array.from(
        new Set(
          rawItems
            .map((item: Record<string, unknown>) => {
              const uId = String(item.customerUserId || item.customerId || '');
              const cust = uId ? customerMap.get(uId) : undefined;
              if (cust?.mobile && !cust.mobile.includes('*')) return undefined;
              return cust?.id || (item.customerId ? String(item.customerId) : undefined);
            })
            .filter((id): id is string => typeof id === 'string' && id.length > 0 && !id.startsWith('C-') && id !== 'C-NA')
        )
      );

      if (customerIdsToResolve.length > 0) {
        await resolveCustomerPhonesBatched(customerIdsToResolve, customerMap);
      }

      const mapped = rawItems.map((item: Record<string, unknown>) =>
        mapBackendPaymentToDomain(item, customerMap, bookingMap)
      );
      const totalItems = payload.meta?.totalItems ?? payload.meta?.total ?? mapped.length;
      const pageSize = payload.meta?.itemsPerPage ?? payload.meta?.limit ?? filter?.pageSize ?? 10;
      const currentPage = payload.meta?.currentPage ?? payload.meta?.page ?? filter?.page ?? 1;
      const totalPages = payload.meta?.totalPages ?? (Math.ceil(totalItems / pageSize) || 1);

      const totalGross = mapped
        .filter((t: PaymentTransaction) => t.status === 'PAID')
        .reduce((sum: number, t: PaymentTransaction) => sum + t.amountINR, 0);

      return {
        items: mapped,
        totalCount: totalItems,
        page: currentPage,
        pageSize,
        totalPages,
        totalGrossCollectionsINR: totalGross,
      };
    } catch (err) {
      throw mapHttpErrorToDomainError(err);
    }
  }

  async getTransactionById(id: string): Promise<PaymentTransaction | null> {
    try {
      const [res, customerMap, bookingMap] = await Promise.all([
        httpClient.get<Record<string, unknown>>(`/admin/payments/${id}`),
        getCustomerRegistry(),
        getBookingRegistry(),
      ]);
      const raw = (((res.data as Record<string, unknown>)?.data || res.data) || {}) as Record<string, unknown>;
      if (!raw || !raw.id) return null;

      const custKey = String(raw.customerUserId || raw.customerId || '');
      const custObj = custKey ? customerMap.get(custKey) : undefined;
      const cid = custObj?.id || (raw.customerId && !String(raw.customerId).startsWith('C-') ? String(raw.customerId) : undefined);

      if (cid) {
        await resolveCustomerPhoneDetail(cid, customerMap);
      }

      return mapBackendPaymentToDomain(raw, customerMap, bookingMap);
    } catch (err) {
      throw mapHttpErrorToDomainError(err);
    }
  }

  async getFinancialOverview(from?: string, to?: string): Promise<FinancialOverviewMetrics> {
    try {
      const defaultRange = getDefaultReportingDateRangeIST();
      const fromDate = from || defaultRange.from;
      const toDate = to || defaultRange.to;
      let grossSettledCollectionsINR = 0;
      let totalRefundedINR = 0;
      let netCollectionsINR = 0;
      let byFeeTypeTotals: FeeTypeCollectionSummary[] | undefined;

      // 1. Fetch Gross Collections and Refunds from authoritative backend report
      try {
        const repRes = await httpClient.get<Record<string, unknown>>('/admin/reports/payment-collections', {
          params: { from: fromDate, to: toDate },
        });
        const repData = (repRes.data as { data?: Record<string, unknown> })?.data || (repRes.data as Record<string, unknown>);
        const totals: Array<Record<string, unknown>> = Array.isArray(repData?.totalsByFeeType)
          ? (repData.totalsByFeeType as Array<Record<string, unknown>>)
          : [];
        const grossMinor = totals.reduce((sum: number, item: Record<string, unknown>) => sum + Number(item.grossMinor || 0), 0);
        const refMinor = totals.reduce((sum: number, item: Record<string, unknown>) => sum + Number(item.refundedMinor || 0), 0);
        grossSettledCollectionsINR = Number((grossMinor / 100).toFixed(2));
        totalRefundedINR = Number((refMinor / 100).toFixed(2));
        netCollectionsINR = Number(((grossMinor - refMinor) / 100).toFixed(2));
        byFeeTypeTotals = totals.map((item) => ({
          feeCode: String(item.feeCode || ''),
          currency: String(item.currency || 'INR'),
          payments: Number(item.payments || 0),
          grossMinor: Number(item.grossMinor || 0),
          refundedMinor: Number(item.refundedMinor || 0),
        }));
      } catch (repErr) {
        if (isRateLimitError(repErr)) {
          throw mapHttpErrorToDomainError(repErr);
        }
        // Fallback: Paginate payments ledger and sum paid (settled + subsequent refund/pending) and refunded amounts
        try {
          let paidMinorSum = 0;
          let refundedMinorSum = 0;
          let fallbackPage = 1;
          while (fallbackPage <= 25) {
            const succRes = await httpClient.get<{
              data?: Array<Record<string, unknown>>;
              meta?: { total?: number; limit?: number; totalPages?: number };
            }>('/admin/payments', {
              params: { page: fallbackPage, limit: 100 },
            });
            const succItems: Array<Record<string, unknown>> = Array.isArray(succRes.data?.data) ? succRes.data.data : [];
            for (const p of succItems) {
              const st = String(p.status || '').toUpperCase();
              const minor = Number(p.amountMinor || 0);
              if (st === 'SUCCEEDED' || st === 'PAID' || st === 'REFUNDED' || st === 'REFUND_PENDING') {
                paidMinorSum += minor;
              }
              if (st === 'REFUNDED') {
                refundedMinorSum += minor;
              }
            }
            const total = typeof succRes.data?.meta?.total === 'number' ? succRes.data.meta.total : succItems.length;
            const resLimit = typeof succRes.data?.meta?.limit === 'number' && succRes.data.meta.limit > 0 ? succRes.data.meta.limit : 100;
            const totalPages = typeof succRes.data?.meta?.totalPages === 'number' ? succRes.data.meta.totalPages : Math.ceil(total / resLimit);
            if (succItems.length === 0 || fallbackPage >= totalPages) break;
            fallbackPage++;
          }
          grossSettledCollectionsINR = Number((paidMinorSum / 100).toFixed(2));
          totalRefundedINR = Number((refundedMinorSum / 100).toFixed(2));
          netCollectionsINR = Number(((paidMinorSum - refundedMinorSum) / 100).toFixed(2));
        } catch (fallbackErr) {
          if (isRateLimitError(fallbackErr)) {
            throw mapHttpErrorToDomainError(fallbackErr);
          }
          grossSettledCollectionsINR = 0;
          totalRefundedINR = 0;
          netCollectionsINR = 0;
        }
      }

      // 2. Fetch Total Ledger Records count
      let totalLedgerRecords = 0;
      try {
        const totRes = await httpClient.get<{
          meta?: { total?: number };
        }>('/admin/payments', {
          params: { limit: 1 },
        });
        totalLedgerRecords = totRes.data?.meta?.total ?? 0;
      } catch (totalErr) {
        if (isRateLimitError(totalErr)) {
          throw mapHttpErrorToDomainError(totalErr);
        }
        totalLedgerRecords = 0;
      }

      return {
        grossSettledCollectionsINR,
        totalLedgerRecords,
        totalRefundedINR,
        netCollectionsINR,
        byFeeTypeTotals,
      };
    } catch (err) {
      if (isRateLimitError(err)) {
        throw mapHttpErrorToDomainError(err);
      }
      return {
        grossSettledCollectionsINR: 0,
        totalLedgerRecords: 0,
        totalRefundedINR: 0,
        netCollectionsINR: 0,
      };
    }
  }

  async reconcilePayment(paymentId: string): Promise<PaymentTransaction> {
    try {
      const res = await httpClient.post<Record<string, unknown> | { data: Record<string, unknown> }>(
        `/admin/payments/${encodeURIComponent(paymentId)}/reconcile`
      );
      const raw = (((res.data as Record<string, unknown>)?.data || res.data) || {}) as Record<string, unknown>;
      const [customerMap, bookingMap] = await Promise.all([
        getCustomerRegistry(),
        getBookingRegistry(),
      ]);
      return mapBackendPaymentToDomain(raw, customerMap, bookingMap);
    } catch (err) {
      throw mapHttpErrorToDomainError(err);
    }
  }

  async processRefund(paymentId: string, dto: RefundDto): Promise<PaymentTransaction> {
    try {
      const res = await httpClient.post<Record<string, unknown> | { data: Record<string, unknown> }>(
        `/admin/payments/${encodeURIComponent(paymentId)}/refund`,
        dto
      );
      const raw = (((res.data as Record<string, unknown>)?.data || res.data) || {}) as Record<string, unknown>;
      const [customerMap, bookingMap] = await Promise.all([
        getCustomerRegistry(),
        getBookingRegistry(),
      ]);
      return mapBackendPaymentToDomain(raw, customerMap, bookingMap);
    } catch (err: unknown) {
      const domainErr = mapHttpErrorToDomainError(err);
      const isGatewayUnavailable =
        domainErr.code === 'SERVICE_UNAVAILABLE' ||
        domainErr.code === 'PAYMENT_PROVIDER_UNAVAILABLE' ||
        domainErr.message.toLowerCase().includes('gateway') ||
        domainErr.message.toLowerCase().includes('unavailable') ||
        (err as { response?: { status?: number } })?.response?.status === 503;

      // When the payment gateway is unavailable, inspect the authoritative backend record.
      // If the backend has recorded the refund as REFUND_PENDING, return the updated record.
      if (isGatewayUnavailable) {
        try {
          const currentTxn = await this.getTransactionById(paymentId);
          if (
            currentTxn &&
            (currentTxn.status === 'REFUND_PENDING' || currentTxn.refundStatus === 'REFUND_PENDING')
          ) {
            return currentTxn;
          }
        } catch {
          // If retrieving backend state fails, rethrow domain error
        }
      }
      throw domainErr;
    }
  }

  async getFeeRecords(kind?: string): Promise<FeeRecord[]> {
    try {
      const params: Record<string, unknown> = {};
      if (kind && kind !== 'ALL') params.kind = kind;
      const res = await httpClient.get<
        Array<Record<string, unknown>> | Record<string, unknown> | { data?: Array<Record<string, unknown>> } | null
      >('/admin/fees', { params });
      const raw = res.data;
      const items: Array<Record<string, unknown>> = Array.isArray(raw)
        ? raw
        : raw && typeof raw === 'object' && Array.isArray((raw as { data?: unknown[] }).data)
        ? ((raw as { data: Array<Record<string, unknown>> }).data)
        : raw && typeof raw === 'object' && 'code' in raw
        ? [raw as Record<string, unknown>]
        : [];
      return items.map((f) => ({
        code: String(f.code || ''),
        kind: f.kind as FeeKind,
        amountMinor: Number(f.amountMinor || 0),
        amountINR: Number((Number(f.amountMinor || 0) / 100).toFixed(2)),
        currency: String(f.currency || 'INR'),
        isActive: Boolean(f.isActive),
        updatedAt: String(f.updatedAt || ''),
      }));
    } catch (err) {
      throw mapHttpErrorToDomainError(err);
    }
  }

  async getAllFilteredTransactions(filter?: PaymentFilterCriteria): Promise<PaymentTransaction[]> {
    try {
      const [customerMap, bookingMap] = await Promise.all([
        getCustomerRegistry(),
        getBookingRegistry(),
      ]);
      const allItems: PaymentTransaction[] = [];
      const seenIds = new Set<string>();
      let page = 1;
      const limit = 100;

      while (page <= 50) {
        const params: Record<string, unknown> = { page, limit };
        if (filter?.status && filter.status !== 'ALL') {
          let backendStatus = filter.status;
          if (filter.status === 'PAID') backendStatus = 'SUCCEEDED';
          else if (filter.status === 'PAYMENT_FAILED') backendStatus = 'FAILED';
          params.status = backendStatus;
        }

        if (filter?.refunded) {
          params.refunded = true;
        }
        const res = await httpClient.get<{
          data?: Array<Record<string, unknown>>;
          meta?: { total?: number; page?: number; limit?: number; totalPages?: number };
        }>('/admin/payments', { params });
        const raw = res.data;
        const list: Array<Record<string, unknown>> = Array.isArray(raw?.data)
          ? (raw.data as Array<Record<string, unknown>>)
          : Array.isArray(raw)
          ? (raw as Array<Record<string, unknown>>)
          : [];
        for (const item of list) {
          const mapped = mapBackendPaymentToDomain(item, customerMap, bookingMap);
          if (mapped.id) {
            if (seenIds.has(mapped.id)) continue;
            seenIds.add(mapped.id);
          }
          allItems.push(mapped);
        }
        const total = typeof raw?.meta?.total === 'number' ? raw.meta.total : list.length;
        const resLimit = typeof raw?.meta?.limit === 'number' && raw.meta.limit > 0 ? raw.meta.limit : limit;
        const totalPages = typeof raw?.meta?.totalPages === 'number' ? raw.meta.totalPages : Math.ceil(total / resLimit);
        if (list.length === 0 || page >= totalPages) break;
        page++;
      }

      return applyTransactionFilters(allItems, filter);
    } catch (err) {
      throw mapHttpErrorToDomainError(err);
    }
  }

  async exportPaymentsCsv(from?: string, to?: string, filter?: PaymentFilterCriteria): Promise<string> {
    const defaultRange = getDefaultReportingDateRangeIST();
    const fromDate = filter?.dateFrom || from || defaultRange.from;
    const toDate = filter?.dateTo || to || defaultRange.to;
    const spanDays = getInclusiveDaySpan(fromDate, toDate);
    const hasScopedFilters = Boolean(
      (filter?.status && filter.status !== 'ALL') ||
        (filter?.feeType && filter.feeType !== 'ALL') ||
        (filter?.paymentMethod && filter.paymentMethod !== 'ALL') ||
        filter?.searchTerm?.trim() ||
        filter?.refunded ||
        (spanDays !== null && spanDays > 366)
    );
    if (!hasScopedFilters) {
      try {
        const res = await httpClient.get<string>('/admin/payments-export', {
          params: { from: fromDate, to: toDate },
          responseType: 'text',
        });
        if (res.data && typeof res.data === 'string' && res.data.includes('payment_id')) {
          return formatBackendPaymentsCsvToAdminCsv(res.data, {
            dateFrom: fromDate,
            dateTo: toDate,
            exportedBy: filter?.exportedBy,
          });
        }
      } catch {
        // Fallback to client-side formatted CSV if date range export fails
      }
    }
    const transactions = await this.getAllFilteredTransactions(filter);
    return generatePaymentsCsvString(transactions, {
      search: filter?.searchTerm,
      status: filter?.status,
      feeType: filter?.feeType,
      paymentMethod: filter?.paymentMethod,
      dateFrom: filter?.dateFrom,
      dateTo: filter?.dateTo,
    });
  }

  async exportPaymentsExcel(filter?: PaymentFilterCriteria): Promise<Blob> {
    const transactions = await this.getAllFilteredTransactions(filter);
    return generatePaymentsExcelBlob(transactions, {
      search: filter?.searchTerm,
      status: filter?.status,
      feeType: filter?.feeType,
      paymentMethod: filter?.paymentMethod,
      dateFrom: filter?.dateFrom,
      dateTo: filter?.dateTo,
      filterDescription: filter?.status && filter.status !== 'ALL' ? `Status: ${filter.status}` : 'All Statuses',
      exportedBy: filter?.exportedBy || 'Admin Portal',
    });
  }

  async getPaymentExceptions(filter?: {
    status?: string;
    kind?: string;
    paymentId?: string;
    page?: number;
    limit?: number;
  }): Promise<{ items: PaymentExceptionRecord[]; total: number }> {
    try {
      const params: Record<string, unknown> = {
        page: filter?.page || 1,
        limit: filter?.limit || 50,
      };
      if (filter?.status && filter.status !== 'ALL') params.status = filter.status;
      if (filter?.kind && filter.kind !== 'ALL') params.kind = filter.kind;
      if (filter?.paymentId) params.paymentId = filter.paymentId;

      const res = await httpClient.get<{
        data?: Array<Record<string, unknown>>;
        meta?: { total?: number };
      } | Array<Record<string, unknown>>>('/admin/payment-exceptions', { params });

      const rawList = Array.isArray(res.data)
        ? res.data
        : Array.isArray(res.data?.data)
        ? res.data.data
        : [];

      const items: PaymentExceptionRecord[] = rawList.map((e) => {
        const details = e.details as Record<string, unknown> | undefined;
        const amountMinor = Number(e.amountMinor || 0);
        return {
          id: String(e.id || ''),
          kind: String(e.kind || ''),
          status: String(e.status || ''),
          paymentId: String(e.paymentId || ''),
          bookingId: e.bookingId ? String(e.bookingId) : undefined,
          bookingStatus: e.bookingStatus ? String(e.bookingStatus) : null,
          paymentStatus: e.paymentStatus ? String(e.paymentStatus) : undefined,
          amountMinor,
          amountINR: Number((amountMinor / 100).toFixed(2)),
          currency: String(e.currency || 'INR'),
          providerOrderId: e.providerOrderId ? String(e.providerOrderId) : null,
          providerPaymentId: e.providerPaymentId ? String(e.providerPaymentId) : null,
          requiredAction: e.requiredAction ? String(e.requiredAction) : null,
          attempts: typeof details?.attempts === 'number' ? details.attempts : undefined,
          lastNote: details?.lastNote ? String(details.lastNote) : null,
          createdAt: String(e.createdAt || ''),
          resolvedAt: e.resolvedAt ? String(e.resolvedAt) : null,
          resolvedByUserId: e.resolvedByUserId ? String(e.resolvedByUserId) : null,
          resolutionNote: e.resolutionNote ? String(e.resolutionNote) : null,
        };
      });

      const total = !Array.isArray(res.data) && typeof res.data?.meta?.total === 'number'
        ? res.data.meta.total
        : items.length;

      return { items, total };
    } catch (err) {
      throw mapHttpErrorToDomainError(err);
    }
  }

  async getPaymentRecoverySummary(): Promise<PaymentRecoverySummary | null> {
    try {
      const res = await httpClient.get<Record<string, unknown>>('/admin/payment-recovery/summary');
      const d = (res.data as { data?: Record<string, unknown> })?.data || res.data;
      if (!d || typeof d !== 'object') return null;
      return {
        dueForCheck: Number(d.dueForCheck || 0),
        claimedNow: Number(d.claimedNow || 0),
        waitingForCheck: Number(d.waitingForCheck || 0),
        oldestDueSeconds:
          d.oldestDueSeconds !== null && d.oldestDueSeconds !== undefined ? Number(d.oldestDueSeconds) : null,
        openExceptions: Number(d.openExceptions || 0),
        openExceptionsByKind:
          d.openExceptionsByKind && typeof d.openExceptionsByKind === 'object'
            ? (d.openExceptionsByKind as Record<string, number>)
            : {},
        unknownOrderEvents: Number(d.unknownOrderEvents || 0),
      };
    } catch (err) {
      throw mapHttpErrorToDomainError(err);
    }
  }

  async resolvePaymentException(exceptionId: string, note: string): Promise<PaymentExceptionRecord> {
    try {
      const res = await httpClient.post<Record<string, unknown>>(
        `/admin/payment-exceptions/${encodeURIComponent(exceptionId)}/resolve`,
        { note: note.trim() }
      );
      const e = (((res.data as { data?: Record<string, unknown> })?.data || res.data) || {}) as Record<string, unknown>;
      const details = e.details as Record<string, unknown> | undefined;
      const amountMinor = Number(e.amountMinor || 0);
      return {
        id: String(e.id || exceptionId),
        kind: String(e.kind || ''),
        status: String(e.status || 'RESOLVED'),
        paymentId: String(e.paymentId || ''),
        bookingId: e.bookingId ? String(e.bookingId) : undefined,
        bookingStatus: e.bookingStatus ? String(e.bookingStatus) : null,
        paymentStatus: e.paymentStatus ? String(e.paymentStatus) : undefined,
        amountMinor,
        amountINR: Number((amountMinor / 100).toFixed(2)),
        currency: String(e.currency || 'INR'),
        providerOrderId: e.providerOrderId ? String(e.providerOrderId) : null,
        providerPaymentId: e.providerPaymentId ? String(e.providerPaymentId) : null,
        requiredAction: e.requiredAction ? String(e.requiredAction) : null,
        attempts: typeof details?.attempts === 'number' ? details.attempts : undefined,
        lastNote: details?.lastNote ? String(details.lastNote) : null,
        createdAt: String(e.createdAt || ''),
        resolvedAt: e.resolvedAt ? String(e.resolvedAt) : new Date().toISOString(),
        resolvedByUserId: e.resolvedByUserId ? String(e.resolvedByUserId) : null,
        resolutionNote: e.resolutionNote ? String(e.resolutionNote) : note.trim(),
      };
    } catch (err) {
      throw mapHttpErrorToDomainError(err);
    }
  }
}

export { RealPaymentRepository as PaymentRepositoryImpl };

export const createPaymentRepository = (
  useMock: boolean = env.VITE_USE_MOCK_AUTH
): IPaymentRepository => {
  return useMock ? new MockPaymentRepository() : new RealPaymentRepository();
};

export const paymentRepository = createPaymentRepository();

const adminUserLookupCache = new Map<string, AdminActorSummary>();

/**
 * Resolves known admin actor identity synchronously if available (never fabricates unknown names).
 */
export function resolveKnownRefundActor(actorId?: string | null, processedBy?: string | null): AdminActorSummary | null {
  const cleanProcessedBy = String(processedBy || '').trim();
  const cleanId = String(actorId || '').trim();

  if (cleanProcessedBy && !UUID_REGEX.test(cleanProcessedBy)) {
    return { id: cleanId || cleanProcessedBy, name: cleanProcessedBy };
  }

  const targetId = cleanId || cleanProcessedBy;
  if (!targetId) return null;

  const cached = adminUserLookupCache.get(targetId);
  if (cached) return cached;

  const resolved = resolveActorIdentity(targetId);
  if (
    resolved &&
    resolved.type !== 'UNKNOWN' &&
    resolved.name &&
    resolved.name !== 'Actor identity unavailable' &&
    !resolved.name.startsWith('Admin (') &&
    !UUID_REGEX.test(resolved.name)
  ) {
    return {
      id: targetId,
      name: resolved.name,
      email: resolved.email,
      role: resolved.role,
    };
  }

  return null;
}

/**
 * Reconciles refund audit log events using authoritative backend fields without guessing missing records.
 * - `initialAuthorizationCount`: distinct `payment.refund_approved` requests transitioning from SUCCEEDED/PAID.
 * - `retryCount`: distinct `payment.refund_approved` requests transitioning from REFUND_PENDING/REFUND_FAILED.
 * - `adminGatewayAttemptCount`: distinct `payment.refund_gateway_result` events (supports multiple calls per retry).
 */
export function summarizeRefundAuditEvents(
  rawAuditList: Array<Record<string, unknown>>,
  isIncomplete = false
): RefundAuditSummary | undefined {
  if (!Array.isArray(rawAuditList) || rawAuditList.length === 0) return undefined;

  const dedupedApprovals = new Map<string, Record<string, unknown>>();
  const dedupedGatewayEvents = new Map<string, Record<string, unknown>>();

  for (let i = 0; i < rawAuditList.length; i++) {
    const ev = rawAuditList[i];
    if (!ev || typeof ev !== 'object') continue;
    const action = String(ev.action || '');
    const meta = (ev.metadata && typeof ev.metadata === 'object' ? ev.metadata : undefined) as
      | Record<string, unknown>
      | undefined;

    if (action === 'payment.refund_approved') {
      const reqId = ev.requestId ? String(ev.requestId).trim() : '';
      const evId = ev.id ? String(ev.id).trim() : '';
      const fallbackKey = `${ev.createdAt || i}:${meta?.from || ''}:${meta?.to || ''}`;
      const key = reqId ? `req:${reqId}` : evId ? `id:${evId}` : `sig:${fallbackKey}`;
      if (!dedupedApprovals.has(key)) {
        dedupedApprovals.set(key, ev);
      }
    } else if (action === 'payment.refund_gateway_result') {
      const evId = ev.id ? String(ev.id).trim() : '';
      const reqId = ev.requestId ? String(ev.requestId).trim() : '';
      const createdAt = ev.createdAt ? String(ev.createdAt).trim() : '';
      const resultCode = meta?.resultCode ? String(meta.resultCode) : '';
      const outcome = meta?.outcome ? String(meta.outcome) : '';
      const key = evId
        ? `id:${evId}`
        : `sig:${reqId}:${createdAt}:${outcome}:${resultCode}`;
      if (!dedupedGatewayEvents.has(key)) {
        dedupedGatewayEvents.set(key, ev);
      }
    }
  }

  const approvalEvents = Array.from(dedupedApprovals.values());
  const gatewayEvents = Array.from(dedupedGatewayEvents.values());

  if (approvalEvents.length === 0 && gatewayEvents.length === 0) {
    return undefined;
  }

  // Sort approvals chronologically ascending so initial vs retry order is deterministic even if API order varies
  const sortedApprovals = [...approvalEvents].sort((a, b) => {
    const ta = a.createdAt ? Date.parse(String(a.createdAt)) : 0;
    const tb = b.createdAt ? Date.parse(String(b.createdAt)) : 0;
    return (Number.isFinite(ta) ? ta : 0) - (Number.isFinite(tb) ? tb : 0);
  });

  let initialAuthorizationCount = 0;
  let retryCount = 0;
  let authorizedAt: string | undefined;

  const hasExplicitFrom = sortedApprovals.some((a) => {
    const meta = a.metadata as Record<string, unknown> | undefined;
    return Boolean(meta?.from);
  });

  if (hasExplicitFrom) {
    for (const a of sortedApprovals) {
      const meta = a.metadata as Record<string, unknown> | undefined;
      const fromStatus = meta?.from ? String(meta.from).toUpperCase() : '';
      if (fromStatus === 'SUCCEEDED' || fromStatus === 'PAID') {
        initialAuthorizationCount += 1;
        if (!authorizedAt && a.createdAt) {
          authorizedAt = String(a.createdAt);
        }
      } else if (fromStatus === 'REFUND_PENDING' || fromStatus === 'REFUND_FAILED') {
        retryCount += 1;
      } else {
        // Approval without `from` alongside explicit ones: treat conservatively as retry unless no initial seen
        if (initialAuthorizationCount === 0 && !isIncomplete) {
          initialAuthorizationCount += 1;
          if (!authorizedAt && a.createdAt) authorizedAt = String(a.createdAt);
        } else {
          retryCount += 1;
        }
      }
    }
  } else if (sortedApprovals.length > 0) {
    initialAuthorizationCount = isIncomplete ? 0 : 1;
    retryCount = isIncomplete ? sortedApprovals.length : Math.max(0, sortedApprovals.length - 1);
    authorizedAt = !isIncomplete && sortedApprovals[0]?.createdAt ? String(sortedApprovals[0].createdAt) : undefined;
  }

  const sortedGatewayEvents = [...gatewayEvents].sort((a, b) => {
    const ta = a.createdAt ? Date.parse(String(a.createdAt)) : 0;
    const tb = b.createdAt ? Date.parse(String(b.createdAt)) : 0;
    return (Number.isFinite(tb) ? tb : 0) - (Number.isFinite(ta) ? ta : 0);
  });

  const latestGateway = sortedGatewayEvents[0];
  const latestMeta = latestGateway?.metadata as Record<string, unknown> | undefined;

  return {
    authorizedAt,
    lastGatewayOutcome: latestMeta?.outcome ? String(latestMeta.outcome) : undefined,
    lastGatewayResultCode: latestMeta?.resultCode ? String(latestMeta.resultCode) : undefined,
    lastGatewayAttemptAt: latestGateway?.createdAt ? String(latestGateway.createdAt) : undefined,
    retryCount,
    initialAuthorizationCount,
    adminGatewayAttemptCount: sortedGatewayEvents.length,
    isIncomplete,
  };
}

/**
 * Safely fetches read-only backend refund context (/admin/payment-exceptions, /admin/audit-logs, /admin/users/{id})
 * without throwing or mutating financial state.
 */
export async function fetchRefundDiagnosticContext(
  paymentId: string,
  options?: { canViewAudit?: boolean; refundedByUserId?: string | null }
): Promise<RefundDiagnosticContext> {
  const context: RefundDiagnosticContext = {};
  const canViewAudit = Boolean(options?.canViewAudit);
  const refundedByUserId = options?.refundedByUserId ? String(options.refundedByUserId).trim() : '';

  const fetchAllAuditForPayment = async (): Promise<{
    items: Array<Record<string, unknown>>;
    isIncomplete: boolean;
  } | null> => {
    const collected: Array<Record<string, unknown>> = [];
    let page = 1;
    let cursor: string | null = null;
    let isIncomplete = false;
    while (page <= 5) {
      const params: Record<string, unknown> = { entityId: paymentId, limit: 100 };
      if (cursor) {
        params.cursor = cursor;
      } else {
        params.page = page;
      }
      const res = await httpClient
        .get<{
          data?: Array<Record<string, unknown>>;
          meta?: { total?: number; nextCursor?: string | null; totalPages?: number };
        } | Array<Record<string, unknown>>>('/admin/audit-logs', {
          params,
        })
        .catch(() => null);
      if (!res?.data) {
        if (page === 1) return null;
        isIncomplete = true;
        break;
      }
      const list = Array.isArray(res.data)
        ? res.data
        : Array.isArray(res.data.data)
        ? res.data.data
        : [];
      collected.push(...list);

      const meta = !Array.isArray(res.data) ? res.data.meta : undefined;
      const total = typeof meta?.total === 'number' ? meta.total : undefined;
      cursor = meta?.nextCursor ? String(meta.nextCursor) : null;
      const hasMore =
        Boolean(cursor) ||
        (typeof total === 'number' && collected.length < total) ||
        (typeof meta?.totalPages === 'number' && page < meta.totalPages);
      if (!hasMore || list.length === 0) break;
      if (page === 5) isIncomplete = true;
      page++;
    }
    return { items: collected, isIncomplete };
  };

  const [exRes, auditResult, userRes] = await Promise.all([
    httpClient
      .get<{ data?: Array<Record<string, unknown>> } | Array<Record<string, unknown>>>('/admin/payment-exceptions', {
        params: { paymentId },
      })
      .catch(() => null),
    canViewAudit ? fetchAllAuditForPayment() : Promise.resolve(null),
    refundedByUserId && UUID_REGEX.test(refundedByUserId) && !adminUserLookupCache.has(refundedByUserId)
      ? httpClient.get<Record<string, unknown>>(`/admin/users/${encodeURIComponent(refundedByUserId)}`).catch(() => null)
      : Promise.resolve(null),
  ]);

  if (exRes?.data) {
    const rawList = Array.isArray(exRes.data)
      ? exRes.data
      : Array.isArray(exRes.data.data)
      ? exRes.data.data
      : [];
    const refundEx =
      rawList.find((e) => String(e.kind || '').toUpperCase().includes('REFUND')) || rawList[0];
    if (refundEx && refundEx.id) {
      const details = refundEx.details as Record<string, unknown> | undefined;
      const summary: RefundExceptionSummary = {
        id: String(refundEx.id),
        kind: String(refundEx.kind || ''),
        status: String(refundEx.status || ''),
        requiredAction: refundEx.requiredAction ? String(refundEx.requiredAction) : null,
        attempts: typeof details?.attempts === 'number' ? details.attempts : undefined,
        lastNote: details?.lastNote ? String(details.lastNote) : null,
        createdAt: refundEx.createdAt ? String(refundEx.createdAt) : undefined,
      };
      context.exception = summary;
    }
  }

  if (auditResult) {
    const auditSummary = summarizeRefundAuditEvents(auditResult.items, auditResult.isIncomplete);
    if (auditSummary) {
      context.audit = auditSummary;
    }
  }

  if (refundedByUserId) {
    const rawUser = userRes?.data
      ? (((userRes.data as { data?: Record<string, unknown> }).data || userRes.data) as Record<string, unknown>)
      : null;
    if (rawUser && rawUser.id) {
      const email = rawUser.email ? String(rawUser.email) : undefined;
      const rawRole = Array.isArray(rawUser.roles) && rawUser.roles[0] ? String(rawUser.roles[0]) : undefined;
      const roleResolved = resolveActorIdentity(refundedByUserId, rawRole);
      const actorName =
        roleResolved &&
        roleResolved.type !== 'UNKNOWN' &&
        roleResolved.name &&
        roleResolved.name !== 'Actor identity unavailable' &&
        !roleResolved.name.startsWith('Admin (')
          ? roleResolved.name
          : email;
      const actor: AdminActorSummary = {
        id: refundedByUserId,
        name: actorName,
        email: email || roleResolved?.email,
        role: rawRole || roleResolved?.role,
      };
      adminUserLookupCache.set(refundedByUserId, actor);
      context.adminActor = actor;
    } else {
      context.adminActor = resolveKnownRefundActor(refundedByUserId);
    }
  }

  return context;
}
