const NAVIGATION_KEYS = new Set(['ArrowDown', 'ArrowUp', 'Home', 'End']);

export function nextMenuItemIndex(disabled, currentIndex, key) {
  if (!NAVIGATION_KEYS.has(key)) return null;
  if (!Array.isArray(disabled) || disabled.length === 0) return -1;
  const enabled = disabled
    .map((isDisabled, index) => (isDisabled ? -1 : index))
    .filter((index) => index >= 0);
  if (enabled.length === 0) return -1;
  if (key === 'Home') return enabled[0];
  if (key === 'End') return enabled[enabled.length - 1];
  // No focused item: Down enters at the top, Up at the bottom.
  if (currentIndex < 0 || currentIndex >= disabled.length) {
    return key === 'ArrowDown' ? enabled[0] : enabled[enabled.length - 1];
  }
  const step = key === 'ArrowDown' ? 1 : -1;
  for (let offset = 1; offset <= disabled.length; offset += 1) {
    const candidate = ((currentIndex + step * offset) % disabled.length + disabled.length) % disabled.length;
    if (!disabled[candidate]) return candidate;
  }
  return -1;
}

export function getMenuItems(container) {
  if (!container || typeof container.querySelectorAll !== 'function') return [];
  return [...container.querySelectorAll('[role="menuitem"]')];
}

export function focusFirstMenuItem(container) {
  const first = getMenuItems(container).find(
    (item) => !item.disabled && item.getAttribute?.('aria-disabled') !== 'true',
  );
  if (!first) return false;
  first.focus();
  return true;
}

// Escape/Tab close via `onClose`; Tab is intercepted so focus lands on the
// opener, not a just-unmounted item. Enter/Space use native activation.
export function handleMenuKeyDown(event, { container, onClose } = {}) {
  if (!container) return false;
  if (event.key === 'Escape' || event.key === 'Tab') {
    event.preventDefault();
    onClose?.();
    return true;
  }
  if (!NAVIGATION_KEYS.has(event.key)) return false;
  const items = getMenuItems(container);
  if (items.length === 0) return false;
  let currentIndex = items.indexOf(event.target);
  if (currentIndex === -1 && typeof document !== 'undefined' && document.activeElement) {
    currentIndex = items.indexOf(document.activeElement);
  }
  const next = nextMenuItemIndex(
    items.map((item) => Boolean(item.disabled) || item.getAttribute?.('aria-disabled') === 'true'),
    currentIndex,
    event.key,
  );
  event.preventDefault();
  if (next >= 0) items[next].focus();
  return true;
}
