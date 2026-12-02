/* global AbortSignal, AbortController */
import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { useQuery } from '@tanstack/react-query';
import { httpClient } from '../../core/api/httpClient';
import { env } from '../../core/config/env';
import { useAuthStore } from '../../core/auth/authStore';
import { PERMISSIONS, hasPermission } from '../../core/rbac/permissions';
import {
  ProfilePhotoObject,
  extractWorkerProfilePhoto,
  isProtectedApiPhotoUrl,
  isValidProfilePhotoUrl,
} from '../../features/verification/domain/profilePhoto';

const DEFAULT_PHOTO_CACHE_MS = 5 * 60 * 1000;
const NEGATIVE_PHOTO_CACHE_MS = 5 * 60 * 1000;
const MAX_EXPIRY_TIMER_MS = 24 * 60 * 60 * 1000;
const EXPIRY_SAFETY_BUFFER_MS = 10 * 1000;

export function isWorkerPhotoLinkExpired(expiresAt?: string, bufferMs = 5000): boolean {
  if (!expiresAt) return false;
  const parsed = Date.parse(expiresAt);
  if (Number.isNaN(parsed)) return false;
  return parsed <= Date.now() + bufferMs;
}

export function extractPhotoLinkFromResponse(payload: unknown): ProfilePhotoObject | null {
  if (!payload || typeof payload !== 'object') return null;
  const root = payload as Record<string, unknown>;
  const candidate =
    root.data && typeof root.data === 'object' && !Array.isArray(root.data)
      ? (root.data as Record<string, unknown>)
      : root;

  const url = isValidProfilePhotoUrl(candidate.url) ? candidate.url.trim() : undefined;
  const largeUrl = isValidProfilePhotoUrl(candidate.largeUrl) ? candidate.largeUrl.trim() : undefined;
  const resolvedUrl = url || largeUrl;
  if (!resolvedUrl) return null;

  return {
    url: resolvedUrl,
    ...(largeUrl ? { largeUrl } : {}),
    ...(typeof candidate.expiresAt === 'string' ? { expiresAt: candidate.expiresAt } : {}),
    ...(typeof candidate.cacheKey === 'string' ? { cacheKey: candidate.cacheKey } : {}),
  };
}

function getHttpStatus(err: unknown): number | undefined {
  if (!err || typeof err !== 'object') return undefined;
  const rec = err as {
    status?: number;
    statusCode?: number;
    response?: { status?: number };
  };
  return rec.response?.status ?? rec.status ?? rec.statusCode;
}

/**
 * Fetches the authoritative worker photo link contract from GET /admin/workers/{workerId}/photo.
 * Returns null cleanly when HTTP 404 (no confirmed photo) or HTTP 403/401 occurs.
 */
export async function fetchWorkerPhotoLink(
  workerId: string,
  signal?: AbortSignal
): Promise<ProfilePhotoObject | null> {
  const cleanId = typeof workerId === 'string' ? workerId.trim() : '';
  if (
    !cleanId ||
    cleanId.startsWith('chk-') ||
    cleanId.startsWith('check-') ||
    cleanId.startsWith('doc-')
  ) {
    return null;
  }

  try {
    const response = await httpClient.get<Record<string, unknown>>(
      `/admin/workers/${encodeURIComponent(cleanId)}/photo`,
      signal ? { signal } : undefined
    );
    return extractPhotoLinkFromResponse(response?.data);
  } catch (err: unknown) {
    const status = getHttpStatus(err);
    if (status === 404 || status === 403 || status === 401) {
      return null;
    }
    throw err;
  }
}

export function computePhotoStaleTime(data: ProfilePhotoObject | null | undefined): number {
  if (data === null) {
    return NEGATIVE_PHOTO_CACHE_MS;
  }
  if (data?.expiresAt) {
    const expMs = Date.parse(data.expiresAt);
    if (!Number.isNaN(expMs)) {
      const remaining = expMs - Date.now() - EXPIRY_SAFETY_BUFFER_MS;
      return remaining <= 0 ? 0 : Math.min(remaining, 30 * 60 * 1000);
    }
  }
  return DEFAULT_PHOTO_CACHE_MS;
}

export interface UseWorkerProfilePhotoOptions {
  workerId?: string | null;
  hasProfilePhoto?: boolean;
  initialPhotoUrl?: string;
  initialPhoto?: ProfilePhotoObject | string;
  variant?: 'thumbnail' | 'large';
}

export interface UseWorkerProfilePhotoResult {
  photoSrc: string | undefined;
  photoKey: string;
  photoLink: ProfilePhotoObject | null;
  isLoading: boolean;
  hasKnownPhoto: boolean;
  onImgLoad: () => void;
  onImgError: () => void;
}

/**
 * Shared React Query-backed worker profile photo resolver.
 * Supports GET /admin/workers/{workerId}/photo signed links, variant selection (url vs largeUrl),
 * expiration refresh, protected API blob URLs, 404/network graceful fallback, and strict worker isolation.
 */
export function useWorkerProfilePhoto({
  workerId,
  hasProfilePhoto,
  initialPhotoUrl,
  initialPhoto,
  variant = 'thumbnail',
}: UseWorkerProfilePhotoOptions): UseWorkerProfilePhotoResult {
  const cleanWorkerId = typeof workerId === 'string' ? workerId.trim() : '';
  const user = useAuthStore((s) => s.user);
  const canViewPhoto = hasPermission(user?.permissions, PERMISSIONS.WORKER_VIEW);

  const initialExtracted = useMemo(() => {
    const extracted = extractWorkerProfilePhoto([
      {
        ...(hasProfilePhoto !== undefined ? { hasProfilePhoto } : {}),
        ...(initialPhotoUrl ? { photoUrl: initialPhotoUrl } : {}),
        ...(initialPhoto ? { photo: initialPhoto } : {}),
      },
    ]);
    const photoObj =
      extracted.photo && typeof extracted.photo === 'object' ? extracted.photo : undefined;
    const isExpiredInitial = photoObj?.expiresAt
      ? isWorkerPhotoLinkExpired(photoObj.expiresAt)
      : false;
    return {
      url: isExpiredInitial ? undefined : extracted.photoUrl,
      photoObj: isExpiredInitial ? undefined : photoObj,
    };
  }, [hasProfilePhoto, initialPhotoUrl, initialPhoto]);

  const initialIsProtectedEndpoint = Boolean(
    initialExtracted.url && isProtectedApiPhotoUrl(initialExtracted.url)
  );
  const hasUsableNonProtectedInitial = Boolean(
    initialExtracted.url && !initialIsProtectedEndpoint
  );

  const shouldQueryEndpoint =
    Boolean(cleanWorkerId) &&
    !cleanWorkerId.startsWith('chk-') &&
    !cleanWorkerId.startsWith('check-') &&
    !cleanWorkerId.startsWith('doc-') &&
    canViewPhoto &&
    !env.VITE_USE_MOCK_AUTH &&
    hasProfilePhoto !== false &&
    !hasUsableNonProtectedInitial &&
    !initialIsProtectedEndpoint;

  const photoQuery = useQuery({
    queryKey: ['workers', 'photo', cleanWorkerId],
    queryFn: ({ signal }) => fetchWorkerPhotoLink(cleanWorkerId, signal),
    enabled: shouldQueryEndpoint,
    staleTime: (query) => computePhotoStaleTime(query.state.data),
    gcTime: 10 * 60 * 1000,
    retry: false,
    refetchOnWindowFocus: false,
  });

  const refetchPhoto = photoQuery.refetch;

  // Schedule refresh right before signed URL expires while mounted
  useEffect(() => {
    const expiresAt = photoQuery.data?.expiresAt ?? initialExtracted.photoObj?.expiresAt;
    if (!expiresAt || !shouldQueryEndpoint) return;
    const expMs = Date.parse(expiresAt);
    if (Number.isNaN(expMs)) return;
    const msUntilRefresh = expMs - Date.now() - EXPIRY_SAFETY_BUFFER_MS;
    if (msUntilRefresh <= 0 || msUntilRefresh > MAX_EXPIRY_TIMER_MS) return;

    const timer = window.setTimeout(() => {
      void refetchPhoto();
    }, msUntilRefresh);
    return () => window.clearTimeout(timer);
  }, [photoQuery.data?.expiresAt, photoQuery.data?.cacheKey, refetchPhoto, initialExtracted.photoObj?.expiresAt, shouldQueryEndpoint]);

  const resolvedPhotoLink: ProfilePhotoObject | null = useMemo(() => {
    if (photoQuery.data) {
      return photoQuery.data;
    }
    if (initialExtracted.photoObj) {
      return initialExtracted.photoObj;
    }
    if (initialExtracted.url) {
      return { url: initialExtracted.url };
    }
    return null;
  }, [photoQuery.data, initialExtracted.photoObj, initialExtracted.url]);

  const selectedRawUrl = useMemo(() => {
    if (!resolvedPhotoLink) return undefined;
    if (resolvedPhotoLink.expiresAt && isWorkerPhotoLinkExpired(resolvedPhotoLink.expiresAt)) {
      return undefined;
    }
    if (variant === 'large') {
      return resolvedPhotoLink.largeUrl || resolvedPhotoLink.url;
    }
    return resolvedPhotoLink.url || resolvedPhotoLink.largeUrl;
  }, [resolvedPhotoLink, variant]);

  // Protected API binary photo URL support (e.g., if URL itself is a protected /api/... endpoint)
  const isProtectedSrc = Boolean(selectedRawUrl && isProtectedApiPhotoUrl(selectedRawUrl));
  const [blobState, setBlobState] = useState<{
    sourceKey: string;
    objectUrl: string | null;
    fetching: boolean;
    error: boolean;
  }>({ sourceKey: '', objectUrl: null, fetching: false, error: false });

  useEffect(() => {
    if (!selectedRawUrl || !isProtectedSrc) {
      setBlobState({ sourceKey: '', objectUrl: null, fetching: false, error: false });
      return;
    }

    const activeSourceKey = `${cleanWorkerId}:${selectedRawUrl}`;
    const controller = new AbortController();
    let createdObjectUrl: string | null = null;
    let isCancelled = false;

    setBlobState({ sourceKey: activeSourceKey, objectUrl: null, fetching: true, error: false });

    const request = selectedRawUrl.startsWith('/api/')
      ? httpClient.get<Blob>(selectedRawUrl, { baseURL: '', responseType: 'blob', signal: controller.signal })
      : httpClient.get<Blob>(selectedRawUrl, { responseType: 'blob', signal: controller.signal });

    request
      .then((response) => {
        if (isCancelled) return;
        const blob = response?.data;
        const isBlobValid =
          typeof Blob !== 'undefined' &&
          blob instanceof Blob &&
          blob.size > 0 &&
          (!blob.type || blob.type.startsWith('image/'));
        if (!isBlobValid) {
          throw new Error('Invalid profile photo blob');
        }
        createdObjectUrl = globalThis.URL.createObjectURL(blob);
        setBlobState({
          sourceKey: activeSourceKey,
          objectUrl: createdObjectUrl,
          fetching: false,
          error: false,
        });
      })
      .catch(() => {
        if (isCancelled) return;
        setBlobState({
          sourceKey: activeSourceKey,
          objectUrl: null,
          fetching: false,
          error: true,
        });
      });

    return () => {
      isCancelled = true;
      controller.abort();
      if (createdObjectUrl && typeof globalThis.URL?.revokeObjectURL === 'function') {
        globalThis.URL.revokeObjectURL(createdObjectUrl);
      }
    };
  }, [cleanWorkerId, selectedRawUrl, isProtectedSrc]);

  const activeBlobMatch = Boolean(
    selectedRawUrl && isProtectedSrc && blobState.sourceKey === `${cleanWorkerId}:${selectedRawUrl}`
  );
  const displayPhotoSrc = isProtectedSrc
    ? (activeBlobMatch ? blobState.objectUrl || undefined : undefined)
    : selectedRawUrl;

  const photoIdentityKey = `${cleanWorkerId}:${displayPhotoSrc || ''}:${resolvedPhotoLink?.cacheKey || ''}`;
  const [loadedKey, setLoadedKey] = useState<string>('');
  const [errorKey, setErrorKey] = useState<string>('');
  const retriedWorkerIdsRef = useRef<Set<string>>(new Set());

  const hasProtectedError = activeBlobMatch && blobState.error;
  const isImgError = hasProtectedError || (Boolean(photoIdentityKey) && errorKey === photoIdentityKey);
  const isImgLoaded = Boolean(displayPhotoSrc) && loadedKey === photoIdentityKey && !isImgError;

  const isFetchingEndpoint = shouldQueryEndpoint && photoQuery.isPending;
  const isFetchingProtected = Boolean(selectedRawUrl && isProtectedSrc && (!activeBlobMatch || blobState.fetching));

  const isLoading =
    !isImgError &&
    (isFetchingEndpoint ||
      isFetchingProtected ||
      (Boolean(displayPhotoSrc) && !isImgLoaded));

  const onImgLoad = useCallback(() => {
    setLoadedKey(photoIdentityKey);
  }, [photoIdentityKey]);

  const onImgError = useCallback(() => {
    // Attempt at most one silent refresh per worker for signed endpoint photos in case the URL rotated/expired
    if (shouldQueryEndpoint && cleanWorkerId && selectedRawUrl && !retriedWorkerIdsRef.current.has(cleanWorkerId)) {
      retriedWorkerIdsRef.current.add(cleanWorkerId);
      void refetchPhoto();
    }
    setErrorKey(photoIdentityKey);
  }, [photoIdentityKey, shouldQueryEndpoint, cleanWorkerId, selectedRawUrl, refetchPhoto]);

  return {
    photoSrc: isImgError ? undefined : displayPhotoSrc,
    photoKey: photoIdentityKey,
    photoLink: resolvedPhotoLink,
    isLoading,
    hasKnownPhoto: Boolean(hasProfilePhoto || resolvedPhotoLink),
    onImgLoad,
    onImgError,
  };
}
