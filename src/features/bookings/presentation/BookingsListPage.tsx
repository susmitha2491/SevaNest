import React, { useState, useEffect, useRef, useCallback } from 'react';
import { useSearchParams, useNavigate, useLocation } from 'react-router-dom';
import { useQuery, useMutation, useQueryClient, keepPreviousData } from '@tanstack/react-query';
import {
  UserPlus,
  RefreshCw,
  XCircle,
  Eye,
  Calendar,
  Check,
  AlertTriangle,
  ChevronLeft,
  ChevronRight,
  Info,
} from 'lucide-react';
import { StatusBadge } from '../../../shared/components/StatusBadge/StatusBadge';
import { ConfirmDialog } from '../../../shared/components/ConfirmDialog/ConfirmDialog';
import { LoadingSpinner } from '../../../shared/components/LoadingSpinner/LoadingSpinner';
import { formatDateTimeIST } from '../../../shared/formatters/dateTime';
import { BookingDetail, REPLACEMENT_REASONS } from '../domain/types';
import { canProcessReplacement } from '../domain/replacementStatus';
import { deduplicateLocalityOptions } from '../domain/localitySearch';
import { formatBookingSecondaryServiceDetails } from '../domain/serviceDetails';
import { formatCancellationReason } from '../domain/cancellationReason';
import { formatBookingReference } from '../../payments/data/paymentRepository';

const BOOKING_UUID_REGEX = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

function formatDisplayBookingRef(id: string): string {
  return BOOKING_UUID_REGEX.test(id.trim()) ? formatBookingReference(id) : id;
}
import {
  bookingRepository,
  clearBookingDetailCache,
  clearBookingRegistryCaches,
} from '../data/bookingRepository';
import { workerRepository } from '../../workers/data/workerRepository';
import { useAuthStore } from '../../../core/auth/authStore';
import { PERMISSIONS, hasPermission } from '../../../core/rbac/permissions';
import { NoAccessView } from '../../../shared/components/NoAccessView/NoAccessView';
import { BookingDetailModal } from './BookingDetailModal';
import { CandidateMatchingModal } from './CandidateMatchingModal';
import { TrialOutcomeModal } from './TrialOutcomeModal';
import { ReplacementFulfillmentModal } from './ReplacementFulfillmentModal';
import { useDebounce } from '../../../shared/hooks/useDebounce';
import { CustomSelect } from '../../../components/common/CustomSelect';
import { RequiredIndicator } from '../../../components/common/RequiredIndicator';
import { SearchInput } from '../../../components/common/SearchInput';
import { MaskedPhoneText } from '../../../shared/components/MaskedPhoneText';
import { useIsMobile } from '../../../shared/hooks/useIsMobile';
import { parsePositivePageParam, setPageQueryParam } from '../../../shared/utils/paginationUrl';

export interface BookingsListPageProps {
  defaultStatus?: string;
}

export const BookingsListPage: React.FC<BookingsListPageProps> = ({ defaultStatus }) => {
  const isMobile = useIsMobile(767);
  const navigate = useNavigate();
  const location = useLocation();
  const [searchParams, setSearchParams] = useSearchParams();
  const queryClient = useQueryClient();
  const user = useAuthStore((s) => s.user);
  const isFromDashboard = Boolean(
    location.state?.fromDashboard ||
    searchParams.get('from') === 'dashboard' ||
    searchParams.get('status') === 'REPLACEMENT_REQUESTED'
  );

  // Filter & Search states
  const [searchTerm, setSearchTerm] = useState(() => searchParams.get('search') || '');
  const debouncedSearchTerm = useDebounce(searchTerm, 400);
  const lastSyncedSearchRef = useRef<string>(searchTerm);

  const normalizeTabStatus = useCallback((raw: string | null | undefined): string => {
    const val = (raw || '').trim().toUpperCase();
    if (!val) return '';
    if (val === 'INTERVIEW_TRIAL_SCHEDULED') return 'INTERVIEW_SCHEDULED';
    if (val === 'NEW_REQUEST') return 'REQUESTED';
    if (val === 'ACTIVE') return 'SERVICE_ACTIVE';
    if (val === 'REPLACEMENTS' || val === 'REPLACEMENT') return 'REPLACEMENT_REQUESTED';
    const validStatuses = new Set([
      'ALL',
      'REQUESTED',
      'MATCHED',
      'INTERVIEW_SCHEDULED',
      'INTERVIEW_TRIAL_COMPLETED',
      'CONFIRMED',
      'SERVICE_ACTIVE',
      'COMPLETED',
      'REPLACEMENT_REQUESTED',
      'CANCELLED',
    ]);
    return validStatuses.has(val) ? val : 'ALL';
  }, []);

  const [selectedStatus, setSelectedStatus] = useState<string>(
    () => normalizeTabStatus(searchParams.get('status')) || defaultStatus || 'ALL'
  );
  const [selectedCategory, setSelectedCategory] = useState('ALL');
  const [selectedLocality, setSelectedLocality] = useState('ALL');
  const [currentPage, setCurrentPage] = useState<number>(() => parsePositivePageParam(searchParams.get('page')));
  const prevDebouncedSearchRef = useRef<string>(debouncedSearchTerm);
  const lastUrlPageRef = useRef<number>(currentPage);

  // Reset page only when debounced search term actually changes (preserves URL ?page= on mount)
  useEffect(() => {
    if (prevDebouncedSearchRef.current === debouncedSearchTerm) return;
    prevDebouncedSearchRef.current = debouncedSearchTerm;
    setCurrentPage(1);
  }, [debouncedSearchTerm]);

  // Sync currentPage -> URL ?page=
  useEffect(() => {
    const urlPage = parsePositivePageParam(searchParams.get('page'));
    if (currentPage !== lastUrlPageRef.current) {
      lastUrlPageRef.current = currentPage;
      if (urlPage !== currentPage) {
        setSearchParams((prev) => setPageQueryParam(prev, currentPage), { replace: true });
      }
    }
  }, [currentPage, searchParams, setSearchParams]);

  // Sync external URL ?page= changes (e.g. Back/Forward) -> state
  useEffect(() => {
    const urlPage = parsePositivePageParam(searchParams.get('page'));
    if (urlPage !== lastUrlPageRef.current) {
      lastUrlPageRef.current = urlPage;
      setCurrentPage(urlPage);
    }
  }, [searchParams]);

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

  // Sync URL search param to state only when external change (e.g. back/forward navigation) occurs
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
      setSelectedStatus(normalizeTabStatus(statusParam));
    } else if (defaultStatus) {
      setSelectedStatus(defaultStatus);
    } else {
      setSelectedStatus('ALL');
    }
  }, [searchParams, defaultStatus, normalizeTabStatus]);

  // Modals state
  const [selectedBooking, setSelectedBooking] = useState<BookingDetail | null>(null);
  const [isDetailOpen, setIsDetailOpen] = useState(false);

  // Deep-link auto-open for bookingId parameter from notifications or search
  const handledBookingIdRef = useRef<string | null>(null);
  const clearBookingIdParam = useCallback(() => {
    setSearchParams((prev) => {
      if (!prev.has('bookingId')) return prev;
      const next = new window.URLSearchParams(prev);
      next.delete('bookingId');
      return next;
    }, { replace: true });
  }, [setSearchParams]);

  useEffect(() => {
    const bookingIdParam = searchParams.get('bookingId');
    if (!bookingIdParam) {
      handledBookingIdRef.current = null;
      return;
    }
    if (bookingIdParam === handledBookingIdRef.current) {
      return;
    }
    handledBookingIdRef.current = bookingIdParam;
    let active = true;
    bookingRepository
      .getBookingById(bookingIdParam)
      .then((b) => {
        if (active && b) {
          setSelectedBooking(b);
          setIsDetailOpen(true);
        }
      })
      .catch(() => {});
    return () => {
      active = false;
    };
  }, [searchParams]);
  const [isMatchOpen, setIsMatchOpen] = useState(false);
  const [isTrialOutcomeOpen, setIsTrialOutcomeOpen] = useState(false);
  const [isReplacementOpen, setIsReplacementOpen] = useState(false);
  const [isCancelOpen, setIsCancelOpen] = useState(false);
  const [cancelCategory, setCancelCategory] = useState('Customer Request');

  const canView = hasPermission(user?.permissions, PERMISSIONS.BOOKINGS_VIEW);
  const canViewReplacements = hasPermission(user?.permissions, PERMISSIONS.REPLACEMENT_VIEW);
  const canManage = hasPermission(user?.permissions, PERMISSIONS.BOOKINGS_MANAGE);
  const canMatch = canManage || hasPermission(user?.permissions, PERMISSIONS.MATCHING_RUN);
  const canManageReplacement = canManage || hasPermission(user?.permissions, PERMISSIONS.REPLACEMENT_MANAGE);
  const [actionError, setActionError] = useState<string | null>(null);

  const canLoadCategoriesCatalog =
    canView &&
    (hasPermission(user?.permissions, PERMISSIONS.CATEGORY_MANAGE) ||
      hasPermission(user?.permissions, PERMISSIONS.CONFIG_MANAGE) ||
      hasPermission(user?.permissions, PERMISSIONS.BOOKINGS_MANAGE) ||
      hasPermission(user?.permissions, PERMISSIONS.MATCHING_RUN));
  const canLoadAreasCatalog =
    canView &&
    (hasPermission(user?.permissions, PERMISSIONS.AREA_MANAGE) ||
      hasPermission(user?.permissions, PERMISSIONS.CONFIG_MANAGE) ||
      hasPermission(user?.permissions, PERMISSIONS.BOOKINGS_MANAGE) ||
      hasPermission(user?.permissions, PERMISSIONS.MATCHING_RUN));

  const { data: categoriesCatalog = [] } = useQuery({
    queryKey: ['bookings', 'catalog', 'categories'],
    queryFn: () => workerRepository.getServiceCategoriesCatalog?.() ?? Promise.resolve([]),
    enabled: canLoadCategoriesCatalog,
    staleTime: 5 * 60 * 1000,
  });

  const { data: areasCatalog = [] } = useQuery({
    queryKey: ['bookings', 'catalog', 'areas'],
    queryFn: () => workerRepository.getServiceAreasCatalog?.() ?? Promise.resolve([]),
    enabled: canLoadAreasCatalog,
    staleTime: 5 * 60 * 1000,
  });

  // Query bookings with debounced search and keepPreviousData
  const { data: bookingsData, isLoading, isFetching, isError, refetch } = useQuery({
    queryKey: ['bookings', 'list', debouncedSearchTerm, selectedStatus, selectedCategory, selectedLocality, currentPage],
    queryFn: () =>
      bookingRepository.getBookings({
        searchTerm: debouncedSearchTerm,
        status: selectedStatus,
        category: selectedCategory,
        locality: selectedLocality,
        page: currentPage,
        pageSize: 10,
      }),
    enabled: canView,
    staleTime: 30000,
    refetchInterval: 30000,
    refetchIntervalInBackground: false,
    placeholderData: keepPreviousData,
  });

  useEffect(() => {
    const maxPage = bookingsData?.totalPages;
    if (!isLoading && !isFetching && !isError && typeof maxPage === 'number' && maxPage > 0 && currentPage > maxPage) {
      setCurrentPage(maxPage);
    }
  }, [bookingsData?.totalPages, isLoading, isFetching, isError, currentPage]);

  // Confirm worker mutation (INTERVIEW_TRIAL_COMPLETED -> CONFIRMED)
  const confirmBookingMutation = useMutation({
    mutationFn: async (bookingId: string) => {
      setActionError(null);
      await bookingRepository.confirmBooking(bookingId);
    },
    onSuccess: () => {
      queryClient.invalidateQueries({ queryKey: ['bookings'] });
    },
    onError: (err: unknown) => {
      setActionError(err instanceof Error ? err.message : 'Failed to confirm worker.');
    },
  });

  // Start service mutation (CONFIRMED -> ACTIVE)
  const startServiceMutation = useMutation({
    mutationFn: async (bookingId: string) => {
      setActionError(null);
      if (bookingRepository.startService) {
        await bookingRepository.startService(bookingId);
      } else {
        await bookingRepository.confirmBooking(bookingId);
      }
    },
    onSuccess: () => {
      queryClient.invalidateQueries({ queryKey: ['bookings'] });
    },
    onError: (err: unknown) => {
      setActionError(err instanceof Error ? err.message : 'Failed to start service.');
    },
  });

  // Complete booking mutation (ACTIVE -> COMPLETED)
  const completeBookingMutation = useMutation({
    mutationFn: async (bookingId: string) => {
      setActionError(null);
      if (bookingRepository.completeBooking) {
        await bookingRepository.completeBooking(bookingId);
      }
    },
    onSuccess: () => {
      queryClient.invalidateQueries({ queryKey: ['bookings'] });
    },
    onError: (err: unknown) => {
      setActionError(err instanceof Error ? err.message : 'Failed to complete service.');
    },
  });

  // Cancel booking mutation
  const cancelMutation = useMutation({
    mutationFn: async ({
      bookingId,
      remarks,
      reason,
    }: {
      bookingId: string;
      remarks: string;
      reason: string;
    }) => {
      await bookingRepository.cancelBooking(bookingId, remarks, reason);
    },
    onSuccess: () => {
      queryClient.invalidateQueries({ queryKey: ['bookings'] });
      setIsCancelOpen(false);
    },
  });

  if (defaultStatus === 'REPLACEMENT_REQUESTED' && !canViewReplacements) {
    return <NoAccessView moduleName="Replacement Management" requiredPermission={PERMISSIONS.REPLACEMENT_VIEW} />;
  }

  if (!canView) {
    return <NoAccessView moduleName="Booking & Service Management" requiredPermission={PERMISSIONS.BOOKINGS_VIEW} />;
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

      {/* Page Header */}
      <div
        style={{
          display: 'flex',
          justifyContent: 'space-between',
          alignItems: 'flex-start',
          gap: 'var(--space-4)',
          width: '100%',
        }}
      >
        <div style={{ display: 'flex', flexDirection: 'column', gap: 'var(--space-2)', flex: 1, minWidth: 0 }}>
          <div>
            <h1 style={{ fontSize: 'var(--font-size-3xl)', fontWeight: 700, color: 'var(--color-navy)', margin: 0 }}>
              {defaultStatus === 'REPLACEMENT_REQUESTED' ? 'Replacement Management' : 'Booking & Service Management'}
            </h1>
            <p style={{ fontSize: 'var(--font-size-sm)', color: 'var(--color-text-secondary)', marginTop: 'var(--space-1)', marginBottom: 0 }}>
              {defaultStatus === 'REPLACEMENT_REQUESTED'
                ? 'Operational replacement coordination: review eligibility, rematch qualified domestic workers, and oversee trial fulfillment.'
                : 'Operational orchestration for demand matching, trial coordination, replacement fulfillment, and service status.'}
            </p>
          </div>

          <div>
            <div
              style={{
                display: 'inline-flex',
                alignItems: 'center',
                gap: 'var(--space-2)',
                padding: '4px 10px',
                backgroundColor: 'var(--color-status-info-bg)',
                border: '1px solid var(--color-status-info-border)',
                borderRadius: 'var(--radius-md)',
                fontSize: 'var(--font-size-xs)',
                color: 'var(--color-status-info-text)',
              }}
            >
              <Info size={15} />
              <span>Strict Policy: Only fully-verified candidates matched to bookings</span>
            </div>
          </div>
        </div>

        <div style={{ display: 'flex', alignItems: 'center', flexShrink: 0 }}>
          <button
            type="button"
            onClick={() => {
              clearBookingDetailCache();
              clearBookingRegistryCaches();
              refetch();
            }}
            disabled={isFetching}
            aria-label="Refresh"
            style={{
              display: 'inline-flex',
              alignItems: 'center',
              gap: 'var(--space-2)',
              padding: '8px 14px',
              borderRadius: 'var(--radius-md)',
              backgroundColor: 'var(--color-bg-surface)',
              color: 'var(--color-text-primary)',
              fontSize: 'var(--font-size-sm)',
              fontWeight: 600,
              border: '1px solid var(--color-border)',
              cursor: isFetching ? 'not-allowed' : 'pointer',
              opacity: isFetching ? 0.7 : 1,
              boxShadow: 'var(--shadow-sm)',
              whiteSpace: 'nowrap',
            }}
          >
            <RefreshCw
              size={14}
              color="var(--color-primary)"
              className={isFetching ? 'animate-spin' : ''}
            />
            <span>{isFetching ? 'Refreshing...' : 'Refresh'}</span>
          </button>
        </div>
      </div>

      {/* Filter and Search Bar */}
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
        {/* Search, Status, Category, and Locality Filter Bar */}
        <div style={{ display: 'flex', flexWrap: 'wrap', gap: '12px', alignItems: 'center', width: '100%' }}>
          <SearchInput
            value={searchTerm}
            onChange={(val) => {
              setSearchTerm(val);
              setCurrentPage(1);
            }}
            placeholder="Search by customer, worker, booking ID, locality..."
            ariaLabel="Search bookings"
            isLoading={isFetching && debouncedSearchTerm.trim().length > 0}
            containerStyle={{ flex: '1 1 280px', minWidth: 'min(100%, 240px)' }}
          />

          <div style={{ display: 'flex', gap: '12px', flexWrap: 'wrap', alignItems: 'center' }}>
            {/* Status Dropdown */}
            <CustomSelect
              value={selectedStatus}
              onChange={(val) => {
                const nextStatus = normalizeTabStatus(val) || 'ALL';
                setSelectedStatus(nextStatus);
                setCurrentPage(1);
                if (!defaultStatus) {
                  setSearchParams((prev) => {
                    const next = new window.URLSearchParams(prev);
                    if (nextStatus === 'ALL') {
                      if (!next.has('status')) return prev;
                      next.delete('status');
                    } else {
                      if (next.get('status') === nextStatus) return prev;
                      next.set('status', nextStatus);
                    }
                    return next;
                  }, { replace: true });
                }
              }}
              options={[
                { value: 'ALL', label: 'All Bookings' },
                { value: 'REQUESTED', label: 'New Requests' },
                { value: 'MATCHED', label: 'Matched' },
                { value: 'INTERVIEW_SCHEDULED', label: 'Trials Scheduled' },
                { value: 'INTERVIEW_TRIAL_COMPLETED', label: 'Trial Completed' },
                { value: 'CONFIRMED', label: 'Confirmed' },
                { value: 'SERVICE_ACTIVE', label: 'Active Services' },
                { value: 'COMPLETED', label: 'Completed' },
                ...(canViewReplacements
                  ? [{ value: 'REPLACEMENT_REQUESTED', label: 'Replacements' }]
                  : []),
                { value: 'CANCELLED', label: 'Cancelled' },
              ]}
              ariaLabel="Filter bookings by status"
              testId="bookings-status-filter"
              minWidth="160px"
            />
            {/* Category Dropdown (populated from backend catalog + loaded rows) */}
            <CustomSelect
              value={selectedCategory}
              onChange={(val) => {
                setSelectedCategory(val);
                setCurrentPage(1);
              }}
              options={[
                { value: 'ALL', label: 'All Categories' },
                ...Array.from(
                  new Set([
                    ...(categoriesCatalog.length > 0
                      ? categoriesCatalog.map((c) => c.name)
                      : ['House Maid', 'Cook', 'Driver', 'Babysitter', 'Elderly Care Helper']),
                    ...(bookingsData?.items || []).map((b) => b.serviceCategory).filter(Boolean),
                  ])
                ).map((cat) => ({ value: cat, label: cat })),
              ]}
              ariaLabel="Filter by service category"
              minWidth="130px"
            />

            {/* Locality Dropdown (populated from backend service areas + loaded rows, normalized deduplication) */}
            <CustomSelect
              value={selectedLocality}
              onChange={(val) => {
                setSelectedLocality(val);
                setCurrentPage(1);
              }}
              options={[
                { value: 'ALL', label: 'All Localities' },
                ...deduplicateLocalityOptions(areasCatalog, bookingsData?.items || []),
              ]}
              ariaLabel="Filter by locality cluster"
              minWidth="130px"
            />
          </div>
        </div>
      </div>

      {actionError && (
        <div
          style={{
            padding: 'var(--space-3) var(--space-4)',
            borderRadius: 'var(--radius-md)',
            backgroundColor: 'var(--color-status-danger-bg)',
            border: '1px solid var(--color-status-danger-border)',
            color: 'var(--color-status-danger-text)',
            fontSize: 'var(--font-size-xs)',
            fontWeight: 600,
            display: 'flex',
            justifyContent: 'space-between',
            alignItems: 'center',
          }}
        >
          <span>{actionError}</span>
          <button
            type="button"
            onClick={() => setActionError(null)}
            style={{ background: 'none', border: 'none', color: 'inherit', fontWeight: 700, cursor: 'pointer' }}
          >
            Dismiss
          </button>
        </div>
      )}

      {/* Bookings Table */}
      <div
        style={{
          backgroundColor: 'var(--color-surface)',
          borderRadius: 'var(--radius-lg)',
          boxShadow: 'var(--shadow-sm)',
          overflow: 'hidden',
          border: '1px solid var(--color-border)',
        }}
      >
        {isMobile ? (
          isLoading && !bookingsData ? (
            <div style={{ padding: 'var(--space-8)', textAlign: 'center' }}>
              <LoadingSpinner message="Loading active bookings & service requests..." />
            </div>
          ) : isError && !bookingsData ? (
            <div style={{ padding: 'var(--space-8)', textAlign: 'center', color: 'var(--color-error-dark)' }}>
              <div style={{ fontWeight: 600 }}>Failed to load bookings</div>
            </div>
          ) : !bookingsData?.items.length ? (
            <div style={{ padding: 'var(--space-8)', textAlign: 'center', color: 'var(--color-text-secondary)' }}>
              No bookings match your search or status filter.
            </div>
          ) : (
            <div className="mobile-record-list" data-testid="bookings-mobile-cards">
              {bookingsData.items.map((booking) => {
                const isReplacementTab = selectedStatus === 'REPLACEMENT_REQUESTED';
                const priorWorkerName =
                  booking.replacement?.priorWorkerName ||
                  booking.assignedWorkerName ||
                  'Prior Worker';
                const priorWorkerId = booking.replacement?.priorWorkerId || booking.assignedWorkerId;
                return (
                  <div
                    key={booking.id}
                    className="mobile-record-card"
                    onClick={() => {
                      setSelectedBooking(booking);
                      setIsDetailOpen(true);
                    }}
                    style={{ cursor: 'pointer' }}
                  >
                    <div className="mobile-record-card-header">
                      <div style={{ minWidth: 0, flex: 1 }}>
                        <div
                          title={booking.id}
                          style={{ fontWeight: 700, color: 'var(--color-brand-600)', fontFamily: 'monospace', fontSize: 'var(--font-size-xs)', overflowWrap: 'anywhere' }}
                        >
                          {formatDisplayBookingRef(booking.id)}
                        </div>
                        <div style={{ fontWeight: 700, color: 'var(--color-text-primary)', fontSize: 'var(--font-size-sm)', marginTop: '2px' }}>
                          {booking.customerName}
                        </div>
                      </div>
                      {isReplacementTab && booking.replacement?.status ? (
                        <StatusBadge status={booking.replacement.status} />
                      ) : (
                        <StatusBadge status={booking.status} />
                      )}
                    </div>

                    <div className="mobile-record-meta-grid">
                      <div>
                        <div className="mobile-record-label">Customer Locality & Phone</div>
                        <div className="mobile-record-value">{booking.customerLocality}</div>
                        <div style={{ fontSize: '11px', color: 'var(--color-text-secondary)' }}>
                          <MaskedPhoneText phone={booking.customerPhoneMasked} entityId={booking.customerId} entityType="customer" />
                        </div>
                      </div>
                      <div>
                        <div className="mobile-record-label">{isReplacementTab ? 'Prior Worker' : 'Service Details'}</div>
                        <div className="mobile-record-value">
                          {isReplacementTab ? priorWorkerName : booking.serviceCategory}
                        </div>
                        <div style={{ fontSize: '11px', color: 'var(--color-text-secondary)' }}>
                          {isReplacementTab ? (priorWorkerId || booking.serviceCategory) : formatBookingSecondaryServiceDetails(booking)}
                        </div>
                      </div>
                      <div>
                        <div className="mobile-record-label">{isReplacementTab ? 'Replacement Reason' : 'Assigned Worker'}</div>
                        {isReplacementTab ? (
                          <div className="mobile-record-value" style={{ color: 'var(--color-warning-dark)' }}>
                            {(booking.replacement?.reasonCode && REPLACEMENT_REASONS[booking.replacement.reasonCode]) ||
                              booking.replacement?.reason ||
                              'Replacement Request'}
                          </div>
                        ) : booking.assignedWorkerName || booking.assignedWorkerId ? (
                          <div>
                            <div className="mobile-record-value">{booking.assignedWorkerName || 'Assigned Worker'}</div>
                            {booking.assignedWorkerId && (
                              <div style={{ fontSize: '11px', fontFamily: 'monospace', color: 'var(--color-brand-600)' }}>
                                {booking.assignedWorkerId}
                              </div>
                            )}
                          </div>
                        ) : (
                          <div className="mobile-record-value" style={{ color: 'var(--color-warning-dark)', fontStyle: 'italic' }}>
                            Unassigned / Needs Match
                          </div>
                        )}
                      </div>
                    </div>

                    <div className="mobile-record-actions" onClick={(e) => e.stopPropagation()}>
                      <button
                        type="button"
                        onClick={() => {
                          setSelectedBooking(booking);
                          setIsDetailOpen(true);
                        }}
                        style={{
                          padding: '6px 12px',
                          borderRadius: 'var(--radius-md)',
                          border: '1px solid var(--color-border)',
                          backgroundColor: 'var(--color-surface)',
                          color: 'var(--color-text-primary)',
                          fontSize: 'var(--font-size-xs)',
                          fontWeight: 600,
                          cursor: 'pointer',
                          display: 'inline-flex',
                          alignItems: 'center',
                          gap: '4px',
                          minHeight: '34px',
                        }}
                      >
                        <Eye size={13} /> View
                      </button>
                      {canMatch && (booking.status === 'REQUESTED' || booking.status === 'MATCHED') && (
                        <button
                          type="button"
                          onClick={() => {
                            setSelectedBooking(booking);
                            setIsMatchOpen(true);
                          }}
                          style={{
                            padding: '6px 12px',
                            borderRadius: 'var(--radius-md)',
                            border: '1px solid var(--color-brand-500)',
                            backgroundColor: 'var(--color-brand-50)',
                            color: 'var(--color-brand-700)',
                            fontSize: 'var(--font-size-xs)',
                            fontWeight: 600,
                            cursor: 'pointer',
                            display: 'inline-flex',
                            alignItems: 'center',
                            gap: '4px',
                            minHeight: '34px',
                          }}
                        >
                          <UserPlus size={13} /> {booking.status === 'MATCHED' ? 'Schedule Trial' : 'Match Workers'}
                        </button>
                      )}
                      {canManageReplacement && canProcessReplacement(booking) && (
                          <button
                            type="button"
                            onClick={() => {
                              setSelectedBooking(booking);
                              setIsReplacementOpen(true);
                            }}
                            style={{
                              padding: '6px 12px',
                              borderRadius: 'var(--radius-md)',
                              border: '1px solid var(--color-warning-dark)',
                              backgroundColor: 'var(--color-warning-bg)',
                              color: 'var(--color-warning-dark)',
                              fontSize: 'var(--font-size-xs)',
                              fontWeight: 600,
                              cursor: 'pointer',
                              display: 'inline-flex',
                              alignItems: 'center',
                              gap: '4px',
                              minHeight: '34px',
                            }}
                          >
                            <RefreshCw size={13} /> Process Replacement
                          </button>
                        )}
                    </div>
                  </div>
                );
              })}
            </div>
          )
        ) : (
        <div style={{ overflowX: 'auto' }}>
          <table style={{ width: '100%', minWidth: '780px', borderCollapse: 'collapse', textAlign: 'left' }}>
            <thead style={{ backgroundColor: 'var(--color-bg-subtle)', borderBottom: '1px solid var(--color-border)' }}>
              <tr>
                <th style={{ padding: '8px 12px', fontSize: '11px', fontWeight: 700, color: 'var(--color-text-secondary)', textTransform: 'uppercase', whiteSpace: 'nowrap' }}>
                  Booking ID
                </th>
                <th style={{ padding: '8px 12px', fontSize: '11px', fontWeight: 700, color: 'var(--color-text-secondary)', textTransform: 'uppercase', whiteSpace: 'nowrap' }}>
                  {selectedStatus === 'REPLACEMENT_REQUESTED' ? 'Customer & Contact' : 'Customer'}
                </th>
                <th style={{ padding: '8px 12px', fontSize: '11px', fontWeight: 700, color: 'var(--color-text-secondary)', textTransform: 'uppercase', whiteSpace: 'nowrap' }}>
                  {selectedStatus === 'REPLACEMENT_REQUESTED' ? 'Prior Worker Details' : 'Service Details'}
                </th>
                <th style={{ padding: '8px 12px', fontSize: '11px', fontWeight: 700, color: 'var(--color-text-secondary)', textTransform: 'uppercase', whiteSpace: 'nowrap' }}>
                  {selectedStatus === 'REPLACEMENT_REQUESTED' ? 'Replacement Reason & Date' : 'Assigned Worker'}
                </th>
                <th style={{ padding: '8px 12px', fontSize: '11px', fontWeight: 700, color: 'var(--color-text-secondary)', textTransform: 'uppercase', whiteSpace: 'nowrap' }}>
                  {selectedStatus === 'REPLACEMENT_REQUESTED' ? 'Replacement Status' : 'Operational Status'}
                </th>
                <th style={{ padding: '8px 12px', fontSize: '11px', fontWeight: 700, color: 'var(--color-text-secondary)', textTransform: 'uppercase', textAlign: 'right', whiteSpace: 'nowrap', width: '1%' }}>
                  Actions
                </th>
              </tr>
            </thead>
            <tbody>
              {isLoading && !bookingsData ? (
                <tr>
                  <td colSpan={6} style={{ padding: 'var(--space-8)', textAlign: 'center' }}>
                    <LoadingSpinner message="Loading active bookings & service requests..." />
                  </td>
                </tr>
              ) : isError && !bookingsData ? (
                <tr>
                  <td colSpan={6} style={{ padding: 'var(--space-8)', textAlign: 'center' }}>
                    <div style={{ color: 'var(--color-error-dark)', display: 'flex', flexDirection: 'column', alignItems: 'center', gap: '8px' }}>
                      <AlertTriangle size={36} color="var(--color-error-dark)" />
                      <div style={{ fontWeight: 600 }}>Failed to load bookings</div>
                      <p style={{ color: 'var(--color-text-secondary)', margin: 0, fontSize: 'var(--font-size-xs)' }}>
                        An error occurred while communicating with the booking management repository.
                      </p>
                      <button
                        type="button"
                        onClick={() => refetch()}
                        style={{
                          marginTop: 'var(--space-2)',
                          padding: '6px 16px',
                          backgroundColor: 'var(--color-brand-600)',
                          color: '#fff',
                          borderRadius: 'var(--radius-md)',
                          border: 'none',
                          fontWeight: 600,
                          cursor: 'pointer',
                        }}
                      >
                        Retry
                      </button>
                    </div>
                  </td>
                </tr>
              ) : bookingsData?.items.length === 0 ? (
                <tr>
                  <td colSpan={6} style={{ padding: 'var(--space-8)', textAlign: 'center', color: 'var(--color-text-secondary)' }}>
                    {selectedStatus === 'REPLACEMENT_REQUESTED'
                      ? 'No active replacement requests found.'
                      : 'No bookings found matching the selected criteria.'}
                  </td>
                </tr>
              ) : (
                bookingsData?.items.map((booking) => {
                  const isReplacementTab = selectedStatus === 'REPLACEMENT_REQUESTED';
                  const priorWorkerName = booking.replacement?.priorWorkerName || booking.assignedWorkerName || 'Prior Worker';
                  const priorWorkerId = booking.replacement?.priorWorkerId || booking.assignedWorkerId;

                  return (
                    <tr
                      key={booking.id}
                      className="table-data-row"
                      style={{ borderBottom: '1px solid var(--color-border)' }}
                    >
                      {/* Booking ID */}
                      <td style={{ padding: 'var(--space-4)' }}>
                        <span
                          title={booking.id}
                          style={{ fontWeight: 700, color: 'var(--color-brand-600)', fontFamily: 'monospace' }}
                        >
                          {formatDisplayBookingRef(booking.id)}
                        </span>
                        {booking.replacesBookingId && (
                          <div
                            title={booking.replacesBookingId}
                            style={{ fontSize: '10px', color: '#1e40af', backgroundColor: '#eff6ff', padding: '1px 5px', borderRadius: '4px', marginTop: '3px', display: 'inline-flex', alignItems: 'center', gap: '3px', border: '1px solid #bfdbfe' }}
                          >
                            <RefreshCw size={9} /> Replaces: {formatDisplayBookingRef(booking.replacesBookingId)}
                          </div>
                        )}
                        {booking.replacement?.replacementBookingId && (
                          <div
                            title={booking.replacement.replacementBookingId}
                            style={{ fontSize: '10px', color: '#0f766e', backgroundColor: '#f0fdfa', padding: '1px 5px', borderRadius: '4px', marginTop: '3px', display: 'inline-flex', alignItems: 'center', gap: '3px', border: '1px solid #99f6e4' }}
                          >
                            <RefreshCw size={9} /> Replaced: {formatDisplayBookingRef(booking.replacement.replacementBookingId)}
                          </div>
                        )}
                        {isReplacementTab && booking.replacement?.id && (
                          <div style={{ fontSize: '10px', color: 'var(--color-text-tertiary)', marginTop: '2px' }}>
                            Req: {booking.replacement.id}
                          </div>
                        )}
                      </td>

                      {/* Customer */}
                      <td style={{ padding: 'var(--space-4)' }}>
                        <div style={{ fontWeight: 600, color: 'var(--color-text-primary)' }}>{booking.customerName}</div>
                        <div style={{ fontSize: 'var(--font-size-xs)', color: 'var(--color-text-secondary)', display: 'inline-flex', alignItems: 'center', gap: '4px', flexWrap: 'wrap' }}>
                          <span>{booking.customerLocality} •</span>
                          <MaskedPhoneText
                            phone={booking.customerPhoneMasked}
                            entityId={booking.customerId}
                            entityType="customer"
                          />
                        </div>
                      </td>

                      {/* Column 3: Prior Worker (if replacement tab) OR Service Details */}
                      <td style={{ padding: 'var(--space-4)' }}>
                        {isReplacementTab ? (
                          <div>
                            <div style={{ fontWeight: 600, color: 'var(--color-text-primary)' }}>{priorWorkerName}</div>
                            {priorWorkerId && (
                              <div style={{ fontSize: 'var(--font-size-xs)', color: 'var(--color-brand-600)', fontFamily: 'monospace' }}>
                                {priorWorkerId}
                              </div>
                            )}
                            <div style={{ fontSize: '11px', color: 'var(--color-text-tertiary)' }}>
                              {booking.serviceCategory}
                            </div>
                          </div>
                        ) : (
                          <div>
                            <div style={{ fontWeight: 600, color: 'var(--color-text-primary)' }}>{booking.serviceCategory}</div>
                            <div style={{ fontSize: 'var(--font-size-xs)', color: 'var(--color-text-secondary)' }}>
                              {formatBookingSecondaryServiceDetails(booking)}
                            </div>
                          </div>
                        )}
                      </td>

                      {/* Column 4: Replacement Reason & Date (if replacement tab) OR Assigned Worker */}
                      <td style={{ padding: 'var(--space-4)' }}>
                        {isReplacementTab ? (
                          <div>
                            <div style={{ fontWeight: 600, color: 'var(--color-warning-dark)' }}>
                              {(booking.replacement?.reasonCode && REPLACEMENT_REASONS[booking.replacement.reasonCode]) ||
                                booking.replacement?.reasonCode ||
                                booking.replacement?.reasonCategory ||
                                booking.replacement?.reason ||
                                'Replacement Request'}
                            </div>
                            <div style={{ fontSize: 'var(--font-size-xs)', color: 'var(--color-text-secondary)' }}>
                              Requested: {formatDateTimeIST(booking.replacement?.createdAt || booking.replacement?.requestedAt || booking.createdAt)}
                            </div>
                            {(booking.replacement?.notes || booking.replacement?.reason) && (
                              <div
                                style={{
                                  fontSize: '11px',
                                  color: 'var(--color-text-tertiary)',
                                  maxWidth: '240px',
                                  overflow: 'hidden',
                                  textOverflow: 'ellipsis',
                                  whiteSpace: 'nowrap',
                                }}
                                title={booking.replacement.notes ? `${booking.replacement.reason} — ${booking.replacement.notes}` : booking.replacement.reason}
                              >
                                &ldquo;{booking.replacement.notes ? `${booking.replacement.reason} — ${booking.replacement.notes}` : booking.replacement.reason}&rdquo;
                              </div>
                            )}
                          </div>
                        ) : booking.assignedWorkerName || booking.assignedWorkerId ? (
                          <div>
                            <div style={{ fontWeight: 600, color: 'var(--color-text-primary)' }}>
                              {booking.assignedWorkerName || 'Assigned Worker'}
                            </div>
                            {booking.assignedWorkerId && (
                              <div style={{ fontSize: 'var(--font-size-xs)', color: 'var(--color-brand-600)', fontFamily: 'monospace' }}>
                                {booking.assignedWorkerId}
                              </div>
                            )}
                          </div>
                        ) : (
                          <span style={{ color: 'var(--color-warning-dark)', fontStyle: 'italic', display: 'inline-flex', alignItems: 'center', gap: '4px', fontSize: 'var(--font-size-xs)' }}>
                            <UserPlus size={14} /> Unassigned / Needs Match
                          </span>
                        )}
                      </td>

                      {/* Column 5: Operational Status OR Replacement Status */}
                      <td style={{ padding: 'var(--space-4)' }}>
                        {isReplacementTab && booking.replacement?.status ? (
                          <StatusBadge status={booking.replacement.status} />
                        ) : (
                          <div>
                            <StatusBadge status={booking.status} />
                            {booking.status === 'CANCELLED' && formatCancellationReason(booking.cancelReason) && (
                              <div
                                style={{
                                  fontSize: '11px',
                                  color: 'var(--color-text-secondary)',
                                  marginTop: '3px',
                                  maxWidth: '180px',
                                  overflow: 'hidden',
                                  textOverflow: 'ellipsis',
                                  whiteSpace: 'nowrap',
                                }}
                                title={formatCancellationReason(booking.cancelReason) || undefined}
                              >
                                Reason: {formatCancellationReason(booking.cancelReason)}
                              </div>
                            )}
                          </div>
                        )}
                      </td>

                    {/* Actions */}
                    <td style={{ padding: 'var(--space-4)', textAlign: 'right' }}>
                      <div style={{ display: 'inline-flex', gap: 'var(--space-2)', alignItems: 'center' }}>
                        {/* View Details CTA */}
                        <button
                          onClick={() => {
                            setSelectedBooking(booking);
                            setIsDetailOpen(true);
                          }}
                          style={{
                            padding: '4px 8px',
                            borderRadius: 'var(--radius-md)',
                            border: '1px solid var(--color-border)',
                            backgroundColor: 'var(--color-surface)',
                            color: 'var(--color-text-primary)',
                            fontSize: 'var(--font-size-xs)',
                            fontWeight: 600,
                            cursor: 'pointer',
                            display: 'inline-flex',
                            alignItems: 'center',
                            gap: '4px',
                          }}
                          title="View Details"
                        >
                          <Eye size={13} /> View
                        </button>

                        {/* Match Candidates (for REQUESTED or MATCHED state) */}
                        {canMatch && (booking.status === 'REQUESTED' || booking.status === 'MATCHED') && (
                          <button
                            onClick={() => {
                              setSelectedBooking(booking);
                              setIsMatchOpen(true);
                            }}
                            style={{
                              padding: '4px 10px',
                              borderRadius: 'var(--radius-md)',
                              border: '1px solid var(--color-brand-500)',
                              backgroundColor: 'var(--color-brand-50)',
                              color: 'var(--color-brand-700)',
                              fontSize: 'var(--font-size-xs)',
                              fontWeight: 600,
                              cursor: 'pointer',
                              display: 'inline-flex',
                              alignItems: 'center',
                              gap: '4px',
                            }}
                          >
                            <UserPlus size={13} /> {booking.status === 'MATCHED' ? 'Schedule Trial' : 'Match Workers'}
                          </button>
                        )}

                        {/* Record Trial Outcome (for INTERVIEW_SCHEDULED state) */}
                        {canManage && booking.status === 'INTERVIEW_SCHEDULED' && (
                          <button
                            onClick={() => {
                              setSelectedBooking(booking);
                              setIsTrialOutcomeOpen(true);
                            }}
                            style={{
                              padding: '4px 10px',
                              borderRadius: 'var(--radius-md)',
                              border: '1px solid var(--color-brand-600)',
                              backgroundColor: 'var(--color-brand-600)',
                              color: '#ffffff',
                              fontSize: 'var(--font-size-xs)',
                              fontWeight: 600,
                              cursor: 'pointer',
                              display: 'inline-flex',
                              alignItems: 'center',
                              gap: '4px',
                            }}
                          >
                            <Calendar size={13} /> Record Outcome
                          </button>
                        )}

                        {/* Confirm Worker (for INTERVIEW_TRIAL_COMPLETED -> CONFIRMED) */}
                        {canManage && booking.status === 'INTERVIEW_TRIAL_COMPLETED' && (
                          <button
                            onClick={() => confirmBookingMutation.mutate(booking.id)}
                            disabled={confirmBookingMutation.isPending}
                            style={{
                              padding: '4px 10px',
                              borderRadius: 'var(--radius-md)',
                              border: '1px solid var(--color-brand-600)',
                              backgroundColor: 'var(--color-brand-50)',
                              color: 'var(--color-brand-700)',
                              fontSize: 'var(--font-size-xs)',
                              fontWeight: 600,
                              cursor: 'pointer',
                              display: 'inline-flex',
                              alignItems: 'center',
                              gap: '4px',
                            }}
                          >
                            <Check size={13} /> Confirm Worker
                          </button>
                        )}

                        {/* Start / Activate Service (for CONFIRMED -> ACTIVE) */}
                        {canManage && booking.status === 'CONFIRMED' && (
                          <button
                            onClick={() => startServiceMutation.mutate(booking.id)}
                            disabled={startServiceMutation.isPending}
                            style={{
                              padding: '4px 10px',
                              borderRadius: 'var(--radius-md)',
                              border: '1px solid var(--color-status-success-border)',
                              backgroundColor: 'var(--color-status-success-bg)',
                              color: 'var(--color-status-success-text)',
                              fontSize: 'var(--font-size-xs)',
                              fontWeight: 600,
                              cursor: 'pointer',
                              display: 'inline-flex',
                              alignItems: 'center',
                              gap: '4px',
                            }}
                          >
                            <Check size={13} /> Start Service
                          </button>
                        )}

                        {/* Complete Service (for SERVICE_ACTIVE -> COMPLETED) */}
                        {canManage && booking.status === 'SERVICE_ACTIVE' && (
                          <button
                            onClick={() => completeBookingMutation.mutate(booking.id)}
                            disabled={completeBookingMutation.isPending}
                            style={{
                              padding: '4px 10px',
                              borderRadius: 'var(--radius-md)',
                              border: '1px solid var(--color-border)',
                              backgroundColor: 'var(--color-surface)',
                              color: 'var(--color-text-primary)',
                              fontSize: 'var(--font-size-xs)',
                              fontWeight: 600,
                              cursor: 'pointer',
                              display: 'inline-flex',
                              alignItems: 'center',
                              gap: '4px',
                            }}
                          >
                            <Check size={13} /> Complete
                          </button>
                        )}

                        {/* Process Replacement (only when booking and replacement are active, never when CANCELLED/REJECTED/COMPLETED) */}
                        {canManageReplacement && canProcessReplacement(booking) && (
                          <button
                            onClick={() => {
                              setSelectedBooking(booking);
                              setIsReplacementOpen(true);
                            }}
                            style={{
                              padding: '4px 10px',
                              borderRadius: 'var(--radius-md)',
                              border: '1px solid var(--color-warning-dark)',
                              backgroundColor: 'var(--color-warning-bg)',
                              color: 'var(--color-warning-dark)',
                              fontSize: 'var(--font-size-xs)',
                              fontWeight: 600,
                              cursor: 'pointer',
                              display: 'inline-flex',
                              alignItems: 'center',
                              gap: '4px',
                            }}
                          >
                            <RefreshCw size={13} /> Process Replacement
                          </button>
                        )}

                        {/* Cancel Booking */}
                        {canManage && booking.status !== 'CANCELLED' && booking.status !== 'COMPLETED' && (
                          <button
                            onClick={() => {
                              setSelectedBooking(booking);
                              setIsCancelOpen(true);
                            }}
                            style={{
                              padding: '4px 8px',
                              borderRadius: 'var(--radius-md)',
                              border: '1px solid var(--color-border)',
                              backgroundColor: 'var(--color-surface)',
                              color: 'var(--color-error-dark)',
                              fontSize: 'var(--font-size-xs)',
                              cursor: 'pointer',
                              display: 'inline-flex',
                              alignItems: 'center',
                              gap: '4px',
                            }}
                            title="Cancel Booking"
                          >
                            <XCircle size={13} />
                          </button>
                        )}
                      </div>
                    </td>
                  </tr>
                );
              })
            )}
            </tbody>
          </table>
        </div>
        )}

        {/* Pagination Bar */}
        {bookingsData && bookingsData.totalPages > 1 && (
          <div
            style={{
              padding: 'var(--space-3) var(--space-4)',
              borderTop: '1px solid var(--color-border)',
              display: 'flex',
              justifyContent: 'space-between',
              alignItems: 'center',
              backgroundColor: 'var(--color-bg-subtle)',
            }}
          >
            <span style={{ fontSize: 'var(--font-size-xs)', color: 'var(--color-text-secondary)' }}>
              Page {bookingsData.page} of {bookingsData.totalPages} ({bookingsData.totalCount} total bookings)
            </span>
            <div style={{ display: 'flex', gap: 'var(--space-2)' }}>
              <button
                disabled={bookingsData.page <= 1}
                onClick={() => setCurrentPage((p) => Math.max(p - 1, 1))}
                style={{
                  padding: '4px 8px',
                  borderRadius: 'var(--radius-md)',
                  border: '1px solid var(--color-border)',
                  backgroundColor: 'var(--color-surface)',
                  cursor: bookingsData.page <= 1 ? 'not-allowed' : 'pointer',
                  display: 'flex',
                  alignItems: 'center',
                  gap: '4px',
                  fontSize: 'var(--font-size-xs)',
                }}
              >
                <ChevronLeft size={14} /> Prev
              </button>
              <button
                disabled={bookingsData.page >= bookingsData.totalPages}
                onClick={() => setCurrentPage((p) => Math.min(p + 1, bookingsData.totalPages))}
                style={{
                  padding: '4px 8px',
                  borderRadius: 'var(--radius-md)',
                  border: '1px solid var(--color-border)',
                  backgroundColor: 'var(--color-surface)',
                  cursor: bookingsData.page >= bookingsData.totalPages ? 'not-allowed' : 'pointer',
                  display: 'flex',
                  alignItems: 'center',
                  gap: '4px',
                  fontSize: 'var(--font-size-xs)',
                }}
              >
                Next <ChevronRight size={14} />
              </button>
            </div>
          </div>
        )}
      </div>

      {/* Booking Detail Modal */}
      <BookingDetailModal
        booking={selectedBooking}
        isOpen={isDetailOpen}
        onClose={() => {
          const urlBookingId = searchParams.get('bookingId');
          handledBookingIdRef.current = urlBookingId;
          setIsDetailOpen(false);
          setSelectedBooking(null);
          if (urlBookingId) {
            clearBookingIdParam();
          }
        }}
        onOpenMatchWizard={canManage ? (b) => {
          setIsDetailOpen(false);
          setSelectedBooking(b);
          setIsMatchOpen(true);
          clearBookingIdParam();
        } : undefined}
        onOpenTrialOutcome={canManage ? (b) => {
          setIsDetailOpen(false);
          setSelectedBooking(b);
          setIsTrialOutcomeOpen(true);
          clearBookingIdParam();
        } : undefined}
        onOpenReplacement={canManageReplacement ? (b) => {
          setIsDetailOpen(false);
          setSelectedBooking(b);
          setIsReplacementOpen(true);
          clearBookingIdParam();
        } : undefined}
        onOpenCancel={canManage ? (b) => {
          setIsDetailOpen(false);
          setSelectedBooking(b);
          setIsCancelOpen(true);
          clearBookingIdParam();
        } : undefined}
      />

      {/* Candidate Matching Wizard Modal */}
      <CandidateMatchingModal
        booking={selectedBooking}
        isOpen={isMatchOpen}
        onClose={() => {
          setIsMatchOpen(false);
          setSelectedBooking(null);
        }}
        onTrialScheduled={() => {
          setIsMatchOpen(false);
          setSelectedBooking(null);
        }}
      />

      {/* Trial Outcome Modal */}
      <TrialOutcomeModal
        booking={selectedBooking}
        isOpen={isTrialOutcomeOpen}
        onClose={() => {
          setIsTrialOutcomeOpen(false);
          setSelectedBooking(null);
        }}
        onOutcomeRecorded={() => {
          setIsTrialOutcomeOpen(false);
          setSelectedBooking(null);
        }}
      />

      {/* Replacement Fulfillment Modal */}
      <ReplacementFulfillmentModal
        booking={selectedBooking}
        isOpen={isReplacementOpen}
        onClose={() => {
          setIsReplacementOpen(false);
          setSelectedBooking(null);
        }}
        onReplacementProcessed={() => {
          setIsReplacementOpen(false);
          setSelectedBooking(null);
        }}
      />

      {/* Booking Cancellation Dialog with Mandatory Remarks */}
      <ConfirmDialog
        isOpen={isCancelOpen}
        title={`Cancel Booking ${selectedBooking?.id}`}
        description="Terminating this booking will cancel any scheduled interviews/trials or active service allocations."
        isDestructive={true}
        requireRemarks={true}
        remarksPlaceholder="Enter mandatory operational remarks for cancellation audit trail..."
        onConfirm={(remarks) => {
          if (selectedBooking) {
            cancelMutation.mutate({
              bookingId: selectedBooking.id,
              remarks: remarks || 'Booking cancelled via operations console.',
              reason: cancelCategory,
            });
          }
        }}
        onCancel={() => {
          setIsCancelOpen(false);
          setSelectedBooking(null);
        }}
      >
        <div style={{ marginBottom: 'var(--space-3)' }}>
          <label style={{ display: 'block', fontSize: 'var(--font-size-xs)', fontWeight: 600, color: 'var(--color-text-secondary)', marginBottom: '2px' }}>
            Cancellation Reason Category <RequiredIndicator />
          </label>
          <CustomSelect
            value={cancelCategory}
            onChange={(val) => setCancelCategory(val)}
            options={[
              { value: 'Customer Request', label: 'Customer Voluntary Cancellation' },
              { value: 'Worker Unavailable', label: 'Assigned Worker Unavailable' },
              { value: 'Customer Relocation', label: 'Customer Relocated' },
              { value: 'Trial Rejected No Rematch', label: 'Trial Unsatisfactory - Rematch Declined' },
              { value: 'Other Operational Policy', label: 'Other Operational Policy Violation' },
            ]}
            ariaLabel="Cancellation Reason Category"
            width="100%"
          />
        </div>
      </ConfirmDialog>
    </div>
  );
};

export default BookingsListPage;
