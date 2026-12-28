import React, { useContext, useState } from 'react';
import { UNSAFE_NavigationContext } from 'react-router-dom';
import { keepPreviousData, useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import {
  ChevronLeft,
  ChevronRight,
  Eye,
  EyeOff,
  RefreshCw,
  Star,
  X,
  RotateCcw,
  AlertTriangle,
} from 'lucide-react';
import { formatRatingTagLabel, ratingRepository } from '../data/ratingRepository';
import { RatingRecord } from '../domain/types';
import { KPICard } from '../../../shared/components/KPICard/KPICard';
import { StatusBadge } from '../../../shared/components/StatusBadge/StatusBadge';
import { ConfirmDialog } from '../../../shared/components/ConfirmDialog/ConfirmDialog';
import { LoadingSpinner } from '../../../shared/components/LoadingSpinner/LoadingSpinner';
import { NoAccessView } from '../../../shared/components/NoAccessView/NoAccessView';
import { SearchInput } from '../../../components/common/SearchInput';
import { CustomSelect } from '../../../components/common/CustomSelect';
import { useDebounce } from '../../../shared/hooks/useDebounce';
import { useBodyScrollLock } from '../../../shared/hooks/useBodyScrollLock';
import { DialogA11yTrap } from '../../../components/modals/DialogA11yTrap';
import { formatDateIST, formatDateTimeIST } from '../../../shared/formatters/dateTime';
import { formatBookingReference, formatWorkerReference } from '../../attendance/utils/attendanceHelpers';
import { useAuthStore } from '../../../core/auth/authStore';
import { PERMISSIONS, hasPermission, hasExactPermission } from '../../../core/rbac/permissions';
import { useIsMobile } from '../../../shared/hooks/useIsMobile';

function renderStars(score: number): string {
  const clamped = Math.min(5, Math.max(0, Math.round(score)));
  return '★'.repeat(clamped) + '☆'.repeat(5 - clamped);
}

export const RatingsReviewsPage: React.FC = () => {
  const isMobile = useIsMobile(767);
  const queryClient = useQueryClient();
  const navigationContext = useContext(UNSAFE_NavigationContext);
  const user = useAuthStore((s) => s.user);
  const isAuthenticated = useAuthStore((s) => s.isAuthenticated);
  const accessToken = useAuthStore((s) => s.accessToken);

  const canView = hasPermission(user?.permissions, PERMISSIONS.RATING_VIEW);
  const canQueryRatings = canView && isAuthenticated && Boolean(accessToken);
  const canModerate = hasPermission(user?.permissions, PERMISSIONS.RATING_MODERATE);
  const canViewBookings = hasPermission(user?.permissions, PERMISSIONS.BOOKINGS_VIEW);

  const [searchTerm, setSearchTerm] = useState('');
  const debouncedSearch = useDebounce(searchTerm, 300);
  const [statusFilter, setStatusFilter] = useState<'ALL' | 'VISIBLE' | 'HIDDEN'>('ALL');
  const [scoreFilter, setScoreFilter] = useState<string>('ALL');
  const [fromDate, setFromDate] = useState('');
  const [toDate, setToDate] = useState('');
  const [dateError, setDateError] = useState<string | null>(null);
  const [page, setPage] = useState(1);

  const todayDateString = new Date(Date.now() + 5.5 * 3600 * 1000).toISOString().slice(0, 10);
  const hasInvalidDateRange = Boolean(
    (fromDate && fromDate > todayDateString) ||
    (toDate && toDate > todayDateString) ||
    (fromDate && toDate && fromDate > toDate)
  );

  const handleFromDateChange = (val: string) => {
    if (val && val > todayDateString) {
      setDateError('From date cannot be in the future.');
      setFromDate(todayDateString);
      return;
    }
    if (val && toDate && val > toDate) {
      setDateError('From date cannot be later than To date.');
    } else {
      setDateError(null);
    }
    setFromDate(val);
    setPage(1);
  };

  const handleToDateChange = (val: string) => {
    if (val && val > todayDateString) {
      setDateError('To date cannot be in the future.');
      setToDate(todayDateString);
      return;
    }
    if (val && fromDate && val < fromDate) {
      setDateError('To date cannot be earlier than From date.');
    } else {
      setDateError(null);
    }
    setToDate(val);
    setPage(1);
  };

  const hasActiveFilters = Boolean(
    searchTerm.trim() ||
    statusFilter !== 'ALL' ||
    scoreFilter !== 'ALL' ||
    fromDate ||
    toDate
  );

  const handleClearFilters = () => {
    setSearchTerm('');
    setStatusFilter('ALL');
    setScoreFilter('ALL');
    setFromDate('');
    setToDate('');
    setDateError(null);
    setPage(1);
  };

  const [detailRatingId, setDetailRatingId] = useState<string | null>(null);
  const [moderateTarget, setModerateTarget] = useState<{ item: RatingRecord; action: 'hide' | 'unhide' } | null>(null);
  const [feedback, setFeedback] = useState<{ type: 'success' | 'error'; message: string } | null>(null);
  const [modalError, setModalError] = useState<string | null>(null);

  useBodyScrollLock(Boolean(detailRatingId));

  const {
    data: ratingsData,
    isLoading,
    isError,
    error,
    refetch,
    isFetching,
  } = useQuery({
    queryKey: ['ratings', 'list', debouncedSearch, statusFilter, scoreFilter, fromDate, toDate, page],
    queryFn: () =>
      ratingRepository.getRatings({
        searchTerm: debouncedSearch || undefined,
        status: statusFilter,
        score: scoreFilter === 'ALL' ? 'ALL' : Number(scoreFilter),
        from: fromDate || undefined,
        to: toDate || undefined,
        page,
        limit: 10,
      }),
    enabled: canQueryRatings && !hasInvalidDateRange,
    staleTime: 30_000,
    placeholderData: keepPreviousData,
  });

  const { data: detailRating, isLoading: isDetailLoading } = useQuery({
    queryKey: ['ratings', 'detail', detailRatingId],
    queryFn: () => (detailRatingId ? ratingRepository.getRatingById(detailRatingId) : Promise.resolve(null)),
    enabled: canQueryRatings && Boolean(detailRatingId),
  });

  const canViewRatingTags = canQueryRatings && hasExactPermission(user?.permissions, PERMISSIONS.CONFIG_MANAGE);

  const { data: ratingTagMap = {} } = useQuery({
    queryKey: ['ratings', 'tags'],
    queryFn: () => ratingRepository.getRatingTags?.() ?? Promise.resolve({}),
    enabled: canViewRatingTags,
    staleTime: 5 * 60_000,
  });

  const { data: workerSummary } = useQuery({
    queryKey: ['ratings', 'worker-summary', detailRating?.workerId],
    queryFn: () =>
      detailRating?.workerId
        ? ratingRepository.getWorkerRatingSummary(detailRating.workerId)
        : Promise.resolve(null),
    enabled: canQueryRatings && Boolean(detailRating?.workerId),
  });

  const moderateMutation = useMutation({
    mutationFn: async ({ ratingId, action, reason }: { ratingId: string; action: 'hide' | 'unhide'; reason: string }) => {
      if (reason.trim().length < 3) {
        throw new Error('Moderation reason must be at least 3 characters.');
      }
      setModalError(null);
      await ratingRepository.moderateRating(ratingId, action, reason);
    },
    onSuccess: async (_, vars) => {
      setModerateTarget(null);
      setModalError(null);
      setFeedback({
        type: 'success',
        message: vars.action === 'hide' ? 'Review hidden from worker profile.' : 'Review restored to visible status.',
      });
      await Promise.all([
        queryClient.invalidateQueries({ queryKey: ['ratings'] }),
        queryClient.invalidateQueries({ queryKey: ['workers', 'ratings'] }),
      ]);
    },
    onError: (err: unknown) => {
      const msg = err instanceof Error ? err.message : 'Failed to update review visibility.';
      setModalError(msg);
      setFeedback({ type: 'error', message: msg });
    },
  });

  if (!canView) {
    return <NoAccessView moduleName="Ratings & Reviews" requiredPermission={PERMISSIONS.RATING_VIEW} />;
  }

  const navigateTo = (target: string) => {
    if (navigationContext?.navigator) {
      navigationContext.navigator.push(target);
    } else if (typeof window !== 'undefined') {
      window.location.assign(target);
    }
  };

  const overview = ratingsData?.overview;

  return (
    <div style={{ display: 'flex', flexDirection: 'column', gap: 'var(--space-5)', minWidth: 0, width: '100%', maxWidth: '100%' }}>
      {/* Header */}
      <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'flex-start', flexWrap: 'wrap', gap: 'var(--space-3)' }}>
        <div>
          <h1 style={{ margin: 0, fontSize: 'var(--font-size-3xl)', fontWeight: 700, color: 'var(--color-navy)' }}>
            Ratings &amp; Reviews
          </h1>
          <p style={{ marginTop: 'var(--space-1)', fontSize: 'var(--font-size-sm)', color: 'var(--color-text-secondary)' }}>
            Monitor verified customer feedback and moderate inappropriate or policy-violating reviews.
          </p>
        </div>

        <button
          type="button"
          onClick={() => refetch()}
          disabled={isFetching}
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
          }}
          aria-label="Refresh"
        >
          <RefreshCw size={14} color="var(--color-primary)" className={isFetching ? 'animate-spin' : ''} />
          <span>{isFetching ? 'Refreshing...' : 'Refresh'}</span>
        </button>
      </div>

      {/* Feedback Banner */}
      {feedback && (
        <div
          role="status"
          style={{
            padding: 'var(--space-3) var(--space-4)',
            borderRadius: 'var(--radius-md)',
            border: `1px solid ${feedback.type === 'success' ? 'var(--color-status-success-border)' : 'var(--color-status-danger-border)'}`,
            backgroundColor: feedback.type === 'success' ? 'var(--color-status-success-bg)' : 'var(--color-status-danger-bg)',
            color: feedback.type === 'success' ? 'var(--color-status-success-text)' : 'var(--color-status-danger-text)',
            fontSize: 'var(--font-size-xs)',
            fontWeight: 600,
            display: 'flex',
            justifyContent: 'space-between',
            alignItems: 'center',
          }}
        >
          <span>{feedback.message}</span>
          <button
            type="button"
            onClick={() => setFeedback(null)}
            style={{ background: 'none', border: 'none', color: 'inherit', fontWeight: 700, cursor: 'pointer' }}
          >
            Dismiss
          </button>
        </div>
      )}

      {/* A. Ratings Overview KPIs */}
      {overview && (
        <div style={{ display: 'flex', flexDirection: 'column', gap: 'var(--space-3)' }}>
          <div style={{ display: 'grid', gridTemplateColumns: 'repeat(auto-fit, minmax(180px, 1fr))', gap: 'var(--space-4)' }}>
            <KPICard title="Total Ratings" value={overview.total} subtitle="All recorded reviews" icon={Star} />
            <KPICard
              title="Average Rating"
              value={overview.averageScore !== null ? `${overview.averageScore} / 5` : 'Unavailable'}
              subtitle={overview.isCompleteDataset ? 'Across all ratings' : 'Dataset incomplete'}
              icon={Star}
            />
            <KPICard title="Visible Reviews" value={overview.visible} subtitle="Published on profiles" icon={Eye} />
            <KPICard title="Hidden Reviews" value={overview.hidden} subtitle="Removed via moderation" icon={EyeOff} />
          </div>

          {overview.isCompleteDataset && overview.total > 0 && (
            <div
              style={{
                backgroundColor: 'var(--color-bg-surface)',
                border: '1px solid var(--color-border)',
                borderRadius: 'var(--radius-md)',
                padding: 'var(--space-3) var(--space-4)',
                display: 'flex',
                flexWrap: 'wrap',
                alignItems: 'center',
                gap: 'var(--space-4)',
                fontSize: 'var(--font-size-xs)',
              }}
            >
              <strong style={{ color: 'var(--color-text-secondary)', textTransform: 'uppercase', fontSize: '11px' }}>
                Rating Distribution:
              </strong>
              {overview.distribution.map((d) => (
                <span key={d.score} style={{ color: 'var(--color-text-primary)', fontWeight: 600 }}>
                  {d.score}★: {d.count}
                </span>
              ))}
            </div>
          )}
        </div>
      )}

      {/* C. Search & Filters */}
      <div
        style={{
          backgroundColor: 'var(--color-bg-surface)',
          border: '1px solid var(--color-border)',
          borderRadius: 'var(--radius-lg)',
          padding: 'var(--space-4)',
          display: 'flex',
          flexWrap: 'wrap',
          gap: '12px',
          alignItems: 'center',
        }}
      >
        <SearchInput
          value={searchTerm}
          onChange={(val) => {
            setSearchTerm(val);
            setPage(1);
          }}
          placeholder="Search by worker, customer, booking ID, or review..."
          ariaLabel="Search ratings and reviews"
          containerStyle={{ flex: '1 1 260px', minWidth: 'min(100%, 220px)' }}
        />

        <CustomSelect
          value={statusFilter}
          onChange={(val) => {
            setStatusFilter(val as 'ALL' | 'VISIBLE' | 'HIDDEN');
            setPage(1);
          }}
          options={[
            { value: 'ALL', label: 'All Statuses' },
            { value: 'VISIBLE', label: 'Visible Only' },
            { value: 'HIDDEN', label: 'Hidden Only' },
          ]}
          ariaLabel="Filter by moderation status"
          minWidth="140px"
        />

        <CustomSelect
          value={scoreFilter}
          onChange={(val) => {
            setScoreFilter(val);
            setPage(1);
          }}
          options={[
            { value: 'ALL', label: 'All Ratings' },
            { value: '5', label: '5 Stars' },
            { value: '4', label: '4 Stars' },
            { value: '3', label: '3 Stars' },
            { value: '2', label: '2 Stars' },
            { value: '1', label: '1 Star' },
          ]}
          ariaLabel="Filter by star rating"
          minWidth="130px"
        />

        <label style={{ display: 'inline-flex', alignItems: 'center', gap: '6px', fontSize: 'var(--font-size-xs)', color: 'var(--color-text-secondary)', fontWeight: 600 }}>
          From:
          <input
            type="date"
            aria-label="Filter from date"
            value={fromDate}
            max={toDate || todayDateString}
            onChange={(e) => handleFromDateChange(e.target.value)}
            style={{
              padding: '5px 8px',
              borderRadius: 'var(--radius-md)',
              border: '1px solid var(--color-border)',
              fontSize: 'var(--font-size-xs)',
            }}
          />
        </label>

        <label style={{ display: 'inline-flex', alignItems: 'center', gap: '6px', fontSize: 'var(--font-size-xs)', color: 'var(--color-text-secondary)', fontWeight: 600 }}>
          To:
          <input
            type="date"
            aria-label="Filter to date"
            value={toDate}
            max={todayDateString}
            min={fromDate || undefined}
            onChange={(e) => handleToDateChange(e.target.value)}
            style={{
              padding: '5px 8px',
              borderRadius: 'var(--radius-md)',
              border: '1px solid var(--color-border)',
              fontSize: 'var(--font-size-xs)',
            }}
          />
        </label>

        {/* Clear Filters Action (BUG-010) */}
        <button
          type="button"
          onClick={handleClearFilters}
          disabled={!hasActiveFilters}
          style={{
            padding: '6px 12px',
            borderRadius: 'var(--radius-md)',
            border: '1px solid var(--color-border)',
            backgroundColor: hasActiveFilters ? 'var(--color-bg-subtle)' : 'transparent',
            color: hasActiveFilters ? 'var(--color-text-primary)' : 'var(--color-text-tertiary)',
            fontSize: 'var(--font-size-xs)',
            fontWeight: 600,
            cursor: hasActiveFilters ? 'pointer' : 'default',
            display: 'inline-flex',
            alignItems: 'center',
            gap: '4px',
            transition: 'all var(--transition-fast)',
          }}
          aria-label="Clear all applied filters"
        >
          <RotateCcw size={12} />
          <span>Clear Filters</span>
        </button>
      </div>

      {dateError && (
        <div
          role="alert"
          style={{
            padding: '6px 12px',
            borderRadius: 'var(--radius-md)',
            backgroundColor: 'var(--color-status-danger-bg, #fef2f2)',
            border: '1px solid var(--color-status-danger-border, #fecaca)',
            color: 'var(--color-status-danger-text, #991b1b)',
            fontSize: 'var(--font-size-xs)',
            fontWeight: 600,
            display: 'flex',
            alignItems: 'center',
            gap: '6px',
          }}
        >
          <AlertTriangle size={13} />
          <span>{dateError}</span>
        </div>
      )}

      {/* B. Ratings & Reviews Table */}
      <div
        style={{
          backgroundColor: 'var(--color-bg-surface)',
          border: '1px solid var(--color-border)',
          borderRadius: 'var(--radius-lg)',
          overflow: 'hidden',
          minWidth: 0,
          maxWidth: '100%',
          width: '100%',
        }}
      >
        {isLoading ? (
          <div style={{ padding: 'var(--space-8)' }}>
            <LoadingSpinner message="Loading customer ratings and reviews..." />
          </div>
        ) : isError ? (
          <div style={{ padding: 'var(--space-8)', textAlign: 'center' }}>
            <p style={{ color: 'var(--color-status-danger-text)', marginBottom: 'var(--space-3)' }}>
              {error instanceof Error ? error.message : 'Unable to load ratings and reviews.'}
            </p>
            <button
              type="button"
              onClick={() => refetch()}
              style={{
                padding: '8px 16px',
                borderRadius: 'var(--radius-md)',
                border: 'none',
                backgroundColor: 'var(--color-primary)',
                color: '#ffffff',
                fontWeight: 600,
                cursor: 'pointer',
              }}
            >
              Retry
            </button>
          </div>
        ) : isMobile ? (
          !ratingsData?.items.length ? (
            <div style={{ padding: 'var(--space-8)', textAlign: 'center', color: 'var(--color-text-secondary)' }}>
              No ratings match the selected filters.
            </div>
          ) : (
            <div className="mobile-record-list" data-testid="ratings-mobile-cards">
              {ratingsData.items.map((item) => {
                const isHidden = item.status === 'HIDDEN';
                return (
                  <div
                    key={item.id}
                    className="mobile-record-card"
                    onClick={() => setDetailRatingId(item.id)}
                    style={{ cursor: 'pointer' }}
                  >
                    <div className="mobile-record-card-header">
                      <div>
                        <div style={{ fontFamily: 'monospace', fontSize: 'var(--font-size-xs)', color: 'var(--color-text-secondary)' }}>
                          {item.id.slice(0, 12)}
                        </div>
                        <div style={{ fontWeight: 700, fontSize: 'var(--font-size-sm)', marginTop: '2px' }}>
                          <span style={{ color: '#d97706', marginRight: '4px' }}>{renderStars(item.score)}</span>
                          <span>({item.score})</span>
                        </div>
                      </div>
                      <StatusBadge status={item.status} />
                    </div>
                    <div style={{ fontSize: '12.5px', color: 'var(--color-text-primary)', lineHeight: 1.45, overflowWrap: 'anywhere' }}>
                      {item.review || 'No written comment'}
                    </div>
                    <div className="mobile-record-meta-grid">
                      <div>
                        <div className="mobile-record-label">Worker</div>
                        <div className="mobile-record-value">{item.workerName || 'Worker Profile Unavailable'}</div>
                        <div style={{ fontSize: '10px', color: 'var(--color-text-muted)', fontFamily: 'monospace' }}>
                          {formatWorkerReference(item.workerId)}
                        </div>
                      </div>
                      <div>
                        <div className="mobile-record-label">Customer</div>
                        <div className="mobile-record-value">{item.customerName || item.customerUserId || 'Not specified'}</div>
                      </div>
                      <div>
                        <div className="mobile-record-label">Booking Ref</div>
                        <div className="mobile-record-value" style={{ fontFamily: 'monospace' }} title={item.bookingId}>
                          {formatBookingReference(item.bookingId)}
                        </div>
                      </div>
                      <div>
                        <div className="mobile-record-label">Submitted</div>
                        <div className="mobile-record-value">{formatDateIST(item.createdAt)}</div>
                      </div>
                    </div>
                    <div className="mobile-record-actions" onClick={(e) => e.stopPropagation()}>
                      <button
                        type="button"
                        onClick={() => setDetailRatingId(item.id)}
                        style={{
                          padding: '6px 12px',
                          borderRadius: 'var(--radius-md)',
                          border: '1px solid var(--color-border)',
                          backgroundColor: 'var(--color-bg-surface)',
                          fontSize: 'var(--font-size-xs)',
                          fontWeight: 600,
                          cursor: 'pointer',
                          minHeight: '34px',
                        }}
                      >
                        View
                      </button>
                      {canModerate && (
                        <button
                          type="button"
                          onClick={() => {
                            setModalError(null);
                            setModerateTarget({ item, action: isHidden ? 'unhide' : 'hide' });
                          }}
                          style={{
                            padding: '6px 12px',
                            borderRadius: 'var(--radius-md)',
                            border: `1px solid ${isHidden ? 'var(--color-status-success-border)' : 'var(--color-status-warning-border)'}`,
                            backgroundColor: isHidden ? 'var(--color-status-success-bg)' : 'var(--color-status-warning-bg)',
                            color: isHidden ? 'var(--color-status-success-text)' : 'var(--color-status-warning-text)',
                            fontSize: 'var(--font-size-xs)',
                            fontWeight: 600,
                            cursor: 'pointer',
                            display: 'inline-flex',
                            alignItems: 'center',
                            gap: '4px',
                            minHeight: '34px',
                          }}
                        >
                          {isHidden ? <Eye size={12} /> : <EyeOff size={12} />}
                          <span>{isHidden ? 'Unhide' : 'Hide'}</span>
                        </button>
                      )}
                    </div>
                  </div>
                );
              })}
            </div>
          )
        ) : (
          <div
            className="table-responsive-container"
            tabIndex={0}
            role="region"
            aria-label="Ratings and reviews scrollable table"
            style={{ overflowX: 'auto', WebkitOverflowScrolling: 'touch', width: '100%', maxWidth: '100%' }}
          >
            <table style={{ width: '100%', minWidth: '780px', borderCollapse: 'collapse', textAlign: 'left' }}>
              <thead style={{ backgroundColor: 'var(--color-bg-subtle)', borderBottom: '1px solid var(--color-border)' }}>
                <tr>
                  {['Rating ID', 'Worker', 'Customer', 'Booking Ref', 'Rating', 'Review', 'Submitted', 'Status', 'Actions'].map((h) => (
                    <th
                      key={h}
                      style={{
                        padding: '10px',
                        fontSize: '11px',
                        fontWeight: 700,
                        color: 'var(--color-text-secondary)',
                        textTransform: 'uppercase',
                        whiteSpace: 'nowrap',
                        textAlign: h === 'Actions' ? 'right' : 'left',
                      }}
                    >
                      {h}
                    </th>
                  ))}
                </tr>
              </thead>
              <tbody>
                {!ratingsData?.items.length ? (
                  <tr>
                    <td colSpan={9} style={{ padding: 'var(--space-8)', textAlign: 'center', color: 'var(--color-text-secondary)' }}>
                      No ratings match the selected filters.
                    </td>
                  </tr>
                ) : (
                  ratingsData.items.map((item) => {
                    const isHidden = item.status === 'HIDDEN';
                    return (
                      <tr
                        key={item.id}
                        className="table-data-row"
                        style={{ borderBottom: '1px solid var(--color-border)' }}
                      >
                        <td style={{ padding: '12px 14px', fontFamily: 'monospace', fontSize: 'var(--font-size-xs)', color: 'var(--color-text-secondary)' }}>
                          {item.id.slice(0, 12)}
                        </td>
                        <td style={{ padding: '12px 14px', fontSize: 'var(--font-size-xs)' }}>
                          <div style={{ fontWeight: 600, color: 'var(--color-text-primary)' }}>
                            {item.workerName || 'Worker Profile Unavailable'}
                          </div>
                          <div style={{ fontSize: '10px', color: 'var(--color-text-muted)', fontFamily: 'monospace' }} title={item.workerId}>
                            ID: {formatWorkerReference(item.workerId)}
                          </div>
                        </td>
                        <td style={{ padding: '12px 14px', fontSize: 'var(--font-size-xs)' }}>
                          <div style={{ fontWeight: 600, color: 'var(--color-text-primary)' }}>
                            {item.customerName || item.customerUserId || 'Not specified'}
                          </div>
                        </td>
                        <td style={{ padding: '12px 14px', fontFamily: 'monospace', fontSize: 'var(--font-size-xs)', whiteSpace: 'nowrap' }}>
                          {canViewBookings ? (
                            <button
                              type="button"
                              onClick={(e) => {
                                e.stopPropagation();
                                navigateTo(`/bookings?search=${encodeURIComponent(item.bookingId)}`);
                              }}
                              title={item.bookingId}
                              style={{
                                background: 'none',
                                border: 'none',
                                padding: '2px 0',
                                minHeight: '24px',
                                display: 'inline-flex',
                                alignItems: 'center',
                                color: 'var(--color-primary)',
                                fontFamily: 'monospace',
                                fontWeight: 700,
                                textDecoration: 'underline',
                                cursor: 'pointer',
                                fontSize: 'var(--font-size-xs)',
                              }}
                            >
                              {formatBookingReference(item.bookingId)}
                            </button>
                          ) : (
                            <span title={item.bookingId}>{formatBookingReference(item.bookingId)}</span>
                          )}
                        </td>
                        <td style={{ padding: '12px 14px', whiteSpace: 'nowrap', fontSize: 'var(--font-size-xs)', fontWeight: 700 }}>
                          <span style={{ color: '#d97706', marginRight: '4px' }}>{renderStars(item.score)}</span>
                          <span>({item.score})</span>
                        </td>
                        <td style={{ padding: '12px 10px', maxWidth: '210px', fontSize: 'var(--font-size-xs)', color: 'var(--color-text-primary)' }}>
                          <div
                            style={{
                              overflow: 'hidden',
                              textOverflow: 'ellipsis',
                              whiteSpace: 'nowrap',
                            }}
                            title={item.review || ''}
                          >
                            {item.review || 'No written comment'}
                          </div>
                        </td>
                        <td style={{ padding: '12px 14px', whiteSpace: 'nowrap', fontSize: 'var(--font-size-xs)', color: 'var(--color-text-secondary)' }}>
                          {formatDateIST(item.createdAt)}
                        </td>
                        <td style={{ padding: '12px 14px' }}>
                          <StatusBadge status={item.status} />
                        </td>
                        <td style={{ padding: '12px 14px', textAlign: 'right', whiteSpace: 'nowrap' }}>
                          <div style={{ display: 'inline-flex', gap: '6px' }}>
                            <button
                              type="button"
                              onClick={(e) => {
                                e.stopPropagation();
                                setDetailRatingId(item.id);
                              }}
                              style={{
                                padding: '4px 10px',
                                borderRadius: 'var(--radius-md)',
                                border: '1px solid var(--color-border)',
                                backgroundColor: 'var(--color-bg-surface)',
                                fontSize: 'var(--font-size-xs)',
                                fontWeight: 600,
                                cursor: 'pointer',
                              }}
                            >
                              View
                            </button>
                            {canModerate && (
                              <button
                                type="button"
                                onClick={() => {
                                  setModalError(null);
                                  setModerateTarget({ item, action: isHidden ? 'unhide' : 'hide' });
                                }}
                                style={{
                                  padding: '4px 10px',
                                  borderRadius: 'var(--radius-md)',
                                  border: `1px solid ${isHidden ? 'var(--color-status-success-border)' : 'var(--color-status-warning-border)'}`,
                                  backgroundColor: isHidden ? 'var(--color-status-success-bg)' : 'var(--color-status-warning-bg)',
                                  color: isHidden ? 'var(--color-status-success-text)' : 'var(--color-status-warning-text)',
                                  fontSize: 'var(--font-size-xs)',
                                  fontWeight: 600,
                                  cursor: 'pointer',
                                  display: 'inline-flex',
                                  alignItems: 'center',
                                  gap: '4px',
                                }}
                              >
                                {isHidden ? <Eye size={12} /> : <EyeOff size={12} />}
                                <span>{isHidden ? 'Unhide' : 'Hide'}</span>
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

        {/* Pagination Footer */}
        {ratingsData && ratingsData.total > 0 && (() => {
          const currentPage = ratingsData.page;
          const totalPages = ratingsData.totalPages;
          const pageLimit = ratingsData.limit || 10;
          const startItem = (currentPage - 1) * pageLimit + 1;
          const endItem = Math.min(currentPage * pageLimit, ratingsData.total);
          return (
            <div
              data-testid="ratings-pagination"
              style={{
                padding: 'var(--space-3) var(--space-4)',
                borderTop: '1px solid var(--color-border)',
                display: 'flex',
                justifyContent: 'space-between',
                alignItems: 'center',
                flexWrap: 'wrap',
                gap: 'var(--space-2)',
                backgroundColor: 'var(--color-bg-subtle)',
                fontSize: 'var(--font-size-xs)',
                color: 'var(--color-text-secondary)',
              }}
            >
              <span>
                Showing {startItem}–{endItem} of {ratingsData.total} rating{ratingsData.total === 1 ? '' : 's'}
              </span>
              <div style={{ display: 'flex', alignItems: 'center', gap: 'var(--space-2)' }}>
                <button
                  type="button"
                  aria-label="Previous page"
                  disabled={currentPage <= 1 || isFetching}
                  onClick={() => setPage((p) => Math.max(1, p - 1))}
                  style={{
                    padding: '5px 10px',
                    borderRadius: 'var(--radius-md)',
                    border: '1px solid var(--color-border)',
                    backgroundColor: currentPage <= 1 || isFetching ? 'var(--color-bg-disabled, #f1f5f9)' : '#ffffff',
                    color: currentPage <= 1 || isFetching ? 'var(--color-text-disabled, #94a3b8)' : 'var(--color-text-primary)',
                    display: 'inline-flex',
                    alignItems: 'center',
                    gap: '4px',
                    fontSize: 'var(--font-size-xs)',
                    fontWeight: 600,
                    cursor: currentPage <= 1 || isFetching ? 'not-allowed' : 'pointer',
                  }}
                >
                  <ChevronLeft size={14} />
                  <span>Previous</span>
                </button>
                <span style={{ fontWeight: 600, color: 'var(--color-navy)', minWidth: '80px', textAlign: 'center' }}>
                  Page {currentPage} of {totalPages}
                </span>
                <button
                  type="button"
                  aria-label="Next page"
                  disabled={currentPage >= totalPages || isFetching}
                  onClick={() => setPage((p) => Math.min(totalPages, p + 1))}
                  style={{
                    padding: '5px 10px',
                    borderRadius: 'var(--radius-md)',
                    border: '1px solid var(--color-border)',
                    backgroundColor: currentPage >= totalPages || isFetching ? 'var(--color-bg-disabled, #f1f5f9)' : '#ffffff',
                    color: currentPage >= totalPages || isFetching ? 'var(--color-text-disabled, #94a3b8)' : 'var(--color-text-primary)',
                    display: 'inline-flex',
                    alignItems: 'center',
                    gap: '4px',
                    fontSize: 'var(--font-size-xs)',
                    fontWeight: 600,
                    cursor: currentPage >= totalPages || isFetching ? 'not-allowed' : 'pointer',
                  }}
                >
                  <span>Next</span>
                  <ChevronRight size={14} />
                </button>
              </div>
            </div>
          );
        })()}
      </div>

      {/* D. Review Details Modal */}
      {detailRatingId && (
        <DialogA11yTrap
          role="dialog"
          aria-modal="true"
          aria-labelledby="rating-detail-title"
          onClose={() => setDetailRatingId(null)}
          onClick={() => setDetailRatingId(null)}
          className="modal-backdrop"
          style={{
            position: 'fixed',
            inset: 0,
            backgroundColor: 'rgba(15, 23, 42, 0.6)',
            display: 'flex',
            alignItems: 'center',
            justifyContent: 'center',
            padding: 'var(--space-4)',
            zIndex: 1000,
            overscrollBehavior: 'contain',
          }}
        >
          <div
            onClick={(e) => e.stopPropagation()}
            className="modal-content"
            style={{
              backgroundColor: 'var(--color-bg-surface)',
              borderRadius: 'var(--radius-xl)',
              maxWidth: '580px',
              width: '100%',
              maxHeight: 'min(90vh, calc(100vh - 32px))',
              display: 'flex',
              flexDirection: 'column',
              border: '1px solid var(--color-border)',
              boxShadow: 'var(--shadow-xl)',
              overflow: 'hidden',
            }}
          >
            <div
              className="modal-header-container"
              style={{
                padding: 'var(--space-4) var(--space-5)',
                borderBottom: '1px solid var(--color-border)',
                backgroundColor: 'var(--color-bg-subtle)',
              }}
            >
              <div className="modal-header-content">
                <h2 id="rating-detail-title" style={{ margin: 0, fontSize: 'var(--font-size-md)', fontWeight: 700, color: 'var(--color-navy)', wordBreak: 'break-word' }}>
                  Review Details
                </h2>
              </div>
              <button
                type="button"
                onClick={() => setDetailRatingId(null)}
                aria-label="Close review details"
                title="Close review details"
                className="modal-close-btn"
              >
                <X size={18} />
              </button>
            </div>

            <div
              className="modal-scrollable-body"
              style={{
                padding: 'var(--space-5)',
                display: 'flex',
                flexDirection: 'column',
                gap: 'var(--space-4)',
                flex: 1,
                minHeight: 0,
                overflowY: 'auto',
                overscrollBehavior: 'contain',
              }}
            >
              {isDetailLoading || !detailRating ? (
                <LoadingSpinner message="Loading review details..." />
              ) : (
                <>
                  <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', flexWrap: 'wrap', gap: '8px' }}>
                    <div style={{ fontSize: 'var(--font-size-base)', fontWeight: 700 }}>
                      <span style={{ color: '#d97706', marginRight: '6px' }}>{renderStars(detailRating.score)}</span>
                      {detailRating.score} / 5
                    </div>
                    <StatusBadge status={detailRating.status} />
                  </div>

                  <div style={{ padding: 'var(--space-3)', backgroundColor: 'var(--color-bg-subtle)', borderRadius: 'var(--radius-md)', border: '1px solid var(--color-border)', fontSize: 'var(--font-size-sm)', lineHeight: 1.55 }}>
                    {detailRating.review || 'No written review comment provided.'}
                  </div>

                  {detailRating.tags.length > 0 && (
                    <div style={{ display: 'flex', gap: '6px', flexWrap: 'wrap' }}>
                      {detailRating.tags.map((tag) => (
                        <span
                          key={tag}
                          style={{
                            fontSize: '11px',
                            padding: '2px 8px',
                            borderRadius: 'var(--radius-sm)',
                            border: '1px solid var(--color-border)',
                            backgroundColor: 'var(--color-bg-subtle)',
                          }}
                        >
                          {formatRatingTagLabel(tag, ratingTagMap)}
                        </span>
                      ))}
                    </div>
                  )}

                  <div style={{ display: 'grid', gridTemplateColumns: '1fr 1fr', gap: 'var(--space-3)', fontSize: 'var(--font-size-xs)' }}>
                    <div>
                      <span style={{ color: 'var(--color-text-muted)' }}>Worker: </span>
                      <strong>{detailRating.workerName || 'Worker Profile Unavailable'}</strong>
                      <div style={{ color: 'var(--color-text-muted)', fontSize: '11px', fontFamily: 'monospace', marginTop: '1px' }} title={detailRating.workerId}>
                        ID: {formatWorkerReference(detailRating.workerId)}
                      </div>
                      {workerSummary && (
                        <div style={{ color: 'var(--color-text-secondary)', marginTop: '2px' }}>
                          Overall: {workerSummary.average ?? 'N/A'} / {workerSummary.scaleMax} ({workerSummary.count} visible)
                        </div>
                      )}
                    </div>
                    <div>
                      <span style={{ color: 'var(--color-text-muted)' }}>Customer: </span>
                      <strong>{detailRating.customerName || detailRating.customerUserId || 'Not specified'}</strong>
                    </div>
                    <div>
                      <span style={{ color: 'var(--color-text-muted)' }}>Booking Ref: </span>
                      <span style={{ fontFamily: 'monospace', fontWeight: 700 }} title={detailRating.bookingId}>
                        {formatBookingReference(detailRating.bookingId)}
                      </span>
                    </div>
                    <div>
                      <span style={{ color: 'var(--color-text-muted)' }}>Submitted: </span>
                      <strong>{formatDateTimeIST(detailRating.createdAt)}</strong>
                    </div>
                  </div>

                  {(detailRating.moderationReason || detailRating.moderatedAt) && (
                    <div style={{ padding: 'var(--space-3)', borderRadius: 'var(--radius-md)', backgroundColor: '#fffbeb', border: '1px solid #fde68a', fontSize: 'var(--font-size-xs)', color: '#92400e' }}>
                      <div><strong>Moderation Reason:</strong> {detailRating.moderationReason || 'Not specified'}</div>
                      {detailRating.moderatedAt && (
                        <div style={{ marginTop: '2px' }}>Moderated At: {formatDateTimeIST(detailRating.moderatedAt)}</div>
                      )}
                    </div>
                  )}

                  <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', paddingTop: 'var(--space-3)', borderTop: '1px solid var(--color-border)' }}>
                    {canViewBookings ? (
                      <button
                        type="button"
                        onClick={() => {
                          setDetailRatingId(null);
                          navigateTo(`/bookings?search=${encodeURIComponent(detailRating.bookingId)}`);
                        }}
                        style={{
                          padding: '6px 12px',
                          borderRadius: 'var(--radius-md)',
                          border: '1px solid var(--color-border)',
                          backgroundColor: 'var(--color-bg-surface)',
                          fontSize: 'var(--font-size-xs)',
                          fontWeight: 600,
                          cursor: 'pointer',
                        }}
                      >
                        Open Linked Booking
                      </button>
                    ) : <span />}

                    {canModerate && (
                      <button
                        type="button"
                        onClick={() => {
                          setModalError(null);
                          setModerateTarget({
                            item: detailRating,
                            action: detailRating.status === 'HIDDEN' ? 'unhide' : 'hide',
                          });
                        }}
                        style={{
                          padding: '6px 14px',
                          borderRadius: 'var(--radius-md)',
                          border: 'none',
                          backgroundColor: detailRating.status === 'HIDDEN' ? '#16a34a' : '#d97706',
                          color: '#ffffff',
                          fontSize: 'var(--font-size-xs)',
                          fontWeight: 700,
                          cursor: 'pointer',
                        }}
                      >
                        {detailRating.status === 'HIDDEN' ? 'Unhide Review' : 'Hide Review'}
                      </button>
                    )}
                  </div>
                </>
              )}
            </div>
          </div>
        </DialogA11yTrap>
      )}

      {/* E. Moderation Confirmation Dialog */}
      <ConfirmDialog
        isOpen={Boolean(moderateTarget)}
        title={moderateTarget?.action === 'hide' ? 'Hide Customer Review' : 'Unhide Customer Review'}
        description={
          moderateTarget?.action === 'hide'
            ? 'Hiding this review removes it from public worker profiles and rating totals. A moderation reason is required.'
            : 'Restoring this review makes it visible on worker profiles and included in rating totals again. A reason is required.'
        }
        confirmLabel={
          moderateMutation.isPending
            ? 'Submitting...'
            : moderateTarget?.action === 'hide'
            ? 'Hide Review'
            : 'Unhide Review'
        }
        isDestructive={moderateTarget?.action === 'hide'}
        requireRemarks={true}
        remarksPlaceholder="Enter mandatory moderation reason (recorded in audit trail)..."
        isLoading={moderateMutation.isPending}
        errorMessage={modalError}
        onConfirm={(reason) => {
          if (moderateTarget && reason) {
            moderateMutation.mutate({
              ratingId: moderateTarget.item.id,
              action: moderateTarget.action,
              reason,
            });
          }
        }}
        onCancel={() => {
          setModerateTarget(null);
          setModalError(null);
        }}
      />
    </div>
  );
};

