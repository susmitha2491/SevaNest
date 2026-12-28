/* global Event, CustomEvent */
import React, { useState, useEffect, useRef } from 'react';
import { Outlet, Link, NavLink, useNavigate, useLocation } from 'react-router-dom';
import { useQueryClient } from '@tanstack/react-query';
import {
  LogOut,
  Menu,
  X,
  User,
  ChevronDown,
  ChevronRight,
  CheckCircle2,
  AlertTriangle,
} from 'lucide-react';
import { useAuthStore } from '../../core/auth/authStore';
import { authRepository } from '../../features/auth/data/authRepository';
import { getRoleLabel, getDefaultLandingRoute } from '../../core/rbac/permissions';
import { getAccessibleNavigation } from '../../core/rbac/navigationRegistry';
import { SessionInactivityGuard } from '../../core/auth/SessionInactivityGuard';
import { NotificationBell } from '../../features/notifications/presentation/NotificationBell';
import { resolveDocumentTitle, useDocumentTitle } from '../../shared/hooks/useDocumentTitle';

export const AppShell: React.FC = () => {
  const [sidebarOpen, setSidebarOpen] = useState(true);
  const [mobileMenuOpen, setMobileMenuOpen] = useState(false);
  const [globalToast, setGlobalToast] = useState<{ message: string; type: 'success' | 'error' } | null>(null);
  const mainViewportRef = useRef<React.ComponentRef<'main'>>(null);
  const isAuthenticated = useAuthStore((state) => state.isAuthenticated);
  const user = useAuthStore((state) => state.user);
  const clearSession = useAuthStore((state) => state.clearSession);
  const navigate = useNavigate();
  const location = useLocation();
  const queryClient = useQueryClient();
  useDocumentTitle(resolveDocumentTitle(location.pathname));

  const accessibleModules = getAccessibleNavigation(user);
  const isDrawerExpanded = sidebarOpen || mobileMenuOpen;
  const dashboardRoute =
    isAuthenticated && user
      ? accessibleModules.find((mod) => mod.id === 'dashboard')?.path || getDefaultLandingRoute(user)
      : '/auth/login';

  // Reset main content scroll position to top on route navigation
  useEffect(() => {
    if (mainViewportRef.current) {
      mainViewportRef.current.scrollTop = 0;
    }
  }, [location.pathname]);

  // Expandable sidebar modules state
  const [expandedModules, setExpandedModules] = useState<Record<string, boolean>>({});

  // Close mobile drawer on navigation or route changes
  useEffect(() => {
    setMobileMenuOpen(false);
  }, [location.pathname]);

  // Close mobile drawer on Escape key
  useEffect(() => {
    const handleKeyDown = (e: { key: string }) => {
      if (e.key === 'Escape') {
        setMobileMenuOpen(false);
      }
    };
    if (mobileMenuOpen) {
      window.addEventListener('keydown', handleKeyDown as (e: unknown) => void);
    }
    return () => window.removeEventListener('keydown', handleKeyDown as (e: unknown) => void);
  }, [mobileMenuOpen]);

  useEffect(() => {
    const handleToast = (e: Event) => {
      const customEvent = e as CustomEvent<{ message: string; type: 'success' | 'error' }>;
      if (customEvent.detail?.message) {
        setGlobalToast(customEvent.detail);
        setTimeout(() => setGlobalToast(null), 5000);
      }
    };
    window.addEventListener('sevanest:toast', handleToast);
    return () => window.removeEventListener('sevanest:toast', handleToast);
  }, []);

  const handleLogout = async () => {
    try {
      await authRepository.logout();
    } catch (err: unknown) {
      // Even if remote/backend logout rejects, client session must be cleared deterministically.
      console.warn('Logout notification error encountered, clearing client session regardless:', err);
    } finally {
      clearSession();
      try {
        queryClient.cancelQueries();
        queryClient.clear();
      } catch {
        // Ignore query client clear error
      }
      navigate('/auth/login', { replace: true, state: null });
    }
  };

  return (
    <div
      className="app-shell-root"
      style={{
        display: 'flex',
        height: '100vh',
        maxHeight: '100vh',
        overflow: 'hidden',
        backgroundColor: 'var(--color-bg-app)',
        width: '100%',
      }}
    >
      {/* Bypass Blocks Skip Link (WCAG 2.4.1) */}
      <a
        href="#main-content"
        className="skip-to-main-link"
        data-testid="skip-to-main-link"
        onClick={(e) => {
          e.preventDefault();
          mainViewportRef.current?.focus();
        }}
      >
        Skip to main content
      </a>

      {/* Mobile Drawer Backdrop */}
      <div
        className={`mobile-sidebar-backdrop ${mobileMenuOpen ? 'active' : ''}`}
        onClick={() => setMobileMenuOpen(false)}
        aria-hidden="true"
      />

      {/* Sidebar Navigation */}
      <aside
        className={`portal-sidebar ${mobileMenuOpen ? 'mobile-open' : ''}`}
        style={{
          width: sidebarOpen ? 'var(--sidebar-width)' : 'var(--sidebar-collapsed-width)',
          backgroundColor: 'var(--color-bg-surface)',
          borderRight: '1px solid var(--color-border-subtle)',
          display: 'flex',
          flexDirection: 'column',
          transition: 'width var(--transition-normal)',
          height: '100%',
          maxHeight: '100%',
          overflow: 'hidden',
          overscrollBehavior: 'contain',
          zIndex: 40,
          flexShrink: 0,
        }}
      >
        {/* Brand Header */}
        <div
          className="sidebar-brand-header"
          data-testid="sidebar-brand-header"
          style={{
            height: 'var(--header-height)',
            display: 'flex',
            alignItems: 'center',
            justifyContent: 'space-between',
            padding: isDrawerExpanded ? '0 12px' : '0 8px',
            borderBottom: '1px solid var(--color-border-subtle)',
            gap: '8px',
            flexShrink: 0,
            boxSizing: 'border-box',
          }}
        >
          <Link
            to={dashboardRoute}
            onClick={() => setMobileMenuOpen(false)}
            className="sidebar-brand-logo-link"
            data-testid="sidebar-brand-logo-link"
            aria-label="Go to Dashboard"
            title="Go to Dashboard"
            style={
              isDrawerExpanded
                ? {
                    display: 'flex',
                    alignItems: 'center',
                    minWidth: 0,
                    flex: '0 1 auto',
                    overflow: 'hidden',
                    cursor: 'pointer',
                    borderRadius: 'var(--radius-sm)',
                    textDecoration: 'none',
                  }
                : {
                    display: 'flex',
                    alignItems: 'center',
                    justifyContent: 'center',
                    height: '32px',
                    width: '28px',
                    flexShrink: 0,
                    overflow: 'hidden',
                    cursor: 'pointer',
                    borderRadius: 'var(--radius-sm)',
                    textDecoration: 'none',
                  }
            }
          >
            <img
              src="/SevaNest_logo-removebg-preview.png"
              alt="SevaNest logo"
              style={
                isDrawerExpanded
                  ? {
                      height: '36px',
                      maxWidth: '132px',
                      width: 'auto',
                      objectFit: 'contain',
                      display: 'block',
                    }
                  : {
                      height: '28px',
                      maxWidth: '28px',
                      width: 'auto',
                      objectFit: 'contain',
                      display: 'block',
                    }
              }
            />
          </Link>

          <button
            type="button"
            className="sidebar-toggle-btn"
            data-testid="sidebar-toggle-btn"
            onClick={() => {
              if (typeof window !== 'undefined' && window.innerWidth < 1024) {
                setMobileMenuOpen(false);
              } else {
                setSidebarOpen(!sidebarOpen);
              }
            }}
            aria-label={mobileMenuOpen ? 'Close navigation drawer' : 'Toggle sidebar'}
            aria-expanded={isDrawerExpanded}
            title={mobileMenuOpen ? 'Close menu' : sidebarOpen ? 'Collapse sidebar' : 'Expand sidebar'}
          >
            {isDrawerExpanded ? <X size={18} strokeWidth={2} /> : <Menu size={20} strokeWidth={2} />}
          </button>
        </div>

        {/* Nav Sections */}
        <div
          className="sidebar-nav-scroll"
          data-testid="sidebar-nav-scroll"
          style={{
            flex: 1,
            minHeight: 0,
            overflowY: 'auto',
            overflowX: 'hidden',
            overscrollBehavior: 'contain',
            padding: 'var(--space-2) 0 var(--space-4) 0',
          }}
        >
          <nav style={{ display: 'flex', flexDirection: 'column', gap: '2px', padding: isDrawerExpanded ? '0 var(--space-2)' : '0 4px' }}>
            {accessibleModules.map((mod) => {
              const Icon = mod.icon;
              const hasSubItems = Boolean(mod.subItems && mod.subItems.length > 0);
              const isVerificationExecutive = user?.role === 'VERIFICATION_EXECUTIVE';
              const isPermanentlyExpanded = isVerificationExecutive && mod.id === 'verification';
              const isParentExpanded = Boolean(
                isPermanentlyExpanded || (expandedModules[mod.id] ?? location.pathname.startsWith(mod.path))
              );
              const isSubmenuRouteActive = hasSubItems && location.pathname.startsWith(mod.path);

              const isItemActive =
                !hasSubItems && (
                  (mod.path === '/verification' &&
                    (location.pathname === '/verification' ||
                      (location.pathname.startsWith('/verification') && !location.pathname.startsWith('/verification/history')))) ||
                  (mod.path === '/verification/history' &&
                    (location.pathname.startsWith('/verification/history') || location.pathname.startsWith('/reviews-history'))) ||
                  (mod.path === '/bookings' && (location.pathname.startsWith('/bookings') || location.pathname.startsWith('/replacements'))) ||
                  (mod.path === '/support' &&
                    (location.pathname === '/support' ||
                      (location.pathname.startsWith('/support') && !location.pathname.startsWith('/support/reports')))) ||
                  (mod.path === '/support/reports' && location.pathname.startsWith('/support/reports')) ||
                  (mod.path === '/workers' && (location.pathname === '/workers' || location.pathname.startsWith('/workers'))) ||
                  (mod.path === '/customers' && location.pathname.startsWith('/customers')) ||
                  (mod.path === '/payments' && location.pathname.startsWith('/payments')) ||
                  (mod.path === '/reports' && location.pathname.startsWith('/reports')) ||
                  (mod.path === '/configuration' && location.pathname.startsWith('/configuration')) ||
                  (mod.path === '/audit' && location.pathname.startsWith('/audit')) ||
                  (mod.path === '/notifications' && location.pathname.startsWith('/notifications')) ||
                  (mod.path === '/dashboard' && (location.pathname === '/dashboard' || location.pathname === '/support/dashboard'))
                );

              return (
                <div key={mod.id} style={{ display: 'flex', flexDirection: 'column', position: 'relative' }}>
                  <NavLink
                    to={mod.path}
                    end={hasSubItems ? true : (mod.end ?? (mod.path === '/dashboard' || mod.path === '/verification' || mod.path === '/workers' || mod.path === '/verification/history'))}
                    className={({ isActive }) => {
                      const active = mod.path === '/verification'
                        ? (location.pathname === '/verification' || (location.pathname.startsWith('/verification') && !location.pathname.startsWith('/verification/history')))
                        : mod.path === '/verification/history'
                          ? (location.pathname.startsWith('/verification/history') || location.pathname.startsWith('/reviews-history'))
                          : mod.path === '/support'
                            ? (location.pathname === '/support' || (location.pathname.startsWith('/support') && !location.pathname.startsWith('/support/reports')))
                            : mod.path === '/support/reports'
                              ? location.pathname.startsWith('/support/reports')
                              : mod.path === '/notifications'
                                ? location.pathname.startsWith('/notifications')
                                : (!hasSubItems && (isActive || isItemActive));
                      return active ? 'active' : '';
                    }}
                    onClick={(e) => {
                      if (hasSubItems) {
                        if (isPermanentlyExpanded) {
                          setMobileMenuOpen(false);
                          return;
                        }
                        // If user is already on a verification page, toggle expand/collapse without re-navigating
                        if (location.pathname.startsWith(mod.path)) {
                          e.preventDefault();
                        }
                        setExpandedModules((prev) => {
                          const currentlyExpanded = prev[mod.id] ?? location.pathname.startsWith(mod.path);
                          return {
                            ...prev,
                            [mod.id]: !currentlyExpanded,
                          };
                        });
                        if (!sidebarOpen && typeof window !== 'undefined' && window.innerWidth >= 1024) {
                          setSidebarOpen(true);
                        }
                      } else {
                        setMobileMenuOpen(false);
                      }
                    }}
                    style={({ isActive }) => {
                      const active = mod.path === '/verification'
                        ? (location.pathname === '/verification' || (location.pathname.startsWith('/verification') && !location.pathname.startsWith('/verification/history')))
                        : mod.path === '/verification/history'
                          ? (location.pathname.startsWith('/verification/history') || location.pathname.startsWith('/reviews-history'))
                          : mod.path === '/support'
                            ? (location.pathname === '/support' || (location.pathname.startsWith('/support') && !location.pathname.startsWith('/support/reports')))
                            : mod.path === '/support/reports'
                              ? location.pathname.startsWith('/support/reports')
                              : mod.path === '/notifications'
                                ? location.pathname.startsWith('/notifications')
                                : (!hasSubItems && (isActive || isItemActive));
                      const bg = active
                        ? 'var(--color-primary-subtle)'
                        : isSubmenuRouteActive
                          ? 'var(--color-bg-subtle, #f8fafc)'
                          : 'transparent';

                      const textColor = active
                        ? 'var(--color-primary)'
                        : 'var(--color-text-secondary)';

                      const border = active
                        ? '3px solid var(--color-primary)'
                        : '3px solid transparent';

                      return {
                        display: 'flex',
                        alignItems: 'center',
                        gap: '8px',
                        height: '32px',
                        padding: isDrawerExpanded ? '0 10px' : '0',
                        width: '100%',
                        borderRadius: 'var(--radius-md)',
                        fontSize: 'var(--font-size-sm)',
                        fontWeight: active ? 600 : 500,
                        backgroundColor: bg,
                        color: textColor,
                        borderLeft: border,
                        transition: 'all var(--transition-fast)',
                        justifyContent: isDrawerExpanded ? 'flex-start' : 'center',
                        whiteSpace: 'nowrap',
                        textDecoration: 'none',
                        boxSizing: 'border-box',
                        position: 'relative',
                      };
                    }}
                    aria-expanded={hasSubItems && !isPermanentlyExpanded ? isParentExpanded : undefined}
                    title={!isDrawerExpanded ? mod.name : undefined}
                  >
                    {Icon && (
                      <span style={{ position: 'relative', display: 'inline-flex', alignItems: 'center', flexShrink: 0 }}>
                        <Icon size={16} />
                      </span>
                    )}
                    {isDrawerExpanded && (
                      <span
                        style={{
                          overflow: 'hidden',
                          textOverflow: 'ellipsis',
                          whiteSpace: 'nowrap',
                          minWidth: 0,
                          flex: 1,
                        }}
                      >
                        {mod.name}
                      </span>
                    )}
                    {isDrawerExpanded && hasSubItems && !isPermanentlyExpanded && (
                      <span
                        style={{
                          display: 'inline-flex',
                          alignItems: 'center',
                          marginLeft: 'auto',
                          color: 'var(--color-text-muted)',
                        }}
                      >
                        {isParentExpanded ? <ChevronDown size={14} /> : <ChevronRight size={14} />}
                      </span>
                    )}
                    {!isDrawerExpanded && !Icon && (
                      <span style={{ fontSize: '11px', fontWeight: 700 }}>
                        {mod.name.charAt(0)}
                      </span>
                    )}
                  </NavLink>

                  {/* Expandable Submenus (e.g. for Verification Executive) */}
                  {hasSubItems && isParentExpanded && isDrawerExpanded && mod.subItems && (
                    <div
                      role="group"
                      aria-label={`${mod.name} submenus`}
                      style={{
                        display: 'flex',
                        flexDirection: 'column',
                        gap: '2px',
                        paddingLeft: '14px',
                        marginTop: '2px',
                        marginBottom: '4px',
                        borderLeft: '2px solid var(--color-border-subtle, #e2e8f0)',
                        marginLeft: '16px',
                      }}
                    >
                      {mod.subItems.map((sub) => {
                        const isSubActive =
                          sub.path === '/verification'
                            ? (location.pathname === '/verification' || location.pathname === '/verification/')
                            : location.pathname.startsWith(sub.path);

                        return (
                          <NavLink
                            key={sub.id}
                            to={sub.path}
                            end={sub.end ?? (sub.path === '/verification')}
                            className={({ isActive }) => (isSubActive || isActive ? 'active' : '')}
                            onClick={() => setMobileMenuOpen(false)}
                            style={({ isActive }) => {
                              const active = isSubActive || isActive;
                              return {
                                display: 'flex',
                                alignItems: 'center',
                                height: '28px',
                                padding: '0 8px',
                                borderRadius: 'var(--radius-md)',
                                fontSize: 'var(--font-size-xs, 12px)',
                                fontWeight: active ? 600 : 500,
                                backgroundColor: active ? 'var(--color-primary-subtle)' : 'transparent',
                                color: active ? 'var(--color-primary)' : 'var(--color-text-secondary)',
                                borderLeft: active ? '3px solid var(--color-primary)' : '3px solid transparent',
                                textDecoration: 'none',
                                whiteSpace: 'nowrap',
                                boxSizing: 'border-box',
                                transition: 'all var(--transition-fast)',
                              };
                            }}
                          >
                            <span
                              style={{
                                overflow: 'hidden',
                                textOverflow: 'ellipsis',
                                whiteSpace: 'nowrap',
                                minWidth: 0,
                                flex: 1,
                              }}
                            >
                              {sub.name}
                            </span>
                          </NavLink>
                        );
                      })}
                    </div>
                  )}
                </div>
              );
            })}
          </nav>
        </div>

        {/* User Info / Sign-out */}
        <div
          style={{
            flexShrink: 0,
            padding: 'var(--space-2)',
            borderTop: '1px solid var(--color-border-subtle)',
            backgroundColor: 'var(--color-bg-app)',
          }}
        >
          {isDrawerExpanded && user && (
            <div style={{ marginBottom: 'var(--space-1)', padding: '0 var(--space-1)' }}>
              <div
                data-testid="sidebar-user-name"
                style={{
                  fontSize: 'var(--font-size-sm)',
                  fontWeight: 600,
                  color: 'var(--color-text-primary)',
                  overflow: 'hidden',
                  textOverflow: 'ellipsis',
                  whiteSpace: 'nowrap',
                }}
              >
                {user.name}
              </div>
              <div
                data-testid="sidebar-user-role"
                style={{
                  fontSize: 'var(--font-size-xs)',
                  color: 'var(--color-text-muted)',
                  overflow: 'hidden',
                  textOverflow: 'ellipsis',
                  whiteSpace: 'nowrap',
                }}
              >
                {getRoleLabel(user.role)}
              </div>
            </div>
          )}
          <NavLink
            to="/account"
            data-testid="nav-item-account"
            onClick={() => setMobileMenuOpen(false)}
            style={({ isActive }) => ({
              width: '100%',
              display: 'flex',
              alignItems: 'center',
              gap: 'var(--space-2)',
              height: '30px',
              padding: '0 var(--space-2)',
              borderRadius: 'var(--radius-sm)',
              fontSize: 'var(--font-size-xs)',
              fontWeight: 500,
              color: isActive ? 'var(--color-primary)' : 'var(--color-text-secondary)',
              backgroundColor: isActive ? 'var(--color-primary-subtle)' : 'transparent',
              textDecoration: 'none',
              marginBottom: '3px',
              justifyContent: isDrawerExpanded ? 'flex-start' : 'center',
              whiteSpace: 'nowrap',
              boxSizing: 'border-box',
            })}
            title={!isDrawerExpanded ? 'My Account' : undefined}
          >
            <User size={14} style={{ flexShrink: 0 }} />
            {isDrawerExpanded && <span>My Account</span>}
          </NavLink>
          <button
            onClick={handleLogout}
            style={{
              width: '100%',
              display: 'flex',
              alignItems: 'center',
              gap: 'var(--space-2)',
              height: '30px',
              padding: '0 var(--space-2)',
              borderRadius: 'var(--radius-sm)',
              color: 'var(--color-status-danger-text)',
              fontSize: 'var(--font-size-xs)',
              fontWeight: 600,
              justifyContent: isDrawerExpanded ? 'flex-start' : 'center',
              background: 'none',
              border: 'none',
              cursor: 'pointer',
              boxSizing: 'border-box',
            }}
            title={!isDrawerExpanded ? 'Sign Out' : undefined}
          >
            <LogOut size={14} style={{ flexShrink: 0 }} />
            {isDrawerExpanded && <span>Sign Out</span>}
          </button>
        </div>
      </aside>

      {/* Main Content Area */}
      <div
        className="app-main-column"
        style={{
          flex: 1,
          display: 'flex',
          flexDirection: 'column',
          minWidth: 0,
          height: '100%',
          maxHeight: '100%',
          overflow: 'hidden',
          position: 'relative',
        }}
      >
        {/* Top Header Bar */}
        <header
          style={{
            minHeight: 'var(--header-height)',
            height: 'auto',
            backgroundColor: 'var(--color-bg-surface)',
            borderBottom: '1px solid var(--color-border-subtle)',
            display: 'flex',
            alignItems: 'center',
            justifyContent: 'space-between',
            padding: 'var(--space-2) var(--space-4)',
            zIndex: 45,
            flexWrap: 'wrap',
            gap: '8px',
            flexShrink: 0,
            overflow: 'visible',
          }}
        >
          {/* Mobile Navigation Trigger */}
          <button
            type="button"
            className="mobile-hamburger-btn"
            onClick={() => setMobileMenuOpen(true)}
            aria-label="Open Navigation Menu"
          >
            <Menu size={20} />
          </button>

          {/* Header Utilities */}
          <div style={{ display: 'flex', alignItems: 'center', gap: 'var(--space-3)', marginLeft: 'auto' }}>
            {user && <NotificationBell />}
            {user && (() => {
              const isOnAccountPage = location.pathname === '/account';
              const profileAvatarAndText = (
                <>
                  <div
                    style={{
                      width: '28px',
                      height: '28px',
                      borderRadius: 'var(--radius-full)',
                      backgroundColor: 'var(--color-primary-subtle)',
                      border: '1px solid var(--color-primary)',
                      display: 'flex',
                      alignItems: 'center',
                      justifyContent: 'center',
                      color: 'var(--color-primary)',
                      fontWeight: 700,
                      fontSize: 'var(--font-size-xs)',
                      flexShrink: 0,
                    }}
                  >
                    {user.avatarUrl ? (
                      <img
                        src={user.avatarUrl}
                        alt={user.name}
                        style={{ width: '100%', height: '100%', borderRadius: 'var(--radius-full)', objectFit: 'cover' }}
                      />
                    ) : user.name ? (
                      user.name.charAt(0).toUpperCase()
                    ) : (
                      <User size={14} />
                    )}
                  </div>
                  <div className="header-user-info-text" style={{ display: 'flex', flexDirection: 'column', textAlign: 'right' }}>
                    <span
                      data-testid="header-user-name"
                      style={{ fontSize: 'var(--font-size-sm)', fontWeight: 600, color: 'var(--color-text-primary)', lineHeight: 1.2 }}
                    >
                      {user.name}
                    </span>
                    <span
                      data-testid="header-user-role"
                      style={{ fontSize: 'var(--font-size-xs)', color: 'var(--color-text-muted)', lineHeight: 1.2 }}
                    >
                      {getRoleLabel(user.role)}
                    </span>
                  </div>
                </>
              );

              if (isOnAccountPage) {
                return (
                  <div
                    data-testid="header-profile-button"
                    aria-label={`Current Account (${user.name}, ${getRoleLabel(user.role)})`}
                    aria-current="page"
                    title="My Account (Current Page)"
                    className="header-profile-trigger header-profile-trigger--current"
                  >
                    {profileAvatarAndText}
                  </div>
                );
              }

              return (
                <Link
                  to="/account"
                  data-testid="header-profile-button"
                  aria-label={`My Account (${user.name}, ${getRoleLabel(user.role)})`}
                  title="My Account"
                  className="header-profile-trigger"
                >
                  {profileAvatarAndText}
                </Link>
              );
            })()}
          </div>
        </header>


        {/* Global Toast Notification */}
        {globalToast && (
          <div
            role="status"
            aria-live="polite"
            data-testid="global-success-toast"
            style={{
              position: 'fixed',
              top: '16px',
              right: '24px',
              zIndex: 99999,
              display: 'flex',
              alignItems: 'center',
              gap: '8px',
              padding: '12px 20px',
              borderRadius: 'var(--radius-md)',
              boxShadow: '0 4px 16px rgba(0, 0, 0, 0.15)',
              backgroundColor: globalToast.type === 'success' ? '#ecfdf5' : '#fef2f2',
              border: `1px solid ${globalToast.type === 'success' ? '#10b981' : '#ef4444'}`,
              color: globalToast.type === 'success' ? '#065f46' : '#991b1b',
              fontWeight: 600,
              fontSize: '13px',
              animation: 'slideIn 0.2s ease-out',
            }}
          >
            {globalToast.type === 'success' ? <CheckCircle2 size={18} /> : <AlertTriangle size={18} />}
            <span>{globalToast.message}</span>
          </div>
        )}

        {/* Main Viewport Content */}
        <main
          id="main-content"
          ref={mainViewportRef}
          tabIndex={-1}
          className="app-main-viewport"
          data-testid="app-main-viewport"
          style={{
            flex: 1,
            minWidth: 0,
            maxWidth: '100%',
            width: '100%',
            minHeight: 0,
            overflowY: 'auto',
            overflowX: 'hidden',
            overscrollBehavior: 'contain',
            padding: 'var(--space-3) var(--space-4)',
            backgroundColor: 'var(--color-bg-app)',
            boxSizing: 'border-box',
          }}
        >
          <Outlet />
        </main>
        <SessionInactivityGuard />
      </div>
    </div>
  );
};
