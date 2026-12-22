import React, { useState } from 'react';
import { useNavigate } from 'react-router-dom';
import { useQuery, useMutation, useQueryClient } from '@tanstack/react-query';
import {
  Phone,
  Clock,
  ShieldAlert,
  CheckCircle2,
  XCircle,
  RefreshCw,
  Eye,
  Play,
  Inbox,
  ChevronLeft,
  ChevronRight,
  AlertTriangle,
  LifeBuoy,
  ShieldCheck,
} from 'lucide-react';
import {
  EMERGENCY_CONTACT_REQUEST_STATUS_TABS,
  EmergencyContactRequestStatus,
  EmergencyContactUpdateRequest,
  canDecideRequest,
  canStartReviewRequest,
} from '../domain/emergencyContactRequests';
import {
  emergencyContactRequestRepository,
  isEmergencyContactRequestEndpointMissing,
} from '../data/emergencyContactRequestRepository';
import { EmergencyContactRequestDetailModal } from './EmergencyContactRequestDetailModal';
import { useAuthStore } from '../../../core/auth/authStore';
import { PERMISSIONS, hasAnyPermission } from '../../../core/rbac/permissions';
import { StatusBadge } from '../../../shared/components/StatusBadge/StatusBadge';
import { SearchInput } from '../../../components/common/SearchInput';
import { MaskedPhoneText } from '../../../shared/components/MaskedPhoneText';
import { LoadingSpinner } from '../../../shared/components/LoadingSpinner/LoadingSpinner';
import { NoAccessView } from '../../../shared/components/NoAccessView/NoAccessView';
import { formatDateTimeIST } from '../../../shared/formatters/dateTime';
import { formatPhoneNumber } from '../../../core/utils/phoneDirectory';
import { useDebounce } from '../../../shared/hooks/useDebounce';
import { useIsMobile } from '../../../shared/hooks/useIsMobile';

export interface EmergencyContactRequestsPageProps {
  scope?: 'support' | 'super-admin';
}

export const EmergencyContactRequestsPage: React.FC<
  EmergencyContactRequestsPageProps
> = ({ scope = 'support' }) => {
  const navigate = useNavigate();
  const queryClient = useQueryClient();
  const user = useAuthStore((s) => s.user);
  const isMobile = useIsMobile(767);

  const isSuperAdmin =
    user?.role === 'SUPER_ADMIN' || Boolean(user?.permissions?.includes('*'));
  const canViewSupport = hasAnyPermission(user?.permissions, [
    PERMISSIONS.SUPPORT_VIEW,
    PERMISSIONS.WORKER_EMERGENCY_CONTACT_UPDATE,
    PERMISSIONS.EMERGENCY_CONTACT_REQUEST_VIEW,
  ]);
  const canAccessPage =
    scope === 'super-admin'
      ? isSuperAdmin ||
        (hasAnyPermission(user?.permissions, [PERMISSIONS.SUPPORT_VIEW]) &&
          hasAnyPermission(user?.permissions, [
            PERMISSIONS.WORKER_EMERGENCY_CONTACT_UPDATE,
            PERMISSIONS.EMERGENCY_CONTACT_REQUEST_VIEW,
          ]))
      : canViewSupport;

  const canReview =
    isSuperAdmin ||
    hasAnyPermission(user?.permissions, [
      PERMISSIONS.SUPPORT_MANAGE,
      PERMISSIONS.WORKER_EMERGENCY_CONTACT_UPDATE,
      PERMISSIONS.EMERGENCY_CONTACT_REQUEST_REVIEW,
    ]);

  const [searchTerm, setSearchTerm] = useState('');
  const debouncedSearch = useDebounce(searchTerm, 350);
  const [selectedStatus, setSelectedStatus] = useState<'ALL' | EmergencyContactRequestStatus>(
    'ALL'
  );
  const [escalatedOnly, setEscalatedOnly] = useState(false);
  const [currentPage, setCurrentPage] = useState(1);
  const [selectedRequest, setSelectedRequest] =
    useState<EmergencyContactUpdateRequest | null>(null);
  const [bannerFeedback, setBannerFeedback] = useState<{
    type: 'success' | 'error';
    message: string;
  } | null>(null);

  const {
    data,
    isLoading,
    isFetching,
    isError,
    error,
    refetch,
  } = useQuery({
    queryKey: [
      'emergency-contact-requests',
      scope,
      selectedStatus,
      debouncedSearch,
      escalatedOnly,
      currentPage,
    ],
    queryFn: () =>
      emergencyContactRequestRepository.getRequests({
        status: selectedStatus,
        searchTerm: debouncedSearch.trim() || undefined,
        escalatedOnly: escalatedOnly || undefined,
        page: currentPage,
        pageSize: 20,
      }),
    enabled: canAccessPage,
    retry: false,
  });

  const quickStartReviewMutation = useMutation({
    mutationFn: (req: EmergencyContactUpdateRequest) =>
      emergencyContactRequestRepository.startReview(req.id, req.etag),
    onSuccess: async (updated) => {
      await queryClient.invalidateQueries({ queryKey: ['emergency-contact-requests'] });
      setBannerFeedback({
        type: 'success',
        message: `Claimed request ${updated.id} for review.`,
      });
      setSelectedRequest(updated);
    },
    onError: (err: unknown) => {
      setBannerFeedback({
        type: 'error',
        message:
          err instanceof Error ? err.message : 'Unable to start review for this request.',
      });
      refetch();
    },
  });

  if (!canAccessPage) {
    return (
      <NoAccessView
        moduleName={
          scope === 'super-admin'
            ? 'Super Admin Emergency Contact Governance'
            : 'Emergency Contact Update Requests'
        }
        requiredPermission={
          scope === 'super-admin'
            ? PERMISSIONS.WORKER_EMERGENCY_CONTACT_UPDATE
            : PERMISSIONS.SUPPORT_VIEW
        }
      />
    );
  }

  const items = data?.items || [];
  const counts = data?.counts || {
    total: 0,
    submitted: 0,
    inReview: 0,
    approved: 0,
    rejected: 0,
    completed: 0,
    escalated: 0,
  };
  const isMissingBackendEndpoint = isError && isEmergencyContactRequestEndpointMissing(error);

  const metricCards = [
    {
      label: 'Pending Review',
      value: counts.submitted,
      icon: Inbox,
      color: 'var(--color-brand-600)',
      bg: 'var(--color-brand-50)',
      onClick: () => {
        setSelectedStatus('SUBMITTED');
        setEscalatedOnly(false);
        setCurrentPage(1);
      },
    },
    {
      label: 'Under Review',
      value: counts.inReview,
      icon: Clock,
      color: '#0284c7',
      bg: '#eff6ff',
      onClick: () => {
        setSelectedStatus('IN_REVIEW');
        setEscalatedOnly(false);
        setCurrentPage(1);
      },
    },
    {
      label: 'Escalated / Attention',
      value: counts.escalated,
      icon: ShieldAlert,
      color: 'var(--color-error-dark)',
      bg: 'var(--color-error-bg)',
      onClick: () => {
        setSelectedStatus('ALL');
        setEscalatedOnly((prev) => !prev);
        setCurrentPage(1);
      },
    },
    {
      label: 'Approved & Completed',
      value: counts.approved + counts.completed,
      icon: CheckCircle2,
      color: 'var(--color-success-dark)',
      bg: 'var(--color-success-bg)',
      onClick: () => {
        setSelectedStatus('COMPLETED');
        setEscalatedOnly(false);
        setCurrentPage(1);
      },
    },
    {
      label: 'Rejected',
      value: counts.rejected,
      icon: XCircle,
      color: '#b91c1c',
      bg: '#fef2f2',
      onClick: () => {
        setSelectedStatus('REJECTED');
        setEscalatedOnly(false);
        setCurrentPage(1);
      },
    },
  ];

  return (
    <div style={{ display: 'flex', flexDirection: 'column', gap: 'var(--space-4)' }}>
      {/* Module Switcher */}
      <div
        data-testid="support-module-subnav"
        style={{
          display: 'flex',
          alignItems: 'center',
          justifyContent: 'space-between',
          flexWrap: 'wrap',
          gap: '10px',
        }}
      >
        <div
          style={{
            display: 'inline-flex',
            backgroundColor: 'var(--color-surface, #ffffff)',
            border: '1px solid var(--color-border, #e2e8f0)',
            borderRadius: '10px',
            padding: '4px',
            gap: '4px',
          }}
        >
          {hasAnyPermission(user?.permissions, [PERMISSIONS.SUPPORT_VIEW]) && (
            <button
              type="button"
              onClick={() => navigate('/support')}
              style={{
                padding: '6px 12px',
                borderRadius: '7px',
                border: 'none',
                backgroundColor: 'transparent',
                color: '#475569',
                fontSize: '12px',
                fontWeight: 600,
                cursor: 'pointer',
                display: 'inline-flex',
                alignItems: 'center',
                gap: '6px',
              }}
            >
              <LifeBuoy size={14} />
              <span>Support Tickets</span>
            </button>
          )}
          <button
            type="button"
            aria-current="page"
            style={{
              padding: '6px 12px',
              borderRadius: '7px',
              border: 'none',
              backgroundColor: 'var(--color-brand-600, #0d9488)',
              color: '#ffffff',
              fontSize: '12px',
              fontWeight: 600,
              cursor: 'default',
              display: 'inline-flex',
              alignItems: 'center',
              gap: '6px',
            }}
          >
            <Phone size={14} />
            <span>Emergency Contact Requests</span>
          </button>
          {isSuperAdmin && scope === 'support' && (
            <button
              type="button"
              onClick={() => navigate('/emergency-contact-requests')}
              style={{
                padding: '6px 12px',
                borderRadius: '7px',
                border: 'none',
                backgroundColor: 'transparent',
                color: '#0f172a',
                fontSize: '12px',
                fontWeight: 600,
                cursor: 'pointer',
                display: 'inline-flex',
                alignItems: 'center',
                gap: '6px',
              }}
            >
              <ShieldCheck size={14} />
              <span>Super Admin Oversight View</span>
            </button>
          )}
        </div>
      </div>

      {/* Header */}
      <div
        style={{
          display: 'flex',
          justifyContent: 'space-between',
          alignItems: 'flex-start',
          flexWrap: 'wrap',
          gap: 'var(--space-4)',
        }}
      >
        <div>
          <div style={{ display: 'flex', alignItems: 'center', gap: '10px', flexWrap: 'wrap' }}>
            <h1
              style={{
                fontSize: 'var(--font-size-3xl)',
                fontWeight: 700,
                color: 'var(--color-navy)',
                margin: 0,
              }}
            >
              {scope === 'super-admin'
                ? 'Emergency Contact Update Governance'
                : 'Emergency Contact Update Requests'}
            </h1>
            <span
              style={{
                fontSize: '11px',
                fontWeight: 700,
                padding: '3px 10px',
                borderRadius: '9999px',
                backgroundColor: scope === 'super-admin' ? '#eff6ff' : 'var(--color-brand-50)',
                color: scope === 'super-admin' ? '#1d4ed8' : 'var(--color-brand-700)',
                border: `1px solid ${scope === 'super-admin' ? '#bfdbfe' : 'var(--color-brand-200)'}`,
              }}
            >
              {scope === 'super-admin' ? 'Super Admin Oversight' : 'Support Executive Queue'}
            </span>
          </div>
          <p
            style={{
              fontSize: 'var(--font-size-sm)',
              color: 'var(--color-text-secondary)',
              marginTop: '4px',
              marginBottom: 0,
            }}
          >
            {scope === 'super-admin'
              ? 'Cross-portal oversight of worker emergency contact change requests, handling administrators, escalation flags, and authorized executive overrides.'
              : 'Review worker-submitted emergency contact change requests, record verification remarks, and approve updates only after backend confirmation.'}
          </p>
        </div>

        <button
          type="button"
          onClick={() => refetch()}
          disabled={isFetching}
          style={{
            display: 'inline-flex',
            alignItems: 'center',
            gap: '6px',
            padding: '8px 14px',
            borderRadius: '8px',
            backgroundColor: 'var(--color-surface, #ffffff)',
            border: '1px solid var(--color-border, #e2e8f0)',
            fontSize: '13px',
            fontWeight: 600,
            cursor: isFetching ? 'not-allowed' : 'pointer',
          }}
        >
          <RefreshCw size={14} className={isFetching ? 'animate-spin' : ''} />
          <span>{isFetching ? 'Refreshing...' : 'Refresh'}</span>
        </button>
      </div>

      {bannerFeedback && (
        <div
          role={bannerFeedback.type === 'error' ? 'alert' : 'status'}
          data-testid="ec-requests-feedback-banner"
          style={{
            padding: '10px 14px',
            borderRadius: '8px',
            backgroundColor: bannerFeedback.type === 'success' ? '#f0fdf4' : '#fef2f2',
            border: `1px solid ${bannerFeedback.type === 'success' ? '#bbf7d0' : '#fecaca'}`,
            color: bannerFeedback.type === 'success' ? '#166534' : '#b91c1c',
            fontSize: '12px',
            fontWeight: 600,
            display: 'flex',
            justifyContent: 'space-between',
            alignItems: 'center',
          }}
        >
          <span>{bannerFeedback.message}</span>
          <button
            type="button"
            onClick={() => setBannerFeedback(null)}
            style={{ background: 'none', border: 'none', cursor: 'pointer', fontWeight: 700, color: 'inherit' }}
          >
            Dismiss
          </button>
        </div>
      )}

      {/* KPI Strip */}
      <div
        style={{
          display: 'grid',
          gridTemplateColumns: 'repeat(auto-fit, minmax(min(100%, 170px), 1fr))',
          gap: 'var(--space-3)',
        }}
      >
        {metricCards.map((card) => {
          const Icon = card.icon;
          return (
            <button
              key={card.label}
              type="button"
              onClick={card.onClick}
              style={{
                backgroundColor: 'var(--color-surface, #ffffff)',
                padding: '14px',
                borderRadius: '12px',
                border: '1px solid var(--color-border, #e2e8f0)',
                display: 'flex',
                alignItems: 'center',
                gap: '12px',
                cursor: 'pointer',
                textAlign: 'left',
              }}
            >
              <div
                style={{
                  padding: '10px',
                  borderRadius: '10px',
                  backgroundColor: card.bg,
                  color: card.color,
                }}
              >
                <Icon size={20} />
              </div>
              <div>
                <div style={{ fontSize: '11.5px', color: '#64748b', fontWeight: 600 }}>
                  {card.label}
                </div>
                <div style={{ fontSize: '20px', fontWeight: 800, color: '#0f172a' }}>
                  {card.value}
                </div>
              </div>
            </button>
          );
        })}
      </div>

      {/* Filters & Search */}
      <div
        style={{
          backgroundColor: 'var(--color-surface, #ffffff)',
          padding: '16px',
          borderRadius: '12px',
          border: '1px solid var(--color-border, #e2e8f0)',
          display: 'flex',
          flexDirection: 'column',
          gap: '12px',
        }}
      >
        <div style={{ display: 'flex', gap: '12px', flexWrap: 'wrap', alignItems: 'center' }}>
          <SearchInput
            value={searchTerm}
            onChange={(val) => {
              setSearchTerm(val);
              setCurrentPage(1);
            }}
            placeholder="Search by worker name, worker ID, request ID..."
            ariaLabel="Search emergency contact requests"
            isLoading={isFetching && debouncedSearch.trim().length > 0}
            containerStyle={{ flex: '1 1 340px', minWidth: 'min(100%, 280px)' }}
          />
          {scope === 'super-admin' && (
            <button
              type="button"
              data-testid="toggle-escalated-filter-btn"
              aria-pressed={escalatedOnly}
              onClick={() => {
                setEscalatedOnly((prev) => !prev);
                setCurrentPage(1);
              }}
              style={{
                padding: '8px 12px',
                borderRadius: '8px',
                border: `1px solid ${escalatedOnly ? '#dc2626' : '#cbd5e1'}`,
                backgroundColor: escalatedOnly ? '#fef2f2' : '#ffffff',
                color: escalatedOnly ? '#b91c1c' : '#475569',
                fontSize: '12px',
                fontWeight: 600,
                cursor: 'pointer',
                display: 'inline-flex',
                alignItems: 'center',
                gap: '6px',
              }}
            >
              <ShieldAlert size={14} />
              <span>Needs Intervention / Escalated</span>
            </button>
          )}
        </div>

        <div
          role="tablist"
          aria-label="Emergency contact request status filters"
          style={{ display: 'flex', gap: '8px', overflowX: 'auto', paddingTop: '8px', borderTop: '1px solid #f1f5f9' }}
        >
          {EMERGENCY_CONTACT_REQUEST_STATUS_TABS.map((tab) => {
            const active = selectedStatus === tab.key;
            return (
              <button
                key={tab.key}
                type="button"
                role="tab"
                aria-selected={active}
                onClick={() => {
                  setSelectedStatus(tab.key);
                  setCurrentPage(1);
                }}
                style={{
                  padding: '6px 14px',
                  borderRadius: '9999px',
                  border: active ? '1px solid var(--color-brand-600)' : '1px solid #cbd5e1',
                  backgroundColor: active ? 'var(--color-brand-600)' : '#ffffff',
                  color: active ? '#ffffff' : '#475569',
                  fontSize: '12px',
                  fontWeight: 600,
                  cursor: 'pointer',
                  whiteSpace: 'nowrap',
                }}
              >
                {tab.label}
              </button>
            );
          })}
        </div>
      </div>

      {/* Table / Backend Availability State */}
      <div
        style={{
          backgroundColor: 'var(--color-surface, #ffffff)',
          borderRadius: '12px',
          border: '1px solid var(--color-border, #e2e8f0)',
          overflow: 'hidden',
        }}
      >
        {isLoading && !data ? (
          <div style={{ padding: '48px', display: 'flex', justifyContent: 'center' }}>
            <LoadingSpinner message="Loading emergency contact update requests..." />
          </div>
        ) : isMissingBackendEndpoint ? (
          <div
            data-testid="emergency-requests-backend-gap-notice"
            style={{
              padding: '32px',
              display: 'flex',
              flexDirection: 'column',
              alignItems: 'center',
              textAlign: 'center',
              gap: '10px',
              color: '#334155',
            }}
          >
            <AlertTriangle size={34} color="#d97706" />
            <div style={{ fontSize: '15px', fontWeight: 700, color: '#0f172a' }}>
              Backend Request Queue Endpoint Pending Implementation
            </div>
            <p style={{ margin: 0, maxWidth: '620px', fontSize: '13px', color: '#475569', lineHeight: 1.5 }}>
              The dedicated Emergency Contact Update Request API (<code>GET /api/v1/admin/emergency-contact-requests</code>) is not yet available on the backend server. No synthetic or mock requests are displayed.
            </p>
            <div style={{ display: 'flex', gap: '10px', flexWrap: 'wrap', marginTop: '6px' }}>
              <button
                type="button"
                onClick={() => refetch()}
                style={{
                  padding: '8px 14px',
                  borderRadius: '8px',
                  border: '1px solid #cbd5e1',
                  backgroundColor: '#ffffff',
                  color: '#0f172a',
                  fontSize: '12px',
                  fontWeight: 600,
                  cursor: 'pointer',
                }}
              >
                Retry Connection
              </button>
              <button
                type="button"
                onClick={() => navigate('/support?search=emergency')}
                style={{
                  padding: '8px 14px',
                  borderRadius: '8px',
                  border: 'none',
                  backgroundColor: 'var(--color-brand-600)',
                  color: '#ffffff',
                  fontSize: '12px',
                  fontWeight: 600,
                  cursor: 'pointer',
                }}
              >
                View Worker Emergency Support Tickets
              </button>
            </div>
          </div>
        ) : isError ? (
          <div style={{ padding: '32px', textAlign: 'center', color: '#b91c1c' }}>
            <AlertTriangle size={32} style={{ marginBottom: '8px' }} />
            <div style={{ fontWeight: 700 }}>Failed to load emergency contact requests</div>
            <p style={{ fontSize: '12px', color: '#64748b' }}>
              {error instanceof Error ? error.message : 'Server communication failed.'}
            </p>
            <button
              type="button"
              onClick={() => refetch()}
              style={{
                padding: '7px 14px',
                borderRadius: '8px',
                border: 'none',
                backgroundColor: 'var(--color-brand-600)',
                color: '#ffffff',
                fontSize: '12px',
                fontWeight: 600,
                cursor: 'pointer',
              }}
            >
              Retry
            </button>
          </div>
        ) : items.length === 0 ? (
          <div style={{ padding: '40px', textAlign: 'center', color: '#64748b', fontSize: '13px' }}>
            No emergency contact update requests match the selected filters.
          </div>
        ) : isMobile ? (
          <div style={{ padding: '12px', display: 'flex', flexDirection: 'column', gap: '10px' }}>
            {items.map((req) => (
              <div
                key={req.id}
                style={{
                  padding: '12px',
                  borderRadius: '10px',
                  border: '1px solid #e2e8f0',
                  display: 'flex',
                  flexDirection: 'column',
                  gap: '8px',
                  fontSize: '12px',
                }}
              >
                <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center' }}>
                  <code>{req.id}</code>
                  <StatusBadge status={req.status} />
                </div>
                <div>
                  <strong>{req.workerName}</strong> ({req.workerId})
                </div>
                <div>
                  Requested: <strong>{req.requestedEmergencyContact.name}</strong> •{' '}
                  {req.requestedEmergencyContact.mobile
                    ? formatPhoneNumber(req.requestedEmergencyContact.mobile)
                    : req.requestedEmergencyContact.mobileMasked || '—'}{' '}
                  ({req.requestedEmergencyContact.relationship || req.relationship || '—'})
                </div>
                <div style={{ display: 'flex', gap: '8px', justifyContent: 'flex-end' }}>
                  <button
                    type="button"
                    onClick={() => setSelectedRequest(req)}
                    style={{
                      padding: '6px 12px',
                      borderRadius: '6px',
                      border: '1px solid #cbd5e1',
                      backgroundColor: '#ffffff',
                      fontSize: '12px',
                      fontWeight: 600,
                      cursor: 'pointer',
                    }}
                  >
                    View
                  </button>
                </div>
              </div>
            ))}
          </div>
        ) : (
          <div style={{ overflowX: 'auto' }}>
            <table style={{ width: '100%', borderCollapse: 'collapse', fontSize: '12.5px' }}>
              <thead>
                <tr style={{ backgroundColor: '#f8fafc', borderBottom: '1px solid #e2e8f0', textAlign: 'left', color: '#475569' }}>
                  <th style={{ padding: '12px 14px', whiteSpace: 'nowrap' }}>Request ID</th>
                  <th style={{ padding: '12px 14px', whiteSpace: 'nowrap' }}>Worker</th>
                  <th style={{ padding: '12px 14px', whiteSpace: 'nowrap' }}>Current Contact</th>
                  <th style={{ padding: '12px 14px', whiteSpace: 'nowrap' }}>Requested Contact</th>
                  <th style={{ padding: '12px 14px', whiteSpace: 'nowrap' }}>Submitted</th>
                  <th style={{ padding: '12px 14px', whiteSpace: 'nowrap' }}>Status</th>
                  <th style={{ padding: '12px 14px', whiteSpace: 'nowrap' }}>Assigned Admin</th>
                  <th style={{ padding: '12px 14px', textAlign: 'right', whiteSpace: 'nowrap' }}>Actions</th>
                </tr>
              </thead>
              <tbody>
                {items.map((req) => {
                  const showStartReview = canReview && canStartReviewRequest(req, user?.id);
                  const canAct = canReview && canDecideRequest(req, user?.id);
                  return (
                    <tr
                      key={req.id}
                      data-testid={`ec-request-row-${req.id}`}
                      style={{ borderBottom: '1px solid #f1f5f9' }}
                    >
                      <td style={{ padding: '12px 14px', fontFamily: 'monospace', fontWeight: 600 }}>
                        {req.id}
                      </td>
                      <td style={{ padding: '12px 14px' }}>
                        <div style={{ fontWeight: 700, color: '#0f172a' }}>{req.workerName}</div>
                        <div style={{ fontSize: '11px', color: '#64748b' }}>{req.workerId}</div>
                        <div style={{ fontSize: '11px' }}>
                          <MaskedPhoneText
                            phone={req.workerMobileMasked}
                            unmaskedPhone={req.workerMobile || undefined}
                            entityId={req.workerId}
                            entityType="worker"
                          />
                        </div>
                      </td>
                      <td style={{ padding: '12px 14px' }}>
                        <div style={{ fontWeight: 600 }}>
                          {req.currentEmergencyContact.name || (req.currentEmergencyContact.hasEmergencyContact ? 'On file' : 'None')}
                        </div>
                        <div style={{ fontSize: '11px', color: '#64748b' }}>
                          {req.currentEmergencyContact.mobileMasked || 'Protected'}
                        </div>
                      </td>
                      <td style={{ padding: '12px 14px' }}>
                        <div style={{ fontWeight: 700, color: '#0f766e' }}>
                          {req.requestedEmergencyContact.name}
                        </div>
                        <div style={{ fontSize: '11.5px', fontFamily: 'monospace' }}>
                          {req.requestedEmergencyContact.mobile
                            ? formatPhoneNumber(req.requestedEmergencyContact.mobile)
                            : req.requestedEmergencyContact.mobileMasked || '—'}
                        </div>
                        <div style={{ fontSize: '11px', color: '#475569' }}>
                          Relationship: {req.requestedEmergencyContact.relationship || req.relationship || 'Not specified'}
                        </div>
                      </td>
                      <td style={{ padding: '12px 14px', whiteSpace: 'nowrap', color: '#475569' }}>
                        {req.submittedAt ? formatDateTimeIST(req.submittedAt) : '—'}
                      </td>
                      <td style={{ padding: '12px 14px' }}>
                        <div style={{ display: 'flex', flexDirection: 'column', gap: '4px', alignItems: 'flex-start' }}>
                          <StatusBadge status={req.status} />
                          {req.escalated && (
                            <span
                              style={{
                                padding: '1px 7px',
                                borderRadius: '9999px',
                                fontSize: '10.5px',
                                fontWeight: 700,
                                backgroundColor: '#fef2f2',
                                color: '#b91c1c',
                                border: '1px solid #fecaca',
                              }}
                            >
                              Escalated
                            </span>
                          )}
                        </div>
                      </td>
                      <td style={{ padding: '12px 14px', color: '#334155' }}>
                        {req.assignedAdminName || req.assignedAdminId || 'Unassigned'}
                      </td>
                      <td style={{ padding: '12px 14px', textAlign: 'right' }}>
                        <div style={{ display: 'inline-flex', gap: '6px', flexWrap: 'wrap', justifyContent: 'flex-end' }}>
                          {showStartReview && (
                            <button
                              type="button"
                              data-testid={`row-start-review-${req.id}`}
                              disabled={quickStartReviewMutation.isPending}
                              onClick={(e) => {
                                e.stopPropagation();
                                quickStartReviewMutation.mutate(req);
                              }}
                              style={{
                                padding: '5px 10px',
                                borderRadius: '6px',
                                border: 'none',
                                backgroundColor: '#0284c7',
                                color: '#ffffff',
                                fontSize: '11.5px',
                                fontWeight: 600,
                                cursor: 'pointer',
                                display: 'inline-flex',
                                alignItems: 'center',
                                gap: '4px',
                              }}
                            >
                              <Play size={12} />
                              <span>Start Review</span>
                            </button>
                          )}
                          <button
                            type="button"
                            data-testid={`row-view-request-${req.id}`}
                            onClick={(e) => {
                              e.stopPropagation();
                              setSelectedRequest(req);
                            }}
                            style={{
                              padding: '5px 10px',
                              borderRadius: '6px',
                              border: '1px solid #cbd5e1',
                              backgroundColor: '#ffffff',
                              color: '#0f172a',
                              fontSize: '11.5px',
                              fontWeight: 600,
                              cursor: 'pointer',
                              display: 'inline-flex',
                              alignItems: 'center',
                              gap: '4px',
                            }}
                          >
                            <Eye size={12} />
                            <span>{canAct ? 'Review' : 'View'}</span>
                          </button>
                        </div>
                      </td>
                    </tr>
                  );
                })}
              </tbody>
            </table>
          </div>
        )}

        {/* Pagination */}
        {data && data.totalPages > 1 && (
          <div
            style={{
              padding: '12px 16px',
              borderTop: '1px solid #e2e8f0',
              display: 'flex',
              justifyContent: 'space-between',
              alignItems: 'center',
              fontSize: '12px',
              color: '#475569',
            }}
          >
            <span>
              Page {data.page} of {data.totalPages} ({data.totalCount} total)
            </span>
            <div style={{ display: 'flex', gap: '8px' }}>
              <button
                type="button"
                disabled={currentPage <= 1}
                onClick={() => setCurrentPage((p) => Math.max(1, p - 1))}
                style={{
                  padding: '5px 10px',
                  borderRadius: '6px',
                  border: '1px solid #cbd5e1',
                  backgroundColor: '#ffffff',
                  cursor: currentPage <= 1 ? 'not-allowed' : 'pointer',
                  display: 'inline-flex',
                  alignItems: 'center',
                  gap: '4px',
                }}
              >
                <ChevronLeft size={14} />
                Prev
              </button>
              <button
                type="button"
                disabled={currentPage >= data.totalPages}
                onClick={() => setCurrentPage((p) => p + 1)}
                style={{
                  padding: '5px 10px',
                  borderRadius: '6px',
                  border: '1px solid #cbd5e1',
                  backgroundColor: '#ffffff',
                  cursor: currentPage >= data.totalPages ? 'not-allowed' : 'pointer',
                  display: 'inline-flex',
                  alignItems: 'center',
                  gap: '4px',
                }}
              >
                Next
                <ChevronRight size={14} />
              </button>
            </div>
          </div>
        )}
      </div>

      <EmergencyContactRequestDetailModal
        requestId={selectedRequest?.id || null}
        initialRequest={selectedRequest}
        isOpen={Boolean(selectedRequest)}
        onClose={() => setSelectedRequest(null)}
        onActionSuccess={(msg) => setBannerFeedback({ type: 'success', message: msg })}
      />
    </div>
  );
};
