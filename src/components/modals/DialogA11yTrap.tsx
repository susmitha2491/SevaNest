/* global HTMLDivElement, HTMLElement */
import React, { useRef } from 'react';
import { useDialogA11y } from '../../shared/hooks/useDialogA11y';

export interface DialogA11yTrapProps extends React.HTMLAttributes<HTMLDivElement> {
  isOpen?: boolean;
  onClose?: () => void;
  isBusy?: boolean;
  restoreFocusTo?: HTMLElement | null;
  children: React.ReactNode;
}

/**
 * Lightweight dialog surface wrapper that applies shared accessible modal behavior
 * (initial focus, Tab/Shift+Tab trapping, Escape handling via LIFO nested-modal stack,
 * and focus restoration on close) for conditionally rendered inline dialogs.
 */
export const DialogA11yTrap: React.FC<DialogA11yTrapProps> = ({
  isOpen = true,
  onClose,
  isBusy = false,
  restoreFocusTo,
  children,
  ...rest
}) => {
  const ref = useRef<HTMLDivElement>(null);

  useDialogA11y(ref, {
    isOpen,
    onClose,
    isBusy,
    restoreFocusTo,
  });

  return (
    <div ref={ref} {...rest}>
      {children}
    </div>
  );
};
