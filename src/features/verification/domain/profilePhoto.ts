import { env } from '../../../core/config/env';
import { isSafeDocumentUrl } from './documentUrlValidator';

export interface ProfilePhotoObject {
  url?: string;
  largeUrl?: string;
  expiresAt?: string;
  cacheKey?: string;
}

const SAFE_DATA_IMAGE_RE = /^data:image\/(png|jpe?g|webp|gif);base64,[a-z0-9+/=]+$/i;

/**
 * Validates that a candidate profile photo URL is a safe HTTP(S)/relative API URL,
 * blob URL, or base64 image data URI without trusting arbitrary strings or XSS payloads.
 */
export function isValidProfilePhotoUrl(rawUrl: unknown): rawUrl is string {
  if (typeof rawUrl !== 'string') return false;
  const trimmed = rawUrl.trim();
  if (!trimmed || trimmed === 'null' || trimmed === 'undefined') return false;
  if (trimmed.startsWith('blob:') || SAFE_DATA_IMAGE_RE.test(trimmed)) {
    return true;
  }
  return isSafeDocumentUrl(trimmed);
}

/**
 * Extracts validated profile photo URL, structured link metadata, and hasProfilePhoto flag
 * exclusively from dedicated profile-photo fields (never from KYC document uploads).
 */
export function extractWorkerProfilePhoto(
  sources: Array<Record<string, unknown> | undefined | null>
): {
  photoUrl?: string;
  photo?: ProfilePhotoObject | string;
  hasProfilePhoto: boolean;
} {
  let photoUrl: string | undefined;
  let photo: ProfilePhotoObject | string | undefined;
  let explicitHasProfilePhoto: boolean | undefined;

  for (const source of sources) {
    if (!source || typeof source !== 'object') continue;

    if (explicitHasProfilePhoto === undefined && typeof source.hasProfilePhoto === 'boolean') {
      explicitHasProfilePhoto = source.hasProfilePhoto;
    }

    for (const objKey of ['photo', 'profilePhoto'] as const) {
      const candidate = source[objKey];
      if (!candidate) continue;

      if (typeof candidate === 'string' && isValidProfilePhotoUrl(candidate)) {
        const trimmed = candidate.trim();
        if (!photoUrl) photoUrl = trimmed;
        if (!photo) photo = trimmed;
      } else if (typeof candidate === 'object') {
        const record = candidate as Record<string, unknown>;
        const primary = isValidProfilePhotoUrl(record.url) ? record.url.trim() : undefined;
        const large = isValidProfilePhotoUrl(record.largeUrl) ? record.largeUrl.trim() : undefined;
        const resolved = primary || large;

        if (resolved) {
          if (!photoUrl) photoUrl = resolved;
          if (!photo || typeof photo === 'string') {
            photo = {
              url: resolved,
              ...(large ? { largeUrl: large } : {}),
              ...(typeof record.expiresAt === 'string' ? { expiresAt: record.expiresAt } : {}),
              ...(typeof record.cacheKey === 'string' ? { cacheKey: record.cacheKey } : {}),
            };
          }
        }
      }
    }

    for (const strKey of ['photoUrl', 'profilePhotoUrl', 'avatarUrl'] as const) {
      const candidate = source[strKey];
      if (isValidProfilePhotoUrl(candidate)) {
        const trimmed = candidate.trim();
        if (!photoUrl) photoUrl = trimmed;
        if (!photo) photo = { url: trimmed };
      }
    }
  }

  return {
    photoUrl,
    photo,
    hasProfilePhoto: Boolean(explicitHasProfilePhoto ?? photoUrl),
  };
}

/**
 * Determines whether a profile photo URL targets a protected Admin/Backend API endpoint
 * that requires Bearer token authentication via httpClient rather than a plain <img> request.
 * External presigned storage URLs (S3, GCS, CDN) return false so credentials are never leaked.
 */
export function isProtectedApiPhotoUrl(rawUrl: string): boolean {
  const trimmed = rawUrl.trim();
  if (!trimmed || trimmed.startsWith('blob:') || trimmed.startsWith('data:')) {
    return false;
  }

  if (trimmed.startsWith('/') && !trimmed.startsWith('//')) {
    return !trimmed.startsWith('/assets/') && !trimmed.startsWith('/favicon');
  }

  try {
    const parsed = new globalThis.URL(trimmed);
    const query = parsed.searchParams;
    const isSignedCloudStorage =
      query.has('X-Amz-Signature') ||
      query.has('X-Amz-Algorithm') ||
      query.has('X-Goog-Signature') ||
      query.has('GoogleAccessId') ||
      (query.has('sig') && query.has('sv'));

    if (isSignedCloudStorage) {
      return false;
    }

    if (
      parsed.pathname.startsWith('/api/v1/admin/') ||
      parsed.pathname.startsWith('/api/v1/workers/')
    ) {
      return true;
    }

    const browserOrigin =
      typeof window !== 'undefined' && window.location?.origin
        ? window.location.origin
        : 'http://localhost';
    const apiBase = new globalThis.URL(env.VITE_API_BASE_URL, browserOrigin);
    if (
      parsed.origin === apiBase.origin &&
      (parsed.pathname.startsWith('/api/') || parsed.pathname.startsWith(apiBase.pathname))
    ) {
      return true;
    }
  } catch {
    return false;
  }

  return false;
}
