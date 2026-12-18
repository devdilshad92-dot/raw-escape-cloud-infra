import { useEffect, useRef, type RefObject } from 'react';

const FOCUSABLE_SELECTOR = [
  'a[href]',
  'button:not([disabled])',
  'input:not([disabled])',
  'select:not([disabled])',
  'textarea:not([disabled])',
  '[tabindex]:not([tabindex="-1"])',
].join(',');

/** Open traps, oldest first. Only the newest reacts to keys, so nested dialogs close one at a time. */
const openTraps: symbol[] = [];

/**
 * Trap Tab focus inside `containerRef` while `isOpen` is true, move initial focus in,
 * close on Escape, and restore focus to the previously focused element on close.
 */
export function useFocusTrap(
  isOpen: boolean,
  containerRef: RefObject<HTMLElement | null>,
  onClose: () => void,
): void {
  // Callers pass inline handlers; a new one on re-render must not restart the trap and move focus.
  const onCloseRef = useRef(onClose);
  useEffect(() => {
    onCloseRef.current = onClose;
  });

  useEffect(() => {
    if (!isOpen) return;
    const trapId = Symbol('focus-trap');
    openTraps.push(trapId);
    const prevFocused =
      document.activeElement instanceof HTMLElement ? document.activeElement : null;

    const frame = window.requestAnimationFrame(() => {
      const container = containerRef.current;
      if (!container) return;
      const first = container.querySelector<HTMLElement>(FOCUSABLE_SELECTOR);
      (first ?? container).focus();
    });

    const onKeyDown = (event: KeyboardEvent) => {
      if (openTraps[openTraps.length - 1] !== trapId) return;
      if (event.key === 'Escape') {
        event.preventDefault();
        event.stopPropagation();
        onCloseRef.current();
        return;
      }
      if (event.key !== 'Tab') return;
      const container = containerRef.current;
      if (!container) return;
      const focusables = Array.from(
        container.querySelectorAll<HTMLElement>(FOCUSABLE_SELECTOR),
      ).filter((el) => el.offsetParent !== null || el === document.activeElement);
      if (focusables.length === 0) {
        event.preventDefault();
        container.focus();
        return;
      }
      const first = focusables[0];
      const last = focusables[focusables.length - 1];
      if (event.shiftKey && document.activeElement === first) {
        event.preventDefault();
        last.focus();
      } else if (!event.shiftKey && document.activeElement === last) {
        event.preventDefault();
        first.focus();
      }
    };

    document.addEventListener('keydown', onKeyDown, true);
    return () => {
      openTraps.splice(openTraps.indexOf(trapId), 1);
      window.cancelAnimationFrame(frame);
      document.removeEventListener('keydown', onKeyDown, true);
      prevFocused?.focus?.({ preventScroll: true });
    };
  }, [isOpen, containerRef]);
}
