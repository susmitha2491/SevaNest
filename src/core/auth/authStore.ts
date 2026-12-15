import { create } from 'zustand';
import { AdminUser, AuthSession } from './authTypes';
import { getStoredRefreshToken, setStoredRefreshToken, clearStoredRefreshToken } from './tokenStorage';
import { clearPersistedActivityTime, useSessionSecurityStore } from './sessionSecurityStore';
import { queryClient } from '../api/queryClient';
import { clearSharedEntityRegistries } from '../api/paginatedFetch';
import { broadcastLogout, resetRefreshCoordinator } from './tokenRefreshCoordinator';

export interface AuthState extends AuthSession {
  isInitialized: boolean;
  isRestoring: boolean;
  restorationError: string | null;
  sessionVersion: number;
  setSession: (user: AdminUser, accessToken: string, refreshToken?: string | null) => void;
  setUser: (user: AdminUser) => void;
  setAccessToken: (accessToken: string) => void;
  setTokens: (accessToken: string, refreshToken?: string | null) => void;
  clearSession: (broadcast?: boolean) => void;
  setLoading: (isLoading: boolean) => void;
  setInitialized: (isInitialized: boolean) => void;
  setRestoring: (isRestoring: boolean) => void;
  setRestorationError: (error: string | null) => void;
}

/**
 * Zustand Store for SevaNest Admin Authentication.
 * - Access tokens and user profiles are stored in-memory.
 * - Refresh tokens are securely coordinated via tokenStorage to support session restoration across page refreshes.
 * - Password credentials are NEVER stored.
 */
export const useAuthStore = create<AuthState>((set) => ({
  user: null,
  accessToken: null,
  refreshToken: getStoredRefreshToken() || null,
  isAuthenticated: false,
  isLoading: false,
  isInitialized: false,
  isRestoring: !!getStoredRefreshToken(),
  restorationError: null,
  sessionVersion: 0,

  setSession: (user: AdminUser, accessToken: string, refreshToken?: string | null) => {
    if (refreshToken !== undefined) {
      setStoredRefreshToken(refreshToken);
    }
    set((state) => ({
      user,
      accessToken,
      refreshToken: refreshToken ?? null,
      isAuthenticated: true,
      isLoading: false,
      isInitialized: true,
      isRestoring: false,
      restorationError: null,
      sessionVersion: state.sessionVersion + 1,
    }));
  },

  setUser: (user: AdminUser) => {
    set({ user });
  },

  setAccessToken: (accessToken: string) => {
    set({ accessToken });
  },

  setTokens: (accessToken: string, refreshToken?: string | null) => {
    if (refreshToken) {
      setStoredRefreshToken(refreshToken);
    }
    set((state) => ({
      accessToken,
      refreshToken: refreshToken !== undefined ? refreshToken : state.refreshToken,
    }));
  },

  clearSession: (broadcast = true) => {
    resetRefreshCoordinator();
    clearStoredRefreshToken();
    clearPersistedActivityTime();
    // Reset in-memory lastActivityTime without writing to storage so a subsequent login starts fresh.
    useSessionSecurityStore.setState({ lastActivityTime: Date.now() });
    try {
      if (typeof window !== 'undefined') {
        const navigationKeys = [
          'from',
          'returnTo',
          'redirect_to',
          'selected_module',
          'previous_route',
          'last_visited_route',
          'sevanest_navigation_state',
          'support_dashboard_tab',
          'dashboard_tab',
          'sevanest_last_activity',
        ];
        navigationKeys.forEach((key) => {
          try {
            window.sessionStorage?.removeItem(key);
            window.localStorage?.removeItem(key);
          } catch {
            // Storage access exception
          }
        });
        if (window.history?.replaceState && window.history.state?.usr) {
          try {
            window.history.replaceState(
              { ...window.history.state, usr: null },
              document.title
            );
          } catch {
            // Storage access exception
          }
        }
      }
    } catch {
      // Storage access exception
    }
    try {
      queryClient.cancelQueries();
      queryClient.clear();
    } catch {
      // Ignore query client clear error in environments without active provider
    }
    clearSharedEntityRegistries();
    if (broadcast) {
      broadcastLogout();
    }
    set((state) => ({
      user: null,
      accessToken: null,
      refreshToken: null,
      isAuthenticated: false,
      isLoading: false,
      isInitialized: true,
      isRestoring: false,
      restorationError: null,
      sessionVersion: state.sessionVersion + 1,
    }));
  },

  setLoading: (isLoading: boolean) => {
    set({ isLoading });
  },

  setInitialized: (isInitialized: boolean) => {
    set({ isInitialized });
  },

  setRestoring: (isRestoring: boolean) => {
    set({ isRestoring });
  },

  setRestorationError: (restorationError: string | null) => {
    set({ restorationError });
  },
}));

