import { useEffect, useRef } from 'react';
import { focusFirstMenuItem, installMenuKeyGuard, startFocusTracking } from '../platform/menuKeyboard';

// One open menu session: focus its first item, then keep the document-level
// guard installed so the menu owns arrow/Enter/Escape — plus typing, when it
// has a filter — for its whole lifetime, wherever DOM focus is. `open` must
// stay true across menu re-renders (async updates must not re-steal focus).
export const useMenuKeyboard = ({
  open,
  containerRef,
  onClose,
  onNavigate,
  onType,
  onBackspace,
  focusOnOpen = true,
}) => {
  // Guard lives for the open session; callbacks stay current without
  // reinstalling it on every render.
  const handlersRef = useRef({ onClose, onNavigate, onType, onBackspace });
  handlersRef.current = { onClose, onNavigate, onType, onBackspace };

  // Tracks focus from before the menu opens: the opening right-click blurs the
  // working surface, so the guard cannot read a return target at install time.
  useEffect(() => startFocusTracking(), []);

  useEffect(() => {
    if (!open) return undefined;
    // Read the return target before focus moves into the menu, or the guard
    // would remember its own item and restore to a node it just unmounted.
    const openedFocus = document.activeElement;
    if (focusOnOpen) focusFirstMenuItem(containerRef.current);
    return installMenuKeyGuard({
      container: containerRef.current,
      returnFocus: openedFocus,
      onClose: () => handlersRef.current.onClose?.(),
      onNavigate: (index, item) => handlersRef.current.onNavigate?.(index, item),
      // Supplying these callbacks is what enables type-to-filter routing, so
      // menus without a filter must not pass them at all.
      onType: handlersRef.current.onType
        && ((char) => handlersRef.current.onType(char)),
      onBackspace: handlersRef.current.onBackspace
        && (() => handlersRef.current.onBackspace()),
    });
  }, [open, containerRef, focusOnOpen]);
};

export default useMenuKeyboard;
