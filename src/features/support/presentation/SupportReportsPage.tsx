import React, { useEffect, useMemo, useState } from 'react';
import { useQuery } from '@tanstack/react-query';
import {
  AlertCircle,
  AlertTriangle,
  CheckCircle2,
  ChevronLeft,
  ChevronRight,
  Download,
  Inbox,
  Info,
  LifeBuoy,
  RefreshCw,
  ShieldAlert,
} from 'lucide-react';
import { useAuthStore } from '../../../core/auth/authStore';
import { PERMISSIONS, hasPermission } from '../../../core/rbac/permissions';
import { NoAccessView } from '../../../shared/components/NoAccessView/NoAccessView';
import { LoadingSpinner } from '../../../shared/components/LoadingSpinner/LoadingSpinner';
import { KPICard } from '../../../shared/components/KPICard/KPICard';
import { CustomSelect } from '../../../components/common/CustomSelect';
import { DonutChart } from '../../dashboard/presentation/analytics/charts/DonutChart';
import { HorizontalBarChart } from '../../dashboard/presentation/analytics/charts/HorizontalBarChart';
import { supportRepository } from '../data/supportRepository';
import { SupportTicketDetail } from '../domain/types';
import {
  SupportReportFilters,
  SupportReportPeriodPreset,
  SupportReportSectionId,
  SupportReportTableSection,
  buildSupportReportsBundle,
  resolveSupportReportDateRange,
} from '../domain/supportReports';
import {
  generateAllSupportReportsExcelBuffer,
  generateSupportSectionExcelBuffer,
  getSupportReportExcelFilename,
} from '../utils/supportReportExport';
import { reportRepository, getTodayISTDateString } from '../../reports/data/reportRepository';
import type { ReportItem } from '../../reports/domain/types';

function triggerXlsxDownload(buffer: Uint8Array, fileName: string): void {
  if (typeof window === 'undefined' || typeof window.URL?.createObjectURL !== 'function') {
    return;
  }
  const blob = new window.Blob([buffer.buffer as ArrayBuffer], {
    type: 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet',
  });
  const url = window.URL.createObjectURL(blob);
  const link = document.createElement('a');
  link.href = url;
  link.setAttribute('download', fileName);
  document.body.appendChild(link);
  link.click();
  document.body.removeChild(link);
  if (typeof window.URL?.revokeObjectURL === 'function') {
    window.URL.revokeObjectURL(url);
  }
}

const DEFAULT_FILTERS: SupportReportFilters = {
  period: 'ALL_TIME',
  from: '',
  to: '',
  category: 'ALL',
  complainantType: 'ALL',
  priority: 'ALL',
};

type SelectableReportId = Exclude<SupportReportSectionId, 'status'>;

const REPORT_OPTIONS: Array<{ value: SelectableReportId; label: string }> = [
  { value: 'overview', label: 'Support Overview' },
  { value: 'resolution', label: 'Resolution Report' },
  { value: 'escalation', label: 'Escalation Report' },
  { value: 'sla', label: 'SLA Performance Report' },
  { value: 'activity', label: 'Support Activity Report' },
];

const surfaceCardStyle: React.CSSProperties = {
  backgroundColor: 'var(--color-bg-surface)',
  border: '1px solid var(--color-border)',
  borderRadius: 'var(--radius-lg)',
  padding: 'var(--space-5)',
  boxShadow: 'var(--shadow-sm)',
  display: 'flex',
  flexDirection: 'column',
  gap: 'var(--space-4)',
  minWidth: 0,
};

interface PaginatedReportTableProps {
  columns: string[];
  rows: Array<Record<string, string | number>>;
  emptyText: string;
  ariaLabel: string;
  pageSize?: number;
  resetKey: string;
}

const PaginatedReportTable: React.FC<PaginatedReportTableProps> = ({
  columns,
  rows,
  emptyText,
  ariaLabel,
  pageSize = 10,
  resetKey,
}) => {
  const [page, setPage] = useState(1);

  useEffect(() => {
    setPage(1);
  }, [resetKey]);

  const totalPages = Math.max(1, Math.ceil(rows.length / pageSize));
  const safePage = Math.min(Math.max(1, page), totalPages);
  const startIdx = (safePage - 1) * pageSize;
  const visibleRows = rows.slice(startIdx, startIdx + pageSize);

  return (
    <div
      style={{
        border: '1px solid var(--color-border)',
        borderRadius: 'var(--radius-md)',
        overflow: 'hidden',
        backgroundColor: 'var(--color-bg-surface)',
      }}
    >
      <div
        className="table-responsive-container"
        tabIndex={0}
        role="region"
        aria-label={ariaLabel}
        style={{ overflowX: 'auto', width: '100%' }}
      >
        <table style={{ width: '100%', borderCollapse: 'collapse', fontSize: 'var(--font-size-xs)', textAlign: 'left' }}>
          <thead>
            <tr style={{ backgroundColor: 'var(--color-bg-app)', borderBottom: '1px solid var(--color-border)' }}>
              {columns.map((col) => (
                <th
                  key={col}
                  style={{
                    padding: '10px 12px',
                    fontWeight: 700,
                    color: 'var(--color-text-secondary)',
                    whiteSpace: 'nowrap',
                  }}
                >
                  {col}
                </th>
              ))}
            </tr>
          </thead>
          <tbody>
            {visibleRows.length === 0 ? (
              <tr>
                <td
                  colSpan={columns.length}
                  style={{ padding: 'var(--space-5)', textAlign: 'center', color: 'var(--color-text-muted)' }}
                >
                  {emptyText}
                </td>
              </tr>
            ) : (
              visibleRows.map((row, idx) => (
                <tr
                  key={startIdx + idx}
                  style={{
                    borderBottom: '1px solid var(--color-border-subtle)',
                    backgroundColor: idx % 2 === 0 ? 'var(--color-bg-surface)' : 'var(--color-bg-app)',
                  }}
                >
                  {columns.map((col) => (
                    <td
                      key={col}
                      style={{
                        padding: '9px 12px',
                        color: 'var(--color-text-primary)',
                        fontWeight: col === 'Ticket ID' || col === 'Service Category' || col === 'Priority' ? 600 : 400,
                        whiteSpace: col === 'Resolution Summary' ? 'normal' : 'nowrap',
                        maxWidth: col === 'Resolution Summary' ? '320px' : undefined,
                      }}
                    >
                      {row[col] ?? '—'}
                    </td>
                  ))}
                </tr>
              ))
            )}
          </tbody>
        </table>
      </div>

      {rows.length > pageSize && (
        <div
          style={{
            padding: '8px 12px',
            borderTop: '1px solid var(--color-border-subtle)',
            backgroundColor: 'var(--color-bg-app)',
            display: 'flex',
            justifyContent: 'space-between',
            alignItems: 'center',
            gap: '8px',
            fontSize: '11px',
            color: 'var(--color-text-secondary)',
          }}
        >
          <span>
            Showing {startIdx + 1}–{Math.min(startIdx + pageSize, rows.length)} of {rows.length}
          </span>
          <div style={{ display: 'inline-flex', alignItems: 'center', gap: '6px' }}>
            <button
              type="button"
              onClick={() => setPage((p) => Math.max(1, p - 1))}
              disabled={safePage <= 1}
              aria-label="Previous report page"
              style={{
                display: 'inline-flex',
                alignItems: 'center',
                gap: '3px',
                padding: '4px 8px',
                borderRadius: 'var(--radius-sm)',
                border: '1px solid var(--color-border)',
                backgroundColor: 'var(--color-bg-surface)',
                color: 'var(--color-text-primary)',
                cursor: safePage <= 1 ? 'not-allowed' : 'pointer',
                opacity: safePage <= 1 ? 0.5 : 1,
                fontSize: '11px',
                fontWeight: 600,
              }}
            >
              <ChevronLeft size={12} /> Prev
            </button>
            <span style={{ fontWeight: 600 }}>
              {safePage} / {totalPages}
            </span>
            <button
              type="button"
              onClick={() => setPage((p) => Math.min(totalPages, p + 1))}
              disabled={safePage >= totalPages}
              aria-label="Next report page"
              style={{
                display: 'inline-flex',
                alignItems: 'center',
                gap: '3px',
                padding: '4px 8px',
                borderRadius: 'var(--radius-sm)',
                border: '1px solid var(--color-border)',
                backgroundColor: 'var(--color-bg-surface)',
                color: 'var(--color-text-primary)',
                cursor: safePage >= totalPages ? 'not-allowed' : 'pointer',
                opacity: safePage >= totalPages ? 0.5 : 1,
                fontSize: '11px',
                fontWeight: 600,
              }}
            >
              Next <ChevronRight size={12} />
            </button>
          </div>
        </div>
      )}
    </div>
  );
};

async function fetchCompleteTicketDataset(): Promise<{ items: SupportTicketDetail[]; totalCount: number }> {
  if (typeof supportRepository.getAllTickets === 'function') {
    return supportRepository.getAllTickets();
  }

  const firstPage = await supportRepository.getTickets({ page: 1, pageSize: 100 });
  const combined = [...firstPage.items];
  const seen = new Set(combined.map((t) => t.id));
  const totalPages = Math.max(1, firstPage.totalPages || 1);

  for (let p = 2; p <= totalPages; p += 1) {
    const nextPage = await supportRepository.getTickets({ page: p, pageSize: 100 });
    for (const item of nextPage.items) {
      if (!seen.has(item.id)) {
        seen.add(item.id);
        combined.push(item);
      }
    }
  }

  return {
    items: combined,
    totalCount: Math.max(firstPage.totalCount || 0, combined.length),
  };
}

function getActiveTableForSection(section: SupportReportTableSection): {
  columns: string[];
  rows: Array<Record<string, string | number>>;
} {
  if (
    section.id !== 'overview' &&
    section.id !== 'sla' &&
    section.detailColumns &&
    section.detailRows &&
    section.detailRows.length > 0
  ) {
    return {
      columns: section.detailColumns,
      rows: section.detailRows,
    };
  }
  return {
    columns: section.columns,
    rows: section.rows,
  };
}

export const SupportReportsPage: React.FC = () => {
  const user = useAuthStore((s) => s.user);
  const canViewSupport = hasPermission(user?.permissions, PERMISSIONS.SUPPORT_VIEW);
  const canViewPlatformReports = hasPermission(user?.permissions, PERMISSIONS.REPORTS_VIEW);

  const [filters, setFilters] = useState<SupportReportFilters>(DEFAULT_FILTERS);
  const [selectedReportId, setSelectedReportId] = useState<SelectableReportId>('overview');
  const [exportingKey, setExportingKey] = useState<string | null>(null);
  const [exportFeedback, setExportFeedback] = useState<{ type: 'success' | 'error'; message: string } | null>(null);

  const {
    data: ticketsData,
    isLoading,
    isFetching,
    isError,
    error,
    refetch,
  } = useQuery({
    queryKey: ['support', 'reports', 'tickets-dataset'],
    queryFn: fetchCompleteTicketDataset,
    enabled: canViewSupport,
  });

  // Reuse FR-RPT-011 endpoint only when server-issued permissions include report.view
  const backendReport11DateRange = useMemo(() => {
    const resolved = resolveSupportReportDateRange(filters);
    if (resolved) return resolved;
    const today = getTodayISTDateString();
    return { from: `${today.slice(0, 4)}-01-01`, to: today };
  }, [filters]);

  const { data: backendReport11 } = useQuery<ReportItem | null>({
    queryKey: ['support', 'reports', 'fr-rpt-011', backendReport11DateRange.from, backendReport11DateRange.to],
    queryFn: async () => {
      return reportRepository.getReportById('support-tickets', {
        from: backendReport11DateRange.from,
        to: backendReport11DateRange.to,
        interval: 'month',
      });
    },
    enabled: canViewSupport && canViewPlatformReports,
    retry: false,
  });

  const allTickets = useMemo(() => ticketsData?.items ?? [], [ticketsData?.items]);

  const bundle = useMemo(
    () =>
      buildSupportReportsBundle(allTickets, filters, {
        backendReport11: canViewPlatformReports ? backendReport11 ?? null : null,
      }),
    [allTickets, filters, canViewPlatformReports, backendReport11]
  );

  const selectedSection = useMemo<SupportReportTableSection>(() => {
    switch (selectedReportId) {
      case 'resolution':
        return bundle.resolutionReport;
      case 'escalation':
        return bundle.escalationReport;
      case 'sla':
        return bundle.slaReport;
      case 'activity':
        return bundle.activityReport;
      case 'overview':
      default:
        return bundle.overview;
    }
  }, [bundle, selectedReportId]);

  const statusChartSegments = useMemo(
    () =>
      bundle.statusReport.distributionSegments.map((seg) => ({
        ...seg,
        label: seg.id === 'OPEN' ? 'Open' : seg.label,
      })),
    [bundle.statusReport.distributionSegments]
  );

  if (!canViewSupport) {
    return <NoAccessView moduleName="Support Reports" requiredPermission={PERMISSIONS.SUPPORT_VIEW} />;
  }

  if (isLoading) {
    return <LoadingSpinner message="Loading Support Reports..." />;
  }

  if (isError) {
    return (
      <div
        style={{
          padding: 'var(--space-6)',
          maxWidth: '680px',
          margin: 'var(--space-6) auto',
          backgroundColor: 'var(--color-bg-surface)',
          border: '1px solid var(--color-status-danger-border)',
          borderRadius: 'var(--radius-lg)',
          textAlign: 'center',
        }}
      >
        <AlertCircle size={30} color="var(--color-error)" style={{ margin: '0 auto var(--space-3)' }} />
        <h2 style={{ fontSize: 'var(--font-size-lg)', fontWeight: 700, color: 'var(--color-navy)', margin: '0 0 8px' }}>
          Failed to Load Support Reports
        </h2>
        <p style={{ fontSize: 'var(--font-size-sm)', color: 'var(--color-text-secondary)', marginBottom: 'var(--space-4)' }}>
          {error instanceof Error ? error.message : 'Unable to retrieve support ticket records.'}
        </p>
        <button
          type="button"
          onClick={() => refetch()}
          style={{
            padding: '8px 16px',
            backgroundColor: 'var(--color-primary)',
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
    );
  }

  const totalCount = bundle.filteredTickets.length;
  const openCount = statusChartSegments.find((s) => s.id === 'OPEN')?.value ?? 0;
  const escalatedCount = statusChartSegments.find((s) => s.id === 'ESCALATED')?.value ?? 0;
  const resolvedCount = statusChartSegments.find((s) => s.id === 'RESOLVED')?.value ?? 0;

  const handleExportSelected = async () => {
    setExportingKey(selectedSection.id);
    setExportFeedback(null);
    try {
      const buffer = await generateSupportSectionExcelBuffer(selectedSection, filters);
      const fileName = getSupportReportExcelFilename(selectedSection.id);
      triggerXlsxDownload(buffer, fileName);
      setExportFeedback({ type: 'success', message: `Exported ${fileName}` });
    } catch (err) {
      setExportFeedback({
        type: 'error',
        message: err instanceof Error ? err.message : `Failed to export ${selectedSection.title}.`,
      });
    } finally {
      setExportingKey(null);
    }
  };

  const handleExportAll = async () => {
    setExportingKey('all');
    setExportFeedback(null);
    try {
      const buffer = await generateAllSupportReportsExcelBuffer(bundle, filters);
      const fileName = getSupportReportExcelFilename('all');
      triggerXlsxDownload(buffer, fileName);
      setExportFeedback({ type: 'success', message: `Exported consolidated workbook (${fileName})` });
    } catch (err) {
      setExportFeedback({
        type: 'error',
        message: err instanceof Error ? err.message : 'Failed to export Support Reports workbook.',
      });
    } finally {
      setExportingKey(null);
    }
  };

  const activeTable = getActiveTableForSection(selectedSection);

  return (
    <div
      style={{
        display: 'flex',
        flexDirection: 'column',
        gap: 'var(--space-5)',
        maxWidth: '1320px',
        width: '100%',
        margin: '0 auto',
      }}
    >
      {/* Header */}
      <div
        style={{
          display: 'flex',
          justifyContent: 'space-between',
          alignItems: 'flex-start',
          flexWrap: 'wrap',
          gap: 'var(--space-3)',
        }}
      >
        <div>
          <h1 style={{ fontSize: 'var(--font-size-3xl)', fontWeight: 700, color: 'var(--color-navy)', margin: 0 }}>
            Support Reports
          </h1>
          <p style={{ fontSize: 'var(--font-size-sm)', color: 'var(--color-text-secondary)', marginTop: 'var(--space-1)' }}>
            Ticket performance overview and downloadable Excel reports.
          </p>
        </div>

        <div style={{ display: 'flex', alignItems: 'center', gap: 'var(--space-2)', flexWrap: 'wrap' }}>
          <button
            type="button"
            onClick={() => refetch()}
            disabled={isFetching}
            aria-label="Refresh Support Reports"
            style={{
              display: 'inline-flex',
              alignItems: 'center',
              gap: '6px',
              padding: '8px 14px',
              borderRadius: 'var(--radius-md)',
              backgroundColor: 'var(--color-bg-surface)',
              color: 'var(--color-text-primary)',
              border: '1px solid var(--color-border)',
              fontSize: 'var(--font-size-xs)',
              fontWeight: 600,
              cursor: isFetching ? 'not-allowed' : 'pointer',
              opacity: isFetching ? 0.7 : 1,
            }}
          >
            <RefreshCw size={14} className={isFetching ? 'animate-spin' : ''} />
            <span>{isFetching ? 'Refreshing...' : 'Refresh'}</span>
          </button>

          <button
            type="button"
            onClick={handleExportAll}
            disabled={exportingKey !== null}
            aria-label="Export All Support Reports (.xlsx)"
            data-testid="export-all-support-reports-xlsx"
            style={{
              display: 'inline-flex',
              alignItems: 'center',
              gap: '6px',
              padding: '8px 14px',
              borderRadius: 'var(--radius-md)',
              backgroundColor: 'var(--color-bg-surface)',
              color: 'var(--color-text-primary)',
              border: '1px solid var(--color-border)',
              fontSize: 'var(--font-size-xs)',
              fontWeight: 600,
              cursor: exportingKey !== null ? 'not-allowed' : 'pointer',
              opacity: exportingKey !== null ? 0.7 : 1,
            }}
          >
            <Download size={14} />
            <span>{exportingKey === 'all' ? 'Exporting...' : 'Export All (.xlsx)'}</span>
          </button>
        </div>
      </div>

      {/* Export Feedback */}
      {exportFeedback && (
        <div
          role="status"
          style={{
            padding: '10px 14px',
            borderRadius: 'var(--radius-md)',
            backgroundColor:
              exportFeedback.type === 'error'
                ? 'var(--color-status-danger-bg)'
                : 'var(--color-status-success-bg)',
            border: `1px solid ${
              exportFeedback.type === 'error'
                ? 'var(--color-status-danger-border)'
                : 'var(--color-status-success-border)'
            }`,
            color:
              exportFeedback.type === 'error'
                ? 'var(--color-status-danger-text)'
                : 'var(--color-status-success-text)',
            fontSize: 'var(--font-size-xs)',
            fontWeight: 600,
            display: 'flex',
            alignItems: 'center',
            gap: '8px',
          }}
        >
          {exportFeedback.type === 'error' ? <AlertTriangle size={15} /> : <CheckCircle2 size={15} />}
          <span>{exportFeedback.message}</span>
        </div>
      )}

      {/* 1. Primary 4 KPI Cards */}
      <div
        className="kpi-grid"
        data-testid="support-reports-kpi-grid"
        style={{
          display: 'grid',
          gridTemplateColumns: 'repeat(auto-fit, minmax(min(100%, 210px), 1fr))',
          gap: 'var(--space-4)',
        }}
      >
        <KPICard
          title="Total Tickets"
          value={totalCount}
          subtitle="All tickets in period"
          icon={LifeBuoy}
        />
        <KPICard
          title="Open Tickets"
          value={openCount}
          subtitle="Awaiting triage"
          icon={Inbox}
        />
        <KPICard
          title="Escalated Tickets"
          value={escalatedCount}
          subtitle="Handed off to Operations"
          icon={ShieldAlert}
        />
        <KPICard
          title="Resolved Tickets"
          value={resolvedCount}
          subtitle="Closed & resolved cases"
          icon={CheckCircle2}
        />
      </div>

      {/* 2. Ticket Status Overview */}
      <section style={surfaceCardStyle} aria-label="Ticket Status Overview" data-testid="ticket-status-overview">
        <div>
          <h2 style={{ fontSize: 'var(--font-size-md)', fontWeight: 700, color: 'var(--color-navy)', margin: 0 }}>
            Ticket Status Overview
          </h2>
          <p style={{ fontSize: 'var(--font-size-xs)', color: 'var(--color-text-secondary)', margin: '4px 0 0' }}>
            Distribution across Open, In Investigation, Escalated, and Resolved tickets.
          </p>
        </div>

        <DonutChart
          segments={statusChartSegments}
          centerLabel="Tickets"
          ariaLabel="Ticket Status Overview Chart"
          emptyMessage="No tickets match the selected period."
        />
      </section>

      {/* 3 & 4. Individual Report Selector + Single Prominent Export Excel */}
      <section
        style={surfaceCardStyle}
        aria-label={selectedSection.title}
        data-testid={`support-report-section-${selectedSection.id}`}
      >
        <div
          style={{
            display: 'flex',
            flexWrap: 'wrap',
            alignItems: 'flex-end',
            justifyContent: 'space-between',
            gap: 'var(--space-3)',
            paddingBottom: 'var(--space-3)',
            borderBottom: '1px solid var(--color-border-subtle)',
          }}
        >
          <div style={{ display: 'flex', flexWrap: 'wrap', alignItems: 'flex-end', gap: 'var(--space-3)' }}>
            <div style={{ display: 'flex', flexDirection: 'column', gap: '4px', minWidth: '230px' }}>
              <span style={{ fontSize: '11px', fontWeight: 700, color: 'var(--color-text-secondary)' }}>
                SELECT REPORT
              </span>
              <CustomSelect
                value={selectedReportId}
                onChange={(val) => setSelectedReportId(val as SelectableReportId)}
                options={REPORT_OPTIONS}
                ariaLabel="Select support report"
                testId="support-report-selector"
                minWidth="230px"
              />
            </div>

            <div style={{ display: 'flex', flexDirection: 'column', gap: '4px', minWidth: '180px' }}>
              <span style={{ fontSize: '11px', fontWeight: 700, color: 'var(--color-text-secondary)' }}>
                PERIOD
              </span>
              <CustomSelect
                value={filters.period}
                onChange={(val) =>
                  setFilters((prev) => ({ ...prev, period: val as SupportReportPeriodPreset }))
                }
                options={[
                  { value: 'ALL_TIME', label: 'All Recorded Tickets' },
                  { value: 'LAST_7_DAYS', label: 'Last 7 Days' },
                  { value: 'LAST_30_DAYS', label: 'Last 30 Days' },
                  { value: 'LAST_90_DAYS', label: 'Last 90 Days' },
                  { value: 'YEAR_TO_DATE', label: 'Year to Date' },
                  { value: 'CUSTOM', label: 'Custom Date Range' },
                ]}
                ariaLabel="Reporting period filter"
                testId="support-reports-period-filter"
                minWidth="180px"
              />
            </div>

            {filters.period === 'CUSTOM' && (
              <>
                <div style={{ display: 'flex', flexDirection: 'column', gap: '4px' }}>
                  <label
                    htmlFor="support-report-from"
                    style={{ fontSize: '11px', fontWeight: 700, color: 'var(--color-text-secondary)' }}
                  >
                    FROM (IST)
                  </label>
                  <input
                    id="support-report-from"
                    type="date"
                    value={filters.from}
                    onChange={(e) => setFilters((prev) => ({ ...prev, from: e.target.value }))}
                    style={{
                      height: '36px',
                      padding: '0 10px',
                      borderRadius: 'var(--radius-md)',
                      border: '1px solid var(--color-border)',
                      backgroundColor: 'var(--color-bg-surface)',
                      fontSize: 'var(--font-size-xs)',
                    }}
                  />
                </div>
                <div style={{ display: 'flex', flexDirection: 'column', gap: '4px' }}>
                  <label
                    htmlFor="support-report-to"
                    style={{ fontSize: '11px', fontWeight: 700, color: 'var(--color-text-secondary)' }}
                  >
                    TO (IST)
                  </label>
                  <input
                    id="support-report-to"
                    type="date"
                    value={filters.to}
                    onChange={(e) => setFilters((prev) => ({ ...prev, to: e.target.value }))}
                    style={{
                      height: '36px',
                      padding: '0 10px',
                      borderRadius: 'var(--radius-md)',
                      border: '1px solid var(--color-border)',
                      backgroundColor: 'var(--color-bg-surface)',
                      fontSize: 'var(--font-size-xs)',
                    }}
                  />
                </div>
              </>
            )}
          </div>

          <button
            type="button"
            onClick={handleExportSelected}
            disabled={exportingKey !== null}
            aria-label={`Export ${selectedSection.title} to Excel`}
            data-testid="export-selected-report-xlsx"
            style={{
              display: 'inline-flex',
              alignItems: 'center',
              gap: '6px',
              height: '36px',
              padding: '0 16px',
              borderRadius: 'var(--radius-md)',
              backgroundColor: 'var(--color-primary)',
              color: '#ffffff',
              border: 'none',
              fontSize: 'var(--font-size-xs)',
              fontWeight: 600,
              cursor: exportingKey !== null ? 'not-allowed' : 'pointer',
              opacity: exportingKey !== null ? 0.75 : 1,
              whiteSpace: 'nowrap',
            }}
          >
            <Download size={14} />
            <span>{exportingKey === selectedSection.id ? 'Exporting...' : 'Export Excel'}</span>
          </button>
        </div>

        {/* Selected Report Heading */}
        <div>
          <h2 style={{ fontSize: 'var(--font-size-lg)', fontWeight: 700, color: 'var(--color-navy)', margin: 0 }}>
            {selectedSection.title}
          </h2>
          <p style={{ fontSize: 'var(--font-size-xs)', color: 'var(--color-text-secondary)', margin: '4px 0 0' }}>
            {selectedSection.subtitle}
          </p>
        </div>

        {/* Compact Metric Strip for Selected Report */}
        <div
          style={{
            display: 'flex',
            flexWrap: 'wrap',
            gap: 'var(--space-4)',
            padding: '10px 14px',
            borderRadius: 'var(--radius-md)',
            backgroundColor: 'var(--color-bg-app)',
            border: '1px solid var(--color-border-subtle)',
          }}
        >
          {selectedSection.metrics.map((m) => (
            <div key={m.label} style={{ minWidth: '120px' }}>
              <div style={{ fontSize: '11px', color: 'var(--color-text-secondary)', fontWeight: 500 }}>
                {m.label}
              </div>
              <div style={{ fontSize: 'var(--font-size-md)', fontWeight: 700, color: 'var(--color-navy)' }}>
                {m.value}
              </div>
            </div>
          ))}
        </div>

        {/* Optional SLA Chart when SLA Performance Report is selected */}
        {selectedSection.id === 'sla' && (
          <HorizontalBarChart
            items={bundle.slaReport.slaBars}
            showRank={false}
            ariaLabel="SLA Performance Breakdown Chart"
            emptyMessage="No SLA records available for the selected period."
          />
        )}

        {/* Single Clean Paginated Table */}
        <PaginatedReportTable
          columns={activeTable.columns}
          rows={activeTable.rows}
          emptyText={`No ${selectedSection.title.toLowerCase()} records match the selected period.`}
          ariaLabel={`${selectedSection.title} table`}
          resetKey={`${selectedSection.id}-${filters.period}-${filters.from}-${filters.to}`}
        />

        {selectedSection.unavailableNote && (
          <div
            style={{
              display: 'flex',
              alignItems: 'flex-start',
              gap: '8px',
              padding: '8px 12px',
              borderRadius: 'var(--radius-md)',
              backgroundColor: 'var(--color-bg-app)',
              border: '1px solid var(--color-border-subtle)',
              color: 'var(--color-text-secondary)',
              fontSize: '12px',
              lineHeight: 1.4,
            }}
          >
            <Info size={14} style={{ flexShrink: 0, marginTop: '2px' }} />
            <span>{selectedSection.unavailableNote}</span>
          </div>
        )}
      </section>
    </div>
  );
};
