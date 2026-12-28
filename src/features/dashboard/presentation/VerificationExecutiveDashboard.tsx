import React from 'react';
import { useQuery, useQueryClient } from '@tanstack/react-query';
import {
  FileText,
  RefreshCw,
  CheckCircle2,
  AlertTriangle,
  ArrowRight,
  Clock,
  Shield,
  AlertCircle,
  Users,
} from 'lucide-react';
import { useNavigate } from 'react-router-dom';
import {
  clearDashboardQueueCache,
  clearDashboardWorkerCountCache,
  dashboardRepository,
  sortRecentAttentionBySubmissionDesc,
  VERIFICATION_RECENT_APPLICATIONS_LIMIT,
} from '../data/dashboardRepository';
import { VerificationAttentionApplication } from '../domain/types';
import { KPICard } from '../../../shared/components/KPICard/KPICard';
import { StatusBadge } from '../../../shared/components/StatusBadge/StatusBadge';
import { LoadingSpinner } from '../../../shared/components/LoadingSpinner/LoadingSpinner';
import { NoAccessView } from '../../../shared/components/NoAccessView/NoAccessView';
import { HorizontalBarChart } from './analytics/charts/HorizontalBarChart';
import { formatRegistrationDateIST } from '../../../shared/formatters/dateTime';
import { useAuthStore } from '../../../core/auth/authStore';
import { PERMISSIONS, hasPermission } from '../../../core/rbac/permissions';
import { clearWorkerEnrichmentCache } from '../../verification/data/verificationRepository';
import { useIsMobile } from '../../../shared/hooks/useIsMobile';

export const VerificationExecutiveDashboard: React.FC = () => {
  const navigate = useNavigate();
  const queryClient = useQueryClient();
  const { user } = useAuthStore();
  const isMobile = useIsMobile(767);

  const canViewDashboard = !user || hasPermission(user?.permissions, PERMISSIONS.DASHBOARD_VIEW);
  const [refreshFeedback, setRefreshFeedback] = React.useState<{ type: 'success' | 'error'; message: string } | null>(null);
  const refreshInFlightRef = React.useRef(false);

  const { data, isLoading, isError, error, refetch, isFetching } = useQuery({
    queryKey: ['dashboard', 'verification-exec'],
    queryFn: () => dashboardRepository.getVerificationExecutiveDashboard(),
    staleTime: 1000 * 60, // Display cached real data immediately on return, refresh in background once stale
    refetchOnMount: true,
    enabled: canViewDashboard,
  });

  const handleRefresh = async () => {
    if (isFetching || refreshInFlightRef.current) return;
    refreshInFlightRef.current = true;
    setRefreshFeedback(null);
    clearDashboardQueueCache();
    clearDashboardWorkerCountCache();
    clearWorkerEnrichmentCache();
    try {
      const [result] = await Promise.all([
        refetch(),
        queryClient.invalidateQueries({ queryKey: ['dashboard'], refetchType: 'none' }),
        queryClient.invalidateQueries({ queryKey: ['verification'], refetchType: 'none' }),
      ]);
      if (result && result.isError) {
        const msg = result.error instanceof Error ? result.error.message : 'Unable to refresh Verification Console.';
        setRefreshFeedback({ type: 'error', message: msg });
        return;
      }
      setRefreshFeedback({
        type: 'success',
        message: 'Verification dashboard metrics and queues refreshed with latest backend data.',
      });
    } catch (err) {
      setRefreshFeedback({
        type: 'error',
        message: err instanceof Error ? err.message : 'Unable to refresh Verification Console.',
      });
    } finally {
      refreshInFlightRef.current = false;
    }
  };

  const handleOpenDossier = (workerId: string) => {
    navigate(`/verification?workerId=${encodeURIComponent(workerId)}&dossierId=${encodeURIComponent(workerId)}`);
  };

  const handleOpenVerificationQueue = () => {
    navigate('/verification?status=PENDING_REVIEW');
  };

  if (!canViewDashboard) {
    return (
      <NoAccessView
        moduleName="Trust & Verification Executive Dashboard"
        requiredPermission={PERMISSIONS.DASHBOARD_VIEW}
      />
    );
  }

  if (isLoading) {
    return <LoadingSpinner message="Loading Trust & Verification Workstation..." />;
  }

  if (isError && !data) {
    const errorMessage =
      error instanceof Error ? error.message : 'Failed to load Verification Queue metrics.';

    return (
      <div style={{ textAlign: 'center', padding: 'var(--space-8)' }}>
        <p style={{ color: 'var(--color-status-danger-text)', marginBottom: 'var(--space-4)' }}>
          {errorMessage}
        </p>
        <button
          onClick={handleRefresh}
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

  if (!data) {
    return (
      <div style={{ textAlign: 'center', padding: 'var(--space-8)' }}>
        <p style={{ color: 'var(--color-text-secondary)', marginBottom: 'var(--space-4)' }}>
          No dashboard telemetry available.
        </p>
        <button
          onClick={handleRefresh}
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

  // Derive authoritative metrics without fabricating missing values
  const overview = {
    pendingApplications: data.overview?.pendingApplications ?? data.kpis.pendingReview ?? data.kpis.pendingKycSubmitted ?? null,
    inReview: data.overview?.inReview ?? data.kpis.inProgressReview ?? data.kpis.inReview ?? null,
    correctionsRequired: data.overview?.correctionsRequired ?? data.kpis.correctionsRequired ?? null,
    recheckDue: data.overview?.recheckDue ?? data.kpis.reCheckDue ?? null,
  };

  const statusDistribution = data.statusDistribution || [
    { status: 'PENDING_REVIEW', label: 'Pending Review', count: overview.pendingApplications ?? 0, color: '#F59E0B' },
    { status: 'IN_REVIEW', label: 'In Review', count: overview.inReview ?? 0, color: '#3B82F6' },
    { status: 'ACTION_REQUIRED', label: 'Corrections Required', count: overview.correctionsRequired ?? 0, color: '#F97316' },
    { status: 'REJECTED', label: 'Rejected', count: 0, color: '#EF4444' },
    { status: 'RECHECK_DUE', label: 'Re-check Due', count: overview.recheckDue ?? 0, color: '#8B5CF6' },
    { status: 'APPROVED', label: 'Approved', count: data.kpis.verifiedAndActiveWorkers ?? 0, color: '#10B981' },
  ];

  const sortedAttentionApplications = sortRecentAttentionBySubmissionDesc(
    data.recentAttentionApplications || []
  );
  const totalActionableApplications =
    typeof data.totalActionableApplications === 'number'
      ? Math.max(data.totalActionableApplications, sortedAttentionApplications.length)
      : sortedAttentionApplications.length;
  const recentAttentionApplications: VerificationAttentionApplication[] = sortedAttentionApplications.slice(
    0,
    VERIFICATION_RECENT_APPLICATIONS_LIMIT
  );
  const actionableBadgeLabel =
    totalActionableApplications > recentAttentionApplications.length
      ? `Showing ${recentAttentionApplications.length} of ${totalActionableApplications} Actionable`
      : `${recentAttentionApplications.length} Actionable`;

  return (
    <div style={{ display: 'flex', flexDirection: 'column', gap: 'var(--space-6)' }}>
      {/* Refresh Success / Failure Banner (BUG-036) */}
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

      {(isError || refreshFeedback?.type === 'error') && (
        <div
          role="alert"
          style={{
            display: 'flex',
            alignItems: 'center',
            justifyContent: 'space-between',
            flexWrap: 'wrap',
            gap: 'var(--space-3)',
            padding: 'var(--space-3) var(--space-4)',
            backgroundColor: 'var(--color-status-danger-bg)',
            border: '1px solid var(--color-status-danger-border)',
            borderRadius: 'var(--radius-md)',
            color: 'var(--color-status-danger-text)',
            fontSize: 'var(--font-size-xs)',
          }}
        >
          <div style={{ display: 'flex', alignItems: 'center', gap: 'var(--space-2)', minWidth: 0 }}>
            <AlertCircle size={16} style={{ flexShrink: 0 }} />
            <span>
              <strong>Refresh failed:</strong>{' '}
              {refreshFeedback?.type === 'error'
                ? refreshFeedback.message
                : (error instanceof Error ? error.message : 'Unable to connect to backend.')}{' '}
              Displaying previously cached metrics.
            </span>
          </div>
          <button
            type="button"
            onClick={handleRefresh}
            disabled={isFetching}
            style={{
              padding: '4px 10px',
              backgroundColor: 'var(--color-status-danger-text)',
              color: '#ffffff',
              border: 'none',
              borderRadius: 'var(--radius-sm)',
              fontWeight: 600,
              fontSize: '11px',
              cursor: isFetching ? 'not-allowed' : 'pointer',
            }}
          >
            Retry
          </button>
        </div>
      )}

      {/* Header: Title & Description on left, Refresh button positioned at top-right */}
      <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'flex-start', flexWrap: 'wrap', gap: 'var(--space-4)' }}>
        <div style={{ display: 'flex', flexDirection: 'column', gap: 'var(--space-3)', minWidth: 0, flex: '1 1 260px' }}>
          <div>
            <h1 style={{ fontSize: 'var(--font-size-2xl)', fontWeight: 700, color: 'var(--color-navy)', margin: 0, lineHeight: 1.25 }}>
              Trust & Verification Console
            </h1>
            <p style={{ fontSize: 'var(--font-size-sm)', color: 'var(--color-text-secondary)', marginTop: 'var(--space-1)', marginBottom: 0 }}>
              Verification Executive Dashboard — Real-time application triage, SLA compliance, and document review workstation
            </p>
          </div>

          {/* Registered & Verified Workforce Context */}
          <div
            style={{
              display: 'inline-flex',
              alignItems: 'center',
              flexWrap: 'wrap',
              gap: 'var(--space-2)',
              padding: '6px 12px',
              backgroundColor: 'var(--color-bg-surface)',
              border: '1px solid var(--color-border)',
              borderRadius: 'var(--radius-md)',
              fontSize: 'var(--font-size-xs)',
              color: 'var(--color-text-secondary)',
              maxWidth: '100%',
            }}
          >
            <Users size={14} color="var(--color-text-secondary)" />
            <span>
              <span>Registered Workers</span>:{' '}
              <strong style={{ color: 'var(--color-text-primary)' }}>
                {data.kpis.registeredWorkers != null ? data.kpis.registeredWorkers : '—'}
              </strong>
            </span>
            <span style={{ color: 'var(--color-border)' }}>•</span>
            <span>
              <span>Verified & Active Workers</span>:{' '}
              <strong style={{ color: 'var(--color-status-success-text)' }}>
                {data.kpis.verifiedAndActiveWorkers != null ? data.kpis.verifiedAndActiveWorkers : '—'}
              </strong>
            </span>
          </div>
        </div>

        {/* Top-Right Refresh Button */}
        <button
          type="button"
          onClick={handleRefresh}
          disabled={isFetching}
          aria-label="Refresh"
          title="Refresh verification queue and metrics with latest backend data"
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
            flexShrink: 0,
            alignSelf: 'flex-start',
          }}
        >
          <RefreshCw
            size={14}
            color="var(--color-primary)"
            className={isFetching ? 'animate-spin' : ''}
            style={{
              animation: isFetching ? 'spin 1s linear infinite' : undefined,
            }}
          />
          <span>{isFetching ? 'Refreshing...' : 'Refresh'}</span>
        </button>
      </div>

      {/* 6-Point Verification Policy Banner */}
      <div
        style={{
          display: 'flex',
          alignItems: 'center',
          gap: 'var(--space-4)',
          padding: 'var(--space-4) var(--space-5)',
          backgroundColor: 'var(--color-primary-subtle)',
          borderRadius: 'var(--radius-lg)',
          border: '1px solid var(--color-border-subtle)',
        }}
      >
        <Shield size={28} color="var(--color-accent)" style={{ flexShrink: 0 }} />
        <div>
          <div style={{ fontWeight: 700, fontSize: 'var(--font-size-sm)', color: 'var(--color-accent)' }}>
            Mandatory 6-Point Verification Directive
          </div>
          <div style={{ fontSize: 'var(--font-size-xs)', color: 'var(--color-text-secondary)' }}>
            A domestic worker is granted the <code>FULLY_VERIFIED</code> badge only when all 6 validation checks pass on the server:
            (1) Phone OTP, (2) Identity, (3) Address, (4) Emergency Contact, (5) Employer Reference, and (6) Police Clearance.
          </div>
        </div>
      </div>

      {/* Section A: Overview Cards */}
      <div
        className="kpi-grid"
        style={{
          display: 'grid',
          gridTemplateColumns: 'repeat(auto-fit, minmax(min(100%, 180px), 1fr))',
          gap: 'var(--space-4)',
        }}
      >
        <KPICard
          title="Pending Applications"
          value={overview.pendingApplications}
          subtitle="Pending KYC / Submitted"
          icon={Clock}
          onClick={() => navigate('/verification?status=PENDING_REVIEW')}
        />
        <KPICard
          title="In Review"
          value={overview.inReview}
          subtitle="Active in-progress dossiers"
          icon={FileText}
          onClick={() => navigate('/verification?status=IN_REVIEW')}
        />
        <KPICard
          title="Corrections Required"
          value={overview.correctionsRequired}
          subtitle="Pending worker corrections"
          icon={AlertCircle}
          onClick={() => navigate('/verification/corrections')}
        />
        <KPICard
          title="Re-check Due"
          value={overview.recheckDue}
          subtitle="Expiring police & license certs"
          icon={AlertTriangle}
          onClick={() => navigate('/verification?status=RECHECK_DUE')}
        />
      </div>

      {/* Section B: Application Status Distribution */}
      <div
        style={{
          backgroundColor: 'var(--color-bg-surface)',
          border: '1px solid var(--color-border)',
          borderRadius: 'var(--radius-lg)',
          padding: 'var(--space-5)',
          boxShadow: 'var(--shadow-sm)',
          display: 'flex',
          flexDirection: 'column',
          gap: 'var(--space-4)',
        }}
      >
        <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'flex-start' }}>
          <div>
            <h2 style={{ fontSize: 'var(--font-size-md)', fontWeight: 700, color: 'var(--color-navy)', margin: 0 }}>
              Application Status Distribution
            </h2>
            <p style={{ fontSize: 'var(--font-size-xs)', color: 'var(--color-text-secondary)', marginTop: '4px' }}>
              Breakdown of applications across verification lifecycle stages
            </p>
          </div>
          <div
            style={{
              padding: '2px 8px',
              borderRadius: 'var(--radius-full)',
              backgroundColor: 'var(--color-bg-app)',
              border: '1px solid var(--color-border)',
              fontSize: 'var(--font-size-xs)',
              fontWeight: 600,
              color: 'var(--color-text-secondary)',
            }}
          >
            {statusDistribution.reduce((acc, curr) => acc + curr.count, 0)} Total
          </div>
        </div>

        <HorizontalBarChart
          items={statusDistribution.map((item) => ({
            id: item.status,
            title: item.label,
            value: item.count,
            formattedValue: `${item.count} applications`,
            color: item.color,
          }))}
          emptyMessage="No application records in status distribution"
          maxItems={Math.max(statusDistribution.length, 5)}
          ariaLabel="Application Status Distribution Chart"
        />
      </div>

      {/* Section C: Recent Applications Requiring Attention */}
      <div
        style={{
          backgroundColor: 'var(--color-bg-surface)',
          border: '1px solid var(--color-border)',
          borderRadius: 'var(--radius-lg)',
          overflow: 'hidden',
          boxShadow: 'var(--shadow-sm)',
        }}
      >
        <div
          style={{
            padding: 'var(--space-4) var(--space-5)',
            borderBottom: '1px solid var(--color-border)',
            display: 'flex',
            justifyContent: 'space-between',
            alignItems: 'center',
            flexWrap: 'wrap',
            gap: 'var(--space-2)',
          }}
        >
          <div>
            <h2 style={{ fontSize: 'var(--font-size-md)', fontWeight: 700, color: 'var(--color-navy)', margin: 0 }}>
              Recent Applications Requiring Attention
            </h2>
            <p style={{ fontSize: 'var(--font-size-xs)', color: 'var(--color-text-secondary)', marginTop: '2px' }}>
              Most recently submitted actionable applications awaiting verification
            </p>
          </div>
          <span
            style={{
              padding: '2px 8px',
              borderRadius: 'var(--radius-full)',
              backgroundColor: 'var(--color-bg-app)',
              border: '1px solid var(--color-border)',
              fontSize: 'var(--font-size-xs)',
              fontWeight: 600,
              color: 'var(--color-text-secondary)',
            }}
          >
            {actionableBadgeLabel}
          </span>
        </div>

        {recentAttentionApplications.length === 0 ? (
          <div style={{ padding: 'var(--space-8)', textAlign: 'center', color: 'var(--color-text-secondary)' }}>
            <CheckCircle2 size={36} color="var(--color-status-success-text)" style={{ margin: '0 auto var(--space-2)' }} />
            <p style={{ fontWeight: 600, fontSize: 'var(--font-size-sm)' }}>
              All verification queues are up to date. Zero pending worker documents awaiting review.
            </p>
          </div>
        ) : isMobile ? (
          <div className="mobile-record-list" data-testid="recent-applications-mobile-cards">
            {recentAttentionApplications.map((app) => (
              <div
                key={app.id || app.workerId}
                className="mobile-record-card"
                onClick={() => handleOpenDossier(app.workerId)}
                style={{ cursor: 'pointer' }}
              >
                <div className="mobile-record-card-header">
                  <div style={{ minWidth: 0, flex: 1 }}>
                    <div
                      style={{
                        fontSize: 'var(--font-size-sm)',
                        fontWeight: 700,
                        color: 'var(--color-text-primary)',
                        overflowWrap: 'anywhere',
                        lineHeight: 1.3,
                      }}
                    >
                      {app.applicantName}
                    </div>
                    <div
                      style={{
                        fontSize: '11px',
                        fontFamily: 'var(--font-mono, monospace)',
                        color: 'var(--color-text-secondary)',
                        marginTop: '3px',
                        overflowWrap: 'anywhere',
                      }}
                    >
                      ID: {app.applicationId || app.workerId}
                    </div>
                  </div>
                  <StatusBadge status={app.status} />
                </div>

                <div className="mobile-record-meta-grid">
                  <div>
                    <div className="mobile-record-label">Service Category</div>
                    <div className="mobile-record-value">{app.serviceCategory || '—'}</div>
                  </div>
                  <div>
                    <div className="mobile-record-label">Submission Date</div>
                    <div className="mobile-record-value">
                      {app.submissionDate ? formatRegistrationDateIST(app.submissionDate) : '—'}
                    </div>
                  </div>
                </div>

                <div className="mobile-record-actions">
                  <button
                    type="button"
                    onClick={(e) => {
                      e.stopPropagation();
                      handleOpenDossier(app.workerId);
                    }}
                    style={{
                      padding: '8px 14px',
                      borderRadius: 'var(--radius-md)',
                      backgroundColor: 'var(--color-primary)',
                      color: '#ffffff',
                      border: 'none',
                      fontWeight: 600,
                      fontSize: 'var(--font-size-xs)',
                      cursor: 'pointer',
                      minHeight: '36px',
                      width: '100%',
                    }}
                  >
                    Review KYC
                  </button>
                </div>
              </div>
            ))}
          </div>
        ) : (
          <div style={{ overflowX: 'auto', WebkitOverflowScrolling: 'touch' }}>
            <table style={{ width: '100%', minWidth: '760px', borderCollapse: 'collapse', textAlign: 'left', fontSize: 'var(--font-size-xs)' }}>
              <thead>
                <tr style={{ backgroundColor: 'var(--color-bg-app)', borderBottom: '1px solid var(--color-border)', color: 'var(--color-text-secondary)' }}>
                  <th style={{ padding: 'var(--space-3) var(--space-4)', fontWeight: 600, whiteSpace: 'nowrap' }}>Applicant Name</th>
                  <th style={{ padding: 'var(--space-3) var(--space-4)', fontWeight: 600, whiteSpace: 'nowrap' }}>Application ID</th>
                  <th style={{ padding: 'var(--space-3) var(--space-4)', fontWeight: 600, whiteSpace: 'nowrap' }}>Service Category</th>
                  <th style={{ padding: 'var(--space-3) var(--space-4)', fontWeight: 600, whiteSpace: 'nowrap' }}>Submission Date</th>
                  <th style={{ padding: 'var(--space-3) var(--space-4)', fontWeight: 600, whiteSpace: 'nowrap' }}>Verification Status</th>
                  <th style={{ padding: 'var(--space-3) var(--space-4)', fontWeight: 600, textAlign: 'right', whiteSpace: 'nowrap' }}>Action</th>
                </tr>
              </thead>
              <tbody>
                {recentAttentionApplications.map((app) => (
                  <tr
                    key={app.id || app.workerId}
                    style={{
                      borderBottom: '1px solid var(--color-border)',
                      transition: 'background-color 0.15s ease',
                    }}
                    onMouseEnter={(e) => {
                      e.currentTarget.style.backgroundColor = 'var(--color-bg-hover, rgba(0,0,0,0.02))';
                    }}
                    onMouseLeave={(e) => {
                      e.currentTarget.style.backgroundColor = 'transparent';
                    }}
                  >
                    <td style={{ padding: 'var(--space-3) var(--space-4)', fontWeight: 600, color: 'var(--color-text-primary)' }}>
                      {app.applicantName}
                    </td>
                    <td style={{ padding: 'var(--space-3) var(--space-4)', fontFamily: 'var(--font-mono, monospace)', color: 'var(--color-text-secondary)', wordBreak: 'break-all', overflowWrap: 'anywhere', minWidth: '140px' }}>
                      {app.applicationId || app.workerId}
                    </td>
                    <td style={{ padding: 'var(--space-3) var(--space-4)', color: 'var(--color-text-primary)' }}>
                      {app.serviceCategory}
                    </td>
                    <td style={{ padding: 'var(--space-3) var(--space-4)', color: 'var(--color-text-secondary)' }}>
                      {app.submissionDate ? formatRegistrationDateIST(app.submissionDate) : '—'}
                    </td>
                    <td style={{ padding: 'var(--space-3) var(--space-4)' }}>
                      <StatusBadge status={app.status} />
                    </td>
                    <td style={{ padding: 'var(--space-3) var(--space-4)', textAlign: 'right' }}>
                      <button
                        type="button"
                        onClick={(e) => {
                          e.stopPropagation();
                          handleOpenDossier(app.workerId);
                        }}
                        style={{
                          padding: '4px 10px',
                          borderRadius: 'var(--radius-sm)',
                          backgroundColor: 'var(--color-primary)',
                          color: '#ffffff',
                          border: 'none',
                          fontWeight: 600,
                          fontSize: '11px',
                          cursor: 'pointer',
                        }}
                      >
                        Review KYC
                      </button>
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}
      </div>

      {/* Section E: Quick Navigation */}
      <div
        style={{
          display: 'flex',
          justifyContent: 'space-between',
          alignItems: 'center',
          flexWrap: 'wrap',
          gap: 'var(--space-3)',
          padding: 'var(--space-4) var(--space-5)',
          backgroundColor: 'var(--color-bg-surface)',
          border: '1px solid var(--color-border)',
          borderRadius: 'var(--radius-lg)',
          boxShadow: 'var(--shadow-sm)',
        }}
      >
        <div>
          <div style={{ fontWeight: 700, fontSize: 'var(--font-size-sm)', color: 'var(--color-navy)' }}>
            Operational Verification Workstation
          </div>
          <div style={{ fontSize: 'var(--font-size-xs)', color: 'var(--color-text-secondary)', marginTop: '2px' }}>
            Inspect individual document proofs, review police clearance records, and process application vetting in the queue.
          </div>
        </div>
        <button
          type="button"
          onClick={handleOpenVerificationQueue}
          style={{
            display: 'inline-flex',
            alignItems: 'center',
            gap: 'var(--space-2)',
            padding: '8px 16px',
            backgroundColor: 'var(--color-primary)',
            color: '#ffffff',
            borderRadius: 'var(--radius-md)',
            fontWeight: 600,
            fontSize: 'var(--font-size-xs)',
            border: 'none',
            cursor: 'pointer',
            boxShadow: 'var(--shadow-sm)',
            whiteSpace: 'nowrap',
          }}
        >
          <span>Open Verification Queue</span>
          <ArrowRight size={14} />
        </button>
      </div>
    </div>
  );
};
