import axios, { AxiosError } from 'axios';
import {
  DomainError,
  UnauthorizedError,
  ForbiddenError,
  NotFoundError,
  ConcurrencyConflictError,
  ValidationError,
  RateLimitExceededError,
  ServerFailureError,
  NetworkError,
  TimeoutError,
  OfflineError,
} from './DomainError';

interface ApiErrorPayload {
  code?: string;
  message?: string;
  requestId?: string;
  fieldErrors?: Record<string, string[]>;
  details?: Array<{ field?: string; messages?: string[] }>;
}

export function readHeaderValue(headers: unknown, targetName: string): string | undefined {
  if (!headers || typeof headers !== 'object') return undefined;
  const maybeGet = (headers as { get?: (name: string) => unknown }).get;
  if (typeof maybeGet === 'function') {
    const val = maybeGet.call(headers, targetName);
    if (val !== undefined && val !== null) return String(val);
  }
  const lowerTarget = targetName.toLowerCase();
  for (const [k, v] of Object.entries(headers as Record<string, unknown>)) {
    if (k.toLowerCase() === lowerTarget && v !== undefined && v !== null) {
      return String(v);
    }
  }
  return undefined;
}

/**
 * Parses backend rate-limit retry delay (in positive whole seconds) from standard headers
 * (`Retry-After` seconds or HTTP-date, `X-RateLimit-Reset` seconds or epoch timestamp)
 * and structured error body fields without inventing artificial fallbacks.
 */
export function parseRetryAfterSeconds(headers: unknown, payload?: unknown): number | null {
  const retryAfter = readHeaderValue(headers, 'retry-after');
  const rateReset = readHeaderValue(headers, 'x-ratelimit-reset');

  for (const [headerName, raw] of [
    ['retry-after', retryAfter],
    ['x-ratelimit-reset', rateReset],
  ] as const) {
    if (!raw) continue;
    const trimmed = raw.trim();
    if (/^\d+$/.test(trimmed)) {
      const numeric = Number(trimmed);
      if (numeric <= 0) continue;
      if (headerName === 'x-ratelimit-reset' && numeric > 1_000_000_000) {
        const delta = Math.ceil(numeric - Date.now() / 1000);
        if (delta > 0) return delta;
        continue;
      }
      return numeric;
    }
    const parsedDateMs = Date.parse(trimmed);
    if (Number.isFinite(parsedDateMs)) {
      const delta = Math.ceil((parsedDateMs - Date.now()) / 1000);
      if (delta > 0) return delta;
    }
  }

  if (payload && typeof payload === 'object') {
    const obj = payload as Record<string, unknown>;
    for (const candidate of [obj.retryAfterSeconds, obj.retryAfter]) {
      if (typeof candidate === 'number' && Number.isFinite(candidate) && candidate > 0) {
        return Math.ceil(candidate);
      }
      if (typeof candidate === 'string' && /^\d+$/.test(candidate.trim())) {
        const numeric = Number(candidate.trim());
        if (numeric > 0) return numeric;
      }
    }
    if (Array.isArray(obj.details)) {
      const detailRetry = obj.details.find(
        (d): d is { field?: string; messages?: string[] } =>
          Boolean(d && typeof d === 'object' && (d as { field?: string }).field === 'retryAfterSeconds')
      )?.messages?.[0];
      if (detailRetry && /^\d+$/.test(detailRetry.trim())) {
        const numeric = Number(detailRetry.trim());
        if (numeric > 0) return numeric;
      }
    }
  }

  return null;
}

export function mapHttpErrorToDomainError(error: unknown): DomainError {
  if (error instanceof DomainError) {
    return error;
  }

  if (axios.isAxiosError(error)) {
    const axiosError = error as AxiosError<ApiErrorPayload>;
    const headers = axiosError.response?.headers;
    const payload = axiosError.response?.data;

    // Extract correlation ID from backend request IDs, falling back to Cloudflare/Render edge trace IDs
    const correlationId =
      readHeaderValue(headers, 'x-correlation-id') ||
      readHeaderValue(headers, 'x-request-id') ||
      (payload && typeof payload === 'object' ? payload.requestId : undefined) ||
      readHeaderValue(headers, 'cf-ray') ||
      readHeaderValue(headers, 'rndr-id');

    const status = axiosError.response?.status;
    const rawServerMessage = payload && typeof payload === 'object' ? payload.message : undefined;
    const serverMessage =
      typeof rawServerMessage === 'string' && !/<[a-z][\s\S]*>/i.test(rawServerMessage)
        ? rawServerMessage
        : undefined;
    const hasCfRay = Boolean(readHeaderValue(headers, 'cf-ray'));
    const isCfChallenge =
      readHeaderValue(headers, 'cf-mitigated')?.toLowerCase() === 'challenge' ||
      (typeof payload === 'string' &&
        (/<title>\s*(Just a moment|Attention Required!)/i.test(payload) ||
          /challenges\.cloudflare\.com|\/cdn-cgi\/challenge-platform|cf-chl|cf-error-details|Enable JavaScript and cookies to continue/i.test(payload) ||
          (hasCfRay && /cloudflare/i.test(payload))));

    // Network / CORS connectivity failure or Client-side Timeout
    if (!axiosError.response) {
      const isTimeout =
        axiosError.code === 'ECONNABORTED' ||
        (typeof axiosError.message === 'string' && axiosError.message.toLowerCase().includes('timeout'));

      if (isTimeout) {
        return new TimeoutError(
          'Request timed out. The server took too long to respond. The backend may be waking up or experiencing high load. Please try again.',
          correlationId
        );
      }

      if (typeof navigator !== 'undefined' && navigator.onLine === false) {
        return new OfflineError(
          'No internet connection. Please check your network and try again.',
          correlationId
        );
      }

      const isCorsOrNetwork = axiosError.code === 'ERR_NETWORK' || axiosError.message?.toLowerCase().includes('network');
      const networkMsg = isCorsOrNetwork
        ? 'Unable to connect to SevaNest Backend API. Please check your network connection or CORS configuration.'
        : axiosError.message || 'Network connectivity failure.';
      return new NetworkError(networkMsg, correlationId);
    }

    // Extract field-level validation errors from details array if present
    let fieldErrors = payload?.fieldErrors;
    if (!fieldErrors && Array.isArray(payload?.details)) {
      fieldErrors = {};
      for (const item of payload.details) {
        if (item.field && Array.isArray(item.messages)) {
          fieldErrors[item.field] = item.messages;
        }
      }
    }

    switch (status) {
      case 400: {
        let valMsg = serverMessage || 'Malformed request payload.';
        if (fieldErrors && Object.keys(fieldErrors).length > 0) {
          const detailStr = Object.entries(fieldErrors)
            .map(([field, msgs]) => `${field}: ${Array.isArray(msgs) ? msgs.join(', ') : msgs}`)
            .join('; ');
          valMsg = `${valMsg} (${detailStr})`;
        }
        return new ValidationError(valMsg, fieldErrors, correlationId);
      }
      case 401:
        return new UnauthorizedError(serverMessage || 'Session expired or unauthenticated.', correlationId);
      case 403: {
        const retrySec = parseRetryAfterSeconds(headers, payload);
        if (isCfChallenge) {
          const cfBase =
            'Blocked by Cloudflare security challenge at the backend gateway. Please wait a moment and try again.';
          const cfMsg = retrySec && retrySec > 0 ? `${cfBase} Retry after ${retrySec}s.` : cfBase;
          return new RateLimitExceededError(
            cfMsg,
            correlationId,
            'CLOUDFLARE_CHALLENGE',
            retrySec ?? undefined
          );
        }
        return new ForbiddenError(serverMessage || 'Action forbidden by server authorization policy.', undefined, correlationId);
      }
      case 404:
        if (payload?.code === 'DOCUMENT_OBJECT_MISSING') {
          return new NotFoundError(
            serverMessage || 'The document file is missing from storage. Please request the worker to re-upload.',
            correlationId,
            payload.code
          );
        }
        return new NotFoundError(serverMessage || 'Resource not found.', correlationId, payload?.code);
      case 409:
        if (payload?.code === 'CHECK_ALREADY_ASSIGNED') {
          return new ConcurrencyConflictError(serverMessage || 'Check is already assigned to another reviewer.', correlationId, 409, payload.code);
        }
        if (payload?.code === 'CHECK_NOT_ASSIGNED_TO_YOU') {
          return new ConcurrencyConflictError(serverMessage || 'This check is assigned to another reviewer. You must be assigned to decide this check.', correlationId, 409, payload.code);
        }
        if (payload?.code === 'INVALID_TRANSITION') {
          return new ConcurrencyConflictError(serverMessage || 'Invalid check transition. The check must be claimed and in review before a decision can be made.', correlationId, 409, payload.code);
        }
        if (payload?.code === 'DOCUMENT_NOT_AVAILABLE') {
          return new ConcurrencyConflictError(serverMessage || 'The requested document is not currently available for inspection.', correlationId, 409, payload.code);
        }
        if (payload?.code === 'NOT_FULLY_VERIFIED') {
          return new ConcurrencyConflictError(serverMessage || 'Cannot sign off: all required verification checks must be approved first.', correlationId, 409, payload.code);
        }
        if (payload?.code === 'WORKER_DISQUALIFIED') {
          return new ConcurrencyConflictError(serverMessage || 'Worker disqualified: application cannot be signed off due to a rejected check.', correlationId, 409, payload.code);
        }
        if (payload?.code === 'NOT_SIGNED_OFF') {
          return new ConcurrencyConflictError(serverMessage || 'Worker verification has not been signed off. Complete supervisor sign-off before activation.', correlationId, 409, payload.code);
        }
        return new ConcurrencyConflictError(serverMessage || 'Concurrent modification conflict.', correlationId, 409, payload?.code);
      case 412:
        return new ConcurrencyConflictError(
          serverMessage || 'STALE_VERSION: This record was modified by another user or session. Please reload the latest data and retry.',
          correlationId,
          412,
          payload?.code
        );
      case 422:
        if (payload?.code === 'APPROVAL_REQUIREMENTS_MISSING') {
          const missingFieldsList: string[] = [];
          if (Array.isArray(payload.details)) {
            for (const item of payload.details) {
              if (typeof item === 'string') {
                missingFieldsList.push(item);
              } else if (item && typeof item === 'object') {
                const obj = item as Record<string, unknown>;
                if (Array.isArray(obj.messages)) {
                  for (const m of obj.messages) {
                    if (typeof m === 'string') missingFieldsList.push(m);
                  }
                }
                if (typeof obj.field === 'string' && obj.field !== 'check') {
                  missingFieldsList.push(obj.field);
                }
              }
            }
          }
          if (Array.isArray((payload as Record<string, unknown>)?.missingFields)) {
            for (const mf of (payload as Record<string, unknown>).missingFields as unknown[]) {
              if (typeof mf === 'string') missingFieldsList.push(mf);
            }
          }

          const fieldsForMsg = missingFieldsList.length > 0 ? missingFieldsList : ['referenceNumber', 'expiresOn'];
          const baseMsg =
            serverMessage || 'This check cannot be approved yet. Required document details must be recorded before approval.';
          const enrichedMsg = baseMsg.toLowerCase().includes('missing')
            ? baseMsg
            : `${baseMsg} (Missing fields: ${fieldsForMsg.join(', ')})`;

          return new ValidationError(
            enrichedMsg,
            {
              errorCode: payload.code,
              correlationId,
              details: fieldsForMsg,
              fieldErrors,
            }
          );
        }
        if (payload?.code === 'DOCUMENT_INTEGRITY_FAILED') {
          return new ValidationError(
            serverMessage || 'Document integrity check failed. The file may be corrupted.',
            fieldErrors,
            correlationId,
            payload.code,
            payload.details
          );
        }
        if (payload?.code === 'ACTIVATION_REQUIREMENTS_MISSING') {
          return new ValidationError(serverMessage || 'Missing authoritative prerequisites for worker activation.', fieldErrors, correlationId, payload.code, payload.details);
        }
        if (payload?.code === 'PROFILE_NOT_SUBMITTED') {
          return new ValidationError(serverMessage || 'Worker profile has not been submitted yet.', fieldErrors, correlationId, payload.code, payload.details);
        }
        return new ValidationError(serverMessage || 'Validation rules violated.', fieldErrors, correlationId, payload?.code, payload?.details);
      case 428:
        return new ConcurrencyConflictError(
          serverMessage || 'PRECONDITION_REQUIRED: Concurrency version precondition (ETag/If-Match) is required for this mutation.',
          correlationId,
          428,
          payload?.code
        );
      case 429: {
        const retrySec = parseRetryAfterSeconds(headers, payload);

        if (isCfChallenge) {
          return new RateLimitExceededError(
            'Blocked by Cloudflare security challenge at the backend gateway. Please wait a moment and try again.',
            correlationId,
            'CLOUDFLARE_CHALLENGE',
            retrySec ?? undefined
          );
        }

        const baseMessage = serverMessage || 'Too many requests. Rate limit exceeded.';
        const fullMessage =
          retrySec && retrySec > 0 && !/retry (available )?in \d+/i.test(baseMessage) && !/try again in \d+/i.test(baseMessage)
            ? `${baseMessage} Try again in ${retrySec}s.`
            : baseMessage;
        return new RateLimitExceededError(
          fullMessage,
          correlationId,
          payload?.code || 'RATE_LIMIT_EXCEEDED',
          retrySec ?? undefined
        );
      }
      case 500:
      case 502:
      case 503:
      case 504:
      default:
        if (payload?.code === 'STORAGE_NOT_CONFIGURED') {
          return new ServerFailureError(
            serverMessage || 'Storage service is not configured. Please contact the system administrator.',
            correlationId,
            payload.code
          );
        }
        if (payload?.code === 'DOCUMENT_INTEGRITY_FAILED') {
          return new ServerFailureError(
            serverMessage || 'Document integrity check failed. The file may be corrupted.',
            correlationId,
            payload.code
          );
        }
        {
          const isHibernateError = readHeaderValue(headers, 'x-render-routing')?.toLowerCase() === 'hibernate-wake-error';
          if (status === 502 || status === 503 || status === 504) {
            const retrySec = parseRetryAfterSeconds(headers, payload);
            if (isCfChallenge) {
              const cfBase =
                'Blocked by Cloudflare security challenge at the backend gateway. Please wait a moment and try again.';
              const cfMsg = retrySec && retrySec > 0 ? `${cfBase} Retry after ${retrySec}s.` : cfBase;
              return new RateLimitExceededError(
                cfMsg,
                correlationId,
                'CLOUDFLARE_CHALLENGE',
                retrySec ?? undefined
              );
            }
            if (typeof navigator !== 'undefined' && navigator.onLine === false) {
              return new OfflineError(
                'No internet connection. Please check your network and try again.',
                correlationId
              );
            }

            const requestUrl = (axiosError.config?.url || '').toLowerCase();
            const isAuthRoute = requestUrl.includes('/auth/');
            const baseUnavailableMsg = isAuthRoute
              ? isHibernateError
                ? 'Authentication backend is waking up on Render (HTTP 503). Please retry in a few seconds.'
                : `Authentication service is temporarily unavailable (HTTP ${status}). Please try again in a few moments.`
              : isHibernateError
                ? 'Backend service is waking up on Render (HTTP 503). Please retry in a few seconds.'
                : `Backend service is temporarily unavailable (HTTP ${status}). Please wait a moment and try again.`;
            const defaultMsg =
              retrySec && retrySec > 0 ? `${baseUnavailableMsg} Retry after ${retrySec}s.` : baseUnavailableMsg;
            if (retrySec && retrySec > 0) {
              return new RateLimitExceededError(
                serverMessage || defaultMsg,
                correlationId,
                isHibernateError ? 'BACKEND_WAKING_UP' : (payload?.code || `HTTP_${status}`),
                retrySec
              );
            }
            return new ServerFailureError(
              serverMessage || defaultMsg,
              correlationId,
              isHibernateError ? 'BACKEND_WAKING_UP' : (payload?.code || `HTTP_${status}`)
            );
          }
        }
        return new ServerFailureError(serverMessage || 'Internal server error occurred.', correlationId, payload?.code);
    }
  }

  return new ServerFailureError(
    error instanceof Error ? error.message : 'An unexpected error occurred.'
  );
}
