const NAVIGATION_KEYS = new Set(['ArrowDown', 'ArrowUp', 'Home', 'End']);
const CLOSE_KEYS = new Set(['Escape', 'Tab']);
const EDITABLE_TAGS = new Set(['INPUT', 'TEXTAREA', 'SELECT']);

// A right-click on a non-focusable widget blurs the working surface to the
// body, and an activated menu item unmounts itself — both leave the WebView
// with no focus owner. Menus restore from this instead of from whatever is
// focused at teardown, which by then is the body.
let lastFocusedElement = null;
let trackerSockets = 0;

const rememberFocus = (event) => {
  const target = event.target;
  if (target && target !== document.body && target !== document.documentElement) {
    // Menu internals (items, filter field) are transient; only the working
    // surface behind them is a usable restore target.
    if (target.closest?.('[role="menu"]')) return;
    lastFocusedElement = target;
  }
};

export function startFocusTracking() {
  if (typeof document === 'undefined') return () => {};
  if (trackerSockets === 0) document.addEventListener('focusout', rememberFocus, true);
  trackerSockets += 1;
  return () => {
    trackerSockets -= 1;
    if (trackerSockets === 0) document.removeEventListener('focusout', rememberFocus, true);
  };
}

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

export function isMenuItemDisabled(item) {
  return Boolean(item?.disabled) || item?.getAttribute?.('aria-disabled') === 'true';
}

export function focusFirstMenuItem(container) {
  const first = getMenuItems(container).find((item) => !isMenuItemDisabled(item));
  if (!first) return false;
  first.focus();
  return true;
}

// An open menu owns these keys wherever focus currently is: a menu keypress
// must never reach the terminal/editor underneath, and it must still steer the
// menu when WebKitGTK has already moved focus out of it.
export function installMenuKeyGuard({
  container,
  onClose,
  onNavigate,
  onType,
  onBackspace,
  returnFocus,
} = {}) {
  if (!container || typeof document === 'undefined') return () => {};
  const items = () => getMenuItems(container);
  // What held focus before the menu took it, handed in by the caller: reading
  // it here would capture the menu's own first item (already focused by the
  // time this runs), which is unmounted by the time it is needed.
  const outside = (el) => Boolean(el) && el !== document.body && !container.contains(el);
  const restoreTarget = outside(returnFocus)
    ? returnFocus
    : outside(document.activeElement) ? document.activeElement : lastFocusedElement;
  // The menu's own text field already receives typing natively.
  const isOwnField = (target) => Boolean(target)
    && container.contains(target)
    && (EDITABLE_TAGS.has(target.tagName) || target.isContentEditable);
  // Remembers the navigation position when focus has left the menu, so arrows
  // keep walking the menu instead of restarting from the top.
  let trackedIndex = items().indexOf(document.activeElement);

  // -1 when focus is not on an item of this menu (drifted or never placed).
  const resolveIndex = () => {
    const focused = items().indexOf(document.activeElement);
    if (focused >= 0) return focused;
    return trackedIndex >= 0 && trackedIndex < items().length ? trackedIndex : -1;
  };

  const handleKeyDown = (event) => {
    if (!container.isConnected) return;
    const { key } = event;
    if (CLOSE_KEYS.has(key)) {
      event.preventDefault();
      event.stopPropagation();
      onClose?.();
      return;
    }
    // Horizontal arrows are dead while a menu is open. Their only other use
    // here was the language filter caret, which is sacrificed so native
    // traversal can never walk focus out of the menu.
    if (key === 'ArrowLeft' || key === 'ArrowRight') {
      event.preventDefault();
      event.stopPropagation();
      return;
    }
    if (key === 'Enter') {
      event.preventDefault();
      event.stopPropagation();
      const disabled = items().map(isMenuItemDisabled);
      const index = resolveIndex();
      // Enter with nothing navigated activates the top option: the filter
      // input's type-ahead would otherwise have no selection key.
      const target = index >= 0 ? index : nextMenuItemIndex(disabled, -1, 'ArrowDown');
      if (target == null || target < 0) return;
      items()[target].click();
      return;
    }
    // A menu with a filter takes typing from anywhere: letters and Backspace
    // edit the search string instead of reaching the app underneath. Space
    // stays native so it still activates the focused item.
    if ((onType || onBackspace) && !event.ctrlKey && !event.metaKey && !event.altKey
      && !isOwnField(event.target)) {
      if (key === 'Backspace' && onBackspace) {
        event.preventDefault();
        event.stopPropagation();
        onBackspace();
        return;
      }
      if (onType && key.length === 1 && key !== ' ') {
        event.preventDefault();
        event.stopPropagation();
        onType(key);
        return;
      }
    }
    if (!NAVIGATION_KEYS.has(key)) return;
    event.preventDefault();
    event.stopPropagation();
    const next = nextMenuItemIndex(items().map(isMenuItemDisabled), resolveIndex(), key);
    if (next < 0) return;
    const nextItem = items()[next];
    trackedIndex = next;
    nextItem.scrollIntoView?.({ block: 'nearest' });
    nextItem.focus();
    onNavigate?.(next, nextItem);
  };

  document.addEventListener('keydown', handleKeyDown, true);
  return () => {
    document.removeEventListener('keydown', handleKeyDown, true);
    const focused = document.activeElement;
    const lost = !focused || focused === document.body || !focused.isConnected;
    if (lost && restoreTarget?.isConnected && typeof restoreTarget.focus === 'function') {
      restoreTarget.focus();
    }
  };
}
