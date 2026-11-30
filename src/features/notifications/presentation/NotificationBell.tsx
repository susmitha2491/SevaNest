/* global HTMLDivElement, HTMLButtonElement, MouseEvent, Node, KeyboardEvent */
import React, { useState, useRef, useEffect, useCallback } from 'react';
import { useNavigate } from 'react-router-dom';
import { useQuery, useMutation, useQueryClient } from '@tanstack/react-query';
import {
  Bell,
  CheckCircle2,
  CheckCheck,
  Users,
  Briefcase,
  ShieldCheck,
  Calendar,
  Headphones,
  CreditCard,
  AlertTriangle,
  RotateCw,
  X,
  ExternalLink,
} from 'lucide-react';
import { notificationRepository, resolveNotificationUrl } from '../data/notificationRepository';
import { NotificationCategory, NotificationItem } from '../domain/types';
import { useAuthStore } from '../../../core/auth/authStore';

function formatRelativeTime(isoString: string): string {
  try {
    const diffMs = Date.now() - new Date(isoString).getTime();
    if (isNaN(diffMs) || diffMs < 0) return 'Just now';
    const minutes = Math.floor(diffMs / 60000);
    if (minutes < 1) return 'Just now';
    if (minutes < 60) return `${minutes}m ago`;
    const hours = Math.floor(minutes / 60);
    if (hours < 24) return `${hours}h ago`;
    const days = Math.floor(hours / 24);
    if (days < 7) return `${days}d ago`;
    return new Date(isoString).toLocaleDateString();
  } catch {
    return 'Recently';
  }
}

function getCategoryIcon(category: NotificationCategory): React.ReactElement {
  switch (category) {
    case 'CUSTOMER':
      return <Users size={15} color="var(--color-primary)" />;
    case 'WORKER':
      return <Briefcase size={15} color="var(--color-primary)" />;
    case 'VERIFICATION':
      return <ShieldCheck size={15} color="#0284c7" />;
    case 'BOOKING':
      return <Calendar size={15} color="#059669" />;
    case 'SUPPORT':
      return <Headphones size={15} color="#ea580c" />;
    case 'PAYMENT':
      return <CreditCard size={15} color="#7c3aed" />;
    case 'SYSTEM':
    default:
      return <AlertTriangle size={15} color="var(--color-accent)" />;
  }
}

export const NotificationBell: React.FC = () => {
  const navigate = useNavigate();
  const queryClient = useQueryClient();
  const user = useAuthStore((s) => s.user);
  const [isOpen, setIsOpen] = useState(false);
  const [filterMode, setFilterMode] = useState<'all' | 'unread'>('all');
  const panelRef = useRef<HTMLDivElement>(null);
  const triggerRef = useRef<HTMLButtonElement>(null);

  // Queries for unread count and notification list
  const { data: unreadCount = 0 } = useQuery({
    queryKey: ['notifications', 'unread-count', user?.id, user?.role],
    queryFn: () => notificationRepository.getUnreadCount(),
    staleTime: 10 * 1000,
    refetchInterval: 30 * 1000,
  });

  const {
    data: notificationsData,
    isLoading,
    isError,
    error,
    refetch,
  } = useQuery({
    queryKey: ['notifications', 'list', user?.id, user?.role, filterMode],
    queryFn: () => notificationRepository.getNotifications({ unreadOnly: filterMode === 'unread' }),
    staleTime: 5 * 1000,
    enabled: Boolean(user) && isOpen,
  });

  const notifications = notificationsData?.items || [];

  // Mutations
  const markAsReadMutation = useMutation({
    mutationFn: (id: string) => notificationRepository.markAsRead(id),
    onSuccess: () => {
      queryClient.invalidateQueries({ queryKey: ['notifications'] });
    },
  });

  const markAllAsReadMutation = useMutation({
    mutationFn: () => notificationRepository.markAllAsRead(),
    onSuccess: () => {
      queryClient.invalidateQueries({ queryKey: ['notifications'] });
    },
  });

  // Close on outside click
  useEffect(() => {
    if (!isOpen) return;
    const handleOutsideClick = (e: MouseEvent) => {
      if (
        panelRef.current &&
        !panelRef.current.contains(e.target as Node) &&
        triggerRef.current &&
        !triggerRef.current.contains(e.target as Node)
      ) {
        setIsOpen(false);
      }
    };
    document.addEventListener('mousedown', handleOutsideClick);
    return () => document.removeEventListener('mousedown', handleOutsideClick);
  }, [isOpen]);

  // Close on Escape key
  useEffect(() => {
    if (!isOpen) return;
    const handleKeyDown = (e: KeyboardEvent) => {
      if (e.key === 'Escape') {
        setIsOpen(false);
        triggerRef.current?.focus();
      }
    };
    window.addEventListener('keydown', handleKeyDown);
    return () => window.removeEventListener('keydown', handleKeyDown);
  }, [isOpen]);

  const handleNotificationClick = useCallback(
    async (item: NotificationItem) => {
      // 1. Mark notification as read
      if (!item.readAt) {
        markAsReadMutation.mutate(item.id);
      }

      // 2. Close panel
      setIsOpen(false);

      // 3. Resolve target URL and navigate
      const targetUrl = resolveNotificationUrl(item.route, user?.role);
      if (targetUrl) {
        try {
          navigate(targetUrl);
        } catch (navError) {
          console.warn('Notification navigation failed gracefully:', navError);
        }
      }
    },
    [markAsReadMutation, navigate, user?.role]
  );

  return (
    <div className="notification-bell-container" style={{ position: 'relative' }}>
      {/* Trigger Bell Button */}
      <button
        ref={triggerRef}
        type="button"
        data-testid="notification-bell-button"
        onClick={() => setIsOpen((prev) => !prev)}
        aria-label={`Notifications${unreadCount > 0 ? ` (${unreadCount} unread)` : ''}`}
        aria-haspopup="dialog"
        aria-expanded={isOpen}
        style={{
          position: 'relative',
          display: 'inline-flex',
          alignItems: 'center',
          justifyContent: 'center',
          width: '36px',
          height: '36px',
          borderRadius: 'var(--radius-full)',
          backgroundColor: isOpen ? 'var(--color-bg-subtle)' : 'transparent',
          border: '1px solid var(--color-border-subtle)',
          color: 'var(--color-text-primary)',
          cursor: 'pointer',
          transition: 'all var(--transition-fast)',
        }}
      >
        <Bell size={18} />
        {unreadCount > 0 && (
          <span
            data-testid="notification-badge"
            style={{
              position: 'absolute',
              top: '-3px',
              right: '-3px',
              minWidth: '18px',
              height: '18px',
              padding: '0 4px',
              borderRadius: 'var(--radius-full)',
              backgroundColor: 'var(--color-status-danger-bg, #ef4444)',
              color: '#ffffff',
              fontSize: '10px',
              fontWeight: 700,
              display: 'flex',
              alignItems: 'center',
              justifyContent: 'center',
              lineHeight: 1,
              boxShadow: '0 1px 2px rgba(0,0,0,0.2)',
              border: '2px solid var(--color-bg-surface, #ffffff)',
            }}
          >
            {unreadCount > 9 ? '9+' : unreadCount}
          </span>
        )}
      </button>

      {/* Dropdown Panel */}
      {isOpen && (
        <div
          ref={panelRef}
          role="dialog"
          aria-label="Notifications Panel"
          data-testid="notification-panel"
          style={{
            position: 'absolute',
            top: 'calc(100% + 8px)',
            right: 0,
            width: '380px',
            maxWidth: 'min(380px, calc(100vw - 24px))',
            backgroundColor: 'var(--color-bg-surface, #ffffff)',
            borderRadius: 'var(--radius-xl, 12px)',
            border: '1px solid var(--color-border, #e2e8f0)',
            boxShadow: '0 12px 30px -4px rgba(0, 0, 0, 0.12), 0 4px 6px -2px rgba(0, 0, 0, 0.05)',
            zIndex: 100,
            display: 'flex',
            flexDirection: 'column',
            overflow: 'hidden',
          }}
        >
          {/* Panel Header */}
          <div
            style={{
              padding: '12px 16px',
              borderBottom: '1px solid var(--color-border-subtle, #f1f5f9)',
              display: 'flex',
              alignItems: 'center',
              justifyContent: 'space-between',
              backgroundColor: 'var(--color-bg-surface, #ffffff)',
            }}
          >
            <div style={{ display: 'flex', alignItems: 'center', gap: '8px' }}>
              <h3
                style={{
                  fontSize: 'var(--font-size-sm, 14px)',
                  fontWeight: 700,
                  color: 'var(--color-text-primary, #0f172a)',
                  margin: 0,
                }}
              >
                Notifications
              </h3>
              {unreadCount > 0 && (
                <span
                  style={{
                    fontSize: '11px',
                    fontWeight: 600,
                    padding: '1px 6px',
                    borderRadius: 'var(--radius-full)',
                    backgroundColor: 'var(--color-primary-subtle, #ecfdf5)',
                    color: 'var(--color-primary, #0d9488)',
                  }}
                >
                  {unreadCount} unread
                </span>
              )}
            </div>

            <div style={{ display: 'flex', alignItems: 'center', gap: '6px' }}>
              {unreadCount > 0 && (
                <button
                  type="button"
                  data-testid="mark-all-read-button"
                  onClick={() => markAllAsReadMutation.mutate()}
                  disabled={markAllAsReadMutation.isPending}
                  style={{
                    display: 'inline-flex',
                    alignItems: 'center',
                    gap: '4px',
                    background: 'none',
                    border: 'none',
                    color: 'var(--color-primary, #0d9488)',
                    fontSize: '11px',
                    fontWeight: 600,
                    cursor: 'pointer',
                    padding: '4px 6px',
                    borderRadius: 'var(--radius-sm)',
                  }}
                  title="Mark all as read"
                >
                  <CheckCheck size={14} />
                  <span>Mark all read</span>
                </button>
              )}
              <button
                type="button"
                onClick={() => setIsOpen(false)}
                aria-label="Close Notifications"
                style={{
                  background: 'none',
                  border: 'none',
                  color: 'var(--color-text-muted, #94a3b8)',
                  cursor: 'pointer',
                  padding: '2px',
                  display: 'flex',
                  alignItems: 'center',
                  justifyContent: 'center',
                }}
              >
                <X size={16} />
              </button>
            </div>
          </div>

          {/* Filter Pills */}
          <div
            style={{
              padding: '8px 16px',
              display: 'flex',
              gap: '6px',
              borderBottom: '1px solid var(--color-border-subtle, #f1f5f9)',
              backgroundColor: 'var(--color-bg-app, #f8fafc)',
            }}
          >
            <button
              type="button"
              data-testid="filter-all"
              onClick={() => setFilterMode('all')}
              style={{
                padding: '3px 10px',
                borderRadius: 'var(--radius-full, 9999px)',
                fontSize: '11px',
                fontWeight: 600,
                border: 'none',
                cursor: 'pointer',
                backgroundColor: filterMode === 'all' ? 'var(--color-primary, #0d9488)' : 'transparent',
                color: filterMode === 'all' ? '#ffffff' : 'var(--color-text-secondary, #64748b)',
                transition: 'all var(--transition-fast)',
              }}
            >
              All
            </button>
            <button
              type="button"
              data-testid="filter-unread"
              onClick={() => setFilterMode('unread')}
              style={{
                padding: '3px 10px',
                borderRadius: 'var(--radius-full, 9999px)',
                fontSize: '11px',
                fontWeight: 600,
                border: 'none',
                cursor: 'pointer',
                backgroundColor: filterMode === 'unread' ? 'var(--color-primary, #0d9488)' : 'transparent',
                color: filterMode === 'unread' ? '#ffffff' : 'var(--color-text-secondary, #64748b)',
                transition: 'all var(--transition-fast)',
              }}
            >
              Unread {unreadCount > 0 && `(${unreadCount})`}
            </button>
          </div>

          {/* Notification List Container */}
          <div
            style={{
              maxHeight: '380px',
              overflowY: 'auto',
              display: 'flex',
              flexDirection: 'column',
            }}
          >
            {isLoading && (
              <div
                data-testid="notification-loading"
                style={{
                  padding: '32px 16px',
                  display: 'flex',
                  flexDirection: 'column',
                  alignItems: 'center',
                  gap: '8px',
                  color: 'var(--color-text-muted, #94a3b8)',
                  fontSize: 'var(--font-size-xs, 12px)',
                }}
              >
                <RotateCw size={18} className="animate-spin" />
                <span>Loading notifications...</span>
              </div>
            )}

            {isError && (
              <div
                data-testid="notification-error"
                style={{
                  padding: '24px 16px',
                  display: 'flex',
                  flexDirection: 'column',
                  alignItems: 'center',
                  gap: '8px',
                  textAlign: 'center',
                }}
              >
                <AlertTriangle size={24} color="var(--color-status-danger-text, #dc2626)" />
                <span
                  style={{
                    fontSize: 'var(--font-size-xs, 12px)',
                    color: 'var(--color-text-secondary, #64748b)',
                  }}
                >
                  {error instanceof Error ? error.message : 'Failed to load notifications.'}
                </span>
                <button
                  type="button"
                  onClick={() => refetch()}
                  style={{
                    padding: '4px 12px',
                    borderRadius: 'var(--radius-md, 6px)',
                    backgroundColor: 'var(--color-bg-subtle, #f1f5f9)',
                    border: '1px solid var(--color-border-subtle, #e2e8f0)',
                    fontSize: '11px',
                    fontWeight: 600,
                    cursor: 'pointer',
                    color: 'var(--color-text-primary, #0f172a)',
                  }}
                >
                  Retry
                </button>
              </div>
            )}

            {!isLoading && !isError && notifications.length === 0 && (
              <div
                data-testid="notification-empty"
                style={{
                  padding: '40px 20px',
                  display: 'flex',
                  flexDirection: 'column',
                  alignItems: 'center',
                  textAlign: 'center',
                  gap: '10px',
                }}
              >
                <div
                  style={{
                    width: '44px',
                    height: '44px',
                    borderRadius: 'var(--radius-full)',
                    backgroundColor: 'var(--color-primary-subtle, #ecfdf5)',
                    display: 'flex',
                    alignItems: 'center',
                    justifyContent: 'center',
                  }}
                >
                  <CheckCircle2 size={24} color="var(--color-primary, #0d9488)" />
                </div>
                <div>
                  <div
                    style={{
                      fontSize: 'var(--font-size-sm, 14px)',
                      fontWeight: 700,
                      color: 'var(--color-text-primary, #0f172a)',
                    }}
                  >
                    You're all caught up
                  </div>
                  <div
                    style={{
                      fontSize: 'var(--font-size-xs, 12px)',
                      color: 'var(--color-text-muted, #94a3b8)',
                      marginTop: '2px',
                    }}
                  >
                    {filterMode === 'unread' ? 'No unread notifications to review.' : 'No recent notifications.'}
                  </div>
                </div>
              </div>
            )}

            {!isLoading &&
              !isError &&
              notifications.map((item) => {
                const isUnread = !item.readAt;
                return (
                  <div
                    key={item.id}
                    role="button"
                    tabIndex={0}
                    data-testid={`notification-item-${item.id}`}
                    data-unread={isUnread ? 'true' : 'false'}
                    onClick={() => handleNotificationClick(item)}
                    onKeyDown={(e) => {
                      if (e.key === 'Enter' || e.key === ' ') {
                        e.preventDefault();
                        handleNotificationClick(item);
                      }
                    }}
                    style={{
                      padding: '12px 16px',
                      display: 'flex',
                      gap: '12px',
                      alignItems: 'flex-start',
                      cursor: 'pointer',
                      borderBottom: '1px solid var(--color-border-subtle, #f1f5f9)',
                      backgroundColor: isUnread
                        ? 'rgba(13, 148, 136, 0.04)'
                        : 'transparent',
                      transition: 'background-color var(--transition-fast)',
                    }}
                    className="notification-item-card"
                  >
                    {/* Category Icon */}
                    <div
                      style={{
                        width: '32px',
                        height: '32px',
                        borderRadius: 'var(--radius-md, 8px)',
                        backgroundColor: isUnread
                          ? 'var(--color-bg-surface, #ffffff)'
                          : 'var(--color-bg-subtle, #f8fafc)',
                        border: '1px solid var(--color-border-subtle, #e2e8f0)',
                        display: 'flex',
                        alignItems: 'center',
                        justifyContent: 'center',
                        flexShrink: 0,
                        marginTop: '2px',
                      }}
                    >
                      {getCategoryIcon(item.category)}
                    </div>

                    {/* Content */}
                    <div style={{ flex: 1, minWidth: 0 }}>
                      <div
                        style={{
                          display: 'flex',
                          alignItems: 'center',
                          justifyContent: 'space-between',
                          gap: '6px',
                        }}
                      >
                        <span
                          style={{
                            fontSize: 'var(--font-size-xs, 12px)',
                            fontWeight: isUnread ? 700 : 500,
                            color: 'var(--color-text-primary, #0f172a)',
                            lineHeight: 1.3,
                            overflow: 'hidden',
                            textOverflow: 'ellipsis',
                            whiteSpace: 'nowrap',
                          }}
                        >
                          {item.title}
                        </span>
                        <span
                          style={{
                            fontSize: '10px',
                            color: 'var(--color-text-muted, #94a3b8)',
                            whiteSpace: 'nowrap',
                            flexShrink: 0,
                          }}
                        >
                          {formatRelativeTime(item.createdAt)}
                        </span>
                      </div>

                      <p
                        style={{
                          margin: '3px 0 0 0',
                          fontSize: '11px',
                          color: isUnread
                            ? 'var(--color-text-secondary, #475569)'
                            : 'var(--color-text-muted, #94a3b8)',
                          lineHeight: 1.4,
                          display: '-webkit-box',
                          WebkitLineClamp: 2,
                          WebkitBoxOrient: 'vertical',
                          overflow: 'hidden',
                        }}
                      >
                        {item.body}
                      </p>

                      {item.route && (
                        <div
                          style={{
                            marginTop: '6px',
                            display: 'inline-flex',
                            alignItems: 'center',
                            gap: '3px',
                            fontSize: '10px',
                            fontWeight: 600,
                            color: 'var(--color-primary, #0d9488)',
                          }}
                        >
                          <span>View {item.route.type}</span>
                          <ExternalLink size={10} />
                        </div>
                      )}
                    </div>

                    {/* Unread dot */}
                    {isUnread && (
                      <span
                        data-testid="unread-indicator"
                        style={{
                          width: '7px',
                          height: '7px',
                          borderRadius: 'var(--radius-full)',
                          backgroundColor: 'var(--color-primary, #0d9488)',
                          flexShrink: 0,
                          marginTop: '6px',
                        }}
                      />
                    )}
                  </div>
                );
              })}
          </div>
        </div>
      )}
    </div>
  );
};
