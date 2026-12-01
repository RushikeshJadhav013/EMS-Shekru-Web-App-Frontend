import { useEffect } from 'react';

interface UseEscapeKeyOptions {
  /** Whether the Escape listener is active. */
  enabled?: boolean;
  /** Event target to attach the listener to ('document' for overlays, 'window' for background views). */
  target?: 'document' | 'window';
  /** Whether to stop event propagation when handled (useful for overlays closing on ESC). */
  stopPropagation?: boolean;
  /** Skip firing if an open dialog, alertdialog, menu, or listbox overlay is currently in the DOM. */
  ignoreWhenOverlayOpen?: boolean;
}

const OPEN_OVERLAY_SELECTOR =
  '[role="dialog"][data-state="open"], [role="alertdialog"][data-state="open"], [role="menu"][data-state="open"], [role="listbox"][data-state="open"], [aria-modal="true"]';

/**
 * Registers a keydown listener for the Escape key with proper cleanup and edge-case guards.
 */
export const useEscapeKey = (
  onEscape: () => void,
  {
    enabled = true,
    target = 'document',
    stopPropagation = false,
    ignoreWhenOverlayOpen = false,
  }: UseEscapeKeyOptions = {}
) => {
  useEffect(() => {
    if (!enabled) return;

    const handleKeyDown = (e: KeyboardEvent) => {
      if (
        e.key !== 'Escape' ||
        e.repeat ||
        e.isComposing ||
        e.ctrlKey ||
        e.metaKey ||
        e.altKey ||
        e.defaultPrevented
      ) {
        return;
      }

      if (ignoreWhenOverlayOpen && document.querySelector(OPEN_OVERLAY_SELECTOR)) {
        return;
      }

      e.preventDefault();
      if (stopPropagation) {
        e.stopPropagation();
      }
      onEscape();
    };

    const eventTarget: EventTarget = target === 'window' ? window : document;
    eventTarget.addEventListener('keydown', handleKeyDown as EventListener);
    return () => {
      eventTarget.removeEventListener('keydown', handleKeyDown as EventListener);
    };
  }, [enabled, target, stopPropagation, ignoreWhenOverlayOpen, onEscape]);
};
