import React, { useState, useEffect, useRef, useCallback } from 'react';
import { useNavigate, useLocation, useSearchParams } from 'react-router-dom';
import { useQuery, useMutation, useQueryClient } from '@tanstack/react-query';
import {
  ShieldCheck,
  AlertTriangle,
  RefreshCw,
  ChevronLeft,
  ChevronRight,
  UserCheck,
  AlertCircle,
  Clock,
  CheckCircle2,
  ArrowUpDown,
} from 'lucide-react';
import { StatusBadge } from '../../../shared/components/StatusBadge/StatusBadge';
import { LoadingSpinner } from '../../../shared/components/LoadingSpinner/LoadingSpinner';
import { NoAccessView } from '../../../shared/components/NoAccessView/NoAccessView';
import { formatDateTimeIST } from '../../../shared/formatters/dateTime';
import { formatExperienceBadge } from '../../../shared/formatters/experience';
import { VerificationFilterCriteria, VerificationDossier } from '../domain/types';
import { getVerificationProgressStage, getNextActionDescription } from '../domain/verificationWorkflow';
import { verificationRepository, clearWorkerEnrichmentCache } from '../data/verificationRepository';
import { useAuthStore } from '../../../core/auth/authStore';
import { PERMISSIONS, hasPermission } from '../../../core/rbac/permissions';
import { ConcurrencyConflictError, ValidationError } from '../../../core/errors/DomainError';
import { VerificationHistoryPage } from './VerificationHistoryPage';
import { WorkerVerificationReviewModal } from './WorkerVerificationReviewModal';
import { VerificationCheckStatusView } from './VerificationCheckStatusView';
import { VerificationDocumentReviewView } from './VerificationDocumentReviewView';
import { useDebounce } from '../../../shared/hooks/useDebounce';
import { CustomSelect } from '../../../components/common/CustomSelect';
import { SearchInput } from '../../../components/common/SearchInput';
import { WorkerAvatar } from '../../../shared/components/WorkerAvatar';
import { useIsMobile } from '../../../shared/hooks/useIsMobile';
import { parsePositivePageParam, setPageQueryParam } from '../../../shared/utils/paginationUrl';

export interface VerificationQueuePageProps {
  viewMode?: 'all' | 'my-reviews' | 'rechecks' | 'corrections' | 'history';
  defaultStatus?: string;
}

export const VerificationQueuePage: React.FC<VerificationQueuePageProps> = ({
  viewMode: propViewMode,
  defaultStatus: propDefaultStatus,
}) => {
  const navigate = useNavigate();
  const location = useLocation();
  const [searchParams, setSearchParams] = useSearchParams();
  const isMobile = useIsMobile(767);
  const queryClient = useQueryClient();
  const user = useAuthStore((s) => s.user);
  const canDecide = hasPermission(user?.permissions, PERMISSIONS.VERIFICATION_DECIDE);
  const canReview = hasPermission(user?.permissions, PERMISSIONS.VERIFICATION_REVIEW);
  const [refreshFeedback, setRefreshFeedback] = useState<{ type: 'success' | 'error'; message: string } | null>(null);
  const refreshInFlightRef = useRef(false);

  const isDocumentReviewSection = location.pathname.includes('/document-review') || searchParams.get('section') === 'document-review';
  const isCheckStatusSection = location.pathname.includes('/check-status') || searchParams.get('section') === 'check-status';

  const effectiveViewMode: 'all' | 'my-reviews' | 'rechecks' | 'corrections' | 'history' = propViewMode || (
    location.pathname.includes('/my-reviews')
      ? 'my-reviews'
      : location.pathname.includes('/rechecks')
        ? 'rechecks'
        : location.pathname.includes('/corrections')
          ? 'corrections'
          : location.pathname.includes('/history')
            ? 'history'
            : (searchParams.get('tab') as 'all' | 'my-reviews' | 'rechecks' | 'corrections' | 'history') || 'all'
  );

  const rawStatus = searchParams.get('status');
  const normalizedInitialStatus = rawStatus === 'SUBMITTED' ? 'PENDING_REVIEW' : rawStatus;

  const defaultStatusForMode = propDefaultStatus || (
    effectiveViewMode === 'my-reviews'
      ? 'IN_REVIEW'
      : effectiveViewMode === 'rechecks'
        ? 'RECHECK_DUE'
        : effectiveViewMode === 'corrections'
          ? 'CORRECTIONS'
          : 'ALL'
  );

  const initialStatus = normalizedInitialStatus || defaultStatusForMode;

  // Filter & Queue State initialized from URL params / viewMode defaults
  const [searchTerm, setSearchTerm] = useState(() => searchParams.get('search') || '');
  const debouncedSearchTerm = useDebounce(searchTerm, 400);
  const lastSyncedSearchRef = useRef<string>(searchTerm);
  const [selectedStatus, setSelectedStatus] = useState<string>(initialStatus);
  const lastUrlStatusRef = useRef<string | null>(rawStatus);
  const [selectedCategory, setSelectedCategory] = useState<string>(() => searchParams.get('category') || 'ALL');
  const normalizeUrlCheckType = (raw: string | null): string => {
    const trimmed = raw?.trim().toUpperCase();
    return !trimmed || trimmed === 'ALL' ? 'ALL' : trimmed;
  };
  const [selectedCheckType, setSelectedCheckType] = useState<string>(() => normalizeUrlCheckType(searchParams.get('checkType')));
  const lastUrlCheckTypeRef = useRef<string | null>(searchParams.get('checkType'));
  const [currentPage, setCurrentPage] = useState<number>(() => parsePositivePageParam(searchParams.get('page')));
  const prevDebouncedSearchRef = useRef<string>(debouncedSearchTerm);
  const lastUrlPageRef = useRef<number>(currentPage);
  const [sortOrder, setSortOrder] = useState<'desc' | 'asc'>(() => {
    const s = searchParams.get('sortOrder');
    return s === 'asc' ? 'asc' : 'desc';
  });

  // Helper to synchronize URL query parameters with active filters
  const updateUrlParams = useCallback((updates: Record<string, string | number | null | undefined>) => {
    setSearchParams((prev) => {
      const next = new window.URLSearchParams(prev);
      Object.entries(updates).forEach(([k, v]) => {
        const omitAll = k !== 'status' || defaultStatusForMode === 'ALL';
        if (v === null || v === undefined || v === '' || (v === 'ALL' && omitAll)) {
          next.delete(k);
        } else {
          next.set(k, String(v));
        }
      });
      return next;
    }, { replace: true });
  }, [setSearchParams, defaultStatusForMode]);

  // Reset page only when debounced search term actually changes (preserves URL ?page= on mount)
  useEffect(() => {
    if (prevDebouncedSearchRef.current === debouncedSearchTerm) return;
    prevDebouncedSearchRef.current = debouncedSearchTerm;
    setCurrentPage(1);
  }, [debouncedSearchTerm]);

  // Sync external URL ?page= changes (e.g. browser Back/Forward) into state
  useEffect(() => {
    const urlPage = parsePositivePageParam(searchParams.get('page'));
    if (urlPage !== lastUrlPageRef.current) {
      lastUrlPageRef.current = urlPage;
      setCurrentPage(urlPage);
    }
  }, [searchParams]);

  // Sync debounced search to URL without thrashing
  useEffect(() => {
    const trimmed = debouncedSearchTerm.trim();
    if (trimmed !== lastSyncedSearchRef.current) {
      lastSyncedSearchRef.current = trimmed;
      updateUrlParams({ search: trimmed || null, page: 1 });
    }
  }, [debouncedSearchTerm, updateUrlParams]);

  const toggleSortOrder = () => {
    const nextOrder = sortOrder === 'desc' ? 'asc' : 'desc';
    setSortOrder(nextOrder);
    updateUrlParams({ sortOrder: nextOrder === 'desc' ? null : 'asc', page: 1 });
    setCurrentPage(1);
  };

  const hasActiveFilters = Boolean(
    searchTerm.trim() !== '' ||
      selectedCategory !== 'ALL' ||
      selectedCheckType !== 'ALL' ||
      selectedStatus !== defaultStatusForMode
  );

  const handleResetFilters = useCallback(() => {
    setSearchTerm('');
    lastSyncedSearchRef.current = '';
    setSelectedCategory('ALL');
    setSelectedCheckType('ALL');
    setSelectedStatus(defaultStatusForMode);
    setCurrentPage(1);
    updateUrlParams({
      search: null,
      category: null,
      checkType: null,
      status: defaultStatusForMode === 'ALL' ? null : defaultStatusForMode,
      page: 1,
    });
  }, [defaultStatusForMode, updateUrlParams]);

  // Selected Dossier state
  const [selectedDossierId, setSelectedDossierId] = useState<string | null>(
    () => searchParams.get('workerId') || searchParams.get('dossierId') || null
  );
  const lastSyncedDossierIdRef = useRef<string | null>(
    searchParams.get('workerId') || searchParams.get('dossierId')
  );

  // References for modal accessibility & focus restore
  const triggerElementRef = useRef<{ focus: () => void } | null>(null);

  const handleSelectDossier = (workerIdOrDossierId: string | null) => {
    if (workerIdOrDossierId) {
      if (typeof document !== 'undefined' && document.activeElement && 'focus' in document.activeElement) {
        triggerElementRef.current = document.activeElement as { focus: () => void };
      }
      lastSyncedDossierIdRef.current = workerIdOrDossierId;
    } else {
      const closingId = searchParams.get('workerId') || searchParams.get('dossierId');
      lastSyncedDossierIdRef.current = closingId;
    }
    setSelectedDossierId(workerIdOrDossierId);
    updateUrlParams({ workerId: workerIdOrDossierId, dossierId: workerIdOrDossierId });
  };

  const handleCloseModal = useCallback(() => {
    const returnTo = searchParams.get('returnTo');
    const closingId = searchParams.get('workerId') || searchParams.get('dossierId');
    if (closingId) {
      lastSyncedDossierIdRef.current = closingId;
    }
    setSelectedDossierId(null);

    const state = location.state as { fromWorkerProfile?: boolean; returnTo?: string } | null;
    const hasProfileHistory = Boolean(
      state?.fromWorkerProfile ||
      (typeof window !== 'undefined' && (window.history?.state?.usr as { fromWorkerProfile?: boolean } | undefined)?.fromWorkerProfile)
    );

    if (hasProfileHistory) {
      navigate(-1);
      return;
    }

    if (returnTo) {
      navigate(returnTo, { replace: true });
      return;
    }

    setSearchParams((prev) => {
      const next = new window.URLSearchParams(prev);
      next.delete('workerId');
      next.delete('dossierId');
      return next;
    }, { replace: true });
    setTimeout(() => {
      if (triggerElementRef.current && typeof triggerElementRef.current.focus === 'function') {
        triggerElementRef.current.focus();
      }
    }, 0);
  }, [setSearchParams, searchParams, navigate, location.state]);

  // Synchronize state when URL params change externally
  useEffect(() => {
    const urlSearch = searchParams.get('search') || '';
    if (urlSearch !== lastSyncedSearchRef.current) {
      lastSyncedSearchRef.current = urlSearch;
      setSearchTerm(urlSearch);
    }
    const urlWorkerId = searchParams.get('workerId') || searchParams.get('dossierId');
    if (urlWorkerId !== lastSyncedDossierIdRef.current) {
      lastSyncedDossierIdRef.current = urlWorkerId;
      setSelectedDossierId(urlWorkerId);
      if (urlWorkerId !== null) {
        queryClient.invalidateQueries({ queryKey: ['verification', 'queue'] });
        queryClient.invalidateQueries({ queryKey: ['verification', 'dossier', urlWorkerId] });
      }
    }
    const urlSortOrder = searchParams.get('sortOrder');
    if (urlSortOrder === 'asc' && sortOrder !== 'asc') {
      setSortOrder('asc');
    } else if (!urlSortOrder && sortOrder !== 'desc') {
      setSortOrder('desc');
    }
    const urlStatus = searchParams.get('status');
    const normUrlStatus = urlStatus === 'SUBMITTED' ? 'PENDING_REVIEW' : urlStatus;
    if (urlStatus !== lastUrlStatusRef.current) {
      lastUrlStatusRef.current = urlStatus;
      const targetStatus = normUrlStatus || defaultStatusForMode;
      if (targetStatus !== selectedStatus) {
        setSelectedStatus(targetStatus);
        setCurrentPage(1);
      }
    }
    const urlCheckType = searchParams.get('checkType');
    if (urlCheckType !== lastUrlCheckTypeRef.current) {
      lastUrlCheckTypeRef.current = urlCheckType;
      const nextCheckType = normalizeUrlCheckType(urlCheckType);
      if (nextCheckType !== selectedCheckType) {
        setSelectedCheckType(nextCheckType);
        setCurrentPage(1);
      }
    }
  }, [searchParams, sortOrder, selectedStatus, selectedCheckType, defaultStatusForMode, effectiveViewMode, queryClient]);

  // Query verification queue with debounced search and keepPreviousData
  const { data: queueData, isLoading, isFetching, isError, error: queueError, refetch } = useQuery({
    queryKey: ['verification', 'queue', effectiveViewMode, debouncedSearchTerm, selectedStatus, selectedCategory, selectedCheckType, currentPage, sortOrder],
    queryFn: () =>
      verificationRepository.getVerificationQueue({
        assignedTo: (effectiveViewMode === 'my-reviews' && selectedStatus !== 'PENDING_REVIEW') ? 'me' : undefined,
        searchTerm: debouncedSearchTerm,
        status: selectedStatus as VerificationFilterCriteria['status'],
        category: selectedCategory,
        checkType: selectedCheckType !== 'ALL' ? selectedCheckType : undefined,
        page: currentPage,
        pageSize: 10,
        sortBy: 'submissionTime',
        sortOrder,
      }),
    enabled: canReview && effectiveViewMode !== 'history',
    placeholderData: (previousData, previousQuery) => {
      const prevKey = previousQuery?.queryKey as unknown[] | undefined;
      if (!prevKey) return undefined;
      // queryKey: ['verification', 'queue', effectiveViewMode, debouncedSearchTerm, selectedStatus, selectedCategory, selectedCheckType, currentPage, sortOrder]
      const modeSame = prevKey[2] === effectiveViewMode;
      const searchSame = prevKey[3] === debouncedSearchTerm;
      const statusSame = prevKey[4] === selectedStatus;
      const catSame = prevKey[5] === selectedCategory;
      const checkTypeSame = prevKey[6] === selectedCheckType;
      // Only keep previous data when paging or sorting within the exact same filter criteria
      if (modeSame && searchSame && statusSame && catSame && checkTypeSame) {
        return previousData;
      }
      return undefined;
    },
  });

  // Sync currentPage -> URL ?page= and clamp out-of-range pages to last available page
  useEffect(() => {
    const rawTotalPages = queueData?.totalPages;
    if (!isLoading && !isFetching && typeof rawTotalPages === 'number' && rawTotalPages > 0 && currentPage > rawTotalPages) {
      lastUrlPageRef.current = rawTotalPages;
      setCurrentPage(rawTotalPages);
      setSearchParams((prev) => setPageQueryParam(prev, rawTotalPages), { replace: true });
      return;
    }
    const urlPage = parsePositivePageParam(searchParams.get('page'));
    if (currentPage !== lastUrlPageRef.current) {
      lastUrlPageRef.current = currentPage;
      if (urlPage !== currentPage) {
        setSearchParams((prev) => setPageQueryParam(prev, currentPage), { replace: true });
      }
    }
  }, [currentPage, isLoading, isFetching, queueData?.totalPages, searchParams, setSearchParams]);

  // Auto-select dossier if search parameter matches workerId or dossierId (at most once per search value)
  const handledSearchAutoSelectRef = useRef<string | null>(null);
  useEffect(() => {
    const searchParam = searchParams.get('search');
    if (!searchParam) {
      handledSearchAutoSelectRef.current = null;
      return;
    }
    if (
      handledSearchAutoSelectRef.current !== searchParam &&
      !selectedDossierId &&
      queueData?.items.length
    ) {
      const match = queueData.items.find(
        (item) => item.workerId.toLowerCase() === searchParam.toLowerCase() || item.id === searchParam
      );
      if (match) {
        handledSearchAutoSelectRef.current = searchParam;
        setSelectedDossierId(match.workerId || match.id);
      }
    }
  }, [queueData, selectedDossierId, searchParams]);

  // Cross-entity cache invalidation helper
  const invalidateRelated = () => {
    clearWorkerEnrichmentCache();
    queryClient.invalidateQueries({ queryKey: ['verification'] });
    queryClient.invalidateQueries({ queryKey: ['workers'] });
    queryClient.invalidateQueries({ queryKey: ['dashboard'] });
    queryClient.invalidateQueries({ queryKey: ['bookings'] });
  };

  // Start review mutation for queue table actions
  const claimMutation = useMutation({
    mutationFn: async ({ checkId, dossierId }: { checkId: string; dossierId: string }) => {
      if (!checkId || checkId.startsWith('W-') || checkId.startsWith('VQ-') || checkId.startsWith('APP-')) {
        throw new ValidationError('A valid verification checkId is required to start review. Worker or dossier IDs cannot be used.');
      }
      try {
        await verificationRepository.claimCheck(checkId);
      } catch (err: unknown) {
        interface ConflictErrorLike {
          status?: number;
          code?: string;
          response?: {
            status?: number;
            data?: {
              code?: string;
            };
          };
        }
        const conflictErr = err as ConflictErrorLike;
        const isConflict =
          err instanceof ConcurrencyConflictError ||
          conflictErr?.status === 409 ||
          conflictErr?.code === 'CHECK_ALREADY_ASSIGNED' ||
          conflictErr?.code === 'CHECK_ALREADY_IN_REVIEW' ||
          conflictErr?.response?.status === 409 ||
          conflictErr?.response?.data?.code === 'CHECK_ALREADY_ASSIGNED' ||
          conflictErr?.response?.data?.code === 'CHECK_ALREADY_IN_REVIEW' ||
          (err as Error)?.message?.toLowerCase().includes('already assigned') ||
          (err as Error)?.message?.toLowerCase().includes('already in review');

        if (isConflict) {
          // Check is already in review on backend: proceed directly into the dossier
          return { checkId, dossierId };
        }

        // If the check was already decided / approved on backend (404 Resource not found or already decided),
        // refresh query cache and proceed to dossier
        const isAlreadyDecided =
          conflictErr?.status === 404 ||
          conflictErr?.response?.status === 404 ||
          conflictErr?.code === 'CHECK_ALREADY_DECIDED' ||
          conflictErr?.response?.data?.code === 'CHECK_ALREADY_DECIDED' ||
          (err as Error)?.message?.toLowerCase().includes('not found') ||
          (err as Error)?.message?.toLowerCase().includes('already decided') ||
          (err as Error)?.message?.toLowerCase().includes('invalid transition');

        if (isAlreadyDecided) {
          invalidateRelated();
          return { checkId, dossierId };
        }
        throw err;
      }
      return { checkId, dossierId };
    },
    onSuccess: (data) => {
      invalidateRelated();
      handleSelectDossier(data.dossierId);
    },
  });

  const isActionPending = claimMutation.isPending;

  if (!canReview) {
    return <NoAccessView moduleName="Worker Verification & Trust Operations" requiredPermission={PERMISSIONS.VERIFICATION_REVIEW} />;
  }

  if (isError && !queueData) {
    return (
      <div
        role="alert"
        style={{
          padding: 'var(--space-8)',
          backgroundColor: 'var(--color-error-bg)',
          border: '1px solid var(--color-error-border)',
          borderRadius: 'var(--radius-lg)',
          textAlign: 'center',
        }}
      >
        <AlertTriangle size={40} color="var(--color-error-dark)" style={{ marginBottom: 'var(--space-2)' }} />
        <h3 style={{ fontSize: 'var(--font-size-lg)', fontWeight: 700, color: 'var(--color-error-dark)' }}>
          Failed to load verification queue
        </h3>
        <p style={{ color: 'var(--color-text-secondary)', marginBottom: 'var(--space-4)', maxWidth: '520px', margin: '0 auto var(--space-4) auto' }}>
          {(queueError as Error)?.message || 'Unable to connect to verification queue service. Required backend contract: GET /api/v1/admin/verification/queue.'}
        </p>
        <button
          onClick={() => refetch()}
          style={{
            padding: 'var(--space-2) var(--space-4)',
            backgroundColor: 'var(--color-brand-600)',
            color: '#fff',
            borderRadius: 'var(--radius-md)',
            border: 'none',
            fontWeight: 600,
            cursor: 'pointer',
          }}
        >
          Retry Loading
        </button>
      </div>
    );
  }

  return (
    <div style={{ display: 'flex', flexDirection: 'column', gap: 'var(--space-4)' }}>
      {/* Header Banner (hidden in history mode since VerificationHistoryPage owns its header and Refresh) */}
      {effectiveViewMode !== 'history' && (
        <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', flexWrap: 'wrap', gap: 'var(--space-3)' }}>
          <div style={{ minWidth: 0, flex: '1 1 240px', maxWidth: '780px' }}>
            <h1 style={{ fontSize: 'var(--font-size-2xl)', fontWeight: 700, color: 'var(--color-navy)', margin: 0, lineHeight: 1.25 }}>
              {effectiveViewMode === 'my-reviews'
                ? 'My Reviews Workstation'
                : effectiveViewMode === 'rechecks'
                  ? 'Rechecks & Credential Expiry'
                  : effectiveViewMode === 'corrections'
                    ? 'Corrections Required Workstation'
                    : 'Worker Verification & Trust Operations'}
            </h1>
            <p style={{ fontSize: 'var(--font-size-sm)', color: 'var(--color-text-secondary)', marginTop: 'var(--space-1)', marginBottom: 0 }}>
              {effectiveViewMode === 'my-reviews'
                ? 'Active in-progress dossiers and ongoing verification reviews under operational evaluation.'
                : effectiveViewMode === 'rechecks'
                  ? 'Annual compliance renewals, expiring police certificates, and re-check directives.'
                  : effectiveViewMode === 'corrections'
                    ? 'Rejected checks, missing KYC documents, and applicant rectification tracking.'
                    : 'Mandatory 6-point verification (1 pre-check phone OTP + 5 operations checks: Identity, Address, Emergency Contact, Employer Reference, Police Clearance).'}
            </p>
          </div>
          <div style={{ display: 'flex', alignItems: 'center', gap: 'var(--space-3)', flexWrap: 'wrap' }}>
            <div
              style={{
                display: 'inline-flex',
                alignItems: 'center',
                gap: 'var(--space-2)',
                padding: 'var(--space-2) var(--space-3)',
                backgroundColor: 'var(--color-primary-subtle)',
                border: '1px solid var(--color-border-subtle)',
                borderRadius: 'var(--radius-md)',
                fontSize: 'var(--font-size-xs)',
                color: 'var(--color-primary)',
                fontWeight: 600,
              }}
            >
              <ShieldCheck size={16} />
              <span>Operational Verification SLA: 48 Hours</span>
            </div>
            <button
              type="button"
              onClick={async () => {
                if (isFetching || refreshInFlightRef.current) return;
                refreshInFlightRef.current = true;
                setRefreshFeedback(null);
                clearWorkerEnrichmentCache();
                try {
                  const res = await refetch();
                  if (res && res.isError) {
                    const msg = res.error instanceof Error ? res.error.message : 'Unable to refresh verification queue.';
                    setRefreshFeedback({ type: 'error', message: msg });
                    return;
                  }
                  setRefreshFeedback({
                    type: 'success',
                    message: 'Verification queue refreshed with latest backend data.',
                  });
                } catch (err) {
                  setRefreshFeedback({
                    type: 'error',
                    message: err instanceof Error ? err.message : 'Unable to refresh verification queue.',
                  });
                } finally {
                  refreshInFlightRef.current = false;
                }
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
      )}

      {effectiveViewMode !== 'history' && refreshFeedback?.type === 'success' && !isError && (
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
          <CheckCircle2 size={14} style={{ flexShrink: 0 }} />
          <span>{refreshFeedback.message}</span>
        </div>
      )}

      {effectiveViewMode === 'history' ? (
        <VerificationHistoryPage onSelectDossier={handleSelectDossier} hideHeader={false} />
      ) : isDocumentReviewSection ? (
        <VerificationDocumentReviewView
          selectedDossierId={selectedDossierId}
          onSelectDossier={handleSelectDossier}
          onClearSelectedDossier={() => handleSelectDossier(null)}
        />
      ) : isCheckStatusSection ? (
        <VerificationCheckStatusView onSelectDossier={handleSelectDossier} />
      ) : (
        <>

          {/* Contextual Mode Callout Banner */}
          {effectiveViewMode === 'my-reviews' && (
            <div
              style={{
                display: 'flex',
                alignItems: 'center',
                gap: 'var(--space-3)',
                padding: 'var(--space-3) var(--space-4)',
                backgroundColor: 'var(--color-primary-subtle)',
                border: '1px solid var(--color-border-subtle)',
                borderRadius: 'var(--radius-md)',
                fontSize: 'var(--font-size-xs)',
                color: 'var(--color-text-secondary)',
              }}
            >
              <UserCheck size={20} color="var(--color-primary)" style={{ flexShrink: 0 }} />
              <div>
                <strong style={{ color: 'var(--color-primary)' }}>My Reviews Workstation:</strong> Active verification dossiers assigned for review (<code>assignedTo=me</code>). You can inspect and evaluate ongoing reviews.
              </div>
            </div>
          )}

          {effectiveViewMode === 'rechecks' && (
            <div
              style={{
                display: 'flex',
                alignItems: 'center',
                gap: 'var(--space-3)',
                padding: 'var(--space-3) var(--space-4)',
                backgroundColor: 'var(--color-status-warning-bg)',
                border: '1px solid var(--color-status-warning-border)',
                borderRadius: 'var(--radius-md)',
                fontSize: 'var(--font-size-xs)',
                color: 'var(--color-status-warning-text)',
              }}
            >
              <RefreshCw size={20} style={{ flexShrink: 0 }} />
              <div>
                <strong>Re-Verification & Credential Renewal:</strong> Domestic workers requiring annual address proof re-validation, police clearance certificate renewals, or updated driver licenses. Request document updates or renew verified status upon re-inspection.
              </div>
            </div>
          )}

          {effectiveViewMode === 'corrections' && (
            <div
              style={{
                display: 'flex',
                alignItems: 'center',
                gap: 'var(--space-3)',
                padding: 'var(--space-3) var(--space-4)',
                backgroundColor: 'var(--color-status-danger-bg)',
                border: '1px solid var(--color-status-danger-border)',
                borderRadius: 'var(--radius-md)',
                fontSize: 'var(--font-size-xs)',
                color: 'var(--color-status-danger-text)',
              }}
            >
              <AlertCircle size={20} style={{ flexShrink: 0 }} />
              <div>
                <strong>Document Rectification Queue:</strong> Applications with one or more rejected checks. Inspect the structured rejection category (e.g. Blurry Image, Name Mismatch) and review applicant rectifications.
              </div>
            </div>
          )}

          {/* Filter and Search Bar */}
          <div
            style={{
              backgroundColor: 'var(--color-surface, #ffffff)',
              padding: '10px 12px',
              borderRadius: 'var(--radius-lg, 12px)',
              border: '1px solid var(--color-border, #e2e8f0)',
              boxShadow: 'var(--shadow-sm, 0 1px 2px 0 rgba(0, 0, 0, 0.05))',
              display: 'flex',
              gap: '10px',
              alignItems: 'center',
              flexWrap: 'wrap',
              width: '100%',
            }}
          >
            <SearchInput
              value={searchTerm}
              onChange={(val) => setSearchTerm(val)}
              placeholder="Search by worker name, ID, locality..."
              ariaLabel="Search verification queue"
              isLoading={isFetching && debouncedSearchTerm.trim().length > 0}
              containerStyle={{ flex: '1 1 240px', minWidth: 'min(100%, 200px)' }}
            />

            {/* Status Filter Dropdown (placed right beside the search box) */}
            <CustomSelect
              value={
                selectedStatus === 'SUBMITTED'
                  ? 'PENDING_REVIEW'
                  : selectedStatus === 'ACTION_REQUIRED'
                    ? 'CORRECTIONS'
                    : selectedStatus
              }
              onChange={(nextStatus) => {
                setSelectedStatus(nextStatus);
                setCurrentPage(1);
                updateUrlParams({ status: nextStatus, page: 1 });
              }}
              options={[
                { value: 'ALL', label: 'All' },
                { value: 'PENDING_REVIEW', label: 'Pending' },
                { value: 'IN_REVIEW', label: 'In Review' },
                { value: 'RECHECK_DUE', label: 'Re-Check Due' },
                { value: 'CORRECTIONS', label: 'Corrections Required' },
                { value: 'REJECTED', label: 'Rejected' },
                { value: 'APPROVED', label: 'Approved' },
              ]}
              ariaLabel="Filter by verification status"
              selectedLabelPrefix="Verification: "
              data-testid="verification-status-filter"
              minWidth="min(100%, 195px)"
            />

            {/* Category Dropdown */}
            <CustomSelect
              value={selectedCategory}
              onChange={(cat) => {
                setSelectedCategory(cat);
                setCurrentPage(1);
                updateUrlParams({ category: cat, page: 1 });
              }}
              options={[
                { value: 'ALL', label: 'All Service Categories' },
                { value: 'House Maid', label: 'House Maid' },
                { value: 'Driver', label: 'Driver' },
                { value: 'Cook', label: 'Cook' },
                { value: 'Babysitter', label: 'Babysitter' },
                { value: 'Elderly Care Helper', label: 'Elderly Care Helper' },
                { value: 'Cleaning Helper', label: 'Cleaning Helper' },
              ]}
              ariaLabel="Filter by category"
              minWidth="min(100%, 195px)"
            />

            {selectedCheckType !== 'ALL' && (
              <span
                data-testid="verification-check-type-chip"
                style={{
                  display: 'inline-flex',
                  alignItems: 'center',
                  gap: '6px',
                  padding: '6px 10px',
                  borderRadius: 'var(--radius-md)',
                  backgroundColor: 'var(--color-status-warning-bg)',
                  border: '1px solid var(--color-status-warning-border)',
                  color: 'var(--color-status-warning-text)',
                  fontSize: 'var(--font-size-xs)',
                  fontWeight: 600,
                  whiteSpace: 'nowrap',
                }}
              >
                <span>
                  {selectedCheckType === 'POLICE_CLEARANCE' || selectedCheckType === 'POLICE_VERIFICATION'
                    ? 'Police Verification Due'
                    : `Check: ${selectedCheckType.replace(/_/g, ' ')}`}
                </span>
                <button
                  type="button"
                  aria-label="Clear check filter"
                  onClick={() => {
                    setSelectedCheckType('ALL');
                    setCurrentPage(1);
                    updateUrlParams({ checkType: null, page: 1 });
                  }}
                  style={{
                    background: 'none',
                    border: 'none',
                    padding: 0,
                    color: 'inherit',
                    cursor: 'pointer',
                    fontWeight: 700,
                    lineHeight: 1,
                  }}
                >
                  ×
                </button>
              </span>
            )}

            {hasActiveFilters && (
              <button
                type="button"
                data-testid="verification-reset-filters"
                onClick={handleResetFilters}
                style={{
                  padding: '6px 12px',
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

          {/* Main Verification Queue Directory (Full-Width) */}
          <div
            style={{
              width: '100%',
              backgroundColor: 'var(--color-surface)',
              borderRadius: 'var(--radius-lg)',
              boxShadow: 'var(--shadow-sm)',
              border: '1px solid var(--color-border)',
              overflow: 'hidden',
            }}
          >
              <div
                style={{
                  padding: 'var(--space-4)',
                  borderBottom: '1px solid var(--color-border)',
                  backgroundColor: 'var(--color-bg-subtle)',
                  display: 'flex',
                  justifyContent: 'space-between',
                  alignItems: 'center',
                  flexWrap: 'wrap',
                  gap: 'var(--space-2)',
                }}
              >
              <h2 style={{ fontSize: 'var(--font-size-md)', fontWeight: 700, color: 'var(--color-text-primary)' }}>
                {effectiveViewMode === 'my-reviews'
                  ? `My In-Progress Reviews (${queueData?.totalCount || 0})`
                  : effectiveViewMode === 'rechecks'
                    ? `Re-Check & Expiry Queue (${queueData?.totalCount || 0})`
                    : effectiveViewMode === 'corrections'
                      ? `Correction Cases Queue (${queueData?.totalCount || 0})`
                      : `Worker Verification Queue (${queueData?.totalCount || 0})`}
              </h2>
              <button
                type="button"
                onClick={toggleSortOrder}
                title={sortOrder === 'desc' ? 'Currently ordered latest applications first. Click to sort oldest first.' : 'Currently ordered oldest applications first. Click to sort latest first.'}
                aria-label={sortOrder === 'desc' ? 'Ordered Latest-First' : 'Ordered Oldest-First'}
                style={{
                  display: 'inline-flex',
                  alignItems: 'center',
                  gap: '4px',
                  background: 'none',
                  border: '1px solid var(--color-border)',
                  borderRadius: 'var(--radius-sm)',
                  padding: '2px 8px',
                  fontSize: 'var(--font-size-xs)',
                  color: 'var(--color-text-secondary)',
                  cursor: 'pointer',
                  fontWeight: 600,
                }}
              >
                <ArrowUpDown size={12} />
                <span>{sortOrder === 'desc' ? 'Ordered Latest-First' : 'Ordered Oldest-First'}</span>
              </button>
            </div>

            {isError && queueData && (
              <div
                role="alert"
                style={{
                  margin: 'var(--space-3) var(--space-4)',
                  padding: 'var(--space-3) var(--space-4)',
                  backgroundColor: 'var(--color-status-danger-bg)',
                  border: '1px solid var(--color-status-danger-border)',
                  borderRadius: 'var(--radius-md)',
                  display: 'flex',
                  justifyContent: 'space-between',
                  alignItems: 'center',
                  fontSize: 'var(--font-size-xs)',
                  color: 'var(--color-status-danger-text)',
                }}
              >
                <div style={{ display: 'flex', alignItems: 'center', gap: 'var(--space-2)' }}>
                  <AlertTriangle size={16} />
                  <span>
                    Refresh failed: {(queueError as Error)?.message || 'Unable to update verification queue from backend.'} Displaying last cached records.
                  </span>
                </div>
                <button
                  type="button"
                  onClick={() => refetch()}
                  style={{
                    padding: '3px 10px',
                    backgroundColor: 'var(--color-status-danger-text)',
                    color: '#ffffff',
                    border: 'none',
                    borderRadius: 'var(--radius-sm)',
                    fontWeight: 600,
                    cursor: 'pointer',
                  }}
                >
                  Retry
                </button>
              </div>
            )}

            {claimMutation.isError && (
              <div
                role="alert"
                style={{
                  margin: 'var(--space-3) var(--space-4)',
                  padding: 'var(--space-3) var(--space-4)',
                  backgroundColor: 'var(--color-error-bg)',
                  border: '1px solid var(--color-error-border)',
                  borderRadius: 'var(--radius-md)',
                  display: 'flex',
                  justifyContent: 'space-between',
                  alignItems: 'center',
                  fontSize: 'var(--font-size-xs)',
                  color: 'var(--color-error-dark)',
                }}
              >
                <div style={{ display: 'flex', alignItems: 'center', gap: 'var(--space-2)' }}>
                  <AlertTriangle size={16} />
                  <span>{(claimMutation.error as Error)?.message || 'Failed to start review. Please try again.'}</span>
                </div>
                <button
                  onClick={() => claimMutation.reset()}
                  style={{ background: 'none', border: 'none', cursor: 'pointer', color: 'inherit', fontWeight: 700 }}
                  aria-label="Dismiss review error"
                >
                  ✕
                </button>
              </div>
            )}

            {isLoading && !queueData ? (
              <div style={{ padding: 'var(--space-8)', textAlign: 'center' }}>
                <LoadingSpinner message="Loading worker verification queue..." />
              </div>
            ) : queueData?.items.length === 0 ? (
              <div style={{ padding: 'var(--space-8)', textAlign: 'center', color: 'var(--color-text-secondary)' }}>
                <ShieldCheck size={48} color="var(--color-brand-600)" style={{ marginBottom: 'var(--space-3)' }} />
                <p style={{ fontWeight: 600, fontSize: 'var(--font-size-md)' }}>
                  {selectedStatus === 'PENDING_REVIEW' ? 'No pending worker dossiers' : 'No worker dossiers found'}
                </p>
                <p style={{ fontSize: 'var(--font-size-xs)', color: 'var(--color-text-tertiary)' }}>
                  All verification items in this view are completed or no records match your filter criteria.
                </p>
                {selectedCheckType !== 'ALL' && (
              <span
                data-testid="verification-empty-check-type-chip"
                style={{
                  display: 'inline-flex',
                  alignItems: 'center',
                  gap: '6px',
                  padding: '6px 10px',
                  borderRadius: 'var(--radius-md)',
                  backgroundColor: 'var(--color-status-warning-bg)',
                  border: '1px solid var(--color-status-warning-border)',
                  color: 'var(--color-status-warning-text)',
                  fontSize: 'var(--font-size-xs)',
                  fontWeight: 600,
                  whiteSpace: 'nowrap',
                }}
              >
                <span>
                  {selectedCheckType === 'POLICE_CLEARANCE' || selectedCheckType === 'POLICE_VERIFICATION'
                    ? 'Police Verification Due'
                    : `Check: ${selectedCheckType.replace(/_/g, ' ')}`}
                </span>
                <button
                  type="button"
                  aria-label="Clear check filter"
                  onClick={() => {
                    setSelectedCheckType('ALL');
                    setCurrentPage(1);
                    updateUrlParams({ checkType: null, page: 1 });
                  }}
                  style={{
                    background: 'none',
                    border: 'none',
                    padding: 0,
                    color: 'inherit',
                    cursor: 'pointer',
                    fontWeight: 700,
                    lineHeight: 1,
                  }}
                >
                  ×
                </button>
              </span>
            )}

            {hasActiveFilters && (
                  <button
                    type="button"
                    onClick={handleResetFilters}
                    style={{
                      marginTop: 'var(--space-2)',
                      padding: '6px 14px',
                      borderRadius: 'var(--radius-md)',
                      border: '1px solid var(--color-border)',
                      backgroundColor: 'var(--color-bg-surface)',
                      color: 'var(--color-text-primary)',
                      fontSize: 'var(--font-size-xs)',
                      fontWeight: 600,
                      cursor: 'pointer',
                    }}
                  >
                    Reset Filters
                  </button>
                )}
              </div>
            ) : isMobile ? (
              <div
                data-testid="verification-queue-mobile-cards"
                style={{ display: 'flex', flexDirection: 'column', gap: 'var(--space-3)', padding: 'var(--space-3)' }}
              >
                {queueData?.items.map((item) => {
                  const targetWorkerId = item.workerId || item.id;
                  const progress = getVerificationProgressStage(item);
                  const nextAction = getNextActionDescription(item);
                  const isSelected = Boolean(
                    selectedDossierId === targetWorkerId ||
                    selectedDossierId === item.id
                  );
                  const isClaimingThisItem = claimMutation.isPending && (claimMutation.variables as { checkId?: string } | undefined)?.checkId === item.checkId;

                  return (
                    <div
                      key={item.id}
                      role="button"
                      tabIndex={0}
                      aria-label={`Open verification dossier for ${item.workerName}`}
                      className={`verification-queue-row ${isSelected ? 'selected' : ''}`}
                      onClick={(e) => {
                        const target = e.target as { closest?: (selector: string) => unknown };
                        if (target?.closest && target.closest('button, a') && target !== e.currentTarget) {
                          return;
                        }
                        handleSelectDossier(targetWorkerId);
                      }}
                      onKeyDown={(e) => {
                        if (e.key === 'Enter' || e.key === ' ') {
                          const target = e.target as { closest?: (selector: string) => unknown };
                          if (target?.closest && target.closest('button, a') && target !== e.currentTarget) {
                            return;
                          }
                          e.preventDefault();
                          handleSelectDossier(targetWorkerId);
                        }
                      }}
                      style={{
                        border: '1px solid var(--color-border)',
                        borderRadius: 'var(--radius-md)',
                        padding: 'var(--space-3)',
                        backgroundColor: isSelected ? 'var(--color-brand-50)' : 'var(--color-surface)',
                        display: 'flex',
                        flexDirection: 'column',
                        gap: 'var(--space-2)',
                      }}
                    >
                      <div style={{ display: 'flex', alignItems: 'flex-start', justifyContent: 'space-between', gap: 'var(--space-2)', flexWrap: 'wrap' }}>
                        <div style={{ display: 'flex', alignItems: 'center', gap: 'var(--space-2)', minWidth: 0, flex: '1 1 180px' }}>
                          <WorkerAvatar
                            workerId={targetWorkerId}
                            name={item.workerName}
                            size={34}
                            variant="thumbnail"
                            initialsCount={1}
                            hasProfilePhoto={item.hasProfilePhoto}
                            initialPhotoUrl={item.photoUrl}
                            initialPhoto={item.photo}
                            showLoadingSpinner={false}
                          />
                          <div style={{ minWidth: 0, flex: 1 }}>
                            <div style={{ fontWeight: 700, fontSize: 'var(--font-size-sm)', color: 'var(--color-text-primary)', overflowWrap: 'anywhere' }}>
                              {item.workerName || '—'}
                            </div>
                            <div style={{ fontSize: '11px', fontFamily: 'monospace', color: 'var(--color-brand-600)', fontWeight: 600, overflowWrap: 'anywhere' }}>
                              {item.workerId || '—'}
                              {item.applicationId && item.applicationId !== item.workerId ? ` • App: ${item.applicationId}` : ''}
                            </div>
                          </div>
                        </div>
                        <StatusBadge status={item.status} />
                      </div>

                      <div style={{ display: 'grid', gridTemplateColumns: 'repeat(auto-fit, minmax(min(100%, 130px), 1fr))', gap: '6px', fontSize: 'var(--font-size-xs)', paddingTop: '4px', borderTop: '1px solid var(--color-border-subtle)' }}>
                        <div>
                          <span style={{ color: 'var(--color-text-secondary)', display: 'block', fontSize: '10px', textTransform: 'uppercase' }}>Category &amp; Locality</span>
                          <span style={{ color: 'var(--color-text-primary)', fontWeight: 600 }}>{item.category || '—'}</span>
                          <span style={{ color: 'var(--color-text-secondary)', display: 'block', fontSize: '11px' }}>{item.locality || '—'} • {formatExperienceBadge(item)}</span>
                        </div>
                        <div>
                          <span style={{ color: 'var(--color-text-secondary)', display: 'block', fontSize: '10px', textTransform: 'uppercase' }}>Stage &amp; Submitted</span>
                          <span style={{ color: 'var(--color-text-primary)', fontWeight: 600 }}>{progress.stage || '—'} ({progress.label || '—'})</span>
                          <span style={{ color: 'var(--color-text-secondary)', display: 'block', fontSize: '11px' }}>{formatDateTimeIST(item.submissionTime)}</span>
                        </div>
                      </div>

                      <div style={{ fontSize: '11px', color: 'var(--color-text-secondary)' }}>
                        <strong>Next Action:</strong> {nextAction || '—'}
                      </div>

                      <div style={{ paddingTop: '4px', display: 'flex', flexDirection: 'column', gap: '6px' }}>
                        {item.status === 'PENDING_REVIEW' && canDecide && (
                          <button
                            disabled={isActionPending}
                            aria-label="Start Review"
                            onClick={(e) => {
                              e.stopPropagation();
                              if (item.checkId) {
                                claimMutation.mutate({ checkId: item.checkId, dossierId: targetWorkerId });
                              } else {
                                handleSelectDossier(targetWorkerId);
                              }
                            }}
                            style={{
                              width: '100%',
                              minHeight: '38px',
                              padding: '8px 12px',
                              borderRadius: 'var(--radius-md)',
                              border: '1px solid var(--color-brand-600)',
                              backgroundColor: 'var(--color-brand-600)',
                              color: '#ffffff',
                              fontSize: 'var(--font-size-xs)',
                              fontWeight: 600,
                              cursor: isActionPending ? 'not-allowed' : 'pointer',
                              display: 'inline-flex',
                              alignItems: 'center',
                              justifyContent: 'center',
                              gap: '6px',
                            }}
                          >
                            <ShieldCheck size={14} />
                            <span>{isClaimingThisItem ? 'Starting...' : 'Start Review'}</span>
                          </button>
                        )}
                        {item.status === 'IN_REVIEW' && (
                          <button
                            aria-label={`Continue Review (Inspect Dossier) for ${item.workerName}`}
                            onClick={(e) => { e.stopPropagation(); handleSelectDossier(targetWorkerId); }}
                            style={{
                              width: '100%', minHeight: '38px', padding: '8px 12px', borderRadius: 'var(--radius-md)',
                              border: '1px solid var(--color-brand-600)', backgroundColor: 'var(--color-primary-subtle)',
                              color: 'var(--color-primary)', fontSize: 'var(--font-size-xs)', fontWeight: 600, cursor: 'pointer',
                              display: 'inline-flex', alignItems: 'center', justifyContent: 'center', gap: '6px',
                            }}
                          >
                            <Clock size={14} />
                            <span>Continue Review</span>
                          </button>
                        )}
                        {(item.status === 'REJECTED' || item.status === 'ACTION_REQUIRED') && (
                          <button
                            aria-label={`Review Corrections (Inspect Dossier) for ${item.workerName}`}
                            onClick={(e) => { e.stopPropagation(); handleSelectDossier(targetWorkerId); }}
                            style={{
                              width: '100%', minHeight: '38px', padding: '8px 12px', borderRadius: 'var(--radius-md)',
                              border: '1px solid var(--color-status-danger-border)', backgroundColor: 'var(--color-status-danger-bg)',
                              color: 'var(--color-status-danger-text)', fontSize: 'var(--font-size-xs)', fontWeight: 600, cursor: 'pointer',
                              display: 'inline-flex', alignItems: 'center', justifyContent: 'center', gap: '6px',
                            }}
                          >
                            <AlertCircle size={14} />
                            <span>Review Corrections</span>
                          </button>
                        )}
                        {item.status === 'RECHECK_DUE' && (
                          <button
                            aria-label={`Review Re-Check (Inspect Dossier) for ${item.workerName}`}
                            onClick={(e) => { e.stopPropagation(); handleSelectDossier(targetWorkerId); }}
                            style={{
                              width: '100%', minHeight: '38px', padding: '8px 12px', borderRadius: 'var(--radius-md)',
                              border: '1px solid var(--color-status-warning-border)', backgroundColor: 'var(--color-status-warning-bg)',
                              color: 'var(--color-status-warning-text)', fontSize: 'var(--font-size-xs)', fontWeight: 600, cursor: 'pointer',
                              display: 'inline-flex', alignItems: 'center', justifyContent: 'center', gap: '6px',
                            }}
                          >
                            <RefreshCw size={14} />
                            <span>Review Re-Check</span>
                          </button>
                        )}
                        {item.status === 'APPROVED' && (
                          <button
                            aria-label={`View Dossier (read-only mode) for ${item.workerName}`}
                            onClick={(e) => { e.stopPropagation(); handleSelectDossier(targetWorkerId); }}
                            style={{
                              width: '100%', minHeight: '38px', padding: '8px 12px', borderRadius: 'var(--radius-md)',
                              border: '1px solid var(--color-border)', backgroundColor: 'var(--color-surface)',
                              color: 'var(--color-text-secondary)', fontSize: 'var(--font-size-xs)', fontWeight: 600, cursor: 'pointer',
                              display: 'inline-flex', alignItems: 'center', justifyContent: 'center', gap: '6px',
                            }}
                          >
                            <CheckCircle2 size={14} />
                            <span>View Dossier</span>
                          </button>
                        )}
                      </div>
                    </div>
                  );
                })}
              </div>
            ) : (
              <div style={{ overflowX: 'auto', WebkitOverflowScrolling: 'touch' }}>
                <table style={{ width: '100%', minWidth: '880px', borderCollapse: 'collapse', textAlign: 'left' }}>
                  <thead style={{ backgroundColor: 'var(--color-bg-subtle)', borderBottom: '1px solid var(--color-border)' }}>
                    <tr>
                      <th style={{ padding: 'var(--space-3) var(--space-4)', fontSize: 'var(--font-size-xs)', fontWeight: 700, color: 'var(--color-text-secondary)', whiteSpace: 'nowrap' }}>
                        Worker & Application
                      </th>
                      <th style={{ padding: 'var(--space-3) var(--space-4)', fontSize: 'var(--font-size-xs)', fontWeight: 700, color: 'var(--color-text-secondary)', whiteSpace: 'nowrap' }}>
                        Category / Locality
                      </th>
                      <th style={{ padding: 'var(--space-3) var(--space-4)', fontSize: 'var(--font-size-xs)', fontWeight: 700, color: 'var(--color-text-secondary)', whiteSpace: 'nowrap' }}>
                        Verification Stage
                      </th>
                      <th
                        onClick={toggleSortOrder}
                        style={{
                          padding: 'var(--space-3) var(--space-4)',
                          fontSize: 'var(--font-size-xs)',
                          fontWeight: 700,
                          color: 'var(--color-text-secondary)',
                          cursor: 'pointer',
                          userSelect: 'none',
                          whiteSpace: 'nowrap',
                        }}
                        title="Click to toggle submission date ordering (Latest / Oldest)"
                      >
                        <div style={{ display: 'inline-flex', alignItems: 'center', gap: '4px' }}>
                          <span>Submitted</span>
                          <ArrowUpDown size={12} />
                        </div>
                      </th>
                      <th style={{ padding: 'var(--space-3) var(--space-4)', fontSize: 'var(--font-size-xs)', fontWeight: 700, color: 'var(--color-text-secondary)', whiteSpace: 'nowrap' }}>
                        Queue Status
                      </th>
                      <th style={{ padding: 'var(--space-3) var(--space-4)', fontSize: 'var(--font-size-xs)', fontWeight: 700, color: 'var(--color-text-secondary)', whiteSpace: 'nowrap' }}>
                        Next Action
                      </th>
                      <th style={{ padding: 'var(--space-3) var(--space-4)', fontSize: 'var(--font-size-xs)', fontWeight: 700, color: 'var(--color-text-secondary)', textAlign: 'right', whiteSpace: 'nowrap' }}>
                        Action
                      </th>
                    </tr>
                  </thead>
                  <tbody>
                    {queueData?.items.map((item) => {
                      const targetWorkerId = item.workerId || item.id;
                      const progress = getVerificationProgressStage(item);
                      const nextAction = getNextActionDescription(item);
                      const isSelected = Boolean(
                        selectedDossierId === targetWorkerId ||
                        selectedDossierId === item.id
                      );
                      const isClaimingThisItem = claimMutation.isPending && (claimMutation.variables as { checkId?: string } | undefined)?.checkId === item.checkId;

                      return (
                        <tr
                          key={item.id}
                          className={`verification-queue-row ${isSelected ? 'selected' : ''}`}
                          style={{
                            borderBottom: '1px solid var(--color-border)',
                            backgroundColor: isSelected ? 'var(--color-brand-50)' : 'transparent',
                          }}
                        >
                          <td style={{ padding: 'var(--space-4)' }}>
                            <div style={{ display: 'flex', alignItems: 'center', gap: 'var(--space-3)' }}>
                              <WorkerAvatar
                                workerId={targetWorkerId}
                                name={item.workerName}
                                size={34}
                                variant="thumbnail"
                                initialsCount={1}
                                hasProfilePhoto={item.hasProfilePhoto}
                                initialPhotoUrl={item.photoUrl}
                                initialPhoto={item.photo}
                                showLoadingSpinner={false}
                              />
                              <div style={{ minWidth: 0 }}>
                                <div style={{ fontWeight: 700, color: 'var(--color-text-primary)' }}>{item.workerName || '—'}</div>
                                <div style={{ fontSize: 'var(--font-size-xs)', color: 'var(--color-text-secondary)', display: 'flex', gap: 'var(--space-1)', alignItems: 'center', marginTop: '2px', flexWrap: 'wrap' }}>
                                  <span style={{ fontFamily: 'monospace', color: 'var(--color-brand-600)', fontWeight: 600, wordBreak: 'break-all', overflowWrap: 'anywhere' }}>{item.workerId || '—'}</span>
                                  {item.applicationId && item.applicationId !== item.workerId && (
                                    <>
                                      <span>•</span>
                                      <span style={{ fontFamily: 'monospace', color: 'var(--color-text-secondary)', wordBreak: 'break-all', overflowWrap: 'anywhere' }} title="Application ID / Reference Number">
                                        App: {item.applicationId}
                                      </span>
                                    </>
                                  )}
                                </div>
                              </div>
                            </div>
                          </td>
                          <td style={{ padding: 'var(--space-4)' }}>
                            <div style={{ fontWeight: 500, color: 'var(--color-text-primary)', fontSize: 'var(--font-size-sm)' }}>
                              {item.category || '—'}
                            </div>
                            <div style={{ fontSize: 'var(--font-size-xs)', color: 'var(--color-text-secondary)' }}>
                              {item.locality || '—'} • {formatExperienceBadge(item)}
                            </div>
                          </td>
                          <td style={{ padding: 'var(--space-4)' }}>
                            <div style={{ display: 'flex', flexDirection: 'column', gap: '2px' }}>
                              <span style={{ fontSize: 'var(--font-size-xs)', fontWeight: 600, color: 'var(--color-text-primary)' }}>
                                {progress.stage || '—'}
                              </span>
                              <span style={{ fontSize: '11px', color: 'var(--color-text-secondary)' }}>
                                {progress.label || '—'}
                              </span>
                            </div>
                          </td>
                          <td style={{ padding: 'var(--space-4)', fontSize: 'var(--font-size-xs)', color: 'var(--color-text-secondary)' }}>
                            {formatDateTimeIST(item.submissionTime)}
                          </td>
                          <td style={{ padding: 'var(--space-4)' }}>
                            <StatusBadge status={item.status} />
                          </td>
                          <td style={{ padding: 'var(--space-4)' }}>
                            <span style={{ fontSize: 'var(--font-size-xs)', color: 'var(--color-text-secondary)', fontWeight: 500 }}>
                              {nextAction || '—'}
                            </span>
                          </td>
                          <td style={{ padding: 'var(--space-4)', textAlign: 'right' }}>
                            <div style={{ display: 'inline-flex', gap: 'var(--space-2)', alignItems: 'center' }}>
                              {/* Submitted / Pending Review Status Actions */}
                              {item.status === 'PENDING_REVIEW' && (
                                <>
                                  {canDecide && (
                                    <button
                                      disabled={isActionPending}
                                      aria-label="Start Review"
                                      title="Start verification review on this worker dossier"
                                      onClick={(e) => {
                                        e.stopPropagation();
                                        if (item.checkId) {
                                          claimMutation.mutate({ checkId: item.checkId, dossierId: targetWorkerId });
                                        } else {
                                          handleSelectDossier(targetWorkerId);
                                        }
                                      }}
                                      style={{
                                        padding: '4px 10px',
                                        borderRadius: 'var(--radius-md)',
                                        border: '1px solid var(--color-brand-600)',
                                        backgroundColor: 'var(--color-brand-600)',
                                        color: '#ffffff',
                                        fontSize: 'var(--font-size-xs)',
                                        fontWeight: 600,
                                        cursor: isActionPending ? 'not-allowed' : 'pointer',
                                        opacity: isActionPending ? 0.7 : 1,
                                        display: 'inline-flex',
                                        alignItems: 'center',
                                        gap: '4px',
                                      }}
                                    >
                                      <ShieldCheck size={13} />
                                      <span>{isClaimingThisItem ? 'Starting...' : 'Start Review'}</span>
                                    </button>
                                  )}
                                  {!canDecide && (
                                    <button
                                      aria-label={`View Dossier (read-only mode) for ${item.workerName}`}
                                      title="View verification dossier in read-only mode"
                                      onClick={(e) => {
                                        e.stopPropagation();
                                        handleSelectDossier(targetWorkerId);
                                      }}
                                      style={{
                                        padding: '4px 10px',
                                        borderRadius: 'var(--radius-md)',
                                        border: '1px solid var(--color-border)',
                                        backgroundColor: isSelected ? 'var(--color-navy)' : 'var(--color-surface)',
                                        color: isSelected ? '#ffffff' : 'var(--color-text-secondary)',
                                        fontSize: 'var(--font-size-xs)',
                                        fontWeight: 600,
                                        cursor: 'pointer',
                                        display: 'inline-flex',
                                        alignItems: 'center',
                                        gap: '4px',
                                      }}
                                    >
                                      <CheckCircle2 size={13} />
                                      <span>View Dossier</span>
                                    </button>
                                  )}
                                </>
                              )}

                              {/* In Review Status Actions */}
                              {item.status === 'IN_REVIEW' && (
                                <button
                                  aria-label={`Continue Review (Inspect Dossier) for ${item.workerName}`}
                                  title="Continue active verification review"
                                  onClick={(e) => {
                                    e.stopPropagation();
                                    handleSelectDossier(targetWorkerId);
                                  }}
                                  style={{
                                    padding: '4px 10px',
                                    borderRadius: 'var(--radius-md)',
                                    border: '1px solid var(--color-brand-600)',
                                    backgroundColor: isSelected ? 'var(--color-brand-600)' : 'var(--color-primary-subtle)',
                                    color: isSelected ? '#ffffff' : 'var(--color-primary)',
                                    fontSize: 'var(--font-size-xs)',
                                    fontWeight: 600,
                                    cursor: 'pointer',
                                    display: 'inline-flex',
                                    alignItems: 'center',
                                    gap: '4px',
                                  }}
                                >
                                  <Clock size={13} />
                                  <span>Continue Review</span>
                                </button>
                              )}

                              {/* Rejected / Corrections Required Status Actions */}
                              {(item.status === 'REJECTED' || item.status === 'ACTION_REQUIRED') && (
                                <button
                                  aria-label={`Review Corrections (Inspect Dossier) for ${item.workerName}`}
                                  title="Review applicant corrections and rejected checks"
                                  onClick={(e) => {
                                    e.stopPropagation();
                                    handleSelectDossier(targetWorkerId);
                                  }}
                                  style={{
                                    padding: '4px 10px',
                                    borderRadius: 'var(--radius-md)',
                                    border: isSelected ? '1px solid var(--color-error)' : '1px solid var(--color-status-danger-border)',
                                    backgroundColor: isSelected ? 'var(--color-error)' : 'var(--color-status-danger-bg)',
                                    color: isSelected ? '#ffffff' : 'var(--color-status-danger-text)',
                                    fontSize: 'var(--font-size-xs)',
                                    fontWeight: 600,
                                    cursor: 'pointer',
                                    display: 'inline-flex',
                                    alignItems: 'center',
                                    gap: '4px',
                                  }}
                                >
                                  <AlertCircle size={13} />
                                  <span>Review Corrections</span>
                                </button>
                              )}

                              {/* Recheck Due Status Actions */}
                              {item.status === 'RECHECK_DUE' && (
                                <button
                                  aria-label={`Review Re-Check (Inspect Dossier) for ${item.workerName}`}
                                  title="Review credentials and certificates due for re-check"
                                  onClick={(e) => {
                                    e.stopPropagation();
                                    handleSelectDossier(targetWorkerId);
                                  }}
                                  style={{
                                    padding: '4px 10px',
                                    borderRadius: 'var(--radius-md)',
                                    border: isSelected ? '1px solid var(--color-warning-dark)' : '1px solid var(--color-status-warning-border)',
                                    backgroundColor: isSelected ? 'var(--color-warning-dark)' : 'var(--color-status-warning-bg)',
                                    color: isSelected ? '#ffffff' : 'var(--color-status-warning-text)',
                                    fontSize: 'var(--font-size-xs)',
                                    fontWeight: 600,
                                    cursor: 'pointer',
                                    display: 'inline-flex',
                                    alignItems: 'center',
                                    gap: '4px',
                                  }}
                                >
                                  <RefreshCw size={13} />
                                  <span>Review Re-Check</span>
                                </button>
                              )}

                              {/* Approved Status Actions */}
                              {item.status === 'APPROVED' && (
                                <button
                                  aria-label={`View Dossier (read-only mode) for ${item.workerName}`}
                                  title="View approved worker dossier in read-only mode"
                                  onClick={(e) => {
                                    e.stopPropagation();
                                    handleSelectDossier(targetWorkerId);
                                  }}
                                  style={{
                                    padding: '4px 10px',
                                    borderRadius: 'var(--radius-md)',
                                    border: '1px solid var(--color-border)',
                                    backgroundColor: isSelected ? 'var(--color-navy)' : 'var(--color-surface)',
                                    color: isSelected ? '#ffffff' : 'var(--color-text-secondary)',
                                    fontSize: 'var(--font-size-xs)',
                                    fontWeight: 600,
                                    cursor: 'pointer',
                                    display: 'inline-flex',
                                    alignItems: 'center',
                                    gap: '4px',
                                  }}
                                >
                                  <CheckCircle2 size={13} />
                                  <span>View Dossier</span>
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
            {queueData && queueData.totalPages > 1 && (
              <div
                style={{
                  padding: 'var(--space-3) var(--space-4)',
                  borderTop: '1px solid var(--color-border)',
                  display: 'flex',
                  justifyContent: 'space-between',
                  alignItems: 'center',
                  flexWrap: 'wrap',
                  gap: 'var(--space-2)',
                  backgroundColor: 'var(--color-bg-subtle)',
                }}
              >
                <span style={{ fontSize: 'var(--font-size-xs)', color: 'var(--color-text-secondary)' }}>
                  Page {queueData.page} of {queueData.totalPages} ({queueData.totalCount} total)
                </span>
                <div style={{ display: 'flex', gap: 'var(--space-2)' }}>
                  <button
                    disabled={queueData.page <= 1}
                    onClick={() => {
                      const p = Math.max(queueData.page - 1, 1);
                      setCurrentPage(p);
                      updateUrlParams({ page: p });
                    }}
                    style={{
                      padding: '4px 8px',
                      borderRadius: 'var(--radius-md)',
                      border: '1px solid var(--color-border)',
                      backgroundColor: 'var(--color-surface)',
                      cursor: queueData.page <= 1 ? 'not-allowed' : 'pointer',
                      display: 'flex',
                      alignItems: 'center',
                      gap: '4px',
                      fontSize: 'var(--font-size-xs)',
                    }}
                  >
                    <ChevronLeft size={14} /> Prev
                  </button>
                  <button
                    disabled={queueData.page >= queueData.totalPages}
                    onClick={() => {
                      const p = Math.min(queueData.page + 1, queueData.totalPages);
                      setCurrentPage(p);
                      updateUrlParams({ page: p });
                    }}
                    style={{
                      padding: '4px 8px',
                      borderRadius: 'var(--radius-md)',
                      border: '1px solid var(--color-border)',
                      backgroundColor: 'var(--color-surface)',
                      cursor: queueData.page >= queueData.totalPages ? 'not-allowed' : 'pointer',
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
        </>
      )}

      {/* Redesigned Clean Worker Verification Review Modal */}
      {selectedDossierId && (
        <WorkerVerificationReviewModal
          dossierId={selectedDossierId}
          initialDossier={
            queueData?.items.find((item) => (item.workerId || item.id) === selectedDossierId) as unknown as VerificationDossier
          }
          onClose={handleCloseModal}
          triggerElement={triggerElementRef.current}
          readOnly={effectiveViewMode === 'history'}
        />
      )}
    </div>
  );
};
