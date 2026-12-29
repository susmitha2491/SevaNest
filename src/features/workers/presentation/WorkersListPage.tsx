/* global HTMLDivElement, Node */
import React, { useState, useMemo, useEffect, useRef } from 'react';
import { useNavigate, useLocation, useSearchParams } from 'react-router-dom';
import { useQuery, keepPreviousData } from '@tanstack/react-query';
import {
  RefreshCw,
  Clock,
  CheckCircle2,
  ExternalLink,
  Eye,
  AlertTriangle,
  AlertCircle,
  ArrowUpDown,
  Check,
  ChevronLeft,
  ChevronRight,
} from 'lucide-react';
import { workerRepository, filterWorkersByVerificationStatus, workerMatchesCategory, skillMatchesCategory } from '../data/workerRepository';
import { Worker, WorkerFilterCriteria } from '../domain/types';
import { deriveWorkerDisplayState } from '../../verification/domain/statusDerivation';
import { LoadingSpinner } from '../../../shared/components/LoadingSpinner/LoadingSpinner';
import { NoAccessView } from '../../../shared/components/NoAccessView/NoAccessView';
import { useAuthStore } from '../../../core/auth/authStore';
import { PERMISSIONS, hasPermission } from '../../../core/rbac/permissions';
import { WorkerDetailModal } from './WorkerDetailModal';
import { useDebounce } from '../../../shared/hooks/useDebounce';
import { CustomSelect } from '../../../components/common/CustomSelect';
import { SearchInput } from '../../../components/common/SearchInput';
import { WorkerAvatar } from '../../../shared/components/WorkerAvatar';
import { getWorkerPhone, fetchWorkerUnmaskedPhone, clearPhoneDirectoryLookupCache } from '../../../core/utils/phoneDirectory';
import { MaskedPhoneText } from '../../../shared/components/MaskedPhoneText';
import { formatExperienceShort } from '../../../shared/formatters/experience';
import { useIsMobile } from '../../../shared/hooks/useIsMobile';
import { parsePositivePageParam, setPageQueryParam } from '../../../shared/utils/paginationUrl';


type VerificationFilterValue = 'ALL' | 'VERIFIED' | 'PENDING' | 'IN_REVIEW' | 'REJECTED' | 'RECHECK_DUE';
type WorkerSortOption = 'recently_added' | 'name_asc';

const WORKER_TABS: Array<{ key: VerificationFilterValue; label: string }> = [
  { key: 'ALL', label: 'All Workers' },
  { key: 'VERIFIED', label: 'Active' },
  { key: 'PENDING', label: 'Pending Verification' },
  { key: 'IN_REVIEW', label: 'In Review' },
  { key: 'REJECTED', label: 'Rejected / Corrections' },
  { key: 'RECHECK_DUE', label: 'Re-check Due' },
];

function getPrimarySkillDisplay(
  worker: Worker,
  selectedCategory?: string
): { primarySkill: string; extraCount: number; matchedSecondaryFrom?: string } {
  const fromCategories = Array.isArray(worker.categories)
    ? worker.categories.map((c) => String(c).trim()).filter(Boolean)
    : [];
  const fromCategoryStr =
    typeof worker.category === 'string'
      ? worker.category.split(',').map((c) => c.trim()).filter(Boolean)
      : [];
  const explicitPrimary =
    typeof worker.category === 'string' && !worker.category.includes(',')
      ? worker.category.trim()
      : '';

  const seen = new Set<string>();
  const uniqueSkills: string[] = [];
  for (const raw of [
    ...(explicitPrimary ? [explicitPrimary] : []),
    ...(fromCategories.length > 0 ? fromCategories : fromCategoryStr),
  ]) {
    const key = raw.toLowerCase();
    if (!seen.has(key)) {
      seen.add(key);
      uniqueSkills.push(raw);
    }
  }

  const originalPrimary = uniqueSkills[0] || 'Domestic Worker';
  let orderedSkills = uniqueSkills;
  let matchedSecondaryFrom: string | undefined;

  if (selectedCategory && selectedCategory !== 'ALL' && uniqueSkills.length > 0) {
    const matchIdx = uniqueSkills.findIndex((s) => skillMatchesCategory(s, selectedCategory));
    if (matchIdx > 0) {
      matchedSecondaryFrom = originalPrimary;
      orderedSkills = [
        uniqueSkills[matchIdx],
        ...uniqueSkills.slice(0, matchIdx),
        ...uniqueSkills.slice(matchIdx + 1),
      ];
    }
  }

  const primarySkill = orderedSkills[0] || 'Domestic Worker';
  const extraCount = orderedSkills.length > 1 ? orderedSkills.length - 1 : 0;
  return { primarySkill, extraCount, matchedSecondaryFrom };
}

function getVerificationBadgeSpec(worker: Worker) {
  const display = deriveWorkerDisplayState({ worker });
  if (display.canonicalStatus === 'REJECTED') {
    return {
      key: 'REJECTED' as const,
      label: 'Rejected',
      bg: 'var(--color-status-danger-bg)',
      border: 'var(--color-status-danger-border)',
      color: 'var(--color-status-danger-text)',
      testId: 'verification-badge-rejected',
      Icon: AlertTriangle,
    };
  }
  if (display.canonicalStatus === 'ACTION_REQUIRED') {
    return {
      key: 'ACTION_REQUIRED' as const,
      label: 'Corrections Required',
      bg: 'var(--color-status-warning-bg)',
      border: 'var(--color-status-warning-border)',
      color: 'var(--color-status-warning-text)',
      Icon: AlertTriangle,
    };
  }
  if (display.canonicalStatus === 'RECHECK_DUE') {
    return {
      key: 'RECHECK_DUE' as const,
      label: 'Re-check Due',
      bg: 'var(--color-status-warning-bg)',
      border: 'var(--color-status-warning-border)',
      color: 'var(--color-status-warning-text)',
      Icon: RefreshCw,
    };
  }
  if (display.canonicalStatus === 'APPROVED') {
    return {
      key: 'VERIFIED' as const,
      label: 'Verified',
      bg: 'var(--color-status-success-bg)',
      border: 'var(--color-status-success-border)',
      color: 'var(--color-status-success-text)',
      Icon: CheckCircle2,
    };
  }
  if (display.canonicalStatus === 'IN_REVIEW') {
    return {
      key: 'IN_REVIEW' as const,
      label: 'In Review',
      bg: 'var(--color-status-info-bg)',
      border: 'var(--color-status-info-border)',
      color: 'var(--color-status-info-text)',
      Icon: Clock,
    };
  }
  if (display.canonicalStatus === 'UNSUBMITTED') {
    return {
      key: 'UNSUBMITTED' as const,
      label: 'Not Submitted',
      bg: 'var(--color-bg-subtle)',
      border: 'var(--color-border-subtle)',
      color: 'var(--color-text-secondary)',
      Icon: AlertCircle,
    };
  }
  return {
    key: 'PENDING' as const,
    label: 'Pending',
    bg: 'var(--color-status-warning-bg)',
    border: 'var(--color-status-warning-border)',
    color: 'var(--color-status-warning-text)',
    Icon: AlertCircle,
  };
}

export const WorkersListPage: React.FC = () => {
  const isMobile = useIsMobile(767);
  const navigate = useNavigate();
  const location = useLocation();
  const [searchParams, setSearchParams] = useSearchParams();
  const user = useAuthStore((s) => s.user);
  const canView = hasPermission(user?.permissions, PERMISSIONS.WORKER_VIEW);
  const canAccessVerification = hasPermission(user?.permissions, PERMISSIONS.VERIFICATION_REVIEW);
  const isFromDashboard = Boolean(location.state?.fromDashboard || searchParams.get('from') === 'dashboard');
  const [searchTerm, setSearchTerm] = useState(() => searchParams.get('search') || '');
  const debouncedSearchTerm = useDebounce(searchTerm, 400);
  const lastSyncedSearchRef = useRef<string>(searchTerm);
  const [categoryFilter, setCategoryFilter] = useState(() => searchParams.get('category') || 'ALL');
  const lastUrlCatRef = useRef<string | null>(searchParams.get('category'));
  const [verificationFilter, setVerificationFilter] = useState<VerificationFilterValue>(
    () => (searchParams.get('verificationStatus') as VerificationFilterValue) || 'ALL'
  );
  const lastUrlVerifRef = useRef<string | null>(searchParams.get('verificationStatus'));
  const [sortOption, setSortOption] = useState<WorkerSortOption>('recently_added');
  const [isSortMenuOpen, setIsSortMenuOpen] = useState(false);
  const [page, setPage] = useState<number>(() => parsePositivePageParam(searchParams.get('page')));
  const lastUrlPageRef = useRef<number>(page);
  const prevUrlPageRef = useRef<number>(page);
  const prevResetDepsRef = useRef<string>(`${debouncedSearchTerm}|${categoryFilter}|${verificationFilter}|${sortOption}`);

  const [detailModalId, setDetailModalId] = useState<string | null>(
    () => searchParams.get('workerId') || searchParams.get('applicationId') || null
  );
  const lastSyncedWorkerIdRef = useRef<string | null>(
    searchParams.get('workerId') || searchParams.get('applicationId')
  );
  const [refreshToast, setRefreshToast] = useState(false);

  const tableContainerRef = useRef<HTMLDivElement>(null);
  const sortMenuRef = useRef<HTMLDivElement>(null);

  useEffect(() => {
    if (!isSortMenuOpen) return;
    const handleOutside = (e: { target: unknown }) => {
      if (sortMenuRef.current && !sortMenuRef.current.contains(e.target as Node)) {
        setIsSortMenuOpen(false);
      }
    };
    const handleEsc = (e: { key: string }) => {
      if (e.key === 'Escape') setIsSortMenuOpen(false);
    };
    document.addEventListener('mousedown', handleOutside);
    document.addEventListener('keydown', handleEsc);
    return () => {
      document.removeEventListener('mousedown', handleOutside);
      document.removeEventListener('keydown', handleEsc);
    };
  }, [isSortMenuOpen]);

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

  useEffect(() => {
    const wid = searchParams.get('workerId') || searchParams.get('applicationId');
    if (wid !== lastSyncedWorkerIdRef.current) {
      lastSyncedWorkerIdRef.current = wid;
      setDetailModalId(wid);
    }
    const q = searchParams.get('search') || '';
    if (q !== lastSyncedSearchRef.current) {
      lastSyncedSearchRef.current = q;
      setSearchTerm(q);
    }
    const verif = searchParams.get('verificationStatus');
    if (verif !== lastUrlVerifRef.current) {
      lastUrlVerifRef.current = verif;
      setVerificationFilter((verif as VerificationFilterValue) || 'ALL');
    }
    const cat = searchParams.get('category');
    if (cat !== lastUrlCatRef.current) {
      lastUrlCatRef.current = cat;
      setCategoryFilter(cat || 'ALL');
    }
  }, [searchParams]);

  // Reset to page 1 only when search, filters, or sorting actually change (not on initial mount)
  useEffect(() => {
    const nextDeps = `${debouncedSearchTerm}|${categoryFilter}|${verificationFilter}|${sortOption}`;
    if (prevResetDepsRef.current === nextDeps) return;
    prevResetDepsRef.current = nextDeps;
    setPage(1);
    if (tableContainerRef.current) {
      try {
        tableContainerRef.current.scrollTop = 0;
      } catch {
        // Ignore read-only scrollTop properties in test environments
      }
    }
  }, [debouncedSearchTerm, categoryFilter, verificationFilter, sortOption]);

  // Sync page state -> URL ?page= (preserving existing filters/search)
  useEffect(() => {
    const urlPage = parsePositivePageParam(searchParams.get('page'));
    if (page !== lastUrlPageRef.current) {
      lastUrlPageRef.current = page;
      if (urlPage !== page) {
        setSearchParams((prev) => setPageQueryParam(prev, page), { replace: true });
      }
    }
  }, [page, searchParams, setSearchParams]);

  // Sync external URL ?page= changes (e.g. Back/Forward navigation) -> state
  // Only reacts when the URL's ?page= value actually changed from the prior render,
  // preventing stale in-flight searchParams from bouncing a filter/tab page reset back to page 2+.
  useEffect(() => {
    const urlPage = parsePositivePageParam(searchParams.get('page'));
    if (urlPage !== prevUrlPageRef.current) {
      prevUrlPageRef.current = urlPage;
      if (urlPage !== lastUrlPageRef.current) {
        lastUrlPageRef.current = urlPage;
        setPage(urlPage);
      }
    }
  }, [searchParams]);

  useEffect(() => {
    if (tableContainerRef.current) {
      try {
        tableContainerRef.current.scrollTop = 0;
      } catch {
        // Ignore read-only scrollTop properties in test environments
      }
    }
  }, [page]);

  const handleVerificationFilterChange = (nextVal: VerificationFilterValue) => {
    lastUrlPageRef.current = 1;
    setPage(1);
    setVerificationFilter(nextVal);
    lastUrlVerifRef.current = nextVal !== 'ALL' ? nextVal : null;
    setSearchParams((prev) => {
      const next = setPageQueryParam(prev, 1);
      if (nextVal !== 'ALL') {
        next.set('verificationStatus', nextVal);
      } else {
        next.delete('verificationStatus');
      }
      return next;
    }, { replace: true });
  };

  const handleResetFilters = () => {
    lastUrlPageRef.current = 1;
    setPage(1);
    setSearchTerm('');
    lastSyncedSearchRef.current = '';
    setCategoryFilter('ALL');
    lastUrlCatRef.current = null;
    setVerificationFilter('ALL');
    lastUrlVerifRef.current = null;
    setSearchParams((prev) => {
      const next = setPageQueryParam(prev, 1);
      next.delete('search');
      next.delete('category');
      next.delete('verificationStatus');
      return next;
    }, { replace: true });
  };

  const hasActiveFilters = Boolean(searchTerm.trim() || categoryFilter !== 'ALL' || verificationFilter !== 'ALL');

  const handleOpenDetailModal = (id: string) => {
    lastSyncedWorkerIdRef.current = id;
    setDetailModalId(id);
    setSearchParams((prev) => {
      const next = new window.URLSearchParams(prev);
      next.set('workerId', id);
      next.delete('applicationId');
      return next;
    }, { replace: true });
  };

  const handleCloseDetailModal = () => {
    const closingWid = searchParams.get('workerId') || searchParams.get('applicationId');
    if (closingWid) {
      lastSyncedWorkerIdRef.current = closingWid;
    }
    setDetailModalId(null);
    setSearchParams((prev) => {
      if (!prev.has('workerId') && !prev.has('applicationId')) return prev;
      const next = new window.URLSearchParams(prev);
      next.delete('workerId');
      next.delete('applicationId');
      return next;
    }, { replace: true });
  };

  const pageSize = 10;

  // Server-backed paginated query using documented worker-list pagination contract
  const {
    data,
    isLoading,
    isError,
    error,
    refetch,
    isFetching,
  } = useQuery({
    queryKey: [
      'workers',
      'paged',
      page,
      pageSize,
      debouncedSearchTerm,
      categoryFilter,
      verificationFilter,
    ],
    queryFn: async () => {
      let verifiedParam: boolean | undefined = undefined;
      if (verificationFilter === 'VERIFIED') {
        verifiedParam = true;
      } else if (verificationFilter === 'PENDING') {
        verifiedParam = false;
      }

      const criteria: WorkerFilterCriteria = {
        searchTerm: debouncedSearchTerm.trim().replace(/^#/, ''),
        category: categoryFilter !== 'ALL' ? categoryFilter : undefined,
        verificationStatus: verificationFilter,
        verified: verifiedParam,
      };

      if (typeof workerRepository.getWorkersPage === 'function') {
        const pageRes = await workerRepository.getWorkersPage(criteria, page, pageSize);
        if (verificationFilter !== 'ALL' && pageRes && Array.isArray(pageRes.items)) {
          const filteredItems = filterWorkersByVerificationStatus(
            pageRes.items.filter((w) => w.applicationStatus !== 'DRAFT' && w.onboardingStatus !== 'DRAFT'),
            verificationFilter
          );
          if (
            filteredItems.length < pageRes.items.length &&
            pageRes.items.length < pageRes.total &&
            typeof workerRepository.getWorkers === 'function'
          ) {
            // Reconcile when underlying repository returned an unfiltered server page slice
            const allMatching = filterWorkersByVerificationStatus(
              (await workerRepository.getWorkers(criteria)).filter(
                (w) => w.applicationStatus !== 'DRAFT' && w.onboardingStatus !== 'DRAFT'
              ),
              verificationFilter
            );
            const total = allMatching.length;
            const totalPagesForAll = Math.max(1, Math.ceil(total / pageSize));
            const safePage = Math.min(page, totalPagesForAll);
            const start = (safePage - 1) * pageSize;
            return {
              items: allMatching.slice(start, start + pageSize),
              total,
              page: safePage,
              limit: pageSize,
              hasMore: start + pageSize < total,
            };
          }
        }
        return pageRes;
      }
      const all = await workerRepository.getWorkers(criteria);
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
    placeholderData: keepPreviousData,
    enabled: canView,
    retry: false,
  });

  // Deduplicate worker records in current page using genuine worker ID
  const allWorkers = useMemo(() => {
    if (!data?.items) return [];
    const seen = new Set<string>();
    const list: Worker[] = [];
    for (const worker of data.items) {
      if (worker.id && !seen.has(worker.id)) {
        seen.add(worker.id);
        list.push(worker);
      }
    }
    return list;
  }, [data?.items]);

  // Sort and filter accumulated infinite-scroll records preserving complete server-side search results
  const filteredAndSortedWorkers = useMemo(() => {
    // Incomplete draft registrations must never be displayed as onboarded workers
    let result = allWorkers.filter((w) => w.applicationStatus !== 'DRAFT' && w.onboardingStatus !== 'DRAFT');

    if (categoryFilter !== 'ALL') {
      result = result.filter((w) => workerMatchesCategory(w, categoryFilter));
    }

    if (verificationFilter !== 'ALL') {
      result = filterWorkersByVerificationStatus(result, verificationFilter);
    }

    result.sort((a, b) => {
      if (sortOption === 'name_asc') {
        return a.name.localeCompare(b.name, undefined, { sensitivity: 'base' });
      }
      // Recently Added: sort newest-first using backend timestamps (with ID fallback)
      const timeA = Date.parse(a.createdAt || a.registeredAt || '');
      const timeB = Date.parse(b.createdAt || b.registeredAt || '');
      if (Number.isFinite(timeA) && Number.isFinite(timeB) && timeA !== timeB) {
        return timeB - timeA;
      }
      if (Number.isFinite(timeB) && !Number.isFinite(timeA)) return 1;
      if (Number.isFinite(timeA) && !Number.isFinite(timeB)) return -1;
      return b.id.localeCompare(a.id);
    });

    return result;
  }, [allWorkers, categoryFilter, verificationFilter, sortOption]);

  const [resolvedWorkerPhones, setResolvedWorkerPhones] = useState<Record<string, string>>({});
  const attemptedWorkerPhoneRef = useRef<Set<string>>(new Set());

  useEffect(() => {
    let isCancelled = false;
    const unresolved = allWorkers.filter((w) => {
      if (!w.id || attemptedWorkerPhoneRef.current.has(w.id)) return false;
      const existing =
        (w.phone && !w.phone.includes('*') ? w.phone : null) ||
        (w.mobile && !w.mobile.includes('*') ? w.mobile : null) ||
        getWorkerPhone(w.id) ||
        (w.userId ? getWorkerPhone(w.userId) : null) ||
        (w.phoneMasked && !w.phoneMasked.includes('*') ? w.phoneMasked : null) ||
        resolvedWorkerPhones[w.id];
      return !existing;
    });

    if (unresolved.length > 0) {
      unresolved.forEach((w) => attemptedWorkerPhoneRef.current.add(w.id));
      (async () => {
        const batchSize = 5;
        for (let i = 0; i < unresolved.length; i += batchSize) {
          if (isCancelled) break;
          const chunk = unresolved.slice(i, i + batchSize);
          const results = await Promise.all(
            chunk.map(async (w) => {
              const phone = await fetchWorkerUnmaskedPhone(w.id).catch(() => undefined);
              return { id: w.id, phone };
            })
          );
          if (isCancelled) break;
          setResolvedWorkerPhones((prev) => {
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
  }, [allWorkers]);

  const currentLimit = Math.min(data?.limit || pageSize, pageSize);
  const totalCount =
    data?.total !== undefined
      ? !data.hasMore && page === 1 && filteredAndSortedWorkers.length < data.total
        ? filteredAndSortedWorkers.length
        : data.total
      : filteredAndSortedWorkers.length;
  const totalPages = Math.max(1, Math.ceil(totalCount / currentLimit));
  const startItem = totalCount === 0 || filteredAndSortedWorkers.length === 0 ? 0 : (page - 1) * currentLimit + 1;
  const endItem =
    totalCount === 0 || filteredAndSortedWorkers.length === 0
      ? 0
      : Math.min((page - 1) * currentLimit + filteredAndSortedWorkers.length, totalCount);

  useEffect(() => {
    if (!isLoading && !isFetching && totalPages > 0 && page > totalPages) {
      setPage(totalPages);
    }
  }, [isLoading, isFetching, page, totalPages]);

  const categories = useMemo(() => {
    const canonicalCategories = [
      'House Maid',
      'Driver',
      'Cook',
      'Babysitter',
      'Elderly Care Helper',
      'Cleaning Helper',
    ];
    const set = new Set<string>(canonicalCategories);
    allWorkers.forEach((w) => {
      w.categories?.forEach((c) => {
        const trimmed = c?.trim();
        if (trimmed && trimmed !== 'ALL') set.add(trimmed);
      });
      if (w.category && w.category !== 'ALL') {
        w.category.split(',').forEach((part) => {
          const trimmed = part.trim();
          if (trimmed && trimmed !== 'ALL') set.add(trimmed);
        });
      }
    });
    return ['ALL', ...Array.from(set)];
  }, [allWorkers]);

  if (!canView) {
    return <NoAccessView moduleName="Domestic Worker Management" requiredPermission={PERMISSIONS.WORKER_VIEW} />;
  }

  if (isError && !searchTerm) {
    return (
      <div style={{ textAlign: 'center', padding: 'var(--space-8)' }}>
        <p style={{ color: 'var(--color-status-danger-text)', marginBottom: 'var(--space-4)' }}>
          Failed to load domestic worker roster.
        </p>
        <button
          onClick={() => refetch()}
          style={{
            padding: '8px 16px',
            backgroundColor: 'var(--color-primary)',
            color: '#fff',
            borderRadius: 'var(--radius-md)',
            fontWeight: 600,
            cursor: 'pointer',
          }}
        >
          Retry
        </button>
      </div>
    );
  }

  return (
    <div style={{ display: 'flex', flexDirection: 'column', gap: 'var(--space-3)' }}>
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
      <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', flexWrap: 'wrap', gap: 'var(--space-2)' }}>
        <div>
          <h1 style={{ fontSize: 'var(--font-size-2xl)', fontWeight: 700, color: 'var(--color-navy)', lineHeight: 1.25 }}>
            Domestic Worker Roster & Profiles
          </h1>
          <p style={{ fontSize: 'var(--font-size-sm)', color: 'var(--color-text-secondary)', marginTop: '2px' }}>
            Manage worker profiles, skills, and verification status.
          </p>
        </div>
        <button
          type="button"
          onClick={async () => {
            attemptedWorkerPhoneRef.current.clear();
            clearPhoneDirectoryLookupCache();
            await refetch();
            setRefreshToast(true);
            setTimeout(() => setRefreshToast(false), 3000);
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

      {refreshToast && (
        <div
          role="status"
          aria-live="polite"
          style={{
            padding: '8px 14px',
            borderRadius: 'var(--radius-md)',
            backgroundColor: 'var(--color-status-success-bg, #ecfdf5)',
            border: '1px solid var(--color-status-success-border, #a7f3d0)',
            color: 'var(--color-status-success-text, #065f46)',
            fontSize: 'var(--font-size-xs)',
            fontWeight: 600,
            display: 'flex',
            alignItems: 'center',
            gap: '8px',
          }}
        >
          <CheckCircle2 size={14} />
          <span>Worker roster successfully refreshed with latest server data.</span>
        </div>
      )}

      {/* Worker Category Tabs */}
      <div
        role="tablist"
        aria-label="Worker verification filters"
        style={{
          display: 'flex',
          gap: '4px',
          borderBottom: '1px solid var(--color-border-subtle)',
          paddingBottom: '6px',
          overflowX: 'auto',
          flexWrap: 'nowrap',
        }}
      >
        {WORKER_TABS.map((tab) => {
          const isActive = verificationFilter === tab.key;
          return (
            <button
              key={tab.key}
              type="button"
              role="tab"
              aria-selected={isActive}
              onClick={() => handleVerificationFilterChange(tab.key)}
              style={{
                padding: '6px 12px',
                borderRadius: 'var(--radius-md)',
                border: isActive ? '1px solid transparent' : '1px solid transparent',
                backgroundColor: isActive ? 'var(--color-brand-600, var(--color-primary))' : 'transparent',
                color: isActive ? '#ffffff' : 'var(--color-text-secondary)',
                fontWeight: isActive ? 600 : 500,
                fontSize: 'var(--font-size-xs)',
                cursor: 'pointer',
                display: 'inline-flex',
                alignItems: 'center',
                whiteSpace: 'nowrap',
                flexShrink: 0,
                transition: 'background-color 0.15s ease, color 0.15s ease',
              }}
            >
              <span>{tab.label}</span>
            </button>
          );
        })}
      </div>

      {/* Pending Application Review Notice */}
      {verificationFilter === 'PENDING' && (
        <div
          style={{
            padding: '8px 12px',
            backgroundColor: 'var(--color-status-info-bg)',
            border: '1px solid var(--color-status-info-border)',
            borderRadius: 'var(--radius-md)',
            display: 'flex',
            justifyContent: 'space-between',
            alignItems: 'center',
            fontSize: 'var(--font-size-xs)',
            color: 'var(--color-status-info-text)',
            gap: 'var(--space-2)',
            flexWrap: 'wrap',
          }}
        >
          <div style={{ display: 'flex', alignItems: 'center', gap: 'var(--space-2)' }}>
            <Clock size={15} />
            <span>
              Pending verification workers are excluded from booking matches until Verification Executive review completes.
            </span>
          </div>
          {canAccessVerification && (
            <button
              type="button"
              onClick={() => navigate('/verification')}
              style={{
                padding: '4px 10px',
                backgroundColor: 'var(--color-brand-600, var(--color-primary))',
                color: '#ffffff',
                borderRadius: 'var(--radius-sm)',
                border: 'none',
                fontWeight: 600,
                fontSize: '11px',
                cursor: 'pointer',
                display: 'inline-flex',
                alignItems: 'center',
                gap: '4px',
                whiteSpace: 'nowrap',
              }}
            >
              <span>Open Verification Queue</span>
              <ExternalLink size={12} />
            </button>
          )}
        </div>
      )}

      {/* Compact Filter Bar */}
      <div
        style={{
          display: 'flex',
          flexWrap: 'wrap',
          gap: '10px',
          alignItems: 'center',
          backgroundColor: 'var(--color-bg-surface, #ffffff)',
          padding: '10px 12px',
          borderRadius: 'var(--radius-lg, 12px)',
          border: '1px solid var(--color-border, #e2e8f0)',
          boxShadow: 'var(--shadow-sm, 0 1px 2px 0 rgba(0, 0, 0, 0.05))',
        }}
      >
        <SearchInput
          value={searchTerm}
          onChange={(val) => setSearchTerm(val)}
          placeholder="Search by worker name, mobile, or ID..."
          ariaLabel="Search workers"
          containerStyle={{ flex: '1 1 200px', minWidth: 'min(100%, 180px)' }}
        />

        <CustomSelect
          value={categoryFilter}
          onChange={(val) => {
            setCategoryFilter(val);
            lastUrlCatRef.current = val !== 'ALL' ? val : null;
            setSearchParams((prev) => {
              const next = new window.URLSearchParams(prev);
              if (val !== 'ALL') {
                next.set('category', val);
              } else {
                next.delete('category');
              }
              return next;
            }, { replace: true });
          }}
          options={categories.map((cat) => ({
            value: cat,
            label: cat === 'ALL' ? 'Category: All' : cat,
          }))}
          ariaLabel="Filter by skill category"
          minWidth="165px"
        />

        {hasActiveFilters && (
          <button
            type="button"
            data-testid="workers-reset-filters"
            onClick={handleResetFilters}
            style={{
              padding: '7px 12px',
              borderRadius: 'var(--radius-md)',
              border: '1px solid var(--color-border)',
              backgroundColor: 'var(--color-bg-subtle)',
              color: 'var(--color-text-secondary)',
              fontSize: 'var(--font-size-xs)',
              fontWeight: 600,
              cursor: 'pointer',
              whiteSpace: 'nowrap',
            }}
          >
            Reset Filters
          </button>
        )}
      </div>

      {/* Table Section Header + Compact Sort Control */}
      <div
        style={{
          backgroundColor: 'var(--color-bg-surface)',
          borderRadius: 'var(--radius-lg)',
          boxShadow: 'var(--shadow-sm)',
          border: '1px solid var(--color-border-subtle)',
        }}
      >
        <div
          style={{
            display: 'flex',
            justifyContent: 'space-between',
            alignItems: 'center',
            flexWrap: 'wrap',
            gap: '8px',
            padding: '10px 14px',
            borderBottom: '1px solid var(--color-border-subtle)',
            backgroundColor: 'var(--color-bg-surface)',
            borderTopLeftRadius: 'var(--radius-lg)',
            borderTopRightRadius: 'var(--radius-lg)',
          }}
        >
          <div style={{ display: 'flex', alignItems: 'center', gap: '8px', flexWrap: 'wrap' }}>
            <h2 style={{ fontSize: 'var(--font-size-sm)', fontWeight: 700, color: 'var(--color-navy)', margin: 0 }}>
              Worker Directory
            </h2>
            <span
              style={{
                fontSize: '11px',
                fontWeight: 600,
                padding: '1px 8px',
                borderRadius: 'var(--radius-full)',
                backgroundColor: 'var(--color-bg-subtle)',
                color: 'var(--color-text-secondary)',
                border: '1px solid var(--color-border-subtle)',
              }}
            >
              {totalCount > 0 ? `${totalCount} ${totalCount === 1 ? 'worker' : 'workers'}` : '0 workers'}
            </span>

            <div ref={sortMenuRef} style={{ position: 'relative', display: 'inline-flex', alignItems: 'center' }}>
              <button
                type="button"
                onClick={() => setIsSortMenuOpen((prev) => !prev)}
                aria-label="Sort worker roster"
                aria-haspopup="menu"
                aria-expanded={isSortMenuOpen}
                title={`Sort: ${sortOption === 'name_asc' ? 'Name A–Z' : 'Recently Added'}`}
                style={{
                  display: 'inline-flex',
                  alignItems: 'center',
                  gap: '5px',
                  padding: '4px 8px',
                  borderRadius: 'var(--radius-sm)',
                  border: '1px solid var(--color-border-subtle)',
                  backgroundColor: isSortMenuOpen ? 'var(--color-bg-subtle)' : 'var(--color-bg-surface)',
                  color: 'var(--color-text-secondary)',
                  fontSize: '11px',
                  fontWeight: 600,
                  cursor: 'pointer',
                  whiteSpace: 'nowrap',
                }}
              >
                <ArrowUpDown size={12} />
                <span>{sortOption === 'name_asc' ? 'Name A–Z' : 'Recently Added'}</span>
              </button>

              {isSortMenuOpen && (
                <div
                  role="menu"
                  aria-label="Sort options"
                  style={{
                    position: 'absolute',
                    top: 'calc(100% + 4px)',
                    left: 0,
                    minWidth: '150px',
                    backgroundColor: 'var(--color-bg-surface, #ffffff)',
                    border: '1px solid var(--color-border, #e2e8f0)',
                    borderRadius: 'var(--radius-md)',
                    boxShadow: 'var(--shadow-md, 0 4px 12px rgba(0, 0, 0, 0.1))',
                    padding: '4px',
                    zIndex: 30,
                  }}
                >
                  {(
                    [
                      { value: 'recently_added', label: 'Recently Added' },
                      { value: 'name_asc', label: 'Name A–Z' },
                    ] as const
                  ).map((opt) => {
                    const active = sortOption === opt.value;
                    return (
                      <button
                        key={opt.value}
                        type="button"
                        role="menuitemradio"
                        aria-checked={active}
                        onClick={() => {
                          setPage(1);
                          setSortOption(opt.value);
                          setIsSortMenuOpen(false);
                        }}
                        style={{
                          width: '100%',
                          display: 'flex',
                          alignItems: 'center',
                          justifyContent: 'space-between',
                          gap: '8px',
                          padding: '6px 8px',
                          borderRadius: 'var(--radius-sm)',
                          border: 'none',
                          backgroundColor: active ? 'var(--color-brand-50, #f0fdfa)' : 'transparent',
                          color: active ? 'var(--color-primary)' : 'var(--color-text-primary)',
                          fontSize: '12px',
                          fontWeight: active ? 600 : 500,
                          cursor: 'pointer',
                          textAlign: 'left',
                        }}
                      >
                        <span>{opt.label}</span>
                        {active && <Check size={13} />}
                      </button>
                    );
                  })}
                </div>
              )}
            </div>
          </div>
        </div>

        {/* Workers Roster Table with Sticky Header */}
        {isMobile ? (
          isLoading && !data && !isError ? (
            <div style={{ textAlign: 'center', padding: 'var(--space-8)' }}>
              <LoadingSpinner message="Loading domestic worker roster..." />
            </div>
          ) : isError ? (
            <div style={{ textAlign: 'center', padding: 'var(--space-8)', color: 'var(--color-status-danger-text)' }}>
              <div style={{ display: 'flex', flexDirection: 'column', alignItems: 'center', gap: 'var(--space-2)' }}>
                <AlertTriangle size={24} />
                <span style={{ fontWeight: 600, fontSize: 'var(--font-size-sm)' }}>Backend Validation Error</span>
                <span style={{ fontSize: '11px', color: 'var(--color-text-secondary)', maxWidth: '480px' }}>
                  {error instanceof Error ? error.message : 'Validation failed while retrieving workers from the backend.'}
                </span>
              </div>
            </div>
          ) : filteredAndSortedWorkers.length === 0 ? (
            <div style={{ textAlign: 'center', padding: 'var(--space-8)', color: 'var(--color-text-muted)' }}>
              No domestic workers match your search and filter criteria.
            </div>
          ) : (
            <div className="mobile-record-list" data-testid="workers-mobile-cards">
              {filteredAndSortedWorkers.map((worker: Worker) => {
                const rawMobile =
                  (worker.phone && !worker.phone.includes('*') ? worker.phone : null) ||
                  (worker.mobile && !worker.mobile.includes('*') ? worker.mobile : null) ||
                  getWorkerPhone(worker.id) ||
                  (worker.userId ? getWorkerPhone(worker.userId) : null) ||
                  resolvedWorkerPhones[worker.id] ||
                  (worker.phoneMasked && !worker.phoneMasked.includes('*') ? worker.phoneMasked : null) ||
                  '';
                const displayMobile = rawMobile || worker.phoneMasked || '';
                const { primarySkill, extraCount } = getPrimarySkillDisplay(worker, categoryFilter);
                const displayState = deriveWorkerDisplayState({ worker });
                const badge = getVerificationBadgeSpec(worker);
                const BadgeIcon = badge.Icon;
                const isAccountActive = displayState.isAccountActive;
                return (
                  <div
                    key={worker.id}
                    className="mobile-record-card"
                    onClick={() => handleOpenDetailModal(worker.id)}
                    style={{ cursor: 'pointer' }}
                  >
                    <div className="mobile-record-card-header">
                      <div style={{ display: 'flex', alignItems: 'center', gap: '10px', minWidth: 0, flex: 1 }}>
                        <WorkerAvatar
                          workerId={worker.id}
                          name={worker.name}
                          size={34}
                          variant="thumbnail"
                          initialsCount={2}
                          hasProfilePhoto={worker.hasProfilePhoto}
                          initialPhotoUrl={worker.photoUrl}
                          initialPhoto={worker.photo}
                          showLoadingSpinner={false}
                        />
                        <div style={{ minWidth: 0 }}>
                          <div style={{ fontWeight: 700, color: 'var(--color-text-primary)', fontSize: 'var(--font-size-sm)' }}>
                            {worker.name}
                          </div>
                          {displayMobile && (
                            <div style={{ fontSize: '11px', color: 'var(--color-text-secondary)', fontFamily: 'monospace' }}>
                              <MaskedPhoneText
                                phone={worker.phoneMasked || displayMobile}
                                unmaskedPhone={rawMobile || undefined}
                                entityId={worker.id}
                                entityType="worker"
                                testId={`worker-mobile-card-${worker.id}`}
                                textStyle={{ fontFamily: 'monospace', fontSize: '11px', color: 'var(--color-text-secondary)' }}
                              />
                            </div>
                          )}
                        </div>
                      </div>
                      <span
                        data-testid={badge.testId}
                        style={{
                          display: 'inline-flex',
                          alignItems: 'center',
                          gap: '4px',
                          padding: '2px 8px',
                          fontSize: '11px',
                          fontWeight: 600,
                          borderRadius: 'var(--radius-full)',
                          backgroundColor: badge.bg,
                          border: `1px solid ${badge.border}`,
                          color: badge.color,
                        }}
                      >
                        <BadgeIcon size={11} />
                        <span>{badge.label}</span>
                      </span>
                    </div>

                    <div className="mobile-record-meta-grid">
                      <div>
                        <div className="mobile-record-label">Primary Skill</div>
                        <div className="mobile-record-value">
                          {primarySkill}{extraCount > 0 ? ` (+${extraCount})` : ''}
                        </div>
                      </div>
                      <div>
                        <div className="mobile-record-label">Experience</div>
                        <div className="mobile-record-value">{formatExperienceShort(worker)}</div>
                      </div>
                      <div>
                        <div className="mobile-record-label">Account Status</div>
                        <div className="mobile-record-value">{isAccountActive ? 'Active' : 'Inactive'}</div>
                      </div>
                    </div>

                    <div className="mobile-record-actions" onClick={(e) => e.stopPropagation()}>
                      <button
                        type="button"
                        onClick={() => handleOpenDetailModal(worker.id)}
                        aria-label={`View profile for ${worker.name}`}
                        style={{
                          padding: '6px 12px',
                          borderRadius: 'var(--radius-sm)',
                          border: '1px solid var(--color-border-subtle)',
                          backgroundColor: 'var(--color-surface)',
                          color: 'var(--color-primary)',
                          fontSize: 'var(--font-size-xs)',
                          fontWeight: 600,
                          cursor: 'pointer',
                          display: 'inline-flex',
                          alignItems: 'center',
                          gap: '4px',
                          minHeight: '34px',
                        }}
                      >
                        <Eye size={13} />
                        <span>View Profile</span>
                      </button>
                    </div>
                  </div>
                );
              })}
            </div>
          )
        ) : (
        <div
          data-testid="worker-table-scroll-container"
          ref={tableContainerRef}
          className="worker-table-scroll-container"
          style={{
            overflowX: 'auto',
            overflowY: 'auto',
            maxHeight: '620px',
            position: 'relative',
          }}
        >
          <table style={{ width: '100%', minWidth: '680px', borderCollapse: 'collapse', textAlign: 'left', fontSize: 'var(--font-size-xs)' }}>
            <thead
              style={{
                position: 'sticky',
                top: 0,
                zIndex: 10,
                backgroundColor: 'var(--color-bg-subtle)',
                borderBottom: '1px solid var(--color-border-subtle)',
              }}
            >
              <tr>
                <th style={{ position: 'sticky', top: 0, backgroundColor: 'var(--color-bg-subtle)', padding: '10px 14px', fontSize: '11px', fontWeight: 700, color: 'var(--color-text-muted)', textTransform: 'uppercase', letterSpacing: '0.03em', whiteSpace: 'nowrap', width: '26%' }}>
                  Worker
                </th>
                <th style={{ position: 'sticky', top: 0, backgroundColor: 'var(--color-bg-subtle)', padding: '10px 14px', fontSize: '11px', fontWeight: 700, color: 'var(--color-text-muted)', textTransform: 'uppercase', letterSpacing: '0.03em', whiteSpace: 'nowrap', width: '22%' }}>
                  Primary Skill
                </th>
                <th style={{ position: 'sticky', top: 0, backgroundColor: 'var(--color-bg-subtle)', padding: '10px 14px', fontSize: '11px', fontWeight: 700, color: 'var(--color-text-muted)', textTransform: 'uppercase', letterSpacing: '0.03em', whiteSpace: 'nowrap', width: '18%' }}>
                  Verification Status
                </th>
                <th style={{ position: 'sticky', top: 0, backgroundColor: 'var(--color-bg-subtle)', padding: '10px 14px', fontSize: '11px', fontWeight: 700, color: 'var(--color-text-muted)', textTransform: 'uppercase', letterSpacing: '0.03em', whiteSpace: 'nowrap', width: '11%' }}>
                  Experience
                </th>
                <th style={{ position: 'sticky', top: 0, backgroundColor: 'var(--color-bg-subtle)', padding: '10px 14px', fontSize: '11px', fontWeight: 700, color: 'var(--color-text-muted)', textTransform: 'uppercase', letterSpacing: '0.03em', whiteSpace: 'nowrap', width: '13%' }}>
                  Account Status
                </th>
                <th style={{ position: 'sticky', top: 0, backgroundColor: 'var(--color-bg-subtle)', padding: '10px 14px', fontSize: '11px', fontWeight: 700, color: 'var(--color-text-muted)', textTransform: 'uppercase', letterSpacing: '0.03em', textAlign: 'right', whiteSpace: 'nowrap', width: '10%' }}>
                  Actions
                </th>
              </tr>
            </thead>
            <tbody>
              {isLoading && !data && !isError ? (
                <tr>
                  <td colSpan={6} style={{ textAlign: 'center', padding: 'var(--space-8)' }}>
                    <LoadingSpinner message="Loading domestic worker roster..." />
                  </td>
                </tr>
              ) : isError ? (
                <tr>
                  <td colSpan={6} style={{ textAlign: 'center', padding: 'var(--space-8)', color: 'var(--color-status-danger-text)' }}>
                    <div style={{ display: 'flex', flexDirection: 'column', alignItems: 'center', gap: 'var(--space-2)' }}>
                      <AlertTriangle size={24} />
                      <span style={{ fontWeight: 600, fontSize: 'var(--font-size-sm)' }}>Backend Validation Error</span>
                      <span style={{ fontSize: '11px', color: 'var(--color-text-secondary)', maxWidth: '480px' }}>
                        {error instanceof Error ? error.message : 'Validation failed while retrieving workers from the backend.'}
                      </span>
                      <button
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
                          marginTop: 'var(--space-2)',
                          padding: '6px 14px',
                          backgroundColor: 'var(--color-primary)',
                          color: '#ffffff',
                          borderRadius: 'var(--radius-md)',
                          border: 'none',
                          fontSize: '11px',
                          fontWeight: 600,
                          cursor: 'pointer',
                        }}
                      >
                        Clear Search & Reset
                      </button>
                    </div>
                  </td>
                </tr>
              ) : filteredAndSortedWorkers.length === 0 ? (
                <tr>
                  <td colSpan={6} style={{ textAlign: 'center', padding: 'var(--space-8)', color: 'var(--color-text-muted)' }}>
                    No domestic workers match your search and filter criteria.
                  </td>
                </tr>
              ) : (
                filteredAndSortedWorkers.map((worker: Worker) => {
                  const rawMobile =
                    (worker.phone && !worker.phone.includes('*') ? worker.phone : null) ||
                    (worker.mobile && !worker.mobile.includes('*') ? worker.mobile : null) ||
                    getWorkerPhone(worker.id) ||
                    (worker.userId ? getWorkerPhone(worker.userId) : null) ||
                    resolvedWorkerPhones[worker.id] ||
                    (worker.phoneMasked && !worker.phoneMasked.includes('*') ? worker.phoneMasked : null) ||
                    '';
                  const displayMobile = rawMobile || worker.phoneMasked || '';
                  const { primarySkill, extraCount, matchedSecondaryFrom } = getPrimarySkillDisplay(worker, categoryFilter);
                  const displayState = deriveWorkerDisplayState({ worker });
                  const badge = getVerificationBadgeSpec(worker);
                  const BadgeIcon = badge.Icon;
                  const isAccountActive = displayState.isAccountActive;

                  return (
                    <tr
                      key={worker.id}
                      className="worker-directory-row"
                      style={{
                        borderBottom: '1px solid var(--color-border-subtle)',
                        transition: 'background-color 0.15s ease',
                      }}
                    >
                      <td style={{ padding: '10px 14px' }}>
                        <div style={{ display: 'flex', alignItems: 'center', gap: '10px' }}>
                          <WorkerAvatar
                            workerId={worker.id}
                            name={worker.name}
                            size={34}
                            variant="thumbnail"
                            initialsCount={2}
                            hasProfilePhoto={worker.hasProfilePhoto}
                            initialPhotoUrl={worker.photoUrl}
                            initialPhoto={worker.photo}
                            showLoadingSpinner={false}
                          />
                          <div style={{ minWidth: 0 }}>
                            <div style={{ fontWeight: 600, color: 'var(--color-text-primary)', lineHeight: 1.3 }}>
                              {detailModalId === worker.id ? `${worker.name} (Viewing)` : worker.name}
                            </div>
                            {displayMobile && (
                              <MaskedPhoneText
                                phone={worker.phoneMasked || displayMobile}
                                unmaskedPhone={rawMobile || undefined}
                                entityId={worker.id}
                                entityType="worker"
                                testId="worker-mobile-text"
                                textStyle={{
                                  fontSize: '11px',
                                  color: 'var(--color-text-secondary, #475569)',
                                  fontFamily: 'monospace',
                                  letterSpacing: '0.02em',
                                }}
                                style={{ marginTop: '2px' }}
                              />
                            )}
                          </div>
                        </div>
                      </td>
                      <td style={{ padding: '10px 14px', color: 'var(--color-text-secondary)' }}>
                        <div style={{ display: 'inline-flex', alignItems: 'center', gap: '6px', flexWrap: 'wrap' }}>
                          <span style={{ fontWeight: 500, color: 'var(--color-text-primary)' }}>{primarySkill}</span>
                          {extraCount > 0 && (
                            <span
                              style={{
                                fontSize: '10px',
                                fontWeight: 600,
                                padding: '1px 6px',
                                borderRadius: 'var(--radius-full)',
                                backgroundColor: 'var(--color-bg-subtle)',
                                border: '1px solid var(--color-border-subtle)',
                                color: 'var(--color-text-muted)',
                                whiteSpace: 'nowrap',
                              }}
                            >
                              +{extraCount} {extraCount === 1 ? 'skill' : 'skills'}
                            </span>
                          )}
                          {matchedSecondaryFrom && (
                            <span
                              data-testid="matched-secondary-skill-note"
                              style={{
                                fontSize: '10px',
                                color: 'var(--color-text-muted)',
                                whiteSpace: 'nowrap',
                              }}
                            >
                              (Primary: {matchedSecondaryFrom})
                            </span>
                          )}
                        </div>
                      </td>
                      <td style={{ padding: '10px 14px', whiteSpace: 'nowrap' }}>
                        <div style={{ display: 'inline-flex', alignItems: 'center', gap: '6px', flexWrap: 'wrap' }}>
                          <span
                            data-testid={badge.testId}
                            style={{
                              display: 'inline-flex',
                              alignItems: 'center',
                              gap: '4px',
                              padding: '2px 8px',
                              fontSize: '11px',
                              fontWeight: 600,
                              borderRadius: 'var(--radius-full)',
                              backgroundColor: badge.bg,
                              border: `1px solid ${badge.border}`,
                              color: badge.color,
                              whiteSpace: 'nowrap',
                            }}
                          >
                            <BadgeIcon size={11} />
                            <span>{badge.label}</span>
                          </span>
                          {worker.hasPendingDocumentRecheck && badge.key === 'VERIFIED' && (
                            <span
                              data-testid="worker-doc-recheck-pill"
                              title="Individual document re-verification in progress while worker remains Active & Verified"
                              style={{
                                display: 'inline-flex',
                                alignItems: 'center',
                                gap: '3px',
                                padding: '2px 7px',
                                fontSize: '10px',
                                fontWeight: 600,
                                borderRadius: 'var(--radius-full)',
                                backgroundColor: 'var(--color-status-warning-bg, #fffbeb)',
                                border: '1px solid var(--color-status-warning-border, #fde68a)',
                                color: 'var(--color-status-warning-text, #92400e)',
                                whiteSpace: 'nowrap',
                              }}
                            >
                              Doc Re-check
                            </span>
                          )}
                        </div>
                      </td>
                      <td style={{ padding: '10px 14px', color: 'var(--color-text-secondary)', whiteSpace: 'nowrap' }}>
                        {formatExperienceShort(worker)}
                      </td>
                      <td style={{ padding: '10px 14px', whiteSpace: 'nowrap' }}>
                        <span
                          role="status"
                          aria-label={`Account status: ${isAccountActive ? 'Active' : 'Inactive'}`}
                          style={{
                            display: 'inline-flex',
                            alignItems: 'center',
                            padding: '2px 8px',
                            fontSize: '11px',
                            fontWeight: 600,
                            borderRadius: 'var(--radius-full)',
                            backgroundColor: isAccountActive
                              ? 'var(--color-status-success-bg)'
                              : 'var(--color-status-neutral-bg)',
                            border: `1px solid ${isAccountActive
                              ? 'var(--color-status-success-border)'
                              : 'var(--color-status-neutral-border)'
                              }`,
                            color: isAccountActive
                              ? 'var(--color-status-success-text)'
                              : 'var(--color-status-neutral-text)',
                            whiteSpace: 'nowrap',
                          }}
                        >
                          {isAccountActive ? 'Active' : 'Inactive'}
                        </span>
                      </td>
                      <td
                        style={{ padding: '8px 14px', textAlign: 'right', whiteSpace: 'nowrap' }}
                      >
                        <div
                          style={{ display: 'inline-flex', alignItems: 'center', justifyContent: 'flex-end', whiteSpace: 'nowrap' }}
                          onClick={(e) => e.stopPropagation()}
                        >
                          <button
                            type="button"
                            onClick={(e) => {
                              e.stopPropagation();
                              handleOpenDetailModal(worker.id);
                            }}
                            aria-label={`View profile for ${worker.name}`}
                            style={{
                              padding: '5px 10px',
                              borderRadius: 'var(--radius-sm)',
                              border: '1px solid var(--color-border-subtle)',
                              backgroundColor: 'var(--color-surface)',
                              color: 'var(--color-primary)',
                              fontSize: 'var(--font-size-xs)',
                              fontWeight: 600,
                              cursor: 'pointer',
                              display: 'inline-flex',
                              alignItems: 'center',
                              gap: '4px',
                            }}
                          >
                            <Eye size={13} />
                            <span>View Profile</span>
                          </button>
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

        {/* Page-based Pagination Controls (10 records per page) */}
        {totalCount > 0 && (
          <div
            data-testid="workers-pagination"
            style={{
              display: 'flex',
              justifyContent: 'space-between',
              alignItems: 'center',
              flexWrap: 'wrap',
              gap: 'var(--space-2)',
              padding: 'var(--space-3) var(--space-4)',
              borderTop: '1px solid var(--color-border-subtle)',
              backgroundColor: 'var(--color-bg-subtle)',
              borderBottomLeftRadius: 'var(--radius-lg)',
              borderBottomRightRadius: 'var(--radius-lg)',
              fontSize: 'var(--font-size-xs)',
              color: 'var(--color-text-secondary)',
            }}
          >
            <span>
              Showing {startItem}–{endItem} of {totalCount} workers | Page {page} of {totalPages}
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

      {/* Detailed Worker Profile / Operational Dossier Modal (Read-Only KYC in Worker Management) */}
      {detailModalId && (
        <WorkerDetailModal
          workerId={detailModalId}
          onClose={handleCloseDetailModal}
          onStatusChanged={() => refetch()}
          readOnly={true}
        />
      )}
    </div>
  );
};

export default WorkersListPage;
