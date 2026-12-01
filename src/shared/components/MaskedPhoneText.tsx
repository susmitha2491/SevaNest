import React, { useState, useEffect, useCallback } from 'react';
import {
  formatPhoneNumber,
  getCustomerPhone,
  getWorkerPhone,
  fetchCustomerUnmaskedPhone,
  fetchWorkerUnmaskedPhone,
} from '../../core/utils/phoneDirectory';

export interface MaskedPhoneTextProps {
  /**
   * Raw or formatted phone number (e.g. '+91 98765 43210')
   */
  phone?: string | null;
  /**
   * Phone representation provided by the backend
   */
  maskedPhone?: string | null;
  /**
   * Explicit unmasked phone number if already available
   */
  unmaskedPhone?: string | null;
  /**
   * Entity ID (customer ID, worker ID, etc.) for dynamic unmasked resolution
   */
  entityId?: string | null;
  /**
   * Entity type to determine the appropriate resolution
   */
  entityType?: 'customer' | 'worker' | 'general';
  /**
   * Retained for backward-compatibility with callers
   */
  permissionKey?: string;
  /**
   * Retained for backward-compatibility with callers
   */
  canReveal?: boolean;
  /**
   * Fallback text if no phone number exists
   */
  fallbackText?: string;
  /**
   * Container style
   */
  style?: React.CSSProperties;
  /**
   * Text style
   */
  textStyle?: React.CSSProperties;
  /**
   * Retained for backward-compatibility with callers
   */
  buttonStyle?: React.CSSProperties;
  /**
   * Optional custom CSS class
   */
  className?: string;
  /**
   * Test ID for testing and automation
   */
  testId?: string;
  /**
   * Retained for backward-compatibility with callers
   */
  allowReveal?: boolean;
  /**
   * Retained for backward-compatibility with callers
   */
  initialRevealed?: boolean;
}

/**
 * Shared component for displaying unmasked mobile numbers in standard format.
 * Formats standard numbers cleanly and resolves unmasked numbers dynamically when needed.
 */
export const MaskedPhoneText: React.FC<MaskedPhoneTextProps> = ({
  phone,
  maskedPhone,
  unmaskedPhone,
  entityId,
  entityType = 'general',
  fallbackText,
  style,
  textStyle,
  className,
  testId,
}) => {
  const getInitialClean = useCallback((): string | undefined => {
    if (unmaskedPhone && !unmaskedPhone.includes('*')) {
      return formatPhoneNumber(unmaskedPhone);
    }
    if (phone && !phone.includes('*')) {
      return formatPhoneNumber(phone);
    }
    if (entityId) {
      const fromDir = entityType === 'worker' ? getWorkerPhone(entityId) : getCustomerPhone(entityId);
      if (fromDir && !fromDir.includes('*')) {
        return formatPhoneNumber(fromDir);
      }
    }
    return undefined;
  }, [unmaskedPhone, phone, entityId, entityType]);

  const [resolvedUnmasked, setResolvedUnmasked] = useState<string | undefined>(getInitialClean);

  useEffect(() => {
    const clean = getInitialClean();
    if (clean) {
      setResolvedUnmasked(clean);
      return;
    }

    if (entityId && (entityType === 'customer' || entityType === 'worker')) {
      let isCancelled = false;
      const fetchPromise = entityType === 'worker'
        ? fetchWorkerUnmaskedPhone(entityId)
        : fetchCustomerUnmaskedPhone(entityId);

      fetchPromise
        .then((fetched) => {
          if (!isCancelled && fetched && !fetched.includes('*')) {
            setResolvedUnmasked(formatPhoneNumber(fetched));
          }
        })
        .catch(() => {});

      return () => {
        isCancelled = true;
      };
    }
  }, [getInitialClean, entityId, entityType]);

  const rawFallback = phone || maskedPhone || '';
  const cleanFallback = rawFallback && !rawFallback.includes('*') ? formatPhoneNumber(rawFallback) : undefined;
  const displayText = resolvedUnmasked || cleanFallback || (fallbackText !== undefined ? fallbackText : '—');

  if (!resolvedUnmasked && !cleanFallback && !unmaskedPhone) {
    return (
      <span
        data-testid={testId || 'masked-phone-container'}
        className={className}
        style={{ display: 'inline-block', ...style, ...textStyle }}
      >
        {fallbackText !== undefined ? fallbackText : '—'}
      </span>
    );
  }

  return (
    <span
      data-testid={testId || 'masked-phone-container'}
      className={className}
      style={{
        display: 'inline-flex',
        alignItems: 'center',
        verticalAlign: 'baseline',
        ...style,
      }}
    >
      <span style={textStyle}>{displayText}</span>
    </span>
  );
};
