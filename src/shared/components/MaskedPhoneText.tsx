import React, { useState, useEffect, useCallback, useRef } from 'react';
import { Eye, EyeOff } from 'lucide-react';
import {
  formatPhoneNumber,
  maskPhoneNumber,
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
   * Whether the current user is permitted to reveal this number (default: true)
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
   * Optional style override for the eye toggle button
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
   * Whether to show the reveal/hide eye toggle button (default: true)
   */
  allowReveal?: boolean;
  /**
   * Initial reveal state (defaults to false so numbers are masked by default per FR-SEC-006)
   */
  initialRevealed?: boolean;
}

/**
 * Shared component for displaying mobile numbers masked by default with an
 * accessible eye toggle to reveal/hide the full formatted number (DEF-001 / FR-SEC-006).
 *
 * Security note: This component enforces client-side masking and lazy reveal UX.
 * Backend list/detail responses still return raw numbers until an audited
 * primary-mobile reveal endpoint is introduced on the backend.
 */
export const MaskedPhoneText: React.FC<MaskedPhoneTextProps> = ({
  phone,
  maskedPhone,
  unmaskedPhone,
  entityId,
  entityType = 'general',
  canReveal = true,
  fallbackText,
  style,
  textStyle,
  buttonStyle,
  className,
  testId,
  allowReveal = true,
  initialRevealed = false,
}) => {
  const resolveAvailableUnmasked = useCallback((): string | undefined => {
    if (unmaskedPhone && !unmaskedPhone.includes('*')) {
      return formatPhoneNumber(unmaskedPhone);
    }
    if (phone && !phone.includes('*')) {
      return formatPhoneNumber(phone);
    }
    if (maskedPhone && !maskedPhone.includes('*')) {
      return formatPhoneNumber(maskedPhone);
    }
    if (entityId && (entityType === 'customer' || entityType === 'worker')) {
      const fromDir = entityType === 'worker' ? getWorkerPhone(entityId) : getCustomerPhone(entityId);
      if (fromDir && !fromDir.includes('*')) {
        return formatPhoneNumber(fromDir);
      }
    }
    return undefined;
  }, [unmaskedPhone, phone, maskedPhone, entityId, entityType]);

  const [isRevealed, setIsRevealed] = useState<boolean>(Boolean(initialRevealed));
  const [resolvedUnmasked, setResolvedUnmasked] = useState<string | undefined>(resolveAvailableUnmasked);
  const [isLoadingReveal, setIsLoadingReveal] = useState<boolean>(false);
  const isMountedRef = useRef<boolean>(true);
  const activeRecordKeyRef = useRef<string>('');

  const recordKey = `${entityType}:${entityId ?? ''}:${phone ?? ''}:${maskedPhone ?? ''}:${unmaskedPhone ?? ''}`;
  activeRecordKeyRef.current = recordKey;

  useEffect(() => {
    isMountedRef.current = true;
    return () => {
      isMountedRef.current = false;
    };
  }, []);

  // Reset visibility and cached reveal state whenever the record identity or source phone changes
  useEffect(() => {
    setIsRevealed(Boolean(initialRevealed));
    setIsLoadingReveal(false);
    setResolvedUnmasked(resolveAvailableUnmasked());
  }, [recordKey, initialRevealed, resolveAvailableUnmasked]);

  const rawAny = unmaskedPhone || phone || maskedPhone || resolvedUnmasked || '';
  const emptyLabel = fallbackText !== undefined ? fallbackText : '—';

  if (!rawAny.trim()) {
    return (
      <span
        data-testid={testId || 'masked-phone-container'}
        className={className}
        style={{ display: 'inline-block', ...style, ...textStyle }}
      >
        {emptyLabel}
      </span>
    );
  }

  const maskedDisplay = maskPhoneNumber(rawAny);
  const unmaskedDisplay = resolvedUnmasked || resolveAvailableUnmasked();
  const canFetchUnmasked = Boolean(entityId && (entityType === 'customer' || entityType === 'worker'));
  const showToggle = Boolean(allowReveal && canReveal && (unmaskedDisplay || canFetchUnmasked));
  const displayText = isRevealed && unmaskedDisplay ? unmaskedDisplay : maskedDisplay;
  const toggleLabel = isRevealed ? 'Hide mobile number' : 'Show mobile number';
  const toggleTestId = testId ? `${testId}-toggle` : 'masked-phone-toggle';

  const handleToggle = (e: React.MouseEvent) => {
    e.stopPropagation();
    e.preventDefault();

    if (isRevealed) {
      setIsRevealed(false);
      return;
    }

    const immediate = resolveAvailableUnmasked() || resolvedUnmasked;
    if (immediate) {
      setResolvedUnmasked(immediate);
      setIsRevealed(true);
      return;
    }

    if (canFetchUnmasked && entityId) {
      const requestKey = recordKey;
      setIsLoadingReveal(true);
      const fetchPromise =
        entityType === 'worker'
          ? fetchWorkerUnmaskedPhone(entityId)
          : fetchCustomerUnmaskedPhone(entityId);

      fetchPromise
        .then((fetched) => {
          if (!isMountedRef.current || activeRecordKeyRef.current !== requestKey) return;
          if (fetched && !fetched.includes('*')) {
            setResolvedUnmasked(formatPhoneNumber(fetched));
            setIsRevealed(true);
          }
        })
        .catch(() => {
          // Keep masked on failure; do not leak partial/raw values
        })
        .finally(() => {
          if (isMountedRef.current && activeRecordKeyRef.current === requestKey) {
            setIsLoadingReveal(false);
          }
        });
    }
  };

  const handleKeyDown = (e: React.KeyboardEvent) => {
    e.stopPropagation();
  };

  return (
    <span
      data-testid={testId || 'masked-phone-container'}
      className={className}
      style={{
        display: 'inline-flex',
        alignItems: 'center',
        gap: '6px',
        verticalAlign: 'baseline',
        ...style,
      }}
    >
      <span style={textStyle}>{displayText}</span>
      {showToggle && (
        <button
          type="button"
          data-testid={toggleTestId}
          aria-label={toggleLabel}
          title={toggleLabel}
          aria-pressed={isRevealed}
          disabled={isLoadingReveal}
          onClick={handleToggle}
          onKeyDown={handleKeyDown}
          style={{
            display: 'inline-flex',
            alignItems: 'center',
            justifyContent: 'center',
            minWidth: '24px',
            minHeight: '24px',
            padding: '4px',
            margin: 0,
            border: 'none',
            borderRadius: '4px',
            backgroundColor: 'transparent',
            color: 'var(--color-text-muted, #64748b)',
            cursor: isLoadingReveal ? 'wait' : 'pointer',
            lineHeight: 1,
            flexShrink: 0,
            opacity: isLoadingReveal ? 0.6 : 1,
            ...buttonStyle,
          }}
        >
          {isRevealed ? <EyeOff size={14} aria-hidden="true" /> : <Eye size={14} aria-hidden="true" />}
        </button>
      )}
    </span>
  );
};
