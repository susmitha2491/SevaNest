import axios, { AxiosError } from 'axios';
import {
  DomainError,
  UnauthorizedError,
  RateLimitExceededError,
  ServerFailureError,
  NetworkError,
  TimeoutError,
  OfflineError,
} from './DomainError';
import { readHeaderValue, parseRetryAfterSeconds } from './errorMapper';

export const AUTH_ERROR_MESSAGES = {
  INVALID_CREDENTIALS: 'Invalid email id or password',
  CLOUDFLARE_CHALLENGE: 'Unable to connect to the authentication service. Please try again later.',
  BACKEND_UNAVAILABLE: 'Authentication service is temporarily unavailable. Please try again later.',
  UNEXPECTED_ERROR: 'Unable to sign in. Please try again.',
  RATE_LIMIT_EXCEEDED: 'Too many login attempts. Please wait before trying again.',
} as const;

const FALLBACK_RATE_LIMIT_COOLDOWN_SECONDS = 30;
const MAX_RATE_LIMIT_COOLDOWN_SECONDS = 3600;

export interface NormalizedAuthError {
  userMessage: string;
  isRetryable: boolean;
  cooldownSeconds: number;
  isCredentialError: boolean;
  errorCode: string;
  correlationId?: string;
}

/**
 * Checks whether an unknown response represents a Cloudflare challenge
 * (Managed Challenge, Bot Fight Mode, or Turnstile gate).
 */
export function isCloudflareChallengeResponse(error: unknown): boolean {
  if (error instanceof OfflineError || error instanceof NetworkError || error instanceof TimeoutError) {
    return false;
  }
  if (error instanceof RateLimitExceededError && error.errorCode === 'CLOUDFLARE_CHALLENGE') {
    return true;
  }
  if (error instanceof DomainError && error.errorCode === 'CLOUDFLARE_CHALLENGE') {
    return true;
  }

  if (axios.isAxiosError(error)) {
    const axiosError = error as AxiosError;
    const headers = axiosError.response?.headers;
    const data = axiosError.response?.data;

    const cfMitigated = readHeaderValue(headers, 'cf-mitigated');
    if (cfMitigated && cfMitigated.toLowerCase() === 'challenge') {
      return true;
    }

    if (typeof data === 'string') {
      if (
        /<title>Just a moment\.\.\.<\/title>/i.test(data) ||
        /challenges\.cloudflare\.com/i.test(data) ||
        /turnstile/i.test(data) ||
        /cf-chl/i.test(data)
      ) {
        return true;
      }
    }
  }

  if (error instanceof Error) {
    const lower = error.message.toLowerCase();
    if (
      lower.includes('cloudflare security challenge') ||
      lower.includes('blocked by cloudflare') ||
      lower.includes('challenges.cloudflare.com')
    ) {
      return true;
    }
  }

  return false;
}

/**
 * Centralized authentication error normalizer.
 * Maps all HTTP/network/backend errors to strict, safe, user-facing error contracts:
 * - Never appends reference IDs (Ref: ...) or request IDs to the UI message.
 * - Never displays raw backend stack traces or raw Cloudflare HTML.
 * - Does not disclose whether the email address exists in the system.
 */
export function normalizeAuthError(error: unknown): NormalizedAuthError {
  // Extract HTTP status, domain error code, and raw message if present
  let status: number | undefined;
  let code: string | undefined;
  let rawMessage = '';

  const responseObj =
    error && typeof error === 'object' && 'response' in error
      ? (error as { response?: { status?: number; headers?: unknown; data?: unknown } }).response
      : undefined;

  if (axios.isAxiosError(error) || responseObj) {
    status = axios.isAxiosError(error) ? error.response?.status : responseObj?.status;
    const data = axios.isAxiosError(error) ? error.response?.data : responseObj?.data;
    if (data && typeof data === 'object') {
      code = (data as { code?: string; errorCode?: string }).code || (data as { code?: string; errorCode?: string }).errorCode;
      rawMessage = String((data as { message?: string }).message || '');
    } else if (typeof data === 'string') {
      rawMessage = data;
    }
  }

  if (error instanceof DomainError) {
    code = error.errorCode || error.code;
    rawMessage = error.message || '';
  } else if (error instanceof Error && !rawMessage) {
    rawMessage = error.message || '';
  }

  const rawLower = rawMessage.toLowerCase();

  // 1. Offline checks take precedence so lost connectivity never displays a rate-limit timer
  const isOffline =
    error instanceof OfflineError ||
    (error instanceof DomainError && error.code === 'OFFLINE_ERROR') ||
    (typeof navigator !== 'undefined' && navigator.onLine === false) ||
    rawLower.includes('no internet connection');

  if (isOffline) {
    return {
      userMessage: 'No internet connection. Please check your network and try again.',
      isRetryable: true,
      cooldownSeconds: 0,
      isCredentialError: false,
      errorCode: 'OFFLINE',
    };
  }

  // 2. Pure network / timeout transport errors never start rate-limit timers
  if (error instanceof NetworkError || error instanceof TimeoutError) {
    return {
      userMessage: AUTH_ERROR_MESSAGES.BACKEND_UNAVAILABLE,
      isRetryable: true,
      cooldownSeconds: 0,
      isCredentialError: false,
      errorCode: 'BACKEND_UNAVAILABLE',
    };
  }

  // 3. Cloudflare / Bot Protection Challenge
  if (isCloudflareChallengeResponse(error)) {
    const cfCooldown =
      error instanceof RateLimitExceededError && error.retryAfterSeconds
        ? error.retryAfterSeconds
        : 10;
    return {
      userMessage: AUTH_ERROR_MESSAGES.CLOUDFLARE_CHALLENGE,
      isRetryable: true,
      cooldownSeconds: cfCooldown,
      isCredentialError: false,
      errorCode: 'CLOUDFLARE_CHALLENGE',
    };
  }

  // 4. Invalid Credentials / Unauthorized
  // Backend returns 401 with INVALID_CREDENTIALS or 400 with BAD_REQUEST: "Invalid request"
  const isCredentialFailure =
    error instanceof UnauthorizedError ||
    status === 401 ||
    code === 'INVALID_CREDENTIALS' ||
    code === 'UNAUTHORIZED' ||
    code === 'UNAUTHENTICATED' ||
    (status === 400 && (
      code === 'BAD_REQUEST' ||
      rawLower.includes('invalid request') ||
      rawLower.includes('invalid credentials') ||
      rawLower.includes('invalid email') ||
      rawLower.includes('invalid password') ||
      rawLower.includes('password')
    )) ||
    rawLower.includes('invalid email') ||
    rawLower.includes('invalid password') ||
    rawLower.includes('invalid credentials') ||
    rawLower.includes('bad credentials') ||
    rawLower.includes('credentials are required');

  if (isCredentialFailure) {
    return {
      userMessage: AUTH_ERROR_MESSAGES.INVALID_CREDENTIALS,
      isRetryable: false,
      cooldownSeconds: 0,
      isCredentialError: true,
      errorCode: 'INVALID_CREDENTIALS',
    };
  }

  // 5. Rate Limiting (HTTP 429, RateLimitExceededError, or ADMIN_LOGIN_LOCKED)
  // Evaluated before generic substring checks so 429 messages mentioning "unavailable"/"timeout" retain Retry-After.
  if (
    status === 429 ||
    error instanceof RateLimitExceededError ||
    code === 'RATE_LIMIT_EXCEEDED' ||
    code === 'ADMIN_LOGIN_LOCKED'
  ) {
    let parsedCooldown =
      error instanceof RateLimitExceededError && error.retryAfterSeconds
        ? error.retryAfterSeconds
        : undefined;

    if (!parsedCooldown && responseObj) {
      parsedCooldown = parseRetryAfterSeconds(responseObj.headers, responseObj.data) ?? undefined;
    }

    if (!parsedCooldown) {
      const match = rawMessage.match(/(?:try again in|retry available in)\s+(\d+)\s*s/i);
      if (match && match[1]) {
        parsedCooldown = Number(match[1]);
      }
    }

    const hasExplicitCooldown = Boolean(parsedCooldown && Number.isFinite(parsedCooldown) && parsedCooldown > 0);
    const isAccountLockout = rawLower.includes('account locked');
    // General IP/gateway 429s without Retry-After/X-RateLimit-Reset get a conservative fallback cooldown;
    // account-specific lockouts without retry headers keep submit usable for switching admin accounts.
    const effectiveCooldown = hasExplicitCooldown
      ? Math.min(Math.ceil(parsedCooldown as number), MAX_RATE_LIMIT_COOLDOWN_SECONDS)
      : isAccountLockout
      ? 0
      : FALLBACK_RATE_LIMIT_COOLDOWN_SECONDS;

    const rateLimitMessage =
      isAccountLockout
        ? rawMessage
        : effectiveCooldown > 0
        ? `Too many login attempts. Authentication service is temporarily unavailable. Try again in ${effectiveCooldown}s.`
        : 'Too many login attempts. Authentication service is temporarily unavailable. Please wait a moment before trying again.';

    return {
      userMessage: rateLimitMessage,
      isRetryable: true,
      cooldownSeconds: effectiveCooldown,
      isCredentialError: isAccountLockout && effectiveCooldown === 0,
      errorCode: code || 'RATE_LIMIT_EXCEEDED',
    };
  }

  // 6. Backend Unavailable / Server Failure (never starts a countdown timer)
  const isBackendUnavailable =
    error instanceof ServerFailureError ||
    (status !== undefined && (status === 500 || status === 502 || status === 503 || status === 504)) ||
    code === 'BACKEND_WAKING_UP' ||
    code === 'NETWORK_ERROR' ||
    code === 'TIMEOUT' ||
    rawLower.includes('waking up on render') ||
    rawLower.includes('temporarily unavailable') ||
    rawLower.includes('network') ||
    rawLower.includes('timeout') ||
    rawLower.includes('econnrefused') ||
    rawLower.includes('failed to fetch');

  if (isBackendUnavailable) {
    return {
      userMessage: AUTH_ERROR_MESSAGES.BACKEND_UNAVAILABLE,
      isRetryable: true,
      cooldownSeconds: 0,
      isCredentialError: false,
      errorCode: 'BACKEND_UNAVAILABLE',
    };
  }

  // 7. Unexpected / Default Error
  return {
    userMessage: AUTH_ERROR_MESSAGES.UNEXPECTED_ERROR,
    isRetryable: true,
    cooldownSeconds: 0,
    isCredentialError: false,
    errorCode: code || 'UNEXPECTED_ERROR',
  };
}

