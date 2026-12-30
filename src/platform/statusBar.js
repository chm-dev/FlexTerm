// Dirty dot reflects the focused component only: an editor with unsaved
// changes. Every other focus is false, regardless of a stale `isDirty`.
export function statusBarDirtyFor(component, isDirty) {
  return component === 'editor' ? Boolean(isDirty) : false;
}

// Focus-only change (active tabset moved): must not save/bump
// `layoutRevision` (not in `toJson()`), but StatusBar still needs a
// refresh, via a separate `focusRevision`.
export function isFocusOnlyModelChange(action, setActiveTabsetType) {
  return action?.type === setActiveTabsetType;
}

// Focused terminal's metadata as display segments, dot-joined by the
// bar: `['PID 1234', 'cargo']` when busy, `['PID 1234', 'idle']` when
// idle, `['PID 1234', 'busy']` when busy but the name is unreadable,
// and `['PID 1234']` alone on Windows (no foreground signal). Null
// when there is no pid to show.
export function statusBarMetadataSegments(meta) {
  if (!meta || !Number.isInteger(meta.pid) || meta.pid <= 0) return null;
  const segments = [`PID ${meta.pid}`];
  if (typeof meta.busy === 'boolean') {
    segments.push(meta.busy ? (typeof meta.foregroundName === 'string' && meta.foregroundName ? meta.foregroundName : 'busy') : 'idle');
  }
  return segments;
}
