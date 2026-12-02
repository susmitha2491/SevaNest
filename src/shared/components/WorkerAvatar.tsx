import React from 'react';
import { Loader2, User } from 'lucide-react';
import { ProfilePhotoObject } from '../../features/verification/domain/profilePhoto';
import { UseWorkerProfilePhotoResult, useWorkerProfilePhoto } from '../hooks/useWorkerProfilePhoto';

export interface WorkerAvatarProps {
  workerId?: string | null;
  name?: string | null;
  size?: number | string;
  variant?: 'thumbnail' | 'large';
  initialsCount?: 1 | 2;
  hasProfilePhoto?: boolean;
  initialPhotoUrl?: string;
  initialPhoto?: ProfilePhotoObject | string;
  resolvedPhoto?: UseWorkerProfilePhotoResult;
  alt?: string;
  border?: string;
  showLoadingSpinner?: boolean;
  loadingTestId?: string;
}

function getInitials(name?: string | null, count: 1 | 2 = 1): string | null {
  const cleaned = typeof name === 'string' ? name.trim() : '';
  if (!cleaned) return null;
  if (count === 1) {
    return cleaned.charAt(0).toUpperCase();
  }
  const parts = cleaned.split(/\s+/).filter(Boolean);
  if (parts.length === 1) {
    return parts[0].charAt(0).toUpperCase();
  }
  return parts
    .slice(0, 2)
    .map((part) => part.charAt(0).toUpperCase())
    .join('');
}

export const WorkerAvatar: React.FC<WorkerAvatarProps> = ({
  workerId,
  name,
  size = 36,
  variant = 'thumbnail',
  initialsCount = 1,
  hasProfilePhoto,
  initialPhotoUrl,
  initialPhoto,
  resolvedPhoto,
  alt,
  border = '1.5px solid var(--color-brand-100)',
  showLoadingSpinner = true,
  loadingTestId,
}) => {
  const internalPhoto = useWorkerProfilePhoto({
    workerId: resolvedPhoto ? undefined : workerId,
    hasProfilePhoto: resolvedPhoto ? false : hasProfilePhoto,
    initialPhotoUrl: resolvedPhoto ? undefined : initialPhotoUrl,
    initialPhoto: resolvedPhoto ? undefined : initialPhoto,
    variant,
  });
  const { photoSrc, photoKey, isLoading, onImgLoad, onImgError } = resolvedPhoto || internalPhoto;

  const dimension = typeof size === 'number' ? `${size}px` : size;
  const initials = getInitials(name, initialsCount);
  const resolvedAlt =
    alt ||
    (variant === 'large'
      ? name || 'Worker profile photo'
      : name
        ? `${name} avatar`
        : 'Worker avatar');

  const containerStyle: React.CSSProperties = {
    width: dimension,
    height: dimension,
    aspectRatio: '1 / 1',
    borderRadius: 'var(--radius-full)',
    border,
    flexShrink: 0,
    overflow: 'hidden',
    position: 'relative',
    backgroundColor: 'var(--color-primary-subtle)',
    display: 'flex',
    alignItems: 'center',
    justifyContent: 'center',
    color: 'var(--color-primary)',
    fontWeight: 800,
    fontSize: typeof size === 'number' && size <= 36 ? '12px' : '18px',
  };

  if (photoSrc) {
    return (
      <div style={containerStyle}>
        {showLoadingSpinner && isLoading && (
          <div
            data-testid={loadingTestId}
            aria-label="Loading worker profile photo"
            aria-busy="true"
            style={{
              position: 'absolute',
              inset: 0,
              backgroundColor: 'var(--color-primary-subtle)',
              display: 'flex',
              alignItems: 'center',
              justifyContent: 'center',
              color: 'var(--color-primary)',
              pointerEvents: 'none',
            }}
          >
            <Loader2 size={typeof size === 'number' && size <= 36 ? 14 : 18} style={{ animation: 'spin 1s linear infinite' }} />
          </div>
        )}
        <img
          key={photoKey}
          src={photoSrc}
          alt={resolvedAlt}
          onLoad={onImgLoad}
          onError={onImgError}
          style={{
            width: '100%',
            height: '100%',
            borderRadius: 'var(--radius-full)',
            objectFit: 'cover',
            display: 'block',
          }}
        />
      </div>
    );
  }

  if (showLoadingSpinner && isLoading) {
    return (
      <div
        data-testid={loadingTestId}
        aria-label="Loading worker profile photo"
        aria-busy="true"
        style={containerStyle}
      >
        <Loader2 size={typeof size === 'number' && size <= 36 ? 14 : 18} style={{ animation: 'spin 1s linear infinite' }} />
      </div>
    );
  }

  return (
    <div
      style={containerStyle}
      aria-label={name ? `${name} avatar placeholder` : 'Worker avatar'}
    >
      {initials || <User size={typeof size === 'number' && size <= 36 ? 15 : 22} />}
    </div>
  );
};
