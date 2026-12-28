import React, { useState, useEffect, useRef, useMemo, useCallback } from 'react';
import { useSearchParams, useLocation, useNavigate } from 'react-router-dom';
import { useQuery, useMutation, useQueryClient } from '@tanstack/react-query';
import {
  ArrowUpRight,
  CheckCircle2,
  AlertTriangle,
  Clock,
  ChevronLeft,
  ChevronRight,
  ShieldAlert,
  Inbox,
  CheckCircle,
  RefreshCw,
  Users,
  Briefcase,
  MessageSquare,
  Phone,
  LifeBuoy,
} from 'lucide-react';
import { StatusBadge } from '../../../shared/components/StatusBadge/StatusBadge';
import { ConfirmDialog } from '../../../shared/components/ConfirmDialog/ConfirmDialog';
import { LoadingSpinner } from '../../../shared/components/LoadingSpinner/LoadingSpinner';
import { SupportTicketDetail } from '../domain/types';
import { canUserResolveTicket, getEscalationUiConfig } from '../domain/supportTimeline';
import { supportRepository } from '../data/supportRepository';
import { useAuthStore } from '../../../core/auth/authStore';
import { PERMISSIONS, hasPermission } from '../../../core/rbac/permissions';
import { ConcurrencyConflictError } from '../../../core/errors/DomainError';
import { NoAccessView } from '../../../shared/components/NoAccessView/NoAccessView';
import { TicketDetailModal } from './TicketDetailModal';
import { formatDateTimeIST } from '../../../shared/formatters/dateTime';
import { useDebounce } from '../../../shared/hooks/useDebounce';
import { CustomSelect } from '../../../components/common/CustomSelect';
import { SearchInput } from '../../../components/common/SearchInput';
import { MaskedPhoneText } from '../../../shared/components/MaskedPhoneText';
import { useIsMobile } from '../../../shared/hooks/useIsMobile';
import { parsePositivePageParam, setPageQueryParam } from '../../../shared/utils/paginationUrl';


export interface SupportTicketsPageProps {
  viewMode?: 'all' | 'my-assigned' | 'escalated' | 'resolved';
  defaultStatus?: string;
}

export const SupportTicketsPage: React.FC<SupportTicketsPageProps> = ({
  viewMode: propViewMode,
  defaultStatus: propDefaultStatus,
}) => {
  const isMobile = useIsMobile(767);
  const navigate = useNavigate();
  const [searchParams, setSearchParams] = useSearchParams();
  const handledTicketIdRef = React.useRef<string | null>(null);
  const location = useLocation();
  const isFromDashboard = Boolean(location.state?.fromDashboard || searchParams.get('from') === 'dashboard');
  const queryClient = useQueryClient();
  const user = useAuthStore((s) => s.user);

  const effectiveViewMode: 'all' | 'my-assigned' | 'escalated' | 'resolved' =
    propViewMode ||
    (location.pathname.includes('/my-tickets')
      ? 'my-assigned'
      : location.pathname.includes('/escalated')
      ? 'escalated'
      : location.pathname.includes('/history')
      ? 'resolved'
      : 'all');

  const initialDefaultStatus =
    propDefaultStatus ||
    (effectiveViewMode === 'escalated'
      ? 'ESCALATED'
      : effectiveViewMode === 'resolved'
      ? 'RESOLVED'
      : 'ALL');

  // Filters & Search state
  const [searchTerm, setSearchTerm] = useState(() => searchParams.get('search') || '');
  const debouncedSearchTerm = useDebounce(searchTerm, 400);
  const lastSyncedSearchRef = useRef<string>(searchTerm);

  const [selectedStatus, setSelectedStatus] = useState<string>(() => searchParams.get('status') || initialDefaultStatus);
  const [selectedSlaStatus, setSelectedSlaStatus] = useState<string>(() => searchParams.get('slaStatus') || 'ALL');
  const [selectedPriority, setSelectedPriority] = useState('ALL');
  const [selectedComplainantRole, setSelectedComplainantRole] = useState('ALL');
  const [currentPage, setCurrentPage] = useState<number>(() => parsePositivePageParam(searchParams.get('page')));
  const prevDebouncedSearchRef = useRef<string>(debouncedSearchTerm);
  const lastUrlPageRef = useRef<number>(currentPage);

  // Reset pagination only when debounced search term actually changes (preserves URL ?page= on mount)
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

  const lastUrlStatusParamRef = useRef<string | null>(searchParams.get('status'));
  const lastUrlSlaParamRef = useRef<string | null>(searchParams.get('slaStatus'));
  const lastViewModeRef = useRef<string>(`${effectiveViewMode}|${propDefaultStatus || ''}`);

  useEffect(() => {
    const viewKey = `${effectiveViewMode}|${propDefaultStatus || ''}`;
    const viewChanged = viewKey !== lastViewModeRef.current;
    const statusParam = searchParams.get('status');
    const slaStatusParam = searchParams.get('slaStatus');

    if (viewChanged || statusParam !== lastUrlStatusParamRef.current) {
      lastViewModeRef.current = viewKey;
      lastUrlStatusParamRef.current = statusParam;
      setSelectedStatus(statusParam || initialDefaultStatus);
    }
    if (slaStatusParam !== lastUrlSlaParamRef.current) {
      lastUrlSlaParamRef.current = slaStatusParam;
      if (slaStatusParam) {
        setSelectedSlaStatus(slaStatusParam);
      } else if (!statusParam) {
        setSelectedSlaStatus('ALL');
      }
    }
  }, [searchParams, effectiveViewMode, propDefaultStatus, initialDefaultStatus]);

  // Modal states
  const [selectedTicket, setSelectedTicket] = useState<SupportTicketDetail | null>(null);
  const [isDetailOpen, setIsDetailOpen] = useState(false);
  const [isResolveOpen, setIsResolveOpen] = useState(false);
  const [isEscalateOpen, setIsEscalateOpen] = useState(false);
  const [actionFeedback, setActionFeedback] = useState<{ type: 'success' | 'error'; message: string } | null>(null);
  const reopenDetailAfterActionRef = useRef(false);

  const canView = hasPermission(user?.permissions, PERMISSIONS.SUPPORT_VIEW);
  const canManage = hasPermission(user?.permissions, PERMISSIONS.SUPPORT_MANAGE);
  const isSuperAdmin = user?.role === 'SUPER_ADMIN' || Boolean(user?.permissions?.includes('*'));
  const canViewEmergencyContactRequests =
    isSuperAdmin ||
    canView ||
    hasPermission(user?.permissions, PERMISSIONS.WORKER_EMERGENCY_CONTACT_UPDATE) ||
    hasPermission(user?.permissions, PERMISSIONS.EMERGENCY_CONTACT_REQUEST_VIEW);
  const escalationConfig = getEscalationUiConfig();

  // Query tickets with debounced queryKey and keepPreviousData
  const { data: supportData, isLoading, isFetching, isError, error, isPlaceholderData, refetch } = useQuery({
    queryKey: [
      'support',
      'tickets',
      effectiveViewMode,
      debouncedSearchTerm,
      selectedStatus,
      selectedSlaStatus,
      selectedPriority,
      selectedComplainantRole,
      currentPage,
    ],
    queryFn: () =>
      supportRepository.getTickets({
        searchTerm: debouncedSearchTerm,
        status: selectedStatus,
        slaStatus: selectedSlaStatus,
        priority: selectedPriority,
        complainantType: selectedComplainantRole,
        page: currentPage,
        pageSize: 10,
      }),
    enabled: canView,
    placeholderData: (previousData, previousQuery) => {
      const prevKey = previousQuery?.queryKey as unknown[] | undefined;
      if (!prevKey) return undefined;
      const sameFilters =
        prevKey[2] === effectiveViewMode &&
        prevKey[3] === debouncedSearchTerm &&
        prevKey[4] === selectedStatus &&
        prevKey[5] === selectedSlaStatus &&
        prevKey[6] === selectedPriority &&
        prevKey[7] === selectedComplainantRole;
      return sameFilters ? previousData : undefined;
    },
  });

  useEffect(() => {
    const ticketIdParam = searchParams.get('ticketId');
    if (!ticketIdParam) {
      handledTicketIdRef.current = null;
      return;
    }

    if (ticketIdParam !== handledTicketIdRef.current) {
      if (supportData?.items) {
        const match = supportData.items.find((t) => t.id === ticketIdParam);
        if (match) {
          handledTicketIdRef.current = ticketIdParam;
          setSelectedTicket(match);
          setIsDetailOpen(true);
          return;
        }
      }
      // If not in current page items yet, fetch by ID directly
      let active = true;
      supportRepository.getTicketById(ticketIdParam).then((tkt) => {
        if (active && tkt) {
          handledTicketIdRef.current = ticketIdParam;
          setSelectedTicket(tkt);
          setIsDetailOpen(true);
        }
      }).catch(() => {});
      return () => {
        active = false;
      };
    }
  }, [searchParams, supportData]);

  const handleCloseDetailModal = () => {
    setIsDetailOpen(false);
    setSelectedTicket(null);
    reopenDetailAfterActionRef.current = false;
    if (searchParams.has('ticketId')) {
      handledTicketIdRef.current = searchParams.get('ticketId');
      setSearchParams((prev) => {
        const next = new window.URLSearchParams(prev);
        next.delete('ticketId');
        return next;
      }, { replace: true });
    }
  };

  const handleOpenResolveFromDetail = (tkt: SupportTicketDetail) => {
    if (!canUserResolveTicket(tkt.status, user?.role, canManage)) {
      return;
    }
    reopenDetailAfterActionRef.current = true;
    setIsDetailOpen(false);
    setSelectedTicket(tkt);
    setResolveError(null);
    setIsResolveOpen(true);
    if (searchParams.has('ticketId')) {
      handledTicketIdRef.current = searchParams.get('ticketId');
      setSearchParams((prev) => {
        const next = new window.URLSearchParams(prev);
        next.delete('ticketId');
        return next;
      }, { replace: true });
    }
  };

  const handleOpenEscalateFromDetail = (tkt: SupportTicketDetail) => {
    if (tkt.status === 'ESCALATED' || tkt.status === 'REPLACEMENT_INITIATED') {
      return;
    }
    reopenDetailAfterActionRef.current = true;
    setIsDetailOpen(false);
    setSelectedTicket(tkt);
    setEscalateError(null);
    setIsEscalateOpen(true);
    if (searchParams.has('ticketId')) {
      handledTicketIdRef.current = searchParams.get('ticketId');
      setSearchParams((prev) => {
        const next = new window.URLSearchParams(prev);
        next.delete('ticketId');
        return next;
      }, { replace: true });
    }
  };

  const [staleError, setStaleError] = useState<string | null>(null);
  const [resolveError, setResolveError] = useState<string | null>(null);
  const [escalateError, setEscalateError] = useState<string | null>(null);

  // Keep selected ticket hydrated with latest authoritative ETag & history when a modal is open
  const { data: fetchedTicketDetail } = useQuery({
    queryKey: ['support', 'ticket', selectedTicket?.id],
    queryFn: async () => {
      if (!selectedTicket?.id) return null;
      try {
        return await supportRepository.getTicketById(selectedTicket.id);
      } catch {
        return null;
      }
    },
    enabled: Boolean((isDetailOpen || isResolveOpen || isEscalateOpen) && selectedTicket?.id),
  });

  const activeSelectedTicket = useMemo(() => {
    if (!selectedTicket) return null;
    if (fetchedTicketDetail && fetchedTicketDetail.id === selectedTicket.id) {
      return fetchedTicketDetail;
    }
    const listMatch = supportData?.items?.find((item) => item.id === selectedTicket.id);
    return listMatch || selectedTicket;
  }, [selectedTicket, fetchedTicketDetail, supportData?.items]);

  // Mutations
  const resolveMutation = useMutation({
    mutationFn: async ({ ticketId, remarks, etag }: { ticketId: string; remarks: string; etag?: string }) => {
      await supportRepository.resolveTicket(ticketId, remarks, etag);
    },
    onSuccess: (_data, variables) => {
      queryClient.invalidateQueries({ queryKey: ['support'] });
      queryClient.invalidateQueries({ queryKey: ['dashboard'] });
      setIsResolveOpen(false);
      setActionFeedback({
        type: 'success',
        message: `Ticket ${variables.ticketId} marked as Resolved.`,
      });
      reopenDetailAfterActionRef.current = false;
      setSelectedTicket(null);
      setStaleError(null);
      setResolveError(null);
    },
    onError: (err: unknown, variables) => {
      if (err instanceof ConcurrencyConflictError || (err as { statusCode?: number })?.statusCode === 412 || (err as { statusCode?: number })?.statusCode === 428) {
        const msg =
          (err as Error)?.message ||
          'Ticket version was missing or stale. Latest ticket version has been refreshed—please retry.';
        setStaleError(msg);
        setResolveError(msg);
        (supportRepository as { invalidateCache?: () => void }).invalidateCache?.();
        queryClient.invalidateQueries({ queryKey: ['support'] });
        queryClient.invalidateQueries({ queryKey: ['support', 'ticket', variables.ticketId] });
      } else {
        setResolveError((err as Error)?.message || 'Failed to resolve grievance. Please try again.');
      }
    },
  });

  const escalateMutation = useMutation({
    mutationFn: async ({ ticketId, rationale, etag }: { ticketId: string; rationale: string; etag?: string }) => {
      await supportRepository.escalateToOperations(ticketId, rationale, etag);
    },
    onSuccess: async (_data, variables) => {
      const feedbackMsg = escalationConfig.successMessage(variables.ticketId);
      setActionFeedback({ type: 'success', message: feedbackMsg });
      setIsEscalateOpen(false);
      setStaleError(null);
      setEscalateError(null);
      queryClient.invalidateQueries({ queryKey: ['support'] });
      queryClient.invalidateQueries({ queryKey: ['dashboard'] });

      if (reopenDetailAfterActionRef.current) {
        try {
          const refreshed = await supportRepository.getTicketById(variables.ticketId);
          if (refreshed) {
            setSelectedTicket(refreshed);
          }
        } catch {
          // Keep current selectedTicket if detail refresh is unavailable; query invalidation will hydrate
        }
        reopenDetailAfterActionRef.current = false;
        setIsDetailOpen(true);
      } else {
        setSelectedTicket(null);
      }
    },
    onError: (err: unknown, variables) => {
      if (err instanceof ConcurrencyConflictError || (err as { statusCode?: number })?.statusCode === 412 || (err as { statusCode?: number })?.statusCode === 428) {
        const msg =
          (err as Error)?.message ||
          'Ticket version was missing or stale. Latest ticket version has been refreshed—please retry.';
        setStaleError(msg);
        setEscalateError(msg);
        (supportRepository as { invalidateCache?: () => void }).invalidateCache?.();
        queryClient.invalidateQueries({ queryKey: ['support'] });
        queryClient.invalidateQueries({ queryKey: ['support', 'ticket', variables.ticketId] });
        queryClient.invalidateQueries({ queryKey: ['dashboard'] });
      } else {
        setEscalateError((err as Error)?.message || 'Failed to process escalation. Please try again.');
      }
    },
  });

  const viewConfig = useMemo(() => {
    switch (effectiveViewMode) {
      case 'my-assigned':
      case 'all':
      default:
        return {
          badge: 'All Support Tickets',
          title: 'Support Grievance & SLA Queue',
          subtitle: 'Mediate household service disputes, communicate with customers and workers, manage SLA countdowns, and orchestrate Operations handoffs.',
          tabs: [
            { key: 'ALL', label: 'All Tickets' },
            { key: 'CREATED', label: 'Open Inquiries' },
            { key: 'INVESTIGATION_PENDING', label: 'In Investigation' },
            { key: 'ESCALATED', label: 'Escalated' },
            { key: 'RESOLVED', label: 'Resolved' },
          ],
        };
      case 'escalated':
        return {
          badge: 'Escalated Tickets',
          title: 'Support Grievance & SLA Queue',
          subtitle: 'Customer and worker grievances escalated to Operations Administration for policy mediation or rematching.',
          tabs: [
            { key: 'ESCALATED', label: 'All Escalated' },
            { key: 'REPLACEMENT_INITIATED', label: 'Replacement Handoffs' },
            { key: 'INVESTIGATION_PENDING', label: 'In Investigation' },
            { key: 'RESOLVED', label: 'Resolved Escalations' },
          ],
        };
      case 'resolved':
        return {
          badge: 'Resolution History',
          title: 'Support Grievance & SLA Queue',
          subtitle: 'Historical archive of mediated grievances, closed customer inquiries, and dispute settlements.',
          tabs: [
            { key: 'RESOLVED', label: 'All Resolved' },
            { key: 'CLOSED', label: 'Resolved Records' },
            { key: 'ALL', label: 'Full Historical Audit' },
          ],
        };
    }
  }, [effectiveViewMode]);

  const displayItems = useMemo(() => {
    if (!supportData?.items) return [];
    let items = supportData.items;

    if (effectiveViewMode === 'escalated') {
      if (selectedStatus === 'ALL' || selectedStatus === 'ESCALATED') {
        items = items.filter((t) => t.status === 'ESCALATED' || t.status === 'REPLACEMENT_INITIATED');
      }
    } else if (effectiveViewMode === 'resolved') {
      if (selectedStatus === 'ALL' || selectedStatus === 'RESOLVED') {
        items = items.filter((t) => t.status === 'RESOLVED' || t.status === 'CLOSED');
      }
    }

    return items;
  }, [supportData?.items, effectiveViewMode, selectedStatus]);

  const applyQueueFilter = useCallback(
    (nextStatus: string, nextSlaStatus: string) => {
      if (selectedStatus === nextStatus && selectedSlaStatus === nextSlaStatus && currentPage === 1) {
        return;
      }
      setSelectedStatus(nextStatus);
      setSelectedSlaStatus(nextSlaStatus);
      setCurrentPage(1);

      if (searchParams.has('status') || searchParams.has('slaStatus')) {
        const nextUrlStatus = nextStatus && nextStatus !== initialDefaultStatus ? nextStatus : null;
        const nextUrlSla = nextSlaStatus && nextSlaStatus !== 'ALL' ? nextSlaStatus : null;
        lastUrlStatusParamRef.current = nextUrlStatus;
        lastUrlSlaParamRef.current = nextUrlSla;
        setSearchParams(
          (prev) => {
            const next = new window.URLSearchParams(prev);
            if (nextUrlStatus) {
              next.set('status', nextUrlStatus);
            } else {
              next.delete('status');
            }
            if (nextUrlSla) {
              next.set('slaStatus', nextUrlSla);
            } else {
              next.delete('slaStatus');
            }
            return next;
          },
          { replace: true }
        );
      }
    },
    [selectedStatus, selectedSlaStatus, currentPage, initialDefaultStatus, searchParams, setSearchParams]
  );

  const metrics = useMemo(() => {
    const rawItems = supportData?.items || [];
    type SupportMetricCard = {
      label: string;
      value: number | string;
      icon: typeof Clock;
      color: string;
      bg: string;
      isActive?: boolean;
      ariaLabel?: string;
      onSelect?: () => void;
    };
    const metricVal = (v: number): number | string => (isError ? '—' : v);
    if (effectiveViewMode === 'escalated') {
      return [
        { label: 'Escalated to Operations', value: metricVal(supportData?.escalatedCount ?? rawItems.filter((t) => t.status === 'ESCALATED').length), icon: ShieldAlert, color: 'var(--color-error-dark)', bg: 'var(--color-error-bg)' },
        { label: 'Replacement Handoffs', value: metricVal(supportData?.escalatedBreakdown?.replacementHandoffs ?? rawItems.filter((t) => t.status === 'REPLACEMENT_INITIATED').length), icon: ArrowUpRight, color: 'var(--color-brand-700)', bg: 'var(--color-brand-50)' },
        { label: 'Critical Escalations', value: metricVal(supportData?.escalatedBreakdown?.criticalEscalations ?? rawItems.filter((t) => (t.status === 'ESCALATED' || t.status === 'REPLACEMENT_INITIATED') && t.priority === 'CRITICAL').length), icon: AlertTriangle, color: 'var(--color-error-dark)', bg: 'var(--color-error-bg)' },
        { label: 'Resolved Escalations', value: metricVal(supportData?.escalatedBreakdown?.resolvedEscalations ?? rawItems.filter((t) => t.status === 'RESOLVED' && t.caseNotes.some((n) => n.noteType === 'ESCALATION_SUMMARY')).length), icon: CheckCircle, color: 'var(--color-success-dark)', bg: 'var(--color-success-bg)' },
      ] as SupportMetricCard[];
    }
    if (effectiveViewMode === 'resolved') {
      const resolved = rawItems.filter((t) => t.status === 'RESOLVED' || t.status === 'CLOSED');
      return [
        { label: 'Total Resolved Grievances', value: metricVal(supportData?.resolvedTodayCount ?? resolved.length), icon: CheckCircle, color: 'var(--color-success-dark)', bg: 'var(--color-success-bg)' },
        { label: 'Customer Settlements', value: metricVal(supportData?.resolvedBreakdown?.customerSettlements ?? resolved.filter((t) => t.complainantType === 'CUSTOMER').length), icon: Users, color: 'var(--color-brand-700)', bg: 'var(--color-brand-50)' },
        { label: 'Worker Inquiries Closed', value: metricVal(supportData?.resolvedBreakdown?.workerInquiriesClosed ?? resolved.filter((t) => t.complainantType === 'WORKER').length), icon: Briefcase, color: 'var(--color-navy)', bg: 'var(--color-bg-subtle)' },
        { label: 'SLA Compliant Mediations', value: metricVal(supportData?.resolvedBreakdown?.slaCompliantMediations ?? resolved.filter((t) => t.slaStatus === 'NORMAL').length), icon: Clock, color: 'var(--color-success-dark)', bg: 'var(--color-success-bg)' },
      ] as SupportMetricCard[];
    }
    // Default 'all' view (and collective support queue)
    return [
      {
        label: 'SLA Impending Breach',
        value: metricVal(supportData?.slaAtRiskCount || 0),
        icon: Clock,
        color: 'var(--color-warning-dark)',
        bg: 'var(--color-warning-bg)',
        isActive: selectedSlaStatus === 'AT_RISK_OR_BREACHED',
        ariaLabel: 'Filter queue: SLA Impending Breach',
        onSelect: () => applyQueueFilter('ALL', 'AT_RISK_OR_BREACHED'),
      },
      {
        label: 'Open Inquiries',
        value: metricVal(supportData?.unassignedCount || 0),
        icon: Inbox,
        color: 'var(--color-brand-600)',
        bg: 'var(--color-brand-50)',
        isActive: selectedStatus === 'CREATED' && selectedSlaStatus === 'ALL',
        ariaLabel: 'Filter queue: Open Inquiries',
        onSelect: () => applyQueueFilter('CREATED', 'ALL'),
      },
      {
        label: 'Escalated to Operations',
        value: metricVal(supportData?.escalatedCount || 0),
        icon: ShieldAlert,
        color: 'var(--color-error-dark)',
        bg: 'var(--color-error-bg)',
        isActive: selectedStatus === 'ESCALATED' && selectedSlaStatus === 'ALL',
        ariaLabel: 'Filter queue: Escalated to Operations',
        onSelect: () => applyQueueFilter('ESCALATED', 'ALL'),
      },
      {
        label: 'Resolved Cases',
        value: metricVal(supportData?.resolvedTodayCount || 0),
        icon: CheckCircle,
        color: 'var(--color-success-dark)',
        bg: 'var(--color-success-bg)',
        isActive: (selectedStatus === 'RESOLVED' || selectedStatus === 'CLOSED') && selectedSlaStatus === 'ALL',
        ariaLabel: 'Filter queue: Resolved Cases',
        onSelect: () => applyQueueFilter('RESOLVED', 'ALL'),
      },
    ] as SupportMetricCard[];
  }, [supportData, isError, effectiveViewMode, selectedStatus, selectedSlaStatus, applyQueueFilter]);

  const lastPaginationMetaRef = useRef<{ filterKey: string; totalPages: number; totalCount: number } | null>(null);
  const activeFilterKey = `${effectiveViewMode}|${debouncedSearchTerm}|${selectedStatus}|${selectedSlaStatus}|${selectedPriority}|${selectedComplainantRole}`;
  if (supportData && !isPlaceholderData) {
    lastPaginationMetaRef.current = {
      filterKey: activeFilterKey,
      totalPages: supportData.totalPages,
      totalCount: supportData.totalCount,
    };
  }
  const paginationMeta = supportData
    ? { totalPages: supportData.totalPages, totalCount: supportData.totalCount }
    : lastPaginationMetaRef.current?.filterKey === activeFilterKey
      ? { totalPages: lastPaginationMetaRef.current.totalPages, totalCount: lastPaginationMetaRef.current.totalCount }
      : null;

  const hasPaginationMeta = Boolean(paginationMeta);
  const totalPages = paginationMeta?.totalPages ?? 1;
  const effectivePage = !isPlaceholderData && !isError && supportData ? supportData.page : currentPage;

  useEffect(() => {
    if (!isLoading && !isFetching && !isError && !isPlaceholderData && hasPaginationMeta && currentPage > totalPages) {
      setCurrentPage(totalPages);
    }
  }, [isLoading, isFetching, isError, isPlaceholderData, hasPaginationMeta, currentPage, totalPages]);

  const renderLoadErrorState = () => (
    <div style={{ color: 'var(--color-error-dark)', display: 'flex', flexDirection: 'column', alignItems: 'center', gap: '8px', padding: 'var(--space-4)' }}>
      <AlertTriangle size={36} color="var(--color-error-dark)" />
      <div style={{ fontWeight: 600 }}>Failed to load support tickets</div>
      <p style={{ color: 'var(--color-text-secondary)', margin: 0, fontSize: 'var(--font-size-xs)' }}>
        {error instanceof Error && error.message
          ? error.message
          : 'An error occurred while fetching support grievances.'}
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
  );

  if (!canView) {
    return <NoAccessView moduleName="Support & Dispute Resolution Console" requiredPermission={PERMISSIONS.SUPPORT_VIEW} />;
  }

  return (
    <div style={{ display: 'flex', flexDirection: 'column', gap: 'var(--space-4)' }}>
      {isFromDashboard && (
        <button
          type="button"
          onClick={() => navigate('/dashboard')}
          style={{
            alignSelf: 'flex-start',
            display: 'inline-flex',
            alignItems: 'center',
            gap: '6px',
            padding: '5px 12px',
            borderRadius: 'var(--radius-md)',
            backgroundColor: 'var(--color-bg-surface, #ffffff)',
            border: '1px solid var(--color-border, #cbd5e1)',
            color: 'var(--color-text-secondary, #475569)',
            fontSize: 'var(--font-size-xs, 12px)',
            fontWeight: 600,
            cursor: 'pointer',
            boxShadow: 'var(--shadow-sm, 0 1px 2px 0 rgba(0, 0, 0, 0.05))',
          }}
          aria-label="Back to Dashboard"
        >
          <ChevronLeft size={14} />
          <span>Back to Dashboard</span>
        </button>
      )}

      {/* Module Sub-Navigation */}
      {canViewEmergencyContactRequests && (
        <div
          data-testid="support-module-subnav"
          style={{
            display: 'inline-flex',
            alignSelf: 'flex-start',
            backgroundColor: 'var(--color-surface, #ffffff)',
            border: '1px solid var(--color-border, #e2e8f0)',
            borderRadius: '10px',
            padding: '4px',
            gap: '4px',
          }}
        >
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
            <LifeBuoy size={14} />
            <span>Support Tickets</span>
          </button>
          <button
            type="button"
            data-testid="nav-support-emergency-requests-btn"
            onClick={() => navigate('/support/emergency-contact-requests')}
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
            <Phone size={14} />
            <span>Emergency Contact Requests</span>
          </button>
        </div>
      )}

      {/* Header */}
      <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'flex-start', flexWrap: 'wrap', gap: 'var(--space-4)' }}>
        <div>
          <div style={{ display: 'flex', alignItems: 'center', gap: 'var(--space-3)', flexWrap: 'wrap' }}>
            <h1 style={{ fontSize: 'var(--font-size-3xl)', fontWeight: 700, color: 'var(--color-navy)', margin: 0 }}>
              {viewConfig.title}
            </h1>
            <span
              style={{
                fontSize: '11px',
                fontWeight: 700,
                padding: '3px 10px',
                borderRadius: 'var(--radius-full)',
                backgroundColor: 'var(--color-brand-50)',
                color: 'var(--color-brand-700)',
                border: '1px solid var(--color-brand-200)',
                display: 'inline-flex',
                alignItems: 'center',
                gap: '4px',
              }}
            >
              {viewConfig.badge}
            </span>
            {!canManage && (
              <span
                style={{
                  fontSize: '11px',
                  fontWeight: 700,
                  padding: '3px 10px',
                  borderRadius: 'var(--radius-full)',
                  backgroundColor: '#f1f5f9',
                  color: '#475569',
                  border: '1px solid #cbd5e1',
                  display: 'inline-flex',
                  alignItems: 'center',
                }}
              >
                View-Only
              </span>
            )}
          </div>
          <p style={{ fontSize: 'var(--font-size-sm)', color: 'var(--color-text-secondary)', marginTop: 'var(--space-1)' }}>
            {viewConfig.subtitle}
          </p>
        </div>

        <button
          type="button"
          onClick={() => {
            (supportRepository as { invalidateCache?: () => void }).invalidateCache?.();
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

      {/* Action Success / Error Banner */}
      {actionFeedback && (
        <div
          role={actionFeedback.type === 'error' ? 'alert' : 'status'}
          data-testid="support-action-feedback"
          style={{
            padding: '10px 14px',
            borderRadius: 'var(--radius-md)',
            backgroundColor: actionFeedback.type === 'success' ? '#f0fdf4' : '#fef2f2',
            border: `1px solid ${actionFeedback.type === 'success' ? '#bbf7d0' : '#fecaca'}`,
            color: actionFeedback.type === 'success' ? '#166534' : '#b91c1c',
            fontSize: 'var(--font-size-xs, 12px)',
            fontWeight: 600,
            display: 'flex',
            alignItems: 'center',
            justifyContent: 'space-between',
            gap: '8px',
          }}
        >
          <span>{actionFeedback.message}</span>
          <button
            type="button"
            onClick={() => setActionFeedback(null)}
            style={{
              background: 'none',
              border: 'none',
              color: actionFeedback.type === 'success' ? '#166534' : '#b91c1c',
              cursor: 'pointer',
              fontWeight: 700,
            }}
          >
            Dismiss
          </button>
        </div>
      )}

      {/* Stale Concurrency Error Banner */}
      {staleError && (
        <div
          style={{
            padding: 'var(--space-3) var(--space-4)',
            backgroundColor: 'var(--color-warning-bg)',
            border: '1px solid var(--color-warning-dark)',
            borderRadius: 'var(--radius-md)',
            color: 'var(--color-warning-dark)',
            fontSize: 'var(--font-size-sm)',
            display: 'flex',
            alignItems: 'center',
            justifyContent: 'space-between',
            gap: 'var(--space-2)',
          }}
        >
          <div style={{ display: 'flex', alignItems: 'center', gap: 'var(--space-2)' }}>
            <RefreshCw size={18} />
            <span>{staleError}</span>
          </div>
          <button
            onClick={() => setStaleError(null)}
            style={{
              padding: '2px 8px',
              borderRadius: 'var(--radius-sm)',
              border: '1px solid var(--color-warning-dark)',
              backgroundColor: 'transparent',
              color: 'var(--color-warning-dark)',
              fontSize: '11px',
              fontWeight: 600,
              cursor: 'pointer',
            }}
          >
            Dismiss
          </button>
        </div>
      )}

      {/* API Failure Banner */}
      {isError && (
        <div
          role="alert"
          data-testid="support-error-banner"
          style={{
            padding: 'var(--space-3) var(--space-4)',
            backgroundColor: 'var(--color-error-bg)',
            border: '1px solid var(--color-error-dark)',
            borderRadius: 'var(--radius-md)',
            color: 'var(--color-error-dark)',
            fontSize: 'var(--font-size-sm)',
            display: 'flex',
            alignItems: 'center',
            justifyContent: 'space-between',
            gap: 'var(--space-2)',
            flexWrap: 'wrap',
          }}
        >
          <div style={{ display: 'flex', alignItems: 'center', gap: 'var(--space-2)' }}>
            <AlertTriangle size={18} />
            <span>
              {error instanceof Error && error.message
                ? `Failed to load support tickets: ${error.message}`
                : 'Failed to load support tickets. Please retry.'}
            </span>
          </div>
          <button
            type="button"
            onClick={() => refetch()}
            style={{
              padding: '4px 12px',
              borderRadius: 'var(--radius-sm)',
              backgroundColor: 'var(--color-brand-600)',
              color: '#fff',
              border: 'none',
              fontSize: 'var(--font-size-xs)',
              fontWeight: 600,
              cursor: 'pointer',
            }}
          >
            Retry
          </button>
        </div>
      )}

      {/* Metric Cards Grid */}
      <div style={{ display: 'grid', gridTemplateColumns: 'repeat(auto-fit, minmax(min(100%, 180px), 1fr))', gap: 'var(--space-4)' }}>
        {metrics.map((m, idx) => {
          const Icon = m.icon;
          const cardStyle: React.CSSProperties = {
            backgroundColor: m.isActive ? 'var(--color-brand-50, #f0fdfa)' : 'var(--color-surface)',
            padding: 'var(--space-4)',
            borderRadius: 'var(--radius-lg)',
            border: m.isActive ? '1.5px solid var(--color-brand-600, #0d9488)' : '1px solid var(--color-border)',
            boxShadow: m.isActive ? '0 0 0 1px var(--color-brand-600, #0d9488), var(--shadow-sm)' : 'var(--shadow-sm)',
            display: 'flex',
            alignItems: 'center',
            gap: 'var(--space-3)',
          };
          const content = (
            <>
              <div style={{ padding: 'var(--space-3)', backgroundColor: m.bg, borderRadius: 'var(--radius-md)', color: m.color }}>
                <Icon size={24} />
              </div>
              <div>
                <div style={{ fontSize: 'var(--font-size-xs)', color: m.isActive ? 'var(--color-brand-700, #0f766e)' : 'var(--color-text-secondary)', fontWeight: 600 }}>
                  {m.label}
                </div>
                <div style={{ fontSize: 'var(--font-size-xl)', fontWeight: 800, color: 'var(--color-text-primary)' }}>
                  {m.value}
                </div>
              </div>
            </>
          );

          if (!m.onSelect) {
            return (
              <div key={idx} style={cardStyle}>
                {content}
              </div>
            );
          }

          return (
            <button
              key={idx}
              type="button"
              className="support-kpi-card-btn"
              onClick={m.onSelect}
              aria-pressed={Boolean(m.isActive)}
              aria-label={m.ariaLabel || m.label}
              style={{
                ...cardStyle,
                cursor: 'pointer',
              }}
            >
              {content}
            </button>
          );
        })}
      </div>

      {/* Filter and Search Bar (Tier 3 & 4) */}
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
        {/* Tier 3: Search and Supported Filters in one clean responsive row */}
        <div
          style={{
            display: 'flex',
            flexWrap: 'wrap',
            gap: '12px',
            alignItems: 'center',
            width: '100%',
          }}
        >
          <SearchInput
            value={searchTerm}
            onChange={(val) => setSearchTerm(val)}
            placeholder="Search by complainant, worker, ticket ID, booking ref..."
            ariaLabel="Search support tickets"
            isLoading={isFetching && debouncedSearchTerm.trim().length > 0}
            containerStyle={{ flex: '1 1 440px', minWidth: 'min(100%, 380px)' }}
          />

          <div style={{ display: 'flex', gap: '12px', flexWrap: 'wrap', alignItems: 'center' }}>
            {/* Complainant Role Filter */}
            <CustomSelect
              value={selectedComplainantRole}
              onChange={(val) => {
                setSelectedComplainantRole(val);
                setCurrentPage(1);
              }}
              options={[
                { value: 'ALL', label: 'All Complainant Roles' },
                { value: 'CUSTOMER', label: 'Customer Grievances' },
                { value: 'WORKER', label: 'Worker Inquiries' },
              ]}
              ariaLabel="Filter by complainant role"
              minWidth="150px"
            />

            {/* Priority Filter */}
            <CustomSelect
              value={selectedPriority}
              onChange={(val) => {
                setSelectedPriority(val);
                setCurrentPage(1);
              }}
              options={[
                { value: 'ALL', label: 'All Priorities' },
                { value: 'CRITICAL', label: 'Critical Priority' },
                { value: 'HIGH', label: 'High Priority' },
                { value: 'MEDIUM', label: 'Medium Priority' },
                { value: 'LOW', label: 'Low Priority' },
              ]}
              ariaLabel="Filter by priority"
              minWidth="130px"
            />

            {/* SLA Status Filter */}
            <CustomSelect
              value={selectedSlaStatus}
              onChange={(val) => {
                setSelectedSlaStatus(val);
                setCurrentPage(1);
              }}
              options={[
                { value: 'ALL', label: 'All SLA States' },
                { value: 'AT_RISK_OR_BREACHED', label: 'At Risk & Breached' },
                { value: 'AT_RISK', label: 'At Risk SLA' },
                { value: 'BREACHED', label: 'Breached SLA' },
                { value: 'NORMAL', label: 'Within SLA' },
              ]}
              ariaLabel="Filter by SLA status"
              minWidth="150px"
            />
          </div>
        </div>

        {/* Tier 4: Ticket Status Tabs */}
        <div
          style={{
            display: 'flex',
            gap: '8px',
            overflowX: 'auto',
            paddingTop: '16px',
            borderTop: '1px solid var(--color-border-subtle, #f1f5f9)',
            scrollbarWidth: 'thin',
          }}
        >
          {viewConfig.tabs.map((tab) => {
            const isTabActive = selectedStatus === tab.key && (tab.key !== 'ALL' || selectedSlaStatus === 'ALL');
            return (
              <button
                key={tab.key}
                type="button"
                aria-pressed={isTabActive}
                onClick={() => applyQueueFilter(tab.key, 'ALL')}
                style={{
                  padding: '6px 14px',
                  borderRadius: 'var(--radius-full, 9999px)',
                  border: isTabActive ? '1px solid var(--color-brand-600)' : '1px solid var(--color-border, #cbd5e1)',
                  backgroundColor: isTabActive ? 'var(--color-brand-600)' : 'var(--color-surface, #ffffff)',
                  color: isTabActive ? '#ffffff' : 'var(--color-text-secondary, #475569)',
                  fontSize: 'var(--font-size-xs, 12px)',
                  fontWeight: 600,
                  cursor: 'pointer',
                  whiteSpace: 'nowrap',
                  transition: 'all 150ms ease',
                }}
              >
                {tab.label}
              </button>
            );
          })}
        </div>
      </div>

      {/* Tickets Table (Tier 5) */}
      <div
        style={{
          backgroundColor: 'var(--color-surface, #ffffff)',
          borderRadius: 'var(--radius-lg, 12px)',
          boxShadow: 'var(--shadow-sm, 0 1px 2px 0 rgba(0, 0, 0, 0.05))',
          overflow: 'hidden',
          border: '1px solid var(--color-border, #e2e8f0)',
        }}
      >
        {isMobile ? (
          isLoading && !supportData ? (
            <div style={{ padding: 'var(--space-8)', textAlign: 'center' }}>
              <LoadingSpinner message="Loading customer & worker grievance queue..." />
            </div>
          ) : isError ? (
            <div style={{ padding: 'var(--space-6)', textAlign: 'center' }}>
              {renderLoadErrorState()}
            </div>
          ) : displayItems.length === 0 ? (
            <div style={{ padding: 'var(--space-8)', textAlign: 'center', color: 'var(--color-text-secondary)' }}>
              No support tickets found matching the selected criteria.
            </div>
          ) : (
            <div className="mobile-record-list" data-testid="support-tickets-mobile-cards">
              {displayItems.map((tkt) => (
                <div
                  key={tkt.id}
                  className="mobile-record-card"
                  onClick={() => {
                    setSelectedTicket(tkt);
                    setIsDetailOpen(true);
                  }}
                  style={{ cursor: 'pointer' }}
                >
                  <div className="mobile-record-card-header">
                    <div style={{ minWidth: 0, flex: 1 }}>
                      <div style={{ fontWeight: 700, color: 'var(--color-brand-600)', fontFamily: 'monospace', fontSize: 'var(--font-size-xs)', overflowWrap: 'anywhere' }}>
                        {tkt.id}
                      </div>
                      <div style={{ fontWeight: 700, color: 'var(--color-text-primary)', fontSize: 'var(--font-size-sm)', marginTop: '2px' }}>
                        {tkt.complainantName}
                      </div>
                    </div>
                    <StatusBadge status={tkt.status} />
                  </div>

                  <div className="mobile-record-meta-grid">
                    <div>
                      <div className="mobile-record-label">Complainant Role & Contact</div>
                      <div className="mobile-record-value">{tkt.complainantType}</div>
                      <div style={{ fontSize: '11px', color: 'var(--color-text-secondary)' }}>
                        <MaskedPhoneText
                          phone={tkt.complainantPhoneMasked}
                          entityId={tkt.complainantId}
                          entityType={tkt.complainantType === 'WORKER' ? 'worker' : 'customer'}
                        />
                      </div>
                    </div>
                    <div>
                      <div className="mobile-record-label">Issue / Category</div>
                      <div className="mobile-record-value">
                        {(() => {
                          const rawDispute = (tkt.disputeCategory || (tkt as { category?: string }).category || '').replace(/_/g, ' ').trim();
                          const svc = (tkt.serviceCategory || '').trim();
                          if ((!rawDispute || rawDispute.toUpperCase() === 'OTHER') && svc && svc !== 'Domestic Service') {
                            return svc;
                          }
                          return rawDispute || svc || 'DISPUTE';
                        })()}
                      </div>
                      <div style={{ fontSize: '11px', color: 'var(--color-text-secondary)' }}>
                        {(() => {
                          const rawDispute = (tkt.disputeCategory || (tkt as { category?: string }).category || '').replace(/_/g, ' ').trim();
                          const svc = (tkt.serviceCategory || '').trim();
                          const primary = ((!rawDispute || rawDispute.toUpperCase() === 'OTHER') && svc && svc !== 'Domestic Service') ? svc : (rawDispute || svc || 'DISPUTE');
                          const showSub = svc && svc.toLowerCase() !== primary.toLowerCase();
                          return (
                            <>
                              {showSub ? svc : null}
                              {tkt.bookingRef ? `${showSub ? ' • ' : ''}${tkt.bookingRef}` : null}
                            </>
                          );
                        })()}
                      </div>
                    </div>
                    <div>
                      <div className="mobile-record-label">Priority & SLA</div>
                      <div className="mobile-record-value">
                        {tkt.priority || 'Not Set'} • {tkt.slaStatus}
                      </div>
                    </div>
                  </div>

                  <div className="mobile-record-actions" onClick={(e) => e.stopPropagation()}>
                    <button
                      type="button"
                      onClick={() => {
                        setSelectedTicket(tkt);
                        setIsDetailOpen(true);
                      }}
                      aria-label={`View Chat for support ticket ${tkt.id}`}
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
                      <MessageSquare size={13} color="var(--color-primary, #0f766e)" />
                      <span>View Chat</span>
                    </button>
                    {canUserResolveTicket(tkt.status, user?.role, canManage) && (
                      <button
                        type="button"
                        onClick={() => {
                          reopenDetailAfterActionRef.current = false;
                          setSelectedTicket(tkt);
                          setResolveError(null);
                          setIsResolveOpen(true);
                        }}
                        style={{
                          padding: '6px 10px',
                          borderRadius: 'var(--radius-md)',
                          border: '1px solid var(--color-success-border)',
                          backgroundColor: 'var(--color-success-bg)',
                          color: 'var(--color-success-dark)',
                          fontSize: 'var(--font-size-xs)',
                          fontWeight: 600,
                          cursor: 'pointer',
                          display: 'inline-flex',
                          alignItems: 'center',
                          gap: '4px',
                          minHeight: '34px',
                        }}
                      >
                        <CheckCircle2 size={12} /> Resolve
                      </button>
                    )}
                    {canManage &&
                      tkt.status !== 'RESOLVED' &&
                      tkt.status !== 'CLOSED' &&
                      tkt.status !== 'ESCALATED' &&
                      tkt.status !== 'REPLACEMENT_INITIATED' && (
                        <button
                          type="button"
                          onClick={() => {
                            reopenDetailAfterActionRef.current = false;
                            setSelectedTicket(tkt);
                            setEscalateError(null);
                            setIsEscalateOpen(true);
                          }}
                          title={escalationConfig.actionTitle}
                          style={{
                            padding: '6px 10px',
                            borderRadius: 'var(--radius-md)',
                            border: '1px solid var(--color-border)',
                            backgroundColor: 'var(--color-surface)',
                            color: 'var(--color-error-dark)',
                            fontSize: 'var(--font-size-xs)',
                            fontWeight: 600,
                            cursor: 'pointer',
                            display: 'inline-flex',
                            alignItems: 'center',
                            gap: '4px',
                            minHeight: '34px',
                          }}
                        >
                          <ArrowUpRight size={12} /> {escalationConfig.rowActionLabel}
                        </button>
                      )}
                  </div>
                </div>
              ))}
            </div>
          )
        ) : (
        <div className="table-responsive-container" style={{ overflowX: 'auto' }}>
          <table style={{ width: '100%', minWidth: '760px', borderCollapse: 'collapse', textAlign: 'left' }}>
            <thead style={{ backgroundColor: 'var(--color-bg-subtle)', borderBottom: '1px solid var(--color-border)' }}>
              <tr>
                <th style={{ padding: '8px 12px', fontSize: '11px', fontWeight: 700, color: 'var(--color-text-secondary)', textTransform: 'uppercase', whiteSpace: 'nowrap' }}>
                  Ticket ID
                </th>
                <th style={{ padding: '8px 12px', fontSize: '11px', fontWeight: 700, color: 'var(--color-text-secondary)', textTransform: 'uppercase', whiteSpace: 'nowrap' }}>
                  Complainant
                </th>
                <th style={{ padding: '8px 12px', fontSize: '11px', fontWeight: 700, color: 'var(--color-text-secondary)', textTransform: 'uppercase', whiteSpace: 'nowrap' }}>
                  Issue / Category
                </th>
                <th style={{ padding: '8px 12px', fontSize: '11px', fontWeight: 700, color: 'var(--color-text-secondary)', textTransform: 'uppercase', whiteSpace: 'nowrap' }}>
                  Priority
                </th>
                <th style={{ padding: '8px 12px', fontSize: '11px', fontWeight: 700, color: 'var(--color-text-secondary)', textTransform: 'uppercase', whiteSpace: 'nowrap' }}>
                  SLA Status
                </th>
                <th style={{ padding: '8px 12px', fontSize: '11px', fontWeight: 700, color: 'var(--color-text-secondary)', textTransform: 'uppercase', whiteSpace: 'nowrap' }}>
                  Ticket Status
                </th>
                <th style={{ padding: '8px 12px', fontSize: '11px', fontWeight: 700, color: 'var(--color-text-secondary)', textTransform: 'uppercase', textAlign: 'center', whiteSpace: 'nowrap', width: '1%' }}>
                  Actions
                </th>
              </tr>
            </thead>
            <tbody>
              {isLoading && !supportData ? (
                <tr>
                  <td colSpan={7} style={{ padding: 'var(--space-8)', textAlign: 'center' }}>
                    <LoadingSpinner message="Loading customer & worker grievance queue..." />
                  </td>
                </tr>
              ) : isError ? (
                <tr>
                  <td colSpan={7} style={{ padding: 'var(--space-8)', textAlign: 'center' }}>
                    {renderLoadErrorState()}
                  </td>
                </tr>
              ) : displayItems.length === 0 ? (
                <tr>
                  <td colSpan={7} style={{ padding: 'var(--space-8)', textAlign: 'center', color: 'var(--color-text-secondary)' }}>
                    {effectiveViewMode === 'my-assigned'
                      ? 'No support cases currently assigned to your staff profile.'
                      : effectiveViewMode === 'escalated'
                      ? 'No escalated support tickets found matching criteria.'
                      : effectiveViewMode === 'resolved'
                      ? 'No resolved support cases found in history.'
                      : 'No support tickets found matching the selected criteria.'}
                  </td>
                </tr>
              ) : (
                displayItems.map((tkt) => (
                  <tr
                    key={tkt.id}
                    className="table-data-row"
                    style={{ borderBottom: '1px solid var(--color-border)' }}
                  >
                    {/* Ticket ID */}
                    <td style={{ padding: 'var(--space-4)' }}>
                      <span style={{ fontWeight: 700, color: 'var(--color-brand-600)', fontFamily: 'monospace' }}>
                        {tkt.id}
                      </span>
                      {tkt.createdAt && (
                        <div style={{ fontSize: '11px', color: 'var(--color-text-secondary)', marginTop: '2px' }}>
                          {formatDateTimeIST(tkt.createdAt)}
                        </div>
                      )}
                    </td>

                    {/* Complainant */}
                    <td style={{ padding: 'var(--space-4)' }}>
                      <div style={{ fontWeight: 600, color: 'var(--color-text-primary)' }}>{tkt.complainantName}</div>
                      <div style={{ fontSize: 'var(--font-size-xs)', color: 'var(--color-text-secondary)', display: 'inline-flex', alignItems: 'center', gap: '4px', flexWrap: 'wrap' }}>
                        <span>Role: <strong>{tkt.complainantType}</strong> •</span>
                        <MaskedPhoneText
                          phone={tkt.complainantPhoneMasked}
                          entityId={tkt.complainantId}
                          entityType={tkt.complainantType === 'WORKER' ? 'worker' : 'customer'}
                        />
                      </div>
                    </td>

                    {/* Issue Category */}
                    <td style={{ padding: 'var(--space-4)' }}>
                      {(() => {
                        const rawDispute = (tkt.disputeCategory || (tkt as { category?: string }).category || '').replace(/_/g, ' ').trim();
                        const svc = (tkt.serviceCategory || '').trim();
                        const isGenericOther = !rawDispute || rawDispute.toUpperCase() === 'OTHER';
                        const primaryLabel =
                          isGenericOther && svc && svc !== 'Domestic Service'
                            ? svc
                            : rawDispute || svc || 'DISPUTE';
                        const showSecondarySvc = svc && svc.toLowerCase() !== primaryLabel.toLowerCase();
                        return (
                          <>
                            <div style={{ fontWeight: 600, color: 'var(--color-text-primary)', fontSize: 'var(--font-size-sm)' }}>
                              {primaryLabel}
                            </div>
                            {(showSecondarySvc || tkt.bookingRef) && (
                              <div style={{ fontSize: 'var(--font-size-xs)', color: 'var(--color-text-secondary)' }}>
                                {showSecondarySvc ? svc : ''}
                                {tkt.bookingRef ? `${showSecondarySvc ? ' • ' : ''}${tkt.bookingRef}` : ''}
                              </div>
                            )}
                          </>
                        );
                      })()}
                    </td>

                    {/* Priority */}
                    <td style={{ padding: 'var(--space-4)' }}>
                      <span
                        style={{
                          padding: '2px 8px',
                          borderRadius: 'var(--radius-full)',
                          fontSize: '11px',
                          fontWeight: 700,
                          backgroundColor:
                            tkt.priority === 'CRITICAL' || tkt.priority === 'HIGH'
                              ? 'var(--color-error-bg)'
                              : tkt.priority
                              ? 'var(--color-brand-50)'
                              : 'var(--color-bg-subtle)',
                          color:
                            tkt.priority === 'CRITICAL' || tkt.priority === 'HIGH'
                              ? 'var(--color-error-dark)'
                              : tkt.priority
                              ? 'var(--color-brand-700)'
                              : 'var(--color-text-secondary)',
                          border: '1px solid var(--color-border)',
                        }}
                      >
                        {tkt.priority || 'Not Set'}
                      </span>
                    </td>

                    {/* SLA Status */}
                    <td style={{ padding: 'var(--space-4)' }}>
                      <span
                        style={{
                          padding: '3px 8px',
                          borderRadius: 'var(--radius-full)',
                          fontSize: 'var(--font-size-xs)',
                          fontWeight: 700,
                          backgroundColor:
                            tkt.slaStatus === 'BREACHED'
                              ? 'var(--color-error-bg)'
                              : tkt.slaStatus === 'AT_RISK'
                              ? 'var(--color-warning-bg)'
                              : 'var(--color-success-bg)',
                          color:
                            tkt.slaStatus === 'BREACHED'
                              ? 'var(--color-error-dark)'
                              : tkt.slaStatus === 'AT_RISK'
                              ? 'var(--color-warning-dark)'
                              : 'var(--color-success-dark)',
                        }}
                      >
                        {tkt.slaStatus}
                      </span>
                    </td>

                    {/* Ticket Status */}
                    <td style={{ padding: 'var(--space-4)' }}>
                      <StatusBadge status={tkt.status} />
                    </td>

                    {/* Ticket Owner */}
                    {/* Actions */}
                    <td style={{ padding: 'var(--space-4)', textAlign: 'center' }}>
                      <div style={{ display: 'inline-flex', gap: 'var(--space-2)', alignItems: 'center', justifyContent: 'center' }}>
                        <button
                          onClick={() => {
                            setSelectedTicket(tkt);
                            setIsDetailOpen(true);
                          }}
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
                          aria-label={`View Chat for support ticket ${tkt.id}`}
                        >
                          <MessageSquare size={13} color="var(--color-primary, #0f766e)" />
                          <span>View Chat</span>
                        </button>

                        {canUserResolveTicket(tkt.status, user?.role, canManage) && (
                          <button
                            onClick={() => {
                              reopenDetailAfterActionRef.current = false;
                              setSelectedTicket(tkt);
                              setResolveError(null);
                              setIsResolveOpen(true);
                            }}
                            style={{
                              padding: '4px 8px',
                              borderRadius: 'var(--radius-md)',
                              border: '1px solid var(--color-success-border)',
                              backgroundColor: 'var(--color-success-bg)',
                              color: 'var(--color-success-dark)',
                              fontSize: 'var(--font-size-xs)',
                              fontWeight: 600,
                              cursor: 'pointer',
                              display: 'inline-flex',
                              alignItems: 'center',
                              gap: '4px',
                            }}
                          >
                            <CheckCircle2 size={12} /> Resolve
                          </button>
                        )}

                        {canManage &&
                          tkt.status !== 'RESOLVED' &&
                          tkt.status !== 'CLOSED' &&
                          tkt.status !== 'ESCALATED' &&
                          tkt.status !== 'REPLACEMENT_INITIATED' && (
                          <button
                            onClick={() => {
                              reopenDetailAfterActionRef.current = false;
                              setSelectedTicket(tkt);
                              setEscalateError(null);
                              setIsEscalateOpen(true);
                            }}
                            title={escalationConfig.actionTitle}
                            style={{
                              padding: '4px 8px',
                              borderRadius: 'var(--radius-md)',
                              border: '1px solid var(--color-border)',
                              backgroundColor: 'var(--color-surface)',
                              color: 'var(--color-error-dark)',
                              fontSize: 'var(--font-size-xs)',
                              fontWeight: 600,
                              cursor: 'pointer',
                              display: 'inline-flex',
                              alignItems: 'center',
                              gap: '4px',
                            }}
                          >
                            <ArrowUpRight size={12} /> {escalationConfig.rowActionLabel}
                          </button>
                        )}
                      </div>
                    </td>
                  </tr>
                ))
              )}
            </tbody>
          </table>
        </div>
        )}

        {/* Pagination Bar */}
        {paginationMeta && totalPages > 1 && (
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
              Page {effectivePage} of {totalPages} ({paginationMeta.totalCount} grievance cases)
            </span>
            <div style={{ display: 'flex', gap: 'var(--space-2)' }}>
              <button
                disabled={isFetching || effectivePage <= 1}
                onClick={() => setCurrentPage((p) => Math.max(p - 1, 1))}
                style={{
                  padding: '4px 8px',
                  borderRadius: 'var(--radius-md)',
                  border: '1px solid var(--color-border)',
                  backgroundColor: 'var(--color-surface)',
                  cursor: isFetching || effectivePage <= 1 ? 'not-allowed' : 'pointer',
                  display: 'flex',
                  alignItems: 'center',
                  gap: '4px',
                  fontSize: 'var(--font-size-xs)',
                }}
              >
                <ChevronLeft size={14} /> Prev
              </button>
              <button
                disabled={isFetching || isError || effectivePage >= totalPages}
                onClick={() => setCurrentPage((p) => Math.min(p + 1, totalPages))}
                style={{
                  padding: '4px 8px',
                  borderRadius: 'var(--radius-md)',
                  border: '1px solid var(--color-border)',
                  backgroundColor: 'var(--color-surface)',
                  cursor: isFetching || isError || effectivePage >= totalPages ? 'not-allowed' : 'pointer',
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

      {/* Ticket Chat & Details Workspace Modal */}
      <TicketDetailModal
        ticket={activeSelectedTicket}
        isOpen={isDetailOpen}
        onClose={handleCloseDetailModal}
        onOpenResolve={handleOpenResolveFromDetail}
        onOpenEscalate={handleOpenEscalateFromDetail}
        actionFeedback={actionFeedback}
        onDismissActionFeedback={() => setActionFeedback(null)}
      />

      {/* Resolve Confirmation Dialog */}
      <ConfirmDialog
        isOpen={isResolveOpen}
        title="Resolve Grievance"
        description="Describe how the complaint was addressed and what resolution was communicated to the customer or worker."
        confirmLabel="Confirm & Close Ticket"
        remarksLabel="Resolution Summary"
        requireRemarks={true}
        remarksPlaceholder="Enter resolution summary notes shown to the customer or worker (do not include private staff-only remarks)..."
        isLoading={resolveMutation.isPending}
        errorMessage={resolveError}
        onConfirm={(remarks) => {
          const trimmedRemarks = remarks?.trim();
          const targetTicket = activeSelectedTicket || selectedTicket;
          if (targetTicket && !canUserResolveTicket(targetTicket.status, user?.role, canManage)) {
            setResolveError('Tickets in Escalated status cannot be resolved directly from the support queue.');
            return;
          }
          if (targetTicket && trimmedRemarks) {
            setResolveError(null);
            resolveMutation.mutate({
              ticketId: targetTicket.id,
              remarks: trimmedRemarks,
              etag: targetTicket.etag,
            });
          }
        }}
        onCancel={() => {
          setIsResolveOpen(false);
          reopenDetailAfterActionRef.current = false;
          setSelectedTicket(null);
          setResolveError(null);
        }}
      />

      {/* Role-Aware Escalate / Flag Action Dialog */}
      <ConfirmDialog
        isOpen={isEscalateOpen}
        title={escalationConfig.dialogTitle(activeSelectedTicket?.id || selectedTicket?.id || '')}
        description={escalationConfig.dialogDescription}
        confirmLabel={escalationConfig.dialogConfirmLabel}
        isDestructive={true}
        requireRemarks={true}
        remarksLabel={escalationConfig.remarksLabel}
        remarksPlaceholder={escalationConfig.remarksPlaceholder}
        isLoading={escalateMutation.isPending}
        errorMessage={escalateError}
        onConfirm={(remarks) => {
          const trimmedRemarks = remarks?.trim();
          const targetTicket = activeSelectedTicket || selectedTicket;
          if (targetTicket?.status === 'ESCALATED' || targetTicket?.status === 'REPLACEMENT_INITIATED') {
            setEscalateError(escalationConfig.duplicateErrorMessage);
            return;
          }
          if (targetTicket && trimmedRemarks) {
            setEscalateError(null);
            escalateMutation.mutate({
              ticketId: targetTicket.id,
              rationale: trimmedRemarks,
              etag: targetTicket.etag,
            });
          }
        }}
        onCancel={() => {
          setIsEscalateOpen(false);
          reopenDetailAfterActionRef.current = false;
          setSelectedTicket(null);
          setEscalateError(null);
        }}
      />
    </div>
  );
};
