/* global HTMLElement, KeyboardEvent */
import { RefObject, useEffect, useId, useRef } from 'react';

const FOCUSABLE_SELECTOR = [
  'a[href]',
  'button:not([disabled])',
  'input:not([disabled]):not([type="hidden"])',
  'select:not([disabled])',
  'textarea:not([disabled])',
  '[tabindex]:not([tabindex="-1"])',
].join(', ');

interface DialogStackEntry {
  id: string;
  containerRef: RefObject<HTMLElement | null>;
}

// Track open dialogs so nested modals only trap/close the innermost/topmost dialog,
// even when React mounts parent and child dialogs in the same render (child effects run first).
const openDialogStack: DialogStackEntry[] = [];

function isTopmostDialog(entry: DialogStackEntry): boolean {
  const myContainer = entry.containerRef.current;
  if (myContainer) {
    for (const other of openDialogStack) {
      if (other.id === entry.id) continue;
      const otherContainer = other.containerRef.current;
      if (otherContainer && myContainer.contains(otherContainer)) {
        return false;
      }
    }
  }
  const nonAncestors = openDialogStack.filter((candidate) => {
    const candidateEl = candidate.containerRef.current;
    if (!candidateEl) return true;
    return !openDialogStack.some(
      (other) => other.id !== candidate.id && other.containerRef.current && candidateEl.contains(other.containerRef.current)
    );
  });
  return nonAncestors[nonAncestors.length - 1]?.id === entry.id;
}

function getFocusableElements(container: HTMLElement): HTMLElement[] {
  return Array.from(container.querySelectorAll<HTMLElement>(FOCUSABLE_SELECTOR)).filter((el) => {
    if (el.hasAttribute('disabled')) return false;
    if (el.getAttribute('aria-hidden') === 'true') return false;
    if (el.tabIndex < 0) return false;
    const style = typeof window !== 'undefined' ? window.getComputedStyle(el) : null;
    if (style && (style.display === 'none' || style.visibility === 'hidden')) return false;
    return true;
  });
}

export interface UseDialogA11yOptions {
  /** Whether the dialog is currently open and mounted. */
  isOpen: boolean;
  /** Callback invoked when the user presses Escape on the topmost open dialog. */
  onClose?: () => void;
  /** When true, Escape will not invoke onClose (e.g. during an active submission). */
  isBusy?: boolean;
  /** Optional explicit element to restore focus to when the dialog closes. */
  restoreFocusTo?: HTMLElement | null;
  /** When false, skips automatic Escape handling (useful if a modal already has custom Escape logic). */
  handleEscape?: boolean;
  /** When false, skips initial focus movement on open. */
  autoFocus?: boolean;
  /** When false, skips Tab / Shift+Tab focus trapping. */
  trapFocus?: boolean;
}

/**
 * Shared accessible modal behavior:
 * - Tracks nested dialogs in a LIFO stack so only the topmost dialog handles Escape and Tab trapping.
 * - Moves initial focus inside the dialog when opened.
 * - Traps Tab / Shift+Tab navigation within the dialog.
 * - Closes on Escape unless `isBusy` is true.
 * - Restores focus to the triggering element on close when it is still connected.
 */
export function useDialogA11y(
  containerRef: RefObject<HTMLElement | null>,
  {
    isOpen,
    onClose,
    isBusy = false,
    restoreFocusTo,
    handleEscape = true,
    autoFocus = true,
    trapFocus = true,
  }: UseDialogA11yOptions
): void {
  const dialogId = useId();
  const onCloseRef = useRef(onClose);
  const isBusyRef = useRef(isBusy);
  const restoreFocusToRef = useRef<HTMLElement | null>(null);

  onCloseRef.current = onClose;
  isBusyRef.current = isBusy;

  useEffect(() => {
    if (!isOpen) return;

    const previouslyFocused =
      restoreFocusTo ??
      (typeof document !== 'undefined' && document.activeElement instanceof HTMLElement
        ? document.activeElement
        : null);
    restoreFocusToRef.current = previouslyFocused;

    const entry: DialogStackEntry = { id: dialogId, containerRef };
    openDialogStack.push(entry);

    let focusRafId: number | null = null;
    if (autoFocus) {
      const moveFocusInside = () => {
        const container = containerRef.current;
        if (!container) return;
        const active = document.activeElement;
        if (active && container.contains(active)) return;

        const preferred = container.querySelector<HTMLElement>('[data-autofocus]');
        const target = preferred ?? getFocusableElements(container)[0] ?? container;
        if (target === container && !container.hasAttribute('tabindex')) {
          container.setAttribute('tabindex', '-1');
        }
        try {
          target.focus({ preventScroll: true });
        } catch {
          target.focus?.();
        }
      };

      if (typeof window !== 'undefined' && typeof window.requestAnimationFrame === 'function') {
        focusRafId = window.requestAnimationFrame(moveFocusInside);
      } else {
        moveFocusInside();
      }
    }

    const handleKeyDown = (event: KeyboardEvent) => {
      if (!isTopmostDialog(entry)) return;

      if (event.key === 'Escape' && handleEscape) {
        if (isBusyRef.current) return;
        if (onCloseRef.current) {
          event.preventDefault();
          event.stopPropagation();
          onCloseRef.current();
        }
        return;
      }

      if (event.key === 'Tab' && trapFocus) {
        const container = containerRef.current;
        if (!container) return;
        const focusable = getFocusableElements(container);
        if (focusable.length === 0) {
          event.preventDefault();
          container.focus?.();
          return;
        }
        const first = focusable[0];
        const last = focusable[focusable.length - 1];
        const active = document.activeElement as HTMLElement | null;

        if (event.shiftKey) {
          if (!active || active === first || !container.contains(active)) {
            event.preventDefault();
            last.focus();
          }
        } else if (!active || active === last || !container.contains(active)) {
          event.preventDefault();
          first.focus();
        }
      }
    };

    window.addEventListener('keydown', handleKeyDown, true);

    return () => {
      if (focusRafId !== null && typeof window !== 'undefined' && typeof window.cancelAnimationFrame === 'function') {
        window.cancelAnimationFrame(focusRafId);
      }
      window.removeEventListener('keydown', handleKeyDown, true);
      const stackIdx = openDialogStack.findIndex((item) => item.id === dialogId);
      if (stackIdx !== -1) {
        openDialogStack.splice(stackIdx, 1);
      }

      const targetToRestore = restoreFocusToRef.current;
      restoreFocusToRef.current = null;
      if (targetToRestore && targetToRestore.isConnected) {
        try {
          targetToRestore.focus({ preventScroll: true });
        } catch {
          targetToRestore.focus?.();
        }
      }
    };
  }, [isOpen, dialogId, containerRef, restoreFocusTo, handleEscape, autoFocus, trapFocus]);
}
