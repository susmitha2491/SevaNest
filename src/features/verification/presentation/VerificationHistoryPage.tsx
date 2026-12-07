import React, { useState, useEffect, useRef } from 'react';
import { useQuery, keepPreviousData } from '@tanstack/react-query';
import {
  History,
  RefreshCw,
  AlertTriangle,
  CheckCircle2,
  ChevronLeft,
  ChevronRight,
  Lock,
  Info,
} from 'lucide-react';
import { StatusBadge } from '../../../shared/components/StatusBadge/StatusBadge';
import { LoadingSpinner } from '../../../shared/components/LoadingSpinner/LoadingSpinner';
import { useDebounce } from '../../../shared/hooks/useDebounce';
import { SearchInput } from '../../../components/common/SearchInput';
import { verificationHistoryRepository } from '../data/verificationHistoryRepository';
import { useIsMobile } from '../../../shared/hooks/useIsMobile';
import {
  VerificationHistoryEntry,
  VerificationHistoryOutcomeFilter,
} from '../domain/verificationHistory';

export interface VerificationHistoryPageProps {
  onSelectDossier?: (workerIdOrDossierId: string) => void;
  hideHeader?: boolean;
}

export const VerificationHistoryPage: React.FC<VerificationHistoryPageProps> = ({
  hideHeader = false,
}) => {
  const isMobile = useIsMobile(767);
  const [searchTerm, setSearchTerm] = useState('');
  const debouncedSearchTerm = useDebounce(searchTerm, 350);
  const [outcomeFilter, setOutcomeFilter] = useState<VerificationHistoryOutcomeFilter>('ALL');
  const [fromDate, setFromDate] = useState('');
  const [toDate, setToDate] = useState('');
  const [dateInfoMessage, setDateInfoMessage] = useState<string | null>(null);
  const [currentPage, setCurrentPage] = useState(1);
  const [refreshFeedback, setRefreshFeedback] = useState<{ type: 'success' | 'error'; message: string } | null>(null);
  const refreshInFlightRef = useRef(false);
  const pageSize = 10;

  const isDateRangeInvalid = Boolean(fromDate && toDate && toDate < fromDate);

  const handleFromDateChange = (nextFrom: string) => {
    setFromDate(nextFrom);
    if (nextFrom && toDate && toDate < nextFrom) {
      setToDate('');
      setDateInfoMessage('Your start date has changed. Please select an end date on or after it.');
      return;
    }
    setDateInfoMessage(null);
  };

  const handleToDateChange = (nextTo: string) => {
    setToDate(nextTo);
    setDateInfoMessage(null);
  };

  const resetDateFilters = () => {
    setFromDate('');
    setToDate('');
    setDateInfoMessage(null);
  };

  useEffect(() => {
    setCurrentPage(1);
  }, [debouncedSearchTerm, outcomeFilter, fromDate, toDate]);

  const { data, isLoading, isFetching, isError, error, refetch } = useQuery({
    queryKey: [
      'verification',
      'history',
      debouncedSearchTerm,
      outcomeFilter,
      fromDate,
      toDate,
      currentPage,
    ],
    queryFn: () =>
      verificationHistoryRepository.getVerificationHistory({
        searchTerm: debouncedSearchTerm || undefined,
        outcome: outcomeFilter,
        fromDate: fromDate || undefined,
        toDate: toDate || undefined,
        page: currentPage,
        pageSize,
      }),
    enabled: !isDateRangeInvalid,
    placeholderData: keepPreviousData,
  });

  const entries: VerificationHistoryEntry[] = data?.entries || [];
  const backendDependencyNotice = data?.backendDependencyNotice;
  const errorMessage =
    error instanceof Error && error.message
      ? error.message
      : 'Failed to load verification history records.';

  return (
    <div style={{ display: 'flex', flexDirection: 'column', gap: 'var(--space-5)' }}>
      {/* Page Header */}
      {!hideHeader && (
        <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'flex-start', flexWrap: 'wrap', gap: 'var(--space-4)' }}>
          <div>
            <h1 style={{ fontSize: 'var(--font-size-3xl)', fontWeight: 700, color: 'var(--color-navy)', margin: 0 }}>
              Verification History
            </h1>
            <p style={{ fontSize: 'var(--font-size-sm)', color: 'var(--color-text-secondary)', marginTop: 'var(--space-1)', marginBottom: 0 }}>
              Read-only chronological activity log across all worker verification checks and decisions.
            </p>
          </div>
          <button
            type="button"
            onClick={async () => {
              if (isFetching || isDateRangeInvalid || refreshInFlightRef.current) return;
              refreshInFlightRef.current = true;
              setRefreshFeedback(null);
              try {
                const res = await refetch();
                if (res && res.isError) {
                  const msg = res.error instanceof Error ? res.error.message : 'Unable to load verification history.';
                  setRefreshFeedback({ type: 'error', message: msg });
                  return;
                }
                setRefreshFeedback({
                  type: 'success',
                  message: 'Verification history refreshed with latest server events.',
                });
              } catch (err) {
                setRefreshFeedback({
                  type: 'error',
                  message: err instanceof Error ? err.message : 'Unable to load verification history.',
                });
              } finally {
                refreshInFlightRef.current = false;
              }
            }}
            disabled={isFetching || isDateRangeInvalid}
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
              cursor: isFetching || isDateRangeInvalid ? 'not-allowed' : 'pointer',
              opacity: isFetching || isDateRangeInvalid ? 0.7 : 1,
              boxShadow: 'var(--shadow-sm)',
            }}
          >
            <RefreshCw size={14} color="var(--color-primary)" className={isFetching ? 'animate-spin' : ''} />
            <span>{isFetching ? 'Refreshing...' : 'Refresh'}</span>
          </button>
        </div>
      )}

      {/* Search & Filters */}
      <div
        style={{
          backgroundColor: 'var(--color-surface)',
          padding: '16px',
          borderRadius: '12px',
          border: '1px solid var(--color-border)',
          display: 'flex',
          flexWrap: 'wrap',
          gap: '12px',
          alignItems: 'center',
          justifyContent: 'space-between',
        }}
      >
        <SearchInput
          value={searchTerm}
          onChange={(val) => setSearchTerm(val)}
          placeholder="Search by worker name, ID, or reference..."
          ariaLabel="Search verification history"
          isLoading={isFetching && debouncedSearchTerm.trim().length > 0}
          containerStyle={{ flex: '1 1 260px', minWidth: 'min(100%, 220px)' }}
          maxWidth="360px"
        />

        <div style={{ display: 'flex', flexWrap: 'wrap', gap: '10px', alignItems: 'center' }}>
          <div style={{ display: 'inline-flex', flexWrap: 'wrap', borderRadius: 'var(--radius-md)', border: '1px solid var(--color-border)', overflow: 'hidden', maxWidth: '100%' }}>
            {([
              { key: 'ALL', label: 'All Activities' },
              { key: 'APPROVED', label: 'Approved' },
              { key: 'REJECTED', label: 'Rejected' },
            ] as const).map((tab) => (
              <button
                key={tab.key}
                type="button"
                onClick={() => {
                  setOutcomeFilter(tab.key);
                  setCurrentPage(1);
                }}
                style={{
                  padding: '6px 14px',
                  border: 'none',
                  backgroundColor: outcomeFilter === tab.key ? 'var(--color-brand-600)' : 'var(--color-surface)',
                  color: outcomeFilter === tab.key ? '#ffffff' : 'var(--color-text-secondary)',
                  fontSize: 'var(--font-size-xs)',
                  fontWeight: 600,
                  cursor: 'pointer',
                  borderRight: '1px solid var(--color-border)',
                }}
              >
                {tab.label}
              </button>
            ))}
          </div>

          <div style={{ display: 'inline-flex', alignItems: 'center', gap: '6px', flexWrap: 'wrap' }}>
            <label style={{ fontSize: 'var(--font-size-xs)', color: 'var(--color-text-secondary)', display: 'inline-flex', alignItems: 'center', gap: '4px' }}>
              <span>From</span>
              <input
                type="date"
                aria-label="From date"
                value={fromDate}
                onChange={(e) => handleFromDateChange(e.target.value)}
                style={{
                  padding: '5px 8px',
                  borderRadius: 'var(--radius-md)',
                  border: '1px solid var(--color-border)',
                  backgroundColor: 'var(--color-surface)',
                  color: 'var(--color-text-primary)',
                  fontSize: 'var(--font-size-xs)',
                }}
              />
            </label>
            <label style={{ fontSize: 'var(--font-size-xs)', color: 'var(--color-text-secondary)', display: 'inline-flex', alignItems: 'center', gap: '4px' }}>
              <span>To</span>
              <input
                type="date"
                aria-label="To date"
                value={toDate}
                min={fromDate || undefined}
                onChange={(e) => handleToDateChange(e.target.value)}
                style={{
                  padding: '5px 8px',
                  borderRadius: 'var(--radius-md)',
                  border: '1px solid var(--color-border)',
                  backgroundColor: 'var(--color-surface)',
                  color: 'var(--color-text-primary)',
                  fontSize: 'var(--font-size-xs)',
                }}
              />
            </label>
            {(fromDate || toDate || dateInfoMessage) && (
              <button
                type="button"
                aria-label="Clear date filter"
                onClick={resetDateFilters}
                style={{
                  padding: '5px 8px',
                  borderRadius: 'var(--radius-md)',
                  border: '1px solid var(--color-border)',
                  backgroundColor: 'var(--color-bg-subtle)',
                  color: 'var(--color-text-secondary)',
                  fontSize: 'var(--font-size-xs)',
                  cursor: 'pointer',
                }}
              >
                Clear
              </button>
            )}
          </div>

          {hideHeader && (
            <button
              type="button"
              onClick={async () => {
                if (isFetching || isDateRangeInvalid || refreshInFlightRef.current) return;
                refreshInFlightRef.current = true;
                setRefreshFeedback(null);
                try {
                  const res = await refetch();
                  if (res && res.isError) {
                    const msg = res.error instanceof Error ? res.error.message : 'Unable to load verification history.';
                    setRefreshFeedback({ type: 'error', message: msg });
                    return;
                  }
                  setRefreshFeedback({
                    type: 'success',
                    message: 'Verification history refreshed with latest server events.',
                  });
                } catch (err) {
                  setRefreshFeedback({
                    type: 'error',
                    message: err instanceof Error ? err.message : 'Unable to load verification history.',
                  });
                } finally {
                  refreshInFlightRef.current = false;
                }
              }}
              disabled={isFetching || isDateRangeInvalid}
              aria-label="Refresh history"
              style={{
                display: 'inline-flex',
                alignItems: 'center',
                gap: '6px',
                padding: '6px 12px',
                borderRadius: 'var(--radius-md)',
                backgroundColor: 'var(--color-bg-surface)',
                color: 'var(--color-text-primary)',
                fontSize: 'var(--font-size-xs)',
                fontWeight: 600,
                border: '1px solid var(--color-border)',
                cursor: isFetching || isDateRangeInvalid ? 'not-allowed' : 'pointer',
              }}
            >
              <RefreshCw size={13} className={isFetching ? 'animate-spin' : ''} />
              <span>{isFetching ? 'Refreshing...' : 'Refresh'}</span>
            </button>
          )}
        </div>
      </div>

      {refreshFeedback?.type === 'success' && !isError && (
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

      {(isError || refreshFeedback?.type === 'error') && data && (
        <div
          role="alert"
          style={{
            padding: '10px 14px',
            borderRadius: 'var(--radius-md)',
            backgroundColor: 'var(--color-status-danger-bg)',
            border: '1px solid var(--color-status-danger-border)',
            color: 'var(--color-status-danger-text)',
            fontSize: 'var(--font-size-xs)',
            display: 'flex',
            alignItems: 'center',
            justifyContent: 'space-between',
            flexWrap: 'wrap',
            gap: '8px',
          }}
        >
          <div style={{ display: 'flex', alignItems: 'center', gap: '8px' }}>
            <AlertTriangle size={15} style={{ flexShrink: 0 }} />
            <span>
              <strong>Refresh failed:</strong>{' '}
              {refreshFeedback?.type === 'error' ? refreshFeedback.message : errorMessage}. Displaying cached history events.
            </span>
          </div>
          <button
            type="button"
            onClick={() => refetch()}
            style={{
              padding: '4px 10px',
              backgroundColor: 'var(--color-status-danger-text)',
              color: '#fff',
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

      {dateInfoMessage && !isDateRangeInvalid && (
        <div
          data-testid="verification-history-date-info"
          role="status"
          style={{
            display: 'flex',
            alignItems: 'center',
            gap: '8px',
            padding: '10px 14px',
            borderRadius: 'var(--radius-md)',
            backgroundColor: 'var(--color-status-info-bg)',
            border: '1px solid var(--color-status-info-border)',
            color: 'var(--color-status-info-text)',
            fontSize: 'var(--font-size-xs)',
            fontWeight: 500,
          }}
        >
          <Info size={15} style={{ flexShrink: 0 }} />
          <span>{dateInfoMessage}</span>
        </div>
      )}

      {/* Unified Chronological Activity Table */}
      <div
        style={{
          backgroundColor: 'var(--color-surface)',
          borderRadius: 'var(--radius-lg)',
          boxShadow: 'var(--shadow-sm)',
          border: '1px solid var(--color-border)',
          overflow: 'hidden',
        }}
      >
        {isDateRangeInvalid ? (
          <div
            data-testid="verification-history-invalid-date-range"
            style={{ padding: 'var(--space-8)', textAlign: 'center' }}
          >
            <AlertTriangle size={32} color="var(--color-error-dark)" style={{ marginBottom: 'var(--space-2)' }} />
            <p style={{ color: 'var(--color-status-danger-text)', margin: '0 0 var(--space-3)', fontWeight: 600 }}>
              End date cannot be earlier than the start date. Please select a valid date range.
            </p>
            <button
              type="button"
              onClick={resetDateFilters}
              style={{
                padding: '6px 14px',
                backgroundColor: 'var(--color-primary)',
                color: '#fff',
                border: 'none',
                borderRadius: 'var(--radius-md)',
                fontWeight: 600,
                cursor: 'pointer',
              }}
            >
              Reset Dates
            </button>
          </div>
        ) : isLoading && !data ? (
          <div style={{ padding: 'var(--space-12)' }}>
            <LoadingSpinner message="Loading chronological verification history..." />
          </div>
        ) : isError && !data ? (
          <div style={{ padding: 'var(--space-8)', textAlign: 'center' }}>
            <AlertTriangle size={36} color="var(--color-error-dark)" style={{ marginBottom: 'var(--space-2)' }} />
            <p style={{ color: 'var(--color-status-danger-text)', marginBottom: 'var(--space-3)' }}>
              {errorMessage}
            </p>
            <button
              type="button"
              onClick={() => refetch()}
              style={{
                padding: '6px 14px',
                backgroundColor: 'var(--color-primary)',
                color: '#fff',
                border: 'none',
                borderRadius: 'var(--radius-md)',
                fontWeight: 600,
                cursor: 'pointer',
              }}
            >
              Retry
            </button>
          </div>
        ) : backendDependencyNotice ? (
          <div
            data-testid="verification-history-backend-blocker"
            style={{
              padding: 'var(--space-10) var(--space-6)',
              textAlign: 'center',
              color: 'var(--color-text-secondary)',
            }}
          >
            <Lock size={40} color="var(--color-status-warning-text)" style={{ marginBottom: 'var(--space-3)' }} />
            <h3 style={{ fontSize: 'var(--font-size-md)', fontWeight: 700, color: 'var(--color-navy)', margin: '0 0 8px' }}>
              Backend Verification History Endpoint Unavailable
            </h3>
            <p style={{ fontSize: 'var(--font-size-xs)', color: 'var(--color-text-secondary)', maxWidth: '580px', margin: '0 auto' }}>
              {backendDependencyNotice}
            </p>
          </div>
        ) : entries.length === 0 ? (
          <div style={{ padding: 'var(--space-12)', textAlign: 'center', color: 'var(--color-text-secondary)' }}>
            <History size={44} color="var(--color-text-tertiary)" style={{ marginBottom: 'var(--space-3)' }} />
            <h3 style={{ fontSize: 'var(--font-size-md)', fontWeight: 700, color: 'var(--color-text-primary)', margin: '0 0 6px' }}>
              No Verification History Found
            </h3>
            <p style={{ fontSize: 'var(--font-size-xs)', color: 'var(--color-text-tertiary)', maxWidth: '400px', margin: '0 auto' }}>
              No recorded verification events match the active search or filters.
            </p>
          </div>
        ) : isMobile ? (
          <div
            data-testid="verification-history-mobile-cards"
            style={{ display: 'flex', flexDirection: 'column', gap: 'var(--space-3)', padding: 'var(--space-3)' }}
          >
            {entries.map((entry) => (
              <div
                key={entry.id}
                data-testid={`history-row-${entry.id}`}
                style={{
                  border: '1px solid var(--color-border)',
                  borderRadius: 'var(--radius-md)',
                  padding: 'var(--space-3)',
                  backgroundColor: 'var(--color-surface)',
                  display: 'flex',
                  flexDirection: 'column',
                  gap: 'var(--space-2)',
                }}
              >
                <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'flex-start', gap: 'var(--space-2)', flexWrap: 'wrap' }}>
                  <div style={{ minWidth: 0, flex: '1 1 160px' }}>
                    <div style={{ fontWeight: 700, fontSize: 'var(--font-size-sm)', color: 'var(--color-text-primary)', overflowWrap: 'anywhere' }}>
                      {entry.workerName}
                    </div>
                    <div style={{ fontSize: '11px', color: 'var(--color-text-tertiary)', fontFamily: 'monospace', overflowWrap: 'anywhere' }}>
                      Worker ID: {entry.workerId}
                    </div>
                    {entry.applicationReference && (
                      <div style={{ fontSize: '11px', color: 'var(--color-text-tertiary)', fontFamily: 'monospace', overflowWrap: 'anywhere' }}>
                        Application Reference: {entry.applicationReference}
                      </div>
                    )}
                  </div>
                  <StatusBadge status={entry.resultStatus} />
                </div>

                <div style={{ fontSize: 'var(--font-size-xs)', color: 'var(--color-text-primary)', fontWeight: 600 }}>
                  {entry.actionLabel}
                </div>

                <div style={{ display: 'flex', justifyContent: 'space-between', flexWrap: 'wrap', gap: '6px', fontSize: '11px', color: 'var(--color-text-secondary)', paddingTop: '4px', borderTop: '1px solid var(--color-border-subtle)' }}>
                  <span>
                    <strong>By:</strong> {entry.performedByName} ({entry.performedByRole})
                  </span>
                  <span title={entry.timestamp || undefined}>{entry.formattedTimestamp}</span>
                </div>
                {entry.previousStatus && (
                  <div style={{ fontSize: '11px', color: 'var(--color-text-tertiary)' }}>
                    {entry.previousStatus} → {entry.resultStatus}
                  </div>
                )}
              </div>
            ))}
          </div>
        ) : (
          <div style={{ overflowX: 'auto' }}>
            <table
              data-testid="verification-history-table"
              style={{ width: '100%', borderCollapse: 'collapse', textAlign: 'left', fontSize: 'var(--font-size-sm)' }}
            >
              <thead style={{ backgroundColor: 'var(--color-bg-subtle)', borderBottom: '1px solid var(--color-border)' }}>
                <tr>
                  <th style={{ padding: '10px 16px', fontSize: 'var(--font-size-xs)', fontWeight: 700, color: 'var(--color-text-secondary)', whiteSpace: 'nowrap' }}>
                    Date &amp; Time
                  </th>
                  <th style={{ padding: '10px 16px', fontSize: 'var(--font-size-xs)', fontWeight: 700, color: 'var(--color-text-secondary)', minWidth: '210px' }}>
                    Worker Name / Worker ID
                  </th>
                  <th style={{ padding: '10px 16px', fontSize: 'var(--font-size-xs)', fontWeight: 700, color: 'var(--color-text-secondary)', minWidth: '170px' }}>
                    Action Performed
                  </th>
                  <th style={{ padding: '10px 16px', fontSize: 'var(--font-size-xs)', fontWeight: 700, color: 'var(--color-text-secondary)', minWidth: '175px' }}>
                    Performed By
                  </th>
                  <th style={{ padding: '10px 16px', fontSize: 'var(--font-size-xs)', fontWeight: 700, color: 'var(--color-text-secondary)', whiteSpace: 'nowrap' }}>
                    Result
                  </th>
                </tr>
              </thead>
              <tbody>
                {entries.map((entry) => (
                  <tr
                    key={entry.id}
                    data-testid={`history-row-${entry.id}`}
                    style={{ borderBottom: '1px solid var(--color-border)' }}
                  >
                    <td style={{ padding: '12px 16px', whiteSpace: 'nowrap', fontSize: 'var(--font-size-xs)', color: 'var(--color-text-primary)', fontWeight: 500, verticalAlign: 'top' }}>
                      <span title={entry.timestamp || undefined}>{entry.formattedTimestamp}</span>
                    </td>
                    <td style={{ padding: '12px 16px', verticalAlign: 'top' }}>
                      <div style={{ fontWeight: 700, fontSize: 'var(--font-size-xs)', color: 'var(--color-text-primary)', lineHeight: 1.4 }}>
                        {entry.workerName}
                      </div>
                      <div style={{ fontSize: '11px', color: 'var(--color-text-tertiary)', marginTop: '2px', lineHeight: 1.35, wordBreak: 'break-all' }}>
                        Worker ID: <span style={{ fontFamily: 'monospace' }}>{entry.workerId}</span>
                      </div>
                      {entry.applicationReference && (
                        <div style={{ fontSize: '11px', color: 'var(--color-text-tertiary)', marginTop: '1px', lineHeight: 1.35, wordBreak: 'break-all', overflowWrap: 'anywhere' }}>
                          Application Reference: <span style={{ fontFamily: 'monospace' }}>{entry.applicationReference}</span>
                        </div>
                      )}
                    </td>
                    <td style={{ padding: '12px 16px', verticalAlign: 'top' }}>
                      <div style={{ fontWeight: 600, fontSize: 'var(--font-size-xs)', color: 'var(--color-text-primary)', whiteSpace: 'normal', lineHeight: 1.4 }}>
                        {entry.actionLabel}
                      </div>
                    </td>
                    <td style={{ padding: '12px 16px', verticalAlign: 'top', minWidth: '175px' }}>
                      <div style={{ fontWeight: 600, fontSize: 'var(--font-size-xs)', color: 'var(--color-text-primary)', lineHeight: 1.4 }}>
                        {entry.performedByName}
                      </div>
                      <div style={{ fontSize: '11px', color: 'var(--color-text-secondary)', marginTop: '2px', lineHeight: 1.35 }}>
                        {entry.performedByRole}
                      </div>
                    </td>
                    <td style={{ padding: '12px 16px', verticalAlign: 'top' }}>
                      <StatusBadge status={entry.resultStatus} />
                      {entry.previousStatus && (
                        <div style={{ fontSize: '11px', color: 'var(--color-text-tertiary)', marginTop: '2px' }}>
                          {entry.previousStatus} → {entry.resultStatus}
                        </div>
                      )}
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}

        {/* Pagination */}
        {!isDateRangeInvalid && data && data.totalPages > 1 && (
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
              Page {data.page} of {data.totalPages} ({data.totalCount} total events)
            </span>
            <div style={{ display: 'flex', gap: 'var(--space-2)' }}>
              <button
                type="button"
                disabled={data.page <= 1}
                onClick={() => setCurrentPage((p) => Math.max(p - 1, 1))}
                style={{
                  padding: '4px 10px',
                  borderRadius: 'var(--radius-md)',
                  border: '1px solid var(--color-border)',
                  backgroundColor: 'var(--color-surface)',
                  cursor: data.page <= 1 ? 'not-allowed' : 'pointer',
                  display: 'inline-flex',
                  alignItems: 'center',
                  gap: '4px',
                  fontSize: 'var(--font-size-xs)',
                }}
              >
                <ChevronLeft size={14} /> Prev
              </button>
              <button
                type="button"
                disabled={data.page >= data.totalPages}
                onClick={() => setCurrentPage((p) => Math.min(p + 1, data.totalPages))}
                style={{
                  padding: '4px 10px',
                  borderRadius: 'var(--radius-md)',
                  border: '1px solid var(--color-border)',
                  backgroundColor: 'var(--color-surface)',
                  cursor: data.page >= data.totalPages ? 'not-allowed' : 'pointer',
                  display: 'inline-flex',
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
    </div>
  );
};
