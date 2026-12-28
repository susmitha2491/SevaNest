import React, { useState, useEffect, useRef } from 'react';
import { useForm } from 'react-hook-form';
import { zodResolver } from '@hookform/resolvers/zod';
import { z } from 'zod';
import { useNavigate } from 'react-router-dom';
import { Lock, Mail, AlertCircle, ArrowRight, Eye, EyeOff, Loader2, RotateCw } from 'lucide-react';
import { RequiredIndicator } from '../../../components/common/RequiredIndicator';
import { authRepository, invalidateSessionOnServer } from '../data/authRepository';
import { useAuthStore } from '../../../core/auth/authStore';
import { useSessionSecurityStore } from '../../../core/auth/sessionSecurityStore';
import { getStoredRefreshToken } from '../../../core/auth/tokenStorage';
import { clearPopStateNavigation, isPopStateNavigation } from '../../../app/router/popstateTracker';
import { normalizeAuthError } from '../../../core/errors/authErrorNormalizer';
import { parseRetryAfterSeconds } from '../../../core/errors/errorMapper';
import { getDefaultLandingRoute } from '../../../core/rbac/permissions';
import { isQuickLoginEnabled, env } from '../../../core/config/env';
import { QuickLoginSection } from './QuickLoginSection';
import { QuickLoginRole } from './quickLoginRoles';

const signInSchema = z.object({
    email: z.string().email('Please enter a valid administrative email address'),
    password: z.string().min(6, 'Password must be at least 6 characters'),
});

type SignInFormValues = z.infer<typeof signInSchema>;

const APP_CONFIG_PREWARM_AT_KEY = 'sevanest_app_config_prewarm_at';
const APP_CONFIG_COOLDOWN_UNTIL_KEY = 'sevanest_app_config_cooldown_until';
const AUTH_LOGIN_COOLDOWN_UNTIL_KEY = 'sevanest_auth_login_cooldown_until';
const APP_CONFIG_PREWARM_TTL_MS = 5 * 60_000;
const APP_CONFIG_429_FALLBACK_COOLDOWN_MS = 120_000;
const MAX_APP_CONFIG_COOLDOWN_MS = 15 * 60_000;
const MAX_LOGIN_COOLDOWN_MS = 3600_000;

let inFlightAppConfigPrewarm: Promise<void> | null = null;

function readValidatedTimestamp(key: string, maxOffsetFromNowMs: number): number {
  if (typeof window === 'undefined' || !window.sessionStorage) return 0;
  try {
    const raw = window.sessionStorage.getItem(key);
    if (!raw) return 0;
    const parsed = Number(raw);
    const now = Date.now();
    if (!Number.isFinite(parsed) || parsed <= 0 || parsed > now + maxOffsetFromNowMs) {
      window.sessionStorage.removeItem(key);
      return 0;
    }
    return parsed;
  } catch {
    return 0;
  }
}

function writeValidatedTimestamp(key: string, timestampMs: number): void {
  if (typeof window === 'undefined' || !window.sessionStorage) return;
  try {
    if (!Number.isFinite(timestampMs) || timestampMs <= 0) {
      window.sessionStorage.removeItem(key);
      return;
    }
    window.sessionStorage.setItem(key, String(Math.floor(timestampMs)));
  } catch {
    // Ignore storage quota / restricted context errors
  }
}

function clearStoredTimestamp(key: string): void {
  if (typeof window === 'undefined' || !window.sessionStorage) return;
  try {
    window.sessionStorage.removeItem(key);
  } catch {
    // Ignore storage errors
  }
}

function getInitialLoginCooldownSeconds(): number {
  const cooldownUntil = readValidatedTimestamp(AUTH_LOGIN_COOLDOWN_UNTIL_KEY, MAX_LOGIN_COOLDOWN_MS);
  if (cooldownUntil <= Date.now()) {
    clearStoredTimestamp(AUTH_LOGIN_COOLDOWN_UNTIL_KEY);
    return 0;
  }
  return Math.ceil((cooldownUntil - Date.now()) / 1000);
}

export const SignInPage: React.FC = () => {
  const [initialLoginCooldown] = useState<number>(getInitialLoginCooldownSeconds);
  const [authError, setAuthError] = useState<string | null>(() =>
    initialLoginCooldown > 0
      ? `Too many login attempts. Authentication service is temporarily unavailable. Try again in ${initialLoginCooldown}s.`
      : null
  );
  const [isSubmitting, setIsSubmitting] = useState(false);
  const isSubmittingRef = useRef(false);
  const activeSubmissionIdRef = useRef(0);
  const isMountedRef = useRef(true);
  const [showPassword, setShowPassword] = useState(false);
  const [selectedRoleId, setSelectedRoleId] = useState<string | null>(null);
  const [wakeUpStatus, setWakeUpStatus] = useState<{ attempt: number; maxRetries: number } | null>(null);
  const [isRetryableError, setIsRetryableError] = useState(initialLoginCooldown > 0);
  const [retryCooldown, setRetryCooldown] = useState(initialLoginCooldown);
  const showQuickLogin = !import.meta.env.PROD && isQuickLoginEnabled();
  const setSession = useAuthStore((state) => state.setSession);
  const navigate = useNavigate();

  // Track mount lifecycle so unmounted or cancelled login submissions never update state
  useEffect(() => {
    isMountedRef.current = true;
    return () => {
      isMountedRef.current = false;
      activeSubmissionIdRef.current += 1;
      isSubmittingRef.current = false;
    };
  }, []);

  // Cooldown countdown timer for backend rate-limit / Cloudflare security challenges
  const hasActiveCooldown = retryCooldown > 0;
  useEffect(() => {
    if (!hasActiveCooldown) {
      clearStoredTimestamp(AUTH_LOGIN_COOLDOWN_UNTIL_KEY);
      return;
    }
    const timer = setInterval(() => {
      setRetryCooldown((prev) => {
        if (prev <= 1) {
          clearStoredTimestamp(AUTH_LOGIN_COOLDOWN_UNTIL_KEY);
          return 0;
        }
        return prev - 1;
      });
    }, 1000);
    return () => clearInterval(timer);
  }, [hasActiveCooldown]);

  // Pre-warm the backend on Render when needed (online only, persisted cooldown/TTL across reloads, no retries on 429)
  useEffect(() => {
    if (typeof navigator !== 'undefined' && navigator.onLine === false) return;
    if (useAuthStore.getState().isAuthenticated) return;

    const now = Date.now();
    const cooldownUntil = readValidatedTimestamp(APP_CONFIG_COOLDOWN_UNTIL_KEY, MAX_APP_CONFIG_COOLDOWN_MS);
    if (cooldownUntil > 0 && now < cooldownUntil) {
      return;
    }
    if (cooldownUntil > 0 && now >= cooldownUntil) {
      clearStoredTimestamp(APP_CONFIG_COOLDOWN_UNTIL_KEY);
    }

    const lastPrewarmAt = readValidatedTimestamp(APP_CONFIG_PREWARM_AT_KEY, 0);
    if (lastPrewarmAt > 0 && now - lastPrewarmAt < APP_CONFIG_PREWARM_TTL_MS) {
      return;
    }

    if (inFlightAppConfigPrewarm) {
      return;
    }

    const controller = typeof window !== 'undefined' && window.AbortController
      ? new window.AbortController()
      : null;
    const timeoutId = controller ? setTimeout(() => controller.abort(), 15000) : null;
    const probeUrl = `${(env.VITE_API_BASE_URL || '/api/v1').replace(/\/$/, '')}/app-config`;

    inFlightAppConfigPrewarm = Promise.resolve(
      fetch(probeUrl, { method: 'GET', signal: controller?.signal })
    )
      .then((res) => {
        if (!res) return;
        if (res.status === 429) {
          const parsedSeconds = parseRetryAfterSeconds(res.headers);
          const cooldownMs = parsedSeconds && parsedSeconds > 0
            ? Math.min(parsedSeconds * 1000, MAX_APP_CONFIG_COOLDOWN_MS)
            : APP_CONFIG_429_FALLBACK_COOLDOWN_MS;
          writeValidatedTimestamp(APP_CONFIG_COOLDOWN_UNTIL_KEY, Date.now() + cooldownMs);
          clearStoredTimestamp(APP_CONFIG_PREWARM_AT_KEY);
          return;
        }
        if (res.ok) {
          writeValidatedTimestamp(APP_CONFIG_PREWARM_AT_KEY, Date.now());
          clearStoredTimestamp(APP_CONFIG_COOLDOWN_UNTIL_KEY);
        }
      })
      .catch(() => {})
      .finally(() => {
        if (timeoutId) clearTimeout(timeoutId);
        inFlightAppConfigPrewarm = null;
      });
  }, []);

  // Listen for browser online / offline connectivity changes
  useEffect(() => {
    const handleOffline = () => {
      activeSubmissionIdRef.current += 1;
      isSubmittingRef.current = false;
      setWakeUpStatus(null);
      setIsSubmitting(false);
      setAuthError('No internet connection. Please check your network and try again.');
      setIsRetryableError(true);
    };

    const handleOnline = () => {
      setAuthError((prev) => {
        if (prev && prev.includes('No internet connection')) {
          setIsRetryableError(false);
          return null;
        }
        return prev;
      });
    };

    if (typeof navigator !== 'undefined' && navigator.onLine === false) {
      handleOffline();
    }

    window.addEventListener('offline', handleOffline);
    window.addEventListener('online', handleOnline);
    return () => {
      window.removeEventListener('offline', handleOffline);
      window.removeEventListener('online', handleOnline);
    };
  }, []);

  // Listen for backend waking-up progress and wake-up stopped events
  useEffect(() => {
    const handleWakingUp: Parameters<typeof window.addEventListener>[1] = (e) => {
      if (typeof navigator !== 'undefined' && navigator.onLine === false) {
        setWakeUpStatus(null);
        return;
      }
      const detail = (e as { detail?: { attempt: number; maxRetries: number } })?.detail;
      if (detail) {
        setWakeUpStatus(detail);
      }
    };
    const handleWakingUpStopped = () => {
      setWakeUpStatus(null);
    };
    window.addEventListener('backend-waking-up', handleWakingUp);
    window.addEventListener('backend-waking-up-stopped', handleWakingUpStopped);
    return () => {
      window.removeEventListener('backend-waking-up', handleWakingUp);
      window.removeEventListener('backend-waking-up-stopped', handleWakingUpStopped);
    };
  }, []);

  // Clean up any lingering history state from logout redirects
  useEffect(() => {
    if (typeof window !== 'undefined' && window.history?.replaceState) {
      if (window.history.state?.usr?.from) {
        const cleanState = { ...window.history.state };
        if (cleanState.usr) {
          cleanState.usr = { ...cleanState.usr };
          delete cleanState.usr.from;
        }
        try {
          window.history.replaceState(cleanState, document.title, window.location.href);
        } catch {
          // Ignore
        }
      }
    }
  }, []);


    // When Sign-In page is accessed (e.g. browser Back button from dashboard):
    // Authoritatively invalidate any existing session on backend and frontend synchronously,
    // clear query caches, and enforce fresh authentication without racing a fast re-login
    // or sending unauthenticated logout calls when no access token exists.
    useEffect(() => {
        const authState = useAuthStore.getState();
        if (authState.isRestoring && !authState.isInitialized && !isPopStateNavigation()) {
            return;
        }
        const hasActiveSession = authState.isAuthenticated || Boolean(getStoredRefreshToken());
        if (hasActiveSession) {
            const tokenToInvalidate = authState.accessToken;
            authState.clearSession(true);
            if (tokenToInvalidate) {
                invalidateSessionOnServer(tokenToInvalidate);
            }
        }
    }, []);

    const {
        register,
        handleSubmit,
        setValue,
        formState: { errors },
    } = useForm<SignInFormValues>({
        resolver: zodResolver(signInSchema),
        defaultValues: {
            email: '',
            password: '',
        },
    });

    const handleSelectRole = (role: QuickLoginRole) => {
      if (isSubmittingRef.current || isSubmitting || retryCooldown > 0) return;
      setAuthError(null);
      setIsRetryableError(false);
      setSelectedRoleId(role.id);
    };

  const onSubmit = async (values: SignInFormValues) => {
    // Synchronously block duplicate calls (double-clicks, multiple enter keys, concurrent triggers)
    if (isSubmittingRef.current || isSubmitting || retryCooldown > 0) return;

    if (typeof navigator !== 'undefined' && navigator.onLine === false) {
      setWakeUpStatus(null);
      setAuthError('No internet connection. Please check your network and try again.');
      setIsRetryableError(true);
      setIsSubmitting(false);
      isSubmittingRef.current = false;
      return;
    }

    const submissionId = ++activeSubmissionIdRef.current;

    try {
      isSubmittingRef.current = true;
      setIsSubmitting(true);
      setWakeUpStatus(null);
      setAuthError(null);
      setIsRetryableError(false);

      // Warm authenticated shell & dashboard chunks in parallel with login network call
      void import('../../../app/layouts/AppShell').catch(() => {});
      void import('../../dashboard/presentation/DashboardPage').catch(() => {});

      const { user: loggedInUser, accessToken, refreshToken } = await authRepository.login(values);
      if (!isMountedRef.current || activeSubmissionIdRef.current !== submissionId) {
        return;
      }

      clearStoredTimestamp(AUTH_LOGIN_COOLDOWN_UNTIL_KEY);
      clearPopStateNavigation();
      useSessionSecurityStore.getState().recordActivity();
      setSession(loggedInUser, accessToken, refreshToken);
      const userLanding = getDefaultLandingRoute(loggedInUser);
      // Fresh sign-in navigates to the authenticated user's designated role dashboard,
      // creating a history entry so browser Back returns to the sign-in page.
      navigate(userLanding, { replace: false, state: null });
    } catch (err: unknown) {
      if (!isMountedRef.current || activeSubmissionIdRef.current !== submissionId) {
        return;
      }

      const normalized = normalizeAuthError(err);
      if (normalized.cooldownSeconds > 0) {
        writeValidatedTimestamp(
          AUTH_LOGIN_COOLDOWN_UNTIL_KEY,
          Date.now() + Math.min(normalized.cooldownSeconds * 1000, MAX_LOGIN_COOLDOWN_MS)
        );
      }
      setWakeUpStatus(null);
      setAuthError(normalized.userMessage);
      setIsRetryableError(normalized.isRetryable);
      setRetryCooldown(normalized.cooldownSeconds);

      // Security: Clear password input ONLY on invalid credentials, NOT on server/network/waking errors
      if (normalized.isCredentialError) {
        setValue('password', '');
        setSelectedRoleId(null);
      }
    } finally {
      if (isMountedRef.current && activeSubmissionIdRef.current === submissionId) {
        isSubmittingRef.current = false;
        setIsSubmitting(false);
        setWakeUpStatus(null);
      }
    }
  };

  return (
    <div style={{ display: 'flex', flexDirection: 'column', gap: '8px' }}>
      <div>
        <h1 style={{ fontSize: '18px', fontWeight: 700, color: 'var(--color-navy)', lineHeight: 1.2, margin: 0 }}>
          Staff Sign In
        </h1>
        <p style={{ fontSize: 'var(--font-size-xs)', color: 'var(--color-text-secondary)', marginTop: '2px', lineHeight: 1.3 }}>
          Enter your administrative credentials to access operations queues.
        </p>
      </div>

      {wakeUpStatus && !authError && (
        <div
          style={{
            display: 'flex',
            alignItems: 'center',
            gap: '8px',
            backgroundColor: '#fffbeb',
            border: '1px solid #fde68a',
            color: '#92400e',
            padding: '8px 12px',
            borderRadius: 'var(--radius-md)',
            fontSize: 'var(--font-size-xs)',
          }}
          role="status"
          aria-live="polite"
        >
          <Loader2
            size={16}
            className="animate-spin"
            aria-hidden="true"
            style={{
              flexShrink: 0,
              animation: 'spin 1s linear infinite',
            }}
          />
          <span>
            Backend server is waking up on Render (attempt {wakeUpStatus.attempt}/{wakeUpStatus.maxRetries}). Please hold on, connecting automatically...
          </span>
        </div>
      )}

      {authError && (
        <div
          style={{
            display: 'flex',
            flexDirection: 'column',
            gap: '6px',
            backgroundColor: 'var(--color-status-danger-bg)',
            border: '1px solid var(--color-status-danger-border)',
            color: 'var(--color-status-danger-text)',
            padding: '8px 10px',
            borderRadius: 'var(--radius-md)',
            fontSize: 'var(--font-size-xs)',
          }}
          role="alert"
        >
          <div style={{ display: 'flex', alignItems: 'center', gap: 'var(--space-1)' }}>
            <AlertCircle size={15} style={{ flexShrink: 0 }} />
            <span>{authError}</span>
          </div>
          {isRetryableError && (
            <button
              type="button"
              onClick={handleSubmit(onSubmit)}
              disabled={isSubmitting || retryCooldown > 0}
              style={{
                display: 'inline-flex',
                alignItems: 'center',
                gap: '4px',
                alignSelf: 'flex-start',
                marginTop: '2px',
                padding: '4px 10px',
                fontSize: '11px',
                fontWeight: 600,
                color: isSubmitting || retryCooldown > 0 ? '#1E293B' : '#ffffff',
                backgroundColor: isSubmitting || retryCooldown > 0 ? '#E2E8F0' : 'var(--color-primary)',
                border: isSubmitting || retryCooldown > 0 ? '1px solid #CBD5E1' : 'none',
                borderRadius: 'var(--radius-sm)',
                opacity: 1,
                cursor: isSubmitting || retryCooldown > 0 ? 'not-allowed' : 'pointer',
              }}
            >
              <RotateCw size={12} style={isSubmitting ? { animation: 'spin 1s linear infinite' } : undefined} />
              <span>{retryCooldown > 0 ? `Retry available in ${retryCooldown}s` : 'Retry Sign In Now'}</span>
            </button>
          )}
        </div>
      )}

      {/* 1. Email and Password fields at the top */}
      <form noValidate onSubmit={handleSubmit(onSubmit)} style={{ display: 'flex', flexDirection: 'column', gap: '10px' }}>
        <div className="login-input-group">
          <label htmlFor="admin-email" className="login-input-label">
            Admin Email Address <RequiredIndicator />
          </label>
          <div
            className={`login-input-wrapper ${errors.email ? 'has-error' : ''} ${isSubmitting ? 'is-disabled' : ''}`}
          >
            <div className="login-input-icon">
              <Mail size={16} />
            </div>
            <input
              id="admin-email"
              type="email"
              autoComplete="username"
              {...register('email', {
                onChange: () => {
                  setAuthError(null);
                  setSelectedRoleId(null);
                  setIsRetryableError(false);
                },
              })}
              disabled={isSubmitting}
              placeholder="name@sevanest.internal"
              className="login-input-field"
            />
          </div>
          {errors.email && (
            <span role="alert" aria-live="polite" className="login-input-error">
              {errors.email.message}
            </span>
          )}
        </div>

        <div className="login-input-group">
          <label htmlFor="admin-password" className="login-input-label">
            Password <RequiredIndicator />
          </label>
          <div
            className={`login-input-wrapper ${errors.password ? 'has-error' : ''} ${isSubmitting ? 'is-disabled' : ''}`}
          >
            <div className="login-input-icon">
              <Lock size={16} />
            </div>
            <input
              id="admin-password"
              type={showPassword ? 'text' : 'password'}
              autoComplete="current-password"
              {...register('password', {
                onChange: () => {
                  setAuthError(null);
                  setSelectedRoleId(null);
                  setIsRetryableError(false);
                },
              })}
              disabled={isSubmitting}
              placeholder="Enter password"
              className="login-input-field"
            />
            <button
              type="button"
              onClick={() => setShowPassword((prev) => !prev)}
              aria-label={showPassword ? 'Hide password' : 'Show password'}
              title={showPassword ? 'Hide password' : 'Show password'}
              disabled={isSubmitting}
              className="login-password-toggle"
            >
              {showPassword ? <EyeOff size={16} /> : <Eye size={16} />}
            </button>
          </div>
          {errors.password && (
            <span role="alert" aria-live="polite" className="login-input-error">
              {errors.password.message}
            </span>
          )}
        </div>

        <button
          type="submit"
          disabled={isSubmitting || retryCooldown > 0}
          aria-label="Sign In"
          style={{
            display: 'flex',
            alignItems: 'center',
            justifyContent: 'center',
            gap: '8px',
            backgroundColor: isSubmitting || retryCooldown > 0 ? 'var(--color-bg-disabled)' : 'var(--color-primary)',
            color: isSubmitting || retryCooldown > 0 ? 'var(--color-text-disabled)' : '#ffffff',
            padding: '0 12px',
            height: '44px',
            minHeight: '44px',
            borderRadius: 'var(--radius-md)',
            fontSize: 'var(--font-size-base)',
            fontWeight: 600,
            marginTop: '2px',
            cursor: isSubmitting || retryCooldown > 0 ? 'not-allowed' : 'pointer',
            transition: 'background-color var(--transition-fast)',
            border: 'none',
          }}
        >
          {wakeUpStatus ? (
            <>
              <Loader2
                size={16}
                className="animate-spin"
                aria-hidden="true"
                style={{
                  animation: 'spin 1s linear infinite',
                  flexShrink: 0,
                }}
              />
              <span>Waking Server ({wakeUpStatus.attempt}/{wakeUpStatus.maxRetries})...</span>
            </>
          ) : isSubmitting ? (
            <>
              <Loader2
                size={16}
                className="animate-spin"
                aria-hidden="true"
                style={{
                  animation: 'spin 1s linear infinite',
                  flexShrink: 0,
                }}
              />
              <span>Signing In...</span>
            </>
          ) : retryCooldown > 0 ? (
            <span>Wait {retryCooldown}s to Sign In</span>
          ) : (
            <>
              <span>Sign In</span>
              <ArrowRight size={16} />
            </>
          )}
        </button>
      </form>

            {showQuickLogin && (
                <QuickLoginSection
                    selectedRoleId={selectedRoleId}
                    onSelectRole={handleSelectRole}
                    disabled={isSubmitting || retryCooldown > 0}
                />
            )}
        </div>
    );
};