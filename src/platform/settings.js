// Pure settings defaults + merge (plan §7 P9: extracted from
// hooks/useSettings.jsx so the merge/normalisation logic can be unit-tested
// headlessly). The React context/provider stays in the hook.

import { DEFAULT_SHORTCUTS } from './shortcuts';

// Mirror of `Settings::default()` in src-tauri/src/settings.rs. Used as the
// initial value (so consumers never see `null`) and as the fallback when the
// backend cannot be reached.
export const DEFAULT_SETTINGS = {
  schemaVersion: 1,
  theme: 'default',
  fontFamily: '"Geist Mono Variable", "Geist Mono", ui-monospace, monospace',
  fontSize: 14,
  cursorBlink: true,
  defaultShell: null,
  // Issue #34: built-in/detected shell ids the user disabled. Empty = all
  // enabled (the migration default for configs stored before the field).
  disabledShells: [],
  quakeShortcut: 'alt+`',
  quakeEdge: 'top',
  quakeHeightPercent: 50,
  editorMinimap: true,
  // Issue #56: default for newly created terminals only (Disabled).
  // Missing in a stored document merges onto this default.
  saveHistoryAuto: false,
  shortcuts: { ...DEFAULT_SHORTCUTS },
};

/** Shallow merge with a nested merge for `shortcuts`. */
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