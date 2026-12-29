import { useEffect, useRef } from 'react';

const FOCUSABLE_SELECTOR =
  'button:not([disabled]), input:not([disabled]), select:not([disabled]), textarea:not([disabled]), a[href], [tabindex]:not([tabindex="-1"])';

// Modal focus: capture the opener, trap Tab, and restore the opener on
// close only if focus fell through to the body (a close path that already
// placed focus must not be undone).
export function useModalFocus(open, containerRef, options = {}) {
  const { initialFocusRef = null } = options;
  const previousFocusRef = useRef(null);

  useEffect(() => {
    if (!open) return undefined;
    previousFocusRef.current = document.activeElement;
    const container = containerRef.current;
    if (!container) return undefined;
    const onKeyDown = (event) => {
      // WebKitGTK reports Shift+Tab as `Unidentified` with `shiftKey` set;
      // accept it as Tab only for the physical Tab key (or when `code` is
      // absent), so an unshifted or other-key `Unidentified` is not trapped.
      const isShiftTabUnidentified =
        event.shiftKey &&
        event.key === 'Unidentified' &&
        (!event.code || event.code === 'Tab');
      if (event.key !== 'Tab' && !isShiftTabUnidentified) return;
      const focusables = [...container.querySelectorAll(FOCUSABLE_SELECTOR)].filter(
        (el) => el.getClientRects?.().length > 0 || el === document.activeElement,
      );
      if (focusables.length === 0) {
        event.preventDefault();
        container.focus();
        return;
      }
      const first = focusables[0];
      const last = focusables[focusables.length - 1];
      const active = document.activeElement;
      if (event.shiftKey && active === first) {
        event.preventDefault();
        last.focus();
      } else if (!event.shiftKey && active === last) {
        event.preventDefault();
        first.focus();
      } else if (!container.contains(active)) {
        event.preventDefault();
        first.focus();
      }
    };
    container.addEventListener('keydown', onKeyDown);
    (initialFocusRef?.current ?? container).focus?.();
    return () => {
      container.removeEventListener('keydown', onKeyDown);
      const previous = previousFocusRef.current;
      previousFocusRef.current = null;
      // Deferred until the unmount commits, or `activeElement` still
      // points at the modal element being removed.
      setTimeout(() => {
        if (
          previous &&
          previous.isConnected &&
          typeof previous.focus === 'function' &&
          document.activeElement === document.body
        ) {
          previous.focus();
        }
      }, 0);
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [open]);
}
