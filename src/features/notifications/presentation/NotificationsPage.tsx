/* global CustomEvent */
import React, { useMemo, useState } from 'react';
import { useNavigate } from 'react-router-dom';
import { useQuery, useMutation, useQueryClient } from '@tanstack/react-query';
import {
  Bell,
  CheckCheck,
  Check,
  MailOpen,
  RefreshCw,
  ExternalLink,
  AlertTriangle,
  Inbox,
  ChevronLeft,
  ChevronRight,
  Users,
  Briefcase,
  ShieldCheck,
  Calendar,
  Headphones,
  CreditCard,
  Clock,
  Star,
} from 'lucide-react';
import {
  notificationRepository,
  resolveNotificationNavigation,
  getNotificationActionLabel,
  formatVerificationCheckDisplayLabel,
} from '../data/notificationRepository';
import {
  NotificationCategory,
  NotificationItem,
  NotificationPageResult,
  NotificationReadStatusFilter,
} from '../domain/types';
import {
  formatCompactWorkerId,
  formatRelativeTime,
  getAuthorizedCategoriesFromBackendSet,
  getNotificationCategoryLabel,
  getSupportPriorityBadge,
  isSupportTicketItem,
  isWorkerVerificationItem,
  sanitizeCardWorkerName,
} from '../domain/notificationFormatting';
import { useAuthStore } from '../../../core/auth/authStore';
import { useDebounce } from '../../../shared/hooks/useDebounce';
import { useIsMobile } from '../../../shared/hooks/useIsMobile';
import { SearchInput } from '../../../components/common/SearchInput';
import { CustomSelect } from '../../../components/common/CustomSelect';
import { LoadingSpinner } from '../../../shared/components/LoadingSpinner/LoadingSpinner';
import { formatDateTimeIST } from '../../../shared/formatters/dateTime';

function renderCategoryIcon(category: NotificationCategory, size = 16): React.ReactElement {
  switch (category) {
    case 'CUSTOMER':
      return <Users size={size} color="var(--color-primary, #0d9488)" />;
    case 'WORKER':
      return <Briefcase size={size} color="var(--color-primary, #0d9488)" />;
    case 'VERIFICATION':
      return <ShieldCheck size={size} color="#0284c7" />;
    case 'BOOKING':
      return <Calendar size={size} color="#059669" />;
    case 'ATTENDANCE':
      return <Clock size={size} color="#0284c7" />;
    case 'RATING':
      return <Star size={size} color="#d97706" />;
    case 'SUPPORT':
      return <Headphones size={size} color="#ea580c" />;
    case 'PAYMENT':
      return <CreditCard size={size} color="#7c3aed" />;
    case 'SYSTEM':
    default:
      return <AlertTriangle size={size} color="var(--color-accent, #d97706)" />;
  }
}

const PAGE_LIMIT = 20;

export const NotificationsPage: React.FC = () => {
  const navigate = useNavigate();
  const queryClient = useQueryClient();
  const user = useAuthStore((s) => s.user);
  const isAuthenticated = useAuthStore((s) => s.isAuthenticated);
  const accessToken = useAuthStore((s) => s.accessToken);
  const hasActiveAuth = Boolean(user && isAuthenticated && accessToken);
  const isMobile = useIsMobile(767);

  const [statusFilter, setStatusFilter] = useState<NotificationReadStatusFilter>('RECENT');
  const [categoryFilter, setCategoryFilter] = useState<NotificationCategory | 'ALL'>('ALL');
  const [searchTerm, setSearchTerm] = useState('');
  const debouncedSearch = useDebounce(searchTerm, 300);
  const [currentPage, setCurrentPage] = useState(1);
  const [actionBanner, setActionBanner] = useState<{
    type: 'success' | 'error';
    message: string;
  } | null>(null);
  const [openingId, setOpeningId] = useState<string | null>(null);

  const unreadCountQueryKey = useMemo(
    () => ['notifications', 'unread-count', user?.id, user?.role] as const,
    [user?.id, user?.role]
  );

  const { data: unreadCount = 0 } = useQuery({
    queryKey: unreadCountQueryKey,
    queryFn: () => notificationRepository.getUnreadCount(),
    enabled: hasActiveAuth,
    staleTime: 10_000,
    refetchOnWindowFocus: true,
  });

  const { data: scannedCategories = [] } = useQuery({
    queryKey: ['notifications', 'categories', user?.id, user?.role],
    queryFn: () =>
      typeof notificationRepository.getAvailableCategories === 'function'
        ? notificationRepository.getAvailableCategories()
        : Promise.resolve<NotificationCategory[]>([]),
    enabled: hasActiveAuth,
    staleTime: 30_000,
  });

  const {
    data: pageResult,
    isLoading,
    isFetching,
    isError,
    error,
    refetch,
  } = useQuery({
    queryKey: [
      'notifications',
      'page',
      user?.id,
      user?.role,
      statusFilter,
      categoryFilter,
      debouncedSearch,
      currentPage,
    ],
    queryFn: () =>
      notificationRepository.getNotifications({
        unreadOnly: statusFilter === 'RECENT' || statusFilter === 'UNREAD' ? true : undefined,
        category: categoryFilter,
        search: debouncedSearch.trim() || undefined,
        page: currentPage,
        limit: PAGE_LIMIT,
      }),
    enabled: hasActiveAuth,
    retry: false,
  });

  const items = useMemo(() => {
    const list = pageResult?.items || [];
    return [...list].sort((a, b) => {
      const ta = Date.parse(a.createdAt || '');
      const tb = Date.parse(b.createdAt || '');
      return (Number.isFinite(tb) ? tb : 0) - (Number.isFinite(ta) ? ta : 0);
    });
  }, [pageResult?.items]);
  const totalCount = pageResult?.total ?? items.length;
  const totalPages = pageResult?.totalPages ?? Math.max(1, Math.ceil(totalCount / PAGE_LIMIT));
  const safePage = Math.min(currentPage, totalPages);

  const availableCategoryOptions = useMemo(() => {
    const presentSet = new Set<NotificationCategory>([
      ...scannedCategories,
      ...(pageResult?.availableCategories || []),
      ...items.map((i) => i.category),
    ]);
    return getAuthorizedCategoriesFromBackendSet(presentSet, user, categoryFilter);
  }, [scannedCategories, pageResult?.availableCategories, items, user, categoryFilter]);

  const markAsReadMutation = useMutation({
    mutationFn: (id: string) => notificationRepository.markAsRead(id),
    onMutate: async (id: string) => {
      await queryClient.cancelQueries({ queryKey: unreadCountQueryKey });
      await queryClient.cancelQueries({ queryKey: ['notifications', 'page'] });
      const prevCount = queryClient.getQueryData<number>(unreadCountQueryKey);
      const prevPages = queryClient.getQueriesData<NotificationPageResult>({
        queryKey: ['notifications', 'page'],
      });
      if (typeof prevCount === 'number' && prevCount > 0) {
        queryClient.setQueryData<number>(unreadCountQueryKey, Math.max(0, prevCount - 1));
      }
      const nowIso = new Date().toISOString();
      for (const [qk, old] of prevPages) {
        if (!old) continue;
        const qStatus = qk[4] as NotificationReadStatusFilter | undefined;
        if (qStatus === 'RECENT' || qStatus === 'UNREAD') {
          const nextItems = old.items.filter((item) => item.id !== id);
          const removed = nextItems.length < old.items.length;
          const nextTotal = removed ? Math.max(0, old.total - 1) : old.total;
          queryClient.setQueryData<NotificationPageResult>(qk, {
            ...old,
            items: nextItems,
            total: nextTotal,
            totalPages: Math.max(1, Math.ceil(nextTotal / PAGE_LIMIT)),
            unreadCount: Math.max(0, old.unreadCount - 1),
          });
        } else if (qStatus === 'ALL') {
          queryClient.setQueryData<NotificationPageResult>(qk, {
            ...old,
            items: old.items.map((item) =>
              item.id === id ? { ...item, readAt: item.readAt || nowIso } : item
            ),
            unreadCount: Math.max(0, old.unreadCount - 1),
          });
        }
      }
      return { prevCount, prevPages };
    },
    onError: (err, _id, ctx) => {
      if (ctx && typeof ctx.prevCount === 'number') {
        queryClient.setQueryData<number>(unreadCountQueryKey, ctx.prevCount);
      }
      if (ctx?.prevPages) {
        for (const [qk, old] of ctx.prevPages) {
          queryClient.setQueryData(qk, old);
        }
      }
      setActionBanner({
        type: 'error',
        message: err instanceof Error ? err.message : 'Unable to mark notification as read.',
      });
    },
    onSettled: () => {
      queryClient.invalidateQueries({ queryKey: ['notifications'] });
    },
  });

  const markAsUnreadMutation = useMutation({
    mutationFn: (id: string) => notificationRepository.markAsUnread(id),
    onMutate: async (id: string) => {
      await queryClient.cancelQueries({ queryKey: unreadCountQueryKey });
      await queryClient.cancelQueries({ queryKey: ['notifications', 'page'] });
      const prevCount = queryClient.getQueryData<number>(unreadCountQueryKey);
      const prevPages = queryClient.getQueriesData<NotificationPageResult>({
        queryKey: ['notifications', 'page'],
      });
      if (typeof prevCount === 'number') {
        queryClient.setQueryData<number>(unreadCountQueryKey, prevCount + 1);
      }
      let movedItem: NotificationItem | undefined;
      for (const [, old] of prevPages) {
        const hit = old?.items.find((item) => item.id === id);
        if (hit) {
          movedItem = hit;
          break;
        }
      }
      for (const [qk, old] of prevPages) {
        if (!old) continue;
        const qStatus = qk[4] as NotificationReadStatusFilter | undefined;
        const qCategory = qk[5] as NotificationCategory | 'ALL' | undefined;
        const qSearch = qk[6] as string | undefined;
        const qPage = qk[7] as number | undefined;
        if (qStatus === 'ALL') {
          queryClient.setQueryData<NotificationPageResult>(qk, {
            ...old,
            items: old.items.map((item) => (item.id === id ? { ...item, readAt: null } : item)),
            unreadCount: old.unreadCount + 1,
          });
        } else if (
          (qStatus === 'RECENT' || qStatus === 'UNREAD') &&
          movedItem &&
          qPage === 1 &&
          (!qCategory || qCategory === 'ALL' || qCategory === movedItem.category) &&
          !qSearch &&
          !old.items.some((item) => item.id === id)
        ) {
          const updated = [{ ...movedItem, readAt: null }, ...old.items].sort(
            (a, b) => Date.parse(b.createdAt || '') - Date.parse(a.createdAt || '')
          );
          const nextTotal = old.total + 1;
          queryClient.setQueryData<NotificationPageResult>(qk, {
            ...old,
            items: updated.slice(0, old.limit || PAGE_LIMIT),
            total: nextTotal,
            totalPages: Math.max(1, Math.ceil(nextTotal / PAGE_LIMIT)),
            unreadCount: old.unreadCount + 1,
          });
        }
      }
      return { prevCount, prevPages };
    },
    onError: (err, _id, ctx) => {
      if (ctx && typeof ctx.prevCount === 'number') {
        queryClient.setQueryData<number>(unreadCountQueryKey, ctx.prevCount);
      }
      if (ctx?.prevPages) {
        for (const [qk, old] of ctx.prevPages) {
          queryClient.setQueryData(qk, old);
        }
      }
      setActionBanner({
        type: 'error',
        message: err instanceof Error ? err.message : 'Unable to mark notification as unread.',
      });
    },
    onSettled: () => {
      queryClient.invalidateQueries({ queryKey: ['notifications'] });
    },
  });

  const markAllAsReadMutation = useMutation({
    mutationFn: () => notificationRepository.markAllAsRead(),
    onMutate: async () => {
      await queryClient.cancelQueries({ queryKey: unreadCountQueryKey });
      await queryClient.cancelQueries({ queryKey: ['notifications', 'page'] });
      const prevCount = queryClient.getQueryData<number>(unreadCountQueryKey);
      const prevPages = queryClient.getQueriesData<NotificationPageResult>({
        queryKey: ['notifications', 'page'],
      });
      queryClient.setQueryData<number>(unreadCountQueryKey, 0);
      const nowIso = new Date().toISOString();
      for (const [qk, old] of prevPages) {
        if (!old) continue;
        const qStatus = qk[4] as NotificationReadStatusFilter | undefined;
        if (qStatus === 'RECENT' || qStatus === 'UNREAD') {
          queryClient.setQueryData<NotificationPageResult>(qk, {
            ...old,
            items: [],
            total: 0,
            totalPages: 1,
            hasMore: false,
            unreadCount: 0,
          });
        } else if (qStatus === 'ALL') {
          queryClient.setQueryData<NotificationPageResult>(qk, {
            ...old,
            items: old.items.map((item) => ({ ...item, readAt: item.readAt || nowIso })),
            unreadCount: 0,
          });
        }
      }
      return { prevCount, prevPages };
    },
    onSuccess: () => {
      setActionBanner({
        type: 'success',
        message: 'All notifications marked as read.',
      });
    },
    onError: (err, _vars, ctx) => {
      if (ctx && typeof ctx.prevCount === 'number') {
        queryClient.setQueryData<number>(unreadCountQueryKey, ctx.prevCount);
      }
      if (ctx?.prevPages) {
        for (const [qk, old] of ctx.prevPages) {
          queryClient.setQueryData(qk, old);
        }
      }
      setActionBanner({
        type: 'error',
        message: err instanceof Error ? err.message : 'Failed to mark all notifications as read.',
      });
    },
    onSettled: () => {
      queryClient.invalidateQueries({ queryKey: ['notifications'] });
    },
  });

  const handleOpenRelatedRecord = async (item: NotificationItem) => {
    if (!item.route || openingId === item.id) return;
    setOpeningId(item.id);
    setActionBanner(null);

    if (!item.readAt) {
      markAsReadMutation.mutate(item.id);
    }

    try {
      const resolution = await resolveNotificationNavigation(item, user);
      if (resolution.url) {
        if (
          item.category === 'VERIFICATION' ||
          item.category === 'WORKER' ||
          resolution.url.startsWith('/verification')
        ) {
          queryClient.invalidateQueries({ queryKey: ['verification'] });
          queryClient.invalidateQueries({ queryKey: ['workers'] });
        }
        navigate(resolution.url);
      } else if (resolution.message) {
        setActionBanner({ type: 'error', message: resolution.message });
        if (typeof window !== 'undefined' && typeof CustomEvent === 'function') {
          window.dispatchEvent(
            new CustomEvent('sevanest:toast', {
              detail: { message: resolution.message, type: 'error' },
            })
          );
        }
      }
    } catch (navErr) {
      setActionBanner({
        type: 'error',
        message: navErr instanceof Error ? navErr.message : 'Unable to open related record.',
      });
    } finally {
      setOpeningId(null);
    }
  };

  const resetFilters = () => {
    setStatusFilter('RECENT');
    setCategoryFilter('ALL');
    setSearchTerm('');
    setCurrentPage(1);
  };

  const hasActiveFilters =
    statusFilter !== 'RECENT' || categoryFilter !== 'ALL' || Boolean(debouncedSearch.trim());

  const startRange = totalCount === 0 ? 0 : (safePage - 1) * PAGE_LIMIT + 1;
  const endRange = Math.min(totalCount, (safePage - 1) * PAGE_LIMIT + items.length);

  return (
    <div
      data-testid="notifications-page"
      style={{
        display: 'flex',
        flexDirection: 'column',
        gap: 'var(--space-4)',
        width: '100%',
        minWidth: 0,
      }}
    >
      {/* Page Header */}
      <div
        style={{
          display: 'flex',
          alignItems: isMobile ? 'flex-start' : 'center',
          justifyContent: 'space-between',
          flexDirection: isMobile ? 'column' : 'row',
          gap: '12px',
        }}
      >
        <div>
          <div style={{ display: 'flex', alignItems: 'center', gap: '10px', flexWrap: 'wrap' }}>
            <h1
              style={{
                margin: 0,
                fontSize: 'var(--font-size-3xl, 24px)',
                fontWeight: 700,
                color: 'var(--color-navy, #0f172a)',
              }}
            >
              Notifications
            </h1>
            {unreadCount > 0 && (
              <span
                data-testid="notifications-page-unread-pill"
                style={{
                  fontSize: '12px',
                  fontWeight: 700,
                  padding: '2px 10px',
                  borderRadius: '9999px',
                  backgroundColor: 'var(--color-primary-subtle, #ecfdf5)',
                  color: 'var(--color-primary, #0d9488)',
                  border: '1px solid var(--color-primary-muted, #99f6e4)',
                }}
              >
                {unreadCount} unread
              </span>
            )}
          </div>
          <p
            style={{
              margin: '4px 0 0 0',
              fontSize: 'var(--font-size-sm, 13px)',
              color: 'var(--color-text-secondary, #475569)',
            }}
          >
            Centralized operational updates and actionable alerts authorized for your role.
          </p>
        </div>

        <div style={{ display: 'flex', alignItems: 'center', gap: '8px', flexWrap: 'wrap' }}>
          {unreadCount > 0 && (
            <button
              type="button"
              data-testid="notifications-mark-all-read-btn"
              disabled={markAllAsReadMutation.isPending}
              onClick={() => markAllAsReadMutation.mutate()}
              style={{
                display: 'inline-flex',
                alignItems: 'center',
                gap: '6px',
                padding: '8px 14px',
                borderRadius: '8px',
                border: '1px solid var(--color-primary, #0d9488)',
                backgroundColor: 'var(--color-primary, #0d9488)',
                color: '#ffffff',
                fontSize: '13px',
                fontWeight: 600,
                cursor: markAllAsReadMutation.isPending ? 'not-allowed' : 'pointer',
                opacity: markAllAsReadMutation.isPending ? 0.7 : 1,
              }}
            >
              <CheckCheck size={15} />
              <span>Mark All as Read</span>
            </button>
          )}
          <button
            type="button"
            data-testid="notifications-refresh-btn"
            disabled={isFetching}
            onClick={() => refetch()}
            style={{
              display: 'inline-flex',
              alignItems: 'center',
              gap: '6px',
              padding: '8px 14px',
              borderRadius: '8px',
              border: '1px solid var(--color-border, #e2e8f0)',
              backgroundColor: 'var(--color-bg-surface, #ffffff)',
              color: 'var(--color-text-primary, #0f172a)',
              fontSize: '13px',
              fontWeight: 600,
              cursor: isFetching ? 'wait' : 'pointer',
            }}
          >
            <RefreshCw size={14} className={isFetching ? 'animate-spin' : undefined} />
            <span>Refresh</span>
          </button>
        </div>
      </div>

      {/* Feedback Banner */}
      {actionBanner && (
        <div
          role={actionBanner.type === 'error' ? 'alert' : 'status'}
          data-testid="notifications-page-feedback"
          style={{
            padding: '10px 14px',
            borderRadius: '8px',
            fontSize: '13px',
            fontWeight: 600,
            display: 'flex',
            alignItems: 'center',
            justifyContent: 'space-between',
            gap: '10px',
            backgroundColor: actionBanner.type === 'error' ? '#fef2f2' : '#f0fdf4',
            color: actionBanner.type === 'error' ? '#b91c1c' : '#166534',
            border: `1px solid ${actionBanner.type === 'error' ? '#fecaca' : '#bbf7d0'}`,
          }}
        >
          <span>{actionBanner.message}</span>
          <button
            type="button"
            onClick={() => setActionBanner(null)}
            style={{
              background: 'none',
              border: 'none',
              color: 'inherit',
              fontWeight: 700,
              cursor: 'pointer',
              fontSize: '12px',
            }}
          >
            Dismiss
          </button>
        </div>
      )}

      {/* Compact Single-Row Control Bar */}
      <div
        style={{
          backgroundColor: 'var(--color-bg-surface, #ffffff)',
          border: '1px solid var(--color-border, #e2e8f0)',
          borderRadius: '12px',
          padding: '12px 18px',
          boxShadow: 'var(--shadow-sm)',
          display: 'flex',
          alignItems: isMobile ? 'stretch' : 'center',
          justifyContent: 'space-between',
          flexDirection: isMobile ? 'column' : 'row',
          gap: '12px',
          flexWrap: 'wrap',
          width: '100%',
          boxSizing: 'border-box',
        }}
      >
        <div
          role="tablist"
          aria-label="Notification read status"
          style={{
            display: 'inline-flex',
            backgroundColor: 'var(--color-bg-app, #f8fafc)',
            border: '1px solid var(--color-border, #e2e8f0)',
            borderRadius: '9px',
            padding: '3px',
            gap: '4px',
            alignSelf: isMobile ? 'flex-start' : 'auto',
          }}
        >
          {(
            [
              { id: 'RECENT', label: 'Recent' },
              { id: 'UNREAD', label: unreadCount > 0 ? `Unread (${unreadCount})` : 'Unread' },
              { id: 'ALL', label: 'All Notifications' },
            ] as const
          ).map((tab) => {
            const active = statusFilter === tab.id;
            return (
              <button
                key={tab.id}
                type="button"
                role="tab"
                aria-selected={active}
                data-testid={`notifications-tab-${tab.id}`}
                onClick={() => {
                  setStatusFilter(tab.id);
                  setCurrentPage(1);
                }}
                style={{
                  padding: '6px 14px',
                  borderRadius: '6px',
                  border: 'none',
                  fontSize: '13px',
                  fontWeight: active ? 600 : 500,
                  cursor: 'pointer',
                  backgroundColor: active ? 'var(--color-primary, #0d9488)' : 'transparent',
                  color: active ? '#ffffff' : 'var(--color-text-secondary, #475569)',
                  transition: 'all var(--transition-fast)',
                  whiteSpace: 'nowrap',
                }}
              >
                {tab.label}
              </button>
            );
          })}
        </div>

        <div
          style={{
            display: 'flex',
            alignItems: 'center',
            gap: '10px',
            flexWrap: 'wrap',
            flex: isMobile ? '1 1 auto' : '0 1 auto',
            justifyContent: isMobile ? 'stretch' : 'flex-end',
          }}
        >
          <div style={{ flex: isMobile ? '1 1 200px' : '0 0 280px', minWidth: isMobile ? 0 : '220px' }}>
            <SearchInput
              value={searchTerm}
              onChange={(val) => {
                setSearchTerm(val);
                setCurrentPage(1);
              }}
              placeholder="Search notifications..."
              ariaLabel="Search notifications"
              data-testid="notifications-search-input"
            />
          </div>

          {availableCategoryOptions.length > 0 && (
            <CustomSelect
              data-testid="notifications-category-select"
              ariaLabel="Filter notifications by category"
              value={categoryFilter}
              onChange={(next) => {
                setCategoryFilter(next as NotificationCategory | 'ALL');
                setCurrentPage(1);
              }}
              selectedLabelPrefix="Category: "
              minWidth={isMobile ? '100%' : '185px'}
              width={isMobile ? '100%' : 'auto'}
              options={[
                { value: 'ALL', label: 'All' },
                ...availableCategoryOptions.map((cat) => ({
                  value: cat.id,
                  label: cat.label,
                })),
              ]}
            />
          )}
        </div>
      </div>

      {/* Main Notification List Surface */}
      <div
        style={{
          backgroundColor: 'var(--color-bg-surface, #ffffff)',
          border: '1px solid var(--color-border, #e2e8f0)',
          borderRadius: '12px',
          boxShadow: 'var(--shadow-sm)',
          overflow: 'hidden',
          width: '100%',
          boxSizing: 'border-box',
        }}
      >
        {isLoading && !pageResult ? (
          <div data-testid="notifications-page-loading" style={{ padding: '48px 16px' }}>
            <LoadingSpinner message="Loading notifications..." />
          </div>
        ) : isError ? (
          <div
            data-testid="notifications-page-error"
            role="alert"
            style={{
              padding: '40px 20px',
              display: 'flex',
              flexDirection: 'column',
              alignItems: 'center',
              textAlign: 'center',
              gap: '10px',
            }}
          >
            <AlertTriangle size={28} color="var(--color-error, #dc2626)" />
            <div style={{ fontSize: '15px', fontWeight: 700, color: 'var(--color-navy, #0f172a)' }}>
              Unable to Load Notifications
            </div>
            <div style={{ fontSize: '13px', color: 'var(--color-text-secondary, #475569)', maxWidth: '460px' }}>
              {error instanceof Error ? error.message : 'Failed to retrieve notifications from the backend.'}
            </div>
            <button
              type="button"
              onClick={() => refetch()}
              style={{
                marginTop: '4px',
                padding: '7px 14px',
                borderRadius: '8px',
                border: '1px solid var(--color-border, #e2e8f0)',
                backgroundColor: 'var(--color-bg-app, #f8fafc)',
                fontSize: '12.5px',
                fontWeight: 600,
                cursor: 'pointer',
              }}
            >
              Retry
            </button>
          </div>
        ) : items.length === 0 ? (
          <div
            data-testid="notifications-page-empty"
            style={{
              padding: '48px 20px',
              display: 'flex',
              flexDirection: 'column',
              alignItems: 'center',
              textAlign: 'center',
              gap: '10px',
            }}
          >
            <div
              style={{
                width: '48px',
                height: '48px',
                borderRadius: '9999px',
                backgroundColor: 'var(--color-bg-app, #f8fafc)',
                border: '1px solid var(--color-border, #e2e8f0)',
                display: 'flex',
                alignItems: 'center',
                justifyContent: 'center',
              }}
            >
              {hasActiveFilters ? (
                <Inbox size={22} color="var(--color-text-muted, #64748b)" />
              ) : (
                <Bell size={22} color="var(--color-primary, #0d9488)" />
              )}
            </div>
            <div style={{ fontSize: '15px', fontWeight: 700, color: 'var(--color-navy, #0f172a)' }}>
              {hasActiveFilters
                ? 'No notifications match your filters'
                : statusFilter === 'RECENT'
                  ? 'All caught up'
                  : 'No notifications found'}
            </div>
            <div style={{ fontSize: '13px', color: 'var(--color-text-secondary, #64748b)', maxWidth: '460px' }}>
              {statusFilter === 'RECENT' && !hasActiveFilters
                ? 'No unread recent notifications. Previously read notifications remain available in All Notifications.'
                : statusFilter === 'UNREAD'
                  ? 'All caught up — no unread notifications right now.'
                  : hasActiveFilters
                    ? 'Try clearing your search query, status tab, or category filter.'
                    : 'Authorized notifications for your role will appear here.'}
            </div>
            {!hasActiveFilters && statusFilter === 'RECENT' && (
              <div style={{ display: 'flex', alignItems: 'center', gap: '8px', marginTop: '4px', flexWrap: 'wrap', justifyContent: 'center' }}>
                <button
                  type="button"
                  data-testid="notifications-empty-view-all-btn"
                  onClick={() => {
                    setStatusFilter('ALL');
                    setCurrentPage(1);
                  }}
                  style={{
                    padding: '7px 14px',
                    borderRadius: '8px',
                    border: '1px solid var(--color-border, #e2e8f0)',
                    backgroundColor: 'var(--color-bg-surface, #ffffff)',
                    color: 'var(--color-primary, #0d9488)',
                    fontSize: '12.5px',
                    fontWeight: 600,
                    cursor: 'pointer',
                  }}
                >
                  View All Notifications
                </button>
              </div>
            )}
            {hasActiveFilters && (
              <button
                type="button"
                data-testid="notifications-clear-filters-btn"
                onClick={resetFilters}
                style={{
                  marginTop: '4px',
                  padding: '7px 14px',
                  borderRadius: '8px',
                  border: '1px solid var(--color-border, #e2e8f0)',
                  backgroundColor: 'var(--color-bg-surface, #ffffff)',
                  color: 'var(--color-primary, #0d9488)',
                  fontSize: '12.5px',
                  fontWeight: 600,
                  cursor: 'pointer',
                }}
              >
                Clear Filters
              </button>
            )}
          </div>
        ) : (
          <div style={{ display: 'flex', flexDirection: 'column' }}>
            {items.map((item, idx) => {
              const isUnread = !item.readAt;
              const categoryLabel = getNotificationCategoryLabel(item.category);
              const formattedIstTime = formatDateTimeIST(item.createdAt);
              const relativeTime = formatRelativeTime(item.createdAt);
              const displayTime = formattedIstTime !== '—' ? formattedIstTime : relativeTime;

              const priorityBadge = isSupportTicketItem(item)
                ? getSupportPriorityBadge(item.ticketPriority)
                : null;
              const cleanWorkerName = sanitizeCardWorkerName(item.workerName);
              const cleanWorkerId = formatCompactWorkerId(item.workerId);
              const checkDisplay = isWorkerVerificationItem(item)
                ? formatVerificationCheckDisplayLabel(item.checkType)
                : null;

              const roleTag =
                item.complainantType === 'WORKER'
                  ? 'Worker'
                  : item.complainantType === 'CUSTOMER'
                    ? 'Customer'
                    : null;
              const raisedByText = item.complainantName
                ? roleTag
                  ? `Raised by: ${item.complainantName} (${roleTag})`
                  : `Raised by: ${item.complainantName}`
                : null;

              const metadataParts: string[] = [];
              if (raisedByText) {
                metadataParts.push(raisedByText);
              }
              if (cleanWorkerName && cleanWorkerName !== item.complainantName) {
                metadataParts.push(`Worker: ${cleanWorkerName}`);
              } else if (!cleanWorkerName && cleanWorkerId) {
                metadataParts.push(`Worker ID: ${cleanWorkerId}`);
              }
              if (item.customerName && item.customerName !== item.complainantName) {
                metadataParts.push(`Customer: ${item.customerName}`);
              } else if (!item.customerName && item.customerId && item.customerId !== item.complainantName) {
                metadataParts.push(`Customer ID: ${item.customerId}`);
              }
              if (checkDisplay) metadataParts.push(`Verification: ${checkDisplay}`);
              if (item.bookingRef) metadataParts.push(`Booking: ${item.bookingRef}`);
              if (item.serviceCategory) metadataParts.push(`Service: ${item.serviceCategory}`);
              if (item.paymentAmountText) metadataParts.push(`Amount: ${item.paymentAmountText}`);
              if (item.transactionRef) metadataParts.push(`Ref: ${item.transactionRef}`);
              if (item.attendanceDate) metadataParts.push(`Date: ${item.attendanceDate}`);

              const issueText = isSupportTicketItem(item)
                ? item.ticketSubject || item.ticketDescription
                : undefined;
              const normalizedTitle = item.title.trim().toLowerCase();
              const normalizedBody = (item.body || '').trim().toLowerCase();
              const summaryText = issueText
                ? `Issue: ${issueText}`
                : item.body && normalizedBody !== normalizedTitle
                  ? item.body
                  : null;

              return (
                <article
                  key={item.id}
                  data-testid={`notifications-page-item-${item.id}`}
                  data-unread={isUnread ? 'true' : 'false'}
                  style={{
                    padding: isMobile ? '16px' : '16px 22px',
                    borderBottom:
                      idx < items.length - 1
                        ? '1px solid var(--color-border-subtle, #eef2f6)'
                        : 'none',
                    backgroundColor: isUnread
                      ? 'rgba(13, 148, 136, 0.025)'
                      : 'var(--color-bg-surface, #ffffff)',
                    display: 'flex',
                    flexDirection: isMobile ? 'column' : 'row',
                    alignItems: isMobile ? 'stretch' : 'center',
                    justifyContent: 'space-between',
                    gap: isMobile ? '12px' : '24px',
                    transition: 'background-color var(--transition-fast)',
                  }}
                >
                  {/* Left: Icon + Clean Visual Hierarchy */}
                  <div style={{ display: 'flex', alignItems: 'flex-start', gap: '14px', flex: 1, minWidth: 0 }}>
                    <div
                      style={{
                        width: '36px',
                        height: '36px',
                        borderRadius: '10px',
                        backgroundColor: isUnread ? '#ffffff' : 'var(--color-bg-app, #f8fafc)',
                        border: '1px solid var(--color-border, #e2e8f0)',
                        display: 'flex',
                        alignItems: 'center',
                        justifyContent: 'center',
                        flexShrink: 0,
                        marginTop: '1px',
                      }}
                    >
                      {renderCategoryIcon(item.category, 16)}
                    </div>

                    <div style={{ flex: 1, minWidth: 0, display: 'flex', flexDirection: 'column', gap: '5px' }}>
                      {/* Title + Unread Dot + Relevant Category & Priority Badges */}
                      <div
                        style={{
                          display: 'flex',
                          alignItems: 'center',
                          gap: '8px',
                          flexWrap: 'wrap',
                        }}
                      >
                        {isUnread && (
                          <span
                            data-testid={`notifications-page-unread-dot-${item.id}`}
                            role="img"
                            aria-label="Unread notification"
                            title="Unread"
                            style={{
                              width: '7px',
                              height: '7px',
                              borderRadius: '9999px',
                              backgroundColor: 'var(--color-primary, #0d9488)',
                              flexShrink: 0,
                            }}
                          />
                        )}

                        <h2
                          style={{
                            margin: 0,
                            fontSize: '14.5px',
                            fontWeight: isUnread ? 600 : 500,
                            color: 'var(--color-navy, #0f172a)',
                            lineHeight: 1.35,
                          }}
                        >
                          {item.title}
                        </h2>

                        <span
                          style={{
                            fontSize: '11px',
                            fontWeight: 500,
                            padding: '2px 8px',
                            borderRadius: '9999px',
                            backgroundColor: 'var(--color-bg-app, #f8fafc)',
                            color: 'var(--color-text-secondary, #475569)',
                            border: '1px solid var(--color-border, #e2e8f0)',
                            lineHeight: 1.3,
                          }}
                        >
                          {categoryLabel}
                        </span>

                        {priorityBadge && (
                          <span
                            style={{
                              fontSize: '11px',
                              fontWeight: 600,
                              padding: '2px 8px',
                              borderRadius: '9999px',
                              backgroundColor: priorityBadge.bg,
                              color: priorityBadge.color,
                              border: `1px solid ${priorityBadge.border}`,
                              lineHeight: 1.3,
                            }}
                          >
                            {priorityBadge.label}
                          </span>
                        )}
                      </div>

                      {/* Concise Context (Raised By / Worker / Customer / Booking / Verification) */}
                      {metadataParts.length > 0 && (
                        <div
                          style={{
                            fontSize: '12.5px',
                            fontWeight: 500,
                            color: 'var(--color-text-secondary, #475569)',
                            lineHeight: 1.4,
                          }}
                        >
                          {metadataParts.join(' · ')}
                        </div>
                      )}

                      {/* Related Issue or Clean Message Summary */}
                      {summaryText && (
                        <p
                          style={{
                            margin: 0,
                            fontSize: '13px',
                            color: 'var(--color-text-secondary, #64748b)',
                            lineHeight: 1.45,
                            overflowWrap: 'anywhere',
                          }}
                        >
                          {summaryText}
                        </p>
                      )}
                    </div>
                  </div>

                  {/* Right: Consistently Aligned Date/Time + Clear Actions */}
                  <div
                    style={{
                      display: 'flex',
                      flexDirection: 'column',
                      alignItems: isMobile ? 'flex-start' : 'flex-end',
                      gap: '8px',
                      flexShrink: 0,
                    }}
                  >
                    <time
                      dateTime={item.createdAt}
                      style={{
                        fontSize: '12px',
                        color: 'var(--color-text-muted, #64748b)',
                        fontVariantNumeric: 'tabular-nums',
                        whiteSpace: 'nowrap',
                      }}
                    >
                      {displayTime}
                    </time>

                    <div
                      style={{
                        display: 'flex',
                        alignItems: 'center',
                        gap: '8px',
                        flexWrap: 'wrap',
                        justifyContent: isMobile ? 'flex-start' : 'flex-end',
                      }}
                    >
                      {isUnread ? (
                        <button
                          type="button"
                          data-testid={`notifications-mark-read-${item.id}`}
                          disabled={markAsReadMutation.isPending}
                          onClick={() => markAsReadMutation.mutate(item.id)}
                          style={{
                            display: 'inline-flex',
                            alignItems: 'center',
                            justifyContent: 'center',
                            gap: '5px',
                            padding: '6px 12px',
                            minWidth: isMobile ? undefined : '134px',
                            borderRadius: '7px',
                            border: '1px solid var(--color-border, #cbd5e1)',
                            backgroundColor: '#ffffff',
                            color: 'var(--color-text-primary, #0f172a)',
                            fontSize: '12px',
                            fontWeight: 600,
                            cursor: 'pointer',
                            whiteSpace: 'nowrap',
                          }}
                        >
                          <Check size={13} />
                          <span>Mark as Read</span>
                        </button>
                      ) : (
                        <button
                          type="button"
                          data-testid={`notifications-mark-unread-${item.id}`}
                          disabled={markAsUnreadMutation.isPending}
                          onClick={() => markAsUnreadMutation.mutate(item.id)}
                          style={{
                            display: 'inline-flex',
                            alignItems: 'center',
                            justifyContent: 'center',
                            gap: '5px',
                            padding: '6px 12px',
                            minWidth: isMobile ? undefined : '134px',
                            borderRadius: '7px',
                            border: '1px solid var(--color-border, #cbd5e1)',
                            backgroundColor: '#ffffff',
                            color: 'var(--color-text-secondary, #475569)',
                            fontSize: '12px',
                            fontWeight: 600,
                            cursor: 'pointer',
                            whiteSpace: 'nowrap',
                          }}
                        >
                          <MailOpen size={13} />
                          <span>Mark as Unread</span>
                        </button>
                      )}

                      {item.route && (
                        <button
                          type="button"
                          data-testid={`notifications-open-record-${item.id}`}
                          disabled={openingId === item.id}
                          onClick={() => handleOpenRelatedRecord(item)}
                          style={{
                            display: 'inline-flex',
                            alignItems: 'center',
                            justifyContent: 'center',
                            gap: '5px',
                            padding: '6px 12px',
                            minWidth: isMobile ? undefined : '158px',
                            borderRadius: '7px',
                            border: '1px solid var(--color-primary, #0d9488)',
                            backgroundColor: 'var(--color-primary-subtle, #ecfdf5)',
                            color: 'var(--color-primary, #0d9488)',
                            fontSize: '12px',
                            fontWeight: 600,
                            cursor: openingId === item.id ? 'wait' : 'pointer',
                            whiteSpace: 'nowrap',
                          }}
                        >
                          <span>{getNotificationActionLabel(item)}</span>
                          <ExternalLink size={12} />
                        </button>
                      )}
                    </div>
                  </div>
                </article>
              );
            })}
          </div>
        )}

        {/* Pagination Footer */}
        {!isLoading && !isError && totalCount > 0 && (
          <div
            data-testid="notifications-pagination"
            style={{
              padding: '12px 22px',
              borderTop: '1px solid var(--color-border-subtle, #f1f5f9)',
              backgroundColor: 'var(--color-bg-app, #f8fafc)',
              display: 'flex',
              alignItems: 'center',
              justifyContent: 'space-between',
              flexWrap: 'wrap',
              gap: '10px',
              fontSize: '12.5px',
              color: 'var(--color-text-secondary, #475569)',
            }}
          >
            <span>
              Showing <strong>{startRange}</strong>–<strong>{endRange}</strong> of{' '}
              <strong>{totalCount}</strong> notifications
            </span>

            <div style={{ display: 'flex', alignItems: 'center', gap: '8px' }}>
              <button
                type="button"
                data-testid="notifications-prev-page"
                disabled={safePage <= 1 || isFetching}
                onClick={() => setCurrentPage((p) => Math.max(1, p - 1))}
                style={{
                  display: 'inline-flex',
                  alignItems: 'center',
                  gap: '4px',
                  padding: '5px 10px',
                  borderRadius: '6px',
                  border: '1px solid var(--color-border, #e2e8f0)',
                  backgroundColor: '#ffffff',
                  fontSize: '12px',
                  fontWeight: 600,
                  cursor: safePage <= 1 ? 'not-allowed' : 'pointer',
                  opacity: safePage <= 1 ? 0.5 : 1,
                }}
              >
                <ChevronLeft size={14} />
                <span>Previous</span>
              </button>

              <span>
                Page <strong>{safePage}</strong> of <strong>{totalPages}</strong>
              </span>

              <button
                type="button"
                data-testid="notifications-next-page"
                disabled={safePage >= totalPages || isFetching}
                onClick={() => setCurrentPage((p) => Math.min(totalPages, p + 1))}
                style={{
                  display: 'inline-flex',
                  alignItems: 'center',
                  gap: '4px',
                  padding: '5px 10px',
                  borderRadius: '6px',
                  border: '1px solid var(--color-border, #e2e8f0)',
                  backgroundColor: '#ffffff',
                  fontSize: '12px',
                  fontWeight: 600,
                  cursor: safePage >= totalPages ? 'not-allowed' : 'pointer',
                  opacity: safePage >= totalPages ? 0.5 : 1,
                }}
              >
                <span>Next</span>
                <ChevronRight size={14} />
              </button>
            </div>
          </div>
        )}
      </div>
    </div>
  );
};

export default NotificationsPage;
