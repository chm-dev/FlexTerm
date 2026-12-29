// Accelerator strings in the Rust side's syntax (`ctrl+shift+f`), so one
// string serves both the in-app matcher and the global-shortcut plugin.
// Keys match lower-cased `KeyboardEvent.key`.

export const SHORTCUT_ACTIONS = [
  { id: 'toggleTopBar', label: 'Toggle launch panel' },
  { id: 'focusNext', label: 'Focus next component' },
  { id: 'focusPrevious', label: 'Focus previous component' },
  { id: 'tabNext', label: 'Next tab (focused tabset)' },
  { id: 'tabPrevious', label: 'Previous tab (focused tabset)' },
  { id: 'splitTerminal', label: 'Split terminal' },
  { id: 'terminalSearch', label: 'Terminal search' },
  { id: 'openSettings', label: 'Open settings' },
  { id: 'closeTab', label: 'Close tab' },
  { id: 'copySelection', label: 'Copy selection' },
  { id: 'paste', label: 'Paste' },
  { id: 'openCommandPalette', label: 'Open command palette' },
  { id: 'quakeHeightUp', label: 'Increase console height' },
  { id: 'quakeHeightDown', label: 'Decrease console height' },
];

// Must match `Shortcuts::default()` in src-tauri/src/settings.rs.
export const DEFAULT_SHORTCUTS = {
  toggleTopBar: 'ctrl+t',
  focusNext: 'alt+arrowright',
  focusPrevious: 'alt+arrowleft',
  tabNext: 'ctrl+tab',
  tabPrevious: 'ctrl+shift+tab',
  splitTerminal: 'ctrl+shift+d',
  terminalSearch: 'ctrl+f',
  openSettings: 'ctrl+,',
  closeTab: 'ctrl+w',
  copySelection: 'ctrl+shift+c',
  paste: 'ctrl+v',
  openCommandPalette: 'ctrl+shift+p',
  // Inverted on purpose: ArrowUp decreases, ArrowDown increases height.
  quakeHeightUp: 'ctrl+alt+arrowdown',
  quakeHeightDown: 'ctrl+alt+arrowup',
};

const MODIFIER_KEYS = new Set(['control', 'shift', 'alt', 'meta', 'os', 'altgraph']);

// Parse "ctrl+shift+f" -> { ctrl, shift, alt, meta, key: 'f' };
// modifier aliases (`control`, `win`, `cmd`, `option`) normalise.
export function parseBinding(binding) {
  const out = { ctrl: false, shift: false, alt: false, meta: false, key: '' };
  for (const raw of String(binding || '').toLowerCase().split('+')) {
    const part = raw.trim();
    if (!part) continue;
    if (part === 'ctrl' || part === 'control') out.ctrl = true;
    else if (part === 'shift') out.shift = true;
    else if (part === 'alt' || part === 'option') out.alt = true;
    else if (part === 'meta' || part === 'win' || part === 'super' || part === 'cmd') out.meta = true;
    else out.key = part; // last non-modifier token wins
  }
  return out;
}

// Exact match: modifier state must match exactly.
export function matchesBinding(event, binding) {
  const b = typeof binding === 'string' ? parseBinding(binding) : binding;
  if (!b.key) return false;
  const key = event.key.toLowerCase();
  if (MODIFIER_KEYS.has(key)) return false;
  if (key !== b.key) return false;
  return (
    event.ctrlKey === b.ctrl &&
    event.shiftKey === b.shift &&
    event.altKey === b.alt &&
    event.metaKey === b.meta
  );
}

// `''` for modifier-only presses, so capture keeps listening.
export function eventToBinding(event) {
  if (MODIFIER_KEYS.has(event.key.toLowerCase())) return '';
  const parts = [];
  if (event.ctrlKey) parts.push('ctrl');
  if (event.shiftKey) parts.push('shift');
  if (event.altKey) parts.push('alt');
  if (event.metaKey) parts.push('meta');
  parts.push(event.key.toLowerCase());
  return parts.join('+');
}

const KEY_LABELS = { arrowup: 'ArrowUp', arrowdown: 'ArrowDown' };

// Display form: "ctrl+shift+f" -> "Ctrl+Shift+F".
export function bindingToLabel(binding) {
  const b = parseBinding(binding);
  const names = [];
  if (b.ctrl) names.push('Ctrl');
  if (b.shift) names.push('Shift');
  if (b.alt) names.push('Alt');
  if (b.meta) names.push('Win');
  if (b.key) {
    names.push(
      KEY_LABELS[b.key] ??
        (b.key.length === 1 ? b.key.toUpperCase() : b.key[0].toUpperCase() + b.key.slice(1))
    );
  }
  return names.join('+');
}

// Colliding action ids (excluding `excludeId`), for duplicate warnings.
export function conflictingBindings(shortcuts, binding, excludeId) {
  const target = typeof binding === 'string' ? parseBinding(binding) : binding;
  const same = (other) => {
    const o = parseBinding(other);
    return (
      o.key === target.key &&
      o.ctrl === target.ctrl &&
      o.shift === target.shift &&
      o.alt === target.alt &&
      o.meta === target.meta
    );
  };
  return SHORTCUT_ACTIONS.filter(
    (a) => a.id !== excludeId && same(shortcuts[a.id] ?? '')
  ).map((a) => a.id);
}

// Next/previous tab index within a tabset, wrapping; -1 if empty.
// Stale/unselected index starts from an end.
export function cycleTabIndex(current, total, delta) {
  if (total <= 0) return -1;
  if (current < 0 || current >= total) {
    return delta > 0 ? 0 : total - 1;
  }
  return (((current + delta) % total) + total) % total;
}

// Top-bar chords: single unmodified keys, only while the bar has focus.
// Fixed, not rebindable (a context mode, outside SHORTCUT_ACTIONS).
export const TOPBAR_CHORDS = {
  t: 'newTerminal',
  e: 'newEditor',
  s: 'newSpreadsheet',
  d: 'splitTerminal',
  o: 'openSettings',
  p: 'openCommandPalette',
};

// Mapped action id, or null; any modifier disqualifies a chord.
export function matchesChord(event) {
  const key = String(event.key ?? '').toLowerCase();
  if (!key || MODIFIER_KEYS.has(key)) return null;
  if (event.ctrlKey || event.shiftKey || event.altKey || event.metaKey) return null;
  return TOPBAR_CHORDS[key] ?? null;
}

// Text-entry targets stand down app shortcuts — except Monaco/xterm's
// internal inputs, where Ctrl+T/W/O etc. are app actions, not field input.
export function isTypingTarget(el) {
  if (!el || typeof el !== 'object') return false;
  if (typeof el.closest === 'function' && (el.closest('.monaco-editor') || el.closest('.xterm'))) return false;
  if (el.isContentEditable === true) return true;
  const tag = el.tagName;
  return tag === 'INPUT' || tag === 'TEXTAREA' || tag === 'SELECT';
}
