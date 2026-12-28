/* global HTMLDivElement */
import React, { useState, useMemo, useEffect, useRef } from 'react';
import { useSearchParams, useNavigate, useLocation } from 'react-router-dom';
import { useQuery, useQueryClient } from '@tanstack/react-query';
import { AlertTriangle, Ban, RefreshCw, CheckCircle, X, ChevronLeft, ChevronRight, Eye, Loader2 } from 'lucide-react';
import {
  customerRepository,
  clearCustomerBookingCountCache,
  clearCustomerDetailAddressCache,
  fetchCustomerBookingCount,
  getCustomerBookingCountFromCache,
} from '../data/customerRepository';
import { Customer, CustomerPageResult } from '../domain/types';
import {
  addCanonicalLocality,
  matchesLocalityFilterValue,
  mergeKnownLocalities,
  resolveLocalityFilterValue,
} from '../domain/localityOptions';
import { StatusBadge } from '../../../shared/components/StatusBadge/StatusBadge';
import { ConfirmDialog } from '../../../shared/components/ConfirmDialog/ConfirmDialog';
import { LoadingSpinner } from '../../../shared/components/LoadingSpinner/LoadingSpinner';
import { PermissionGate } from '../../../core/rbac/PermissionGate';
import { PERMISSIONS, hasPermission } from '../../../core/rbac/permissions';
import { useAuthStore } from '../../../core/auth/authStore';
import { NoAccessView } from '../../../shared/components/NoAccessView/NoAccessView';
import { CustomerDetailModal } from './CustomerDetailModal';
import { updateCustomerStatusInCache } from '../utils/customerCache';
import { formatRegistrationDateIST } from '../../../shared/formatters/dateTime';
import { useDebounce } from '../../../shared/hooks/useDebounce';
import { CustomSelect } from '../../../components/common/CustomSelect';
import { SearchInput } from '../../../components/common/SearchInput';
import { extractSearchMobileDigits, getCustomerPhone, matchesPhoneDigits, fetchCustomerUnmaskedPhone } from '../../../core/utils/phoneDirectory';
import { MaskedPhoneText } from '../../../shared/components/MaskedPhoneText';
import { useIsMobile } from '../../../shared/hooks/useIsMobile';



export interface CustomerBookingCountState {
  count?: number;
  isLoading: boolean;
  isError: boolean;
}

type CustomerSortField = 'registeredDate' | 'name' | 'id' | 'totalBookings';

function formatShortCustomerId(id: string): string {
  if (!id) return '';
  return id.replace(/^[.…\s]+/, '');
}

function parseRegisteredTimestamp(raw: string | undefined): number {
  if (!raw) return NaN;
  const ms = Date.parse(raw);
  return Number.isNaN(ms) ? NaN : ms;
}

export const CustomersListPage: React.FC = () => {
  const isMobile = useIsMobile(767);
  const navigate = useNavigate();
  const location = useLocation();
  const queryClient = useQueryClient();
  const [searchParams, setSearchParams] = useSearchParams();
  const user = useAuthStore((s) => s.user);
  const canView = hasPermission(user?.permissions, PERMISSIONS.CUSTOMER_VIEW);
  const isFromDashboard = Boolean(location.state?.fromDashboard || searchParams.get('from') === 'dashboard');

  const [searchTerm, setSearchTerm] = useState(() => searchParams.get('search') || '');
  const debouncedSearchTerm = useDebounce(searchTerm, 400);
  const lastSyncedSearchRef = useRef<string>(searchTerm);
  const [statusFilter, setStatusFilter] = useState<'ALL' | 'ACTIVE' | 'SUSPENDED'>(
    () => (searchParams.get('status') as 'ALL' | 'ACTIVE' | 'SUSPENDED') || 'ALL'
  );
  const [localityFilter, setLocalityFilter] = useState(() => searchParams.get('locality') || 'ALL');
  const [knownLocalitiesMap, setKnownLocalitiesMap] = useState<Map<string, string>>(() => new Map());
  const [sortField, setSortField] = useState<CustomerSortField>('registeredDate');
  const [sortOrder, setSortOrder] = useState<'asc' | 'desc'>('desc');
  const [page, setPage] = useState<number>(1);

  const [selectedCustomer, setSelectedCustomer] = useState<Customer | null>(null);
  const [detailModalId, setDetailModalId] = useState<string | null>(() => searchParams.get('customerId') || null);
  const [isSuspendOpen, setIsSuspendOpen] = useState(false);
  const [isActivateOpen, setIsActivateOpen] = useState(false);
  const [isActionLoading, setIsActionLoading] = useState(false);
  const [actionError, setActionError] = useState<string | null>(null);
  const [successBanner, setSuccessBanner] = useState<string | null>(null);

  const tableContainerRef = useRef<HTMLDivElement>(null);
  const viewportScrollbarRef = useRef<HTMLDivElement>(null);
  const isSyncingScrollRef = useRef<boolean>(false);

  const [scrollbarStyle, setScrollbarStyle] = useState<React.CSSProperties>({
    display: 'none',
  });
  const [tableScrollWidth, setTableScrollWidth] = useState<number>(0);

  // Ensure table starts cleanly positioned at far left
  useEffect(() => {
    if (tableContainerRef.current) {
      tableContainerRef.current.scrollLeft = 0;
    }
  }, []);

  // Sync debounced search term to URL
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

  const lastSyncedCustomerIdRef = useRef<string | null>(searchParams.get('customerId'));

  useEffect(() => {
    const cid = searchParams.get('customerId');
    if (cid !== lastSyncedCustomerIdRef.current) {
      lastSyncedCustomerIdRef.current = cid;
      setDetailModalId(cid);
    }
    const q = searchParams.get('search') || '';
    if (q !== lastSyncedSearchRef.current) {
      lastSyncedSearchRef.current = q;
      setSearchTerm(q);
    }
    const stat = searchParams.get('status');
    if (stat && stat !== statusFilter) {
      setStatusFilter(stat as 'ALL' | 'ACTIVE' | 'SUSPENDED');
    }
    const loc = searchParams.get('locality');
    if (loc && loc !== localityFilter) {
      setLocalityFilter(loc);
    }
  }, [searchParams, statusFilter, localityFilter]);

  const handleOpenDetailModal = (id: string) => {
    if (!canView) return;
    lastSyncedCustomerIdRef.current = id;
    setDetailModalId(id);
    setSearchParams((prev) => {
      const next = new window.URLSearchParams(prev);
      next.set('customerId', id);
      return next;
    }, { replace: true });
  };

  const handleCloseDetailModal = () => {
    const closingCid = searchParams.get('customerId');
    if (closingCid) {
      lastSyncedCustomerIdRef.current = closingCid;
    }
    setDetailModalId(null);
    setSearchParams((prev) => {
      if (!prev.has('customerId')) return prev;
      const next = new window.URLSearchParams(prev);
      next.delete('customerId');
      return next;
    }, { replace: true });
  };

  useEffect(() => {
    setPage(1);
  }, [debouncedSearchTerm, statusFilter, localityFilter]);

  const pageSize = 20;
  const trimmedSearch = debouncedSearchTerm.trim();

  // Server-backed paginated query using documented pagination contract
  const {
    data,
    isLoading,
    isError,
    error,
    refetch,
    isFetching,
  } = useQuery({
    queryKey: ['customers', 'paged', page, trimmedSearch, statusFilter, localityFilter],
    queryFn: async () => {
      if (typeof customerRepository.getCustomersPage === 'function') {
        return customerRepository.getCustomersPage(
          {
            searchTerm: trimmedSearch,
            status: statusFilter,
            locality: localityFilter,
          },
          page,
          pageSize
        );
      }
      const all = await customerRepository.getCustomers({
        searchTerm: trimmedSearch,
        status: statusFilter,
        locality: localityFilter,
      });
      const start = (page - 1) * pageSize;
      const items = all.slice(start, start + pageSize);
      return {
        items,
        total: all.length,
        page,
        limit: pageSize,
        hasMore: start + pageSize < all.length,
      };
    },
    placeholderData: (previousData, previousQuery) => {
      const prevKey = previousQuery?.queryKey as unknown[] | undefined;
      if (!prevKey) return undefined;
      const sameFilters =
        prevKey[2] !== page &&
        prevKey[3] === trimmedSearch &&
        prevKey[4] === statusFilter &&
        prevKey[5] === localityFilter;
      return sameFilters ? previousData : undefined;
    },
    enabled: canView,
  });

  // Deduplicate customer records in current page
  const allCustomers = useMemo(() => {
    if (!data?.items) return [];
    const seen = new Set<string>();
    const list: Customer[] = [];
    for (const customer of data.items) {
      if (!seen.has(customer.id)) {
        seen.add(customer.id);
        list.push(customer);
      }
    }
    return list;
  }, [data?.items]);

  // Preserve all discovered locality clusters across unfiltered loads, cached pages, and filter changes
  useEffect(() => {
    const candidates: Array<string | null | undefined> = [
      ...(data?.availableLocalities || []),
      ...allCustomers.map((c) => c.locality),
    ];
    const cachedQueries = queryClient.getQueriesData<CustomerPageResult>({
      queryKey: ['customers', 'paged'],
    });
    for (const [, cachedPage] of cachedQueries) {
      if (!cachedPage) continue;
      if (Array.isArray(cachedPage.availableLocalities)) {
        candidates.push(...cachedPage.availableLocalities);
      }
      if (Array.isArray(cachedPage.items)) {
        for (const item of cachedPage.items) {
          candidates.push(item.locality);
        }
      }
    }
    setKnownLocalitiesMap((prev) => mergeKnownLocalities(prev, candidates));
  }, [allCustomers, data?.availableLocalities, queryClient]);

  const [resolvedPhones, setResolvedPhones] = useState<Record<string, string>>({});
  const attemptedPhoneFetchRef = useRef<Set<string>>(new Set());

  useEffect(() => {
    let isCancelled = false;
    const unresolved = allCustomers.filter((c) => {
      if (!c.id || attemptedPhoneFetchRef.current.has(c.id)) return false;
      const existing =
        (c.unmaskedPhone && !c.unmaskedPhone.includes('*') ? c.unmaskedPhone : null) ||
        (c.phone && !c.phone.includes('*') ? c.phone : null) ||
        getCustomerPhone(c.id) ||
        (c.userId ? getCustomerPhone(c.userId) : null) ||
        resolvedPhones[c.id];
      return !existing;
    });

    if (unresolved.length > 0) {
      unresolved.forEach((c) => attemptedPhoneFetchRef.current.add(c.id));
      (async () => {
        const batchSize = 5;
        for (let i = 0; i < unresolved.length; i += batchSize) {
          if (isCancelled) break;
          const chunk = unresolved.slice(i, i + batchSize);
          const results = await Promise.all(
            chunk.map(async (c) => {
              const phone = await fetchCustomerUnmaskedPhone(c.id).catch(() => undefined);
              return { id: c.id, phone };
            })
          );
          if (isCancelled) break;
          setResolvedPhones((prev) => {
            let changed = false;
            const next = { ...prev };
            results.forEach(({ id, phone }) => {
              if (phone && !phone.includes('*') && next[id] !== phone) {
                next[id] = phone;
                changed = true;
              }
            });
            return changed ? next : prev;
          });
        }
      })();
    }

    return () => {
      isCancelled = true;
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [allCustomers]);

  const [bookingCounts, setBookingCounts] = useState<Record<string, CustomerBookingCountState>>({});
  const bookingCountsRef = useRef<Record<string, CustomerBookingCountState>>({});
  bookingCountsRef.current = bookingCounts;
  const inFlightBookingCountsRef = useRef<Set<string>>(new Set());
  const [bookingCountsTrigger, setBookingCountsTrigger] = useState(0);

  useEffect(() => {
    let isMounted = true;
    const preseeded: Record<string, CustomerBookingCountState> = {};
    const unresolved = allCustomers.filter((c) => {
      const state = bookingCountsRef.current[c.id];
      if (state || inFlightBookingCountsRef.current.has(c.id) || !c.id) return false;
      const cachedCount =
        getCustomerBookingCountFromCache(c.id) ??
        (c.userId ? getCustomerBookingCountFromCache(c.userId) : undefined);
      if (cachedCount !== undefined) {
        preseeded[c.id] = { count: cachedCount, isLoading: false, isError: false };
        return false;
      }
      return true;
    });

    if (Object.keys(preseeded).length > 0) {
      setBookingCounts((prev) => ({ ...preseeded, ...prev }));
    }

    if (unresolved.length === 0) return;

    unresolved.forEach((c) => inFlightBookingCountsRef.current.add(c.id));
    setBookingCounts((prev) => {
      const next = { ...prev };
      unresolved.forEach((c) => {
        if (!next[c.id]) {
          next[c.id] = { isLoading: true, isError: false };
        }
      });
      return next;
    });

    (async () => {
      const batchSize = 5;
      for (let i = 0; i < unresolved.length; i += batchSize) {
        if (!isMounted) break;
        const chunk = unresolved.slice(i, i + batchSize);
        const results = await Promise.allSettled(
          chunk.map(async (c) => {
            if (typeof customerRepository.getCustomerBookingCount === 'function') {
              const count = await customerRepository.getCustomerBookingCount(c.id, c.userId);
              return { id: c.id, count };
            }
            const count = await fetchCustomerBookingCount(c.id, c.userId);
            return { id: c.id, count };
          })
        );
        if (!isMounted) break;
        setBookingCounts((prev) => {
          const next = { ...prev };
          results.forEach((res, index) => {
            const customerId = chunk[index].id;
            inFlightBookingCountsRef.current.delete(customerId);
            if (res.status === 'fulfilled') {
              next[customerId] = {
                count: res.value.count,
                isLoading: false,
                isError: false,
              };
            } else {
              next[customerId] = {
                isLoading: false,
                isError: true,
              };
            }
          });
          return next;
        });
      }
    })();

    return () => {
      isMounted = false;
    };
  }, [allCustomers, bookingCountsTrigger]);

  // Client-side filtering and sorting on accumulated records
  const filteredAndSortedCustomers = useMemo(() => {
    let result = [...allCustomers];

    if (searchTerm.trim()) {
      const term = searchTerm.toLowerCase().trim();
      const mobileSearch = extractSearchMobileDigits(term);

      result = result.filter((c) => {
        // Name, ID, locality, address, or email match
        if (
          c.name.toLowerCase().includes(term) ||
          c.id.toLowerCase().includes(term) ||
          (c.userId && c.userId.toLowerCase().includes(term)) ||
          c.locality.toLowerCase().includes(term) ||
          (c.fullAddress && c.fullAddress.toLowerCase().includes(term)) ||
          (c.email && c.email.toLowerCase().includes(term)) ||
          (c.unmaskedEmail && c.unmaskedEmail.toLowerCase().includes(term))
        ) {
          return true;
        }

        // Phone search match: support +91, spaces, hyphens, and exact national digits
        if (mobileSearch && mobileSearch.length >= 2) {
          const phoneCandidates = [
            c.unmaskedPhone,
            c.phone,
            getCustomerPhone(c.id),
            resolvedPhones[c.id],
            c.maskedPhone,
          ].filter(Boolean) as string[];

          for (const rawPhone of phoneCandidates) {
            if (matchesPhoneDigits(rawPhone, mobileSearch)) {
              return true;
            }
          }
        }

        return false;
      });
    }

    if (statusFilter !== 'ALL') {
      result = result.filter((c) => c.status === statusFilter);
    }

    if (localityFilter !== 'ALL') {
      result = result.filter((c) =>
        matchesLocalityFilterValue(c.locality, c.fullAddress, localityFilter)
      );
    }

    result.sort((a, b) => {
      let comparison = 0;
      if (sortField === 'registeredDate') {
        const msA = parseRegisteredTimestamp(a.registeredDate);
        const msB = parseRegisteredTimestamp(b.registeredDate);
        if (!Number.isNaN(msA) && !Number.isNaN(msB)) {
          comparison = msA - msB;
        } else if (!Number.isNaN(msA) || !Number.isNaN(msB)) {
          comparison = Number.isNaN(msA) ? -1 : 1;
        } else {
          return 0;
        }
      } else if (sortField === 'name') {
        comparison = a.name.localeCompare(b.name);
      } else if (sortField === 'id') {
        comparison = a.id.localeCompare(b.id);
      } else if (sortField === 'totalBookings') {
        const countA = bookingCounts[a.id]?.count ?? a.totalBookings ?? 0;
        const countB = bookingCounts[b.id]?.count ?? b.totalBookings ?? 0;
        comparison = countA - countB;
      }
      return sortOrder === 'asc' ? comparison : -comparison;
    });

    return result;
  }, [allCustomers, resolvedPhones, bookingCounts, searchTerm, statusFilter, localityFilter, sortField, sortOrder]);

  const currentLimit = data?.limit || pageSize;
  const totalCount = data?.total ?? filteredAndSortedCustomers.length;
  const totalPages = Math.max(1, Math.ceil(totalCount / currentLimit));
  const startItem = totalCount === 0 || filteredAndSortedCustomers.length === 0 ? 0 : (page - 1) * currentLimit + 1;
  const endItem =
    totalCount === 0 || filteredAndSortedCustomers.length === 0
      ? 0
      : Math.min((page - 1) * currentLimit + filteredAndSortedCustomers.length, totalCount);

  // Viewport-anchored horizontal scrollbar positioning & bidirectional synchronization
  useEffect(() => {
    const tableEl = tableContainerRef.current;
    if (!tableEl) return;

    const updatePosition = () => {
      const rect = tableEl.getBoundingClientRect();
      const winH = window.innerHeight;
      const isOverflowing = tableEl.scrollWidth > tableEl.clientWidth + 1;
      const isVisible = isOverflowing && rect.top < winH && rect.bottom > 40;

      if (!isVisible) {
        setScrollbarStyle((prev) => (prev.display === 'none' ? prev : { display: 'none' }));
        return;
      }

      const bottomOffset = Math.max(0, winH - rect.bottom);

      setScrollbarStyle({
        position: 'fixed',
        left: `${rect.left}px`,
        width: `${rect.width}px`,
        bottom: `${bottomOffset}px`,
        zIndex: 35,
        display: 'block',
      });
      setTableScrollWidth(tableEl.scrollWidth);

      if (viewportScrollbarRef.current && Math.abs(viewportScrollbarRef.current.scrollLeft - tableEl.scrollLeft) > 1) {
        viewportScrollbarRef.current.scrollLeft = tableEl.scrollLeft;
      }
    };

    updatePosition();

    // ResizeObserver tracks table layout changes, window resize, and sidebar expand/collapse
    const ro = typeof window !== 'undefined' && typeof window.ResizeObserver !== 'undefined'
      ? new window.ResizeObserver(updatePosition)
      : null;
    if (ro) ro.observe(tableEl);

    const mainEl = document.querySelector('.app-main-viewport');
    if (mainEl) mainEl.addEventListener('scroll', updatePosition, { passive: true });
    window.addEventListener('scroll', updatePosition, { passive: true });
    window.addEventListener('resize', updatePosition);

    return () => {
      ro?.disconnect();
      if (mainEl) mainEl.removeEventListener('scroll', updatePosition);
      window.removeEventListener('scroll', updatePosition);
      window.removeEventListener('resize', updatePosition);
    };
  }, [filteredAndSortedCustomers.length, isLoading]);

  // Synchronize horizontal scroll on the table container
  const handleScroll = (e: React.UIEvent<HTMLDivElement>) => {
    const { scrollLeft } = e.currentTarget;

    // Synchronize to viewport-anchored horizontal scrollbar
    if (viewportScrollbarRef.current && Math.abs(viewportScrollbarRef.current.scrollLeft - scrollLeft) > 1) {
      if (!isSyncingScrollRef.current) {
        isSyncingScrollRef.current = true;
        viewportScrollbarRef.current.scrollLeft = scrollLeft;
        isSyncingScrollRef.current = false;
      }
    }
  };

  // Synchronize viewport-anchored horizontal scrollbar to table container
  const handleViewportScroll = (e: React.UIEvent<HTMLDivElement>) => {
    const scrollLeft = e.currentTarget.scrollLeft;
    if (tableContainerRef.current && Math.abs(tableContainerRef.current.scrollLeft - scrollLeft) > 1) {
      if (!isSyncingScrollRef.current) {
        isSyncingScrollRef.current = true;
        tableContainerRef.current.scrollLeft = scrollLeft;
        isSyncingScrollRef.current = false;
      }
    }
  };

  // Auto-dismiss success notification
  useEffect(() => {
    if (!successBanner) return;
    const timer = setTimeout(() => {
      setSuccessBanner(null);
    }, 6000);
    return () => clearTimeout(timer);
  }, [successBanner]);

  const handleOpenSuspendModal = (customer: Customer, e?: React.MouseEvent) => {
    e?.stopPropagation();
    setSelectedCustomer(customer);
    setActionError(null);
    setIsSuspendOpen(true);
  };

  const handleOpenActivateModal = (customer: Customer, e?: React.MouseEvent) => {
    e?.stopPropagation();
    setSelectedCustomer(customer);
    setActionError(null);
    setIsActivateOpen(true);
  };

  const handleCloseSuspendModal = () => {
    if (isActionLoading) return;
    setIsSuspendOpen(false);
    setSelectedCustomer(null);
    setActionError(null);
  };

  const handleCloseActivateModal = () => {
    if (isActionLoading) return;
    setIsActivateOpen(false);
    setSelectedCustomer(null);
    setActionError(null);
  };

  const handleSuspendConfirm = async (remarks?: string) => {
    if (!selectedCustomer) return;
    try {
      setIsActionLoading(true);
      setActionError(null);
      await customerRepository.suspendCustomer(
        selectedCustomer.id,
        remarks || 'Operational account suspension'
      );
      updateCustomerStatusInCache(queryClient, selectedCustomer.id, 'SUSPENDED');
      setSuccessBanner(
        `Customer ${selectedCustomer.name} (${selectedCustomer.id}) has been successfully suspended.`
      );
      setIsSuspendOpen(false);
      setSelectedCustomer(null);
    } catch (err: unknown) {
      const msg = err instanceof Error ? err.message : 'Failed to suspend customer account.';
      setActionError(msg);
    } finally {
      setIsActionLoading(false);
    }
  };

  const handleActivateConfirm = async () => {
    if (!selectedCustomer) return;
    try {
      setIsActionLoading(true);
      setActionError(null);
      await customerRepository.reactivateCustomer(selectedCustomer.id);
      updateCustomerStatusInCache(queryClient, selectedCustomer.id, 'ACTIVE');
      setSuccessBanner(
        `Customer ${selectedCustomer.name} (${selectedCustomer.id}) has been successfully unsuspended.`
      );
      setIsActivateOpen(false);
      setSelectedCustomer(null);
    } catch (err: unknown) {
      const msg = err instanceof Error ? err.message : 'Failed to unsuspend customer account.';
      setActionError(msg);
    } finally {
      setIsActionLoading(false);
    }
  };

  const localityOptionsMap = useMemo(() => {
    const byKey = new Map<string, string>(knownLocalitiesMap);
    (data?.availableLocalities || []).forEach((loc) => addCanonicalLocality(byKey, loc));
    allCustomers.forEach((c) => addCanonicalLocality(byKey, c.locality));
    if (localityFilter !== 'ALL') {
      addCanonicalLocality(byKey, localityFilter);
    }
    return byKey;
  }, [knownLocalitiesMap, data?.availableLocalities, allCustomers, localityFilter]);

  const localities = useMemo(() => {
    return ['ALL', ...Array.from(localityOptionsMap.values())];
  }, [localityOptionsMap]);

  const selectedLocalityValue = useMemo(
    () => resolveLocalityFilterValue(localityFilter, localityOptionsMap),
    [localityFilter, localityOptionsMap]
  );

  if (!canView) {
    return <NoAccessView moduleName="Customer Accounts & Households" requiredPermission={PERMISSIONS.CUSTOMER_VIEW} />;
  }

  if (isError && allCustomers.length === 0 && !searchTerm) {
    return (
      <div style={{ display: 'flex', flexDirection: 'column', gap: 'var(--space-4)' }}>
        <div>
          <h1 style={{ fontSize: 'var(--font-size-3xl)', fontWeight: 700, color: 'var(--color-navy)' }}>
            Customer Accounts & Households
          </h1>
          <p style={{ fontSize: 'var(--font-size-sm)', color: 'var(--color-text-secondary)', marginTop: 'var(--space-1)' }}>
            Directory of registered households, booking history, address profiles, and privacy compliance.
          </p>
        </div>
        <div
          role="alert"
          data-testid="customers-error-state"
          style={{
            display: 'flex',
            flexDirection: 'column',
            alignItems: 'center',
            gap: 'var(--space-3)',
            padding: 'var(--space-8)',
            backgroundColor: 'var(--color-status-danger-bg)',
            border: '1px solid var(--color-status-danger-border)',
            borderRadius: 'var(--radius-lg)',
            textAlign: 'center',
          }}
        >
          <AlertTriangle size={32} color="var(--color-status-danger-text)" aria-hidden="true" />
          <div style={{ fontSize: 'var(--font-size-base)', fontWeight: 700, color: 'var(--color-status-danger-text)' }}>
            Failed to load customer accounts
          </div>
          <p style={{ color: 'var(--color-status-danger-text)', margin: 0, fontSize: 'var(--font-size-sm)' }}>
            {error instanceof Error && error.message
              ? error.message
              : 'An unexpected error occurred while loading customer profiles. Please try again.'}
          </p>
          <button
            type="button"
            disabled={isFetching}
            onClick={() => void refetch()}
            style={{
              padding: '8px 18px',
              backgroundColor: 'var(--color-primary)',
              color: '#fff',
              borderRadius: 'var(--radius-md)',
              border: 'none',
              fontWeight: 600,
              cursor: isFetching ? 'not-allowed' : 'pointer',
              opacity: isFetching ? 0.7 : 1,
              display: 'inline-flex',
              alignItems: 'center',
              gap: '6px',
            }}
          >
            {isFetching && <Loader2 size={14} className="animate-spin" aria-hidden="true" />}
            <span>{isFetching ? 'Retrying...' : 'Retry'}</span>
          </button>
        </div>
      </div>
    );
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
      <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center' }}>
        <div>
          <h1 style={{ fontSize: 'var(--font-size-3xl)', fontWeight: 700, color: 'var(--color-navy)' }}>
            Customer Accounts & Households
          </h1>
          <p style={{ fontSize: 'var(--font-size-sm)', color: 'var(--color-text-secondary)', marginTop: 'var(--space-1)' }}>
            Directory of registered households, booking history, address profiles, and privacy compliance.
          </p>
        </div>
        <button
          type="button"
          onClick={async () => {
            inFlightBookingCountsRef.current.clear();
            attemptedPhoneFetchRef.current.clear();
            clearCustomerBookingCountCache();
            clearCustomerDetailAddressCache();
            bookingCountsRef.current = {};
            setBookingCounts({});
            setBookingCountsTrigger((prev) => prev + 1);
            setSuccessBanner(null);
            const result = await refetch();
            if (!result.isError) {
              setSuccessBanner('Customer directory refreshed successfully with latest records.');
              setTimeout(() => setSuccessBanner(null), 3000);
            }
          }}
          disabled={isFetching}
          aria-label="Refresh"
          style={{
            display: 'flex',
            alignItems: 'center',
            gap: 'var(--space-2)',
            padding: '6px 12px',
            borderRadius: 'var(--radius-md)',
            backgroundColor: 'var(--color-bg-surface)',
            color: 'var(--color-text-primary)',
            fontSize: 'var(--font-size-xs)',
            fontWeight: 600,
            border: '1px solid var(--color-border)',
            cursor: isFetching ? 'not-allowed' : 'pointer',
            boxShadow: 'var(--shadow-sm)',
            opacity: isFetching ? 0.7 : 1,
          }}
        >
          <RefreshCw size={13} color="var(--color-primary)" className={isFetching ? 'animate-spin' : ''} />
          <span>{isFetching ? 'Refreshing...' : 'Refresh'}</span>
        </button>
      </div>

      {/* Persistent Error Banner when refetch/pagination fails while stale rows exist */}
      {isError && (
        <div
          role="alert"
          data-testid="customers-error-banner"
          style={{
            display: 'flex',
            alignItems: 'center',
            justifyContent: 'space-between',
            gap: 'var(--space-3)',
            flexWrap: 'wrap',
            padding: 'var(--space-3) var(--space-4)',
            backgroundColor: 'var(--color-status-danger-bg)',
            border: '1px solid var(--color-status-danger-border)',
            borderRadius: 'var(--radius-md)',
            color: 'var(--color-status-danger-text)',
            fontSize: 'var(--font-size-sm)',
            fontWeight: 500,
          }}
        >
          <div style={{ display: 'flex', alignItems: 'center', gap: 'var(--space-2)' }}>
            <AlertTriangle size={16} aria-hidden="true" />
            <span>
              {error instanceof Error && error.message
                ? `Failed to load customer accounts: ${error.message}`
                : 'Failed to load customer accounts. Please try again.'}
            </span>
          </div>
          <button
            type="button"
            disabled={isFetching}
            onClick={() => void refetch()}
            style={{
              padding: '5px 12px',
              backgroundColor: 'var(--color-primary)',
              color: '#fff',
              borderRadius: 'var(--radius-sm)',
              border: 'none',
              fontSize: 'var(--font-size-xs)',
              fontWeight: 600,
              cursor: isFetching ? 'not-allowed' : 'pointer',
            }}
          >
            {isFetching ? 'Retrying...' : 'Retry'}
          </button>
        </div>
      )}

      {/* Non-intrusive loading feedback during delayed refreshes / pagination / re-fetches */}
      {isFetching && Boolean(data) && (
        <div
          role="status"
          aria-live="polite"
          aria-busy="true"
          data-testid="customers-loading-indicator"
          style={{
            display: 'flex',
            alignItems: 'center',
            gap: 'var(--space-2)',
            padding: 'var(--space-2) var(--space-3)',
            backgroundColor: 'var(--color-primary-subtle)',
            border: '1px solid var(--color-border)',
            borderRadius: 'var(--radius-md)',
            color: 'var(--color-navy)',
            fontSize: 'var(--font-size-xs)',
            fontWeight: 600,
          }}
        >
          <Loader2
            size={14}
            aria-hidden="true"
            style={{ animation: 'spin 1s linear infinite', color: 'var(--color-primary)', flexShrink: 0 }}
          />
          <span>Loading customer records...</span>
        </div>
      )}

      {/* Success Notification Banner */}
      {successBanner && (
        <div
          role="status"
          aria-live="polite"
          data-testid="customer-action-success-banner"
          style={{
            display: 'flex',
            alignItems: 'center',
            justifyContent: 'space-between',
            padding: 'var(--space-3) var(--space-4)',
            backgroundColor: 'var(--color-status-success-bg, #f0fdf4)',
            border: '1px solid var(--color-status-success-border, #bbf7d0)',
            borderRadius: 'var(--radius-md)',
            color: 'var(--color-status-success-text, #166534)',
            fontSize: 'var(--font-size-sm)',
            fontWeight: 500,
          }}
        >
          <div style={{ display: 'flex', alignItems: 'center', gap: 'var(--space-2)' }}>
            <CheckCircle size={18} style={{ color: 'var(--color-status-success-text, #166534)', flexShrink: 0 }} />
            <span>{successBanner}</span>
          </div>
          <button
            type="button"
            onClick={() => setSuccessBanner(null)}
            aria-label="Dismiss success message"
            style={{
              background: 'none',
              border: 'none',
              cursor: 'pointer',
              color: 'var(--color-status-success-text, #166534)',
              padding: '2px',
              display: 'flex',
              alignItems: 'center',
            }}
          >
            <X size={16} />
          </button>
        </div>
      )}

      {/* Filter and Search Bar */}
      <div
        style={{
          display: 'flex',
          flexWrap: 'wrap',
          gap: '12px',
          alignItems: 'center',
          backgroundColor: 'var(--color-bg-surface, #ffffff)',
          padding: '16px',
          borderRadius: 'var(--radius-lg, 12px)',
          border: '1px solid var(--color-border, #e2e8f0)',
          boxShadow: 'var(--shadow-sm, 0 1px 2px 0 rgba(0, 0, 0, 0.05))',
        }}
      >
        {/* Search */}
        <SearchInput
          value={searchTerm}
          onChange={(val) => {
            setSearchTerm(val);
            setPage(1);
          }}
          placeholder="Search by customer name, ID, mobile number, or locality..."
          ariaLabel="Search customers"
          containerStyle={{ flex: '1 1 280px', minWidth: 'min(100%, 240px)' }}
        />

        {/* Status Filter */}
        <CustomSelect
          value={statusFilter}
          onChange={(val) => {
            const nextVal = val as 'ALL' | 'ACTIVE' | 'SUSPENDED';
            setStatusFilter(nextVal);
            setPage(1);
            setSearchParams((prev) => {
              const next = new window.URLSearchParams(prev);
              if (nextVal !== 'ALL') {
                next.set('status', nextVal);
              } else {
                next.delete('status');
              }
              return next;
            }, { replace: true });
          }}
          options={[
            { value: 'ALL', label: 'Status: All' },
            { value: 'ACTIVE', label: 'Active' },
            { value: 'SUSPENDED', label: 'Suspended' },
          ]}
          ariaLabel="Filter by account status"
          minWidth="140px"
        />

        {/* Locality Filter */}
        <CustomSelect
          value={selectedLocalityValue}
          onChange={(val) => {
            setLocalityFilter(val);
            setPage(1);
            setSearchParams((prev) => {
              const next = new window.URLSearchParams(prev);
              if (val !== 'ALL') {
                next.set('locality', val);
              } else {
                next.delete('locality');
              }
              return next;
            }, { replace: true });
          }}
          options={localities.map((loc) => ({
            value: loc,
            label: loc === 'ALL' ? 'Locality: All Clusters' : loc,
          }))}
          ariaLabel="Filter by cluster locality"
          minWidth="160px"
        />

        {/* Sort Field */}
        <CustomSelect
          value={`${sortField}-${sortOrder}`}
          onChange={(val) => {
            const [field, order] = val.split('-') as [CustomerSortField, 'asc' | 'desc'];
            setSortField(field);
            setSortOrder(order);
          }}
          options={[
            { value: 'registeredDate-desc', label: 'Sort: Latest Registered' },
            { value: 'registeredDate-asc', label: 'Sort: Oldest Registered' },
            { value: 'name-asc', label: 'Sort: Name (A-Z)' },
            { value: 'name-desc', label: 'Sort: Name (Z-A)' },
            { value: 'totalBookings-desc', label: 'Sort: Most Bookings' },
            { value: 'id-asc', label: 'Sort: Customer ID' },
          ]}
          ariaLabel="Sort customer records"
          minWidth="190px"
        />
      </div>

      {/* Customer Directory Table with Natural Page Scroll and Dedicated Horizontal Scrollbar */}
      <div
        data-testid="customer-table-scroll-container"
        className="table-responsive-container customer-table-scroll"
        ref={tableContainerRef}
        onScroll={handleScroll}
        style={{
          backgroundColor: 'var(--color-bg-surface)',
          borderRadius: 'var(--radius-lg)',
          boxShadow: 'var(--shadow-sm)',
          border: '1px solid var(--color-border-subtle)',
          overflowX: isMobile ? 'visible' : 'auto',
          position: 'relative',
          width: '100%',
          maxWidth: '100%',
        }}
        aria-busy={isFetching}
      >
        {isMobile ? (
          isLoading && !data ? (
            <div style={{ textAlign: 'center', padding: 'var(--space-8)' }}>
              <LoadingSpinner message="Loading customer directory..." />
            </div>
          ) : isError ? (
            <div
              role="alert"
              style={{
                textAlign: 'center',
                padding: 'var(--space-8)',
                color: 'var(--color-status-danger-text)',
                display: 'flex',
                flexDirection: 'column',
                alignItems: 'center',
                gap: 'var(--space-2)',
              }}
            >
              <span>{error instanceof Error ? error.message : 'Failed to load customer records.'}</span>
              <button
                type="button"
                disabled={isFetching}
                onClick={() => void refetch()}
                style={{
                  padding: '6px 14px',
                  backgroundColor: 'var(--color-primary)',
                  color: '#fff',
                  borderRadius: 'var(--radius-md)',
                  fontSize: 'var(--font-size-xs)',
                  fontWeight: 600,
                  cursor: isFetching ? 'not-allowed' : 'pointer',
                  border: 'none',
                }}
              >
                {isFetching ? 'Retrying...' : 'Retry'}
              </button>
            </div>
          ) : filteredAndSortedCustomers.length === 0 ? (
            <div style={{ textAlign: 'center', padding: 'var(--space-8)', color: 'var(--color-text-muted)' }}>
              No customer accounts match your search and filter criteria.
            </div>
          ) : (
            <div className="mobile-record-list" data-testid="customers-mobile-cards">
              {filteredAndSortedCustomers.map((customer: Customer) => {
                const rawCustomerMobile =
                  (customer.unmaskedPhone && !customer.unmaskedPhone.includes('*') ? customer.unmaskedPhone : null) ||
                  (customer.phone && !customer.phone.includes('*') ? customer.phone : null) ||
                  (customer.mobile && !customer.mobile.includes('*') ? customer.mobile : null) ||
                  getCustomerPhone(customer.id) ||
                  (customer.userId ? getCustomerPhone(customer.userId) : null) ||
                  resolvedPhones[customer.id] ||
                  (customer.maskedPhone && !customer.maskedPhone.includes('*') ? customer.maskedPhone : null) ||
                  '';
                const displayCustomerMobile = rawCustomerMobile || customer.maskedPhone || '';
                const bookingState = bookingCounts[customer.id];
                const bookingsLabel = bookingState?.isError ? '—' : bookingState?.isLoading ? '...' : String(bookingState?.count ?? customer.totalBookings ?? 0);
                return (
                  <div
                    key={customer.id}
                    role={canView ? 'button' : undefined}
                    tabIndex={canView ? 0 : undefined}
                    aria-label={canView ? `View profile for ${customer.name} (${customer.id})` : undefined}
                    className="mobile-record-card"
                    onClick={() => canView && handleOpenDetailModal(customer.id)}
                    onKeyDown={(e) => {
                      if (!canView) return;
                      if (e.key === 'Enter' || e.key === ' ') {
                        e.preventDefault();
                        handleOpenDetailModal(customer.id);
                      }
                    }}
                    style={{ cursor: canView ? 'pointer' : 'default' }}
                  >
                    <div className="mobile-record-card-header">
                      <div style={{ minWidth: 0, flex: 1 }}>
                        <div style={{ fontWeight: 700, color: 'var(--color-text-primary)', fontSize: 'var(--font-size-sm)' }}>
                          {customer.name}
                        </div>
                        <div style={{ fontSize: '11px', fontFamily: 'monospace', color: 'var(--color-accent)', marginTop: '2px', overflowWrap: 'anywhere' }}>
                          {formatShortCustomerId(customer.id)} • Reg: {formatRegistrationDateIST(customer.registeredDate)}
                        </div>
                      </div>
                      <StatusBadge status={customer.status} />
                    </div>

                    <div className="mobile-record-meta-grid">
                      <div>
                        <div className="mobile-record-label">Contact</div>
                        <div className="mobile-record-value" style={{ fontFamily: 'monospace' }}>
                          {displayCustomerMobile ? (
                            <MaskedPhoneText
                              phone={customer.maskedPhone || displayCustomerMobile}
                              unmaskedPhone={rawCustomerMobile || undefined}
                              entityId={customer.id}
                              entityType="customer"
                              testId={`customer-mobile-card-${customer.id}`}
                              textStyle={{ fontFamily: 'monospace' }}
                            />
                          ) : (
                            '—'
                          )}
                        </div>
                      </div>
                      <div>
                        <div className="mobile-record-label">Cluster Locality</div>
                        <div className="mobile-record-value">{customer.locality || '—'}</div>
                      </div>
                      <div>
                        <div className="mobile-record-label">Bookings</div>
                        <div className="mobile-record-value">{bookingsLabel}</div>
                      </div>
                    </div>

                    <div className="mobile-record-actions" onClick={(e) => e.stopPropagation()}>
                      {canView && (
                        <button
                          type="button"
                          data-testid="customer-view-profile-btn"
                          onClick={(e) => {
                            e.stopPropagation();
                            handleOpenDetailModal(customer.id);
                          }}
                          aria-label={`View profile for ${customer.name}`}
                          style={{
                            padding: '6px 12px',
                            borderRadius: 'var(--radius-sm)',
                            border: '1px solid var(--color-border)',
                            backgroundColor: 'var(--color-surface)',
                            color: 'var(--color-text-primary)',
                            fontSize: 'var(--font-size-xs, 12px)',
                            fontWeight: 600,
                            cursor: 'pointer',
                            display: 'inline-flex',
                            alignItems: 'center',
                            gap: '4px',
                            minHeight: '34px',
                          }}
                        >
                          <Eye size={12} />
                          <span>View Profile</span>
                        </button>
                      )}
                      <PermissionGate permission={PERMISSIONS.CUSTOMERS_MANAGE_STATUS}>
                        {customer.status === 'ACTIVE' ? (
                          <button
                            type="button"
                            onClick={(e) => handleOpenSuspendModal(customer, e)}
                            disabled={isActionLoading}
                            aria-label={`Suspend customer ${customer.name}`}
                            style={{
                              padding: '6px 12px',
                              borderRadius: 'var(--radius-sm)',
                              border: '1px solid var(--color-status-danger-text)',
                              backgroundColor: 'var(--color-status-danger-bg)',
                              color: 'var(--color-status-danger-text)',
                              fontSize: 'var(--font-size-xs)',
                              fontWeight: 600,
                              cursor: isActionLoading ? 'not-allowed' : 'pointer',
                              display: 'inline-flex',
                              alignItems: 'center',
                              gap: '4px',
                              minHeight: '34px',
                            }}
                          >
                            <Ban size={13} />
                            <span>Suspend</span>
                          </button>
                        ) : (
                          <button
                            type="button"
                            onClick={(e) => handleOpenActivateModal(customer, e)}
                            disabled={isActionLoading}
                            aria-label={`Unsuspend customer ${customer.name}`}
                            style={{
                              padding: '6px 12px',
                              borderRadius: 'var(--radius-sm)',
                              border: '1px solid var(--color-status-success-text)',
                              backgroundColor: 'var(--color-status-success-bg)',
                              color: 'var(--color-status-success-text)',
                              fontSize: 'var(--font-size-xs)',
                              fontWeight: 600,
                              cursor: isActionLoading ? 'not-allowed' : 'pointer',
                              display: 'inline-flex',
                              alignItems: 'center',
                              gap: '4px',
                              minHeight: '34px',
                            }}
                          >
                            <CheckCircle size={13} />
                            <span>Unsuspend</span>
                          </button>
                        )}
                      </PermissionGate>
                    </div>
                  </div>
                );
              })}
            </div>
          )
        ) : (
          <table
            style={{
              width: '100%',
              minWidth: '680px',
              borderCollapse: 'separate',
              borderSpacing: 0,
              textAlign: 'left',
              fontSize: 'var(--font-size-xs)',
            }}
          >
            <thead
              style={{
                position: 'sticky',
                top: 0,
                zIndex: 10,
                backgroundColor: 'var(--color-bg-subtle)',
                borderBottom: '1px solid var(--color-border-subtle)',
                boxShadow: '0 1px 2px rgba(0, 0, 0, 0.05)',
              }}
            >
              <tr>
                <th
                  style={{
                    backgroundColor: 'var(--color-bg-subtle)',
                    padding: '10px 12px',
                    fontSize: '11px',
                    fontWeight: 700,
                    color: 'var(--color-text-muted)',
                    textTransform: 'uppercase',
                    whiteSpace: 'nowrap',
                    width: '110px',
                  }}
                >
                  Customer ID
                </th>
                <th style={{ position: 'sticky', top: 0, backgroundColor: 'var(--color-bg-subtle)', padding: '10px 12px', fontSize: '11px', fontWeight: 700, color: 'var(--color-text-muted)', textTransform: 'uppercase', whiteSpace: 'nowrap' }}>
                  Customer Name
                </th>
                <th style={{ position: 'sticky', top: 0, backgroundColor: 'var(--color-bg-subtle)', padding: '10px 12px', fontSize: '11px', fontWeight: 700, color: 'var(--color-text-muted)', textTransform: 'uppercase', whiteSpace: 'nowrap' }}>
                  Contact
                </th>
                <th style={{ position: 'sticky', top: 0, backgroundColor: 'var(--color-bg-subtle)', padding: '10px 12px', fontSize: '11px', fontWeight: 700, color: 'var(--color-text-muted)', textTransform: 'uppercase', whiteSpace: 'nowrap' }}>
                  Cluster Locality
                </th>
                <th style={{ position: 'sticky', top: 0, backgroundColor: 'var(--color-bg-subtle)', padding: '10px 12px', fontSize: '11px', fontWeight: 700, color: 'var(--color-text-muted)', textTransform: 'uppercase', whiteSpace: 'nowrap' }}>
                  Account Status
                </th>
                <th style={{ position: 'sticky', top: 0, backgroundColor: 'var(--color-bg-subtle)', padding: '10px 12px', fontSize: '11px', fontWeight: 700, color: 'var(--color-text-muted)', textTransform: 'uppercase', textAlign: 'center', whiteSpace: 'nowrap' }}>
                  Bookings
                </th>
                <th style={{ position: 'sticky', top: 0, backgroundColor: 'var(--color-bg-subtle)', padding: '10px 12px', fontSize: '11px', fontWeight: 700, color: 'var(--color-text-muted)', textTransform: 'uppercase', textAlign: 'right', whiteSpace: 'nowrap', width: '1%' }}>
                  Actions
                </th>
              </tr>
            </thead>
            <tbody>
              {isLoading && !data ? (
                <tr>
                  <td colSpan={7} style={{ textAlign: 'center', padding: 'var(--space-8)' }}>
                    <LoadingSpinner message="Loading customer directory..." />
                  </td>
                </tr>
              ) : isError ? (
                <tr>
                  <td colSpan={7} style={{ textAlign: 'center', padding: 'var(--space-8)', color: 'var(--color-status-danger-text)' }}>
                    <div
                      role="alert"
                      style={{ display: 'flex', flexDirection: 'column', alignItems: 'center', gap: 'var(--space-2)' }}
                    >
                      <span>{error instanceof Error ? error.message : 'Failed to load customer records.'}</span>
                      <div style={{ display: 'flex', gap: 'var(--space-2)' }}>
                        <button
                          type="button"
                          disabled={isFetching}
                          onClick={() => void refetch()}
                          style={{
                            padding: '6px 14px',
                            backgroundColor: 'var(--color-primary)',
                            color: '#fff',
                            borderRadius: 'var(--radius-md)',
                            fontSize: 'var(--font-size-xs)',
                            fontWeight: 600,
                            cursor: isFetching ? 'not-allowed' : 'pointer',
                            border: 'none',
                          }}
                        >
                          {isFetching ? 'Retrying...' : 'Retry'}
                        </button>
                        {searchTerm && (
                          <button
                            type="button"
                            onClick={() => {
                              setSearchTerm('');
                              setSearchParams((prev) => {
                                const next = new window.URLSearchParams(prev);
                                next.delete('search');
                                return next;
                              }, { replace: true });
                              refetch();
                            }}
                            style={{
                              padding: '6px 14px',
                              backgroundColor: 'var(--color-bg-surface)',
                              color: 'var(--color-text-primary)',
                              borderRadius: 'var(--radius-md)',
                              fontSize: 'var(--font-size-xs)',
                              fontWeight: 600,
                              cursor: 'pointer',
                              border: '1px solid var(--color-border)',
                            }}
                          >
                            Clear Search & Reload
                          </button>
                        )}
                      </div>
                    </div>
                  </td>
                </tr>
              ) : filteredAndSortedCustomers.length === 0 ? (
                <tr>
                  <td colSpan={7} style={{ textAlign: 'center', padding: 'var(--space-8)', color: 'var(--color-text-muted)' }}>
                    No customer accounts match your search and filter criteria.
                  </td>
                </tr>
              ) : (
                filteredAndSortedCustomers.map((customer: Customer) => (
                  <tr
                    key={customer.id}
                    className="table-data-row"
                    style={{
                      borderBottom: '1px solid var(--color-border-subtle)',
                    }}
                  >
                    <td
                      style={{
                        padding: '8px 12px',
                        fontWeight: 700,
                        color: 'var(--color-accent)',
                        fontFamily: 'monospace',
                        whiteSpace: 'nowrap',
                        maxWidth: '160px',
                      }}
                      title={`Full Customer ID: ${customer.id}`}
                    >
                      <span
                        data-testid="customer-short-id"
                        data-full-id={customer.id}
                        style={{
                          display: 'inline-block',
                          maxWidth: '140px',
                          overflow: 'hidden',
                          textOverflow: 'ellipsis',
                          verticalAlign: 'middle',
                        }}
                      >
                        {formatShortCustomerId(customer.id)}
                      </span>
                    </td>
                    <td style={{ padding: '8px 12px' }}>
                      <div style={{ fontWeight: 600, color: 'var(--color-text-primary)', whiteSpace: 'nowrap' }}>{customer.name}</div>
                      <div style={{ fontSize: '11px', color: 'var(--color-text-muted)', whiteSpace: 'nowrap' }}>Registered: {formatRegistrationDateIST(customer.registeredDate)}</div>
                    </td>
                    <td style={{ padding: '8px 12px', whiteSpace: 'nowrap' }}>
                      {(() => {
                        const rawCustomerMobile =
                          (customer.unmaskedPhone && !customer.unmaskedPhone.includes('*') ? customer.unmaskedPhone : null) ||
                          (customer.phone && !customer.phone.includes('*') ? customer.phone : null) ||
                          (customer.mobile && !customer.mobile.includes('*') ? customer.mobile : null) ||
                          getCustomerPhone(customer.id) ||
                          (customer.userId ? getCustomerPhone(customer.userId) : null) ||
                          resolvedPhones[customer.id] ||
                          (customer.maskedPhone && !customer.maskedPhone.includes('*') ? customer.maskedPhone : null) ||
                          '';
                        const displayCustomerMobile = rawCustomerMobile || customer.maskedPhone || '';
                        return displayCustomerMobile ? (
                          <MaskedPhoneText
                            phone={customer.maskedPhone || displayCustomerMobile}
                            unmaskedPhone={rawCustomerMobile || undefined}
                            entityId={customer.id}
                            entityType="customer"
                            testId="customer-mobile-text"
                            textStyle={{
                              color: 'var(--color-text-secondary, #475569)',
                              fontFamily: 'monospace',
                              fontSize: 'var(--font-size-xs, 12px)',
                              letterSpacing: '0.02em',
                            }}
                          />
                        ) : (
                          <span style={{ color: 'var(--color-text-muted)', fontSize: 'var(--font-size-xs, 12px)' }}>—</span>
                        );
                      })()}
                    </td>
                    <td style={{ padding: '8px 12px', color: 'var(--color-text-secondary)', whiteSpace: 'nowrap' }}>
                      {customer.locality}
                    </td>
                    <td style={{ padding: '8px 12px', whiteSpace: 'nowrap' }}>
                      <StatusBadge status={customer.status} />
                    </td>
                    <td style={{ padding: '8px 12px', color: 'var(--color-text-primary)', fontWeight: 600, textAlign: 'center', whiteSpace: 'nowrap' }}>
                      {(() => {
                        const bookingState = bookingCounts[customer.id];
                        if (bookingState?.isError) {
                          return (
                            <span
                              data-testid={`customer-booking-count-error-${customer.id}`}
                              title="Failed to load booking count from server"
                              style={{
                                color: 'var(--color-status-danger-text, #ef4444)',
                                fontSize: 'var(--font-size-xs, 12px)',
                                fontWeight: 600,
                              }}
                            >
                              —
                            </span>
                          );
                        }
                        if (bookingState?.isLoading || (!bookingState && customer.totalBookings === undefined)) {
                          return (
                            <span
                              data-testid={`customer-booking-count-loading-${customer.id}`}
                              aria-label="Loading booking count"
                              style={{
                                color: 'var(--color-text-muted, #94a3b8)',
                                fontSize: 'var(--font-size-xs, 12px)',
                              }}
                            >
                              ...
                            </span>
                          );
                        }
                        const count = bookingState?.count ?? customer.totalBookings ?? 0;
                        return (
                          <span
                            data-testid={`customer-booking-count-${customer.id}`}
                            style={{
                              fontVariantNumeric: 'tabular-nums',
                            }}
                          >
                            {count}
                          </span>
                        );
                      })()}
                    </td>
                    <td style={{ padding: '8px 12px', textAlign: 'right', whiteSpace: 'nowrap', width: '1%' }}>
                      <div
                        style={{ display: 'inline-flex', alignItems: 'center', gap: '6px', justifyContent: 'flex-end', whiteSpace: 'nowrap' }}
                        onClick={(e) => e.stopPropagation()}
                      >
                        {canView && (
                          <button
                            type="button"
                            data-testid="customer-view-profile-btn"
                            onClick={(e) => {
                              e.stopPropagation();
                              handleOpenDetailModal(customer.id);
                            }}
                            aria-label={`View profile for ${customer.name}`}
                            style={{
                              padding: '4px 8px',
                              borderRadius: 'var(--radius-sm)',
                              border: '1px solid var(--color-border)',
                              backgroundColor: 'var(--color-surface)',
                              color: 'var(--color-text-primary)',
                              fontSize: 'var(--font-size-xs, 12px)',
                              fontWeight: 600,
                              cursor: 'pointer',
                              display: 'inline-flex',
                              alignItems: 'center',
                              gap: '4px',
                              whiteSpace: 'nowrap',
                            }}
                          >
                            <Eye size={12} />
                            <span>View Profile</span>
                          </button>
                        )}

                        <PermissionGate permission={PERMISSIONS.CUSTOMERS_MANAGE_STATUS}>
                          {customer.status === 'ACTIVE' ? (
                            <button
                              onClick={(e) => handleOpenSuspendModal(customer, e)}
                              disabled={isActionLoading}
                              aria-label={`Suspend customer ${customer.name}`}
                              style={{
                                padding: '4px 8px',
                                borderRadius: 'var(--radius-sm)',
                                border: '1px solid var(--color-status-danger-text)',
                                backgroundColor: 'var(--color-status-danger-bg)',
                                color: 'var(--color-status-danger-text)',
                                fontSize: 'var(--font-size-xs)',
                                fontWeight: 600,
                                cursor: isActionLoading ? 'not-allowed' : 'pointer',
                                opacity: isActionLoading ? 0.6 : 1,
                                display: 'inline-flex',
                                alignItems: 'center',
                                gap: '4px',
                                whiteSpace: 'nowrap',
                              }}
                            >
                              <Ban size={13} />
                              <span>Suspend</span>
                            </button>
                          ) : (
                            <button
                              onClick={(e) => handleOpenActivateModal(customer, e)}
                              disabled={isActionLoading}
                              aria-label={`Unsuspend customer ${customer.name}`}
                              style={{
                                padding: '4px 8px',
                                borderRadius: 'var(--radius-sm)',
                                border: '1px solid var(--color-status-success-text)',
                                backgroundColor: 'var(--color-status-success-bg)',
                                color: 'var(--color-status-success-text)',
                                fontSize: 'var(--font-size-xs)',
                                fontWeight: 600,
                                cursor: isActionLoading ? 'not-allowed' : 'pointer',
                                opacity: isActionLoading ? 0.6 : 1,
                                display: 'inline-flex',
                                alignItems: 'center',
                                gap: '4px',
                                whiteSpace: 'nowrap',
                              }}
                            >
                              <CheckCircle size={13} />
                              <span>Unsuspend</span>
                            </button>
                          )}
                        </PermissionGate>
                      </div>
                    </td>
                  </tr>
                ))
              )}
            </tbody>
          </table>
        )}

        {/* Page-based Pagination Controls */}
        {totalCount > 0 && (
          <div
            data-testid="customers-pagination"
            style={{
              display: 'flex',
              justifyContent: 'space-between',
              alignItems: 'center',
              flexWrap: 'wrap',
              gap: 'var(--space-2)',
              padding: 'var(--space-3) var(--space-4)',
              borderTop: '1px solid var(--color-border-subtle)',
              backgroundColor: 'var(--color-bg-subtle)',
              fontSize: 'var(--font-size-xs)',
              color: 'var(--color-text-secondary)',
            }}
          >
            <span>
              Showing {startItem} to {endItem} of {totalCount} customers
            </span>
            <div style={{ display: 'flex', alignItems: 'center', gap: 'var(--space-2)' }}>
              <button
                type="button"
                onClick={() => setPage((p) => Math.max(1, p - 1))}
                disabled={page <= 1 || isFetching}
                aria-label="Previous page"
                style={{
                  display: 'inline-flex',
                  alignItems: 'center',
                  gap: '4px',
                  padding: '5px 10px',
                  borderRadius: 'var(--radius-sm)',
                  border: '1px solid var(--color-border)',
                  backgroundColor: page <= 1 || isFetching ? 'var(--color-bg-disabled)' : 'var(--color-bg-surface)',
                  color: page <= 1 || isFetching ? 'var(--color-text-disabled)' : 'var(--color-text-primary)',
                  fontSize: 'var(--font-size-xs)',
                  fontWeight: 600,
                  cursor: page <= 1 || isFetching ? 'not-allowed' : 'pointer',
                }}
              >
                <ChevronLeft size={14} />
                <span>Previous</span>
              </button>
              <span style={{ fontWeight: 600, color: 'var(--color-navy)', minWidth: '80px', textAlign: 'center' }}>
                Page {page} of {totalPages}
              </span>
              <button
                type="button"
                onClick={() => setPage((p) => p + 1)}
                disabled={(page >= totalPages && !data?.hasMore) || isFetching}
                aria-label="Next page"
                style={{
                  display: 'inline-flex',
                  alignItems: 'center',
                  gap: '4px',
                  padding: '5px 10px',
                  borderRadius: 'var(--radius-sm)',
                  border: '1px solid var(--color-border)',
                  backgroundColor: (page >= totalPages && !data?.hasMore) || isFetching ? 'var(--color-bg-disabled)' : 'var(--color-bg-surface)',
                  color: (page >= totalPages && !data?.hasMore) || isFetching ? 'var(--color-text-disabled)' : 'var(--color-text-primary)',
                  fontSize: 'var(--font-size-xs)',
                  fontWeight: 600,
                  cursor: (page >= totalPages && !data?.hasMore) || isFetching ? 'not-allowed' : 'pointer',
                }}
              >
                <span>Next</span>
                <ChevronRight size={14} />
              </button>
            </div>
          </div>
        )}
      </div>

      {/* Viewport-anchored horizontal scrollbar permanently accessible while table is in view */}
      <div
        data-testid="customer-viewport-scrollbar"
        className="customer-viewport-scrollbar"
        ref={viewportScrollbarRef}
        onScroll={handleViewportScroll}
        tabIndex={-1}
        aria-hidden="true"
        style={scrollbarStyle}
      >
        <div style={{ width: `${tableScrollWidth || 1060}px`, height: '1px' }} />
      </div>

      {/* Customer Detail Modal */}
      {detailModalId && (
        <CustomerDetailModal
          customerId={detailModalId}
          onClose={handleCloseDetailModal}
        />
      )}

      {/* Suspend Confirmation Dialog */}
      <ConfirmDialog
        isOpen={isSuspendOpen}
        title="Suspend Customer Account"
        description={`Are you sure you want to suspend customer ${selectedCustomer?.name || ''} (${selectedCustomer?.id || ''})? Suspended customers cannot log in and will be blocked from accessing protected customer features.`}
        confirmLabel="Confirm"
        isDestructive={true}
        requireRemarks={true}
        remarksPlaceholder="Enter mandatory operational reason for customer suspension (max 500 characters)..."
        errorMessage={actionError}
        isLoading={isActionLoading}
        onConfirm={handleSuspendConfirm}
        onCancel={handleCloseSuspendModal}
      />

      {/* Unsuspend Confirmation Dialog */}
      <ConfirmDialog
        isOpen={isActivateOpen}
        title="Unsuspend Customer Account"
        description={`Are you sure you want to unsuspend customer ${selectedCustomer?.name || ''} (${selectedCustomer?.id || ''})? This will restore their ability to log in and use permitted customer features.`}
        confirmLabel="Unsuspend"
        isDestructive={false}
        requireRemarks={false}
        errorMessage={actionError}
        isLoading={isActionLoading}
        onConfirm={handleActivateConfirm}
        onCancel={handleCloseActivateModal}
      />
    </div>
  );
};

export default CustomersListPage;
