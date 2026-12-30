import { DEFAULT_SHORTCUTS } from './shortcuts';

// Mirror of `Settings::default()` in src-tauri/src/settings.rs; also the
// fallback when the backend cannot be reached.
export const DEFAULT_SETTINGS = {
  // Backend-managed; patches containing it are rejected.
  schemaVersion: 2,
  theme: 'default',
  fontFamily: '"Geist Mono Variable", "Geist Mono", ui-monospace, monospace',
  fontSize: 14,
  cursorBlink: true,
  defaultShell: null,
  // Disabled built-in/detected shell ids; empty = all enabled.
  disabledShells: [],
  quakeShortcut: 'alt+`',
  quakeEdge: 'top',
  quakeHeightPercent: 50,
  editorMinimap: true,
  // Default for newly created terminals only.
  saveHistoryAuto: false,
  // Name terminal tabs from the shell's current folder.
  dynamicTabNames: false,
  shortcuts: { ...DEFAULT_SHORTCUTS },
};

// Every default except backend-managed `schemaVersion` and `quakeShortcut`
// (dedicated re-registering command); deriving it covers new defaults.
export function defaultsPatch() {
  const { schemaVersion: _managed, quakeShortcut: _quake, ...defaults } = DEFAULT_SETTINGS;
  return { ...defaults, shortcuts: { ...DEFAULT_SHORTCUTS } };
}

// Replace state with an authoritative backend document, filling any missing
// keys (including nested `shortcuts`) from defaults. Unlike a merge over
// current state, optimistic keys the backend does not carry cannot survive.
export function normalizeSettings(document) {
  return mergeSettings(DEFAULT_SETTINGS, document);
}

// Shallow merge, nested for `shortcuts`.
export function mergeSettings(prev, patch) {
  if (!patch || typeof patch !== 'object') return prev ?? DEFAULT_SETTINGS;
  const next = { ...(prev ?? DEFAULT_SETTINGS) };
  for (const [key, value] of Object.entries(patch)) {
    if (key === 'shortcuts' && value && typeof value === 'object') {
      next.shortcuts = { ...(prev?.shortcuts ?? DEFAULT_SHORTCUTS), ...value };
    } else {
      next[key] = value;
    }
  }
  return next;
}
